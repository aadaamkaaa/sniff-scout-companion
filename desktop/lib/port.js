"use strict";
// Which switch port is this cable plugged into?
// 1) Smart (managed) switches announce themselves every 30-60 s with LLDP or CDP
//    frames; we capture one and read switch name + port. Pure parsers below.
// 2) Dumb switches send nothing -> the "unplug hunt" (cablehunt.js) is the only honest way.

const LLDP_DST = "0180c200000e";
const CDP_DST = "01000ccccccc";
const CAPTURE_SEC = 65; // CDP default interval is 60 s

/** Pull every hex byte out of a tcpdump -xx / pktmon --hex dump and find LLDP/CDP frames. */
function framesFromHex(text) {
  const hex = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const body = line.replace(/^\s*(0x)?[0-9a-f]{4,8}:?\s+/i, " ").replace(/\s{2,}\S.*$/, (m) => (/^\s+([0-9a-f]{2,4}\s*)+$/i.test(m) ? m : ""));
    const m = body.match(/\b[0-9a-f]{2}(?:[0-9a-f]{2})?\b/gi);
    if (m) hex.push(m.join(""));
  }
  const all = hex.join("").toLowerCase();
  const out = [];
  for (const dst of [LLDP_DST, CDP_DST]) {
    let i = all.indexOf(dst);
    while (i !== -1) {
      if (i % 2 === 0) out.push(Buffer.from(all.slice(i, i + 3000).replace(/(.{2})/g, "$1").slice(0, Math.floor((all.length - i) / 2) * 2), "hex"));
      i = all.indexOf(dst, i + 2);
    }
  }
  return out;
}

const mac = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join(":");
const txt = (b) => b.toString("utf8").replace(/[\x00-\x1f]/g, "").trim();

function parseLldp(buf) {
  if (!buf || buf.length < 16 || buf.readUInt16BE(12) !== 0x88cc) return null;
  const r = { proto: "LLDP", chassis: null, port: null, portDesc: null, switchName: null, switchDesc: null, mgmtIp: null };
  let o = 14;
  while (o + 2 <= buf.length) {
    const h = buf.readUInt16BE(o), type = h >> 9, len = h & 0x1ff;
    const v = buf.subarray(o + 2, o + 2 + len);
    if (type === 0 || v.length < len) break;
    if (type === 1) r.chassis = v[0] === 4 ? mac(v.subarray(1)) : txt(v.subarray(1));
    if (type === 2) r.port = v[0] === 3 ? mac(v.subarray(1)) : txt(v.subarray(1));
    if (type === 4) r.portDesc = txt(v);
    if (type === 5) r.switchName = txt(v);
    if (type === 6) r.switchDesc = txt(v).slice(0, 120);
    if (type === 8 && v[1] === 1 && v[0] >= 5) r.mgmtIp = [...v.subarray(2, 6)].join(".");
    o += 2 + len;
  }
  return r.port || r.switchName ? r : null;
}

function parseCdp(buf) {
  if (!buf || buf.length < 30 || buf.subarray(0, 6).toString("hex") !== CDP_DST) return null;
  if (buf.subarray(14, 17).toString("hex") !== "aaaa03" || buf.readUInt16BE(20) !== 0x2000) return null;
  const r = { proto: "CDP", chassis: null, port: null, portDesc: null, switchName: null, switchDesc: null, mgmtIp: null };
  let o = 26;
  while (o + 4 <= buf.length) {
    const type = buf.readUInt16BE(o), len = buf.readUInt16BE(o + 2);
    if (len < 4 || o + len > buf.length) break;
    const v = buf.subarray(o + 4, o + len);
    if (type === 1) r.switchName = txt(v);
    if (type === 3) r.port = txt(v);
    if (type === 6) r.switchDesc = txt(v).slice(0, 120);
    o += len;
  }
  return r.port || r.switchName ? r : null;
}

/** Best announcement found in a capture dump, or null (= dumb switch / nothing heard). */
function findPort(text) {
  for (const f of framesFromHex(text)) {
    const r = parseLldp(f) || parseCdp(f);
    if (r) return r;
  }
  return null;
}

function describe(r) {
  if (!r) return null;
  const sw = r.switchName || r.chassis || "ismeretlen switch";
  const port = r.portDesc && r.portDesc !== r.port ? `${r.port} (${r.portDesc})` : r.port || "?";
  return `${sw} → ${port}`;
}

module.exports = { framesFromHex, parseLldp, parseCdp, findPort, describe, CAPTURE_SEC };
