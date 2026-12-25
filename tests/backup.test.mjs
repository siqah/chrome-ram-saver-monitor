import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const context = vm.createContext({ URL });
vm.runInContext(readFileSync(new URL("../extension/domains.js", import.meta.url), "utf8"), context);
vm.runInContext(readFileSync(new URL("../extension/pro.js", import.meta.url), "utf8"), context);
vm.runInContext(readFileSync(new URL("../extension/backup.js", import.meta.url), "utf8"), context);

test("a settings file keeps only the chosen rules and rejects a damaged file", () => {
  const file = context.backupFrom({
    freezeDelay: 5, whitelist: ["example.com"], domainDelays: { "docs.example.com": 20 },
    minTabs: 4, autoFreeze: false, totalSavedMB: 900, pauseUntil: 12,
  });
  assert.equal(file.totalSavedMB, undefined);
  assert.equal(file.pauseUntil, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(context.settingsFromBackup(file))), {
    freezeDelay: 5, whitelist: ["example.com"], domainDelays: { "docs.example.com": 20 },
    minTabs: 4, autoFreeze: false,
  });
  const extra = context.settingsFromBackup(context.backupFrom({
    keepPatterns: ["https://docs\\.example\\.com/"], scheduleEnabled: true,
    scheduleStart: 9, scheduleEnd: 18, batteryAware: true, batteryDelay: 1,
    formProtection: true, profiles: [{ id: "focus", name: "Focus", freezeDelay: 7, minTabs: 2 }],
  }));
  assert.equal(extra.keepPatterns[0], "https://docs\\.example\\.com/");
  assert.equal(extra.profiles[0].name, "Focus");
  for (const bad of [null, { kind: "other" }, { kind: "ram-saver-settings", freezeDelay: 0 },
    { kind: "ram-saver-settings", whitelist: ["not a host"] },
    { kind: "ram-saver-settings", domainDelays: { "example.com": 0 } }]) {
    assert.equal(context.settingsFromBackup(bad), null);
  }
});
