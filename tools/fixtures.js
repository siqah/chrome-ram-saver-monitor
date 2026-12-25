// Local UI fixture, never shipped in the unpacked extension.
(() => {
  const svg = content => "data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${content}</svg>`
  );
  const tabs = [
    {
      title: "My Drive - Google Drive", active: true, url: "https://drive.google.com/drive",
      lastAccessed: Date.now(),
      favIconUrl: svg(`<path fill="#14ae60" d="M0 16 8 2h8L4 23Z"/>
        <path fill="#ffca28" d="M8 2h8l8 14-4 7Z"/><path fill="#448aff" d="M0 16h24l-4 7H4Z"/>
        <path fill="#067e48" d="m8 2 4 7 4-7Z"/><path fill="#1967d2" d="M0 16h8l-4 7Z"/>
        <path fill="#ea4335" d="M16 16h8l-4 7Z"/>`),
    },
    {
      title: "GitHub - microsoft/vscode: Visual Studio Code", url: "https://github.com/microsoft/vscode",
      lastAccessed: Date.now() - 30000,
      favIconUrl: svg(`<circle cx="12" cy="12" r="12" fill="white"/>
        <path fill="#15161e" d="M9 24v-3q-4 1-5-2l-2-2q2 0 3 1 1 2 4 1l1-2q-6-1-6-6 0-2 2-4L6 4l4 1h4l4-1v3q2 2 2 4 0 5-6 6l1 2v5Z"/>`),
    },
    {
      title: "Design System – Figma", url: "https://www.figma.com/design",
      lastAccessed: Date.now() - 90000,
      favIconUrl: svg(`<path fill="#f24e1e" d="M12 0H8a4 4 0 1 0 0 8h4Z"/>
        <path fill="#ff7262" d="M12 0h4a4 4 0 1 1 0 8h-4Z"/>
        <path fill="#a259ff" d="M12 8H8a4 4 0 1 0 0 8h4Z"/>
        <circle cx="16" cy="12" r="4" fill="#1abcfe"/>
        <path fill="#0acf83" d="M12 16H8a4 4 0 1 0 4 4Z"/>`),
    },
    {
      title: "Lofi Hip Hop Radio - YouTube", discarded: true, url: "https://www.youtube.com",
      lastAccessed: Date.now() - 480000,
      favIconUrl: svg(`<rect y="3.5" width="24" height="17" rx="5" fill="#ff1234"/>
        <path fill="white" d="M10 8v8l7-4Z"/>`),
    },
    {
      title: "GitHub - microsoft/vscode again", url: "https://github.com/microsoft/vscode",
      lastAccessed: Date.now() - 120000,
    },
    {
      title: "Inbox (12) - Gmail", discarded: true, url: "https://mail.google.com",
      lastAccessed: Date.now() - 240000,
      favIconUrl: svg(`<path fill="#4285f4" d="M0 7v14h5V10Z"/><path fill="#34a853" d="M24 7v14h-5V10Z"/>
        <path fill="#ea4335" d="M0 7q0-6 5-3l7 5 7-5q5-3 5 3v2l-12 9L0 9Z"/>
        <path fill="#fbbc04" d="M19 4q5-3 5 3v2l-5 4Z"/><path fill="#c5221f" d="M5 4Q0 1 0 7v2l5 4Z"/>`),
    },
  ];
  const listeners = new EventTarget();
  const api = methods => new Proxy(methods, {
    get: (target, key) => target[key] ?? { addListener: fn => listeners.addEventListener(key, fn) },
  });
  // Simulate a one-shot alarm in the sample page only. The actual MV3
  // worker always uses chrome.alarms, including when its popup is closed.
  const preferences = JSON.parse(localStorage.getItem("previewSettings")) ?? {
    freezeDelay: 2, whitelist: ["localhost", "127.0.0.1", "figma.com"],
  };
  const subscribers = new Set();
  function save(values) {
    const changes = {};
    for (const [key, newValue] of Object.entries(values)) {
      changes[key] = { oldValue: preferences[key], newValue };
    }
    Object.assign(preferences, values);
    localStorage.setItem("previewSettings", JSON.stringify(preferences));
    for (const listener of subscribers) listener(changes, "local");
    if (changes.freezeDelay || changes.whitelist || changes.autoFreeze || changes.pauseUntil) schedule();
  }
  const eligible = tab => !tab.active && !tab.discarded && !isWhitelisted(tab.url, preferences.whitelist);
  let timer;
  let scheduledTime;
  function freezeSamples(only) {
    const candidates = tabs.filter((tab, index) => (only === undefined || only === index) && eligible(tab));
    for (const tab of candidates) tab.discarded = true;
    listeners.dispatchEvent(new Event("onActivated"));
    return { frozen: candidates.length, failed: 0 };
  }
  function schedule() {
    window.clearTimeout(timer);
    scheduledTime = null;
    listeners.dispatchEvent(new Event("onActivated"));
    if (preferences.autoFreeze === false) return;
    if (preferences.pauseUntil > Date.now()) {
      timer = window.setTimeout(() => save({ pauseUntil: 0 }), preferences.pauseUntil - Date.now());
      return;
    }
    const delay = preferences.freezeDelay * 60000;
    scheduledTime = Date.now() + delay;
    timer = window.setTimeout(freezeSamples, delay);
  }
  schedule();
  const preview = {
    runtime: api({
      id: "monitor",
      sendMessage: async ({ type, domain, tabId, name, id, windowId, profileId }) => {
        if (type === "readPolicy") {
          return {
            locked: false, managed: false, adminWhitelist: [],
            whitelist: preferences.whitelist, workspaces: preferences.workspaces || [],
            profiles: preferences.profiles || [], windowProfiles: preferences.windowProfiles || {},
            freezeDelay: preferences.freezeDelay, minTabs: preferences.minTabs ?? 1,
            autoFreeze: preferences.autoFreeze !== false,
          };
        }
        if (type === "saveWorkspace") {
          const tabsSaved = tabs.filter(tab => tab.url?.startsWith("http")).map(tab => ({
            url: tab.url, title: tab.title || "", pinned: tab.pinned === true,
          }));
          const workspaces = [...(preferences.workspaces || []).filter(item => item.name !== name), {
            id: `ws_${Date.now()}`, name, tabs: tabsSaved,
          }];
          save({ workspaces });
          return { ok: true, count: tabsSaved.length };
        }
        if (type === "restoreWorkspace") return { ok: true, restored: 1 };
        if (type === "deleteWorkspace") {
          save({ workspaces: (preferences.workspaces || []).filter(item => item.id !== id) });
          return { ok: true };
        }
        if (type === "assignProfile") {
          save({ windowProfiles: { ...(preferences.windowProfiles || {}), [windowId || 1]: profileId } });
          return { ok: true };
        }
        if (type === "freezeTab") return freezeSamples(tabId);
        if (type === "restoreTab") {
          tabs.forEach((tab, id) => { tab.active = id === tabId; });
          tabs[tabId].discarded = false;
          schedule();
          return { restored: true };
        }
        if (type === "freezeNow") return freezeSamples();
        if (type === "freezeWindow") return freezeSamples();
        if (type === "closeDuplicates") {
          const seen = new Set();
          let closed = 0;
          for (let id = tabs.length - 1; id >= 0; id--) {
            const tab = tabs[id];
            if (!tab.url?.startsWith("http")) continue;
            if (seen.has(tab.url) && !tab.active && !tab.pinned && !tab.audible) {
              tabs.splice(id, 1);
              closed++;
            } else seen.add(tab.url);
          }
          schedule();
          return { closed };
        }
        const next = new Set(preferences.whitelist);
        if (type === "addDomain") next.add(domain);
        else if (type === "removeDomain") next.delete(domain);
        save({ whitelist: [...next] });
        return { ok: true };
      },
    }),
    storage: {
      local: { get: async () => structuredClone(preferences), set: async values => save(values) },
      managed: { get: async () => ({}) },
      onChanged: { addListener: fn => subscribers.add(fn) },
    },
    permissions: { request: async () => true, contains: async () => true },
    alarms: {
      getAll: async () => tabs.flatMap((tab, id) =>
        scheduledTime && eligible(tab) ? [{ name: `tab_freeze_${id}`, scheduledTime }] : []),
    },
    tabs: api({
      query: async query => tabs.map((tab, id) => ({ id, windowId: 1, active: false, discarded: false, ...tab }))
        .filter(tab => !query.active || tab.active),
      update: async (id, changes) => {
        if (changes.active) tabs.forEach((tab, index) => { tab.active = index === id; });
        Object.assign(tabs[id], changes);
        listeners.dispatchEvent(new Event("onActivated"));
        return tabs[id];
      },
    }),
    windows: { update: async () => ({}) },
  };
  // A normal web page cannot query Chrome's private extension APIs.
  Object.assign(window.chrome ??= {}, preview);
})();
