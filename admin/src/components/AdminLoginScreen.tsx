"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Lock, ShieldCheck } from "lucide-react";

interface AdminLoginScreenProps {
  onSuccess: (admin: { id: string; email: string; name: string }) => void;
}

export function AdminLoginScreen({ onSuccess }: AdminLoginScreenProps) {
  const [email, setEmail] = useState("angelmist2415@gmail.com");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Sign in failed.");
      } else if (data.admin) {
        onSuccess(data.admin);
      }
    } catch {
      setError("Network error connecting to Owner Admin API.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F4EFF0] px-4 py-10 bg-atelier-grid">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-md space-y-5"
      >
        <div className="text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#732F42] text-xl font-extrabold text-[#FAF8F8] shadow-md">
            A
          </div>
          <h1 className="mt-4 text-xl font-extrabold tracking-tight text-[#24161A]">
            AISORIGIN Owner Console
          </h1>
          <p className="mt-1 text-xs text-[#6E585E]">
            Private Owner Administration • Port :3001
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="surface-card rounded-2xl p-6 sm:p-7 space-y-4"
        >
          <div className="flex items-center gap-2 rounded-xl border border-[#E5D6DA] bg-[#F6ECEF] px-3.5 py-2.5 text-xs font-semibold text-[#732F42]">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>Authenticated owner access</span>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#24161A]">
              Owner Email
            </label>
            <input
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3.5 py-2.5 text-sm focus:border-[#8B3D52] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#24161A]">
              Owner Password
            </label>
            <input
              type="password"
              required
              autoComplete="current-password"
              placeholder="Enter owner password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] px-3.5 py-2.5 text-sm focus:border-[#8B3D52] focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-xl bg-[#FEE2E2] px-3.5 py-2.5 text-xs font-semibold text-[#991B1B]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="btn-claret flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold cursor-pointer disabled:opacity-50"
          >
            <Lock className="h-4 w-4" />
            {busy ? "Signing In..." : "Sign In"}
          </button>
        </form>
      </motion.div>
    </div>
  );
}
