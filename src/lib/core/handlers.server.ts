// HTTP handlers for TERRIER CORE. Desktop agents authenticate with a per-agent token (only its hash is stored).
import { z } from "zod";
import type { Json } from "@/integrations/supabase/types";
import { ENROLL_KEY_HASHES, LATEST_DESKTOP, LIMITS } from "./config";
import { diagnose, type AgentSummary } from "./instinct";
import { AI_PROVIDER, ROLE_INFO } from "./models";
import { basePriority } from "./priority";
import { publicTask, runTask } from "./pipeline.server";
import { NetworkSummaryZ } from "./network-summary";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

async function sha256(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return "tra_" + btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function db() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
async function body<T>(request: Request, schema: z.ZodType<T>, max = 100_000): Promise<T | Response> {
  const text = await request.text();
  if (text.length > max) return json({ error: "too_large" }, 413);
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : {};
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const r = schema.safeParse(raw);
  return r.success ? r.data : json({ error: "invalid", issues: r.error.issues.slice(0, 5).map((i) => i.path.join(".") + ": " + i.message) }, 400);
}
async function agentFrom(request: Request) {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (token.length < 20 || token.length > 200) return null;
  const d = await db();
  const { data } = await d.from("core_agents").select("*").eq("token_hash", await sha256(token)).eq("revoked", false).maybeSingle();
  return data ? { d, agent: data } : null;
}
const unauthorized = () => json({ error: "unauthorized" }, 401);
const dayStart = () => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
};

// ---------- register ----------
const RegisterBody = z.object({
  enrollKey: z.string().min(10).max(200),
  installId: z.string().min(8).max(80),
  hostname: z.string().max(120).optional(),
  platform: z.string().max(30).optional(),
  version: z.string().max(20).optional(),
  name: z.string().max(60).optional(),
});
export async function register(request: Request) {
  const b = await body(request, RegisterBody, 5000);
  if (b instanceof Response) return b;
  if (!ENROLL_KEY_HASHES.includes(await sha256(b.enrollKey))) return unauthorized();
  const d = await db();
  const token = newToken();
  const token_hash = await sha256(token);
  const { data: existing } = await d.from("core_agents").select("id,revoked").eq("install_id", b.installId).maybeSingle();
  if (existing?.revoked) return unauthorized();
  if (!existing) {
    const { count } = await d.from("core_agents").select("id", { count: "exact", head: true }).gte("created_at", new Date(Date.now() - 86400000).toISOString());
    if ((count ?? 0) >= LIMITS.registrationsPerDay) return json({ error: "too_many_registrations" }, 429);
  }
  const row = { install_id: b.installId, token_hash, hostname: b.hostname ?? null, platform: b.platform ?? null, app_version: b.version ?? null, name: b.name ?? "Terrier", last_seen_at: new Date().toISOString() };
  const { data, error } = existing
    ? await d.from("core_agents").update(row).eq("id", existing.id).select("id").single()
    : await d.from("core_agents").insert(row).select("id").single();
  if (error || !data) return json({ error: "register_failed" }, 500);
  return json({ agentId: data.id, token, latest: LATEST_DESKTOP });
}

// ---------- heartbeat ----------
const n = z.number().nullable().optional();
const SummaryZ = z.object({
  mode: z.string().max(20).nullable().optional(),
  quiet: z.boolean().nullable().optional(),
  breed: z.string().max(20).nullable().optional(),
  location: z.string().max(120).nullable().optional(),
  current: z
    .object({
      internetOk: z.boolean().nullable().optional(), internetTcpMs: n, tcpCloudflare443Ms: n, tcpGoogle53Ms: n, dnsOk: z.boolean().nullable().optional(), dnsMs: n,
      gatewayOk: z.boolean().nullable().optional(), gatewayPingMs: n, gateway: z.string().max(60).nullable().optional(), ssid: z.string().max(64).nullable().optional(),
      signal: n, onHotspot: z.boolean().nullable().optional(), wiredCount: n, cpuBusy: n,
    })
    .nullable()
    .optional(),
  today: z
    .object({ samples: n, internetUptimePct: n, avgInternetMs: n, avgGatewayMs: n, avgDnsMs: n, gatewayLossPct: n, outages: n, wifiCount: n })
    .nullable()
    .optional(),
  recentEvents: z.array(z.object({ type: z.string().max(40), minutesAgo: z.number() })).max(30).nullable().optional(),
  networkMap: NetworkSummaryZ.optional(),
});
const HeartbeatBody = z.object({
  summary: SummaryZ,
  events: z.array(z.object({ id: z.string().min(4).max(80), t: z.number(), type: z.string().max(40), data: z.unknown().optional() })).max(300).optional(),
  breed: z.string().max(20).optional(),
  mode: z.string().max(20).optional(),
  version: z.string().max(20).optional(),
  shiftEnded: z.boolean().optional(),
  dayKey: z.string().max(12).optional(),
});
export async function heartbeat(request: Request) {
  const a = await agentFrom(request);
  if (!a) return unauthorized();
  const b = await body(request, HeartbeatBody, 200_000);
  if (b instanceof Response) return b;
  const { d, agent } = a;
  const summary = b.summary as AgentSummary;
  await d
    .from("core_agents")
    .update({ last_seen_at: new Date().toISOString(), last_summary: summary as Json, breed: b.breed ?? agent.breed, mode: b.mode ?? null, app_version: b.version ?? agent.app_version })
    .eq("id", agent.id);
  if (b.events?.length) {
    await d.from("core_events").upsert(
      b.events.map((e) => ({ agent_id: agent.id, client_event_id: e.id, type: e.type, t: new Date(e.t).toISOString(), data: (e.data ?? null) as Json })),
      { onConflict: "agent_id,client_event_id", ignoreDuplicates: true },
    );
  }

  // INSTINCT: rules first, an investigation task only for real trouble, with cooldown and daily cap.
  const diag = diagnose(summary);
  const created: string[] = [];
  const { count: autoToday } = await d.from("core_tasks").select("id", { count: "exact", head: true }).eq("agent_id", agent.id).in("source", ["instinct", "core"]).gte("created_at", dayStart());
  let budget = LIMITS.agentDailyAutonomousTasks - (autoToday ?? 0);
  if (diag.severity >= 2 && budget > 0 && b.mode !== "asleep") {
    const since = new Date(Date.now() - LIMITS.instinctCooldownMin * 60000).toISOString();
    const { count: recent } = await d.from("core_tasks").select("id", { count: "exact", head: true }).eq("agent_id", agent.id).eq("kind", "diagnose").gte("created_at", since);
    if (!recent) {
      const top = diag.findings.filter((f) => f.level !== "hypothesis").sort((x, y) => (x.level === "fact" ? -1 : 1) - (y.level === "fact" ? -1 : 1))[0];
      const { data } = await d
        .from("core_tasks")
        .insert({
          agent_id: agent.id, source: "instinct", kind: "diagnose",
          title: `Gyanús jel: ${top?.text ?? diag.layer}`.slice(0, 200),
          input: diag.findings.map((f) => `- [${f.level}] ${f.text}`).join("\n"),
          context: diag as unknown as Json, severity: diag.severity, urgency: diag.severity >= 3 ? 3 : 1,
          priority: basePriority({ severity: diag.severity, urgency: diag.severity >= 3 ? 3 : 1, uncertainty: 2, source: "instinct" }),
        })
        .select("id")
        .single();
      if (data) {
        created.push(data.id);
        budget--;
      }
    }
  }
  if (b.shiftEnded && b.dayKey && budget > 0 && (summary.today?.samples ?? 0) >= 60) {
    const { data } = await d
      .from("core_tasks")
      .upsert(
        { agent_id: agent.id, client_id: `daily-${b.dayKey}`, source: "core", kind: "daily_review", title: `Napi összegzés (${b.dayKey})`, input: "Nézd át a mai méréseket: mi volt rendben, mi volt furcsa, mit érdemes holnap figyelni.", priority: basePriority({ severity: 0, urgency: 0, impact: 1, source: "core" }) },
        { onConflict: "agent_id,client_id", ignoreDuplicates: true },
      )
      .select("id");
    if (data?.[0]) created.push(data[0].id);
  }

  const [{ count: queued }, { count: waiting }] = await Promise.all([
    d.from("core_tasks").select("id", { count: "exact", head: true }).eq("agent_id", agent.id).eq("status", "queued"),
    d.from("core_tasks").select("id", { count: "exact", head: true }).eq("agent_id", agent.id).eq("status", "needs_approval"),
  ]);
  return json({ ok: true, agentId: agent.id, queued: queued ?? 0, needsApproval: waiting ?? 0, created, instinct: diag, latest: LATEST_DESKTOP, serverTime: Date.now() });
}

// ---------- notebook ----------
const NotebookBody = z.object({
  clientId: z.string().min(4).max(80),
  text: z.string().min(1).max(LIMITS.maxNotebookChars),
  kind: z.enum(["note", "problem", "solved", "question"]).optional(),
  topic: z.string().max(40).optional(),
  who: z.string().max(40).optional(),
});
export async function notebook(request: Request) {
  const a = await agentFrom(request);
  if (!a) return unauthorized();
  const b = await body(request, NotebookBody, 20_000);
  if (b instanceof Response) return b;
  const { d, agent } = a;
  const severity = b.kind === "problem" ? 2 : b.kind === "question" ? 1 : 0;
  const text = b.text.trim();
  await d.from("core_tasks").upsert(
    {
      agent_id: agent.id, client_id: b.clientId, source: "owner", kind: "notebook",
      title: `${b.who ? `${b.who} · ` : ""}${b.topic && b.topic !== "egyéb" ? `[${b.topic}] ` : ""}${text.split("\n")[0]!.slice(0, 70)}` || "Füzet", input: text, severity, urgency: 1,
      context: { entryKind: b.kind ?? "note", topic: b.topic ?? null, who: b.who ?? null } as Json,
      priority: basePriority({ severity, urgency: 1, source: "owner" }),
    },
    { onConflict: "agent_id,client_id", ignoreDuplicates: true },
  );
  const { data } = await d.from("core_tasks").select("*").eq("agent_id", agent.id).eq("client_id", b.clientId).single();
  return data ? json({ task: publicTask(data) }) : json({ error: "save_failed" }, 500);
}

// ---------- work: run the most important queued task now ----------
const WorkBody = z.object({ taskId: z.string().uuid().optional() });
export async function work(request: Request) {
  const a = await agentFrom(request);
  if (!a) return unauthorized();
  const b = await body(request, WorkBody, 2000);
  if (b instanceof Response) return b;
  const { d, agent } = a;
  const [{ count: mine }, { count: all }] = await Promise.all([
    d.from("core_ai_calls").select("id", { count: "exact", head: true }).eq("agent_id", agent.id).gte("created_at", dayStart()),
    d.from("core_ai_calls").select("id", { count: "exact", head: true }).gte("created_at", dayStart()),
  ]);
  if ((mine ?? 0) >= LIMITS.agentDailyAiCalls || (all ?? 0) >= LIMITS.globalDailyAiCalls) return json({ ran: false, reason: "daily_ai_limit" });
  const { data: claimed, error } = await d.rpc("core_claim_task", { p_agent: agent.id, ...(b.taskId ? { p_task: b.taskId } : {}), p_lease_seconds: LIMITS.leaseSeconds });
  if (error) return json({ ran: false, reason: "claim_failed" }, 500);
  const task = Array.isArray(claimed) ? claimed[0] : claimed;
  if (!task) return json({ ran: false, reason: "nothing_queued" });
  const done = await runTask(d, agent, task);
  const { count: queued } = await d.from("core_tasks").select("id", { count: "exact", head: true }).eq("agent_id", agent.id).eq("status", "queued");
  return json({ ran: true, task: publicTask(done), queued: queued ?? 0 });
}

// ---------- approve / reject a risky proposal ----------
const ApproveBody = z.object({ taskId: z.string().uuid(), approve: z.boolean() });
export async function approve(request: Request) {
  const a = await agentFrom(request);
  if (!a) return unauthorized();
  const b = await body(request, ApproveBody, 2000);
  if (b instanceof Response) return b;
  const { data } = await a.d
    .from("core_tasks")
    .update(b.approve ? { status: "queued" } : { status: "cancelled", finished_at: new Date().toISOString() })
    .eq("id", b.taskId)
    .eq("agent_id", a.agent.id)
    .eq("status", "needs_approval")
    .select("*")
    .maybeSingle();
  return data ? json({ task: publicTask(data) }) : json({ error: "not_found" }, 404);
}

// ---------- status: AI Center + task list ----------
export async function status(request: Request) {
  const a = await agentFrom(request);
  if (!a) return unauthorized();
  const { d, agent } = a;
  const since = dayStart();
  const [{ data: calls }, { data: lastOk }, { data: lastErr }, { data: tasks }, { data: knowledge }] = await Promise.all([
    d.from("core_ai_calls").select("role,model,ok,latency_ms,input_tokens,output_tokens").eq("agent_id", agent.id).gte("created_at", since).limit(500),
    d.from("core_ai_calls").select("created_at,model,role").eq("agent_id", agent.id).eq("ok", true).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    d.from("core_ai_calls").select("created_at,model,role,error_code").eq("agent_id", agent.id).eq("ok", false).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    d.from("core_tasks").select("*").eq("agent_id", agent.id).order("created_at", { ascending: false }).limit(30),
    d.from("core_knowledge").select("statement,status,confidence,updated_at").eq("agent_id", agent.id).order("updated_at", { ascending: false }).limit(10),
  ]);
  const c = calls ?? [];
  const okCalls = c.filter((x) => x.ok);
  const byRole: Record<string, { calls: number; lastModel: string | null }> = {};
  for (const x of c) {
    const r = (byRole[x.role] ??= { calls: 0, lastModel: null });
    r.calls++;
    r.lastModel = x.model;
  }
  return json({
    agent: { id: agent.id, breed: agent.breed, lastSeenAt: agent.last_seen_at },
    ai: {
      provider: AI_PROVIDER,
      today: {
        calls: c.length, ok: okCalls.length, failed: c.length - okCalls.length,
        inputTokens: c.reduce((s, x) => s + (x.input_tokens ?? 0), 0), outputTokens: c.reduce((s, x) => s + (x.output_tokens ?? 0), 0),
        avgLatencyMs: okCalls.length ? Math.round(okCalls.reduce((s, x) => s + (x.latency_ms ?? 0), 0) / okCalls.length) : null,
      },
      limits: { agentDailyAiCalls: LIMITS.agentDailyAiCalls, autonomousTasksPerDay: LIMITS.agentDailyAutonomousTasks },
      lastOk: lastOk ?? null,
      lastError: lastErr ?? null,
      roles: Object.entries(ROLE_INFO).map(([id, r]) => ({ id, name: r.name, does: r.does, models: r.models, today: byRole[id] ?? null })),
    },
    tasks: (tasks ?? []).map(publicTask),
    knowledge: knowledge ?? [],
    latest: LATEST_DESKTOP,
  });
}
