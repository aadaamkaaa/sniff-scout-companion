import { describe, expect, it } from "vitest";
// @ts-expect-error plain CommonJS module from the desktop app
import P from "../../desktop/lib/port.js";
// @ts-expect-error plain CommonJS module from the desktop app
import H from "../../desktop/lib/cablehunt.js";

const tlv = (type: number, v: number[]) => [(type << 1) | (v.length >> 8), v.length & 0xff, ...v];
const s = (t: string) => [...Buffer.from(t)];
const lldp = Buffer.from([
  0x01, 0x80, 0xc2, 0, 0, 0x0e, 0xf0, 0x09, 0x0d, 1, 2, 3, 0x88, 0xcc,
  ...tlv(1, [4, 0xf0, 0x09, 0x0d, 1, 2, 3]), ...tlv(2, [5, ...s("Port 14")]), ...tlv(3, [0, 120]),
  ...tlv(4, s("Szinpad bal")), ...tlv(5, s("TL-SG108E")), 0, 0,
]);

describe("switch port detection", () => {
  it("reads switch name and port from an LLDP announcement", () => {
    const r = P.parseLldp(lldp);
    expect(r).toMatchObject({ proto: "LLDP", switchName: "TL-SG108E", port: "Port 14", portDesc: "Szinpad bal", chassis: "f0:09:0d:01:02:03" });
    expect(P.describe(r)).toBe("TL-SG108E → Port 14 (Szinpad bal)");
  });
  it("finds the frame inside a tcpdump -xx hex dump", () => {
    const hex = lldp.toString("hex").match(/.{1,32}/g)!.map((l, i) => `\t0x${(i * 16).toString(16).padStart(4, "0")}:  ${l.match(/.{1,4}/g)!.join(" ")}`).join("\n");
    expect(P.findPort("12:00:01 LLDP, length 60\n" + hex)?.port).toBe("Port 14");
  });
  it("reports nothing for a dumb switch (no announcement heard)", () => {
    expect(P.findPort("0 packets captured")).toBe(null);
  });
  it("reads a Cisco CDP announcement", () => {
    const t = (type: number, v: number[]) => [type >> 8, type & 255, 0, v.length + 4, ...v];
    const body = [2, 180, 0, 0, ...t(1, s("core-sw")), ...t(3, s("GigabitEthernet0/7"))];
    const f = Buffer.from([1, 0, 0x0c, 0xcc, 0xcc, 0xcc, 1, 2, 3, 4, 5, 6, 0, body.length + 8, 0xaa, 0xaa, 3, 0, 0, 0x0c, 0x20, 0, ...body]);
    expect(P.parseCdp(f)).toMatchObject({ switchName: "core-sw", port: "GigabitEthernet0/7" });
  });
});

describe("cable hunt (unplug test)", () => {
  const eth = { name: "Ethernet", mac: "aa", wired: true, up: true };
  it("needs a plugged-in cable to start", () => {
    expect(H.start([{ ...eth, up: false }], 0).active).toBe(false);
  });
  it("finds the cable the moment our link drops", () => {
    let h = H.start([eth], 0);
    h = H.step(h, [eth], 4000);
    expect(h.active).toBe(true);
    h = H.step(h, [{ ...eth, up: false }], 8000);
    expect(h).toMatchObject({ active: false, found: { adapter: "Ethernet", afterSec: 8 } });
  });
  it("gives up after 15 minutes", () => {
    expect(H.step(H.start([eth], 0), [eth], H.HUNT_MAX_MS + 1)).toMatchObject({ active: false, why: "timeout" });
  });
});
