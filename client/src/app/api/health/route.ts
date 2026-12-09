import { NextRequest, NextResponse } from "next/server";
import { requireClientSession } from "@/lib/client-auth";
import { getPlatformHealth } from "@/lib/supabase/admin";

export async function GET(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const health = getPlatformHealth();
  return NextResponse.json({
    mode: health.mode,
    supabaseConfigured: health.supabaseConfigured,
    sarvamConfigured: health.sarvamConfigured,
    defaultSellRateInr: health.defaultSellRateInr,
  });
}
