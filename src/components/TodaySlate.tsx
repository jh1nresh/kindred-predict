"use client";

import React, { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { KindredMarket } from "@/data/markets";
import {
  formatCompactUsd,
  formatSignedPct,
  safeNumber,
  safeProb,
} from "@/lib/format";

export interface MarketSourcesMeta {
  espn: { ok: boolean; count: number };
  coingecko: {
    ok: boolean;
    count: number;
    mode: "pro" | "public" | "fallback";
  };
  esports: { ok: boolean; count: number };
  polymarket?: { ok: boolean; matched: number };
}

interface TodaySlateProps {
  markets: KindredMarket[];
  sources: MarketSourcesMeta | null;
  updatedAt: string | null;
  isRefreshing: boolean;
  onRefresh: () => void;
  onSelectMarket: (marketId: string) => void;
}

function getLeagueBadge(market: KindredMarket): string {
  if (market.isOnchain) return "On-chain";
  if (market.league) return market.league;
  if (market.liveFeed.kind === "sports") {
    const raw = market.liveFeed.league.toUpperCase();
    if (raw.includes("NBA")) return "NBA";
    if (raw.includes("NHL")) return "NHL";
    if (raw.includes("NFL")) return "NFL";
    if (raw.includes("PREMIER") || raw.includes("EPL")) return "EPL";
    return market.categoryLabel;
  }
  if (market.liveFeed.kind === "tokens") {
    return market.categoryLabel.toLowerCase().includes("rwa")
      ? "RWA"
      : "Solana DEX";
  }
  if (market.liveFeed.kind === "poker") return "WSOP";
  return "Esports";
}

function getClockStatus(market: KindredMarket): string {
  if (market.isOnchain) {
    return market.onchainNetwork === "mainnet" ? "Mainnet" : "Devnet";
  }
  const feed = market.liveFeed;
  if (feed.kind === "sports") {
    return feed.clockLabel.replace("·", "").replace(/\s+/g, " ").trim();
  }
  if (feed.kind === "tokens") {
    return market.totalDurationSec <= 3600 ? "1h sprint" : "Live sprint";
  }
  if (feed.kind === "poker") {
    const rem = Math.max(0, Math.floor(safeNumber(feed.playersRemaining, 0)));
    return `${rem} left`;
  }
  return feed.gameClock || "Live map";
}

function getBucketKey(market: KindredMarket): string {
  if (market.isOnchain) return "On-chain";
  const league = getLeagueBadge(market);
  if (league === "NBA" || league === "NHL" || league === "NFL") return league;
  if (market.category === "tokens") return "Solana DEX";
  if (market.category === "poker") return "WSOP";
  if (market.category === "esports") return "Esports";
  return "Other";
}

function formatUpdatedAgo(
  updatedAt: string | null,
  nowMs: number | null
): string {
  if (!updatedAt) return "Syncing";
  if (nowMs === null) return "Updated just now";
  const parsed = Date.parse(updatedAt);
  if (Number.isNaN(parsed)) return "Updated just now";
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 5) return "Updated just now";
  if (diffSec < 60) return `Updated ${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Updated ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Updated ${hrs}h ago`;
  return `Updated ${Math.floor(hrs / 24)}d ago`;
}

function formatSlateRightMeta(market: KindredMarket): string {
  if (market.isOnchain) {
    return market.volumeUsdc > 0
      ? `Vault ${formatCompactUsd(market.volumeUsdc)}`
      : "On-chain";
  }
  if (
    market.externalRef?.volumeUsd !== undefined &&
    market.externalRef.volumeUsd > 0
  ) {
    return `Poly ${formatCompactUsd(market.externalRef.volumeUsd)}`;
  }
  if (market.dataSource === "coingecko" && market.volumeUsdc > 0) {
    return `DEX ${formatCompactUsd(market.volumeUsdc)}`;
  }
  return "Paper · Ref";
}

function formatSourceSummary(sources: MarketSourcesMeta | null): string {
  if (!sources) return "Connecting live feeds";
  const active: string[] = [];
  if (sources.espn.ok) active.push("ESPN");
  if (sources.coingecko.ok) active.push("CoinGecko");
  if (sources.polymarket?.ok) active.push("Polymarket");
  if (active.length === 0) return "On-chain · Live feeds";
  return `${active.join(" · ")} live`;
}

export const TodaySlate = React.memo(function TodaySlate({
  markets,
  sources,
  updatedAt,
  isRefreshing,
  onRefresh,
  onSelectMarket,
}: TodaySlateProps) {
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  // Round-robin select up to 8 trending/live items across leagues & verticals
  const slateItems = useMemo(() => {
    const preferred = markets.filter((m) => m.trending || m.status === "live");
    const pool = preferred.length >= 4 ? preferred : markets;

    const bucketOrder = [
      "On-chain",
      "NBA",
      "Solana DEX",
      "NHL",
      "NFL",
      "WSOP",
      "Esports",
      "Other",
    ];
    const buckets = new Map<string, KindredMarket[]>();
    for (const key of bucketOrder) {
      buckets.set(key, []);
    }

    for (const m of pool) {
      const key = getBucketKey(m);
      const list = buckets.get(key) ?? [];
      list.push(m);
      buckets.set(key, list);
    }

    // Within each bucket prioritize live status, then trending, then volume
    for (const list of buckets.values()) {
      list.sort((a, b) => {
        const liveDiff =
          (b.status === "live" ? 1 : 0) - (a.status === "live" ? 1 : 0);
        if (liveDiff !== 0) return liveDiff;
        const trendDiff = (b.trending ? 1 : 0) - (a.trending ? 1 : 0);
        if (trendDiff !== 0) return trendDiff;
        return b.volumeUsdc - a.volumeUsdc;
      });
    }

    const picked: KindredMarket[] = [];
    const seen = new Set<string>();
    let added = true;

    while (picked.length < 8 && added) {
      added = false;
      for (const key of bucketOrder) {
        if (picked.length >= 8) break;
        const list = buckets.get(key);
        if (list && list.length > 0) {
          const next = list.shift();
          if (next && !seen.has(next.id)) {
            seen.add(next.id);
            picked.push(next);
            added = true;
          }
        }
      }
    }

    return picked;
  }, [markets]);

  const sourceLabel = formatSourceSummary(sources);
  const updatedLabel = formatUpdatedAgo(updatedAt, nowMs);

  return (
    <section aria-label="Trending and today's slate" className="space-y-3">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--yes)] animate-live-dot shrink-0" />
          <h2 className="text-sm font-medium text-[var(--ink-primary)] truncate">
            Trending &amp; today&apos;s slate
          </h2>
        </div>

        <div className="flex items-center gap-2.5 text-xs text-[var(--ink-muted)] shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[var(--ink-secondary)] whitespace-nowrap">{sourceLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num whitespace-nowrap">{updatedLabel}</span>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            aria-label="Refresh live slate"
            title="Refresh live data"
            className="btn-crisp h-10 w-10 sm:h-7 sm:w-7 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin-crisp" : ""}`}
              strokeWidth={1.5}
            />
          </button>
        </div>
      </div>

      {/* Compact Uniform-Height Horizontal Scrollable Cards */}
      <div className="min-h-34">
      {slateItems.length === 0 ? (
        <div className="h-32 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-sm font-medium text-[var(--ink-primary)]">
              No live markets in today&apos;s slate
            </div>
            <div className="text-xs text-[var(--ink-muted)]">
              Refresh to sync live ESPN scoreboards and Solana token sprints.
            </div>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="btn-crisp h-8 px-3 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-medium text-[var(--ink-primary)] disabled:opacity-50"
          >
            Refresh slate
          </button>
        </div>
      ) : (
      <div className="flex items-stretch gap-3 overflow-x-auto pb-2 scroll-strip snap-x snap-proximity">
        {slateItems.map((market) => {
          const leagueLabel = getLeagueBadge(market);
          const clockStatus = getClockStatus(market);
          const prob = safeProb(market.yesProb, 0.5);
          const yesCents = (prob * 100).toFixed(1);
          const noCents = ((1 - prob) * 100).toFixed(1);
          const feed = market.liveFeed;

          return (
            <button
              key={market.id}
              type="button"
              onClick={() => onSelectMarket(market.id)}
              className="btn-crisp snap-start w-64 h-32 shrink-0 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] p-3.5 text-left flex flex-col justify-between gap-2.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
            >
              {/* Top Row: Status Dot + League + Clock */}
              <div className="flex items-center justify-between gap-2 text-xs w-full min-w-0">
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      market.isOnchain
                        ? "bg-[var(--kindred-lamb)]"
                        : market.status === "live"
                          ? "bg-[var(--yes)] animate-live-dot"
                          : "bg-[var(--kindred-wolf)]"
                    }`}
                  />
                  <span
                    title={leagueLabel}
                    className="text-[var(--ink-secondary)] font-medium truncate"
                  >
                    {leagueLabel}
                  </span>
                </span>
                <span
                  title={clockStatus}
                  className="font-mono-num text-[var(--ink-muted)] shrink-0 truncate max-w-28"
                >
                  {clockStatus}
                </span>
              </div>

              {/* Middle Row: Matchup / Pair */}
              <div className="w-full min-w-0 space-y-0.5">
                {market.isOnchain ? (
                  <>
                    <div
                      title={market.question}
                      className="text-sm font-medium text-[var(--ink-primary)] truncate"
                    >
                      {market.question}
                    </div>
                    <div className="text-xs text-[var(--ink-muted)] truncate">
                      pm-AMM · 2.00% fee
                    </div>
                  </>
                ) : (
                  <>
                {feed.kind === "sports" && (
                  <>
                    <div
                      title={`${feed.homeTeam.code} ${safeNumber(feed.homeTeam.score)} – ${safeNumber(feed.awayTeam.score)} ${feed.awayTeam.code}`}
                      className="font-mono-num text-sm font-medium text-[var(--ink-primary)] truncate"
                    >
                      {market.status === "vault" &&
                      safeNumber(feed.homeTeam.score) === 0 &&
                      safeNumber(feed.awayTeam.score) === 0
                        ? `${feed.homeTeam.code} vs ${feed.awayTeam.code}`
                        : `${feed.homeTeam.code} ${safeNumber(feed.homeTeam.score)} – ${safeNumber(feed.awayTeam.score)} ${feed.awayTeam.code}`}
                    </div>
                    <div
                      title={`${feed.homeTeam.name} vs ${feed.awayTeam.name}`}
                      className="text-xs text-[var(--ink-muted)] truncate"
                    >
                      {feed.homeTeam.name} vs {feed.awayTeam.name}
                    </div>
                  </>
                )}

                {feed.kind === "tokens" && (
                  <>
                    <div
                      title={`${feed.assetA.symbol} ${formatSignedPct(feed.assetA.changePct, 1)} vs ${feed.assetB.symbol} ${formatSignedPct(feed.assetB.changePct, 1)}`}
                      className="flex items-center gap-1 font-mono-num text-sm font-medium text-[var(--ink-primary)] min-w-0"
                    >
                      <span className="truncate max-w-16">{feed.assetA.symbol}</span>
                      <span
                        className={`shrink-0 ${
                          safeNumber(feed.assetA.changePct) >= 0
                            ? "text-[var(--yes-text)]"
                            : "text-[var(--no-text)]"
                        }`}
                      >
                        {formatSignedPct(feed.assetA.changePct, 1)}
                      </span>
                      <span className="text-[var(--ink-muted)] font-sans font-normal shrink-0">
                        vs
                      </span>
                      <span className="truncate max-w-16">{feed.assetB.symbol}</span>
                      <span
                        className={`shrink-0 ${
                          safeNumber(feed.assetB.changePct) >= 0
                            ? "text-[var(--yes-text)]"
                            : "text-[var(--no-text)]"
                        }`}
                      >
                        {formatSignedPct(feed.assetB.changePct, 1)}
                      </span>
                    </div>
                    <div
                      title={feed.dexVenue}
                      className="text-xs text-[var(--ink-muted)] truncate"
                    >
                      {feed.dexVenue.split("·")[0]?.trim() || "Solana DEX"}
                    </div>
                  </>
                )}

                {feed.kind === "poker" && (
                  <>
                    <div
                      title={feed.eventSeries}
                      className="font-mono-num text-sm font-medium text-[var(--ink-primary)] truncate"
                    >
                      {feed.eventSeries.split("·")[0]?.trim() || "WSOP Paradise"}
                    </div>
                    <div
                      title={`${feed.featuredPlayer} · ${feed.chipStack}`}
                      className="text-xs text-[var(--ink-muted)] truncate"
                    >
                      {feed.featuredPlayer || "Feature table"} · {feed.chipStack || "—"}
                    </div>
                  </>
                )}

                {feed.kind === "esports" && (
                  <>
                    <div
                      title={`${feed.teamA.name} ${safeNumber(feed.teamA.kills)} – ${safeNumber(feed.teamB.kills)} ${feed.teamB.name}`}
                      className="font-mono-num text-sm font-medium text-[var(--ink-primary)] truncate"
                    >
                      {feed.teamA.name} {safeNumber(feed.teamA.kills)} –{" "}
                      {safeNumber(feed.teamB.kills)} {feed.teamB.name}
                    </div>
                    <div
                      title={feed.tournament}
                      className="text-xs text-[var(--ink-muted)] truncate"
                    >
                      {feed.tournament}
                    </div>
                  </>
                )}
                  </>
                )}
              </div>

              {/* Bottom Row: Inline Yes/No Odds + Quiet Volume */}
              <div className="w-full flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)] font-mono-num text-xs">
                <div className="flex items-center gap-2 min-w-0 whitespace-nowrap">
                  <span className="text-[var(--yes-text)] font-medium">
                    Yes {yesCents}¢
                  </span>
                  <span className="text-[var(--no-text)] font-medium">
                    No {noCents}¢
                  </span>
                </div>
                <span className="text-[var(--ink-muted)] shrink-0 whitespace-nowrap">
                  {formatSlateRightMeta(market)}
                </span>
              </div>
            </button>
          );
        })}
      </div>
      )}
      </div>
    </section>
  );
});
