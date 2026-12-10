import { NextRequest, NextResponse } from "next/server";
import { requireClientSession, resolveAuthorizedClientId } from "@/lib/client-auth";
import { isWithinTraiWindowIST, normalizeIndianPhone } from "@/lib/compliance";
import { getDemoDb } from "@/lib/demo-store";
import { mapCampaignRow } from "@/lib/mappers";
import { createSarvamCampaign, triggerSingleOutboundCall } from "@/lib/sarvam";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export async function GET(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const clientId = resolveAuthorizedClientId(
    session,
    req.nextUrl.searchParams.get("clientId")
  );
  const supabase = getSupabaseAdmin();

  if (supabase) {
    let query = supabase
      .from("campaigns")
      .select("*")
      .order("created_at", { ascending: false });
    if (clientId) query = query.eq("client_id", clientId);
    const { data, error } = await query;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ mode: "live", campaigns: (data || []).map(mapCampaignRow) });
  }

  const db = getDemoDb();
  const campaigns = clientId
    ? db.campaigns.filter((c) => c.clientId === clientId)
    : db.campaigns;
  return NextResponse.json({ mode: "demo", campaigns });
}

export async function POST(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await req.json();
      const {
        clientId: rawClientId,
        agentId,
        name,
        windowStartIst = "09:00",
        windowEndIst = "19:00",
        maxRetries = 2,
        dispatchImmediately = true,
        bypassTraiWindow = false,
        leads = [],
      } = body as {
        clientId: string;
        agentId: string;
        name: string;
        windowStartIst?: string;
        windowEndIst?: string;
        maxRetries?: number;
        dispatchImmediately?: boolean;
        bypassTraiWindow?: boolean;
        leads: Array<{ name?: string; phone: string; variables?: Record<string, string> }>;
      };
      const clientId = resolveAuthorizedClientId(session, rawClientId) || "";
      const safeMaxRetries = Math.min(5, Math.max(0, Number(maxRetries ?? 2)));

    if (!clientId || !agentId) {
      return NextResponse.json(
        { error: "clientId and agentId are required." },
        { status: 400 }
      );
    }

    if (!name?.trim() || !leads.length) {
      return NextResponse.json(
        { error: "Campaign name and at least one valid lead are required." },
        { status: 400 }
      );
    }

    // Deduplicate & normalize Indian phone numbers
    const seen = new Set<string>();
    const normalizedLeads: Array<{ name: string; phone: string; variables: Record<string, string> }> = [];

    for (const row of leads) {
      const e164 = normalizeIndianPhone(row.phone || "");
      if (e164 && !seen.has(e164)) {
        seen.add(e164);
        normalizedLeads.push({
          name: row.name || "Lead",
          phone: e164,
          variables: { customer_name: row.name || "Lead", ...(row.variables || {}) },
        });
      }
    }

    if (!normalizedLeads.length) {
      return NextResponse.json(
        { error: "No valid +91 or 10-digit Indian phone numbers found in upload." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();

    if (supabase) {
      const [{ data: client }, { data: agent }, { data: dndRows }] = await Promise.all([
        supabase.from("clients").select("*").eq("id", clientId).single(),
        supabase
          .from("agents")
          .select("*")
          .eq("id", agentId)
          .eq("client_id", clientId)
          .single(),
        supabase
          .from("dnd_opt_outs")
          .select("phone_e164")
          .eq("client_id", clientId),
      ]);

      if (!client) {
        return NextResponse.json({ error: "Client workspace not found." }, { status: 404 });
      }
      if (client.status !== "active") {
        return NextResponse.json(
          { error: "Client workspace is paused or suspended. Contact AISORIGIN support." },
          { status: 403 }
        );
      }
      if (!agent) {
        return NextResponse.json(
          { error: "Selected Voice Agent not found for this workspace." },
          { status: 404 }
        );
      }
      if (!agent.is_active || agent.connection_status === "Not Connected") {
        return NextResponse.json(
          {
            error:
              "Selected Voice Agent is currently Not Connected / paused. Activate it in Voice Agents tab before launching.",
          },
          { status: 409 }
        );
      }

      const dndSet = new Set((dndRows || []).map((r) => r.phone_e164));
      const cleanLeads = normalizedLeads.filter((l) => !dndSet.has(l.phone));
      const dndSkipped = normalizedLeads.length - cleanLeads.length;

      let currentBalance = Number(client.wallet_balance_inr);
      const ratePerMin = Number(client.rate_per_min_inr);
      if (dispatchImmediately && cleanLeads.length > 0 && currentBalance < ratePerMin) {
        return NextResponse.json(
          {
            error: `Insufficient wallet balance to launch outbound campaign. Minimum 1 pulse (₹${ratePerMin}/min) required.`,
          },
          { status: 402 }
        );
      }

      const orgId = client.sarvam_org_id || process.env.SARVAM_ORG_ID || "";
      const workspaceId = client.sarvam_workspace_id || process.env.SARVAM_WORKSPACE_ID || "";
      const apiKey = client.sarvam_api_key_enc || process.env.SARVAM_API_KEY || "";
      const didNumber = agent.did_number || process.env.SARVAM_AGENT_PHONE_NUMBER || "";
      const appId = agent.sarvam_app_id || process.env.SARVAM_APP_ID || "";

      if (!orgId || !workspaceId || !apiKey || !appId || !didNumber) {
        return NextResponse.json(
          { error: "Sarvam workspace credentials or +91 DID missing for this agent." },
          { status: 400 }
        );
      }

      const windowCheck = isWithinTraiWindowIST(windowStartIst, windowEndIst);
      const shouldDispatchNow =
        dispatchImmediately &&
        cleanLeads.length > 0 &&
        (windowCheck.allowed || bypassTraiWindow);
      const traiDeferred =
        dispatchImmediately &&
        cleanLeads.length > 0 &&
        !windowCheck.allowed &&
        !bypassTraiWindow;

      let sarvamCampaignId: string | undefined;
      let sarvamWarning: string | undefined;

      if (shouldDispatchNow) {
        const res = await createSarvamCampaign({
          orgId,
          workspaceId,
          apiKey,
          name,
          appId,
          appVersion: agent.sarvam_app_version ?? 2,
          connectionId: agent.sarvam_connection_id || process.env.SARVAM_CONNECTION_ID || undefined,
          agentPhoneNumber: didNumber,
          windowStartIst,
          windowEndIst,
          leads: cleanLeads,
        });
        if (res.ok) {
          sarvamCampaignId = res.campaignId;
        } else {
          sarvamWarning = res.error;
        }
      }

      const baseInsert = {
        client_id: clientId,
        agent_id: agentId,
        name,
        sarvam_campaign_id: sarvamCampaignId,
        status: "scheduled",
        window_start_ist: windowStartIst,
        window_end_ist: windowEndIst,
        total_leads: normalizedLeads.length,
        dnd_skipped_leads: dndSkipped,
      };

      let { data: campaign, error: cmpErr } = await supabase
        .from("campaigns")
        .insert({ ...baseInsert, max_retries: safeMaxRetries })
        .select()
        .single();

      if (cmpErr && /column .*max_retries.* does not exist|schema cache/i.test(cmpErr.message)) {
        const fallback = await supabase
          .from("campaigns")
          .insert(baseInsert)
          .select()
          .single();
        campaign = fallback.data;
        cmpErr = fallback.error;
      }

      if (cmpErr) return NextResponse.json({ error: cmpErr.message }, { status: 500 });

      const { data: insertedLeads } = await supabase
        .from("campaign_leads")
        .insert(
          normalizedLeads.map((l) => ({
            campaign_id: campaign.id,
            client_id: clientId,
            lead_name: l.name,
            phone_e164: l.phone,
            variables_json: l.variables,
            dnd_checked: true,
            call_status: dndSet.has(l.phone) ? "dnd_blocked" : "queued",
          }))
        )
        .select();

      let dispatchedCount = 0;
      let pausedForBalance = false;

      if (shouldDispatchNow) {
        const origin = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;
        const webhookUrl = origin.startsWith("https://")
          ? `${origin}/api/webhooks/sarvam?clientId=${clientId}`
          : undefined;

        const queuedLeads = (insertedLeads || []).filter((l) => l.call_status === "queued");
        for (const leadRow of queuedLeads) {
          if (currentBalance < ratePerMin) {
            pausedForBalance = true;
            break;
          }

          const outRes = await triggerSingleOutboundCall({
            orgId,
            workspaceId,
            apiKey,
            appId,
            appVersion: agent.sarvam_app_version ?? 2,
            connectionId: agent.sarvam_connection_id || process.env.SARVAM_CONNECTION_ID || undefined,
            agentPhoneNumber: didNumber,
            userPhoneNumber: leadRow.phone_e164,
            webhookUrl,
            customContext: {
              customer_name: leadRow.lead_name || "Lead",
              campaign_name: name,
            },
          });

          if (outRes.ok && outRes.attemptId) {
            dispatchedCount += 1;
            currentBalance = Number((currentBalance - ratePerMin).toFixed(2));
            await Promise.all([
              supabase
                .from("campaign_leads")
                .update({ attempt_id: outRes.attemptId, call_status: "queued" })
                .eq("id", leadRow.id),
              supabase.from("call_logs").insert({
                client_id: clientId,
                agent_id: agent.id,
                campaign_id: campaign.id,
                sarvam_attempt_id: outRes.attemptId,
                direction: "outbound",
                call_mode: "campaign",
                from_number: didNumber,
                to_number: leadRow.phone_e164,
                lead_name: leadRow.lead_name || "Lead",
                status: "queued",
              }),
            ]);
          } else {
            sarvamWarning = outRes.error || sarvamWarning;
            await supabase
              .from("campaign_leads")
              .update({ call_status: "failed" })
              .eq("id", leadRow.id);
          }

          if (queuedLeads.length > 1) {
            await new Promise((r) => setTimeout(r, 200));
          }
        }

        const nextStatus = pausedForBalance
          ? "paused"
          : dispatchedCount > 0
          ? "running"
          : campaign.status;
        if (nextStatus !== campaign.status) {
          await supabase
            .from("campaigns")
            .update({ status: nextStatus })
            .eq("id", campaign.id);
          campaign.status = nextStatus;
        }
      }

      return NextResponse.json({
        mode: "live",
        campaign: mapCampaignRow(campaign),
        dispatchedCount,
        pausedForBalance,
        traiDeferred,
        traiWindowCurrentIst: windowCheck.currentTimeIst,
        ...(sarvamWarning ? { sarvamWarning } : {}),
      });
    }

    // DEMO MODE
    const db = getDemoDb();
    const dndSet = new Set(db.dndOptOuts[clientId] || []);
    const dndSkipped = normalizedLeads.filter((l) => dndSet.has(l.phone)).length;

    const newCampaign = {
      id: `cmp_${Date.now()}`,
      clientId,
      agentId,
      name: name.trim(),
      sarvamCampaignId: `scmp_demo_${Date.now()}`,
      status: "running" as const,
      windowStartIst,
      windowEndIst,
      maxRetries: safeMaxRetries,
      totalLeads: normalizedLeads.length,
      dndSkippedLeads: dndSkipped,
      completedLeads: 0,
      connectedLeads: 0,
      createdAt: new Date().toISOString(),
    };

    db.campaigns.unshift(newCampaign);
    return NextResponse.json({ mode: "demo", campaign: newCampaign });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to launch campaign." },
      { status: 500 }
    );
  }
}
