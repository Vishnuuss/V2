import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  createAdminSession,
  ensureSeedOwnerIfEmpty,
  getClientIp,
  isLoginRateLimited,
  recordLoginAttempt,
  verifyPassword,
  writeAuditLog,
} from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  try {
    const body = (await req.json()) as { email?: string; password?: string };
    const email = (body.email || "").trim().toLowerCase();
    const password = body.password || "";

    if (!email || !password) {
      return NextResponse.json(
        { error: "Email and password are required." },
        { status: 400 }
      );
    }

    try {
      await ensureSeedOwnerIfEmpty();
    } catch (seedErr) {
      const msg =
        seedErr instanceof Error
          ? seedErr.message
          : typeof seedErr === "object" && seedErr !== null && "message" in seedErr
          ? String((seedErr as { message: unknown }).message)
          : String(seedErr);
      if (/admin_users|PGRST205|schema cache|does not exist/i.test(msg)) {
        return NextResponse.json(
          {
            migrationRequired: true,
            error:
              "Database migration required: Run admin_and_sync_migration.sql in your Supabase SQL Editor first.",
          },
          { status: 503 }
        );
      }
      throw seedErr;
    }

    const limited = await isLoginRateLimited(email, ip);
    if (limited) {
      return NextResponse.json(
        { error: "Too many failed attempts. Please wait 15 minutes before retrying." },
        { status: 429 }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data: admin, error } = await supabase
      .from("admin_users")
      .select("id, email, name, password_hash, is_active")
      .eq("email", email)
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        {
          migrationRequired: /PGRST205|admin_users|does not exist/i.test(error.message),
          error: error.message || "Database error querying admin account.",
        },
        { status: 503 }
      );
    }

    if (!admin || !admin.is_active || !verifyPassword(password, admin.password_hash)) {
      await recordLoginAttempt({ email, ip, succeeded: false });
      await writeAuditLog({
        adminEmail: email,
        action: "LOGIN_FAILED",
        resourceType: "auth",
        details: { reason: "Invalid credentials or inactive admin" },
        ip,
      });
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    await recordLoginAttempt({ email, ip, succeeded: true });
    await supabase
      .from("admin_users")
      .update({ last_login_at: new Date().toISOString() })
      .eq("id", admin.id);

    const { rawToken, expiresAt } = await createAdminSession({
      adminUserId: admin.id,
      ip,
      userAgent: req.headers.get("user-agent") || "",
    });

    await writeAuditLog({
      adminUserId: admin.id,
      adminEmail: admin.email,
      action: "LOGIN_SUCCESS",
      resourceType: "auth",
      details: { expiresAt },
      ip,
    });

    const response = NextResponse.json({
      ok: true,
      admin: { id: admin.id, email: admin.email, name: admin.name },
      expiresAt,
    });

    response.cookies.set(ADMIN_COOKIE_NAME, rawToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_TTL_SECONDS,
      secure: req.nextUrl.protocol === "https:",
    });

    return response;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Login failed." },
      { status: 500 }
    );
  }
}
