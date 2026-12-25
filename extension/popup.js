"use strict";

const $ = (selector) => document.querySelector(selector);
const states = { focused: "In front", using: "Loaded", freed: "Sleeping" };
const badges = { ...states, timer: "Sleeps in", protected: "Kept loaded", grouped: "In a group" };
const statusLabel = $("#status");
const delay = $("#delay");
const automatic = $("#automatic");
const freeze = $("#freeze");
const feedback = $("#feedback");
const protect = $("#protect");
const dialog = $("#whitelist");
const domainInput = $("#domain");
const domainFeedback = $("#domain-feedback");
const tabTools = $("#tab-tools");
const toggleTabTools = $("#toggle-tab-tools");
const tabSearch = $("#tab-search");
const tabSort = $("#tab-sort");
let whitelist = DEFAULT_WHITELIST;
let keepPatterns = [];
let adminWhitelist = [];
let locked = false;
let activeUrl = "";
let tabs = [];
let timers = new Map();
let countdownTick;
let filter = null;
let frame = 0;
const revisions = { tabs: 0, preferences: 0 };
const failures = new Set();

function stateOf(tab) {
  // A newly activated tab can still be marked discarded while it reloads.
  if (tab.active) return "focused";
  return tab.discarded ? "freed" : "using";
}

function createRow(name, iconUrl, state) {
  const row = $("#row").content.firstElementChild.cloneNode(true);
  const title = row.querySelector(".name");
  title.textContent = title.title = name;

  const icon = row.querySelector(".icon");
  const initial = [...name.trim()][0]?.toUpperCase() || "•";
  icon.style.setProperty("--hue", (initial.codePointAt(0) * 137) % 360);
  icon.textContent = initial;
  // Avoid contacting sites again just to retrieve their favicons.
  if (iconUrl === "icon48.png" || /^(data:image\/|chrome:\/\/extension-icon\/|chrome-extension:\/\/)/i.test(iconUrl)) {
    const image = new Image();
    image.alt = "";
    image.loading = "lazy";
    image.onerror = () => { icon.textContent = initial; };
    image.src = iconUrl;
    icon.replaceChildren(image);
  }

  const badge = row.querySelector(".badge");
  badge.classList.add(state);
  badge.querySelector("use").setAttribute("href", `#${state}`);
  badge.append(badges[state]);
  return row;
}

function showList(rows, emptyMessage, count = rows.length) {
  const list = $("#tabs ul");
  $("#tabs .count").textContent = count;
  if (!rows.length) {
    const message = document.createElement("li");
    message.textContent = emptyMessage;
    rows.push(message);
  }
  list.replaceChildren(...rows);
}

function actionIcon(href) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", href);
  svg.append(use);
  return svg;
}

function tabAction(row, tab, label, type, icon) {
  const button = document.createElement("button");
  button.title = label;
  button.setAttribute("aria-label", `${label}: ${tab.title || tab.id}`);
  button.className = "tab-action";
  button.append(icon.cloneNode(true));
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type, tabId: tab.id });
      if (!result || result.error) throw new Error("Tab unavailable");
      feedback.textContent = result.restored ? "Tab is awake again." :
        result.frozen ? "That tab is sleeping." : "That tab can’t be slept right now.";
    } catch {
      feedback.textContent = "Couldn’t update that tab.";
    } finally {
      refresh();
    }
  });
  row.append(button);
}

// Tick only the popup's visible list. Chrome owns the deadlines and may
// deliver an alarm late; reaching 0:00 does not mean RAM has been freed.
function updateCountdowns() {
  clearTimeout(countdownTick);
  if (!$("#tabs").open) return;
  const now = Date.now();
  let pending = false;
  for (const label of document.querySelectorAll("#tabs .countdown")) {
    const seconds = Math.max(0, Math.ceil((Number(label.dataset.deadline) - now) / 1000));
    label.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    if (seconds) pending = true;
  }
  if (pending) countdownTick = setTimeout(updateCountdowns, 1000);
}
$("#tabs").addEventListener("toggle", updateCountdowns);

function renderTabs() {
  const failed = failures.has("tabs");
  const protectedSite = isProtected(activeUrl, whitelist, keepPatterns);
  protect.disabled = protectedSite;
  protect.querySelector("span").textContent = protectedSite ? "This site stays loaded" : "Keep this site loaded";
  protect.title = siteHostname(activeUrl) || "Open a website to keep it loaded";
  const counts = { focused: 0, using: 0, freed: 0 };
  for (const tab of tabs) counts[stateOf(tab)]++;
  $("#total").textContent = failed ? "–" : tabs.length;

  for (const [state, count] of Object.entries(counts)) {
    const button = $(`.legend .${state}`);
    button.setAttribute("aria-pressed", filter === state);
    button.querySelector("b").textContent = failed ? "–" : count;
  }

  renderTabList();
  const extras = duplicateExtras(tabs);
  const closer = $("#close-duplicates");
  closer.hidden = extras === 0;
  closer.textContent = extras === 1 ? "Close 1 duplicate tab" : `Close ${extras} duplicate tabs`;
}

function duplicateExtras(list) {
  const groups = new Map();
  for (const tab of list) {
    if (!siteHostname(tab.url)) continue;
    groups.set(tab.url, (groups.get(tab.url) || 0) + 1);
  }
  let extras = 0;
  for (const [url, count] of groups) {
    if (count < 2) continue;
    const group = list.filter(tab => tab.url === url);
    const ranked = [...group].sort((a, b) =>
      Number(b.active) - Number(a.active) || Number(b.pinned) - Number(a.pinned) ||
      Number(b.audible) - Number(a.audible) || a.id - b.id);
    const keep = ranked[0].id;
    extras += group.filter(tab => tab.id !== keep && !tab.active && !tab.pinned && !tab.audible).length;
  }
  return extras;
}

function visibleTabs(query) {
  const duplicates = tabSort.value === "duplicates";
  const copies = new Map();
  if (duplicates) {
    for (const { url } of tabs) {
      if (siteHostname(url)) copies.set(url, (copies.get(url) || 0) + 1);
    }
  }
  const visible = tabs.filter(tab => {
    if (duplicates && !(copies.get(tab.url) > 1)) return false;
    if (filter && stateOf(tab) !== filter) return false;
    return !query || (tab.title || "Untitled tab").toLowerCase().includes(query)
      || siteHostname(tab.url).includes(query);
  }).map(tab => {
    // Timed tabs still use RAM until Chrome confirms the discard.
    const state = stateOf(tab);
    const deadline = timers.get(`tab_freeze_${tab.id}`);
    const timed = state === "using" && Number.isFinite(deadline);
    const protectedTab = isProtected(tab.url, whitelist, keepPatterns);
    const grouped = Number.isInteger(tab.groupId) && tab.groupId !== -1;
    const badge = protectedTab ? "protected" : grouped ? "grouped" : timed ? "timer" : state;
    return { tab, state, deadline, badge };
  });

  // Sort only the filtered copy so switching back restores Chrome's order.
  if (duplicates) {
    visible.sort((a, b) => a.tab.url.localeCompare(b.tab.url));
  } else if (tabSort.value === "inactivity") {
    visible.sort(({ tab: a }, { tab: b }) => Number(a.active) - Number(b.active)
      || (a.lastAccessed ?? Number.MAX_SAFE_INTEGER) - (b.lastAccessed ?? Number.MAX_SAFE_INTEGER));
  } else if (tabSort.value === "status") {
    const rank = { focused: 0, using: 1, timer: 2, freed: 3, grouped: 4, protected: 5 };
    visible.sort((a, b) => rank[a.badge] - rank[b.badge]);
  }
  return visible;
}

function renderTabList() {
  const failed = failures.has("tabs");
  const query = tabSearch.value.trim().toLowerCase();
  const rows = visibleTabs(query).map(({ tab, state, deadline, badge }) => {
    const row = createRow(tab.title || "Untitled tab", tab.favIconUrl, badge);
    if (badge === "timer") {
      const countdown = document.createElement("span");
      countdown.className = "countdown";
      countdown.dataset.deadline = deadline;
      row.querySelector(".badge").append(countdown);
    } else if (badge === "protected") {
      const label = row.querySelector(".badge");
      label.title = `Protected · ${states[state]}`;
      if (state === "freed") label.append(" · sleeping");
    }
    if (state === "freed") tabAction(row, tab, "Wake tab", "restoreTab", actionIcon("#wake"));
    if (state === "using" && badge !== "protected" && badge !== "grouped" && !tab.pinned && !tab.audible &&
        tab.autoDiscardable !== false && /^(https?|file):/.test(tab.url)) {
      tabAction(row, tab, "Sleep tab", "freezeTab", actionIcon("#sleep"));
    }
    row.classList.add("openable");
    row.tabIndex = 0;
    row.title = "Open this tab";
    const openTab = async () => {
      try {
        await chrome.tabs.update(tab.id, { active: true });
        if (Number.isInteger(tab.windowId)) await chrome.windows.update(tab.windowId, { focused: true });
      } catch {
        feedback.textContent = "Couldn’t open that tab.";
      }
    };
    row.addEventListener("click", event => {
      if (!event.target.closest("button")) openTab();
    });
    row.addEventListener("keydown", event => {
      if (event.target !== row || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      openTab();
    });
    return row;
  });
  const duplicates = tabSort.value === "duplicates";
  const empty = duplicates ? "No duplicate pages in this list." : query ? "Nothing matches that search."
    : filter ? "No tabs in this group. Click the group again to show all." : "No open tabs.";
  const count = filter || query || duplicates ? `${rows.length} / ${tabs.length}` : tabs.length;
  showList(rows, failed ? "Couldn’t read tabs. Try refreshing." : empty, failed ? "–" : count);
  updateCountdowns();
}

async function refresh() {
  const revision = ++revisions.tabs;
  try {
    const [items, alarms, active] = await Promise.all([
      chrome.tabs.query({}), chrome.alarms.getAll(), chrome.tabs.query({ active: true, currentWindow: true }),
    ]);
    if (revision !== revisions.tabs) return;
    failures.delete("tabs");
    activeUrl = active[0]?.url || "";
    timers = new Map(alarms.map(alarm => [alarm.name, alarm.scheduledTime]));
    tabs = items.sort((a, b) => Number(b.active) - Number(a.active));
    // Chrome versions before 121 don't expose the last access time.
    tabSort.querySelector('[value="inactivity"]').disabled = !tabs.some(tab => Number.isFinite(tab.lastAccessed));
    renderTabs();
  } catch {
    if (revision !== revisions.tabs) return;
    failures.add("tabs");
    activeUrl = "";
    tabs = [];
    renderTabs();
  }
  statusLabel.className = failures.size ? "error" : "live";
  statusLabel.textContent = failures.size ? "Can’t read" : "Ready";
}

function renderDomains() {
  $("#domain-count").textContent = whitelist.length;
  const tags = whitelist.map(domain => {
    const tag = $("#tag").content.firstElementChild.cloneNode(true);
    const name = tag.querySelector(".name");
    name.textContent = name.title = domain;
    const remove = tag.querySelector("button");
    const admin = adminWhitelist.includes(domain);
    remove.hidden = admin || locked;
    remove.title = admin ? `${domain} is kept loaded by your organization` : `Remove ${domain}`;
    remove.setAttribute("aria-label", remove.title);
    remove.addEventListener("click", async () => {
      domainFeedback.textContent = "";
      try {
        await request("removeDomain", domain);
        domainInput.focus();
      } catch {
        domainFeedback.textContent = "Couldn’t remove that domain. Try again.";
      }
    });
    return tag;
  });
  const list = $("#domains");
  const added = tags.length > list.childElementCount;
  list.replaceChildren(...tags);
  // The worker response can arrive before storage delivers the new list.
  if (dialog.open && added) list.scrollTop = list.scrollHeight;
}

async function loadPreferences() {
  const revision = ++revisions.preferences;
  try {
    const [prefs, policy] = await Promise.all([
      chrome.storage.local.get(["freezeDelay", "whitelist", "autoFreeze", "pauseUntil", "keepPatterns", "profiles"]),
      chrome.runtime.sendMessage({ type: "readPolicy" }).catch(() => null),
    ]);
    if (revision !== revisions.preferences) return;
    const freezeDelay = policy?.freezeDelay ?? prefs.freezeDelay;
    const domains = policy?.whitelist || prefs.whitelist || DEFAULT_WHITELIST;
    keepPatterns = cleanPatterns(prefs.keepPatterns);
    adminWhitelist = policy?.adminWhitelist || [];
    locked = policy?.locked === true;
    if (!Array.isArray(domains) || !domains.every(domain => typeof domain === "string")) {
      throw new Error("Cannot read the domain whitelist");
    }
    const minutes = Number.isInteger(freezeDelay) && freezeDelay >= 1 && freezeDelay <= 120 ? freezeDelay : 2;
    delay.querySelector("[data-custom]")?.remove();
    if (![1, 2, 5, 10].includes(minutes)) {
      const option = new Option(`${minutes} mins`, String(minutes));
      option.dataset.custom = "";
      delay.add(option, delay.lastElementChild);
    }
    delay.value = minutes;
    $("#minutes").value = minutes;
    delay.disabled = locked;
    automatic.checked = (policy?.autoFreeze ?? prefs.autoFreeze) !== false;
    automatic.disabled = locked;
    const paused = automatic.checked && prefs.pauseUntil > Date.now();
    $("#pause").disabled = locked || !automatic.checked;
    $("#managed").hidden = !policy?.managed;
    protect.disabled = locked || isProtected(activeUrl, domains, keepPatterns);
    $("#domain-form").querySelector("button").disabled = locked;
    domainInput.disabled = locked;
    renderProfiles(policy?.profiles || prefs.profiles, {
      ...policy,
      currentWindowId: (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.windowId,
    });
    $("#pause").value = "0";
    $("#pause").hidden = Boolean(paused);
    $("#resume").hidden = !paused;
    if (paused) $("#resume").title = `Paused until ${new Date(prefs.pauseUntil).toLocaleTimeString()}`;
    whitelist = domains;
    renderDomains();
    if (tabs.length) renderTabs();
  } catch {
    if (revision !== revisions.preferences) return;
    delay.disabled = true;
    feedback.textContent = "Couldn’t load settings. Try the refresh button.";
  }
}

async function request(type, domain) {
  const result = await chrome.runtime.sendMessage({ type, domain });
  if (!result || result.error) throw new Error("Worker request failed");
  return result;
}

async function currentWindowId() {
  const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
  return current?.windowId;
}

function renderProfiles(profiles, policy) {
  const select = $("#window-profile");
  const list = cleanProfiles(profiles);
  const selected = policy?.windowProfiles?.[policy.currentWindowId] || "";
  select.replaceChildren(new Option("This window: default", ""));
  for (const profile of list) select.add(new Option(`This window: ${profile.name}`, profile.id));
  select.value = list.some(profile => profile.id === selected) ? selected : "";
  select.hidden = false;
}

async function renderWorkspaces() {
  const policy = await chrome.runtime.sendMessage({ type: "readPolicy" }).catch(() => null);
  const list = $("#workspace-list");
  const rows = (policy?.workspaces || []).map(workspace => {
    const row = document.createElement("li");
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = `${workspace.name} · ${workspace.tabs.length}`;
    const restore = document.createElement("button");
    restore.textContent = "Restore";
    restore.addEventListener("click", async () => {
      $("#workspace-feedback").textContent = "";
      try {
        const result = await chrome.runtime.sendMessage({ type: "restoreWorkspace", id: workspace.id });
        if (!result || result.error) throw new Error("restore failed");
        $("#workspace-feedback").textContent = "Opened that workspace in a new window.";
      } catch {
        $("#workspace-feedback").textContent = "Couldn’t restore that workspace.";
      }
    });
    const remove = document.createElement("button");
    remove.textContent = "Delete";
    remove.addEventListener("click", async () => {
      await chrome.runtime.sendMessage({ type: "deleteWorkspace", id: workspace.id });
      renderWorkspaces();
    });
    row.append(name, restore, remove);
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement("li");
    empty.textContent = "No saved workspaces yet.";
    rows.push(empty);
  }
  list.replaceChildren(...rows);
}

$("#manage").addEventListener("click", () => {
  domainFeedback.textContent = "";
  domainInput.value = "";
  dialog.showModal();
});
$("#close").addEventListener("click", () => dialog.close());
domainInput.addEventListener("input", () => { domainFeedback.textContent = ""; });
$("#domain-form").addEventListener("submit", async event => {
  event.preventDefault();
  domainFeedback.textContent = "";
  const domain = domainFromInput(domainInput.value);
  if (!domain) {
    domainFeedback.textContent = "Enter a site name, like example.com.";
  } else if (whitelist.includes(domain)) {
    domainFeedback.textContent = "That site is already on the list.";
  } else {
    try {
      await request("addDomain", domain);
      domainInput.value = "";
    } catch {
      domainFeedback.textContent = "Couldn’t save that site. Try again.";
    }
  }
  domainInput.focus();
});

protect.addEventListener("click", async () => {
  feedback.textContent = "";
  try {
    const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
    const domain = domainFromInput(siteHostname(current?.url));
    if (!domain) {
      feedback.textContent = "Open a normal website first.";
      return;
    }
    await request("addDomain", domain);
    feedback.textContent = "This site and its subdomains will stay loaded.";
  } catch {
    feedback.textContent = "Couldn’t keep this site loaded. Try again.";
  }
});

async function setAutomation(minutes = 0) {
  if (locked) return loadPreferences();
  automatic.disabled = true;
  feedback.textContent = "";
  try {
    await chrome.storage.local.set({
      autoFreeze: automatic.checked, pauseUntil: minutes ? Date.now() + minutes * 60000 : 0,
    });
  } catch {
    feedback.textContent = "Couldn’t save that setting.";
  }
  await loadPreferences();
}
automatic.addEventListener("change", () => setAutomation());
$("#pause").addEventListener("change", () => setAutomation(Number($("#pause").value)));
$("#resume").addEventListener("click", () => setAutomation());

async function saveDelay(minutes) {
  if (locked) return loadPreferences();
  delay.disabled = true;
  feedback.textContent = "";
  try {
    await chrome.storage.local.set({ freezeDelay: minutes });
  } catch {
    feedback.textContent = "Couldn’t save the delay. Try again.";
  }
  await loadPreferences();
}
delay.addEventListener("change", () => {
  if (delay.value !== "custom") return saveDelay(Number(delay.value));
  $("#custom-delay").returnValue = "";
  $("#custom-delay").showModal();
});
$("#custom-delay").addEventListener("close", () => {
  if ($("#custom-delay").returnValue === "save") saveDelay($("#minutes").valueAsNumber);
  else loadPreferences();
});

$("#close-duplicates").addEventListener("click", async () => {
  const button = $("#close-duplicates");
  button.disabled = true;
  feedback.textContent = "";
  try {
    const { closed } = await request("closeDuplicates");
    feedback.textContent = closed === 1 ? "Closed 1 duplicate tab." :
      closed ? `Closed ${closed} duplicate tabs.` : "No duplicate tabs could be closed.";
  } catch {
    feedback.textContent = "Couldn’t close duplicate tabs. Try again.";
  } finally {
    button.disabled = false;
    refresh();
  }
});

async function sleepTabs(type, extra = {}) {
  freeze.disabled = true;
  $("#freeze-window").disabled = true;
  feedback.textContent = "Looking for tabs that can sleep…";
  try {
    const result = await chrome.runtime.sendMessage({ type, ...extra });
    if (!result || result.error) throw new Error("Worker request failed");
    const { frozen, failed, timersError } = result;
    if (timersError) feedback.textContent = `${frozen} put to sleep. Some timers couldn’t be set.`;
    else if (failed) feedback.textContent = `${frozen} put to sleep. Chrome couldn’t sleep ${failed}.`;
    else if (frozen) feedback.textContent = frozen === 1 ? "1 tab is sleeping." : `${frozen} tabs are sleeping.`;
    else feedback.textContent = "No background tabs can sleep right now.";
  } catch {
    feedback.textContent = "Couldn’t sleep those tabs. Try again.";
  } finally {
    freeze.disabled = false;
    $("#freeze-window").disabled = false;
    refresh();
  }
}
freeze.addEventListener("click", () => sleepTabs("freezeNow"));
$("#freeze-window").addEventListener("click", async () => {
  const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!Number.isInteger(current?.windowId)) {
    feedback.textContent = "Couldn’t tell which window is open.";
    return;
  }
  sleepTabs("freezeWindow", { windowId: current.windowId });
});

function refreshAll() {
  feedback.textContent = "";
  loadPreferences();
  refresh();
}

function updateTabView() {
  renderTabList();
  $("#tabs ul").scrollTop = 0;
}

toggleTabTools.addEventListener("click", () => {
  tabTools.hidden = !tabTools.hidden;
  toggleTabTools.setAttribute("aria-expanded", !tabTools.hidden);
  if (!tabTools.hidden) {
    tabSearch.focus();
  } else if (tabSearch.value) {
    tabSearch.value = "";
    updateTabView();
  }
});
tabSearch.addEventListener("input", updateTabView);
tabSort.addEventListener("change", updateTabView);

for (const [state, label] of Object.entries(states)) {
  const button = $(`.legend .${state}`);
  button.title = `Show only: ${label}`;
  button.addEventListener("click", () => {
    filter = filter === state ? null : state;
    $("#tabs").open = true;
    renderTabs();
    $("#tabs ul").scrollTop = 0;
  });
}

function currentTheme() {
  return document.documentElement.dataset.theme ||
    (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
}

function syncThemeButton() {
  const next = currentTheme() === "light" ? "dark" : "light";
  const button = $("#theme");
  button.querySelector("use").setAttribute("href", next === "dark" ? "#moon" : "#sun");
  button.title = button.ariaLabel = `Switch to ${next} theme`;
}

$("#theme").addEventListener("click", async () => {
  try {
    await chrome.storage.local.set({ theme: currentTheme() === "light" ? "dark" : "light" });
  } catch {
    feedback.textContent = "Couldn’t change the theme.";
  }
});

const refreshButton = $("#refresh");
refreshButton.addEventListener("click", () => {
  refreshButton.classList.add("spinning");
  refreshAll();
});
refreshButton.addEventListener("animationend", () => refreshButton.classList.remove("spinning"));

// Coalesce bursts of tab events; no polling and no background wake-ups.
function scheduleTabs() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    refresh();
  });
}
for (const event of ["onCreated", "onRemoved", "onActivated", "onMoved", "onAttached", "onReplaced"]) {
  chrome.tabs[event].addListener(scheduleTabs);
}
chrome.tabs.onUpdated.addListener((_id, changes) => {
  if (["title", "discarded", "favIconUrl", "url", "groupId"].some(key => key in changes)) scheduleTabs();
});
chrome.runtime.onMessage.addListener(message => {
  if (message?.type === "timersChanged") scheduleTabs();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.theme) syncThemeButton();
  if (changes.freezeDelay || changes.whitelist || changes.autoFreeze || changes.pauseUntil
      || changes.keepPatterns || changes.profiles || changes.workspaces) loadPreferences();
});
$("#workspaces").addEventListener("click", () => {
  $("#workspace-feedback").textContent = "";
  $("#workspace-name").value = "";
  $("#workspace-dialog").showModal();
  renderWorkspaces();
});
$("#close-workspaces").addEventListener("click", () => $("#workspace-dialog").close());
$("#workspace-form").addEventListener("submit", async event => {
  event.preventDefault();
  $("#workspace-feedback").textContent = "";
  try {
    const result = await chrome.runtime.sendMessage({
      type: "saveWorkspace",
      name: $("#workspace-name").value,
      windowId: await currentWindowId(),
    });
    if (!result || result.error) throw new Error("save failed");
    $("#workspace-name").value = "";
    $("#workspace-feedback").textContent = result.count === 1 ? "Saved 1 tab." : `Saved ${result.count} tabs.`;
    renderWorkspaces();
  } catch {
    $("#workspace-feedback").textContent = "Couldn’t save this window.";
  }
});
$("#window-profile").addEventListener("change", async () => {
  try {
    const result = await chrome.runtime.sendMessage({
      type: "assignProfile",
      windowId: await currentWindowId(),
      profileId: $("#window-profile").value,
    });
    if (!result || result.error) throw new Error("profile failed");
    feedback.textContent = $("#window-profile").value ? "This window is using that profile." : "This window is using the default delay.";
  } catch {
    feedback.textContent = "Couldn’t change this window’s profile.";
    loadPreferences();
  }
});

matchMedia("(prefers-color-scheme: light)").addEventListener("change", syncThemeButton);
syncThemeButton();
refreshAll();
