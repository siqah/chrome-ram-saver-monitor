import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = file => readFileSync(new URL(`../extension/${file}`, import.meta.url), "utf8");

function event() {
  const listeners = [];
  return {
    addListener: fn => listeners.push(fn),
    emit: (...args) => listeners.forEach(fn => fn(...args)),
  };
}

function browser() {
  const device = { granted: false, capacity: 8192, availableCapacity: 2048, reads: 0 };
  const chrome = {
    runtime: { onMessage: event(), onInstalled: event(), onStartup: event() },
    storage: { onChanged: event() },
    tabs: { onCreated: event(), onRemoved: event(), onUpdated: event(), onActivated: event(), onReplaced: event() },
    alarms: { onAlarm: event() },
    permissions: {
      contains: async request => {
        assert.deepEqual(structuredClone(request), { permissions: ["system.memory"] });
        return device.granted;
      },
      onAdded: event(), onRemoved: event(),
    },
    system: { memory: { getInfo: async () => {
      device.reads++;
      return { capacity: device.capacity, availableCapacity: device.availableCapacity };
    } } },
  };
  const context = vm.createContext({ chrome, console, URL, importScripts: file => vm.runInContext(source(file), context) });
  vm.runInContext(source("background.js"), context);
  const sample = () => new Promise(resolve => chrome.runtime.onMessage.emit({ type: "getSystemMemory" }, {}, resolve));
  return { device, chrome, sample };
}

test("system RAM access is optional; each sample checks permission and reports real byte counts", async () => {
  const manifest = JSON.parse(source("manifest.json"));
  assert.deepEqual(manifest.optional_permissions, ["system.memory"]);
  assert.ok(!manifest.permissions.includes("system.memory"));
  const { device, sample } = browser();
  assert.equal((await sample()).granted, false);
  assert.equal(device.reads, 0);
  device.granted = true;
  assert.deepEqual(structuredClone(await sample()), {
    granted: true, capacity: 8192, availableCapacity: 2048, used: 6144, percent: 75,
  });
  device.availableCapacity = 0;
  assert.equal((await sample()).percent, 100);
  device.granted = false;
  assert.equal((await sample()).granted, false);
  assert.equal(device.reads, 2);
});

test("invalid readings and a disappearing optional API never report a percentage", async () => {
  const { device, chrome, sample } = browser();
  device.granted = true;
  for (const [capacity, availableCapacity] of [[0, 0], [32, -1], [32, 33], [32, NaN], [Infinity, 10]]) {
    Object.assign(device, { capacity, availableCapacity });
    assert.equal((await sample()).percent, undefined);
  }
  delete chrome.system;
  assert.deepEqual(structuredClone(await sample()), { granted: true });
});
