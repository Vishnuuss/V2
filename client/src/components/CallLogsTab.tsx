"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Ban,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  FileAudio,
  MessageSquareText,
  PhoneCall,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { formatDuration, formatINR } from "@/lib/compliance";
import type { CallLogRecord, ClientWorkspace, TranscriptTurn, VoiceAgent } from "@/types/aisorigin";
import { AudioWavePlayer } from "./AudioWavePlayer";

interface CallLogsTabProps {
  client: ClientWorkspace;
  agents?: VoiceAgent[];
  callLogs: CallLogRecord[];
  onQuickRedial?: (phone: string, leadName: string) => void;
}

export function CallLogsTab({
  client,
  agents = [],
  callLogs,
  onQuickRedial,
}: CallLogsTabProps) {
  const [search, setSearch] = useState("");
  const [directionFilter, setDirectionFilter] = useState<"all" | "inbound" | "outbound">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "completed" | "no_answer" | "queued">("all");
  const [agentFilter, setAgentFilter] = useState<string>("all");
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [slideDir, setSlideDir] = useState<1 | -1>(1);
  const [rightTab, setRightTab] = useState<"transcript" | "diagnostics">("transcript");
  const [dndMsg, setDndMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [liveTranscripts, setLiveTranscripts] = useState<Record<string, TranscriptTurn[]>>({});
  const [loadingTranscriptId, setLoadingTranscriptId] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const agentNameById = new Map(agents.map((a) => [a.id, a.name]));

  const filtered = callLogs.filter((c) => {
    if (directionFilter !== "all" && c.direction !== directionFilter) return false;
    if (statusFilter !== "all" && c.status !== statusFilter) return false;
    if (agentFilter !== "all" && c.agentId !== agentFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    const agtName = (agentNameById.get(c.agentId) || "").toLowerCase();
    return (
      c.leadName.toLowerCase().includes(q) ||
      c.toNumber.toLowerCase().includes(q) ||
      c.fromNumber.toLowerCase().includes(q) ||
      c.summary.toLowerCase().includes(q) ||
      agtName.includes(q)
    );
  });

  const selectedCall =
    selectedIndex !== null && filtered[selectedIndex] ? filtered[selectedIndex] : null;

  const activeTranscript: TranscriptTurn[] = selectedCall
    ? selectedCall.transcript.length > 0
      ? selectedCall.transcript
      : liveTranscripts[selectedCall.sarvamAttemptId] || []
    : [];

  useEffect(() => {
    if (!selectedCall?.sarvamAttemptId || !selectedCall.sarvamAttemptId.includes("/")) return;
    if (selectedCall.transcript.length > 0 || liveTranscripts[selectedCall.sarvamAttemptId]) {
      return;
    }
    const id = selectedCall.sarvamAttemptId;
    setLoadingTranscriptId(id);
    fetch(
      `/api/calls/transcript?clientId=${encodeURIComponent(client.id)}&interactionId=${encodeURIComponent(id)}`
    )
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data?.transcript)) {
          setLiveTranscripts((prev) => ({ ...prev, [id]: data.transcript }));
        }
      })
      .finally(() => setLoadingTranscriptId(null));
  }, [selectedCall, client.id, liveTranscripts]);

  useEffect(() => {
    if (selectedIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedIndex(null);
      if (e.key === "ArrowRight" && selectedIndex < filtered.length - 1) {
        setSlideDir(1);
        setSelectedIndex((i) => (i !== null ? i + 1 : null));
      }
      if (e.key === "ArrowLeft" && selectedIndex > 0) {
        setSlideDir(-1);
        setSelectedIndex((i) => (i !== null ? i - 1 : null));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedIndex, filtered.length]);

  async function handleMarkDnd(phoneNumber: string) {
    setDndMsg(null);
    const res = await fetch("/api/dnd", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: client.id,
        phoneNumber,
        reason: "marked_from_call_log",
      }),
    });
    if (res.ok) {
      setDndMsg(`Blocked ${phoneNumber} in TRAI DND list.`);
    }
  }

  async function copySummary(text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1500);
  }

  const extractedVars = (() => {
    const raw = selectedCall?.rawPayload as
      | {
          agent_variables?: Record<string, string>;
          num_messages?: number;
          ended_by?: string;
          language_name?: string;
        }
      | undefined;
    if (!raw?.agent_variables) return [];
    const labels: Array<[string, string]> = [
      ["Customer Name", raw.agent_variables.customer_name || ""],
      ["City", raw.agent_variables.customer_city || ""],
      ["Property Type", raw.agent_variables.property_type || ""],
      ["Monthly Bill", raw.agent_variables.monthly_consumption || ""],
      ["Roof Type", raw.agent_variables.roof_availability || ""],
      ["Caller Type", raw.agent_variables.caller_type || ""],
      ["Language", raw.language_name || ""],
      ["Ended By", raw.ended_by || ""],
    ];
    return labels.filter(([, val]) => Boolean(val && val !== "unknown"));
  })();

  const peerPhone = selectedCall
    ? selectedCall.direction === "inbound"
      ? selectedCall.fromNumber
      : selectedCall.toNumber
    : "";

  const fullWindowModal =
    mounted && selectedCall
      ? createPortal(
          <AnimatePresence>
            <motion.div
              key="call-inspector-portal"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 z-[100] flex h-screen w-screen flex-col bg-[#F4EFF0]"
            >
              {/* Editorial Top Bar */}
              <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#E5D6DA] bg-[#732F42] px-5 py-3.5 text-[#FAF8F8] sm:px-8">
                <div className="flex items-center gap-3.5">
                  <button
                    onClick={() => setSelectedIndex(null)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-semibold text-[#FAF8F8] transition hover:bg-white/25 cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    All Call Logs
                  </button>
                  <div className="h-5 w-px bg-white/20 hidden sm:block" />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold tracking-tight sm:text-lg">
                        {selectedCall.leadName}
                      </h2>
                      <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide">
                        {selectedCall.direction} • {selectedCall.callMode}
                      </span>
                      <span className="rounded-full bg-[#FAF8F8] px-2.5 py-0.5 text-[11px] font-bold capitalize text-[#732F42]">
                        {selectedCall.status.replace("_", " ")}
                      </span>
                      {agentNameById.get(selectedCall.agentId) && (
                        <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-semibold">
                          Agent: {agentNameById.get(selectedCall.agentId)}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 font-mono text-[11px] text-[#F6ECEF]/90">
                      {selectedCall.fromNumber} → {selectedCall.toNumber} •{" "}
                      {new Date(selectedCall.startedAt).toLocaleString("en-IN", {
                        timeZone: "Asia/Kolkata",
                      })}{" "}
                      IST
                    </p>
                  </div>
                </div>

                {/* Prev / Next Call Navigation */}
                <div className="flex items-center gap-2">
                  <span className="hidden text-xs font-medium text-[#F6ECEF]/80 sm:inline tabular-nums">
                    {(selectedIndex ?? 0) + 1} of {filtered.length}
                  </span>
                  <button
                    type="button"
                    disabled={(selectedIndex ?? 0) <= 0}
                    onClick={() => {
                      setSlideDir(-1);
                      setDndMsg(null);
                      setSelectedIndex((i) => (i !== null && i > 0 ? i - 1 : i));
                    }}
                    className="rounded-xl bg-white/15 p-2 text-[#FAF8F8] transition hover:bg-white/25 disabled:opacity-35 cursor-pointer"
                    title="Previous call (Left Arrow)"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={(selectedIndex ?? 0) >= filtered.length - 1}
                    onClick={() => {
                      setSlideDir(1);
                      setDndMsg(null);
                      setSelectedIndex((i) =>
                        i !== null && i < filtered.length - 1 ? i + 1 : i
                      );
                    }}
                    className="rounded-xl bg-white/15 p-2 text-[#FAF8F8] transition hover:bg-white/25 disabled:opacity-35 cursor-pointer"
                    title="Next call (Right Arrow)"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIndex(null)}
                    className="ml-1 rounded-xl bg-white/15 p-2 text-[#FAF8F8] transition hover:bg-white/25 cursor-pointer"
                    title="Close (Esc)"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </header>

              {/* True Full-Height Two-Column Body */}
              <AnimatePresence mode="wait" custom={slideDir}>
                <motion.div
                  key={selectedCall.id}
                  custom={slideDir}
                  initial={{ opacity: 0, x: slideDir * 24 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: slideDir * -24 }}
                  transition={{ type: "spring", stiffness: 320, damping: 30 }}
                  className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12"
                >
                  {/* Left Telemetry Sidebar (Full Height Scrollable) */}
                  <aside className="overflow-y-auto border-b border-[#E5D6DA] bg-[#FAF8F8] p-5 space-y-5 lg:col-span-4 lg:border-b-0 lg:border-r lg:p-6">
                    {/* 4-Metric Strip */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-3.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#6E585E]">
                          Duration
                        </p>
                        <p className="mt-1 text-lg font-extrabold tabular-nums text-[#24161A]">
                          {formatDuration(selectedCall.durationSeconds)}
                        </p>
                      </div>
                      <div className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-3.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#6E585E]">
                          Client Billed
                        </p>
                        <p className="mt-1 text-lg font-extrabold tabular-nums text-[#8B3D52]">
                          {formatINR(selectedCall.billedInr)}
                        </p>
                      </div>
                      <div className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-3.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#6E585E]">
                          Pulse Minutes
                        </p>
                        <p className="mt-1 text-lg font-extrabold tabular-nums text-[#15803D]">
                          {selectedCall.billedMinutes} min
                        </p>
                      </div>
                      <div className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-3.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#6E585E]">
                          Disposition
                        </p>
                        <p className="mt-1 text-sm font-bold capitalize text-[#732F42]">
                          {selectedCall.disposition.replace("_", " ")}
                        </p>
                      </div>
                    </div>

                    {/* Custom Waveform Audio Player */}
                    <div className="rounded-xl border border-[#E5D6DA] bg-[#FDFBFC] p-4">
                      {selectedCall.recordingUrl ? (
                        <AudioWavePlayer
                          src={selectedCall.recordingUrl}
                          durationHintSeconds={selectedCall.durationSeconds}
                        />
                      ) : (
                        <div className="flex items-center gap-2.5 text-xs text-[#6E585E]">
                          <FileAudio className="h-4 w-4 text-[#8B3D52]" />
                          <span>
                            No audio recording stored for this attempt.
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Technical Metadata */}
                    <div className="rounded-xl border border-[#E5D6DA] bg-[#FDFBFC] p-4 space-y-2.5 text-xs">
                      <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#6E585E]">
                        Routing &amp; Reference
                      </h4>
                      <div className="flex justify-between border-b border-[#EFE8EA] pb-2">
                        <span className="text-[#6E585E]">From</span>
                        <span className="font-mono font-semibold text-[#24161A]">
                          {selectedCall.fromNumber}
                        </span>
                      </div>
                      <div className="flex justify-between border-b border-[#EFE8EA] pb-2">
                        <span className="text-[#6E585E]">To</span>
                        <span className="font-mono font-semibold text-[#24161A]">
                          {selectedCall.toNumber}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[#6E585E]">Attempt ID</span>
                        <span className="truncate font-mono text-[11px] text-[#6E585E]">
                          {selectedCall.sarvamAttemptId || selectedCall.id}
                        </span>
                      </div>
                    </div>

                    {/* Captured Variables */}
                    {extractedVars.length > 0 && (
                      <div className="rounded-xl border border-[#E5D6DA] bg-[#FDFBFC] p-4">
                        <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#6E585E]">
                          Captured Lead Profile
                        </h4>
                        <div className="mt-3 grid grid-cols-2 gap-2">
                          {extractedVars.map(([k, v]) => (
                            <div
                              key={k}
                              className="rounded-lg border border-[#E5D6DA] bg-[#F4EFF0] px-2.5 py-2"
                            >
                              <p className="text-[10px] font-bold uppercase text-[#6E585E]">{k}</p>
                              <p className="mt-0.5 text-xs font-semibold text-[#24161A]">{v}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Quick Actions */}
                    <div className="space-y-2.5 pt-1">
                      <div className="grid grid-cols-2 gap-2.5">
                        {onQuickRedial && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedIndex(null);
                              onQuickRedial(peerPhone, selectedCall.leadName);
                            }}
                            className="btn-claret inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold cursor-pointer"
                          >
                            <PhoneCall className="h-3.5 w-3.5" />
                            Redial Number
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleMarkDnd(peerPhone)}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] px-3.5 py-2.5 text-xs font-semibold text-[#991B1B] transition hover:bg-[#FECACA] cursor-pointer"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          Block (DND)
                        </button>
                      </div>
                      {dndMsg && (
                        <p className="rounded-xl bg-[#DCFCE7] px-3 py-2 text-xs font-semibold text-[#15803D]">
                          {dndMsg}
                        </p>
                      )}
                    </div>
                  </aside>

                  {/* Right Conversation & Summary Canvas (Full Height!) */}
                  <section className="flex flex-col min-h-0 overflow-y-auto bg-atelier-grid p-5 sm:p-8 lg:col-span-8">
                    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5">
                      {/* Executive Summary Card */}
                      <div className="surface-card rounded-2xl p-6">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#732F42]">
                            <Sparkles className="h-4 w-4" />
                            AI Executive Summary
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              copySummary(selectedCall.summary || "No summary recorded.")
                            }
                            className="btn-silk inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                          >
                            {copiedId ? (
                              <Check className="h-3 w-3 text-[#15803D]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            {copiedId ? "Copied" : "Copy"}
                          </button>
                        </div>
                        <p className="mt-3 rounded-xl border border-[#E5D6DA] bg-[#F6ECEF]/55 p-4 text-sm leading-relaxed text-[#24161A]">
                          {selectedCall.summary || "No summary recorded yet for this attempt."}
                        </p>
                      </div>

                      {/* Transcript / Diagnostics Switcher Card (Stretches to fill bottom!) */}
                      <div className="surface-card flex flex-1 flex-col rounded-2xl p-6">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFE8EA] pb-3.5">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-[#6E585E]">
                            Conversation Studio
                          </h4>
                          <div className="flex rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-1">
                            {(["transcript", "diagnostics"] as const).map((tab) => (
                              <button
                                key={tab}
                                type="button"
                                onClick={() => setRightTab(tab)}
                                className={`rounded-lg px-3 py-1 text-xs font-semibold capitalize transition cursor-pointer ${
                                  rightTab === tab
                                    ? "bg-[#FAF8F8] text-[#732F42] shadow-xs"
                                    : "text-[#6E585E] hover:text-[#24161A]"
                                }`}
                              >
                                {tab === "transcript" ? "Telugu / Tenglish Transcript" : "Call Telemetry JSON"}
                              </button>
                            ))}
                          </div>
                        </div>

                        {rightTab === "transcript" ? (
                          <div className="mt-5 flex-1 space-y-4">
                            {loadingTranscriptId === selectedCall.sarvamAttemptId &&
                            activeTranscript.length === 0 ? (
                              <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-xl border border-dashed border-[#E5D6DA] bg-[#F4EFF0]/70 p-8 text-center">
                                <RefreshCw className="h-6 w-6 animate-spin text-[#8B3D52]" />
                                <p className="mt-2.5 text-sm font-semibold text-[#24161A]">
                                  Loading transcript...
                                </p>
                              </div>
                            ) : activeTranscript.length === 0 ? (
                              <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-xl border border-dashed border-[#E5D6DA] bg-[#F4EFF0]/70 p-8 text-center">
                                <MessageSquareText className="h-7 w-7 text-[#A8596E]" />
                                <p className="mt-2.5 text-sm font-semibold text-[#24161A]">
                                  {selectedCall.status === "no_answer"
                                    ? "Customer did not answer — 0 conversation turns"
                                    : "No transcript turns recorded for this call"}
                                </p>
                                <p className="mt-1 max-w-md text-xs text-[#6E585E]">
                                  {selectedCall.status === "no_answer"
                                    ? "Use Redial Number on the left or Retry inside Campaigns to try again."
                                    : "Recording and call details are displayed on the left."}
                                </p>
                              </div>
                            ) : (
                              activeTranscript.map((turn, idx) => (
                                <motion.div
                                  key={idx}
                                  initial={{ opacity: 0, y: 8 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  transition={{ delay: idx * 0.04 }}
                                  className={`flex flex-col ${
                                    turn.speaker === "agent" ? "items-start" : "items-end"
                                  }`}
                                >
                                  <span className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[#6E585E]">
                                    {turn.speaker === "agent" ? "AISORIGIN Agent" : "Customer"}{" "}
                                    {turn.timestamp ? `• ${turn.timestamp}` : ""}
                                  </span>
                                  <div
                                    className={`max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                                      turn.speaker === "agent"
                                        ? "bg-[#8B3D52] text-[#FAF8F8] rounded-tl-xs shadow-xs"
                                        : "border border-[#E5D6DA] bg-[#F4EFF0] text-[#24161A] rounded-tr-xs"
                                    }`}
                                  >
                                    {turn.text}
                                  </div>
                                </motion.div>
                              ))
                            )}
                          </div>
                        ) : (
                          <pre className="mt-4 flex-1 overflow-auto rounded-xl border border-[#E5D6DA] bg-[#24161A] p-4 font-mono text-xs leading-relaxed text-[#F6ECEF]">
                            {JSON.stringify(
                              selectedCall.rawPayload || {
                                id: selectedCall.id,
                                status: selectedCall.status,
                                direction: selectedCall.direction,
                                durationSeconds: selectedCall.durationSeconds,
                                billedInr: selectedCall.billedInr,
                              },
                              null,
                              2
                            )}
                          </pre>
                        )}
                      </div>
                    </div>
                  </section>
                </motion.div>
              </AnimatePresence>
            </motion.div>
          </AnimatePresence>,
          document.body
        )
      : null;

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="surface-card flex flex-col gap-3 rounded-2xl p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6E585E]" />
          <input
            type="text"
            placeholder="Search by customer, +91 number, or Telugu summary..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] pl-10 pr-4 py-2 text-sm text-[#24161A] focus:border-[#8B3D52] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(["all", "outbound", "inbound"] as const).map((dir) => (
            <button
              key={dir}
              onClick={() => setDirectionFilter(dir)}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold capitalize transition cursor-pointer ${
                directionFilter === dir
                  ? "btn-claret"
                  : "btn-silk text-[#6E585E]"
              }`}
            >
              {dir}
            </button>
          ))}

          {agents.length > 1 && (
            <select
              value={agentFilter}
              onChange={(e) => setAgentFilter(e.target.value)}
              className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3 py-2 text-xs font-semibold text-[#24161A] focus:border-[#8B3D52] focus:outline-none"
            >
              <option value="all">All Agents ({agents.length})</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          )}

          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as "all" | "completed" | "no_answer" | "queued")
            }
            className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3 py-2 text-xs font-semibold text-[#24161A] focus:border-[#8B3D52] focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="completed">Answered / Completed</option>
            <option value="no_answer">No Answer</option>
            <option value="queued">Queued / Ringing</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="surface-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#F4EFF0] border-b border-[#E5D6DA] text-[11px] font-bold uppercase tracking-wider text-[#6E585E]">
              <tr>
                <th className="px-5 py-3.5">Direction / Mode</th>
                <th className="px-5 py-3.5">Lead &amp; Number</th>
                <th className="px-5 py-3.5">Call Status</th>
                <th className="px-5 py-3.5">Duration (Pulse)</th>
                <th className="px-5 py-3.5">Billed (₹)</th>
                <th className="px-5 py-3.5">Disposition</th>
                <th className="px-5 py-3.5 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE8EA]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-xs text-[#6E585E]">
                    No calls match this filter.
                  </td>
                </tr>
              ) : (
                filtered.map((call, idx) => (
                  <tr
                    key={call.id}
                    onClick={() => {
                      setSlideDir(1);
                      setDndMsg(null);
                      setSelectedIndex(idx);
                    }}
                    className="hover:bg-[#F6ECEF]/55 cursor-pointer transition-colors"
                  >
                    <td className="px-5 py-3.5">
                      <div className="inline-flex items-center gap-2.5">
                        {call.direction === "inbound" ? (
                          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#DCFCE7] text-[#15803D]">
                            <ArrowDownLeft className="h-4 w-4" />
                          </span>
                        ) : (
                          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#F6ECEF] text-[#8B3D52]">
                            <ArrowUpRight className="h-4 w-4" />
                          </span>
                        )}
                        <div>
                          <p className="text-xs font-bold capitalize text-[#24161A]">
                            {call.direction}
                          </p>
                          <p className="text-[11px] capitalize text-[#6E585E]">
                            {call.callMode}
                            {agentNameById.get(call.agentId)
                              ? ` • ${agentNameById.get(call.agentId)}`
                              : ""}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-[#24161A]">{call.leadName}</p>
                      <p className="font-mono text-xs text-[#6E585E]">
                        {call.direction === "inbound" ? call.fromNumber : call.toNumber}
                      </p>
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                          call.status === "completed"
                            ? "bg-[#DCFCE7] text-[#15803D]"
                            : call.status === "no_answer"
                            ? "bg-[#EFE8EA] text-[#6E585E]"
                            : call.status === "failed"
                            ? "bg-[#FEE2E2] text-[#991B1B]"
                            : "bg-[#F6ECEF] text-[#8B3D52]"
                        }`}
                      >
                        {call.status.replace("_", " ")}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-xs tabular-nums text-[#24161A]">
                      <span className="font-semibold">{formatDuration(call.durationSeconds)}</span>
                      <span className="ml-1.5 text-[#6E585E]">({call.billedMinutes} pulse)</span>
                    </td>
                    <td className="px-5 py-3.5 font-semibold tabular-nums text-[#8B3D52]">
                      {formatINR(call.billedInr)}
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                          call.disposition === "interested"
                            ? "bg-[#DCFCE7] text-[#15803D]"
                            : call.disposition === "callback"
                            ? "bg-[#F6ECEF] text-[#8B3D52]"
                            : "bg-[#EFE8EA] text-[#6E585E]"
                        }`}
                      >
                        {call.disposition.replace("_", " ")}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        className="btn-silk inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-[#732F42]"
                      >
                        <MessageSquareText className="h-3.5 w-3.5" />
                        Open Full
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {fullWindowModal}
    </div>
  );
}
