import { NextRequest, NextResponse } from "next/server";
import { isWithinTraiWindowIST, normalizeIndianPhone } from "@/lib/compliance";
import { triggerSingleOutboundCall } from "@/lib/sarvam";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Service 1: Instant Lead Calling (<5s Speed-to-Lead Webhook)
 * Triggered externally by Meta Lead Ads, Google Forms, Zapier, Make, n8n, or client CRM.
 * Auth: `x-aisorigin-key: ais_live_...` header (or Authorization Bearer / ?token=).
 */
export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const bearer = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const apiToken =
      req.headers.get("x-aisorigin-key")?.trim() ||
      bearer ||
      req.nextUrl.searchParams.get("token")?.trim() ||
      "";

    if (!apiToken || !apiToken.startsWith("ais_")) {
      return NextResponse.json(
        { error: "Unauthorized — valid x-aisorigin-key required." },
        { status: 401 }
      );
    }

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json({ error: "Supabase service unavailable." }, { status: 503 });
    }

    const { data: client, error: cliErr } = await supabase
      .from("clients")
      .select("*")
      .eq("instant_webhook_key", apiToken)
      .maybeSingle();

    if (cliErr) {
      if (/instant_webhook_key|schema cache|does not exist/i.test(cliErr.message)) {
        return NextResponse.json(
          { error: "Apply multi_tenant_agency_migration.sql first to enable Instant Lead Webhooks." },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: cliErr.message }, { status: 500 });
    }

    if (!client) {
      return NextResponse.json({ error: "Invalid webhook token." }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      name?: string;
      leadName?: string;
      phone?: string;
      phoneNumber?: string;
      source?: string;
      agentId?: string;
      enforceTraiWindow?: boolean;
      context?: Record<string, string>;
    };

    const rawPhone = body.phone || body.phoneNumber || "";
    const normalizedPhone = normalizeIndianPhone(rawPhone);
    const leadName = (body.name || body.leadName || "Website Lead").trim().slice(0, 80);
    const source = (body.source || "instant_webhook").trim().slice(0, 64);

    if (!normalizedPhone) {
      return NextResponse.json(
        { error: "Valid +91 or 10-digit Indian phone number is required." },
        { status: 400 }
      );
    }

    const logInstantEvent = async (
      status: "queued" | "blocked_dnd" | "blocked_balance" | "blocked_trai" | "blocked_agent" | "failed",
      agentId: string | null,
      attemptId?: string,
      errorMessage?: string
    ) => {
      await supabase.from("instant_lead_events").insert({
        client_id: client.id,
        agent_id: agentId,
        lead_name: leadName,
        phone_e164: normalizedPhone,
        source,
        custom_context_json: body.context || {},
        status,
        attempt_id: attemptId || null,
        error_message: errorMessage || null,
      });
    };

    if (client.status !== "active") {
      await logInstantEvent("failed", null, undefined, "Client workspace is paused/suspended.");
      return NextResponse.json({ error: "Workspace is paused or suspended." }, { status: 403 });
    }

    if (body.enforceTraiWindow) {
      const trai = isWithinTraiWindowIST("09:00", "19:00");
      if (!trai.allowed) {
        const msg = `Blocked by TRAI window (current IST ${trai.currentTimeIst}).`;
        await logInstantEvent("blocked_trai", null, undefined, msg);
        return NextResponse.json({ error: msg, traiBlocked: true }, { status: 403 });
      }
    }

    if (Number(client.wallet_balance_inr) < Number(client.rate_per_min_inr)) {
      const msg = "Insufficient wallet balance for instant lead call.";
      await logInstantEvent("blocked_balance", null, undefined, msg);
      return NextResponse.json({ error: msg }, { status: 402 });
    }

    const [{ data: dndHit }, { data: agentRows }] = await Promise.all([
      supabase
        .from("dnd_opt_outs")
        .select("id")
        .eq("client_id", client.id)
        .eq("phone_e164", normalizedPhone)
        .maybeSingle(),
      supabase
        .from("agents")
        .select("*")
        .eq("client_id", client.id)
        .order("created_at", { ascending: true }),
    ]);

    if (dndHit) {
      const msg = `${normalizedPhone} is on the client DND opt-out list.`;
      await logInstantEvent("blocked_dnd", null, undefined, msg);
      return NextResponse.json({ error: msg }, { status: 403 });
    }

    const agent =
      (body.agentId && (agentRows || []).find((a) => a.id === body.agentId)) ||
      (agentRows || []).find(
        (a) =>
          a.is_active &&
          a.connection_status !== "Not Connected" &&
          (a.direction === "outbound" || a.direction === "both")
      ) ||
      (agentRows || []).find((a) => a.is_active && a.connection_status !== "Not Connected");

    if (!agent) {
      const msg = "No active Voice Agent available for this workspace.";
      await logInstantEvent("blocked_agent", null, undefined, msg);
      return NextResponse.json({ error: msg }, { status: 409 });
    }

    const orgId = client.sarvam_org_id || process.env.SARVAM_ORG_ID || "";
    const workspaceId = client.sarvam_workspace_id || process.env.SARVAM_WORKSPACE_ID || "";
    const apiKey = client.sarvam_api_key_enc || process.env.SARVAM_API_KEY || "";
    const appId = agent.sarvam_app_id || "";
    const didNumber = agent.did_number || "";

    if (!orgId || !workspaceId || !apiKey || !appId || !didNumber) {
      const msg = "Missing Sarvam workspace or DID configuration.";
      await logInstantEvent("failed", agent.id, undefined, msg);
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const origin = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;
    const sarvamRes = await triggerSingleOutboundCall({
      orgId,
      workspaceId,
      apiKey,
      appId,
      appVersion: agent.sarvam_app_version ?? 2,
      connectionId: agent.sarvam_connection_id || process.env.SARVAM_CONNECTION_ID || undefined,
      agentPhoneNumber: didNumber,
      userPhoneNumber: normalizedPhone,
      webhookUrl: origin.startsWith("https://")
        ? `${origin}/api/webhooks/sarvam?clientId=${client.id}`
        : undefined,
      customContext: {
        customer_name: leadName,
        lead_source: source,
        ...(body.context || {}),
      },
    });

    if (!sarvamRes.ok) {
      await logInstantEvent("failed", agent.id, undefined, sarvamRes.error || "Sarvam outbound error");
      return NextResponse.json({ error: sarvamRes.error || "Failed to place instant call." }, { status: 502 });
    }

    await Promise.all([
      supabase.from("call_logs").insert({
        client_id: client.id,
        agent_id: agent.id,
        sarvam_attempt_id: sarvamRes.attemptId,
        direction: "outbound",
        call_mode: "single",
        from_number: didNumber,
        to_number: normalizedPhone,
        lead_name: leadName,
        status: "queued",
      }),
      logInstantEvent("queued", agent.id, sarvamRes.attemptId),
    ]);

    return NextResponse.json({
      ok: true,
      attemptId: sarvamRes.attemptId,
      phone: normalizedPhone,
      leadName,
      source,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Instant lead webhook failed." },
      { status: 500 }
    );
  }
}
