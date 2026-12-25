"use strict";

const BACKUP_KEYS = [
  "freezeDelay", "whitelist", "domainDelays", "minTabs", "autoFreeze",
  "keepPatterns", "scheduleEnabled", "scheduleStart", "scheduleEnd",
  "batteryAware", "batteryDelay", "formProtection", "profiles",
];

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
  if ("keepPatterns" in value) {
    if (!Array.isArray(value.keepPatterns)) return null;
    const patterns = cleanPatterns(value.keepPatterns);
    if (patterns.length !== value.keepPatterns.length) return null;
    next.keepPatterns = patterns;
  }
  if ("scheduleEnabled" in value) {
    if (typeof value.scheduleEnabled !== "boolean") return null;
    next.scheduleEnabled = value.scheduleEnabled;
  }
  if ("scheduleStart" in value) {
    if (!validHour(value.scheduleStart)) return null;
    next.scheduleStart = value.scheduleStart;
  }
  if ("scheduleEnd" in value) {
    if (!validHour(value.scheduleEnd)) return null;
    next.scheduleEnd = value.scheduleEnd;
  }
  if ("batteryAware" in value) {
    if (typeof value.batteryAware !== "boolean") return null;
    next.batteryAware = value.batteryAware;
  }
  if ("batteryDelay" in value) {
    if (!Number.isInteger(value.batteryDelay) || value.batteryDelay < 1 || value.batteryDelay > 120) return null;
    next.batteryDelay = value.batteryDelay;
  }
  if ("formProtection" in value) {
    if (typeof value.formProtection !== "boolean") return null;
    next.formProtection = value.formProtection;
  }
  if ("profiles" in value) {
    if (!Array.isArray(value.profiles)) return null;
    const profiles = cleanProfiles(value.profiles);
    if (profiles.length !== value.profiles.length) return null;
    next.profiles = profiles;
  }
  return next;
}
