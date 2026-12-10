-- ============================================================================
-- AISORIGIN Multi-Tenant Agency OS Migration (Supabase SQL Editor)
-- Safe, idempotent migration:
--   1. Per-client isolated portal logins (client_login_accounts)
--   2. Client GSTIN, setup fee tracking & Instant Lead Webhook API keys
--   3. Service 1 (<5s) Instant Lead Calling audit log (instant_lead_events)
--   4. Standardized 8-Doc Client Onboarding SOP tracker (client_onboarding_checklists)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Extend clients for SaaS multi-tenancy, GSTIN & Instant Lead Calling
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS gstin TEXT,
  ADD COLUMN IF NOT EXISTS billing_email TEXT,
  ADD COLUMN IF NOT EXISTS contact_phone TEXT,
  ADD COLUMN IF NOT EXISTS setup_fee_inr NUMERIC(10, 2) NOT NULL DEFAULT 20000.00,
  ADD COLUMN IF NOT EXISTS setup_paid BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS instant_webhook_key TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'clients_instant_webhook_key_key'
  ) THEN
    ALTER TABLE public.clients ADD CONSTRAINT clients_instant_webhook_key_key UNIQUE (instant_webhook_key);
  END IF;
END $$;

-- Generate unique webhook keys for existing clients that do not have one yet
UPDATE public.clients
SET instant_webhook_key = 'ais_live_' || encode(gen_random_bytes(16), 'hex')
WHERE instant_webhook_key IS NULL;

-- 2. Per-Client Portal Login Accounts (Each new client gets a fresh 0-data workspace)
CREATE TABLE IF NOT EXISTS public.client_login_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'client_admin' CHECK (role IN ('client_admin', 'client_viewer')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_login_accounts_client ON public.client_login_accounts(client_id);
CREATE INDEX IF NOT EXISTS idx_client_login_accounts_email ON public.client_login_accounts(email);

-- 3. Service 1: Instant Lead Calling Event Log (<5s speed-to-lead webhooks)
CREATE TABLE IF NOT EXISTS public.instant_lead_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  agent_id UUID REFERENCES public.agents(id) ON DELETE SET NULL,
  lead_name TEXT NOT NULL DEFAULT 'Lead',
  phone_e164 TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'webhook',
  custom_context_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'blocked_dnd', 'blocked_balance', 'blocked_trai', 'blocked_agent', 'failed')),
  attempt_id TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_instant_leads_client_created
  ON public.instant_lead_events(client_id, created_at DESC);

-- 4. Standardized 8-Document Client Onboarding SOP Tracker (Day 0 -> Handover)
CREATE TABLE IF NOT EXISTS public.client_onboarding_checklists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL UNIQUE REFERENCES public.clients(id) ON DELETE CASCADE,
  doc01_proposal_sent BOOLEAN NOT NULL DEFAULT FALSE,
  doc02_msa_signed BOOLEAN NOT NULL DEFAULT FALSE,
  doc03_setup_invoice_paid BOOLEAN NOT NULL DEFAULT FALSE,
  doc04_welcome_sent BOOLEAN NOT NULL DEFAULT FALSE,
  doc05_voice_brain_received BOOLEAN NOT NULL DEFAULT FALSE,
  doc06_dlt_kyc_verified BOOLEAN NOT NULL DEFAULT FALSE,
  doc07_uat_signed BOOLEAN NOT NULL DEFAULT FALSE,
  doc08_handover_done BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed onboarding checklist rows for any existing clients
INSERT INTO public.client_onboarding_checklists (client_id)
SELECT id FROM public.clients
ON CONFLICT (client_id) DO NOTHING;

-- 5. Enable Row-Level Security (backend uses service role; blocks anonymous anon-key access)
ALTER TABLE public.client_login_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instant_lead_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_onboarding_checklists ENABLE ROW LEVEL SECURITY;
