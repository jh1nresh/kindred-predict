"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type {
  CoinGeckoLongTailPayload,
  LongTailScreenerAsset,
  LongTailVerdict,
} from "@/lib/coingecko-analyst";
import { formatCompactUsd, formatSignedPct, formatUsdPrecise } from "@/lib/format";
import {
  COINGECKO_ATTRIBUTION_URL,
  shortenAddress,
  solscanAccountUrl,
} from "@/lib/solana-config";

function verdictBadgeClasses(verdict: LongTailVerdict): string {
  if (verdict === "allow") {
    return "bg-[var(--yes-soft)] text-[var(--yes-text)] border-[var(--yes)]/30";
  }
  if (verdict === "caution") {
    return "bg-[var(--accent-soft)] text-[var(--accent-primary)] border-[var(--accent-primary)]/30";
  }
  return "bg-[var(--no-soft)] text-[var(--no-text)] border-[var(--no)]/35";
}

function verdictLabel(verdict: LongTailVerdict): string {
  if (verdict === "allow") return "Allow";
  if (verdict === "caution") return "Caution";
  return "Avoid";
}

function smartMoneyLabel(
  bias: LongTailScreenerAsset["assessment"]["smartMoneyBias"]
): { text: string; tone: string } {
  if (bias === "accumulating") {
    return { text: "Accumulating", tone: "text-[var(--yes-text)]" };
  }
  if (bias === "distributing") {
    return { text: "Distributing", tone: "text-[var(--no-text)]" };
  }
  if (bias === "balanced") {
    return { text: "Balanced", tone: "text-[var(--ink-secondary)]" };
  }
  return { text: "—", tone: "text-[var(--ink-muted)]" };
}

function formatTokenSpot(priceUsd: number): string {
  if (!Number.isFinite(priceUsd) || priceUsd <= 0) return "$0.00";
  if (priceUsd >= 1) return formatUsdPrecise(priceUsd);
  if (priceUsd >= 0.01) return `$${priceUsd.toFixed(4)}`;
  return `$${priceUsd.toFixed(6)}`;
}

export function LongTailRiskScreener() {
  const [payload, setPayload] = useState<CoinGeckoLongTailPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | LongTailVerdict>("all");
  const [expandedMint, setExpandedMint] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState<number>(0);

  const loadScreener = useCallback(() => {
    setLoading(true);
    setError(null);
    setRefreshNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/coingecko/longtail", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as CoinGeckoLongTailPayload;
      })
      .then((data) => {
        if (cancelled) return;
        setPayload(data);
        setError(
          data.ok
            ? null
            : "CoinGecko Solana onchain feed temporarily unavailable."
        );
      })
      .catch(() => {
        if (cancelled) return;
        setError("Failed to load CoinGecko Long-Tail Risk Screener.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshNonce]);

  const visibleAssets = useMemo(() => {
    const list = payload?.assets ?? [];
    if (filter === "all") return list;
    return list.filter((a) => a.assessment.verdict === filter);
  }, [payload, filter]);

  const summary = payload?.summary;

  return (
    <section
      aria-label="CoinGecko Solana Long-Tail Risk Screener"
      className="space-y-4"
    >
      {/* Header & Mode Strip */}
      <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-semibold text-[var(--ink-primary)]">
                Solana Long-Tail Risk Screener &amp; Calibration Log
              </h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-hairline)] font-mono-num text-xs text-[var(--ink-secondary)]">
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full ${
                    payload?.mode === "pro"
                      ? "bg-[var(--yes)]"
                      : "bg-[var(--accent-primary)]"
                  }`}
                />
                {payload?.mode === "pro"
                  ? "CoinGecko Analyst Live"
                  : payload?.mode === "public"
                    ? "Public Onchain Feed"
                    : "Syncing…"}
              </span>
            </div>
            <p className="text-sm text-[var(--ink-secondary)] max-w-3xl">
              Screens Solana long-tail DEX pools via CoinGecko Onchain API (megafilter,
              token security info, top-trader smart money, and 5m OHLCV realized volatility)
              to set deterministic <span translate="no">pm-AMM</span> fee floors and{" "}
              <span translate="no">kLP</span> vault exposure caps (hard-bounded at{" "}
              <span className="font-mono-num text-[var(--ink-primary)]">≤ 25%</span> on-chain).
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href={COINGECKO_ATTRIBUTION_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] underline-offset-4 hover:underline whitespace-nowrap"
            >
              <span>Data by CoinGecko API</span>
              <ExternalLink className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={() => void loadScreener()}
              disabled={loading}
              aria-label="Refresh CoinGecko risk screener"
              className="btn-crisp h-8 px-2.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--ink-primary)] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "motion-safe:animate-spin" : ""}`}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* 4-Stat Risk Summary Bar */}
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--border-hairline)] grid grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden">
          <div className="bg-[var(--bg-elevated)] px-4 py-3">
            <div className="text-xs text-[var(--ink-muted)]">Screened Solana assets</div>
            <div className="font-mono-num text-xl font-medium text-[var(--ink-primary)] mt-1">
              {summary ? summary.screenedCount : "—"}
            </div>
            <div className="font-mono-num text-xs text-[var(--ink-muted)] mt-0.5">
              {summary && summary.spoofedFilteredCount > 0
                ? `${summary.spoofedFilteredCount} spoof/wash pools filtered`
                : "Wash & spoof filter active"}
            </div>
          </div>

          <div className="bg-[var(--bg-elevated)] px-4 py-3">
            <div className="text-xs text-[var(--ink-muted)]">Risk decisions</div>
            <div className="font-mono-num text-xl font-medium mt-1 flex items-center gap-2">
              <span className="text-[var(--yes-text)]">
                {summary ? summary.allowCount : 0}
              </span>
              <span className="text-[var(--ink-muted)] text-sm">/</span>
              <span className="text-[var(--accent-primary)]">
                {summary ? summary.cautionCount : 0}
              </span>
              <span className="text-[var(--ink-muted)] text-sm">/</span>
              <span className="text-[var(--no-text)]">
                {summary ? summary.avoidCount : 0}
              </span>
            </div>
            <div className="text-xs text-[var(--ink-muted)] mt-0.5">
              Allow / Caution / Avoid
            </div>
          </div>

          <div className="bg-[var(--bg-elevated)] px-4 py-3">
            <div className="text-xs text-[var(--ink-muted)]">Avg 5m realized σ</div>
            <div className="font-mono-num text-xl font-medium text-[var(--ink-primary)] mt-1">
              {summary && summary.avgRealizedVolPct > 0
                ? `${summary.avgRealizedVolPct}%`
                : "—"}
            </div>
            <div className="text-xs text-[var(--ink-muted)] mt-0.5">
              Annualized OHLCV log returns
            </div>
          </div>

          <div className="bg-[var(--bg-elevated)] px-4 py-3">
            <div className="text-xs text-[var(--ink-muted)]">kLP Anchor hard cap</div>
            <div className="font-mono-num text-xl font-medium text-[var(--accent-primary)] mt-1">
              ≤ 25.0%
            </div>
            <div className="text-xs text-[var(--ink-muted)] mt-0.5">
              0% on Avoid · enforced on-chain
            </div>
          </div>
        </div>

        {/* Filter Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Filter by risk verdict"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)]"
          >
            {(
              [
                { id: "all", label: `All (${payload?.assets.length ?? 0})` },
                { id: "allow", label: `Allow (${summary?.allowCount ?? 0})` },
                { id: "caution", label: `Caution (${summary?.cautionCount ?? 0})` },
                { id: "avoid", label: `Avoid (${summary?.avoidCount ?? 0})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                role="tab"
                aria-selected={filter === pill.id}
                onClick={() => setFilter(pill.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-mono-num transition-colors duration-150 ${
                  filter === pill.id
                    ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] font-medium border border-[var(--border-strong)]"
                    : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] border border-transparent"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {payload?.endpointsUsed && payload.endpointsUsed.length > 0 && (
            <div className="text-xs font-mono-num text-[var(--ink-muted)]">
              {payload.endpointsUsed.length} CoinGecko Onchain endpoints active
            </div>
          )}
        </div>
      </div>

      {/* Screener Table */}
      <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden">
        {loading && !payload ? (
          <div className="p-10 flex items-center justify-center gap-2 text-sm text-[var(--ink-secondary)]">
            <Loader2 className="w-4 h-4 motion-safe:animate-spin" aria-hidden="true" />
            <span>Querying CoinGecko Onchain pools, security scores, top traders &amp; 5m OHLCV…</span>
          </div>
        ) : error && visibleAssets.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-sm text-[var(--no-text)]">{error}</p>
            <button
              type="button"
              onClick={() => void loadScreener()}
              className="btn-crisp h-8 px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs text-[var(--ink-primary)]"
            >
              Retry
            </button>
          </div>
        ) : visibleAssets.length === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--ink-secondary)]">
            No assets match this verdict filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[760px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--ink-muted)] bg-[var(--bg-elevated)]/60">
                  <th className="py-2.5 px-4 font-medium">Token / Pool</th>
                  <th className="py-2.5 px-3 font-medium text-right">Spot / 24h</th>
                  <th className="py-2.5 px-3 font-medium text-right">Liquidity / 24h Vol</th>
                  <th className="py-2.5 px-3 font-medium text-right">GT Score / Top-10</th>
                  <th className="py-2.5 px-3 font-medium text-right">5m σ / Smart Money</th>
                  <th className="py-2.5 px-3 font-medium text-right">pm-AMM Fee / kLP Cap</th>
                  <th className="py-2.5 px-4 font-medium text-right">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] text-sm">
                {visibleAssets.map((asset) => {
                  const isOpen = expandedMint === asset.mint;
                  const sm = smartMoneyLabel(asset.assessment.smartMoneyBias);
                  return (
                    <React.Fragment key={asset.mint}>
                      <tr
                        onClick={() =>
                          setExpandedMint(isOpen ? null : asset.mint)
                        }
                        className="hover:bg-[var(--bg-hover)]/70 cursor-pointer transition-colors duration-150"
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {asset.logoUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={asset.logoUrl}
                                alt=""
                                width={24}
                                height={24}
                                className="w-6 h-6 rounded-full object-cover shrink-0 bg-[var(--bg-elevated)]"
                              />
                            ) : (
                              <span className="w-6 h-6 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-hairline)] inline-flex items-center justify-center font-mono-num text-xs text-[var(--ink-secondary)] shrink-0">
                                {asset.symbol.slice(0, 2)}
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-medium text-[var(--ink-primary)] truncate">
                                  {asset.symbol}
                                </span>
                                <span className="text-xs px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--ink-muted)]">
                                  {asset.sourceBucket === "trending"
                                    ? "Trending"
                                    : "Core"}
                                </span>
                              </div>
                              <div className="text-xs text-[var(--ink-muted)] truncate">
                                {asset.dexName} · {shortenAddress(asset.mint, 4)}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono-num">
                          <div className="text-[var(--ink-primary)]">
                            {formatTokenSpot(asset.priceUsd)}
                          </div>
                          <div
                            className={`text-xs ${
                              asset.change24hPct >= 0
                                ? "text-[var(--yes-text)]"
                                : "text-[var(--no-text)]"
                            }`}
                          >
                            {formatSignedPct(asset.change24hPct, 1)}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono-num">
                          <div className="text-[var(--ink-primary)]">
                            {formatCompactUsd(asset.reserveUsd)}
                          </div>
                          <div className="text-xs text-[var(--ink-muted)]">
                            Vol {formatCompactUsd(asset.volume24hUsd)} (
                            {asset.assessment.volToLiqRatio.toFixed(1)}×)
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono-num">
                          <div className="text-[var(--ink-primary)]">
                            {asset.gtScore !== null
                              ? `${asset.gtScore.toFixed(1)}/100`
                              : "—"}
                          </div>
                          <div className="text-xs text-[var(--ink-muted)]">
                            {asset.top10HolderPct !== null
                              ? `Top-10 ${asset.top10HolderPct.toFixed(1)}%`
                              : "Top-10 —"}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono-num">
                          <div className="text-[var(--ink-primary)]">
                            σ {asset.annualizedVolPct}%
                          </div>
                          <div className={`text-xs font-sans ${sm.tone}`}>
                            {sm.text}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono-num">
                          <div className="text-[var(--ink-primary)]">
                            {(asset.assessment.recommendedFeeBps / 100).toFixed(2)}% fee
                          </div>
                          <div className="text-xs text-[var(--accent-primary)]">
                            Cap {(asset.assessment.maxKlpCapBps / 100).toFixed(1)}% kLP
                          </div>
                        </td>

                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border ${verdictBadgeClasses(
                                asset.assessment.verdict
                              )}`}
                            >
                              {asset.assessment.verdict === "allow" ? (
                                <CheckCircle2
                                  className="w-3 h-3"
                                  strokeWidth={1.75}
                                  aria-hidden="true"
                                />
                              ) : asset.assessment.verdict === "caution" ? (
                                <AlertTriangle
                                  className="w-3 h-3"
                                  strokeWidth={1.75}
                                  aria-hidden="true"
                                />
                              ) : (
                                <ShieldAlert
                                  className="w-3 h-3"
                                  strokeWidth={1.75}
                                  aria-hidden="true"
                                />
                              )}
                              <span>{verdictLabel(asset.assessment.verdict)}</span>
                            </span>
                            {isOpen ? (
                              <ChevronUp
                                className="w-3.5 h-3.5 text-[var(--ink-muted)]"
                                aria-hidden="true"
                              />
                            ) : (
                              <ChevronDown
                                className="w-3.5 h-3.5 text-[var(--ink-muted)]"
                                aria-hidden="true"
                              />
                            )}
                          </div>
                        </td>
                      </tr>

                      {isOpen && (
                        <tr className="bg-[var(--bg-elevated)]/70">
                          <td colSpan={7} className="px-4 py-3.5">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                              <div className="space-y-1.5">
                                <div className="font-medium text-[var(--ink-primary)] flex items-center gap-1.5">
                                  <ShieldCheck
                                    className="w-3.5 h-3.5 text-[var(--accent-primary)]"
                                    aria-hidden="true"
                                  />
                                  <span>Decision log (Score {asset.assessment.riskScore}/100)</span>
                                </div>
                                <ul className="space-y-1 text-[var(--ink-secondary)]">
                                  {asset.assessment.reasons.map((r, i) => (
                                    <li key={i}>• {r}</li>
                                  ))}
                                </ul>
                              </div>

                              <div className="space-y-1 font-mono-num text-[var(--ink-secondary)]">
                                <div className="font-sans font-medium text-[var(--ink-primary)]">
                                  Authority &amp; smart money audit
                                </div>
                                <div>
                                  Mint auth: {asset.mintAuthority} · Freeze auth:{" "}
                                  {asset.freezeAuthority}
                                </div>
                                <div>
                                  Holders:{" "}
                                  {asset.holdersCount !== null
                                    ? asset.holdersCount.toLocaleString("en-US")
                                    : "—"}
                                </div>
                                <div>
                                  Top-10 traders PnL:{" "}
                                  {asset.smartMoneyTopPnlUsd !== null
                                    ? formatCompactUsd(asset.smartMoneyTopPnlUsd)
                                    : "—"}
                                  {asset.smartMoneyBuyCount !== null &&
                                  asset.smartMoneySellCount !== null
                                    ? ` (${asset.smartMoneyBuyCount.toLocaleString("en-US")} buys / ${asset.smartMoneySellCount.toLocaleString("en-US")} sells)`
                                    : ""}
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <div className="font-medium text-[var(--ink-primary)]">
                                  On-chain verification links
                                </div>
                                <div className="flex flex-wrap items-center gap-3">
                                  <a
                                    href={asset.geckoTerminalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[var(--accent-primary)] hover:underline"
                                  >
                                    <span>GeckoTerminal pool</span>
                                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                  </a>
                                  <a
                                    href={solscanAccountUrl(asset.mint, "mainnet")}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:underline"
                                  >
                                    <span>Solscan mint</span>
                                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                  </a>
                                </div>
                                <div className="font-mono-num text-[var(--ink-muted)]">
                                  5m OHLCV candles: {asset.ohlcvSampleCount} samples
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
