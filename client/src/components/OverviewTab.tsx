"use client";

import { motion } from "framer-motion";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  PhoneCall,
  TrendingUp,
  UserCheck,
  Wallet,
} from "lucide-react";
import { formatDuration, formatINR } from "@/lib/compliance";
import type {
  CallLogRecord,
  CampaignRecord,
  ClientWorkspace,
  VoiceAgent,
} from "@/types/aisorigin";

interface OverviewTabProps {
  client: ClientWorkspace;
  agents: VoiceAgent[];
  campaigns: CampaignRecord[];
  callLogs: CallLogRecord[];
  onQuickNavigate: (tab: "single" | "campaigns" | "logs") => void;
}

function buildLast7DaysActivity(callLogs: CallLogRecord[]) {
  const days: Array<{ key: string; label: string; outbound: number; inbound: number }> = [];
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
  const labelFmt = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
  });

  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    days.push({
      key: fmt.format(d),
      label: i === 0 ? "Today" : labelFmt.format(d),
      outbound: 0,
      inbound: 0,
    });
  }

  const byKey = new Map(days.map((d) => [d.key, d]));
  for (const call of callLogs) {
    const key = fmt.format(new Date(call.startedAt));
    const bucket = byKey.get(key);
    if (bucket) {
      if (call.direction === "inbound") bucket.inbound += 1;
      else bucket.outbound += 1;
    }
  }
  return days;
}

export function OverviewTab({
  client,
  agents,
  campaigns,
  callLogs,
  onQuickNavigate,
}: OverviewTabProps) {

  const totalCalls = callLogs.length;
  const completedCalls = callLogs.filter((c) => c.status === "completed");
  const noAnswerCount = callLogs.filter((c) => c.status === "no_answer").length;
  const connectRate =
    totalCalls > 0 ? Math.round((completedCalls.length / totalCalls) * 100) : 0;
  const totalPulseMins = callLogs.reduce((acc, c) => acc + c.billedMinutes, 0);
  const totalBilledInr = callLogs.reduce((acc, c) => acc + c.billedInr, 0);
  const interestedCount = callLogs.filter(
    (c) => c.disposition === "interested"
  ).length;
  const interestedPct =
    completedCalls.length > 0
      ? Math.round((interestedCount / completedCalls.length) * 100)
      : 0;
  const avgDuration =
    completedCalls.length > 0
      ? Math.round(
          completedCalls.reduce((acc, c) => acc + c.durationSeconds, 0) /
            completedCalls.length
        )
      : 0;
  const remainingMins = Math.floor(
    client.walletBalanceInr / Math.max(0.01, client.ratePerMinInr)
  );

  const weeklyActivity = buildLast7DaysActivity(callLogs);
  const maxWeekly = Math.max(
    ...weeklyActivity.map((d) => d.outbound + d.inbound),
    1
  );

  const dispositions = [
    {
      label: "Interested / Qualified",
      count: interestedCount,
      color: "bg-[#8B3D52]",
    },
    {
      label: "Callback Requested",
      count: callLogs.filter((c) => c.disposition === "callback").length,
      color: "bg-[#A8596E]",
    },
    {
      label: "No Answer / Unanswered",
      count: noAnswerCount,
      color: "bg-[#D8B9C2]",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Workspace Action Hero */}
      <div className="surface-card surface-card-interactive flex flex-col gap-4 rounded-2xl bg-atelier-grid p-6 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-[#24161A]">
            {client.name}
          </h2>
          <p className="mt-1 text-sm text-[#6E585E]">
            {agents.length} voice agent{agents.length === 1 ? "" : "s"} •{" "}
            {campaigns.length} campaign{campaigns.length === 1 ? "" : "s"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button
            onClick={() => onQuickNavigate("single")}
            className="btn-claret inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold cursor-pointer"
          >
            <PhoneCall className="h-4 w-4" />
            Launch Single Call
          </button>
          <button
            onClick={() => onQuickNavigate("campaigns")}
            className="btn-silk inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-[#732F42] cursor-pointer"
          >
            <TrendingUp className="h-4 w-4" />
            Upload CSV Campaign
          </button>
        </div>
      </div>

      {/* KPI Strip with Staggered Springs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          {
            title: "Total Calls Logged",
            val: String(totalCalls),
            sub: `${connectRate}% answered (${completedCalls.length}) • Avg ${formatDuration(avgDuration)}`,
            subColor: "text-[#15803D]",
            icon: PhoneCall,
            dark: false,
          },
          {
            title: "Pulse Minutes Billed",
            val: `${totalPulseMins} min`,
            sub: `Total billed: ${formatINR(totalBilledInr)}`,
            subColor: "text-[#6E585E]",
            icon: Clock,
            dark: false,
          },
          {
            title: "Wallet Balance",
            val: formatINR(client.walletBalanceInr),
            sub: `~${remainingMins.toLocaleString("en-IN")} mins left @ ₹${client.ratePerMinInr}/min`,
            subColor: "text-[#6E585E]",
            icon: Wallet,
            dark: false,
          },
          {
            title: "Qualified Leads",
            val: String(interestedCount),
            sub: `${interestedPct}% of answered • ${noAnswerCount} unanswered`,
            subColor: "text-[#F6ECEF]/90",
            icon: UserCheck,
            dark: true,
          },
        ].map((kpi, idx) => {
          const Icon = kpi.icon;
          return (
            <motion.div
              key={kpi.title}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                delay: idx * 0.05,
                type: "spring",
                stiffness: 320,
                damping: 26,
              }}
              className={`surface-card surface-card-interactive rounded-2xl p-5 ${
                kpi.dark ? "!bg-[#732F42] !border-[#732F42] text-[#FAF8F8]" : ""
              }`}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`text-[11px] font-bold uppercase tracking-wider ${
                    kpi.dark ? "text-[#F6ECEF]/85" : "text-[#6E585E]"
                  }`}
                >
                  {kpi.title}
                </span>
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                    kpi.dark ? "bg-white/15 text-[#FAF8F8]" : "bg-[#F6ECEF] text-[#8B3D52]"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <p
                className={`mt-3 text-3xl font-extrabold tracking-tight tabular-nums ${
                  kpi.dark ? "text-[#FAF8F8]" : "text-[#24161A]"
                }`}
              >
                {kpi.val}
              </p>
              <p className={`mt-1 text-xs font-medium ${kpi.subColor}`}>{kpi.sub}</p>
            </motion.div>
          );
        })}
      </div>

      {/* Live 7-Day Chart & Recent Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="surface-card surface-card-interactive rounded-2xl p-6 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold tracking-tight text-[#24161A]">
                7-Day Real Call Activity
              </h3>
              <p className="text-xs text-[#6E585E]">
                Live IST daily volume from your call logs
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs font-medium text-[#6E585E]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#8B3D52]" />
                Outbound
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#D8B9C2]" />
                Inbound
              </span>
            </div>
          </div>

          <div className="mt-6 flex h-52 items-end justify-between gap-3 border-b border-[#E5D6DA] pb-3">
            {weeklyActivity.map((d, idx) => {
              const totalDay = d.outbound + d.inbound;
              const outPct = totalDay > 0 ? Math.round((d.outbound / maxWeekly) * 100) : 0;
              const inPct = totalDay > 0 ? Math.round((d.inbound / maxWeekly) * 100) : 0;
              return (
                <div
                  key={d.key}
                  className="flex flex-1 flex-col items-center gap-2 h-full justify-end"
                >
                  <span className="text-[11px] font-bold tabular-nums text-[#8B3D52]">
                    {totalDay > 0 ? totalDay : ""}
                  </span>
                  <div className="flex w-full max-w-[44px] flex-col items-stretch justify-end gap-1 h-36">
                    {d.inbound > 0 && (
                      <motion.div
                        initial={{ scaleY: 0 }}
                        animate={{ scaleY: 1 }}
                        transition={{ delay: idx * 0.04, duration: 0.4 }}
                        style={{ height: `${Math.max(inPct, 10)}%`, transformOrigin: "bottom" }}
                        className="w-full rounded-t-md bg-[#D8B9C2]"
                        title={`Inbound: ${d.inbound}`}
                      />
                    )}
                    {d.outbound > 0 && (
                      <motion.div
                        initial={{ scaleY: 0 }}
                        animate={{ scaleY: 1 }}
                        transition={{ delay: idx * 0.04, duration: 0.45 }}
                        style={{ height: `${Math.max(outPct, 10)}%`, transformOrigin: "bottom" }}
                        className="w-full rounded-md bg-[#8B3D52]"
                        title={`Outbound: ${d.outbound}`}
                      />
                    )}
                    {totalDay === 0 && (
                      <div className="w-full h-1 rounded bg-[#EFE8EA]" />
                    )}
                  </div>
                  <span className="text-xs font-medium text-[#6E585E]">{d.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="surface-card surface-card-interactive rounded-2xl p-6">
          <h3 className="text-base font-bold tracking-tight text-[#24161A]">
            Telugu Lead Outcomes
          </h3>
          <p className="text-xs text-[#6E585E]">
            Real dispositions &amp; unanswered ratio
          </p>

          <div className="mt-5 space-y-4">
            {dispositions.map((item) => {
              const pct =
                totalCalls > 0 ? Math.round((item.count / totalCalls) * 100) : 0;
              return (
                <div key={item.label}>
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="text-[#24161A]">{item.label}</span>
                    <span className="tabular-nums text-[#8B3D52]">
                      {item.count} ({pct}%)
                    </span>
                  </div>
                  <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-[#EFE8EA]">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${pct > 0 ? Math.max(pct, 4) : 0}%` }}
                      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                      className={`h-full rounded-full ${item.color}`}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-6 border-t border-[#E5D6DA] pt-4">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#6E585E]">
                Latest Calls
              </span>
              <button
                onClick={() => onQuickNavigate("logs")}
                className="text-xs font-semibold text-[#8B3D52] hover:underline cursor-pointer"
              >
                View all →
              </button>
            </div>
            <div className="mt-3 space-y-2.5">
              {callLogs.slice(0, 3).map((call) => (
                <div
                  key={call.id}
                  className="flex items-center justify-between rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3 py-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {call.direction === "inbound" ? (
                      <ArrowDownLeft className="h-4 w-4 shrink-0 text-[#15803D]" />
                    ) : (
                      <ArrowUpRight className="h-4 w-4 shrink-0 text-[#8B3D52]" />
                    )}
                    <div className="truncate">
                      <p className="truncate text-xs font-semibold text-[#24161A]">
                        {call.leadName}
                      </p>
                      <p className="text-[11px] font-mono text-[#6E585E]">
                        {call.direction === "inbound" ? call.fromNumber : call.toNumber}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full border border-[#E5D6DA] bg-[#FAF8F8] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#8B3D52]">
                    {call.status === "no_answer"
                      ? "No Answer"
                      : `${call.billedMinutes}m • ${formatINR(call.billedInr)}`}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
