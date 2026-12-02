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
    journalCount: store.journal().length,
    core: core ? core.view() : null,
    dhcp: c.dhcp || [],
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
    if (areaState.mode !== "asleep") store.addScan(s);
  });
  sniffer.on("event", (e) => {
    if (areaState.mode === "asleep") return;
    const saved = store.addEvent(e);
    if (!saved) return;
    if (e.type === "cable_in") {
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

// ---------- self-repair: flush DNS / renew IP, verify, learn ----------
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
    let fixed = false;
    for (const action of steps) {
      const t0 = Date.now();
      const outputs = [];
      for (const [cmd, args, to] of repair.commandsFor(action, process.platform)) {
        const r = await runCmd(cmd, args, to);
        outputs.push({ cmd: `${cmd} ${args.join(" ")}`, ok: r.ok, err: r.err ? String(r.err).slice(0, 200) : undefined });
      }
      const recovered = await waitForInternet(45000);
      const ev = { t: Date.now(), type: "auto_repair", symptom, action, recovered, sec: Math.round((Date.now() - t0) / 1000), gateway: sniffer.current.gateway, steps: outputs };
      store.addEvent(ev);
      store.append("repairs.jsonl", ev);
      d.stats = repair.learn(d.stats, symptom, action, recovered);
      d.history = [...d.history, { t: Date.now(), symptom, action, recovered }].slice(-200);
      store.writeJson("repair.json", d);
      if (recovered) { fixed = true; break; }
    }
    say(fixed ? "Vau! Megjavítottam, újra van internet! 🐾" : "Most nem sikerült megjavítanom. Feljegyeztem, és tanulok belőle. 🐶", fixed ? "happy" : "curious");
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
  ipcMain.handle("getState", () => buildState());
  ipcMain.handle("hide", () => win?.hide());
  ipcMain.handle("endShift", () => doEndShift());
  ipcMain.handle("wakeUp", () => doWakeUp());
  ipcMain.handle("setQuiet", (_e, q) => setQuiet(Boolean(q)));
  ipcMain.handle("exportReport", () => exportReport());
  ipcMain.handle("setLocation", (_e, label) => {
    store.setLocation(String(label || "").slice(0, 120));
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
