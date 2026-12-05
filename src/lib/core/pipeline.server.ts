// Runs one CORE task through the agent roles: CORE/Planner -> Specialist (AI) -> Verification (rules) -> Memory.
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import { callJson, AiUnavailable } from "./ai.server";
import { diagnose, evidenceOf, type AgentSummary } from "./instinct";
import { ROLE_INFO, SPECIALISTS, type AgentRole, type Specialist } from "./models";
import { basePriority } from "./priority";
import { planFollowups, validateActions, verifyFindings } from "./verify";

type Db = SupabaseClient<Database>;
type Task = Database["public"]["Tables"]["core_tasks"]["Row"];
type Agent = Database["public"]["Tables"]["core_agents"]["Row"];

const nstr = { type: ["string", "null"] };
const risk = { type: "string", enum: ["low", "medium", "high", "critical"] };

const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["intent", "summary", "specialist", "steps", "urgency"],
  properties: {
    intent: { type: "string", enum: ["question", "problem", "solved", "idea", "instruction", "feature_request", "note"] },
    summary: { type: "string" },
    specialist: { type: "string", enum: [...SPECIALISTS] },
    steps: { type: "array", items: { type: "string" } },
    urgency: { type: "integer" },
  },
};
const Plan = z.object({
  intent: z.string().catch("note"),
  summary: z.string().catch(""),
  specialist: z.enum(SPECIALISTS).catch("research"),
  steps: z.array(z.string()).catch([]).transform((a) => a.slice(0, 6)),
  urgency: z.number().catch(1),
});

const WORK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["reply", "findings", "recommendations", "actions", "knowledge", "followups", "dev_request", "confidence"],
  properties: {
    reply: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["level", "text", "evidence"],
        properties: { level: { type: "string", enum: ["fact", "likely", "hypothesis"] }, text: { type: "string" }, evidence: { type: "array", items: { type: "string" } } },
      },
    },
    recommendations: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["text", "risk"], properties: { text: { type: "string" }, risk } },
    },
    actions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "from", "to", "minutes", "enabled"],
        properties: {
          type: { type: "string", enum: ["set_quiet_hours", "clear_quiet_hours", "set_leave_after_min", "set_shift_worker"] },
          from: nstr,
          to: nstr,
          minutes: { type: ["integer", "null"] },
          enabled: { type: ["boolean", "null"] },
        },
      },
    },
    knowledge: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["statement", "confidence"], properties: { statement: { type: "string" }, confidence: { type: "number" } } },
    },
    followups: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["title", "why", "risk"], properties: { title: { type: "string" }, why: { type: "string" }, risk } },
    },
    dev_request: nstr,
    confidence: { type: "number" },
  },
};
const RiskZ = z.enum(["low", "medium", "high", "critical"]).catch("medium");
const Work = z.object({
  reply: z.string().catch("Vau! Most nem sikerült rendesen összeraknom a választ."),
  findings: z.array(z.object({ level: z.enum(["fact", "likely", "hypothesis"]).catch("hypothesis"), text: z.string(), evidence: z.array(z.string()).catch([]) })).catch([]),
  recommendations: z.array(z.object({ text: z.string(), risk: RiskZ })).catch([]),
  actions: z.array(z.object({ type: z.string(), from: z.string().nullable().catch(null), to: z.string().nullable().catch(null), minutes: z.number().nullable().catch(null), enabled: z.boolean().nullable().catch(null) })).catch([]),
  knowledge: z.array(z.object({ statement: z.string(), confidence: z.number().catch(0.3) })).catch([]),
  followups: z.array(z.object({ title: z.string(), why: z.string().catch(""), risk: RiskZ })).catch([]),
  dev_request: z.string().nullable().catch(null),
  confidence: z.number().catch(0.5),
});

const SYSTEM_BASE = `You are part of TERRIER, a cute Hungarian puppy-themed network helper for theatre technicians (the owner works backstage).
TERRIER only observes network state on the owner's own laptop: internet reachability, router (gateway), wifi, cables, DNS. It never watches the screen or other people.
Measurement facts: "internetTcpMs" and "tcpCloudflare443Ms"/"tcpGoogle53Ms" are TCP connect times (NOT ping). "gatewayPingMs" is an ICMP ping. "dnsMs" is a system DNS lookup. Never call a TCP measurement a ping.
Never invent measurements. Never guess the connection type when unknown.`;

const PLANNER_SYSTEM = `${SYSTEM_BASE}
You are the CORE planning agent. Read the owner's notebook entry, decide the intent, pick ONE specialist agent and write 1-5 short plan steps (Hungarian).
Specialists: network (internet/router/wifi/DNS/cables), system (the computer, apps, settings), security (risks, permissions), research (general questions, ideas, explanations), data (patterns in today's stats).
If the owner asks to add or change a feature of the TERRIER program itself, intent = "feature_request". urgency: 0 none .. 3 show is at risk right now.`;

function specialistSystem(role: Specialist) {
  return `${SYSTEM_BASE}
You are the ${ROLE_INFO[role].name} (${ROLE_INFO[role].does}). Work on the task with the given measurements, memory and plan.
Rules:
- "reply": Hungarian, warm puppy voice ("Vau!"), short (max 6 sentences), practical, never scary. Say clearly what is measured vs what is a guess.
- "findings": level "fact" ONLY when backed by measurement keys; put the exact keys from "measurements" in "evidence". "likely" = probable explanation, "hypothesis" = idea to test. Max 5.
- "recommendations": concrete next steps for the owner with risk (low = harmless check, medium = changes something reversible, high = can disturb the network/show, critical = could break things). You cannot run commands yourself.
- "actions": ONLY if the owner explicitly asks Terrier to change its own behaviour: quiet hours (HH:MM from/to), clear quiet hours, minutes before it says goodbye after leaving the theatre (3-60), shift worker on/off. Unused fields = null. Otherwise empty.
- "knowledge": 0-3 short Hungarian statements worth remembering about this place/network/owner, with confidence 0..1. Not secrets.
- "followups": 0-2 further investigations the agents can do later from future measurements (Hungarian titles). Empty if not useful.
- "dev_request": if the owner wants a new feature or change in the TERRIER program, a short Hungarian summary for the developer, and tell them honestly in the reply that it is noted for the next version. Otherwise null.
- "confidence": 0..1 how sure you are overall.`;
}

async function msg(db: Db, taskId: string, from: AgentRole | "owner", to: AgentRole | "owner", kind: string, content: unknown) {
  await db.from("core_messages").insert({ task_id: taskId, from_role: from, to_role: to, kind, content: (content ?? {}) as NonNullable<Json> });
}

export async function runTask(db: Db, agent: Agent, task: Task) {
  const summary = (agent.last_summary ?? null) as AgentSummary | null;
  const ev = evidenceOf(summary);
  const instinct = diagnose(summary);
  const ctx = { db, agentId: agent.id, taskId: task.id };
  const depth = task.parent_id ? 1 : 0;

  const [{ data: knowledge }, { data: recent }] = await Promise.all([
    db.from("core_knowledge").select("statement,status,confidence").eq("agent_id", agent.id).order("updated_at", { ascending: false }).limit(12),
    db.from("core_tasks").select("title,reply,finished_at").eq("agent_id", agent.id).eq("status", "done").order("finished_at", { ascending: false }).limit(5),
  ]);
  const memory = (knowledge ?? []).map((k) => `[${k.status}] ${k.statement}`);
  const history = (recent ?? []).map((r) => ({ title: r.title, reply: (r.reply ?? "").slice(0, 200) }));
  const models: Record<string, string> = {};

  try {
    await msg(db, task.id, "core", "core", "assign", { kind: task.kind, title: task.title, instinct: instinct.findings.map((f) => f.code) });

    let plan: z.infer<typeof Plan> | null = null;
    let specialist: Specialist;
    if (task.kind === "notebook" || task.kind === "followup") {
      const p = await callJson(ctx, "core", ROLE_INFO.core.models, PLANNER_SYSTEM, JSON.stringify({ entry: task.input ?? task.title, kind: task.kind, memory: memory.slice(0, 6) }), "terrier_plan", PLAN_SCHEMA, (v) => Plan.parse(v));
      plan = p.data;
      models["core"] = p.model;
      specialist = plan.specialist;
      await msg(db, task.id, "core", specialist, "assign", { intent: plan.intent, steps: plan.steps });
    } else {
      // CORE routes autonomous tasks without spending an AI call on planning.
      specialist = task.kind === "daily_review" ? "data" : "network";
      await msg(db, task.id, "core", specialist, "assign", { rule: `${task.kind} -> ${specialist}` });
    }
    await db.from("core_tasks").update({ assigned_role: specialist }).eq("id", task.id);

    const userPayload = {
      task: { kind: task.kind, source: task.source, title: task.title, text: task.input },
      plan,
      measurements: ev,
      instinct: instinct.findings,
      memory,
      recentAnswers: history,
      agent: { breed: agent.breed, platform: agent.platform, mode: agent.mode },
      now: new Date().toISOString(),
    };
    const w = await callJson(ctx, specialist, ROLE_INFO[specialist].models, specialistSystem(specialist), JSON.stringify(userPayload), "terrier_work", WORK_SCHEMA, (v) => Work.parse(v));
    models[specialist] = w.model;
    const work = w.data;
    await msg(db, task.id, specialist, "verification", "report", { findings: work.findings.length, confidence: work.confidence });

    // Verification (rules, not AI)
    const vf = verifyFindings(work.findings, ev);
    const acts = validateActions(work.actions);
    const fups = planFollowups(work.followups, depth);
    const recs = work.recommendations.slice(0, 5).map((r) => ({ ...r, needsApproval: r.risk !== "low" }));
    const verification = { passed: vf.passed, downgraded: vf.downgraded, rejectedActions: acts.rejected, checkedAgainst: Object.keys(ev).length };
    await msg(db, task.id, "verification", "core", "verify", verification);

    // Memory: everything new starts as a hypothesis; being investigated if a follow-up exists.
    const kn = work.knowledge.slice(0, 3).filter((k) => k.statement.trim().length > 3);
    if (kn.length) {
      await db.from("core_knowledge").insert(
        kn.map((k) => ({
          agent_id: agent.id,
          statement: k.statement.slice(0, 400),
          status: fups.length ? "investigating" : "hypothesis",
          confidence: Math.max(0, Math.min(1, k.confidence)),
          evidence: { measurements: vf.findings.flatMap((f) => f.evidence).slice(0, 10), task: task.id } as Json,
          scope: summary?.location ?? null,
          source_task_id: task.id,
          review_after: new Date(Date.now() + 7 * 86400000).toISOString(),
        })),
      );
    }
    const created: { id: string; title: string; status: string }[] = [];
    for (const f of fups) {
      const { data } = await db
        .from("core_tasks")
        .insert({
          agent_id: agent.id,
          parent_id: task.id,
          source: "agent",
          kind: "followup",
          title: f.title.slice(0, 200),
          input: `${f.title}\nMiért: ${f.why}\nEredeti feladat: ${task.title}`.slice(0, 2000),
          risk: f.risk,
          severity: 1,
          urgency: 0,
          priority: basePriority({ severity: 1, urgency: 0, uncertainty: 2, source: "agent" }),
          status: f.status,
        })
        .select("id,title,status")
        .single();
      if (data) created.push(data);
    }
    if (created.length) await msg(db, task.id, specialist, "core", "propose", created);
    if (work.dev_request) {
      await db.from("core_tasks").insert({ agent_id: agent.id, parent_id: task.id, source: "owner", kind: "dev_request", title: work.dev_request.slice(0, 300), input: task.input, status: "waiting_developer", priority: 0 });
    }

    const result = {
      plan: plan ? { intent: plan.intent, summary: plan.summary, steps: plan.steps } : null,
      findings: vf.findings,
      instinct: instinct.findings,
      recommendations: recs,
      actions: acts.approved,
      followups: created,
      devRequest: work.dev_request,
      confidence: work.confidence,
      models,
    };
    await msg(db, task.id, "core", "owner", "report", { reply: work.reply.slice(0, 300) });
    const { data: done } = await db
      .from("core_tasks")
      .update({ status: "done", reply: work.reply.slice(0, 2000), result: result as unknown as Json, verification: verification as unknown as Json, finished_at: new Date().toISOString(), lease_until: null, error: null })
      .eq("id", task.id)
      .select("*")
      .single();
    return done ?? task;
  } catch (e) {
    const retry = e instanceof AiUnavailable && e.kind === "rate_limit" && task.attempts < 3;
    const message = e instanceof Error ? e.message : "ismeretlen hiba";
    const { data } = await db
      .from("core_tasks")
      .update(retry ? { status: "queued", lease_until: null, error: message } : { status: "failed", error: message, finished_at: new Date().toISOString(), lease_until: null })
      .eq("id", task.id)
      .select("*")
      .single();
    return data ?? task;
  }
}

export function publicTask(t: Task) {
  return {
    id: t.id,
    clientId: t.client_id,
    parentId: t.parent_id,
    kind: t.kind,
    source: t.source,
    title: t.title,
    status: t.status,
    role: t.assigned_role,
    risk: t.risk,
    reply: t.reply,
    result: t.result,
    verification: t.verification,
    error: t.error,
    createdAt: t.created_at,
    finishedAt: t.finished_at,
  };
}
