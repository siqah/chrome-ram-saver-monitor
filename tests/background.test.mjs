import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../extension/background.js", import.meta.url), "utf8");
const scripts = Object.fromEntries(["domains.js", "pro.js", "policy.js", "forms.js"].map(name => [
  name, readFileSync(new URL(`../extension/${name}`, import.meta.url), "utf8"),
]));
const domains = scripts["domains.js"];

function browser(...initialTabs) {
  const tabs = new Map(initialTabs.map(tab => [tab.id, { url: "https://example.org", ...tab }]));
  const alarms = new Map();
  const discards = [];
  const settings = {};
  let clock = 0;
  let context;
  const event = () => ({
    addListener(fn) { this.dispatch = fn; },
    async emit(...args) {
      this.dispatch(...args);
      await drain();
    },
  });
  async function drain() {
    // Storage changes can enqueue more work during an operation.
    let last;
    do {
      last = vm.runInContext("pending", context);
      await last;
    } while (last !== vm.runInContext("pending", context));
  }
  const chrome = {
    storage: {
      local: {
        get: async () => structuredClone(settings),
        set: async values => {
          const changes = {};
          for (const [key, value] of Object.entries(values)) {
            changes[key] = { oldValue: settings[key], newValue: value };
          }
          Object.assign(settings, structuredClone(values));
          chrome.storage.onChanged.dispatch(changes, "local");
        },
      },
      onChanged: event(),
    },
    runtime: {
      onInstalled: event(), onStartup: event(), onMessage: event(),
      sendMessage: async () => {},
    },
    commands: { onCommand: event() },
    contextMenus: {
      items: [],
      onClicked: event(),
      removeAll: async () => { chrome.contextMenus.items = []; },
      create: item => { chrome.contextMenus.items.push(item); },
    },
    action: {
      badge: "",
      title: "",
      setBadgeText: async ({ text }) => { chrome.action.badge = text; },
      setBadgeBackgroundColor: async () => {},
      setTitle: async ({ title }) => { chrome.action.title = title; },
    },
    alarms: {
      onAlarm: event(),
      create: async (name, { delayInMinutes, when }) => {
        alarms.set(name, { name, scheduledTime: when ?? ++clock + delayInMinutes * 60000 });
      },
      get: async name => alarms.get(name),
      getAll: async () => [...alarms.values()],
      clear: async name => alarms.delete(name),
    },
    windows: {
      update: async () => {},
      create: async ({ url }) => ({
        id: 99,
        tabs: (Array.isArray(url) ? url : [url]).map((href, index) => {
          const id = 1000 + index;
          tabs.set(id, { id, url: href, windowId: 99, active: index === 0 });
          return tabs.get(id);
        }),
      }),
    },
    navigator: {},
    permissions: {
      contains: async () => chrome.permissions.granted,
      granted: false,
    },
    scripting: {
      executeScript: async () => [{ result: chrome.scripting.dirty === true }],
      dirty: false,
    },
    tabs: {
      onCreated: event(), onUpdated: event(), onRemoved: event(), onActivated: event(), onReplaced: event(),
      query: async (filter = {}) => structuredClone([...tabs.values()].filter(tab =>
        Object.entries(filter).every(([key, value]) => tab[key] === value))),
      get: async id => {
        if (!tabs.has(id)) throw new Error("Tab closed");
        return { ...tabs.get(id) };
      },
      update: async (id, changes) => Object.assign(tabs.get(id), changes),
      discard: async id => {
        discards.push(id);
        return Object.assign(tabs.get(id), { discarded: true });
      },
      remove: async id => {
        if (!tabs.delete(id)) throw new Error("Tab closed");
      },
    },
  };
  function loadWorker() {
    context = vm.createContext({ chrome, console, URL, navigator: chrome.navigator, importScripts: (...files) => {
      for (const file of files) {
        assert.ok(scripts[file], file);
        vm.runInContext(scripts[file], context);
      }
    } });
    vm.runInContext(source, context);
  }
  async function send(type, domain, tabId) {
    const result = await new Promise(resolve => {
      assert.equal(chrome.runtime.onMessage.dispatch({ type, domain, tabId }, {}, resolve), true);
    });
    await drain();
    return result;
  }
  loadWorker();
  return {
    chrome, tabs, alarms, discards, settings, loadWorker, send, drain,
    freeze: () => send("freezeNow"),
    fire: async id => {
      const alarm = alarms.get(`tab_freeze_${id}`);
      alarms.delete(alarm.name); // Chrome removes one-shot alarms at delivery.
      await chrome.alarms.onAlarm.emit(alarm);
    },
  };
}

const excluded = [
  { active: true }, { discarded: true }, { audible: true }, { pinned: true },
  { autoDiscardable: false }, { pendingUrl: "chrome://settings" },
  ...["chrome://settings", "chrome-extension://abc/page", "edge://flags", "about:blank",
    "", "https://", "https://bad host/", "http://[::1", "http://example.org:65536"]
    .map(url => ({ url })),
];

test("disabling automation cancels pending and late alarms but keeps manual controls", async () => {
  const b = browser({ id: 1 });
  await b.chrome.runtime.onInstalled.emit();
  const old = b.alarms.get("tab_freeze_1");
  await b.chrome.storage.local.set({ autoFreeze: false });
  await b.chrome.alarms.onAlarm.emit(old);
  assert.equal(b.alarms.size, 0);
  assert.equal(b.discards.length, 0);
  assert.equal((await b.freeze()).frozen, 1);
});

test("installation and bulk freeze exclude unsafe tabs, even across a worker restart", async () => {
  const b = browser({ id: 1 }, ...excluded.map((tab, i) => ({ id: i + 2, ...tab })));
  await b.chrome.runtime.onInstalled.emit();
  assert.deepEqual([...b.alarms.keys()], ["tab_freeze_1"]);
  assert.equal(b.alarms.get("tab_freeze_1").scheduledTime, 120001);
  b.loadWorker();
  assert.equal((await b.freeze()).frozen, 1);
  assert.deepEqual(b.discards, [1]);
  assert.equal(b.alarms.size, 0);
});

test("a pause survives startup and resumes with fresh deadlines", async () => {
  const b = browser({ id: 1 });
  b.settings.pauseUntil = Date.now() + 900000;
  await b.chrome.runtime.onStartup.emit();
  assert.deepEqual([...b.alarms.keys()], ["resume_automation"]);
  b.settings.pauseUntil = Date.now() - 1;
  await b.chrome.alarms.onAlarm.emit({ name: "resume_automation" });
  assert.deepEqual([...b.alarms.keys()], ["tab_freeze_1"]);
});

test("single-tab freeze never falls back to bulk and respects exclusions", async () => {
  const b = browser({ id: 1 }, { id: 2 }, { id: 3, pinned: true });
  for (const id of [2, 3, 99]) await b.send("freezeTab", null, id);
  assert.deepEqual(b.discards, [2]);
});

test("crossing the minimum open-tab count schedules and clears timers", async () => {
  const b = browser({ id: 1 }, { id: 2, active: true });
  b.settings.minTabs = 3;
  await b.chrome.runtime.onStartup.emit();
  assert.equal(b.alarms.size, 0);
  b.tabs.set(3, { id: 3, url: "https://site.test" });
  await b.chrome.tabs.onCreated.emit(b.tabs.get(3));
  assert.equal(b.alarms.size, 2);
  b.tabs.delete(3);
  await b.chrome.tabs.onRemoved.emit(3);
  assert.equal(b.alarms.size, 0);
  assert.equal((await b.freeze()).frozen, 1);
});

test("activation preserves unrelated deadlines and closing removes the timer", async () => {
  const b = browser({ id: 1 }, { id: 2 }, { id: 3, active: true });
  b.alarms.set("tab_freeze_99", { name: "tab_freeze_99" });
  b.alarms.set("unrelated", { name: "unrelated" });
  await b.chrome.runtime.onStartup.emit();
  assert.ok(!b.alarms.has("tab_freeze_99") && b.alarms.has("unrelated"));
  const untouched = b.alarms.get("tab_freeze_2");
  b.tabs.get(1).active = true;
  b.tabs.get(3).active = false;
  await b.chrome.tabs.onActivated.emit({ tabId: 1 });
  assert.equal(b.alarms.has("tab_freeze_1"), false);
  assert.equal(b.alarms.get("tab_freeze_2"), untouched);
  assert.ok(b.alarms.has("tab_freeze_3"));
  b.tabs.delete(3);
  await b.chrome.tabs.onRemoved.emit(3);
  assert.equal(b.alarms.has("tab_freeze_3"), false);
});

test("alarm delivery rechecks live eligibility, including tabs closed since scheduling", async () => {
  for (const change of [...excluded, null]) {
    const b = browser({ id: 1 });
    await b.chrome.runtime.onStartup.emit();
    if (change) Object.assign(b.tabs.get(1), change);
    else b.tabs.delete(1);
    await b.fire(1);
    assert.deepEqual(b.discards, []);
  }
});

test("new tabs, audio, pinning, replacement, delay changes and late alarm delivery", async () => {
  const b = browser({ id: 1 });
  await b.chrome.tabs.onCreated.emit(b.tabs.get(1));
  for (const key of ["pinned", "audible"]) {
    for (const value of [true, false]) {
      b.tabs.get(1)[key] = value;
      await b.chrome.tabs.onUpdated.emit(1, { [key]: value });
      assert.equal(b.alarms.has("tab_freeze_1"), !value);
    }
  }
  b.tabs.delete(1);
  b.tabs.set(2, { id: 2, url: "https://example.org" });
  await b.chrome.tabs.onReplaced.emit(2, 1);
  assert.deepEqual([...b.alarms.keys()], ["tab_freeze_2"]);
  for (const delay of [1, 5, 10, 2]) {
    const old = b.alarms.get("tab_freeze_2");
    b.settings.freezeDelay = delay;
    await b.chrome.storage.onChanged.emit({ freezeDelay: { newValue: delay } }, "local");
    assert.equal(Math.floor(b.alarms.get(old.name).scheduledTime / 60000), delay);
    await b.chrome.alarms.onAlarm.emit(old);
    assert.deepEqual(b.discards, []);
  }
  b.loadWorker();
  await b.fire(2);
  assert.deepEqual(b.discards, [2]);
});

test("manual rechecks avoid newly pinned tabs; one refusal does not stop the batch", async () => {
  const b = browser({ id: 1 }, { id: 2 }, { id: 3 });
  const { get, discard } = b.chrome.tabs;
  b.chrome.tabs.get = async id => id === 1 ? { ...await get(id), pinned: true } : get(id);
  b.chrome.tabs.discard = async id => {
    if (id === 2) throw new Error("Refused");
    return discard(id);
  };
  const result = await b.freeze();
  assert.deepEqual([result.failed, result.frozen], [1, 1]);
  assert.deepEqual(b.discards, [3]);
});

test("domain input strips paths, ports and trailing dots and rejects invalid hosts", () => {
  const context = vm.createContext({ URL });
  vm.runInContext(domains, context);
  const parse = context.domainFromInput;
  assert.equal(parse("  HTTPS://GitHub.COM.:443/org/repo?x#y "), "github.com");
  assert.equal(parse("localhost:3000/admin"), "localhost");
  assert.equal(parse("BÜCHER.example/a"), "xn--bcher-kva.example");
  assert.equal(parse("[::1]:3000"), "[::1]");
  for (const bad of ["", "not a host", "*.example.com", "a..b", "chrome://settings",
    "ftp://example.org", "https://user@example.org", "https://", "abc.com:65536"]) {
    assert.equal(parse(bad), "", bad);
  }
  assert.equal(context.isWhitelisted("bad url", ["github.com"]), false);
});

test("the most specific site delay wins and navigating changes the deadline", async () => {
  const b = browser({ id: 1, url: "https://docs.app.example.org" });
  b.settings.domainDelays = { "example.org": 75, "app.example.org": 120 };
  await b.chrome.runtime.onStartup.emit();
  assert.equal(b.alarms.get("tab_freeze_1").scheduledTime, 7200001);
  const url = "https://docs.example.org";
  b.tabs.get(1).url = url;
  await b.chrome.tabs.onUpdated.emit(1, { url });
  assert.equal(b.alarms.get("tab_freeze_1").scheduledTime, 4500002);
});

test("defaults protect local sites; removing both survives updates and worker restarts", async () => {
  const b = browser({ id: 1, url: "http://localhost:3000/" }, { id: 2, url: "http://127.0.0.1:9000/" });
  await b.chrome.runtime.onInstalled.emit();
  assert.deepEqual(b.settings.whitelist, ["localhost", "127.0.0.1"]);
  assert.equal(b.alarms.size, 0);
  assert.equal((await b.freeze()).frozen, 0);
  await b.send("removeDomain", "localhost");
  await b.send("removeDomain", "127.0.0.1");
  b.loadWorker();
  await b.chrome.runtime.onInstalled.emit();
  assert.deepEqual(b.settings.whitelist, []);
  assert.equal(b.alarms.size, 2);
});

test("whitelist edits cancel exact and subdomain timers but not suffix lookalikes", async () => {
  const b = browser(
    { id: 1, url: "https://github.com" },
    { id: 2, url: "https://docs.api.github.com.:8080/help" },
    { id: 3, url: "https://notgithub.com" },
    { id: 4, url: "https://github.com.example.org/github.com" },
  );
  await b.chrome.runtime.onInstalled.emit();
  const late = b.alarms.get("tab_freeze_2");
  const unrelated = b.alarms.get("tab_freeze_3");
  await b.send("addDomain", "https://GitHub.com/repo");
  await b.send("addDomain", "github.com");
  assert.deepEqual(b.settings.whitelist, ["localhost", "127.0.0.1", "github.com"]);
  assert.deepEqual([...b.alarms.keys()], ["tab_freeze_3", "tab_freeze_4"]);
  assert.equal(b.alarms.get("tab_freeze_3"), unrelated);
  await b.chrome.alarms.onAlarm.emit(late);
  assert.deepEqual(b.discards, []);
  assert.equal((await b.freeze()).frozen, 2);
  assert.deepEqual(b.discards, [3, 4]);
  await b.send("removeDomain", "github.com");
  assert.deepEqual([...b.alarms.keys()], ["tab_freeze_1", "tab_freeze_2"]);
});

test("navigation to a whitelisted host before discard blocks both paths", async () => {
  const b = browser({ id: 1 });
  await b.chrome.runtime.onStartup.emit();
  b.chrome.tabs.get = async () => ({ id: 1, url: "http://app.localhost:8000" });
  await b.fire(1);
  assert.equal((await b.freeze()).frozen, 0);
  assert.deepEqual(b.discards, []);
});

test("overlapping alarm and bulk requests discard each eligible tab once", async () => {
  const b = browser({ id: 1 }, { id: 2 }, { id: 3 });
  await b.chrome.runtime.onStartup.emit();
  await Promise.all([b.fire(1), b.freeze(), b.freeze()]);
  assert.deepEqual([...b.discards].sort(), [1, 2, 3]);
  b.loadWorker();
  await b.chrome.runtime.onStartup.emit();
  assert.equal((await b.freeze()).frozen, 0);
  assert.deepEqual(b.settings.whitelist, ["localhost", "127.0.0.1"]);
});

test("a tab closing during discard is skipped in both paths and never retried", async () => {
  const b = browser({ id: 1 }, { id: 2 });
  await b.chrome.runtime.onInstalled.emit();
  b.chrome.tabs.discard = async id => {
    b.tabs.delete(id);
    throw new Error("No tab with id");
  };
  await b.fire(1);
  const result = await b.freeze();
  assert.deepEqual([result.frozen, result.failed], [0, 0]);
  assert.equal(b.alarms.size, 0);
});

test("a refused alarm discard retries only while eligible", async () => {
  const b = browser({ id: 1 });
  await b.chrome.runtime.onStartup.emit();
  const discard = b.chrome.tabs.discard;
  b.chrome.tabs.discard = async () => { throw new Error("Cannot discard"); };
  await b.fire(1);
  assert.ok(b.alarms.has("tab_freeze_1"));
  b.chrome.tabs.discard = discard;
  await b.fire(1);
  assert.deepEqual(b.discards, [1]);
  assert.equal(b.alarms.size, 0);
});

test("a badge failure preserves the freeze result, cleans alarms and allows later requests", async () => {
  const b = browser({ id: 1 }, { id: 2 });
  await b.chrome.runtime.onStartup.emit();
  b.chrome.action.setBadgeText = async () => { throw new Error("Badge unavailable"); };
  const result = await b.freeze();
  assert.equal(result.frozen, 2);
  assert.equal(result.timersError, false);
  assert.equal(b.alarms.size, 0);
  b.tabs.get(1).discarded = false;
  assert.equal((await b.freeze()).frozen, 1);
});

test("closing duplicates keeps the front tab and leaves pinned or audible copies", async () => {
  const b = browser(
    { id: 1, url: "https://news.example/story", active: true },
    { id: 2, url: "https://news.example/story" },
    { id: 3, url: "https://news.example/story", pinned: true },
    { id: 4, url: "https://news.example/story", audible: true },
    { id: 5, url: "https://other.example/" },
    { id: 6, url: "chrome://settings" },
    { id: 7, url: "chrome://settings" },
  );
  const result = await b.send("closeDuplicates");
  assert.equal(result.closed, 1);
  assert.deepEqual([...b.tabs.keys()], [1, 3, 4, 5, 6, 7]);
});

test("the toolbar badge counts sleeping tabs and clears when none remain", async () => {
  const b = browser({ id: 1 }, { id: 2, discarded: true });
  await b.chrome.runtime.onStartup.emit();
  assert.equal(b.chrome.action.badge, "1");
  assert.match(b.chrome.action.title, /1 sleeping tab/);
  await b.freeze();
  assert.equal(b.chrome.action.badge, "2");
  b.tabs.get(1).discarded = false;
  b.tabs.get(2).discarded = false;
  await b.chrome.tabs.onUpdated.emit(1, { discarded: false });
  assert.equal(b.chrome.action.badge, "");
});

test("keyboard commands sleep background tabs and toggle a 30 minute pause", async () => {
  const b = browser({ id: 1 }, { id: 2, active: true });
  await b.chrome.runtime.onStartup.emit();
  await b.chrome.commands.onCommand.emit("sleep-background");
  assert.deepEqual(b.discards, [1]);
  b.tabs.get(1).discarded = false;
  await b.chrome.commands.onCommand.emit("pause-sleeping");
  assert.equal(b.settings.autoFreeze, true);
  assert.ok(b.settings.pauseUntil > Date.now());
  assert.equal(b.alarms.has("tab_freeze_1"), false);
  await b.chrome.commands.onCommand.emit("pause-sleeping");
  assert.equal(b.settings.pauseUntil, 0);
  assert.ok(b.alarms.has("tab_freeze_1"));
});

test("the page menu can sleep, wake, and keep the current site loaded", async () => {
  const b = browser({ id: 1, url: "https://docs.example.org/guide" }, { id: 2, active: true });
  await b.chrome.runtime.onInstalled.emit();
  assert.deepEqual(b.chrome.contextMenus.items.map(item => item.id), ["sleep-tab", "wake-tab", "keep-site"]);
  await b.chrome.contextMenus.onClicked.emit({ menuItemId: "sleep-tab" }, b.tabs.get(1));
  assert.deepEqual(b.discards, [1]);
  await b.chrome.contextMenus.onClicked.emit({ menuItemId: "wake-tab" }, b.tabs.get(1));
  assert.equal(b.tabs.get(1).active, true);
  await b.chrome.contextMenus.onClicked.emit({ menuItemId: "keep-site" }, { id: 1, url: "https://docs.example.org/guide" });
  assert.ok(b.settings.whitelist.includes("docs.example.org"));
});

test("shared settings travel to sync and a remote change updates this device", async () => {
  const synced = { freezeDelay: 9, whitelist: ["news.example"] };
  const b = browser({ id: 1, url: "https://news.example/a" }, { id: 2, url: "https://other.example" });
  b.chrome.storage.sync = {
    get: async () => structuredClone(synced),
    set: async values => Object.assign(synced, structuredClone(values)),
  };
  await b.chrome.runtime.onStartup.emit();
  assert.equal(b.settings.freezeDelay, 9);
  assert.deepEqual(b.settings.whitelist, ["news.example"]);
  assert.equal(b.alarms.has("tab_freeze_1"), false);
  assert.ok(b.alarms.has("tab_freeze_2"));
  synced.freezeDelay = 1;
  await b.chrome.storage.onChanged.emit({ freezeDelay: { newValue: 1 } }, "sync");
  assert.equal(b.settings.freezeDelay, 1);
  assert.equal(Math.floor(b.alarms.get("tab_freeze_2").scheduledTime / 60000), 1);
  await b.chrome.storage.local.set({ minTabs: 4 });
  assert.equal(synced.minTabs, 4);
});

test("sleeping this window leaves eligible tabs in other windows loaded", async () => {
  const b = browser(
    { id: 1, windowId: 1 },
    { id: 2, windowId: 1, active: true },
    { id: 3, windowId: 2 },
  );
  const frozen = await new Promise(resolve => {
    assert.equal(b.chrome.runtime.onMessage.dispatch({ type: "freezeWindow", windowId: 1 }, {}, resolve), true);
  });
  assert.equal(frozen.frozen, 1);
  assert.deepEqual(b.discards, [1]);
  assert.equal(b.tabs.get(3).discarded, undefined);
});

test("tabs in a Chrome group stay loaded, including after a manual sleep", async () => {
  const b = browser({ id: 1, groupId: 7 }, { id: 2, groupId: -1 }, { id: 3 });
  await b.chrome.runtime.onStartup.emit();
  assert.deepEqual([...b.alarms.keys()], ["tab_freeze_2", "tab_freeze_3"]);
  assert.equal((await b.freeze()).frozen, 2);
  assert.deepEqual(b.discards, [2, 3]);
  b.tabs.get(2).discarded = false;
  b.tabs.get(2).groupId = 4;
  await b.chrome.tabs.onUpdated.emit(2, { groupId: 4 });
  assert.equal(b.alarms.has("tab_freeze_2"), false);
});

test("regex rules, schedules, battery delay, and unfinished forms keep the right tabs loaded", async () => {
  const b = browser({ id: 1, url: "https://docs.example.org/guide" }, { id: 2, url: "https://news.example/" });
  b.settings.keepPatterns = ["https://docs\\.example\\.org/"];
  await b.chrome.runtime.onStartup.emit();
  assert.deepEqual([...b.alarms.keys()], ["tab_freeze_2"]);
  assert.equal((await b.freeze()).frozen, 1);
  assert.deepEqual(b.discards, [2]);

  const scheduled = browser({ id: 1 });
  const hour = new Date().getHours();
  scheduled.settings.scheduleEnabled = true;
  scheduled.settings.scheduleStart = (hour + 2) % 24;
  scheduled.settings.scheduleEnd = (hour + 3) % 24;
  await scheduled.chrome.runtime.onStartup.emit();
  assert.equal(scheduled.alarms.has("tab_freeze_1"), false);
  assert.equal(scheduled.alarms.has("schedule_window"), true);
  assert.equal((await scheduled.freeze()).frozen, 1);

  const low = browser({ id: 1 });
  low.settings.batteryAware = true;
  low.settings.batteryDelay = 1;
  low.settings.freezeDelay = 10;
  low.chrome.navigator.getBattery = async () => ({ charging: false, level: 0.4 });
  low.loadWorker();
  await low.chrome.runtime.onStartup.emit();
  assert.equal(Math.floor(low.alarms.get("tab_freeze_1").scheduledTime / 60000), 1);

  const forms = browser({ id: 1 });
  forms.settings.formProtection = true;
  forms.chrome.permissions.granted = true;
  forms.chrome.scripting.dirty = true;
  await forms.chrome.runtime.onStartup.emit();
  await forms.fire(1);
  assert.deepEqual(forms.discards, []);
  forms.chrome.scripting.dirty = false;
  await forms.freeze();
  assert.deepEqual(forms.discards, [1]);
});

test("workspaces restore saved tabs and window profiles change the delay", async () => {
  const b = browser(
    { id: 1, windowId: 1, url: "https://mail.example/", title: "Mail", pinned: true },
    { id: 2, windowId: 1, url: "https://docs.example/", title: "Docs" },
    { id: 3, windowId: 2, url: "https://news.example/" },
  );
  const savedWork = await new Promise(resolve => {
    b.chrome.runtime.onMessage.dispatch({ type: "saveWorkspace", name: "Work", windowId: 1 }, {}, resolve);
  });
  await b.drain();
  assert.equal(savedWork.count, 2);
  const restored = await new Promise(resolve => {
    b.chrome.runtime.onMessage.dispatch({ type: "restoreWorkspace", name: "Work" }, {}, resolve);
  });
  await b.drain();
  assert.equal(restored.restored, 2);

  b.settings.profiles = [{ id: "focus", name: "Focus", freezeDelay: 7, minTabs: 1 }];
  b.settings.freezeDelay = 2;
  await b.chrome.runtime.onStartup.emit();
  await new Promise(resolve => {
    b.chrome.runtime.onMessage.dispatch({ type: "assignProfile", windowId: 2, profileId: "focus" }, {}, resolve);
  });
  await b.drain();
  assert.equal(Math.floor(b.alarms.get("tab_freeze_3").scheduledTime / 60000), 7);
});

test("managed policy can add an admin site and lock user edits", async () => {
  const b = browser({ id: 1, url: "https://intranet.example/home" }, { id: 2, url: "https://news.example/" });
  b.chrome.storage.managed = {
    get: async () => ({ whitelist: ["intranet.example"], lockedSettings: true, freezeDelay: 9 }),
  };
  await b.chrome.runtime.onStartup.emit();
  assert.equal(b.alarms.has("tab_freeze_1"), false);
  assert.equal(Math.floor(b.alarms.get("tab_freeze_2").scheduledTime / 60000), 9);
  const blocked = await b.send("addDomain", "news.example");
  assert.equal(blocked.error, true);
  assert.equal((await b.freeze()).frozen, 1);
  assert.deepEqual(b.discards, [2]);
});

test("a rejected timer write does not erase successful discards or block other timers", async () => {
  const b = browser({ id: 1 }, { id: 2 }, { id: 3 });
  const discard = b.chrome.tabs.discard;
  b.chrome.tabs.discard = async id => id === 1 ? discard(id) : undefined;
  const create = b.chrome.alarms.create;
  b.chrome.alarms.create = async (name, options) => {
    if (name === "tab_freeze_2") throw new Error("Alarm unavailable");
    await create(name, options);
  };
  const result = await b.freeze();
  assert.equal(result.frozen, 1);
  assert.equal(result.failed, 2);
  assert.equal(result.timersError, true);
  assert.deepEqual([...b.alarms.keys()], ["tab_freeze_3"]);
});
