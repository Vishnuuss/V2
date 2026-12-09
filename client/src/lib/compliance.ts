/**
 * Indian Telephony Normalization, TRAI 2026 Calling Window Enforcement,
 * and Samvaad 60-Second Pulse Billing Helpers.
 */

export type PhoneFormatAction = "kept_91" | "added_91" | "invalid";

export function normalizeIndianPhoneDetailed(raw: string): {
  normalized: string | null;
  action: PhoneFormatAction;
} {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/[^\d+]/g, "");
  const hasPlus91 = digits.startsWith("+91");
  const clean = digits.replace(/^\+/, "");

  // 0091XXXXXXXXXX -> +91XXXXXXXXXX
  if (/^0091[6-9]\d{9}$/.test(clean)) {
    return { normalized: `+${clean.slice(2)}`, action: "added_91" };
  }
  // Already +91XXXXXXXXXX or 91XXXXXXXXXX (12 digits)
  if (/^91[6-9]\d{9}$/.test(clean)) {
    return {
      normalized: `+${clean}`,
      action: hasPlus91 ? "kept_91" : "added_91",
    };
  }
  // 10-digit Indian mobile number starting with 6-9
  if (/^[6-9]\d{9}$/.test(clean)) {
    return { normalized: `+91${clean}`, action: "added_91" };
  }
  // 0XXXXXXXXXX
  if (/^0[6-9]\d{9}$/.test(clean)) {
    return { normalized: `+91${clean.slice(1)}`, action: "added_91" };
  }
  // Allow other valid E.164 if >= 10 digits and <= 14 digits (excluding malformed 0091...)
  if (/^[1-9]\d{9,13}$/.test(clean)) {
    return { normalized: `+${clean}`, action: "kept_91" };
  }
  return { normalized: null, action: "invalid" };
}

export function normalizeIndianPhone(raw: string): string | null {
  return normalizeIndianPhoneDetailed(raw).normalized;
}

/**
 * Checks whether current IST (Asia/Kolkata) time falls inside TRAI permitted
 * commercial outreach window (default 09:00 - 19:00 IST).
 */
export function isWithinTraiWindowIST(
  startHHMM = "09:00",
  endHHMM = "19:00",
  now: Date = new Date()
): { allowed: boolean; currentTimeIst: string } {
  const istFormatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const currentTimeIst = istFormatter.format(now);
  const toMinutes = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  };

  const currentMins = toMinutes(currentTimeIst);
  const startMins = toMinutes(startHHMM);
  const endMins = toMinutes(endHHMM);

  return {
    allowed: currentMins >= startMins && currentMins <= endMins,
    currentTimeIst,
  };
}

/**
 * Sarvam Samvaad bills in 60-second pulses.
 * We mirror the exact 60-second pulse so agency gross margin is never eroded by rounding.
 */
export function calculatePulseBilling(
  durationSeconds: number,
  sellRatePerMinInr = 5.0,
  cogsPerMinInr = 3.9
) {
  const safeSeconds = Math.max(0, Math.floor(durationSeconds));
  const billedMinutes = safeSeconds > 0 ? Math.ceil(safeSeconds / 60) : 0;
  const billedInr = Number((billedMinutes * sellRatePerMinInr).toFixed(2));
  const cogsInr = Number((billedMinutes * cogsPerMinInr).toFixed(2));
  const grossMarginInr = Number((billedInr - cogsInr).toFixed(2));

  return {
    billedMinutes,
    billedInr,
    cogsInr,
    grossMarginInr,
  };
}

export function formatINR(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${secs.toString().padStart(2, "0")}s`;
}
