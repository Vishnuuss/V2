import { NextRequest, NextResponse } from "next/server";
import { verifySarvamWebhookSignature } from "@/lib/sarvam";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Receives post-call lifecycle webhooks from Sarvam Samvaad.
 * Verifies `Sarvam-Signature` HMAC-SHA256 (`{timestamp}.{raw_body}`) using `whsec_` secret,
 * then executes atomic 60-second pulse billing inside Supabase via `process_sarvam_webhook`.
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature = req.headers.get("sarvam-signature") || req.headers.get("Sarvam-Signature");
  const timestamp = req.headers.get("sarvam-timestamp") || req.headers.get("Sarvam-Timestamp");
  const clientId = req.nextUrl.searchParams.get("clientId");

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.json(
      { ok: true, mode: "demo", note: "Supabase not configured; webhook acknowledged." },
      { status: 200 }
    );
  }

  let webhookSecret = process.env.SARVAM_WEBHOOK_SECRET || "";
  if (clientId) {
    const { data: client } = await supabase
      .from("clients")
      .select("sarvam_webhook_secret_enc")
      .eq("id", clientId)
      .maybeSingle();
    if (client?.sarvam_webhook_secret_enc) {
      webhookSecret = client.sarvam_webhook_secret_enc;
    }
  }

  if (!webhookSecret || webhookSecret === "whsec_replace_me") {
    return NextResponse.json(
      { error: "Webhook secret is not configured." },
      { status: 401 }
    );
  }

  const valid = verifySarvamWebhookSignature(rawBody, signature, timestamp, webhookSecret);
  if (!valid) {
    return NextResponse.json({ error: "Invalid Sarvam-Signature" }, { status: 401 });
  }

  const payload = JSON.parse(rawBody);
  const attemptId = payload.attempt_id || payload.call_id || payload.id || `wh_${Date.now()}`;
  const direction = payload.direction === "inbound" ? "inbound" : "outbound";
  const durationSeconds = Number(payload.duration_seconds ?? payload.duration ?? 0);

  const { data, error } = await supabase.rpc("process_sarvam_webhook", {
    p_client_id: clientId,
    p_agent_id: payload.agent_id || null,
    p_campaign_id: payload.campaign_id || null,
    p_attempt_id: attemptId,
    p_direction: direction,
    p_call_mode: direction === "inbound" ? "inbound" : payload.campaign_id ? "campaign" : "single",
    p_from_number: payload.from_number || payload.agent_phone_number || "",
    p_to_number: payload.to_number || payload.user_phone_number || "",
    p_lead_name: payload.customer_name || payload.variables?.customer_name || "Caller",
    p_status: payload.status || "completed",
    p_duration_seconds: durationSeconds,
    p_disposition: payload.disposition || payload.output_variables?.disposition || "unknown",
    p_summary: payload.summary || payload.output_variables?.summary || null,
    p_transcript_json: payload.transcript || [],
    p_recording_url: payload.recording_url || null,
    p_raw_payload: payload,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Keep campaign_leads synced even on older deployed SQL RPCs
  if (payload.campaign_id) {
    const mappedLeadStatus =
      payload.disposition === "dnd_opt_out"
        ? "dnd_blocked"
        : payload.status === "completed"
        ? "connected"
        : payload.status === "no_answer" || payload.status === "busy"
        ? "no_answer"
        : "failed";

    await supabase
      .from("campaign_leads")
      .update({ call_status: mappedLeadStatus })
      .eq("campaign_id", payload.campaign_id)
      .eq("attempt_id", attemptId);
  }

  return NextResponse.json({ ok: true, result: data });
}
