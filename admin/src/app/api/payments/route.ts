import { NextRequest, NextResponse, after } from "next/server";
import { requireAdminSession, writeAuditLog } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase";

/**
 * Read-only payments ledger & client UTR submissions (GET),
 * and credit issuance by client-submitted UTR (POST).
 */
export async function GET(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  const [payRes, reqRes, clientsRes] = await Promise.all([
    supabase
      .from("payments")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(300),
    supabase
      .from("payment_requests")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.from("clients").select("id, name"),
  ]);

  if (payRes.error) {
    return NextResponse.json({ error: payRes.error.message }, { status: 500 });
  }

  const clientMap = new Map<string, string>();
  for (const c of clientsRes.data || []) {
    clientMap.set(c.id, c.name);
  }

  const reversedIds = new Set(
    (payRes.data || [])
      .filter((p) => p.reverses_payment_id)
      .map((p) => p.reverses_payment_id)
  );

  const payments = (payRes.data || []).map((p) => ({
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

  return NextResponse.json({ payments, requests });
}

export async function POST(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      clientId: string;
      creditsInr: number;
      upiTransactionId: string;
      requestId?: string | null;
    };

    const credits = Number(Number(body.creditsInr || 0).toFixed(2));
    const utr = (body.upiTransactionId || "").trim();

    if (!body.clientId || !Number.isFinite(credits) || credits <= 0 || utr.length < 4) {
      return NextResponse.json(
        { error: "Select a valid client UTR submission and enter positive credits." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();

    // First attempt atomic DB RPC
    const rpcRes = await supabase.rpc("admin_issue_credits_by_utr", {
      p_client_id: body.clientId,
      p_credits_inr: credits,
      p_upi_transaction_id: utr,
      p_added_by_admin_id: session.admin.id,
      p_added_by_email: session.admin.email,
      p_request_id: body.requestId || null,
      p_ip_address: session.ip,
    });

    if (!rpcRes.error) {
      const row = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data;
      return NextResponse.json({ ok: true, result: row });
    }

    if (/duplicate key|unique constraint|upi_transaction_id/i.test(rpcRes.error.message)) {
      return NextResponse.json(
        { error: `Duplicate UTR (${utr}): credits have already been issued for this payment.` },
        { status: 409 }
      );
    }

    // Fallback when RPC in DB still references stale balance_after_inr / wallet_transactions_type_check
    const needsCompatFallback =
      /balance_after_inr|wallet_transactions_type_check|does not exist|could not find the function/i.test(
        rpcRes.error.message
      );

    if (!needsCompatFallback) {
      return NextResponse.json({ error: rpcRes.error.message }, { status: 400 });
    }

    const { data: client, error: cliErr } = await supabase
      .from("clients")
      .select("id, name, wallet_balance_inr")
      .eq("id", body.clientId)
      .single();

    if (cliErr || !client) {
      return NextResponse.json({ error: "Client not found." }, { status: 404 });
    }

    const gst = Number((credits * 0.18).toFixed(2));
    const gross = Number((credits + gst).toFixed(2));

    // Insert into payments FIRST so UNIQUE(upi_transaction_id) guarantees idempotency
    const { data: paymentRow, error: payErr } = await supabase
      .from("payments")
      .insert({
        client_id: body.clientId,
        amount_received_inr: gross,
        base_amount_inr: credits,
        gst_amount_inr: gst,
        upi_transaction_id: utr,
        entry_type: "credit",
        added_by_admin_id: session.admin.id,
        added_by_email: session.admin.email,
      })
      .select()
      .single();

    if (payErr) {
      if (/duplicate key|unique constraint|upi_transaction_id/i.test(payErr.message)) {
        return NextResponse.json(
          { error: `Duplicate UTR (${utr}): credits have already been issued for this payment.` },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: payErr.message }, { status: 400 });
    }

    const nextBalance = Number((Number(client.wallet_balance_inr || 0) + credits).toFixed(2));
    await supabase
      .from("clients")
      .update({ wallet_balance_inr: nextBalance, updated_at: new Date().toISOString() })
      .eq("id", body.clientId);

    const nowIso = new Date().toISOString();
    if (body.requestId) {
      await supabase
        .from("payment_requests")
        .update({ status: "approved", approved_by_email: session.admin.email, approved_at: nowIso })
        .eq("id", body.requestId);
    } else {
      await supabase
        .from("payment_requests")
        .update({ status: "approved", approved_by_email: session.admin.email, approved_at: nowIso })
        .eq("upi_transaction_id", utr);
    }

    await supabase.from("wallet_transactions").insert({
      client_id: body.clientId,
      type: "credit_topup",
      amount_inr: credits,
      description: `Wallet Credits Added (UTR: ${utr})`,
      reference_id: utr,
    });

    after(() =>
      writeAuditLog({
        adminUserId: session.admin.id,
        adminEmail: session.admin.email,
        action: "ADD_UPI_CREDITS",
        resourceType: "payment",
        resourceId: paymentRow.id,
        details: {
          client_id: body.clientId,
          client_name: client.name,
          upi_transaction_id: utr,
          credits_added_inr: credits,
          new_wallet_balance_inr: nextBalance,
        },
        ip: session.ip,
      })
    );

    return NextResponse.json({
      ok: true,
      result: {
        payment_id: paymentRow.id,
        client_id: body.clientId,
        credits_added_inr: credits,
        new_wallet_balance_inr: nextBalance,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to add credits." },
      { status: 500 }
    );
  }
}
