import { NextRequest, NextResponse } from "next/server";
import { requireClientSession, resolveAuthorizedClientId } from "@/lib/client-auth";
import { getDemoDb } from "@/lib/demo-store";
import {
  mapAgentRow,
  mapCallLogRow,
  mapCampaignRow,
  mapClientRow,
  mapPaymentRow,
  mapTransactionRow,
} from "@/lib/mappers";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Client-scoped workspace loader for Client Portal.
 * Strict tenant isolation:
 * - Client accounts (`isMasterOwner === false`) ONLY load their own `session.clientId`
 * - Master Owner (`isMasterOwner === true`) can switch between workspaces
 * Never exposes agency COGS or administrative mutation endpoints.
 */
export async function GET(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const requestedClientId = resolveAuthorizedClientId(
    session,
    req.nextUrl.searchParams.get("clientId")
  );
    const supabase = getSupabaseAdmin();

  if (supabase) {
    const knownId = !session.isMasterOwner && session.clientId ? session.clientId : requestedClientId;
    const CLIENT_COLS =
      "id, name, slug, industry, primary_language, plan_tier, rate_per_min_inr, monthly_retainer_inr, wallet_balance_inr, low_balance_threshold_inr, status, created_at";

    // Fast single-roundtrip path when active clientId is already known
    if (knownId) {
      const [cliRes, agtRes, cmpRes, logRes, txnRes, payRes, reqRes] = await Promise.all([
        session.isMasterOwner
          ? supabase.from("clients").select(CLIENT_COLS).neq("status", "suspended").order("created_at", { ascending: true })
          : supabase.from("clients").select(CLIENT_COLS).eq("id", knownId).neq("status", "suspended"),
        supabase.from("agents").select("*").eq("client_id", knownId).order("created_at", { ascending: true }),
        supabase.from("campaigns").select("*").eq("client_id", knownId).order("created_at", { ascending: false }),
        supabase.from("call_logs").select("*").eq("client_id", knownId).order("started_at", { ascending: false }).limit(120),
        supabase.from("wallet_transactions").select("*").eq("client_id", knownId).order("created_at", { ascending: false }).limit(60),
        supabase.from("payments").select("*").eq("client_id", knownId).order("created_at", { ascending: false }).limit(30),
        supabase.from("payment_requests").select("*").eq("client_id", knownId).order("created_at", { ascending: false }).limit(20),
      ]);

      if (cliRes.error) {
        return NextResponse.json({ error: cliRes.error.message }, { status: 500 });
      }
      const clientRows = cliRes.data || [];
      const activeRow = clientRows.find((c) => c.id === knownId) || clientRows[0] || null;
      if (!activeRow) {
        return NextResponse.json({
          mode: "live",
          user: { email: session.email, clientId: session.clientId ?? null, isMasterOwner: Boolean(session.isMasterOwner) },
          client: null,
          clients: [],
          agents: [],
          campaigns: [],
          callLogs: [],
          transactions: [],
          payments: [],
          paymentRequests: [],
        });
      }

      const sanitizeClientFast = (row: typeof activeRow) => ({
        ...mapClientRow({ ...row, estimated_cogs_per_min_inr: 0 }),
        estimatedCogsPerMinInr: 0,
        sarvamOrgId: "",
        sarvamWorkspaceId: "",
      });

      return NextResponse.json({
        mode: "live",
        user: { email: session.email, clientId: session.clientId ?? null, isMasterOwner: Boolean(session.isMasterOwner) },
        client: sanitizeClientFast(activeRow),
        clients: clientRows.map(sanitizeClientFast),
        agents: (agtRes.data || []).map(mapAgentRow),
        campaigns: (cmpRes.data || []).map(mapCampaignRow),
        callLogs: (logRes.data || []).map((row) => ({ ...mapCallLogRow(row), cogsInr: 0 })),
        transactions: (txnRes.data || []).map(mapTransactionRow),
        payments: payRes.error ? [] : (payRes.data || []).map(mapPaymentRow),
        paymentRequests: reqRes.error
          ? []
          : (reqRes.data || []).map((r) => ({
              id: r.id,
              clientId: r.client_id,
              creditsRequestedInr: Number(r.credits_requested_inr ?? 0),
              gstAmountInr: Number(r.gst_amount_inr ?? 0),
              totalPaidInr: Number(r.total_paid_inr ?? 0),
              upiTransactionId: r.upi_transaction_id,
              status: r.status,
              createdAt: r.created_at,
            })),
      });
    }

    let clientQuery = supabase
      .from("clients")
      .select(CLIENT_COLS)
      .neq("status", "suspended")
      .order("created_at", { ascending: true });

    if (!session.isMasterOwner && session.clientId) {
      clientQuery = clientQuery.eq("id", session.clientId);
    }

    const { data: clientRows, error: cliErr } = await clientQuery;

    if (cliErr) {
      return NextResponse.json({ error: cliErr.message }, { status: 500 });
    }

    const activeRow =
      (requestedClientId && (clientRows || []).find((c) => c.id === requestedClientId)) ||
      (clientRows || [])[0] ||
      null;

    if (!activeRow) {
      return NextResponse.json({
        mode: "live",
        user: { email: session.email, clientId: session.clientId ?? null, isMasterOwner: Boolean(session.isMasterOwner) },
        client: null,
        clients: [],
        agents: [],
        campaigns: [],
        callLogs: [],
        transactions: [],
        payments: [],
      });
    }

    const activeId = activeRow.id;
    const [agtRes, cmpRes, logRes, txnRes, payRes, reqRes] = await Promise.all([
      supabase
        .from("agents")
        .select("*")
        .eq("client_id", activeId)
        .order("created_at", { ascending: true }),
      supabase
        .from("campaigns")
        .select("*")
        .eq("client_id", activeId)
        .order("created_at", { ascending: false }),
      supabase
        .from("call_logs")
        .select("*")
        .eq("client_id", activeId)
        .order("started_at", { ascending: false })
        .limit(120),
      supabase
        .from("wallet_transactions")
        .select("*")
        .eq("client_id", activeId)
        .order("created_at", { ascending: false })
        .limit(60),
      supabase
        .from("payments")
        .select("*")
        .eq("client_id", activeId)
        .order("created_at", { ascending: false })
        .limit(30),
      supabase
        .from("payment_requests")
        .select("*")
        .eq("client_id", activeId)
        .order("created_at", { ascending: false })
        .limit(20),
    ]);

    const sanitizeClient = (row: typeof activeRow) => ({
      ...mapClientRow({ ...row, estimated_cogs_per_min_inr: 0 }),
      estimatedCogsPerMinInr: 0,
      sarvamOrgId: "",
      sarvamWorkspaceId: "",
    });

    const sanitizedList = (clientRows || []).map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      industry: c.industry || "General",
      primaryLanguage: c.primary_language || "te-IN",
      planTier: c.plan_tier || "growth",
      ratePerMinInr: Number(c.rate_per_min_inr ?? 5),
      estimatedCogsPerMinInr: 0,
      monthlyRetainerInr: Number(c.monthly_retainer_inr ?? 0),
      walletBalanceInr: Number(c.wallet_balance_inr ?? 0),
      lowBalanceThresholdInr: Number(c.low_balance_threshold_inr ?? 500),
      sarvamOrgId: "",
      sarvamWorkspaceId: "",
      status: (c.status || "active") as "active" | "paused" | "suspended",
      createdAt: c.created_at || new Date().toISOString(),
    }));

    return NextResponse.json({
      mode: "live",
      user: { email: session.email, clientId: session.clientId ?? null, isMasterOwner: Boolean(session.isMasterOwner) },
      client: sanitizeClient(activeRow),
      clients: sanitizedList,
      agents: (agtRes.data || []).map(mapAgentRow),
      campaigns: (cmpRes.data || []).map(mapCampaignRow),
      callLogs: (logRes.data || []).map((row) => ({
        ...mapCallLogRow(row),
        cogsInr: 0,
      })),
      transactions: (txnRes.data || []).map(mapTransactionRow),
      payments: payRes.error ? [] : (payRes.data || []).map(mapPaymentRow),
      paymentRequests: reqRes.error
        ? []
        : (reqRes.data || []).map((r) => ({
            id: r.id,
            clientId: r.client_id,
            creditsRequestedInr: Number(r.credits_requested_inr ?? 0),
            gstAmountInr: Number(r.gst_amount_inr ?? 0),
            totalPaidInr: Number(r.total_paid_inr ?? 0),
            upiTransactionId: r.upi_transaction_id,
            status: r.status,
            createdAt: r.created_at,
          })),
    });
  }

  const db = getDemoDb();
  const activeClient =
    (requestedClientId && db.clients.find((c) => c.id === requestedClientId)) || db.clients[0];

  return NextResponse.json({
    mode: "demo",
    client: activeClient,
    clients: db.clients,
    agents: db.agents.filter((a) => a.clientId === activeClient?.id),
    campaigns: db.campaigns.filter((c) => c.clientId === activeClient?.id),
    callLogs: db.callLogs.filter((l) => l.clientId === activeClient?.id),
    transactions: db.transactions.filter((t) => t.clientId === activeClient?.id),
    payments: [],
    paymentRequests: [],
  });
}
