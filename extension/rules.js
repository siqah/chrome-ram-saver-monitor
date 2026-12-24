"use strict";

// Settings are persisted on explicit submission. A fresh read after each
// change keeps this page in step with edits from the popup.
(() => {
  const card = document.createElement("section");
  card.className = "card";
  card.id = "rules";
  card.innerHTML = `
    <h2>Automatic freezing</h2>
    <p>Only run automatic discards when this many tabs are open across all windows. Manual controls stay available.</p>
    <form id="limits">
      <label>Minimum tabs <input name="minimum" type="number" min="1" max="5000" required></label>
      <label>Delay (minutes) <input name="minutes" type="number" min="1" max="120" required></label>
      <button>Save</button>
    </form>
    <output role="status"></output>`;
  document.querySelector("main").append(card);
  const limits = card.querySelector("#limits");
  const output = card.querySelector("output");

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
  async function refresh() {
    try {
      const prefs = await chrome.storage.local.get(["minTabs", "freezeDelay"]);
      limits.elements.minimum.value = prefs.minTabs ?? 1;
      limits.elements.minutes.value = prefs.freezeDelay ?? 2;
    } catch {
      output.textContent = "Could not read settings.";
    }
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.minTabs || changes.freezeDelay)) refresh();
  });
  refresh();
})();
