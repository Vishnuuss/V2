import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession, writeAuditLog } from "@/lib/admin-auth";
import {
  fetchSarvamDeployments,
  updateSarvamDeployment,
  updateSarvamDeploymentStatus,
} from "@/lib/sarvam";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function GET(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  const [agentsRes, clientsRes] = await Promise.all([
    supabase.from("agents").select("*").order("created_at", { ascending: true }),
    supabase.from("clients").select("id, name, status"),
  ]);

  if (agentsRes.error) {
    return NextResponse.json({ error: agentsRes.error.message }, { status: 500 });
  }

  const clientMap = new Map<string, string>();
  for (const c of clientsRes.data || []) {
    clientMap.set(c.id, c.name);
  }

  const agents = (agentsRes.data || []).map((a) => ({
    id: a.id,
    clientId: a.client_id,
    ownerClientName: clientMap.get(a.client_id) || "Unassigned",
    name: a.name,
    didNumber: a.did_number,
    sarvamAppId: a.sarvam_app_id,
    sarvamAppVersion: Number(a.sarvam_app_version ?? 1),
    sarvamDeploymentId: a.sarvam_deployment_id || null,
    connectionStatus:
      a.connection_status === "Not Connected" || !a.is_active
        ? ("Not Connected" as const)
        : ("Connected" as const),
    lastSyncedAt: a.last_synced_at || null,
  }));

  return NextResponse.json({ agents });
}

export async function PATCH(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      id: string;
      clientId?: string;
      name?: string;
      connectionStatus?: "Connected" | "Not Connected";
    };

    if (!body.id) {
      return NextResponse.json({ error: "Agent id is required." }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data: existing, error: fetchErr } = await supabase
      .from("agents")
      .select("*")
      .eq("id", body.id)
      .single();

    if (fetchErr || !existing) {
      return NextResponse.json({ error: "Agent not found." }, { status: 404 });
    }

    const orgId = process.env.SARVAM_ORG_ID || "";
    const workspaceId = process.env.SARVAM_WORKSPACE_ID || "";
    const apiKey = process.env.SARVAM_API_KEY || "";

    let deploymentId: string | undefined = existing.sarvam_deployment_id || undefined;
    let sarvamSynced = false;

    if (orgId && workspaceId && apiKey) {
      if (!deploymentId) {
        const listRes = await fetchSarvamDeployments({ orgId, workspaceId, apiKey });
        if (listRes.ok) {
          const match =
            listRes.items.find((d) => d.app_id === existing.sarvam_app_id) ||
            listRes.items[0];
          if (match?.deployment_id) deploymentId = match.deployment_id;
        }
      }

      if (deploymentId) {
        if (body.name !== undefined) {
          const patchRes = await updateSarvamDeployment({
            orgId,
            workspaceId,
            deploymentId,
            apiKey,
            name: body.name.trim(),
          });
          if (patchRes.ok) sarvamSynced = true;
        }
        if (body.connectionStatus !== undefined) {
          const statusRes = await updateSarvamDeploymentStatus({
            orgId,
            workspaceId,
            deploymentId,
            apiKey,
            action: body.connectionStatus === "Connected" ? "active" : "pause",
          });
          if (statusRes.ok) sarvamSynced = true;
        }
      }
    }

    const baseUpdates: Record<string, unknown> = {};
    if (body.clientId !== undefined) baseUpdates.client_id = body.clientId;
    if (body.name !== undefined) baseUpdates.name = body.name.trim();
    if (body.connectionStatus !== undefined) {
      baseUpdates.is_active = body.connectionStatus === "Connected";
    }

    const extUpdates: Record<string, unknown> = {
      ...baseUpdates,
      ...(deploymentId ? { sarvam_deployment_id: deploymentId } : {}),
      ...(body.connectionStatus !== undefined
        ? { connection_status: body.connectionStatus }
        : {}),
      last_synced_at: new Date().toISOString(),
    };

    let { error: upErr } = await supabase
      .from("agents")
      .update(extUpdates)
      .eq("id", body.id);

    if (upErr && /column .* does not exist|schema cache/i.test(upErr.message)) {
      const retry = await supabase
        .from("agents")
        .update(baseUpdates)
        .eq("id", body.id);
      upErr = retry.error;
    }

    if (upErr) {
      return NextResponse.json({ error: upErr.message }, { status: 500 });
    }

    await writeAuditLog({
      adminUserId: session.admin.id,
      adminEmail: session.admin.email,
      action: "UPDATE_AGENT_STATUS",
      resourceType: "agent",
      resourceId: body.id,
      details: { ...baseUpdates, sarvamSynced },
      ip: session.ip,
    });

    return NextResponse.json({ ok: true, sarvamSynced });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update agent." },
      { status: 500 }
    );
  }
}
