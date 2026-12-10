import { NextRequest, NextResponse } from "next/server";
import { requireClientSession } from "@/lib/client-auth";
import { getDemoDb } from "@/lib/demo-store";
import { mapCallLogRow, mapCampaignRow } from "@/lib/mappers";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const supabase = getSupabaseAdmin();

  if (supabase) {
    const [cmpRes, leadsRes, callsRes] = await Promise.all([
      supabase.from("campaigns").select("*").eq("id", id).single(),
      supabase
        .from("campaign_leads")
        .select("*")
        .eq("campaign_id", id)
        .order("created_at", { ascending: true })
        .range(0, 4999),
      supabase
        .from("call_logs")
        .select("*")
        .eq("campaign_id", id)
        .order("created_at", { ascending: false })
        .range(0, 4999),
    ]);

    if (cmpRes.error || !cmpRes.data) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }
    if (!session.isMasterOwner && session.clientId && cmpRes.data.client_id !== session.clientId) {
      return NextResponse.json({ error: "Forbidden for this workspace." }, { status: 403 });
    }

    const mappedCalls = (callsRes.data || []).map(mapCallLogRow);
    const callByAttempt = new Map<string, (typeof mappedCalls)[number]>();
    const callByPhone = new Map<string, (typeof mappedCalls)[number]>();
    for (const c of mappedCalls) {
      if (c.sarvamAttemptId && !callByAttempt.has(c.sarvamAttemptId)) {
        callByAttempt.set(c.sarvamAttemptId, c);
      }
      if (c.toNumber && !callByPhone.has(c.toNumber)) {
        callByPhone.set(c.toNumber, c);
      }
    }

    const maxRetries = Number(cmpRes.data.max_retries ?? 2);
    const leads = (leadsRes.data || []).map((l) => {
      const matchedCall =
        (l.attempt_id ? callByAttempt.get(l.attempt_id) : undefined) ||
        callByPhone.get(l.phone_e164);

      const isConnected =
        l.call_status === "connected" || matchedCall?.status === "completed";
      const normalizedStatus: "Connected" | "Not Connected" = isConnected
        ? "Connected"
        : "Not Connected";
      const isDnd = l.call_status === "dnd_blocked";

      return {
        id: l.id,
        leadName: l.lead_name || "Lead",
        phoneE164: l.phone_e164,
        callStatus: normalizedStatus,
        isDnd,
        attemptId: l.attempt_id,
        retryCount: Number(l.retry_count ?? 0),
        createdAt: l.created_at,
        callDetails: matchedCall
          ? {
              status: matchedCall.status,
              durationSeconds: matchedCall.durationSeconds,
              billedMinutes: matchedCall.billedMinutes,
              billedInr: matchedCall.billedInr,
              disposition: matchedCall.disposition,
              summary: matchedCall.summary,
              recordingUrl: matchedCall.recordingUrl,
              transcript: matchedCall.transcript,
            }
          : null,
      };
    });

    const connectedCount = leads.filter((l) => l.callStatus === "Connected").length;
    const notConnectedCount = leads.length - connectedCount;
    const retryEligible = leads.filter(
      (l) => l.callStatus === "Not Connected" && !l.isDnd && l.retryCount < maxRetries
    ).length;

    const stats = {
      total: leads.length,
      connected: connectedCount,
      notConnected: notConnectedCount,
      retryEligible,
    };

    return NextResponse.json({
      mode: "live",
      campaign: mapCampaignRow(cmpRes.data),
      stats,
      leads,
      calls: mappedCalls,
    });
  }

  const db = getDemoDb();
  const campaign = db.campaigns.find((c) => c.id === id);
  if (!campaign) {
    return NextResponse.json({ error: "Demo campaign not found." }, { status: 404 });
  }
  const calls = db.callLogs.filter((l) => l.campaignId === id);
  const leads = calls.map((c, idx) => ({
    id: `lead_${idx}`,
    leadName: c.leadName,
    phoneE164: c.toNumber,
    callStatus: c.status === "completed" ? ("Connected" as const) : ("Not Connected" as const),
    isDnd: false,
    attemptId: c.sarvamAttemptId,
    retryCount: 0,
    createdAt: c.startedAt,
    callDetails: {
      status: c.status,
      durationSeconds: c.durationSeconds,
      billedMinutes: c.billedMinutes,
      billedInr: c.billedInr,
      disposition: c.disposition,
      summary: c.summary,
      recordingUrl: c.recordingUrl,
      transcript: c.transcript,
    },
  }));

  const connectedCount = leads.filter((l) => l.callStatus === "Connected").length;
  return NextResponse.json({
    mode: "demo",
    campaign,
    stats: {
      total: leads.length,
      connected: connectedCount,
      notConnected: leads.length - connectedCount,
      retryEligible: leads.filter(
        (l) => l.callStatus === "Not Connected" && l.retryCount < (campaign.maxRetries ?? 2)
      ).length,
    },
    leads,
    calls,
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const { status, maxRetries } = (await req.json()) as {
    status?: "paused" | "running" | "completed" | "cancelled";
    maxRetries?: number;
  };

  const supabase = getSupabaseAdmin();
  if (supabase) {
    if (!session.isMasterOwner && session.clientId) {
      const { data: existing } = await supabase
        .from("campaigns")
        .select("client_id")
        .eq("id", id)
        .maybeSingle();
      if (!existing) {
        return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
      }
      if (existing.client_id !== session.clientId) {
        return NextResponse.json({ error: "Forbidden for this workspace." }, { status: 403 });
      }
    }
    const baseUpdates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (status) baseUpdates.status = status;
    const extUpdates =
      maxRetries !== undefined
        ? { ...baseUpdates, max_retries: Math.min(5, Math.max(0, Number(maxRetries))) }
        : baseUpdates;

    let { data, error } = await supabase
      .from("campaigns")
      .update(extUpdates)
      .eq("id", id)
      .select()
      .single();

    if (error && /column .*max_retries.* does not exist|schema cache/i.test(error.message)) {
      const retry = await supabase
        .from("campaigns")
        .update(baseUpdates)
        .eq("id", id)
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, campaign: mapCampaignRow(data) });
  }

  const db = getDemoDb();
  const cmp = db.campaigns.find((c) => c.id === id);
  if (cmp) {
    if (status) cmp.status = status;
    if (maxRetries !== undefined) cmp.maxRetries = Math.min(5, Math.max(0, Number(maxRetries)));
  }
  return NextResponse.json({ ok: true, campaign: cmp });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const supabase = getSupabaseAdmin();
  if (supabase) {
    if (!session.isMasterOwner && session.clientId) {
      const { data: existing } = await supabase
        .from("campaigns")
        .select("client_id")
        .eq("id", id)
        .maybeSingle();
      if (!existing) {
        return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
      }
      if (existing.client_id !== session.clientId) {
        return NextResponse.json({ error: "Forbidden for this workspace." }, { status: 403 });
      }
    }
    const { error } = await supabase.from("campaigns").delete().eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  const db = getDemoDb();
  db.campaigns = db.campaigns.filter((c) => c.id !== id);
  return NextResponse.json({ ok: true });
}
