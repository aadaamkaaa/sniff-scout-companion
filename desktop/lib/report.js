"use strict";
// Builds "today" stats for the window and the full Szimat-napló export file.
const os = require("os");
const { describeEvent } = require("./voice");

function avg(a) {
  const v = a.filter((x) => typeof x === "number");
  return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null;
}
function pct(a, b) {
  return b ? Math.round((1000 * a) / b) / 10 : null;
}
function durText(sec) {
  if (sec < 60) return `${sec} mp`;
  if (sec < 3600) return `${Math.round(sec / 60)} perc`;
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return m ? `${h} óra ${m} perc` : `${h} óra`;
}

function statsFor(samples, events, wifiSeen) {
  const n = samples.length;
  const up = samples.filter((s) => s.net === 1).length;
  const outages = events.filter((e) => e.type === "outage_end");
  const outageSec = outages.reduce((s, e) => s + (e.durationSec || 0), 0);
  const sniffSec = n ? Math.max(60, Math.round((samples[n - 1].t - samples[0].t) / 1000)) : 0;
  const curious = [...events].reverse().find((e) => ["hotspot", "link_flap", "slow_link", "weak_signal"].includes(e.type));
  return {
    samples: n,
    sniffText: durText(sniffSec),
    internetUptimePct: pct(up, n),
    avgInternetMs: avg(samples.map((s) => s.ims)),
    avgGatewayMs: avg(samples.map((s) => s.gw)),
    avgDnsMs: avg(samples.map((s) => s.dns)),
    gatewayLossPct: pct(samples.filter((s) => s.gwok === 0).length, samples.filter((s) => s.gwok != null).length),
    outages: outages.length,
    outageText: durText(outageSec),
    wifiCount: new Set(Object.values(wifiSeen).map((w) => w.ssid).filter(Boolean)).size,
    highlight: curious ? describeEvent(curious) : null,
  };
}

function hourly(samples) {
  const by = {};
  for (const s of samples) {
    const d = new Date(s.t);
    const k = `${d.toISOString().slice(0, 10)} ${String(d.getHours()).padStart(2, "0")}:00`;
    (by[k] ||= []).push(s);
  }
  return Object.entries(by).map(([hour, list]) => ({
    hour,
    samples: list.length,
    internetUptimePct: pct(list.filter((s) => s.net === 1).length, list.length),
    avgInternetMs: avg(list.map((s) => s.ims)),
    maxInternetMs: Math.max(0, ...list.map((s) => s.ims || 0)),
    avgGatewayMs: avg(list.map((s) => s.gw)),
    gatewayLossPct: pct(list.filter((s) => s.gwok === 0).length, list.filter((s) => s.gwok != null).length),
    avgDnsMs: avg(list.map((s) => s.dns)),
    avgSignal: avg(list.map((s) => s.sig)),
    avgCpu: avg(list.map((s) => s.cpu)),
    ssids: [...new Set(list.map((s) => s.ssid).filter(Boolean))],
    places: [...new Set(list.map((s) => s.loc).filter(Boolean))],
    onHotspotPct: pct(list.filter((s) => s.hot === 1).length, list.length),
  }));
}

function buildExport(store, current, version) {
  const sampleFiles = store.listDaily("samples-");
  const scanFiles = store.listDaily("scans-");
  const samples = sampleFiles.flatMap((f) => store.readLines(f));
  const scans = scanFiles.flatMap((f) => store.readLines(f));
  const events = store.readLines("events.jsonl");
  return {
    format: "terrier-szimatnaplo",
    formatVersion: 1,
    appVersion: version,
    generatedAt: new Date().toISOString(),
    readme:
      "Terrier szimat-napló. Csak hálózati adatokat tartalmaz (internet, router, wifi, kábel, a gazdi jegyzetei). Képernyőt, billentyűzetet, fájlokat Terrier nem figyel.",
    device: { hostname: os.hostname(), platform: process.platform, release: os.release(), arch: os.arch(), cpus: os.cpus().length, memGb: Math.round(os.totalmem() / 1e9) },
    config: { homeSsids: store.config.homeSsids, homeGatewayMacs: store.config.homeGatewayMacs, leaveAfterMin: store.config.leaveAfterMin, firstRunAt: store.config.firstRunAt },
    daysCovered: sampleFiles.map((f) => f.slice(8, 18)),
    summary: statsFor(samples, events, store.wifiSeen),
    hourly: hourly(samples),
    events: events.map((e) => ({ ...e, time: new Date(e.t).toISOString(), say: describeEvent(e) })),
    journal: store.journal().map((j) => ({ ...j, time: new Date(j.t).toISOString() })),
    cables: store.cables,
    networkMap: store.readJson("network-map.json", null),
    wifiSeen: Object.values(store.wifiSeen).sort((a, b) => b.count - a.count),
    currentSnapshot: current,
    recentScans: scans.slice(-600),
    recentSamples: samples.slice(-3000),
  };
}

module.exports = { statsFor, buildExport, hourly, durText };
