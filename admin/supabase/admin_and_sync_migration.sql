-- ============================================================
-- AISORIGIN Migration: Two-Way Sarvam Sync, Retries, UPI GST & Owner Admin
-- Run this in Supabase Dashboard -> SQL Editor
-- ============================================================

-- 1. Extend agents for Sarvam two-way sync
ALTER TABLE agents
  ADD COLUMN IF NOT EXISTS sarvam_deployment_id TEXT,
  ADD COLUMN IF NOT EXISTS connection_status TEXT NOT NULL DEFAULT 'Connected'
    CHECK (connection_status IN ('Connected', 'Not Connected')),
  ADD COLUMN IF NOT EXISTS inbound_schedule_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ;

-- 2. Extend campaigns for client-configurable retries
ALTER TABLE campaigns
  ADD COLUMN IF NOT EXISTS max_retries INTEGER NOT NULL DEFAULT 2
    CHECK (max_retries >= 0 AND max_retries <= 5);

-- 3. Dedicated Owner Admin tables (isolated from client_users)
CREATE TABLE IF NOT EXISTS admin_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT 'Owner',
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  ip_address TEXT,
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_token ON admin_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions(expires_at);

CREATE TABLE IF NOT EXISTS admin_login_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  ip_address TEXT NOT NULL,
  succeeded BOOLEAN NOT NULL DEFAULT FALSE,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_login_attempts_ip ON admin_login_attempts(ip_address, attempted_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_login_attempts_email ON admin_login_attempts(email, attempted_at DESC);

-- 4. Immutable UPI Payments & 18% GST Ledger (read-only: no UPDATE / DELETE)
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  amount_received_inr NUMERIC(12,2) NOT NULL,
  base_amount_inr NUMERIC(12,2) NOT NULL,
  gst_amount_inr NUMERIC(12,2) NOT NULL,
  upi_transaction_id TEXT NOT NULL UNIQUE,
  entry_type TEXT NOT NULL DEFAULT 'credit' CHECK (entry_type IN ('credit', 'reversal')),
  reverses_payment_id UUID REFERENCES payments(id),
  notes TEXT,
  added_by_admin_id UUID REFERENCES admin_users(id),
  added_by_email TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_client_date ON payments(client_id, created_at DESC);

-- 4b. Client UPI Payment Submissions (Client submits UTR on :3000 -> Owner reviews on :3001)
CREATE TABLE IF NOT EXISTS payment_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  credits_requested_inr NUMERIC(12,2) NOT NULL CHECK (credits_requested_inr > 0),
  gst_amount_inr NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_paid_inr NUMERIC(12,2) NOT NULL DEFAULT 0,
  upi_transaction_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  approved_by_email TEXT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_requests_status ON payment_requests(status, created_at DESC);

-- 5. Immutable Admin Audit Log
CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID REFERENCES admin_users(id),
  admin_email TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created ON admin_audit_logs(created_at DESC);

-- Append-only enforcement triggers (no UPDATE or DELETE on payments or admin_audit_logs)
CREATE OR REPLACE FUNCTION prevent_append_only_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only. Use a reversing entry instead of editing or deleting.', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_payments_no_mutation ON payments;
CREATE TRIGGER trg_payments_no_mutation
  BEFORE UPDATE OR DELETE ON payments
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_no_mutation ON admin_audit_logs;
CREATE TRIGGER trg_audit_logs_no_mutation
  BEFORE UPDATE OR DELETE ON admin_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();

-- 6. Atomic DB Transaction RPC: Add UPI Credit (Base = Amount / 1.18, GST = Amount - Base)
CREATE OR REPLACE FUNCTION admin_add_upi_payment(
  p_client_id UUID,
  p_amount_received_inr NUMERIC,
  p_upi_transaction_id TEXT,
  p_added_by_admin_id UUID,
  p_added_by_email TEXT,
  p_notes TEXT DEFAULT NULL,
  p_ip_address TEXT DEFAULT 'unknown'
)
RETURNS TABLE (
  payment_id UUID,
  client_id UUID,
  amount_received_inr NUMERIC,
  base_amount_inr NUMERIC,
  gst_amount_inr NUMERIC,
  new_wallet_balance_inr NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_clean_utr TEXT;
  v_base NUMERIC(12,2);
  v_gst NUMERIC(12,2);
  v_balance NUMERIC(12,2);
  v_payment_id UUID;
  v_client_name TEXT;
BEGIN
  v_clean_utr := TRIM(COALESCE(p_upi_transaction_id, ''));
  IF p_amount_received_inr IS NULL OR p_amount_received_inr <= 0 THEN
    RAISE EXCEPTION 'Amount received must be greater than 0';
  END IF;
  IF LENGTH(v_clean_utr) < 4 THEN
    RAISE EXCEPTION 'Valid UPI Transaction ID is required';
  END IF;

  -- Lock target client row inside transaction
  SELECT name INTO v_client_name
  FROM clients
  WHERE id = p_client_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client not found: %', p_client_id;
  END IF;

  -- Fixed 18% GST formula: credits added strictly on BASE amount
  v_base := ROUND(p_amount_received_inr / 1.18, 2);
  v_gst := ROUND(p_amount_received_inr - v_base, 2);

  INSERT INTO payments (
    client_id,
    amount_received_inr,
    base_amount_inr,
    gst_amount_inr,
    upi_transaction_id,
    entry_type,
    notes,
    added_by_admin_id,
    added_by_email
  ) VALUES (
    p_client_id,
    ROUND(p_amount_received_inr, 2),
    v_base,
    v_gst,
    v_clean_utr,
    'credit',
    p_notes,
    p_added_by_admin_id,
    p_added_by_email
  )
  RETURNING id INTO v_payment_id;

  UPDATE clients
  SET wallet_balance_inr = wallet_balance_inr + v_base,
      updated_at = NOW()
  WHERE id = p_client_id
  RETURNING wallet_balance_inr INTO v_balance;

  INSERT INTO wallet_transactions (
    client_id,
    type,
    amount_inr,
    description,
    reference_id
  ) VALUES (
    p_client_id,
    'credit_topup',
    v_base,
    'UPI Credit (UTR: ' || v_clean_utr || ' | Gross ₹' || ROUND(p_amount_received_inr, 2) || ' incl. 18% GST ₹' || v_gst || ')',
    v_clean_utr
  );

  INSERT INTO admin_audit_logs (
    admin_user_id,
    admin_email,
    action,
    resource_type,
    resource_id,
    details_json,
    ip_address
  ) VALUES (
    p_added_by_admin_id,
    p_added_by_email,
    'ADD_UPI_CREDITS',
    'payment',
    v_payment_id::TEXT,
    jsonb_build_object(
      'client_id', p_client_id,
      'client_name', v_client_name,
      'upi_transaction_id', v_clean_utr,
      'amount_received_inr', ROUND(p_amount_received_inr, 2),
      'base_amount_inr', v_base,
      'gst_amount_inr', v_gst,
      'new_wallet_balance_inr', v_balance
    ),
    p_ip_address
  );

  RETURN QUERY
  SELECT
    v_payment_id,
    p_client_id,
    ROUND(p_amount_received_inr, 2),
    v_base,
    v_gst,
    v_balance;
END;
$$;

-- 7. Atomic DB Transaction RPC: Reverse a UPI Payment Entry
CREATE OR REPLACE FUNCTION admin_reverse_upi_payment(
  p_payment_id UUID,
  p_reason TEXT,
  p_added_by_admin_id UUID,
  p_added_by_email TEXT,
  p_ip_address TEXT DEFAULT 'unknown'
)
RETURNS TABLE (
  reversal_payment_id UUID,
  client_id UUID,
  reversed_base_inr NUMERIC,
  new_wallet_balance_inr NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_orig payments%ROWTYPE;
  v_reversal_id UUID;
  v_balance NUMERIC(12,2);
  v_rev_utr TEXT;
BEGIN
  SELECT * INTO v_orig FROM payments WHERE id = p_payment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Original payment not found';
  END IF;
  IF v_orig.entry_type <> 'credit' THEN
    RAISE EXCEPTION 'Only original credit entries can be reversed';
  END IF;
  IF EXISTS (SELECT 1 FROM payments WHERE reverses_payment_id = p_payment_id) THEN
    RAISE EXCEPTION 'This payment has already been reversed';
  END IF;

  PERFORM 1 FROM clients WHERE id = v_orig.client_id FOR UPDATE;

  v_rev_utr := 'REV-' || v_orig.upi_transaction_id;

  INSERT INTO payments (
    client_id,
    amount_received_inr,
    base_amount_inr,
    gst_amount_inr,
    upi_transaction_id,
    entry_type,
    reverses_payment_id,
    notes,
    added_by_admin_id,
    added_by_email
  ) VALUES (
    v_orig.client_id,
    -v_orig.amount_received_inr,
    -v_orig.base_amount_inr,
    -v_orig.gst_amount_inr,
    v_rev_utr,
    'reversal',
    v_orig.id,
    COALESCE(NULLIF(TRIM(p_reason), ''), 'Manual reversal of UTR ' || v_orig.upi_transaction_id),
    p_added_by_admin_id,
    p_added_by_email
  )
  RETURNING id INTO v_reversal_id;

  UPDATE clients
  SET wallet_balance_inr = wallet_balance_inr - v_orig.base_amount_inr,
      updated_at = NOW()
  WHERE id = v_orig.client_id
  RETURNING wallet_balance_inr INTO v_balance;

  INSERT INTO wallet_transactions (
    client_id,
    type,
    amount_inr,
    description,
    reference_id
  ) VALUES (
    v_orig.client_id,
    'manual_adjustment',
    -v_orig.base_amount_inr,
    'Reversal of UTR ' || v_orig.upi_transaction_id || COALESCE(' (' || NULLIF(TRIM(p_reason), '') || ')', ''),
    v_rev_utr
  );

  INSERT INTO admin_audit_logs (
    admin_user_id,
    admin_email,
    action,
    resource_type,
    resource_id,
    details_json,
    ip_address
  ) VALUES (
    p_added_by_admin_id,
    p_added_by_email,
    'REVERSE_UPI_CREDITS',
    'payment',
    v_reversal_id::TEXT,
    jsonb_build_object(
      'reversed_payment_id', v_orig.id,
      'original_utr', v_orig.upi_transaction_id,
      'reversed_base_inr', v_orig.base_amount_inr,
      'reason', p_reason,
      'new_wallet_balance_inr', v_balance
    ),
    p_ip_address
  );

  RETURN QUERY
  SELECT
    v_reversal_id,
    v_orig.client_id,
    v_orig.base_amount_inr,
    v_balance;
END;
$$;

-- 8. Row Level Security for new tables
-- Direct Credits Issuance RPC (Admin types exact credits -> adds credits atomically + marks UTR request approved)
CREATE OR REPLACE FUNCTION admin_issue_credits_by_utr(
  p_client_id UUID,
  p_credits_inr NUMERIC,
  p_upi_transaction_id TEXT,
  p_added_by_admin_id UUID,
  p_added_by_email TEXT,
  p_request_id UUID DEFAULT NULL,
  p_ip_address TEXT DEFAULT 'unknown'
)
RETURNS TABLE (
  payment_id UUID,
  client_id UUID,
  credits_added_inr NUMERIC,
  new_wallet_balance_inr NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_clean_utr TEXT;
  v_credits NUMERIC(12,2);
  v_gst NUMERIC(12,2);
  v_gross NUMERIC(12,2);
  v_balance NUMERIC(12,2);
  v_payment_id UUID;
  v_client_name TEXT;
BEGIN
  v_clean_utr := TRIM(COALESCE(p_upi_transaction_id, ''));
  IF p_credits_inr IS NULL OR p_credits_inr <= 0 THEN
    RAISE EXCEPTION 'Credits must be greater than 0';
  END IF;
  IF LENGTH(v_clean_utr) < 4 THEN
    RAISE EXCEPTION 'Valid UTR number is required';
  END IF;

  SELECT name INTO v_client_name FROM clients WHERE id = p_client_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client not found: %', p_client_id;
  END IF;

  v_credits := ROUND(p_credits_inr, 2);
  v_gst := ROUND(v_credits * 0.18, 2);
  v_gross := ROUND(v_credits + v_gst, 2);

  INSERT INTO payments (
    client_id,
    amount_received_inr,
    base_amount_inr,
    gst_amount_inr,
    upi_transaction_id,
    entry_type,
    added_by_admin_id,
    added_by_email
  ) VALUES (
    p_client_id,
    v_gross,
    v_credits,
    v_gst,
    v_clean_utr,
    'credit',
    p_added_by_admin_id,
    p_added_by_email
  )
  RETURNING id INTO v_payment_id;

  UPDATE clients
  SET wallet_balance_inr = wallet_balance_inr + v_credits,
      updated_at = NOW()
  WHERE id = p_client_id
  RETURNING wallet_balance_inr INTO v_balance;

  IF p_request_id IS NOT NULL THEN
    UPDATE payment_requests
    SET status = 'approved',
        approved_by_email = p_added_by_email,
        approved_at = NOW()
    WHERE id = p_request_id;
  ELSE
    UPDATE payment_requests
    SET status = 'approved',
        approved_by_email = p_added_by_email,
        approved_at = NOW()
    WHERE upi_transaction_id = v_clean_utr;
  END IF;

  INSERT INTO wallet_transactions (
    client_id,
    type,
    amount_inr,
    description,
    reference_id
  ) VALUES (
    p_client_id,
    'credit_topup',
    v_credits,
    'Wallet Credits Added (UTR: ' || v_clean_utr || ')',
    v_clean_utr
  );

  INSERT INTO admin_audit_logs (
    admin_user_id,
    admin_email,
    action,
    resource_type,
    resource_id,
    details_json,
    ip_address
  ) VALUES (
    p_added_by_admin_id,
    p_added_by_email,
    'ADD_UPI_CREDITS',
    'payment',
    v_payment_id::TEXT,
    jsonb_build_object(
      'client_id', p_client_id,
      'client_name', v_client_name,
      'upi_transaction_id', v_clean_utr,
      'credits_added_inr', v_credits,
      'new_wallet_balance_inr', v_balance
    ),
    p_ip_address
  );

  RETURN QUERY SELECT v_payment_id, p_client_id, v_credits, v_balance;
END;
$$;

ALTER TABLE payment_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payment_requests_client_read ON payment_requests;
CREATE POLICY payment_requests_client_read ON payment_requests
  FOR SELECT
  USING (user_has_client_access(client_id));

ALTER TABLE admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payments_client_read ON payments;
CREATE POLICY payments_client_read ON payments
  FOR SELECT
  USING (user_has_client_access(client_id));
