// The only place that talks to AI models. Every call is logged in core_ai_calls.
import { GatewayError, PaymentRequiredError, PermissionDeniedError, RateLimitError, RequestRejectedError, generateChatCompletion } from "@lovable.dev/ai-gateway";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { AI_PROVIDER, type AgentRole, type ModelId } from "./models";

type Msg = { role: "system" | "user"; content: string };
type Usage = { prompt_tokens?: number; completion_tokens?: number } | undefined;

async function chat(model: ModelId, messages: Msg[], name: string, schema: Record<string, unknown>) {
  const response_format = { type: "json_schema" as const, json_schema: { name, strict: true, schema } };
  if (model === "openai/gpt-6-astra") {
    const r = await generateChatCompletion({ model: "openai/gpt-6-astra", messages, response_format });
    return { content: r.choices[0]?.message?.content ?? null, usage: r.usage as Usage };
  }
  const r = await generateChatCompletion({ model: "google/gemini-3.8-flash", messages, response_format });
  return { content: r.choices[0]?.message?.content ?? null, usage: r.usage as Usage };
}

export class AiUnavailable extends Error {
  constructor(message: string, readonly kind: "credits" | "rate_limit" | "failed") {
    super(message);
  }
}

export interface AiCtx {
  db: SupabaseClient<Database>;
  agentId: string;
  taskId: string;
}

export async function callJson<T>(
  ctx: AiCtx,
  role: AgentRole,
  models: readonly ModelId[],
  system: string,
  user: string,
  name: string,
  schema: Record<string, unknown>,
  parse: (v: unknown) => T,
): Promise<{ data: T; model: ModelId }> {
  let lastErr: unknown = null;
  for (const model of models) {
    const started = Date.now();
    let usage: Usage;
    try {
      const r = await chat(model, [{ role: "system", content: system + "\nReturn JSON." }, { role: "user", content: user }], name, schema);
      usage = r.usage;
      if (!r.content) throw new Error("empty_response");
      const data = parse(JSON.parse(r.content));
      await log(ctx, role, model, true, Date.now() - started, usage, null);
      return { data, model };
    } catch (e) {
      lastErr = e;
      const code = e instanceof GatewayError ? e.code : e instanceof Error ? e.message.slice(0, 60) : "error";
      await log(ctx, role, model, false, Date.now() - started, usage, String(code));
      if (e instanceof PaymentRequiredError) throw new AiUnavailable("Elfogyott az AI keret.", "credits");
      if (e instanceof RateLimitError) throw new AiUnavailable("Az AI most túlterhelt, később újra próbálom.", "rate_limit");
      // Model-specific refusals or a bad answer: try the next model of this role. Unknown outcomes are not replayed.
      const switchable = e instanceof PermissionDeniedError || e instanceof RequestRejectedError || !(e instanceof GatewayError);
      if (!switchable) break;
    }
  }
  throw new AiUnavailable(lastErr instanceof Error ? lastErr.message.slice(0, 200) : "AI hiba", "failed");
}

async function log(ctx: AiCtx, role: string, model: string, ok: boolean, latency: number, usage: Usage, err: string | null) {
  await ctx.db.from("core_ai_calls").insert({
    agent_id: ctx.agentId,
    task_id: ctx.taskId,
    role,
    provider: AI_PROVIDER,
    model,
    ok,
    latency_ms: latency,
    input_tokens: usage?.prompt_tokens ?? null,
    output_tokens: usage?.completion_tokens ?? null,
    error_code: err,
  });
}
