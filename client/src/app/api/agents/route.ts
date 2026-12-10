import { NextRequest, NextResponse } from "next/server";
import { requireClientSession, resolveAuthorizedClientId } from "@/lib/client-auth";
import { getDemoDb } from "@/lib/demo-store";
import { mapAgentRow } from "@/lib/mappers";
import {
  fetchSarvamDeployments,
  updateSarvamDeployment,
  updateSarvamDeploymentStatus,
} from "@/lib/sarvam";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Client-facing Voice Agents route:
 * - Creation in Voice Studio is disabled on the client dashboard (admin/agency only).
 * - PATCH performs TWO-WAY sync with Sarvam Samvaad Deployments API for:
 *   name, connectionStatus ("Connected" <-> "active", "Not Connected" <-> "pause"),
 *   and inboundSchedule (hours).
 */
export async function POST(req: NextRequest) {
  if (!(await requireClientSession(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(
    { error: "Agent creation is managed by your agency administrator." },
    { status: 403 }
  );
}

export async function PATCH(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await req.json();
    const {
      id,
      clientId: rawClientId,
      name,
      connectionStatus,
      inboundSchedule,
    } = body as {
      id: string;
      clientId?: string;
      name?: string;
      connectionStatus?: "Connected" | "Not Connected";
      inboundSchedule?: {
        startTimeIst?: string;
        endTimeIst?: string;
        timezone?: string;
      };
    };
    const clientId = resolveAuthorizedClientId(session, rawClientId) || undefined;

    if (!id) {
      return NextResponse.json({ error: "Agent id is required." }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data: existing, error: fetchErr } = await supabase
        .from("agents")
        .select("*")
        .eq("id", id)
        .single();

      if (fetchErr || !existing) {
        return NextResponse.json({ error: "Agent not found." }, { status: 404 });
      }
      if (clientId && existing.client_id !== clientId) {
        return NextResponse.json({ error: "Forbidden for this workspace." }, { status: 403 });
      }

      const { data: client } = await supabase
        .from("clients")
        .select("*")
        .eq("id", existing.client_id)
        .single();

      const orgId = client?.sarvam_org_id || process.env.SARVAM_ORG_ID || "";
      const workspaceId = client?.sarvam_workspace_id || process.env.SARVAM_WORKSPACE_ID || "";
      const apiKey = client?.sarvam_api_key_enc || process.env.SARVAM_API_KEY || "";

      let deploymentId: string | undefined = existing.sarvam_deployment_id || undefined;
      let sarvamSynced = false;
      const sarvamNotes: string[] = [];

      if (orgId && workspaceId && apiKey) {
        if (!deploymentId) {
          const listRes = await fetchSarvamDeployments({ orgId, workspaceId, apiKey });
          if (listRes.ok) {
            const match =
              listRes.items.find((d) => d.app_id === existing.sarvam_app_id) ||
              listRes.items[0];
            if (match?.deployment_id) {
              deploymentId = match.deployment_id;
            }
          }
        }

        if (deploymentId) {
          if (name !== undefined || inboundSchedule !== undefined) {
            const patchRes = await updateSarvamDeployment({
              orgId,
              workspaceId,
              deploymentId,
              apiKey,
              ...(name !== undefined ? { name: name.trim() } : {}),
              ...(inboundSchedule !== undefined
                ? {
                    inboundConfig: {
                      operating_hours_start: inboundSchedule.startTimeIst || "09:00",
                      operating_hours_end: inboundSchedule.endTimeIst || "19:00",
                      timezone: inboundSchedule.timezone || "Asia/Kolkata",
                    },
                  }
                : {}),
            });
            if (patchRes.ok) {
              sarvamSynced = true;
            } else if (patchRes.error) {
              sarvamNotes.push(patchRes.error);
            }
          }

          if (connectionStatus !== undefined) {
            const action = connectionStatus === "Connected" ? "active" : "pause";
            const statusRes = await updateSarvamDeploymentStatus({
              orgId,
              workspaceId,
              deploymentId,
              apiKey,
              action,
            });
            if (statusRes.ok) {
              sarvamSynced = true;
            } else if (statusRes.error) {
              sarvamNotes.push(statusRes.error);
            }
          }
        }
      }

      const baseUpdates: Record<string, unknown> = {};
      if (name !== undefined) baseUpdates.name = name.trim();
      if (connectionStatus !== undefined) {
        baseUpdates.is_active = connectionStatus === "Connected";
      }

      // Extended sync columns (created by admin_and_sync_migration.sql)
      const extUpdates: Record<string, unknown> = {
        ...baseUpdates,
        ...(deploymentId ? { sarvam_deployment_id: deploymentId } : {}),
        ...(connectionStatus !== undefined ? { connection_status: connectionStatus } : {}),
        ...(inboundSchedule !== undefined ? { inbound_schedule_json: inboundSchedule } : {}),
        last_synced_at: new Date().toISOString(),
      };

      let { data, error } = await supabase
        .from("agents")
        .update(extUpdates)
        .eq("id", id)
        .select()
        .single();

      // Fallback cleanly if extended columns haven't been migrated yet
      if (error && /column .* does not exist|schema cache/i.test(error.message)) {
        const retry = await supabase
          .from("agents")
          .update(baseUpdates)
          .eq("id", id)
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error) return NextResponse.json({ error: error.message }, { status: 500 });

      const mapped = mapAgentRow(data);
      if (connectionStatus !== undefined) mapped.connectionStatus = connectionStatus;
      if (inboundSchedule !== undefined) mapped.inboundSchedule = inboundSchedule;

      return NextResponse.json({
        ok: true,
        sarvamSynced,
        sarvamWarning: sarvamNotes.length ? sarvamNotes.join(" | ") : undefined,
        agent: mapped,
      });
    }

    const db = getDemoDb();
    const agt = db.agents.find((a) => a.id === id);
    if (!agt) return NextResponse.json({ error: "Agent not found." }, { status: 404 });
    if (name !== undefined) agt.name = name.trim();
    if (connectionStatus !== undefined) {
      agt.connectionStatus = connectionStatus;
      agt.isActive = connectionStatus === "Connected";
    }
    if (inboundSchedule !== undefined) agt.inboundSchedule = inboundSchedule;
    agt.lastSyncedAt = new Date().toISOString();

    return NextResponse.json({ ok: true, sarvamSynced: true, agent: agt });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update agent." },
      { status: 500 }
    );
  }
}
