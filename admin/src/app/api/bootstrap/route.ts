import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase";

/**
 * Single consolidated Owner Admin bootstrap endpoint:
 * Replaces 5-6 parallel API requests (15+ duplicate DB queries) with 1 auth check
 * and 1 single parallel Supabase query batch.
 */
export async function GET(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  const [
    clientsRes,
    agentsRes,
    callsRes,
    payRes,
    reqRes,
    loginsRes,
    onboardingRes,
    auditRes,
  ] = await Promise.all([
    supabase.from("clients").select("*").order("created_at", { ascending: true }),
    supabase.from("agents").select("*").order("created_at", { ascending: true }),
    supabase.from("call_logs").select("client_id, billed_inr"),
    supabase.from("payments").select("*").order("created_at", { ascending: false }).limit(200),
    supabase.from("payment_requests").select("*").order("created_at", { ascending: false }).limit(100),
    supabase
      .from("client_login_accounts")
      .select("id, client_id, email, role, is_active, last_login_at, created_at"),
    supabase.from("client_onboarding_checklists").select("*"),
    supabase.from("admin_audit_logs").select("*").order("created_at", { ascending: false }).limit(80),
  ]);

  if (clientsRes.error) {
    return NextResponse.json({ error: clientsRes.error.message }, { status: 500 });
  }

  const clientRows = clientsRes.data || [];
  const agentRows = agentsRes.data || [];
  const callRows = callsRes.data || [];
  const paymentRows = payRes.error ? [] : payRes.data || [];

  const clientMap = new Map<string, string>();
  for (const c of clientRows) clientMap.set(c.id, c.name);

  const agentCountMap = new Map<string, number>();
  for (const agt of agentRows) {
    agentCountMap.set(agt.client_id, (agentCountMap.get(agt.client_id) || 0) + 1);
  }

  const usageMap = new Map<string, number>();
  let creditsUsedInr = 0;
  for (const call of callRows) {
    const val = Number(call.billed_inr || 0);
    creditsUsedInr += val;
    usageMap.set(call.client_id, Number(((usageMap.get(call.client_id) || 0) + val).toFixed(2)));
  }

  const loginsByClient = new Map<
    string,
    Array<{ id: string; email: string; role: string; isActive: boolean; lastLoginAt?: string | null }>
  >();
  if (!loginsRes.error) {
    for (const row of loginsRes.data || []) {
      const list = loginsByClient.get(row.client_id) || [];
      list.push({
        id: row.id,
        email: row.email,
        role: row.role,
        isActive: Boolean(row.is_active),
        lastLoginAt: row.last_login_at,
      });
      loginsByClient.set(row.client_id, list);
    }
  }

  const onboardingByClient = new Map<string, Record<string, unknown>>();
  if (!onboardingRes.error) {
    for (const row of onboardingRes.data || []) {
      onboardingByClient.set(row.client_id, row);
    }
  }

  const clients = clientRows.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    industry: c.industry || "General",
    primaryLanguage: c.primary_language || "te-IN",
    planTier: c.plan_tier || "growth",
    ratePerMinInr: Number(c.rate_per_min_inr ?? 5),
    walletBalanceInr: Number(c.wallet_balance_inr ?? 0),
    status: c.status || "active",
    agentCount: agentCountMap.get(c.id) || 0,
    usageInr: usageMap.get(c.id) || 0,
    sarvamWorkspaceId: c.sarvam_workspace_id || "",
    gstin: c.gstin || "",
    setupFeeInr: Number(c.setup_fee_inr ?? 20000),
    setupPaid: Boolean(c.setup_paid ?? false),
    instantWebhookKey: c.instant_webhook_key || null,
    portalLogins: loginsByClient.get(c.id) || [],
    onboarding: onboardingByClient.get(c.id) || null,
    createdAt: c.created_at,
  }));

  const agents = agentRows.map((a) => ({
    id: a.id,
    clientId: a.client_id,
    ownerClientName: clientMap.get(a.client_id) || "Unassigned",
    name: a.name,
    didNumber: a.did_number,
    sarvamAppId: a.sarvam_app_id,
    sarvamAppVersion: Number(a.sarvam_app_version ?? 1),
    sarvamDeploymentId: a.sarvam_deployment_id || null,
    direction: a.direction || "both",
    language: a.language || "te-IN",
    connectionStatus:
      a.connection_status === "Not Connected" || !a.is_active
        ? ("Not Connected" as const)
        : ("Connected" as const),
    lastSyncedAt: a.last_synced_at || null,
  }));

  const reversedIds = new Set(
    paymentRows.filter((p) => p.reverses_payment_id).map((p) => p.reverses_payment_id)
  );
  const payments = paymentRows.map((p) => ({
    id: p.id,
    clientId: p.client_id,
    clientName: clientMap.get(p.client_id) || "Unknown Client",
    amountReceivedInr: Number(p.amount_received_inr),
    baseAmountInr: Number(p.base_amount_inr),
    gstAmountInr: Number(p.gst_amount_inr),
    upiTransactionId: p.upi_transaction_id,
    entryType: p.entry_type,
    reversesPaymentId: p.reverses_payment_id || null,
    isReversed: reversedIds.has(p.id),
    notes: p.notes || null,
    addedByEmail: p.added_by_email,
    createdAt: p.created_at,
  }));

  const requests = reqRes.error
    ? []
    : (reqRes.data || []).map((r) => ({
        id: r.id,
        clientId: r.client_id,
        clientName: clientMap.get(r.client_id) || "Unknown Client",
        creditsRequestedInr: Number(r.credits_requested_inr),
        gstAmountInr: Number(r.gst_amount_inr),
        totalPaidInr: Number(r.total_paid_inr),
        upiTransactionId: r.upi_transaction_id,
        status: r.status,
        createdAt: r.created_at,
      }));

  const overview = {
    totalClients: clientRows.length,
    activeClients: clientRows.filter((c) => c.status === "active").length,
    totalAgents: agentRows.length,
    connectedAgents: agentRows.filter((a) => a.is_active).length,
    totalCreditsSoldBaseInr: Number(
      paymentRows.reduce((acc, p) => acc + Number(p.base_amount_inr || 0), 0).toFixed(2)
    ),
    totalGrossReceivedInr: Number(
      paymentRows.reduce((acc, p) => acc + Number(p.amount_received_inr || 0), 0).toFixed(2)
    ),
    totalGstCollectedInr: Number(
      paymentRows.reduce((acc, p) => acc + Number(p.gst_amount_inr || 0), 0).toFixed(2)
    ),
    creditsUsedInr: Number(creditsUsedInr.toFixed(2)),
    totalWalletBalanceInr: Number(
      clientRows.reduce((acc, c) => acc + Number(c.wallet_balance_inr || 0), 0).toFixed(2)
    ),
  };

  const migrationWarning =
    payRes.error && /payments|schema cache|does not exist/i.test(payRes.error.message)
      ? payRes.error.message
      : (loginsRes.error &&
          /client_login_accounts|schema cache|does not exist/i.test(loginsRes.error.message)) ||
        (onboardingRes.error &&
          /client_onboarding_checklists|schema cache|does not exist/i.test(
            onboardingRes.error.message
          ))
      ? "Apply V2/client/supabase/multi_tenant_agency_migration.sql in Supabase SQL Editor to enable all multi-tenant tables."
      : null;

  return NextResponse.json({
    admin: {
      id: session.admin.id,
      email: session.admin.email,
      name: session.admin.name,
    },
    overview,
    clients,
    agents,
    payments,
    requests,
    logs: auditRes.error ? [] : auditRes.data || [],
    migrationWarning,
  });
}
