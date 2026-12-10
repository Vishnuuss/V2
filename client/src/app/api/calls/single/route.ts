import { NextRequest, NextResponse } from "next/server";
import { requireClientSession, resolveAuthorizedClientId } from "@/lib/client-auth";
import {
  calculatePulseBilling,
  isWithinTraiWindowIST,
  normalizeIndianPhone,
} from "@/lib/compliance";
import { getDemoDb } from "@/lib/demo-store";
import { mapCallLogRow } from "@/lib/mappers";
import { triggerSingleOutboundCall } from "@/lib/sarvam";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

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
      phoneNumber,
      leadName = "Prospect",
      customContext = {},
      bypassTraiWindow = false,
    } = body as {
      clientId: string;
      agentId: string;
      phoneNumber: string;
      leadName?: string;
      customContext?: Record<string, string>;
      bypassTraiWindow?: boolean;
    };
    const clientId = resolveAuthorizedClientId(session, rawClientId) || "";

    const normalizedPhone = normalizeIndianPhone(phoneNumber || "");
    if (!normalizedPhone) {
      return NextResponse.json(
        { error: "Invalid phone number. Enter a valid 10-digit Indian mobile or +91 number." },
        { status: 400 }
      );
    }

    if (!clientId || !agentId) {
      return NextResponse.json(
        { error: "clientId and agentId are required." },
        { status: 400 }
      );
    }

    const trai = isWithinTraiWindowIST("09:00", "19:00");
    if (!trai.allowed && !bypassTraiWindow) {
      return NextResponse.json(
        {
          error: `Blocked by TRAI calling window (09:00–19:00 IST). Current IST time is ${trai.currentTimeIst}. Enable test override only for consented test calls.`,
          traiBlocked: true,
        },
        { status: 403 }
      );
    }

    const supabase = getSupabaseAdmin();

    // LIVE MODE: Supabase + Sarvam Samvaad
    if (supabase) {
      const [{ data: client, error: clientErr }, { data: agent }, { data: dndHit }] =
        await Promise.all([
          supabase.from("clients").select("*").eq("id", clientId).single(),
          supabase
            .from("agents")
            .select("*")
            .eq("id", agentId)
            .eq("client_id", clientId)
            .single(),
          supabase
            .from("dnd_opt_outs")
            .select("id")
            .eq("client_id", clientId)
            .eq("phone_e164", normalizedPhone)
            .maybeSingle(),
        ]);

      if (clientErr || !client) {
        return NextResponse.json({ error: "Client workspace not found in Supabase." }, { status: 404 });
      }
      if (client.status !== "active") {
        return NextResponse.json(
          { error: "Client workspace is paused or suspended. Contact AISORIGIN support." },
          { status: 403 }
        );
      }
      if (Number(client.wallet_balance_inr) < Number(client.rate_per_min_inr)) {
        return NextResponse.json(
          { error: "Insufficient wallet balance for this client. Please top up credits." },
          { status: 402 }
        );
      }
      if (dndHit) {
        return NextResponse.json(
          { error: `${normalizedPhone} is on the client DND / Opt-Out list.` },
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
              "Selected Voice Agent is currently Not Connected / paused. Activate it in Voice Agents tab before dialing.",
          },
          { status: 409 }
        );
      }

      const orgId = client.sarvam_org_id || process.env.SARVAM_ORG_ID || "";
      const workspaceId = client.sarvam_workspace_id || process.env.SARVAM_WORKSPACE_ID || "";
      const apiKey = client.sarvam_api_key_enc || process.env.SARVAM_API_KEY || "";
      const appId = agent.sarvam_app_id || process.env.SARVAM_APP_ID || "";
      const didNumber = agent.did_number || process.env.SARVAM_AGENT_PHONE_NUMBER || "";

      if (!orgId || !workspaceId || !apiKey || !appId || !didNumber) {
        return NextResponse.json(
          { error: "Sarvam credentials or +91 agent number missing for this workspace." },
          { status: 400 }
        );
      }

      const origin = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;
      const sarvamRes = await triggerSingleOutboundCall({
        orgId,
        workspaceId,
        apiKey,
        appId,
        appVersion: agent.sarvam_app_version ?? Number(process.env.SARVAM_APP_VERSION || 2),
        connectionId: agent.sarvam_connection_id || process.env.SARVAM_CONNECTION_ID || undefined,
        agentPhoneNumber: didNumber,
        userPhoneNumber: normalizedPhone,
        webhookUrl: origin.startsWith("https://")
          ? `${origin}/api/webhooks/sarvam?clientId=${clientId}`
          : undefined,
        customContext: { customer_name: leadName, ...customContext },
      });

      if (!sarvamRes.ok) {
        return NextResponse.json({ error: sarvamRes.error }, { status: 502 });
      }

      const { data: insertedCall, error: logErr } = await supabase
        .from("call_logs")
        .insert({
          client_id: clientId,
          agent_id: agent?.id || null,
          sarvam_attempt_id: sarvamRes.attemptId,
          direction: "outbound",
          call_mode: "single",
          from_number: didNumber,
          to_number: normalizedPhone,
          lead_name: leadName,
          status: "queued",
        })
        .select()
        .single();

      if (logErr) {
        return NextResponse.json({ error: logErr.message }, { status: 500 });
      }

      return NextResponse.json({ mode: "live", call: mapCallLogRow(insertedCall) });
    }

    // DEMO MODE: Instant interactive prototype simulation
    const db = getDemoDb();
    const client = db.clients.find((c) => c.id === clientId);
    const agent = db.agents.find((a) => a.id === agentId && a.clientId === clientId) || db.agents[0];

    if (!client) {
      return NextResponse.json({ error: "Demo client not found." }, { status: 404 });
    }
    if ((db.dndOptOuts[client.id] || []).includes(normalizedPhone)) {
      return NextResponse.json(
        { error: `${normalizedPhone} is blocked by client DND / Opt-Out list.` },
        { status: 403 }
      );
    }
    if (client.walletBalanceInr < client.ratePerMinInr) {
      return NextResponse.json({ error: "Insufficient demo wallet balance." }, { status: 402 });
    }

    const simulatedDuration = 72; // 2 pulses -> ₹10.00 sell vs ₹7.80 COGS
    const billing = calculatePulseBilling(
      simulatedDuration,
      client.ratePerMinInr,
      client.estimatedCogsPerMinInr
    );

    const newCall = {
      id: `call_${Date.now()}`,
      clientId: client.id,
      agentId: agent.id,
      campaignId: null,
      sarvamAttemptId: `att_demo_${Date.now()}`,
      direction: "outbound" as const,
      callMode: "single" as const,
      fromNumber: agent.didNumber,
      toNumber: normalizedPhone,
      leadName,
      status: "completed" as const,
      durationSeconds: simulatedDuration,
      billedMinutes: billing.billedMinutes,
      cogsInr: billing.cogsInr,
      billedInr: billing.billedInr,
      disposition: "interested" as const,
      summary: `Simulated instant Telugu call to ${leadName} (${normalizedPhone}). Context: ${
        Object.values(customContext).join(", ") || "Standard intro"
      }.`,
      transcript: [
        {
          speaker: "agent" as const,
          text: `Namaskaram ${leadName} garu! ${client.name} nundi matladutunnanu. Mee enquiry gurinchi instant update kosam call chesanu.`,
          timestamp: "00:02",
        },
        {
          speaker: "customer" as const,
          text: "Avunu cheppandi, details WhatsApp lo pampinchandi, tomorrow evening call cheyandi.",
          timestamp: "00:14",
        },
      ],
      startedAt: new Date().toISOString(),
    };

    db.callLogs.unshift(newCall);
    client.walletBalanceInr = Number((client.walletBalanceInr - billing.billedInr).toFixed(2));
    db.transactions.unshift({
      id: `tx_${Date.now()}`,
      clientId: client.id,
      type: "call_debit",
      amountInr: -billing.billedInr,
      description: `Single call to ${leadName} (${billing.billedMinutes} pulse mins @ ₹${client.ratePerMinInr}/min)`,
      referenceId: newCall.sarvamAttemptId,
      createdAt: new Date().toISOString(),
    });

    return NextResponse.json({
      mode: "demo",
      call: newCall,
      walletBalanceInr: client.walletBalanceInr,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to initiate call." },
      { status: 500 }
    );
  }
}
