import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { PlatformHealth } from "@/types/aisorigin";

export function getPlatformHealth(): PlatformHealth {
  const supabaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY
  );
  const sarvamConfigured = Boolean(
    process.env.SARVAM_ORG_ID &&
      process.env.SARVAM_WORKSPACE_ID &&
      process.env.SARVAM_API_KEY &&
      process.env.SARVAM_APP_ID
  );

  const mode: PlatformHealth["mode"] =
    supabaseConfigured && sarvamConfigured
      ? "live"
      : supabaseConfigured || sarvamConfigured
      ? "hybrid"
      : "demo";

  return {
    mode,
    supabaseConfigured,
    sarvamConfigured,
    defaultSellRateInr: Number(process.env.AISORIGIN_DEFAULT_SELL_RATE_INR || "5.00"),
    estimatedCogsInr: Number(process.env.AISORIGIN_ESTIMATED_COGS_INR || "3.90"),
  };
}

let cachedAdmin: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;

  if (!cachedAdmin) {
    cachedAdmin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedAdmin;
}
