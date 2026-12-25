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
    <p>Save or restore the delay, site list, Pro rules, and window profiles.</p>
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

  const extra = document.createElement("section");
  extra.className = "card";
  extra.id = "pro-rules";
  extra.innerHTML = `
    <h2>Pro rules</h2>
    <p>These rules sit on top of the normal timer. Manual sleep still works when a schedule is closed.</p>
    <form id="schedule">
      <label><input name="enabled" type="checkbox"> Sleep on a daily schedule</label>
      <label>From <input name="start" type="number" min="0" max="23" required> :00</label>
      <label>Until <input name="end" type="number" min="0" max="23" required> :00</label>
      <button>Save schedule</button>
    </form>
    <form id="battery">
      <label><input name="aware" type="checkbox"> Use a shorter delay on battery</label>
      <label>Battery delay <input name="minutes" type="number" min="1" max="120" required></label>
      <button>Save battery rule</button>
    </form>
    <form id="forms">
      <label><input name="protect" type="checkbox"> Keep tabs with unfinished forms loaded</label>
      <button>Save form rule</button>
    </form>
    <h3>Regex site rules</h3>
    <p>A tab stays loaded when its full address matches one of these patterns.</p>
    <form id="pattern-form">
      <input name="pattern" aria-label="Regular expression" placeholder="https://docs\\.example\\.com/" required>
      <button>Add pattern</button>
    </form>
    <ul id="patterns"></ul>
    <output id="pro-status" role="status"></output>`;
  document.querySelector("main").append(extra);
  const proStatus = extra.querySelector("#pro-status");

  const profileCard = document.createElement("section");
  profileCard.className = "card";
  profileCard.id = "window-profiles";
  profileCard.innerHTML = `
    <h2>Window profiles</h2>
    <p>Give a window its own delay and minimum tab count. Choose the profile from the popup.</p>
    <form id="profile-form">
      <input name="name" aria-label="Profile name" placeholder="Focus" maxlength="40" required>
      <input name="minutes" aria-label="Delay" type="number" min="1" max="120" placeholder="Min" required>
      <input name="minimum" aria-label="Minimum tabs" type="number" min="1" max="5000" placeholder="Tabs" required>
      <button>Add profile</button>
    </form>
    <ul id="profile-list"></ul>
    <output id="profile-status" role="status"></output>`;
  document.querySelector("main").append(profileCard);

  const workspaceCard = document.createElement("section");
  workspaceCard.className = "card";
  workspaceCard.id = "workspaces";
  workspaceCard.innerHTML = `
    <h2>Workspaces</h2>
    <p>Saved tab sets stay on this device. Restore opens them in a new window.</p>
    <ul id="workspace-list"></ul>
    <output id="workspace-status" role="status"></output>`;
  document.querySelector("main").append(workspaceCard);

  const team = document.createElement("section");
  team.className = "card";
  team.id = "team-policy";
  team.innerHTML = `
    <h2>Team policy</h2>
    <p>On a managed Chrome install, an administrator can keep sites loaded and lock sleeping settings.</p>
    <p id="policy-state">No organization policy is applied on this browser.</p>
    <ul id="admin-sites"></ul>`;
  document.querySelector("main").append(team);

  async function saveLocal(prefs, status = proStatus) {
    try {
      await chrome.storage.local.set(prefs);
      status.textContent = "Saved.";
    } catch {
      status.textContent = "Could not save settings.";
    }
  }

  extra.querySelector("#schedule").onsubmit = event => {
    event.preventDefault();
    const form = event.target;
    saveLocal({
      scheduleEnabled: form.elements.enabled.checked,
      scheduleStart: form.elements.start.valueAsNumber,
      scheduleEnd: form.elements.end.valueAsNumber,
    });
  };
  extra.querySelector("#battery").onsubmit = event => {
    event.preventDefault();
    const form = event.target;
    saveLocal({
      batteryAware: form.elements.aware.checked,
      batteryDelay: form.elements.minutes.valueAsNumber,
    });
  };
  extra.querySelector("#forms").onsubmit = async event => {
    event.preventDefault();
    const protect = event.target.elements.protect.checked;
    if (protect) {
      try {
        const granted = await chrome.permissions.request({ origins: ["http://*/*", "https://*/*"] });
        if (!granted) {
          proStatus.textContent = "Chrome needs permission to check pages for unfinished forms.";
          event.target.elements.protect.checked = false;
          return;
        }
      } catch {
        proStatus.textContent = "Couldn’t ask Chrome for page access.";
        return;
      }
    }
    saveLocal({ formProtection: protect });
  };
  extra.querySelector("#pattern-form").onsubmit = async event => {
    event.preventDefault();
    const pattern = safePattern(event.target.elements.pattern.value);
    if (!pattern) {
      proStatus.textContent = "Enter a shorter, valid pattern.";
      return;
    }
    const { keepPatterns = [] } = await chrome.storage.local.get("keepPatterns");
    await saveLocal({ keepPatterns: cleanPatterns([...keepPatterns, pattern]) });
    event.target.reset();
  };
  profileCard.querySelector("#profile-form").onsubmit = async event => {
    event.preventDefault();
    const form = event.target;
    const { profiles = [] } = await chrome.storage.local.get("profiles");
    const next = cleanProfiles([...profiles, {
      id: newId("pf"),
      name: form.elements.name.value,
      freezeDelay: form.elements.minutes.valueAsNumber,
      minTabs: form.elements.minimum.valueAsNumber,
    }]);
    await saveLocal({ profiles: next }, profileCard.querySelector("#profile-status"));
    form.reset();
  };

  async function refreshExtras() {
    try {
      const prefs = await chrome.storage.local.get([
        "scheduleEnabled", "scheduleStart", "scheduleEnd", "batteryAware", "batteryDelay",
        "formProtection", "keepPatterns", "profiles", "workspaces",
      ]);
      const schedule = extra.querySelector("#schedule");
      schedule.elements.enabled.checked = prefs.scheduleEnabled === true;
      schedule.elements.start.value = validHour(prefs.scheduleStart) ? prefs.scheduleStart : 9;
      schedule.elements.end.value = validHour(prefs.scheduleEnd) ? prefs.scheduleEnd : 18;
      const battery = extra.querySelector("#battery");
      battery.elements.aware.checked = prefs.batteryAware === true;
      battery.elements.minutes.value = prefs.batteryDelay ?? 1;
      extra.querySelector("#forms").elements.protect.checked = prefs.formProtection === true;
      extra.querySelector("#patterns").replaceChildren(...cleanPatterns(prefs.keepPatterns).map(pattern => {
        const row = document.createElement("li");
        const remove = document.createElement("button");
        remove.textContent = "Remove";
        remove.onclick = async () => {
          const { keepPatterns = [] } = await chrome.storage.local.get("keepPatterns");
          await saveLocal({ keepPatterns: cleanPatterns(keepPatterns).filter(item => item !== pattern) });
        };
        row.append(`${pattern} `, remove);
        return row;
      }));
      profileCard.querySelector("#profile-list").replaceChildren(...cleanProfiles(prefs.profiles).map(profile => {
        const row = document.createElement("li");
        const remove = document.createElement("button");
        remove.textContent = "Remove";
        remove.onclick = async () => {
          const { profiles = [] } = await chrome.storage.local.get("profiles");
          await saveLocal({ profiles: cleanProfiles(profiles).filter(item => item.id !== profile.id) },
            profileCard.querySelector("#profile-status"));
        };
        row.append(`${profile.name} · ${profile.freezeDelay} min · ${profile.minTabs}+ tabs `, remove);
        return row;
      }));
      const workspaces = cleanWorkspaces(prefs.workspaces);
      const workspaceStatus = workspaceCard.querySelector("#workspace-status");
      workspaceCard.querySelector("#workspace-list").replaceChildren(...(workspaces.length ? workspaces : [{ empty: true }]).map(workspace => {
        const row = document.createElement("li");
        if (workspace.empty) {
          row.textContent = "No saved workspaces yet.";
          return row;
        }
        const restore = document.createElement("button");
        restore.textContent = "Restore";
        restore.onclick = async () => {
          const result = await chrome.runtime.sendMessage({ type: "restoreWorkspace", id: workspace.id });
          workspaceStatus.textContent = result?.error ? "Couldn’t restore that workspace." : "Opened that workspace in a new window.";
        };
        const remove = document.createElement("button");
        remove.textContent = "Delete";
        remove.onclick = async () => {
          await chrome.runtime.sendMessage({ type: "deleteWorkspace", id: workspace.id });
        };
        row.append(`${workspace.name} · ${workspace.tabs.length} tabs `, restore, remove);
        return row;
      }));
      let managed = {};
      try { managed = await chrome.storage.managed.get(["whitelist", "lockedSettings", "autoFreeze", "freezeDelay", "minTabs"]); }
      catch { managed = {}; }
      const policy = cleanManaged(managed);
      const applied = Object.keys(policy).length > 0;
      team.querySelector("#policy-state").textContent = applied
        ? (policy.lockedSettings ? "Your organization is managing and locking these settings." : "Your organization is managing some of these settings.")
        : "No organization policy is applied on this browser.";
      team.querySelector("#admin-sites").replaceChildren(...(policy.whitelist || []).map(domain => {
        const row = document.createElement("li");
        row.textContent = domain;
        return row;
      }));
      const locked = policy.lockedSettings === true;
      for (const field of document.querySelectorAll("#rules input, #rules button, #schedule input, #schedule button, #battery input, #battery button, #forms input, #forms button, #pattern-form input, #pattern-form button, #patterns button, #profile-form input, #profile-form button, #profile-list button")) {
        field.disabled = locked;
      }
    } catch {
      proStatus.textContent = "Could not read the extra rules.";
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.minTabs || changes.freezeDelay || changes.domainDelays
        || changes.scheduleEnabled || changes.scheduleStart || changes.scheduleEnd
        || changes.batteryAware || changes.batteryDelay || changes.formProtection
        || changes.keepPatterns || changes.profiles || changes.workspaces)) {
      refresh();
      refreshExtras();
    }
    if (area === "managed") refreshExtras();
  });
  refresh();
  refreshExtras();
})();
