"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  CreditCard,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Users,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { formatINR } from "@/lib/format";
import { AdminLoginScreen } from "./AdminLoginScreen";

type AdminTab = "overview" | "clients" | "agents" | "credits" | "payments";

interface AdminUser {
  id: string;
  email: string;
  name: string;
}

interface OverviewMetrics {
  totalClients: number;
  activeClients: number;
  totalAgents: number;
  connectedAgents: number;
  totalCreditsSoldBaseInr: number;
  totalGrossReceivedInr: number;
  totalGstCollectedInr: number;
  creditsUsedInr: number;
  totalWalletBalanceInr: number;
}

interface ClientPortalLoginRow {
  id: string;
  email: string;
  role: string;
  isActive: boolean;
  lastLoginAt?: string | null;
}

interface ClientOnboardingChecklist {
  doc01_proposal_sent?: boolean;
  doc02_msa_signed?: boolean;
  doc03_setup_invoice_paid?: boolean;
  doc04_welcome_sent?: boolean;
  doc05_voice_brain_received?: boolean;
  doc06_dlt_kyc_verified?: boolean;
  doc07_uat_signed?: boolean;
  doc08_handover_done?: boolean;
  notes?: string | null;
}

interface AdminClientRow {
  id: string;
  name: string;
  industry: string;
  ratePerMinInr: number;
  walletBalanceInr: number;
  status: "active" | "suspended";
  agentCount: number;
  usageInr: number;
  sarvamWorkspaceId?: string;
  gstin?: string;
  setupFeeInr?: number;
  setupPaid?: boolean;
  instantWebhookKey?: string | null;
  portalLogins?: ClientPortalLoginRow[];
  onboarding?: ClientOnboardingChecklist | null;
  createdAt: string;
}

const ONBOARDING_DOCS: Array<{ key: keyof ClientOnboardingChecklist; label: string }> = [
  { key: "doc01_proposal_sent", label: "DOC-01 • Proposal & Quote Sent" },
  { key: "doc02_msa_signed", label: "DOC-02 • MSA + TRAI/DPDP Signed" },
  { key: "doc03_setup_invoice_paid", label: "DOC-03 • Setup Fee + GST Invoice Paid" },
  { key: "doc04_welcome_sent", label: "DOC-04 • Welcome Kit Sent" },
  { key: "doc05_voice_brain_received", label: "DOC-05 • Voice Brain & Script Intake Received" },
  { key: "doc06_dlt_kyc_verified", label: "DOC-06 • DLT & DPDP Consent KYC Verified" },
  { key: "doc07_uat_signed", label: "DOC-07 • UAT Testing Scorecard Signed" },
  { key: "doc08_handover_done", label: "DOC-08 • Live Portal Handover Completed" },
];

interface AdminAgentRow {
  id: string;
  clientId: string;
  ownerClientName: string;
  name: string;
  didNumber: string;
  sarvamAppId: string;
  sarvamAppVersion: number;
  connectionStatus: "Connected" | "Not Connected";
  lastSyncedAt?: string | null;
}

interface AdminPaymentRow {
  id: string;
  clientId: string;
  clientName: string;
  amountReceivedInr: number;
  baseAmountInr: number;
  gstAmountInr: number;
  upiTransactionId: string;
  entryType: "credit" | "reversal";
  isReversed: boolean;
  notes?: string | null;
  addedByEmail: string;
  createdAt: string;
}

interface AdminPaymentRequestRow {
  id: string;
  clientId: string;
  clientName: string;
  creditsRequestedInr: number;
  gstAmountInr: number;
  totalPaidInr: number;
  upiTransactionId: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
}

interface AuditLogRow {
  id: string;
  admin_email: string;
  action: string;
  resource_type: string;
  resource_id?: string | null;
  details_json: Record<string, unknown>;
  ip_address: string;
  created_at: string;
}

const NAV_ITEMS: Array<{
  id: AdminTab;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "overview", label: "Overview", subtitle: "Clients, credits & usage", icon: LayoutDashboard },
  { id: "clients", label: "Clients", subtitle: "Manage tenants & balances", icon: Users },
  { id: "agents", label: "Agents", subtitle: "All agents & server sync", icon: Bot },
  { id: "credits", label: "Add Credits", subtitle: "Approve UTR & issue credits", icon: CreditCard },
  { id: "payments", label: "Payments History", subtitle: "Immutable ledger & audit", icon: History },
];

export function OwnerAdminConsole() {
  const [authChecked, setAuthChecked] = useState(false);
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>("overview");
  const [mobileOpen, setMobileOpen] = useState(false);

  const [overview, setOverview] = useState<OverviewMetrics | null>(null);
  const [clients, setClients] = useState<AdminClientRow[]>([]);
  const [agents, setAgents] = useState<AdminAgentRow[]>([]);
  const [payments, setPayments] = useState<AdminPaymentRow[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<AdminPaymentRequestRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [migrationWarning, setMigrationWarning] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Add / Edit Client + Multi-Tenant Portal Login + Onboarding Modal state
  const [showAddClient, setShowAddClient] = useState(false);
  const [creatingClient, setCreatingClient] = useState(false);
  const [newClientName, setNewClientName] = useState("");
  const [newClientIndustry, setNewClientIndustry] = useState("");
  const [newClientRate, setNewClientRate] = useState("6.00");
  const [newClientSetupFee, setNewClientSetupFee] = useState("20000");
  const [newClientPortalEmail, setNewClientPortalEmail] = useState("");
  const [newClientPortalPassword, setNewClientPortalPassword] = useState("");
  const [newClientWorkspaceId, setNewClientWorkspaceId] = useState("");
  const [editingClient, setEditingClient] = useState<AdminClientRow | null>(null);
  const [editClientName, setEditClientName] = useState("");
  const [editClientIndustry, setEditClientIndustry] = useState("");
  const [editClientRate, setEditClientRate] = useState("6.00");
  const [editClientWorkspaceId, setEditClientWorkspaceId] = useState("");
  const [portalModalClient, setPortalModalClient] = useState<AdminClientRow | null>(null);
  const [portalEmailInput, setPortalEmailInput] = useState("");
  const [portalPassInput, setPortalPassInput] = useState("");
  const [portalBusy, setPortalBusy] = useState(false);
  const [checklistClient, setChecklistClient] = useState<AdminClientRow | null>(null);
  const [checklistBusy, setChecklistBusy] = useState(false);

  // Agents sync & Add / Link Agent state
  const [syncingAgents, setSyncingAgents] = useState(false);
  const [showAddAgent, setShowAddAgent] = useState(false);
  const [newAgentClientId, setNewAgentClientId] = useState("");
  const [newAgentName, setNewAgentName] = useState("");
  const [newAgentAppId, setNewAgentAppId] = useState("");
  const [newAgentAppVersion, setNewAgentAppVersion] = useState("2");
  const [newAgentDid, setNewAgentDid] = useState("+91");
  const [newAgentDirection, setNewAgentDirection] = useState<"both" | "inbound" | "outbound">("both");
  const [newAgentLanguage, setNewAgentLanguage] = useState("te-IN");
  const [newAgentDeployRemote, setNewAgentDeployRemote] = useState(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const [reassignAgent, setReassignAgent] = useState<AdminAgentRow | null>(null);
  const [reassignTargetClientId, setReassignTargetClientId] = useState("");

  // Add Credits (Main Feature) state
  const [creditClientId, setCreditClientId] = useState("");
  const [creditAmountInput, setCreditAmountInput] = useState("");
  const [creditUtr, setCreditUtr] = useState("");
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [creditBusy, setCreditBusy] = useState(false);

  // Reversal modal state
  const [reverseTarget, setReverseTarget] = useState<AdminPaymentRow | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reverseBusy, setReverseBusy] = useState(false);

  // Payments subview toggle
  const [ledgerView, setLedgerView] = useState<"payments" | "audit">("payments");

  const applyBootstrapPayload = useCallback((data: {
    admin?: AdminUser;
    overview?: OverviewMetrics | null;
    clients?: AdminClientRow[];
    agents?: AdminAgentRow[];
    payments?: AdminPaymentRow[];
    requests?: AdminPaymentRequestRow[];
    logs?: AuditLogRow[];
    migrationWarning?: string | null;
  }) => {
    const nextClients: AdminClientRow[] = data.clients || [];
    const loadedRequests: AdminPaymentRequestRow[] = data.requests || [];
    if (data.admin) {
      setAdmin(data.admin);
    }
    setOverview(data.overview || null);
    setClients(nextClients);
    setAgents(data.agents || []);
    setPayments(data.payments || []);
    setPaymentRequests(loadedRequests);
    setAuditLogs(data.logs || []);
    setMigrationWarning(data.migrationWarning || null);

    const firstPending = loadedRequests.find((r) => r.status === "pending");
    if (firstPending) {
      setCreditClientId(firstPending.clientId);
      setCreditUtr(firstPending.upiTransactionId);
      setCreditAmountInput(String(firstPending.creditsRequestedInr));
      setSelectedRequestId(firstPending.id);
    } else {
      setCreditClientId((prev) =>
        prev && nextClients.some((c) => c.id === prev)
          ? prev
          : nextClients[0]?.id || ""
      );
      setCreditUtr("");
      setCreditAmountInput("");
      setSelectedRequestId(null);
    }
  }, []);

  const loadAll = useCallback(async () => {
    const res = await fetch("/api/bootstrap");
    if (res.status === 401) {
      setAdmin(null);
      return;
    }
    if (!res.ok) return;
    const data = await res.json();
    applyBootstrapPayload(data);
  }, [applyBootstrapPayload]);

  useEffect(() => {
    fetch("/api/bootstrap")
      .then(async (r) => {
        if (r.status === 401) {
          setAdmin(null);
          return;
        }
        if (!r.ok) return;
        const data = await r.json();
        if (data.admin) {
          applyBootstrapPayload(data);
        }
      })
      .finally(() => setAuthChecked(true));
  }, [applyBootstrapPayload]);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setAdmin(null);
  }

  async function handleCreateClient(e: React.FormEvent) {
    e.preventDefault();
    if (creatingClient) return;
    setCreatingClient(true);
    setBanner(null);
    try {
      const res = await fetch("/api/clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newClientName,
          industry: newClientIndustry || "General",
          ratePerMinInr: Number(newClientRate) || 6,
          setupFeeInr: Number(newClientSetupFee) || 20000,
          ...(newClientWorkspaceId.trim()
            ? { sarvamWorkspaceId: newClientWorkspaceId.trim() }
            : {}),
          ...(newClientPortalEmail.trim() && newClientPortalPassword
            ? {
                portalEmail: newClientPortalEmail.trim(),
                portalPassword: newClientPortalPassword,
              }
            : {}),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        if (data.client) {
          const created: AdminClientRow = {
            id: data.client.id,
            name: data.client.name,
            industry: data.client.industry || newClientIndustry || "General",
            ratePerMinInr: Number(data.client.rate_per_min_inr ?? newClientRate) || 6,
            walletBalanceInr: Number(data.client.wallet_balance_inr ?? 0),
            status: (data.client.status as "active" | "suspended") || "active",
            agentCount: 0,
            usageInr: 0,
            sarvamWorkspaceId: data.client.sarvam_workspace_id || newClientWorkspaceId.trim() || "",
            setupFeeInr: Number(data.client.setup_fee_inr ?? newClientSetupFee) || 20000,
            portalLogins: data.portalLoginCreated && newClientPortalEmail.trim()
              ? [{
                  id: `temp-${Date.now()}`,
                  email: newClientPortalEmail.trim().toLowerCase(),
                  role: "client",
                  isActive: true,
                }]
              : [],
            createdAt: data.client.created_at || new Date().toISOString(),
          };
          setClients((prev) => [...prev, created]);
          setOverview((prev) =>
            prev
              ? {
                  ...prev,
                  totalClients: prev.totalClients + 1,
                  activeClients: prev.activeClients + 1,
                }
              : prev
          );
        }
        setShowAddClient(false);
        setNewClientName("");
        setNewClientIndustry("");
        setNewClientPortalEmail("");
        setNewClientPortalPassword("");
        setNewClientWorkspaceId("");
        setBanner({
          type: "ok",
          text: data.portalLoginCreated
            ? `Client "${data.client.name}" + fresh portal login created.`
            : data.portalWarning
            ? `Client "${data.client.name}" created (portal note: ${data.portalWarning}).`
            : `Client "${data.client.name}" created with 0 data.`,
        });
        void loadAll();
      } else {
        setBanner({ type: "err", text: data.error || "Failed to add client." });
      }
    } finally {
      setCreatingClient(false);
    }
  }

  async function handleSaveEditClient(e: React.FormEvent) {
    e.preventDefault();
    if (!editingClient) return;
    const res = await fetch("/api/clients", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: editingClient.id,
        name: editClientName,
        industry: editClientIndustry,
        ratePerMinInr: Number(editClientRate) || 6,
        sarvamWorkspaceId: editClientWorkspaceId,
      }),
    });
    const data = await res.json();
    const targetId = editingClient.id;
    const savedName = editClientName;
    const savedIndustry = editClientIndustry;
    const savedRate = Number(editClientRate) || 6;
    const savedWs = editClientWorkspaceId;
    if (res.ok) {
      setClients((prev) =>
        prev.map((c) =>
          c.id === targetId
            ? {
                ...c,
                name: savedName,
                industry: savedIndustry,
                ratePerMinInr: savedRate,
                sarvamWorkspaceId: savedWs,
              }
            : c
        )
      );
      setAgents((prev) =>
        prev.map((a) =>
          a.clientId === targetId ? { ...a, ownerClientName: savedName } : a
        )
      );
      setEditingClient(null);
      setBanner({ type: "ok", text: `Updated client "${savedName}".` });
      void loadAll();
    } else {
      setBanner({ type: "err", text: data.error || "Update failed." });
    }
  }

  async function handleSavePortalLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!portalModalClient) return;
    setPortalBusy(true);
    try {
      const res = await fetch("/api/client-logins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: portalModalClient.id,
          email: portalEmailInput,
          password: portalPassInput,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setPortalModalClient(null);
        setPortalEmailInput("");
        setPortalPassInput("");
        setBanner({
          type: "ok",
          text: `Saved isolated portal login for ${portalModalClient.name} (${data.login.email}).`,
        });
        await loadAll();
      } else {
        setBanner({ type: "err", text: data.error || "Could not save portal login." });
      }
    } finally {
      setPortalBusy(false);
    }
  }

  async function handleTogglePortalLoginActive(login: ClientPortalLoginRow) {
    const nextActive = !login.isActive;
    const prevClients = clients;
    setClients((prev) =>
      prev.map((c) => ({
        ...c,
        portalLogins: c.portalLogins?.map((l) =>
          l.id === login.id ? { ...l, isActive: nextActive } : l
        ),
      }))
    );
    setBanner({
      type: "ok",
      text: `${login.email} ${nextActive ? "enabled" : "disabled"}.`,
    });
    const res = await fetch("/api/client-logins", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: login.id, isActive: nextActive }),
    });
    if (res.ok) {
      void loadAll();
    } else {
      setClients(prevClients);
      setBanner({ type: "err", text: `Failed to update ${login.email}.` });
    }
  }

  async function handleToggleChecklistDoc(
    client: AdminClientRow,
    key: keyof ClientOnboardingChecklist,
    nextVal: boolean
  ) {
    setChecklistBusy(true);
    try {
      const res = await fetch("/api/onboarding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: client.id, [key]: nextVal }),
      });
      const data = await res.json();
      if (res.ok) {
        setChecklistClient((prev) =>
          prev && prev.id === client.id
            ? { ...prev, onboarding: data.checklist }
            : prev
        );
        await loadAll();
      } else {
        setBanner({ type: "err", text: data.error || "Checklist update failed." });
      }
    } finally {
      setChecklistBusy(false);
    }
  }

  async function copyText(text: string, label: string) {
    await navigator.clipboard.writeText(text);
    setBanner({ type: "ok", text: `${label} copied to clipboard.` });
  }

  async function handleToggleClientStatus(c: AdminClientRow) {
    const nextStatus = c.status === "active" ? "suspended" : "active";
    const prevClients = clients;
    setClients((prev) =>
      prev.map((row) => (row.id === c.id ? { ...row, status: nextStatus } : row))
    );
    setBanner({
      type: "ok",
      text: `${c.name} marked ${nextStatus === "active" ? "Active" : "Disabled"}.`,
    });
    const res = await fetch("/api/clients", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: c.id, status: nextStatus }),
    });
    if (res.ok) {
      void loadAll();
    } else {
      setClients(prevClients);
      setBanner({ type: "err", text: `Failed to update status for ${c.name}.` });
    }
  }

  async function handleDeleteEmptyClient(c: AdminClientRow) {
    const prevClients = clients;
    setClients((prev) => prev.filter((row) => row.id !== c.id));
    setOverview((prev) =>
      prev
        ? {
            ...prev,
            totalClients: Math.max(0, prev.totalClients - 1),
            activeClients:
              c.status === "active"
                ? Math.max(0, prev.activeClients - 1)
                : prev.activeClients,
          }
        : prev
    );
    const res = await fetch(`/api/clients?id=${encodeURIComponent(c.id)}`, {
      method: "DELETE",
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setBanner({ type: "ok", text: `Removed empty duplicate client "${c.name}".` });
      void loadAll();
    } else {
      setClients(prevClients);
      setBanner({ type: "err", text: data.error || "Could not remove client." });
    }
  }

  async function handleToggleAgentConnection(agent: AdminAgentRow) {
    const nextStatus =
      agent.connectionStatus === "Connected" ? "Not Connected" : "Connected";
    const prevAgents = agents;
    setAgents((prev) =>
      prev.map((a) =>
        a.id === agent.id ? { ...a, connectionStatus: nextStatus } : a
      )
    );
    const res = await fetch("/api/agents", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: agent.id, connectionStatus: nextStatus }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setBanner({
        type: "ok",
        text: `${agent.name} set to ${nextStatus}${data.sarvamSynced ? " (synced two-way with Sarvam)" : ""}.`,
      });
      void loadAll();
    } else {
      setAgents(prevAgents);
      setBanner({ type: "err", text: data.error || "Agent status update failed." });
    }
  }

  async function handleReassignAgentOwner(agentId: string, nextClientId: string) {
    const prevAgents = agents;
    const nextClientName =
      clients.find((c) => c.id === nextClientId)?.name || "Unassigned";
    setAgents((prev) =>
      prev.map((a) =>
        a.id === agentId
          ? { ...a, clientId: nextClientId, ownerClientName: nextClientName }
          : a
      )
    );
    setBanner({ type: "ok", text: `Updated agent owner to ${nextClientName}.` });
    const res = await fetch("/api/agents", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: agentId, clientId: nextClientId }),
    });
    if (res.ok) {
      void loadAll();
    } else {
      setAgents(prevAgents);
      setBanner({ type: "err", text: "Failed to reassign agent owner." });
    }
  }

  async function handleCreateAgent(e: React.FormEvent) {
    e.preventDefault();
    setAgentBusy(true);
    setBanner(null);
    try {
      const targetClientId = newAgentClientId || clients[0]?.id || "";
      const res = await fetch("/api/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: targetClientId,
          name: newAgentName,
          sarvamAppId: newAgentAppId,
          sarvamAppVersion: Number(newAgentAppVersion) || 2,
          didNumber: newAgentDid,
          direction: newAgentDirection,
          language: newAgentLanguage,
          createRemoteDeployment: newAgentDeployRemote,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        if (data.agent) {
          const ownerName =
            clients.find((c) => c.id === targetClientId)?.name || "Unassigned";
          const createdAgent: AdminAgentRow = {
            id: data.agent.id,
            clientId: data.agent.client_id || targetClientId,
            ownerClientName: ownerName,
            name: data.agent.name,
            didNumber: data.agent.did_number || newAgentDid,
            sarvamAppId: data.agent.sarvam_app_id || newAgentAppId,
            sarvamAppVersion: Number(data.agent.sarvam_app_version ?? newAgentAppVersion) || 2,
            connectionStatus:
              data.agent.connection_status === "Not Connected" || data.agent.is_active === false
                ? "Not Connected"
                : "Connected",
            lastSyncedAt: data.agent.last_synced_at || new Date().toISOString(),
          };
          setAgents((prev) => [...prev, createdAgent]);
          setClients((prev) =>
            prev.map((c) =>
              c.id === createdAgent.clientId
                ? { ...c, agentCount: c.agentCount + 1 }
                : c
            )
          );
          setOverview((prev) =>
            prev
              ? {
                  ...prev,
                  totalAgents: prev.totalAgents + 1,
                  connectedAgents:
                    createdAgent.connectionStatus === "Connected"
                      ? prev.connectedAgents + 1
                      : prev.connectedAgents,
                }
              : prev
          );
        }
        setShowAddAgent(false);
        setNewAgentName("");
        setNewAgentAppId("");
        setNewAgentDeployRemote(false);
        setBanner({
          type: "ok",
          text: `Agent "${data.agent.name}" linked successfully${
            data.sarvamWarning ? ` (Sarvam deployment note: ${data.sarvamWarning})` : ""
          }.`,
        });
        void loadAll();
      } else {
        setBanner({ type: "err", text: data.error || "Failed to add agent." });
      }
    } finally {
      setAgentBusy(false);
    }
  }

  async function handleDeleteAgent(agt: AdminAgentRow) {
    const prevAgents = agents;
    setAgents((prev) => prev.filter((a) => a.id !== agt.id));
    setClients((prev) =>
      prev.map((c) =>
        c.id === agt.clientId
          ? { ...c, agentCount: Math.max(0, c.agentCount - 1) }
          : c
      )
    );
    setOverview((prev) =>
      prev
        ? {
            ...prev,
            totalAgents: Math.max(0, prev.totalAgents - 1),
            connectedAgents:
              agt.connectionStatus === "Connected"
                ? Math.max(0, prev.connectedAgents - 1)
                : prev.connectedAgents,
          }
        : prev
    );
    setBanner({ type: "ok", text: `Removed agent "${agt.name}".` });
    const res = await fetch(`/api/agents?id=${encodeURIComponent(agt.id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      void loadAll();
    } else {
      setAgents(prevAgents);
      const data = await res.json().catch(() => ({}));
      setBanner({ type: "err", text: data.error || "Failed to remove agent." });
    }
  }

  async function handleSyncSarvamAgents() {
    setSyncingAgents(true);
    setBanner(null);
    try {
      const res = await fetch("/api/agents/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ defaultClientId: clients[0]?.id }),
      });
      const data = await res.json();
      if (res.ok) {
        setBanner({
          type: "ok",
          text: `Synced ${data.synced ?? 0} deployment(s) with Sarvam Voice Cloud.`,
        });
        await loadAll();
      } else {
        setBanner({ type: "err", text: data.error || "Sync failed." });
      }
    } finally {
      setSyncingAgents(false);
    }
  }

  const parsedCredits = Number(Number(creditAmountInput || 0).toFixed(2));
  const selectedCreditClient = clients.find((c) => c.id === creditClientId);
  const pendingRequests = paymentRequests.filter((r) => r.status === "pending");

  function handleSelectUtrRequest(reqRow: AdminPaymentRequestRow) {
    setCreditClientId(reqRow.clientId);
    setCreditUtr(reqRow.upiTransactionId);
    setCreditAmountInput(String(reqRow.creditsRequestedInr));
    setSelectedRequestId(reqRow.id);
    setBanner(null);
  }

  function handleOpenCreditConfirm(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    if (!creditClientId || parsedCredits <= 0 || creditUtr.trim().length < 4) {
      setBanner({
        type: "err",
        text: "Select a client, enter a valid UTR number, and enter credits to add.",
      });
      return;
    }
    setConfirmOpen(true);
  }

  async function handleConfirmAddCredits() {
    setCreditBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: creditClientId,
          creditsInr: parsedCredits,
          upiTransactionId: creditUtr.trim(),
          requestId: selectedRequestId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setConfirmOpen(false);
        setBanner({ type: "err", text: data.error || "Failed to add credits." });
      } else {
        setConfirmOpen(false);
        setCreditAmountInput("");
        setCreditUtr("");
        setSelectedRequestId(null);
        setBanner({
          type: "ok",
          text: `Added ${formatINR(parsedCredits)} credits to ${selectedCreditClient?.name}.`,
        });
        await loadAll();
        setActiveTab("payments");
      }
    } finally {
      setCreditBusy(false);
    }
  }

  async function handleSubmitReversal(e: React.FormEvent) {
    e.preventDefault();
    if (!reverseTarget) return;
    setReverseBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/payments/${reverseTarget.id}/reverse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reverseReason }),
      });
      const data = await res.json();
      if (res.ok) {
        setReverseTarget(null);
        setReverseReason("");
        setBanner({
          type: "ok",
          text: `Reversing entry posted for UTR ${reverseTarget.upiTransactionId}.`,
        });
        await loadAll();
      } else {
        setBanner({ type: "err", text: data.error || "Reversal failed." });
      }
    } finally {
      setReverseBusy(false);
    }
  }

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F4EFF0]">
        <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-[#E5D6DA] border-t-[#8B3D52]" />
      </div>
    );
  }

  if (!admin) {
    return (
      <AdminLoginScreen
        onSuccess={(adm) => {
          setAdmin(adm);
          loadAll();
        }}
      />
    );
  }

  const activeNav = NAV_ITEMS.find((n) => n.id === activeTab);

  return (
    <div className="flex min-h-screen bg-[#F4EFF0] text-[#24161A]">
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Left English Light-Maroon Owner Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex h-screen w-64 shrink-0 flex-col overflow-y-auto bg-[#732F42] text-[#FAF8F8] transition-transform duration-300 lg:sticky lg:top-0 lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FAF8F8] text-[#732F42] font-extrabold text-lg">
              A
            </div>
            <div>
              <span className="block text-base font-extrabold tracking-tight">
                AISORIGIN
              </span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#F6ECEF]/80">
                Owner Console :3001
              </span>
            </div>
          </div>
          <button
            onClick={() => setMobileOpen(false)}
            className="rounded-lg p-1 text-[#F6ECEF] hover:bg-white/10 lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileOpen(false);
                }}
                className={`relative flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left transition cursor-pointer ${
                  isActive
                    ? "bg-[#FAF8F8] text-[#732F42] shadow-sm"
                    : "text-[#F6ECEF]/85 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <div>
                  <span className="block text-xs font-bold leading-tight">{item.label}</span>
                  <span
                    className={`block text-[10px] ${
                      isActive ? "text-[#732F42]/75" : "text-[#F6ECEF]/65"
                    }`}
                  >
                    {item.subtitle}
                  </span>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/10 p-4 space-y-3">
          <div className="rounded-xl border border-white/10 bg-white/10 p-3 text-xs">
            <p className="font-bold truncate">{admin.email}</p>
            <p className="mt-0.5 text-[11px] text-[#F6ECEF]/75">
              18% GST Fixed • Owner Session
            </p>
          </div>
          <button
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-semibold text-[#FAF8F8] hover:bg-white/20 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-[#E5D6DA] bg-[#FAF8F8]/90 backdrop-blur-md px-4 py-3 sm:px-7">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileOpen(true)}
              className="btn-silk rounded-xl p-2 text-[#732F42] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div>
              <h1 className="text-base font-bold tracking-tight text-[#24161A] sm:text-lg">
                {activeNav?.label}
              </h1>
              <p className="hidden text-[11px] text-[#6E585E] sm:block">
                {activeNav?.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setActiveTab("credits")}
              className="btn-claret inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Credits
            </button>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#DCFCE7] px-3 py-1 text-xs font-bold text-[#15803D]">
              <ShieldCheck className="h-3.5 w-3.5" />
              Admin Verified
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-5">
          {migrationWarning && (
            <div className="rounded-2xl border border-[#D1B5BE] bg-[#F6ECEF] p-4 text-xs text-[#732F42]">
              <p className="font-bold">Database Migration Notice</p>
              <p className="mt-1">{migrationWarning}</p>
            </div>
          )}

          {banner && (
            <div
              className={`flex items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs font-semibold ${
                banner.type === "ok"
                  ? "bg-[#DCFCE7] text-[#15803D]"
                  : "bg-[#FEE2E2] text-[#991B1B]"
              }`}
            >
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                {banner.text}
              </span>
              <button onClick={() => setBanner(null)} className="cursor-pointer opacity-70 hover:opacity-100">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              {/* 1. OVERVIEW */}
              {activeTab === "overview" && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                      {
                        label: "Total Clients",
                        value: `${overview?.totalClients ?? 0}`,
                        sub: `${overview?.activeClients ?? 0} active workspaces`,
                      },
                      {
                        label: "Total Agents",
                        value: `${overview?.totalAgents ?? 0}`,
                        sub: `${overview?.connectedAgents ?? 0} Connected to Sarvam`,
                      },
                      {
                        label: "Total Credits Sold (Base)",
                        value: formatINR(overview?.totalCreditsSoldBaseInr ?? 0),
                        sub: `GST collected: ${formatINR(overview?.totalGstCollectedInr ?? 0)}`,
                      },
                      {
                        label: "Credits Used (Voice Calls)",
                        value: formatINR(overview?.creditsUsedInr ?? 0),
                        sub: `Unspent wallet balance: ${formatINR(overview?.totalWalletBalanceInr ?? 0)}`,
                      },
                    ].map((card) => (
                      <div key={card.label} className="surface-card surface-card-interactive rounded-2xl p-5">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#6E585E]">
                          {card.label}
                        </p>
                        <p className="mt-2 text-2xl font-extrabold tabular-nums text-[#24161A]">
                          {card.value}
                        </p>
                        <p className="mt-1 text-xs text-[#6E585E]">{card.sub}</p>
                      </div>
                    ))}
                  </div>

                  {/* Quick Jump Stripe-style CTA */}
                  <div className="surface-card rounded-2xl p-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h2 className="text-base font-bold text-[#24161A]">
                        UPI Payment &amp; Credit Desk
                      </h2>
                      <p className="mt-1 text-xs text-[#6E585E]">
                        When a client transfers to your PhonePe UPI QR, record the UTR and gross INR here. Base credits (Amount ÷ 1.18) post atomically with immutable ledger + audit trail.
                      </p>
                    </div>
                    <button
                      onClick={() => setActiveTab("credits")}
                      className="btn-claret shrink-0 rounded-xl px-5 py-2.5 text-xs font-bold cursor-pointer"
                    >
                      Open Add Credits Desk →
                    </button>
                  </div>
                </div>
              )}

              {/* 2. CLIENTS */}
              {activeTab === "clients" && (
                <div className="space-y-5">
                  <div className="surface-card rounded-2xl p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-bold text-[#24161A]">
                          Client Accounts ({clients.length})
                        </h2>
                        <p className="text-xs text-[#6E585E]">
                          Each row shows total assigned agents, current wallet balance, and cumulative voice usage.
                        </p>
                      </div>
                      <button
                        onClick={() => setShowAddClient((v) => !v)}
                        className="btn-claret inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Client
                      </button>
                    </div>

                    {showAddClient && (
                      <form
                        onSubmit={handleCreateClient}
                        className="mt-5 grid grid-cols-1 gap-3 rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-4 sm:grid-cols-4"
                      >
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                            Client Company Name *
                          </label>
                          <input
                            type="text"
                            required
                            placeholder="e.g. Sri Lakshmi Solar"
                            value={newClientName}
                            onChange={(e) => setNewClientName(e.target.value)}
                            className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                            Industry
                          </label>
                          <input
                            type="text"
                            placeholder="e.g. Solar / Real Estate"
                            value={newClientIndustry}
                            onChange={(e) => setNewClientIndustry(e.target.value)}
                            className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                            Rate per Min (₹)
                          </label>
                          <input
                            type="number"
                            step="0.5"
                            placeholder="6.00"
                            value={newClientRate}
                            onChange={(e) => setNewClientRate(e.target.value)}
                            className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                            Setup Fee (₹)
                          </label>
                          <input
                            type="number"
                            step="500"
                            placeholder="20000"
                            value={newClientSetupFee}
                            onChange={(e) => setNewClientSetupFee(e.target.value)}
                            className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                            Client Portal Email (Fresh Login)
                          </label>
                          <input
                            type="email"
                            placeholder="client@company.com"
                            value={newClientPortalEmail}
                            onChange={(e) => setNewClientPortalEmail(e.target.value)}
                            className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                            Portal Password (min 8 chars)
                          </label>
                          <input
                            type="password"
                            minLength={8}
                            placeholder="••••••••"
                            value={newClientPortalPassword}
                            onChange={(e) => setNewClientPortalPassword(e.target.value)}
                            className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                            Sarvam Workspace ID (Optional)
                          </label>
                          <input
                            type="text"
                            placeholder="Defaults to Master Workspace"
                            value={newClientWorkspaceId}
                            onChange={(e) => setNewClientWorkspaceId(e.target.value)}
                            className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 font-mono text-xs"
                          />
                        </div>
                        <div className="flex items-end gap-2">
                          <button
                            type="submit"
                            disabled={creatingClient}
                            className="btn-claret flex-1 rounded-xl px-3 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            {creatingClient ? "Creating..." : "Create Client"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowAddClient(false)}
                            className="btn-silk rounded-xl px-3 py-2 text-xs font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}

                    {editingClient && (
                      <form
                        onSubmit={handleSaveEditClient}
                        className="mt-5 grid grid-cols-1 gap-3 rounded-xl border border-[#8B3D52] bg-[#F6ECEF] p-4 sm:grid-cols-5"
                      >
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                            Company Name
                          </label>
                          <input
                            type="text"
                            required
                            value={editClientName}
                            onChange={(e) => setEditClientName(e.target.value)}
                            className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                            Industry
                          </label>
                          <input
                            type="text"
                            value={editClientIndustry}
                            onChange={(e) => setEditClientIndustry(e.target.value)}
                            className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                            Rate per Min (₹)
                          </label>
                          <input
                            type="number"
                            step="0.5"
                            value={editClientRate}
                            onChange={(e) => setEditClientRate(e.target.value)}
                            className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                            Sarvam Workspace ID
                          </label>
                          <input
                            type="text"
                            placeholder="Sarvam Workspace ID"
                            value={editClientWorkspaceId}
                            onChange={(e) => setEditClientWorkspaceId(e.target.value)}
                            className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 font-mono text-xs"
                          />
                        </div>
                        <div className="flex items-end gap-2">
                          <button
                            type="submit"
                            className="btn-claret flex-1 rounded-xl px-3 py-2 text-xs font-bold cursor-pointer"
                          >
                            Update
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingClient(null)}
                            className="btn-silk rounded-xl px-3 py-2 text-xs font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="mt-5 overflow-x-auto rounded-xl border border-[#E5D6DA]">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[#E5D6DA] bg-[#F4EFF0] text-[#6E585E]">
                          <tr>
                            <th className="px-4 py-3 font-semibold">Client</th>
                            <th className="px-4 py-3 font-semibold">Portal Login &amp; SOP</th>
                            <th className="px-4 py-3 font-semibold">Agents</th>
                            <th className="px-4 py-3 font-semibold text-right">Rate / Min</th>
                            <th className="px-4 py-3 font-semibold text-right">Balance</th>
                            <th className="px-4 py-3 font-semibold text-right">Usage</th>
                            <th className="px-4 py-3 font-semibold">Status</th>
                            <th className="px-4 py-3 font-semibold text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F4EBEE] bg-[#FAF8F8]">
                          {clients.map((c) => {
                            const primaryLogin = c.portalLogins?.[0];
                            const docsDone = ONBOARDING_DOCS.filter(
                              (d) => Boolean(c.onboarding?.[d.key])
                            ).length;
                            return (
                            <tr key={c.id} className="hover:bg-[#F6ECEF]/50">
                              <td className="px-4 py-3">
                                <p className="font-bold text-[#24161A]">{c.name}</p>
                                <p className="text-[11px] text-[#6E585E]">{c.industry}</p>
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPortalModalClient(c);
                                      setPortalEmailInput(primaryLogin?.email || "");
                                      setPortalPassInput("");
                                    }}
                                    className="btn-silk inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-[#732F42] cursor-pointer"
                                  >
                                    <KeyRound className="h-3 w-3" />
                                    {primaryLogin ? primaryLogin.email : "Set Login"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setChecklistClient(c)}
                                    className="btn-silk inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-[#24161A] cursor-pointer"
                                  >
                                    <ClipboardCheck className="h-3 w-3 text-[#8B3D52]" />
                                    {docsDone}/8 Docs
                                  </button>
                                  {c.instantWebhookKey && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        copyText(c.instantWebhookKey!, `${c.name} Instant Lead Key`)
                                      }
                                      title="Copy Service 1 Instant Lead Calling key"
                                      className="btn-silk inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-mono text-[#6E585E] cursor-pointer"
                                    >
                                      <Copy className="h-3 w-3" />
                                      Webhook
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-3 font-bold tabular-nums text-[#732F42]">
                                {c.agentCount}
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums">
                                {formatINR(c.ratePerMinInr)}
                              </td>
                              <td className="px-4 py-3 text-right font-mono font-bold tabular-nums text-[#15803D]">
                                {formatINR(c.walletBalanceInr)}
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums text-[#24161A]">
                                {formatINR(c.usageInr)}
                              </td>
                              <td className="px-4 py-3">
                                <span
                                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                    c.status === "active"
                                      ? "bg-[#DCFCE7] text-[#15803D]"
                                      : "bg-[#FEE2E2] text-[#991B1B]"
                                  }`}
                                >
                                  {c.status === "active" ? "Active" : "Disabled"}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="inline-flex gap-2">
                                  <button
                                    onClick={() => {
                                      setEditingClient(c);
                                      setEditClientName(c.name);
                                      setEditClientIndustry(c.industry);
                                      setEditClientRate(String(c.ratePerMinInr));
                                      setEditClientWorkspaceId(c.sarvamWorkspaceId || "");
                                    }}
                                    className="btn-silk rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    onClick={() => handleToggleClientStatus(c)}
                                    className="btn-silk rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#732F42] cursor-pointer"
                                  >
                                    {c.status === "active" ? "Disable" : "Enable"}
                                  </button>
                                  {c.agentCount === 0 && c.usageInr === 0 && (
                                    <button
                                      type="button"
                                      title="Remove empty duplicate client"
                                      onClick={() => handleDeleteEmptyClient(c)}
                                      className="btn-silk rounded-lg p-1.5 text-[#991B1B] cursor-pointer"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* 3. AGENTS */}
              {activeTab === "agents" && (
                <div className="surface-card rounded-2xl p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-[#24161A]">
                        All Voice Agents Across Clients ({agents.length})
                      </h2>
                      <p className="text-xs text-[#6E585E]">
                        One client can have multiple agents (e.g. Inbound + Outbound + Courses). Author voice prompts in Sarvam Studio, then add or sync here.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddAgent((v) => !v);
                          if (!newAgentClientId && clients[0]?.id) {
                            setNewAgentClientId(clients[0].id);
                          }
                        }}
                        className="btn-silk inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-[#732F42] cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add / Link Agent
                      </button>
                      <button
                        onClick={handleSyncSarvamAgents}
                        disabled={syncingAgents}
                        className="btn-claret inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${syncingAgents ? "animate-spin" : ""}`} />
                        {syncingAgents ? "Syncing..." : "Sync Sarvam Deployments"}
                      </button>
                    </div>
                  </div>

                  {showAddAgent && (
                    <form
                      onSubmit={handleCreateAgent}
                      className="grid grid-cols-1 gap-3 rounded-xl border border-[#8B3D52] bg-[#F4EFF0] p-4 sm:grid-cols-4"
                    >
                      <div>
                        <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                          Assign to Client *
                        </label>
                        <select
                          required
                          value={newAgentClientId || clients[0]?.id || ""}
                          onChange={(e) => setNewAgentClientId(e.target.value)}
                          className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 text-xs font-semibold"
                        >
                          {clients.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                          Agent Display Name *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. Courses Outbound Line"
                          value={newAgentName}
                          onChange={(e) => setNewAgentName(e.target.value)}
                          className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                          Sarvam App ID *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="Copy from Sarvam Studio"
                          value={newAgentAppId}
                          onChange={(e) => setNewAgentAppId(e.target.value)}
                          className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                          +91 DID Number *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="+918064265529"
                          value={newAgentDid}
                          onChange={(e) => setNewAgentDid(e.target.value)}
                          className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                          Sarvam App Version
                        </label>
                        <input
                          type="number"
                          min={1}
                          placeholder="e.g. 2"
                          value={newAgentAppVersion}
                          onChange={(e) => setNewAgentAppVersion(e.target.value)}
                          className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                          Call Direction
                        </label>
                        <select
                          value={newAgentDirection}
                          onChange={(e) =>
                            setNewAgentDirection(e.target.value as "both" | "inbound" | "outbound")
                          }
                          className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 text-xs"
                        >
                          <option value="both">Both (Inbound + Outbound)</option>
                          <option value="inbound">Inbound Only</option>
                          <option value="outbound">Outbound Only</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-bold text-[#6E585E]">
                          Primary Language
                        </label>
                        <select
                          value={newAgentLanguage}
                          onChange={(e) => setNewAgentLanguage(e.target.value)}
                          className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 text-xs"
                        >
                          <option value="te-IN">Telugu (te-IN)</option>
                          <option value="en-IN">English India (en-IN)</option>
                          <option value="hi-IN">Hindi (hi-IN)</option>
                        </select>
                      </div>
                      <div className="flex items-end">
                        <label className="flex w-full items-center gap-2 rounded-xl border border-[#E5D6DA] bg-white px-3 py-2 text-[11px] font-medium text-[#24161A] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newAgentDeployRemote}
                            onChange={(e) => setNewAgentDeployRemote(e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#8B3D52]"
                          />
                          Also deploy on Sarvam
                        </label>
                      </div>
                      <div className="sm:col-span-4 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowAddAgent(false)}
                          className="btn-silk rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={agentBusy}
                          className="btn-claret rounded-xl px-5 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {agentBusy ? "Linking..." : "Save & Link Agent"}
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Grouped Client Sections — each client is strictly separate */}
                  <div className="space-y-4">
                    {clients.map((clientGroup) => {
                      const clientAgents = agents.filter((a) => a.clientId === clientGroup.id);
                      return (
                        <div
                          key={clientGroup.id}
                          className="overflow-hidden rounded-xl border border-[#E5D6DA] bg-[#FAF8F8]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5D6DA] bg-[#F4EFF0] px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              <span className="text-sm font-extrabold text-[#24161A]">
                                {clientGroup.name}
                              </span>
                              <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#6E585E] border border-[#E5D6DA]">
                                {clientGroup.industry}
                              </span>
                              <span className="rounded-full bg-[#F6ECEF] px-2.5 py-0.5 text-[11px] font-bold text-[#732F42]">
                                {clientAgents.length} agent{clientAgents.length === 1 ? "" : "s"}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setNewAgentClientId(clientGroup.id);
                                setShowAddAgent(true);
                              }}
                              className="btn-silk inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-bold text-[#732F42] cursor-pointer"
                            >
                              <Plus className="h-3 w-3" />
                              Add Agent to {clientGroup.name}
                            </button>
                          </div>

                          {clientAgents.length === 0 ? (
                            <div className="px-4 py-5 text-xs text-[#6E585E]">
                              No voice agents linked to <strong>{clientGroup.name}</strong> yet. Click{" "}
                              <strong>+ Add Agent to {clientGroup.name}</strong> above to link one.
                            </div>
                          ) : (
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-xs">
                                <thead className="border-b border-[#EFE8EA] bg-[#FAF8F8] text-[#6E585E]">
                                  <tr>
                                    <th className="px-4 py-2.5 font-semibold">Agent</th>
                                    <th className="px-4 py-2.5 font-semibold">+91 Number</th>
                                    <th className="px-4 py-2.5 font-semibold">Status</th>
                                    <th className="px-4 py-2.5 font-semibold text-right">Controls</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#F4EBEE]">
                                  {clientAgents.map((agt) => {
                                    const isConn = agt.connectionStatus === "Connected";
                                    return (
                                      <tr key={agt.id} className="hover:bg-[#F6ECEF]/50">
                                        <td className="px-4 py-3">
                                          <p className="font-bold text-[#24161A]">{agt.name}</p>
                                          <p className="font-mono text-[11px] text-[#6E585E]">
                                            {agt.sarvamAppId} • v{agt.sarvamAppVersion}
                                          </p>
                                        </td>
                                        <td className="px-4 py-3 font-mono font-semibold text-[#732F42]">
                                          {agt.didNumber}
                                        </td>
                                        <td className="px-4 py-3">
                                          <span
                                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                              isConn
                                                ? "bg-[#DCFCE7] text-[#15803D]"
                                                : "bg-[#F6ECEF] text-[#732F42] border border-[#E5D6DA]"
                                            }`}
                                          >
                                            {isConn ? (
                                              <Wifi className="h-3 w-3" />
                                            ) : (
                                              <WifiOff className="h-3 w-3" />
                                            )}
                                            {agt.connectionStatus}
                                          </span>
                                        </td>
                                        <td className="px-4 py-3 text-right">
                                          <div className="inline-flex items-center gap-2">
                                            <button
                                              type="button"
                                              onClick={() => handleToggleAgentConnection(agt)}
                                              className="btn-silk rounded-lg px-3 py-1 text-[11px] font-semibold cursor-pointer"
                                            >
                                              Set {isConn ? "Not Connected" : "Connected"}
                                            </button>
                                            {clients.length > 1 && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setReassignAgent(agt);
                                                  setReassignTargetClientId(agt.clientId);
                                                }}
                                                className="btn-silk rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#6E585E] cursor-pointer"
                                              >
                                                Move
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              title="Remove agent link"
                                              onClick={() => handleDeleteAgent(agt)}
                                              className="btn-silk rounded-lg p-1.5 text-[#991B1B] cursor-pointer"
                                            >
                                              <Trash2 className="h-3.5 w-3.5" />
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 4. ADD CREDITS (SIMPLE & CLEAN) */}
              {activeTab === "credits" && (
                <div className="space-y-6">
                  {/* Pending Client UTR Submissions */}
                  <div className="surface-card rounded-2xl p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-bold text-[#24161A]">
                          Client UTR Requests ({pendingRequests.length})
                        </h2>
                        <p className="text-xs text-[#6E585E]">
                          Click Select on any client submission to fill their UTR and credits below.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={loadAll}
                        className="btn-silk inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Refresh
                      </button>
                    </div>

                    {pendingRequests.length === 0 ? (
                      <p className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] py-5 text-center text-xs text-[#6E585E]">
                        No pending client UTR requests right now.
                      </p>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-[#E5D6DA]">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-[#E5D6DA] bg-[#F4EFF0] text-[#6E585E]">
                            <tr>
                              <th className="px-4 py-2.5 font-semibold">Client</th>
                              <th className="px-4 py-2.5 font-semibold">UTR Number</th>
                              <th className="px-4 py-2.5 font-semibold text-right">Credits</th>
                              <th className="px-4 py-2.5 font-semibold">Submitted</th>
                              <th className="px-4 py-2.5 font-semibold text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F4EBEE] bg-[#FAF8F8]">
                            {pendingRequests.map((r) => (
                              <tr key={r.id}>
                                <td className="px-4 py-3 font-bold text-[#24161A]">{r.clientName}</td>
                                <td className="px-4 py-3 font-mono font-bold text-[#732F42]">
                                  {r.upiTransactionId}
                                </td>
                                <td className="px-4 py-3 text-right font-mono font-bold text-[#15803D]">
                                  {formatINR(r.creditsRequestedInr)}
                                </td>
                                <td className="px-4 py-3 text-[#6E585E]">
                                  {new Date(r.createdAt).toLocaleString("en-IN")}
                                </td>
                                <td className="px-4 py-3 text-right">
                                  <button
                                    type="button"
                                    onClick={() => handleSelectUtrRequest(r)}
                                    className="btn-claret rounded-lg px-3 py-1 text-[11px] font-bold cursor-pointer"
                                  >
                                    Select
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Client-Submitted UTR Approval Form (No manual UTR entry needed) */}
                  <form
                    onSubmit={handleOpenCreditConfirm}
                    className="surface-card rounded-2xl p-6 space-y-5 max-w-2xl"
                  >
                    <h2 className="text-base font-bold text-[#24161A]">
                      Issue Credits to Client Wallet
                    </h2>

                    {!creditUtr ? (
                      <p className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-4 py-3 text-xs text-[#6E585E]">
                        Waiting for a client UTR submission. Once a client submits their UTR from the billing page, select it above to approve and issue credits.
                      </p>
                    ) : (
                      <div className="space-y-4">
                        <div>
                          <label className="block text-xs font-semibold text-[#24161A]">
                            Client
                          </label>
                          <div className="mt-1.5 rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3.5 py-2.5 text-sm font-bold text-[#24161A]">
                            {selectedCreditClient?.name} (Current Balance:{" "}
                            {formatINR(selectedCreditClient?.walletBalanceInr ?? 0)})
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          <div>
                            <label className="block text-xs font-semibold text-[#24161A]">
                              Client Submitted UTR
                            </label>
                            <div className="mt-1.5 rounded-xl border border-[#D1B5BE] bg-[#F6ECEF] px-3.5 py-2.5 font-mono text-sm font-bold text-[#732F42]">
                              {creditUtr}
                            </div>
                          </div>

                          <div>
                            <label className="block text-xs font-semibold text-[#24161A]">
                              Credits to Add (₹) *
                            </label>
                            <input
                              type="number"
                              required
                              min="1"
                              step="0.01"
                              placeholder="e.g. 500"
                              value={creditAmountInput}
                              onChange={(e) => setCreditAmountInput(e.target.value)}
                              className="mt-1.5 w-full rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3.5 py-2.5 font-mono text-sm font-bold focus:border-[#8B3D52] focus:outline-none"
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          className="btn-claret w-full rounded-xl px-5 py-3 text-sm font-bold cursor-pointer"
                        >
                          Add Credits →
                        </button>
                      </div>
                    )}
                  </form>
                </div>
              )}

              {/* 5. PAYMENTS HISTORY + AUDIT LOG */}
              {activeTab === "payments" && (
                <div className="surface-card rounded-2xl p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-[#24161A]">
                        Read-Only Payments &amp; Audit Ledger
                      </h2>
                      <p className="text-xs text-[#6E585E]">
                        Append-only DB protection (edits and deletes are blocked at Postgres level; corrections require a reversing entry).
                      </p>
                    </div>
                    <div className="flex rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-1">
                      <button
                        onClick={() => setLedgerView("payments")}
                        className={`rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${
                          ledgerView === "payments"
                            ? "bg-[#732F42] text-white"
                            : "text-[#6E585E]"
                        }`}
                      >
                        Payments ({payments.length})
                      </button>
                      <button
                        onClick={() => setLedgerView("audit")}
                        className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${
                          ledgerView === "audit"
                            ? "bg-[#732F42] text-white"
                            : "text-[#6E585E]"
                        }`}
                      >
                        <Activity className="h-3.5 w-3.5" />
                        Audit Log ({auditLogs.length})
                      </button>
                    </div>
                  </div>

                  {ledgerView === "payments" ? (
                    <div className="overflow-x-auto rounded-xl border border-[#E5D6DA]">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[#E5D6DA] bg-[#F4EFF0] text-[#6E585E]">
                          <tr>
                            <th className="px-3.5 py-3 font-semibold">Date</th>
                            <th className="px-3.5 py-3 font-semibold">Client</th>
                            <th className="px-3.5 py-3 font-semibold text-right">Amount</th>
                            <th className="px-3.5 py-3 font-semibold text-right">Base Credits</th>
                            <th className="px-3.5 py-3 font-semibold text-right">18% GST</th>
                            <th className="px-3.5 py-3 font-semibold">Transaction ID</th>
                            <th className="px-3.5 py-3 font-semibold">Added By</th>
                            <th className="px-3.5 py-3 font-semibold text-right">Reversal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F4EBEE] bg-[#FAF8F8]">
                          {payments.length === 0 ? (
                            <tr>
                              <td colSpan={8} className="py-8 text-center text-[#6E585E]">
                                No UPI payment entries recorded yet.
                              </td>
                            </tr>
                          ) : (
                            payments.map((p) => (
                              <tr key={p.id}>
                                <td className="px-3.5 py-3 text-[#6E585E]">
                                  {new Date(p.createdAt).toLocaleString("en-IN")}
                                </td>
                                <td className="px-3.5 py-3 font-bold text-[#24161A]">
                                  {p.clientName}
                                </td>
                                <td className="px-3.5 py-3 text-right font-mono tabular-nums">
                                  {formatINR(p.amountReceivedInr)}
                                </td>
                                <td
                                  className={`px-3.5 py-3 text-right font-mono font-bold tabular-nums ${
                                    p.baseAmountInr >= 0 ? "text-[#15803D]" : "text-[#991B1B]"
                                  }`}
                                >
                                  {formatINR(p.baseAmountInr)}
                                </td>
                                <td className="px-3.5 py-3 text-right font-mono tabular-nums text-[#6E585E]">
                                  {formatINR(p.gstAmountInr)}
                                </td>
                                <td className="px-3.5 py-3 font-mono font-semibold text-[#732F42]">
                                  {p.upiTransactionId}
                                </td>
                                <td className="px-3.5 py-3 text-[#6E585E]">
                                  {p.addedByEmail}
                                </td>
                                <td className="px-3.5 py-3 text-right">
                                  {p.entryType === "reversal" ? (
                                    <span className="rounded-full bg-[#FEE2E2] px-2 py-0.5 text-[10px] font-bold text-[#991B1B]">
                                      Reversal Entry
                                    </span>
                                  ) : p.isReversed ? (
                                    <span className="rounded-full bg-[#EFE8EA] px-2 py-0.5 text-[10px] font-semibold text-[#6E585E]">
                                      Reversed
                                    </span>
                                  ) : (
                                    <button
                                      onClick={() => setReverseTarget(p)}
                                      className="btn-silk inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#991B1B] cursor-pointer"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                      Reverse
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-[#E5D6DA]">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[#E5D6DA] bg-[#F4EFF0] text-[#6E585E]">
                          <tr>
                            <th className="px-3.5 py-3 font-semibold">Timestamp</th>
                            <th className="px-3.5 py-3 font-semibold">Admin</th>
                            <th className="px-3.5 py-3 font-semibold">Action</th>
                            <th className="px-3.5 py-3 font-semibold">IP</th>
                            <th className="px-3.5 py-3 font-semibold">Details</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F4EBEE] bg-[#FAF8F8]">
                          {auditLogs.map((log) => (
                            <tr key={log.id}>
                              <td className="px-3.5 py-3 text-[#6E585E]">
                                {new Date(log.created_at).toLocaleString("en-IN")}
                              </td>
                              <td className="px-3.5 py-3 font-semibold">{log.admin_email}</td>
                              <td className="px-3.5 py-3 font-mono font-bold text-[#732F42]">
                                {log.action}
                              </td>
                              <td className="px-3.5 py-3 font-mono text-[#6E585E]">
                                {log.ip_address}
                              </td>
                              <td className="px-3.5 py-3 font-mono text-[11px] text-[#6E585E] max-w-sm truncate">
                                {JSON.stringify(log.details_json)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Confirm Credit Modal */}
      {confirmOpen && selectedCreditClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-md rounded-2xl border border-[#E5D6DA] bg-[#FAF8F8] p-6 shadow-2xl space-y-4"
          >
            <h3 className="text-base font-extrabold text-[#24161A]">
              Confirm Wallet Credit
            </h3>
            <div className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-[#6E585E]">Client</span>
                <span className="font-bold text-[#24161A]">{selectedCreditClient.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#6E585E]">UTR Number</span>
                <span className="font-mono font-bold text-[#732F42]">{creditUtr.trim()}</span>
              </div>
              <div className="flex justify-between border-t border-[#E5D6DA] pt-2">
                <span className="font-bold text-[#15803D]">Credits to Add</span>
                <span className="font-mono text-sm font-extrabold text-[#15803D]">
                  +{formatINR(parsedCredits)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#6E585E]">New Wallet Balance</span>
                <span className="font-mono font-bold text-[#24161A]">
                  {formatINR(selectedCreditClient.walletBalanceInr + parsedCredits)}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={creditBusy}
                onClick={() => setConfirmOpen(false)}
                className="btn-silk rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={creditBusy}
                onClick={handleConfirmAddCredits}
                className="btn-claret rounded-xl px-5 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {creditBusy ? "Crediting..." : "Confirm & Credit Wallet"}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Move Agent Modal */}
      {reassignAgent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await handleReassignAgentOwner(reassignAgent.id, reassignTargetClientId);
              setReassignAgent(null);
            }}
            className="w-full max-w-sm rounded-2xl border border-[#E5D6DA] bg-[#FAF8F8] p-6 shadow-2xl space-y-4"
          >
            <h3 className="text-base font-extrabold text-[#24161A]">
              Move Agent to Another Client
            </h3>
            <p className="text-xs text-[#6E585E]">
              Choose which independent client owns <strong>{reassignAgent.name}</strong>:
            </p>
            <select
              value={reassignTargetClientId}
              onChange={(e) => setReassignTargetClientId(e.target.value)}
              className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3.5 py-2.5 text-xs font-semibold"
            >
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReassignAgent(null)}
                className="btn-silk rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-claret rounded-xl px-4 py-2 text-xs font-bold cursor-pointer"
              >
                Move Agent
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Isolated Portal Login Modal */}
      {portalModalClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSavePortalLogin}
            className="w-full max-w-md rounded-2xl border border-[#E5D6DA] bg-[#FAF8F8] p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#24161A]">
                Client Portal Login — {portalModalClient.name}
              </h3>
              <button
                type="button"
                onClick={() => setPortalModalClient(null)}
                className="rounded-lg p-1 text-[#6E585E] hover:bg-[#F4EFF0] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[#6E585E]">
              Signing in with this account locks the Client Portal strictly to{" "}
              <strong>{portalModalClient.name}</strong> (fresh 0-data isolation, no workspace switcher).
            </p>
            {(portalModalClient.portalLogins || []).length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-3 text-xs">
                <p className="font-bold text-[#6E585E]">Existing Logins</p>
                {(portalModalClient.portalLogins || []).map((l) => (
                  <div key={l.id} className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-[#24161A]">{l.email}</span>
                    <button
                      type="button"
                      onClick={() => handleTogglePortalLoginActive(l)}
                      className="btn-silk rounded-lg px-2 py-0.5 text-[11px] font-semibold cursor-pointer"
                    >
                      {l.isActive ? "Active (Lock)" : "Locked (Unlock)"}
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="space-y-2.5">
              <input
                type="email"
                required
                placeholder="Client login email (e.g. team@company.in)"
                value={portalEmailInput}
                onChange={(e) => setPortalEmailInput(e.target.value)}
                className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3.5 py-2.5 text-xs focus:border-[#8B3D52] focus:outline-none"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder="New password (min 8 characters)"
                value={portalPassInput}
                onChange={(e) => setPortalPassInput(e.target.value)}
                className="w-full rounded-xl border border-[#E5D6DA] bg-white px-3.5 py-2.5 text-xs focus:border-[#8B3D52] focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPortalModalClient(null)}
                className="btn-silk rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={portalBusy}
                className="btn-claret rounded-xl px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {portalBusy ? "Saving..." : "Save / Reset Login"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 8-Document Onboarding SOP Modal */}
      {checklistClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-[#E5D6DA] bg-[#FAF8F8] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold text-[#24161A]">
                  Onboarding SOP Checklist — {checklistClient.name}
                </h3>
                <p className="text-xs text-[#6E585E]">
                  Standardized Day 0 → Handover document gates (V2/agency-kit).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setChecklistClient(null)}
                className="rounded-lg p-1 text-[#6E585E] hover:bg-[#F4EFF0] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {ONBOARDING_DOCS.map((doc) => {
                const checked = Boolean(checklistClient.onboarding?.[doc.key]);
                return (
                  <label
                    key={doc.key}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3.5 py-2.5 text-xs font-semibold text-[#24161A] cursor-pointer hover:bg-[#F6ECEF]"
                  >
                    <span>{doc.label}</span>
                    <input
                      type="checkbox"
                      disabled={checklistBusy}
                      checked={checked}
                      onChange={(e) =>
                        handleToggleChecklistDoc(checklistClient, doc.key, e.target.checked)
                      }
                      className="h-4 w-4 accent-[#8B3D52]"
                    />
                  </label>
                );
              })}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setChecklistClient(null)}
                className="btn-claret rounded-xl px-5 py-2 text-xs font-bold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reversal Entry Modal */}
      {reverseTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSubmitReversal}
            className="w-full max-w-md rounded-2xl border border-[#E5D6DA] bg-[#FAF8F8] p-6 shadow-2xl space-y-4"
          >
            <h3 className="text-base font-extrabold text-[#991B1B]">
              Create Reversing Entry
            </h3>
            <p className="text-xs text-[#6E585E]">
              Payments are immutable. Posting a reversal for UTR{" "}
              <code className="font-mono font-bold text-[#732F42]">
                {reverseTarget.upiTransactionId}
              </code>{" "}
              creates a negative ledger entry of{" "}
              <strong>-{formatINR(reverseTarget.baseAmountInr)}</strong> and deducts it from{" "}
              <strong>{reverseTarget.clientName}</strong>.
            </p>
            <input
              type="text"
              required
              placeholder="Reason for reversal (e.g. Wrong client or duplicate UTR note)"
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              className="w-full rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3.5 py-2.5 text-xs focus:border-[#8B3D52] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReverseTarget(null)}
                className="btn-silk rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reverseBusy}
                className="btn-claret rounded-xl px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {reverseBusy ? "Posting Reversal..." : "Post Reversing Entry"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
