"use client";

import { memo, useState } from "react";
import { ChevronDown, ExternalLink } from "lucide-react";
import type { KindredMarket } from "@/data/markets";
import {
  formatCompactUsd,
  formatCountdown,
  formatUsdPrecise,
  safeProb,
} from "@/lib/format";
import {
  formatCompactOptionLabel,
  formatHonestVolume,
  formatPayoutMultiplier,
  getLiveContextLine,
} from "@/lib/market-display";
import type { MultiOptionEventItem } from "@/lib/market-groups";
import { solscanAccountUrl, type SolanaNetwork } from "@/lib/solana-config";
import { AssetBadge, MarketAvatar } from "./MarketAvatar";

export const MultiOptionEventCard = memo(function MultiOptionEventCard({
  event,
  network,
  rank,
  onOpenArena,
}: {
  event: MultiOptionEventItem;
  network: SolanaNetwork;
  rank?: number;
  onOpenArena: (id: string, side?: "YES" | "NO") => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const visibleRows = expanded ? event.rows : event.rows.slice(0, 4);
  const hiddenCount = Math.max(0, event.rows.length - visibleRows.length);
  const volDisplay =
    event.totalVolumeUsdc > 0 && event.totalVolumeUsdc < 1000
      ? formatUsdPrecise(event.totalVolumeUsdc)
      : formatCompactUsd(event.totalVolumeUsdc);

  return (
    <article className="terminal-panel rounded-2xl hover:border-[var(--border-strong)] p-5 flex flex-col gap-3.5 transition-colors duration-150">
      <div className="flex items-start gap-3 min-w-0">
        <AssetBadge asset={event.asset} size="md" />
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h2
              title={event.title}
              className="font-display text-base font-semibold text-[var(--ink-primary)] leading-snug line-clamp-2 break-words text-balance"
            >
              {event.title}
            </h2>
            {rank !== undefined && (
              <span className="font-mono-num text-[13px] font-semibold text-[var(--yes-text)] bg-[var(--yes-muted)] border border-[var(--yes-border)] rounded-full px-2 py-0.5 shrink-0 leading-none">
                #{rank}
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 text-[13px] text-[var(--ink-muted)] font-mono-num min-w-0">
            <span className="truncate">
              {event.isOnchain ? "On-chain" : "Multi-option"} · {event.rows.length}{" "}
              pools
            </span>
            <span
              title="Combined USDC collateral vault across all expiry pools in this event"
              className="shrink-0 whitespace-nowrap text-[var(--ink-secondary)] font-medium"
            >
              {event.isOnchain ? `Vault ${volDisplay}` : `Vol ${volDisplay}`}
            </span>
          </div>
        </div>
      </div>

      <div className="divide-y divide-[var(--border-hairline)]/70">
        {visibleRows.map((row) => {
          const prob = safeProb(row.market.yesProb, 0.5);
          const pct = Math.round(prob * 100);
          const yesMult = formatPayoutMultiplier(prob);
          const noMult = formatPayoutMultiplier(1 - prob);
          const compactLabel = formatCompactOptionLabel(row.shortLabel);
          return (
            <div
              key={row.market.id}
              className="py-2 first:pt-0.5 last:pb-0.5 flex items-center justify-between gap-2"
            >
              <button
                type="button"
                title={row.market.question}
                onClick={() => onOpenArena(row.market.id)}
                className="flex items-center justify-between gap-2 min-w-0 flex-1 text-left rounded-lg py-1 px-1.5 -mx-1.5 hover:bg-[var(--bg-hover)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
              >
                <span className="text-sm font-medium text-[var(--ink-primary)] truncate min-w-0 flex-1">
                  {compactLabel}
                </span>
                <span className="font-mono-num text-sm font-semibold text-[var(--ink-primary)] shrink-0">
                  {pct}%
                </span>
              </button>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  title={`Buy Yes at ${(prob * 100).toFixed(1)}¢ (${yesMult})`}
                  onClick={() => onOpenArena(row.market.id, "YES")}
                  className="btn-crisp h-8 px-2.5 rounded-full bg-[var(--yes-muted)] hover:bg-[#22c55e]/25 border border-[var(--yes-border)] text-[var(--yes-text)] font-mono-num text-[13px] font-medium whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                >
                  Yes {yesMult}
                </button>
                <button
                  type="button"
                  title={`Buy No at ${((1 - prob) * 100).toFixed(1)}¢ (${noMult})`}
                  onClick={() => onOpenArena(row.market.id, "NO")}
                  className="btn-crisp h-8 px-2.5 rounded-full bg-[var(--no-muted)] hover:bg-[#f43f5e]/24 border border-[var(--no-border)] text-[var(--no-text)] font-mono-num text-[13px] font-medium whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                >
                  No {noMult}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-auto flex items-center justify-between gap-2 pt-2.5 border-t border-[var(--border-hairline)] text-[13px] font-mono-num text-[var(--ink-muted)]">
        {hiddenCount > 0 || expanded ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] font-sans font-medium rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
          >
            <span>
              {expanded ? "Show fewer" : `+${hiddenCount} more outcomes`}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                expanded ? "rotate-180" : ""
              }`}
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </button>
        ) : (
          <span>Closes in {formatCountdown(event.soonestRemainingSec)}</span>
        )}

        {event.isOnchain && event.rows[0]?.market.onchainMarketPda && (
          <a
            href={solscanAccountUrl(
              event.rows[0].market.onchainMarketPda,
              event.rows[0].market.onchainNetwork ?? network
            )}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--accent-primary)] transition-colors duration-150 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
          >
            <span>Solscan</span>
            <ExternalLink
              className="w-3.5 h-3.5"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </a>
        )}
      </div>
    </article>
  );
});

export const MarketCard = memo(function MarketCard({
  market,
  network,
  rank,
  onOpenArena,
}: {
  market: KindredMarket;
  network: SolanaNetwork;
  rank?: number;
  onOpenArena: (id: string, side?: "YES" | "NO") => void;
}) {
  const prob = safeProb(market.yesProb, 0.5);
  const yesPctWhole = Math.round(prob * 100);
  const yesCents = (prob * 100).toFixed(1);
  const noCents = ((1 - prob) * 100).toFixed(1);
  const yesMult = formatPayoutMultiplier(prob);
  const noMult = formatPayoutMultiplier(1 - prob);
  const volMeta = formatHonestVolume(market);
  const sourceTag = market.isOnchain
    ? "On-chain"
    : market.externalRef
      ? `${market.league || market.categoryLabel} · Poly`
      : market.league || market.categoryLabel;
  const contextLine = getLiveContextLine(market);

  return (
    <article className="terminal-panel rounded-2xl hover:border-[var(--border-strong)] p-5 flex flex-col justify-between gap-4 transition-colors duration-150">
      <div className="space-y-3 min-w-0">
        <div className="flex items-start gap-3 min-w-0">
          <MarketAvatar market={market} size="md" />
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <h2
                title={market.question}
                className="font-display text-base font-semibold text-[var(--ink-primary)] leading-snug break-words text-balance"
              >
                <button
                  type="button"
                  onClick={() => onOpenArena(market.id)}
                  className="text-left w-full line-clamp-2 hover:text-[var(--yes-text)] transition-colors duration-150 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                >
                  {market.question}
                </button>
              </h2>
              {rank !== undefined && (
                <span className="font-mono-num text-[13px] font-semibold text-[var(--yes-text)] bg-[var(--yes-muted)] border border-[var(--yes-border)] rounded-full px-2 py-0.5 shrink-0 leading-none">
                  #{rank}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 text-[13px] text-[var(--ink-muted)] font-mono-num min-w-0">
              <span className="truncate">
                {sourceTag}
                {!market.isOnchain ? " · Paper" : ""}
              </span>
              <span className="whitespace-nowrap shrink-0">
                {market.status === "vault"
                  ? "Upcoming"
                  : formatCountdown(market.remainingSec)}
              </span>
            </div>

            {!market.isOnchain && (
              <p
                title={contextLine}
                className="font-mono-num text-[13px] text-[var(--ink-secondary)] truncate"
              >
                {contextLine}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-baseline justify-between gap-2 min-w-0">
          <div className="op1-numeral font-light text-3xl text-[#f4f7fa]">
            {yesPctWhole}
            <span className="text-sm font-light text-[#4ade80] ml-0.5">%</span>
          </div>

          <span
            title={volMeta.tooltip}
            className={`font-mono-num text-[13px] truncate ${
              volMeta.isMuted
                ? "text-[var(--ink-muted)]"
                : "text-[var(--ink-secondary)] font-medium"
            }`}
          >
            {volMeta.value}
          </span>
        </div>
      </div>

      <div className="space-y-3">
        <div
          className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden"
          aria-hidden="true"
        >
          <div
            className="h-full rounded-full bg-[var(--yes)]"
            style={{ width: `${yesPctWhole}%` }}
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            title={`Buy Yes at ${yesCents}¢ (${yesMult} payout)`}
            onClick={() => onOpenArena(market.id, "YES")}
            className="btn-crisp h-10 rounded-full bg-[var(--yes-muted)] hover:bg-[#22c55e]/25 border border-[var(--yes-border)] text-[var(--yes-text)] px-3.5 text-sm font-medium inline-flex items-center justify-between gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
          >
            <span>Yes</span>
            <span className="font-mono-num text-[13px]">{yesMult}</span>
          </button>

          <button
            type="button"
            title={`Buy No at ${noCents}¢ (${noMult} payout)`}
            onClick={() => onOpenArena(market.id, "NO")}
            className="btn-crisp h-10 rounded-full bg-[var(--no-muted)] hover:bg-[#f43f5e]/24 border border-[var(--no-border)] text-[var(--no-text)] px-3.5 text-sm font-medium inline-flex items-center justify-between gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
          >
            <span>No</span>
            <span className="font-mono-num text-[13px]">{noMult}</span>
          </button>
        </div>

        {market.isOnchain && market.onchainMarketPda && (
          <div className="pt-2.5 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2 text-[13px] font-mono-num text-[var(--ink-muted)]">
            <span className="whitespace-nowrap">Solana pm-AMM</span>
            <a
              href={solscanAccountUrl(
                market.onchainMarketPda,
                market.onchainNetwork ?? network
              )}
              target="_blank"
              rel="noopener noreferrer"
              title={`View ${market.onchainMarketPda} on Solscan`}
              className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--accent-primary)] transition-colors duration-150 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
            >
              <span>Solscan</span>
              <ExternalLink
                className="w-3.5 h-3.5"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            </a>
          </div>
        )}
      </div>
    </article>
  );
});
