"use client";

import React, { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { KindredMarket } from "@/data/markets";
import { formatCompactUsd } from "./KindredEmblem";

export interface MarketSourcesMeta {
  espn: { ok: boolean; count: number };
  coingecko: {
    ok: boolean;
    count: number;
    mode: "pro" | "public" | "fallback";
  };
  esports: { ok: boolean; count: number };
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
  const feed = market.liveFeed;
  if (feed.kind === "sports") {
    return feed.clockLabel.replace("·", "").replace(/\s+/g, " ").trim();
  }
  if (feed.kind === "tokens") {
    return market.totalDurationSec <= 3600 ? "1h sprint" : "Live sprint";
  }
  if (feed.kind === "poker") {
    return `${feed.playersRemaining} left`;
  }
  return feed.gameClock || "Live map";
}

function getBucketKey(market: KindredMarket): string {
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
  return `Updated ${mins}m ago`;
}

function formatSourceSummary(sources: MarketSourcesMeta | null): string {
  if (!sources) return "Connecting live feeds";
  const active: string[] = [];
  if (sources.espn.ok) active.push("ESPN");
  if (sources.coingecko.ok) active.push("CoinGecko");
  if (active.length === 0) return "Curated live slate";
  return `${active.join(" · ")} live`;
}

function formatSignedShortPct(val: number): string {
  const sign = val >= 0 ? "+" : "";
  return `${sign}${val.toFixed(1)}%`;
}

export function TodaySlate({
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

  if (slateItems.length === 0) return null;

  const sourceLabel = formatSourceSummary(sources);
  const updatedLabel = formatUpdatedAgo(updatedAt, nowMs);

  return (
    <section aria-label="Trending and today's slate" className="space-y-3">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--yes)] animate-live-dot" />
          <h2 className="text-sm font-medium text-[var(--ink-primary)]">
            Trending &amp; today&apos;s slate
          </h2>
        </div>

        <div className="flex items-center gap-2.5 text-xs text-[var(--ink-muted)]">
          <div className="flex items-center gap-1.5">
            <span className="text-[var(--ink-secondary)]">{sourceLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num">{updatedLabel}</span>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            aria-label="Refresh live slate"
            title="Refresh live data"
            className="btn-crisp h-7 w-7 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`}
              strokeWidth={1.5}
            />
          </button>
        </div>
      </div>

      {/* Compact Uniform-Height Horizontal Scrollable Cards */}
      <div className="flex items-stretch gap-3 overflow-x-auto pb-1">
        {slateItems.map((market) => {
          const leagueLabel = getLeagueBadge(market);
          const clockStatus = getClockStatus(market);
          const yesCents = (market.yesProb * 100).toFixed(1);
          const noCents = ((1 - market.yesProb) * 100).toFixed(1);
          const feed = market.liveFeed;

          return (
            <button
              key={market.id}
              type="button"
              onClick={() => onSelectMarket(market.id)}
              className="w-64 shrink-0 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] p-3.5 text-left flex flex-col justify-between gap-2.5 transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
            >
              {/* Top Row: Status Dot + League + Clock */}
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      market.status === "live"
                        ? "bg-[var(--yes)] animate-live-dot"
                        : "bg-[var(--kindred-wolf)]"
                    }`}
                  />
                  <span className="text-[var(--ink-secondary)] font-medium truncate">
                    {leagueLabel}
                  </span>
                </span>
                <span className="font-mono-num text-[var(--ink-muted)] shrink-0 truncate max-w-28">
                  {clockStatus}
                </span>
              </div>

              {/* Middle Row: Matchup / Pair */}
              <div className="min-w-0 space-y-0.5">
                {feed.kind === "sports" && (
                  <>
                    <div className="font-mono-num text-sm font-medium text-[var(--ink-primary)] truncate">
                      {market.status === "vault" &&
                      feed.homeTeam.score === 0 &&
                      feed.awayTeam.score === 0
                        ? `${feed.homeTeam.code} vs ${feed.awayTeam.code}`
                        : `${feed.homeTeam.code} ${feed.homeTeam.score} – ${feed.awayTeam.score} ${feed.awayTeam.code}`}
                    </div>
                    <div className="text-xs text-[var(--ink-muted)] truncate">
                      {feed.homeTeam.name} vs {feed.awayTeam.name}
                    </div>
                  </>
                )}

                {feed.kind === "tokens" && (
                  <>
                    <div className="font-mono-num text-sm font-medium text-[var(--ink-primary)] truncate">
                      <span>{feed.assetA.symbol} </span>
                      <span
                        className={
                          feed.assetA.changePct >= 0
                            ? "text-[var(--yes-text)]"
                            : "text-[var(--no-text)]"
                        }
                      >
                        {formatSignedShortPct(feed.assetA.changePct)}
                      </span>
                      <span className="text-[var(--ink-muted)] font-sans font-normal">
                        {" "}
                        vs{" "}
                      </span>
                      <span>{feed.assetB.symbol} </span>
                      <span
                        className={
                          feed.assetB.changePct >= 0
                            ? "text-[var(--yes-text)]"
                            : "text-[var(--no-text)]"
                        }
                      >
                        {formatSignedShortPct(feed.assetB.changePct)}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--ink-muted)] truncate">
                      {feed.dexVenue.split("·")[0]?.trim() || "Solana DEX"}
                    </div>
                  </>
                )}

                {feed.kind === "poker" && (
                  <>
                    <div className="font-mono-num text-sm font-medium text-[var(--ink-primary)] truncate">
                      {feed.eventSeries.split("·")[0]?.trim() || "WSOP Paradise"}
                    </div>
                    <div className="text-xs text-[var(--ink-muted)] truncate">
                      {feed.featuredPlayer} · {feed.chipStack}
                    </div>
                  </>
                )}

                {feed.kind === "esports" && (
                  <>
                    <div className="font-mono-num text-sm font-medium text-[var(--ink-primary)] truncate">
                      {feed.teamA.name} {feed.teamA.kills} – {feed.teamB.kills}{" "}
                      {feed.teamB.name}
                    </div>
                    <div className="text-xs text-[var(--ink-muted)] truncate">
                      {feed.tournament}
                    </div>
                  </>
                )}
              </div>

              {/* Bottom Row: Inline Yes/No Odds + Quiet Volume */}
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)] font-mono-num text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[var(--yes-text)] font-medium">
                    Yes {yesCents}¢
                  </span>
                  <span className="text-[var(--no-text)] font-medium">
                    No {noCents}¢
                  </span>
                </div>
                <span className="text-[var(--ink-muted)] shrink-0">
                  {formatCompactUsd(market.volumeUsdc)}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
