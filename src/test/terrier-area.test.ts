import { describe, expect, it } from "vitest";
// @ts-expect-error plain CommonJS module from the desktop app
import area from "../../desktop/lib/area.js";

const MIN = 60 * 1000;
const config = { homeSsids: ["Szinhaz-WiFi"], homeGatewayMacs: ["aa:bb:cc:dd:ee:ff"], leaveAfterMin: 10 };
const atTheatre = { visibleSsids: ["Szinhaz-WiFi", "Bufe"], connectedSsid: null, gatewayMac: null };
const atHome = { visibleSsids: ["Otthon"], connectedSsid: "Otthon", gatewayMac: "11:22:33:44:55:66" };

describe("Terrier work area rules", () => {
  it("wakes up as soon as the theatre wifi is seen", () => {
    const sleeping = { mode: "asleep", manualEnd: false, lastSeenAt: null };
    const r = area.step(sleeping, atTheatre, config, 0);
    expect(r.state.mode).toBe("awake");
    expect(r.event).toBe("arrived");
  });

  it("recognises the theatre by the router even on cable without wifi", () => {
    expect(area.isAtWork({ visibleSsids: [], gatewayMac: "AA:BB:CC:DD:EE:FF" }, config)).toBe(true);
  });

  it("stays awake for short gaps and says goodbye after leaving for 10 minutes", () => {
    let s = area.step(area.initialState(), atTheatre, config, 0).state;
    expect(area.step(s, atHome, config, 9 * MIN).state.mode).toBe("awake");
    const r = area.step(s, atHome, config, 10 * MIN);
    expect(r.state.mode).toBe("asleep");
    expect(r.event).toBe("left");
  });

  it("after 'end of shift' stays asleep inside the theatre, wakes on the next arrival", () => {
    let s = area.step(area.initialState(), atTheatre, config, 0).state;
    s = area.endShift(s);
    s = area.step(s, atTheatre, config, 5 * MIN).state;
    expect(s.mode).toBe("asleep");
    s = area.step(s, atHome, config, 30 * MIN).state;
    expect(s.manualEnd).toBe(false);
    const r = area.step(s, atTheatre, config, 14 * 60 * MIN);
    expect(r.state.mode).toBe("awake");
    expect(r.event).toBe("arrived");
  });

  it("keeps sniffing in setup mode until the theatre wifi is chosen", () => {
    const r = area.step(area.initialState(), atHome, { homeSsids: [], homeGatewayMacs: [] }, 0);
    expect(r.state.mode).toBe("setup");
  });
});
