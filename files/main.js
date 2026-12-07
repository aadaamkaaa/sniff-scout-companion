"use strict";
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, Notification, dialog, shell, screen, powerMonitor } = require("electron");
const path = require("path");
const fs = require("fs");
const { Sniffer, run: runCmd } = require("./lib/sniffer");
const repair = require("./lib/repair");
const { Store } = require("./lib/store");
const area = require("./lib/area");
const voice = require("./lib/voice");
const report = require("./lib/report");
const { CoreClient } = require("./lib/core-client");
const portLib = require("./lib/port");
const hunt = require("./lib/cablehunt");
const networkMap = require("./lib/network-map");
const { scanNetwork } = require("./lib/discovery");

const IS_WIN = process.platform === "win32";
const IS_MAC = process.platform === "darwin";
const asset = (f) => path.join(__dirname, "assets", f);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let tray, win, store, sniffer, areaState;
let pending = []; // questions Terrier wants to ask
let lastBubble = null;
let quitting = false;
let core;
let lastSampleAt = Date.now();
let shiftEndedFlag = false;
let learnedMap = networkMap.initialMap();
let mapScan = { running: false, last: null, progress: null, error: null };
let mapCancelled = false, mapLabel = null;
let mapCursors = {};

app.on("second-instance", () => showWindow());

function notify(title, body) {
  if (store?.config.quiet) return;
  try {
    if (IS_WIN && tray) tray.displayBalloon({ title, content: body, iconType: "none", icon: nativeImage.createFromPath(asset("terrier-happy.png")).resize({ width: 64 }) });
    else if (Notification.isSupported()) new Notification({ title, body, silent: true }).show();
  } catch {
    /* ignore */
  }
}

function trayImage(kind) {
  if (IS_WIN) return nativeImage.createFromPath(asset(`tray-${kind}.ico`));
  return nativeImage.createFromPath(asset(`tray-${kind}.png`));
}

function modeLabel() {
  if (store.config.quiet) return "Csendes mód (előadás) 🤫";
  if (areaState.mode === "asleep") return "Alszom 💤";
  if (areaState.mode === "setup") return "Szimatolok (még nem tudom, melyik a színház) 🐾";
  return "Szimatolok a színházban 🐾";
}

function refreshTray() {
  if (!tray) return;
  tray.setImage(trayImage(areaState.mode === "asleep" ? "sleep" : "happy"));
  tray.setToolTip(`Terrier — ${modeLabel()}`);
  const asleep = areaState.mode === "asleep";
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Szia, Terrier! 🐶", click: showWindow },
      { label: modeLabel(), enabled: false },
      { type: "separator" },
      asleep ? { label: "Ébresztő! Szimatolj!", click: () => doWakeUp() } : { label: "Vége a műszaknak 👋", click: () => doEndShift() },
      { label: "Csendes mód (előadás alatt)", type: "checkbox", checked: Boolean(store.config.quiet), click: (i) => setQuiet(i.checked) },
      { label: "Szimat-napló mentése…", click: () => exportReport() },
      { type: "separator" },
      { label: "Kilépés", click: () => { quitting = true; app.quit(); } },
    ]),
  );
}

function applyIntensity() {
  sniffer.setIntensity(areaState.mode === "asleep" ? "sleep" : store.config.quiet ? "quiet" : "normal");
}

function setArea(next, evt) {
  areaState = next;
  if (next.mode !== "awake") {
    learnedMap.candidate = null;
    learnedMap.currentPlace = null;
    mapCancelled = true;
  }
  store.saveState(areaState);
  applyIntensity();
  refreshTray();
  if (evt === "arrived") {
    store.addEvent({ t: Date.now(), type: "arrived" });
    say(voice.arrived(), "sniff");
    notify("Terrier 🐾", voice.arrived());
  } else if (evt === "left") {
    store.addEvent({ t: Date.now(), type: "left" });
    store.flush();
    notify("Terrier 💤", voice.goodbye());
    say(voice.goodbye(), "sleep");
  }
  pushState();
}

function doEndShift() {
  shiftEndedFlag = true;
  setTimeout(() => coreSync(), 2000);
  store.addEvent({ t: Date.now(), type: "shift_end" });
  store.flush();
  const bye = voice.goodbye();
  say(bye, "sleep");
  notify("Terrier 💤", bye);
  setArea(area.endShift(areaState));
}
function doWakeUp() {
  say("Vau! Itt vagyok, szimatolok tovább! 🐾", "happy");
  setArea(area.wakeUp(areaState, store.config));
  sniffer.refreshNow();
}
function setQuiet(q) {
  store.config.quiet = q;
  store.saveConfig();
  say(q ? "Psszt… csendben figyelek, nem zavarok az előadásban. 🤫" : "Újra teljes orral szimatolok! 🐾", q ? "sleep" : "happy");
  applyIntensity();
  refreshTray();
  pushState();
}

function say(text, mood = "happy") {
  lastBubble = { text, mood, t: Date.now() };
  pushState();
}

function todayData() {
  const samples = store.readLines(`samples-${store.day()}.jsonl`);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const events = store.recentEvents.filter((e) => e.t >= start.getTime());
  return { samples, events };
}

function buildState() {
  const { samples, events } = todayData();
  const stats = report.statsFor(samples, events, store.wifiSeen);
  const c = sniffer.current;
  const visible = [...new Map(c.visible.filter((v) => v.ssid).sort((a, b) => (b.signal ?? 0) - (a.signal ?? 0)).map((v) => [v.ssid, v])).values()].slice(0, 25);
  return {
    version: app.getVersion(),
    platform: process.platform,
    mode: areaState.mode,
    quiet: Boolean(store.config.quiet),
    configured: area.isConfigured(store.config),
    config: { homeSsids: store.config.homeSsids, homeGatewayMacs: store.config.homeGatewayMacs, autoStart: store.config.autoStart, leaveAfterMin: store.config.leaveAfterMin },
    location: store.location,
    current: {
      internetOk: c.internetOk, internetMs: c.internetMs, dnsMs: c.dnsMs, gatewayMs: c.gatewayMs, gatewayOk: c.gatewayOk, gateway: c.gateway, gatewayMac: c.gatewayMac,
      ssid: c.wifi?.ssid || null, signal: c.wifi?.signal ?? null, onHotspot: c.onHotspot, scanIssue: c.scanIssue, cpuBusy: c.cpuBusy,
      wired: (c.adapters || []).filter((a) => a.wired && a.up).map((a) => ({ name: a.name, speed: a.speed })),
      updatedAt: c.updatedAt,
    },
    visible,
    stats,
    news: voice.newsSummary(stats),
    greeting: voice.greeting(),
    bubble: lastBubble,
    events: events.slice(-40).reverse().map((e) => ({ t: e.t, type: e.type, say: voice.describeEvent(e), mood: voice.moodFor(e) })),
    pending,
    portScan: { running: portScan.running, last: portScan.last && { place: portScan.last.place, ok: Boolean(portScan.last.found), t: portScan.last.t } },
    hunt: huntState ? { active: huntState.active, started: huntState.started } : null,
    hasCable: Boolean(sniffer && wiredAdapter()),
    journalCount: store.journal().length,
    core: core ? core.view() : null,
    dhcp: c.dhcp || [],
    networkMap: { ...learnedMap, scan: mapScan, canScan: canMapScan() },
  };
}

let pushTimer = null;
function pushState() {
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    if (win && !win.isDestroyed()) win.webContents.send("state", buildState());
  }, 150);
}

function createWindow() {
  win = new BrowserWindow({
    width: 420,
    height: 680,
    show: false,
    frame: false,
    resizable: false,
    transparent: true,
    skipTaskbar: true,
    alwaysOnTop: false,
    hasShadow: true,
    icon: asset("icon.png"),
    title: "Terrier",
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, "ui", "index.html"));
  win.on("close", (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow();
  const { width, height } = win.getBounds();
  const display = screen.getDisplayNearestPoint(tray ? { x: tray.getBounds().x, y: tray.getBounds().y } : screen.getCursorScreenPoint());
  const wa = display.workArea;
  const x = Math.round(wa.x + wa.width - width - 16);
  const y = IS_MAC ? wa.y + 8 : Math.round(wa.y + wa.height - height - 12);
  win.setPosition(x, y);
  if (!lastBubble || Date.now() - lastBubble.t > 10 * 60000) lastBubble = { text: voice.greeting(), mood: areaState.mode === "asleep" ? "sleep" : "happy", t: Date.now() };
  win.show();
  win.focus();
  win.webContents.send("state", buildState());
}

async function exportReport() {
  store.flush();
  const data = report.buildExport(store, sniffer.current, app.getVersion());
  const name = `Terrier-szimatnaplo-${require("os").hostname().replace(/[^\w-]/g, "")}-${store.day()}.json`;
  const res = await dialog.showSaveDialog(win && win.isVisible() ? win : undefined, {
    title: "Szimat-napló mentése",
    defaultPath: path.join(app.getPath("desktop"), name),
    filters: [{ name: "Szimat-napló", extensions: ["json"] }],
  });
  if (res.canceled || !res.filePath) return { ok: false };
  fs.writeFileSync(res.filePath, JSON.stringify(data, null, 1));
  shell.showItemInFolder(res.filePath);
  say("Kész a szimat-napló! 🦴 Ezt a fájlt küldd el, és együtt okosodunk tovább!", "happy");
  return { ok: true, path: res.filePath };
}

function wireSniffer() {
  sniffer.on("sample", (s) => {
    lastSampleAt = Date.now();
    if (areaState.mode !== "asleep") store.addSample(s);
  });
  sniffer.on("scan", (s) => {
    if (canMapScan()) {
      const previousPlace = learnedMap.currentPlace;
      networkMap.observeWifi(learnedMap, s, mapLabel, s.t);
      if (learnedMap.currentPlace) {
        mapLabel = null;
        const place = learnedMap.places.find((p) => p.id === learnedMap.currentPlace);
        if (place && store.location.label !== place.label) store.setLocation(place.label);
      } else if (previousPlace && !mapLabel) store.setLocation("");
      saveMap();
      pushState();
    } else {
      learnedMap.candidate = null;
      learnedMap.currentPlace = null;
    }
    if (areaState.mode !== "asleep") store.addScan(s);
  });
  sniffer.on("event", (e) => {
    if (areaState.mode === "asleep") return;
    const saved = store.addEvent(e);
    if (!saved) return;
    if (e.type === "cable_in" && !pending.some((p) => String(p.id).startsWith("hunt-"))) {
      const id = `cable-${e.t}`;
      store.addCable({ id, t: e.t, adapter: e.adapter, speed: e.speed, gatewayMac: e.gatewayMac, loc: store.location.label || null, note: null });
      pending = pending.filter((p) => p.kind !== "cable");
      pending.unshift({ id, kind: "cable", text: "Új kábelt szimatoltam! 🔌 Hova vezet ez? (pl. „32-es kábel, 4-es doboz, színpad bal”)" });
      notify("Terrier 🔌", "Új kábelt szimatoltam! Kattints rám, és mondd el, hova vezet!");
    }
    if (["link_flap", "outage_start", "hotspot"].includes(e.type)) say(voice.describeEvent(e), "curious");
    pushState();
  });
  sniffer.on("observation", (obs) => {
    const { state, event } = area.step(areaState, obs, store.config, Date.now());
    const changed = state.mode !== areaState.mode || state.manualEnd !== areaState.manualEnd;
    areaState = state;
    if (changed || event) setArea(state, event);
    else store.saveState(state);
  });
  sniffer.on("update", () => { pushState(); maybeAutoRepair(); });
  sniffer.on("error", (e) => {
    try {
      store.append("errors.jsonl", { t: Date.now(), msg: String(e?.stack || e) });
    } catch {
      /* ignore */
    }
  });
}

// ---------- which switch port? (smart switch announcement + unplug hunt) ----------
let portScan = { running: false, last: null };
let huntState = null, huntTimer = null;

function wiredAdapter() {
  return (sniffer.current.adapters || []).find((a) => a.wired && a.up && !a.virtual) || null;
}

async function askSwitch() {
  if (portScan.running) return { ok: false, why: "running" };
  const a = wiredAdapter();
  if (!a) { say("Nem érzek bedugott kábelt 🔌 Dugd be, és próbáljuk újra!", "curious"); return { ok: false, why: "no_cable" }; }
  portScan = { running: true, last: portScan.last, started: Date.now() };
  say("Fülelek a kábelen… 👂 Egy okos switch kb. egy percen belül bemutatkozik. Ehhez a gép egyszer engedélyt kér.", "curious", 70000);
  pushState();
  const dir = app.getPath("temp");
  const out = path.join(dir, "terrier-port.txt");
  try { fs.unlinkSync(out); } catch { /* none */ }
  let text = "";
  try {
    if (IS_WIN) {
      const etl = path.join(dir, "terrier-port.etl"), ps1 = path.join(dir, "terrier-port.ps1");
      fs.writeFileSync(ps1, [
        "pktmon stop 2>$null | Out-Null", "pktmon filter remove | Out-Null",
        "pktmon filter add TerrierLLDP -d 0x88CC | Out-Null", "pktmon filter add TerrierCDP -m 01-00-0C-CC-CC-CC | Out-Null",
        `pktmon start --capture --pkt-size 0 --file-name "${etl}" | Out-Null`, `Start-Sleep -Seconds ${portLib.CAPTURE_SEC}`,
        "pktmon stop | Out-Null", "pktmon filter remove | Out-Null", `pktmon etl2txt "${etl}" --out "${out}" --hex | Out-Null`,
      ].join("\r\n"));
      await runCmd("powershell.exe", ["-NoProfile", "-Command", `Start-Process powershell -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File "${ps1}"'`], (portLib.CAPTURE_SEC + 60) * 1000);
    } else if (IS_MAC) {
      const dev = (a.name.match(/\((en\d+)\)/) || [])[1] || "en0";
      const sh = path.join(dir, "terrier-port.sh");
      fs.writeFileSync(sh, `/usr/sbin/tcpdump -i ${dev} -c 1 -xx -s 1500 'ether proto 0x88cc or ether dst 01:00:0c:cc:cc:cc' > "${out}" 2>&1 &\nP=$!\nfor i in $(seq ${portLib.CAPTURE_SEC}); do kill -0 $P 2>/dev/null || break; sleep 1; done\nkill $P 2>/dev/null\nchmod 644 "${out}"\n`);
      await runCmd("/usr/bin/osascript", ["-e", `do shell script "/bin/sh '${sh}'" with administrator privileges`], (portLib.CAPTURE_SEC + 60) * 1000);
    }
    text = fs.existsSync(out) ? fs.readFileSync(out, "utf8") : "";
  } catch { /* handled below */ }
  const found = portLib.findPort(text);
  const res = { t: Date.now(), adapter: a.name, gatewayMac: sniffer.current.gatewayMac, found, heard: Boolean(text), place: portLib.describe(found) };
  portScan = { running: false, last: res };
  store.append("ports.jsonl", res);
  networkMap.recordPort(learnedMap, res);
  saveMap();
  store.addEvent({ t: res.t, type: "switch_port", ok: Boolean(found), place: res.place, proto: found?.proto || null });
  if (found) say(`Megvan! 🎉 Ez a kábel ide megy: ${res.place}`, "happy", 30000);
  else if (!text) say("Nem kaptam engedélyt a füleléshez, vagy nem sikerült elindítani 🙈 Próbáljuk újra, vagy keressük meg kihúzással!", "curious", 20000);
  else say("Egy percig füleltem, de a switch nem mutatkozott be 🤷 Valószínűleg egyszerű, „buta” switch. Keressük meg kihúzással!", "curious", 20000);
  pushState();
  return { ok: true, ...res };
}

function stopHunt(why) {
  clearInterval(huntTimer); huntTimer = null;
  if (huntState?.active) huntState = { ...huntState, active: false, why: why || "stopped" };
  pushState();
}

async function huntTick() {
  await sniffer.adapterTick().catch(() => {});
  huntState = hunt.step(huntState, sniffer.current.adapters, Date.now());
  if (huntState.found) {
    stopHunt();
    const id = `hunt-${huntState.found.at}`;
    store.addCable({ id, t: huntState.found.at, adapter: huntState.found.adapter, gatewayMac: sniffer.current.gatewayMac, loc: store.location.label || null, note: null, via: "hunt" });
    store.addEvent({ t: huntState.found.at, type: "cable_hunt_found", adapter: huntState.found.adapter, afterSec: huntState.found.afterSec });
    pending = pending.filter((p) => p.kind !== "cable");
    pending.unshift({ id, kind: "cable", text: "MOST! 🐶❗ Épp az én kábelemet húzták ki! Melyik switch melyik portjából jött ki? (pl. „szerverszoba, 2. TP-Link, 14-es port”) Utána nyugodtan dugjátok vissza." });
    notify("Terrier 🔌", "Megvan a kábel! Épp ezt húzták ki.");
    say("MOST! Ez volt az én kábelem! 🎉 Írd be, melyik portból jött ki.", "happy", 60000);
    showWindow();
  } else if (!huntState.active) {
    stopHunt();
    say("15 percig figyeltem, de az én kábelemet nem húzták ki. Próbáljuk újra később! 🐾", "curious");
  }
  pushState();
}

function startHunt() {
  const h = hunt.start(sniffer.current.adapters, Date.now());
  if (!h.active) { say("Nem érzek bedugott kábelt 🔌 Dugd be a laptopba, és kezdhetjük!", "curious"); return { ok: false, why: h.why }; }
  huntState = h;
  clearInterval(huntTimer);
  huntTimer = setInterval(() => { huntTick().catch(() => {}); }, 3000);
  say("Figyelek! 👀 Most a szerverszobában húzzátok ki a kábeleket egyenként, pár másodpercre. Amint az enyém megszakad, szólok!", "curious", 60000);
  pushState();
  return { ok: true };
}

// ---------- self-repair: flush DNS / renew IP, verify, learn ----------
function canMapScan() {
  return Boolean(sniffer && areaState && networkMap.mayScan({ mode: areaState.mode, quiet: Boolean(store?.config.quiet), cpuBusy: sniffer.cpuBusy }));
}
function saveMap() { store.writeJson("network-map.json", learnedMap); store.writeJson("network-map-cursors.json", mapCursors); }
async function discoverNetwork() {
  if (mapScan.running || !canMapScan()) return { ok: false };
  mapCancelled = false;
  mapScan = { ...mapScan, running: true, error: null, progress: null };
  pushState();
  try {
    const result = await scanNetwork({ adapters: sniffer.current.adapters || [], allowed: () => !mapCancelled && canMapScan(), cursors: mapCursors, progress: (p) => { mapScan.progress = p; pushState(); } });
    networkMap.ingestDiscovery(learnedMap, result, sniffer.current, Date.now());
    mapScan.last = { t: Date.now(), scopes: result.scopes.length, stopped: result.stopped, found: result.devices.length };
    saveMap();
    store.addEvent({ t: Date.now(), type: "network_discovery", found: result.devices.length, stopped: result.stopped });
    return { ok: true };
  } catch (e) {
    mapScan.error = "Nem sikerült végignéznem a hálózatot. Próbáljuk újra később.";
    store.append("errors.jsonl", { t: Date.now(), msg: String(e?.message || e) });
    return { ok: false };
  } finally { mapScan.running = false; pushState(); }
}

let repairing = false;
function repairData() {
  return store.readJson("repair.json", { stats: repair.initialStats(), history: [] });
}
function waitForInternet(ms) {
  return new Promise((resolve) => {
    const end = Date.now() + ms;
    const check = async () => {
      try { await sniffer.fastTick(); } catch { /* ignore */ }
      if (sniffer.current.internetOk && sniffer.current.dnsOk !== false) return resolve(true);
      if (Date.now() > end) return resolve(false);
      setTimeout(check, 5000);
    };
    setTimeout(check, 4000);
  });
}
async function maybeAutoRepair() {
  if (repairing || !store) return;
  const c = sniffer.current;
  const symptom = repair.symptomOf(c);
  if (!symptom) return;
  const d = repairData();
  const gate = repair.mayRepair({ mode: areaState.mode, quiet: store.config.quiet, autoRepair: store.config.autoRepair, history: d.history, now: Date.now(), failStreak: Math.max(sniffer.failStreak, c.dnsOk === false ? 2 : 0) });
  if (!gate.ok) return;
  repairing = true;
  try {
    const steps = repair.plan(symptom, d.stats);
    say("Szimatolok... valami nem jó a netben. Megpróbálom megjavítani! 🔧", "curious");
    let fixed = false, noRights = false;
    for (const action of steps) {
      const t0 = Date.now();
      const outputs = [];
      for (const [cmd, args, to] of repair.commandsFor(action, process.platform)) {
        const r = await runCmd(cmd, args, to);
        outputs.push({ cmd: `${cmd} ${args.join(" ")}`, ok: r.ok, err: r.err ? String(r.err).slice(0, 200) : undefined });
      }
      // If no command even ran (typically: needs administrator rights), that says nothing about the fix itself: do not learn from it.
      const ran = outputs.some((o) => o.ok);
      const recovered = ran ? await waitForInternet(45000) : false;
      const ev = { t: Date.now(), type: "auto_repair", symptom, action, recovered, ran, sec: Math.round((Date.now() - t0) / 1000), gateway: sniffer.current.gateway, steps: outputs };
      store.addEvent(ev);
      store.append("repairs.jsonl", ev);
      if (ran) d.stats = repair.learn(d.stats, symptom, action, recovered);
      d.history = [...d.history, { t: Date.now(), symptom, action, recovered, ran }].slice(-200);
      store.writeJson("repair.json", d);
      if (recovered) { fixed = true; break; }
      if (!ran) { noRights = true; break; }
    }
    say(fixed ? "Vau! Megjavítottam, újra van internet! 🐾" : noRights ? "Megpróbáltam javítani, de ehhez rendszergazdai jog kell. Indíts el rendszergazdaként, vagy engedélyezd az indításkor. 🔐" : "Most nem sikerült megjavítanom. Feljegyeztem, és tanulok belőle. 🐶", fixed ? "happy" : "curious");
    if (fixed && !store.config.quiet) notify("Terrier 🔧", "Megjavítottam az internetet!");
    setTimeout(() => coreSync(), 2000);
  } finally {
    repairing = false;
    pushState();
  }
}

// ---------- CORE sync (cloud brain) ----------
function coreSummary() {
  const { samples, events } = todayData();
  const st = report.statsFor(samples, events, store.wifiSeen);
  const c = sniffer.current;
  const avg = (k) => { const v = samples.map((x) => x[k]).filter((x) => typeof x === "number"); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
  const gw = samples.filter((x) => x.gwok != null);
  return {
    mode: areaState.mode, quiet: Boolean(store.config.quiet), location: store.location.label || null,
    current: {
      internetOk: c.internetOk, internetTcpMs: c.internetMs, dnsOk: c.dnsOk, dnsMs: c.dnsMs, gatewayOk: c.gatewayOk, gatewayPingMs: c.gatewayMs,
      gateway: c.gateway, ssid: c.wifi?.ssid || null, signal: c.wifi?.signal ?? null, onHotspot: Boolean(c.onHotspot),
      wiredCount: (c.adapters || []).filter((a) => a.wired && a.up).length, cpuBusy: c.cpuBusy,
    },
    today: {
      samples: samples.length, internetUptimePct: st.internetUptimePct ?? null, avgInternetMs: avg("ims"), avgGatewayMs: avg("gw"), avgDnsMs: avg("dns"),
      gatewayLossPct: gw.length ? Math.round((100 * gw.filter((x) => !x.gwok).length) / gw.length) : null, outages: st.outages ?? null, wifiCount: st.wifiCount ?? null,
    },
    repairs: (() => { const d = repairData(); return { stats: d.stats, last: d.history.slice(-10) }; })(),
    networkMap: { updatedAt: learnedMap.updatedAt, currentPlace: learnedMap.currentPlace, places: learnedMap.places.slice(-200).map(({ id, label, named, count }) => ({ id, label, named, count })), devices: Object.values(learnedMap.devices).slice(-150), edges: learnedMap.edges.slice(-100) },
    recentEvents: events.slice(-30).map((e) => ({ type: String(e.type).slice(0, 40), minutesAgo: Math.round((Date.now() - e.t) / 60000) })),
  };
}
async function coreSync() {
  if (!core) return;
  const { events } = todayData();
  const ev = events.slice(-300).map((e) => ({ id: `${e.t}-${e.type}`.slice(0, 80), t: e.t, type: String(e.type).slice(0, 40), data: e }));
  const done = await core.sync({ summary: coreSummary(), events: ev, mode: areaState.mode, shiftEnded: shiftEndedFlag, dayKey: store.day() });
  shiftEndedFlag = false;
  for (const n of done) {
    store.append("fuzet-replies.jsonl", { t: Date.now(), clientId: n.clientId, text: n.text, reply: n.reply, role: n.role });
    if (!store.config.quiet) notify("Terrier 🐾", "Kiszimatoltam, amit a Füzetbe írtál! Kattints rám. 📒");
  }
  if (done.length) say("Vau! Válaszoltam a Füzetben! 📒", "happy");
  pushState();
}

// ---------- watchdog: the nose must never freeze again ----------
function startWatchdog() {
  setInterval(() => {
    const quietFactor = store.config.quiet ? 6 : 1;
    const limit = areaState.mode === "asleep" ? 30 * 60000 : 90000 * quietFactor;
    if (Date.now() - lastSampleAt > limit) {
      store.addEvent({ t: Date.now(), type: "watchdog_restart", silentSec: Math.round((Date.now() - lastSampleAt) / 1000) });
      lastSampleAt = Date.now();
      sniffer.restart("no_sample");
    }
  }, 30000);
  powerMonitor.on("suspend", () => store.addEvent({ t: Date.now(), type: "pc_sleep" }));
  powerMonitor.on("resume", () => {
    store.addEvent({ t: Date.now(), type: "pc_wake" });
    lastSampleAt = Date.now();
    sniffer.restart("resume");
  });
}

function setupIpc() {
  ipcMain.handle("addNote", (_e, { text, kind }) => {
    const t = String(text || "").trim();
    if (!t) return null;
    const n = core.addNote(t, ["note", "problem", "solved", "question"].includes(kind) ? kind : "note");
    store.addJournal({ t: n.t, kind: "fuzet", text: t, loc: store.location.label || undefined });
    setTimeout(() => coreSync(), 1000);
    pushState();
    return n;
  });
  ipcMain.handle("approveTask", async (_e, { id, ok }) => {
    try { await core.approve(id, ok); } catch { /* retried via status */ }
    coreSync();
  });
  ipcMain.handle("syncNow", () => coreSync());
  ipcMain.handle("scanNetwork", () => discoverNetwork());
  ipcMain.handle("stopNetworkScan", () => { mapCancelled = true; return true; });
  ipcMain.handle("nameMapPlace", (_e, { id, label }) => {
    const place = learnedMap.places.find((p) => p.id === id);
    const name = String(label || "").trim().slice(0, 120);
    if (!place || !name) return false;
    place.label = name; place.named = true;
    if (learnedMap.currentPlace === place.id) store.setLocation(name);
    saveMap(); pushState(); return true;
  });
  ipcMain.handle("askSwitch", () => askSwitch());
  ipcMain.handle("startHunt", () => startHunt());
  ipcMain.handle("stopHunt", () => { stopHunt("stopped"); say("Rendben, abbahagytam a kábelkeresést. 🐾", "happy"); return true; });
  ipcMain.handle("getState", () => buildState());
  ipcMain.handle("hide", () => win?.hide());
  ipcMain.handle("endShift", () => doEndShift());
  ipcMain.handle("wakeUp", () => doWakeUp());
  ipcMain.handle("setQuiet", (_e, q) => setQuiet(Boolean(q)));
  ipcMain.handle("exportReport", () => exportReport());
  ipcMain.handle("setLocation", (_e, label) => {
    store.setLocation(String(label || "").slice(0, 120));
    mapLabel = String(label || "").trim().slice(0, 120) || null;
    const place = learnedMap.places.find((p) => p.id === learnedMap.currentPlace);
    if (place && mapLabel) { place.label = mapLabel; place.named = true; mapLabel = null; saveMap(); }
    else if (mapLabel && !(sniffer.current.visible || []).some((v) => v.bssid)) { networkMap.recordManualPlace(learnedMap, mapLabel, Date.now()); mapLabel = null; saveMap(); }
    if (!label) { learnedMap.currentPlace = null; saveMap(); }
    say(label ? `Megjegyeztem: most itt vagyunk — ${label}. Szimatolom a wifiket! 🗺️` : "Rendben, nem jegyzek helyszínt.", "sniff");
    sniffer.refreshNow();
    return true;
  });
  ipcMain.handle("saveJournal", (_e, entry) => {
    const c = sniffer.current;
    const e = {
      t: Date.now(),
      kind: String(entry.kind || "note").slice(0, 30),
      text: String(entry.text || "").slice(0, 4000),
      extra: entry.extra && typeof entry.extra === "object" ? JSON.parse(JSON.stringify(entry.extra)) : undefined,
      loc: store.location.label || undefined,
      snapshot: { internetOk: c.internetOk, internetMs: c.internetMs, gateway: c.gateway, gatewayMac: c.gatewayMac, gatewayMs: c.gatewayMs, ssid: c.wifi?.ssid, signal: c.wifi?.signal, onHotspot: c.onHotspot },
      recentEvents: store.recentEvents.filter((x) => Date.now() - x.t < 30 * 60000).map((x) => x.type),
    };
    store.addJournal(e);
    return { ok: true, recent: store.recentEvents.filter((x) => Date.now() - x.t < 30 * 60000).slice(-3).map((x) => voice.describeEvent(x)) };
  });
  ipcMain.handle("answerCable", (_e, { id, text }) => {
    store.answerCable(id, String(text || "").slice(0, 500));
    networkMap.recordCableNote(learnedMap, store.cables.find((c) => c.id === id), String(text || ""), Date.now());
    saveMap();
    pending = pending.filter((p) => p.id !== id);
    say("Köszi! Megjegyeztem, hova vezet ez a kábel. 🦴", "happy");
    return true;
  });
  ipcMain.handle("dismissPending", (_e, id) => {
    pending = pending.filter((p) => p.id !== id);
    pushState();
  });
  ipcMain.handle("setupArea", (_e, { ssids, rememberRouter }) => {
    store.config.homeSsids = [...new Set((ssids || []).map(String).filter(Boolean))].slice(0, 20);
    const mac = sniffer.current.gatewayMac;
    if (rememberRouter && mac && !store.config.homeGatewayMacs.includes(mac)) store.config.homeGatewayMacs.push(mac);
    if (!rememberRouter) store.config.homeGatewayMacs = store.config.homeGatewayMacs.filter((m) => m !== mac);
    store.saveConfig();
    const next = area.step({ ...areaState, mode: "awake", manualEnd: false }, { visibleSsids: sniffer.current.visible.map((v) => v.ssid), connectedSsid: sniffer.current.wifi?.ssid, gatewayMac: mac }, store.config, Date.now()).state;
    say(area.isConfigured(store.config) ? "Szuper! Most már tudom, hol a színház. Ha érzem, szimatolok, ha elmegyünk, elköszönök. 🎭" : "Rendben, addig mindig szimatolok.", "happy");
    setArea(next);
    return true;
  });
  ipcMain.handle("setAutoStart", (_e, on) => {
    store.config.autoStart = Boolean(on);
    store.saveConfig();
    applyLoginItem();
    pushState();
  });
  ipcMain.handle("openLocationSettings", () => shell.openExternal(IS_WIN ? "ms-settings:privacy-location" : "x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices"));
  ipcMain.handle("refresh", () => sniffer.refreshNow());
}

function applyLoginItem() {
  try {
    app.setLoginItemSettings({ openAtLogin: Boolean(store.config.autoStart), args: ["--hidden"] });
  } catch {
    /* ignore */
  }
}

app.whenReady().then(() => {
  if (IS_WIN) app.setAppUserModelId("hu.terrier.app");
  if (IS_MAC && app.dock) app.dock.hide();
  store = new Store(path.join(app.getPath("userData"), "szimat"));
  learnedMap = store.readJson("network-map.json", networkMap.initialMap());
  mapCursors = store.readJson("network-map-cursors.json", {});
  learnedMap.candidate = null; learnedMap.currentPlace = null;
  for (const cable of store.cables) if (cable.note) networkMap.recordCableNote(learnedMap, cable, cable.note, cable.answeredAt || cable.t);
  areaState = store.state || area.initialState();
  sniffer = new Sniffer();
  tray = new Tray(trayImage("happy"));
  tray.on("click", () => (win && win.isVisible() ? win.hide() : showWindow()));
  tray.on("double-click", () => showWindow());
  setupIpc();
  wireSniffer();
  applyIntensity();
  refreshTray();
  applyLoginItem();
  createWindow();
  sniffer.start();
  core = new CoreClient(store.dir, app.getVersion());
  startWatchdog();
  setInterval(() => {
    if (canMapScan() && (!mapScan.last || Date.now() - mapScan.last.t >= 10 * 60000)) discoverNetwork();
  }, 30000);
  setTimeout(() => coreSync(), 15000);
  setInterval(() => coreSync(), 5 * 60000);
  if (!area.isConfigured(store.config)) {
    pending.push({ id: "setup", kind: "setup", text: "Segíts nekem! Melyik wifi a színházé? Így tudom, mikor kell szimatolnom és mikor pihenhetek. 🎭" });
  }
  const firstRun = !store.state;
  setTimeout(() => notify("Terrier 🐾", firstRun ? "Vau! Elkezdtem szimatolni. Ha beszélgetnél, kattints rám a tálcán (a rejtett ikonok között)!" : "Szimatolok a háttérben. Szép napot! 🐾"), 1500);
});

app.on("window-all-closed", (e) => e.preventDefault());
app.on("before-quit", () => {
  quitting = true;
  try {
    store?.flush();
  } catch {
    /* ignore */
  }
});
