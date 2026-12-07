"use client";

import React, { useMemo } from "react";
import { ArrowUpRight, ExternalLink } from "lucide-react";
import { KindredMarket } from "@/data/markets";
import {
  formatProbCents,
  formatShares,
  formatSignedPct,
  formatSignedUsd,
  formatUsdPrecise,
  safeNumber,
  safeProb,
} from "@/lib/format";
import { shortenAddress, solscanTxUrl } from "@/lib/solana-config";
import { useKindredWallet } from "./KindredWalletProvider";
import { MarketAvatar } from "./MarketAvatar";
import type { UserPosition } from "./TradeTicket";

interface PortfolioViewProps {
  positions: UserPosition[];
  markets: KindredMarket[];
  onOpenArena: (marketId: string, side?: "YES" | "NO") => void;
  onBrowseMarkets: () => void;
}

export function PortfolioView({
  positions,
  markets,
  onOpenArena,
  onBrowseMarkets,
}: PortfolioViewProps) {
  const {
    authenticated,
    walletMode,
    address,
    network,
    solBalance,
    usdcBalance,
    login,
  } = useKindredWallet();

  const marketsById = useMemo(
    () => new Map(markets.map((m) => [m.id, m])),
    [markets]
  );

  const enriched = useMemo(() => {
    return positions.map((pos, idx) => {
      const market = marketsById.get(pos.marketId);
      const liveYes = market
        ? safeProb(market.yesProb, 0.5)
        : pos.side === "YES"
          ? safeProb(pos.avgPrice, 0.5)
          : safeProb(1 - pos.avgPrice, 0.5);
      const markPrice = pos.side === "YES" ? liveYes : 1 - liveYes;
      const shares = Math.max(0, safeNumber(pos.shares, 0));
      const costUsdc = Math.max(0, safeNumber(pos.costUsdc, 0));
      const marketValue = shares * markPrice;
      const unrealizedPnl = marketValue - costUsdc;
      const pnlPct = costUsdc > 0 ? (unrealizedPnl / costUsdc) * 100 : 0;

      return {
        key: pos.id ?? `${pos.marketId}-${pos.side}-${idx}`,
        pos,
        market,
        markPrice,
        shares,
        costUsdc,
        marketValue,
        unrealizedPnl,
        pnlPct,
      };
    });
  }, [positions, marketsById]);

  const summary = useMemo(() => {
    let totalCost = 0;
    let totalValue = 0;
    let onchainCount = 0;
    let paperCount = 0;

    for (const row of enriched) {
      totalCost += row.costUsdc;
      totalValue += row.marketValue;
      if (row.pos.isOnchain) {
        onchainCount += 1;
      } else {
        paperCount += 1;
      }
    }

    const totalPnl = totalValue - totalCost;
    const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;

    return {
      totalCost,
      totalValue,
      totalPnl,
      totalPnlPct,
      onchainCount,
      paperCount,
    };
  }, [enriched]);

  const safeCash = Math.max(0, safeNumber(usdcBalance, 0));
  const usdcSymbol = network === "devnet" && address ? "mUSDC" : "USDC";
  const walletLabel =
    walletMode === "privy-embedded"
      ? "Privy embedded"
      : walletMode === "privy-external"
        ? "Privy wallet"
        : walletMode === "browser"
          ? "Phantom wallet"
          : "Paper account";

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[var(--ink-primary)] leading-tight text-balance">
            Portfolio
          </h1>
          <p className="text-sm text-[var(--ink-secondary)] mt-1">
            Live mark-to-market positions across on-chain{" "}
            <span translate="no">$PREDICT</span> pools and paper trades.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!authenticated && (
            <button
              type="button"
              onClick={login}
              className="btn-crisp h-9 px-3.5 rounded-lg bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-ink)] text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-1"
            >
              Connect wallet
            </button>
          )}
          <button
            type="button"
            onClick={onBrowseMarkets}
            className="btn-crisp h-9 px-3.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-sm font-medium text-[var(--ink-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-1"
          >
            Browse markets
          </button>
        </div>
      </div>

      {/* 4-Stat Portfolio Summary Bar */}
      <section
        aria-label="Portfolio summary"
        className="rounded-xl border border-[var(--border-hairline)] bg-[var(--border-hairline)] grid grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden"
      >
        <div className="bg-[var(--bg-surface)] px-5 py-4 min-w-0">
          <div className="text-[13px] text-[var(--ink-muted)] truncate">
            Available <span translate="no">{usdcSymbol}</span>
          </div>
          <div className="font-mono-num text-2xl font-medium text-[var(--ink-primary)] mt-1 leading-none truncate">
            {formatUsdPrecise(safeCash)}
          </div>
          <div className="font-mono-num text-[13px] text-[var(--ink-muted)] mt-1.5 truncate">
            {address ? (
              <>
                {walletLabel} · {safeNumber(solBalance, 0).toFixed(3)}{" "}
                <span translate="no">SOL</span>
              </>
            ) : (
              walletLabel
            )}
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] px-5 py-4 min-w-0">
          <div className="text-[13px] text-[var(--ink-muted)] truncate">
            Positions value
          </div>
          <div className="font-mono-num text-2xl font-medium text-[var(--ink-primary)] mt-1 leading-none truncate">
            {formatUsdPrecise(summary.totalValue)}
          </div>
          <div className="font-mono-num text-[13px] text-[var(--ink-muted)] mt-1.5 truncate">
            Cost basis {formatUsdPrecise(summary.totalCost)}
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] px-5 py-4 min-w-0">
          <div className="text-[13px] text-[var(--ink-muted)] truncate">
            Unrealized PnL
          </div>
          <div
            className={`font-mono-num text-2xl font-medium mt-1 leading-none truncate ${
              Math.abs(summary.totalPnl) < 0.005
                ? "text-[var(--ink-primary)]"
                : summary.totalPnl > 0
                  ? "text-[var(--yes-text)]"
                  : "text-[var(--no-text)]"
            }`}
          >
            {formatSignedUsd(summary.totalPnl)}
          </div>
          <div className="font-mono-num text-[13px] text-[var(--ink-muted)] mt-1.5 truncate">
            {summary.totalCost > 0
              ? `${formatSignedPct(summary.totalPnlPct, 1)} return`
              : "No open cost basis"}
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] px-5 py-4 min-w-0">
          <div className="text-[13px] text-[var(--ink-muted)] truncate">
            Open positions
          </div>
          <div className="font-mono-num text-2xl font-medium text-[var(--accent-primary)] mt-1 leading-none truncate">
            {enriched.length}
          </div>
          <div className="font-mono-num text-[13px] text-[var(--ink-muted)] mt-1.5 truncate">
            {summary.onchainCount} on-chain · {summary.paperCount} paper
          </div>
        </div>
      </section>

      {/* Positions Table */}
      <section className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
            Active positions
          </h2>
          <span className="font-mono-num text-[13px] text-[var(--ink-muted)]">
            Marked to live Yes/No probability
          </span>
        </div>

        {enriched.length === 0 ? (
          <div className="px-5 py-14 text-center flex flex-col items-center justify-center gap-2">
            <div className="text-sm font-medium text-[var(--ink-primary)]">
              No open positions yet
            </div>
            <p className="text-sm text-[var(--ink-secondary)] max-w-md leading-relaxed">
              Your on-chain Solana <span translate="no">$PREDICT</span> swaps and paper trades will appear here with real-time mark-to-market value and Solscan receipts.
            </p>
            <button
              type="button"
              onClick={onBrowseMarkets}
              className="btn-crisp mt-2 h-9 px-4 rounded-lg bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-ink)] text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-1"
            >
              Explore markets
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto scroll-strip">
            <table className="w-full min-w-196 table-fixed border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[13px] text-[var(--ink-muted)]">
                  <th className="py-3 pl-5 pr-4 font-normal">Market</th>
                  <th className="py-3 px-3 font-normal text-right w-20">Side</th>
                  <th className="py-3 px-3 font-normal text-right w-24">Shares</th>
                  <th className="py-3 px-3 font-normal text-right w-24">Avg entry</th>
                  <th className="py-3 px-3 font-normal text-right w-24">Mark</th>
                  <th className="py-3 px-3 font-normal text-right w-24">Value</th>
                  <th className="py-3 px-3 font-normal text-right w-32">Unrealized PnL</th>
                  <th className="py-3 pl-3 pr-5 font-normal text-right w-24">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {enriched.map((row) => {
                  const pnlColor =
                    Math.abs(row.unrealizedPnl) < 0.005
                      ? "text-[var(--ink-secondary)]"
                      : row.unrealizedPnl > 0
                        ? "text-[var(--yes-text)]"
                        : "text-[var(--no-text)]";

                  return (
                    <tr
                      key={row.key}
                      className="hover:bg-[var(--bg-hover)] transition-colors duration-150"
                    >
                      <td className="py-3.5 pl-5 pr-4 min-w-64">
                        <div className="flex items-start gap-2.5 min-w-0">
                          {row.market && (
                            <span className="mt-0.5 shrink-0">
                              <MarketAvatar market={row.market} size="sm" />
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => onOpenArena(row.pos.marketId, row.pos.side)}
                              title={row.pos.question}
                              className="text-left text-sm font-medium text-[var(--ink-primary)] hover:text-[var(--accent-primary)] line-clamp-2 break-words leading-snug rounded-sm transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                            >
                              {row.pos.question}
                            </button>
                            <div className="flex items-center gap-2 text-[13px] text-[var(--ink-muted)] mt-1">
                              <span
                                className={
                                  row.pos.isOnchain
                                    ? "text-[var(--accent-primary)] font-medium"
                                    : "text-[var(--ink-muted)]"
                                }
                              >
                                {row.pos.isOnchain ? "On-chain" : "Paper"}
                              </span>
                              {row.pos.txSignature && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <a
                                    href={solscanTxUrl(
                                      row.pos.txSignature,
                                      row.pos.network ?? network
                                    )}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 font-mono-num text-[var(--ink-secondary)] hover:text-[var(--accent-primary)] rounded-sm transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                                  >
                                    <span translate="no">{shortenAddress(row.pos.txSignature)}</span>
                                    <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                                  </a>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-right font-mono-num text-sm font-medium whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[13px] font-medium ${
                            row.pos.side === "YES"
                              ? "bg-[var(--yes-muted)] text-[var(--yes-text)]"
                              : "bg-[var(--no-muted)] text-[var(--no-text)]"
                          }`}
                        >
                          {row.pos.side === "YES" ? "Yes" : "No"}
                        </span>
                      </td>

                      <td className="py-3.5 px-3 text-right font-mono-num text-sm text-[var(--ink-primary)] whitespace-nowrap">
                        {formatShares(row.shares, 2)}
                      </td>

                      <td className="py-3.5 px-3 text-right font-mono-num text-sm text-[var(--ink-secondary)] whitespace-nowrap">
                        {formatProbCents(row.pos.avgPrice)}
                      </td>

                      <td className="py-3.5 px-3 text-right font-mono-num text-sm text-[var(--ink-primary)] whitespace-nowrap">
                        {formatProbCents(row.markPrice)}
                      </td>

                      <td className="py-3.5 px-3 text-right font-mono-num text-sm text-[var(--ink-primary)] whitespace-nowrap">
                        {formatUsdPrecise(row.marketValue)}
                      </td>

                      <td className={`py-3.5 px-3 text-right font-mono-num text-sm font-medium whitespace-nowrap ${pnlColor}`}>
                        <div>{formatSignedUsd(row.unrealizedPnl)}</div>
                        <div className="text-[13px] font-normal opacity-85">
                          {formatSignedPct(row.pnlPct, 1)}
                        </div>
                      </td>

                      <td className="py-3.5 pl-3 pr-5 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenArena(row.pos.marketId, row.pos.side)}
                          className="btn-crisp h-8 px-2.5 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center gap-1 text-[13px] font-medium text-[var(--ink-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                        >
                          <span>Trade</span>
                          <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
