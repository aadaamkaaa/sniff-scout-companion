"use strict";
// Separate desktop view; only measured connections are drawn as lines.
window.TerrierMap = (() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const roles = { ap: "Wifi-antenna", gateway: "Átjáró", dhcp: "DHCP-kiszolgáló", switch: "Switch", device: "Eszköz", laptop: "Saját laptop", "cable-note": "Kábel végpontja (megadva)" };
  let tab = "map", filter = "", query = "";
  const date = (t) => t ? new Date(t).toLocaleString("hu-HU", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "–";
  function render(s, T, back) {
    const v = document.querySelector("#view"), m = s.networkMap || { devices: {}, edges: [], scopes: {}, places: [] }, scan = m.scan || {};
    if (v.dataset.view !== "map") {
      v.dataset.view = "map";
      v.innerHTML = `<section class="map-page"><div class="map-heading"><h3>🗺️ Hálózati térkép</h3><button class="btn soft" id="map-back" title="Vissza" aria-label="Vissza">←</button></div>
      <div class="map-tabs"><button class="btn soft" data-tab="map">Kapcsolatok</button><button class="btn soft" data-tab="devices">Eszközök</button><button class="btn soft" data-tab="places">Helyek</button></div>
      <p id="map-status" class="muted" role="status"></p><div class="map-controls"><select id="map-filter" aria-label="Eszközszűrő"><option value="">Minden eszköz</option><option value="tp">TP-Link</option><option value="router">Átjáró / DHCP</option></select><input id="map-query" type="text" aria-label="Keresés" placeholder="IP vagy név" /></div>
      <div id="map-content"></div><div class="actions"><button class="btn soft" id="map-stop">Leállítom</button><button class="btn" id="map-scan">🔎 Felderítés</button></div></section>`;
      v.querySelector("#map-back").onclick = back;
      v.querySelector("#map-scan").onclick = () => T.scanNetwork();
      v.querySelector("#map-stop").onclick = () => T.stopNetworkScan();
      v.querySelectorAll("[data-tab]").forEach((b) => b.onclick = () => { tab = b.dataset.tab; render(s, T, back); });
      v.querySelector("#map-filter").value = filter;
      v.querySelector("#map-query").value = query;
      v.querySelector("#map-filter").onchange = (e) => { filter = e.target.value; render(s, T, back); };
      v.querySelector("#map-query").oninput = (e) => { query = e.target.value; render(s, T, back); };
    }
    // Handlers keep the latest state even as measurements arrive.
    v.querySelectorAll("[data-tab]").forEach((b) => { b.classList.toggle("selected", tab === b.dataset.tab); b.onclick = () => { tab = b.dataset.tab; render(s, T, back); }; });
    v.querySelector("#map-filter").onchange = (e) => { filter = e.target.value; render(s, T, back); };
    v.querySelector("#map-query").oninput = (e) => { query = e.target.value; render(s, T, back); };
    v.querySelector("#map-stop").hidden = !scan.running;
    v.querySelector("#map-scan").disabled = scan.running || !m.canScan;
    v.querySelector(".map-controls").hidden = tab !== "devices";
    const p = m.places.find((p) => p.id === m.currentPlace);
    const status = scan.error || (scan.running ? `Felderítés · ${scan.progress?.adapter || "indulok"} · ${scan.progress?.checked || 0}/${scan.progress?.total || "…"}` : !m.canScan ? "Most pihenek. A térkép megmarad; felderítés csak a színházban, előadáson kívül." : scan.last?.stopped ? "Felderítés megszakítva; az eddigi találatokat megőriztem." : scan.last?.scopes === 0 ? "Nem találtam aktív, helyi IPv4-csatolót." : scan.last ? `Utolsó kör: ${date(scan.last.t)} · ${scan.last.found} találat` : "Várom az első hálózati mérést.");
    v.querySelector("#map-status").textContent = status;
    const devices = Object.values(m.devices), selected = devices.filter((d) => (!filter || filter === "tp" && d.vendor?.startsWith("TP-Link") || filter === "router" && ["gateway", "dhcp"].includes(d.role)) && `${d.name || ""} ${d.ip || ""} ${(d.addresses || []).map((a) => a.ip).join(" ")} ${d.mac || ""}`.toLowerCase().includes(query.toLowerCase()));
    const ips = (d) => d.addresses?.length ? [...new Set(d.addresses.map((a) => a.ip))].join(" / ") : d.ip;
    const node = (d) => `<div class="map-node"><b>${esc(d.name || d.ip || "Ismeretlen nevű eszköz")}</b><span>${esc(ips(d) || d.mac || roles[d.role])}</span></div>`;
    let html;
    if (tab === "devices") {
      html = `<p class="muted">${selected.length} / ${devices.length} eszköz · A név és a gyártó csak akkor ismert, ha a mérésből kiderült.</p><ul class="map-devices">${selected.map((d) => `<li><b>${esc(d.name || "Ismeretlen név")}</b><span>${esc(roles[d.role] || "Eszköz")}${d.vendor ? ` · ${esc(d.vendor)}` : ""}</span><code>${esc(ips(d) || "IP nem ismert")}${d.mac ? ` · ${esc(d.mac)}` : ""}</code><small>${esc(d.evidence)}${d.vendorEvidence ? ` · ${esc(d.vendorEvidence)}` : ""}<br>Utoljára láttam: ${date(d.lastSeen)}</small></li>`).join("") || "<li>Nincs ilyen találat.</li>"}</ul>`;
    } else if (tab === "places") {
      html = `<p class="muted">${p ? `Most: ${esc(p.label)}` : "Most: még nem azonosított hely"} · Wifi-szimat szerinti körzetek, nem pontos szobák vagy emeletek.</p><ul class="map-places">${m.places.map((p) => `<li><b>${esc(p.label)}</b><span>${p.manual ? "Kézzel megadott hely" : p.named ? "Általad elnevezve" : "Becsült wifi-körzet"} · ${p.count} mérés</span><small>${Object.keys(p.fingerprint).length} antenna · ${date(p.lastSeen)}</small><div class="map-name"><input type="text" data-place="${esc(p.id)}" aria-label="Hely neve" value="${esc(p.label)}" maxlength="120" /><button class="btn soft" data-name="${esc(p.id)}" title="Helynév mentése" aria-label="Helynév mentése">✓</button></div></li>`).join("") || "<li>Még gyűjtöm a helyekhez a szimatokat.</li>"}</ul>`;
    } else {
      const links = m.edges.filter((e) => m.devices[e.from] && m.devices[e.to]);
      html = `<p class="muted">${p ? `📍 ${esc(p.label)}` : "📍 Még tanulom, hol vagyunk"}</p><h4>Mért kapcsolatok</h4>${links.map((e) => `<div class="map-link">${node(m.devices[e.from])}<div class="map-wire ${e.kind === "route" ? "logical" : ""}"><span>${esc(e.evidence)}</span><small>${date(e.lastSeen)}</small></div>${node(m.devices[e.to])}</div>`).join("") || `<p class="muted">Még nincs bizonyított kapcsolat.</p>`}<h4>Hálózati csoportok</h4>${Object.values(m.scopes).map((scope) => `<section class="map-subnet"><b>${esc(scope.adapter)} · ${esc(scope.cidr)}</b><p class="muted">${scope.coverage?.ambiguous ? "Azonos címtartomány két csatolón: csak mért ARP-szomszédok, aktív keresés nélkül" : scope.coverage?.partial ? `Részleges: ebben a körben ${scope.coverage.checked}/${scope.coverage.total} cím` : "Legutóbbi kör végignézve"} · ${date(scope.lastSeen)}</p><div class="map-neighbors">${devices.filter((d) => (d.scope === scope.id || d.addresses?.some((a) => a.scope === scope.id)) && d.role !== "laptop").map(node).join("") || "Még nincs válaszoló eszköz."}</div></section>`).join("") || "<p class=\"muted\">Még nincs felderített hálózati csoport.</p>"}<p class="muted">Azonos hálózat ≠ közvetlen kábel. A szaggatott vonal útvonal, nem fizikai vezeték. Rejtett switchek és nem válaszoló eszközök hiányozhatnak.</p>`;
    }
    const content = v.querySelector("#map-content");
    if (content.dataset.html !== html) {
      const drafts = Object.fromEntries([...content.querySelectorAll("[data-place]")].map((el) => [el.dataset.place, el.value]));
      content.dataset.html = html; content.innerHTML = html;
      content.querySelectorAll("[data-place]").forEach((el) => { if (drafts[el.dataset.place] !== undefined) el.value = drafts[el.dataset.place]; });
    }
    content.querySelectorAll("[data-name]").forEach((b) => b.onclick = () => {
      const input = [...content.querySelectorAll("[data-place]")].find((el) => el.dataset.place === b.dataset.name);
      if (input?.value.trim()) T.nameMapPlace({ id: b.dataset.name, label: input.value.trim() });
    });
  }
  return { render };
})();