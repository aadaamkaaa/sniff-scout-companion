-- TERRIER CORE: agents, tasks, agent messages, AI call log, knowledge, synced events.
-- All tables are server-only: the desktop agents talk to CORE through authenticated API routes.

CREATE TABLE public.core_agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  install_id text NOT NULL UNIQUE,
  name text NOT NULL DEFAULT 'Terrier',
  hostname text,
  platform text,
  app_version text,
  kind text NOT NULL DEFAULT 'desktop',
  token_hash text NOT NULL UNIQUE,
  breed text NOT NULL DEFAULT 'terrier',
  mode text,
  last_seen_at timestamptz,
  last_summary jsonb,
  revoked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.core_agents TO service_role;
ALTER TABLE public.core_agents ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.core_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid NOT NULL REFERENCES public.core_agents(id) ON DELETE CASCADE,
  client_id text,
  parent_id uuid REFERENCES public.core_tasks(id) ON DELETE SET NULL,
  source text NOT NULL,            -- owner | instinct | core | agent
  kind text NOT NULL,              -- notebook | diagnose | daily_review | followup | dev_request
  title text NOT NULL,
  input text,
  context jsonb,
  severity smallint NOT NULL DEFAULT 1,
  urgency smallint NOT NULL DEFAULT 1,
  risk text NOT NULL DEFAULT 'low',
  priority numeric NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'queued', -- queued | running | done | failed | needs_approval | waiting_developer | cancelled
  assigned_role text,
  attempts smallint NOT NULL DEFAULT 0,
  lease_until timestamptz,
  result jsonb,
  reply text,
  verification jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  UNIQUE (agent_id, client_id)
);
CREATE INDEX core_tasks_agent_status_idx ON public.core_tasks (agent_id, status, created_at DESC);
GRANT ALL ON public.core_tasks TO service_role;
ALTER TABLE public.core_tasks ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.core_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.core_tasks(id) ON DELETE CASCADE,
  from_role text NOT NULL,
  to_role text NOT NULL,
  kind text NOT NULL,              -- assign | report | verify | propose
  content jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX core_messages_task_idx ON public.core_messages (task_id, created_at);
GRANT ALL ON public.core_messages TO service_role;
ALTER TABLE public.core_messages ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.core_ai_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid REFERENCES public.core_agents(id) ON DELETE CASCADE,
  task_id uuid REFERENCES public.core_tasks(id) ON DELETE SET NULL,
  role text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  ok boolean NOT NULL,
  latency_ms integer,
  input_tokens integer,
  output_tokens integer,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX core_ai_calls_agent_day_idx ON public.core_ai_calls (agent_id, created_at DESC);
GRANT ALL ON public.core_ai_calls TO service_role;
ALTER TABLE public.core_ai_calls ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.core_knowledge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid REFERENCES public.core_agents(id) ON DELETE CASCADE,
  statement text NOT NULL,
  status text NOT NULL DEFAULT 'hypothesis', -- hypothesis | investigating | confirmed | proven
  confidence numeric NOT NULL DEFAULT 0.3,
  evidence jsonb,
  scope text,
  source_task_id uuid REFERENCES public.core_tasks(id) ON DELETE SET NULL,
  review_after timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX core_knowledge_agent_idx ON public.core_knowledge (agent_id, updated_at DESC);
GRANT ALL ON public.core_knowledge TO service_role;
ALTER TABLE public.core_knowledge ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.core_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid NOT NULL REFERENCES public.core_agents(id) ON DELETE CASCADE,
  client_event_id text NOT NULL,
  type text NOT NULL,
  t timestamptz NOT NULL,
  data jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, client_event_id)
);
CREATE INDEX core_events_agent_t_idx ON public.core_events (agent_id, t DESC);
GRANT ALL ON public.core_events TO service_role;
ALTER TABLE public.core_events ENABLE ROW LEVEL SECURITY;

-- Lease-based claim: picks the most important queued task (priority + aging so nothing waits forever),
-- or a running task whose lease expired (the previous worker is gone), and leases it.
CREATE OR REPLACE FUNCTION public.core_claim_task(p_agent uuid, p_task uuid DEFAULT NULL, p_lease_seconds integer DEFAULT 180)
RETURNS SETOF public.core_tasks
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT t.id INTO v_id
  FROM public.core_tasks t
  WHERE t.agent_id = p_agent
    AND (p_task IS NULL OR t.id = p_task)
    AND t.attempts < 3
    AND (t.status = 'queued' OR (t.status = 'running' AND t.lease_until < now()))
  ORDER BY t.priority + LEAST(EXTRACT(EPOCH FROM (now() - t.created_at)) / 3600.0, 24) * 0.5 DESC, t.created_at
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF v_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.core_tasks
  SET status = 'running',
      attempts = attempts + 1,
      started_at = COALESCE(started_at, now()),
      lease_until = now() + make_interval(secs => p_lease_seconds)
  WHERE id = v_id
  RETURNING *;
END;
$$;
REVOKE ALL ON FUNCTION public.core_claim_task(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.core_claim_task(uuid, uuid, integer) TO service_role;
