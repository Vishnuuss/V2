import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession, writeAuditLog } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function GET(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  const [clientsRes, agentsRes, callsRes] = await Promise.all([
    supabase.from("clients").select("*").order("created_at", { ascending: true }),
    supabase.from("agents").select("id, client_id"),
    supabase.from("call_logs").select("client_id, billed_inr"),
  ]);

  if (clientsRes.error) {
    return NextResponse.json({ error: clientsRes.error.message }, { status: 500 });
  }

  const agentCountMap = new Map<string, number>();
  for (const agt of agentsRes.data || []) {
    agentCountMap.set(agt.client_id, (agentCountMap.get(agt.client_id) || 0) + 1);
  }

  const usageMap = new Map<string, number>();
  for (const call of callsRes.data || []) {
    usageMap.set(
      call.client_id,
      Number(((usageMap.get(call.client_id) || 0) + Number(call.billed_inr || 0)).toFixed(2))
    );
  }

  const clients = (clientsRes.data || []).map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    industry: c.industry || "General",
    primaryLanguage: c.primary_language || "te-IN",
    planTier: c.plan_tier || "growth",
    ratePerMinInr: Number(c.rate_per_min_inr ?? 5),
    walletBalanceInr: Number(c.wallet_balance_inr ?? 0),
    status: c.status || "active",
    agentCount: agentCountMap.get(c.id) || 0,
    usageInr: usageMap.get(c.id) || 0,
    createdAt: c.created_at,
  }));

  return NextResponse.json({ clients });
}

export async function POST(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      name: string;
      industry?: string;
      ratePerMinInr?: number;
      planTier?: string;
    };

    if (!body.name?.trim()) {
      return NextResponse.json({ error: "Client name is required." }, { status: 400 });
    }

    const slug = body.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("clients")
      .insert({
        name: body.name.trim(),
        slug: `${slug}-${Date.now().toString().slice(-4)}`,
        industry: body.industry?.trim() || "General",
        primary_language: "te-IN",
        plan_tier: body.planTier || "growth",
        rate_per_min_inr: Number(body.ratePerMinInr || 5),
        wallet_balance_inr: 0,
        status: "active",
        sarvam_org_id: process.env.SARVAM_ORG_ID || null,
        sarvam_workspace_id: process.env.SARVAM_WORKSPACE_ID || null,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await writeAuditLog({
      adminUserId: session.admin.id,
      adminEmail: session.admin.email,
      action: "CREATE_CLIENT",
      resourceType: "client",
      resourceId: data.id,
      details: { name: data.name, ratePerMinInr: data.rate_per_min_inr },
      ip: session.ip,
    });

    return NextResponse.json({ ok: true, client: data });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create client." },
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
      name?: string;
      industry?: string;
      ratePerMinInr?: number;
      status?: "active" | "suspended";
    };

    if (!body.id) {
      return NextResponse.json({ error: "Client id is required." }, { status: 400 });
    }

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.name !== undefined) updates.name = body.name.trim();
    if (body.industry !== undefined) updates.industry = body.industry.trim();
    if (body.ratePerMinInr !== undefined) updates.rate_per_min_inr = Number(body.ratePerMinInr);
    if (body.status !== undefined) updates.status = body.status;

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("clients")
      .update(updates)
      .eq("id", body.id)
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await writeAuditLog({
      adminUserId: session.admin.id,
      adminEmail: session.admin.email,
      action: body.status ? "TOGGLE_CLIENT_STATUS" : "UPDATE_CLIENT",
      resourceType: "client",
      resourceId: body.id,
      details: updates,
      ip: session.ip,
    });

    return NextResponse.json({ ok: true, client: data });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update client." },
      { status: 500 }
    );
  }
}
