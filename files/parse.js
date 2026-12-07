"use strict";
// Parsers for OS command output. Windows output may be localized (e.g. Hungarian),
// so we rely on locale-independent markers: SSID/BSSID labels, "%", "TTL=", numbers.

function normMac(s) {
  if (!s) return null;
  const m = String(s).match(/([0-9a-f]{1,2}[:-]){5}[0-9a-f]{1,2}/i);
  if (!m) return null;
  return m[0]
    .split(/[:-]/)
    .map((p) => p.padStart(2, "0").toLowerCase())
    .join(":");
}

function kv(line) {
  const i = line.indexOf(":");
  if (i < 0) return null;
  return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
}

// netsh wlan show interfaces
function parseNetshInterfaces(out) {
  const res = { connected: false, ssid: null, bssid: null, signal: null, channel: null, radio: null, band: null, raw: {} };
  for (const line of out.split(/\r?\n/)) {
    const p = kv(line);
    if (!p) continue;
    const [k, v] = p;
    if (!k) continue;
    res.raw[k] = v;
    if (/^SSID$/i.test(k)) res.ssid = v || null;
    else if (/BSSID$/i.test(k)) res.bssid = normMac(line);
    else if (/^\d{1,3}\s?%$/.test(v) && res.signal == null) res.signal = parseInt(v, 10);
    else if (/802\.11/.test(v)) res.radio = v;
    else if (/GHz/i.test(v)) res.band = v;
    else if (/channel|csatorna|kanal|canal/i.test(k)) res.channel = parseInt(v, 10) || null;
  }
  res.connected = Boolean(res.ssid);
  return res;
}

// netsh wlan show networks mode=bssid
function parseNetshNetworks(out) {
  const nets = [];
  let cur = null;
  let ap = null;
  for (const line of out.split(/\r?\n/)) {
    const ssidM = line.match(/^SSID\s+\d+\s*:\s*(.*)$/);
    if (ssidM) {
      cur = { ssid: ssidM[1].trim(), auth: null };
      ap = null;
      continue;
    }
    if (!cur) continue;
    const bM = line.match(/BSSID\s+\d+\s*:\s*(\S+)/i);
    if (bM) {
      ap = { ssid: cur.ssid, bssid: normMac(bM[1]), signal: null, channel: null, band: null, auth: cur.auth };
      nets.push(ap);
      continue;
    }
    const p = kv(line);
    if (!p) continue;
    const [k, v] = p;
    if (!ap) {
      if (/auth|hiteles|autentific/i.test(k)) cur.auth = v;
      continue;
    }
    if (/^\d{1,3}\s?%$/.test(v) && ap.signal == null) ap.signal = parseInt(v, 10);
    else if (/channel|csatorna|kanal|canal/i.test(k) && !/util|kihaszn/i.test(k)) ap.channel = parseInt(v, 10) || ap.channel;
    else if (/GHz/i.test(v)) ap.band = v;
  }
  return nets;
}

// route print -4 0.0.0.0  (Windows)
function parseWinRoute(out) {
  let best = null;
  const re = /^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+)/gm;
  let m;
  while ((m = re.exec(out))) {
    const metric = parseInt(m[3], 10);
    if (!best || metric < best.metric) best = { gateway: m[1], localIp: m[2], metric };
  }
  return best;
}

// route -n get default (macOS)
function parseMacRoute(out) {
  const gw = out.match(/gateway:\s*(\S+)/);
  const ifc = out.match(/interface:\s*(\S+)/);
  return gw ? { gateway: gw[1], iface: ifc ? ifc[1] : null } : null;
}

function parsePing(out) {
  const ok = /ttl[=:]/i.test(out);
  const t = out.match(/[=<]\s?(\d+(?:[.,]\d+)?)\s?ms/i);
  return { ok, ms: ok && t ? parseFloat(t[1].replace(",", ".")) : null };
}

// macOS: system_profiler SPAirPortDataType -json
function parseMacAirport(json) {
  const res = { current: null, visible: [] };
  try {
    const data = JSON.parse(json);
    const ifaces = (data.SPAirPortDataType?.[0]?.spairport_airport_interfaces) || [];
    for (const itf of ifaces) {
      const cur = itf.spairport_current_network_information;
      const sig = (s) => {
        const m = String(s || "").match(/(-?\d+)\s*dBm/);
        return m ? parseInt(m[1], 10) : null;
      };
      if (cur && !res.current) {
        res.current = {
          connected: true,
          ssid: cur._name || null,
          bssid: null,
          signalDbm: sig(cur.spairport_signal_noise),
          signal: dbmToPct(sig(cur.spairport_signal_noise)),
          channel: parseInt(String(cur.spairport_network_channel || ""), 10) || null,
          radio: cur.spairport_network_phymode || null,
          band: null,
          raw: cur,
        };
      }
      for (const n of itf.spairport_airport_other_local_wireless_networks || []) {
        const d = sig(n.spairport_signal_noise);
        res.visible.push({
          ssid: n._name,
          bssid: null,
          signal: dbmToPct(d),
          signalDbm: d,
          channel: parseInt(String(n.spairport_network_channel || ""), 10) || null,
          auth: n.spairport_security_mode || null,
        });
      }
    }
  } catch {
    /* ignore */
  }
  return res;
}

function dbmToPct(d) {
  if (d == null) return null;
  return Math.max(0, Math.min(100, 2 * (d + 100)));
}

// macOS ifconfig -> {en0: {mac, active, media}}
function parseIfconfig(out) {
  const res = {};
  let cur = null;
  for (const line of out.split(/\n/)) {
    const h = line.match(/^(\w+):\s+flags=/);
    if (h) {
      cur = res[h[1]] = { name: h[1], mac: null, active: false, media: null };
      continue;
    }
    if (!cur) continue;
    const e = line.match(/^\s+ether\s+(\S+)/);
    if (e) cur.mac = normMac(e[1]);
    const s = line.match(/^\s+status:\s+(\w+)/);
    if (s) cur.active = s[1] === "active";
    const md = line.match(/^\s+media:\s+(.*)$/);
    if (md) cur.media = md[1].trim();
  }
  return res;
}

function parseHardwarePorts(out) {
  const map = {};
  const re = /Hardware Port:\s*(.+)\nDevice:\s*(\S+)/g;
  let m;
  while ((m = re.exec(out))) map[m[2]] = m[1].trim();
  return map;
}

const HOTSPOT_NAME = /iphone|android|galaxy|redmi|xiaomi|pixel|huawei|oneplus|hotspot|honor|oppo|motorola|nokia/i;
function looksLikeHotspot({ gateway, ssid }) {
  if (gateway && (/^172\.20\.10\./.test(gateway) || /^192\.168\.43\./.test(gateway))) return true;
  if (ssid && HOTSPOT_NAME.test(ssid)) return true;
  return false;
}

/** Windows `ipconfig /all`: adapter -> DHCP server, gateway, IPv4. */
function parseIpconfigDhcp(out) {
  const res = [];
  let cur = null;
  for (const raw of String(out || "").split(/\r?\n/)) {
    if (/^\S/.test(raw) && /adapter|adaptor/i.test(raw)) {
      cur = { adapter: raw.replace(/^.*?adapter\s*/i, "").replace(/:\s*$/, "").trim(), dhcpServer: null, gateway: null, ip: null };
      res.push(cur);
      continue;
    }
    if (!cur) continue;
    const m = raw.match(/^\s+([^:]+?)[ .]*:\s*(.*)$/);
    const ipv4 = (v) => (v.match(/\d+\.\d+\.\d+\.\d+/) || [null])[0];
    if (m) {
      const k = m[1].toLowerCase();
      if (/dhcp server|server dhcp|dhcp-kiszolg/.test(k)) cur.dhcpServer = ipv4(m[2]);
      else if (/default gateway|gateway implicit|alapértelmezett átjáró/.test(k)) cur.gateway = ipv4(m[2]) || cur.gateway;
      else if (/ipv4/.test(k)) cur.ip = ipv4(m[2]);
    } else if (cur.gateway === null && /^\s+\d+\.\d+\.\d+\.\d+\s*$/.test(raw)) {
      /* continuation line of gateway list */
    }
  }
  return res.filter((r) => r.dhcpServer || r.ip);
}

module.exports = {
  parseIpconfigDhcp,
  normMac,
  parseNetshInterfaces,
  parseNetshNetworks,
  parseWinRoute,
  parseMacRoute,
  parsePing,
  parseMacAirport,
  parseIfconfig,
  parseHardwarePorts,
  looksLikeHotspot,
  dbmToPct,
};
