"use strict";

const MEMORY_PERMISSION = { permissions: ["system.memory"] };

async function readSystemMemory() {
  if (!await chrome.permissions.contains(MEMORY_PERMISSION)) return { granted: false };
  try {
    // The optional API can disappear between the permission check and this call.
    const { capacity, availableCapacity } = await chrome.system.memory.getInfo();
    if (Number.isFinite(capacity) && capacity > 0 && Number.isFinite(availableCapacity) &&
        availableCapacity >= 0 && availableCapacity <= capacity) {
      const used = capacity - availableCapacity;
      return { granted: true, capacity, availableCapacity, used, percent: 100 * used / capacity };
    }
  } catch {
    // Keep the permission switch usable even when a reading fails.
  }
  return { granted: await chrome.permissions.contains(MEMORY_PERMISSION) };
}

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message?.type !== "getSystemMemory") return;
  readSystemMemory().then(respond, () => respond({ error: true }));
  return true;
});
