import { NextRequest, NextResponse } from "next/server";
import { requireClientSession } from "@/lib/client-auth";
import {
  fetchSarvamInteractions,
  fetchSarvamTranscript,
  type SarvamInteractionItem,
} from "@/lib/sarvam";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

function classifyInteraction(item: SarvamInteractionItem): {
  callStatus: "completed" | "no_answer" | "failed";
  leadStatus: "connected" | "no_answer" | "failed";
  disposition: "interested" | "callback" | "not_interested" | "unknown";
  durationSeconds: number;
} {
  const rawDur = Math.round(Number(item.duration_in_seconds || 0));
  const failureReason = item.failure_reason;

  if (failureReason && failureReason !== "NO_FAILURE_REASON") {
    return {
      callStatus: "failed",
      leadStatus: "failed",
      disposition: "unknown",
      durationSeconds: 0,
    };
  }

  const numMessages = Number(item.num_messages ?? 0);
  const userResp = Number(item.average_user_response_time_in_seconds ?? 0);
  const rawDisp = String(item.agent_variables?.lead_disposition || "").toLowerCase();
  const hasSummary = Boolean(item.agent_variables?.call_summary?.trim());

  // Unanswered / ringback-only / early hangup: user never responded (num_messages <= 1 and userResp === 0)
  const isRealConversation =
    numMessages >= 2 || userResp > 0 || (hasSummary && rawDur >= 15 && rawDisp !== "wrong_number");

  if (!isRealConversation) {
    return {
      callStatus: "no_answer",
      leadStatus: "no_answer",
      disposition: "unknown",
      durationSeconds: 0, // Do not bill ringback-only unanswered attempts
    };
  }

  let disposition: "interested" | "callback" | "not_interested" | "unknown" = "unknown";
  if (rawDisp.includes("qualified") || rawDisp.includes("interested")) {
    disposition = "interested";
  } else if (rawDisp.includes("callback")) {
    disposition = "callback";
  } else if (rawDisp.includes("wrong") || rawDisp.includes("not_interested")) {
    disposition = "not_interested";
  }

  return {
    callStatus: "completed",
    leadStatus: "connected",
    disposition,
    durationSeconds: rawDur,
  };
}

/**
 * Pulls recent real phone interactions from Sarvam Analytics and accurately syncs
 * call_logs, campaign_leads (strict timestamp matching), and 60s pulse billing.
 */
export async function POST(req: NextRequest) {
  if (!(await requireClientSession(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { clientId, campaignId } = (await req.json()) as {
      clientId: string;
      campaignId?: string;
    };

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json({ mode: "demo", synced: 0 });
    }

    const [{ data: client }, { data: agents }] = await Promise.all([
      supabase.from("clients").select("*").eq("id", clientId).single(),
      supabase.from("agents").select("*").eq("client_id", clientId),
    ]);

    if (!client || !agents?.length) {
      return NextResponse.json({ error: "Client or agent not found." }, { status: 404 });
    }

    const orgId = client.sarvam_org_id || process.env.SARVAM_ORG_ID || "";
    const workspaceId = client.sarvam_workspace_id || process.env.SARVAM_WORKSPACE_ID || "";
    const apiKey = client.sarvam_api_key_enc || process.env.SARVAM_API_KEY || "";

    if (!orgId || !workspaceId || !apiKey) {
      return NextResponse.json({ error: "Sarvam workspace credentials missing." }, { status: 400 });
    }

    let synced = 0;
    const touchedCampaignIds = new Set<string>();

    const { data: existingLogs } = await supabase
      .from("call_logs")
      .select("sarvam_attempt_id, status, transcript_json, recording_url")
      .eq("client_id", clientId);

    const existingMap = new Map<
      string,
      { status: string; hasTranscript: boolean; hasProxyAudio: boolean }
    >();
    for (const row of existingLogs || []) {
      if (!row.sarvam_attempt_id) continue;
      existingMap.set(row.sarvam_attempt_id, {
        status: row.status || "",
        hasTranscript: Array.isArray(row.transcript_json) && row.transcript_json.length > 0,
        hasProxyAudio: String(row.recording_url || "").startsWith("/api/calls/audio"),
      });
    }

    for (const agent of agents) {
      const res = await fetchSarvamInteractions({
        orgId,
        workspaceId,
        appId: agent.sarvam_app_id,
        apiKey,
        hoursBack: 168,
      });
      if (!res.ok) continue;

      for (const item of res.items) {
        if (!item.interaction_id) continue;
        // Skip browser/email mic checks (!phone.startsWith("+")); sync ALL real +phone calls
        const phone = (item.user_contact || "").trim();
        if (!phone.startsWith("+")) {
          continue;
        }

        // Skip calls that are already completely synced (prevents 40s Vercel loop timeouts)
        const prevState = existingMap.get(item.interaction_id);
        const alreadyComplete =
          prevState &&
          prevState.status !== "queued" &&
          prevState.hasProxyAudio &&
          (prevState.hasTranscript || Number(item.num_messages || 0) === 0);
        if (alreadyComplete) {
          continue;
        }

        const classified = classifyInteraction(item);
        const direction = item.channel_direction === "inbound" ? "inbound" : "outbound";
        const attemptedAtIso = item.attempted_at
          ? item.attempted_at.endsWith("Z")
            ? item.attempted_at
            : `${item.attempted_at}Z`
          : new Date().toISOString();
        const attemptedAtMs = new Date(attemptedAtIso).getTime();

        // Only match a campaign lead created BEFORE or AT the call timestamp (15s skew buffer)
        let matchedLead: { id: string; campaign_id: string } | null = null;
        if (direction === "outbound") {
          let leadQuery = supabase
            .from("campaign_leads")
            .select("id, campaign_id, created_at")
            .eq("client_id", clientId)
            .eq("phone_e164", phone)
            .order("created_at", { ascending: false })
            .limit(5);

          if (campaignId) {
            leadQuery = leadQuery.eq("campaign_id", campaignId);
          }

          const { data: candidateLeads } = await leadQuery;
          const validMatch = (candidateLeads || []).find((l) => {
            const leadCreatedMs = new Date(l.created_at).getTime();
            return attemptedAtMs >= leadCreatedMs - 15000;
          });
          if (validMatch) {
            matchedLead = { id: validMatch.id, campaign_id: validMatch.campaign_id };
          }
        }

        const effectiveCampaignId = matchedLead?.campaign_id || null;
        const summary =
          item.agent_variables?.call_summary?.trim() ||
          (classified.callStatus === "no_answer"
            ? `Unanswered / missed call (${Math.round(Number(item.duration_in_seconds || 0))}s ring, no conversation)`
            : `Completed ${item.language_name || "Telugu"} call (${classified.durationSeconds}s)`);

        const shouldFetchTranscript =
          (!prevState || !prevState.hasTranscript) &&
          (Number(item.num_messages || 0) >= 1 || classified.callStatus === "completed");

        // Fetch full Telugu/Tenglish transcript turns from Sarvam Analytics
        let transcript: Array<{ speaker: "agent" | "customer"; text: string; timestamp?: string }> = [];
        if (shouldFetchTranscript) {
          const trRes = await fetchSarvamTranscript({
            orgId,
            workspaceId,
            appId: agent.sarvam_app_id,
            interactionId: item.interaction_id,
            apiKey,
          });
          if (trRes.ok) {
            transcript = trRes.transcript;
          }
        }

        const proxyAudioUrl = `/api/calls/audio?clientId=${encodeURIComponent(
          clientId
        )}&interactionId=${encodeURIComponent(
          item.interaction_id
        )}&appId=${encodeURIComponent(agent.sarvam_app_id)}`;

        const { data: rpcRes } = await supabase.rpc("process_sarvam_webhook", {
          p_client_id: clientId,
          p_agent_id: agent.id,
          p_campaign_id: effectiveCampaignId,
          p_attempt_id: item.interaction_id,
          p_direction: direction,
          p_call_mode:
            direction === "inbound" ? "inbound" : effectiveCampaignId ? "campaign" : "single",
          p_from_number: direction === "inbound" ? phone : agent.did_number,
          p_to_number: direction === "inbound" ? agent.did_number : phone,
          p_lead_name: item.agent_variables?.customer_name?.trim() || phone,
          p_status: classified.callStatus,
          p_duration_seconds: classified.durationSeconds,
          p_disposition: classified.disposition,
          p_summary: summary,
          p_transcript_json: transcript,
          p_recording_url: proxyAudioUrl,
          p_raw_payload: item,
        });

        // Always backfill transcript, real call start time, and working audio proxy
        await supabase
          .from("call_logs")
          .update({
            recording_url: proxyAudioUrl,
            started_at: attemptedAtIso,
            ...(transcript.length > 0 ? { transcript_json: transcript } : {}),
            ...(item.agent_variables?.call_summary?.trim() ? { summary } : {}),
            raw_webhook_payload: item,
          })
          .eq("client_id", clientId)
          .eq("sarvam_attempt_id", item.interaction_id);

        if (
          rpcRes?.status === "processed" ||
          !prevState ||
          (!prevState.hasTranscript && transcript.length > 0) ||
          !prevState.hasProxyAudio
        ) {
          synced += 1;
        }

        if (matchedLead) {
          touchedCampaignIds.add(matchedLead.campaign_id);
          await supabase
            .from("campaign_leads")
            .update({
              call_status: classified.leadStatus,
              attempt_id: item.interaction_id,
            })
            .eq("id", matchedLead.id);
        }
      }
    }

    // Recalculate accurate completed & connected counts on touched campaigns
    for (const cid of touchedCampaignIds) {
      const { data: allLeads } = await supabase
        .from("campaign_leads")
        .select("call_status")
        .eq("campaign_id", cid);
      const completedCount = (allLeads || []).filter((l) =>
        ["connected", "no_answer", "failed", "dnd_blocked"].includes(l.call_status)
      ).length;
      const connectedCount = (allLeads || []).filter((l) => l.call_status === "connected").length;
      const allDone = (allLeads || []).length > 0 && completedCount === (allLeads || []).length;

      await supabase
        .from("campaigns")
        .update({
          completed_leads: completedCount,
          connected_leads: connectedCount,
          ...(allDone ? { status: "completed" } : {}),
        })
        .eq("id", cid);
    }

    return NextResponse.json({ ok: true, synced });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sync failed." },
      { status: 500 }
    );
  }
}
