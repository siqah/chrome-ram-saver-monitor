"use strict";

const POLICY_KEYS = ["whitelist", "lockedSettings", "autoFreeze", "freezeDelay", "minTabs"];

function cleanManaged(raw) {
  const managed = {};
  if (!raw || typeof raw !== "object") return managed;
  if (Array.isArray(raw.whitelist)) {
    const domains = [];
    for (const item of raw.whitelist) {
      const domain = domainFromInput(item);
      if (domain && !domains.includes(domain)) domains.push(domain);
    }
    managed.whitelist = domains;
  }
  if (typeof raw.lockedSettings === "boolean") managed.lockedSettings = raw.lockedSettings;
  if (typeof raw.autoFreeze === "boolean") managed.autoFreeze = raw.autoFreeze;
  if (Number.isInteger(raw.freezeDelay) && raw.freezeDelay >= 1 && raw.freezeDelay <= 120) {
    managed.freezeDelay = raw.freezeDelay;
  }
  if (Number.isInteger(raw.minTabs) && raw.minTabs >= 1 && raw.minTabs <= 5000) {
    managed.minTabs = raw.minTabs;
  }
  return managed;
}

function mergeWhitelist(userList, adminList) {
  const next = [];
  for (const domain of [...(adminList || []), ...(userList || [])]) {
    if (typeof domain === "string" && domain && !next.includes(domain)) next.push(domain);
  }
  return next;
}

function applyPolicy(local, managed) {
  const policy = cleanManaged(managed);
  const locked = policy.lockedSettings === true;
  const userWhitelist = Array.isArray(local.whitelist) ? local.whitelist : DEFAULT_WHITELIST;
  return {
    ...local,
    whitelist: mergeWhitelist(userWhitelist, policy.whitelist),
    adminWhitelist: policy.whitelist || [],
    autoFreeze: policy.autoFreeze ?? local.autoFreeze,
    freezeDelay: policy.freezeDelay ?? local.freezeDelay,
    minTabs: policy.minTabs ?? local.minTabs,
    locked,
    managed: Object.keys(policy).length > 0,
  };
}
