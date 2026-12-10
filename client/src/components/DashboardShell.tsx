"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bot,
  Command,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  PhoneCall,
  PhoneOutgoing,
  RefreshCw,
  ScrollText,
  X,
} from "lucide-react";
import { formatINR } from "@/lib/compliance";
import type {
  CallLogRecord,
  CampaignRecord,
  ClientWorkspace,
  PaymentRecord,
  PaymentRequestRecord,
  VoiceAgent,
  WalletTransaction,
} from "@/types/aisorigin";
import { AgentsTab } from "./AgentsTab";
import { BillingTab } from "./BillingTab";
import { CallLogsTab } from "./CallLogsTab";
import { CampaignsTab } from "./CampaignsTab";
import { ClientLoginScreen } from "./ClientLoginScreen";
import { OverviewTab } from "./OverviewTab";
import { SingleCallTab } from "./SingleCallTab";

type TabId = "overview" | "single" | "campaigns" | "logs" | "agents" | "billing";

const NAV_ITEMS: Array<{
  id: TabId;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "overview", label: "Overview", subtitle: "KPIs & call activity", icon: LayoutDashboard },
  { id: "single", label: "Single Call", subtitle: "1-to-1 instant dialer", icon: PhoneOutgoing },
  { id: "campaigns", label: "Campaigns", subtitle: "CSV lists & retries", icon: Megaphone },
  { id: "logs", label: "Call Logs", subtitle: "Recordings & transcripts", icon: ScrollText },
  { id: "agents", label: "Voice Agents", subtitle: "Agent status & schedule", icon: Bot },
  { id: "billing", label: "Wallet & Billing", subtitle: "Wallet & UPI recharge", icon: CreditCard },
];

export function DashboardShell() {
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [clients, setClients] = useState<ClientWorkspace[]>([]);
  const [agents, setAgents] = useState<VoiceAgent[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [callLogs, setCallLogs] = useState<CallLogRecord[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequestRecord[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<string>("");
  const [prefillLead, setPrefillLead] = useState<{ phone: string; name: string } | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authedUser, setAuthedUser] = useState<{
    email: string;
    clientId?: string | null;
    isMasterOwner?: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [mounted, setMounted] = useState(false);
  const initialSyncDoneRef = useRef<Record<string, boolean>>({});

  useEffect(() => {
    setMounted(true);
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
        setCmdQuery("");
      }
      if (e.key === "Escape") setCmdOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const loadWorkspaceData = useCallback(async (overrideClientId?: string) => {
    setLoading(true);
    try {
      const targetId = overrideClientId ?? selectedClientId;
      const qs = targetId ? `?clientId=${encodeURIComponent(targetId)}` : "";
      const res = await fetch(`/api/workspace${qs}`);
      if (res.status === 401) {
        setAuthedUser(null);
        return;
      }
      const data = await res.json();

      if (data.user) {
        setAuthedUser(data.user);
      }
      setClients(data.clients || []);
      setAgents(data.agents || []);
      setCampaigns(data.campaigns || []);
      setCallLogs(data.callLogs || []);
      setTransactions(data.transactions || []);
      setPayments(data.payments || []);
      setPaymentRequests(data.paymentRequests || []);

      if (data.client?.id) {
        setSelectedClientId(data.client.id);
      } else {
        setSelectedClientId("");
      }
    } finally {
      setLoading(false);
    }
  }, [selectedClientId]);

  const initialMountRef = useRef(false);
  useEffect(() => {
    if (initialMountRef.current) return;
    initialMountRef.current = true;
    loadWorkspaceData().finally(() => setAuthChecked(true));
  }, [loadWorkspaceData]);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthedUser(null);
    setClients([]);
    setAgents([]);
    setCampaigns([]);
    setCallLogs([]);
    setTransactions([]);
  }

  const activeClient =
    clients.find((c) => c.id === selectedClientId) || clients[0];

  const clientAgents = agents.filter((a) => a.clientId === activeClient?.id);
  const clientCampaigns = campaigns.filter((c) => c.clientId === activeClient?.id);
  const clientLogs = callLogs.filter((l) => l.clientId === activeClient?.id);
  const clientTx = transactions.filter((t) => t.clientId === activeClient?.id);

  const handleSyncCalls = useCallback(async () => {
    if (!activeClient || syncing) return;
    setSyncing(true);
    try {
      const res = await fetch("/api/calls/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: activeClient.id, hoursBack: 168, limit: 100 }),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.callLogs)) {
          setCallLogs(data.callLogs);
          if (Array.isArray(data.campaigns)) setCampaigns(data.campaigns);
          if (typeof data.walletBalanceInr === "number") {
            setClients((prev) =>
              prev.map((c) =>
                c.id === activeClient.id ? { ...c, walletBalanceInr: data.walletBalanceInr } : c
              )
            );
          }
          return;
        }
      }
      await loadWorkspaceData(activeClient.id);
    } finally {
      setSyncing(false);
    }
  }, [activeClient, syncing, loadWorkspaceData]);

  // Fast incremental auto-sync: 4s foreground poll with direct state patch (no extra /api/workspace round-trip)
  useEffect(() => {
    if (!authedUser || !activeClient?.id) return;
    let cancelled = false;
    let inFlight = false;

    const autoSync = async () => {
      if (inFlight || cancelled || document.visibilityState === "hidden") return;
      inFlight = true;
      try {
        const isFirstForClient = !initialSyncDoneRef.current[activeClient.id];
        const res = await fetch("/api/calls/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clientId: activeClient.id,
            hoursBack: isFirstForClient ? 72 : 6,
            limit: isFirstForClient ? 50 : 25,
          }),
        });
        initialSyncDoneRef.current[activeClient.id] = true;
        if (res.ok && !cancelled) {
          const data = await res.json();
          if ((data?.synced ?? 0) > 0) {
            if (Array.isArray(data.callLogs)) {
              setCallLogs(data.callLogs);
              if (Array.isArray(data.campaigns)) setCampaigns(data.campaigns);
              if (typeof data.walletBalanceInr === "number") {
                setClients((prev) =>
                  prev.map((c) =>
                    c.id === activeClient.id
                      ? { ...c, walletBalanceInr: data.walletBalanceInr }
                      : c
                  )
                );
              }
            } else {
              await loadWorkspaceData(activeClient.id);
            }
          }
        }
      } catch {
        // ignore transient network errors on background poll
      } finally {
        inFlight = false;
      }
    };

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") autoSync();
    };

    autoSync();
    const timer = setInterval(autoSync, 4000);
    window.addEventListener("focus", onVisibilityOrFocus);
    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("focus", onVisibilityOrFocus);
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
    };
  }, [authedUser, activeClient?.id, loadWorkspaceData]);

  if (!authChecked || (authedUser && loading && clients.length === 0)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F4EFF0]">
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          className="text-center"
        >
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-[3px] border-[#E5D6DA] border-t-[#8B3D52]" />
        </motion.div>
      </div>
    );
  }

  if (!authedUser) {
    return (
      <ClientLoginScreen
        onSuccess={(u) => {
          setAuthedUser(u);
          loadWorkspaceData();
        }}
      />
    );
  }

  const activeNav = NAV_ITEMS.find((n) => n.id === activeTab);

  const cmdActions = NAV_ITEMS.map((item) => ({
    id: `nav_${item.id}`,
    title: `Open ${item.label}`,
    subtitle: item.subtitle,
    run: () => setActiveTab(item.id),
  })).filter(
    (a) =>
      !cmdQuery.trim() ||
      a.title.toLowerCase().includes(cmdQuery.toLowerCase()) ||
      a.subtitle.toLowerCase().includes(cmdQuery.toLowerCase())
  );

  return (
    <div className="flex min-h-screen bg-[#F4EFF0] text-[#24161A]">
      {/* Mobile Sidebar Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Editorial English Claret Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex h-screen w-64 shrink-0 flex-col overflow-y-auto bg-[#732F42] text-[#FAF8F8] transition-transform duration-300 lg:sticky lg:top-0 lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FAF8F8] text-[#732F42] font-extrabold text-lg shadow-sm">
              A
            </div>
            <div>
              <span className="block text-base font-extrabold tracking-tight text-[#FAF8F8]">
                AISORIGIN
              </span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#F6ECEF]/80">
                Voice AI Studio
              </span>
            </div>
          </div>
          <button
            onClick={() => setMobileOpen(false)}
            className="rounded-lg p-1 text-white/80 hover:bg-white/10 lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Quick Command Palette Trigger */}
        <div className="px-3 pt-4">
          <button
            type="button"
            onClick={() => {
              setCmdOpen(true);
              setCmdQuery("");
            }}
            className="flex w-full items-center justify-between rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs text-[#F6ECEF]/90 transition hover:bg-white/15 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 font-medium">
              <Command className="h-3.5 w-3.5" />
              Quick Jump...
            </span>
            <kbd className="rounded bg-black/20 px-1.5 py-0.5 font-mono text-[10px]">
              Ctrl K
            </kbd>
          </button>
        </div>

        {/* Shared-Element Spring Nav */}
        <nav className="relative flex-1 space-y-1 px-3 py-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileOpen(false);
                }}
                className={`relative flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors cursor-pointer ${
                  active
                    ? "text-[#732F42]"
                    : "text-[#F6ECEF]/85 hover:bg-white/10 hover:text-[#FAF8F8]"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="activeNavPill"
                    transition={{ type: "spring", stiffness: 380, damping: 32 }}
                    className="absolute inset-0 rounded-xl bg-[#FAF8F8] shadow-sm"
                  />
                )}
                <Icon className="relative z-10 h-4 w-4 shrink-0" />
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/10 p-4 space-y-2.5">
          <p className="truncate px-1 text-[11px] font-medium text-[#F6ECEF]/80">
            {authedUser.email}
          </p>
          <button
            type="button"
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
        {/* Frosted Alabaster Header */}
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

          <div className="flex flex-wrap items-center gap-2.5">
            {authedUser?.isMasterOwner && clients.length > 0 ? (
              <select
                value={selectedClientId}
                onChange={(e) => setSelectedClientId(e.target.value)}
                aria-label="Active Client Workspace"
                className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3 py-1.5 text-xs font-semibold text-[#24161A] focus:border-[#8B3D52] focus:outline-none"
              >
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : activeClient ? (
              <span className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3 py-1.5 text-xs font-semibold text-[#24161A]">
                {activeClient.name}
              </span>
            ) : null}

            {activeClient && (
              <>
                <button
                  type="button"
                  onClick={handleSyncCalls}
                  disabled={syncing}
                  title="Sync recent calls & recordings"
                  className="btn-silk inline-flex items-center gap-1.5 rounded-xl bg-[#F6ECEF] px-3 py-1.5 text-xs font-semibold text-[#732F42] disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                  {syncing ? "Syncing..." : "Sync"}
                </button>
                <button
                  onClick={() => setActiveTab("billing")}
                  className="btn-silk inline-flex items-center gap-1.5 rounded-xl bg-[#F6ECEF] px-3 py-1.5 text-xs font-bold tabular-nums text-[#732F42] cursor-pointer"
                >
                  <PhoneCall className="h-3.5 w-3.5" />
                  {formatINR(activeClient.walletBalanceInr)}
                </button>
              </>
            )}

            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#DCFCE7] px-3 py-1 text-xs font-bold text-[#15803D]">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#15803D] opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#15803D]" />
              </span>
              Online
            </span>
          </div>
        </header>

        {/* Smooth Framer-Motion Route Container (no persistent transform so fixed portals never clip) */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            >
              {!activeClient ? (
                <div className="surface-card rounded-2xl p-10 text-center">
                  <h2 className="text-lg font-bold text-[#24161A]">
                    No active workspace assigned
                  </h2>
                  <p className="mt-1 text-sm text-[#6E585E]">
                    Your AISORIGIN account team is provisioning your voice AI workspace.
                  </p>
                </div>
              ) : (
                <>
                  {activeTab === "overview" && activeClient && (
                    <OverviewTab
                      client={activeClient}
                      agents={clientAgents}
                      campaigns={clientCampaigns}
                      callLogs={clientLogs}
                      onQuickNavigate={(tab) => setActiveTab(tab)}
                    />
                  )}

                  {activeTab === "single" && activeClient && (
                    <SingleCallTab
                      client={activeClient}
                      agents={clientAgents}
                      recentSingleCalls={clientLogs.filter((l) => l.callMode === "single")}
                      onCallCreated={loadWorkspaceData}
                      prefillLead={prefillLead}
                    />
                  )}

                  {activeTab === "campaigns" && activeClient && (
                    <CampaignsTab
                      client={activeClient}
                      agents={clientAgents}
                      campaigns={clientCampaigns}
                      onCampaignCreated={loadWorkspaceData}
                    />
                  )}

                  {activeTab === "logs" && activeClient && (
                    <CallLogsTab
                      client={activeClient}
                      agents={clientAgents}
                      callLogs={clientLogs}
                      onQuickRedial={(phone, name) => {
                        setPrefillLead({ phone, name });
                        setActiveTab("single");
                      }}
                    />
                  )}

                  {activeTab === "agents" && activeClient && (
                    <AgentsTab
                      client={activeClient}
                      agents={clientAgents}
                      onQuickTestCall={() => setActiveTab("single")}
                      onAgentsSynced={loadWorkspaceData}
                    />
                  )}

                  {activeTab === "billing" && activeClient && (
                    <BillingTab
                      client={activeClient}
                      transactions={clientTx}
                      payments={payments}
                      paymentRequests={paymentRequests}
                      onSubmitted={loadWorkspaceData}
                    />
                  )}
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Cmd/Ctrl+K Command Palette Portal */}
      {mounted &&
        cmdOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] flex items-start justify-center bg-black/35 pt-24 px-4 backdrop-blur-xs"
            onClick={() => setCmdOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: -8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#E5D6DA] bg-[#FAF8F8] shadow-2xl"
            >
              <div className="flex items-center gap-3 border-b border-[#E5D6DA] px-4 py-3">
                <Command className="h-4 w-4 text-[#8B3D52]" />
                <input
                  autoFocus
                  type="text"
                  placeholder="Jump to tab..."
                  value={cmdQuery}
                  onChange={(e) => setCmdQuery(e.target.value)}
                  className="w-full bg-transparent text-sm text-[#24161A] focus:outline-none"
                />
              </div>
              <div className="max-h-72 overflow-y-auto p-2 space-y-1">
                {cmdActions.map((act) => (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => {
                      act.run();
                      setCmdOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition hover:bg-[#F6ECEF] cursor-pointer"
                  >
                    <div>
                      <p className="text-xs font-bold text-[#24161A]">{act.title}</p>
                      <p className="text-[11px] text-[#6E585E]">{act.subtitle}</p>
                    </div>
                    <RefreshCw className="h-3.5 w-3.5 text-[#8B3D52] opacity-60" />
                  </button>
                ))}
              </div>
            </motion.div>
          </div>,
          document.body
        )}
    </div>
  );
}
