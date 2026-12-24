"use strict";

// Settings are persisted on explicit submission. A fresh read after each
// change keeps this page in step with edits from the popup.
(() => {
  const card = document.createElement("section");
  card.className = "card";
  card.id = "rules";
  card.innerHTML = `
    <h2>Automatic sleeping</h2>
    <div class="profiles" role="group" aria-label="Presets"></div>
    <p>Only sleep tabs on a timer when at least this many tabs are open. The buttons in the popup still work.</p>
    <form id="limits">
      <label>Minimum tabs <input name="minimum" type="number" min="1" max="5000" required></label>
      <label>Delay (minutes) <input name="minutes" type="number" min="1" max="120" required></label>
      <button>Save</button>
    </form>
    <h3>Site delays</h3>
    <p>A more specific site wins. Sites you chose to keep loaded are never slept.</p>
    <form id="site-delay">
      <input name="site" aria-label="Domain" placeholder="example.com" required>
      <input name="minutes" aria-label="Minutes" type="number" min="1" max="120" placeholder="Min" required>
      <button>Set delay</button>
    </form>
    <ul id="site-delays"></ul>
    <output role="status"></output>`;
  document.querySelector("main").append(card);
  const limits = card.querySelector("#limits");
  const output = card.querySelector("output");
  const profiles = [
    ["Conservative", 15, 12],
    ["Balanced", 5, 6],
    ["Aggressive", 1, 3],
  ];
  for (const [label, freezeDelay, minTabs] of profiles) {
    const button = document.createElement("button");
    button.textContent = label;
    button.title = `${freezeDelay} min · ${minTabs}+ tabs`;
    button.onclick = () => save({ freezeDelay, minTabs });
    card.querySelector(".profiles").append(button);
  }

  async function save(prefs) {
    try {
      await chrome.storage.local.set(prefs);
      output.textContent = "Saved.";
    } catch {
      output.textContent = "Could not save settings.";
    }
  }
  limits.onsubmit = event => {
    event.preventDefault();
    save({ minTabs: limits.elements.minimum.valueAsNumber, freezeDelay: limits.elements.minutes.valueAsNumber });
  };
  const sites = card.querySelector("#site-delay");
  async function updateSite(domain, minutes) {
    try {
      const { domainDelays = {} } = await chrome.storage.local.get("domainDelays");
      if (minutes) domainDelays[domain] = minutes;
      else delete domainDelays[domain];
      await save({ domainDelays });
    } catch {
      output.textContent = "Could not read settings.";
    }
  }
  sites.onsubmit = event => {
    event.preventDefault();
    const domain = domainFromInput(sites.elements.site.value);
    if (!domain) {
      output.textContent = "Enter a valid site.";
      return;
    }
    updateSite(domain, sites.elements.minutes.valueAsNumber);
    sites.reset();
  };
  async function refresh() {
    try {
      const prefs = await chrome.storage.local.get(["minTabs", "freezeDelay", "domainDelays"]);
      limits.elements.minimum.value = prefs.minTabs ?? 1;
      limits.elements.minutes.value = prefs.freezeDelay ?? 2;
      card.querySelectorAll(".profiles button").forEach((button, index) => {
        const [, delay, count] = profiles[index];
        button.setAttribute("aria-pressed", delay === prefs.freezeDelay && count === prefs.minTabs);
      });
      const rows = Object.entries(prefs.domainDelays ?? {}).map(([domain, minutes]) => {
        const row = document.createElement("li");
        const remove = document.createElement("button");
        remove.textContent = "Remove";
        remove.onclick = () => updateSite(domain);
        row.append(`${domain} · ${minutes} min `, remove);
        return row;
      });
      card.querySelector("ul").replaceChildren(...rows);
    } catch {
      output.textContent = "Could not read settings.";
    }
  }
  const backup = document.createElement("section");
  backup.className = "card";
  backup.innerHTML = `
    <h2>Settings file</h2>
    <p>Save or restore the delay, site list, and per-site delays. The RAM estimate stays on this computer.</p>
    <div class="backup-actions">
      <button id="export-settings" type="button">Save settings file</button>
      <label class="file">Load settings file <input id="import-settings" type="file" accept="application/json,.json"></label>
    </div>
    <output id="backup-status" role="status"></output>`;
  document.querySelector("main").append(backup);
  const backupStatus = backup.querySelector("#backup-status");
  backup.querySelector("#export-settings").onclick = async () => {
    try {
      const prefs = await chrome.storage.local.get(BACKUP_KEYS);
      const blob = new Blob([JSON.stringify(backupFrom(prefs), null, 2)], { type: "application/json" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "ram-saver-settings.json";
      link.click();
      URL.revokeObjectURL(link.href);
      backupStatus.textContent = "Settings file saved.";
    } catch {
      backupStatus.textContent = "Couldn’t save the settings file.";
    }
  };
  backup.querySelector("#import-settings").onchange = async event => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const parsed = settingsFromBackup(JSON.parse(await file.text()));
      if (!parsed || !Object.keys(parsed).length) throw new Error("Empty settings file");
      await chrome.storage.local.set(parsed);
      backupStatus.textContent = "Settings restored.";
    } catch {
      backupStatus.textContent = "That file isn’t a RAM Saver settings file.";
    }
  };

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.minTabs || changes.freezeDelay || changes.domainDelays)) refresh();
  });
  refresh();
})();
