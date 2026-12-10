import { NextRequest, NextResponse } from "next/server";
import { requireClientSession, resolveAuthorizedClientId } from "@/lib/client-auth";
import { fetchSarvamDeployments } from "@/lib/sarvam";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Pulls latest deployment state from Sarvam Samvaad -> updates local Supabase agents
 * ONLY for agents assigned to this client (client-facing view never creates unowned agents
 * unless matching client's assigned Sarvam deployment).
 */
export async function POST(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { clientId: rawClientId } = (await req.json()) as { clientId: string };
    const clientId = resolveAuthorizedClientId(session, rawClientId) || "";
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json({ mode: "demo", synced: 0 });
    }

    const { data: client } = await supabase
      .from("clients")
      .select("*")
      .eq("id", clientId)
      .single();

    if (!client) {
      return NextResponse.json({ error: "Client not found." }, { status: 404 });
    }

    const orgId = client.sarvam_org_id || process.env.SARVAM_ORG_ID || "";
    const workspaceId = client.sarvam_workspace_id || process.env.SARVAM_WORKSPACE_ID || "";
    const apiKey = client.sarvam_api_key_enc || process.env.SARVAM_API_KEY || "";

    if (!orgId || !workspaceId || !apiKey) {
      return NextResponse.json({ error: "Missing Sarvam workspace credentials." }, { status: 400 });
    }

    const depRes = await fetchSarvamDeployments({ orgId, workspaceId, apiKey });
    if (!depRes.ok) {
      return NextResponse.json({ error: depRes.error }, { status: 502 });
    }

    const { data: assignedAgents } = await supabase
      .from("agents")
      .select("*")
      .eq("client_id", clientId);

    let updated = 0;
    const nowIso = new Date().toISOString();

    for (const agt of assignedAgents || []) {
      const dep =
        depRes.items.find((d) => agt.sarvam_deployment_id && d.deployment_id === agt.sarvam_deployment_id) ||
        depRes.items.find((d) => d.app_id === agt.sarvam_app_id);

      if (!dep) continue;

      const conn = dep.connection_configs?.[0];
      const phone = conn?.phone_numbers?.[0] || dep.phone_numbers?.[0] || agt.did_number;
      const direction =
        dep.channel_direction === "inbound"
          ? "inbound"
          : dep.channel_direction === "outbound"
          ? "outbound"
          : "both";
      const isActive = dep.status === "active";
      const connectionStatus = isActive ? "Connected" : "Not Connected";

      const baseUpdate = {
        name: dep.name || agt.name,
        sarvam_app_version: dep.app_version,
        sarvam_connection_id: conn?.connection_id || agt.sarvam_connection_id || null,
        did_number: phone,
        direction,
        is_active: isActive,
      };

      const extUpdate = {
        ...baseUpdate,
        sarvam_deployment_id: dep.deployment_id,
        connection_status: connectionStatus,
        ...(dep.inbound_config
          ? {
              inbound_schedule_json: {
                startTimeIst: dep.inbound_config.operating_hours_start || "09:00",
                endTimeIst: dep.inbound_config.operating_hours_end || "19:00",
                timezone: dep.inbound_config.timezone || "Asia/Kolkata",
              },
            }
          : {}),
        last_synced_at: nowIso,
      };

      const res = await supabase.from("agents").update(extUpdate).eq("id", agt.id);
      if (res.error && /column .* does not exist|schema cache/i.test(res.error.message)) {
        await supabase.from("agents").update(baseUpdate).eq("id", agt.id);
      }
      updated += 1;
    }

    return NextResponse.json({
      ok: true,
      synced: updated,
      totalRemoteDeployments: depRes.items.length,
      syncedAt: nowIso,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Agent sync failed." },
      { status: 500 }
    );
  }
}
