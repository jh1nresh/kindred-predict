"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Search } from "lucide-react";
import {
  INITIAL_MARKETS,
  KindredMarket,
} from "@/data/markets";
import { dynamicLiquidity } from "@/lib/pm-amm";
import { TopNav } from "./TopNav";
import { DualityBar } from "./DualityBar";
import { LiveStage } from "./LiveStage";
import { ArenaCharts } from "./ArenaCharts";
import { TradeTicket, UserPosition } from "./TradeTicket";
import { CreateMarketModal } from "./CreateMarketModal";
import { formatCompactUsd, formatCountdown } from "./KindredEmblem";
import { MarketSourcesMeta, TodaySlate } from "./TodaySlate";

type FilterKey =
  | "all"
  | "NBA"
  | "NHL"
  | "NFL"
  | "tokens"
  | "poker"
  | "esports"
  | "vault";

interface MarketsApiResponse {
  markets: KindredMarket[];
  sources: MarketSourcesMeta;
  updatedAt: string;
}

interface SportsSummaryResponse {
  plays: { clock: string; text: string; deltaSide: "YES" | "NO" | "NEUTRAL" }[];
  winProbHistory?: { t: string; yesProb: number }[];
  updatedAt: string;
}

function matchesLeagueFilter(
  market: KindredMarket,
  league: "NBA" | "NHL" | "NFL"
): boolean {
  if (market.league === league) return true;
  if (market.categoryLabel.toUpperCase().includes(league)) return true;
  if (
    market.liveFeed.kind === "sports" &&
    market.liveFeed.league.toUpperCase().includes(league)
  ) {
    return true;
  }
  return false;
}

function mergeIncomingMarkets(
  prev: KindredMarket[],
  incoming: KindredMarket[],
  customIds: Set<string>,
  tradedIds: Set<string>,
  activeMarketId: string | null
): KindredMarket[] {
  const prevById = new Map(prev.map((m) => [m.id, m]));
  const incomingIds = new Set(incoming.map((m) => m.id));

  // Always preserve custom user-created markets at the front
  const customMarkets = prev.filter((m) => customIds.has(m.id));

  const mergedIncoming = incoming.map((inc) => {
    const existing = prevById.get(inc.id);
    if (!existing) return inc;

    let mergedFeed = inc.liveFeed;
    if (
      existing.liveFeed.kind === "sports" &&
      inc.liveFeed.kind === "sports" &&
      existing.liveFeed.playByPlay.length > inc.liveFeed.playByPlay.length
    ) {
      mergedFeed = {
        ...inc.liveFeed,
        playByPlay: existing.liveFeed.playByPlay,
      };
    }

    const hasUserTrade = tradedIds.has(inc.id);
    const mergedHistory =
      existing.history.length > inc.history.length
        ? existing.history
        : inc.history;

    return {
      ...existing,
      ...inc,
      liveFeed: mergedFeed,
      history: mergedHistory,
      yesProb: hasUserTrade ? existing.yesProb : inc.yesProb,
      recentFills: hasUserTrade ? existing.recentFills : inc.recentFills,
      volumeUsdc: Math.max(existing.volumeUsdc, inc.volumeUsdc),
    };
  });

  // Never evict an open active market if it rotated off the scoreboard
  const preservedActive =
    activeMarketId &&
    !customIds.has(activeMarketId) &&
    !incomingIds.has(activeMarketId)
      ? prevById.get(activeMarketId)
      : undefined;

  return preservedActive
    ? [...customMarkets, preservedActive, ...mergedIncoming]
    : [...customMarkets, ...mergedIncoming];
}

const SETTLED_24H_OFFSET_USDC = 1_300_000;
const BASE_OPEN_INTEREST_USDC = 4_200_000;

function getShortMarketTitle(market: KindredMarket): string {
  if (market.liveFeed.kind === "sports") {
    return `${market.liveFeed.homeTeam.code} vs ${market.liveFeed.awayTeam.code}`;
  }
  if (market.liveFeed.kind === "tokens") {
    return `${market.liveFeed.assetA.symbol} vs ${market.liveFeed.assetB.symbol}`;
  }
  if (market.liveFeed.kind === "esports") {
    return `${market.liveFeed.teamA.name} vs ${market.liveFeed.teamB.name}`;
  }
  if (market.liveFeed.kind === "poker") {
    return "WSOP Table 1";
  }
  return market.categoryLabel;
}

function getLiveContextLine(market: KindredMarket): string {
  const feed = market.liveFeed;
  if (feed.kind === "sports") {
    if (market.status === "vault") {
      return `${feed.league} · ${feed.clockLabel}`;
    }
    return `${feed.homeTeam.code} ${feed.homeTeam.score} – ${feed.awayTeam.score} ${feed.awayTeam.code} · ${feed.clockLabel}`;
  }
  if (feed.kind === "tokens") {
    const aSign = feed.assetA.changePct >= 0 ? "+" : "";
    const bSign = feed.assetB.changePct >= 0 ? "+" : "";
    return `${feed.assetA.symbol} ${aSign}${feed.assetA.changePct.toFixed(2)}% vs ${feed.assetB.symbol} ${bSign}${feed.assetB.changePct.toFixed(2)}% · σ ${feed.realizedVolPct}%`;
  }
  if (feed.kind === "poker") {
    return `${feed.blinds} · Pot ${feed.potChips} · ${feed.playersRemaining} left`;
  }
  return `${feed.teamA.name} ${feed.teamA.kills} – ${feed.teamB.kills} ${feed.teamB.name} · ${feed.gameClock}`;
}

function buildSmoothPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`;
  if (points.length === 2) {
    return `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)} L${points[1].x.toFixed(1)},${points[1].y.toFixed(1)}`;
  }

  let d = `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
}

export function KindredApp() {
  const [markets, setMarkets] = useState<KindredMarket[]>(INITIAL_MARKETS);
  const [activeMarketId, setActiveMarketId] = useState<string | null>(null);
  const [selectedSide, setSelectedSide] = useState<"YES" | "NO">("YES");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [network, setNetwork] = useState<"devnet" | "mainnet">("devnet");
  const [liveSim, setLiveSim] = useState<boolean>(true);
  const [walletConnected, setWalletConnected] = useState<boolean>(true);
  const [usdcBalance, setUsdcBalance] = useState<number>(12500);
  const [positions, setPositions] = useState<UserPosition[]>([]);
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [sources, setSources] = useState<MarketSourcesMeta | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const customMarketIdsRef = useRef<Set<string>>(new Set());
  const tradedMarketIdsRef = useRef<Set<string>>(new Set());
  const activeMarketIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeMarketIdRef.current = activeMarketId;
  }, [activeMarketId]);

  const fetchLiveMarkets = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/markets", {
        cache: "no-store",
        signal,
      });
      if (!res.ok) return;
      const data = (await res.json()) as Partial<MarketsApiResponse>;
      if (Array.isArray(data.markets) && data.markets.length > 0) {
        const incomingMarkets = data.markets;
        setMarkets((prev) =>
          mergeIncomingMarkets(
            prev,
            incomingMarkets,
            customMarketIdsRef.current,
            tradedMarketIdsRef.current,
            activeMarketIdRef.current
          )
        );
      }
      if (data.sources) {
        setSources(data.sources);
      }
      if (typeof data.updatedAt === "string") {
        setUpdatedAt(data.updatedAt);
      }
    } catch {
      // Keep current markets gracefully if aborted or offline
    }
  }, []);

  const handleManualRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await fetchLiveMarkets();
    } finally {
      setIsRefreshing(false);
    }
  }, [fetchLiveMarkets]);

  // Fetch live /api/markets on mount and auto-refresh every 30 seconds
  useEffect(() => {
    const controller = new AbortController();
    void fetchLiveMarkets(controller.signal);
    const interval = setInterval(() => {
      void fetchLiveMarkets();
    }, 30_000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [fetchLiveMarkets]);

  // 1-second live countdown tick
  useEffect(() => {
    if (!liveSim) return;
    const timer = setInterval(() => {
      setMarkets((prev) =>
        prev.map((m) =>
          m.status === "live" && m.remainingSec > 10
            ? { ...m, remainingSec: m.remainingSec - 1 }
            : m
        )
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [liveSim]);

  // Subtle live odds & token sprint ticks every 3s
  useEffect(() => {
    if (!liveSim) return;
    const ticker = setInterval(() => {
      setMarkets((prev) =>
        prev.map((m) => {
          if (m.status !== "live") return m;
          const jitter = (Math.random() - 0.5) * 0.008;
          const nextProb = Math.min(0.94, Math.max(0.06, m.yesProb + jitter));
          let nextFeed = m.liveFeed;
          if (m.liveFeed.kind === "tokens" && m.dataSource !== "coingecko") {
            const dA = (Math.random() - 0.48) * 0.12;
            const dB = (Math.random() - 0.48) * 0.12;
            const nextA = Number((m.liveFeed.assetA.changePct + dA).toFixed(2));
            const nextB = Number((m.liveFeed.assetB.changePct + dB).toFixed(2));
            nextFeed = {
              ...m.liveFeed,
              assetA: {
                ...m.liveFeed.assetA,
                changePct: nextA,
                series: [...m.liveFeed.assetA.series.slice(-11), nextA],
              },
              assetB: {
                ...m.liveFeed.assetB,
                changePct: nextB,
                series: [...m.liveFeed.assetB.series.slice(-11), nextB],
              },
            };
          }
          return {
            ...m,
            yesProb: nextProb,
            liveFeed: nextFeed,
          };
        })
      );
    }, 3000);
    return () => clearInterval(ticker);
  }, [liveSim]);

  const activeMarket = activeMarketId
    ? markets.find((m) => m.id === activeMarketId) ?? null
    : null;

  // Fetch live ESPN play-by-play and win-probability history while viewing an ESPN arena
  const activeEspnId = activeMarket?.id ?? null;
  const activeEspnSport = activeMarket?.espnSport ?? null;
  const activeEspnLeague = activeMarket?.espnLeague ?? null;
  const activeEspnEventId = activeMarket?.espnEventId ?? null;

  useEffect(() => {
    if (
      !activeEspnId ||
      !activeEspnSport ||
      !activeEspnLeague ||
      !activeEspnEventId
    ) {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    const loadSportsSummary = async () => {
      try {
        const params = new URLSearchParams({
          sport: activeEspnSport,
          league: activeEspnLeague,
          event: activeEspnEventId,
        });
        const res = await fetch(`/api/sports/summary?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as Partial<SportsSummaryResponse>;
        if (cancelled) return;

        const plays = Array.isArray(data.plays) ? data.plays : [];
        const winProbHistory = Array.isArray(data.winProbHistory)
          ? data.winProbHistory
          : [];

        if (plays.length === 0 && winProbHistory.length < 2) return;

        setMarkets((prev) =>
          prev.map((m) => {
            if (m.id !== activeEspnId) return m;
            const nextFeed =
              m.liveFeed.kind === "sports" && plays.length > 0
                ? { ...m.liveFeed, playByPlay: plays }
                : m.liveFeed;
            const nextHistory =
              winProbHistory.length >= 2 ? winProbHistory : m.history;
            const latestProb =
              winProbHistory.length >= 2 &&
              !tradedMarketIdsRef.current.has(m.id)
                ? Math.min(
                    0.95,
                    Math.max(
                      0.05,
                      winProbHistory[winProbHistory.length - 1].yesProb
                    )
                  )
                : m.yesProb;

            return {
              ...m,
              liveFeed: nextFeed,
              history: nextHistory,
              yesProb: latestProb,
            };
          })
        );
      } catch {
        // Keep existing play-by-play gracefully
      }
    };

    loadSportsSummary();
    const interval = setInterval(loadSportsSummary, 25_000);
    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(interval);
    };
  }, [activeEspnId, activeEspnSport, activeEspnLeague, activeEspnEventId]);

  const featuredMarket =
    markets.find((m) => m.featured && m.status === "live") ??
    markets.find((m) => m.featured) ??
    markets.find((m) => m.status === "live") ??
    markets[0];

  const venueStats = useMemo(() => {
    const activeVolume = markets.reduce((sum, m) => sum + m.volumeUsdc, 0);
    const total24hVolume = activeVolume + SETTLED_24H_OFFSET_USDC;
    const activeDepth = markets.reduce(
      (sum, m) =>
        sum + dynamicLiquidity(m.initialL, m.remainingSec, m.totalDurationSec),
      0
    );
    const liveCount = markets.filter((m) => m.status === "live").length;
    const vaultCount = markets.filter((m) => m.status === "vault").length;

    return {
      total24hVolume,
      openInterest: BASE_OPEN_INTEREST_USDC,
      activeDepth,
      totalCount: markets.length,
      liveCount,
      vaultCount,
    };
  }, [markets]);

  const liveFlowItems = useMemo(() => {
    const flattened = markets.flatMap((m) =>
      m.recentFills.map((fill, idx) => ({
        ...fill,
        marketId: m.id,
        shortTitle: getShortMarketTitle(m),
        sortRank: idx,
      }))
    );
    return flattened
      .sort((a, b) => a.sortRank - b.sortRank || b.usdc - a.usdc)
      .slice(0, 8);
  }, [markets]);

  const filteredMarkets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return markets.filter((m) => {
      if (filter === "vault" && m.status !== "vault") return false;
      if (filter === "NBA" && !matchesLeagueFilter(m, "NBA")) return false;
      if (filter === "NHL" && !matchesLeagueFilter(m, "NHL")) return false;
      if (filter === "NFL" && !matchesLeagueFilter(m, "NFL")) return false;
      if (
        (filter === "tokens" || filter === "poker" || filter === "esports") &&
        m.category !== filter
      ) {
        return false;
      }
      if (!q) return true;
      const hay = [
        m.question,
        m.categoryLabel,
        m.league ?? "",
        m.lambLabel,
        m.wolfLabel,
        getShortMarketTitle(m),
        getLiveContextLine(m),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [markets, filter, searchQuery]);

  const switcherMarkets = useMemo(() => {
    const base = markets.slice(0, 7);
    if (activeMarket && !base.some((m) => m.id === activeMarket.id)) {
      return [activeMarket, ...base.slice(0, 6)];
    }
    return base;
  }, [markets, activeMarket]);

  const handleOpenArena = (marketId: string, side?: "YES" | "NO") => {
    setActiveMarketId(marketId);
    if (side) setSelectedSide(side);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleGoLobby = () => {
    setActiveMarketId(null);
    if (filter === "vault") setFilter("all");
  };

  const handleGoLiquidity = () => {
    setActiveMarketId(null);
    setFilter("vault");
  };

  const handleExecuteTrade = (params: {
    side: "YES" | "NO";
    usdcIn: number;
    sharesOut: number;
    newYesProb: number;
    avgPrice: number;
  }) => {
    if (!activeMarket) return;
    tradedMarketIdsRef.current.add(activeMarket.id);
    setUsdcBalance((b) => Math.max(0, b - params.usdcIn));

    setMarkets((prev) =>
      prev.map((m) => {
        if (m.id !== activeMarket.id) return m;
        const fillPriceCents =
          (params.side === "YES" ? params.newYesProb : 1 - params.newYesProb) *
          100;
        return {
          ...m,
          yesProb: params.newYesProb,
          volumeUsdc: m.volumeUsdc + params.usdcIn,
          history: [
            ...m.history.slice(-11),
            { t: "Fill", yesProb: params.newYesProb },
          ],
          recentFills: [
            {
              id: `fill-${Date.now()}`,
              side: params.side,
              wallet: "7xKp...9mQz",
              usdc: params.usdcIn,
              priceCents: fillPriceCents,
              timeAgo: "Now",
            },
            ...m.recentFills.slice(0, 9),
          ],
        };
      })
    );

    setPositions((prev) => [
      {
        marketId: activeMarket.id,
        question: activeMarket.question,
        side: params.side,
        shares: params.sharesOut,
        costUsdc: params.usdcIn,
        avgPrice: params.avgPrice,
      },
      ...prev,
    ]);
  };

  const handleCreateMarket = (newMarket: KindredMarket) => {
    customMarketIdsRef.current.add(newMarket.id);
    setMarkets((prev) => [newMarket, ...prev]);
    setActiveMarketId(newMarket.id);
    setSelectedSide("YES");
  };

  return (
    <div className="min-h-screen flex flex-col">
      <TopNav
        activeView={activeMarket ? "arena" : "lobby"}
        activeNavSection={filter === "vault" ? "liquidity" : "markets"}
        onGoLobby={handleGoLobby}
        onGoLiquidity={handleGoLiquidity}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        network={network}
        onToggleNetwork={setNetwork}
        walletConnected={walletConnected}
        usdcBalance={usdcBalance}
        onToggleWallet={() => setWalletConnected((v) => !v)}
        onOpenCreate={() => setCreateOpen(true)}
      />

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
        {!activeMarket ? (
          /* ===================== INSTITUTIONAL LOBBY VIEW ===================== */
          <div className="space-y-6">
            {/* Top 4-Stat Institutional Venue Bar (Numbers Only) */}
            <section
              aria-label="Exchange summary"
              className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)]"
            >
              <div className="px-5 py-4">
                <div className="text-xs text-[var(--ink-muted)]">24h volume</div>
                <div className="font-mono-num text-2xl font-medium text-[var(--ink-primary)] mt-1 leading-none">
                  ${(venueStats.total24hVolume / 1_000_000).toFixed(1)}M
                </div>
                <div className="font-mono-num text-xs text-[var(--yes-text)] mt-1.5">
                  +18.4% vs prior 24h
                </div>
              </div>

              <div className="px-5 py-4">
                <div className="text-xs text-[var(--ink-muted)]">
                  Open interest
                </div>
                <div className="font-mono-num text-2xl font-medium text-[var(--ink-primary)] mt-1 leading-none">
                  ${(venueStats.openInterest / 1_000_000).toFixed(1)}M
                </div>
                <div className="font-mono-num text-xs text-[var(--yes-text)] mt-1.5">
                  +6.2% vs prior 24h
                </div>
              </div>

              <div className="px-5 py-4">
                <div className="text-xs text-[var(--ink-muted)]">
                  Active pm-AMM depth
                </div>
                <div className="font-mono-num text-2xl font-medium text-[var(--kindred-lamb)] mt-1 leading-none">
                  ${(venueStats.activeDepth / 1_000_000).toFixed(1)}M
                </div>
                <div className="font-mono-num text-xs text-[var(--ink-muted)] mt-1.5">
                  Dynamic √(T − t) pools
                </div>
              </div>

              <div className="px-5 py-4">
                <div className="text-xs text-[var(--ink-muted)]">
                  Live arenas
                </div>
                <div className="font-mono-num text-2xl font-medium text-[var(--ink-primary)] mt-1 leading-none">
                  {venueStats.totalCount} active
                </div>
                <div className="font-mono-num text-xs text-[var(--ink-muted)] mt-1.5">
                  {venueStats.liveCount} live · {venueStats.vaultCount} vault
                </div>
              </div>
            </section>

            {/* Horizontal Trending & Today's Slate Strip */}
            <TodaySlate
              markets={markets}
              sources={sources}
              updatedAt={updatedAt}
              isRefreshing={isRefreshing}
              onRefresh={handleManualRefresh}
              onSelectMarket={(marketId) => handleOpenArena(marketId)}
            />

            {/* Asymmetric 2-Column Showcase: 65% Featured Live Market / 35% Live Flow */}
            <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.85fr)_minmax(0,1fr)] gap-4 items-stretch">
              <FeaturedLiveMarket
                market={featuredMarket}
                onOpenArena={handleOpenArena}
              />

              <LiveFlowPanel
                items={liveFlowItems}
                liveSim={liveSim}
                onToggleLiveSim={() => setLiveSim((v) => !v)}
                onSelectFill={(marketId, side) => handleOpenArena(marketId, side)}
              />
            </section>

            {/* Filter Tabs + High-Density Institutional Markets Table */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  role="tablist"
                  aria-label="Filter markets"
                  className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                >
                  {[
                    { id: "all", label: "All" },
                    { id: "NBA", label: "NBA" },
                    { id: "NHL", label: "NHL" },
                    { id: "NFL", label: "NFL" },
                    { id: "tokens", label: "Token sprints" },
                    { id: "poker", label: "Poker" },
                    { id: "esports", label: "Esports" },
                    { id: "vault", label: "Vaults" },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={filter === item.id}
                      onClick={() => setFilter(item.id as FilterKey)}
                      className={`h-7 px-3 rounded-md text-xs transition-colors duration-150 ${
                        filter === item.id
                          ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)] font-medium"
                          : "font-normal text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {/* Mobile Search + Market Count */}
                <div className="flex items-center gap-3">
                  <div className="flex sm:hidden items-center h-8 w-44 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-2.5 gap-2">
                    <Search
                      className="w-4 h-4 text-[var(--ink-muted)] shrink-0"
                      strokeWidth={1.5}
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search markets"
                      className="w-full bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                    />
                  </div>
                  <span className="hidden md:inline text-xs text-[var(--ink-muted)]">
                    Live feeds: ESPN · CoinGecko API
                  </span>
                  <span
                    className="hidden md:inline text-[var(--border-strong)]"
                    aria-hidden="true"
                  >
                    ·
                  </span>
                  <span className="font-mono-num text-xs text-[var(--ink-muted)]">
                    {filteredMarkets.length}{" "}
                    {filteredMarkets.length === 1 ? "market" : "markets"}
                  </span>
                </div>
              </div>

              {/* Markets Table */}
              <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--ink-muted)]">
                        <th className="py-3 pl-5 pr-4 font-normal">Market</th>
                        <th className="py-3 px-3 font-normal text-right w-24">
                          Yes
                        </th>
                        <th className="py-3 px-3 font-normal text-right w-24">
                          No
                        </th>
                        <th className="py-3 px-3 font-normal text-right w-20">
                          24h
                        </th>
                        <th className="py-3 px-3 font-normal text-right w-24">
                          Volume
                        </th>
                        <th className="py-3 px-3 font-normal text-right w-28">
                          Depth L(t)
                        </th>
                        <th className="py-3 pl-3 pr-5 font-normal text-right w-24">
                          Closes
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {filteredMarkets.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="py-10 px-5 text-center text-sm text-[var(--ink-muted)]"
                          >
                            <div>No markets match your current filter</div>
                            <button
                              type="button"
                              onClick={() => {
                                setFilter("all");
                                setSearchQuery("");
                              }}
                              className="mt-2 text-xs text-[var(--ink-primary)] underline underline-offset-4 hover:text-[var(--ink-secondary)]"
                            >
                              Reset filters
                            </button>
                          </td>
                        </tr>
                      ) : (
                        filteredMarkets.map((market) => {
                          const yesCents = (market.yesProb * 100).toFixed(1);
                          const noCents = ((1 - market.yesProb) * 100).toFixed(1);
                          const activeL = dynamicLiquidity(
                            market.initialL,
                            market.remainingSec,
                            market.totalDurationSec
                          );
                          const delta = market.change24hPct ?? 0;

                          return (
                            <tr
                              key={market.id}
                              onClick={() => handleOpenArena(market.id)}
                              className="hover:bg-[var(--bg-hover)] transition-colors duration-150 cursor-pointer group"
                            >
                              <td className="py-3.5 pl-5 pr-4 min-w-72">
                                <div className="flex items-start gap-2.5">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full mt-2 shrink-0 ${
                                      market.status === "live"
                                        ? "bg-[var(--yes)] animate-live-dot"
                                        : "bg-[var(--kindred-wolf)]"
                                    }`}
                                  />
                                  <div className="min-w-0">
                                    <div className="text-sm font-medium text-[var(--ink-primary)] leading-snug">
                                      {market.question}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)] mt-1">
                                      <span>{market.categoryLabel}</span>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono-num text-[var(--ink-secondary)]">
                                        {getLiveContextLine(market)}
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              </td>

                              <td className="py-3.5 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleOpenArena(market.id, "YES");
                                  }}
                                  className="btn-crisp inline-flex items-center justify-center h-8 w-20 rounded-md bg-[var(--yes-muted)] hover:bg-[var(--yes)]/20 border border-[var(--yes-border)] font-mono-num text-xs font-medium text-[var(--yes-text)]"
                                >
                                  {yesCents}¢
                                </button>
                              </td>

                              <td className="py-3.5 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleOpenArena(market.id, "NO");
                                  }}
                                  className="btn-crisp inline-flex items-center justify-center h-8 w-20 rounded-md bg-[var(--no-muted)] hover:bg-[var(--no)]/20 border border-[var(--no-border)] font-mono-num text-xs font-medium text-[var(--no-text)]"
                                >
                                  {noCents}¢
                                </button>
                              </td>

                              <td className="py-3.5 px-3 text-right font-mono-num text-xs whitespace-nowrap">
                                <span
                                  className={
                                    delta >= 0
                                      ? "text-[var(--yes-text)]"
                                      : "text-[var(--no-text)]"
                                  }
                                >
                                  {delta >= 0 ? "+" : ""}
                                  {delta.toFixed(1)}%
                                </span>
                              </td>

                              <td className="py-3.5 px-3 text-right font-mono-num text-xs text-[var(--ink-primary)] whitespace-nowrap">
                                {formatCompactUsd(market.volumeUsdc)}
                              </td>

                              <td className="py-3.5 px-3 text-right font-mono-num text-xs text-[var(--kindred-lamb)] whitespace-nowrap">
                                {formatCompactUsd(activeL)}
                              </td>

                              <td className="py-3.5 pl-3 pr-5 text-right font-mono-num text-xs text-[var(--ink-secondary)] whitespace-nowrap">
                                {market.status === "vault"
                                  ? "Vault open"
                                  : formatCountdown(market.remainingSec)}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </div>
        ) : (
          /* ===================== INSTITUTIONAL ARENA VIEW ===================== */
          <div className="space-y-4">
            {/* Compact Breadcrumb + Quiet Horizontal Market Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setActiveMarketId(null)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors duration-150"
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                Markets
              </button>

              <div className="flex items-center gap-1 overflow-x-auto max-w-full">
                {switcherMarkets.map((m) => {
                  const isCurrent = m.id === activeMarket.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setActiveMarketId(m.id)}
                      className={`h-7 px-2.5 rounded-md border font-mono-num text-xs whitespace-nowrap transition-colors duration-150 ${
                        isCurrent
                          ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)] font-medium"
                          : "bg-transparent border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface)]"
                      }`}
                    >
                      {getShortMarketTitle(m)} · {(m.yesProb * 100).toFixed(1)}¢
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Clean 1-Row Market Header */}
            <section className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      activeMarket.status === "live"
                        ? "bg-[var(--yes)] animate-live-dot"
                        : "bg-[var(--kindred-wolf)]"
                    }`}
                  />
                  <span className="text-[var(--ink-secondary)]">
                    {activeMarket.categoryLabel}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-num text-[var(--ink-secondary)]">
                    {activeMarket.status === "vault"
                      ? "Vault open"
                      : `Closes in ${formatCountdown(activeMarket.remainingSec)}`}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-num">
                    {activeMarket.tradersCount.toLocaleString("en-US")} traders
                  </span>
                </div>

                <h1 className="text-xl sm:text-2xl font-medium text-[var(--ink-primary)] leading-snug">
                  {activeMarket.question}
                </h1>
              </div>

              <div className="flex items-center gap-6 shrink-0 font-mono-num">
                <div className="text-right">
                  <div className="font-sans text-xs text-[var(--ink-muted)]">
                    24h volume
                  </div>
                  <div className="text-base font-medium text-[var(--ink-primary)] mt-0.5">
                    {formatCompactUsd(activeMarket.volumeUsdc)}
                  </div>
                </div>
                <div className="h-8 w-px bg-[var(--border-hairline)]" />
                <div className="text-right">
                  <div className="font-sans text-xs text-[var(--ink-muted)]">
                    Active depth
                  </div>
                  <div className="text-base font-medium text-[var(--kindred-lamb)] mt-0.5">
                    {formatCompactUsd(
                      dynamicLiquidity(
                        activeMarket.initialL,
                        activeMarket.remainingSec,
                        activeMarket.totalDurationSec
                      )
                    )}
                  </div>
                </div>
              </div>
            </section>

            {/* 2-Column Split: Left (LiveStage -> ArenaCharts) | Right (356px sticky TradeTicket) */}
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_356px] gap-4 items-start">
              <div className="space-y-4 min-w-0">
                <LiveStage market={activeMarket} liveSim={liveSim} />
                <ArenaCharts market={activeMarket} />
              </div>

              <TradeTicket
                market={activeMarket}
                selectedSide={selectedSide}
                onSelectSide={setSelectedSide}
                usdcBalance={usdcBalance}
                walletConnected={walletConnected}
                network={network}
                onConnectWallet={() => setWalletConnected(true)}
                onExecuteTrade={handleExecuteTrade}
                positions={positions}
              />
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-[var(--border-hairline)] mt-12">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--ink-muted)]">
          <div className="flex items-center gap-2.5">
            <span className="font-medium text-[var(--ink-primary)]">
              Kindred
            </span>
            <span aria-hidden="true">·</span>
            <span>Continuous-time pm-AMM prediction markets on Solana</span>
          </div>
          <div className="flex items-center gap-3 font-mono-num">
            <span>PREDICT pm-AMM</span>
            <span aria-hidden="true">·</span>
            <span className="font-sans text-[var(--ink-secondary)]">
              Live feeds: ESPN · CoinGecko API
            </span>
          </div>
        </div>
      </footer>

      <CreateMarketModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={handleCreateMarket}
      />
    </div>
  );
}

/* ===================== FEATURED LIVE MARKET (65% SHOWCASE) ===================== */
function FeaturedLiveMarket({
  market,
  onOpenArena,
}: {
  market: KindredMarket;
  onOpenArena: (id: string, side?: "YES" | "NO") => void;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const activeL = dynamicLiquidity(
    market.initialL,
    market.remainingSec,
    market.totalDurationSec
  );
  const yesCents = (market.yesProb * 100).toFixed(1);
  const noCents = ((1 - market.yesProb) * 100).toFixed(1);

  const series = useMemo(() => {
    const base = market.history.slice(0, -1);
    return [...base, { t: "Now", yesProb: market.yesProb }];
  }, [market.history, market.yesProb]);

  const startProb = series[0]?.yesProb ?? 0.5;
  const deltaCents = (market.yesProb - startProb) * 100;

  // Clean 192px (h-48) probability chart geometry
  const w = 720;
  const h = 190;
  const padLeft = 8;
  const padRight = 40;
  const padTop = 14;
  const padBottom = 18;
  const plotW = w - padLeft - padRight;
  const plotH = h - padTop - padBottom;

  const coords = series.map((pt, idx) => ({
    x: padLeft + (idx / Math.max(1, series.length - 1)) * plotW,
    y: padTop + (1 - pt.yesProb) * plotH,
    pt,
  }));

  const linePath = buildSmoothPath(coords);
  const lastCoord = coords[coords.length - 1];
  const firstCoord = coords[0];
  const areaPath =
    coords.length >= 2
      ? `${linePath} L${lastCoord.x.toFixed(1)},${(h - padBottom).toFixed(1)} L${firstCoord.x.toFixed(1)},${(h - padBottom).toFixed(1)} Z`
      : "";

  const activeCoord =
    hoverIdx !== null ? coords[hoverIdx] ?? lastCoord : lastCoord;

  const liveScoreLine =
    market.liveFeed.kind === "sports"
      ? `${market.liveFeed.homeTeam.code} ${market.liveFeed.homeTeam.score} – ${market.liveFeed.awayTeam.score} ${market.liveFeed.awayTeam.code} · ${market.liveFeed.clockLabel}`
      : getLiveContextLine(market);

  return (
    <article className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 flex flex-col justify-between gap-4">
      {/* Header Row: Live Score + Title + Spot Price */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--yes)] animate-live-dot" />
            <span className="text-[var(--ink-secondary)]">
              {market.categoryLabel}
            </span>
            <span className="text-[var(--border-strong)]" aria-hidden="true">
              ·
            </span>
            <span className="font-mono-num text-[var(--ink-primary)] font-medium">
              {liveScoreLine}
            </span>
          </div>

          <div className="flex items-center gap-3 font-mono-num text-[var(--ink-muted)]">
            <span>Closes in {formatCountdown(market.remainingSec)}</span>
            <span aria-hidden="true">·</span>
            <span className="text-[var(--ink-secondary)]">
              Vol {formatCompactUsd(market.volumeUsdc)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <h1 className="text-xl sm:text-2xl font-medium text-[var(--ink-primary)] leading-snug">
            {market.question}
          </h1>
          <div className="flex items-baseline gap-2.5 shrink-0 font-mono-num">
            <span className="text-2xl font-medium text-[var(--yes-text)]">
              {yesCents}¢
            </span>
            <span
              className={`text-xs ${
                deltaCents >= 0
                  ? "text-[var(--yes-text)]"
                  : "text-[var(--no-text)]"
              }`}
            >
              {deltaCents >= 0 ? "+" : ""}
              {deltaCents.toFixed(1)}¢ since open
            </span>
          </div>
        </div>
      </div>

      {/* Clean 190px Smooth Emerald Probability Chart */}
      <div className="relative">
        <div className="flex items-center justify-between text-xs font-mono-num mb-1">
          <div className="flex items-center gap-2.5 text-[var(--ink-muted)]">
            <span>{activeCoord.pt.t}</span>
            <span className="text-[var(--yes-text)]">
              Yes {(activeCoord.pt.yesProb * 100).toFixed(1)}¢
            </span>
            <span className="text-[var(--no-text)]">
              No {((1 - activeCoord.pt.yesProb) * 100).toFixed(1)}¢
            </span>
            {activeCoord.pt.event && (
              <span className="text-[var(--ink-secondary)] font-sans">
                · {activeCoord.pt.event}
              </span>
            )}
          </div>
          <span className="text-[var(--kindred-lamb)]">
            L(t) {formatCompactUsd(activeL)}
          </span>
        </div>

        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="w-full h-48 overflow-visible"
          onMouseLeave={() => setHoverIdx(null)}
          role="img"
          aria-label="Featured market Yes probability history"
        >
          <defs>
            <linearGradient id="featuredYesFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#2eb88a" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#2eb88a" stopOpacity="0" />
            </linearGradient>
          </defs>

          {[0.75, 0.5, 0.25].map((level) => {
            const y = padTop + (1 - level) * plotH;
            return (
              <g key={level}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={w - padRight}
                  y2={y}
                  stroke="rgba(232, 238, 248, 0.07)"
                  strokeDasharray={level === 0.5 ? "3 4" : undefined}
                />
                <text
                  x={w - 2}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="#687185"
                  fontSize="11"
                  className="font-mono-num"
                >
                  {Math.round(level * 100)}¢
                </text>
              </g>
            );
          })}

          {areaPath && <path d={areaPath} fill="url(#featuredYesFill)" />}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke="#2eb88a"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Hover Vertical Crosshair */}
          {hoverIdx !== null && activeCoord && (
            <line
              x1={activeCoord.x}
              y1={padTop}
              x2={activeCoord.x}
              y2={h - padBottom}
              stroke="rgba(232, 238, 248, 0.20)"
              strokeDasharray="3 3"
            />
          )}

          {/* Active Data Marker */}
          {activeCoord && (
            <circle
              cx={activeCoord.x}
              cy={activeCoord.y}
              r="4"
              fill="#4cd4a4"
              stroke="#11141d"
              strokeWidth="2"
            />
          )}

          {/* Interactive Hover Hit Targets */}
          {coords.map((c, idx) => (
            <rect
              key={idx}
              x={c.x - plotW / Math.max(2, coords.length) / 2}
              y={0}
              width={plotW / Math.max(1, coords.length)}
              height={h}
              fill="transparent"
              className="cursor-crosshair"
              onMouseEnter={() => setHoverIdx(idx)}
            />
          ))}
        </svg>
      </div>

      {/* Compact DualityBar + Clean Actions */}
      <div className="space-y-3 pt-1">
        <DualityBar
          yesProb={market.yesProb}
          lambLabel={market.lambLabel}
          wolfLabel={market.wolfLabel}
          size="sm"
        />

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenArena(market.id, "YES")}
            className="btn-crisp h-9 px-4 rounded-lg bg-[var(--yes-muted)] hover:bg-[var(--yes)]/20 border border-[var(--yes-border)] text-[var(--yes-text)] text-xs font-medium font-mono-num"
          >
            Trade Yes {yesCents}¢
          </button>

          <button
            type="button"
            onClick={() => onOpenArena(market.id, "NO")}
            className="btn-crisp h-9 px-4 rounded-lg bg-[var(--no-muted)] hover:bg-[var(--no)]/20 border border-[var(--no-border)] text-[var(--no-text)] text-xs font-medium font-mono-num"
          >
            Trade No {noCents}¢
          </button>

          <button
            type="button"
            onClick={() => onOpenArena(market.id)}
            className="ml-auto inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors duration-150"
          >
            <span>Open terminal</span>
            <ArrowUpRight className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>
      </div>
    </article>
  );
}

/* ===================== LIVE FLOW TAPE PANEL (35% SHOWCASE) ===================== */
function LiveFlowPanel({
  items,
  liveSim,
  onToggleLiveSim,
  onSelectFill,
}: {
  items: {
    id: string;
    marketId: string;
    shortTitle: string;
    side: "YES" | "NO";
    wallet: string;
    usdc: number;
    priceCents: number;
    timeAgo: string;
  }[];
  liveSim: boolean;
  onToggleLiveSim: () => void;
  onSelectFill: (marketId: string, side: "YES" | "NO") => void;
}) {
  return (
    <aside className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] flex flex-col overflow-hidden">
      <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              liveSim
                ? "bg-[var(--yes)] animate-live-dot"
                : "bg-[var(--ink-muted)]"
            }`}
          />
          <h2 className="text-sm font-medium text-[var(--ink-primary)]">
            Live flow
          </h2>
        </div>

        <button
          type="button"
          onClick={onToggleLiveSim}
          className="font-mono-num text-xs text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors duration-150"
        >
          {liveSim ? "Live" : "Paused"}
        </button>
      </div>

      <div className="px-4 py-2 border-b border-[var(--border-hairline)] grid grid-cols-[minmax(0,1fr)_56px_72px] gap-2 text-xs text-[var(--ink-muted)]">
        <span>Market</span>
        <span className="text-right">Price</span>
        <span className="text-right">Size</span>
      </div>

      <div className="divide-y divide-[var(--border-hairline)] flex-1">
        {items.map((item) => (
          <button
            key={`${item.marketId}-${item.id}`}
            type="button"
            onClick={() => onSelectFill(item.marketId, item.side)}
            className="w-full px-4 py-2.5 grid grid-cols-[minmax(0,1fr)_56px_72px] gap-2 items-center text-left hover:bg-[var(--bg-hover)] transition-colors duration-150"
          >
            <div className="min-w-0">
              <div className="text-xs font-medium text-[var(--ink-primary)] truncate">
                {item.shortTitle}
              </div>
              <div className="flex items-center gap-1.5 text-xs font-mono-num text-[var(--ink-muted)] mt-0.5">
                <span
                  className={
                    item.side === "YES"
                      ? "text-[var(--yes-text)]"
                      : "text-[var(--no-text)]"
                  }
                >
                  {item.side === "YES" ? "Yes" : "No"}
                </span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{item.wallet}</span>
                <span aria-hidden="true">·</span>
                <span className="shrink-0">{item.timeAgo}</span>
              </div>
            </div>

            <span className="font-mono-num text-xs text-[var(--ink-secondary)] text-right">
              {item.priceCents.toFixed(1)}¢
            </span>

            <span className="font-mono-num text-xs font-medium text-[var(--ink-primary)] text-right">
              {formatCompactUsd(item.usdc)}
            </span>
          </button>
        ))}
      </div>
    </aside>
  );
}
