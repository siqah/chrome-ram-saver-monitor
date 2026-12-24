"use strict";

// Settings are persisted on explicit submission. A fresh read after each
// change keeps this page in step with edits from the popup.
(() => {
  const card = document.createElement("section");
  card.className = "card";
  card.id = "rules";
  card.innerHTML = `
    <h2>Automatic freezing</h2>
    <div class="profiles" role="group" aria-label="Performance profiles"></div>
    <p>Only run automatic discards when this many tabs are open across all windows. Manual controls stay available.</p>
    <form id="limits">
      <label>Minimum tabs <input name="minimum" type="number" min="1" max="5000" required></label>
      <label>Delay (minutes) <input name="minutes" type="number" min="1" max="120" required></label>
      <button>Save</button>
    </form>
    <h3>Site delays</h3>
    <p>The closest matching domain wins. Whitelisted sites are always skipped.</p>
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
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.minTabs || changes.freezeDelay || changes.domainDelays)) refresh();
  });
  refresh();
})();
