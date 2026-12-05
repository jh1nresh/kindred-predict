/**
 * Safe institutional numeric, currency, micro-price, and time formatters.
 * Every formatter guards NaN, Infinity, -0, sub-rounding negative values, and extreme magnitudes.
 */

const SUBSCRIPT_DIGITS = ["₀", "₁", "₂", "₃", "₄", "₅", "₆", "₇", "₈", "₉"] as const;

function toSubscript(n: number): string {
  return String(Math.max(0, Math.floor(n)))
    .split("")
    .map((ch) => SUBSCRIPT_DIGITS[Number(ch)] ?? ch)
    .join("");
}

function clampDecimals(decimals: number, fallback: number): number {
  if (!Number.isFinite(decimals)) return fallback;
  return Math.min(6, Math.max(0, Math.floor(decimals)));
}

export function safeNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value === 0 ? 0 : value;
  return fallback;
}

export function safeProb(prob: unknown, fallback = 0.5): number {
  const n = safeNumber(prob, fallback);
  return Math.min(0.999, Math.max(0.001, n));
}

export function formatCompactUsd(amount: number): string {
  const n = safeNumber(amount, 0);
  const abs = Math.abs(n);
  if (abs < 0.5) return "$0";
  const sign = n < 0 ? "-" : "";
  if (abs >= 999_995_000_000) {
    return `${sign}$${(abs / 1_000_000_000_000).toFixed(2)}T`;
  }
  if (abs >= 999_995_000) {
    return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 999_950) {
    return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 1_000) {
    return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  }
  return `${sign}$${Math.round(abs).toLocaleString("en-US")}`;
}

export function formatWholeUsd(amount: number): string {
  const n = safeNumber(amount, 0);
  const abs = Math.abs(n);
  if (abs < 0.5) return "$0";
  if (abs >= 10_000_000) {
    return formatCompactUsd(n);
  }
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.round(abs).toLocaleString("en-US")}`;
}

export function formatSignedUsd(value: number): string {
  const n = safeNumber(value, 0);
  const abs = Math.abs(n);
  if (abs < 0.005) return "$0.00";
  const sign = n > 0 ? "+" : "-";
  if (abs >= 1_000_000) {
    return `${sign}${formatCompactUsd(abs)}`;
  }
  return `${sign}$${abs.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatUsdPrecise(amount: number): string {
  const n = safeNumber(amount, 0);
  const abs = Math.abs(n);
  if (abs < 0.005) return "$0.00";
  const sign = n < 0 ? "-" : "";
  if (abs >= 1_000_000) {
    return `${sign}${formatCompactUsd(abs)}`;
  }
  return `${sign}$${abs.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatCtaAmount(amount: number): string {
  const n = safeNumber(amount, 0);
  if (n <= 0) return "$0";
  if (n >= 1_000_000) return formatCompactUsd(n);
  if (Math.abs(n - Math.round(n)) < 0.005) {
    return `$${Math.round(n).toLocaleString("en-US")}`;
  }
  return `$${n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatShares(shares: number, decimals = 2): string {
  const safeDec = clampDecimals(decimals, 2);
  const n = safeNumber(shares, 0);
  const zeroCutoff = 0.5 * 10 ** -safeDec;
  const normalized = Math.abs(n) < zeroCutoff ? 0 : n;
  if (Math.abs(normalized) >= 1_000_000_000) {
    return `${(normalized / 1_000_000_000).toFixed(2)}B`;
  }
  if (Math.abs(normalized) >= 1_000_000) {
    return `${(normalized / 1_000_000).toFixed(2)}M`;
  }
  return normalized.toLocaleString("en-US", {
    minimumFractionDigits: safeDec,
    maximumFractionDigits: safeDec,
  });
}

export function formatSignedPct(val: number, decimals = 1): string {
  const safeDec = clampDecimals(decimals, 1);
  const n = safeNumber(val, 0);
  const zeroCutoff = 0.5 * 10 ** -safeDec;
  const normalized = Math.abs(n) < zeroCutoff ? 0 : n;
  const sign = normalized >= 0 ? "+" : "";
  if (Math.abs(normalized) >= 10_000) {
    return `${sign}${(normalized / 1000).toFixed(1)}k%`;
  }
  return `${sign}${normalized.toFixed(safeDec)}%`;
}

export function formatProbCents(prob: number): string {
  const n = safeNumber(prob, 0.5);
  const clamped = Math.min(1, Math.max(0, n));
  return `${(clamped * 100).toFixed(1)}¢`;
}

export function formatSignedCentsDelta(deltaCents: number): string {
  const n = safeNumber(deltaCents, 0);
  const normalized = Math.abs(n) < 0.05 ? 0 : n;
  const sign = normalized > 0 ? "+" : normalized < 0 ? "-" : "";
  return `${sign}${Math.abs(normalized).toFixed(1)}¢`;
}

/**
 * Formats token spot prices cleanly across 12+ orders of magnitude,
 * including Solana micro-cap tokens like $0.0000000123 -> $0.0₇123.
 */
export function formatTokenPrice(price: number): string {
  const n = safeNumber(price, 0);
  if (n <= 0) return "$0.00";
  if (n >= 1000) {
    return `$${n.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  if (n >= 0.0001) return `$${n.toFixed(6)}`;

  // Sub-0.0001 micro-price: count leading zeros after decimal point
  const exp = n.toExponential(3); // e.g. "1.230e-8"
  const [mantissaPart, expPart] = exp.split("e-");
  const exponent = Number.parseInt(expPart ?? "0", 10);
  if (!Number.isFinite(exponent) || exponent <= 1) {
    return `$${n.toFixed(6)}`;
  }
  const leadingZeros = exponent - 1;
  const digits = (mantissaPart ?? "0").replace(".", "").replace(/0+$/, "") || "0";
  const sig = digits.slice(0, 4);
  return `$0.0${toSubscript(leadingZeros)}${sig}`;
}

export function formatExactTokenPrice(price: number): string {
  const n = safeNumber(price, 0);
  if (n <= 0) return "$0.00";
  if (n >= 1) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 4 })}`;
  if (n < 1e-12) return `$${n.toExponential(4)}`;
  return `$${n.toFixed(12).replace(/0+$/, "").replace(/\.$/, "")}`;
}

export function formatCountdown(seconds: number, includeSecondsWithHours = false): string {
  const s = Math.max(0, Math.floor(safeNumber(seconds, 0)));
  const days = Math.floor(s / 86400);
  const hrs = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;

  if (days > 0) {
    return `${days}d ${String(hrs).padStart(2, "0")}h`;
  }
  if (hrs > 0) {
    return includeSecondsWithHours
      ? `${hrs}h ${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`
      : `${hrs}h ${String(mins).padStart(2, "0")}m`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatCountLabel(
  count: number,
  singular: string,
  plural: string
): string {
  const n = Math.max(0, Math.floor(safeNumber(count, 0)));
  return `${n.toLocaleString("en-US")} ${n === 1 ? singular : plural}`;
}
