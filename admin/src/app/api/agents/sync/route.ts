import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession, writeAuditLog } from "@/lib/admin-auth";
import { fetchSarvamDeployments } from "@/lib/sarvam";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await req.json().catch(() => ({}))) as { defaultClientId?: string };
    const orgId = process.env.SARVAM_ORG_ID || "";
    const workspaceId = process.env.SARVAM_WORKSPACE_ID || "";
    const apiKey = process.env.SARVAM_API_KEY || "";

    if (!orgId || !workspaceId || !apiKey) {
      return NextResponse.json(
        { error: "Sarvam credentials are missing in environment variables." },
        { status: 400 }
      );
    }

    const depRes = await fetchSarvamDeployments({ orgId, workspaceId, apiKey });
    if (!depRes.ok) {
      return NextResponse.json({ error: depRes.error }, { status: 502 });
    }

    const supabase = getSupabaseAdmin();
    const { data: clients } = await supabase
      .from("clients")
      .select("id")
      .order("created_at", { ascending: true });

    const fallbackClientId = body.defaultClientId || clients?.[0]?.id;
    let synced = 0;
    const nowIso = new Date().toISOString();

    for (const dep of depRes.items) {
      const conn = dep.connection_configs?.[0];
      const phone = conn?.phone_numbers?.[0] || dep.phone_numbers?.[0] || "";
      if (!dep.app_id) continue;

      const isActive = dep.status === "active";
      const connectionStatus = isActive ? "Connected" : "Not Connected";
      const direction =
        dep.channel_direction === "inbound"
          ? "inbound"
          : dep.channel_direction === "outbound"
          ? "outbound"
          : "both";

      const { data: existing } = await supabase
        .from("agents")
        .select("id")
        .eq("sarvam_app_id", dep.app_id)
        .maybeSingle();

      const baseFields = {
        name: dep.name || dep.app_id,
        sarvam_app_version: dep.app_version,
        sarvam_connection_id: conn?.connection_id || null,
        did_number: phone || process.env.SARVAM_AGENT_PHONE_NUMBER || "+918064265529",
        direction,
        is_active: isActive,
      };

      if (existing) {
        const res = await supabase
          .from("agents")
          .update({
            ...baseFields,
            sarvam_deployment_id: dep.deployment_id,
            connection_status: connectionStatus,
            last_synced_at: nowIso,
          })
          .eq("id", existing.id);

        if (res.error && /column .* does not exist|schema cache/i.test(res.error.message)) {
          await supabase.from("agents").update(baseFields).eq("id", existing.id);
        }
        synced += 1;
      } else if (fallbackClientId) {
        const res = await supabase.from("agents").insert({
          client_id: fallbackClientId,
          sarvam_app_id: dep.app_id,
          language: "te-IN",
          sarvam_deployment_id: dep.deployment_id,
          connection_status: connectionStatus,
          last_synced_at: nowIso,
          ...baseFields,
        });
        if (res.error && /column .* does not exist|schema cache/i.test(res.error.message)) {
          await supabase.from("agents").insert({
            client_id: fallbackClientId,
            sarvam_app_id: dep.app_id,
            language: "te-IN",
            ...baseFields,
          });
        }
        synced += 1;
      }
    }

    await writeAuditLog({
      adminUserId: session.admin.id,
      adminEmail: session.admin.email,
      action: "SYNC_SARVAM_AGENTS",
      resourceType: "agent",
      details: { synced, remoteCount: depRes.items.length },
      ip: session.ip,
    });

    return NextResponse.json({ ok: true, synced, remoteCount: depRes.items.length });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Agent sync failed." },
      { status: 500 }
    );
  }
}
