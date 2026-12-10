import { NextRequest, NextResponse } from "next/server";
import {
  CLIENT_COOKIE_NAME,
  CLIENT_SESSION_TTL_SECONDS,
  constantTimeEquals,
  signClientSessionToken,
} from "@/lib/client-auth";
import { verifyPasswordScrypt } from "@/lib/password";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const g = globalThis as unknown as {
  __clientLoginAttempts?: Map<string, { count: number; resetAt: number }>;
};

function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  const realIp = req.headers.get("x-real-ip");
  if (realIp) return realIp.trim();
  return "127.0.0.1";
}

function isMemoryRateLimited(key: string): boolean {
  if (!g.__clientLoginAttempts) g.__clientLoginAttempts = new Map();
  const entry = g.__clientLoginAttempts.get(key);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    g.__clientLoginAttempts.delete(key);
    return false;
  }
  return entry.count >= 6;
}

function recordMemoryFailure(key: string) {
  if (!g.__clientLoginAttempts) g.__clientLoginAttempts = new Map();
  const now = Date.now();
  const entry = g.__clientLoginAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    g.__clientLoginAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
  } else {
    entry.count += 1;
  }
}

function clearMemoryFailure(key: string) {
  g.__clientLoginAttempts?.delete(key);
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  try {
    const body = (await req.json()) as { email?: string; password?: string };
    const email = (body.email || "").trim().toLowerCase();
    const password = body.password || "";

    const configuredEmail = (process.env.CLIENT_LOGIN_EMAIL || "").trim().toLowerCase();
    const configuredPassword = process.env.CLIENT_LOGIN_PASSWORD || "";

    if (!process.env.CLIENT_SESSION_SECRET) {
      return NextResponse.json(
        { error: "Client authentication environment variables are not configured." },
        { status: 503 }
      );
    }

    if (!email || !password) {
      return NextResponse.json(
        { error: "Email and password are required." },
        { status: 400 }
      );
    }

    const ipKey = `ip:${ip}`;
    const emailKey = `email:${email}`;

    // Check both in-memory & Supabase distributed rate limiting (across Vercel cold starts)
    if (isMemoryRateLimited(ipKey) || isMemoryRateLimited(emailKey)) {
      return NextResponse.json(
        { error: "Too many failed attempts. Please wait 15 minutes." },
        { status: 429 }
      );
    }

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const { count } = await supabase
        .from("admin_login_attempts")
        .select("id", { count: "exact", head: true })
        .eq("ip_address", `client:${ip}`)
        .eq("succeeded", false)
        .gte("attempted_at", since);
      if ((count ?? 0) >= 6) {
        return NextResponse.json(
          { error: "Too many failed attempts. Please wait 15 minutes." },
          { status: 429 }
        );
      }
    }

    // 1. Check per-client isolated portal logins (client_login_accounts) first
    let authenticatedEmail: string | null = null;
    let authenticatedClientId: string | null = null;
    let isMasterOwner = false;

    if (supabase) {
      const { data: account, error: accErr } = await supabase
        .from("client_login_accounts")
        .select("id, client_id, email, password_hash, is_active")
        .eq("email", email)
        .maybeSingle();

      if (!accErr && account) {
        if (account.is_active && verifyPasswordScrypt(password, account.password_hash)) {
          const { data: clientRow } = await supabase
            .from("clients")
            .select("id, status")
            .eq("id", account.client_id)
            .maybeSingle();

          if (!clientRow || clientRow.status === "suspended") {
            return NextResponse.json(
              { error: "This client workspace is suspended. Contact AISORIGIN support." },
              { status: 403 }
            );
          }

          authenticatedEmail = account.email;
          authenticatedClientId = account.client_id;
          isMasterOwner = false;

          await supabase
            .from("client_login_accounts")
            .update({ last_login_at: new Date().toISOString() })
            .eq("id", account.id);
        } else {
          // Account email exists in client_login_accounts but password wrong or disabled -> fail closed
          recordMemoryFailure(ipKey);
          recordMemoryFailure(emailKey);
          await supabase.from("admin_login_attempts").insert({
            email,
            ip_address: `client:${ip}`,
            succeeded: false,
          });
          return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
        }
      }
    }

    // 2. Fallback to configured Agency Master login (can view & switch all workspaces)
    if (!authenticatedEmail && configuredEmail && configuredPassword) {
      const [emailOk, passOk] = await Promise.all([
        constantTimeEquals(email, configuredEmail),
        constantTimeEquals(password, configuredPassword),
      ]);
      if (emailOk && passOk) {
        authenticatedEmail = configuredEmail;
        authenticatedClientId = null;
        isMasterOwner = true;
      }
    }

    if (!authenticatedEmail) {
      recordMemoryFailure(ipKey);
      recordMemoryFailure(emailKey);
      if (supabase) {
        await supabase.from("admin_login_attempts").insert({
          email,
          ip_address: `client:${ip}`,
          succeeded: false,
        });
      }
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    clearMemoryFailure(ipKey);
    clearMemoryFailure(emailKey);
    if (supabase) {
      await supabase.from("admin_login_attempts").insert({
        email: authenticatedEmail,
        ip_address: `client:${ip}`,
        succeeded: true,
      });
    }

    const { token, expiresAt } = await signClientSessionToken(authenticatedEmail, {
      clientId: authenticatedClientId,
      isMasterOwner,
    });
    const res = NextResponse.json({
      ok: true,
      user: {
        email: authenticatedEmail,
        clientId: authenticatedClientId,
        isMasterOwner,
      },
      expiresAt,
    });

    res.cookies.set(CLIENT_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: CLIENT_SESSION_TTL_SECONDS,
      secure: req.nextUrl.protocol === "https:",
    });

    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sign in failed." },
      { status: 500 }
    );
  }
}
