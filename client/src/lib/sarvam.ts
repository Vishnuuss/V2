import crypto from "node:crypto";

const SARVAM_BASE = "https://apps.sarvam.ai/api";

export interface SarvamOutboundInput {
  orgId: string;
  workspaceId: string;
  apiKey: string;
  appId: string;
  appVersion?: number;
  connectionId?: string;
  agentPhoneNumber: string;
  userPhoneNumber: string;
  webhookUrl?: string;
  customContext?: Record<string, string>;
}

export interface SarvamCampaignInput {
  orgId: string;
  workspaceId: string;
  apiKey: string;
  name: string;
  appId: string;
  appVersion?: number;
  connectionId?: string;
  agentPhoneNumber: string;
  windowStartIst?: string;
  windowEndIst?: string;
  leads: Array<{ phone: string; variables?: Record<string, string> }>;
}

/**
 * Triggers a single instant outbound call via Sarvam Samvaad Outbounds API.
 */
export async function triggerSingleOutboundCall(input: SarvamOutboundInput): Promise<{
  ok: boolean;
  attemptId?: string;
  raw?: unknown;
  error?: string;
}> {
  const endpoint = `${SARVAM_BASE}/outbounds/v1/orgs/${encodeURIComponent(
    input.orgId
  )}/workspaces/${encodeURIComponent(input.workspaceId)}/outbounds`;

  const body = {
    app_config: {
      app_id: input.appId,
      app_version: input.appVersion ?? 1,
      connection_config: {
        ...(input.connectionId ? { connection_id: input.connectionId } : {}),
        agent_phone_number: input.agentPhoneNumber,
      },
    },
    user_config: {
      user_phone_number: input.userPhoneNumber,
      ...(input.customContext ? { variables: input.customContext } : {}),
    },
    ...(input.webhookUrl
      ? {
          webhook_config: {
            url: input.webhookUrl,
          },
        }
      : {}),
  };

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": input.apiKey,
    },
    body: JSON.stringify(body),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    return {
      ok: false,
      raw: data,
      error: data?.message || data?.detail || `Sarvam API returned HTTP ${response.status}`,
    };
  }

  return {
    ok: true,
    attemptId: data?.attempt_id || data?.id || `sarvam_${Date.now()}`,
    raw: data,
  };
}

/**
 * Lists or creates outbound campaigns via Sarvam Samvaad Scheduling API.
 */
export async function createSarvamCampaign(input: SarvamCampaignInput): Promise<{
  ok: boolean;
  campaignId?: string;
  raw?: unknown;
  error?: string;
}> {
  const endpoint = `${SARVAM_BASE}/scheduling/v1/orgs/${encodeURIComponent(
    input.orgId
  )}/workspaces/${encodeURIComponent(input.workspaceId)}/campaigns`;

  const now = new Date();
  const start = new Date(now.getTime() + 180 * 1000); // Sarvam requires >= 120s in future
  const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);

  const body = {
    name: input.name,
    app_config: {
      app_id: input.appId,
      app_type: "agent",
      app_version: input.appVersion ?? 1,
      attempts_per_second: 0.5,
      connection_configs: [
        {
          ...(input.connectionId ? { connection_id: input.connectionId } : {}),
          phone_numbers: [input.agentPhoneNumber],
          weight: 1,
        },
      ],
      retry_config: {
        max_retries: 1,
        retry_on: {
          busy: { enabled: true },
          failed: { enabled: false },
          no_answer: { enabled: true },
        },
        retry_interval_minutes: [30],
        prioritize_fewer_retries: false,
      },
    },
    start_timestamp: start.toISOString(),
    end_timestamp: end.toISOString(),
    allowed_schedule: {
      timezone: "Asia/Kolkata",
      allowed_start_time: input.windowStartIst || "09:00",
      allowed_end_time: input.windowEndIst || "19:00",
      allowed_days: [
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
        "Sunday",
      ],
    },
  };

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": input.apiKey,
    },
    body: JSON.stringify(body),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    return {
      ok: false,
      raw: data,
      error: data?.error?.data?.details || data?.message || data?.detail || `Sarvam Scheduling HTTP ${response.status}`,
    };
  }

  return {
    ok: true,
    campaignId: data?.campaign_id || data?.id || `cmp_${Date.now()}`,
    raw: data,
  };
}

export interface SarvamInteractionItem {
  interaction_id: string;
  duration_in_seconds?: number;
  start_datetime?: string;
  end_datetime?: string;
  attempted_at?: string;
  language_name?: string;
  num_messages?: number;
  average_agent_response_time_in_seconds?: number;
  average_user_response_time_in_seconds?: number;
  user_contact?: string;
  channel_direction?: "inbound" | "outbound";
  is_debug_call?: number;
  failure_reason?: string;
  ended_by?: string;
  audio_url?: string;
  call_status?: string;
  campaign_id?: string;
  agent_variables?: {
    call_summary?: string;
    lead_disposition?: string;
    customer_name?: string;
    customer_city?: string;
    customer_phone?: string;
    monthly_consumption?: string;
    property_type?: string;
    roof_availability?: string;
    caller_type?: string;
    [key: string]: unknown;
  };
}

export interface SarvamDeploymentItem {
  deployment_id: string;
  name: string;
  status: string;
  app_id: string;
  app_version: number;
  channel_direction?: string;
  description?: string;
  inbound_config?: {
    operating_hours_start?: string;
    operating_hours_end?: string;
    timezone?: string;
    [key: string]: unknown;
  } | null;
  connection_configs?: Array<{ connection_id: string; phone_numbers: string[] }>;
  phone_numbers?: string[];
}

export async function fetchSarvamDeployments(params: {
  orgId: string;
  workspaceId: string;
  apiKey: string;
}): Promise<{
  ok: boolean;
  items: SarvamDeploymentItem[];
  error?: string;
}> {
  const url = `${SARVAM_BASE}/app-authoring/v1/orgs/${encodeURIComponent(
    params.orgId
  )}/workspaces/${encodeURIComponent(params.workspaceId)}/deployments`;

  const res = await fetch(url, { headers: { "X-API-Key": params.apiKey } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      items: [],
      error: data?.detail || data?.message || `Sarvam Deployments HTTP ${res.status}`,
    };
  }
  return {
    ok: true,
    items: Array.isArray(data?.items) ? data.items : [],
  };
}

/**
 * Updates a deployment's metadata (name, description, app_version, inbound_config) on Sarvam.
 */
export async function updateSarvamDeployment(params: {
  orgId: string;
  workspaceId: string;
  deploymentId: string;
  apiKey: string;
  name?: string;
  description?: string;
  appVersion?: number;
  inboundConfig?: Record<string, unknown>;
}): Promise<{ ok: boolean; raw?: unknown; error?: string }> {
  const url = `${SARVAM_BASE}/app-authoring/v1/orgs/${encodeURIComponent(
    params.orgId
  )}/workspaces/${encodeURIComponent(params.workspaceId)}/deployments/${encodeURIComponent(
    params.deploymentId
  )}`;

  const payload: Record<string, unknown> = {};
  if (params.name !== undefined) payload.name = params.name;
  if (params.description !== undefined) payload.description = params.description;
  if (params.appVersion !== undefined) payload.app_version = params.appVersion;
  if (params.inboundConfig !== undefined) payload.inbound_config = params.inboundConfig;

  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": params.apiKey,
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      raw: data,
      error: data?.detail || data?.message || `Sarvam Deployment PATCH HTTP ${res.status}`,
    };
  }
  return { ok: true, raw: data };
}

/**
 * Pauses or activates a Sarvam deployment via PUT /deployments/{id}/status.
 */
export async function updateSarvamDeploymentStatus(params: {
  orgId: string;
  workspaceId: string;
  deploymentId: string;
  apiKey: string;
  action: "active" | "pause";
}): Promise<{ ok: boolean; raw?: unknown; error?: string }> {
  const url = `${SARVAM_BASE}/app-authoring/v1/orgs/${encodeURIComponent(
    params.orgId
  )}/workspaces/${encodeURIComponent(params.workspaceId)}/deployments/${encodeURIComponent(
    params.deploymentId
  )}/status`;

  const res = await fetch(url, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": params.apiKey,
    },
    body: JSON.stringify({ action: params.action }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      raw: data,
      error: data?.detail || data?.message || `Sarvam Deployment Status HTTP ${res.status}`,
    };
  }
  return { ok: true, raw: data };
}

export async function fetchSarvamInteractions(params: {
  orgId: string;
  workspaceId: string;
  appId: string;
  apiKey: string;
  hoursBack?: number;
  limit?: number;
}): Promise<{ ok: boolean; items: SarvamInteractionItem[]; error?: string }> {
  const nowMs = Date.now();
  // +6h forward buffer covers IST/UTC timestamp skew in Sarvam analytics
  const endDt = new Date(nowMs + 6 * 3600 * 1000);
  const startDt = new Date(nowMs - (params.hoursBack ?? 168) * 3600 * 1000);
  const safeLimit = Math.min(100, Math.max(1, Math.round(params.limit ?? 100)));

  const url = `${SARVAM_BASE}/analytics/v1/${encodeURIComponent(
    params.orgId
  )}/${encodeURIComponent(params.workspaceId)}/${encodeURIComponent(
    params.appId
  )}/interactions?start_datetime=${encodeURIComponent(
    startDt.toISOString()
  )}&end_datetime=${encodeURIComponent(endDt.toISOString())}&limit=${safeLimit}`;

  const res = await fetch(url, {
    headers: { "X-API-Key": params.apiKey },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      items: [],
      error: data?.detail || data?.message || `Sarvam Analytics HTTP ${res.status}`,
    };
  }
  return {
    ok: true,
    items: Array.isArray(data?.items) ? data.items : [],
  };
}

export interface SarvamTranscriptMessage {
  turn_id?: number;
  role?: "assistant" | "user" | string;
  content?: string;
  language_name?: string;
}

/**
 * Fetches full turn-by-turn transcript for an interaction from Sarvam Analytics API.
 */
export async function fetchSarvamTranscript(params: {
  orgId: string;
  workspaceId: string;
  appId: string;
  interactionId: string;
  apiKey: string;
}): Promise<{
  ok: boolean;
  transcript: Array<{ speaker: "agent" | "customer"; text: string; timestamp?: string }>;
  error?: string;
}> {
  const url = `${SARVAM_BASE}/analytics/v1/${encodeURIComponent(
    params.orgId
  )}/${encodeURIComponent(params.workspaceId)}/${encodeURIComponent(
    params.appId
  )}/transcripts/${params.interactionId}`;

  const res = await fetch(url, { headers: { "X-API-Key": params.apiKey } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      transcript: [],
      error: data?.detail || data?.message || `Sarvam Transcript HTTP ${res.status}`,
    };
  }

  const rawMsgs: SarvamTranscriptMessage[] = Array.isArray(data?.messages)
    ? data.messages
    : [];

  const transcript = rawMsgs
    .map((m, idx) => ({
      speaker: (m.role === "assistant" ? "agent" : "customer") as "agent" | "customer",
      text: String(m.content || "").replace(/<interruption>/gi, "").trim(),
      timestamp: m.turn_id ? `Turn ${m.turn_id}` : `Turn ${idx + 1}`,
    }))
    .filter((t) => Boolean(t.text));

  return { ok: true, transcript };
}

/**
 * Verifies Sarvam Samvaad webhook HMAC-SHA256 signature.
 * Signature payload format: `${timestamp}.${rawBody}` signed with `whsec_...` secret.
 */
export function verifySarvamWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  timestampHeader: string | null,
  secret: string
): boolean {
  if (!signatureHeader || !timestampHeader || !secret) {
    return false;
  }

  const normalizedSecret = secret.startsWith("whsec_")
    ? secret.slice("whsec_".length)
    : secret;

  const signedPayload = `${timestampHeader}.${rawBody}`;
  const expectedHex = crypto
    .createHmac("sha256", normalizedSecret)
    .update(signedPayload, "utf8")
    .digest("hex");

  const expectedBase64 = crypto
    .createHmac("sha256", normalizedSecret)
    .update(signedPayload, "utf8")
    .digest("base64");

  const cleanSig = signatureHeader.replace(/^v1=|^sha256=/, "").trim();

  const compareSafe = (a: string, b: string) => {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  };

  return compareSafe(cleanSig, expectedHex) || compareSafe(cleanSig, expectedBase64);
}
