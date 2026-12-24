"use strict";

const PREFIX = "tab_freeze_";
const alarmName = id => `${PREFIX}${id}`;

function eligible(tab) {
  return tab && Number.isInteger(tab.id) && tab.id >= 0 &&
    !tab.active && !tab.discarded && !tab.pinned && !tab.audible &&
    tab.autoDiscardable !== false && !tab.pendingUrl &&
    /^(https?|file):\/\//i.test(tab.url);
}

async function delayMinutes() {
  const { freezeDelay } = await chrome.storage.local.get("freezeDelay");
  return [1, 2, 5, 10].includes(freezeDelay) ? freezeDelay : 2;
}

// Serialize overlapping browser events. Only Chrome holds the deadlines and
// preference; this queue contains no state needed after a worker restart.
let pending = Promise.resolve();
function enqueue(task) {
  const job = pending.then(task);
  pending = job.catch(error => console.warn("Tab freeze operation failed:", error.message));
  return job;
}

function notifyPopup() {
  // Alarms have no create/clear event. Usually there is no popup listening.
  chrome.runtime.sendMessage({ type: "timersChanged" }).catch(() => {});
}

async function getTab(id) {
  try {
    return await chrome.tabs.get(id);
  } catch {
    return null; // The tab may have closed or been replaced.
  }
}

async function syncAll(restart = false) {
  const [tabs, alarms, delayInMinutes] = await Promise.all([
    chrome.tabs.query({}), chrome.alarms.getAll(), delayMinutes(),
  ]);
  const wanted = new Set(tabs.filter(eligible).map(tab => alarmName(tab.id)));
  const obsolete = [];
  for (const { name } of alarms) {
    if (!name.startsWith(PREFIX)) continue;
    if (!wanted.has(name)) obsolete.push(chrome.alarms.clear(name));
    // Switching between other tabs must not postpone an existing timer.
    else if (!restart) wanted.delete(name);
  }
  await Promise.all(obsolete);
  await Promise.all([...wanted].map(name => chrome.alarms.create(name, { delayInMinutes })));
  notifyPopup();
}

async function syncTab(id) {
  const name = alarmName(id);
  const tab = await getTab(id);
  if (!eligible(tab)) {
    if (await chrome.alarms.clear(name)) notifyPopup();
  } else if (!await chrome.alarms.get(name)) {
    await chrome.alarms.create(name, { delayInMinutes: await delayMinutes() });
    notifyPopup();
  }
}

async function discardIfEligible(id) {
  // Never discard based on the earlier query or the existence of a timer.
  if (!eligible(await getTab(id))) return "skipped";
  try {
    const result = await chrome.tabs.discard(id);
    return result?.discarded ? "frozen" : "failed";
  } catch {
    return "failed"; // Chrome may refuse a discard or the tab may have closed.
  }
}

async function freezeNow() {
  const candidates = (await chrome.tabs.query({})).filter(eligible);
  const results = await Promise.all(candidates.map(tab => discardIfEligible(tab.id)));
  await syncAll();
  return {
    frozen: results.filter(result => result === "frozen").length,
    failed: results.filter(result => result === "failed").length,
  };
}

chrome.runtime.onInstalled.addListener(() => enqueue(() => syncAll(true)));
chrome.runtime.onStartup.addListener(() => enqueue(() => syncAll(true)));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.freezeDelay) enqueue(() => syncAll(true));
});

chrome.tabs.onActivated.addListener(({ tabId }) => enqueue(async () => {
  await chrome.alarms.clear(alarmName(tabId));
  await syncAll();
}));
chrome.tabs.onCreated.addListener(tab => enqueue(() => syncTab(tab.id)));
chrome.tabs.onUpdated.addListener((id, changes) => {
  if (["pinned", "audible", "discarded", "autoDiscardable", "url"].some(key => key in changes)
      || changes.status === "complete") {
    enqueue(() => syncTab(id));
  }
});
chrome.tabs.onRemoved.addListener(id => enqueue(() => chrome.alarms.clear(alarmName(id))));
chrome.tabs.onReplaced.addListener((added, removed) => enqueue(async () => {
  await chrome.alarms.clear(alarmName(removed));
  await syncTab(added);
}));

chrome.alarms.onAlarm.addListener(alarm => {
  const match = /^tab_freeze_(\d+)$/.exec(alarm.name);
  if (!match) return;
  enqueue(async () => {
    // Ignore a late delivery if a newer timer has replaced this one.
    const current = await chrome.alarms.get(alarm.name);
    if (current && current.scheduledTime !== alarm.scheduledTime) return;
    const id = Number(match[1]);
    const result = await discardIfEligible(id);
    if (result === "failed") await syncTab(id);
    notifyPopup();
  });
});

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message?.type !== "freezeNow") return;
  enqueue(freezeNow).then(respond, () => respond({ error: true }));
  return true; // Keep the response channel open during asynchronous discards.
});
