"use strict";

const $ = (selector) => document.querySelector(selector);
const states = { focused: "Focused", using: "Using RAM", freed: "RAM Freed" };
const statusLabel = $("#status");
const delay = $("#delay");
const freeze = $("#freeze");
const feedback = $("#feedback");
let tabs = [];
let timers = new Set();
let filter = null;
let frame = 0;
const revisions = { tabs: 0, extensions: 0 };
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
    badge.append(state === "timer" ? "Timer Active" : states[state]);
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
  list.tabIndex = list.scrollHeight > list.clientHeight ? 0 : -1;
}

function renderTabs() {
  const failed = failures.has("tabs");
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

  const visible = tabs.filter(tab => !filter || stateOf(tab) === filter);
  const rows = visible.map(tab => {
    // Timed tabs still use RAM until Chrome confirms the discard.
    const state = stateOf(tab);
    const timed = state === "using" && timers.has(`tab_freeze_${tab.id}`);
    return createRow(tab.title || "Untitled tab", tab.favIconUrl, timed ? "timer" : state);
  });
  const empty = filter ? "No matching tabs. Select the filter again to clear." : "No open tabs.";
  const count = filter ? `${rows.length} / ${tabs.length}` : tabs.length;
  showList("tabs", rows, failed ? "Couldn’t read tabs. Try refreshing." : empty, failed ? "–" : count);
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
    const [items, alarms] = await Promise.all(isTabs
      ? [chrome.tabs.query({}), chrome.alarms.getAll()]
      : [chrome.management.getAll()]);
    if (revision !== revisions[id]) return;
    failures.delete(id);
    if (isTabs) {
      timers = new Set(alarms.map(alarm => alarm.name));
      tabs = items.sort((a, b) => Number(b.active) - Number(a.active));
      renderTabs();
    } else {
      renderExtensions(items);
    }
  } catch {
    if (revision !== revisions[id]) return;
    failures.add(id);
    if (isTabs) {
      tabs = [];
      renderTabs();
    } else {
      showList(id, [], "Couldn’t read extensions. Try refreshing.", "–");
    }
  }
  statusLabel.className = failures.size ? "error" : "live";
  statusLabel.textContent = failures.size ? "Unavailable" : "Live";
}

async function loadDelay() {
  try {
    const { freezeDelay } = await chrome.storage.local.get("freezeDelay");
    delay.value = [1, 2, 5, 10].includes(freezeDelay) ? freezeDelay : 2;
    delay.disabled = false;
  } catch {
    delay.disabled = true;
    feedback.textContent = "Couldn’t load the delay. Try refreshing.";
  }
}

delay.addEventListener("change", async () => {
  delay.disabled = true;
  feedback.textContent = "";
  try {
    await chrome.storage.local.set({ freezeDelay: Number(delay.value) });
    delay.disabled = false;
  } catch {
    feedback.textContent = "Couldn’t save the delay. Try again.";
    await loadDelay();
  }
});

freeze.addEventListener("click", async () => {
  freeze.disabled = true;
  feedback.textContent = "Checking background tabs…";
  try {
    const result = await chrome.runtime.sendMessage({ type: "freezeNow" });
    if (!result || result.error) throw new Error("Freeze request failed");
    const { frozen, failed } = result;
    if (failed) feedback.textContent = `${frozen} frozen. Chrome couldn’t discard ${failed}.`;
    else if (frozen) feedback.textContent = `${frozen} ${frozen === 1 ? "tab" : "tabs"} frozen.`;
    else feedback.textContent = "No eligible background tabs.";
  } catch {
    feedback.textContent = "Couldn’t freeze tabs. Try again.";
  } finally {
    freeze.disabled = false;
    refresh("tabs");
  }
});

function refreshAll() {
  feedback.textContent = "";
  loadDelay();
  refresh("tabs");
  refresh("extensions");
}

for (const [state, label] of Object.entries(states)) {
  const button = $(`.legend .${state}`);
  button.title = `Toggle filter: ${label}`;
  button.addEventListener("click", () => {
    filter = filter === state ? null : state;
    $("#tabs").open = true;
    renderTabs();
    $("#tabs ul").scrollTop = 0;
  });
}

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
  if (["title", "discarded", "favIconUrl", "url"].some(key => key in changes)) scheduleTabs();
});
chrome.runtime.onMessage.addListener(message => {
  if (message?.type === "timersChanged") scheduleTabs();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.freezeDelay) loadDelay();
});
for (const event of ["onInstalled", "onUninstalled", "onEnabled", "onDisabled"]) {
  chrome.management[event].addListener(() => refresh("extensions"));
}
refreshAll();
