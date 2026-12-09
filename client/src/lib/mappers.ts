import type {
  CallLogRecord,
  CampaignRecord,
  ClientWorkspace,
  PaymentRecord,
  VoiceAgent,
  WalletTransaction,
} from "@/types/aisorigin";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function mapClientRow(row: any): ClientWorkspace {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    industry: row.industry || "General",
    primaryLanguage: row.primary_language || "te-IN",
    planTier: row.plan_tier || "growth",
    ratePerMinInr: Number(row.rate_per_min_inr ?? 5.0),
    estimatedCogsPerMinInr: Number(row.estimated_cogs_per_min_inr ?? 3.9),
    monthlyRetainerInr: Number(row.monthly_retainer_inr ?? 4999),
    walletBalanceInr: Number(row.wallet_balance_inr ?? 0),
    lowBalanceThresholdInr: Number(row.low_balance_threshold_inr ?? 500),
    sarvamOrgId: row.sarvam_org_id || "",
    sarvamWorkspaceId: row.sarvam_workspace_id || "",
    status: row.status || "active",
    createdAt: row.created_at || new Date().toISOString(),
  };
}

export function mapAgentRow(row: any): VoiceAgent {
  const isActive = Boolean(row.is_active ?? true);
  const connectionStatus =
    row.connection_status === "Not Connected" || !isActive
      ? "Not Connected"
      : "Connected";
  return {
    id: row.id,
    clientId: row.client_id,
    name: row.name,
    language: row.language || "te-IN",
    sarvamAppId: row.sarvam_app_id || "",
    sarvamAppVersion: Number(row.sarvam_app_version ?? 1),
    sarvamConnectionId: row.sarvam_connection_id || undefined,
    sarvamDeploymentId: row.sarvam_deployment_id || undefined,
    didNumber: row.did_number || "",
    direction: row.direction || "both",
    systemPromptSummary: row.system_prompt_summary || "",
    connectionStatus,
    inboundSchedule: row.inbound_schedule_json || undefined,
    lastSyncedAt: row.last_synced_at || undefined,
    isActive,
  };
}

export function mapCampaignRow(row: any): CampaignRecord {
  return {
    id: row.id,
    clientId: row.client_id,
    agentId: row.agent_id,
    name: row.name,
    sarvamCampaignId: row.sarvam_campaign_id || undefined,
    status: row.status || "scheduled",
    windowStartIst: row.window_start_ist || "09:00",
    windowEndIst: row.window_end_ist || "19:00",
    maxRetries: Number(row.max_retries ?? 2),
    totalLeads: Number(row.total_leads ?? 0),
    dndSkippedLeads: Number(row.dnd_skipped_leads ?? 0),
    completedLeads: Number(row.completed_leads ?? 0),
    connectedLeads: Number(row.connected_leads ?? 0),
    createdAt: row.created_at || new Date().toISOString(),
  };
}

export function mapCallLogRow(row: any): CallLogRecord {
  const attemptId = row.sarvam_attempt_id || "";
  const rawRecUrl = row.recording_url || undefined;
  const shouldProxy =
    Boolean(attemptId && attemptId.includes("/")) &&
    (!rawRecUrl || rawRecUrl.includes("indus.sarvam.ai") || rawRecUrl.includes("agents.sarvam.ai"));

  const recordingUrl = shouldProxy
    ? `/api/calls/audio?clientId=${encodeURIComponent(row.client_id || "")}&interactionId=${encodeURIComponent(attemptId)}`
    : rawRecUrl;

  return {
    id: row.id,
    clientId: row.client_id,
    agentId: row.agent_id || "",
    campaignId: row.campaign_id || null,
    sarvamAttemptId: attemptId,
    direction: row.direction || "outbound",
    callMode: row.call_mode || "single",
    fromNumber: row.from_number || "",
    toNumber: row.to_number || "",
    leadName: row.lead_name || "Caller",
    status: row.status || "completed",
    durationSeconds: Number(row.duration_seconds ?? 0),
    billedMinutes: Number(row.billed_minutes ?? 0),
    cogsInr: Number(row.cogs_inr ?? 0),
    billedInr: Number(row.billed_inr ?? 0),
    disposition: row.disposition || "unknown",
    summary: row.summary || "",
    transcript: Array.isArray(row.transcript_json) ? row.transcript_json : [],
    recordingUrl,
    rawPayload: row.raw_webhook_payload || null,
    startedAt: row.started_at || row.created_at || new Date().toISOString(),
  };
}

export function mapTransactionRow(row: any): WalletTransaction {
  return {
    id: row.id,
    clientId: row.client_id,
    type: row.type || "credit_topup",
    amountInr: Number(row.amount_inr ?? 0),
    description: row.description || "",
    referenceId: row.reference_id || undefined,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

export function mapPaymentRow(row: any): PaymentRecord {
  return {
    id: row.id,
    clientId: row.client_id,
    amountReceivedInr: Number(row.amount_received_inr ?? 0),
    baseAmountInr: Number(row.base_amount_inr ?? 0),
    gstAmountInr: Number(row.gst_amount_inr ?? 0),
    upiTransactionId: row.upi_transaction_id || "",
    entryType: row.entry_type === "reversal" ? "reversal" : "credit",
    reversesPaymentId: row.reverses_payment_id || null,
    notes: row.notes || null,
    addedByEmail: row.added_by_email || "",
    createdAt: row.created_at || new Date().toISOString(),
  };
}
