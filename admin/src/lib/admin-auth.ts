import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "./supabase";

export const ADMIN_COOKIE_NAME = "aisorigin_admin_sid";
export const SESSION_TTL_SECONDS = 60 * 60 * 2; // Short 2-hour owner session
const MAX_FAILED_ATTEMPTS = 6;
const LOCKOUT_WINDOW_MINUTES = 15;

export interface AdminUserRecord {
  id: string;
  email: string;
  name: string;
  is_active: boolean;
}

export interface VerifiedAdminSession {
  admin: AdminUserRecord;
  sessionId: string;
  ip: string;
  expiresAt: string;
}

function getSessionSecret(): string {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("ADMIN_SESSION_SECRET env var must be set (min 32 chars).");
  }
  return secret;
}

export function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  const realIp = req.headers.get("x-real-ip");
  if (realIp) return realIp.trim();
  return "127.0.0.1";
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, "hex");
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

export function hashSessionToken(rawToken: string): string {
  return crypto
    .createHmac("sha256", getSessionSecret())
    .update(rawToken, "utf8")
    .digest("hex");
}

export async function isLoginRateLimited(email: string, ip: string): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const since = new Date(Date.now() - LOCKOUT_WINDOW_MINUTES * 60 * 1000).toISOString();

  const [byIp, byEmail] = await Promise.all([
    supabase
      .from("admin_login_attempts")
      .select("id", { count: "exact", head: true })
      .eq("ip_address", ip)
      .eq("succeeded", false)
      .gte("attempted_at", since),
    supabase
      .from("admin_login_attempts")
      .select("id", { count: "exact", head: true })
      .eq("email", email.toLowerCase())
      .eq("succeeded", false)
      .gte("attempted_at", since),
  ]);

  if (byIp.error || byEmail.error) return false;
  return (byIp.count ?? 0) >= MAX_FAILED_ATTEMPTS || (byEmail.count ?? 0) >= MAX_FAILED_ATTEMPTS;
}

export async function recordLoginAttempt(params: {
  email: string;
  ip: string;
  succeeded: boolean;
}) {
  const supabase = getSupabaseAdmin();
  await supabase.from("admin_login_attempts").insert({
    email: params.email.toLowerCase(),
    ip_address: params.ip,
    succeeded: params.succeeded,
  });
}

export async function writeAuditLog(params: {
  adminUserId?: string | null;
  adminEmail: string;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  details?: Record<string, unknown>;
  ip?: string;
}) {
  const supabase = getSupabaseAdmin();
  await supabase.from("admin_audit_logs").insert({
    admin_user_id: params.adminUserId || null,
    admin_email: params.adminEmail,
    action: params.action,
    resource_type: params.resourceType,
    resource_id: params.resourceId || null,
    details_json: params.details || {},
    ip_address: params.ip || "127.0.0.1",
  });
}

/**
 * Ensures the configured owner account exists if admin_users is empty on first boot.
 */
export async function ensureSeedOwnerIfEmpty() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("admin_users")
    .select("id")
    .limit(1);

  if (error) {
    throw new Error(error.message || error.code || "Unable to query admin_users table.");
  }

  if (!data || data.length === 0) {
    const seedEmail = (process.env.ADMIN_SEED_EMAIL || "angelmist2415@gmail.com")
      .trim()
      .toLowerCase();
    const seedPass = process.env.ADMIN_SEED_PASSWORD || "";
    if (!seedPass) {
      throw new Error("ADMIN_SEED_PASSWORD not configured for initial owner setup.");
    }
    const { error: insErr } = await supabase.from("admin_users").insert({
      email: seedEmail,
      name: "AISORIGIN Owner",
      password_hash: hashPassword(seedPass),
      is_active: true,
    });
    if (insErr) {
      throw new Error(insErr.message || "Failed to seed owner admin.");
    }
  }
}

export async function createAdminSession(params: {
  adminUserId: string;
  ip: string;
  userAgent: string;
}): Promise<{ rawToken: string; expiresAt: string }> {
  const supabase = getSupabaseAdmin();
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();

  const { error } = await supabase.from("admin_sessions").insert({
    admin_user_id: params.adminUserId,
    token_hash: tokenHash,
    ip_address: params.ip,
    user_agent: params.userAgent.slice(0, 240),
    expires_at: expiresAt,
  });

  if (error) throw new Error(error.message);
  return { rawToken, expiresAt };
}

const gAuth = globalThis as unknown as {
  __adminSessionCache?: Map<
    string,
    { session: VerifiedAdminSession; cachedAt: number }
  >;
};

const SESSION_CACHE_TTL_MS = 20_000;

export function evictAdminSessionCache(rawToken: string | undefined) {
  if (!rawToken || !gAuth.__adminSessionCache) return;
  try {
    gAuth.__adminSessionCache.delete(hashSessionToken(rawToken));
  } catch {
    // ignore missing secret during boot
  }
}

/**
 * Mandatory server-side auth gate called on every owner admin API route.
 * Uses a single PostgREST join query + 20s warm cache (evicted on logout).
 */
export async function requireAdminSession(
  req: NextRequest
): Promise<VerifiedAdminSession | null> {
  const rawToken = req.cookies.get(ADMIN_COOKIE_NAME)?.value;
  if (!rawToken) return null;

  let tokenHash: string;
  try {
    tokenHash = hashSessionToken(rawToken);
  } catch {
    return null;
  }

  if (!gAuth.__adminSessionCache) gAuth.__adminSessionCache = new Map();
  const cached = gAuth.__adminSessionCache.get(tokenHash);
  const nowMs = Date.now();
  if (
    cached &&
    nowMs - cached.cachedAt < SESSION_CACHE_TTL_MS &&
    new Date(cached.session.expiresAt).getTime() > nowMs
  ) {
    return { ...cached.session, ip: getClientIp(req) };
  }

  const supabase = getSupabaseAdmin();
  const nowIso = new Date(nowMs).toISOString();

  // Single DB roundtrip using FK join
  const { data: joinedRow, error } = await supabase
    .from("admin_sessions")
    .select("id, admin_user_id, expires_at, revoked_at, admin_users!inner(id, email, name, is_active)")
    .eq("token_hash", tokenHash)
    .is("revoked_at", null)
    .gt("expires_at", nowIso)
    .eq("admin_users.is_active", true)
    .maybeSingle();

  let sessionId = joinedRow?.id;
  let expiresAt = joinedRow?.expires_at;
  let adminRow: AdminUserRecord | null = null;

  if (!error && joinedRow) {
    const u = (joinedRow as unknown as { admin_users: AdminUserRecord | AdminUserRecord[] })
      .admin_users;
    adminRow = Array.isArray(u) ? u[0] : u;
  } else if (error) {
    // Safe fallback if PostgREST relation cache differs
    const { data: sessionRow } = await supabase
      .from("admin_sessions")
      .select("id, admin_user_id, expires_at, revoked_at")
      .eq("token_hash", tokenHash)
      .is("revoked_at", null)
      .gt("expires_at", nowIso)
      .maybeSingle();
    if (!sessionRow) return null;
    const { data: userRow } = await supabase
      .from("admin_users")
      .select("id, email, name, is_active")
      .eq("id", sessionRow.admin_user_id)
      .eq("is_active", true)
      .maybeSingle();
    if (!userRow) return null;
    sessionId = sessionRow.id;
    expiresAt = sessionRow.expires_at;
    adminRow = userRow;
  }

  if (!sessionId || !expiresAt || !adminRow) {
    gAuth.__adminSessionCache.delete(tokenHash);
    return null;
  }

  const verified: VerifiedAdminSession = {
    admin: adminRow,
    sessionId,
    ip: getClientIp(req),
    expiresAt,
  };
  gAuth.__adminSessionCache.set(tokenHash, { session: verified, cachedAt: nowMs });
  return verified;
}
