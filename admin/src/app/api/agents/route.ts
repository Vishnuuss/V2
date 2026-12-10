import { after, NextRequest, NextResponse } from "next/server";
import { requireAdminSession, writeAuditLog } from "@/lib/admin-auth";
import {
  createSarvamDeployment,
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
    direction: a.direction || "both",
    language: a.language || "te-IN",
    connectionStatus:
      a.connection_status === "Not Connected" || !a.is_active
        ? ("Not Connected" as const)
        : ("Connected" as const),
    lastSyncedAt: a.last_synced_at || null,
  }));

  return NextResponse.json({ agents });
}

export async function POST(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      clientId: string;
      name: string;
      sarvamAppId: string;
      sarvamAppVersion?: number;
      didNumber: string;
      direction?: "inbound" | "outbound" | "both";
      language?: string;
      sarvamConnectionId?: string;
      sarvamDeploymentId?: string;
      createRemoteDeployment?: boolean;
    };

    if (!body.clientId || !body.name?.trim() || !body.sarvamAppId?.trim() || !body.didNumber?.trim()) {
      return NextResponse.json(
        { error: "Client, Agent Name, Sarvam App ID, and +91 DID Number are required." },
        { status: 400 }
      );
    }

    const digits = body.didNumber.replace(/\D/g, "");
    const normalizedDid =
      digits.length === 10
        ? `+91${digits}`
        : digits.length === 12 && digits.startsWith("91")
        ? `+${digits}`
        : body.didNumber.trim().startsWith("+")
        ? body.didNumber.trim()
        : `+${digits}`;

    const supabase = getSupabaseAdmin();
    const { data: client } = await supabase
      .from("clients")
      .select("id, name, sarvam_org_id, sarvam_workspace_id, sarvam_api_key_enc")
      .eq("id", body.clientId)
      .maybeSingle();

    if (!client) {
      return NextResponse.json({ error: "Target client not found." }, { status: 404 });
    }

    const orgId = client.sarvam_org_id || process.env.SARVAM_ORG_ID || "";
    const workspaceId = client.sarvam_workspace_id || process.env.SARVAM_WORKSPACE_ID || "";
    const apiKey = client.sarvam_api_key_enc || process.env.SARVAM_API_KEY || "";

    let deploymentId = body.sarvamDeploymentId?.trim() || undefined;
    let connectionId = body.sarvamConnectionId?.trim() || undefined;
    const appVersion = Math.max(1, Number(body.sarvamAppVersion || 1));
    const direction = body.direction || "both";
    let sarvamWarning: string | undefined;

    if (orgId && workspaceId && apiKey) {
      if (body.createRemoteDeployment) {
        const depCreate = await createSarvamDeployment({
          orgId,
          workspaceId,
          apiKey,
          name: body.name.trim(),
          appId: body.sarvamAppId.trim(),
          appVersion,
          didNumber: normalizedDid,
          direction,
        });
        if (depCreate.ok && depCreate.deploymentId) {
          deploymentId = depCreate.deploymentId;
        } else if (depCreate.error) {
          sarvamWarning = depCreate.error;
        }
      }

      if (!deploymentId || !connectionId) {
        const listRes = await fetchSarvamDeployments({ orgId, workspaceId, apiKey });
        if (listRes.ok) {
          const match = listRes.items.find((d) => d.app_id === body.sarvamAppId.trim());
          if (match) {
            deploymentId = deploymentId || match.deployment_id;
            connectionId =
              connectionId || match.connection_configs?.[0]?.connection_id || undefined;
          }
        }
      }
    }

    const baseInsert = {
      client_id: body.clientId,
      name: body.name.trim(),
      language: body.language?.trim() || "te-IN",
      sarvam_app_id: body.sarvamAppId.trim(),
      sarvam_app_version: appVersion,
      sarvam_connection_id: connectionId || null,
      did_number: normalizedDid,
      direction,
      is_active: true,
    };

    let { data: created, error } = await supabase
      .from("agents")
      .insert({
        ...baseInsert,
        sarvam_deployment_id: deploymentId || null,
        connection_status: "Connected",
        last_synced_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (error && /column .* does not exist|schema cache/i.test(error.message)) {
      const retry = await supabase.from("agents").insert(baseInsert).select().single();
      created = retry.data;
      error = retry.error;
    }

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    after(() =>
      writeAuditLog({
        adminUserId: session.admin.id,
        adminEmail: session.admin.email,
        action: "CREATE_AGENT",
        resourceType: "agent",
        resourceId: created.id,
        details: {
          clientId: body.clientId,
          clientName: client.name,
          sarvamAppId: created.sarvam_app_id,
          deploymentId: deploymentId || null,
        },
        ip: session.ip,
      })
    );

    return NextResponse.json({
      ok: true,
      agent: created,
      ...(sarvamWarning ? { sarvamWarning } : {}),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create agent." },
      { status: 500 }
    );
  }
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

    const { data: ownerClient } = await supabase
      .from("clients")
      .select("sarvam_org_id, sarvam_workspace_id, sarvam_api_key_enc")
      .eq("id", existing.client_id)
      .maybeSingle();

    const orgId = ownerClient?.sarvam_org_id || process.env.SARVAM_ORG_ID || "";
    const workspaceId =
      ownerClient?.sarvam_workspace_id || process.env.SARVAM_WORKSPACE_ID || "";
    const apiKey = ownerClient?.sarvam_api_key_enc || process.env.SARVAM_API_KEY || "";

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

    after(() =>
      writeAuditLog({
        adminUserId: session.admin.id,
        adminEmail: session.admin.email,
        action: "UPDATE_AGENT_STATUS",
        resourceType: "agent",
        resourceId: body.id,
        details: { ...baseUpdates, sarvamSynced },
        ip: session.ip,
      })
    );

    return NextResponse.json({ ok: true, sarvamSynced });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update agent." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Agent id is required." }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from("agents").delete().eq("id", id);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  after(() =>
    writeAuditLog({
      adminUserId: session.admin.id,
      adminEmail: session.admin.email,
      action: "DELETE_AGENT",
      resourceType: "agent",
      resourceId: id,
      ip: session.ip,
    })
  );

  return NextResponse.json({ ok: true });
}
