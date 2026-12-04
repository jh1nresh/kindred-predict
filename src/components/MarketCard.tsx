"use client";

import React from "react";
import { Clock, Eye, ArrowUpRight, Layers } from "lucide-react";
import { KindredMarket } from "@/data/markets";
import { dynamicLiquidity } from "@/lib/pm-amm";
import { DualityBar } from "./DualityBar";
import { formatCompactUsd, formatCountdown } from "./KindredEmblem";

interface MarketCardProps {
  market: KindredMarket;
  onSelect: (marketId: string, initialSide?: "YES" | "NO") => void;
}

export function MarketCard({ market, onSelect }: MarketCardProps) {
  const activeL = dynamicLiquidity(
    market.initialL,
    market.remainingSec,
    market.totalDurationSec
  );
  const decayPct = Math.round((activeL / market.initialL) * 100);
  const yesCents = (market.yesProb * 100).toFixed(1);
  const noCents = ((1 - market.yesProb) * 100).toFixed(1);

  return (
    <article
      onClick={() => onSelect(market.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(market.id);
        }
      }}
      className="group flex flex-col justify-between rounded-lg bg-[var(--bg-surface)] border-[1.5px] border-[var(--border-mist)] hover:border-[var(--ink-primary)] hover:shadow-[4px_4px_0_#B8B3FF] p-4 transition-[border-color,box-shadow] duration-150 cursor-pointer"
    >
      <div>
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2">
            {market.status === "live" ? (
              <span className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-xs text-[10px] font-mono-num font-semibold uppercase tracking-[0.06em] bg-[var(--wolf-muted)] text-[var(--wolf)] border border-[var(--wolf-border)]">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--wolf-bright)] animate-live-dot" />
                LIVE
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xs text-[10px] font-mono-num font-semibold uppercase tracking-[0.06em] bg-[var(--lamb-muted)] text-[var(--lamb)] border border-[var(--lamb-border)]/40">
                <Layers className="w-2.5 h-2.5" />
                VAULT
              </span>
            )}
            <span className="text-[11px] font-medium text-[var(--ink-muted)]">
              {market.categoryLabel}
            </span>
          </div>

          <span className="inline-flex items-center gap-1 font-mono-num text-[11px] text-[var(--ink-secondary)]">
            <Clock className="w-3 h-3 text-[var(--ink-muted)]" />
            {market.status === "vault" ? "14m" : formatCountdown(market.remainingSec)}
          </span>
        </div>

        <h3 className="font-display text-xl leading-snug font-bold text-[var(--ink-primary)] tracking-[-0.015em] mb-2">
          {market.question}
        </h3>

        <div className="text-[11px] text-[var(--ink-muted)] mb-3.5 flex items-center justify-between gap-2 font-mono-num">
          {market.liveFeed.kind === "sports" && (
            <span className="text-[var(--ink-secondary)] truncate">
              {market.liveFeed.homeTeam.code} {market.liveFeed.homeTeam.score} –{" "}
              {market.liveFeed.awayTeam.score} {market.liveFeed.awayTeam.code} ·{" "}
              {market.liveFeed.clockLabel}
            </span>
          )}
          {market.liveFeed.kind === "tokens" && (
            <span className="text-[var(--ink-secondary)] truncate">
              {market.liveFeed.assetA.symbol}{" "}
              <span className="text-[var(--lamb)] font-semibold">
                +{market.liveFeed.assetA.changePct.toFixed(2)}%
              </span>{" "}
              vs {market.liveFeed.assetB.symbol}{" "}
              <span className="text-[var(--wolf)] font-semibold">
                +{market.liveFeed.assetB.changePct.toFixed(2)}%
              </span>
            </span>
          )}
          {market.liveFeed.kind === "poker" && (
            <span className="text-[var(--ink-secondary)] truncate">
              {market.liveFeed.chipStack} · {market.liveFeed.playersRemaining} left
            </span>
          )}
          {market.liveFeed.kind === "esports" && (
            <span className="text-[var(--ink-secondary)] truncate">
              {market.liveFeed.teamA.name} {market.liveFeed.teamA.kills}–
              {market.liveFeed.teamB.kills} {market.liveFeed.teamB.name} ·{" "}
              {market.liveFeed.gameClock}
            </span>
          )}

          <span className="inline-flex items-center gap-1 shrink-0">
            <Eye className="w-3 h-3" />
            {market.viewersCount}
          </span>
        </div>
      </div>

      <div className="space-y-3 pt-3 border-t border-[var(--border-mist)]">
        <DualityBar yesProb={market.yesProb} size="sm" />

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(market.id, "YES");
            }}
            className="flex items-center justify-between px-2.5 py-1.5 rounded-md bg-[var(--lamb-muted)] border border-[var(--lamb-border)]/45 hover:bg-[var(--lamb)] hover:text-white text-[var(--lamb)] transition-colors duration-150 text-xs font-semibold"
          >
            <span>YES</span>
            <span className="font-mono-num">{yesCents}¢</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(market.id, "NO");
            }}
            className="flex items-center justify-between px-2.5 py-1.5 rounded-md bg-[var(--wolf-muted)] border border-[var(--wolf-border)]/60 hover:bg-[var(--wolf-bright)] hover:text-white text-[var(--wolf)] transition-colors duration-150 text-xs font-semibold"
          >
            <span>NO</span>
            <span className="font-mono-num">{noCents}¢</span>
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] font-mono-num">
          <span>Vol {formatCompactUsd(market.volumeUsdc)}</span>
          <span>L(t) {decayPct}%</span>
          <span className="inline-flex items-center gap-0.5 text-[var(--ink-primary)] font-semibold group-hover:text-[var(--lamb)] transition-colors duration-150">
            Watch
            <ArrowUpRight className="w-3 h-3" />
          </span>
        </div>
      </div>
    </article>
  );
}
