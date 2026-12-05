// INSTINCT: fast deterministic diagnosis from one agent summary. Works without AI.
// Measurement notes: internet = TCP connect time to 1.1.1.1:443 and 8.8.8.8:53 (NOT ping),
// gateway = ICMP ping, DNS = system resolver lookup.

export type Level = "fact" | "likely" | "hypothesis";
import type { NetworkSummary } from "./network-summary";
export interface Finding {
  code: string;
  level: Level;
  text: string;
  evidence: string[];
}

export interface AgentSummary {
  networkMap?: NetworkSummary;
  mode?: string | null;
  quiet?: boolean | null;
  breed?: string | null;
  location?: string | null;
  current?: {
    internetOk?: boolean | null;
    internetTcpMs?: number | null;
    tcpCloudflare443Ms?: number | null;
    tcpGoogle53Ms?: number | null;
    dnsOk?: boolean | null;
    dnsMs?: number | null;
    gatewayOk?: boolean | null;
    gatewayPingMs?: number | null;
    gateway?: string | null;
    ssid?: string | null;
    signal?: number | null;
    onHotspot?: boolean | null;
    wiredCount?: number | null;
    cpuBusy?: number | null;
  } | null;
  today?: {
    samples?: number | null;
    internetUptimePct?: number | null;
    avgInternetMs?: number | null;
    avgGatewayMs?: number | null;
    avgDnsMs?: number | null;
    gatewayLossPct?: number | null;
    outages?: number | null;
    wifiCount?: number | null;
  } | null;
  recentEvents?: { type: string; minutesAgo: number }[] | null;
}

export type Evidence = Record<string, string | number | boolean | null>;

/** Flat evidence map, the only thing AI "facts" may cite. */
export function evidenceOf(s: AgentSummary | null | undefined): Evidence {
  const out: Evidence = {};
  if (!s) return out;
  const put = (prefix: string, obj: Record<string, unknown> | null | undefined) => {
    if (!obj) return;
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      if (v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[`${prefix}.${k}`] = v;
    }
  };
  put("current", s.current ?? null);
  put("today", s.today ?? null);
  if (s.networkMap) {
    out["network.deviceCount"] = s.networkMap.devices.length;
    // Preserve provenance and time: adjacency and wifi fingerprints aren't exact rooms/cables.
    out["network.observedDevices"] = s.networkMap.devices.map((d) => `${d.name || "Ismeretlen"} | ${d.ip || "IP ismeretlen"} | ${d.role || "eszköz"} | ${d.evidence || ""} | ${d.lastSeen}`).join("; ");
    out["network.observedLinks"] = s.networkMap.edges.map((e) => `${e.from} → ${e.to} | ${e.kind} | ${e.evidence} | ${e.lastSeen}`).join("; ");
    out["network.places"] = s.networkMap.places.map((p) => `${p.label} (${p.named ? "gazdi neve" : "becsült wifi-körzet, nem szoba/emelet"})`).join("; ");
  }
  if (s.mode != null) out["agent.mode"] = s.mode;
  if (s.quiet != null) out["agent.quiet"] = s.quiet;
  if (s.location) out["agent.location"] = s.location;
  if (s.recentEvents?.length) out["events.recent"] = s.recentEvents.map((e) => `${e.type}(${e.minutesAgo}p)`).join(", ");
  return out;
}

export interface Diagnosis {
  severity: 0 | 1 | 2 | 3;
  layer: "ok" | "link" | "local" | "dns" | "internet" | "wifi" | "unknown";
  findings: Finding[];
}

export function diagnose(s: AgentSummary | null | undefined): Diagnosis {
  const c = s?.current ?? {};
  const t = s?.today ?? {};
  const f: Finding[] = [];
  let sev = 0;
  let layer: Diagnosis["layer"] = "ok";
  const add = (x: Finding, severity: number, l?: Diagnosis["layer"]) => {
    f.push(x);
    if (severity > sev) {
      sev = severity;
      if (l) layer = l;
    } else if (l && layer === "ok") layer = l;
  };

  if (!c || c.internetOk == null) {
    return { severity: 0, layer: "unknown", findings: [{ code: "NO_DATA", level: "fact", text: "Még nincs friss mérés.", evidence: [] }] };
  }

  const noLink = c.internetOk === false && c.gatewayOk == null && !c.ssid && !c.wiredCount;
  if (noLink) {
    add({ code: "NO_LINK", level: "fact", text: "Nincs aktív hálózati kapcsolat (se wifi, se kábel, se router).", evidence: ["current.internetOk", "current.ssid", "current.wiredCount"] }, 3, "link");
  } else {
    if (c.gatewayOk === false) {
      add({ code: "GATEWAY_NO_PING", level: "fact", text: "A router (gateway) nem válaszolt a pingre.", evidence: ["current.gatewayOk"] }, c.internetOk === false ? 3 : 1, "local");
      if (c.internetOk === false) add({ code: "LOCAL_PROBLEM", level: "likely", text: "Valószínűleg a helyi hálózatnál (wifi / router) van a gond.", evidence: ["current.gatewayOk", "current.internetOk"] }, 3, "local");
      else f.push({ code: "PING_BLOCKED", level: "hypothesis", text: "Az internet megy, lehet, hogy a router csak a pingre nem válaszol.", evidence: ["current.gatewayOk", "current.internetOk"] });
    }
    if (c.gatewayOk === true && c.dnsOk === false) {
      add({ code: "DNS_FAIL", level: "fact", text: "A router elérhető, de a névfeloldás (DNS) nem sikerült.", evidence: ["current.gatewayOk", "current.dnsOk"] }, 2, "dns");
    }
    if (c.gatewayOk === true && c.internetOk === false) {
      add({ code: "UPSTREAM", level: "likely", text: "A router válaszol, de a külső címek nem érhetők el: valószínűleg a szolgáltató vagy a router kimenő útja a gond.", evidence: ["current.gatewayOk", "current.internetOk"] }, 3, "internet");
    }
    const a = c.tcpCloudflare443Ms, b = c.tcpGoogle53Ms;
    if (c.internetOk === true && (a == null) !== (b == null)) {
      f.push({ code: "ONE_TARGET", level: "fact", text: "A két külső célpontból csak az egyik válaszolt; egyetlen célpont hibája nem bizonyít kimaradást.", evidence: ["current.tcpCloudflare443Ms", "current.tcpGoogle53Ms"] });
    }
  }
  if (c.signal != null && c.signal >= 70 && c.gatewayPingMs != null && c.gatewayPingMs > 100) {
    add({ code: "CONGESTION", level: "likely", text: "Erős a wifi jel, mégis lassú a router: valószínűleg túlterhelt a hálózat.", evidence: ["current.signal", "current.gatewayPingMs"] }, 1, "wifi");
  }
  if (c.signal != null && c.signal < 40 && c.ssid) {
    add({ code: "WEAK_SIGNAL", level: "fact", text: `Gyenge a wifi jel (${c.signal}%).`, evidence: ["current.signal"] }, 1, "wifi");
  }
  if (c.onHotspot) add({ code: "HOTSPOT", level: "fact", text: "Telefonos hotspotra csatlakozik a gép.", evidence: ["current.onHotspot"] }, 1, "wifi");
  if (c.internetOk && c.internetTcpMs != null && c.internetTcpMs > 400) {
    add({ code: "SLOW_INTERNET", level: "fact", text: `Lassú a kapcsolatfelépítés a külső címekhez (${c.internetTcpMs} ms TCP).`, evidence: ["current.internetTcpMs"] }, 1, "internet");
  }
  if ((t.outages ?? 0) >= 3) add({ code: "MANY_OUTAGES", level: "fact", text: `Ma már ${t.outages} internet-kimaradás volt.`, evidence: ["today.outages"] }, 2, "internet");
  if ((t.samples ?? 0) >= 30 && t.internetUptimePct != null && t.internetUptimePct < 95) {
    add({ code: "LOW_UPTIME", level: "fact", text: `Ma az internet csak az idő ${t.internetUptimePct}%-ában volt elérhető.`, evidence: ["today.internetUptimePct", "today.samples"] }, 2, "internet");
  }
  if (t.gatewayLossPct != null && t.gatewayLossPct >= 10) {
    add({ code: "GATEWAY_LOSS", level: "fact", text: `A router pingjeinek ${t.gatewayLossPct}%-a elveszett ma.`, evidence: ["today.gatewayLossPct"] }, 2, "local");
  }
  return { severity: sev as Diagnosis["severity"], layer, findings: f };
}
