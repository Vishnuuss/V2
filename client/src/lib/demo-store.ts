import type {
  CallLogRecord,
  CampaignRecord,
  ClientWorkspace,
  VoiceAgent,
  WalletTransaction,
} from "@/types/aisorigin";
import { calculatePulseBilling } from "./compliance";

export interface DemoDatabase {
  clients: ClientWorkspace[];
  agents: VoiceAgent[];
  campaigns: CampaignRecord[];
  callLogs: CallLogRecord[];
  transactions: WalletTransaction[];
  dndOptOuts: Record<string, string[]>;
}

const initialSeed = (): DemoDatabase => {
  const clients: ClientWorkspace[] = [
    {
      id: "cli_srisai",
      name: "Sri Sai Properties (Hyderabad)",
      slug: "sri-sai-properties",
      industry: "Real Estate & Open Plots",
      primaryLanguage: "te-IN",
      planTier: "growth",
      ratePerMinInr: 5.0,
      estimatedCogsPerMinInr: 3.9,
      monthlyRetainerInr: 7999,
      walletBalanceInr: 4850.0,
      lowBalanceThresholdInr: 500,
      sarvamOrgId: "org_aisorigin_hq",
      sarvamWorkspaceId: "ws_srisai_te_01",
      status: "active",
      createdAt: "2026-11-18T10:00:00.000Z",
    },
    {
      id: "cli_vijaya_dental",
      name: "Vijaya Dental & Implant Care (Vizag)",
      slug: "vijaya-dental-vizag",
      industry: "Healthcare & Clinics",
      primaryLanguage: "te-IN",
      planTier: "starter",
      ratePerMinInr: 5.0,
      estimatedCogsPerMinInr: 3.9,
      monthlyRetainerInr: 4999,
      walletBalanceInr: 2340.0,
      lowBalanceThresholdInr: 500,
      sarvamOrgId: "org_aisorigin_hq",
      sarvamWorkspaceId: "ws_vijaya_dental_02",
      status: "active",
      createdAt: "2026-11-24T12:30:00.000Z",
    },
  ];

  const agents: VoiceAgent[] = [
    {
      id: "agt_priya_re",
      clientId: "cli_srisai",
      name: "Priya — Telugu Plot Advisor",
      language: "te-IN (Tenglish)",
      sarvamAppId: "app_srisai_priya_v3",
      sarvamAppVersion: 3,
      sarvamConnectionId: "conn_vobiz_hyd_01",
      didNumber: "+918047168101",
      direction: "both",
      systemPromptSummary:
        "Greets leads in warm Telugu/Tenglish, verifies Shamshabad/Shadnagar plot budget (₹18L–₹35L), and books Sunday cab site visits.",
      connectionStatus: "Connected",
      isActive: true,
    },
    {
      id: "agt_kiran_inbound",
      clientId: "cli_srisai",
      name: "Kiran — Inbound Receptionist",
      language: "te-IN (Tenglish)",
      sarvamAppId: "app_srisai_kiran_in",
      sarvamAppVersion: 1,
      sarvamConnectionId: "conn_vobiz_hyd_01",
      didNumber: "+918047168102",
      direction: "inbound",
      systemPromptSummary:
        "Answers missed calls from hoarding/Meta ads, shares brochure link on WhatsApp, and captures preferred plot size.",
      connectionStatus: "Connected",
      isActive: true,
    },
    {
      id: "agt_anu_dental",
      clientId: "cli_vijaya_dental",
      name: "Anusha — Appointment Desk",
      language: "te-IN (Tenglish)",
      sarvamAppId: "app_vijaya_anusha_v2",
      sarvamAppVersion: 2,
      sarvamConnectionId: "conn_vobiz_vzg_01",
      didNumber: "+918914019200",
      direction: "both",
      systemPromptSummary:
        "Confirms dental root-canal & implant slots in Vizag (MVP Colony branch) and handles inbound rescheduling.",
      connectionStatus: "Connected",
      isActive: true,
    },
  ];

  const campaigns: CampaignRecord[] = [
    {
      id: "cmp_shadnagar_dec",
      clientId: "cli_srisai",
      agentId: "agt_priya_re",
      name: "Shadnagar Highway Plots — Dec Weekend Drive",
      sarvamCampaignId: "scmp_88412",
      status: "running",
      windowStartIst: "09:00",
      windowEndIst: "19:00",
      maxRetries: 2,
      totalLeads: 250,
      dndSkippedLeads: 14,
      completedLeads: 168,
      connectedLeads: 112,
      createdAt: "2026-12-03T04:00:00.000Z",
    },
    {
      id: "cmp_vizag_recalls",
      clientId: "cli_vijaya_dental",
      agentId: "agt_anu_dental",
      name: "6-Month Cleaning Recall (Vizag)",
      sarvamCampaignId: "scmp_88390",
      status: "completed",
      windowStartIst: "09:30",
      windowEndIst: "18:30",
      maxRetries: 2,
      totalLeads: 120,
      dndSkippedLeads: 6,
      completedLeads: 114,
      connectedLeads: 84,
      createdAt: "2026-12-02T05:30:00.000Z",
    },
  ];

  const c1 = calculatePulseBilling(94, 5.0, 3.9);
  const c2 = calculatePulseBilling(52, 5.0, 3.9);
  const c3 = calculatePulseBilling(136, 5.0, 3.9);
  const c4 = calculatePulseBilling(78, 5.0, 3.9);

  const callLogs: CallLogRecord[] = [
    {
      id: "call_001",
      clientId: "cli_srisai",
      agentId: "agt_priya_re",
      campaignId: "cmp_shadnagar_dec",
      sarvamAttemptId: "att_srv_90124",
      direction: "outbound",
      callMode: "campaign",
      fromNumber: "+918047168101",
      toNumber: "+919848011223",
      leadName: "Ramesh Naidu",
      status: "completed",
      durationSeconds: 94,
      billedMinutes: c1.billedMinutes,
      cogsInr: c1.cogsInr,
      billedInr: c1.billedInr,
      disposition: "interested",
      summary:
        "Confirmed interest in 200 sq. yd HMDA plot near Shadnagar. Booked Sunday 10:30 AM cab pickup from Kukatpally.",
      transcript: [
        {
          speaker: "agent",
          text: "Namaskaram Ramesh garu! Sri Sai Properties nundi Priya matladutunnanu. Shadnagar Highway HMDA plots gurinchi enquiry pettaru kada, ippudu 2 minutes matladocha?",
          timestamp: "00:02",
        },
        {
          speaker: "customer",
          text: "Haan cheppandi Priya, price per square yard entha undi currently?",
          timestamp: "00:11",
        },
        {
          speaker: "agent",
          text: "Sir, present launch offer ₹16,500 per square yard undi, spot registration available. Ee Sunday morning 10:30 ki free cab site visit arrange cheyyamantara?",
          timestamp: "00:19",
        },
        {
          speaker: "customer",
          text: "Sunday 10:30 okay, Kukatpally Metro dagara pickup chesukondi.",
          timestamp: "00:34",
        },
      ],
      startedAt: "2026-12-03T11:20:00.000Z",
    },
    {
      id: "call_002",
      clientId: "cli_srisai",
      agentId: "agt_kiran_inbound",
      campaignId: null,
      sarvamAttemptId: "att_srv_90125",
      direction: "inbound",
      callMode: "inbound",
      fromNumber: "+919949022334",
      toNumber: "+918047168102",
      leadName: "Srinivas Rao",
      status: "completed",
      durationSeconds: 52,
      billedMinutes: c2.billedMinutes,
      cogsInr: c2.cogsInr,
      billedInr: c2.billedInr,
      disposition: "callback",
      summary:
        "Inbound caller saw Shamshabad hoarding. Requested brochure PDF and evening 6 PM sales manager callback.",
      transcript: [
        {
          speaker: "agent",
          text: "Welcome to Sri Sai Properties, nenu Kiran. Meeku Shamshabad leda Shadnagar project details kavala sir?",
          timestamp: "00:02",
        },
        {
          speaker: "customer",
          text: "Shamshabad venture brochure WhatsApp cheyandi, evening 6 tarvata manager tho matladutanu.",
          timestamp: "00:10",
        },
      ],
      startedAt: "2026-12-03T12:05:00.000Z",
    },
    {
      id: "call_003",
      clientId: "cli_srisai",
      agentId: "agt_priya_re",
      campaignId: null,
      sarvamAttemptId: "att_srv_90126",
      direction: "outbound",
      callMode: "single",
      fromNumber: "+918047168101",
      toNumber: "+919701554433",
      leadName: "Padmavathi Reddy",
      status: "completed",
      durationSeconds: 136,
      billedMinutes: c3.billedMinutes,
      cogsInr: c3.cogsInr,
      billedInr: c3.billedInr,
      disposition: "interested",
      summary:
        "Verified budget ₹25L–₹30L for 167 sq. yd corner plot. Requested bank loan eligibility details.",
      transcript: [
        {
          speaker: "agent",
          text: "Namaskaram Padmavathi garu, meeru immediate callback request chesaru kada—Shadnagar corner plots gurinchi details share cheyyanu.",
          timestamp: "00:03",
        },
        {
          speaker: "customer",
          text: "Yes, SBI or HDFC bank loan facility untunda ee layout ki?",
          timestamp: "00:14",
        },
        {
          speaker: "agent",
          text: "Tappakunda madam, RERA & LP approved layout kabatti 70% varaku SBI & HDFC loan sanction avtundi.",
          timestamp: "00:22",
        },
      ],
      startedAt: "2026-12-03T13:10:00.000Z",
    },
    {
      id: "call_004",
      clientId: "cli_vijaya_dental",
      agentId: "agt_anu_dental",
      campaignId: "cmp_vizag_recalls",
      sarvamAttemptId: "att_srv_90201",
      direction: "outbound",
      callMode: "campaign",
      fromNumber: "+918914019200",
      toNumber: "+919866123456",
      leadName: "Karthik Varma",
      status: "completed",
      durationSeconds: 78,
      billedMinutes: c4.billedMinutes,
      cogsInr: c4.cogsInr,
      billedInr: c4.billedInr,
      disposition: "interested",
      summary:
        "Confirmed Saturday 4:00 PM dental scaling appointment at MVP Colony Vizag clinic.",
      transcript: [
        {
          speaker: "agent",
          text: "Namaskaram Karthik garu, Vijaya Dental Care MVP Colony nundi Anusha matladutunnanu. Mee 6-month dental checkup ki Saturday 4 PM slot book cheyamantara?",
          timestamp: "00:02",
        },
        {
          speaker: "customer",
          text: "Okay Anusha, Saturday 4 PM confirm cheyandi.",
          timestamp: "00:12",
        },
      ],
      startedAt: "2026-12-03T10:45:00.000Z",
    },
  ];

  const transactions: WalletTransaction[] = [
    {
      id: "tx_01",
      clientId: "cli_srisai",
      type: "credit_topup",
      amountInr: 5000.0,
      description: "Initial Prepaid Calling Credits (1,000 mins @ ₹5.00/min)",
      referenceId: "pay_rzp_demo01",
      createdAt: "2026-12-01T09:00:00.000Z",
    },
    {
      id: "tx_02",
      clientId: "cli_srisai",
      type: "call_debit",
      amountInr: -10.0,
      description: "Outbound call to Ramesh Naidu (2 pulse mins @ ₹5.00/min)",
      referenceId: "att_srv_90124",
      createdAt: "2026-12-03T11:21:34.000Z",
    },
    {
      id: "tx_03",
      clientId: "cli_vijaya_dental",
      type: "credit_topup",
      amountInr: 2500.0,
      description: "Pilot Credits Recharge (500 mins @ ₹5.00/min)",
      referenceId: "pay_rzp_demo02",
      createdAt: "2026-12-01T11:00:00.000Z",
    },
  ];

  return {
    clients,
    agents,
    campaigns,
    callLogs,
    transactions,
    dndOptOuts: {
      cli_srisai: ["+919000000001", "+919000000002"],
      cli_vijaya_dental: ["+919000000009"],
    },
  };
};

// Persist demo state across Next.js hot reloads in dev mode
const globalForDemo = globalThis as unknown as { __aisoriginDemoDb?: DemoDatabase };

export function getDemoDb(): DemoDatabase {
  if (!globalForDemo.__aisoriginDemoDb) {
    globalForDemo.__aisoriginDemoDb = initialSeed();
  }
  return globalForDemo.__aisoriginDemoDb;
}
