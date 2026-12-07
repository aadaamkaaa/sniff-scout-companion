"use strict";
// Terrier's nose: gentle, low-cost network probes. Only reads network status,
// never screen, keyboard or files.
const { execFile } = require("child_process");
const net = require("net");
const dns = require("dns");
const os = require("os");
const { EventEmitter } = require("events");
const P = require("./parse");

const IS_WIN = process.platform === "win32";
const IS_MAC = process.platform === "darwin";

// Every OS command gets a hard deadline: if Windows forgets to close the pipe
// (this froze the 0.1 nose for 8 hours), we kill it and carry on.
function run(cmd, args, timeout = 8000) {
  return new Promise((resolve) => {
    let done = false, child = null;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(guard);
      resolve(r);
    };
    const guard = setTimeout(() => {
      try { child?.kill("SIGKILL"); } catch { /* ignore */ }
      finish({ ok: false, out: "", err: "timeout", timedOut: true });
    }, timeout + 1500);
    try {
      child = execFile(cmd, args, { timeout, killSignal: "SIGKILL", windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
        finish({ ok: !err, out: String(stdout || ""), err: err ? String(stderr || err.message) : "" });
      });
      child.on("error", (e) => finish({ ok: false, out: "", err: String(e.message) }));
    } catch (e) {
      finish({ ok: false, out: "", err: String(e.message) });
    }
  });
}
/** Resolve to `fallback` if `p` takes longer than `ms`; the loop never waits forever. */
function withDeadline(p, ms, fallback) {
  let t;
  return Promise.race([p, new Promise((r) => { t = setTimeout(() => r(fallback), ms); })]).finally(() => clearTimeout(t));
}
const winCmd = (c, t) => run("cmd.exe", ["/d", "/c", `chcp 65001>nul & ${c}`], t);
const ps = (script, t = 15000) =>
  run(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`],
    t,
  );

function tcpPing(host, port, timeout = 2500) {
  return new Promise((resolve) => {
    const start = process.hrtime.bigint();
    const s = net.createConnection({ host, port });
    const done = (ms) => {
      s.destroy();
      resolve(ms);
    };
    s.setTimeout(timeout, () => done(null));
    s.once("connect", () => done(Number(process.hrtime.bigint() - start) / 1e6));
    s.once("error", () => done(null));
  });
}

function dnsProbe(timeout = 3000) {
  return new Promise((resolve) => {
    const r = new dns.Resolver({ timeout, tries: 1 });
    const start = Date.now();
    const t = setTimeout(() => {
      r.cancel();
      resolve({ ok: false, ms: null });
    }, timeout + 200);
    r.resolve4("www.google.com", (err) => {
      clearTimeout(t);
      resolve({ ok: !err, ms: err ? null : Date.now() - start });
    });
  });
}

class CpuMeter {
  constructor() {
    this.prev = this.read();
  }
  read() {
    let idle = 0, total = 0;
    for (const c of os.cpus()) {
      for (const k in c.times) total += c.times[k];
      idle += c.times.idle;
    }
    return { idle, total };
  }
  busyPct() {
    const cur = this.read();
    const di = cur.idle - this.prev.idle, dt = cur.total - this.prev.total;
    this.prev = cur;
    return dt > 0 ? Math.round(100 * (1 - di / dt)) : 0;
  }
}

class Sniffer extends EventEmitter {
  constructor() {
    super();
    this.intensity = "normal"; // normal | quiet | sleep
    this.cpu = new CpuMeter();
    this.cpuBusy = 0;
    this.current = {
      internetOk: null, internetMs: null, dnsOk: null, dnsMs: null,
      gateway: null, gatewayMac: null, gatewayMs: null, gatewayOk: null, localIp: null,
      wifi: null, visible: [], scanOk: null, scanIssue: null,
      adapters: [], onHotspot: false, cpuBusy: 0, updatedAt: null,
    };
    this.failStreak = 0;
    this.outage = null;
    this.adapterState = {};
    this.flaps = {};
    this.warnedSlowLink = new Set();
    this.lastWeakAt = 0;
    this.ifSig = "";
    this.timers = [];
    this.macPorts = {};
    this.lastTick = {};
    this.stuckCount = 0;
    this.dhcp = []; // [{ adapter, dhcpServer, gateway, ip }]
  }

  start() {
    this.loop("fast", () => this.fastTick(), 20000);
    this.loop("wifi", () => this.wifiTick(), 60000, 1500);
    this.loop("adapters", () => this.adapterTick(), 90000, 3000);
    this.loop("ifwatch", () => this.ifWatch(), 5000);
    this.loop("dhcp", () => this.dhcpTick(), 120000, 5000);
  }

  stop() {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  /** Watchdog: restart all loops. Called by main when the nose went silent. */
  restart(reason) {
    this.stuckCount++;
    this.event("watchdog_restart", { reason });
    this.stop();
    this.start();
  }

  setIntensity(v) {
    this.intensity = v;
  }

  factor(kind) {
    let f = 1;
    if (this.intensity === "quiet") f = 6; // performance mode: back off
    if (this.intensity === "sleep") f = kind === "wifi" ? 3 : 30; // only listen for the theatre wifi
    if (this.cpuBusy > 75) f *= 3; // the computer is working hard: step back
    return f;
  }

  loop(kind, fn, base, firstDelay = 0) {
    const tick = async () => {
      try {
        const r = await withDeadline(Promise.resolve().then(fn), 60000, "__stuck__");
        if (r === "__stuck__") this.event("probe_stuck", { kind });
      } catch (e) {
        this.emit("error", e);
      }
      this.lastTick[kind] = Date.now();
      this.timers = this.timers.filter((x) => x !== t0);
      const t = setTimeout(tick, base * this.factor(kind));
      t0 = t;
      this.timers.push(t);
    };
    let t0 = setTimeout(tick, firstDelay);
    this.timers.push(t0);
  }

  event(type, data = {}) {
    this.emit("event", { t: Date.now(), type, ...data });
  }

  async findGateway() {
    if (IS_WIN) {
      const r = await run("route.exe", ["print", "-4", "0.0.0.0"], 5000);
      return P.parseWinRoute(r.out);
    }
    if (IS_MAC) {
      const r = await run("/sbin/route", ["-n", "get", "default"], 5000);
      return P.parseMacRoute(r.out);
    }
    const r = await run("ip", ["route", "show", "default"], 3000);
    const m = r.out.match(/default via (\S+)/);
    return m ? { gateway: m[1] } : null;
  }

  async pingGateway(gw) {
    const r = IS_WIN
      ? await run("ping.exe", ["-n", "1", "-w", "1500", gw], 4000)
      : await run(IS_MAC ? "/sbin/ping" : "ping", ["-c", "1", "-t", "2", gw], 4000);
    return P.parsePing(r.out);
  }

  async gatewayMacOf(gw) {
    const r = IS_WIN ? await run("arp.exe", ["-a", gw], 4000) : await run("/usr/sbin/arp", ["-n", gw], 4000);
    return P.normMac(r.out);
  }

  async fastTick() {
    this.cpuBusy = this.cpu.busyPct();
    const c = this.current;
    const [a, b, d, route] = await Promise.all([
      tcpPing("1.1.1.1", 443),
      tcpPing("8.8.8.8", 53),
      dnsProbe(),
      this.findGateway(),
    ]);
    const internetMs = [a, b].filter((x) => x != null).sort((x, y) => x - y)[0] ?? null;
    const internetOk = internetMs != null;
    let gw = { ok: null, ms: null };
    if (route?.gateway) {
      gw = await this.pingGateway(route.gateway);
      if (route.gateway !== c.gateway || !c.gatewayMac) {
        const mac = await this.gatewayMacOf(route.gateway);
        if (c.gateway && route.gateway !== c.gateway) {
          this.event("gateway_change", { from: c.gateway, to: route.gateway, mac });
        }
        c.gatewayMac = mac;
      }
    } else {
      c.gatewayMac = null;
    }
    Object.assign(c, {
      internetOk, internetMs: internetMs && Math.round(internetMs),
      dnsOk: d.ok, dnsMs: d.ms,
      gateway: route?.gateway || null, localIp: route?.localIp || (route?.iface ? (os.networkInterfaces()[route.iface] || []).find((a) => a.family === "IPv4")?.address : null) || null,
      gatewayOk: gw.ok, gatewayMs: gw.ms,
      cpuBusy: this.cpuBusy, updatedAt: Date.now(),
    });
    c.onHotspot = P.looksLikeHotspot({ gateway: c.gateway, ssid: c.wifi?.ssid });

    // Outage tracking (2 failed probes in a row = really gone)
    if (!internetOk) {
      this.failStreak++;
      if (this.failStreak === 2 && !this.outage) {
        this.outage = { start: Date.now() - 20000, gatewayOk: gw.ok, hadRoute: Boolean(route), dnsOk: d.ok, ssid: c.wifi?.ssid || null };
        this.event("outage_start", { ...this.outage });
      }
    } else {
      if (this.outage) {
        const dur = Date.now() - this.outage.start;
        this.event("outage_end", { ...this.outage, durationSec: Math.round(dur / 1000) });
        this.outage = null;
      }
      this.failStreak = 0;
      if (!d.ok) this.event("dns_fail", {});
      else if (d.ms > 1000) this.event("dns_slow", { ms: d.ms });
      if (internetMs > 400) this.event("internet_slow", { ms: Math.round(internetMs) });
    }
    if (gw.ok && gw.ms > 80) this.event("gateway_slow", { ms: gw.ms, gateway: c.gateway });

    this.emit("sample", {
      t: c.updatedAt, net: internetOk ? 1 : 0, ims: c.internetMs, dns: d.ms, gw: gw.ms, gwok: gw.ok ? 1 : gw.ok === false ? 0 : null,
      ssid: c.wifi?.ssid || null, sig: c.wifi?.signal ?? null, cpu: this.cpuBusy, hot: c.onHotspot ? 1 : 0,
    });
    this.emit("update", c);
  }

  async wifiTick() {
    const c = this.current;
    let wifi = null, visible = [], scanOk = true, scanIssue = null;
    if (IS_WIN) {
      const i = await winCmd("netsh wlan show interfaces");
      wifi = P.parseNetshInterfaces(i.out);
      const n = await winCmd("netsh wlan show networks mode=bssid");
      visible = P.parseNetshNetworks(n.out);
      if (!visible.length && /location|helymeghat|hely/i.test(n.out + i.out)) {
        scanOk = false;
        scanIssue = "location";
      } else if (!i.ok && !n.ok) {
        scanOk = false;
        scanIssue = "nowifi";
      }
    } else if (IS_MAC) {
      const r = await run("/usr/sbin/system_profiler", ["SPAirPortDataType", "-json"], 25000);
      const parsed = P.parseMacAirport(r.out);
      wifi = parsed.current;
      visible = parsed.visible;
      if (wifi?.ssid && /redacted/i.test(wifi.ssid)) scanIssue = "location";
      if (!r.ok) {
        scanOk = false;
        scanIssue = "nowifi";
      }
    }
    const prev = c.wifi;
    if (prev?.connected && wifi?.connected) {
      if (prev.ssid !== wifi.ssid) this.event("wifi_switch", { from: prev.ssid, to: wifi.ssid, signal: wifi.signal });
      else if (prev.bssid && wifi.bssid && prev.bssid !== wifi.bssid)
        this.event("wifi_roam", { ssid: wifi.ssid, from: prev.bssid, to: wifi.bssid, signal: wifi.signal });
    } else if (prev?.connected && !wifi?.connected) this.event("wifi_lost", { ssid: prev.ssid });
    else if (prev && !prev.connected && wifi?.connected) this.event("wifi_join", { ssid: wifi.ssid, signal: wifi.signal });

    if (wifi?.connected && wifi.signal != null && wifi.signal < 40 && Date.now() - this.lastWeakAt > 15 * 60000) {
      this.lastWeakAt = Date.now();
      this.event("weak_signal", { ssid: wifi.ssid, signal: wifi.signal });
    }
    // Hotspot while a stronger regular wifi is around?
    const onHot = P.looksLikeHotspot({ gateway: c.gateway, ssid: wifi?.ssid });
    if (onHot && wifi?.connected) {
      const better = visible
        .filter((v) => v.ssid && v.ssid !== wifi.ssid && !P.looksLikeHotspot({ ssid: v.ssid }) && (v.signal ?? 0) >= (wifi.signal ?? 0))
        .sort((x, y) => (y.signal ?? 0) - (x.signal ?? 0))[0];
      if (!this._hotNoted || this._hotNoted !== wifi.ssid) {
        this._hotNoted = wifi.ssid;
        this.event("hotspot", { ssid: wifi.ssid, signal: wifi.signal, betterSsid: better?.ssid || null, betterSignal: better?.signal ?? null });
      }
    } else this._hotNoted = null;

    Object.assign(c, { wifi, visible, scanOk, scanIssue, onHotspot: onHot });
    this.emit("scan", { t: Date.now(), connected: wifi ? { ssid: wifi.ssid, bssid: wifi.bssid, signal: wifi.signal, channel: wifi.channel, band: wifi.band, radio: wifi.radio } : null, visible });
    this.emit("observation", { visibleSsids: visible.map((v) => v.ssid).filter(Boolean), connectedSsid: wifi?.ssid || null, gatewayMac: c.gatewayMac, unknown: !scanOk && !c.gatewayMac });
    this.emit("update", c);
  }

  async adapterTick() {
    let adapters = [];
    if (IS_WIN) {
      const r = await ps(
        "Get-NetAdapter | Select-Object Name,InterfaceDescription,Status,LinkSpeed,MacAddress,MediaType,PhysicalMediaType,DriverDate,DriverVersionString,Virtual,HardwareInterface | ConvertTo-Json -Compress",
      );
      try {
        let arr = JSON.parse(r.out.trim() || "[]");
        if (!Array.isArray(arr)) arr = [arr];
        adapters = arr.map((a) => ({
          name: a.Name, desc: a.InterfaceDescription, status: a.Status, up: a.Status === "Up",
          speed: a.LinkSpeed, mac: P.normMac(a.MacAddress), media: a.PhysicalMediaType || a.MediaType,
          wired: /802\.3/.test(String(a.PhysicalMediaType || a.MediaType)) && !a.Virtual,
          wireless: /802\.11|Native 802\.11|Wireless/i.test(String(a.PhysicalMediaType || a.MediaType)),
          virtual: Boolean(a.Virtual) || a.HardwareInterface === false,
          driverDate: a.DriverDate ? String(a.DriverDate).replace(/\/Date\((\d+)\)\//, (_, ms) => new Date(+ms).toISOString().slice(0, 10)) : null,
          driverVersion: a.DriverVersionString || null,
        }));
      } catch {
        /* ignore */
      }
    } else if (IS_MAC) {
      if (!Object.keys(this.macPorts).length || Math.random() < 0.1) {
        const hp = await run("/usr/sbin/networksetup", ["-listallhardwareports"], 8000);
        this.macPorts = P.parseHardwarePorts(hp.out);
      }
      const r = await run("/sbin/ifconfig", [], 5000);
      const ifs = P.parseIfconfig(r.out);
      adapters = Object.entries(this.macPorts)
        .filter(([dev]) => ifs[dev])
        .map(([dev, port]) => {
          const i = ifs[dev];
          const sp = (i.media || "").match(/\((\d+)(base|G)/i);
          return {
            name: `${port} (${dev})`, desc: port, status: i.active ? "Up" : "Disconnected", up: i.active,
            speed: sp ? (sp[2].toUpperCase() === "G" ? `${sp[1]} Gbps` : `${sp[1]} Mbps`) : null,
            mac: i.mac, media: i.media, wired: /ethernet|thunderbolt|lan|usb.*lan/i.test(port) && !/bridge/i.test(port),
            wireless: /wi-?fi|airport/i.test(port), virtual: false,
          };
        });
    }
    const now = Date.now();
    for (const a of adapters) {
      if (a.virtual) continue;
      const key = a.mac || a.name;
      const prev = this.adapterState[key];
      if (prev && prev.up !== a.up && a.wired) {
        this.event(a.up ? "cable_in" : "cable_out", { adapter: a.name, speed: a.speed, gatewayMac: this.current.gatewayMac });
        const f = (this.flaps[key] = (this.flaps[key] || []).filter((t) => now - t < 3 * 60000));
        f.push(now);
        if (f.length >= 3) {
          this.event("link_flap", { adapter: a.name, count: f.length });
          this.flaps[key] = [];
        }
      }
      if (a.wired && a.up && /^(10|100)\s?Mbps/i.test(String(a.speed)) && !this.warnedSlowLink.has(key + a.speed)) {
        this.warnedSlowLink.add(key + a.speed);
        this.event("slow_link", { adapter: a.name, speed: a.speed, desc: a.desc });
      }
      this.adapterState[key] = { up: a.up, speed: a.speed };
    }
    this.current.adapters = adapters;
    this.emit("adapters", adapters);
    this.emit("update", this.current);
  }

  ifWatch() {
    const ifs = os.networkInterfaces();
    const sig = Object.entries(ifs)
      .map(([n, list]) => n + ":" + (list || []).filter((x) => x.family === "IPv4" && !x.internal).map((x) => x.address).join(","))
      .sort()
      .join("|");
    if (this.ifSig && sig !== this.ifSig) {
      this.event("ip_change", {});
      setTimeout(() => {
        this.adapterTick().catch(() => {});
        this.wifiTick().catch(() => {});
      }, 2500);
    }
    this.ifSig = sig;
  }

  /** Which DHCP server gave each adapter its address (finds a second, rogue router). */
  async dhcpTick() {
    let list = [];
    if (IS_WIN) {
      const r = await winCmd("ipconfig /all", 10000);
      list = P.parseIpconfigDhcp(r.out);
    } else if (IS_MAC) {
      for (const dev of ["en0", "en1", "en2", "en3", "en4", "en5"]) {
        const r = await run("/usr/sbin/ipconfig", ["getoption", dev, "server_identifier"], 3000);
        const ip = r.out.trim();
        if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) list.push({ adapter: dev, dhcpServer: ip, gateway: null, ip: null });
      }
    }
    // Moving to another network (other gateway) is not a rogue router: start fresh there.
    const netKey = this.current.gateway || "";
    const sameNet = this.dhcpKey === netKey;
    if (!sameNet) { this.dhcpKey = netKey; this.dhcpSeen = new Set(); }
    const prev = new Map(this.dhcp.map((d) => [d.adapter, d.dhcpServer]));
    for (const d of list) {
      const before = prev.get(d.adapter);
      if (sameNet && before && d.dhcpServer && before !== d.dhcpServer) this.event("dhcp_server_change", { adapter: d.adapter, from: before, to: d.dhcpServer });
    }
    const servers = [...new Set(list.map((d) => d.dhcpServer).filter(Boolean))];
    this.dhcpSeen ||= new Set();
    for (const sv of servers) {
      if (!this.dhcpSeen.has(sv)) {
        this.dhcpSeen.add(sv);
        if (this.dhcpSeen.size > 1) this.event("dhcp_multiple", { servers: [...this.dhcpSeen] });
      }
    }
    this.dhcp = list;
    this.current.dhcp = list;
  }

  refreshNow() {
    this.fastTick().catch(() => {});
    this.wifiTick().catch(() => {});
    this.adapterTick().catch(() => {});
  }
}

module.exports = { Sniffer, run };
