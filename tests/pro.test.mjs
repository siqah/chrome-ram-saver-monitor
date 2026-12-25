import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const context = vm.createContext({ URL });
vm.runInContext(readFileSync(new URL("../extension/domains.js", import.meta.url), "utf8"), context);
vm.runInContext(readFileSync(new URL("../extension/pro.js", import.meta.url), "utf8"), context);
vm.runInContext(readFileSync(new URL("../extension/policy.js", import.meta.url), "utf8"), context);

test("schedules can wrap past midnight and patterns stay bounded", () => {
  assert.equal(context.inSchedule(new Date("2026-12-25T23:10:00"), 22, 6), true);
  assert.equal(context.inSchedule(new Date("2026-12-25T10:10:00"), 22, 6), false);
  assert.equal(context.inSchedule(new Date("2026-12-25T10:10:00"), 9, 18), true);
  assert.equal(context.safePattern("(a+)+"), "");
  assert.equal(context.matchesKeepPattern("https://docs.example.com/a", ["https://docs\\.example\\.com/"]), true);
  assert.equal(context.isProtected("https://mail.example/", ["mail.example"], []), true);
});

test("managed policy merges admin sites and can lock settings", () => {
  const merged = context.applyPolicy(
    { whitelist: ["localhost"], freezeDelay: 2, autoFreeze: true },
    { whitelist: ["intranet.example"], lockedSettings: true, freezeDelay: 9 },
  );
  assert.deepEqual(JSON.parse(JSON.stringify(merged.whitelist)), ["intranet.example", "localhost"]);
  assert.equal(merged.freezeDelay, 9);
  assert.equal(merged.locked, true);
});
