import type { NextRequest } from "next/server";

export const CLIENT_COOKIE_NAME = "aisorigin_client_sid";
export const CLIENT_SESSION_TTL_SECONDS = 60 * 60 * 4; // 4-hour HTTP-only session

export interface ClientSessionPayload {
  email: string;
  clientId?: string | null;
  isMasterOwner?: boolean;
  exp: number;
}

const enc = new TextEncoder();

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str: string): Uint8Array | null {
  try {
    const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
    const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + pad;
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function getClientSessionSecret(): string {
  const secret = process.env.CLIENT_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("CLIENT_SESSION_SECRET env var must be configured (min 32 chars).");
  }
  return secret;
}

async function getHmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    enc.encode(getClientSessionSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signClientSessionToken(
  email: string,
  options?: { clientId?: string | null; isMasterOwner?: boolean }
): Promise<{
  token: string;
  expiresAt: string;
}> {
  const exp = Date.now() + CLIENT_SESSION_TTL_SECONDS * 1000;
  const payload: ClientSessionPayload = {
    email: email.toLowerCase(),
    clientId: options?.clientId ?? null,
    isMasterOwner: options?.isMasterOwner ?? false,
    exp,
  };
  const payloadB64 = base64UrlEncode(enc.encode(JSON.stringify(payload)));
  const key = await getHmacKey();
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(payloadB64));
  const sigB64 = base64UrlEncode(new Uint8Array(sigBuf));
  return {
    token: `${payloadB64}.${sigB64}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

export async function verifyClientSessionToken(
  token: string | undefined
): Promise<ClientSessionPayload | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const sigBytes = base64UrlDecode(sigB64);
  if (!sigBytes) return null;

  try {
    const key = await getHmacKey();
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength) as ArrayBuffer,
      enc.encode(payloadB64)
    );
    if (!valid) return null;

    const payloadBytes = base64UrlDecode(payloadB64);
    if (!payloadBytes) return null;
    const decoded = JSON.parse(new TextDecoder().decode(payloadBytes)) as ClientSessionPayload;
    if (!decoded.email || typeof decoded.exp !== "number" || decoded.exp <= Date.now()) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export async function requireClientSession(
  req: NextRequest
): Promise<ClientSessionPayload | null> {
  const raw = req.cookies.get(CLIENT_COOKIE_NAME)?.value;
  return verifyClientSessionToken(raw);
}

/**
 * Enforces strict multi-tenant boundary: client accounts are pinned to their own
 * session.clientId and can never switch to another client's UUID.
 */
export function resolveAuthorizedClientId(
  session: ClientSessionPayload,
  requestedClientId?: string | null
): string | null {
  if (!session.isMasterOwner && session.clientId) {
    return session.clientId;
  }
  return requestedClientId || session.clientId || null;
}

/**
 * Constant-time SHA-256 digest comparison so credential timing or lengths cannot leak.
 */
export async function constantTimeEquals(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const ua = new Uint8Array(da);
  const ub = new Uint8Array(db);
  let diff = ua.length ^ ub.length;
  for (let i = 0; i < ua.length; i++) {
    diff |= ua[i] ^ ub[i];
  }
  return diff === 0;
}
