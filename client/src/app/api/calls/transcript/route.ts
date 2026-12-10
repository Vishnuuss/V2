import { NextRequest, NextResponse } from "next/server";
import { requireClientSession, resolveAuthorizedClientId } from "@/lib/client-auth";
import { fetchSarvamTranscript } from "@/lib/sarvam";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Fetches full Sarvam conversation transcript on demand for a given interactionId
 * and caches it back into `call_logs.transcript_json`.
 */
export async function GET(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const clientId =
      resolveAuthorizedClientId(session, req.nextUrl.searchParams.get("clientId")) || "";
    const interactionId = req.nextUrl.searchParams.get("interactionId") || "";

    if (!interactionId) {
      return NextResponse.json({ error: "interactionId is required." }, { status: 400 });
    }

    let orgId = process.env.SARVAM_ORG_ID || "";
    let workspaceId = process.env.SARVAM_WORKSPACE_ID || "";
    let apiKey = process.env.SARVAM_API_KEY || "";
    let appId = process.env.SARVAM_APP_ID || "";

    const supabase = getSupabaseAdmin();
    if (supabase && clientId) {
      const [{ data: client }, { data: logRow }] = await Promise.all([
        supabase.from("clients").select("*").eq("id", clientId).maybeSingle(),
        supabase
          .from("call_logs")
          .select("agent_id")
          .eq("client_id", clientId)
          .eq("sarvam_attempt_id", interactionId)
          .maybeSingle(),
      ]);

      const { data: agent } = logRow?.agent_id
        ? await supabase.from("agents").select("sarvam_app_id").eq("id", logRow.agent_id).maybeSingle()
        : await supabase.from("agents").select("sarvam_app_id").eq("client_id", clientId).limit(1).maybeSingle();

      if (client) {
        orgId = client.sarvam_org_id || orgId;
        workspaceId = client.sarvam_workspace_id || workspaceId;
        apiKey = client.sarvam_api_key_enc || apiKey;
      }
      if (agent?.sarvam_app_id) {
        appId = agent.sarvam_app_id;
      }
    }

    if (!orgId || !workspaceId || !appId || !apiKey) {
      return NextResponse.json({ transcript: [] });
    }

    const trRes = await fetchSarvamTranscript({
      orgId,
      workspaceId,
      appId,
      interactionId,
      apiKey,
    });

    if (supabase && trRes.ok && trRes.transcript.length > 0) {
      await supabase
        .from("call_logs")
        .update({ transcript_json: trRes.transcript })
        .eq("sarvam_attempt_id", interactionId);
    }

    return NextResponse.json({
      ok: trRes.ok,
      transcript: trRes.transcript,
      ...(trRes.error ? { error: trRes.error } : {}),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Transcript fetch failed." },
      { status: 500 }
    );
  }
}
