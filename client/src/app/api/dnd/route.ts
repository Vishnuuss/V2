import { NextRequest, NextResponse } from "next/server";
import { requireClientSession, resolveAuthorizedClientId } from "@/lib/client-auth";
import { normalizeIndianPhone } from "@/lib/compliance";
import { getDemoDb } from "@/lib/demo-store";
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
  if (!clientId) {
    return NextResponse.json({ error: "clientId required" }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data, error } = await supabase
      .from("dnd_opt_outs")
      .select("*")
      .eq("client_id", clientId)
      .order("created_at", { ascending: false });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ items: data || [] });
  }

  const db = getDemoDb();
  const list = (db.dndOptOuts[clientId] || []).map((p, i) => ({
    id: `dnd_${i}`,
    phone_e164: p,
    reason: "user_requested",
    created_at: new Date().toISOString(),
  }));
  return NextResponse.json({ items: list });
}

export async function POST(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { clientId: rawClientId, phoneNumber, reason = "manual_opt_out" } = (await req.json()) as {
    clientId: string;
    phoneNumber: string;
    reason?: string;
  };
  const clientId = resolveAuthorizedClientId(session, rawClientId);
  const phone = normalizeIndianPhone(phoneNumber || "");
  if (!clientId || !phone) {
    return NextResponse.json({ error: "Valid clientId and +91 phone required." }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { error } = await supabase
      .from("dnd_opt_outs")
      .upsert({ client_id: clientId, phone_e164: phone, reason }, { onConflict: "client_id,phone_e164" });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, phone });
  }

  const db = getDemoDb();
  db.dndOptOuts[clientId] = Array.from(new Set([...(db.dndOptOuts[clientId] || []), phone]));
  return NextResponse.json({ ok: true, phone });
}

export async function DELETE(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const clientId = resolveAuthorizedClientId(
    session,
    req.nextUrl.searchParams.get("clientId")
  );
  const phone = req.nextUrl.searchParams.get("phone");
  if (!clientId || !phone) {
    return NextResponse.json({ error: "clientId and phone required" }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { error } = await supabase
      .from("dnd_opt_outs")
      .delete()
      .eq("client_id", clientId)
      .eq("phone_e164", phone);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  const db = getDemoDb();
  db.dndOptOuts[clientId] = (db.dndOptOuts[clientId] || []).filter((p) => p !== phone);
  return NextResponse.json({ ok: true });
}
