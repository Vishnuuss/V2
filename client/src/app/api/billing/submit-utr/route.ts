import { NextRequest, NextResponse } from "next/server";
import { requireClientSession, resolveAuthorizedClientId } from "@/lib/client-auth";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Allows a client on :3000 to submit their UTR / UPI Transaction ID after scanning QR.
 * Status remains 'pending' until the owner verifies & adds credits on :3001.
 */
export async function POST(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = (await req.json()) as {
      clientId: string;
      creditsRequestedInr: number;
      upiTransactionId: string;
    };

    const clientId = resolveAuthorizedClientId(session, body.clientId) || "";
    const credits = Number(Number(body.creditsRequestedInr || 0).toFixed(2));
    const utr = (body.upiTransactionId || "").trim();

    if (!clientId || !Number.isFinite(credits) || credits <= 0 || utr.length < 4) {
      return NextResponse.json(
        { error: "Please enter a valid credit amount and UTR number (min 4 characters)." },
        { status: 400 }
      );
    }

    const gst = Number((credits * 0.18).toFixed(2));
    const total = Number((credits + gst).toFixed(2));

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json({
        ok: true,
        mode: "demo",
        request: {
          id: `req_${Date.now()}`,
          clientId: body.clientId,
          creditsRequestedInr: credits,
          gstAmountInr: gst,
          totalPaidInr: total,
          upiTransactionId: utr,
          status: "pending",
          createdAt: new Date().toISOString(),
        },
      });
    }

    const { data, error } = await supabase
      .from("payment_requests")
      .insert({
        client_id: clientId,
        credits_requested_inr: credits,
        gst_amount_inr: gst,
        total_paid_inr: total,
        upi_transaction_id: utr,
        status: "pending",
      })
      .select()
      .single();

    if (error) {
      if (/duplicate key|unique constraint|upi_transaction_id/i.test(error.message)) {
        return NextResponse.json(
          { error: `UTR ${utr} has already been submitted.` },
          { status: 409 }
        );
      }
      if (/payment_requests|schema cache|does not exist/i.test(error.message)) {
        return NextResponse.json(
          { error: "Run the latest SQL migration first to enable UTR submissions." },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      request: {
        id: data.id,
        clientId: data.client_id,
        creditsRequestedInr: Number(data.credits_requested_inr),
        gstAmountInr: Number(data.gst_amount_inr),
        totalPaidInr: Number(data.total_paid_inr),
        upiTransactionId: data.upi_transaction_id,
        status: data.status,
        createdAt: data.created_at,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to submit UTR." },
      { status: 500 }
    );
  }
}
