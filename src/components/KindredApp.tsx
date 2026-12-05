"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ArrowLeft, ArrowUpRight, ExternalLink, Search } from "lucide-react";
import {
  KindredMarket,
} from "@/data/markets";
import { WORST_CASE_MARKETS } from "@/data/worst-case-markets";
import {
  formatCompactUsd,
  formatCountdown,
  formatCountLabel,
  formatProbCents,
  formatSignedCentsDelta,
  formatSignedPct,
  formatUsdPrecise,
  safeNumber,
  safeProb,
} from "@/lib/format";
import { dynamicLiquidity } from "@/lib/pm-amm";
import {
  PM_AMM_PROGRAM_ID,
  shortenAddress,
  solscanAccountUrl,
  type SolanaNetwork,
} from "@/lib/solana-config";
import type { EspnSummaryResponse, LiveMarketsResponse } from "@/lib/live-feeds";
import { TopNav } from "./TopNav";
import { DualityBar } from "./DualityBar";
import { LiveStage } from "./LiveStage";
import { ArenaCharts, buildSmoothSvgPath } from "./ArenaCharts";
import { TradeTicket, UserPosition } from "./TradeTicket";
import { CreateMarketModal } from "./CreateMarketModal";
import { MarketSourcesMeta, TodaySlate } from "./TodaySlate";
import { PortfolioView } from "./PortfolioView";
import { useKindredWallet } from "./KindredWalletProvider";

type FilterKey =
  | "all"
  | "onchain"
  | "NBA"
  | "NHL"
  | "NFL"
  | "tokens"
  | "poker"
  | "esports"
  | "vault";

interface OnchainMarketsApiResponse {
  markets?: KindredMarket[];
  network?: SolanaNetwork;
  count?: number;
  ok?: boolean;
  updatedAt?: string;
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

function formatHonestVolume(market: KindredMarket): {
  label: string;
  value: string;
  isMuted: boolean;
} {
  if (market.isOnchain) {
    const vault = Math.max(
      0,
      safeNumber(market.onchainCollateralVaultUsdc ?? market.volumeUsdc, 0)
    );
    return {
      label: "Vault TVL",
      value: vault > 0 && vault < 1000 ? formatUsdPrecise(vault) : formatCompactUsd(vault),
      isMuted: false,
    };
  }
  if (
    market.externalRef?.volumeUsd !== undefined &&
    market.externalRef.volumeUsd > 0
  ) {
    return {
      label: "Polymarket vol",
      value: `Poly ${formatCompactUsd(market.externalRef.volumeUsd)}`,
      isMuted: true,
    };
  }
  if (market.dataSource === "coingecko" && market.volumeUsdc > 0) {
    return {
      label: "DEX 24h vol",
      value: `DEX ${formatCompactUsd(market.volumeUsdc)}`,
      isMuted: true,
    };
  }
  return {
    label: "Execution",
    value: "—",
    isMuted: true,
  };
}

function getShortMarketTitle(market: KindredMarket): string {
  if (market.isOnchain) {
    return market.question;
  }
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
  if (market.isOnchain) {
    const vaultUsdc = market.onchainCollateralVaultUsdc ?? market.volumeUsdc;
    const feePct = (safeNumber(market.feeBps, 200) / 100).toFixed(2);
    return `Vault ${formatCompactUsd(vaultUsdc)} · ${feePct}% fee`;
  }
  const feed = market.liveFeed;
  if (feed.kind === "sports") {
    if (market.status === "vault") {
      return `${feed.league} · ${feed.clockLabel}`;
    }
    return `${feed.homeTeam.code} ${feed.homeTeam.score} – ${feed.awayTeam.score} ${feed.awayTeam.code} · ${feed.clockLabel}`;
  }
  if (feed.kind === "tokens") {
    return `${feed.assetA.symbol} ${formatSignedPct(feed.assetA.changePct, 2)} vs ${feed.assetB.symbol} ${formatSignedPct(feed.assetB.changePct, 2)} · σ ${Math.round(safeNumber(feed.realizedVolPct))}%`;
  }
  if (feed.kind === "poker") {
    return `${feed.blinds || "—"} · Pot ${feed.potChips || "—"} · ${Math.max(0, Math.floor(safeNumber(feed.playersRemaining)))} left`;
  }
  return `${feed.teamA.name} ${safeNumber(feed.teamA.kills)} – ${safeNumber(feed.teamB.kills)} ${feed.teamB.name} · ${feed.gameClock || "Live"}`;
}

type DevFixtureMode = "live" | "worst" | "empty" | null;

const devFixtureListeners = new Set<() => void>();

function subscribeDevFixture(callback: () => void) {
  devFixtureListeners.add(callback);
  if (typeof window !== "undefined") {
    window.addEventListener("popstate", callback);
  }
  return () => {
    devFixtureListeners.delete(callback);
    if (typeof window !== "undefined") {
      window.removeEventListener("popstate", callback);
    }
  };
}

function getClientDevFixture(): DevFixtureMode {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") {
    return null;
  }
  const param = new URLSearchParams(window.location.search).get("data");
  if (param === "worst" || param === "empty" || param === "live") {
    return param;
  }
  return null;
}

function getServerDevFixture(): DevFixtureMode {
  return null;
}

function getClientCuratorMode(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("curator") === "1";
}

function getServerCuratorMode(): boolean {
  return false;
}

const POSITIONS_STORAGE_KEY = "kindred_positions_v1";
const EMPTY_POSITIONS: UserPosition[] = [];
const positionListeners = new Set<() => void>();
let cachedPositionsRaw: string | null = null;
let cachedPositionsParsed: UserPosition[] = EMPTY_POSITIONS;

function subscribePositions(callback: () => void) {
  positionListeners.add(callback);
  if (typeof window !== "undefined") {
    window.addEventListener("storage", callback);
  }
  return () => {
    positionListeners.delete(callback);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", callback);
    }
  };
}

function getClientPositions(): UserPosition[] {
  if (typeof window === "undefined") return EMPTY_POSITIONS;
  try {
    const raw = window.localStorage.getItem(POSITIONS_STORAGE_KEY);
    if (raw === cachedPositionsRaw) return cachedPositionsParsed;
    cachedPositionsRaw = raw;
    if (!raw) {
      cachedPositionsParsed = EMPTY_POSITIONS;
      return EMPTY_POSITIONS;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedPositionsParsed = EMPTY_POSITIONS;
      return EMPTY_POSITIONS;
    }
    const valid = parsed.filter(
      (p): p is UserPosition =>
        Boolean(p) &&
        typeof p.marketId === "string" &&
        typeof p.question === "string" &&
        (p.side === "YES" || p.side === "NO") &&
        typeof p.shares === "number" &&
        Number.isFinite(p.shares) &&
        typeof p.costUsdc === "number" &&
        Number.isFinite(p.costUsdc) &&
        typeof p.avgPrice === "number" &&
        Number.isFinite(p.avgPrice)
    );
    cachedPositionsParsed = valid;
    return valid;
  } catch {
    return EMPTY_POSITIONS;
  }
}

function getServerPositions(): UserPosition[] {
  return EMPTY_POSITIONS;
}

function appendStoredPosition(position: UserPosition) {
  const prev = getClientPositions();
  const next = [position, ...prev];
  cachedPositionsParsed = next;
  if (typeof window !== "undefined") {
    try {
      const serialized = JSON.stringify(next);
      cachedPositionsRaw = serialized;
      window.localStorage.setItem(POSITIONS_STORAGE_KEY, serialized);
    } catch {
      // Keep in-memory update even if storage is unavailable
    }
  }
  positionListeners.forEach((listener) => listener());
}

export function KindredApp() {
  const { network, shortAddress, setDemoUsdcBalance } = useKindredWallet();

  const [offchainMarkets, setOffchainMarkets] = useState<KindredMarket[]>([]);
  const [onchainState, setOnchainState] = useState<{
    network: SolanaNetwork;
    items: KindredMarket[];
  }>({ network: "devnet", items: [] });
  const [customMarkets, setCustomMarkets] = useState<KindredMarket[]>([]);
  const [activeTab, setActiveTab] = useState<"markets" | "portfolio">("markets");
  const [activeMarketId, setActiveMarketId] = useState<string | null>(null);
  const [selectedSide, setSelectedSide] = useState<"YES" | "NO">("YES");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [sources, setSources] = useState<MarketSourcesMeta | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [hasLoadedFeeds, setHasLoadedFeeds] = useState<boolean>(false);
  const positions = useSyncExternalStore(
    subscribePositions,
    getClientPositions,
    getServerPositions
  );
  const devFixture = useSyncExternalStore(
    subscribeDevFixture,
    getClientDevFixture,
    getServerDevFixture
  );
  const curatorMode = useSyncExternalStore(
    subscribeDevFixture,
    getClientCuratorMode,
    getServerCuratorMode
  );

  const handleSelectDevFixture = (mode: "live" | "worst" | "empty") => {
    setActiveMarketId(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("data", mode);
      window.history.replaceState({}, "", url.toString());
      devFixtureListeners.forEach((listener) => listener());
    }
  };

  const activeOnchainMarkets = useMemo(
    () => (onchainState.network === network ? onchainState.items : []),
    [onchainState, network]
  );

  const markets = useMemo(() => {
    const seen = new Set<string>();
    const combined: KindredMarket[] = [];
    for (const group of [customMarkets, offchainMarkets, activeOnchainMarkets]) {
      for (const m of group) {
        if (m.isOnchain && m.onchainNetwork && m.onchainNetwork !== network) {
          continue;
        }
        if (!seen.has(m.id)) {
          seen.add(m.id);
          combined.push(m);
        }
      }
    }
    return combined;
  }, [customMarkets, offchainMarkets, activeOnchainMarkets, network]);

  const displayMarkets = useMemo(() => {
    if (devFixture === "worst") return WORST_CASE_MARKETS;
    if (devFixture === "empty") return [];
    return markets;
  }, [devFixture, markets]);

  const onchainCount = useMemo(
    () => displayMarkets.filter((m) => m.isOnchain).length,
    [displayMarkets]
  );

  const customMarketIdsRef = useRef<Set<string>>(new Set());
  const tradedMarketIdsRef = useRef<Set<string>>(new Set());
  const activeMarketIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeMarketIdRef.current = activeMarketId;
  }, [activeMarketId]);

  const fetchOffchainMarkets = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/markets", {
        cache: "no-store",
        signal,
      });
      if (!res.ok) return;
      const data = (await res.json()) as Partial<LiveMarketsResponse>;
      if (Array.isArray(data.markets) && data.markets.length > 0) {
        const incomingMarkets = data.markets;
        setOffchainMarkets((prev) =>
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

  const fetchOnchainMarkets = useCallback(
    async (targetNetwork: SolanaNetwork, signal?: AbortSignal) => {
      try {
        const res = await fetch(
          `/api/onchain/markets?network=${encodeURIComponent(targetNetwork)}`,
          {
            cache: "no-store",
            signal,
          }
        );
        if (!res.ok) return;
        const data = (await res.json()) as OnchainMarketsApiResponse;
        const incoming = Array.isArray(data.markets)
          ? data.markets.map((m) => ({
              ...m,
              isOnchain: true,
              onchainNetwork: m.onchainNetwork ?? targetNetwork,
            }))
          : [];
        setOnchainState((prev) => {
          const prevById =
            prev.network === targetNetwork
              ? new Map(prev.items.map((item) => [item.id, item]))
              : new Map<string, KindredMarket>();
          const merged = incoming.map((inc) => {
            const existing = prevById.get(inc.id);
            if (!existing) return inc;
            return {
              ...inc,
              recentFills:
                existing.recentFills.length > inc.recentFills.length
                  ? existing.recentFills
                  : inc.recentFills,
              history:
                existing.history.length > inc.history.length
                  ? existing.history
                  : inc.history,
            };
          });
          return { network: targetNetwork, items: merged };
        });
      } catch {
        // Keep current on-chain state gracefully if aborted or RPC offline
      }
    },
    []
  );

  const fetchAllMarkets = useCallback(
    async (targetNetwork: SolanaNetwork, signal?: AbortSignal) => {
      try {
        await Promise.all([
          fetchOffchainMarkets(signal),
          fetchOnchainMarkets(targetNetwork, signal),
        ]);
      } finally {
        setHasLoadedFeeds(true);
      }
    },
    [fetchOffchainMarkets, fetchOnchainMarkets]
  );

  const handleManualRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await fetchAllMarkets(network);
    } finally {
      setIsRefreshing(false);
    }
  }, [fetchAllMarkets, network]);

  // Fetch /api/markets & /api/onchain/markets in parallel on mount, on network switch, and every 30s
  useEffect(() => {
    const controller = new AbortController();
    const initialFetch = Promise.resolve().then(() =>
      fetchAllMarkets(network, controller.signal)
    );
    void initialFetch;
    const interval = setInterval(() => {
      void fetchAllMarkets(network);
    }, 30_000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [fetchAllMarkets, network]);

  // 1-second live countdown tick (no synthetic random price jitter)
  useEffect(() => {
    const tickRemaining = (prev: KindredMarket[]) =>
      prev.map((m) =>
        m.status === "live" && m.remainingSec > 10
          ? { ...m, remainingSec: m.remainingSec - 1 }
          : m
      );
    const timer = setInterval(() => {
      setOffchainMarkets(tickRemaining);
      setCustomMarkets(tickRemaining);
      setOnchainState((prev) => ({
        ...prev,
        items: tickRemaining(prev.items),
      }));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const activeMarket = activeMarketId
    ? displayMarkets.find((m) => m.id === activeMarketId) ?? null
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
        const data = (await res.json()) as Partial<EspnSummaryResponse>;
        if (cancelled) return;

        const plays = Array.isArray(data.plays) ? data.plays : [];
        const winProbHistory = Array.isArray(data.winProbHistory)
          ? data.winProbHistory
          : [];

        if (plays.length === 0 && winProbHistory.length < 2) return;

        setOffchainMarkets((prev) =>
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
    displayMarkets.find((m) => m.featured && m.status === "live") ??
    displayMarkets.find((m) => m.featured) ??
    displayMarkets.find((m) => m.status === "live") ??
    displayMarkets[0] ??
    null;

  const venueStats = useMemo(() => {
    if (activeMarketId) {
      return {
        onchainTvlUsdc: 0,
        onchainDepthUsdc: 0,
        onchainCount: 0,
        refCount: 0,
        polymarketMatched: 0,
      };
    }
    const onchainList = displayMarkets.filter((m) => m.isOnchain);
    const refList = displayMarkets.filter((m) => !m.isOnchain);
    const onchainTvlUsdc = onchainList.reduce(
      (sum, m) =>
        sum +
        Math.max(
          0,
          safeNumber(m.onchainCollateralVaultUsdc ?? m.volumeUsdc, 0)
        ),
      0
    );
    const onchainDepthUsdc = onchainList.reduce(
      (sum, m) =>
        sum +
        Math.max(
          0,
          safeNumber(
            m.onchainEffectiveL ??
              dynamicLiquidity(m.initialL, m.remainingSec, m.totalDurationSec),
            0
          )
        ),
      0
    );
    const polymarketMatched = refList.filter((m) => Boolean(m.externalRef)).length;

    return {
      onchainTvlUsdc,
      onchainDepthUsdc,
      onchainCount: onchainList.length,
      refCount: refList.length,
      polymarketMatched,
    };
  }, [activeMarketId, displayMarkets]);

  const topOnchainPools = useMemo(() => {
    if (activeMarketId) return [];
    return displayMarkets
      .filter((m) => m.isOnchain)
      .sort(
        (a, b) =>
          safeNumber(b.onchainCollateralVaultUsdc ?? b.volumeUsdc, 0) -
          safeNumber(a.onchainCollateralVaultUsdc ?? a.volumeUsdc, 0)
      )
      .slice(0, 7);
  }, [activeMarketId, displayMarkets]);

  const availableCategoryCounts = useMemo(() => {
    let poker = 0;
    let esports = 0;
    let vault = 0;
    for (const m of displayMarkets) {
      if (m.category === "poker") poker += 1;
      if (m.category === "esports") esports += 1;
      if (m.status === "vault") vault += 1;
    }
    return { poker, esports, vault };
  }, [displayMarkets]);

  const filteredMarkets = useMemo(() => {
    if (activeMarketId) return [];
    const q = searchQuery.trim().toLowerCase();
    return displayMarkets.filter((m) => {
      if (filter === "onchain" && !m.isOnchain) return false;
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
        m.onchainMarketPda ?? "",
        m.lambLabel,
        m.wolfLabel,
        getShortMarketTitle(m),
        getLiveContextLine(m),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [activeMarketId, displayMarkets, filter, searchQuery]);

  const switcherMarkets = useMemo(() => {
    const base = displayMarkets.slice(0, 7);
    if (activeMarket && !base.some((m) => m.id === activeMarket.id)) {
      return [activeMarket, ...base.slice(0, 6)];
    }
    return base;
  }, [displayMarkets, activeMarket]);

  const handleOpenArena = (marketId: string, side?: "YES" | "NO") => {
    setActiveMarketId(marketId);
    if (side) setSelectedSide(side);
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  };

  const handleGoMarkets = () => {
    setActiveMarketId(null);
    setActiveTab("markets");
  };

  const handleGoPortfolio = () => {
    setActiveMarketId(null);
    setActiveTab("portfolio");
  };

  const handleExecuteTrade = (params: {
    side: "YES" | "NO";
    usdcIn: number;
    sharesOut: number;
    newYesProb: number;
    avgPrice: number;
    txSignature?: string;
    isOnchainExecution?: boolean;
  }) => {
    if (!activeMarket) return;
    tradedMarketIdsRef.current.add(activeMarket.id);
    if (!params.isOnchainExecution) {
      setDemoUsdcBalance((b) => Math.max(0, b - params.usdcIn));
    }

    const applyTrade = (prev: KindredMarket[]) =>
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
              id: params.txSignature ?? `fill-${Date.now()}`,
              side: params.side,
              wallet: shortAddress ?? "Paper",
              usdc: params.usdcIn,
              priceCents: fillPriceCents,
              timeAgo: "Now",
            },
            ...m.recentFills.slice(0, 9),
          ],
        };
      });

    setOffchainMarkets(applyTrade);
    setCustomMarkets(applyTrade);
    setOnchainState((prev) => ({
      ...prev,
      items: applyTrade(prev.items),
    }));

    if (params.isOnchainExecution) {
      void fetchOnchainMarkets(network);
    }

    appendStoredPosition({
      id: params.txSignature ?? `pos-${Date.now()}-${positions.length}`,
      marketId: activeMarket.id,
      question: activeMarket.question,
      side: params.side,
      shares: params.sharesOut,
      costUsdc: params.usdcIn,
      avgPrice: params.avgPrice,
      isOnchain: Boolean(params.isOnchainExecution),
      txSignature: params.txSignature,
      network: params.isOnchainExecution
        ? activeMarket.onchainNetwork ?? network
        : undefined,
    });
  };

  const handleCreateMarket = (newMarket: KindredMarket) => {
    customMarketIdsRef.current.add(newMarket.id);
    setCustomMarkets((prev) => [newMarket, ...prev]);
    setActiveTab("markets");
    setActiveMarketId(newMarket.id);
    setSelectedSide("YES");
  };

  const topNavActiveView = activeMarket
    ? "arena"
    : activeTab === "portfolio"
      ? "portfolio"
      : "lobby";

  return (
    <div className="min-h-dvh flex flex-col">
      <TopNav
        activeView={topNavActiveView}
        onGoMarkets={handleGoMarkets}
        onGoPortfolio={handleGoPortfolio}
        positionCount={positions.length}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        curatorMode={curatorMode}
        onOpenCreate={curatorMode ? () => setCreateOpen(true) : undefined}
      />

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
        {!activeMarket && activeTab === "portfolio" ? (
          <PortfolioView
            positions={positions}
            markets={displayMarkets}
            onOpenArena={handleOpenArena}
            onBrowseMarkets={handleGoMarkets}
          />
        ) : !activeMarket ? (
          /* ===================== INSTITUTIONAL LOBBY VIEW ===================== */
          <div className="space-y-6">
            {/* Top 4-Stat Verifiable Venue Bar (100% Real On-chain & Live Feed Metrics) */}
            <section
              aria-label="Exchange summary"
              className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)]"
            >
              <div className="px-5 py-4 min-w-0">
                <div className="text-xs text-[var(--ink-muted)] truncate">
                  On-chain TVL
                </div>
                <div className="font-mono-num text-2xl font-medium text-[var(--ink-primary)] mt-1 leading-none truncate">
                  {venueStats.onchainTvlUsdc > 0 && venueStats.onchainTvlUsdc < 1000
                    ? formatUsdPrecise(venueStats.onchainTvlUsdc)
                    : formatCompactUsd(venueStats.onchainTvlUsdc)}
                </div>
                <div className="font-mono-num text-xs text-[var(--ink-muted)] mt-1.5 truncate">
                  Solana {network === "devnet" ? "Devnet" : "Mainnet"} · $PREDICT vaults
                </div>
              </div>

              <div className="px-5 py-4 min-w-0">
                <div className="text-xs text-[var(--ink-muted)] truncate">
                  On-chain pm-AMM depth
                </div>
                <div className="font-mono-num text-2xl font-medium text-[var(--kindred-lamb)] mt-1 leading-none truncate">
                  {venueStats.onchainDepthUsdc > 0 && venueStats.onchainDepthUsdc < 1000
                    ? formatUsdPrecise(venueStats.onchainDepthUsdc)
                    : formatCompactUsd(venueStats.onchainDepthUsdc)}
                </div>
                <div className="font-mono-num text-xs text-[var(--ink-muted)] mt-1.5 truncate">
                  Dynamic √(T − t) active L(t)
                </div>
              </div>

              <div className="px-5 py-4 min-w-0">
                <div className="text-xs text-[var(--ink-muted)] truncate">
                  On-chain pools
                </div>
                <div className="font-mono-num text-2xl font-medium text-[var(--ink-primary)] mt-1 leading-none truncate">
                  {venueStats.onchainCount} active
                </div>
                <div className="font-mono-num text-xs text-[var(--ink-muted)] mt-1.5 truncate">
                  Program {shortenAddress(PM_AMM_PROGRAM_ID)}
                </div>
              </div>

              <div className="px-5 py-4 min-w-0">
                <div className="text-xs text-[var(--ink-muted)] truncate">
                  Live reference feeds
                </div>
                <div className="font-mono-num text-2xl font-medium text-[var(--ink-primary)] mt-1 leading-none truncate">
                  {venueStats.refCount} live
                </div>
                <div className="font-mono-num text-xs text-[var(--ink-muted)] mt-1.5 truncate">
                  {venueStats.polymarketMatched > 0
                    ? `ESPN · CoinGecko · ${venueStats.polymarketMatched} Poly refs`
                    : "ESPN · CoinGecko · Paper mode"}
                </div>
              </div>
            </section>

            {/* Horizontal Trending & Today's Slate Strip */}
            <TodaySlate
              markets={displayMarkets}
              sources={sources}
              updatedAt={updatedAt}
              isRefreshing={isRefreshing}
              onRefresh={handleManualRefresh}
              onSelectMarket={(marketId) => handleOpenArena(marketId)}
            />

            {/* Asymmetric 2-Column Showcase: 65% Featured Live Market / 35% Real On-chain Pools */}
            <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.85fr)_minmax(0,1fr)] gap-4 items-stretch">
              {featuredMarket ? (
                <FeaturedLiveMarket
                  market={featuredMarket}
                  network={network}
                  onOpenArena={handleOpenArena}
                />
              ) : (
                <article className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-6 min-h-104 flex flex-col items-center justify-center text-center gap-3">
                  <div className="text-base font-medium text-[var(--ink-primary)]">
                    {hasLoadedFeeds ? "No active markets loaded" : "Syncing Solana RPC and live feeds..."}
                  </div>
                  <p className="text-xs text-[var(--ink-muted)] max-w-sm leading-relaxed">
                    Real on-chain Solana $PREDICT pools, ESPN scoreboards, and CoinGecko Solana token sprints appear here automatically.
                  </p>
                  {hasLoadedFeeds && (
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handleManualRefresh}
                        className="btn-crisp h-9 px-4 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-medium text-[var(--ink-primary)]"
                      >
                        Refresh feeds
                      </button>
                    </div>
                  )}
                </article>
              )}

              <OnchainPoolsPanel
                pools={topOnchainPools}
                totalOnchainCount={venueStats.onchainCount}
                network={network}
                hasLoaded={hasLoadedFeeds}
                onSelectPool={(marketId) => handleOpenArena(marketId)}
                onFilterOnchain={() => setFilter("onchain")}
              />
            </section>

            {/* Filter Tabs + High-Density Institutional Markets Table */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  role="tablist"
                  aria-label="Filter markets"
                  className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-x-auto max-w-full scroll-strip"
                >
                  {[
                    { id: "all", label: "All" },
                    { id: "onchain", label: "On-chain" },
                    { id: "NBA", label: "NBA" },
                    { id: "NHL", label: "NHL" },
                    { id: "NFL", label: "NFL" },
                    { id: "tokens", label: "Token sprints" },
                    ...(availableCategoryCounts.poker > 0
                      ? [{ id: "poker", label: "Poker" }]
                      : []),
                    ...(availableCategoryCounts.esports > 0
                      ? [{ id: "esports", label: "Esports" }]
                      : []),
                    ...(availableCategoryCounts.vault > 0
                      ? [{ id: "vault", label: "Upcoming" }]
                      : []),
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={filter === item.id}
                      onClick={() => setFilter(item.id as FilterKey)}
                      className={`h-9 sm:h-7 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors duration-150 ${
                        filter === item.id
                          ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)]"
                          : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      {item.id === "onchain" && (
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--kindred-lamb)] shrink-0" />
                      )}
                      <span>{item.label}</span>
                      {item.id === "onchain" && onchainCount > 0 && (
                        <span className="font-mono-num text-xs text-[var(--ink-muted)]">
                          {onchainCount}
                        </span>
                      )}
                    </button>
                  ))}
                </div>

                {/* Mobile Search + Market Count */}
                <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-end">
                  <div className="flex sm:hidden items-center h-10 flex-1 max-w-60 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus-within:border-[var(--border-strong)] px-3 gap-2">
                    <Search
                      className="w-4 h-4 text-[var(--ink-muted)] shrink-0"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      enterKeyHint="search"
                      autoCapitalize="none"
                      autoCorrect="off"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search markets"
                      aria-label="Search markets"
                      className="w-full min-w-0 bg-transparent text-base sm:text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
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
                  <span className="font-mono-num text-xs text-[var(--ink-muted)] whitespace-nowrap">
                    {filteredMarkets.length}{" "}
                    {filteredMarkets.length === 1 ? "market" : "markets"}
                  </span>
                </div>
              </div>

              {/* Markets Table */}
              <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden">
                <div className="overflow-x-auto scroll-strip">
                  <table className="w-full min-w-196 table-fixed border-collapse text-left">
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
                        <th className="py-3 pl-3 pr-5 font-normal text-right w-28">
                          Closes
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {filteredMarkets.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="py-12 px-5 text-center text-sm text-[var(--ink-muted)]"
                          >
                            <div className="font-medium text-[var(--ink-primary)]">
                              {displayMarkets.length === 0
                                ? "No markets available right now"
                                : "No markets match your current filter"}
                            </div>
                            <div className="text-xs text-[var(--ink-muted)] mt-1">
                              {displayMarkets.length === 0
                                ? "Sync live scoreboards and Solana token sprints or launch a new market."
                                : searchQuery.trim()
                                  ? `No results for "${searchQuery.trim()}". Try clearing your search or switching tabs.`
                                  : "Switch back to All markets to browse active live pools."}
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                if (displayMarkets.length === 0) {
                                  void handleManualRefresh();
                                } else {
                                  setFilter("all");
                                  setSearchQuery("");
                                }
                              }}
                              className="btn-crisp mt-3 h-8 px-3.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-medium text-[var(--ink-primary)]"
                            >
                              {displayMarkets.length === 0
                                ? "Refresh live feeds"
                                : "Reset filters"}
                            </button>
                          </td>
                        </tr>
                      ) : (
                        filteredMarkets.map((market) => {
                          const prob = safeProb(market.yesProb, 0.5);
                          const yesCents = (prob * 100).toFixed(1);
                          const noCents = ((1 - prob) * 100).toFixed(1);
                          const activeL = dynamicLiquidity(
                            market.initialL,
                            market.remainingSec,
                            market.totalDurationSec
                          );
                          const delta = safeNumber(market.change24hPct, 0);
                          const contextLine = getLiveContextLine(market);
                          const volMeta = formatHonestVolume(market);

                          return (
                            <tr
                              key={market.id}
                              tabIndex={0}
                              onClick={() => handleOpenArena(market.id)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  handleOpenArena(market.id);
                                }
                              }}
                              className="hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] transition-colors duration-150 cursor-pointer group"
                            >
                              <td className="py-3.5 pl-5 pr-4 min-w-72 max-w-md">
                                <div className="flex items-start gap-2.5 min-w-0">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full mt-2 shrink-0 ${
                                      market.isOnchain
                                        ? "bg-[var(--kindred-lamb)]"
                                        : market.status === "live"
                                          ? "bg-[var(--yes)] animate-live-dot"
                                          : "bg-[var(--kindred-wolf)]"
                                    }`}
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div
                                      title={market.question}
                                      className="text-sm font-medium text-[var(--ink-primary)] leading-snug line-clamp-2 break-words"
                                    >
                                      {market.question}
                                    </div>
                                    <div className="flex items-center gap-2 text-xs text-[var(--ink-muted)] mt-1 min-w-0">
                                      {market.isOnchain ? (
                                        <>
                                          <span className="inline-flex items-center gap-1 text-[var(--kindred-lamb)] font-medium shrink-0 whitespace-nowrap">
                                            <span>On-chain</span>
                                          </span>
                                          {market.onchainMarketPda && (
                                            <>
                                              <span className="shrink-0" aria-hidden="true">
                                                ·
                                              </span>
                                              <a
                                                href={solscanAccountUrl(
                                                  market.onchainMarketPda,
                                                  market.onchainNetwork ?? network
                                                )}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                onClick={(e) => e.stopPropagation()}
                                                title={`View ${market.onchainMarketPda} on Solscan`}
                                                className="inline-flex items-center gap-1 font-mono-num text-[var(--ink-secondary)] hover:text-[var(--kindred-lamb)] shrink-0 whitespace-nowrap transition-colors duration-150"
                                              >
                                                <span>
                                                  {shortenAddress(market.onchainMarketPda)}
                                                </span>
                                                <ExternalLink
                                                  className="w-3 h-3"
                                                  strokeWidth={1.5}
                                                />
                                              </a>
                                            </>
                                          )}
                                        </>
                                      ) : (
                                        <>
                                          <span className="shrink-0 whitespace-nowrap">
                                            {market.categoryLabel}
                                          </span>
                                          <span className="shrink-0" aria-hidden="true">
                                            ·
                                          </span>
                                          <span className="shrink-0 whitespace-nowrap text-[var(--ink-muted)]">
                                            Paper · Ref
                                          </span>
                                        </>
                                      )}
                                      <span className="shrink-0" aria-hidden="true">
                                        ·
                                      </span>
                                      <span
                                        title={contextLine}
                                        className="font-mono-num text-[var(--ink-secondary)] truncate min-w-0"
                                      >
                                        {contextLine}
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
                                  className="btn-crisp inline-flex items-center justify-center h-10 sm:h-8 w-20 rounded-md bg-[var(--yes-muted)] hover:bg-[var(--yes)]/20 border border-[var(--yes-border)] font-mono-num text-xs font-medium text-[var(--yes-text)]"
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
                                  className="btn-crisp inline-flex items-center justify-center h-10 sm:h-8 w-20 rounded-md bg-[var(--no-muted)] hover:bg-[var(--no)]/20 border border-[var(--no-border)] font-mono-num text-xs font-medium text-[var(--no-text)]"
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
                                  {formatSignedPct(delta, 1)}
                                </span>
                              </td>

                              <td
                                className={`py-3.5 px-3 text-right font-mono-num text-xs whitespace-nowrap ${
                                  volMeta.isMuted
                                    ? "text-[var(--ink-muted)]"
                                    : "text-[var(--ink-primary)]"
                                }`}
                              >
                                {volMeta.value}
                              </td>

                              <td
                                className={`py-3.5 px-3 text-right font-mono-num text-xs whitespace-nowrap ${
                                  market.isOnchain
                                    ? "text-[var(--kindred-lamb)]"
                                    : "text-[var(--ink-muted)]"
                                }`}
                              >
                                {market.isOnchain
                                  ? activeL > 0 && activeL < 1000
                                    ? formatUsdPrecise(activeL)
                                    : formatCompactUsd(activeL)
                                  : `Sim ${formatCompactUsd(activeL)}`}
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
                className="btn-crisp min-h-10 sm:min-h-8 px-2 -ml-2 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                Markets
              </button>

              <div className="flex items-center gap-1 overflow-x-auto max-w-full scroll-strip">
                {switcherMarkets.map((m) => {
                  const isCurrent = m.id === activeMarket.id;
                  const shortTitle = getShortMarketTitle(m);
                  const prob = safeProb(m.yesProb, 0.5);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      title={m.question}
                      onClick={() => setActiveMarketId(m.id)}
                      className={`btn-crisp h-9 sm:h-7 max-w-48 px-2.5 rounded-md border font-mono-num text-xs font-medium whitespace-nowrap inline-flex items-center gap-1.5 shrink-0 ${
                        isCurrent
                          ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                          : "bg-transparent border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface)]"
                      }`}
                    >
                      <span className="truncate">{shortTitle}</span>
                      <span className="shrink-0">· {(prob * 100).toFixed(1)}¢</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Clean 1-Row Market Header */}
            <section className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      activeMarket.isOnchain
                        ? "bg-[var(--kindred-lamb)]"
                        : activeMarket.status === "live"
                          ? "bg-[var(--yes)] animate-live-dot"
                          : "bg-[var(--kindred-wolf)]"
                    }`}
                  />
                  {activeMarket.isOnchain ? (
                    <>
                      <span className="text-[var(--kindred-lamb)] font-medium whitespace-nowrap">
                        On-chain
                      </span>
                      {activeMarket.onchainMarketPda && (
                        <>
                          <span aria-hidden="true">·</span>
                          <a
                            href={solscanAccountUrl(
                              activeMarket.onchainMarketPda,
                              activeMarket.onchainNetwork ?? network
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`View ${activeMarket.onchainMarketPda} on Solscan`}
                            className="inline-flex items-center gap-1 font-mono-num text-[var(--ink-secondary)] hover:text-[var(--kindred-lamb)] whitespace-nowrap transition-colors duration-150"
                          >
                            <span>
                              {shortenAddress(activeMarket.onchainMarketPda)}
                            </span>
                            <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
                          </a>
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="text-[var(--ink-secondary)] truncate max-w-48">
                        {activeMarket.categoryLabel}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="text-[var(--ink-muted)] whitespace-nowrap">
                        Paper · Ref
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-num text-[var(--ink-secondary)] whitespace-nowrap">
                    {activeMarket.status === "vault"
                      ? "Vault open"
                      : `Closes in ${formatCountdown(activeMarket.remainingSec)}`}
                  </span>
                  {activeMarket.tradersCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num whitespace-nowrap">
                        {formatCountLabel(activeMarket.tradersCount, "trader", "traders")}
                      </span>
                    </>
                  )}
                  {activeMarket.externalRef &&
                  Number.isFinite(activeMarket.externalRef.yesProb) ? (
                    (() => {
                      const refProb = Math.min(
                        1,
                        Math.max(0, activeMarket.externalRef.yesProb)
                      );
                      const deltaCents =
                        (safeProb(activeMarket.yesProb, 0.5) - refProb) * 100;
                      const deltaClass =
                        Math.abs(deltaCents) < 0.05
                          ? "text-[var(--ink-muted)]"
                          : deltaCents > 0
                            ? "text-[var(--yes-text)]"
                            : "text-[var(--no-text)]";
                      return (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            title={`Polymarket Yes ref ${formatProbCents(refProb)} vs Kindred ${formatProbCents(safeProb(activeMarket.yesProb, 0.5))}`}
                            className="inline-flex items-center gap-1 font-mono-num whitespace-nowrap"
                          >
                            {activeMarket.externalRef.url ? (
                              <a
                                href={activeMarket.externalRef.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors duration-150"
                              >
                                <span className="font-sans">Polymarket ref</span>
                                <span>{formatProbCents(refProb)}</span>
                                <ExternalLink
                                  className="w-3 h-3 shrink-0"
                                  strokeWidth={1.5}
                                />
                              </a>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[var(--ink-secondary)]">
                                <span className="font-sans">Polymarket ref</span>
                                <span>{formatProbCents(refProb)}</span>
                              </span>
                            )}
                            <span className={deltaClass}>
                              (Δ {formatSignedCentsDelta(deltaCents)})
                            </span>
                          </span>
                        </>
                      );
                    })()
                  ) : activeMarket.category === "tokens" ||
                    activeMarket.category === "poker" ||
                    activeMarket.isOnchain ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[var(--ink-muted)] whitespace-nowrap">
                        pm-AMM native
                      </span>
                    </>
                  ) : null}
                </div>

                <h1 className="text-xl sm:text-2xl font-medium text-[var(--ink-primary)] leading-snug break-words">
                  {activeMarket.question}
                </h1>
              </div>

              {(() => {
                const arenaVol = formatHonestVolume(activeMarket);
                const arenaL = dynamicLiquidity(
                  activeMarket.initialL,
                  activeMarket.remainingSec,
                  activeMarket.totalDurationSec
                );
                return (
                  <div className="flex items-center gap-6 shrink-0 font-mono-num">
                    <div className="text-left sm:text-right">
                      <div className="font-sans text-xs text-[var(--ink-muted)]">
                        {arenaVol.label}
                      </div>
                      <div className="text-base font-medium text-[var(--ink-primary)] mt-0.5">
                        {arenaVol.value === "—" ? "Paper · Ref" : arenaVol.value}
                      </div>
                    </div>
                    <div className="h-8 w-px bg-[var(--border-hairline)]" />
                    <div className="text-left sm:text-right">
                      <div className="font-sans text-xs text-[var(--ink-muted)]">
                        {activeMarket.isOnchain ? "Active depth" : "Sim depth"}
                      </div>
                      <div
                        className={`text-base font-medium mt-0.5 ${
                          activeMarket.isOnchain
                            ? "text-[var(--kindred-lamb)]"
                            : "text-[var(--ink-secondary)]"
                        }`}
                      >
                        {activeMarket.isOnchain && arenaL > 0 && arenaL < 1000
                          ? formatUsdPrecise(arenaL)
                          : formatCompactUsd(arenaL)}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </section>

            {/* 2-Column Split: Left (LiveStage -> ArenaCharts) | Right (356px sticky TradeTicket) */}
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_356px] gap-4 items-start">
              <div className="space-y-4 min-w-0">
                <LiveStage market={activeMarket} />
                <ArenaCharts market={activeMarket} />
              </div>

              <TradeTicket
                market={activeMarket}
                selectedSide={selectedSide}
                onSelectSide={setSelectedSide}
                onExecuteTrade={handleExecuteTrade}
                positions={positions}
              />
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-[var(--border-hairline)] mt-12 safe-bottom">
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

      {curatorMode && (
        <CreateMarketModal
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          onCreate={handleCreateMarket}
        />
      )}

      {/* Dev-only break-ui dataset switcher (only mounted when ?data= is present in development) */}
      {process.env.NODE_ENV === "development" && devFixture !== null && (
        <div
          role="region"
          aria-label="Dev dataset switcher"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1 p-1 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono-num"
        >
          {(
            [
              { id: "live", label: "Demo data" },
              { id: "worst", label: "Worst case" },
              { id: "empty", label: "Empty" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleSelectDevFixture(opt.id)}
              className={`h-7 px-3 rounded-full whitespace-nowrap ${
                devFixture === opt.id
                  ? "bg-[#eef1f7] text-[#0b0d13] font-medium"
                  : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ===================== FEATURED LIVE MARKET (65% SHOWCASE) ===================== */
function FeaturedLiveMarket({
  market,
  network,
  onOpenArena,
}: {
  market: KindredMarket;
  network: SolanaNetwork;
  onOpenArena: (id: string, side?: "YES" | "NO") => void;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const safeYes = safeProb(market.yesProb, 0.5);
  const activeL = dynamicLiquidity(
    market.initialL,
    market.remainingSec,
    market.totalDurationSec
  );
  const yesCents = (safeYes * 100).toFixed(1);
  const noCents = ((1 - safeYes) * 100).toFixed(1);

  const series = useMemo(() => {
    const cleanBase = market.history
      .slice(0, -1)
      .filter((pt) => Number.isFinite(pt.yesProb))
      .map((pt) => ({ ...pt, yesProb: safeProb(pt.yesProb, safeYes) }));
    return [...cleanBase, { t: "Now", yesProb: safeYes }];
  }, [market.history, safeYes]);

  const startProb = series[0]?.yesProb ?? 0.5;
  const deltaCents = (safeYes - startProb) * 100;

  // Clean 192px (h-48) probability chart geometry
  const w = 720;
  const h = 190;
  const padLeft = 8;
  const padRight = 40;
  const padTop = 14;
  const padBottom = 18;
  const plotW = w - padLeft - padRight;
  const plotH = h - padTop - padBottom;

  const { coords, linePath, areaPath, lastCoord } = useMemo(() => {
    const nextCoords = series.map((pt, idx) => ({
      x: padLeft + (idx / Math.max(1, series.length - 1)) * plotW,
      y: padTop + (1 - pt.yesProb) * plotH,
      pt,
    }));
    const nextLinePath = buildSmoothSvgPath(nextCoords, padTop, padTop + plotH);
    const nextLast = nextCoords[nextCoords.length - 1];
    const nextFirst = nextCoords[0];
    const nextAreaPath =
      nextCoords.length >= 2
        ? `${nextLinePath} L${nextLast.x.toFixed(1)},${(h - padBottom).toFixed(1)} L${nextFirst.x.toFixed(1)},${(h - padBottom).toFixed(1)} Z`
        : "";
    return {
      coords: nextCoords,
      linePath: nextLinePath,
      areaPath: nextAreaPath,
      lastCoord: nextLast,
    };
  }, [series, plotW, plotH]);

  const activeCoord =
    hoverIdx !== null ? coords[hoverIdx] ?? lastCoord : lastCoord;

  const liveScoreLine = getLiveContextLine(market);
  const volMeta = formatHonestVolume(market);

  return (
    <article className="min-h-104 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 flex flex-col justify-between gap-4">
      {/* Header Row: Live Score + Title + Spot Price */}
      <div className="space-y-3 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                market.isOnchain
                  ? "bg-[var(--kindred-lamb)]"
                  : "bg-[var(--yes)] animate-live-dot"
              }`}
            />
            {market.isOnchain ? (
              <>
                <span className="text-[var(--kindred-lamb)] font-medium shrink-0 whitespace-nowrap">
                  On-chain
                </span>
                {market.onchainMarketPda && (
                  <a
                    href={solscanAccountUrl(
                      market.onchainMarketPda,
                      market.onchainNetwork ?? network
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono-num text-[var(--ink-secondary)] hover:text-[var(--kindred-lamb)] shrink-0 whitespace-nowrap transition-colors duration-150"
                  >
                    <span>{shortenAddress(market.onchainMarketPda)}</span>
                    <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
                  </a>
                )}
              </>
            ) : (
              <>
                <span className="text-[var(--ink-secondary)] shrink-0 whitespace-nowrap">
                  {market.categoryLabel}
                </span>
                <span className="text-[var(--border-strong)] shrink-0" aria-hidden="true">
                  ·
                </span>
                <span className="text-[var(--ink-muted)] shrink-0 whitespace-nowrap">
                  Paper · Ref
                </span>
              </>
            )}
            <span className="text-[var(--border-strong)] shrink-0" aria-hidden="true">
              ·
            </span>
            <span
              title={liveScoreLine}
              className="font-mono-num text-[var(--ink-primary)] font-medium truncate min-w-0"
            >
              {liveScoreLine}
            </span>
          </div>

          <div className="flex items-center gap-3 font-mono-num text-[var(--ink-muted)] shrink-0 whitespace-nowrap">
            <span>
              {market.status === "vault"
                ? "Vault open"
                : `Closes in ${formatCountdown(market.remainingSec)}`}
            </span>
            {volMeta.value !== "—" && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--ink-secondary)]">
                  {volMeta.value}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2 sm:gap-4 min-w-0 min-h-14">
          <h1
            title={market.question}
            className="text-xl sm:text-2xl font-medium text-[var(--ink-primary)] leading-snug min-w-0 flex-1 line-clamp-2 break-words"
          >
            {market.question}
          </h1>
          <div className="flex items-baseline gap-2.5 shrink-0 font-mono-num whitespace-nowrap">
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
      <div className="relative min-w-0">
        <div className="flex items-center justify-between gap-3 text-xs font-mono-num mb-1 min-w-0">
          <div className="flex items-center gap-2.5 text-[var(--ink-muted)] min-w-0 flex-1 overflow-hidden">
            <span className="shrink-0 whitespace-nowrap">{activeCoord.pt.t}</span>
            <span className="text-[var(--yes-text)] shrink-0 whitespace-nowrap">
              Yes {(activeCoord.pt.yesProb * 100).toFixed(1)}¢
            </span>
            <span className="text-[var(--no-text)] shrink-0 whitespace-nowrap">
              No {((1 - activeCoord.pt.yesProb) * 100).toFixed(1)}¢
            </span>
            {activeCoord.pt.event && (
              <span
                title={activeCoord.pt.event}
                className="text-[var(--ink-secondary)] font-sans truncate min-w-0"
              >
                · {activeCoord.pt.event}
              </span>
            )}
          </div>
          <span
            className={`shrink-0 whitespace-nowrap ${
              market.isOnchain
                ? "text-[var(--kindred-lamb)]"
                : "text-[var(--ink-muted)]"
            }`}
          >
            {market.isOnchain ? "L(t)" : "Sim L(t)"} {formatCompactUsd(activeL)}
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
        <DualityBar yesProb={market.yesProb} />

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenArena(market.id, "YES")}
            className="btn-crisp h-11 sm:h-9 px-4 rounded-lg bg-[var(--yes-muted)] hover:bg-[var(--yes)]/20 border border-[var(--yes-border)] text-[var(--yes-text)] text-xs font-medium font-mono-num"
          >
            Trade Yes {yesCents}¢
          </button>

          <button
            type="button"
            onClick={() => onOpenArena(market.id, "NO")}
            className="btn-crisp h-11 sm:h-9 px-4 rounded-lg bg-[var(--no-muted)] hover:bg-[var(--no)]/20 border border-[var(--no-border)] text-[var(--no-text)] text-xs font-medium font-mono-num"
          >
            Trade No {noCents}¢
          </button>

          <button
            type="button"
            onClick={() => onOpenArena(market.id)}
            className="btn-crisp ml-auto min-h-10 sm:min-h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]"
          >
            <span>Open terminal</span>
            <ArrowUpRight className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>
      </div>
    </article>
  );
}

/* ===================== REAL ON-CHAIN $PREDICT POOLS PANEL (35% SHOWCASE) ===================== */
function OnchainPoolsPanel({
  pools,
  totalOnchainCount,
  network,
  hasLoaded,
  onSelectPool,
  onFilterOnchain,
}: {
  pools: KindredMarket[];
  totalOnchainCount: number;
  network: SolanaNetwork;
  hasLoaded: boolean;
  onSelectPool: (marketId: string) => void;
  onFilterOnchain: () => void;
}) {
  return (
    <aside className="min-h-104 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] flex flex-col overflow-hidden">
      <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--kindred-lamb)] shrink-0" />
          <h2 className="text-sm font-medium text-[var(--ink-primary)] truncate">
            On-chain pm-AMM pools
          </h2>
        </div>

        <button
          type="button"
          onClick={onFilterOnchain}
          className="btn-crisp h-8 sm:h-6 px-2 rounded-md border border-transparent hover:border-[var(--border-hairline)] hover:bg-[var(--bg-elevated)] font-mono-num text-xs text-[var(--kindred-lamb)] whitespace-nowrap shrink-0"
        >
          {totalOnchainCount > 0
            ? `All ${totalOnchainCount}`
            : network === "devnet"
              ? "Devnet"
              : "Mainnet"}
        </button>
      </div>

      <div className="px-4 py-2 border-b border-[var(--border-hairline)] grid grid-cols-[minmax(0,1fr)_64px_76px] gap-2 text-xs text-[var(--ink-muted)]">
        <span>Pool ({network === "devnet" ? "Devnet" : "Mainnet"})</span>
        <span className="text-right">Yes</span>
        <span className="text-right">Vault</span>
      </div>

      <div className="divide-y divide-[var(--border-hairline)] flex-1">
        {pools.length === 0 ? (
          <div className="h-full min-h-48 px-4 py-8 flex flex-col items-center justify-center text-center gap-1">
            <div className="text-xs font-medium text-[var(--ink-primary)]">
              {hasLoaded
                ? `No active pools on ${network === "devnet" ? "Devnet" : "Mainnet"}`
                : "Loading Solana pools..."}
            </div>
            <div className="text-xs text-[var(--ink-muted)]">
              Real $PREDICT pm-AMM pools from Solana RPC appear here.
            </div>
          </div>
        ) : (
          pools.map((pool) => {
            const prob = safeProb(pool.yesProb, 0.5);
            const vaultUsdc = Math.max(
              0,
              safeNumber(pool.onchainCollateralVaultUsdc ?? pool.volumeUsdc, 0)
            );
            return (
              <div
                key={pool.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectPool(pool.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectPool(pool.id);
                  }
                }}
                className="w-full px-4 py-2.5 grid grid-cols-[minmax(0,1fr)_64px_76px] gap-2 items-center text-left hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] focus:outline-none transition-colors duration-150 cursor-pointer"
              >
                <div className="min-w-0">
                  <div
                    title={pool.question}
                    className="text-xs font-medium text-[var(--ink-primary)] truncate"
                  >
                    {pool.question}
                  </div>
                  <div className="flex items-center gap-1.5 text-xs font-mono-num text-[var(--ink-muted)] mt-0.5 min-w-0">
                    {pool.onchainMarketPda && (
                      <a
                        href={solscanAccountUrl(
                          pool.onchainMarketPda,
                          pool.onchainNetwork ?? network
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--kindred-lamb)] transition-colors duration-150 truncate"
                      >
                        <span>{shortenAddress(pool.onchainMarketPda)}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" strokeWidth={1.5} />
                      </a>
                    )}
                    <span className="shrink-0" aria-hidden="true">·</span>
                    <span className="shrink-0 whitespace-nowrap">
                      No {((1 - prob) * 100).toFixed(1)}¢
                    </span>
                  </div>
                </div>

                <span className="font-mono-num text-xs font-medium text-[var(--yes-text)] text-right whitespace-nowrap">
                  {(prob * 100).toFixed(1)}¢
                </span>

                <span className="font-mono-num text-xs font-medium text-[var(--ink-primary)] text-right whitespace-nowrap">
                  {vaultUsdc > 0 && vaultUsdc < 1000
                    ? formatUsdPrecise(vaultUsdc)
                    : formatCompactUsd(vaultUsdc)}
                </span>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
