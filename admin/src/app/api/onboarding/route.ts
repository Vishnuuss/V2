import { after, NextRequest, NextResponse } from "next/server";
import { requireAdminSession, writeAuditLog } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase";

const CHECKLIST_FIELDS = [
  "doc01_proposal_sent",
  "doc02_msa_signed",
  "doc03_setup_invoice_paid",
  "doc04_welcome_sent",
  "doc05_voice_brain_received",
  "doc06_dlt_kyc_verified",
  "doc07_uat_signed",
  "doc08_handover_done",
] as const;

export async function PATCH(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as Record<string, unknown> & { clientId: string };
    if (!body.clientId) {
      return NextResponse.json({ error: "clientId is required." }, { status: 400 });
    }

    const updates: Record<string, unknown> = {
      client_id: body.clientId,
      updated_at: new Date().toISOString(),
    };
    for (const key of CHECKLIST_FIELDS) {
      if (typeof body[key] === "boolean") {
        updates[key] = body[key];
      }
    }
    if (typeof body.notes === "string") {
      updates.notes = body.notes;
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("client_onboarding_checklists")
      .upsert(updates, { onConflict: "client_id" })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    after(() =>
      writeAuditLog({
        adminUserId: session.admin.id,
        adminEmail: session.admin.email,
        action: "UPDATE_ONBOARDING_SOP",
        resourceType: "client",
        resourceId: body.clientId,
        details: updates,
        ip: session.ip,
      })
    );

    return NextResponse.json({ ok: true, checklist: data });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update checklist." },
      { status: 500 }
    );
  }
}
