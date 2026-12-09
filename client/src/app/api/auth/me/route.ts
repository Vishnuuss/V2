import { NextRequest, NextResponse } from "next/server";
import { requireClientSession } from "@/lib/client-auth";

export async function GET(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
  return NextResponse.json({
    authenticated: true,
    user: { email: session.email },
    expiresAt: new Date(session.exp).toISOString(),
  });
}
