import type { KindredMarket } from "@/data/markets";
import { formatUsdPrecise, safeNumber, safeProb } from "@/lib/format";

export interface FreePredictionCall {
  id: string;
  marketId: string;
  question: string;
  side: "YES" | "NO";
  entryProb: number; // 0.01..0.99 YES probability at time of call
  createdAtMs: number;
  expiresAtMs: number;
  status: "open" | "won" | "lost";
  resolvedAtMs?: number;
  finalYesProb?: number;
}

export interface StreakStats {
  openCount: number;
  wonCount: number;
  lostCount: number;
  settledCount: number;
  currentStreak: number;
  bestStreak: number;
  hitRatePct: number | null;
}

export interface WinPayoffSummary {
  stakeUsdc: number;
  payoutUsdc: number;
  profitUsdc: number;
  roiPct: number;
  multiplier: number;
}

export interface ShareSlipInput {
  marketId: string;
  question: string;
  side: "YES" | "NO";
  entrySideProb: number; // 0.01..0.99 price of chosen side
  stakeUsdc?: number;
  payoutUsdc?: number;
  isFreeCall?: boolean;
  currentStreak?: number;
  origin?: string;
}

export const FREE_CALLS_STORAGE_KEY = "kindred_free_calls_v1";

/**
 * Pure payoff calculator for binary $1-settlement shares.
 * Never returns NaN, Infinity, or negative profit.
 */
export function computeWinPayoff(
  stakeUsdc: number,
  sharesOut: number
): WinPayoffSummary {
  const safeStake = Math.max(0, safeNumber(stakeUsdc, 0));
  const safePayout = Math.max(0, safeNumber(sharesOut, 0));
  const profitUsdc = Math.max(0, safePayout - safeStake);
  const multiplier = safeStake > 0 ? safePayout / safeStake : 1;
  const roiPct = safeStake > 0 ? (profitUsdc / safeStake) * 100 : 0;

  return {
    stakeUsdc: safeStake,
    payoutUsdc: safePayout,
    profitUsdc,
    roiPct: Number.isFinite(roiPct) ? Math.min(99999, roiPct) : 0,
    multiplier: Number.isFinite(multiplier) ? Math.min(999, multiplier) : 1,
  };
}

/**
 * Computes honest, deterministic streak and hit-rate metrics from a user's
 * recorded Free Prediction Calls. Zero synthetic defaults.
 */
export function computeStreakStats(calls: FreePredictionCall[]): StreakStats {
  let openCount = 0;
  let wonCount = 0;
  let lostCount = 0;
  let bestStreak = 0;
  let running = 0;
  let prevTs = Number.NEGATIVE_INFINITY;
  let needsSort = false;

  for (let i = 0; i < calls.length; i += 1) {
    const call = calls[i];
    if (call.status === "open") {
      openCount += 1;
      continue;
    }
    if (call.status !== "won" && call.status !== "lost") {
      continue;
    }

    const ts = safeNumber(call.resolvedAtMs, safeNumber(call.createdAtMs, 0));
    if (ts < prevTs) {
      needsSort = true;
    } else {
      prevTs = ts;
    }

    if (call.status === "won") {
      wonCount += 1;
      if (!needsSort) {
        running += 1;
        if (running > bestStreak) bestStreak = running;
      }
    } else {
      lostCount += 1;
      if (!needsSort) {
        running = 0;
      }
    }
  }

  if (needsSort) {
    const settled: { won: boolean; ts: number }[] = [];
    for (let i = 0; i < calls.length; i += 1) {
      const call = calls[i];
      if (call.status === "won" || call.status === "lost") {
        settled.push({
          won: call.status === "won",
          ts: safeNumber(call.resolvedAtMs, safeNumber(call.createdAtMs, 0)),
        });
      }
    }
    settled.sort((a, b) => a.ts - b.ts);
    bestStreak = 0;
    running = 0;
    for (let i = 0; i < settled.length; i += 1) {
      if (settled[i].won) {
        running += 1;
        if (running > bestStreak) bestStreak = running;
      } else {
        running = 0;
      }
    }
  }

  const currentStreak = running;
  const settledCount = wonCount + lostCount;
  const hitRatePct =
    settledCount > 0 ? Math.round((wonCount / settledCount) * 100) : null;

  return {
    openCount,
    wonCount,
    lostCount,
    settledCount,
    currentStreak,
    bestStreak,
    hitRatePct,
  };
}

/**
 * Deterministically resolves open Free Calls whose settlement window has elapsed
 * (or whose market reached terminal settlement probability >= 98% / <= 2%).
 * Returns the original array reference when no call changes state.
 */
export function reconcileFreeCalls(
  calls: FreePredictionCall[],
  marketsById: Map<string, KindredMarket>,
  nowMs: number
): FreePredictionCall[] {
  if (calls.length === 0 || !Number.isFinite(nowMs)) return calls;

  let changed = false;
  const next = calls.map((call) => {
    if (call.status !== "open") return call;

    const market = marketsById.get(call.marketId);
    const liveYes = market
      ? safeProb(market.yesProb, call.entryProb)
      : call.entryProb;

    const expired = nowMs >= call.expiresAtMs;
    const terminalYes = Boolean(market && liveYes >= 0.985);
    const terminalNo = Boolean(market && liveYes <= 0.015);

    if (!expired && !terminalYes && !terminalNo) {
      return call;
    }

    let yesWon: boolean;
    if (terminalYes) {
      yesWon = true;
    } else if (terminalNo) {
      yesWon = false;
    } else if (
      market &&
      !market.isOnchain &&
      market.liveFeed.kind === "tokens" &&
      market.liveFeed.assetA.symbol !== "YES"
    ) {
      // Token-vs-token sprint (e.g. SOL vs ETH): compare return spread directly
      yesWon =
        safeNumber(market.liveFeed.assetA.changePct, 0) >=
        safeNumber(market.liveFeed.assetB.changePct, 0);
    } else {
      // On-chain binary $PREDICT pools and sports/esports/poker settle on live YES probability
      yesWon = liveYes >= 0.5;
    }

    const won = call.side === "YES" ? yesWon : !yesWon;
    changed = true;
    return {
      ...call,
      status: won ? ("won" as const) : ("lost" as const),
      resolvedAtMs: nowMs,
      finalYesProb: liveYes,
    };
  });

  return changed ? next : calls;
}

/**
 * Builds a shareable deep link that lands straight on the chosen market, side, and stake.
 */
export function buildPredictionShareUrl(params: {
  marketId: string;
  side: "YES" | "NO";
  stakeUsdc?: number;
  origin?: string;
}): string {
  let base = "https://kindred.jeezlabs.io";
  if (typeof params.origin === "string" && params.origin.trim() !== "") {
    try {
      const parsed = new URL(params.origin.trim());
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        base = parsed.origin;
      }
    } catch {
      // Keep canonical fallback origin on malformed URLs
    }
  }
  const qs = new URLSearchParams({
    market: params.marketId,
    side: params.side,
  });
  if (
    params.stakeUsdc !== undefined &&
    Number.isFinite(params.stakeUsdc) &&
    params.stakeUsdc > 0
  ) {
    qs.set("stake", String(Math.round(params.stakeUsdc * 100) / 100));
  }
  return `${base}/?${qs.toString()}`;
}

/**
 * Generates crisp, human share copy for X / clipboard with zero fabricated metrics.
 */
export function buildShareSlipCopy(input: ShareSlipInput): {
  text: string;
  url: string;
  xIntentUrl: string;
} {
  const sideProb = Math.min(0.99, Math.max(0.01, safeProb(input.entrySideProb, 0.5)));
  const cents = (sideProb * 100).toFixed(1);
  const mult = Math.min(99, 1 / sideProb).toFixed(2);
  const sideLabel = input.side === "YES" ? "Yes" : "No";
  const url = buildPredictionShareUrl({
    marketId: input.marketId,
    side: input.side,
    stakeUsdc: input.isFreeCall ? undefined : input.stakeUsdc,
    origin: input.origin,
  });

  const cleanQ = input.question.trim();
  const streakNote =
    input.currentStreak && input.currentStreak >= 2
      ? ` (${input.currentStreak}-call streak)`
      : "";

  let headline: string;
  if (
    !input.isFreeCall &&
    input.stakeUsdc &&
    input.stakeUsdc > 0 &&
    input.payoutUsdc &&
    input.payoutUsdc > 0
  ) {
    headline = `Called ${sideLabel} on "${cleanQ}" at ${cents}¢ (${mult}×) on Kindred — ${formatUsdPrecise(input.stakeUsdc)} to win ${formatUsdPrecise(input.payoutUsdc)}.`;
  } else {
    headline = `Locked ${sideLabel} on "${cleanQ}" at ${cents}¢ (${mult}×) on Kindred${streakNote}.`;
  }

  const text = `${headline}\n\n${url}`;
  const xIntentUrl = `https://x.com/intent/tweet?text=${encodeURIComponent(headline)}&url=${encodeURIComponent(url)}`;

  return { text, url, xIntentUrl };
}

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines) {
    const lastIdx = maxLines - 1;
    let last = lines[lastIdx];
    while (ctx.measureText(`${last}…`).width > maxWidth && last.length > 4) {
      last = last.slice(0, -1);
    }
    if (words.join(" ").length > lines.join(" ").length) {
      lines[lastIdx] = `${last.trimEnd()}…`;
    }
  }
  return lines;
}

/**
 * Renders a crisp 1200×630 obsidian Kindred prediction ticket PNG in-browser and downloads it.
 */
export function downloadPredictionSlipPng(input: ShareSlipInput): boolean {
  if (typeof document === "undefined") return false;
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

  const isYes = input.side === "YES";
  const sideProb = Math.min(0.99, Math.max(0.01, safeProb(input.entrySideProb, 0.5)));
  const cents = `${(sideProb * 100).toFixed(1)}¢`;
  const mult = `${Math.min(99, 1 / sideProb).toFixed(2)}×`;
  const accent = isYes ? "#22c55e" : "#f43f5e";
  const accentSoft = isYes ? "rgba(34, 197, 94, 0.14)" : "rgba(244, 63, 94, 0.14)";
  const accentText = isYes ? "#4ade80" : "#fb7185";

  // Obsidian canvas background
  ctx.fillStyle = "#090b0f";
  ctx.fillRect(0, 0, 1200, 630);

  // Subtle surface card with hairline border
  ctx.fillStyle = "#11141b";
  ctx.strokeStyle = "#1e2430";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(48, 44, 1104, 542, 28);
  ctx.fill();
  ctx.stroke();

  // Left vertical signal bar
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.roundRect(48, 92, 6, 446, 3);
  ctx.fill();

  // Brand header
  ctx.fillStyle = "#f4f7fa";
  ctx.font = "600 28px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("Kindred", 96, 110);

  ctx.fillStyle = "#8a96a8";
  ctx.font = "500 20px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("Solana pm-AMM Prediction Ticket", 224, 110);

  // Side pill on top-right
  const pillText = isYes ? `CALLED YES · ${mult}` : `CALLED NO · ${mult}`;
  ctx.font = "600 22px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  const pillW = ctx.measureText(pillText).width + 48;
  ctx.fillStyle = accentSoft;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(1104 - pillW, 76, pillW, 48, 24);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = accentText;
  ctx.fillText(pillText, 1104 - pillW + 24, 108);

  // Market question
  ctx.fillStyle = "#f4f7fa";
  ctx.font = "600 44px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  const qLines = wrapCanvasLines(ctx, input.question, 1000, 3);
  qLines.forEach((line, i) => {
    ctx.fillText(line, 96, 206 + i * 58);
  });

  // 3-stat footer strip
  const boxY = 398;
  ctx.fillStyle = "#0c0f15";
  ctx.strokeStyle = "#1e2430";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(96, boxY, 1008, 112, 18);
  ctx.fill();
  ctx.stroke();

  const stats: { label: string; value: string; color: string }[] = [
    { label: "Entry odds", value: cents, color: "#f4f7fa" },
    { label: "Payout multiple", value: mult, color: accentText },
    input.isFreeCall || !input.stakeUsdc || !input.payoutUsdc
      ? {
          label: "Mode",
          value:
            input.currentStreak && input.currentStreak >= 2
              ? `Free call · ${input.currentStreak} streak`
              : "Free call",
          color: "#f4f7fa",
        }
      : {
          label: `${formatUsdPrecise(input.stakeUsdc)} stake`,
          value: `Win ${formatUsdPrecise(input.payoutUsdc)}`,
          color: accentText,
        },
  ];

  stats.forEach((stat, idx) => {
    const x = 132 + idx * 336;
    ctx.fillStyle = "#8a96a8";
    ctx.font = "500 18px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText(stat.label, x, boxY + 42);
    ctx.fillStyle = stat.color;
    ctx.font = "600 32px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(stat.value, x, boxY + 86);
  });

  // Domain footer
  ctx.fillStyle = "#6c788a";
  ctx.font = "500 18px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillText("kindred.jeezlabs.io", 96, 554);

  const link = document.createElement("a");
  link.download = `kindred-slip-${input.marketId.slice(0, 24)}.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
  return true;
}
