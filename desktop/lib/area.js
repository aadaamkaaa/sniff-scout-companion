"use strict";
// Decides when Terrier is "at work" (theatre wifi / router in range) and when it sleeps.
// Pure functions so the rules can be tested without Electron.

const DEFAULT_LEAVE_AFTER_MIN = 10;

function isConfigured(config) {
  return Boolean(
    (config.homeSsids && config.homeSsids.length) ||
      (config.homeGatewayMacs && config.homeGatewayMacs.length),
  );
}

/**
 * @param {{visibleSsids?: string[], connectedSsid?: string|null, gatewayMac?: string|null, unknown?: boolean}} obs
 * @returns {boolean|null} true = at work, false = not, null = cannot tell
 */
function isAtWork(obs, config) {
  const ssids = new Set((config.homeSsids || []).map((s) => s.toLowerCase()));
  const macs = new Set((config.homeGatewayMacs || []).map((m) => m.toLowerCase()));
  if (obs.connectedSsid && ssids.has(obs.connectedSsid.toLowerCase())) return true;
  if (obs.gatewayMac && macs.has(obs.gatewayMac.toLowerCase())) return true;
  if ((obs.visibleSsids || []).some((s) => ssids.has(String(s).toLowerCase()))) return true;
  if (obs.unknown) return null;
  return false;
}

function initialState() {
  return { mode: "setup", manualEnd: false, lastSeenAt: null };
}

/**
 * Advance the state with a new observation.
 * Modes: "setup" (no theatre known yet, sniffs anyway), "awake", "asleep".
 * @returns {{state: object, event: null|"arrived"|"left"}}
 */
function step(prev, obs, config, now) {
  const state = { ...prev };
  const leaveAfterMs = (config.leaveAfterMin ?? DEFAULT_LEAVE_AFTER_MIN) * 60 * 1000;

  if (!isConfigured(config)) {
    if (state.mode !== "setup" && !state.manualEnd) state.mode = "setup";
    return { state, event: null };
  }
  if (state.mode === "setup") state.mode = state.manualEnd ? "asleep" : "awake";

  const atWork = isAtWork(obs, config);
  if (atWork === null) return { state, event: null };

  if (atWork) {
    state.lastSeenAt = now;
    if (state.manualEnd) {
      state.mode = "asleep";
      return { state, event: null };
    }
    if (state.mode !== "awake") {
      state.mode = "awake";
      return { state, event: "arrived" };
    }
    return { state, event: null };
  }

  const goneLongEnough = state.lastSeenAt == null || now - state.lastSeenAt >= leaveAfterMs;
  if (!goneLongEnough) return { state, event: null };

  if (state.manualEnd) {
    // Left the building after saying goodbye: next arrival wakes Terrier again.
    state.manualEnd = false;
    state.mode = "asleep";
    return { state, event: null };
  }
  if (state.mode === "awake") {
    state.mode = "asleep";
    return { state, event: "left" };
  }
  return { state, event: null };
}

function endShift(prev) {
  return { ...prev, mode: "asleep", manualEnd: true };
}

function wakeUp(prev, config) {
  return { ...prev, manualEnd: false, mode: isConfigured(config) ? "awake" : "setup" };
}

module.exports = { isConfigured, isAtWork, initialState, step, endShift, wakeUp, DEFAULT_LEAVE_AFTER_MIN };
