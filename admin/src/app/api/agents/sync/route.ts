import { after, NextRequest, NextResponse } from "next/server";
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
    const defaultOrgId = process.env.SARVAM_ORG_ID || "";
    const defaultWorkspaceId = process.env.SARVAM_WORKSPACE_ID || "";
    const defaultApiKey = process.env.SARVAM_API_KEY || "";

    const supabase = getSupabaseAdmin();
    const { data: clients } = await supabase
      .from("clients")
      .select("id, sarvam_org_id, sarvam_workspace_id, sarvam_api_key_enc")
      .order("created_at", { ascending: true });

    const fallbackClientId = body.defaultClientId || clients?.[0]?.id;

    // Collect every unique (orgId, workspaceId, apiKey) across all clients + default env
    const targets = new Map<
      string,
      { orgId: string; workspaceId: string; apiKey: string; ownerClientId?: string }
    >();

    if (defaultOrgId && defaultWorkspaceId && defaultApiKey) {
      targets.set(`${defaultOrgId}:${defaultWorkspaceId}`, {
        orgId: defaultOrgId,
        workspaceId: defaultWorkspaceId,
        apiKey: defaultApiKey,
        ownerClientId: fallbackClientId,
      });
    }

    for (const c of clients || []) {
      const orgId = c.sarvam_org_id || defaultOrgId;
      const workspaceId = c.sarvam_workspace_id || "";
      const apiKey = c.sarvam_api_key_enc || defaultApiKey;
      if (orgId && workspaceId && apiKey) {
        const key = `${orgId}:${workspaceId}`;
        if (!targets.has(key)) {
          targets.set(key, { orgId, workspaceId, apiKey, ownerClientId: c.id });
        }
      }
    }

    if (targets.size === 0) {
      return NextResponse.json(
        { error: "Sarvam credentials are missing in environment variables or clients." },
        { status: 400 }
      );
    }

    let synced = 0;
    let remoteTotal = 0;
    const nowIso = new Date().toISOString();

    for (const target of targets.values()) {
      const depRes = await fetchSarvamDeployments({
        orgId: target.orgId,
        workspaceId: target.workspaceId,
        apiKey: target.apiKey,
      });
      if (!depRes.ok) continue;
      remoteTotal += depRes.items.length;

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

        // Match by sarvam_deployment_id first so multiple deployments sharing one app_id stay distinct
        let existing: { id: string } | null = null;
        if (dep.deployment_id) {
          const byDep = await supabase
            .from("agents")
            .select("id")
            .eq("sarvam_deployment_id", dep.deployment_id)
            .maybeSingle();
          existing = byDep.data;
        }
        if (!existing) {
          const byApp = await supabase
            .from("agents")
            .select("id")
            .eq("sarvam_app_id", dep.app_id)
            .limit(1)
            .maybeSingle();
          existing = byApp.data;
        }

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
        } else if (target.ownerClientId) {
          const res = await supabase.from("agents").insert({
            client_id: target.ownerClientId,
            sarvam_app_id: dep.app_id,
            language: "te-IN",
            sarvam_deployment_id: dep.deployment_id,
            connection_status: connectionStatus,
            last_synced_at: nowIso,
            ...baseFields,
          });
          if (res.error && /column .* does not exist|schema cache/i.test(res.error.message)) {
            await supabase.from("agents").insert({
              client_id: target.ownerClientId,
              sarvam_app_id: dep.app_id,
              language: "te-IN",
              ...baseFields,
            });
          }
          synced += 1;
        }
      }
    }

    after(() =>
      writeAuditLog({
        adminUserId: session.admin.id,
        adminEmail: session.admin.email,
        action: "SYNC_SARVAM_AGENTS",
        resourceType: "agent",
        details: { synced, remoteCount: remoteTotal, workspacesScanned: targets.size },
        ip: session.ip,
      })
    );

    return NextResponse.json({ ok: true, synced, remoteCount: remoteTotal });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Agent sync failed." },
      { status: 500 }
    );
  }
}
