export function formatINR(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
}

/**
 * Fixed 18% GST credit formula:
 * base = ROUND(amount / 1.18, 2)
 * gst = amount - base
 */
export function calculateGstBreakdown(amountReceivedInr: number): {
  amountReceived: number;
  baseCredits: number;
  gstAmount: number;
} {
  const gross = Number(Number(amountReceivedInr || 0).toFixed(2));
  const base = Number((gross / 1.18).toFixed(2));
  const gst = Number((gross - base).toFixed(2));
  return {
    amountReceived: gross,
    baseCredits: base,
    gstAmount: gst,
  };
}
