"use client";

import { Fragment, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import Papa from "papaparse";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Pause,
  PhoneCall,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  formatDuration,
  formatINR,
  normalizeIndianPhoneDetailed,
  type PhoneFormatAction,
} from "@/lib/compliance";
import type {
  CampaignRecord,
  ClientWorkspace,
  TranscriptTurn,
  VoiceAgent,
} from "@/types/aisorigin";

interface CampaignsTabProps {
  client: ClientWorkspace;
  agents: VoiceAgent[];
  campaigns: CampaignRecord[];
  onCampaignCreated: () => Promise<void>;
}

interface CampaignLeadDetail {
  id: string;
  leadName: string;
  phoneE164: string;
  callStatus: "Connected" | "Not Connected";
  isDnd?: boolean;
  attemptId?: string | null;
  retryCount: number;
  createdAt: string;
  callDetails?: {
    status: string;
    durationSeconds: number;
    billedMinutes: number;
    billedInr: number;
    disposition: string;
    summary: string;
    recordingUrl?: string;
    transcript: TranscriptTurn[];
  } | null;
}

interface CampaignStats {
  total: number;
  connected: number;
  notConnected: number;
  retryEligible: number;
}

interface ParsedLead {
  name: string;
  phone: string;
  normalized: string | null;
  action: PhoneFormatAction;
  isDuplicate: boolean;
}

function formatRowsWithDedup(
  rawEntries: Array<{ name: string; phone: string }>
): ParsedLead[] {
  const seen = new Set<string>();
  return rawEntries.map((entry) => {
    const res = normalizeIndianPhoneDetailed(entry.phone);
    const isDuplicate = Boolean(res.normalized && seen.has(res.normalized));
    if (res.normalized) seen.add(res.normalized);
    return {
      name: entry.name || "Lead",
      phone: entry.phone,
      normalized: res.normalized,
      action: res.action,
      isDuplicate,
    };
  });
}

export function CampaignsTab({
  client,
  agents,
  campaigns,
  onCampaignCreated,
}: CampaignsTabProps) {
  const [name, setName] = useState("");
  const [agentId, setAgentId] = useState(agents[0]?.id || "");
  const [windowStart, setWindowStart] = useState("09:00");
  const [windowEnd, setWindowEnd] = useState("19:00");
  const [maxRetries, setMaxRetries] = useState<number>(2);
  const [bypassTrai, setBypassTrai] = useState(false);
  const [parsedLeads, setParsedLeads] = useState<ParsedLead[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  // Campaign Details Drawer state
  const [selectedCampaign, setSelectedCampaign] = useState<CampaignRecord | null>(null);
  const [drawerMaxRetries, setDrawerMaxRetries] = useState<number>(2);
  const [campaignStats, setCampaignStats] = useState<CampaignStats | null>(null);
  const [campaignLeads, setCampaignLeads] = useState<CampaignLeadDetail[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [drawerBusy, setDrawerBusy] = useState<string | null>(null);
  const [leadSearch, setLeadSearch] = useState("");
  const [leadStatusFilter, setLeadStatusFilter] = useState<
    "all" | "Connected" | "Not Connected"
  >("all");
  const [expandedLeadId, setExpandedLeadId] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!agents.length) {
      setAgentId("");
      return;
    }
    if (!agentId || !agents.some((a) => a.id === agentId)) {
      setAgentId(agents[0].id);
    }
  }, [agents, agentId]);

  const selectedAgent = agents.find((a) => a.id === (agentId || agents[0]?.id)) || null;
  const lowBalanceBlocked = client.walletBalanceInr < client.ratePerMinInr;
  const agentDisconnected = Boolean(
    selectedAgent &&
      (!selectedAgent.isActive || selectedAgent.connectionStatus === "Not Connected")
  );

  function handleDownloadSampleCsv() {
    const csv = [
      "name,phone",
      "Suresh Babu,9848011122",
      "Lakshmi Devi,+919949033445",
      "Mahesh Kumar,09701566778",
      "Vishnu Test,8341280579",
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "aisorigin_telugu_sample_leads.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleDownloadCleanCsv() {
    const validUnique = parsedLeads.filter((l) => l.normalized && !l.isDuplicate);
    if (!validUnique.length) return;
    const csv = [
      "name,phone",
      ...validUnique.map((l) => `${l.name.replace(/,/g, " ")},${l.normalized}`),
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "aisorigin_cleaned_plus91.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleCsvFile(file: File) {
    setFeedback(null);
    Papa.parse<string[]>(file, {
      header: false,
      skipEmptyLines: true,
      complete: (results) => {
        const rows = results.data;
        if (!rows.length) {
          setParsedLeads([]);
          return;
        }
        const firstRowLower = rows[0].map((c) => String(c).trim().toLowerCase());
        const hasHeader = firstRowLower.some((c) =>
          ["phone", "mobile", "number", "contact", "name", "customer_name"].includes(c)
        );

        const dataRows = hasHeader ? rows.slice(1) : rows;
        const phoneIdx = hasHeader
          ? Math.max(
              0,
              firstRowLower.findIndex((c) =>
                ["phone", "mobile", "number", "contact"].includes(c)
              )
            )
          : rows[0].length > 1
          ? 1
          : 0;
        const nameIdx = hasHeader
          ? firstRowLower.findIndex((c) =>
              ["name", "customer_name", "lead"].includes(c)
            )
          : rows[0].length > 1
          ? 0
          : -1;

        const entries = dataRows.map((cols, idx) => ({
          name:
            nameIdx >= 0 && cols[nameIdx]
              ? String(cols[nameIdx]).trim()
              : `Lead ${idx + 1}`,
          phone: String(cols[phoneIdx] ?? cols[0] ?? "").trim(),
        }));

        setParsedLeads(formatRowsWithDedup(entries));
      },
    });
  }

  async function openCampaignDrawer(cmp: CampaignRecord) {
    setSelectedCampaign(cmp);
    setDrawerMaxRetries(cmp.maxRetries ?? 2);
    setLoadingDetail(true);
    setLeadSearch("");
    setLeadStatusFilter("all");
    setExpandedLeadId(null);
    try {
      const res = await fetch(`/api/campaigns/${cmp.id}`);
      const data = await res.json();
      if (res.ok) {
        if (data.campaign) {
          setSelectedCampaign(data.campaign);
          setDrawerMaxRetries(data.campaign.maxRetries ?? 2);
        }
        setCampaignStats(data.stats || null);
        setCampaignLeads(data.leads || []);
      }
    } finally {
      setLoadingDetail(false);
    }
  }

  async function handleUpdateMaxRetries(nextVal: number) {
    if (!selectedCampaign) return;
    setDrawerMaxRetries(nextVal);
    await fetch(`/api/campaigns/${selectedCampaign.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ maxRetries: nextVal }),
    });
    await openCampaignDrawer({ ...selectedCampaign, maxRetries: nextVal });
    await onCampaignCreated();
  }

  async function handleDispatchAction(mode: "pending" | "retry", leadId?: string) {
    if (!selectedCampaign) return;
    setDrawerBusy(leadId ? `lead_${leadId}` : mode);
    try {
      const res = await fetch(`/api/campaigns/${selectedCampaign.id}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, leadId, maxRetries: drawerMaxRetries }),
      });
      const data = await res.json();
      if (res.ok) {
        const msgParts = [`Dispatched ${data.dispatched} call(s)`];
        if (data.dndBlocked) msgParts.push(`${data.dndBlocked} DND blocked`);
        if (data.pausedForBalance) msgParts.push("paused due to low wallet balance");
        if (data.failed && data.failures?.[0]?.error) {
          msgParts.push(`error: ${data.failures[0].error}`);
        }
        setFeedback({
          type: data.dispatched > 0 ? "ok" : "err",
          msg:
            data.dispatched > 0
              ? `${msgParts.join(" • ")}.`
              : data.failures?.[0]?.error ||
                (data.pausedForBalance
                  ? "Paused: insufficient wallet balance."
                  : "No eligible leads to dial."),
        });
        await openCampaignDrawer(selectedCampaign);
        await onCampaignCreated();
      } else {
        setFeedback({ type: "err", msg: data.error || "Dispatch failed." });
      }
    } finally {
      setDrawerBusy(null);
    }
  }

  async function handleSyncStatus() {
    if (!selectedCampaign) return;
    setDrawerBusy("sync");
    try {
      const res = await fetch("/api/calls/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: client.id,
          campaignId: selectedCampaign.id,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setFeedback({
          type: "ok",
          msg: `Synced ${data.synced ?? 0} completed call record(s) into Supabase.`,
        });
        await openCampaignDrawer(selectedCampaign);
        await onCampaignCreated();
      } else {
        setFeedback({ type: "err", msg: data.error || "Sync failed." });
      }
    } finally {
      setDrawerBusy(null);
    }
  }

  async function handleTogglePause() {
    if (!selectedCampaign) return;
    const nextStatus = selectedCampaign.status === "paused" ? "running" : "paused";
    setDrawerBusy("pause");
    try {
      const res = await fetch(`/api/campaigns/${selectedCampaign.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        await openCampaignDrawer(selectedCampaign);
        await onCampaignCreated();
      }
    } finally {
      setDrawerBusy(null);
    }
  }

  async function handleDeleteCampaign(campaignId: string) {
    setDrawerBusy("delete");
    try {
      const res = await fetch(`/api/campaigns/${campaignId}`, { method: "DELETE" });
      if (res.ok) {
        if (selectedCampaign?.id === campaignId) setSelectedCampaign(null);
        await onCampaignCreated();
      }
    } finally {
      setDrawerBusy(null);
    }
  }

  const validUniqueLeads = parsedLeads.filter((l) => l.normalized && !l.isDuplicate);
  const validCount = validUniqueLeads.length;
  const added91Count = validUniqueLeads.filter((l) => l.action === "added_91").length;
  const kept91Count = validUniqueLeads.filter((l) => l.action === "kept_91").length;
  const invalidCount = parsedLeads.filter((l) => !l.normalized).length;
  const dupCount = parsedLeads.filter((l) => l.isDuplicate).length;

  async function handleCreateCampaign(e: React.FormEvent) {
    e.preventDefault();
    if (!validCount) {
      setFeedback({ type: "err", msg: "Upload a CSV with at least 1 valid +91 phone number." });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: client.id,
          agentId: agentId || agents[0]?.id,
          name,
          windowStartIst: windowStart,
          windowEndIst: windowEnd,
          maxRetries,
          bypassTraiWindow: bypassTrai,
          leads: validUniqueLeads.map((l) => ({ name: l.name, phone: l.normalized! })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "err", msg: data.error || "Failed to launch campaign." });
      } else {
        const msg = data.traiDeferred
          ? `Campaign "${data.campaign.name}" saved as Scheduled (${data.campaign.totalLeads} lead(s), ${data.campaign.dndSkippedLeads} DND skipped). Current IST (${data.traiWindowCurrentIst}) is outside your ${windowStart}–${windowEnd} window.`
          : data.pausedForBalance
          ? `Campaign "${data.campaign.name}" dispatched ${data.dispatchedCount} call(s) and paused due to low wallet balance.`
          : `Campaign "${data.campaign.name}" launched (${data.dispatchedCount ?? data.campaign.totalLeads} call(s) dispatched, ${data.campaign.dndSkippedLeads} DND skipped).`;
        setFeedback({
          type: "ok",
          msg,
        });
        setName("");
        setParsedLeads([]);
        await onCampaignCreated();
      }
    } catch {
      setFeedback({ type: "err", msg: "Network error launching campaign." });
    } finally {
      setSubmitting(false);
    }
  }

  const agentNameById = new Map(agents.map((a) => [a.id, a.name]));

  const filteredDrawerLeads = campaignLeads.filter((lead) => {
    if (leadStatusFilter === "Connected" && lead.callStatus !== "Connected") return false;
    if (leadStatusFilter === "Not Connected" && lead.callStatus !== "Not Connected")
      return false;

    if (!leadSearch.trim()) return true;
    const q = leadSearch.toLowerCase();
    return (
      lead.leadName.toLowerCase().includes(q) ||
      lead.phoneE164.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {/* Create Campaign Card */}
      <div className="surface-card rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#2B1D21]">
              Create Bulk Outbound Campaign
            </h2>
            <p className="mt-1 text-xs text-[#766066]">
              Automatically adds <code className="text-[#9B4F64]">+91</code> if missing (leaves numbers that already have <code className="text-[#9B4F64]">+91</code> unchanged), scrubs DND, and dials your list.
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownloadSampleCsv}
            className="inline-flex items-center gap-2 rounded-xl border border-[#EADDE1] bg-[#F3ECEE] px-3.5 py-2 text-xs font-semibold text-[#9B4F64] hover:bg-[#F7ECEF] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Download Sample CSV
          </button>
        </div>

        <form onSubmit={handleCreateCampaign} className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <label className="block text-xs font-semibold text-[#2B1D21]">
              Campaign Name *
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Vijayawada Solar Leads — Dec Week 1"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#EADDE1] px-3.5 py-2.5 text-sm focus:border-[#9B4F64] focus:outline-none"
            />
          </div>

          <div className="lg:col-span-3">
            <label className="block text-xs font-semibold text-[#2B1D21]">
              Telugu Voice Agent
            </label>
            <select
              value={agentId}
              onChange={(e) => setAgentId(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#EADDE1] bg-[#F3ECEE] px-3 py-2.5 text-sm focus:border-[#9B4F64] focus:outline-none"
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.didNumber}) • {a.connectionStatus}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-xs font-semibold text-[#2B1D21]">
              Start (IST)
            </label>
            <input
              type="time"
              value={windowStart}
              onChange={(e) => setWindowStart(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#EADDE1] px-3 py-2.5 text-sm focus:border-[#9B4F64] focus:outline-none"
            />
          </div>

          <div className="lg:col-span-2">
            <label className="block text-xs font-semibold text-[#2B1D21]">
              End (IST)
            </label>
            <input
              type="time"
              value={windowEnd}
              onChange={(e) => setWindowEnd(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#EADDE1] px-3 py-2.5 text-sm focus:border-[#9B4F64] focus:outline-none"
            />
          </div>

          <div className="lg:col-span-1">
            <label className="block text-xs font-semibold text-[#2B1D21]">
              Retries
            </label>
            <select
              value={maxRetries}
              onChange={(e) => setMaxRetries(Number(e.target.value))}
              className="mt-1.5 w-full rounded-xl border border-[#EADDE1] bg-[#F3ECEE] px-2.5 py-2.5 text-sm font-semibold focus:border-[#9B4F64] focus:outline-none"
            >
              {[0, 1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>

          {/* TRAI Override + Full-width CSV Upload Dropzone */}
          <div className="lg:col-span-12 space-y-3">
            <label className="flex items-center gap-2.5 rounded-xl border border-[#EADDE1] bg-[#F3ECEE] px-3.5 py-2.5 text-xs text-[#766066] cursor-pointer">
              <input
                type="checkbox"
                checked={bypassTrai}
                onChange={(e) => setBypassTrai(e.target.checked)}
                className="h-4 w-4 accent-[#9B4F64]"
              />
              <span>
                Allow immediate consented dialing even if current IST is outside Start–End window (otherwise saved as Scheduled)
              </span>
            </label>

            {(lowBalanceBlocked || agentDisconnected) && (
              <div className="flex items-center gap-2 rounded-xl border border-[#FCD34D] bg-[#FEF3C7] p-3 text-xs font-medium text-[#92400E]">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>
                  {lowBalanceBlocked
                    ? `Insufficient wallet balance (${formatINR(client.walletBalanceInr)}). Recharge in Wallet & Billing before launching outbound campaigns.`
                    : `Selected agent "${selectedAgent?.name}" is Not Connected. Activate it in Voice Agents tab before launching.`}
                </span>
              </div>
            )}

            <label className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#DCC4CB] bg-[#F3ECEE] p-6 text-center transition hover:border-[#9B4F64] cursor-pointer">
              <Upload className="h-6 w-6 text-[#9B4F64]" />
              <span className="mt-2 text-sm font-semibold text-[#2B1D21]">
                Click to Upload Any CSV File (<code className="text-[#9B4F64]">name, phone</code> or single-column numbers)
              </span>
              <span className="mt-0.5 text-xs text-[#766066]">
                Handles 10-digit, 0xxx, 91xxx, or +91xxx • Auto-adds +91 if missing and keeps +91 if already present
              </span>
              <input
                type="file"
                accept=".csv,.txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleCsvFile(file);
                }}
              />
            </label>
          </div>

          {/* Summary & Preview Before Launch/Export */}
          {parsedLeads.length > 0 && (
            <div className="space-y-3 lg:col-span-12">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#EADDE1] bg-[#F7ECEF] px-4 py-3">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#2B1D21]">
                  <FileSpreadsheet className="h-4 w-4 text-[#9B4F64]" />
                  <span>{validCount} ready</span>
                  {added91Count > 0 && (
                    <span className="rounded-full bg-[#9B4F64] px-2.5 py-0.5 text-[#FAF7F8]">
                      {added91Count} +91 added
                    </span>
                  )}
                  {kept91Count > 0 && (
                    <span className="rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-[#15803D]">
                      {kept91Count} already +91
                    </span>
                  )}
                  {dupCount > 0 && (
                    <span className="rounded-full bg-[#FAF7F8] px-2.5 py-0.5 text-[#766066]">
                      {dupCount} duplicate
                    </span>
                  )}
                  {invalidCount > 0 && (
                    <span className="rounded-full bg-[#FEE2E2] px-2.5 py-0.5 text-[#991B1B]">
                      {invalidCount} invalid
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadCleanCsv}
                    disabled={validCount === 0}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#9B4F64] bg-[#FAF7F8] px-3.5 py-2 text-xs font-semibold text-[#9B4F64] hover:bg-[#F3ECEE] disabled:opacity-40 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Clean +91 CSV
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || validCount === 0}
                    className="btn-claret inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {submitting ? "Dispatching..." : "Launch Campaign"}
                  </button>
                </div>
              </div>

              <div className="max-h-60 overflow-y-auto rounded-xl border border-[#EADDE1]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[#F3ECEE] border-b border-[#EADDE1] text-[#766066]">
                    <tr>
                      <th className="px-3.5 py-2 font-semibold">#</th>
                      <th className="px-3.5 py-2 font-semibold">Name</th>
                      <th className="px-3.5 py-2 font-semibold">Original Input</th>
                      <th className="px-3.5 py-2 font-semibold">Cleaned (+91 CSV)</th>
                      <th className="px-3.5 py-2 font-semibold">Rule Applied</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F4EBEE] bg-[#FAF7F8]">
                    {parsedLeads.map((row, i) => (
                      <tr key={i}>
                        <td className="px-3.5 py-2 text-[#766066]">{i + 1}</td>
                        <td className="px-3.5 py-2 font-medium text-[#2B1D21]">{row.name}</td>
                        <td className="px-3.5 py-2 font-mono text-[#766066]">{row.phone}</td>
                        <td className="px-3.5 py-2 font-mono font-semibold text-[#9B4F64]">
                          {row.normalized || "—"}
                        </td>
                        <td className="px-3.5 py-2">
                          {row.isDuplicate ? (
                            <span className="rounded-full bg-[#F1F5F9] px-2 py-0.5 font-semibold text-[#475569]">
                              Duplicate skipped
                            </span>
                          ) : row.action === "added_91" ? (
                            <span className="rounded-full bg-[#F7ECEF] px-2 py-0.5 font-semibold text-[#9B4F64]">
                              +91 added
                            </span>
                          ) : row.action === "kept_91" ? (
                            <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 font-semibold text-[#15803D]">
                              Kept +91
                            </span>
                          ) : (
                            <span className="rounded-full bg-[#FEE2E2] px-2 py-0.5 font-semibold text-[#991B1B]">
                              Invalid
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {feedback && (
            <div
              className={`flex items-center gap-2 rounded-xl p-3 text-xs font-medium lg:col-span-12 ${
                feedback.type === "ok"
                  ? "bg-[#DCFCE7] text-[#15803D]"
                  : "bg-[#FEE2E2] text-[#991B1B]"
              }`}
            >
              {feedback.type === "ok" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <ShieldAlert className="h-4 w-4 shrink-0" />
              )}
              <span>{feedback.msg}</span>
            </div>
          )}
        </form>
      </div>

      {/* Existing Campaigns List */}
      <div className="surface-card rounded-2xl p-6">
        <h3 className="text-base font-bold text-[#2B1D21]">
          Active &amp; Completed Campaigns
        </h3>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#EADDE1] text-xs font-semibold uppercase tracking-wider text-[#766066]">
                <th className="pb-3 pr-4">Campaign</th>
                <th className="pb-3 pr-4">TRAI Window</th>
                <th className="pb-3 pr-4">Progress</th>
                <th className="pb-3 pr-4">Connected</th>
                <th className="pb-3 pr-4">DND Skipped</th>
                <th className="pb-3 pr-4">Status</th>
                <th className="pb-3 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F4EBEE]">
              {campaigns.map((cmp) => {
                const pct =
                  cmp.totalLeads > 0
                    ? Math.round((cmp.completedLeads / cmp.totalLeads) * 100)
                    : 0;
                return (
                  <tr
                    key={cmp.id}
                    onClick={() => openCampaignDrawer(cmp)}
                    className="hover:bg-[#F3ECEE] cursor-pointer transition"
                  >
                    <td className="py-3.5 pr-4">
                      <p className="font-semibold text-[#2B1D21]">{cmp.name}</p>
                      <p className="font-mono text-xs text-[#766066]">
                        {cmp.totalLeads} number{cmp.totalLeads === 1 ? "" : "s"}
                        {agentNameById.get(cmp.agentId)
                          ? ` • ${agentNameById.get(cmp.agentId)}`
                          : ""}
                      </p>
                    </td>
                    <td className="py-3.5 pr-4 text-xs text-[#766066]">
                      {cmp.windowStartIst} – {cmp.windowEndIst} IST
                    </td>
                    <td className="py-3.5 pr-4">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-24 overflow-hidden rounded-full bg-[#F4EBEE]">
                          <div
                            className="h-full rounded-full bg-[#9B4F64]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="text-xs font-semibold text-[#2B1D21]">
                          {cmp.completedLeads}/{cmp.totalLeads}
                        </span>
                      </div>
                    </td>
                    <td className="py-3.5 pr-4 text-xs font-semibold text-[#15803D]">
                      {cmp.connectedLeads}
                    </td>
                    <td className="py-3.5 pr-4 text-xs text-[#766066]">
                      {cmp.dndSkippedLeads}
                    </td>
                    <td className="py-3.5 pr-4">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                          cmp.status === "completed"
                            ? "bg-[#DCFCE7] text-[#15803D]"
                            : cmp.status === "paused"
                            ? "bg-[#FEE2E2] text-[#991B1B]"
                            : "bg-[#F7ECEF] text-[#9B4F64]"
                        }`}
                      >
                        {cmp.status}
                      </span>
                    </td>
                    <td className="py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openCampaignDrawer(cmp);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#EADDE1] bg-[#FAF7F8] px-2.5 py-1 text-xs font-semibold text-[#9B4F64] hover:bg-[#F7ECEF] cursor-pointer"
                        >
                          Open
                          <ExternalLink className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="Delete campaign"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteCampaign(cmp.id);
                          }}
                          className="inline-flex items-center rounded-lg border border-[#EADDE1] bg-[#FAF7F8] p-1.5 text-[#766066] hover:bg-[#FEE2E2] hover:text-[#991B1B] cursor-pointer"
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
      </div>

      {/* Full-Height Campaign Detail & All Leads Portal Drawer */}
      {mounted &&
        selectedCampaign &&
        createPortal(
          <AnimatePresence>
            <motion.div
              key="campaign-drawer-portal"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[100] flex justify-end bg-black/40 backdrop-blur-xs"
              onClick={() => setSelectedCampaign(null)}
            >
              <motion.div
                initial={{ x: 40, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: 40, opacity: 0 }}
                transition={{ type: "spring", stiffness: 320, damping: 32 }}
                onClick={(e) => e.stopPropagation()}
                className="flex h-screen w-full max-w-4xl flex-col border-l border-[#E5D6DA] bg-[#FAF8F8] shadow-2xl"
              >
            <div className="flex items-center justify-between border-b border-[#EADDE1] bg-[#7E3A4D] px-6 py-4 text-[#FAF7F8]">
              <div>
                <h3 className="text-base font-bold">{selectedCampaign.name}</h3>
                <p className="font-mono text-xs text-[#F7ECEF]">
                  {selectedCampaign.windowStartIst} – {selectedCampaign.windowEndIst} IST •{" "}
                  {campaignLeads.length} total number(s) • Status:{" "}
                  <span className="uppercase font-bold">{selectedCampaign.status}</span>
                </p>
              </div>
              <button
                onClick={() => setSelectedCampaign(null)}
                className="rounded-lg p-1.5 hover:bg-white/15 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Status Breakdown Pills: Strictly Connected vs Not Connected */}
              {campaignStats && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    { label: "Total Numbers", val: campaignStats.total, cls: "bg-[#F3ECEE] text-[#2B1D21]" },
                    { label: "Connected", val: campaignStats.connected, cls: "bg-[#DCFCE7] text-[#15803D]" },
                    { label: "Not Connected", val: campaignStats.notConnected, cls: "bg-[#F6ECEF] text-[#732F42]" },
                    { label: "Retry Eligible", val: campaignStats.retryEligible, cls: "bg-[#FAF8F8] text-[#24161A]" },
                  ].map((s) => (
                    <div
                      key={s.label}
                      className={`rounded-xl border border-[#EADDE1] p-3 text-center ${s.cls}`}
                    >
                      <p className="text-[10px] font-bold uppercase tracking-wider">{s.label}</p>
                      <p className="mt-0.5 text-xl font-extrabold tabular-nums">{s.val}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* Action Bar */}
              <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[#EADDE1] bg-[#F3ECEE] p-3.5">
                <button
                  type="button"
                  onClick={() => handleDispatchAction("pending")}
                  disabled={drawerBusy !== null}
                  className="btn-claret inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <PhoneCall className="h-3.5 w-3.5" />
                  {drawerBusy === "pending" ? "Dialing..." : "Dial Pending"}
                </button>

                <button
                  type="button"
                  onClick={() => handleDispatchAction("retry")}
                  disabled={drawerBusy !== null || drawerMaxRetries === 0}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B3D52] bg-[#FAF8F8] px-3.5 py-2 text-xs font-semibold text-[#732F42] hover:bg-[#F6ECEF] disabled:opacity-50 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {drawerBusy === "retry" ? "Retrying..." : "Run Next Retry Round"}
                </button>

                <div className="inline-flex items-center gap-1.5 rounded-xl border border-[#EADDE1] bg-[#FAF8F8] px-2.5 py-1.5 text-xs">
                  <span className="font-semibold text-[#6E585E]">Max Retries:</span>
                  <select
                    value={drawerMaxRetries}
                    onChange={(e) => handleUpdateMaxRetries(Number(e.target.value))}
                    className="bg-transparent font-bold text-[#732F42] focus:outline-none cursor-pointer"
                  >
                    {[0, 1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n}x
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={handleTogglePause}
                  disabled={drawerBusy !== null}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-[#EADDE1] bg-[#FAF7F8] px-3 py-2 text-xs font-semibold text-[#766066] hover:bg-[#F7ECEF] cursor-pointer"
                >
                  {selectedCampaign.status === "paused" ? (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      Resume
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5" />
                      Pause
                    </>
                  )}
                </button>
              </div>

              {/* Filter & Search All Numbers */}
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#766066]" />
                  <input
                    type="text"
                    placeholder="Filter numbers or lead names..."
                    value={leadSearch}
                    onChange={(e) => setLeadSearch(e.target.value)}
                    className="w-full rounded-xl border border-[#EADDE1] bg-[#F3ECEE] pl-9 pr-3 py-2 text-xs focus:border-[#9B4F64] focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: "all", label: "All" },
                      { id: "Connected", label: "Connected" },
                      { id: "Not Connected", label: "Not Connected" },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setLeadStatusFilter(f.id)}
                      className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                        leadStatusFilter === f.id
                          ? "bg-[#9B4F64] text-[#FAF7F8]"
                          : "border border-[#EADDE1] bg-[#FAF7F8] text-[#766066] hover:bg-[#F7ECEF]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* All Leads Table */}
              <div>
                {loadingDetail ? (
                  <p className="py-6 text-center text-xs text-[#766066]">
                    Loading all campaign numbers...
                  </p>
                ) : filteredDrawerLeads.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#766066]">
                    No numbers match this filter.
                  </p>
                ) : (
                  <div className="overflow-hidden rounded-xl border border-[#EADDE1]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F3ECEE] border-b border-[#EADDE1] text-[#766066]">
                        <tr>
                          <th className="px-3 py-2.5 font-semibold">#</th>
                          <th className="px-3 py-2.5 font-semibold">Lead &amp; +91 Number</th>
                          <th className="px-3 py-2.5 font-semibold">Status</th>
                          <th className="px-3 py-2.5 font-semibold">Retries</th>
                          <th className="px-3 py-2.5 font-semibold">Duration / Billed</th>
                          <th className="px-3 py-2.5 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F4EBEE]">
                        {filteredDrawerLeads.map((lead, idx) => {
                          const canRedial =
                            !lead.isDnd &&
                            lead.callStatus !== "Connected" &&
                            lead.retryCount < drawerMaxRetries;
                          const isExpanded = expandedLeadId === lead.id;

                          return (
                            <Fragment key={lead.id}>
                              <tr
                                onClick={() =>
                                  lead.callDetails &&
                                  setExpandedLeadId(isExpanded ? null : lead.id)
                                }
                                className={lead.callDetails ? "hover:bg-[#F3ECEE] cursor-pointer" : ""}
                              >
                                <td className="px-3 py-2.5 text-[#766066]">{idx + 1}</td>
                                <td className="px-3 py-2.5">
                                  <p className="font-semibold text-[#2B1D21]">{lead.leadName}</p>
                                  <p className="font-mono text-[#9B4F64]">{lead.phoneE164}</p>
                                </td>
                                <td className="px-3 py-2.5">
                                  <span
                                    className={`rounded-full px-2.5 py-0.5 font-semibold ${
                                      lead.callStatus === "Connected"
                                        ? "bg-[#DCFCE7] text-[#15803D]"
                                        : "bg-[#F6ECEF] text-[#732F42]"
                                    }`}
                                  >
                                    {lead.callStatus}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 font-mono text-[#766066]">
                                  {lead.retryCount}/{drawerMaxRetries}
                                </td>
                                <td className="px-3 py-2.5 text-[#2B1D21]">
                                  {lead.callDetails ? (
                                    <div>
                                      <span className="font-semibold">
                                        {formatDuration(lead.callDetails.durationSeconds)}
                                      </span>
                                      <span className="ml-1 text-[#9B4F64]">
                                        ({formatINR(lead.callDetails.billedInr)})
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-[#766066]">
                                      {lead.attemptId ? "Ringing / Queued" : "Waiting"}
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  {canRedial && (
                                    <button
                                      type="button"
                                      disabled={drawerBusy !== null}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDispatchAction("retry", lead.id);
                                      }}
                                      className="inline-flex items-center gap-1 rounded-lg border border-[#EADDE1] bg-[#FAF7F8] px-2.5 py-1 font-semibold text-[#9B4F64] hover:bg-[#F7ECEF] disabled:opacity-40 cursor-pointer"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                      {drawerBusy === `lead_${lead.id}`
                                        ? "Dialing..."
                                        : lead.attemptId
                                        ? "Redial"
                                        : "Dial"}
                                    </button>
                                  )}
                                </td>
                              </tr>
                              {isExpanded && lead.callDetails && (
                                <tr key={`${lead.id}_detail`} className="bg-[#F3ECEE]">
                                  <td colSpan={6} className="px-4 py-3 space-y-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                      <span className="font-semibold text-[#2B1D21]">
                                        Summary: {lead.callDetails.summary || "Call completed."}
                                      </span>
                                      <span className="rounded-full bg-[#FAF7F8] px-2 py-0.5 font-semibold capitalize text-[#9B4F64] border border-[#EADDE1]">
                                        {lead.callDetails.disposition.replace("_", " ")}
                                      </span>
                                    </div>
                                    {lead.callDetails.recordingUrl && (
                                      <audio
                                        controls
                                        className="w-full h-8"
                                        src={lead.callDetails.recordingUrl}
                                      />
                                    )}
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
              </motion.div>
            </motion.div>
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}
