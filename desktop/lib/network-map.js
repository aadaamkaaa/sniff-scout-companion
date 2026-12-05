"use strict";
// Evidence model: subnets are groups, never guessed physical cables or rooms.
const { normMac } = require("./parse");
const ipNumber = (ip) => {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(String(ip))) return null;
  const parts = ip.split(".").map(Number);
  if (parts.some((n) => n > 255)) return null;
  return parts.reduce((a, b) => a * 256 + b, 0) >>> 0;
};
const ipText = (n) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join(".");
function privateIp(ip) {
  return ipNumber(ip) !== null && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
}
function contains(scope, ip) {
  const n = ipNumber(ip);
  return n !== null && n > scope.network && n < scope.network + scope.size - 1;
}
function scopesFor(interfaces, adapters) {
  const scopes = [];
  for (const [name, addresses] of Object.entries(interfaces)) {
    const adapter = adapters.find((a) => a.up && !a.virtual && (a.wired || a.wireless) && (a.name === name || a.name.endsWith(`(${name})`)));
    if (!adapter) continue;
    for (const a of addresses || []) {
      if (a.internal || a.family !== "IPv4" || !privateIp(a.address)) continue;
      const mask = ipNumber(a.netmask), ip = ipNumber(a.address);
      if (mask === null || ip === null) continue;
      const inverse = (~mask) >>> 0;
      if ((inverse & (inverse + 1)) !== 0 || inverse < 3) continue;
      const network = (ip & mask) >>> 0;
      const prefix = 32 - Math.log2(inverse + 1);
      // Large networks: walk /24-sized slices across visits, never 65k probes at once.
      scopes.push({ id: `${name}:${ipText(network)}/${prefix}`, adapter: name, address: a.address, network, size: inverse + 1, cidr: `${ipText(network)}/${prefix}`, mac: normMac(a.mac) });
    }
  }
  return scopes;
}
function targetsFor(scope, cursor = 0) {
  const start = scope.size > 256 ? (cursor % (scope.size / 256)) * 256 : 0;
  const end = Math.min(scope.size - 1, start + 256);
  const targets = [];
  for (let i = Math.max(1, start); i < end; i++) {
    const ip = ipText(scope.network + i);
    if (privateIp(ip) && ip !== scope.address) targets.push(ip);
  }
  return targets;
}
function mayScan({ mode, quiet, cpuBusy }) {
  return mode === "awake" && !quiet && cpuBusy <= 75;
}
function parseNeighbors(text) {
  const rows = []; let adapter = null, localIp = null;
  for (const line of String(text).split(/\r?\n/)) {
    const header = line.match(/(?:Interface|Interfész|Csatoló)\s*:\s*(\d+\.\d+\.\d+\.\d+)/i);
    if (header) localIp = header[1];
    const ip = line.match(/\b\d+\.\d+\.\d+\.\d+\b/)?.[0];
    const mac = normMac(line);
    const dev = line.match(/\bdev\s+(\S+)/)?.[1] || line.match(/\bon\s+(\S+)/)?.[1];
    adapter = dev || null;
    if (privateIp(ip) && mac && !/^ff:ff:|^00:00:00:00:00:00$/.test(mac) && !(parseInt(mac.slice(0, 2), 16) & 1)) rows.push({ ip, mac, adapter, localIp });
  }
  return rows;
}
// Offline IEEE OUI data. Prefix identifies vendor, not device role or model.
const TP_LINK = new Set(require("./tplink-oui.json").prefixes);
function vendorOf(mac, name) {
  if (TP_LINK.has(String(mac).slice(0, 8))) return { vendor: "TP-Link", vendorEvidence: "MAC-előtag" };
  if (/tp[ -]?link/i.test(name || "")) return { vendor: "TP-Link (név alapján)", vendorEvidence: "DNS-név; nem ellenőrzött gyártó" };
  return { vendor: null, vendorEvidence: null };
}
function initialMap() { return { devices: {}, edges: [], scopes: {}, places: [], currentPlace: null, candidate: null, updatedAt: null }; }
function addDevice(m, d, now) {
  const old = m.devices[d.id];
  m.devices[d.id] = { ...old, ...d, name: d.name || old?.name || null, firstSeen: old?.firstSeen ?? now, lastSeen: now };
  if (d.scope && d.ip) m.devices[d.id].addresses = [...(old?.addresses || []).filter((a) => a.scope !== d.scope || a.ip !== d.ip), { ip: d.ip, scope: d.scope, lastSeen: now }].slice(-20);
}
function edge(m, from, to, kind, evidence, now) {
  const id = `${from}|${to}|${kind}`;
  m.edges = m.edges.filter((e) => e.id !== id);
  m.edges.push({ id, from, to, kind, evidence, lastSeen: now });
}
function ingestDiscovery(m, result, current, now) {
  for (const scope of result.scopes) {
    m.scopes[scope.id] = { ...scope, lastSeen: now, coverage: result.coverage[scope.id] };
    const laptop = `local:${scope.adapter}`;
    addDevice(m, { id: laptop, name: `Laptop · ${scope.adapter}`, ip: scope.address, mac: scope.mac, role: "laptop", scope: scope.id, evidence: "Saját csatoló" }, now);
    for (const d of result.devices.filter((d) => d.scope === scope.id)) {
      const id = d.mac ? `mac:${d.mac}` : `ip:${scope.id}:${d.ip}`;
      const role = d.ip === current.gateway && scope.address === current.localIp ? "gateway" : current.dhcp?.some((x) => x.dhcpServer === d.ip && x.ip === scope.address) ? "dhcp" : "device";
      addDevice(m, { ...d, id, role: role === "device" ? m.devices[id]?.role || role : role, ...vendorOf(d.mac, d.name || m.devices[id]?.name), evidence: d.reachable ? "Ping-válasz" : "ARP-szomszéd (gyorsítótár)" }, now);
      // A route is logical, not proof of direct physical cabling.
      if (role === "gateway") edge(m, laptop, id, "route", "Alapértelmezett útvonal; köztes switch lehet", now);
    }
  }
  m.updatedAt = now;
  return m;
}
function fingerprint(visible) {
  return Object.fromEntries(visible.filter((v) => normMac(v.bssid) && Number.isFinite(v.signal)).map((v) => [normMac(v.bssid), Math.round(v.signal / 10) * 10]));
}
function similar(a, b) {
  const keys = Object.keys(a), other = Object.keys(b), common = keys.filter((k) => k in b);
  if (!common.length || common.length / new Set([...keys, ...other]).size < 0.6) return false;
  return common.reduce((s, k) => s + Math.abs(a[k] - b[k]), 0) / common.length <= 15;
}
function observeWifi(m, scan, label, now) {
  const f = fingerprint(scan.visible || []);
  // macOS/redacted scans with no BSSID cannot distinguish places reliably.
  if (!Object.keys(f).length) { if (!m.places.find((p) => p.id === m.currentPlace)?.manual) m.currentPlace = null; m.candidate = null; return m; }
  if (!m.candidate || !similar(m.candidate.fingerprint, f) || now - m.candidate.last > 180000) m.candidate = { fingerprint: f, since: now, count: 0, last: now };
  m.candidate.count++; m.candidate.last = now;
  if (m.candidate.count < 3 || now - m.candidate.since < 90000) { m.currentPlace = null; return m; }
  let p = m.places.find((p) => similar(p.fingerprint, f));
  if (!p) {
    p = { id: `place-${now}`, label: label || `Szimat-hely ${m.places.length + 1}`, named: Boolean(label), fingerprint: f, firstSeen: now, count: 0 };
    m.places.push(p);
  }
  if (label) { p.label = label; p.named = true; }
  p.lastSeen = now; p.count++; m.currentPlace = p.id;
  m.updatedAt = now;
  for (const v of scan.visible || []) {
    const mac = normMac(v.bssid); if (!mac) continue;
    const id = `mac:${mac}`, old = m.devices[id];
    addDevice(m, { ...old, id, mac, name: v.ssid, role: old?.role && old.role !== "ap" ? old.role : "ap", signal: v.signal, channel: v.channel, places: [...new Set([...(old?.places || []), p.id])], ...vendorOf(mac, v.ssid), evidence: "Wifi BSSID" }, now);
  }
  if (scan.connected?.bssid) {
    const ap = `mac:${normMac(scan.connected.bssid)}`;
    addDevice(m, { ...m.devices[ap], id: ap, mac: normMac(scan.connected.bssid), name: scan.connected.ssid, role: m.devices[ap]?.role || "ap", ...vendorOf(normMac(scan.connected.bssid), scan.connected.ssid), evidence: "Kapcsolódott wifi BSSID" }, now);
    addDevice(m, { id: "local:wifi", name: "Laptop · wifi", role: "laptop" }, now);
    edge(m, "local:wifi", ap, "wifi", "Kapcsolódott BSSID", now);
  }
  return m;
}
function recordPort(m, result) {
  if (!result.found) return m;
  const f = result.found, id = `switch:${f.chassis || f.switchName || f.mgmtIp}`;
  addDevice(m, { id, name: f.switchName || "Switch", ip: f.mgmtIp || null, role: "switch", evidence: f.proto }, result.t);
  const laptop = `local:${result.adapter}`;
  addDevice(m, { id: laptop, name: `Laptop · ${result.adapter}`, role: "laptop" }, result.t);
  edge(m, laptop, id, "cable", `${f.proto} · ${f.port}${f.portDesc ? ` · ${f.portDesc}` : ""}`, result.t);
  return m;
}
function recordCableNote(m, cable, text, now) {
  if (!cable || !text) return m;
  const id = `cable-note:${cable.id}`, laptop = `local:${cable.adapter}`;
  addDevice(m, { id, name: text.slice(0, 500), role: "cable-note", evidence: cable.via === "hunt" ? "Kihúzási próba + gazdi megnevezése" : "Gazdi megnevezése" }, now);
  addDevice(m, { id: laptop, name: `Laptop · ${cable.adapter}`, role: "laptop" }, now);
  edge(m, laptop, id, "cable", cable.via === "hunt" ? "Kihúzási próba + gazdi megnevezése" : "Gazdi megnevezése; nem automatikus mérés", now);
  return m;
}
function recordManualPlace(m, label, now) {
  if (!label) return m;
  let p = m.places.find((p) => p.manual && p.label === label);
  if (!p) { p = { id: `manual-${now}`, label, named: true, manual: true, fingerprint: {}, firstSeen: now, count: 0 }; m.places.push(p); }
  p.count++; p.lastSeen = now; m.currentPlace = p.id; m.updatedAt = now;
  return m;
}
module.exports = { initialMap, privateIp, contains, scopesFor, targetsFor, mayScan, parseNeighbors, vendorOf, ingestDiscovery, observeWifi, similar, recordPort, recordCableNote, recordManualPlace };