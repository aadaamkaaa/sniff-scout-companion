"use strict";
// Everything Terrier learns stays on this computer, in plain JSON files.
const fs = require("fs");
const path = require("path");

const NOISY = new Set(["dns_slow", "internet_slow", "gateway_slow", "dns_fail", "ip_change"]);
const KEEP_DAYS = 30;

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.config = this.readJson("config.json", {
      homeSsids: [], homeGatewayMacs: [], leaveAfterMin: 10, autoStart: true, quiet: false, firstRunAt: Date.now(),
    });
    this.state = this.readJson("state.json", null);
    this.wifiSeen = this.readJson("wifi-seen.json", {});
    this.cables = this.readJson("cables.json", []);
    this.location = this.readJson("location.json", { label: null, since: null });
    this.lastNoisy = {};
    this.recentEvents = this.readLines("events.jsonl").slice(-200);
    this.cleanup();
  }

  file(n) {
    return path.join(this.dir, n);
  }
  readJson(n, def) {
    try {
      const v = JSON.parse(fs.readFileSync(this.file(n), "utf8"));
      if (def === null || Array.isArray(def)) return v;
      return { ...def, ...v };
    } catch {
      return def;
    }
  }
  writeJson(n, v) {
    const tmp = this.file(n + ".tmp");
    fs.writeFileSync(tmp, JSON.stringify(v, null, 1));
    fs.renameSync(tmp, this.file(n));
  }
  append(n, obj) {
    fs.appendFileSync(this.file(n), JSON.stringify(obj) + "\n");
  }
  readLines(n) {
    try {
      return fs
        .readFileSync(this.file(n), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
    } catch {
      return [];
    }
  }
  day(t = Date.now()) {
    const d = new Date(t);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  saveConfig() {
    this.writeJson("config.json", this.config);
  }
  saveState(s) {
    this.state = s;
    this.writeJson("state.json", s);
  }
  setLocation(label) {
    this.location = { label: label || null, since: Date.now() };
    this.writeJson("location.json", this.location);
  }

  addSample(s) {
    this.append(`samples-${this.day(s.t)}.jsonl`, { ...s, loc: this.location.label || undefined });
  }

  /** @returns stored event or null when merged into a recent one */
  addEvent(e) {
    e.loc = this.location.label || undefined;
    if (NOISY.has(e.type)) {
      const last = this.lastNoisy[e.type];
      if (last && e.t - last.t < 10 * 60000) {
        last.count = (last.count || 1) + 1;
        return null;
      }
      this.lastNoisy[e.type] = e;
    }
    this.append("events.jsonl", e);
    this.recentEvents.push(e);
    if (this.recentEvents.length > 200) this.recentEvents.shift();
    return e;
  }

  addJournal(entry) {
    this.append("journal.jsonl", entry);
  }
  journal() {
    return this.readLines("journal.jsonl");
  }

  addScan(scan) {
    const loc = this.location.label || undefined;
    this.append(`scans-${this.day(scan.t)}.jsonl`, { ...scan, loc });
    for (const v of scan.visible) {
      const key = v.bssid || `ssid:${v.ssid}`;
      const w = (this.wifiSeen[key] ||= { ssid: v.ssid, bssid: v.bssid, firstSeen: scan.t, count: 0, minSignal: 100, maxSignal: 0, channels: [], places: [] });
      w.ssid = v.ssid;
      w.lastSeen = scan.t;
      w.count++;
      if (v.signal != null) {
        w.minSignal = Math.min(w.minSignal, v.signal);
        w.maxSignal = Math.max(w.maxSignal, v.signal);
      }
      if (v.channel && !w.channels.includes(v.channel)) w.channels.push(v.channel);
      if (loc && !w.places.includes(loc)) w.places.push(loc);
    }
    if (!this._wsTimer) {
      this._wsTimer = setTimeout(() => {
        this._wsTimer = null;
        this.writeJson("wifi-seen.json", this.wifiSeen);
      }, 30000);
    }
  }

  addCable(c) {
    this.cables.push(c);
    this.writeJson("cables.json", this.cables);
  }
  answerCable(id, text) {
    const c = this.cables.find((x) => x.id === id);
    if (c) {
      c.note = text;
      c.answeredAt = Date.now();
      this.writeJson("cables.json", this.cables);
    }
  }

  listDaily(prefix) {
    try {
      return fs.readdirSync(this.dir).filter((f) => f.startsWith(prefix) && f.endsWith(".jsonl")).sort();
    } catch {
      return [];
    }
  }

  cleanup() {
    const cutoff = this.day(Date.now() - KEEP_DAYS * 86400000);
    for (const f of [...this.listDaily("samples-"), ...this.listDaily("scans-")]) {
      const d = f.replace(/^\w+-/, "").replace(".jsonl", "");
      if (d < cutoff) fs.rmSync(this.file(f), { force: true });
    }
  }

  flush() {
    if (this._wsTimer) {
      clearTimeout(this._wsTimer);
      this._wsTimer = null;
    }
    this.writeJson("wifi-seen.json", this.wifiSeen);
  }
}

module.exports = { Store };
