import { NextRequest, NextResponse } from "next/server";
import { isWithinTraiWindowIST } from "@/lib/compliance";
import { requireClientSession } from "@/lib/client-auth";
import { triggerSingleOutboundCall } from "@/lib/sarvam";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { id } = await context.params;
    const body = (await req.json().catch(() => ({}))) as {
      mode?: "pending" | "retry";
      leadId?: string;
      maxRetries?: number;
      bypassTraiWindow?: boolean;
    };
    const mode = body.mode || "pending";
    const targetLeadId = body.leadId;
    const bypassTraiWindow = body.bypassTraiWindow ?? true;

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json({
        mode: "demo",
        dispatched: 1,
        note: "Demo campaign leads dispatched.",
      });
    }

    const { data: campaign, error: cmpErr } = await supabase
      .from("campaigns")
      .select("*")
      .eq("id", id)
      .single();

    if (cmpErr || !campaign) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }
    if (!session.isMasterOwner && session.clientId && campaign.client_id !== session.clientId) {
      return NextResponse.json({ error: "Forbidden for this workspace." }, { status: 403 });
    }

    if (campaign.status === "paused" && !targetLeadId) {
      return NextResponse.json(
        { error: "Campaign is paused. Resume the campaign before dispatching." },
        { status: 409 }
      );
    }

    const windowCheck = isWithinTraiWindowIST(
      campaign.window_start_ist || "09:00",
      campaign.window_end_ist || "19:00"
    );
    if (!windowCheck.allowed && !bypassTraiWindow) {
      return NextResponse.json(
        {
          error: `Blocked by campaign TRAI window (${campaign.window_start_ist || "09:00"}–${campaign.window_end_ist || "19:00"} IST). Current IST is ${windowCheck.currentTimeIst}.`,
          traiBlocked: true,
        },
        { status: 403 }
      );
    }

    const effectiveMaxRetries = Math.min(
      5,
      Math.max(0, Number(body.maxRetries ?? campaign.max_retries ?? 2))
    );

    let leadsQuery = supabase
      .from("campaign_leads")
      .select("*")
      .eq("campaign_id", id)
      .order("created_at", { ascending: true });

    if (targetLeadId) {
      leadsQuery = leadsQuery.eq("id", targetLeadId);
    } else if (mode === "retry") {
      leadsQuery = leadsQuery
        .in("call_status", ["no_answer", "failed", "queued", "pending"])
        .lt("retry_count", effectiveMaxRetries);
    } else {
      leadsQuery = leadsQuery
        .in("call_status", ["pending", "queued"])
        .is("attempt_id", null);
    }

    const [{ data: client }, { data: agent }, { data: leads }, { data: dndRows }] =
      await Promise.all([
        supabase.from("clients").select("*").eq("id", campaign.client_id).single(),
        supabase.from("agents").select("*").eq("id", campaign.agent_id).single(),
        leadsQuery,
        supabase
          .from("dnd_opt_outs")
          .select("phone_e164")
          .eq("client_id", campaign.client_id),
      ]);

    if (!client || !agent) {
      return NextResponse.json(
        { error: "Client or Voice Agent missing for this campaign." },
        { status: 400 }
      );
    }
    if (client.status !== "active") {
      return NextResponse.json(
        { error: "Client workspace is paused or suspended. Contact AISORIGIN support." },
        { status: 403 }
      );
    }
    if (!agent.is_active || agent.connection_status === "Not Connected") {
      return NextResponse.json(
        {
          error:
            "Voice Agent is currently Not Connected / paused. Activate it in Voice Agents tab before dialing.",
        },
        { status: 409 }
      );
    }

    const orgId = client.sarvam_org_id || process.env.SARVAM_ORG_ID || "";
    const workspaceId = client.sarvam_workspace_id || process.env.SARVAM_WORKSPACE_ID || "";
    const apiKey = client.sarvam_api_key_enc || process.env.SARVAM_API_KEY || "";
    const appId = agent.sarvam_app_id || process.env.SARVAM_APP_ID || "";
    const connectionId = agent.sarvam_connection_id || process.env.SARVAM_CONNECTION_ID || "";
    const didNumber = agent.did_number || process.env.SARVAM_AGENT_PHONE_NUMBER || "";

    if (!orgId || !workspaceId || !apiKey || !appId || !didNumber) {
      return NextResponse.json(
        { error: "Missing Sarvam credentials or +91 agent number." },
        { status: 400 }
      );
    }

    let currentBalance = Number(client.wallet_balance_inr);
    const ratePerMin = Number(client.rate_per_min_inr);
    if (currentBalance < ratePerMin) {
      if (campaign.status === "running") {
        await supabase
          .from("campaigns")
          .update({ status: "paused", updated_at: new Date().toISOString() })
          .eq("id", id);
      }
      return NextResponse.json(
        {
          error: `Insufficient wallet balance (₹${currentBalance.toFixed(2)}). Top up credits in Wallet & Billing before dialing.`,
          pausedForBalance: true,
        },
        { status: 402 }
      );
    }

    const dndSet = new Set((dndRows || []).map((r) => r.phone_e164));
    const origin = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;
    const webhookUrl = origin.startsWith("https://")
      ? `${origin}/api/webhooks/sarvam?clientId=${client.id}`
      : undefined;

    let dispatched = 0;
    let dndBlocked = 0;
    let pausedForBalance = false;
    const failures: Array<{ phone: string; error: string }> = [];

    for (const lead of leads || []) {
      if (lead.call_status === "dnd_blocked" || dndSet.has(lead.phone_e164)) {
        dndBlocked += 1;
        await supabase
          .from("campaign_leads")
          .update({ call_status: "dnd_blocked" })
          .eq("id", lead.id);
        continue;
      }

      if (currentBalance < ratePerMin) {
        pausedForBalance = true;
        break;
      }

      const isRetry = Boolean(lead.attempt_id) || mode === "retry";
      const nextRetryCount = isRetry ? Number(lead.retry_count || 0) + 1 : Number(lead.retry_count || 0);

      const res = await triggerSingleOutboundCall({
        orgId,
        workspaceId,
        apiKey,
        appId,
        appVersion: agent.sarvam_app_version ?? 2,
        connectionId: connectionId || undefined,
        agentPhoneNumber: didNumber,
        userPhoneNumber: lead.phone_e164,
        webhookUrl,
        customContext: {
          customer_name: lead.lead_name || "Lead",
          campaign_name: campaign.name,
          retry_attempt: String(nextRetryCount),
        },
      });

      if (res.ok && res.attemptId) {
        dispatched += 1;
        // Reserve 1 pulse estimate locally during loop to avoid wallet overdraft on large batches
        currentBalance = Number((currentBalance - ratePerMin).toFixed(2));

        await supabase
          .from("campaign_leads")
          .update({
            attempt_id: res.attemptId,
            call_status: "queued",
            retry_count: nextRetryCount,
          })
          .eq("id", lead.id);

        await supabase.from("call_logs").insert({
          client_id: client.id,
          agent_id: agent.id,
          campaign_id: campaign.id,
          sarvam_attempt_id: res.attemptId,
          direction: "outbound",
          call_mode: "campaign",
          from_number: didNumber,
          to_number: lead.phone_e164,
          lead_name: lead.lead_name || "Lead",
          status: "queued",
        });
      } else {
        failures.push({ phone: lead.phone_e164, error: res.error || "Failed" });
        await supabase
          .from("campaign_leads")
          .update({ call_status: "failed", retry_count: nextRetryCount })
          .eq("id", lead.id);
      }

      // Gentle 250ms pacing to respect Sarvam concurrency limits
      if ((leads?.length || 0) > 1) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }

    await supabase
      .from("campaigns")
      .update({
        status: pausedForBalance ? "paused" : dispatched > 0 ? "running" : campaign.status,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);

    return NextResponse.json({
      ok: true,
      dispatched,
      dndBlocked,
      pausedForBalance,
      failed: failures.length,
      failures,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Dispatch failed." },
      { status: 500 }
    );
  }
}
