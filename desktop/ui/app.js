"use strict";
const T = window.terrier;
let S = null;
let view = "home";
let lockBubbleUntil = 0;

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const hhmm = (t) => new Date(t).toLocaleTimeString("hu-HU", { hour: "2-digit", minute: "2-digit" });
const pick = (a) => a[Math.floor(Math.random() * a.length)];

function setDog(mood) {
  const dog = $("#dog");
  const file = { happy: "terrier-happy", sniff: "terrier-sniff", sleep: "terrier-sleep", curious: "terrier-curious" }[mood] || "terrier-happy";
  dog.src = `../assets/${file}.png`;
  dog.className = "dog " + (mood === "sniff" ? "sniff" : mood === "sleep" ? "sleep" : "");
}
function say(text, mood = "happy", holdMs = 8000) {
  const b = $("#bubble");
  b.textContent = text;
  b.style.animation = "none";
  void b.offsetWidth;
  b.style.animation = "";
  setDog(mood);
  lockBubbleUntil = Date.now() + holdMs;
}

function statusText(s) {
  if (s.quiet) return "🤫 Csendes mód — előadás alatt nem zavarok";
  if (s.mode === "asleep") return "💤 Alszom — ébressz, ha kellek";
  if (s.mode === "setup") return "🐾 Szimatolok · tanulom a helyet";
  return "🐾 Szimatolok a színházban";
}

function render(s) {
  S = s;
  $("#status").textContent = statusText(s);
  if (Date.now() > lockBubbleUntil && s.bubble) {
    $("#bubble").textContent = s.bubble.text;
    setDog(s.bubble.mood || (s.mode === "asleep" ? "sleep" : "happy"));
  }
  document.querySelectorAll(".bottom .pill").forEach((p) => p.classList.remove("on"));
  ({ home: $("#btnHome"), fuzet: $("#btnFuzet"), stats: $("#btnStats"), settings: $("#btnSettings") })[view]?.classList.add("on");
  if (view === "home") renderHome();
  if (view === "stats") renderStats();
  if (view === "map") window.TerrierMap.render(S, T, goHome);
  if (view === "fuzet") renderFuzet(false);
  if (view === "settings") renderSettings(false);
}

function renderHome() {
  const v = $("#view");
  if (!v.dataset.view || v.dataset.view !== "home") {
    v.innerHTML = "";
    v.appendChild($("#t-home").content.cloneNode(true));
    v.dataset.view = "home";
    v.querySelectorAll(".chip").forEach((c) => c.addEventListener("click", () => onChip(c.dataset.act)));
  }
  const shift = v.querySelector('[data-act="shift"]');
  if (shift) shift.textContent = S.mode === "asleep" ? "☀️ Ébresztő!" : "👋 Vége a műszaknak";
  const p = $("#pending");
  if (!p) return;
  const html = (S.pending || [])
    .map((q) => {
      if (q.kind === "setup") return `<div class="q">${esc(q.text)}<div class="row"><button class="btn" data-setup>Megmutatom</button><button class="btn soft" data-dismiss="${esc(q.id)}">Később</button></div></div>`;
      if (q.kind === "cable") return `<div class="q">${esc(q.text)}<input type="text" data-cable-input="${esc(q.id)}" placeholder="pl. szerverszoba, 2. switch, 14-es port" /><div class="row"><button class="btn" data-cable="${esc(q.id)}">Megjegyzed?</button>${String(q.id).startsWith("hunt-") ? "" : `<button class="btn soft" data-askswitch>🔎 Kérdezd meg a switchet</button>`}<button class="btn soft" data-dismiss="${esc(q.id)}">Nem tudom</button></div></div>`;
      return "";
    })
    .join("") + (S.hunt?.active
      ? `<div class="q">👀 Kábelkeresés folyamatban… Húzzátok ki egyenként a kábeleket a szerverszobában, és szólok, amikor az enyém megszakad.<div class="row"><button class="btn soft" data-stophunt>Abbahagyom</button></div></div>`
      : "") + (S.portScan?.running ? `<div class="q">👂 Fülelek a kábelen, kb. egy perc…</div>` : "") + (S.current.scanIssue === "location"
      ? `<div class="q">Nem látom a wifik nevét 🙈 A géped kéri, hogy engedélyezd a „Helymeghatározást” az asztali alkalmazásoknak — csak így tudom kiszimatolni a wifiket.<div class="row"><button class="btn" data-loc>Beállítások megnyitása</button></div></div>`
      : "");
  if (p.dataset.html !== html) {
    p.dataset.html = html;
    p.innerHTML = html;
    p.querySelector("[data-setup]")?.addEventListener("click", () => openSetup());
    p.querySelector("[data-loc]")?.addEventListener("click", () => T.openLocationSettings());
    p.querySelector("[data-askswitch]")?.addEventListener("click", () => T.askSwitch());
    p.querySelector("[data-stophunt]")?.addEventListener("click", () => T.stopHunt());
    p.querySelectorAll("[data-dismiss]").forEach((b) => b.addEventListener("click", () => T.dismissPending(b.dataset.dismiss)));
    p.querySelectorAll("[data-cable]").forEach((b) =>
      b.addEventListener("click", async () => {
        const inp = p.querySelector(`[data-cable-input="${b.dataset.cable}"]`);
        if (!inp.value.trim()) return inp.focus();
        await T.answerCable({ id: b.dataset.cable, text: inp.value.trim() });
      }),
    );
  }
}

function form({ title, fields, submit, kind, onDone }) {
  view = "form";
  const v = $("#view");
  v.dataset.view = "form";
  v.innerHTML = `<div class="panel"><h3>${esc(title)}</h3>${fields
    .map((f) => `<label class="lbl" for="f-${f.name}">${esc(f.label)}</label>${f.type === "line" ? `<input type="text" id="f-${f.name}" placeholder="${esc(f.ph || "")}" />` : `<textarea id="f-${f.name}" placeholder="${esc(f.ph || "")}"></textarea>`}`)
    .join("")}<div class="actions"><button class="btn soft" id="fBack">Mégse</button><button class="btn" id="fOk">${esc(submit)}</button></div></div>`;
  $("#f-" + fields[0].name).focus();
  $("#fBack").onclick = () => goHome();
  $("#fOk").onclick = async () => {
    const vals = Object.fromEntries(fields.map((f) => [f.name, $("#f-" + f.name).value.trim()]));
    if (!Object.values(vals).some(Boolean)) return $("#f-" + fields[0].name).focus();
    const main = vals[fields[0].name];
    const extra = { ...vals };
    delete extra[fields[0].name];
    const r = await T.saveJournal({ kind, text: main, extra });
    onDone?.(r, vals);
    goHome();
  };
}

function onChip(act) {
  if (act === "map") { view = "map"; render(S); return; }
  if (act === "news") {
    say(S.news, "happy", 15000);
    setTimeout(() =>
      form({
        title: "És veled mi újság? 🐶",
        kind: "news",
        submit: "Elmesélem",
        fields: [{ name: "text", label: "Mesélj bátran, mindent megjegyzek!", ph: "Ma a próbán…" }],
        onDone: () => say(pick(["Köszi, hogy elmesélted! 🦴", "Vau! Ezt jó tudni!", "Megjegyeztem! Szép napot továbbra is! ☀️"]), "happy"),
      }), 60);
  }
  if (act === "problem") {
    say("Jaj, mi történt? Mesélj, utánaszimatolok! 🐾", "curious");
    form({
      title: "Problémába ütköztem 😣",
      kind: "problem",
      submit: "Szimatold ki!",
      fields: [
        { name: "text", label: "Mi a baj?", ph: "pl. a jegypénztárban nincs net" },
        { name: "where", label: "Hol? (nem kötelező)", type: "line", ph: "pl. 2. emelet, büfé" },
        { name: "when", label: "Mikor kezdődött? (nem kötelező)", type: "line", ph: "pl. most, vagy 10 perce" },
      ],
      onDone: (r) => {
        if (r?.recent?.length) say("Megjegyeztem! Nézd, mit szimatoltam az elmúlt fél órában: " + r.recent.join(" "), "curious", 20000);
        else say("Megjegyeztem! Az elmúlt fél órában nem éreztem furcsa szagot, de figyelek tovább. 🐾", "sniff", 12000);
      },
    });
  }
  if (act === "solved") {
    say("Ügyes vagy! Hogyan sikerült? Tanulni szeretnék belőle! 🎉", "happy");
    form({
      title: "Megoldottam valamit 🎉",
      kind: "solved",
      submit: "Megtanultam!",
      fields: [
        { name: "text", label: "Mi volt a baj?", ph: "pl. nem nyomtatott a pénztár gépe" },
        { name: "fix", label: "Mit csináltál, hogy megoldódjon?", ph: "pl. újraindítottam a routert" },
      ],
      onDone: () => say(pick(["Wow, ezt eltettem a csontjaim közé! 🦴", "Ügyes gazdi! Ezt legközelebb én is tudni fogom!"]), "happy"),
    });
  }
  if (act === "question") {
    say("Kérdezz bátran! Felírom, és a következő okosodásnál megtanulom a választ. 🤓", "curious");
    form({
      title: "Kérdésem van ❓",
      kind: "question",
      submit: "Felírom",
      fields: [{ name: "text", label: "Mit szeretnél tudni?", ph: "pl. miért gyenge a wifi a nagyszínpadon?" }],
      onDone: () => say("Felírtam! Amikor elküldöd a szimat-naplót, ezt is megkapják. 📝", "happy"),
    });
  }
  if (act === "cable") {
    say("Kiderítjük, hova megy a kábel! 🔌🐾", "sniff");
    view = "form";
    const v = $("#view");
    v.dataset.view = "form";
    const last = S.portScan?.last?.ok ? `<p class="muted">Legutóbb ezt találtam: ${esc(S.portScan.last.place)}</p>` : "";
    v.innerHTML = `<div class="panel"><h3>🔌 Hova megy a kábel?</h3><p class="muted">Dugd be a kábelt a laptopba, aztán válassz:</p><p><b>🔎 Megkérdezem a switchet.</b> Ha okos switch van a túlvégen, egy percen belül megmondja a nevét és a port számát. A gép egyszer engedélyt kér.</p><p><b>🐾 Keressük meg kihúzással.</b> Valaki a szerverszobában egyenként, pár másodpercre kihúzza a kábeleket. Amikor az enyém megszakad, szólok.</p>${last}${S.hasCable ? "" : `<p class="muted">Most nem érzek bedugott kábelt.</p>`}<div class="actions"><button class="btn soft" id="fBack">Mégse</button><button class="btn soft" id="fHunt">🐾 Kihúzással</button><button class="btn" id="fAsk">🔎 Switch</button></div></div>`;
    $("#fBack").onclick = () => goHome();
    $("#fAsk").onclick = () => { T.askSwitch(); goHome(); };
    $("#fHunt").onclick = () => { T.startHunt(); goHome(); };
    return;
  }
  if (act === "place") {
    say("Hol vagyunk most? Így megtanulom, hol milyen wifi szagú a levegő! 🗺️", "sniff");
    view = "form";
    const v = $("#view");
    v.dataset.view = "form";
    v.innerHTML = `<div class="panel"><h3>📍 Itt vagyunk most…</h3><label class="lbl" for="f-place">Helyszín neve</label><input type="text" id="f-place" placeholder="pl. Nagyszínpad, bal takarás" value="${esc(S.location?.label || "")}" /><p class="muted">Amíg nem változtatod, minden szimatot ehhez a helyhez kötök. Sétálj nyugodtan a géppel, és írd át, ha máshova értél!</p><div class="actions"><button class="btn soft" id="fClear">Nincs hely</button><button class="btn" id="fOk">Itt vagyunk!</button></div></div>`;
    $("#f-place").focus();
    $("#fClear").onclick = async () => { await T.setLocation(""); goHome(); };
    $("#fOk").onclick = async () => { await T.setLocation($("#f-place").value.trim()); goHome(); };
  }
  if (act === "shift") {
    if (S.mode === "asleep") T.wakeUp();
    else T.endShift();
    $("#view").dataset.view = "";
  }
}

const STATUS_HU = { local: "📤 még nálam", queued: "⏳ sorban", running: "🧠 gondolkodom", done: "✅ kész", failed: "😿 nem sikerült", needs_approval: "✋ engedélyre vár", waiting_developer: "🛠️ fejlesztőnek", cancelled: "✖️ elvetve" };
const ROLE_HU = { network: "Hálózati kutyus", system: "Rendszer kutyus", security: "Biztonsági kutyus", research: "Kutató kutyus", data: "Adat kutyus", memory: "Emlékező kutyus", verification: "Ellenőrző kutyus", core: "Falkavezér" };
function renderFuzet(force) {
  const v = $("#view");
  const c = S.core || {};
  const list = (c.notes || []).map((n) => `<li class="note"><div class="nh"><time>${hhmm(n.t)}</time> <span class="tag">${STATUS_HU[n.status] || esc(n.status)}</span>${n.who ? ` <span class="tag">👤 ${esc(n.who)}</span>` : ""}${n.topic && n.topic !== "egyéb" ? ` <span class="tag">${esc(n.topic)}</span>` : ""}${n.role ? ` <span class="muted">· ${esc(ROLE_HU[n.role] || n.role)}</span>` : ""}</div><div class="nt">${esc(n.text)}</div>${n.reply ? `<div class="nr">🐶 ${esc(n.reply)}</div>` : ""}</li>`).join("");
  const appr = (c.tasks || []).filter((t) => t.status === "needs_approval").map((t) => `<div class="q">✋ ${esc(t.title)}<div class="row"><button class="btn" data-ok="${esc(t.id)}">Mehet</button><button class="btn soft" data-no="${esc(t.id)}">Ne</button></div></div>`).join("");
  const ai = c.ai;
  const conn = c.connected ? `🟢 Élő AI kapcsolat · ${ai?.today?.calls ?? 0} hívás ma` : c.hasKey === false ? "⚪ Ebben a változatban nincs AI kulcs" : c.lastError ? `🟠 Most nem érem el az agyamat (${esc(c.lastError.msg)}) — a jegyzetek nálam várnak` : "⚪ Még nem kapcsolódtam";
  const lv = c.latest?.version, mv = S.appVersion;
  const newer = lv && mv && lv.split(".").map(Number).reduce((r, x, i) => r || (x - (mv.split(".").map(Number)[i] || 0)), 0) > 0;
  const upd = newer ? `<div class="q">🎁 Új Terrier van: ${esc(lv)} (nálad ${esc(mv)}). <div class="row"><a class="btn" href="${esc(c.latest.downloadUrl)}" target="_blank" rel="noreferrer">Letöltöm</a></div></div>` : "";
  const html = `${upd}${appr}<div class="panel"><h3>📒 Füzet</h3><p class="muted">Írj ide bármit: feladatot, ötletet, előadás időpontját. Irodai körnél soronként: „Kati: nem nyomtat a nyomtató”, és magam rendezem téma és ember szerint. A kutyusok a háttérben dolgoznak rajta, és szólok, ha kész.</p>
    <textarea id="fz-text" placeholder="pl. Nézd meg, miért esik le a net a pultban este"></textarea>
    <div class="actions"><select id="fz-kind"><option value="auto">✨ Rendezd magad</option><option value="note">📝 Jegyzet / feladat</option><option value="problem">😣 Probléma</option><option value="question">❓ Kérdés</option><option value="solved">🎉 Megoldottam</option></select><button class="btn" id="fz-ok">Beírom</button></div>
    <p class="muted small">${conn}</p></div>
    <div class="panel"><h3>Bejegyzések</h3>${list ? `<ul class="notes">${list}</ul>` : `<p class="muted">Még üres a füzet. 🐾</p>`}</div>`;
  if (!force && v.dataset.view === "fuzet") {
    const box = $("#fz-list-wrap");
    if (box && box.dataset.html !== html.slice(html.indexOf("Bejegyzések"))) { /* refresh lower part only */ }
    const keep = $("#fz-text")?.value || "";
    if (v.dataset.html === html) return;
    v.dataset.html = html;
    v.innerHTML = html;
    $("#fz-text").value = keep;
  } else {
    v.dataset.view = "fuzet";
    v.dataset.html = html;
    v.innerHTML = html;
  }
  $("#fz-ok").onclick = async () => {
    const t = $("#fz-text").value.trim();
    if (!t) return $("#fz-text").focus();
    $("#fz-text").value = "";
    await T.addNote({ text: t, kind: $("#fz-kind").value });
    say("Beírtam a füzetbe! A háttérben szimatolok rajta, és szólok, ha kész. 📒", "sniff", 8000);
  };
  v.querySelectorAll("[data-ok]").forEach((b) => (b.onclick = () => T.approveTask({ id: b.dataset.ok, ok: true })));
  v.querySelectorAll("[data-no]").forEach((b) => (b.onclick = () => T.approveTask({ id: b.dataset.no, ok: false })));
}

function renderStats() {
  const s = S.stats, c = S.current;
  const dot = (ok) => `<span class="dot ${ok === true ? "ok" : ok === false ? "bad" : ""}"></span>`;
  const v = $("#view");
  v.dataset.view = "stats";
  v.innerHTML = `
  <div class="panel"><h3>Most éppen</h3>
    <div class="stats">
      <div class="stat"><b>${dot(c.internetOk)}${c.internetOk ? (c.internetMs ?? "–") + " ms" : c.internetOk === false ? "nincs" : "…"}</b><span>Internet</span></div>
      <div class="stat"><b>${dot(c.gatewayOk)}${c.gatewayMs != null ? c.gatewayMs + " ms" : "–"}</b><span>Router ${esc(c.gateway || "")}</span></div>
      <div class="stat"><b>${c.ssid ? esc(c.ssid) : c.wired.length ? "Kábel 🔌" : "–"}</b><span>${c.signal != null ? "Wifi jel: " + c.signal + "%" : c.wired.map((w) => esc(w.speed || "")).join(", ") || "Kapcsolat"}${c.onHotspot ? " · telefonos hotspot" : ""}</span></div>
      <div class="stat"><b>${c.dnsMs != null ? c.dnsMs + " ms" : "–"}</b><span>Címkereső (DNS)</span></div>
    </div>
    ${S.location?.label ? `<p class="muted">📍 Helyszín: ${esc(S.location.label)}</p>` : ""}
  </div>
  <div class="panel"><h3>Ma</h3>
    <div class="stats">
      <div class="stat"><b>${s.samples ? s.sniffText : "–"}</b><span>szimatolás</span></div>
      <div class="stat"><b>${s.internetUptimePct ?? "–"}${s.internetUptimePct != null ? "%" : ""}</b><span>volt jó a net</span></div>
      <div class="stat"><b>${s.outages}</b><span>netkimaradás</span></div>
      <div class="stat"><b>${s.wifiCount}</b><span>wifit ismerek</span></div>
    </div>
    <p class="muted">Eddig ${S.journalCount} jegyzetet írtunk együtt.</p>
  </div>
  <div class="panel"><h3>Amit kiszimatoltam</h3>
    ${S.events.length ? `<ul class="events">${S.events.map((e) => `<li><time>${hhmm(e.t)}</time><span>${esc(e.say)}</span></li>`).join("")}</ul>` : `<p class="muted">Ma még nyugis minden. 🐾</p>`}
  </div>`;
}

function renderSettings(force) {
  const v = $("#view");
  if (!force && v.dataset.view === "settings") return; // don't wipe checkboxes while editing
  v.dataset.view = "settings";
  const home = new Set(S.config.homeSsids);
  const names = [...new Set([...S.config.homeSsids, ...S.visible.map((w) => w.ssid)])];
  const sig = Object.fromEntries(S.visible.map((w) => [w.ssid, w.signal]));
  v.innerHTML = `
  <div class="panel"><h3>🎭 Melyik a színház wifije?</h3>
    <p class="muted">Pipáld be a színház wifijeit. Ha ezeket érzem, szimatolok. Ha ${S.config.leaveAfterMin} percig nem érzem őket, elköszönök.</p>
    <div class="wifi-list">${names.length ? names.map((n) => `<label class="wifi-item"><input type="checkbox" value="${esc(n)}" ${home.has(n) ? "checked" : ""} /> ${esc(n)}${n === S.current.ssid ? " ⭐" : ""}<span class="sig">${sig[n] != null ? sig[n] + "%" : ""}</span></label>`).join("") : `<p class="muted">Még nem látok wifit… várj egy picit, vagy nyomd meg a frissítést.</p>`}</div>
    <label class="toggle"><input type="checkbox" id="optRouter" ${S.current.gatewayMac && S.config.homeGatewayMacs.includes(S.current.gatewayMac) ? "checked" : ""} ${S.current.gatewayMac ? "" : "disabled"} /> A mostani routert is jegyezd meg (kábelen is felismerem)</label>
    <div class="actions"><button class="btn soft" id="sRefresh">🔄 Frissítés</button><button class="btn" id="sSave">Megjegyzem!</button></div>
  </div>
  <div class="panel"><h3>⚙️ Egyebek</h3>
    <label class="toggle"><input type="checkbox" id="optAuto" ${S.config.autoStart ? "checked" : ""} /> Induljak el a géppel együtt</label>
    <label class="toggle"><input type="checkbox" id="optQuiet" ${S.quiet ? "checked" : ""} /> Csendes mód (előadás alatt alig szimatolok)</label>
    <p class="muted">Terrier csak a hálózatot szimatolja (internet, router, wifi, kábel). A képernyődet, a billentyűzetedet és a fájljaidat nem nézi. Minden a gépeden marad, amíg el nem mented a naplót.</p>
    <p class="muted">Verzió: ${esc(S.version)}</p>
  </div>`;
  $("#sRefresh").onclick = async () => { await T.refresh(); say("Szimatolok egy nagyot… 👃", "sniff", 4000); setTimeout(() => renderSettings(true), 4500); };
  $("#sSave").onclick = async () => {
    const ssids = [...v.querySelectorAll(".wifi-list input:checked")].map((i) => i.value);
    await T.setupArea({ ssids, rememberRouter: $("#optRouter").checked });
    await T.dismissPending("setup");
    goHome();
  };
  $("#optAuto").onchange = (e) => T.setAutoStart(e.target.checked);
  $("#optQuiet").onchange = (e) => T.setQuiet(e.target.checked);
}

function openSetup() {
  view = "settings";
  renderSettings(true);
  render(S);
}
function goHome() {
  view = "home";
  $("#view").dataset.view = "";
  render(S);
}

$("#btnClose").onclick = () => T.hide();
$("#btnHome").onclick = () => goHome();
$("#btnStats").onclick = () => { view = "stats"; render(S); };
$("#btnFuzet").onclick = () => { view = "fuzet"; renderFuzet(true); render(S); T.syncNow(); };
$("#btnSettings").onclick = () => { view = "settings"; renderSettings(true); render(S); };
$("#btnExport").onclick = async () => {
  say("Összeszedem a csontokat… 🦴", "sniff", 3000);
  await T.exportReport();
};
$("#dog").onclick = () => {
  const d = $("#dog");
  d.classList.remove("pop");
  void d.offsetWidth;
  d.classList.add("pop");
  say(pick(["Vau! 🐶", "Hihi, ez csiklandoz!", "Szimat-szimat… 👃", "Szép napot kívánok! ☀️", "Kapok egy kis jutalomfalatot? 🦴"]), "happy", 4000);
};

T.onState((s) => render(s));
T.getState().then((s) => {
  render(s);
  say(s.greeting + " Miben segíthetek?", s.mode === "asleep" ? "sleep" : "happy", 6000);
});
