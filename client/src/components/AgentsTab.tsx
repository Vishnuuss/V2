"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Ban,
  Bot,
  CheckCircle2,
  Clock,
  Globe,
  PhoneIncoming,
  PhoneOutgoing,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import type {
  AgentConnectionStatus,
  ClientWorkspace,
  VoiceAgent,
} from "@/types/aisorigin";
import { VoiceOrb3D } from "./VoiceOrb3D";

interface AgentsTabProps {
  client: ClientWorkspace;
  agents: VoiceAgent[];
  onQuickTestCall: () => void;
  onAgentsSynced: () => Promise<void>;
}

interface DndRow {
  id: string;
  phone_e164: string;
  reason: string;
  created_at: string;
}

export function AgentsTab({
  client,
  agents,
  onQuickTestCall,
  onAgentsSynced,
}: AgentsTabProps) {
  const [selectedAgentId, setSelectedAgentId] = useState(agents[0]?.id || "");
  const activeAgent = agents.find((a) => a.id === selectedAgentId) || agents[0];

  const [editName, setEditName] = useState(activeAgent?.name || "");
  const [editStatus, setEditStatus] = useState<AgentConnectionStatus>(
    activeAgent?.connectionStatus || "Connected"
  );
  const [editStartTime, setEditStartTime] = useState(
    activeAgent?.inboundSchedule?.startTimeIst || "09:00"
  );
  const [editEndTime, setEditEndTime] = useState(
    activeAgent?.inboundSchedule?.endTimeIst || "19:00"
  );

  const [savingAgent, setSavingAgent] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [agentNotice, setAgentNotice] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const [dndList, setDndList] = useState<DndRow[]>([]);
  const [dndPhone, setDndPhone] = useState("");
  const [dndBusy, setDndBusy] = useState(false);

  useEffect(() => {
    if (activeAgent) {
      setEditName(activeAgent.name);
      setEditStatus(activeAgent.connectionStatus || "Connected");
      setEditStartTime(activeAgent.inboundSchedule?.startTimeIst || "09:00");
      setEditEndTime(activeAgent.inboundSchedule?.endTimeIst || "19:00");
    }
  }, [activeAgent]);

  const loadDnd = useCallback(async () => {
    const res = await fetch(`/api/dnd?clientId=${client.id}`);
    const data = await res.json();
    if (res.ok) setDndList(data.items || []);
  }, [client.id]);

  useEffect(() => {
    loadDnd();
  }, [loadDnd]);

  async function handleSaveAgent(e: React.FormEvent) {
    e.preventDefault();
    if (!activeAgent) return;
    setSavingAgent(true);
    setAgentNotice(null);
    try {
      const res = await fetch("/api/agents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: activeAgent.id,
          clientId: client.id,
          name: editName,
          connectionStatus: editStatus,
          inboundSchedule: {
            startTimeIst: editStartTime,
            endTimeIst: editEndTime,
            timezone: "Asia/Kolkata",
          },
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setAgentNotice({
          type: "ok",
          text: data.sarvamSynced
            ? `Two-way synced "${editName}" (${editStatus}) with Sarvam Voice Cloud.`
            : `Updated "${editName}" locally${data.sarvamWarning ? ` (${data.sarvamWarning})` : ""}.`,
        });
        await onAgentsSynced();
      } else {
        setAgentNotice({ type: "err", text: data.error || "Failed to update agent." });
      }
    } finally {
      setSavingAgent(false);
    }
  }

  async function handleQuickToggleStatus(agent: VoiceAgent) {
    const nextStatus: AgentConnectionStatus =
      agent.connectionStatus === "Connected" ? "Not Connected" : "Connected";
    setSavingAgent(true);
    setAgentNotice(null);
    try {
      const res = await fetch("/api/agents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: agent.id,
          clientId: client.id,
          connectionStatus: nextStatus,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setEditStatus(nextStatus);
        setAgentNotice({
          type: "ok",
          text: data.sarvamSynced
            ? `${agent.name} switched to ${nextStatus} on both AISORIGIN & Sarvam.`
            : `${agent.name} updated to ${nextStatus}.`,
        });
        await onAgentsSynced();
      } else {
        setAgentNotice({ type: "err", text: data.error || "Status update failed." });
      }
    } finally {
      setSavingAgent(false);
    }
  }

  async function handleSyncAgents() {
    setSyncing(true);
    setAgentNotice(null);
    try {
      const res = await fetch("/api/agents/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: client.id }),
      });
      const data = await res.json();
      if (res.ok) {
        setAgentNotice({
          type: "ok",
          text: `Synced ${data.synced ?? 0} assigned agent(s) two-way with Sarvam Voice Cloud.`,
        });
        await onAgentsSynced();
      } else {
        setAgentNotice({ type: "err", text: data.error || "Server sync failed." });
      }
    } finally {
      setSyncing(false);
    }
  }

  async function handleAddDnd(e: React.FormEvent) {
    e.preventDefault();
    if (!dndPhone.trim()) return;
    setDndBusy(true);
    try {
      const res = await fetch("/api/dnd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: client.id,
          phoneNumber: dndPhone,
          reason: "manual_block",
        }),
      });
      if (res.ok) {
        setDndPhone("");
        await loadDnd();
      }
    } finally {
      setDndBusy(false);
    }
  }

  async function handleRemoveDnd(phone: string) {
    await fetch(
      `/api/dnd?clientId=${encodeURIComponent(client.id)}&phone=${encodeURIComponent(phone)}`,
      { method: "DELETE" }
    );
    await loadDnd();
  }

  return (
    <div className="space-y-6">
      {/* Header Bar: Assigned Agents & Two-Way Sync */}
      <div className="surface-card flex flex-col gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#732F42]">
            <ShieldCheck className="h-4 w-4" />
            Assigned Voice Agents ({agents.length})
          </div>
          <p className="mt-1 text-xs text-[#6E585E]">
            Live two-way sync for Agent Name, Connection Status, and Inbound Schedule Hours.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSyncAgents}
          disabled={syncing}
          className="btn-claret inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? "Syncing with Server..." : "Pull Server Sync"}
        </button>
      </div>

      {/* Main Layout: Assigned Agents List + Live Two-Way Controls */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: 3D Acoustic Core + Assigned Agent Cards */}
        <div className="space-y-4 lg:col-span-5">
          <div className="surface-card rounded-2xl bg-atelier-grid p-6 flex flex-col items-center text-center">
            <VoiceOrb3D
              active={activeAgent?.connectionStatus === "Connected"}
              size={190}
              label={
                activeAgent
                  ? `${activeAgent.name} • ${activeAgent.connectionStatus}`
                  : "Voice Core"
              }
            />
            <button
              type="button"
              onClick={onQuickTestCall}
              className="btn-claret mt-4 inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              <PhoneOutgoing className="h-3.5 w-3.5" />
              Place Test Call →
            </button>
          </div>

          {agents.length === 0 ? (
            <div className="surface-card rounded-2xl p-6 text-center text-xs text-[#6E585E]">
              No voice agents have been assigned to your workspace yet. Contact AISORIGIN support to provision your agent line.
            </div>
          ) : (
            <div className="space-y-2.5">
              {agents.map((agent) => {
                const isSelected = agent.id === activeAgent?.id;
                const isConnected = agent.connectionStatus === "Connected";
                return (
                  <div
                    key={agent.id}
                    onClick={() => setSelectedAgentId(agent.id)}
                    className={`surface-card w-full rounded-2xl p-4 text-left transition cursor-pointer ${
                      isSelected
                        ? "border-[#8B3D52] bg-[#F6ECEF]/75 shadow-sm"
                        : "hover:border-[#D1B5BE]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#8B3D52] text-[#FAF8F8]">
                          <Bot className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-[#24161A]">
                            {agent.name}
                          </p>
                          <p className="font-mono text-[11px] text-[#6E585E]">
                            {agent.didNumber} • v{agent.sarvamAppVersion} •{" "}
                            <span className="uppercase font-sans font-semibold text-[#732F42]">
                              {agent.direction}
                            </span>
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleQuickToggleStatus(agent);
                        }}
                        disabled={savingAgent}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition cursor-pointer ${
                          isConnected
                            ? "bg-[#DCFCE7] text-[#15803D] hover:bg-[#BBF7D0]"
                            : "bg-[#F6ECEF] text-[#732F42] border border-[#E5D6DA] hover:bg-[#EFE2E6]"
                        }`}
                      >
                        {isConnected ? (
                          <Wifi className="h-3 w-3" />
                        ) : (
                          <WifiOff className="h-3 w-3" />
                        )}
                        {agent.connectionStatus}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Two-Way Sync Settings */}
        {activeAgent && (
          <form
            onSubmit={handleSaveAgent}
            className="surface-card rounded-2xl p-6 space-y-5 lg:col-span-7"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFE8EA] pb-4">
              <div>
                <h3 className="text-base font-bold text-[#24161A]">
                  Two-Way Server Settings
                </h3>
                <p className="font-mono text-xs text-[#6E585E]">
                  App ID: {activeAgent.sarvamAppId}
                  {activeAgent.sarvamDeploymentId
                    ? ` • Deployment: ${activeAgent.sarvamDeploymentId}`
                    : ""}
                </p>
              </div>
              <button
                type="submit"
                disabled={savingAgent}
                className="btn-claret inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingAgent ? "Syncing..." : "Save & Sync to Server"}
              </button>
            </div>

            {agentNotice && (
              <div
                className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold ${
                  agentNotice.type === "ok"
                    ? "bg-[#DCFCE7] text-[#15803D]"
                    : "bg-[#FEE2E2] text-[#991B1B]"
                }`}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{agentNotice.text}</span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#24161A]">
                  Agent Display Name (Two-Way Synced)
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3.5 py-2.5 text-sm focus:border-[#8B3D52] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#24161A]">
                  Server Connection Status
                </label>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  {(["Connected", "Not Connected"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setEditStatus(st)}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition cursor-pointer ${
                        editStatus === st
                          ? st === "Connected"
                            ? "border-[#15803D] bg-[#DCFCE7] text-[#15803D]"
                            : "border-[#732F42] bg-[#732F42] text-[#FAF8F8]"
                          : "border-[#E5D6DA] bg-[#F4EFF0] text-[#6E585E]"
                      }`}
                    >
                      {st === "Connected" ? (
                        <Wifi className="h-3.5 w-3.5" />
                      ) : (
                        <WifiOff className="h-3.5 w-3.5" />
                      )}
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#24161A]">
                  Bound +91 Line (Server Read-Only)
                </label>
                <div className="mt-1.5 flex items-center justify-between rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3.5 py-2.5 font-mono text-sm text-[#24161A]">
                  <span>{activeAgent.didNumber}</span>
                  <span className="text-[11px] font-sans font-semibold text-[#6E585E]">
                    v{activeAgent.sarvamAppVersion}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#24161A]">
                  Inbound Start Time (IST)
                </label>
                <div className="relative mt-1.5">
                  <Clock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8B3D52]" />
                  <input
                    type="time"
                    value={editStartTime}
                    onChange={(e) => setEditStartTime(e.target.value)}
                    className="w-full rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] pl-9 pr-3 py-2.5 text-sm focus:border-[#8B3D52] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#24161A]">
                  Inbound End Time (IST)
                </label>
                <div className="relative mt-1.5">
                  <Clock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8B3D52]" />
                  <input
                    type="time"
                    value={editEndTime}
                    onChange={(e) => setEditEndTime(e.target.value)}
                    className="w-full rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] pl-9 pr-3 py-2.5 text-sm focus:border-[#8B3D52] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {activeAgent.systemPromptSummary && (
              <div className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#732F42]">
                  Deployed Persona Summary (Managed in Voice Cloud)
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-[#433338]">
                  {activeAgent.systemPromptSummary}
                </p>
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1 text-xs text-[#6E585E]">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5D6DA] bg-[#F4EFF0] px-2.5 py-1">
                <Globe className="h-3.5 w-3.5 text-[#8B3D52]" />
                {activeAgent.language}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5D6DA] bg-[#F4EFF0] px-2.5 py-1">
                {activeAgent.direction === "inbound" ? (
                  <PhoneIncoming className="h-3.5 w-3.5 text-[#15803D]" />
                ) : (
                  <PhoneOutgoing className="h-3.5 w-3.5 text-[#8B3D52]" />
                )}
                <span className="capitalize">{activeAgent.direction}</span>
              </span>
              {activeAgent.lastSyncedAt && (
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5D6DA] bg-[#F4EFF0] px-2.5 py-1">
                  Last synced: {new Date(activeAgent.lastSyncedAt).toLocaleTimeString("en-IN")}
                </span>
              )}
            </div>
          </form>
        )}
      </div>

      {/* DND / Opt-Out Blocklist Manager */}
      <div className="surface-card rounded-2xl p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 text-sm font-bold text-[#24161A]">
              <Ban className="h-4 w-4 text-[#8B3D52]" />
              TRAI DND / Client Opt-Out List ({dndList.length})
            </div>
            <p className="mt-0.5 text-xs text-[#6E585E]">
              Numbers here are blocked across Single Calls, CSV Campaigns, and Retries.
            </p>
          </div>
          <form onSubmit={handleAddDnd} className="flex gap-2">
            <input
              type="tel"
              placeholder="+91 98480 00000"
              value={dndPhone}
              onChange={(e) => setDndPhone(e.target.value)}
              className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3 py-2 font-mono text-xs focus:border-[#8B3D52] focus:outline-none"
            />
            <button
              type="submit"
              disabled={dndBusy}
              className="btn-claret inline-flex items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Block Number
            </button>
          </form>
        </div>

        {dndList.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {dndList.map((row) => (
              <div
                key={row.id}
                className="inline-flex items-center gap-2 rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3 py-1.5 text-xs"
              >
                <span className="font-mono font-semibold text-[#24161A]">
                  {row.phone_e164}
                </span>
                <button
                  type="button"
                  onClick={() => handleRemoveDnd(row.phone_e164)}
                  title="Unblock number"
                  className="text-[#6E585E] hover:text-[#991B1B] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
