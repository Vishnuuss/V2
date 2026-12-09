"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDownCircle,
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  CreditCard,
  Plus,
  Wallet,
  X,
} from "lucide-react";
import { formatINR } from "@/lib/compliance";
import type {
  ClientWorkspace,
  PaymentRecord,
  PaymentRequestRecord,
  WalletTransaction,
} from "@/types/aisorigin";

interface BillingTabProps {
  client: ClientWorkspace;
  transactions: WalletTransaction[];
  payments: PaymentRecord[];
  paymentRequests: PaymentRequestRecord[];
  onSubmitted: () => Promise<void>;
}

const SUGGESTED_AMOUNTS = [500, 1000, 2000];

export function BillingTab({
  client,
  transactions,
  payments,
  paymentRequests,
  onSubmitted,
}: BillingTabProps) {
  const [creditsInput, setCreditsInput] = useState<string>("500");
  const [modalOpen, setModalOpen] = useState(false);
  const [step, setStep] = useState<"qr" | "utr" | "done">("qr");
  const [utrNumber, setUtrNumber] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedSummary, setSubmittedSummary] = useState<{
    utr: string;
    credits: number;
  } | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const creditsAmount = Math.max(0, Number(creditsInput) || 0);
  const gstAmount = Number((creditsAmount * 0.18).toFixed(2));
  const totalPayable = Number((creditsAmount + gstAmount).toFixed(2));

  function openPaymentModal(presetAmount?: number) {
    if (presetAmount !== undefined) {
      setCreditsInput(String(presetAmount));
    }
    setStep("qr");
    setUtrNumber("");
    setErrorMsg(null);
    setSubmittedSummary(null);
    setModalOpen(true);
  }

  async function handleSubmitUtr(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    if (creditsAmount <= 0) {
      setErrorMsg("Enter a valid credit amount.");
      return;
    }
    if (utrNumber.trim().length < 4) {
      setErrorMsg("Enter a valid UTR / UPI Transaction ID.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/billing/submit-utr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: client.id,
          creditsRequestedInr: creditsAmount,
          upiTransactionId: utrNumber.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed to submit UTR.");
      } else {
        setSubmittedSummary({ utr: utrNumber.trim(), credits: creditsAmount });
        setStep("done");
        await onSubmitted();
      }
    } catch {
      setErrorMsg("Network error submitting payment details.");
    } finally {
      setSubmitting(false);
    }
  }

  const paymentPopup =
    mounted && modalOpen
      ? createPortal(
          <AnimatePresence>
            <div
              className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
              onClick={() => setModalOpen(false)}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96 }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md overflow-hidden rounded-2xl border border-[#E5D6DA] bg-[#FAF8F8] shadow-2xl"
              >
                <div className="flex items-center justify-between border-b border-[#E5D6DA] bg-[#732F42] px-5 py-4 text-[#FAF8F8]">
                  <div>
                    <h3 className="text-sm font-bold">Add Wallet Credits</h3>
                    <p className="text-[11px] text-[#F6ECEF]/80">{client.name}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="rounded-lg p-1 hover:bg-white/15 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="p-6 space-y-5">
                  {step === "qr" && (
                    <>
                      <div className="flex flex-col items-center">
                        <div className="rounded-2xl border border-[#E5D6DA] bg-white p-3 shadow-xs">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src="/upi-qr.png"
                            alt="PhonePe UPI QR Code"
                            className="h-52 w-52 object-contain"
                          />
                        </div>
                        <p className="mt-2.5 text-xs font-medium text-[#6E585E]">
                          Scan with PhonePe, GPay, or Paytm
                        </p>
                      </div>

                      {/* Credits Input + Auto 18% GST Directly Below QR */}
                      <div className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-4 space-y-3">
                        <div>
                          <label className="block text-xs font-semibold text-[#24161A]">
                            Credits Amount (₹)
                          </label>
                          <input
                            type="number"
                            min={1}
                            step="1"
                            value={creditsInput}
                            onChange={(e) => setCreditsInput(e.target.value)}
                            placeholder="100"
                            className="mt-1.5 w-full rounded-xl border border-[#E5D6DA] bg-white px-3.5 py-2 font-mono text-sm font-bold text-[#24161A] focus:border-[#8B3D52] focus:outline-none"
                          />
                        </div>

                        <div className="flex items-center justify-between border-t border-[#E5D6DA] pt-2.5 text-xs">
                          <span className="text-[#6E585E]">18% GST</span>
                          <span className="font-mono font-semibold text-[#24161A]">
                            {formatINR(gstAmount)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-bold text-[#24161A]">Total to Pay</span>
                          <span className="font-mono text-base font-extrabold text-[#732F42]">
                            {formatINR(totalPayable)}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={creditsAmount <= 0}
                        onClick={() => setStep("utr")}
                        className="btn-claret w-full rounded-xl px-4 py-3 text-sm font-bold cursor-pointer disabled:opacity-50"
                      >
                        Payment Done
                      </button>
                    </>
                  )}

                  {step === "utr" && (
                    <form onSubmit={handleSubmitUtr} className="space-y-4">
                      <div className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-3.5 text-xs flex justify-between items-center">
                        <span className="text-[#6E585E]">Credits Requested</span>
                        <span className="font-mono text-sm font-extrabold text-[#732F42]">
                          {formatINR(creditsAmount)} (Paid {formatINR(totalPayable)})
                        </span>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#24161A]">
                          Enter UTR / UPI Transaction ID *
                        </label>
                        <input
                          type="text"
                          required
                          autoFocus
                          placeholder="e.g. 433910294812"
                          value={utrNumber}
                          onChange={(e) => setUtrNumber(e.target.value)}
                          className="mt-1.5 w-full rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3.5 py-2.5 font-mono text-sm focus:border-[#8B3D52] focus:outline-none"
                        />
                      </div>

                      {errorMsg && (
                        <p className="rounded-xl bg-[#FEE2E2] px-3 py-2 text-xs font-semibold text-[#991B1B]">
                          {errorMsg}
                        </p>
                      )}

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setStep("qr")}
                          className="btn-silk rounded-xl px-4 py-2.5 text-xs font-semibold cursor-pointer"
                        >
                          Back to QR
                        </button>
                        <button
                          type="submit"
                          disabled={submitting}
                          className="btn-claret flex-1 rounded-xl px-4 py-2.5 text-sm font-bold cursor-pointer disabled:opacity-50"
                        >
                          {submitting ? "Submitting..." : "Submit UTR"}
                        </button>
                      </div>
                    </form>
                  )}

                  {step === "done" && submittedSummary && (
                    <div className="py-3 text-center space-y-4">
                      <CheckCircle2 className="mx-auto h-11 w-11 text-[#15803D]" />
                      <div>
                        <h4 className="text-base font-extrabold text-[#24161A]">
                          Payment Submitted for Verification
                        </h4>
                        <p className="mt-1.5 text-xs leading-relaxed text-[#6E585E]">
                          Thank you. Your UTR{" "}
                          <code className="font-mono font-bold text-[#732F42]">
                            {submittedSummary.utr}
                          </code>{" "}
                          has been received. Our admin team will verify your payment and add{" "}
                          <strong>{formatINR(submittedSummary.credits)}</strong> credits to your wallet shortly.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setModalOpen(false)}
                        className="btn-claret w-full rounded-xl px-4 py-2.5 text-xs font-bold cursor-pointer"
                      >
                        Done
                      </button>
                    </div>
                  )}
                </div>
              </motion.div>
            </div>
          </AnimatePresence>,
          document.body
        )
      : null;

  return (
    <div className="space-y-6">
      {paymentPopup}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Wallet Balance Card */}
        <div className="surface-card rounded-2xl !bg-[#732F42] !border-[#732F42] p-6 text-[#FAF8F8] lg:col-span-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#F7ECEF]">
                <Wallet className="h-4 w-4" />
                Wallet Balance
              </span>
              <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold tabular-nums">
                {formatINR(client.ratePerMinInr)}/min
              </span>
            </div>

            <p className="mt-5 text-4xl font-extrabold tracking-tight tabular-nums">
              {formatINR(client.walletBalanceInr)}
            </p>
            <p className="mt-1.5 text-xs text-[#F7ECEF]/80">
              Available calling credits • 60-second pulse
            </p>
          </div>
        </div>

        {/* Simple Suggested Amounts + Type Bar -> Opens QR Popup */}
        <div className="surface-card rounded-2xl p-6 lg:col-span-7 space-y-4">
          <div>
            <h3 className="text-base font-bold text-[#24161A]">Add Credits</h3>
            <p className="mt-0.5 text-xs text-[#6E585E]">
              Choose a quick amount or enter custom credits to pay via UPI.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {SUGGESTED_AMOUNTS.map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() => openPaymentModal(amt)}
                className={`rounded-xl border px-4 py-2 text-xs font-bold transition cursor-pointer ${
                  creditsAmount === amt
                    ? "border-[#732F42] bg-[#732F42] text-[#FAF8F8]"
                    : "border-[#E5D6DA] bg-[#F4EFF0] text-[#24161A] hover:border-[#8B3D52]"
                }`}
              >
                + ₹{amt.toLocaleString("en-IN")}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="block text-xs font-semibold text-[#24161A]">
                Custom Credits (₹)
              </label>
              <input
                type="number"
                min={1}
                step="1"
                placeholder="Type amount (e.g. 100)"
                value={creditsInput}
                onChange={(e) => setCreditsInput(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3.5 py-2.5 font-mono text-sm font-bold text-[#24161A] focus:border-[#8B3D52] focus:outline-none"
              />
            </div>

            <button
              type="button"
              disabled={creditsAmount <= 0}
              onClick={() => openPaymentModal()}
              className="btn-claret inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold cursor-pointer disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Pay {formatINR(totalPayable)}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-4 py-2.5 text-xs">
            <span className="text-[#6E585E]">
              Credits: <strong className="text-[#24161A]">{formatINR(creditsAmount)}</strong> + 18% GST:{" "}
              <strong className="text-[#24161A]">{formatINR(gstAmount)}</strong>
            </span>
            <span className="font-mono font-bold text-[#732F42]">
              Payable: {formatINR(totalPayable)}
            </span>
          </div>
        </div>
      </div>

      {/* Pending / Recent UTR Submissions */}
      {paymentRequests.length > 0 && (
        <div className="surface-card rounded-2xl p-6">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-[#8B3D52]" />
            <h3 className="text-base font-bold text-[#24161A]">Recent Payment Submissions</h3>
          </div>
          <div className="mt-4 divide-y divide-[#F4EBEE]">
            {paymentRequests.map((req) => (
              <div key={req.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                <div>
                  <p className="font-mono font-bold text-[#24161A]">
                    UTR: {req.upiTransactionId}
                  </p>
                  <p className="text-[#6E585E]">
                    {new Date(req.createdAt).toLocaleString("en-IN")} • Paid {formatINR(req.totalPaidInr)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono font-bold text-[#24161A]">
                    {formatINR(req.creditsRequestedInr)}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-bold capitalize ${
                      req.status === "approved"
                        ? "bg-[#DCFCE7] text-[#15803D]"
                        : req.status === "rejected"
                        ? "bg-[#FEE2E2] text-[#991B1B]"
                        : "bg-[#F6ECEF] text-[#732F42]"
                    }`}
                  >
                    {req.status === "pending" ? "Pending Admin Verification" : req.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Wallet Ledger */}
      <div className="surface-card rounded-2xl p-6">
        <div className="flex items-center gap-2">
          <CreditCard className="h-4 w-4 text-[#8B3D52]" />
          <h3 className="text-base font-bold text-[#24161A]">Wallet Ledger</h3>
        </div>
        <div className="mt-4 divide-y divide-[#F4EBEE]">
          {transactions.length === 0 && payments.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#6E585E]">
              No wallet transactions yet.
            </p>
          ) : (
            transactions.map((tx) => {
              const isCredit = tx.amountInr > 0;
              return (
                <div key={tx.id} className="flex items-center justify-between py-3.5">
                  <div className="flex items-center gap-3">
                    {isCredit ? (
                      <ArrowUpCircle className="h-5 w-5 text-[#15803D]" />
                    ) : (
                      <ArrowDownCircle className="h-5 w-5 text-[#8B3D52]" />
                    )}
                    <div>
                      <p className="text-sm font-semibold text-[#24161A]">
                        {tx.description}
                      </p>
                      <p className="font-mono text-xs text-[#6E585E]">
                        {tx.referenceId || tx.id} •{" "}
                        {new Date(tx.createdAt).toLocaleString("en-IN")}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`font-mono text-sm font-bold tabular-nums ${
                      isCredit ? "text-[#15803D]" : "text-[#8B3D52]"
                    }`}
                  >
                    {isCredit ? "+" : ""}
                    {formatINR(tx.amountInr)}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
