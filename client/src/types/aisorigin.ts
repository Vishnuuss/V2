export type CallDirection = "inbound" | "outbound";
export type CallMode = "single" | "campaign" | "inbound";
export type CallStatus =
  | "queued"
  | "ringing"
  | "in_progress"
  | "completed"
  | "no_answer"
  | "failed"
  | "busy";

export type CallDisposition =
  | "interested"
  | "callback"
  | "not_interested"
  | "voicemail"
  | "dnd_opt_out"
  | "unknown";

export interface TranscriptTurn {
  speaker: "agent" | "customer";
  text: string;
  timestamp?: string;
}

export interface ClientWorkspace {
  id: string;
  name: string;
  slug: string;
  industry: string;
  primaryLanguage: string;
  planTier: string;
  ratePerMinInr: number;
  estimatedCogsPerMinInr: number;
  monthlyRetainerInr: number;
  walletBalanceInr: number;
  lowBalanceThresholdInr: number;
  sarvamOrgId: string;
  sarvamWorkspaceId: string;
  status: "active" | "paused" | "suspended";
  createdAt: string;
}

export type AgentConnectionStatus = "Connected" | "Not Connected";
export type CampaignLeadConnectionStatus = "Connected" | "Not Connected";

export interface AgentInboundSchedule {
  startTimeIst?: string;
  endTimeIst?: string;
  days?: string[];
  timezone?: string;
}

export interface VoiceAgent {
  id: string;
  clientId: string;
  name: string;
  language: string;
  sarvamAppId: string;
  sarvamAppVersion: number;
  sarvamConnectionId?: string;
  sarvamDeploymentId?: string;
  didNumber: string;
  direction: "inbound" | "outbound" | "both";
  systemPromptSummary: string;
  connectionStatus: AgentConnectionStatus;
  inboundSchedule?: AgentInboundSchedule;
  lastSyncedAt?: string;
  isActive: boolean;
}

export interface CampaignRecord {
  id: string;
  clientId: string;
  agentId: string;
  name: string;
  sarvamCampaignId?: string;
  status: "draft" | "scheduled" | "running" | "paused" | "completed" | "cancelled";
  windowStartIst: string;
  windowEndIst: string;
  maxRetries: number;
  totalLeads: number;
  dndSkippedLeads: number;
  completedLeads: number;
  connectedLeads: number;
  createdAt: string;
}

export interface CallLogRecord {
  id: string;
  clientId: string;
  agentId: string;
  campaignId?: string | null;
  sarvamAttemptId: string;
  direction: CallDirection;
  callMode: CallMode;
  fromNumber: string;
  toNumber: string;
  leadName: string;
  status: CallStatus;
  durationSeconds: number;
  billedMinutes: number;
  cogsInr: number;
  billedInr: number;
  disposition: CallDisposition;
  summary: string;
  transcript: TranscriptTurn[];
  recordingUrl?: string;
  rawPayload?: Record<string, unknown> | null;
  startedAt: string;
}

export interface WalletTransaction {
  id: string;
  clientId: string;
  type: "credit_topup" | "topup" | "call_debit" | "retainer_fee" | "manual_adjustment" | "adjustment";
  amountInr: number;
  description: string;
  referenceId?: string;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  clientId: string;
  amountReceivedInr: number;
  baseAmountInr: number;
  gstAmountInr: number;
  upiTransactionId: string;
  entryType: "credit" | "reversal";
  reversesPaymentId?: string | null;
  notes?: string | null;
  addedByEmail: string;
  createdAt: string;
}

export interface PaymentRequestRecord {
  id: string;
  clientId: string;
  creditsRequestedInr: number;
  gstAmountInr: number;
  totalPaidInr: number;
  upiTransactionId: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
}

export interface PlatformHealth {
  mode: "live" | "hybrid" | "demo";
  supabaseConfigured: boolean;
  sarvamConfigured: boolean;
  defaultSellRateInr: number;
  estimatedCogsInr: number;
}
