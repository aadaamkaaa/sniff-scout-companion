"use strict";
// Terrier's self-repair: flush DNS, renew the IP when needed, check whether the
// internet came back, and learn which fix works for which symptom.
// Pure decision rules are exported for tests; OS commands are injected by main.js.

const ACTIONS = ["dns_flush", "ip_renew"];
const COOLDOWN_MS = 10 * 60000;
const MAX_PER_DAY = 8;

/** What is wrong right now, from real measurements only. */
function symptomOf(c) {
  if (!c) return null;
  if (c.internetOk && c.dnsOk !== false) return null; // healthy
  if (c.internetOk && c.dnsOk === false) return "dns_only"; // TCP works, names don't
  if (!c.gateway) return "no_route";
  if (c.gatewayOk === false) return "gateway_dead";
  return "upstream_or_dns"; // router answers, outside world doesn't (13:06 case)
}

/** Default order per symptom before anything is learned (owner: release/renew fixed it). */
const DEFAULT_LADDER = {
  dns_only: ["dns_flush", "ip_renew"],
  upstream_or_dns: ["dns_flush", "ip_renew"],
  gateway_dead: ["ip_renew"],
  no_route: ["ip_renew"],
};

function initialStats() {
  return { upstream_or_dns: { ip_renew: { ok: 1, fail: 0 } } }; // owner's own experience
}

function rate(stats, symptom, action) {
  const s = stats?.[symptom]?.[action] || { ok: 0, fail: 0 };
  return (s.ok + 1) / (s.ok + s.fail + 2); // Laplace: unknown = 50%
}

/** Ordered actions for a symptom: defaults, re-sorted by what experience showed. Never drops a step entirely unless it failed 5+ times and never worked. */
function plan(symptom, stats) {
  const base = DEFAULT_LADDER[symptom] || [];
  return base
    .filter((a) => { const s = stats?.[symptom]?.[a]; return !(s && s.ok === 0 && s.fail >= 5); })
    .map((a, i) => ({ a, i, r: rate(stats, symptom, a) }))
    .sort((x, y) => y.r - x.r || x.i - y.i)
    .map((x) => x.a);
}

/** May Terrier repair now? Never during shows (quiet), never while asleep, rate-limited. */
function mayRepair({ mode, quiet, autoRepair, history, now, failStreak }) {
  if (autoRepair === false) return { ok: false, why: "off" };
  if (quiet) return { ok: false, why: "quiet" };
  if (mode === "asleep") return { ok: false, why: "asleep" };
  if ((failStreak || 0) < 2) return { ok: false, why: "not_confirmed" };
  const h = history || [];
  const last = h[h.length - 1];
  if (last && now - last.t < COOLDOWN_MS) return { ok: false, why: "cooldown" };
  const today = h.filter((x) => now - x.t < 24 * 3600000).length;
  if (today >= MAX_PER_DAY) return { ok: false, why: "daily_limit" };
  return { ok: true };
}

function learn(stats, symptom, action, recovered) {
  const s = JSON.parse(JSON.stringify(stats || {}));
  s[symptom] ||= {};
  s[symptom][action] ||= { ok: 0, fail: 0 };
  s[symptom][action][recovered ? "ok" : "fail"]++;
  return s;
}

function commandsFor(action, platform) {
  if (platform === "win32") {
    if (action === "dns_flush") return [["ipconfig.exe", ["/flushdns"], 15000]];
    if (action === "ip_renew") return [["ipconfig.exe", ["/flushdns"], 15000], ["ipconfig.exe", ["/release"], 30000], ["ipconfig.exe", ["/renew"], 45000]];
  }
  if (platform === "darwin") {
    if (action === "dns_flush") return [["/usr/bin/dscacheutil", ["-flushcache"], 10000]];
    if (action === "ip_renew") return [["/usr/bin/dscacheutil", ["-flushcache"], 10000], ["/usr/sbin/ipconfig", ["set", "en0", "DHCP"], 30000]];
  }
  return [];
}

module.exports = { ACTIONS, COOLDOWN_MS, MAX_PER_DAY, symptomOf, plan, mayRepair, learn, initialStats, rate, commandsFor, DEFAULT_LADDER };
