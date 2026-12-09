-- ============================================================================
-- AISORIGIN — Multi-Tenant AI Voice Agency Schema (Supabase PostgreSQL)
-- Supports: Single Outbound, Bulk Campaigns, Inbound Calls, 60s Pulse Billing,
-- TRAI DND Opt-Out Tracking, and Strict Row-Level Security (RLS)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Clients (Each agency customer gets an isolated tenant + Sarvam workspace)
CREATE TABLE IF NOT EXISTS public.clients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  industry TEXT NOT NULL DEFAULT 'General',
  primary_language TEXT NOT NULL DEFAULT 'te-IN',
  plan_tier TEXT NOT NULL DEFAULT 'growth',
  rate_per_min_inr NUMERIC(10, 2) NOT NULL DEFAULT 5.00,
  estimated_cogs_per_min_inr NUMERIC(10, 2) NOT NULL DEFAULT 3.90,
  monthly_retainer_inr NUMERIC(10, 2) NOT NULL DEFAULT 4999.00,
  wallet_balance_inr NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  low_balance_threshold_inr NUMERIC(10, 2) NOT NULL DEFAULT 500.00,
  -- Sarvam Samvaad Workspace Mapping (1 workspace per client; up to 100/org)
  sarvam_org_id TEXT,
  sarvam_workspace_id TEXT,
  sarvam_api_key_enc TEXT,
  sarvam_webhook_secret_enc TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Client Users (Maps Supabase Auth users to specific client workspaces)
CREATE TABLE IF NOT EXISTS public.client_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'client_admin' CHECK (role IN ('super_admin', 'client_admin', 'client_viewer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, client_id)
);

-- 3. Agents (Sarvam Samvaad deployments per client)
CREATE TABLE IF NOT EXISTS public.agents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'te-IN',
  sarvam_app_id TEXT NOT NULL,
  sarvam_app_version INTEGER NOT NULL DEFAULT 1,
  sarvam_connection_id TEXT,
  did_number TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'both' CHECK (direction IN ('inbound', 'outbound', 'both')),
  system_prompt_summary TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Campaigns (Bulk CSV outbound calling jobs)
CREATE TABLE IF NOT EXISTS public.campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES public.agents(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  sarvam_campaign_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'running', 'paused', 'completed', 'cancelled')),
  window_start_ist TEXT NOT NULL DEFAULT '09:00',
  window_end_ist TEXT NOT NULL DEFAULT '19:00',
  total_leads INTEGER NOT NULL DEFAULT 0,
  dnd_skipped_leads INTEGER NOT NULL DEFAULT 0,
  completed_leads INTEGER NOT NULL DEFAULT 0,
  connected_leads INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Campaign Leads
CREATE TABLE IF NOT EXISTS public.campaign_leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  lead_name TEXT,
  phone_e164 TEXT NOT NULL,
  variables_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  dnd_checked BOOLEAN NOT NULL DEFAULT FALSE,
  attempt_id TEXT,
  call_status TEXT NOT NULL DEFAULT 'pending' CHECK (call_status IN ('pending', 'queued', 'connected', 'failed', 'dnd_blocked', 'no_answer')),
  retry_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. DND / Opt-Out Registry (Per-client TRAI opt-out protection)
CREATE TABLE IF NOT EXISTS public.dnd_opt_outs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  phone_e164 TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'user_requested',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, phone_e164)
);

-- 7. Call Logs (Inbound + Single Outbound + Campaign Calls)
CREATE TABLE IF NOT EXISTS public.call_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  agent_id UUID REFERENCES public.agents(id) ON DELETE SET NULL,
  campaign_id UUID REFERENCES public.campaigns(id) ON DELETE SET NULL,
  sarvam_attempt_id TEXT UNIQUE,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  call_mode TEXT NOT NULL DEFAULT 'single' CHECK (call_mode IN ('single', 'campaign', 'inbound')),
  from_number TEXT NOT NULL,
  to_number TEXT NOT NULL,
  lead_name TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'ringing', 'in_progress', 'completed', 'no_answer', 'failed', 'busy')),
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  billed_minutes INTEGER NOT NULL DEFAULT 0,
  cogs_inr NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  billed_inr NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  disposition TEXT DEFAULT 'unknown' CHECK (disposition IN ('interested', 'callback', 'not_interested', 'voicemail', 'dnd_opt_out', 'unknown')),
  summary TEXT,
  transcript_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  recording_url TEXT,
  raw_webhook_payload JSONB,
  started_at TIMESTAMPTZ DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Wallet Transactions (Immutable credit/debit ledger)
CREATE TABLE IF NOT EXISTS public.wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('credit_topup', 'call_debit', 'retainer_fee', 'manual_adjustment')),
  amount_inr NUMERIC(12, 2) NOT NULL,
  description TEXT NOT NULL,
  reference_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Helpful Indexes
CREATE INDEX IF NOT EXISTS idx_call_logs_client_created ON public.call_logs(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_campaigns_client ON public.campaigns(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_campaign_leads_status ON public.campaign_leads(campaign_id, call_status);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_client ON public.wallet_transactions(client_id, created_at DESC);

-- ============================================================================
-- Row-Level Security (RLS) Helpers & Policies
-- ============================================================================
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dnd_opt_outs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.client_users
    WHERE user_id = auth.uid() AND role = 'super_admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.user_has_client_access(target_client_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_super_admin() OR EXISTS (
    SELECT 1 FROM public.client_users
    WHERE user_id = auth.uid() AND client_id = target_client_id
  );
$$;

DROP POLICY IF EXISTS "clients_select" ON public.clients;
CREATE POLICY "clients_select" ON public.clients
  FOR SELECT USING (public.user_has_client_access(id));

DROP POLICY IF EXISTS "clients_super_admin_all" ON public.clients;
CREATE POLICY "clients_super_admin_all" ON public.clients
  FOR ALL USING (public.is_super_admin());

DROP POLICY IF EXISTS "client_users_select_own" ON public.client_users;
CREATE POLICY "client_users_select_own" ON public.client_users
  FOR SELECT USING (user_id = auth.uid() OR public.is_super_admin());

DROP POLICY IF EXISTS "client_users_super_admin_all" ON public.client_users;
CREATE POLICY "client_users_super_admin_all" ON public.client_users
  FOR ALL USING (public.is_super_admin());

DROP POLICY IF EXISTS "agents_tenant" ON public.agents;
CREATE POLICY "agents_tenant" ON public.agents
  FOR ALL USING (public.user_has_client_access(client_id));

DROP POLICY IF EXISTS "campaigns_tenant" ON public.campaigns;
CREATE POLICY "campaigns_tenant" ON public.campaigns
  FOR ALL USING (public.user_has_client_access(client_id));

DROP POLICY IF EXISTS "campaign_leads_tenant" ON public.campaign_leads;
CREATE POLICY "campaign_leads_tenant" ON public.campaign_leads
  FOR ALL USING (public.user_has_client_access(client_id));

DROP POLICY IF EXISTS "dnd_tenant" ON public.dnd_opt_outs;
CREATE POLICY "dnd_tenant" ON public.dnd_opt_outs
  FOR ALL USING (public.user_has_client_access(client_id));

DROP POLICY IF EXISTS "call_logs_tenant" ON public.call_logs;
CREATE POLICY "call_logs_tenant" ON public.call_logs
  FOR SELECT USING (public.user_has_client_access(client_id));

DROP POLICY IF EXISTS "wallet_tx_tenant" ON public.wallet_transactions;
CREATE POLICY "wallet_tx_tenant" ON public.wallet_transactions
  FOR SELECT USING (public.user_has_client_access(client_id));

-- ============================================================================
-- Atomic 60-Second Pulse Billing & Idempotent Webhook Processor
-- ============================================================================
CREATE OR REPLACE FUNCTION public.process_sarvam_webhook(
  p_client_id UUID,
  p_agent_id UUID,
  p_campaign_id UUID,
  p_attempt_id TEXT,
  p_direction TEXT,
  p_call_mode TEXT,
  p_from_number TEXT,
  p_to_number TEXT,
  p_lead_name TEXT,
  p_status TEXT,
  p_duration_seconds INTEGER,
  p_disposition TEXT,
  p_summary TEXT,
  p_transcript_json JSONB,
  p_recording_url TEXT,
  p_raw_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_client RECORD;
  v_existing_status TEXT;
  v_billed_minutes INTEGER;
  v_billed_inr NUMERIC(10, 2);
  v_cogs_inr NUMERIC(10, 2);
  v_call_id UUID;
BEGIN
  SELECT * INTO v_client FROM public.clients WHERE id = p_client_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client not found: %', p_client_id;
  END IF;

  -- Check if call already finalized to enforce idempotency
  SELECT status INTO v_existing_status
  FROM public.call_logs
  WHERE sarvam_attempt_id = p_attempt_id;

  IF v_existing_status IN ('completed', 'no_answer', 'failed', 'busy') THEN
    RETURN jsonb_build_object('status', 'already_processed', 'attempt_id', p_attempt_id);
  END IF;

  -- Samvaad 60-second pulse rounding
  IF p_status = 'completed' AND COALESCE(p_duration_seconds, 0) > 0 THEN
    v_billed_minutes := CEIL(p_duration_seconds::NUMERIC / 60.0)::INTEGER;
  ELSE
    v_billed_minutes := 0;
  END IF;

  v_billed_inr := ROUND(v_billed_minutes * v_client.rate_per_min_inr, 2);
  v_cogs_inr := ROUND(v_billed_minutes * v_client.estimated_cogs_per_min_inr, 2);

  INSERT INTO public.call_logs (
    client_id, agent_id, campaign_id, sarvam_attempt_id,
    direction, call_mode, from_number, to_number, lead_name,
    status, duration_seconds, billed_minutes, cogs_inr, billed_inr,
    disposition, summary, transcript_json, recording_url, raw_webhook_payload,
    ended_at
  ) VALUES (
    p_client_id, p_agent_id, p_campaign_id, p_attempt_id,
    p_direction, p_call_mode, p_from_number, p_to_number, p_lead_name,
    p_status, COALESCE(p_duration_seconds, 0), v_billed_minutes, v_cogs_inr, v_billed_inr,
    COALESCE(p_disposition, 'unknown'), p_summary, COALESCE(p_transcript_json, '[]'::jsonb),
    p_recording_url, p_raw_payload, NOW()
  )
  ON CONFLICT (sarvam_attempt_id) DO UPDATE SET
    status = EXCLUDED.status,
    duration_seconds = EXCLUDED.duration_seconds,
    billed_minutes = EXCLUDED.billed_minutes,
    cogs_inr = EXCLUDED.cogs_inr,
    billed_inr = EXCLUDED.billed_inr,
    disposition = EXCLUDED.disposition,
    summary = EXCLUDED.summary,
    transcript_json = EXCLUDED.transcript_json,
    recording_url = EXCLUDED.recording_url,
    raw_webhook_payload = EXCLUDED.raw_webhook_payload,
    ended_at = NOW()
  RETURNING id INTO v_call_id;

  -- Deduct client wallet atomically if minutes were billed
  IF v_billed_inr > 0 THEN
    UPDATE public.clients
    SET wallet_balance_inr = wallet_balance_inr - v_billed_inr,
        updated_at = NOW()
    WHERE id = p_client_id;

    INSERT INTO public.wallet_transactions (client_id, type, amount_inr, description, reference_id)
    VALUES (
      p_client_id,
      'call_debit',
      -v_billed_inr,
      format('%s call (%s min @ Rs %s/min)', INITCAP(p_direction), v_billed_minutes, v_client.rate_per_min_inr),
      p_attempt_id
    );
  END IF;

  -- Update campaign progress & matching lead status if attached
  IF p_campaign_id IS NOT NULL THEN
    UPDATE public.campaign_leads
    SET call_status = CASE
          WHEN p_disposition = 'dnd_opt_out' THEN 'dnd_blocked'
          WHEN p_status = 'completed' THEN 'connected'
          WHEN p_status IN ('no_answer', 'busy') THEN 'no_answer'
          ELSE 'failed'
        END
    WHERE campaign_id = p_campaign_id
      AND (attempt_id = p_attempt_id OR phone_e164 = p_to_number);

    UPDATE public.campaigns
    SET completed_leads = completed_leads + 1,
        connected_leads = connected_leads + CASE WHEN p_status = 'completed' THEN 1 ELSE 0 END,
        updated_at = NOW()
    WHERE id = p_campaign_id;
  END IF;

  -- Auto-register DND opt-out if AI tagged disposition as dnd_opt_out
  IF p_disposition = 'dnd_opt_out' THEN
    INSERT INTO public.dnd_opt_outs (client_id, phone_e164, reason)
    VALUES (p_client_id, p_to_number, 'ai_detected_opt_out')
    ON CONFLICT (client_id, phone_e164) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'status', 'processed',
    'call_id', v_call_id,
    'billed_minutes', v_billed_minutes,
    'billed_inr', v_billed_inr
  );
END;
$$;

-- Verify created tables in SQL Editor output
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_type = 'BASE TABLE'
ORDER BY table_name;
