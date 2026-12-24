"use strict";

importScripts("domains.js");

const PREFIX = "tab_freeze_";
const SYNC_KEYS = ["freezeDelay", "whitelist", "domainDelays", "minTabs", "autoFreeze"];
const sameValue = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const alarmName = id => `${PREFIX}${id}`;
const SAVED_MB_PER_TAB = 150;
const RESUME = "resume_automation";

function eligible(tab, whitelist) {
  if (!tab || !Number.isInteger(tab.id) || tab.id < 0 || tab.active || tab.discarded ||
      tab.pinned || tab.audible || tab.autoDiscardable === false || tab.pendingUrl ||
      (Number.isInteger(tab.groupId) && tab.groupId !== -1)) return false;
  // A malformed URL is not evidence that a tab is safe to discard.
  const url = parseUrl(tab.url);
  return url !== null && ["http:", "https:", "file:"].includes(url.protocol) &&
    !isWhitelisted(url, whitelist);
}

async function settings() {
  const { freezeDelay, whitelist = DEFAULT_WHITELIST, autoFreeze = true, pauseUntil = 0, minTabs = 1, domainDelays = {} } =
    await chrome.storage.local.get(["freezeDelay", "whitelist", "autoFreeze", "pauseUntil", "minTabs", "domainDelays"]);
  if (!Array.isArray(whitelist) || !whitelist.every(domain => typeof domain === "string")) {
    throw new Error("Cannot verify the domain whitelist");
  }
  const delayInMinutes = Number.isInteger(freezeDelay) && freezeDelay >= 1 && freezeDelay <= 120 ? freezeDelay : 2;
  return { delayInMinutes, domainDelays, whitelist, pauseUntil, minTabs, automatic: autoFreeze === true && pauseUntil <= Date.now() };
}

function delayFor(tab, { domainDelays, delayInMinutes }) {
  let host = siteHostname(tab.url);
  while (host) {
    const value = domainDelays[host];
    if (Number.isInteger(value) && value >= 1 && value <= 120) return value;
    const dot = host.indexOf(".");
    if (dot < 0) break;
    host = host.slice(dot + 1);
  }
  return delayInMinutes;
}

async function pullSync() {
  if (!chrome.storage.sync) return;
  const [synced, local] = await Promise.all([
    chrome.storage.sync.get(SYNC_KEYS),
    chrome.storage.local.get(SYNC_KEYS),
  ]);
  const incoming = {};
  const outgoing = {};
  for (const key of SYNC_KEYS) {
    if (synced[key] !== undefined && !sameValue(synced[key], local[key])) incoming[key] = synced[key];
    else if (local[key] !== undefined && synced[key] === undefined) outgoing[key] = local[key];
  }
  if (Object.keys(incoming).length) {
    applyingSync = true;
    try { await chrome.storage.local.set(incoming); }
    finally { applyingSync = false; }
  }
  if (Object.keys(outgoing).length) {
    try { await chrome.storage.sync.set(outgoing); } catch { /* Sync can be over quota. */ }
  }
}

let applyingSync = false;

async function initialize() {
  await pullSync();
  const stored = await chrome.storage.local.get(["whitelist", "totalSavedMB"]);
  const defaults = {};
  if (stored.whitelist === undefined) defaults.whitelist = DEFAULT_WHITELIST;
  if (stored.totalSavedMB === undefined) defaults.totalSavedMB = 0;
  if (Object.keys(defaults).length) await chrome.storage.local.set(defaults);
  await syncAll(true);
}

// Serialize alarm delivery, bulk freezes, whitelist edits and counter resets.
// Only Chrome holds persistent state; the queue can go away when idle.
let pending = Promise.resolve();
function enqueue(task) {
  const job = pending.then(() => task());
  pending = job.catch(() => console.warn("Tab freeze operation failed."));
  return job;
}

function notifyPopup() {
  // Alarms have no create/clear event. Usually there is no popup listening.
  chrome.runtime.sendMessage({ type: "timersChanged" }).catch(() => {});
}

async function updateBadge() {
  if (!chrome.action?.setBadgeText) return;
  try {
    const tabs = await chrome.tabs.query({ discarded: true });
    const count = tabs.length;
    await chrome.action.setBadgeBackgroundColor({ color: "#3f6b45" });
    await chrome.action.setBadgeText({ text: count ? String(count) : "" });
    const { totalSavedMB } = await chrome.storage.local.get("totalSavedMB");
    const saved = Number.isSafeInteger(totalSavedMB) && totalSavedMB > 0 ? totalSavedMB : 0;
    const estimate = saved >= 1024 ? `${(saved / 1024).toFixed(1)} GB` : `${saved} MB`;
    await chrome.action.setTitle({
      title: count
        ? `${count} sleeping ${count === 1 ? "tab" : "tabs"} · about ${estimate} freed`
        : "Chrome RAM Saver & Monitor",
    });
  } catch {
    // A badge failure should not interrupt freezing.
  }
}

async function getTab(id) {
  try {
    return await chrome.tabs.get(id);
  } catch {
    return null; // The tab may have closed or been replaced.
  }
}

async function syncAll(restart = false) {
  const [tabs, alarms, prefs] = await Promise.all([
    chrome.tabs.query({}), chrome.alarms.getAll(), settings(),
  ]);
  const { whitelist, automatic, pauseUntil, minTabs } = prefs;
  const enabled = automatic && tabs.length >= minTabs;
  const wanted = new Map(tabs.filter(tab => enabled && eligible(tab, whitelist))
    .map(tab => [alarmName(tab.id), delayFor(tab, prefs)]));
  const obsolete = [];
  for (const { name } of alarms) {
    if (!name.startsWith(PREFIX)) continue;
    if (!wanted.has(name)) obsolete.push(chrome.alarms.clear(name));
    // Switching between other tabs must not postpone an existing timer.
    else if (!restart) wanted.delete(name);
  }
  await Promise.all(obsolete);
  const resume = alarms.find(alarm => alarm.name === RESUME);
  if (pauseUntil > Date.now()) {
    if (resume?.scheduledTime !== pauseUntil) await chrome.alarms.create(RESUME, { when: pauseUntil });
  } else if (resume) await chrome.alarms.clear(RESUME);
  // Don't start another queued operation while some timer writes are still
  // in flight, even if Chrome rejects one (for example at its alarm limit).
  const created = await Promise.allSettled(
    [...wanted].map(([name, delayInMinutes]) => chrome.alarms.create(name, { delayInMinutes }))
  );
  notifyPopup();
  await updateBadge();
  if (created.some(result => result.status === "rejected")) {
    throw new Error("Some tab timers could not be created");
  }
}

async function syncTab(id, restart = false) {
  const name = alarmName(id);
  const [tab, prefs] = await Promise.all([getTab(id), settings()]);
  const { whitelist, automatic, minTabs } = prefs;
  if (!automatic || !eligible(tab, whitelist) || (minTabs > 1 && (await chrome.tabs.query({})).length < minTabs)) {
    if (await chrome.alarms.clear(name)) notifyPopup();
  } else if (restart || !await chrome.alarms.get(name)) {
    await chrome.alarms.create(name, { delayInMinutes: delayFor(tab, prefs) });
    notifyPopup();
  }
  await updateBadge();
}

async function discardIfEligible(id, whitelist) {
  // Never discard based on the earlier query or the existence of a timer.
  if (!eligible(await getTab(id), whitelist)) return "skipped";
  try {
    const result = await chrome.tabs.discard(id);
    return result?.discarded ? "frozen" : "failed";
  } catch {
    // A tab closed between get() and discard() is not a failed live tab.
    return await getTab(id) ? "failed" : "skipped";
  }
}

async function announce(count) {
  if (!count || !chrome.notifications?.create) return;
  try {
    await chrome.notifications.create(`slept-${Date.now()}`, {
      type: "basic",
      iconUrl: "icon128.png",
      title: "RAM Saver",
      message: count === 1 ? "1 tab is sleeping." : `${count} tabs are sleeping.`,
    });
  } catch {
    // A blocked notification should not undo a successful discard.
  }
}

function dayKey(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

async function recordSavings(count) {
  if (!count) return;
  const { totalSavedMB, savingsByDay = {} } = await chrome.storage.local.get(["totalSavedMB", "savingsByDay"]);
  const previous = Number.isSafeInteger(totalSavedMB) && totalSavedMB >= 0 ? totalSavedMB : 0;
  const history = savingsByDay && typeof savingsByDay === "object" && !Array.isArray(savingsByDay) ? { ...savingsByDay } : {};
  const today = dayKey();
  const earlier = Number.isSafeInteger(history[today]) && history[today] >= 0 ? history[today] : 0;
  history[today] = earlier + count * SAVED_MB_PER_TAB;
  const kept = Object.fromEntries(Object.entries(history).sort(([a], [b]) => a.localeCompare(b)).slice(-14));
  await chrome.storage.local.set({ totalSavedMB: previous + count * SAVED_MB_PER_TAB, savingsByDay: kept });
  await updateBadge();
}

async function freezeNow(tabId = null, windowId = null) {
  const query = Number.isInteger(windowId) ? { windowId } : {};
  const [tabs, { whitelist }] = await Promise.all([chrome.tabs.query(query), settings()]);
  const candidates = tabs.filter(tab => (tabId === null || tab.id === tabId) && eligible(tab, whitelist));
  const results = await Promise.all(candidates.map(tab => discardIfEligible(tab.id, whitelist)));
  const frozen = results.filter(result => result === "frozen").length;
  // Neither bookkeeping failure should hide confirmed discards or prevent
  // the other operation (e.g. restoring timers after a storage write fails).
  const [savings, timers] = await Promise.allSettled([recordSavings(frozen), syncAll()]);
  await announce(frozen);
  return {
    frozen, failed: results.filter(result => result === "failed").length,
    savingsError: savings.status === "rejected", timersError: timers.status === "rejected",
  };
}

function duplicateExtras(tabs) {
  const groups = new Map();
  for (const tab of tabs) {
    if (!Number.isInteger(tab.id) || tab.id < 0 || !siteHostname(tab.url)) continue;
    if (!groups.has(tab.url)) groups.set(tab.url, []);
    groups.get(tab.url).push(tab);
  }
  const extras = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const ranked = [...group].sort((a, b) =>
      Number(b.active) - Number(a.active) || Number(b.pinned) - Number(a.pinned) ||
      Number(b.audible) - Number(a.audible) || a.id - b.id);
    const keep = ranked[0].id;
    for (const tab of group) {
      // Keep the tab in front, and leave pinned or audible copies alone.
      if (tab.id !== keep && !tab.active && !tab.pinned && !tab.audible) extras.push(tab.id);
    }
  }
  return extras;
}

async function closeDuplicates() {
  const extras = duplicateExtras(await chrome.tabs.query({}));
  let closed = 0;
  for (const id of extras) {
    try {
      await chrome.tabs.remove(id);
      closed++;
    } catch {
      // The tab may already have been closed.
    }
  }
  await syncAll();
  return { closed };
}

async function editWhitelist(message) {
  const domain = domainFromInput(message.domain);
  if (!domain) return { error: true };
  const { whitelist } = await settings();
  const next = new Set(whitelist);
  if (message.type === "addDomain") next.add(domain);
  else next.delete(domain);
  await chrome.storage.local.set({ whitelist: [...next] });
  return { ok: true };
}

async function installMenu() {
  if (!chrome.contextMenus) return;
  await chrome.contextMenus.removeAll();
  const items = [
    ["sleep-tab", "Sleep this tab"],
    ["wake-tab", "Wake this tab"],
    ["keep-site", "Keep this site loaded"],
  ];
  for (const [id, title] of items) {
    chrome.contextMenus.create({ id, title, contexts: ["page", "action"] });
  }
}

chrome.runtime.onInstalled.addListener(() => enqueue(async () => {
  await installMenu();
  await initialize();
}));
chrome.runtime.onStartup.addListener(() => enqueue(async () => {
  await installMenu();
  await initialize();
}));

if (chrome.contextMenus?.onClicked) {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab || !Number.isInteger(tab.id)) return;
    if (info.menuItemId === "sleep-tab") enqueue(() => freezeNow(tab.id));
    if (info.menuItemId === "wake-tab") enqueue(() => restoreTab(tab.id));
    if (info.menuItemId === "keep-site") {
      enqueue(() => editWhitelist({ type: "addDomain", domain: siteHostname(tab.url) }));
    }
  });
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync") {
    const incoming = {};
    for (const key of SYNC_KEYS) if (key in changes) incoming[key] = changes[key].newValue;
    if (Object.keys(incoming).length) {
      enqueue(async () => {
        applyingSync = true;
        try { await chrome.storage.local.set(incoming); }
        finally { applyingSync = false; }
      });
    }
    return;
  }
  if (area !== "local") return;
  if (!applyingSync) {
    const outgoing = {};
    for (const key of SYNC_KEYS) if (key in changes && changes[key].newValue !== undefined) outgoing[key] = changes[key].newValue;
    if (Object.keys(outgoing).length && chrome.storage.sync) {
      enqueue(async () => {
        try { await chrome.storage.sync.set(outgoing); } catch { /* Keep the local copy. */ }
      });
    }
  }
  const restart = Boolean(changes.freezeDelay || changes.domainDelays);
  if (restart || changes.whitelist || changes.autoFreeze || changes.pauseUntil || changes.minTabs) {
    enqueue(() => syncAll(restart));
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => enqueue(async () => {
  await chrome.alarms.clear(alarmName(tabId));
  await syncAll();
}));
chrome.tabs.onCreated.addListener(() => enqueue(syncAll));
chrome.tabs.onUpdated.addListener((id, changes) => {
  if (["pinned", "audible", "discarded", "autoDiscardable", "url", "groupId"].some(key => key in changes)
      || changes.status === "complete") {
    enqueue(() => syncTab(id, "url" in changes));
  }
});
chrome.tabs.onRemoved.addListener(() => enqueue(async () => {
  await syncAll();
  await updateBadge();
}));
chrome.tabs.onReplaced.addListener((added, removed) => enqueue(async () => {
  await chrome.alarms.clear(alarmName(removed));
  await syncTab(added);
}));

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === RESUME) {
    enqueue(async () => {
      const { pauseUntil } = await settings();
      if (pauseUntil && pauseUntil <= Date.now()) await chrome.storage.local.set({ pauseUntil: 0 });
      else await syncAll();
    });
    return;
  }
  const match = /^tab_freeze_(\d+)$/.exec(alarm.name);
  if (!match) return;
  enqueue(async () => {
    // Ignore a late delivery if a newer timer has replaced this one.
    const current = await chrome.alarms.get(alarm.name);
    if (current && current.scheduledTime !== alarm.scheduledTime) return;
    const id = Number(match[1]);
    const { whitelist, automatic, minTabs } = await settings();
    if (!automatic || (minTabs > 1 && (await chrome.tabs.query({})).length < minTabs)) return;
    const result = await discardIfEligible(id, whitelist);
    try {
      if (result === "frozen") {
        await recordSavings(1);
        await announce(1);
      }
      if (result === "failed") await syncTab(id);
    } finally {
      notifyPopup();
      await updateBadge();
    }
  });
});

async function restoreTab(id) {
  const tab = await getTab(id);
  if (!tab?.discarded) return { restored: false };
  await chrome.tabs.update(id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  return { restored: true };
}

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  let task;
  switch (message?.type) {
    case "restoreTab":
      if (!Number.isInteger(message.tabId)) return;
      task = () => restoreTab(message.tabId);
      break;
    case "freezeTab":
      if (!Number.isInteger(message.tabId)) return;
      task = () => freezeNow(message.tabId);
      break;
    case "freezeNow": task = () => freezeNow(); break;
    case "freezeWindow":
      if (!Number.isInteger(message.windowId)) return;
      task = () => freezeNow(null, message.windowId);
      break;
    case "closeDuplicates": task = closeDuplicates; break;
    case "addDomain":
    case "removeDomain": task = () => editWhitelist(message); break;
    case "resetSavings":
      task = async () => {
        await chrome.storage.local.set({ totalSavedMB: 0, savingsByDay: {} });
        await updateBadge();
        return { ok: true };
      };
      break;
    default: return;
  }
  enqueue(task).then(respond, () => respond({ error: true }));
  return true; // Keep the response channel open while the operation completes.
});

if (chrome.commands?.onCommand) {
  chrome.commands.onCommand.addListener(command => {
    if (command === "sleep-background") enqueue(() => freezeNow());
    if (command === "pause-sleeping") {
      enqueue(async () => {
        const { autoFreeze = true, pauseUntil = 0 } = await chrome.storage.local.get(["autoFreeze", "pauseUntil"]);
        const paused = autoFreeze !== false && pauseUntil > Date.now();
        await chrome.storage.local.set({
          autoFreeze: true,
          pauseUntil: paused ? 0 : Date.now() + 30 * 60000,
        });
      });
    }
  });
}

if (chrome.permissions) importScripts("memory.js");
