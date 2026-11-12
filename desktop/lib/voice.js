"use strict";
// Terrier's voice: friendly Hungarian lines. Never scary, always kind.

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const hhmm = (t) => {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const dur = (sec) => (sec < 90 ? `${sec} másodpercre` : sec < 5400 ? `${Math.round(sec / 60)} percre` : `${(sec / 3600).toFixed(1)} órára`);

function greeting(now = new Date()) {
  const h = now.getHours();
  if (h >= 5 && h < 10) return pick(["Jó reggelt! Vau! ☀️", "Jó reggelt, gazdi! Már szimatolok is!", "Reggel van, friss a levegő, friss a net! 🐾"]);
  if (h >= 10 && h < 17) return pick(["Szép napot! Vau!", "Szia! Örülök, hogy benéztél! 🐾", "Hello-hello! Itt vagyok, figyelek!"]);
  if (h >= 17 && h < 22) return pick(["Szép estét! Jó előadást ma este! 🎭", "Szia! Esti szimat indul! 🌙", "Jó estét! Minden kábel a helyén?"]);
  return pick(["Késő van már… de én még itt vagyok! 🌙", "Psszt, éjszakai szimatolás!"]);
}

function goodbye() {
  return pick(["Szép estét! Holnap találkozunk! 🐾", "Pá-pá! Most pihenek egy kicsit. 💤", "Köszi a mai napot! Alszom egyet, holnap folytatjuk!"]);
}
function arrived() {
  return pick(["Vau! Megérkeztünk a színházba! Elkezdtem szimatolni. 🐾", "Szia! Érzem a színház wifijét — szimat indul!", "Újra itt! Orromat a földre, kezdhetjük! 🐶"]);
}

function describeEvent(e) {
  switch (e.type) {
    case "outage_start":
      return e.gatewayOk ? "Elment a net, pedig a routerig eljutok… a router mögött lehet a baj." : e.hadRoute ? "Elment a net, és a routert se érem el!" : "Elment a net — nem találok utat sehova.";
    case "outage_end":
      return `Elment a net ${dur(e.durationSec)} (${hhmm(e.start)}). ${e.gatewayOk ? "A router közben válaszolt, szóval kint volt a gond." : "Közben a routert se értem el."}`;
    case "dns_fail":
      return "A net megvan, de a címkereső (DNS) nem válaszolt. Furcsa szag!";
    case "dns_slow":
      return `Lassú volt a címkereső (DNS): ${e.ms} ms.`;
    case "internet_slow":
      return `Csigalassú volt az internet: ${e.ms} ms.`;
    case "gateway_slow":
      return `A router lassan válaszolt (${e.ms} ms) — talán sokan vannak rajta.`;
    case "gateway_change":
      return `Másik routerre kerültünk (${e.from} → ${e.to}).`;
    case "wifi_switch":
      return `Átugrottunk egy másik wifire: ${e.from || "?"} → ${e.to || "?"}.`;
    case "wifi_roam":
      return `Ugyanaz a wifi (${e.ssid}), de másik antennához kapcsolódtunk.`;
    case "wifi_lost":
      return `Elvesztettük a wifit (${e.ssid || "?"}).`;
    case "wifi_join":
      return `Felkapcsolódtunk erre a wifire: ${e.ssid}.`;
    case "weak_signal":
      return `Gyenge a wifi jele itt: ${e.signal}% (${e.ssid}).`;
    case "hotspot":
      return e.betterSsid
        ? `Telefonos hotspoton vagyunk (${e.ssid}), pedig a(z) ${e.betterSsid} is itt van ${e.betterSignal}%-kal. Miért? Kíváncsi vagyok!`
        : `Telefonos hotspoton vagyunk (${e.ssid}).`;
    case "cable_in":
      return `Kábelt dugtak belém! ${e.speed ? `Sebesség: ${e.speed}.` : ""}`;
    case "cable_out":
      return "Kihúzták a kábelt.";
    case "link_flap":
      return `A kábel ${e.count}× ki-be kapcsolt pár perc alatt! Lötyöghet a csatlakozó, vagy törött a kábel.`;
    case "slow_link":
      return `Ez a kábeles kapcsolat csak ${e.speed}. Régi kábel, oxidált aljzat vagy régi hálókártya lehet.`;
    case "ip_change":
      return "Változott a gép címe (IP).";
    case "arrived":
      return "Megérkeztünk a színházba.";
    case "left":
      return "Elhagytuk a színházat — elköszöntem.";
    case "shift_end":
      return "Vége a műszaknak — elköszöntem.";
    default:
      return e.type;
  }
}

function moodFor(e) {
  if (["outage_start", "link_flap", "dns_fail", "weak_signal", "hotspot", "slow_link"].includes(e.type)) return "curious";
  return "happy";
}

function newsSummary(stats) {
  const lines = [];
  if (!stats.samples) return "Még csak most kezdtem szimatolni, adj egy kis időt! 🐾";
  lines.push(`Ma már ${stats.sniffText} szimatolok.`);
  if (stats.outages === 0) lines.push(pick(["Az internet egész nap jól viselkedett! 🦴", "Egyszer se ment el a net. Jó kutya, jó net!"]));
  else lines.push(`A net ${stats.outages}× ment el, összesen ${stats.outageText}.`);
  if (stats.avgInternetMs != null) lines.push(`Átlagosan ${stats.avgInternetMs} ms alatt értem ki a nagyvilágba${stats.avgInternetMs < 60 ? " — fürge!" : "."}`);
  if (stats.wifiCount) lines.push(`${stats.wifiCount} különböző wifit szimatoltam ki eddig.`);
  if (stats.highlight) lines.push(`Ami a legjobban érdekel: ${stats.highlight}`);
  return lines.join(" ");
}

module.exports = { greeting, goodbye, arrived, describeEvent, moodFor, newsSummary, hhmm, pick };
