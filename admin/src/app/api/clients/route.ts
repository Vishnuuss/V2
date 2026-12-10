import crypto from "node:crypto";
import { after, NextRequest, NextResponse } from "next/server";
import { hashPassword, requireAdminSession, writeAuditLog } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function GET(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  const [clientsRes, agentsRes, callsRes, loginsRes, onboardingRes] = await Promise.all([
    supabase.from("clients").select("*").order("created_at", { ascending: true }),
    supabase.from("agents").select("id, client_id"),
    supabase.from("call_logs").select("client_id, billed_inr"),
    supabase
      .from("client_login_accounts")
      .select("id, client_id, email, role, is_active, last_login_at, created_at"),
    supabase.from("client_onboarding_checklists").select("*"),
  ]);

  if (clientsRes.error) {
    return NextResponse.json({ error: clientsRes.error.message }, { status: 500 });
  }

  const migrationRequired = Boolean(
    loginsRes.error && /client_login_accounts|schema cache|does not exist/i.test(loginsRes.error.message)
  ) || Boolean(
    onboardingRes.error &&
      /client_onboarding_checklists|schema cache|does not exist/i.test(onboardingRes.error.message)
  );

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

  const loginsByClient = new Map<
    string,
    Array<{ id: string; email: string; role: string; isActive: boolean; lastLoginAt?: string | null }>
  >();
  if (!loginsRes.error) {
    for (const row of loginsRes.data || []) {
      const list = loginsByClient.get(row.client_id) || [];
      list.push({
        id: row.id,
        email: row.email,
        role: row.role,
        isActive: Boolean(row.is_active),
        lastLoginAt: row.last_login_at,
      });
      loginsByClient.set(row.client_id, list);
    }
  }

  const onboardingByClient = new Map<string, Record<string, unknown>>();
  if (!onboardingRes.error) {
    for (const row of onboardingRes.data || []) {
      onboardingByClient.set(row.client_id, row);
    }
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
    sarvamWorkspaceId: c.sarvam_workspace_id || "",
    gstin: c.gstin || "",
    setupFeeInr: Number(c.setup_fee_inr ?? 20000),
    setupPaid: Boolean(c.setup_paid ?? false),
    instantWebhookKey: c.instant_webhook_key || null,
    portalLogins: loginsByClient.get(c.id) || [],
    onboarding: onboardingByClient.get(c.id) || null,
    createdAt: c.created_at,
  }));

  return NextResponse.json({
    clients,
    ...(migrationRequired
      ? {
          migrationRequired: true,
          migrationMessage:
            "Apply V2/client/supabase/multi_tenant_agency_migration.sql in Supabase SQL Editor to enable per-client portal logins, Instant Lead Webhook keys, and the 8-doc onboarding checklist.",
        }
      : {}),
  });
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
      sarvamWorkspaceId?: string;
      gstin?: string;
      setupFeeInr?: number;
      portalEmail?: string;
      portalPassword?: string;
    };

    if (!body.name?.trim()) {
      return NextResponse.json({ error: "Client name is required." }, { status: 400 });
    }

    const portalEmail = (body.portalEmail || "").trim().toLowerCase();
    const portalPassword = body.portalPassword || "";
    if ((portalEmail && portalPassword.length < 8) || (!portalEmail && portalPassword)) {
      return NextResponse.json(
        { error: "Provide both a valid client portal email and a password of at least 8 characters." },
        { status: 400 }
      );
    }

    const slug = body.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

    const webhookKey = `ais_live_${crypto.randomBytes(16).toString("hex")}`;
    const baseInsert = {
      name: body.name.trim(),
      slug: `${slug}-${Date.now().toString().slice(-4)}`,
      industry: body.industry?.trim() || "General",
      primary_language: "te-IN",
      plan_tier: body.planTier || "growth",
      rate_per_min_inr: Number(body.ratePerMinInr || 6),
      wallet_balance_inr: 0,
      status: "active",
      sarvam_org_id: process.env.SARVAM_ORG_ID || null,
      sarvam_workspace_id: body.sarvamWorkspaceId?.trim() || process.env.SARVAM_WORKSPACE_ID || null,
    };

    const supabase = getSupabaseAdmin();
    let { data, error } = await supabase
      .from("clients")
      .insert({
        ...baseInsert,
        gstin: body.gstin?.trim() || null,
        setup_fee_inr: Number(body.setupFeeInr ?? 20000),
        setup_paid: false,
        instant_webhook_key: webhookKey,
      })
      .select()
      .single();

    if (error && /column .* does not exist|schema cache/i.test(error.message)) {
      const retry = await supabase.from("clients").insert(baseInsert).select().single();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    let portalLoginCreated = false;
    let portalWarning: string | undefined;

    await supabase
      .from("client_onboarding_checklists")
      .upsert({ client_id: data.id }, { onConflict: "client_id" })
      .then(() => undefined, () => undefined);

    if (portalEmail && portalPassword) {
      const { error: loginErr } = await supabase.from("client_login_accounts").insert({
        client_id: data.id,
        email: portalEmail,
        password_hash: hashPassword(portalPassword),
        role: "client_admin",
        is_active: true,
      });
      if (!loginErr) {
        portalLoginCreated = true;
      } else {
        portalWarning = loginErr.message;
      }
    }

    after(() =>
      writeAuditLog({
        adminUserId: session.admin.id,
        adminEmail: session.admin.email,
        action: "CREATE_CLIENT",
        resourceType: "client",
        resourceId: data.id,
        details: {
          name: data.name,
          ratePerMinInr: data.rate_per_min_inr,
          portalLoginCreated,
        },
        ip: session.ip,
      })
    );

    return NextResponse.json({
      ok: true,
      client: data,
      portalLoginCreated,
      ...(portalWarning ? { portalWarning } : {}),
    });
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
      sarvamWorkspaceId?: string;
      gstin?: string;
      setupFeeInr?: number;
      setupPaid?: boolean;
      regenerateWebhookKey?: boolean;
    };

    if (!body.id) {
      return NextResponse.json({ error: "Client id is required." }, { status: 400 });
    }

    const baseUpdates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.name !== undefined) baseUpdates.name = body.name.trim();
    if (body.industry !== undefined) baseUpdates.industry = body.industry.trim();
    if (body.ratePerMinInr !== undefined) baseUpdates.rate_per_min_inr = Number(body.ratePerMinInr);
    if (body.status !== undefined) baseUpdates.status = body.status;
    if (body.sarvamWorkspaceId !== undefined) {
      baseUpdates.sarvam_workspace_id = body.sarvamWorkspaceId.trim() || null;
    }

    const extUpdates: Record<string, unknown> = { ...baseUpdates };
    if (body.gstin !== undefined) extUpdates.gstin = body.gstin.trim() || null;
    if (body.setupFeeInr !== undefined) extUpdates.setup_fee_inr = Number(body.setupFeeInr);
    if (body.setupPaid !== undefined) extUpdates.setup_paid = Boolean(body.setupPaid);
    if (body.regenerateWebhookKey) {
      extUpdates.instant_webhook_key = `ais_live_${crypto.randomBytes(16).toString("hex")}`;
    }

    const supabase = getSupabaseAdmin();
    let { data, error } = await supabase
      .from("clients")
      .update(extUpdates)
      .eq("id", body.id)
      .select()
      .single();

    if (error && /column .* does not exist|schema cache/i.test(error.message)) {
      const retry = await supabase
        .from("clients")
        .update(baseUpdates)
        .eq("id", body.id)
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    after(() =>
      writeAuditLog({
        adminUserId: session.admin.id,
        adminEmail: session.admin.email,
        action: body.status ? "TOGGLE_CLIENT_STATUS" : "UPDATE_CLIENT",
        resourceType: "client",
        resourceId: body.id,
        details: extUpdates,
        ip: session.ip,
      })
    );

    return NextResponse.json({ ok: true, client: data });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update client." },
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
    return NextResponse.json({ error: "Client id is required." }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const [payRes, callRes] = await Promise.all([
    supabase.from("payments").select("id").eq("client_id", id).limit(1),
    supabase.from("call_logs").select("id").eq("client_id", id).limit(1),
  ]);

  if ((payRes.data?.length || 0) > 0 || (callRes.data?.length || 0) > 0) {
    return NextResponse.json(
      {
        error:
          "Cannot delete a client with existing payments or call logs. Use Disable instead to preserve financial audit history.",
      },
      { status: 409 }
    );
  }

  const { error } = await supabase.from("clients").delete().eq("id", id);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  after(() =>
    writeAuditLog({
      adminUserId: session.admin.id,
      adminEmail: session.admin.email,
      action: "DELETE_EMPTY_CLIENT",
      resourceType: "client",
      resourceId: id,
      ip: session.ip,
    })
  );

  return NextResponse.json({ ok: true });
}
