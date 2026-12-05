import { describe, expect, it } from "vitest";
// @ts-expect-error dependency-free desktop CommonJS
import M from "../../desktop/lib/network-map.js";
// @ts-expect-error dependency-free desktop CommonJS
import D from "../../desktop/lib/discovery.js";
import { NetworkSummaryZ } from "../lib/core/network-summary";
import { evidenceOf } from "../lib/core/instinct";

const adapters = [{ name: "Ethernet", wired: true, up: true }, { name: "Wi-Fi", wireless: true, up: true }];
const interfaces = {
  Ethernet: [{ family: "IPv4", address: "192.168.1.2", netmask: "255.255.255.248", internal: false }],
  "Wi-Fi": [{ family: "IPv4", address: "192.168.0.2", netmask: "255.255.255.248", internal: false }],
};
const scan = (a = 70, b = 40) => ({ visible: [{ ssid: "Scena", bssid: "50:c7:bf:01:02:03", signal: a }, { ssid: "Stage2", bssid: "18:d6:c7:01:02:03", signal: b }], connected: { ssid: "Scena", bssid: "50:c7:bf:01:02:03" } });

describe("Terrier network inventory", () => {
  it("keeps Ethernet and Wi-Fi scopes simultaneously", () => {
    expect(M.scopesFor(interfaces, adapters).map((s: { adapter: string }) => s.adapter)).toEqual(["Ethernet", "Wi-Fi"]);
  });
  it("never scans public, virtual or disconnected networks", () => {
    expect(M.scopesFor({ Ethernet: [{ ...interfaces.Ethernet[0], address: "8.8.8.8" }] }, adapters)).toEqual([]);
    expect(M.scopesFor(interfaces, adapters.map((a) => ({ ...a, virtual: true })))).toEqual([]);
    expect(M.scopesFor(interfaces, adapters.map((a) => ({ ...a, up: false })))).toEqual([]);
  });
  it("pauses scanning during shows, sleep, setup and high CPU", () => {
    expect(M.mayScan({ mode: "awake", quiet: false, cpuBusy: 20 })).toBe(true);
    expect(M.mayScan({ mode: "awake", quiet: true, cpuBusy: 20 })).toBe(false);
    expect(M.mayScan({ mode: "asleep", quiet: false, cpuBusy: 20 })).toBe(false);
    expect(M.mayScan({ mode: "setup", quiet: false, cpuBusy: 20 })).toBe(false);
    expect(M.mayScan({ mode: "awake", quiet: false, cpuBusy: 80 })).toBe(false);
  });
  it("bounds a large subnet to one slice and covers another slice next time", () => {
    const [scope] = M.scopesFor({ Ethernet: [{ ...interfaces.Ethernet[0], netmask: "255.255.0.0" }] }, adapters);
    const first = M.targetsFor(scope, 0), second = M.targetsFor(scope, 1);
    expect(first.length).toBeLessThanOrEqual(256);
    expect(first).not.toContain("192.168.1.2");
    expect(second).toContain("192.168.1.3");
    expect(first).not.toContain("192.168.1.3");
  });
  it("identifies TP-Link vendor without inventing a router role or name", () => {
    expect(M.vendorOf("50:c7:bf:01:02:03", null)).toEqual({ vendor: "TP-Link", vendorEvidence: "MAC-előtag" });
    expect(M.vendorOf("f0:09:0d:04:dc:c4", null).vendor).toBe("TP-Link");
    expect(M.vendorOf("aa:bb:cc:01:02:03", null).vendor).toBeNull();
    const m = M.initialMap();
    const [scope] = M.scopesFor(interfaces, adapters);
    M.ingestDiscovery(m, { scopes: [scope], coverage: {}, devices: [{ scope: scope.id, ip: "192.168.1.3", mac: "50:c7:bf:01:02:03", name: null }] }, {}, 100);
    expect(m.devices["mac:50:c7:bf:01:02:03"]).toMatchObject({ role: "device", name: null, vendor: "TP-Link" });
    expect(m.edges).toEqual([]);
  });
  it("reads Windows and Mac neighbor IP/MAC with interface provenance", () => {
    expect(M.parseNeighbors("Interface: 192.168.1.2 --- 0x3\n 192.168.1.3  50-c7-bf-01-02-03 dynamic\n 192.168.1.255 ff-ff-ff-ff-ff-ff static")).toEqual([{ ip: "192.168.1.3", mac: "50:c7:bf:01:02:03", adapter: null, localIp: "192.168.1.2" }]);
    expect(M.parseNeighbors("? (192.168.1.3) at 50:c7:bf:1:2:3 on en0 ifscope [ethernet]")[0]).toMatchObject({ ip: "192.168.1.3", mac: "50:c7:bf:01:02:03", adapter: "en0" });
  });
  it("keeps a gateway route even when that router also provides DHCP, and retains multiple interface addresses", () => {
    const m = M.initialMap(), scopes = M.scopesFor(interfaces, adapters);
    M.ingestDiscovery(m, { scopes, coverage: {}, devices: scopes.map((s: { id: string; address: string }) => ({ scope: s.id, ip: s.address === "192.168.1.2" ? "192.168.1.3" : "192.168.0.3", mac: "50:c7:bf:01:02:03", name: "tp-link-stage" })) }, { gateway: "192.168.1.3", localIp: "192.168.1.2", dhcp: [{ dhcpServer: "192.168.1.3", ip: "192.168.1.2" }] }, 100);
    expect(m.edges[0]).toMatchObject({ kind: "route", from: "local:Ethernet" });
    expect(m.devices["mac:50:c7:bf:01:02:03"].role).toBe("gateway");
    expect(m.devices["mac:50:c7:bf:01:02:03"].addresses.map((a: { ip: string }) => a.ip)).toEqual(["192.168.1.3", "192.168.0.3"]);
  });
  it("scans both Windows networks, resolves names and retains unknown names", async () => {
    const targets = new Set<string>();
    const command = async (cmd: string, args: string[]) => {
      if (cmd === "arp.exe") return { ok: true, out: "Interface: 192.168.1.2 --- 0x3\n 192.168.1.3 50-c7-bf-01-02-03 dynamic\nInterface: 192.168.0.2 --- 0x4\n192.168.0.4 18-d6-c7-01-02-03 dynamic" };
      const target = args.at(-1);
      if (target) targets.add(target);
      expect(args).not.toContain("-S");
      return { ok: true, out: args.at(-1)?.endsWith(".3") ? "Reply: TTL=64" : "timeout" };
    };
    const result = await D.scanNetwork({ interfaces, adapters, platform: "win32", allowed: () => true, command, lookup: async (ip: string) => ip === "192.168.1.3" ? "tp-link-stage" : null });
    expect([...targets]).toContain("192.168.1.3");
    expect([...targets]).toContain("192.168.0.3");
    expect(result.devices).toContainEqual(expect.objectContaining({ ip: "192.168.1.3", name: "tp-link-stage", mac: "50:c7:bf:01:02:03", reachable: true }));
    expect(result.devices).toContainEqual(expect.objectContaining({ ip: "192.168.0.4", name: null, reachable: false }));
    expect(Object.values(result.coverage)).toEqual([expect.objectContaining({ partial: false }), expect.objectContaining({ partial: false })]);
  });
  it("stops issuing probes when quiet mode starts mid-scan", async () => {
    let calls = 0;
    const result = await D.scanNetwork({ interfaces, adapters, platform: "win32", allowed: () => calls < 2, command: async () => { calls++; return { out: "" }; } });
    expect(calls).toBe(2);
    expect(result.stopped).toBe(true);
  });
  it("does not misattribute Windows pings when both adapters use the same subnet", async () => {
    const calls: string[] = [];
    const result = await D.scanNetwork({ interfaces: { ...interfaces, "Wi-Fi": interfaces.Ethernet }, adapters, platform: "win32", allowed: () => true, command: async (cmd: string) => { calls.push(cmd); return { out: "" }; } });
    expect(calls).toEqual(["arp.exe", "arp.exe"]);
    expect(Object.values(result.coverage)).toEqual([expect.objectContaining({ ambiguous: true }), expect.objectContaining({ ambiguous: true })]);
  });
});

describe("automatic wifi places and measured connections", () => {
  it("learns an unnamed place after sitting, recognises it on return, and separates a changed fingerprint", () => {
    const m = M.initialMap();
    M.observeWifi(m, scan(), null, 0);
    M.observeWifi(m, scan(), null, 60000);
    expect(m.places).toHaveLength(0);
    M.observeWifi(m, scan(), null, 120000);
    expect(m.places[0]).toMatchObject({ label: "Szimat-hely 1", named: false });
    const original = m.currentPlace;
    for (const t of [180000, 240000, 300000]) M.observeWifi(m, scan(20, 90), null, t);
    expect(m.places).toHaveLength(2);
    expect(m.currentPlace).not.toBe(original);
    for (const t of [360000, 420000, 480000]) M.observeWifi(m, scan(), null, t);
    expect(m.currentPlace).toBe(original);
    expect(m.edges.filter((e: { kind: string }) => e.kind === "cable")).toEqual([]);
  });
  it("allows an exact owner-provided place label but does not invent rooms from redacted wifi", () => {
    const m = M.initialMap();
    for (const t of [0, 60000, 120000]) M.observeWifi(m, scan(), "1. emelet, 2. szoba", t);
    expect(m.places[0]).toMatchObject({ label: "1. emelet, 2. szoba", named: true });
    M.observeWifi(m, { visible: [{ ssid: "Scena", signal: 80 }], connected: null }, null, 180000);
    expect(m.currentPlace).toBeNull();
    expect(m.places).toHaveLength(1);
  });
  it("records only a measured LLDP port, and preserves cable hunt owner evidence", () => {
    const m = M.initialMap();
    M.recordPort(m, { found: null, t: 0 });
    expect(m.edges).toEqual([]);
    M.recordPort(m, { adapter: "Ethernet", t: 10, found: { proto: "LLDP", chassis: "switch1", switchName: "TP-Link", port: "14" } });
    expect(m.edges[0]).toMatchObject({ kind: "cable", evidence: "LLDP · 14" });
    M.recordCableNote(m, { id: "hunt-1", adapter: "Ethernet", via: "hunt" }, "2. switch, 7-es port", 20);
    expect(m.devices["cable-note:hunt-1"].name).toBe("2. switch, 7-es port");
    expect(m.edges[1].evidence).toBe("Kihúzási próba + gazdi megnevezése");
  });
  it("keeps an explicitly supplied place when the OS hides BSSIDs, without pretending to measure it", () => {
    const m = M.initialMap();
    M.recordManualPlace(m, "1. emelet, 2. szoba", 100);
    M.observeWifi(m, { visible: [], connected: null }, null, 200);
    expect(m.places[0]).toMatchObject({ named: true, manual: true, fingerprint: {}, label: "1. emelet, 2. szoba" });
    expect(m.currentPlace).toBe(m.places[0].id);
  });
  it("roundtrips a learned map through JSON and provides bounded CORE evidence", () => {
    const m = M.initialMap();
    for (const t of [0, 60000, 120000]) M.observeWifi(m, scan(), null, t);
    const saved = JSON.parse(JSON.stringify(m));
    expect(saved.places[0].label).toBe("Szimat-hely 1");
    const summary = NetworkSummaryZ.parse({ updatedAt: saved.updatedAt, currentPlace: saved.currentPlace, places: saved.places, devices: Object.values(saved.devices), edges: saved.edges });
    const ev = evidenceOf({ networkMap: summary });
    expect(ev["network.deviceCount"]).toBe(3);
    expect(ev["network.places"]).toContain("becsült wifi-körzet, nem szoba/emelet");
    expect(NetworkSummaryZ.safeParse({ ...summary, devices: Array(151).fill(summary.devices[0]) }).success).toBe(false);
  });
});