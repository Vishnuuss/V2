import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function GET(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  const [clientsRes, agentsRes, callsRes, paymentsRes] = await Promise.all([
    supabase.from("clients").select("id, status, wallet_balance_inr"),
    supabase.from("agents").select("id, is_active"),
    supabase.from("call_logs").select("billed_inr"),
    supabase.from("payments").select("amount_received_inr, base_amount_inr, gst_amount_inr"),
  ]);

  const clients = clientsRes.data || [];
  const agents = agentsRes.data || [];
  const calls = callsRes.data || [];
  const payments = paymentsRes.error ? [] : paymentsRes.data || [];

  const totalClients = clients.length;
  const activeClients = clients.filter((c) => c.status === "active").length;
  const totalAgents = agents.length;
  const connectedAgents = agents.filter((a) => a.is_active).length;

  const totalCreditsSoldBaseInr = Number(
    payments.reduce((acc, p) => acc + Number(p.base_amount_inr || 0), 0).toFixed(2)
  );
  const totalGrossReceivedInr = Number(
    payments.reduce((acc, p) => acc + Number(p.amount_received_inr || 0), 0).toFixed(2)
  );
  const totalGstCollectedInr = Number(
    payments.reduce((acc, p) => acc + Number(p.gst_amount_inr || 0), 0).toFixed(2)
  );
  const creditsUsedInr = Number(
    calls.reduce((acc, c) => acc + Number(c.billed_inr || 0), 0).toFixed(2)
  );
  const totalWalletBalanceInr = Number(
    clients.reduce((acc, c) => acc + Number(c.wallet_balance_inr || 0), 0).toFixed(2)
  );

  return NextResponse.json({
    overview: {
      totalClients,
      activeClients,
      totalAgents,
      connectedAgents,
      totalCreditsSoldBaseInr,
      totalGrossReceivedInr,
      totalGstCollectedInr,
      creditsUsedInr,
      totalWalletBalanceInr,
    },
  });
}
