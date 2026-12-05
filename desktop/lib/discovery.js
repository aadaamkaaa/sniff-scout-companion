"use strict";
const os = require("os");
const dns = require("dns");
const model = require("./network-map");
const { run } = require("./sniffer");
const { parsePing } = require("./parse");

function reverse(ip) {
  return new Promise((resolve) => {
    const resolver = new dns.Resolver({ timeout: 1000, tries: 1 });
    const timer = setTimeout(() => { resolver.cancel(); resolve(null); }, 1300);
    resolver.reverse(ip, (err, names) => { clearTimeout(timer); resolve(err ? null : names?.[0]?.slice(0, 120) || null); });
  });
}
async function scanNetwork({ adapters, allowed, progress = () => {}, cursors = {}, command = run, interfaces = os.networkInterfaces(), lookup = reverse, platform = process.platform }) {
  const scopes = model.scopesFor(interfaces, adapters), devices = [], coverage = {};
  for (const scope of scopes) {
    const targets = model.targetsFor(scope, cursors[scope.id] || 0), replies = new Set(); let index = 0, checked = 0;
    // Windows ping cannot bind IPv4 source reliably. For overlapping ranges only
    // read interface-tagged ARP entries, never assign a routed ping to the wrong cable.
    const ambiguous = platform === "win32" && scopes.some((other) => other.id !== scope.id && (model.contains(other, scope.address) || model.contains(scope, other.address)));
    // Two one-packet pings only; no ports/credentials/config writes.
    const worker = async () => {
      while (!ambiguous && index < targets.length && allowed()) {
        const ip = targets[index++];
        const args = platform === "win32" ? ["-n", "1", "-w", "700", ip] : platform === "darwin" ? ["-c", "1", "-W", "700", "-S", scope.address, ip] : ["-c", "1", "-W", "1", "-I", scope.address, ip];
        const r = await command(platform === "darwin" ? "/sbin/ping" : platform === "win32" ? "ping.exe" : "ping", args, 1800);
        if (parsePing(r.out).ok) replies.add(ip);
        checked++; progress({ adapter: scope.adapter, checked, total: targets.length });
      }
    };
    await Promise.all([worker(), worker()]);
    coverage[scope.id] = { checked, total: scope.size - 3, slice: cursors[scope.id] || 0, partial: checked < scope.size - 3, stopped: !allowed(), ambiguous };
    if (!allowed()) break;
    const arp = await command(platform === "win32" ? "arp.exe" : platform === "darwin" ? "/usr/sbin/arp" : "ip", platform === "win32" || platform === "darwin" ? ["-a"] : ["neigh", "show"], 4000);
    const rows = model.parseNeighbors(arp.out).filter((d) => (d.adapter === scope.adapter || d.localIp === scope.address) && model.targetsFor(scope, cursors[scope.id] || 0).includes(d.ip));
    const neighbors = new Map(rows.map((d) => [d.ip, d]));
    for (const ip of replies) if (!neighbors.has(ip)) neighbors.set(ip, { ip, mac: null });
    for (const d of neighbors.values()) {
      if (!allowed()) break;
      devices.push({ ip: d.ip, mac: d.mac, name: await lookup(d.ip), scope: scope.id, reachable: replies.has(d.ip) });
    }
    if (checked === targets.length) cursors[scope.id] = (cursors[scope.id] || 0) + 1;
  }
  return { scopes, devices, coverage, stopped: !allowed() };
}
module.exports = { scanNetwork };