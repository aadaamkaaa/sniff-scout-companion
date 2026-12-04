"use strict";
// "Keressük meg a kábelt": the owner stays at the laptop, a helper pulls cables
// in the server room one by one; the moment OUR wired link drops, that was it.
// Pure state machine; main.js feeds it adapter lists and the clock.

const HUNT_MAX_MS = 15 * 60000;

/** Start only with at least one live wired cable to watch. */
function start(adapters, now) {
  const watch = (adapters || []).filter((a) => a.wired && a.up && !a.virtual).map((a) => a.mac || a.name);
  if (!watch.length) return { active: false, why: "no_cable" };
  return { active: true, started: now, watch, found: null };
}

/** Feed the latest adapter list; returns the new hunt state. */
function step(h, adapters, now) {
  if (!h?.active) return h;
  if (now - h.started > HUNT_MAX_MS) return { ...h, active: false, why: "timeout" };
  const byKey = new Map((adapters || []).map((a) => [a.mac || a.name, a]));
  const gone = h.watch.find((k) => byKey.has(k) && !byKey.get(k).up);
  if (gone) return { ...h, active: false, found: { adapter: byKey.get(gone).name, at: now, afterSec: Math.round((now - h.started) / 1000) } };
  return h;
}

module.exports = { start, step, HUNT_MAX_MS };
