import { after, NextRequest, NextResponse } from "next/server";
import {
  ADMIN_COOKIE_NAME,
  evictAdminSessionCache,
  requireAdminSession,
  writeAuditLog,
} from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(req: NextRequest) {
  const rawToken = req.cookies.get(ADMIN_COOKIE_NAME)?.value;
  const session = await requireAdminSession(req);
  evictAdminSessionCache(rawToken);

  if (session) {
    const supabase = getSupabaseAdmin();
    await supabase
      .from("admin_sessions")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", session.sessionId);

    after(() =>
      writeAuditLog({
        adminUserId: session.admin.id,
        adminEmail: session.admin.email,
        action: "LOGOUT",
        resourceType: "auth",
        resourceId: session.sessionId,
        ip: session.ip,
      })
    );
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(ADMIN_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}
