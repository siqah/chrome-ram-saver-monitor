"use strict";

const BACKUP_KEYS = ["freezeDelay", "whitelist", "domainDelays", "minTabs", "autoFreeze"];

function backupFrom(prefs) {
  const file = { kind: "ram-saver-settings", version: 1 };
  for (const key of BACKUP_KEYS) {
    if (prefs[key] !== undefined) file[key] = prefs[key];
  }
  return file;
}

function settingsFromBackup(value) {
  if (!value || typeof value !== "object" || value.kind !== "ram-saver-settings") return null;
  const next = {};
  if ("freezeDelay" in value) {
    if (!Number.isInteger(value.freezeDelay) || value.freezeDelay < 1 || value.freezeDelay > 120) return null;
    next.freezeDelay = value.freezeDelay;
  }
  if ("minTabs" in value) {
    if (!Number.isInteger(value.minTabs) || value.minTabs < 1 || value.minTabs > 5000) return null;
    next.minTabs = value.minTabs;
  }
  if ("autoFreeze" in value) {
    if (typeof value.autoFreeze !== "boolean") return null;
    next.autoFreeze = value.autoFreeze;
  }
  if ("whitelist" in value) {
    if (!Array.isArray(value.whitelist)) return null;
    const domains = [];
    for (const item of value.whitelist) {
      const domain = domainFromInput(item);
      if (!domain || domain !== item) return null;
      domains.push(domain);
    }
    next.whitelist = [...new Set(domains)];
  }
  if ("domainDelays" in value) {
    if (!value.domainDelays || typeof value.domainDelays !== "object" || Array.isArray(value.domainDelays)) return null;
    const delays = {};
    for (const [site, minutes] of Object.entries(value.domainDelays)) {
      const domain = domainFromInput(site);
      if (!domain || domain !== site || !Number.isInteger(minutes) || minutes < 1 || minutes > 120) return null;
      delays[domain] = minutes;
    }
    next.domainDelays = delays;
  }
  return next;
}
