import { after, NextRequest, NextResponse } from "next/server";
import { hashPassword, requireAdminSession, writeAuditLog } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(req: NextRequest) {
  const session = await requireAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { clientId, email, password, role = "client_admin" } = (await req.json()) as {
      clientId: string;
      email: string;
      password: string;
      role?: "client_admin" | "client_viewer";
    };

    const cleanEmail = (email || "").trim().toLowerCase();
    if (!clientId || !cleanEmail.includes("@") || !password || password.length < 8) {
      return NextResponse.json(
        { error: "Valid clientId, email, and password (min 8 chars) are required." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const passwordHash = hashPassword(password);

    const { data, error } = await supabase
      .from("client_login_accounts")
      .upsert(
        {
          client_id: clientId,
          email: cleanEmail,
          password_hash: passwordHash,
          role,
          is_active: true,
        },
        { onConflict: "email" }
      )
      .select("id, client_id, email, role, is_active, created_at")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    after(() =>
      writeAuditLog({
        adminUserId: session.admin.id,
        adminEmail: session.admin.email,
        action: "UPSERT_CLIENT_PORTAL_LOGIN",
        resourceType: "client_login",
        resourceId: data.id,
        details: { clientId, email: cleanEmail, role },
        ip: session.ip,
      })
    );

    return NextResponse.json({ ok: true, login: data });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save client login." },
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
    const { id, isActive } = (await req.json()) as { id: string; isActive: boolean };
    if (!id) {
      return NextResponse.json({ error: "Login id is required." }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("client_login_accounts")
      .update({ is_active: Boolean(isActive) })
      .eq("id", id)
      .select("id, client_id, email, is_active")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    after(() =>
      writeAuditLog({
        adminUserId: session.admin.id,
        adminEmail: session.admin.email,
        action: "TOGGLE_CLIENT_LOGIN",
        resourceType: "client_login",
        resourceId: id,
        details: { isActive: Boolean(isActive), email: data.email },
        ip: session.ip,
      })
    );

    return NextResponse.json({ ok: true, login: data });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update client login." },
      { status: 500 }
    );
  }
}
