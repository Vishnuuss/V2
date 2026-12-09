import { NextResponse } from "next/server";
import { getPlatformHealth } from "@/lib/supabase/admin";

export async function GET() {
  return NextResponse.json(getPlatformHealth());
}
