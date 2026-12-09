import { NextRequest, NextResponse } from "next/server";
import {
  CLIENT_COOKIE_NAME,
  CLIENT_SESSION_TTL_SECONDS,
  constantTimeEquals,
  signClientSessionToken,
} from "@/lib/client-auth";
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

    if (!configuredEmail || !configuredPassword || !process.env.CLIENT_SESSION_SECRET) {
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

    const [emailOk, passOk] = await Promise.all([
      constantTimeEquals(email, configuredEmail),
      constantTimeEquals(password, configuredPassword),
    ]);

    if (!emailOk || !passOk) {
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
        email,
        ip_address: `client:${ip}`,
        succeeded: true,
      });
    }

    const { token, expiresAt } = await signClientSessionToken(configuredEmail);
    const res = NextResponse.json({
      ok: true,
      user: { email: configuredEmail },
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
