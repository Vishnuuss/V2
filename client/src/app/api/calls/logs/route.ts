import { NextRequest, NextResponse } from "next/server";
import { requireClientSession, resolveAuthorizedClientId } from "@/lib/client-auth";
import { getDemoDb } from "@/lib/demo-store";
import { mapCallLogRow } from "@/lib/mappers";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export async function GET(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const clientId = resolveAuthorizedClientId(
    session,
    req.nextUrl.searchParams.get("clientId")
  );
  const supabase = getSupabaseAdmin();

  if (supabase) {
    let query = supabase
      .from("call_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    if (clientId) query = query.eq("client_id", clientId);

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ mode: "live", logs: (data || []).map(mapCallLogRow) });
  }

  const db = getDemoDb();
  const logs = clientId
    ? db.callLogs.filter((l) => l.clientId === clientId)
    : db.callLogs;

  return NextResponse.json({ mode: "demo", logs });
}
