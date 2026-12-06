// Pure Füzet categorizer: owner types freely, Terrier sorts it (kind, topic, who). No AI needed, works offline.
const TOPICS = [
  ["wifi", /wi-?fi|wlan|térerő|jel\b|hotspot/i],
  ["internet", /internet|\bnet\b|neten|netet|lassú|leesik|lead|dns|\bip\b|router|kapcsoló|switch|kábel/i],
  ["nyomtató", /nyomtat|printer|szkenner|scanner|lapolvas/i],
  ["levelezés", /e-?mail|outlook|gmail|levél|levele/i],
  ["jelszó", /jelsz|password|belép|bejelentkez|fiók/i],
  ["gép", /laptop|gép|számítógép|windows|mac\b|egér|billenty|monitor|képernyő|lefagy/i],
  ["telefon", /telefon|mobil|iphone|android/i],
  ["hang/fény/vetítés", /hang|mikrofon|hangfal|fény|lámpa|projektor|vetít/i],
];
const PROBLEM = /nem (megy|működik|műkszik|indul|nyomtat|tölt|látja|jó)|lassú|leesik|lefagy|hiba|baj|rossz|elromlott|szakad|akad/i;
const SOLVED = /megoldottam|megoldódott|megjavult|megjavítottam|már működik|újra működik|kész lett/i;

function categorize(text) {
  const t = String(text || "").trim();
  const m = /^([A-ZÁÉÍÓÖŐÚÜŰ][\wáéíóöőúüű.\- ]{0,30}?)\s*[:\-–]\s+(.+)$/su.exec(t);
  const who = m ? m[1].trim() : null;
  const body = m ? m[2] : t;
  const kind = SOLVED.test(body) ? "solved" : PROBLEM.test(body) ? "problem" : /\?\s*$/.test(body) ? "question" : "note";
  const topic = (TOPICS.find(([, re]) => re.test(body)) || ["egyéb"])[0];
  return { kind, topic, who };
}

/** "Kati: nyomtató…\nPisti: lassú wifi" → one entry per person line; otherwise one entry. */
function splitEntries(text) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const named = lines.filter((l) => categorize(l).who);
  if (lines.length > 1 && named.length === lines.length) return lines;
  return [String(text || "").trim()].filter(Boolean);
}

module.exports = { categorize, splitEntries };
