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
      className="group flex flex-col justify-between rounded-lg bg-[var(--bg-surface)] border border-[var(--border-mist)] hover:border-[var(--border-strong)] p-5 transition-[border-color] duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lamb)]"
    >
      <div>
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2 min-w-0">
            {market.status === "live" ? (
              <span className="inline-flex items-center gap-1.5 text-[10px] font-mono-num font-semibold uppercase tracking-wider text-[var(--wolf)] shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--wolf-bright)] animate-live-dot" />
                LIVE
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[10px] font-mono-num font-semibold uppercase tracking-wider text-[var(--lamb)] shrink-0">
                <Layers className="w-3 h-3" />
                VAULT
              </span>
            )}
            <span className="text-[var(--border-strong)]">·</span>
            <span className="text-[11px] font-medium text-[var(--ink-muted)] truncate">
              {market.categoryLabel}
            </span>
          </div>

          <span className="inline-flex items-center gap-1 font-mono-num text-[11px] text-[var(--ink-secondary)] shrink-0">
            <Clock className="w-3 h-3 text-[var(--ink-muted)]" />
            {market.status === "vault"
              ? "14m"
              : formatCountdown(market.remainingSec)}
          </span>
        </div>

        <h3 className="font-display text-lg leading-snug font-bold text-[var(--ink-primary)] mb-2.5">
          {market.question}
        </h3>

        <div className="text-[11px] text-[var(--ink-muted)] mb-4 flex items-center justify-between gap-2 font-mono-num">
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
                {market.liveFeed.assetA.changePct >= 0 ? "+" : ""}
                {market.liveFeed.assetA.changePct.toFixed(2)}%
              </span>{" "}
              vs {market.liveFeed.assetB.symbol}{" "}
              <span className="text-[var(--wolf)] font-semibold">
                {market.liveFeed.assetB.changePct >= 0 ? "+" : ""}
                {market.liveFeed.assetB.changePct.toFixed(2)}%
              </span>
            </span>
          )}
          {market.liveFeed.kind === "poker" && (
            <span className="text-[var(--ink-secondary)] truncate">
              {market.liveFeed.chipStack} · {market.liveFeed.playersRemaining}{" "}
              left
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

      <div className="space-y-3 pt-3.5 border-t border-[var(--border-mist)]">
        <DualityBar yesProb={market.yesProb} size="sm" />

        {/* Unified Split 2-Column Segmented YES | NO Action Bar */}
        <div className="grid grid-cols-2 divide-x divide-[var(--border-mist)] rounded-md border border-[var(--border-mist)] overflow-hidden bg-[var(--bg-void)]">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(market.id, "YES");
            }}
            className="btn-crisp flex items-center justify-between px-3 py-2 text-xs font-semibold text-[var(--lamb)] hover:bg-[var(--lamb)] hover:text-white"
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
            className="btn-crisp flex items-center justify-between px-3 py-2 text-xs font-semibold text-[var(--wolf)] hover:bg-[var(--wolf)] hover:text-white"
          >
            <span>NO</span>
            <span className="font-mono-num">{noCents}¢</span>
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] font-mono-num">
          <span>Vol {formatCompactUsd(market.volumeUsdc)}</span>
          <span>L(t) {decayPct}%</span>
          <span className="inline-flex items-center gap-0.5 text-[var(--ink-secondary)] font-semibold group-hover:text-[var(--lamb)] transition-colors duration-150">
            Watch
            <ArrowUpRight className="w-3 h-3" />
          </span>
        </div>
      </div>
    </article>
  );
}
