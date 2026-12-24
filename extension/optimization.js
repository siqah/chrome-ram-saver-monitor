"use strict";

(() => {
  const $ = selector => document.querySelector(selector);
  const monitor = $("#memory-monitor");
  const status = $("#memory-status");
  const reading = $("#memory-reading");
  const error = $("#memory-error");
  const permission = { permissions: ["system.memory"] };
  let revision = 0;
  let timer;

  function formatBytes(bytes) {
    return bytes >= 2 ** 30 ? `${(bytes / 2 ** 30).toFixed(2)} GiB` : `${Math.round(bytes / 2 ** 20)} MiB`;
  }

  function showMemory(sample) {
    monitor.checked = sample.granted;
    monitor.disabled = false;
    reading.hidden = !Number.isFinite(sample.percent);
    if (!sample.granted) {
      status.textContent = "Monitoring is off.";
    } else if (reading.hidden) {
      status.textContent = "RAM reading unavailable. Retrying…";
    } else {
      status.textContent = "";
      $("#memory-percent").textContent = `${sample.percent.toFixed(1)}%`;
      $("#memory-meter").value = sample.percent;
      $("#memory-used").textContent = formatBytes(sample.used);
      $("#memory-free").textContent = formatBytes(sample.availableCapacity);
      $("#memory-total").textContent = formatBytes(sample.capacity);
    }
  }

  async function refreshMemory() {
    clearTimeout(timer);
    const request = ++revision;
    if (document.hidden) return;
    try {
      const sample = await chrome.runtime.sendMessage({ type: "getSystemMemory" });
      if (request !== revision) return;
      if (!sample || sample.error) throw new Error("Worker unavailable");
      showMemory(sample);
      if (!sample.granted) return;
    } catch {
      if (request !== revision) return;
      reading.hidden = true;
      monitor.disabled = true;
      status.textContent = "Couldn’t check RAM access. Retrying…";
    }
    timer = setTimeout(refreshMemory, 5000);
  }

  monitor.addEventListener("change", async () => {
    clearTimeout(timer);
    revision++;
    monitor.disabled = true;
    error.textContent = "";
    try {
      // Chrome requires the request to start directly from the user gesture.
      if (monitor.checked) {
        if (!await chrome.permissions.request(permission)) error.textContent = "RAM access was not granted.";
      } else if (!await chrome.permissions.remove(permission)) {
        error.textContent = "Couldn’t remove RAM access.";
      }
    } catch {
      error.textContent = "Couldn’t change RAM access. Try again.";
    }
    refreshMemory();
  });

  chrome.permissions.onAdded.addListener(refreshMemory);
  chrome.permissions.onRemoved.addListener(({ permissions }) => {
    if (permissions?.includes("system.memory")) showMemory({ granted: false });
    refreshMemory();
  });
  document.addEventListener("visibilitychange", refreshMemory);
  refreshMemory();
})();
