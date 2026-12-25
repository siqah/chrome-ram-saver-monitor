"use strict";

importScripts("domains.js", "pro.js", "policy.js", "forms.js");

const PREFIX = "tab_freeze_";
const SYNC_KEYS = [
  "freezeDelay", "whitelist", "domainDelays", "minTabs", "autoFreeze",
  "keepPatterns", "scheduleEnabled", "scheduleStart", "scheduleEnd",
  "batteryAware", "batteryDelay", "profiles",
];
const sameValue = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const alarmName = id => `${PREFIX}${id}`;
const RESUME = "resume_automation";
const SCHEDULE = "schedule_window";
const FORM_ORIGINS = ["http://*/*", "https://*/*"];

function eligible(tab, prefs) {
  if (!tab || !Number.isInteger(tab.id) || tab.id < 0 || tab.active || tab.discarded ||
      tab.pinned || tab.audible || tab.autoDiscardable === false || tab.pendingUrl ||
      (Number.isInteger(tab.groupId) && tab.groupId !== -1)) return false;
  // A malformed URL is not evidence that a tab is safe to discard.
  const url = parseUrl(tab.url);
  return url !== null && ["http:", "https:", "file:"].includes(url.protocol) &&
    !isProtected(tab.url, prefs.whitelist, prefs.keepPatterns);
}

async function readManaged() {
  if (!chrome.storage.managed?.get) return {};
  try {
    return cleanManaged(await chrome.storage.managed.get(POLICY_KEYS));
  } catch {
    return {};
  }
}

async function readWindowProfiles() {
  try {
    if (chrome.storage.session?.get) {
      const stored = await chrome.storage.session.get("windowProfiles");
      if (stored.windowProfiles && typeof stored.windowProfiles === "object") return stored.windowProfiles;
    }
  } catch { /* Session storage can be unavailable after a crash. */ }
  const stored = await chrome.storage.local.get("windowProfiles");
  return stored.windowProfiles && typeof stored.windowProfiles === "object" ? stored.windowProfiles : {};
}

async function writeWindowProfiles(windowProfiles) {
  if (chrome.storage.session?.set) {
    try {
      await chrome.storage.session.set({ windowProfiles });
      return;
    } catch { /* Fall back to local storage. */ }
  }
  await chrome.storage.local.set({ windowProfiles });
}

async function powerState() {
  try {
    const battery = await navigator.getBattery?.();
    if (!battery) return null;
    return { charging: battery.charging === true, level: battery.level };
  } catch {
    return null;
  }
}

async function settings() {
  const local = await chrome.storage.local.get([
    "freezeDelay", "whitelist", "autoFreeze", "pauseUntil", "minTabs", "domainDelays",
    "keepPatterns", "scheduleEnabled", "scheduleStart", "scheduleEnd",
    "batteryAware", "batteryDelay", "formProtection", "profiles", "workspaces",
  ]);
  const merged = applyPolicy({
    ...local,
    whitelist: local.whitelist === undefined ? DEFAULT_WHITELIST : local.whitelist,
    autoFreeze: local.autoFreeze,
  }, await readManaged());
  if (!Array.isArray(merged.whitelist) || !merged.whitelist.every(domain => typeof domain === "string")) {
    throw new Error("Cannot verify the domain whitelist");
  }
  const delayInMinutes = Number.isInteger(merged.freezeDelay) && merged.freezeDelay >= 1 && merged.freezeDelay <= 120
    ? merged.freezeDelay : 2;
  const scheduleStart = validHour(merged.scheduleStart) ? merged.scheduleStart : 9;
  const scheduleEnd = validHour(merged.scheduleEnd) ? merged.scheduleEnd : 18;
  const scheduleOn = merged.scheduleEnabled === true && inSchedule(new Date(), scheduleStart, scheduleEnd);
  const automatic = merged.autoFreeze !== false && (merged.pauseUntil || 0) <= Date.now()
    && (merged.scheduleEnabled !== true || scheduleOn);
  const power = merged.batteryAware === true ? await powerState() : null;
  return {
    delayInMinutes,
    domainDelays: merged.domainDelays && typeof merged.domainDelays === "object" ? merged.domainDelays : {},
    whitelist: merged.whitelist,
    adminWhitelist: merged.adminWhitelist,
    pauseUntil: merged.pauseUntil || 0,
    minTabs: Number.isInteger(merged.minTabs) && merged.minTabs >= 1 ? merged.minTabs : 1,
    automatic,
    autoFreeze: merged.autoFreeze !== false,
    keepPatterns: cleanPatterns(merged.keepPatterns),
    scheduleEnabled: merged.scheduleEnabled === true,
    scheduleStart,
    scheduleEnd,
    batteryAware: merged.batteryAware === true,
    batteryDelay: Number.isInteger(merged.batteryDelay) && merged.batteryDelay >= 1 && merged.batteryDelay <= 120
      ? merged.batteryDelay : 1,
    formProtection: merged.formProtection === true,
    profiles: cleanProfiles(merged.profiles),
    workspaces: cleanWorkspaces(merged.workspaces),
    windowProfiles: await readWindowProfiles(),
    locked: merged.locked,
    managed: merged.managed,
    onBattery: power ? power.charging === false : false,
  };
}

function prefsForTab(tab, prefs) {
  const profileId = prefs.windowProfiles?.[tab.windowId];
  const profile = prefs.profiles.find(item => item.id === profileId);
  return {
    ...prefs,
    delayInMinutes: profile?.freezeDelay ?? prefs.delayInMinutes,
    minTabs: profile?.minTabs ?? prefs.minTabs,
  };
}

function delayFor(tab, prefs) {
  const scoped = prefsForTab(tab, prefs);
  if (prefs.batteryAware && prefs.onBattery) return prefs.batteryDelay;
  let host = siteHostname(tab.url);
  while (host) {
    const value = scoped.domainDelays[host];
    if (Number.isInteger(value) && value >= 1 && value <= 120) return value;
    const dot = host.indexOf(".");
    if (dot < 0) break;
    host = host.slice(dot + 1);
  }
  return scoped.delayInMinutes;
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
  const stored = await chrome.storage.local.get(["whitelist"]);
  if (stored.whitelist === undefined) await chrome.storage.local.set({ whitelist: DEFAULT_WHITELIST });
  await syncAll(true);
}

// Serialize alarm delivery, bulk freezes and whitelist edits.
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
    await chrome.action.setTitle({
      title: count
        ? `${count} sleeping ${count === 1 ? "tab" : "tabs"}`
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

async function hasFormPermission() {
  if (!chrome.permissions?.contains) return false;
  try {
    return await chrome.permissions.contains({ origins: FORM_ORIGINS });
  } catch {
    return false;
  }
}

async function hasUnsavedForm(tab) {
  if (!tab || !/^https?:/.test(tab.url || "")) return false;
  if (!await hasFormPermission() || !chrome.scripting?.executeScript) return true;
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: pageHasUnsavedInput,
    });
    return result?.result === true;
  } catch {
    // If the page cannot be inspected, keep it loaded.
    return true;
  }
}

async function scheduleBoundary(prefs) {
  const existing = await chrome.alarms.get(SCHEDULE);
  if (!prefs.scheduleEnabled) {
    if (existing) await chrome.alarms.clear(SCHEDULE);
    return;
  }
  const when = nextScheduleBoundary(new Date(), prefs.scheduleStart, prefs.scheduleEnd);
  if (!when) return;
  if (existing?.scheduledTime !== when) await chrome.alarms.create(SCHEDULE, { when });
}

async function syncAll(restart = false) {
  const [tabs, alarms, prefs] = await Promise.all([
    chrome.tabs.query({}), chrome.alarms.getAll(), settings(),
  ]);
  const { automatic, pauseUntil } = prefs;
  const wanted = new Map();
  for (const tab of tabs) {
    const scoped = prefsForTab(tab, prefs);
    const enabled = automatic && tabs.length >= scoped.minTabs;
    if (enabled && eligible(tab, prefs)) wanted.set(alarmName(tab.id), delayFor(tab, prefs));
  }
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
  await scheduleBoundary(prefs);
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
  const scoped = tab ? prefsForTab(tab, prefs) : prefs;
  const open = tab ? (await chrome.tabs.query({})).length : 0;
  if (!prefs.automatic || !eligible(tab, prefs) || (scoped.minTabs > 1 && open < scoped.minTabs)) {
    if (await chrome.alarms.clear(name)) notifyPopup();
  } else if (restart || !await chrome.alarms.get(name)) {
    await chrome.alarms.create(name, { delayInMinutes: delayFor(tab, prefs) });
    notifyPopup();
  }
  await updateBadge();
}

async function discardIfEligible(id, prefs) {
  // Never discard based on the earlier query or the existence of a timer.
  const tab = await getTab(id);
  if (!eligible(tab, prefs)) return "skipped";
  if (prefs.formProtection && await hasUnsavedForm(tab)) return "skipped";
  try {
    const result = await chrome.tabs.discard(id);
    return result?.discarded ? "frozen" : "failed";
  } catch {
    // A tab closed between get() and discard() is not a failed live tab.
    return await getTab(id) ? "failed" : "skipped";
  }
}

async function freezeNow(tabId = null, windowId = null) {
  const query = Number.isInteger(windowId) ? { windowId } : {};
  const [tabs, prefs] = await Promise.all([chrome.tabs.query(query), settings()]);
  const candidates = tabs.filter(tab => (tabId === null || tab.id === tabId) && eligible(tab, prefs));
  const results = await Promise.all(candidates.map(tab => discardIfEligible(tab.id, prefs)));
  const frozen = results.filter(result => result === "frozen").length;
  // A timer failure should not hide confirmed discards.
  const [timers] = await Promise.allSettled([syncAll()]);
  return {
    frozen, failed: results.filter(result => result === "failed").length,
    skipped: results.filter(result => result === "skipped").length,
    timersError: timers.status === "rejected",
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
  const prefs = await settings();
  if (prefs.locked) return { error: true, locked: true };
  const domain = domainFromInput(message.domain);
  if (!domain) return { error: true };
  if (message.type === "removeDomain" && prefs.adminWhitelist.includes(domain)) {
    return { error: true, locked: true };
  }
  const { whitelist = DEFAULT_WHITELIST } = await chrome.storage.local.get("whitelist");
  const next = new Set(Array.isArray(whitelist) ? whitelist : DEFAULT_WHITELIST);
  if (message.type === "addDomain") next.add(domain);
  else next.delete(domain);
  await chrome.storage.local.set({ whitelist: [...next] });
  return { ok: true };
}

async function saveWorkspace(message) {
  const name = typeof message.name === "string" ? message.name.trim().slice(0, 40) : "";
  if (!name) return { error: true };
  const windowId = Number.isInteger(message.windowId) ? message.windowId : undefined;
  const tabs = await chrome.tabs.query(windowId === undefined ? { currentWindow: true } : { windowId });
  const saved = [];
  for (const tab of tabs) {
    const parsed = parseUrl(tab.url);
    if (!parsed || !["http:", "https:", "file:"].includes(parsed.protocol)) continue;
    saved.push({ url: tab.url, title: tab.title || "", pinned: tab.pinned === true });
    if (saved.length >= MAX_WORKSPACE_TABS) break;
  }
  if (!saved.length) return { error: true };
  const prefs = await settings();
  const workspaces = prefs.workspaces.filter(item => item.name !== name);
  workspaces.push({ id: newId("ws"), name, tabs: saved });
  await chrome.storage.local.set({ workspaces: cleanWorkspaces(workspaces) });
  return { ok: true, count: saved.length };
}

async function restoreWorkspace(message) {
  const prefs = await settings();
  const workspace = prefs.workspaces.find(item => item.id === message.id || item.name === message.name);
  if (!workspace) return { error: true };
  const urls = workspace.tabs.map(tab => tab.url);
  const created = await chrome.windows.create({ url: urls });
  const opened = created?.tabs || [];
  for (let index = 0; index < workspace.tabs.length; index++) {
    if (workspace.tabs[index].pinned && opened[index]?.id) {
      try { await chrome.tabs.update(opened[index].id, { pinned: true }); } catch { /* Pinning can fail. */ }
    }
  }
  return { ok: true, restored: urls.length };
}

async function deleteWorkspace(message) {
  const prefs = await settings();
  const workspaces = prefs.workspaces.filter(item => item.id !== message.id && item.name !== message.name);
  await chrome.storage.local.set({ workspaces });
  return { ok: true };
}

async function assignProfile(message) {
  if (!Number.isInteger(message.windowId)) return { error: true };
  const prefs = await settings();
  const windowProfiles = { ...prefs.windowProfiles };
  if (!message.profileId) delete windowProfiles[message.windowId];
  else if (prefs.profiles.some(item => item.id === message.profileId)) {
    windowProfiles[message.windowId] = message.profileId;
  } else return { error: true };
  await writeWindowProfiles(windowProfiles);
  await syncAll(true);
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
  if (area === "managed") {
    enqueue(() => syncAll(true));
    return;
  }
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
  if (area !== "local" && area !== "session") return;
  if (area === "local" && !applyingSync) {
    const outgoing = {};
    for (const key of SYNC_KEYS) if (key in changes && changes[key].newValue !== undefined) outgoing[key] = changes[key].newValue;
    if (Object.keys(outgoing).length && chrome.storage.sync) {
      enqueue(async () => {
        try { await chrome.storage.sync.set(outgoing); } catch { /* Keep the local copy. */ }
      });
    }
  }
  const restart = Boolean(changes.freezeDelay || changes.domainDelays || changes.batteryAware
    || changes.batteryDelay || changes.profiles || changes.windowProfiles);
  if (restart || changes.whitelist || changes.autoFreeze || changes.pauseUntil || changes.minTabs
      || changes.keepPatterns || changes.scheduleEnabled || changes.scheduleStart || changes.scheduleEnd
      || changes.formProtection) {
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
  if (alarm.name === SCHEDULE) {
    enqueue(() => syncAll(true));
    return;
  }
  const match = /^tab_freeze_(\d+)$/.exec(alarm.name);
  if (!match) return;
  enqueue(async () => {
    // Ignore a late delivery if a newer timer has replaced this one.
    const current = await chrome.alarms.get(alarm.name);
    if (current && current.scheduledTime !== alarm.scheduledTime) return;
    const id = Number(match[1]);
    const prefs = await settings();
    const tab = await getTab(id);
    const scoped = tab ? prefsForTab(tab, prefs) : prefs;
    if (!prefs.automatic || (scoped.minTabs > 1 && (await chrome.tabs.query({})).length < scoped.minTabs)) return;
    const result = await discardIfEligible(id, prefs);
    try {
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
    case "saveWorkspace": task = () => saveWorkspace(message); break;
    case "restoreWorkspace": task = () => restoreWorkspace(message); break;
    case "deleteWorkspace": task = () => deleteWorkspace(message); break;
    case "assignProfile": task = () => assignProfile(message); break;
    case "readPolicy": task = async () => {
      const prefs = await settings();
      return {
        locked: prefs.locked, managed: prefs.managed, adminWhitelist: prefs.adminWhitelist,
        whitelist: prefs.whitelist, workspaces: prefs.workspaces, profiles: prefs.profiles,
        windowProfiles: prefs.windowProfiles, freezeDelay: prefs.delayInMinutes,
        minTabs: prefs.minTabs, autoFreeze: prefs.autoFreeze,
      };
    }; break;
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
        const prefs = await settings();
        if (prefs.locked) return;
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
