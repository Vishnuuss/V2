import { NextRequest, NextResponse } from "next/server";
import { requireClientSession, resolveAuthorizedClientId } from "@/lib/client-auth";
import { mapCallLogRow, mapCampaignRow } from "@/lib/mappers";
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
 * Optimized for <1s steady-state background polling via parallel DB reads,
 * tight default lookback windows (6h / 25 rows), lead prefetching, and bounded concurrency.
 */
export async function POST(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { clientId: rawClientId, campaignId, hoursBack, limit } = (await req.json()) as {
      clientId: string;
      campaignId?: string;
      hoursBack?: number;
      limit?: number;
    };
    const clientId = resolveAuthorizedClientId(session, rawClientId) || "";

    if (!clientId) {
      return NextResponse.json({ error: "clientId is required." }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json({ mode: "demo", synced: 0, scanned: 0 });
    }

    const safeHoursBack = Math.min(168, Math.max(1, Number(hoursBack ?? 6)));
    const safeLimit = Math.min(
      100,
      Math.max(5, Number(limit ?? (safeHoursBack <= 24 ? 25 : 100)))
    );
    const existingLogLimit = safeHoursBack <= 24 ? 60 : 200;

    const [{ data: client }, { data: agents }, { data: existingLogs }] = await Promise.all([
      supabase
        .from("clients")
        .select("id, sarvam_org_id, sarvam_workspace_id, sarvam_api_key_enc")
        .eq("id", clientId)
        .single(),
      supabase
        .from("agents")
        .select("id, sarvam_app_id, did_number")
        .eq("client_id", clientId),
      supabase
        .from("call_logs")
        .select("sarvam_attempt_id, status, recording_url, transcript_json")
        .eq("client_id", clientId)
        .order("started_at", { ascending: false })
        .limit(existingLogLimit),
    ]);

    if (!client) {
      return NextResponse.json({ error: "Client not found." }, { status: 404 });
    }
    if (!agents?.length) {
      return NextResponse.json({ ok: true, synced: 0, scanned: 0 });
    }

    const orgId = client.sarvam_org_id || process.env.SARVAM_ORG_ID || "";
    const workspaceId = client.sarvam_workspace_id || process.env.SARVAM_WORKSPACE_ID || "";
    const apiKey = client.sarvam_api_key_enc || process.env.SARVAM_API_KEY || "";

    if (!orgId || !workspaceId || !apiKey) {
      return NextResponse.json({ error: "Sarvam workspace credentials missing." }, { status: 400 });
    }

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

    const agentResults = await Promise.all(
      agents.map(async (agent) => ({
        agent,
        res: await fetchSarvamInteractions({
          orgId,
          workspaceId,
          appId: agent.sarvam_app_id,
          apiKey,
          hoursBack: safeHoursBack,
          limit: safeLimit,
        }),
      }))
    );

    let scanned = 0;
    const pendingJobs: Array<{
      agent: (typeof agents)[number];
      item: SarvamInteractionItem;
      phone: string;
      prevState: { status: string; hasTranscript: boolean; hasProxyAudio: boolean } | undefined;
    }> = [];

    for (const { agent, res } of agentResults) {
      if (!res.ok) continue;
      for (const item of res.items) {
        if (!item.interaction_id) continue;
        scanned += 1;
        const phone = (item.user_contact || "").trim();
        if (!phone.startsWith("+")) continue;

        const prevState = existingMap.get(item.interaction_id);
        const alreadyComplete =
          prevState &&
          prevState.status !== "queued" &&
          prevState.hasProxyAudio &&
          (prevState.hasTranscript || Number(item.num_messages || 0) === 0);
        if (alreadyComplete) continue;

        pendingJobs.push({ agent, item, phone, prevState });
      }
    }

    // Fast path: 0 new or updated interactions -> return immediately in <500ms
    if (pendingJobs.length === 0) {
      return NextResponse.json({ ok: true, synced: 0, scanned });
    }

    // Prefetch potentially matching campaign leads in one single DB query
    const outboundPhones = Array.from(
      new Set(
        pendingJobs
          .filter((j) => j.item.channel_direction !== "inbound")
          .map((j) => j.phone)
      )
    );

    const leadsByPhone = new Map<
      string,
      Array<{ id: string; campaign_id: string; phone_e164: string; created_at: string }>
    >();

    if (outboundPhones.length > 0) {
      let leadQuery = supabase
        .from("campaign_leads")
        .select("id, campaign_id, phone_e164, created_at")
        .eq("client_id", clientId)
        .in("phone_e164", outboundPhones)
        .order("created_at", { ascending: false })
        .limit(100);

      if (campaignId) {
        leadQuery = leadQuery.eq("campaign_id", campaignId);
      }

      const { data: candidateLeads } = await leadQuery;
      for (const row of candidateLeads || []) {
        const list = leadsByPhone.get(row.phone_e164) || [];
        list.push(row);
        leadsByPhone.set(row.phone_e164, list);
      }
    }

    let synced = 0;
    const touchedCampaignIds = new Set<string>();

    const processJob = async ({
      agent,
      item,
      phone,
      prevState,
    }: (typeof pendingJobs)[number]) => {
      const classified = classifyInteraction(item);
      const direction = item.channel_direction === "inbound" ? "inbound" : "outbound";
      const attemptedAtIso = item.attempted_at
        ? item.attempted_at.endsWith("Z")
          ? item.attempted_at
          : `${item.attempted_at}Z`
        : new Date().toISOString();
      const attemptedAtMs = new Date(attemptedAtIso).getTime();

      let matchedLead: { id: string; campaign_id: string } | null = null;
      if (direction === "outbound") {
        const candidates = leadsByPhone.get(phone) || [];
        const validMatch = candidates.find((l) => {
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

      const dbUpdates: PromiseLike<unknown>[] = [
        supabase
          .from("call_logs")
          .update({
            recording_url: proxyAudioUrl,
            started_at: attemptedAtIso,
            ...(transcript.length > 0 ? { transcript_json: transcript } : {}),
            ...(item.agent_variables?.call_summary?.trim() ? { summary } : {}),
            raw_webhook_payload: item,
          })
          .eq("client_id", clientId)
          .eq("sarvam_attempt_id", item.interaction_id),
      ];

      if (matchedLead) {
        touchedCampaignIds.add(matchedLead.campaign_id);
        dbUpdates.push(
          supabase
            .from("campaign_leads")
            .update({
              call_status: classified.leadStatus,
              attempt_id: item.interaction_id,
            })
            .eq("id", matchedLead.id)
        );
      }

      await Promise.all(dbUpdates);

      if (
        rpcRes?.status === "processed" ||
        !prevState ||
        (!prevState.hasTranscript && transcript.length > 0) ||
        !prevState.hasProxyAudio
      ) {
        synced += 1;
      }
    };

    // Process pending updates in bounded concurrent batches of 4
    const CONCURRENCY = 4;
    for (let i = 0; i < pendingJobs.length; i += CONCURRENCY) {
      await Promise.all(pendingJobs.slice(i, i + CONCURRENCY).map(processJob));
    }

    // Recalculate accurate completed & connected counts on touched campaigns concurrently
    await Promise.all(
      Array.from(touchedCampaignIds).map(async (cid) => {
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
      })
    );

    // Return fresh callLogs, campaigns, and wallet balance inline whenever synced > 0
    // so the Client UI updates immediately without a second /api/workspace round-trip.
    if (synced > 0) {
      const [logRes, cmpRes, balRes] = await Promise.all([
        supabase
          .from("call_logs")
          .select("*")
          .eq("client_id", clientId)
          .order("started_at", { ascending: false })
          .limit(120),
        supabase
          .from("campaigns")
          .select("*")
          .eq("client_id", clientId)
          .order("created_at", { ascending: false }),
        supabase
          .from("clients")
          .select("wallet_balance_inr")
          .eq("id", clientId)
          .single(),
      ]);

      return NextResponse.json({
        ok: true,
        synced,
        scanned,
        callLogs: (logRes.data || []).map((row) => ({ ...mapCallLogRow(row), cogsInr: 0 })),
        campaigns: (cmpRes.data || []).map(mapCampaignRow),
        walletBalanceInr: balRes.data ? Number(balRes.data.wallet_balance_inr ?? 0) : undefined,
      });
    }

    return NextResponse.json({ ok: true, synced, scanned });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sync failed." },
      { status: 500 }
    );
  }
}
