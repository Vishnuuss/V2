const SARVAM_BASE = "https://apps.sarvam.ai/api";

export interface SarvamDeploymentItem {
  deployment_id: string;
  name: string;
  status: string;
  app_id: string;
  app_version: number;
  channel_direction?: string;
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
}): Promise<{ ok: boolean; items: SarvamDeploymentItem[]; error?: string }> {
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
  return { ok: true, items: Array.isArray(data?.items) ? data.items : [] };
}

export async function updateSarvamDeployment(params: {
  orgId: string;
  workspaceId: string;
  deploymentId: string;
  apiKey: string;
  name?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const url = `${SARVAM_BASE}/app-authoring/v1/orgs/${encodeURIComponent(
    params.orgId
  )}/workspaces/${encodeURIComponent(params.workspaceId)}/deployments/${encodeURIComponent(
    params.deploymentId
  )}`;

  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": params.apiKey,
    },
    body: JSON.stringify({ ...(params.name !== undefined ? { name: params.name } : {}) }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      error: data?.detail || data?.message || `Sarvam PATCH HTTP ${res.status}`,
    };
  }
  return { ok: true };
}

export async function updateSarvamDeploymentStatus(params: {
  orgId: string;
  workspaceId: string;
  deploymentId: string;
  apiKey: string;
  action: "active" | "pause";
}): Promise<{ ok: boolean; error?: string }> {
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
      error: data?.detail || data?.message || `Sarvam Status HTTP ${res.status}`,
    };
  }
  return { ok: true };
}

export async function createSarvamDeployment(params: {
  orgId: string;
  workspaceId: string;
  apiKey: string;
  name: string;
  appId: string;
  appVersion: number;
  didNumber: string;
  direction: "inbound" | "outbound" | "both";
}): Promise<{ ok: boolean; deploymentId?: string; error?: string }> {
  const url = `${SARVAM_BASE}/app-authoring/v1/orgs/${encodeURIComponent(
    params.orgId
  )}/workspaces/${encodeURIComponent(params.workspaceId)}/deployments`;

  const channelDirection =
    params.direction === "inbound"
      ? "inbound"
      : params.direction === "outbound"
      ? "outbound"
      : "inbound_outbound";

  const payload = {
    name: params.name,
    app_id: params.appId,
    app_version: params.appVersion,
    channel_direction: channelDirection,
    phone_numbers: [params.didNumber],
  };

  const res = await fetch(url, {
    method: "POST",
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
      error: data?.detail || data?.message || `Sarvam Create Deployment HTTP ${res.status}`,
    };
  }
  return {
    ok: true,
    deploymentId: data?.deployment_id || data?.id || undefined,
  };
}
