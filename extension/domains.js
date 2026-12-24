"use strict";

const DEFAULT_WHITELIST = ["localhost", "127.0.0.1"];

// Both the popup and worker use the browser's URL parser for case, ports,
// internationalized names and IPv6. Never match paths or query strings.
function parseUrl(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function siteHostname(url) {
  const parsed = url instanceof URL ? url : parseUrl(url);
  if (!parsed || !["http:", "https:"].includes(parsed.protocol)) return "";
  return parsed.hostname.toLowerCase().replace(/\.$/, "");
}

function domainFromInput(value) {
  if (typeof value !== "string") return "";
  const text = value.trim();
  if (!text || /[\\\r\n\t]/.test(text)) return "";
  const address = text.replace(/^https?:\/\//i, "");
  const authority = address.split(/[/?#]/, 1)[0];
  if (!authority || /[@\s*]/.test(authority) || authority.endsWith(":")) return "";
  const host = siteHostname(`https://${address}`);
  if (host.startsWith("[")) return host; // Already validated IPv6 literal.
  if (host.length > 253 || (!host.includes(".") && host !== "localhost")) return "";
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  return host.split(".").every(part => label.test(part)) ? host : "";
}

function isWhitelisted(url, whitelist) {
  const host = siteHostname(url);
  return Boolean(host) && whitelist.some(domain => host === domain || host.endsWith(`.${domain}`));
}
