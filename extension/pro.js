"use strict";

const MAX_PATTERNS = 20;
const MAX_PATTERN_LENGTH = 120;
const MAX_WORKSPACES = 20;
const MAX_WORKSPACE_TABS = 50;
const MAX_PROFILES = 8;

function validHour(value) {
  return Number.isInteger(value) && value >= 0 && value <= 23;
}

function inSchedule(date, start, end) {
  if (!validHour(start) || !validHour(end) || start === end) return true;
  const hour = date.getHours();
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

function nextScheduleBoundary(now, start, end) {
  if (!validHour(start) || !validHour(end) || start === end) return 0;
  const next = new Date(now);
  next.setSeconds(0, 0);
  next.setMinutes(0);
  next.setHours(inSchedule(now, start, end) ? end : start);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  return next.getTime();
}

function safePattern(source) {
  if (typeof source !== "string") return "";
  const text = source.trim();
  if (!text || text.length > MAX_PATTERN_LENGTH) return "";
  if (/(\+|\*|\{\d+,?\d*\})\s*(\+|\*|\{)/.test(text)) return "";
  if (/\([^)]*(?:\+|\*|\{\d+,?\d*\})[^)]*\)(?:\+|\*|\{)/.test(text)) return "";
  try {
    new RegExp(text);
    return text;
  } catch {
    return "";
  }
}

function cleanPatterns(list) {
  if (!Array.isArray(list)) return [];
  const next = [];
  for (const item of list) {
    const pattern = safePattern(item);
    if (pattern && !next.includes(pattern)) next.push(pattern);
    if (next.length >= MAX_PATTERNS) break;
  }
  return next;
}

function matchesKeepPattern(url, patterns) {
  if (typeof url !== "string" || !url) return false;
  for (const source of cleanPatterns(patterns)) {
    try {
      if (new RegExp(source).test(url)) return true;
    } catch {
      // A pattern that compiled at save time should still be skipped if it fails later.
    }
  }
  return false;
}

function isProtected(url, whitelist, patterns = []) {
  return isWhitelisted(url, whitelist) || matchesKeepPattern(url, patterns);
}

function cleanProfiles(list) {
  if (!Array.isArray(list)) return [];
  const next = [];
  const seen = new Set();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 40) : "";
    if (!id || !name || seen.has(id)) continue;
    const freezeDelay = Number.isInteger(item.freezeDelay) && item.freezeDelay >= 1 && item.freezeDelay <= 120
      ? item.freezeDelay : 2;
    const minTabs = Number.isInteger(item.minTabs) && item.minTabs >= 1 && item.minTabs <= 5000
      ? item.minTabs : 1;
    seen.add(id);
    next.push({ id, name, freezeDelay, minTabs });
    if (next.length >= MAX_PROFILES) break;
  }
  return next;
}

function cleanWorkspaces(list) {
  if (!Array.isArray(list)) return [];
  const next = [];
  const seen = new Set();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 40) : "";
    if (!id || !name || seen.has(id) || !Array.isArray(item.tabs)) continue;
    const tabs = [];
    for (const tab of item.tabs) {
      const url = typeof tab?.url === "string" ? tab.url : "";
      const parsed = parseUrl(url);
      if (!parsed || !["http:", "https:", "file:"].includes(parsed.protocol)) continue;
      tabs.push({
        url,
        title: typeof tab.title === "string" ? tab.title.slice(0, 120) : "",
        pinned: tab.pinned === true,
      });
      if (tabs.length >= MAX_WORKSPACE_TABS) break;
    }
    if (!tabs.length) continue;
    seen.add(id);
    next.push({ id, name, tabs });
    if (next.length >= MAX_WORKSPACES) break;
  }
  return next;
}

function newId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
