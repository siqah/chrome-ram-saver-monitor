"use strict";

const $ = (selector) => document.querySelector(selector);
const states = { focused: "In front", using: "Loaded", freed: "Sleeping" };
const badges = { ...states, timer: "Sleeps in", protected: "Kept loaded", grouped: "In a group" };
const statusLabel = $("#status");
const delay = $("#delay");
const automatic = $("#automatic");
const freeze = $("#freeze");
const feedback = $("#feedback");
const reset = $("#reset");
const protect = $("#protect");
const dialog = $("#whitelist");
const domainInput = $("#domain");
const domainFeedback = $("#domain-feedback");
const tabTools = $("#tab-tools");
const toggleTabTools = $("#toggle-tab-tools");
const tabSearch = $("#tab-search");
const tabSort = $("#tab-sort");
let whitelist = DEFAULT_WHITELIST;
let activeUrl = "";
let tabs = [];
let timers = new Map();
let countdownTick;
let filter = null;
let frame = 0;
const revisions = { tabs: 0, extensions: 0, preferences: 0, savings: 0 };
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
  if (state) {
    badge.classList.add(state);
    badge.querySelector("use").setAttribute("href", `#${state}`);
    badge.append(badges[state]);
  } else {
    badge.classList.add("enabled");
    badge.textContent = "Enabled";
  }
  return row;
}

function showList(id, rows, emptyMessage, count = rows.length) {
  const list = $(`#${id} ul`);
  $(`#${id} .count`).textContent = count;
  if (!rows.length) {
    const message = document.createElement("li");
    message.textContent = emptyMessage;
    rows.push(message);
  }
  list.replaceChildren(...rows);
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
      refresh("tabs");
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
  const protectedSite = isWhitelisted(activeUrl, whitelist);
  protect.disabled = protectedSite;
  protect.querySelector("span").textContent = protectedSite ? "This site stays loaded" : "Keep this site loaded";
  protect.title = siteHostname(activeUrl) || "Open a website to keep it loaded";
  const counts = { focused: 0, using: 0, freed: 0 };
  for (const tab of tabs) counts[stateOf(tab)]++;
  $("#total").textContent = failed ? "–" : tabs.length;

  // Scale the gaps down for small slices so a rare state is still visible.
  let offset = 0;
  for (const [state, count] of Object.entries(counts)) {
    const button = $(`.legend .${state}`);
    button.setAttribute("aria-pressed", filter === state);
    button.querySelector("b").textContent = failed ? "–" : count;
    const size = tabs.length ? count / tabs.length * 100 : 0;
    const gap = size === 100 ? 0 : Math.min(1.25, size / 3);
    const circle = $(`.chart .${state}`);
    circle.style.strokeDasharray = `${size - gap} 101`;
    circle.style.strokeDashoffset = -(offset + gap / 2);
    offset += size;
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
    const protectedTab = isWhitelisted(tab.url, whitelist);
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
    if (state === "freed") tabAction(row, tab, "Wake tab", "restoreTab", $("#refresh svg"));
    if (state === "using" && badge !== "protected" && badge !== "grouped" && !tab.pinned && !tab.audible &&
        tab.autoDiscardable !== false && /^(https?|file):/.test(tab.url)) {
      tabAction(row, tab, "Sleep tab", "freezeTab", $("#optimization svg"));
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
  showList("tabs", rows, failed ? "Couldn’t read tabs. Try refreshing." : empty, failed ? "–" : count);
  updateCountdowns();
}

function renderExtensions(items) {
  const rows = items.filter(ext => ext.enabled && ext.type === "extension")
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(ext => {
      const icons = [...(ext.icons || [])].sort((a, b) => a.size - b.size);
      const icon = icons.find(item => item.size >= 32) || icons.at(-1);
      const url = ext.id === chrome.runtime.id ? "icon48.png" : icon?.url;
      return createRow(ext.name, url);
    });
  showList("extensions", rows, "No enabled extensions.");
}

async function refresh(id) {
  const revision = ++revisions[id];
  const isTabs = id === "tabs";
  try {
    const [items, alarms, active] = await Promise.all(isTabs
      ? [chrome.tabs.query({}), chrome.alarms.getAll(), chrome.tabs.query({ active: true, currentWindow: true })]
      : [chrome.management.getAll()]);
    if (revision !== revisions[id]) return;
    failures.delete(id);
    if (isTabs) {
      activeUrl = active[0]?.url || "";
      timers = new Map(alarms.map(alarm => [alarm.name, alarm.scheduledTime]));
      tabs = items.sort((a, b) => Number(b.active) - Number(a.active));
      // Chrome versions before 121 don't expose the last access time.
      tabSort.querySelector('[value="inactivity"]').disabled = !tabs.some(tab => Number.isFinite(tab.lastAccessed));
      renderTabs();
    } else {
      renderExtensions(items);
    }
  } catch {
    if (revision !== revisions[id]) return;
    failures.add(id);
    if (isTabs) {
      activeUrl = "";
      tabs = [];
      renderTabs();
    } else {
      showList(id, [], "Couldn’t read extensions. Try refreshing.", "–");
    }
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
    remove.title = `Remove ${domain}`;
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

function formatSaved(total) {
  if (!Number.isSafeInteger(total) || total < 0) total = 0;
  return total >= 1024 ? `${(total / 1024).toFixed(2)} GB` : `${total} MB`;
}

function renderSavings(total, history = {}) {
  $("#saved").textContent = formatSaved(total);
  reset.disabled = !Number.isSafeInteger(total) || total <= 0;
  const now = new Date();
  const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const today = history && Number.isSafeInteger(history[key]) ? history[key] : 0;
  $("#today-saved").textContent = today ? `Today ${formatSaved(today)}` : "";
}

async function loadPreferences() {
  const revision = ++revisions.preferences;
  const savingsRevision = revisions.savings;
  try {
    const prefs = await chrome.storage.local.get(["freezeDelay", "whitelist", "totalSavedMB", "savingsByDay", "autoFreeze", "pauseUntil"]);
    if (revision !== revisions.preferences) return;
    const { freezeDelay, totalSavedMB, whitelist: domains = DEFAULT_WHITELIST } = prefs;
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
    delay.disabled = false;
    automatic.checked = prefs.autoFreeze !== false;
    automatic.disabled = false;
    const paused = automatic.checked && prefs.pauseUntil > Date.now();
    $("#pause").disabled = !automatic.checked;
    $("#pause").value = "0";
    $("#pause").hidden = Boolean(paused);
    $("#resume").hidden = !paused;
    if (paused) $("#resume").title = `Paused until ${new Date(prefs.pauseUntil).toLocaleTimeString()}`;
    whitelist = domains;
    renderDomains();
    // An alarm or reset can update the counter while this read is in flight.
    if (savingsRevision === revisions.savings) renderSavings(totalSavedMB, prefs.savingsByDay);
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

reset.addEventListener("click", async () => {
  reset.disabled = true;
  feedback.textContent = "";
  try {
    await request("resetSavings");
  } catch {
    reset.disabled = false;
    feedback.textContent = "Couldn’t reset the estimate. Try again.";
  }
});

async function setAutomation(minutes = 0) {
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
    refresh("tabs");
  }
});

async function sleepTabs(type, extra = {}) {
  freeze.disabled = true;
  $("#freeze-window").disabled = true;
  feedback.textContent = "Looking for tabs that can sleep…";
  try {
    const result = await chrome.runtime.sendMessage({ type, ...extra });
    if (!result || result.error) throw new Error("Worker request failed");
    const { frozen, failed, savingsError, timersError } = result;
    if (savingsError && timersError) feedback.textContent = `${frozen} put to sleep. The estimate and timers didn’t update.`;
    else if (savingsError) feedback.textContent = `${frozen} put to sleep. Couldn’t save the estimate.`;
    else if (timersError) feedback.textContent = `${frozen} put to sleep. Some timers couldn’t be set.`;
    else if (failed) feedback.textContent = `${frozen} put to sleep. Chrome couldn’t sleep ${failed}.`;
    else if (frozen) feedback.textContent = frozen === 1 ? "1 tab is sleeping." : `${frozen} tabs are sleeping.`;
    else feedback.textContent = "No background tabs can sleep right now.";
  } catch {
    feedback.textContent = "Couldn’t sleep those tabs. Try again.";
  } finally {
    freeze.disabled = false;
    $("#freeze-window").disabled = false;
    refresh("tabs");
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
  refresh("tabs");
  refresh("extensions");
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

$("#theme").addEventListener("click", async () => {
  const light = document.documentElement.dataset.theme === "light" ||
    (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: light)").matches);
  try {
    await chrome.storage.local.set({ theme: light ? "dark" : "light" });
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
    refresh("tabs");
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
  if (changes.totalSavedMB || changes.savingsByDay) {
    revisions.savings++;
    chrome.storage.local.get(["totalSavedMB", "savingsByDay"]).then(prefs => {
      renderSavings(prefs.totalSavedMB, prefs.savingsByDay);
    }).catch(() => {});
  }
  if (changes.freezeDelay || changes.whitelist || changes.autoFreeze || changes.pauseUntil) loadPreferences();
});
for (const event of ["onInstalled", "onUninstalled", "onEnabled", "onDisabled"]) {
  chrome.management[event].addListener(() => refresh("extensions"));
}
refreshAll();
