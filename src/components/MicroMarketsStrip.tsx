"use client";

import { memo } from "react";
import type { KindredMarket } from "@/data/markets";
import { formatCountdown, safeNumber, safeProb } from "@/lib/format";
import {
  formatHonestVolume,
  formatPayoutMultiplier,
  getLiveContextLine,
  getShortMarketTitle,
} from "@/lib/market-display";
import type { FreePredictionCall } from "@/lib/predictions";
import { LiveMicroTokenRow } from "./LivePriceChart";
import { MarketAvatar } from "./MarketAvatar";
import { Op1BoxTag, Op1LedMeter, Op1TapeReelClock } from "./Op1Primitives";

export const MicroMarketsStrip = memo(function MicroMarketsStrip({
  markets,
  freeCalls,
  onOpenArena,
}: {
  markets: KindredMarket[];
  freeCalls: FreePredictionCall[];
  onOpenArena: (id: string, side?: "YES" | "NO", stakeUsdc?: number) => void;
}) {
  return (
    <section
      aria-label="Micro-markets 5m to 15m"
      className="border-t border-[var(--border-hairline)] pt-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h2 className="font-display text-base font-semibold text-[var(--ink-primary)] text-balance">
            Micro-markets
          </h2>
          <Op1BoxTag tone="emerald" dot>
            5m–15m Tape
          </Op1BoxTag>
          <span className="text-[13px] text-[var(--ink-muted)] font-mono-num">
            Rolling · Same-feed settlement
          </span>
        </div>
        <span className="text-[13px] text-[var(--ink-muted)] font-mono-num">
          Min 300s <span className="whitespace-nowrap">pm-AMM</span> compliant
        </span>
      </div>

      <div
        className={`grid gap-4 ${
          markets.length === 1
            ? "grid-cols-1"
            : markets.length === 2
              ? "grid-cols-1 sm:grid-cols-2"
              : markets.length === 3
                ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
                : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"
        }`}
      >
        {markets.map((m) => {
          const prob = safeProb(m.yesProb, 0.5);
          const pct = Math.round(prob * 100);
          const yesMult = formatPayoutMultiplier(prob);
          const noMult = formatPayoutMultiplier(1 - prob);
          const tokenFeed = m.liveFeed.kind === "tokens" ? m.liveFeed : null;
          const windowTag = m.isOnchain
            ? "On-chain micro"
            : m.categoryLabel || "5m micro";
          const microVol = formatHonestVolume(m);
          const isClosingSoon = m.remainingSec > 0 && m.remainingSec <= 60;
          const elapsedFrac = Math.min(
            1,
            Math.max(
              0.04,
              1 -
                safeNumber(m.remainingSec, 0) /
                  Math.max(1, safeNumber(m.totalDurationSec, 300))
            )
          );
          const activeCall = freeCalls.find(
            (c) => c.marketId === m.id && c.status === "open"
          );

          return (
            <article
              key={m.id}
              className={`bg-[var(--bg-surface)] rounded-2xl border p-4 flex flex-col justify-between gap-3.5 transition-colors duration-150 ${
                isClosingSoon
                  ? "border-[var(--no-border)] hover:border-[var(--no)]"
                  : "border-[var(--border-hairline)] hover:border-[var(--border-strong)]"
              }`}
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <MarketAvatar market={m} size="sm" />
                    <h3 className="text-sm font-semibold text-[var(--ink-primary)] leading-snug min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenArena(m.id)}
                        className="text-left w-full truncate hover:text-[var(--yes-text)] transition-colors duration-150 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                      >
                        {tokenFeed ? (
                          <span translate="no">
                            {tokenFeed.assetA.symbol} vs {tokenFeed.assetB.symbol}
                          </span>
                        ) : (
                          getShortMarketTitle(m)
                        )}
                      </button>
                    </h3>
                  </div>
                  <Op1TapeReelClock
                    compact
                    countdown={formatCountdown(m.remainingSec)}
                    urgent={isClosingSoon}
                    progress01={elapsedFrac}
                    className="shrink-0"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-[13px] font-mono-num text-[var(--ink-muted)]">
                  <span className="truncate inline-flex items-center gap-1.5">
                    <span>{windowTag}</span>
                    {activeCall && (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[12px] leading-none font-medium ${
                          activeCall.side === "YES"
                            ? "bg-[var(--yes-muted)] text-[var(--yes-text)]"
                            : "bg-[var(--no-muted)] text-[var(--no-text)]"
                        }`}
                      >
                        Called {activeCall.side === "YES" ? "Yes" : "No"}
                      </span>
                    )}
                  </span>
                  <span
                    title={microVol.tooltip}
                    className={`shrink-0 whitespace-nowrap ${
                      microVol.isMuted
                        ? "text-[var(--ink-muted)]"
                        : "text-[var(--ink-secondary)] font-medium"
                    }`}
                  >
                    {microVol.value}
                  </span>
                </div>

                {tokenFeed ? (
                  <LiveMicroTokenRow
                    marketId={m.id}
                    symbolA={tokenFeed.assetA.symbol}
                    symbolB={tokenFeed.assetB.symbol}
                    fallbackChangePct={tokenFeed.assetA.changePct}
                  />
                ) : (
                  <p className="text-[13px] text-[var(--ink-secondary)] truncate font-mono-num">
                    {getLiveContextLine(m)}
                  </p>
                )}
              </div>

              <div className="space-y-2.5">
                <Op1LedMeter
                  level={prob}
                  segments={16}
                  tone={isClosingSoon ? "coral" : "emerald"}
                  orientation="horizontal"
                  ariaLabel={`Yes probability ${pct} percent`}
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenArena(m.id, "YES")}
                    className="btn-crisp h-9 rounded-full bg-[var(--yes-muted)] hover:bg-[#22c55e]/25 border border-[var(--yes-border)] text-[var(--yes-text)] px-3 text-[13px] font-medium inline-flex items-center justify-between gap-1 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                  >
                    <span>Yes {pct}%</span>
                    <span className="font-mono-num">{yesMult}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenArena(m.id, "NO")}
                    className="btn-crisp h-9 rounded-full bg-[var(--no-muted)] hover:bg-[#f43f5e]/24 border border-[var(--no-border)] text-[var(--no-text)] px-3 text-[13px] font-medium inline-flex items-center justify-between gap-1 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                  >
                    <span>No</span>
                    <span className="font-mono-num">{noMult}</span>
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
});
