import { describe, expect, it } from "vitest";
// @ts-expect-error plain CommonJS module from the desktop app
import R from "../../desktop/lib/repair.js";

const now = 1_000_000_000;
const ok = { mode: "awake", quiet: false, autoRepair: true, history: [], now, failStreak: 2 };

describe("Terrier self-repair rules", () => {
  it("detects the router-answers-but-no-internet case", () => {
    expect(R.symptomOf({ internetOk: false, gateway: "192.168.1.1", gatewayOk: true })).toBe("upstream_or_dns");
    expect(R.symptomOf({ internetOk: true, dnsOk: false })).toBe("dns_only");
    expect(R.symptomOf({ internetOk: true, dnsOk: true })).toBe(null);
  });
  it("starts with DNS flush, then renews the IP", () => {
    expect(R.plan("dns_only", {})).toEqual(["dns_flush", "ip_renew"]);
  });
  it("prefers what worked before (owner's release/renew experience)", () => {
    expect(R.plan("upstream_or_dns", R.initialStats())[0]).toBe("ip_renew");
    let s = {};
    for (let i = 0; i < 3; i++) s = R.learn(s, "dns_only", "dns_flush", false);
    s = R.learn(s, "dns_only", "ip_renew", true);
    expect(R.plan("dns_only", s)[0]).toBe("ip_renew");
  });
  it("never repairs during a show, while asleep, or before the outage is confirmed", () => {
    expect(R.mayRepair({ ...ok, quiet: true }).ok).toBe(false);
    expect(R.mayRepair({ ...ok, mode: "asleep" }).ok).toBe(false);
    expect(R.mayRepair({ ...ok, failStreak: 1 }).ok).toBe(false);
    expect(R.mayRepair(ok).ok).toBe(true);
  });
  it("waits 10 minutes between repairs", () => {
    expect(R.mayRepair({ ...ok, history: [{ t: now - 5 * 60000 }] }).why).toBe("cooldown");
    expect(R.mayRepair({ ...ok, history: [{ t: now - 11 * 60000 }] }).ok).toBe(true);
  });
});
