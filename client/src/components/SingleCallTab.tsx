"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  PhoneCall,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { formatDuration, formatINR, isWithinTraiWindowIST } from "@/lib/compliance";
import type { CallLogRecord, ClientWorkspace, VoiceAgent } from "@/types/aisorigin";
import { VoiceOrb3D } from "./VoiceOrb3D";

interface SingleCallTabProps {
  client: ClientWorkspace;
  agents: VoiceAgent[];
  recentSingleCalls: CallLogRecord[];
  onCallCreated: () => Promise<void>;
  prefillLead?: { phone: string; name: string } | null;
}

export function SingleCallTab({
  client,
  agents,
  recentSingleCalls,
  onCallCreated,
  prefillLead,
}: SingleCallTabProps) {
  const outboundAgents = agents.filter(
    (a) => a.direction === "outbound" || a.direction === "both"
  );
  const effectiveDefaultAgentId = outboundAgents[0]?.id || agents[0]?.id || "";
  const [agentId, setAgentId] = useState(effectiveDefaultAgentId);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [leadName, setLeadName] = useState("");
  const [projectContext, setProjectContext] = useState("Rooftop Solar Subsidy & Site Survey");
  const [bypassTrai, setBypassTrai] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!agents.length) {
      setAgentId("");
      return;
    }
    if (!agentId || !agents.some((a) => a.id === agentId)) {
      setAgentId(effectiveDefaultAgentId);
    }
  }, [agents, agentId, effectiveDefaultAgentId]);

  useEffect(() => {
    if (prefillLead) {
      setPhoneNumber(prefillLead.phone);
      setLeadName(prefillLead.name);
    }
  }, [prefillLead]);

  const selectedAgent =
    agents.find((a) => a.id === (agentId || effectiveDefaultAgentId)) || null;
  const lowBalanceBlocked = client.walletBalanceInr < client.ratePerMinInr;
  const agentDisconnected = Boolean(
    selectedAgent &&
      (!selectedAgent.isActive || selectedAgent.connectionStatus === "Not Connected")
  );
  const traiWindow = isWithinTraiWindowIST("09:00", "19:00");

  async function handleLaunchCall(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await fetch("/api/calls/single", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: client.id,
          agentId: agentId || outboundAgents[0]?.id || agents[0]?.id,
          phoneNumber,
          leadName: leadName.trim() || "Valued Customer",
          customContext: { topic: projectContext },
          bypassTraiWindow: bypassTrai,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not place call.");
      } else {
        setSuccessMsg(
          data.mode === "live"
            ? `Call queued & ringing! Reference: ${data.call?.sarvamAttemptId}`
            : `Test call completed! Billed ${data.call?.billedMinutes} pulse min (${formatINR(
                data.call?.billedInr || 0
              )}).`
        );
        setPhoneNumber("");
        setLeadName("");
        await onCallCreated();
      }
    } catch {
      setErrorMsg("Network error while triggering call.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left Dialer Studio */}
      <div className="surface-card rounded-2xl p-6 lg:col-span-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-[#24161A]">
              Single Outbound Call
            </h2>
            <p className="mt-1 text-xs text-[#6E585E]">
              Place an immediate 1-to-1 AI voice call.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold tabular-nums ${
              traiWindow.allowed
                ? "bg-[#DCFCE7] text-[#15803D]"
                : "bg-[#F6ECEF] text-[#8B3D52]"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            IST {traiWindow.currentTimeIst}
          </span>
        </div>

        <form onSubmit={handleLaunchCall} className="mt-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#24161A]">
              Select Voice Agent
            </label>
            <select
              value={agentId}
              onChange={(e) => setAgentId(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3.5 py-2.5 text-sm text-[#24161A] focus:border-[#8B3D52] focus:outline-none"
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.language}) — {a.didNumber} [{a.direction.toUpperCase()} • {a.connectionStatus}]
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-[#24161A]">
                Customer Phone (+91 or 10-digit) *
              </label>
              <input
                type="tel"
                required
                placeholder="+91 98480 12345"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[#E5D6DA] bg-[#FDFBFC] px-3.5 py-2.5 font-mono text-sm text-[#24161A] focus:border-[#8B3D52] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#24161A]">
                Customer Name (for Telugu greeting)
              </label>
              <input
                type="text"
                placeholder="e.g. Venkat Rao"
                value={leadName}
                onChange={(e) => setLeadName(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[#E5D6DA] bg-[#FDFBFC] px-3.5 py-2.5 text-sm text-[#24161A] focus:border-[#8B3D52] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#24161A]">
              Dynamic Call Variable / Topic
            </label>
            <input
              type="text"
              value={projectContext}
              onChange={(e) => setProjectContext(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#E5D6DA] bg-[#FDFBFC] px-3.5 py-2.5 text-sm text-[#24161A] focus:border-[#8B3D52] focus:outline-none"
            />
          </div>

          <label className="flex items-center gap-2.5 rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3.5 py-2.5 text-xs text-[#6E585E] cursor-pointer">
            <input
              type="checkbox"
              checked={bypassTrai}
              onChange={(e) => setBypassTrai(e.target.checked)}
              className="h-4 w-4 accent-[#8B3D52]"
            />
            <span>
              Allow consented test call outside TRAI 09:00–19:00 IST window
            </span>
          </label>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] p-3 text-xs font-medium text-[#991B1B]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {!errorMsg && (lowBalanceBlocked || agentDisconnected) && (
            <div className="flex items-start gap-2 rounded-xl border border-[#FCD34D] bg-[#FEF3C7] p-3 text-xs font-medium text-[#92400E]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {lowBalanceBlocked
                  ? `Insufficient wallet balance (${formatINR(client.walletBalanceInr)}). At least 1 pulse (${formatINR(client.ratePerMinInr)}/min) is required in Wallet & Billing.`
                  : `Selected agent "${selectedAgent?.name}" is Not Connected. Activate it in Voice Agents tab before dialing.`}
              </span>
            </div>
          )}

          {successMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-[#86EFAC] bg-[#DCFCE7] p-3 text-xs font-medium text-[#15803D]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs tabular-nums text-[#6E585E]">
              Wallet: <strong className="text-[#8B3D52]">{formatINR(client.walletBalanceInr)}</strong> • Rate:{" "}
              <strong>{formatINR(client.ratePerMinInr)}/min</strong>
            </span>
            <button
              type="submit"
              disabled={submitting}
              className="btn-claret inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              <PhoneCall className="h-4 w-4" />
              {submitting ? "Dialing..." : "Trigger AI Call Now"}
            </button>
          </div>
        </form>
      </div>

      {/* Right Column: Three.js 3D Voice Core + Live Feed */}
      <div className="space-y-6 lg:col-span-5">
        <div className="surface-card rounded-2xl bg-atelier-grid p-5 flex flex-col items-center">
          <VoiceOrb3D
            active={submitting}
            size={180}
            label={submitting ? "Connecting +91 Line..." : "Voice Engine Ready"}
          />
        </div>

        <div className="surface-card rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#8B3D52]" />
              <h3 className="text-sm font-bold text-[#24161A]">
                Recent Single Calls
              </h3>
            </div>
          </div>

          <div className="mt-3.5 space-y-2.5">
            {recentSingleCalls.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#E5D6DA] p-5 text-center text-xs text-[#6E585E]">
                No single outbound calls yet.
              </div>
            ) : (
              recentSingleCalls.slice(0, 4).map((call) => (
                <div
                  key={call.id}
                  className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#24161A]">
                      {call.leadName}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${
                        call.status === "completed"
                          ? "bg-[#DCFCE7] text-[#15803D]"
                          : call.status === "no_answer"
                          ? "bg-[#E5D6DA] text-[#6E585E]"
                          : "bg-[#F6ECEF] text-[#8B3D52]"
                      }`}
                    >
                      {call.status.replace("_", " ")}
                    </span>
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-[#6E585E]">
                    {call.toNumber}
                  </p>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] tabular-nums text-[#6E585E]">
                    <span>{formatDuration(call.durationSeconds)}</span>
                    <span className="font-semibold text-[#8B3D52]">
                      {call.billedMinutes}m • {formatINR(call.billedInr)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
