"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, ExternalLink, Flame, RefreshCw, Trash2 } from "lucide-react";
import type { CoinGeckoWalletPayload } from "@/lib/coingecko-analyst";
import { KindredMarket } from "@/data/markets";
import {
  formatCompactUsd,
  formatProbCents,
  formatShares,
  formatSignedPct,
  formatSignedUsd,
  formatUsdPrecise,
  safeNumber,
  safeProb,
} from "@/lib/format";
import {
  COINGECKO_ATTRIBUTION_URL,
  shortenAddress,
  solscanTxUrl,
} from "@/lib/solana-config";
import {
  computeStreakStats,
  type FreePredictionCall,
  type StreakStats,
} from "@/lib/predictions";
import { useKindredWallet } from "./KindredWalletProvider";
import { MarketAvatar } from "./MarketAvatar";
import { ShareSlipButton } from "./ShareSlipButton";
import type { UserPosition } from "./TradeTicket";

interface PortfolioViewProps {
  positions: UserPosition[];
  freeCalls?: FreePredictionCall[];
  streakStats?: StreakStats;
  markets: KindredMarket[];
  onOpenArena: (marketId: string, side?: "YES" | "NO") => void;
  onBrowseMarkets: () => void;
  onClearPaperPositions?: () => void;
  onClearFreeCalls?: () => void;
  loadingOnchainHoldings?: boolean;
}

export function PortfolioView({
  positions,
  freeCalls = [],
  streakStats,
  markets,
  onOpenArena,
  onBrowseMarkets,
  onClearPaperPositions,
  onClearFreeCalls,
  loadingOnchainHoldings = false,
}: PortfolioViewProps) {
  const {
    authenticated,
    walletMode,
    address,
    network,
    solBalance,
    onchainUsdcBalance,
    login,
    refreshBalances,
  } = useKindredWallet();

  const [scopeFilter, setScopeFilter] = useState<"all" | "onchain" | "paper">("all");
  const [refreshing, setRefreshing] = useState(false);
  const [cgWalletState, setCgWalletState] = useState<{
    address: string;
    payload: CoinGeckoWalletPayload | null;
  } | null>(null);

  useEffect(() => {
    if (!address || network !== "mainnet") return;
    let cancelled = false;
    fetch(`/api/coingecko/wallet?address=${encodeURIComponent(address)}`, {
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: CoinGeckoWalletPayload | null) => {
        if (!cancelled) {
          setCgWalletState({
            address,
            payload: data && data.ok ? data : null,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCgWalletState({ address, payload: null });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [address, network]);

  const cgWallet =
    address && network === "mainnet" && cgWalletState?.address === address
      ? cgWalletState.payload
      : null;
  const loadingCgWallet = Boolean(
    address && network === "mainnet" && cgWalletState?.address !== address
  );

  const handleRefreshWallet = async () => {
    if (!address || refreshing) return;
    setRefreshing(true);
    try {
      await refreshBalances();
    } finally {
      setRefreshing(false);
    }
  };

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
      const hasKnownCost = !pos.costBasisUnknown && safeNumber(pos.costUsdc, 0) > 0;
      const costUsdc = hasKnownCost ? Math.max(0, safeNumber(pos.costUsdc, 0)) : 0;
      const marketValue = shares * markPrice;
      const unrealizedPnl = hasKnownCost ? marketValue - costUsdc : null;
      const pnlPct =
        hasKnownCost && costUsdc > 0 && unrealizedPnl !== null
          ? (unrealizedPnl / costUsdc) * 100
          : null;

      return {
        key: pos.id ?? `${pos.marketId}-${pos.side}-${idx}`,
        pos,
        market,
        markPrice,
        shares,
        hasKnownCost,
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
    let trackedValue = 0;
    let onchainCount = 0;
    let paperCount = 0;

    for (const row of enriched) {
      totalValue += row.marketValue;
      if (row.hasKnownCost) {
        totalCost += row.costUsdc;
        trackedValue += row.marketValue;
      }
      if (row.pos.isOnchain) {
        onchainCount += 1;
      } else {
        paperCount += 1;
      }
    }

    const totalPnl = trackedValue - totalCost;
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

  const effectiveScope =
    scopeFilter === "onchain" && summary.onchainCount === 0
      ? "all"
      : scopeFilter === "paper" && summary.paperCount === 0
        ? "all"
        : scopeFilter;

  const visibleRows = useMemo(() => {
    if (effectiveScope === "onchain") {
      return enriched.filter((r) => Boolean(r.pos.isOnchain));
    }
    if (effectiveScope === "paper") {
      return enriched.filter((r) => !r.pos.isOnchain);
    }
    return enriched;
  }, [enriched, effectiveScope]);

  const hasConnectedWallet = Boolean(address);
  const usdcSymbol = network === "devnet" && address ? "mUSDC" : "USDC";
  const walletLabel =
    walletMode === "privy-embedded"
      ? "Privy embedded"
      : walletMode === "privy-external"
        ? "Privy wallet"
        : walletMode === "browser"
          ? "Phantom wallet"
          : "Wallet not connected";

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
          <div className="flex items-center justify-between gap-2">
            <div className="text-[13px] text-[var(--ink-muted)] truncate">
              Available <span translate="no">{usdcSymbol}</span>
            </div>
            {hasConnectedWallet && (
              <button
                type="button"
                onClick={() => void handleRefreshWallet()}
                disabled={refreshing}
                aria-label="Refresh on-chain balance"
                title="Refresh Solana wallet balance"
                className="inline-flex items-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] disabled:opacity-50 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${refreshing ? "motion-safe:animate-spin" : ""}`}
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>
          <div className="font-mono-num text-2xl font-medium text-[var(--ink-primary)] mt-1 leading-none truncate">
            {!hasConnectedWallet
              ? "—"
              : onchainUsdcBalance === null
                ? "Syncing…"
                : formatUsdPrecise(Math.max(0, safeNumber(onchainUsdcBalance, 0)))}
          </div>
          <div className="font-mono-num text-[13px] text-[var(--ink-muted)] mt-1.5 truncate">
            {hasConnectedWallet ? (
              <>
                {walletLabel} ·{" "}
                {solBalance === null ? "…" : safeNumber(solBalance, 0).toFixed(3)}{" "}
                <span translate="no">SOL</span>
              </>
            ) : (
              "Connect wallet to sync live balance"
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
              summary.totalCost <= 0 || Math.abs(summary.totalPnl) < 0.005
                ? "text-[var(--ink-primary)]"
                : summary.totalPnl > 0
                  ? "text-[var(--yes-text)]"
                  : "text-[var(--no-text)]"
            }`}
          >
            {summary.totalCost > 0 ? formatSignedUsd(summary.totalPnl) : "—"}
          </div>
          <div className="font-mono-num text-[13px] text-[var(--ink-muted)] mt-1.5 truncate">
            {summary.totalCost > 0
              ? `${formatSignedPct(summary.totalPnlPct, 1)} return`
              : "No tracked cost basis"}
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] px-5 py-4 min-w-0">
          <div className="text-[13px] text-[var(--ink-muted)] truncate">
            Open positions
          </div>
          <div className="font-mono-num text-2xl font-medium text-[var(--accent-primary)] mt-1 leading-none truncate">
            {loadingOnchainHoldings && enriched.length === 0 ? "…" : enriched.length}
          </div>
          <div className="font-mono-num text-[13px] text-[var(--ink-muted)] mt-1.5 truncate">
            {loadingOnchainHoldings
              ? "Scanning on-chain SPL balances…"
              : `${summary.onchainCount} on-chain · ${summary.paperCount} paper`}
          </div>
        </div>
      </section>

      {/* CoinGecko Onchain Wallet Valuation & PnL (Solana Mainnet) */}
      {hasConnectedWallet && network === "mainnet" && (loadingCgWallet || cgWallet) && (
        <section
          aria-label="CoinGecko Solana wallet valuation"
          className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden"
        >
          <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                Solana Wallet Valuation &amp; Onchain PnL
              </h2>
              <span className="font-mono-num text-xs px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--ink-secondary)]">
                {cgWallet ? formatUsdPrecise(cgWallet.totalValueUsd) : "Syncing…"}
              </span>
            </div>
            <a
              href={COINGECKO_ATTRIBUTION_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            >
              <span>Data by CoinGecko API</span>
              <ExternalLink className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
            </a>
          </div>

          {cgWallet ? (
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] px-3.5 py-2.5">
                  <div className="text-[var(--ink-muted)]">Priced Solana holdings</div>
                  <div className="font-mono-num text-base font-medium text-[var(--ink-primary)] mt-0.5">
                    {formatUsdPrecise(cgWallet.totalValueUsd)} ({cgWallet.holdingsCount} assets)
                  </div>
                </div>
                <div className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] px-3.5 py-2.5">
                  <div className="text-[var(--ink-muted)]">Onchain realized PnL</div>
                  <div className="font-mono-num text-base font-medium text-[var(--ink-primary)] mt-0.5">
                    {cgWallet.totalRealizedPnlUsd !== null
                      ? formatSignedUsd(cgWallet.totalRealizedPnlUsd)
                      : "—"}
                  </div>
                </div>
                <div className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] px-3.5 py-2.5">
                  <div className="text-[var(--ink-muted)]">Onchain unrealized PnL</div>
                  <div className="font-mono-num text-base font-medium text-[var(--ink-primary)] mt-0.5">
                    {cgWallet.totalUnrealizedPnlUsd !== null
                      ? formatSignedUsd(cgWallet.totalUnrealizedPnlUsd)
                      : "—"}
                  </div>
                </div>
              </div>

              {cgWallet.holdings.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {cgWallet.holdings.slice(0, 6).map((h) => (
                    <div
                      key={`${h.mint}-${h.symbol}`}
                      className="rounded-lg bg-[var(--bg-elevated)]/60 border border-[var(--border-hairline)] px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[var(--ink-primary)] truncate">
                          {h.symbol}
                        </div>
                        <div className="font-mono-num text-xs text-[var(--ink-muted)] truncate">
                          {h.balance >= 100
                            ? h.balance.toFixed(2)
                            : h.balance.toFixed(4)}{" "}
                          · {h.reserveUsd ? `Liq ${formatCompactUsd(h.reserveUsd)}` : h.name}
                        </div>
                      </div>
                      <div className="text-right font-mono-num shrink-0">
                        <div className="text-xs font-medium text-[var(--ink-primary)]">
                          {formatUsdPrecise(h.valueUsd)}
                        </div>
                        {h.change24hPct !== null && (
                          <div
                            className={`text-xs ${
                              h.change24hPct >= 0
                                ? "text-[var(--yes-text)]"
                                : "text-[var(--no-text)]"
                            }`}
                          >
                            {formatSignedPct(h.change24hPct, 1)}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="px-5 py-4 text-xs text-[var(--ink-muted)]">
              Loading live Solana balances &amp; PnL from CoinGecko Onchain API…
            </div>
          )}
        </section>
      )}

      {/* Positions Table */}
      <section className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3 flex-wrap">
            <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
              Active positions
            </h2>
            {summary.onchainCount > 0 && summary.paperCount > 0 && (
              <div
                role="tablist"
                aria-label="Filter positions"
                className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[13px]"
              >
                {(
                  [
                    { id: "all", label: `All (${enriched.length})` },
                    { id: "onchain", label: `On-chain (${summary.onchainCount})` },
                    { id: "paper", label: `Paper (${summary.paperCount})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={effectiveScope === tab.id}
                    onClick={() => setScopeFilter(tab.id)}
                    className={`px-2.5 py-0.5 rounded-full font-mono-num transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                      effectiveScope === tab.id
                        ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] font-medium"
                        : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center gap-3">
            {summary.paperCount > 0 && onClearPaperPositions && (
              <button
                type="button"
                onClick={onClearPaperPositions}
                className="inline-flex items-center gap-1 text-[13px] text-[var(--ink-secondary)] hover:text-[var(--no-text)] transition-colors duration-150 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                <span>Clear paper trades</span>
              </button>
            )}
            <span className="font-mono-num text-[13px] text-[var(--ink-muted)]">
              Marked to live Yes/No probability
            </span>
          </div>
        </div>

        {visibleRows.length === 0 ? (
          <div className="px-5 py-14 text-center flex flex-col items-center justify-center gap-2">
            <div className="text-sm font-medium text-[var(--ink-primary)]">
              {hasConnectedWallet
                ? "No open positions found for this wallet"
                : "Connect a Solana wallet to view live balances"}
            </div>
            <p className="text-sm text-[var(--ink-secondary)] max-w-md leading-relaxed">
              {hasConnectedWallet ? (
                <>
                  Connected to <span translate="no" className="font-mono-num">{shortenAddress(address ?? "", 6)}</span> on{" "}
                  {network === "devnet" ? "Solana Devnet" : "Solana Mainnet"}. Your on-chain{" "}
                  <span translate="no">$PREDICT</span> outcome tokens and session trades will appear here automatically.
                </>
              ) : (
                <>
                  Kindred never displays mock balances. Connect your Solana wallet to sync real{" "}
                  <span translate="no">{usdcSymbol}</span>, <span translate="no">SOL</span>, and on-chain{" "}
                  <span translate="no">$PREDICT</span> holdings.
                </>
              )}
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
              {!authenticated && (
                <button
                  type="button"
                  onClick={login}
                  className="btn-crisp h-9 px-4 rounded-lg bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-ink)] text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-1"
                >
                  Connect wallet
                </button>
              )}
              <button
                type="button"
                onClick={onBrowseMarkets}
                className={`btn-crisp h-9 px-4 rounded-lg text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-1 ${
                  !authenticated
                    ? "bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-[var(--ink-primary)]"
                    : "bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-ink)]"
                }`}
              >
                Explore markets
              </button>
            </div>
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
                  <th className="py-3 pl-3 pr-5 font-normal text-right w-40">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {visibleRows.map((row) => {
                  const pnlColor =
                    row.unrealizedPnl === null || Math.abs(row.unrealizedPnl) < 0.005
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
                        {row.hasKnownCost ? formatProbCents(row.pos.avgPrice) : "—"}
                      </td>

                      <td className="py-3.5 px-3 text-right font-mono-num text-sm text-[var(--ink-primary)] whitespace-nowrap">
                        {formatProbCents(row.markPrice)}
                      </td>

                      <td className="py-3.5 px-3 text-right font-mono-num text-sm text-[var(--ink-primary)] whitespace-nowrap">
                        {formatUsdPrecise(row.marketValue)}
                      </td>

                      <td className={`py-3.5 px-3 text-right font-mono-num text-sm font-medium whitespace-nowrap ${pnlColor}`}>
                        {row.unrealizedPnl !== null && row.pnlPct !== null ? (
                          <>
                            <div>{formatSignedUsd(row.unrealizedPnl)}</div>
                            <div className="text-[13px] font-normal opacity-85">
                              {formatSignedPct(row.pnlPct, 1)}
                            </div>
                          </>
                        ) : (
                          <div className="text-[var(--ink-muted)] font-normal">
                            On-chain
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 pl-3 pr-5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <ShareSlipButton
                            marketId={row.pos.marketId}
                            question={row.pos.question}
                            side={row.pos.side}
                            entrySideProb={
                              row.hasKnownCost ? row.pos.avgPrice : row.markPrice
                            }
                            stakeUsdc={row.hasKnownCost ? row.costUsdc : undefined}
                            payoutUsdc={row.shares}
                            isFreeCall={false}
                            compact
                          />
                          <button
                            type="button"
                            onClick={() => onOpenArena(row.pos.marketId, row.pos.side)}
                            className="btn-crisp h-8 px-2.5 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center gap-1 text-[13px] font-medium text-[var(--ink-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                          >
                            <span>Trade</span>
                            <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Free Prediction Calls & Streak Log (Zero Fake Cash — Pure Call Accuracy) */}
      {freeCalls.length > 0 && (() => {
        const stats = streakStats ?? computeStreakStats(freeCalls);
        return (
          <section className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 flex-wrap">
                <Flame className="w-4 h-4 text-[var(--yes-text)]" strokeWidth={1.75} aria-hidden="true" />
                <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                  Free prediction calls
                </h2>
                <span className="font-mono-num text-[13px] text-[var(--ink-secondary)]">
                  {stats.currentStreak > 0 ? `${stats.currentStreak} streak` : `${stats.openCount} open`}
                  {stats.hitRatePct !== null ? ` · ${stats.hitRatePct}% hit rate (${stats.wonCount}/${stats.settledCount})` : ""}
                  {stats.bestStreak >= 2 ? ` · Best ${stats.bestStreak}` : ""}
                </span>
              </div>
              {onClearFreeCalls && (
                <button
                  type="button"
                  onClick={onClearFreeCalls}
                  className="inline-flex items-center gap-1 text-[13px] text-[var(--ink-secondary)] hover:text-[var(--no-text)] transition-colors duration-150 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                  <span>Clear calls</span>
                </button>
              )}
            </div>

            <div className="divide-y divide-[var(--border-hairline)]">
              {freeCalls.slice(0, 12).map((call) => {
                const liveMarket = marketsById.get(call.marketId);
                const entrySideProb =
                  call.side === "YES"
                    ? safeProb(call.entryProb, 0.5)
                    : 1 - safeProb(call.entryProb, 0.5);
                const liveYes = liveMarket
                  ? safeProb(liveMarket.yesProb, call.entryProb)
                  : call.finalYesProb ?? call.entryProb;
                const liveSideProb = call.side === "YES" ? liveYes : 1 - liveYes;
                const deltaCents = (liveSideProb - entrySideProb) * 100;

                return (
                  <div
                    key={call.id}
                    className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-[var(--bg-hover)] transition-colors duration-150"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <button
                        type="button"
                        onClick={() => onOpenArena(call.marketId, call.side)}
                        className="text-left text-sm font-medium text-[var(--ink-primary)] hover:text-[var(--accent-primary)] line-clamp-1 rounded-sm transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                      >
                        {call.question}
                      </button>
                      <div className="flex flex-wrap items-center gap-2 text-[13px] font-mono-num text-[var(--ink-muted)]">
                        <span
                          className={
                            call.side === "YES"
                              ? "text-[var(--yes-text)] font-medium"
                              : "text-[var(--no-text)] font-medium"
                          }
                        >
                          Called {call.side === "YES" ? "Yes" : "No"}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Entry {(entrySideProb * 100).toFixed(1)}¢</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            deltaCents >= 0
                              ? "text-[var(--yes-text)]"
                              : "text-[var(--no-text)]"
                          }
                        >
                          Now {(liveSideProb * 100).toFixed(1)}¢ ({deltaCents >= 0 ? "+" : ""}
                          {deltaCents.toFixed(1)}¢)
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            call.status === "won"
                              ? "text-[var(--yes-text)] font-medium"
                              : call.status === "lost"
                                ? "text-[var(--no-text)] font-medium"
                                : "text-[var(--ink-secondary)]"
                          }
                        >
                          {call.status === "won"
                            ? "Won"
                            : call.status === "lost"
                              ? "Missed"
                              : "Live"}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <ShareSlipButton
                        marketId={call.marketId}
                        question={call.question}
                        side={call.side}
                        entrySideProb={entrySideProb}
                        isFreeCall
                        currentStreak={stats.currentStreak}
                        compact
                        showDownload
                      />
                      <button
                        type="button"
                        onClick={() => onOpenArena(call.marketId, call.side)}
                        className="btn-crisp h-7 px-2.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center gap-1 text-[13px] font-medium text-[var(--ink-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                      >
                        <span>Back USDC</span>
                        <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })()}
    </div>
  );
}
