import { NextRequest, NextResponse, after } from "next/server";
import { requireAdminSession, writeAuditLog } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const body = (await req.json().catch(() => ({}))) as { reason?: string };
    const reason = (body.reason || "").trim();

    if (reason.length < 3) {
      return NextResponse.json(
        { error: "Please enter a clear reason for the reversing entry." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const rpcRes = await supabase.rpc("admin_reverse_upi_payment", {
      p_payment_id: id,
      p_reason: reason,
      p_added_by_admin_id: session.admin.id,
      p_added_by_email: session.admin.email,
      p_ip_address: session.ip,
    });

    if (!rpcRes.error) {
      const row = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data;
      return NextResponse.json({ ok: true, reversal: row });
    }

    if (!/balance_after_inr|wallet_transactions_type_check|does not exist/i.test(rpcRes.error.message)) {
      return NextResponse.json({ error: rpcRes.error.message }, { status: 400 });
    }

    // Compatible fallback when DB RPC uses old column list
    const { data: orig } = await supabase.from("payments").select("*").eq("id", id).single();
    if (!orig) return NextResponse.json({ error: "Original payment not found." }, { status: 404 });
    if (orig.entry_type !== "credit") {
      return NextResponse.json({ error: "Only credit entries can be reversed." }, { status: 400 });
    }

    const { data: existingRev } = await supabase
      .from("payments")
      .select("id")
      .eq("reverses_payment_id", id)
      .maybeSingle();
    if (existingRev) {
      return NextResponse.json({ error: "This payment has already been reversed." }, { status: 409 });
    }

    const revUtr = `REV-${orig.upi_transaction_id}`;
    const { data: revRow, error: revErr } = await supabase
      .from("payments")
      .insert({
        client_id: orig.client_id,
        amount_received_inr: -Number(orig.amount_received_inr),
        base_amount_inr: -Number(orig.base_amount_inr),
        gst_amount_inr: -Number(orig.gst_amount_inr),
        upi_transaction_id: revUtr,
        entry_type: "reversal",
        reverses_payment_id: orig.id,
        notes: reason,
        added_by_admin_id: session.admin.id,
        added_by_email: session.admin.email,
      })
      .select()
      .single();

    if (revErr) return NextResponse.json({ error: revErr.message }, { status: 400 });

    const { data: client } = await supabase
      .from("clients")
      .select("wallet_balance_inr")
      .eq("id", orig.client_id)
      .single();
    const nextBalance = Number(
      (Number(client?.wallet_balance_inr || 0) - Number(orig.base_amount_inr)).toFixed(2)
    );
    await supabase
      .from("clients")
      .update({ wallet_balance_inr: nextBalance, updated_at: new Date().toISOString() })
      .eq("id", orig.client_id);

    await supabase.from("wallet_transactions").insert({
      client_id: orig.client_id,
      type: "manual_adjustment",
      amount_inr: -Number(orig.base_amount_inr),
      description: `Reversal of UTR ${orig.upi_transaction_id} (${reason})`,
      reference_id: revUtr,
    });

    after(() =>
      writeAuditLog({
        adminUserId: session.admin.id,
        adminEmail: session.admin.email,
        action: "REVERSE_UPI_CREDITS",
        resourceType: "payment",
        resourceId: revRow.id,
        details: {
          reversed_payment_id: orig.id,
          original_utr: orig.upi_transaction_id,
          reversed_base_inr: Number(orig.base_amount_inr),
          reason,
          new_wallet_balance_inr: nextBalance,
        },
        ip: session.ip,
      })
    );

    return NextResponse.json({
      ok: true,
      reversal: {
        reversal_payment_id: revRow.id,
        client_id: orig.client_id,
        reversed_base_inr: Number(orig.base_amount_inr),
        new_wallet_balance_inr: nextBalance,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Reversal failed." },
      { status: 500 }
    );
  }
}
