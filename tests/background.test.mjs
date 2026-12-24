import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../extension/background.js", import.meta.url), "utf8");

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
      await vm.runInContext("pending", context);
    },
  });
  const chrome = {
    storage: { local: { get: async () => ({ ...settings }) }, onChanged: event() },
    runtime: {
      onInstalled: event(), onStartup: event(), onMessage: event(),
      sendMessage: async () => {},
    },
    alarms: {
      onAlarm: event(),
      create: async (name, { delayInMinutes }) => {
        alarms.set(name, { name, scheduledTime: ++clock + delayInMinutes * 60000 });
      },
      get: async name => alarms.get(name),
      getAll: async () => [...alarms.values()],
      clear: async name => alarms.delete(name),
    },
    tabs: {
      onCreated: event(), onUpdated: event(), onRemoved: event(), onActivated: event(), onReplaced: event(),
      query: async () => structuredClone([...tabs.values()]),
      get: async id => {
        if (!tabs.has(id)) throw new Error("Tab closed");
        return { ...tabs.get(id) };
      },
      discard: async id => {
        discards.push(id);
        return Object.assign(tabs.get(id), { discarded: true });
      },
    },
  };
  function loadWorker() {
    context = vm.createContext({ chrome, console });
    vm.runInContext(source, context);
  }
  loadWorker();
  return {
    chrome, tabs, alarms, discards, settings, loadWorker,
    freeze: () => new Promise(resolve => {
      assert.equal(chrome.runtime.onMessage.dispatch({ type: "freezeNow" }, {}, resolve), true);
    }),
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
  ...["chrome://settings", "chrome-extension://abc/page", "edge://flags", "about:blank", ""]
    .map(url => ({ url })),
];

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
