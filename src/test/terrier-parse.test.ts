import { describe, expect, it } from "vitest";
// @ts-expect-error plain CommonJS module from the desktop app
import P from "../../desktop/lib/parse.js";

const huInterfaces = `
A rendszeren 1 csatoló található:

    Név                    : Wi-Fi
    Leírás                 : Intel(R) Wi-Fi 6 AX201 160MHz
    GUID                   : 1234
    Fizikai cím            : 11:22:33:44:55:66
    Állapot                : csatlakoztatva
    SSID                   : Szinhaz-WiFi
    AP BSSID               : aa:bb:cc:dd:ee:01
    Sáv                    : 5 GHz
    Csatorna               : 36
    Rádiótípus             : 802.11ax
    Jel                    : 54%
`;

const huNetworks = `
SSID 1 : Szinhaz-WiFi
    Hálózattípus            : Infrastruktúra
    Hitelesítés             : WPA2 – személyes
    BSSID 1                 : aa:bb:cc:dd:ee:01
         Jel                : 54%
         Sáv                : 5 GHz
         Csatorna           : 36
    BSSID 2                 : aa:bb:cc:dd:ee:02
         Jel                : 81%
         Csatorna           : 6

SSID 2 : iPhone (Roland)
    BSSID 1                 : 12:34:56:78:9a:bc
         Jel                : 99%
`;

describe("Terrier reads Hungarian Windows network output", () => {
  it("reads the connected wifi name, antenna and signal", () => {
    const w = P.parseNetshInterfaces(huInterfaces);
    expect(w.ssid).toBe("Szinhaz-WiFi");
    expect(w.bssid).toBe("aa:bb:cc:dd:ee:01");
    expect(w.signal).toBe(54);
    expect(w.channel).toBe(36);
  });

  it("lists every visible antenna with its signal", () => {
    const n = P.parseNetshNetworks(huNetworks);
    expect(n).toHaveLength(3);
    expect(n[1]).toMatchObject({ ssid: "Szinhaz-WiFi", bssid: "aa:bb:cc:dd:ee:02", signal: 81, channel: 6 });
    expect(n[2]).toMatchObject({ ssid: "iPhone (Roland)", signal: 99 });
  });

  it("finds the router with the lowest metric", () => {
    const out = `     0.0.0.0          0.0.0.0     192.168.1.1    192.168.1.50     35\n     0.0.0.0          0.0.0.0      172.20.10.1     172.20.10.3     25\n`;
    expect(P.parseWinRoute(out)).toMatchObject({ gateway: "172.20.10.1" });
  });

  it("understands a Hungarian ping reply", () => {
    expect(P.parsePing("Válasz 192.168.1.1: bájtok=32 idő=3ms TTL=64")).toEqual({ ok: true, ms: 3 });
    expect(P.parsePing("Válasz 192.168.1.50: A célállomás nem érhető el.")).toMatchObject({ ok: false });
  });

  it("spots a phone hotspot", () => {
    expect(P.looksLikeHotspot({ gateway: "172.20.10.1" })).toBe(true);
    expect(P.looksLikeHotspot({ ssid: "Szinhaz-WiFi", gateway: "192.168.1.1" })).toBe(false);
  });
});

describe("ipconfig DHCP server (rogue router finder)", () => {
  it("reads which router handed out the address", () => {
    const out = "Wireless LAN adapter Wi-Fi:\r\n\r\n   IPv4 Address. . . . . . . . . . . : 192.168.1.23(Preferred)\r\n   Default Gateway . . . . . . . . . : 192.168.1.1\r\n   DHCP Server . . . . . . . . . . . : 192.168.1.1\r\nEthernet adapter Ethernet:\r\n   Media State . . . : Media disconnected\r\n";
    expect(P.parseIpconfigDhcp(out)).toEqual([{ adapter: "Wi-Fi", dhcpServer: "192.168.1.1", gateway: "192.168.1.1", ip: "192.168.1.23" }]);
  });
});
