"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ArrowLeft, ArrowUpRight, ChevronDown, ExternalLink, RefreshCw, Search } from "lucide-react";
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
import {
  evaluateOnchainCuration,
  groupMarketsForLobby,
  selectTrendingItem,
  type LobbyMarketItem,
  type MultiOptionEventItem,
} from "@/lib/market-groups";
import { dynamicLiquidity } from "@/lib/pm-amm";
import {
  shortenAddress,
  solscanAccountUrl,
  type SolanaNetwork,
} from "@/lib/solana-config";
import type { EspnSummaryResponse, LiveMarketsResponse } from "@/lib/live-feeds";
import { TopNav } from "./TopNav";
import { LiveStage } from "./LiveStage";
import { ArenaCharts } from "./ArenaCharts";
import { TradeTicket, UserPosition } from "./TradeTicket";
import { CreateMarketModal } from "./CreateMarketModal";
import { PortfolioView } from "./PortfolioView";
import { useKindredWallet } from "./KindredWalletProvider";

type FilterKey =
  | "all"
  | "onchain"
  | "live_sports"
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

function getClientDeepLinkMarketId(): string | null {
  if (typeof window === "undefined") return null;
  const val = new URLSearchParams(window.location.search).get("market")?.trim();
  return val || null;
}

function getClientDeepLinkSide(): "YES" | "NO" | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("side")?.trim().toUpperCase();
  if (raw === "YES" || raw === "NO") return raw;
  return null;
}

function getServerNull(): null {
  return null;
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
  const [dismissedDeepLink, setDismissedDeepLink] = useState<boolean>(false);
  const [selectedSideOverride, setSelectedSideOverride] = useState<"YES" | "NO" | null>(null);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [showUnlistedDevnet, setShowUnlistedDevnet] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [hasLoadedFeeds, setHasLoadedFeeds] = useState<boolean>(false);
  const deepLinkMarketId = useSyncExternalStore(
    subscribeDevFixture,
    getClientDeepLinkMarketId,
    getServerNull
  );
  const deepLinkSide = useSyncExternalStore(
    subscribeDevFixture,
    getClientDeepLinkSide,
    getServerNull
  );
  const effectiveActiveMarketId =
    activeMarketId ?? (dismissedDeepLink ? null : deepLinkMarketId);
  const selectedSide: "YES" | "NO" =
    selectedSideOverride ?? deepLinkSide ?? "YES";
  const setSelectedSide = (side: "YES" | "NO") => setSelectedSideOverride(side);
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

  const { curatedOnchainMarkets, hiddenDevnetCount } = useMemo(() => {
    const curated: KindredMarket[] = [];
    let hidden = 0;
    for (const m of activeOnchainMarkets) {
      if (evaluateOnchainCuration(m).keep) {
        curated.push(m);
      } else {
        hidden += 1;
      }
    }
    return { curatedOnchainMarkets: curated, hiddenDevnetCount: hidden };
  }, [activeOnchainMarkets]);

  const visibleOnchainMarkets = showUnlistedDevnet
    ? activeOnchainMarkets
    : curatedOnchainMarkets;

  const markets = useMemo(() => {
    const seen = new Set<string>();
    const combined: KindredMarket[] = [];
    for (const group of [customMarkets, visibleOnchainMarkets, offchainMarkets]) {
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
  }, [customMarkets, offchainMarkets, visibleOnchainMarkets, network]);

  const displayMarkets = useMemo(() => {
    if (devFixture === "worst") return WORST_CASE_MARKETS;
    if (devFixture === "empty") return [];
    return markets;
  }, [devFixture, markets]);

  const effectiveHiddenDevnetCount =
    devFixture === "worst" || devFixture === "empty" ? 0 : hiddenDevnetCount;

  const onchainCount = useMemo(
    () => displayMarkets.filter((m) => m.isOnchain).length,
    [displayMarkets]
  );

  const customMarketIdsRef = useRef<Set<string>>(new Set());
  const tradedMarketIdsRef = useRef<Set<string>>(new Set());
  const activeMarketIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeMarketIdRef.current = effectiveActiveMarketId;
  }, [effectiveActiveMarketId]);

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

  const activeMarket = effectiveActiveMarketId
    ? displayMarkets.find((m) => m.id === effectiveActiveMarketId) ?? null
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

  const venueStats = useMemo(() => {
    if (effectiveActiveMarketId) {
      return {
        onchainTvlUsdc: 0,
        onchainCount: 0,
      };
    }
    const onchainList = displayMarkets.filter((m) => m.isOnchain);
    const onchainTvlUsdc = onchainList.reduce(
      (sum, m) =>
        sum +
        Math.max(
          0,
          safeNumber(m.onchainCollateralVaultUsdc ?? m.volumeUsdc, 0)
        ),
      0
    );

    return {
      onchainTvlUsdc,
      onchainCount: onchainList.length,
    };
  }, [effectiveActiveMarketId, displayMarkets]);

  const availableCategoryCounts = useMemo(() => {
    let liveSports = 0;
    let liveNba = 0;
    let liveNhl = 0;
    let liveNfl = 0;
    let poker = 0;
    let esports = 0;
    let vault = 0;
    for (const m of displayMarkets) {
      if (m.category === "sports" && m.status === "live") {
        liveSports += 1;
        if (matchesLeagueFilter(m, "NBA")) liveNba += 1;
        if (matchesLeagueFilter(m, "NHL")) liveNhl += 1;
        if (matchesLeagueFilter(m, "NFL")) liveNfl += 1;
      }
      if (m.category === "poker") poker += 1;
      if (m.category === "esports") esports += 1;
      if (m.status === "vault") vault += 1;
    }
    return { liveSports, liveNba, liveNhl, liveNfl, poker, esports, vault };
  }, [displayMarkets]);

  const effectiveFilter: FilterKey = useMemo(() => {
    if (filter === "live_sports" && availableCategoryCounts.liveSports === 0) return "all";
    if (filter === "NBA" && availableCategoryCounts.liveNba === 0) return "all";
    if (filter === "NHL" && availableCategoryCounts.liveNhl === 0) return "all";
    if (filter === "NFL" && availableCategoryCounts.liveNfl === 0) return "all";
    if (filter === "poker" && availableCategoryCounts.poker === 0) return "all";
    if (filter === "esports" && availableCategoryCounts.esports === 0) return "all";
    if (filter === "vault" && availableCategoryCounts.vault === 0) return "all";
    return filter;
  }, [filter, availableCategoryCounts]);

  const filteredMarkets = useMemo(() => {
    if (effectiveActiveMarketId) return [];
    const q = searchQuery.trim().toLowerCase();
    return displayMarkets.filter((m) => {
      if (effectiveFilter === "all") {
        const isCuratedOnchainOrCustom =
          Boolean(m.isOnchain) || m.id.startsWith("custom-");
        const isLiveTokenSprint = m.category === "tokens";
        const isLiveSports = m.category === "sports" && m.status === "live";
        const isOtherLive =
          (m.category === "poker" || m.category === "esports") &&
          m.status === "live";
        if (
          !isCuratedOnchainOrCustom &&
          !isLiveTokenSprint &&
          !isLiveSports &&
          !isOtherLive
        ) {
          return false;
        }
      }
      if (effectiveFilter === "onchain" && !m.isOnchain) return false;
      if (
        effectiveFilter === "live_sports" &&
        !(m.category === "sports" && m.status === "live")
      ) {
        return false;
      }
      if (effectiveFilter === "vault" && m.status !== "vault") return false;
      if (
        effectiveFilter === "NBA" &&
        !(m.status === "live" && matchesLeagueFilter(m, "NBA"))
      ) {
        return false;
      }
      if (
        effectiveFilter === "NHL" &&
        !(m.status === "live" && matchesLeagueFilter(m, "NHL"))
      ) {
        return false;
      }
      if (
        effectiveFilter === "NFL" &&
        !(m.status === "live" && matchesLeagueFilter(m, "NFL"))
      ) {
        return false;
      }
      if (
        effectiveFilter === "tokens" &&
        (m.category !== "tokens" || Boolean(m.isOnchain))
      ) {
        return false;
      }
      if (
        (effectiveFilter === "poker" || effectiveFilter === "esports") &&
        m.category !== effectiveFilter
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
  }, [effectiveActiveMarketId, displayMarkets, effectiveFilter, searchQuery]);

  const lobbyItems = useMemo(
    () => groupMarketsForLobby(filteredMarkets),
    [filteredMarkets]
  );

  const showSpotlight = effectiveFilter === "all" && !searchQuery.trim();

  const trendingItem = useMemo(
    () => (showSpotlight ? selectTrendingItem(lobbyItems) : null),
    [showSpotlight, lobbyItems]
  );

  const heroPlaylist = useMemo(() => {
    if (!showSpotlight || !trendingItem) return [];
    const selected: LobbyMarketItem[] = [trendingItem];
    const seen = new Set<string>([trendingItem.id]);
    const pushItem = (candidate: LobbyMarketItem | undefined) => {
      if (!candidate || seen.has(candidate.id) || selected.length >= 6) return;
      seen.add(candidate.id);
      selected.push(candidate);
    };

    // Prioritize a balanced mix: top on-chain groups, live in-game sports, and live token sprints
    const onchainGroups = lobbyItems.filter(
      (i) => i.kind === "group" && i.isOnchain
    );
    const liveSportsItems = lobbyItems.filter(
      (i) =>
        i.kind === "single" &&
        i.market.category === "sports" &&
        i.market.status === "live"
    );
    const tokenSprintItems = lobbyItems.filter(
      (i) =>
        i.kind === "single" &&
        i.market.category === "tokens" &&
        !i.market.isOnchain
    );

    pushItem(onchainGroups[0]);
    pushItem(onchainGroups[1]);
    pushItem(liveSportsItems[0]);
    pushItem(liveSportsItems[1]);
    pushItem(tokenSprintItems[0]);
    for (const item of [...liveSportsItems, ...onchainGroups, ...tokenSprintItems, ...lobbyItems]) {
      pushItem(item);
      if (selected.length >= 6) break;
    }
    return selected;
  }, [showSpotlight, trendingItem, lobbyItems]);

  const microMarkets = useMemo(() => {
    if (!showSpotlight) return [];
    return filteredMarkets
      .filter(
        (m) =>
          m.status === "live" &&
          m.totalDurationSec > 0 &&
          m.totalDurationSec <= 3600
      )
      .slice(0, 4);
  }, [showSpotlight, filteredMarkets]);

  const gridItems = useMemo(() => {
    if (!trendingItem) return lobbyItems;
    return lobbyItems.filter((item) => item.id !== trendingItem.id);
  }, [lobbyItems, trendingItem]);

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
    setDismissedDeepLink(true);
    setActiveMarketId(null);
    setActiveTab("markets");
  };

  const handleGoPortfolio = () => {
    setDismissedDeepLink(true);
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
          /* ===================== HARDWARE INSTRUMENTS LOBBY ===================== */
          <div className="space-y-6">
            {/* World-Inspired Dual-Column Matte-Carbon Hero: Live Curve Stage + Ranked Trending Playlist */}
            {heroPlaylist.length > 0 && (
              <TrendingSpotlight
                playlist={heroPlaylist}
                network={network}
                onOpenArena={handleOpenArena}
              />
            )}

            {/* 5m–15m Continuous Micro-Markets Strip (Same-Feed Oracle, >= 300s pm-AMM Compliant) */}
            {microMarkets.length > 0 && (
              <MicroMarketsStrip
                markets={microMarkets}
                onOpenArena={handleOpenArena}
              />
            )}

            {/* Single Clean Category Bar + Quiet Inline Live Summary */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div
                role="tablist"
                aria-label="Filter markets"
                className="inline-flex items-center gap-1.5 overflow-x-auto max-w-full pb-0.5 scroll-strip"
              >
                {[
                  { id: "all", label: "All", count: 0 },
                  { id: "onchain", label: "On-chain", count: onchainCount },
                  ...(availableCategoryCounts.liveSports > 0
                    ? [
                        {
                          id: "live_sports",
                          label: "Live sports",
                          count: availableCategoryCounts.liveSports,
                        },
                      ]
                    : []),
                  { id: "tokens", label: "Token sprints", count: 0 },
                  ...(availableCategoryCounts.poker > 0
                    ? [{ id: "poker", label: "WSOP Poker", count: availableCategoryCounts.poker }]
                    : []),
                  ...(availableCategoryCounts.esports > 0
                    ? [{ id: "esports", label: "Esports", count: availableCategoryCounts.esports }]
                    : []),
                  ...(availableCategoryCounts.vault > 0
                    ? [
                        {
                          id: "vault",
                          label: "Upcoming",
                          count: availableCategoryCounts.vault,
                        },
                      ]
                    : []),
                ].map((item) => {
                  const isActive = effectiveFilter === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setFilter(item.id as FilterKey)}
                      className={`btn-crisp h-9 sm:h-8 px-3.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors duration-150 ${
                        isActive
                          ? "bg-[var(--cta-bg)] text-[var(--cta-ink)]"
                          : "bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:bg-[#ffffff] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      {(item.id === "onchain" || item.id === "live_sports") && (
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            item.id === "live_sports"
                              ? "bg-[var(--hw-signal)] animate-live-dot"
                              : "bg-[var(--hw-signal)]"
                          }`}
                        />
                      )}
                      <span>{item.label}</span>
                      {item.count > 0 && (
                        <span
                          className={`font-mono-num text-xs ${
                            isActive ? "opacity-80" : "text-[var(--ink-muted)]"
                          }`}
                        >
                          {item.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Mobile Search + Compact Real On-chain Status */}
              <div className="flex items-center gap-2.5 w-full sm:w-auto justify-between sm:justify-end">
                <div className="flex sm:hidden items-center h-10 flex-1 max-w-64 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus-within:border-[var(--border-strong)] px-3 gap-2">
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

                <div className="hidden md:flex items-center gap-2 text-xs text-[var(--ink-muted)] font-mono-num whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5 text-[var(--kindred-lamb)] font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--kindred-lamb)]" />
                    {venueStats.onchainCount} on-chain
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {venueStats.onchainTvlUsdc > 0 && venueStats.onchainTvlUsdc < 1000
                      ? formatUsdPrecise(venueStats.onchainTvlUsdc)
                      : formatCompactUsd(venueStats.onchainTvlUsdc)}{" "}
                    TVL
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => void handleManualRefresh()}
                  disabled={isRefreshing}
                  aria-label="Refresh markets"
                  title="Refresh live feeds"
                  className="btn-crisp h-9 w-9 sm:h-8 sm:w-8 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] shrink-0 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`}
                    strokeWidth={1.5}
                  />
                </button>
              </div>
            </div>

            {effectiveFilter === "vault" && (
              <p className="text-xs text-[var(--ink-secondary)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-xl px-4 py-2.5 leading-relaxed">
                Live continuous-score sports automatically promote to the main Lobby once tip-off begins, where dynamic pm-AMM liquidity decay shines.
              </p>
            )}

            {/* Scannable 3-Column Warm-Ivory Grid (Binary + Polymarket-style Multi-Option Cards) */}
            {lobbyItems.length === 0 ? (
              <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] py-16 px-6 text-center flex flex-col items-center justify-center gap-2">
                <div className="text-base font-medium text-[var(--ink-primary)]">
                  {!hasLoadedFeeds
                    ? "Loading live markets..."
                    : displayMarkets.length === 0
                      ? "No markets available right now"
                      : "No markets match your filter"}
                </div>
                <p className="text-xs text-[var(--ink-muted)] max-w-sm leading-relaxed">
                  {!hasLoadedFeeds
                    ? "Syncing Solana $PREDICT pools and live reference feeds."
                    : searchQuery.trim()
                      ? `No results for "${searchQuery.trim()}". Try clearing your search or switching categories.`
                      : "Switch back to All to browse active on-chain pools and live reference markets."}
                </p>
                {hasLoadedFeeds && (
                  <button
                    type="button"
                    onClick={() => {
                      if (displayMarkets.length === 0) {
                        void handleManualRefresh();
                      } else if (
                        effectiveFilter === "all" &&
                        !searchQuery.trim() &&
                        availableCategoryCounts.vault > 0
                      ) {
                        setFilter("vault");
                      } else {
                        setFilter("all");
                        setSearchQuery("");
                      }
                    }}
                    className="btn-crisp mt-2 h-9 px-4 rounded-lg bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-ink)] text-xs font-medium"
                  >
                    {displayMarkets.length === 0
                      ? "Refresh feeds"
                      : effectiveFilter === "all" &&
                          !searchQuery.trim() &&
                          availableCategoryCounts.vault > 0
                        ? `Browse upcoming (${availableCategoryCounts.vault})`
                        : "Show all markets"}
                  </button>
                )}
              </section>
            ) : (
              <section
                aria-label="Markets"
                className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
              >
                {gridItems.map((item) =>
                  item.kind === "group" ? (
                    <MultiOptionEventCard
                      key={item.id}
                      event={item}
                      network={network}
                      onOpenArena={handleOpenArena}
                    />
                  ) : (
                    <MarketCard
                      key={item.id}
                      market={item.market}
                      network={network}
                      onOpenArena={handleOpenArena}
                    />
                  )
                )}
              </section>
            )}

            {effectiveHiddenDevnetCount > 0 &&
              (effectiveFilter === "all" || effectiveFilter === "onchain") &&
              (() => {
                const rawPoolScope = network === "devnet" ? "Devnet" : "unlisted";
                const rawPoolUnit =
                  effectiveHiddenDevnetCount === 1 ? "pool" : "pools";
                return (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <p className="text-xs text-[var(--ink-muted)]">
                      {showUnlistedDevnet
                        ? `Showing ${effectiveHiddenDevnetCount} raw ${rawPoolScope} ${rawPoolUnit} alongside curated continuous pm-AMM markets.`
                        : `${effectiveHiddenDevnetCount} noisy ${rawPoolScope} ${rawPoolUnit} hidden to keep the lobby focused on continuous pm-AMM markets.`}
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowUnlistedDevnet((v) => !v)}
                      className="btn-crisp h-8 px-3.5 rounded-full bg-[var(--bg-surface)] hover:bg-[#ffffff] border border-[var(--border-hairline)] text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] whitespace-nowrap shrink-0 transition-colors duration-150"
                    >
                      {showUnlistedDevnet
                        ? `Hide raw ${rawPoolScope} ${rawPoolUnit}`
                        : `Show +${effectiveHiddenDevnetCount} raw ${rawPoolScope} ${rawPoolUnit}`}
                    </button>
                  </div>
                );
              })()}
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
                  ? "bg-[var(--cta-bg)] text-[var(--cta-ink)] font-medium"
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

/* ===================== HARDWARE INSTRUMENTS: TRENDING SPOTLIGHT + CALM IVORY CARDS ===================== */
const LED_SEGMENT_INDICES = Array.from({ length: 24 }, (_, idx) => idx);
const CARD_TICK_INDICES = Array.from({ length: 20 }, (_, idx) => idx);

function formatPayoutMultiplier(prob: number): string {
  const safe = Math.min(0.99, Math.max(0.01, prob));
  return `${(1 / safe).toFixed(2)}×`;
}

function HeroProbabilityChart({
  history,
  currentProb,
  label,
}: {
  history: { t: string; yesProb: number }[];
  currentProb: number;
  label: string;
}) {
  const safeCurrent = safeProb(currentProb, 0.5);
  const points =
    history.length >= 2
      ? history.map((pt) => safeProb(pt.yesProb, safeCurrent))
      : [Math.max(0.05, Math.min(0.95, safeCurrent - 0.04)), safeCurrent];

  const width = 320;
  const height = 112;
  const padX = 8;
  const padY = 14;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const coords = points.map((p, idx) => {
    const x =
      padX + (points.length > 1 ? (idx / (points.length - 1)) * plotW : plotW);
    const y = padY + (1 - p) * plotH;
    return { x, y };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");
  const last = coords[coords.length - 1];
  const areaPath = `${linePath} L${last.x.toFixed(1)},${(height - padY).toFixed(1)} L${coords[0].x.toFixed(1)},${(height - padY).toFixed(1)} Z`;
  const pctLabel = `${(safeCurrent * 100).toFixed(1)}%`;

  return (
    <div className="rounded-2xl bg-[var(--hw-shell-elevated)] border border-white/5 p-3.5 space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-[var(--hw-muted)] truncate">{label}</span>
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[var(--hw-signal)] text-[#141414] font-mono-num font-semibold">
          {pctLabel}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-28 overflow-visible"
        role="img"
        aria-label={`Live probability trajectory currently at ${pctLabel}`}
      >
        <defs>
          <linearGradient id="heroCurveFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ff4f17" stopOpacity="0.26" />
            <stop offset="100%" stopColor="#ff4f17" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((level) => {
          const y = padY + (1 - level) * plotH;
          return (
            <line
              key={level}
              x1={padX}
              y1={y}
              x2={width - padX}
              y2={y}
              stroke="rgba(255,255,255,0.09)"
              strokeDasharray="3 4"
            />
          );
        })}
        <path d={areaPath} fill="url(#heroCurveFill)" />
        <path
          d={linePath}
          fill="none"
          stroke="#ff4f17"
          strokeWidth="2.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx={last.x} cy={last.y} r="6" fill="rgba(255,79,23,0.28)" />
        <circle cx={last.x} cy={last.y} r="3.2" fill="#ff4f17" />
      </svg>
      <div className="flex items-center justify-between text-xs font-mono-num text-[var(--hw-muted)]">
        <span>{history[0]?.t ?? "Open"}</span>
        <span>50% mid</span>
        <span>Now</span>
      </div>
    </div>
  );
}

function getPlaylistItemSummary(item: LobbyMarketItem): {
  title: string;
  subtitle: string;
  probPct: number;
  isLiveBadge: boolean;
} {
  if (item.kind === "group") {
    const lead = item.rows[0].market;
    const vol =
      item.totalVolumeUsdc > 0 && item.totalVolumeUsdc < 1000
        ? formatUsdPrecise(item.totalVolumeUsdc)
        : formatCompactUsd(item.totalVolumeUsdc);
    return {
      title: item.title,
      subtitle: `${item.rows.length} pools · Vault ${vol}`,
      probPct: Math.round(safeProb(lead.yesProb, 0.5) * 100),
      isLiveBadge: false,
    };
  }
  const m = item.market;
  if (m.liveFeed.kind === "sports") {
    const s = m.liveFeed;
    return {
      title: `${s.homeTeam.name} vs ${s.awayTeam.name}`,
      subtitle: `${m.league ?? "Live"} · ${s.homeTeam.code} ${s.homeTeam.score}–${s.awayTeam.score} ${s.awayTeam.code} · ${s.clockLabel}`,
      probPct: Math.round(safeProb(m.yesProb, 0.5) * 100),
      isLiveBadge: m.status === "live",
    };
  }
  if (m.liveFeed.kind === "tokens" && !m.isOnchain) {
    return {
      title: `${m.liveFeed.assetA.symbol} vs ${m.liveFeed.assetB.symbol} 1h`,
      subtitle: `Solana DEX sprint · ${formatCountdown(m.remainingSec)}`,
      probPct: Math.round(safeProb(m.yesProb, 0.5) * 100),
      isLiveBadge: true,
    };
  }
  const vol = m.onchainCollateralVaultUsdc ?? m.volumeUsdc;
  return {
    title: getShortMarketTitle(m),
    subtitle: m.isOnchain
      ? `On-chain · Vault ${vol > 0 && vol < 1000 ? formatUsdPrecise(vol) : formatCompactUsd(vol)}`
      : m.categoryLabel,
    probPct: Math.round(safeProb(m.yesProb, 0.5) * 100),
    isLiveBadge: m.status === "live",
  };
}

function TrendingSpotlight({
  playlist,
  network,
  onOpenArena,
}: {
  playlist: LobbyMarketItem[];
  network: SolanaNetwork;
  onOpenArena: (id: string, side?: "YES" | "NO") => void;
}) {
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [showAllRows, setShowAllRows] = useState<boolean>(false);

  const item =
    playlist.find((entry) => entry.id === selectedItemId) ?? playlist[0];

  const isGroup = item.kind === "group";
  const visibleRows =
    isGroup && !showAllRows && item.rows.length > 8
      ? item.rows.slice(0, 8)
      : isGroup
        ? item.rows
        : [];
  const hiddenRowCount = isGroup
    ? Math.max(0, item.rows.length - visibleRows.length)
    : 0;
  const activeMarket =
    isGroup
      ? item.rows.find((r) => r.market.id === selectedRowId)?.market ??
        item.rows[0].market
      : item.market;

  const prob = safeProb(activeMarket.yesProb, 0.5);
  const yesPctWhole = Math.round(prob * 100);
  const yesCents = (prob * 100).toFixed(1);
  const noCents = ((1 - prob) * 100).toFixed(1);
  const yesMult = formatPayoutMultiplier(prob);
  const noMult = formatPayoutMultiplier(1 - prob);
  const litTicks = Math.max(1, Math.min(24, Math.round(prob * 24)));
  const totalVol = item.totalVolumeUsdc;
  const volDisplay =
    totalVol > 0 && totalVol < 1000
      ? formatUsdPrecise(totalVol)
      : formatCompactUsd(totalVol);

  const sportsFeed =
    activeMarket.liveFeed.kind === "sports" ? activeMarket.liveFeed : null;

  return (
    <section
      aria-label="Trending markets spotlight"
      className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.72fr)_minmax(0,1fr)] gap-4 items-stretch"
    >
      {/* Left: Matte-Carbon Featured Live Stage with Embedded Curve + Hardware Keys */}
      <div className="hw-tile rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--hw-muted)]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[var(--hw-shell-elevated)] text-[#ffffff] font-medium">
              <span className="w-2 h-2 rounded-full bg-[var(--hw-signal)] animate-live-dot shrink-0" />
              <span>
                {sportsFeed && activeMarket.status === "live"
                  ? `Live · ${activeMarket.league ?? "Match"} ${sportsFeed.clockLabel}`
                  : "Trending now"}
              </span>
            </span>
            <span className="font-mono-num">
              {activeMarket.isOnchain
                ? `Vault ${volDisplay}`
                : activeMarket.externalRef?.volumeUsd
                  ? `Poly ${formatCompactUsd(activeMarket.externalRef.volumeUsd)}`
                  : "Live feed"}
            </span>
            <span className="font-mono-num">
              {activeMarket.status === "vault"
                ? "Upcoming"
                : `Closes in ${formatCountdown(activeMarket.remainingSec)}`}
            </span>
            {activeMarket.isOnchain && activeMarket.onchainMarketPda && (
              <a
                href={solscanAccountUrl(
                  activeMarket.onchainMarketPda,
                  activeMarket.onchainNetwork ?? network
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono-num text-[#d4d4ce] hover:text-[var(--hw-signal)] transition-colors duration-150"
              >
                <span>Solscan</span>
                <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
              </a>
            )}
          </div>
          <button
            type="button"
            onClick={() => onOpenArena(activeMarket.id)}
            className="btn-crisp inline-flex items-center gap-1 text-xs font-medium text-[#d4d4ce] hover:text-[#ffffff]"
          >
            <span>Open arena</span>
            <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-5 items-center">
          <div className="space-y-4 min-w-0">
            <div className="space-y-1.5 min-w-0">
              <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#ffffff] leading-tight break-words">
                {isGroup
                  ? item.title
                  : sportsFeed
                    ? `${sportsFeed.homeTeam.name} vs ${sportsFeed.awayTeam.name}`
                    : activeMarket.question}
              </h1>
              <p className="text-xs text-[var(--hw-muted)]">
                {isGroup
                  ? `${item.subtitle} · Each option trades on its own Solana $PREDICT pm-AMM pool.`
                  : getLiveContextLine(activeMarket)}
              </p>
            </div>

            {sportsFeed && (
              <div className="grid grid-cols-2 gap-2 font-mono-num">
                <div className="rounded-xl bg-[var(--hw-shell-elevated)] border border-white/5 px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-xs text-[#d4d4ce] truncate font-sans">
                    {sportsFeed.homeTeam.name}
                  </span>
                  <span className="text-lg font-semibold text-[#ffffff]">
                    {sportsFeed.homeTeam.score}
                  </span>
                </div>
                <div className="rounded-xl bg-[var(--hw-shell-elevated)] border border-white/5 px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-xs text-[#d4d4ce] truncate font-sans">
                    {sportsFeed.awayTeam.name}
                  </span>
                  <span className="text-lg font-semibold text-[#ffffff]">
                    {sportsFeed.awayTeam.score}
                  </span>
                </div>
              </div>
            )}

            {isGroup && (
              <div className="flex flex-wrap items-center gap-1.5">
                {visibleRows.map((row) => {
                  const isSelected = row.market.id === activeMarket.id;
                  const rowPct = Math.round(
                    safeProb(row.market.yesProb, 0.5) * 100
                  );
                  return (
                    <button
                      key={row.market.id}
                      type="button"
                      onClick={() => setSelectedRowId(row.market.id)}
                      className={`btn-crisp h-8 px-3 rounded-full text-xs font-mono-num inline-flex items-center gap-1.5 transition-colors duration-150 ${
                        isSelected
                          ? "bg-[#ffffff] text-[#141414] font-semibold"
                          : "bg-[var(--hw-shell-elevated)] text-[#d4d4ce] hover:bg-[#2a2a2a]"
                      }`}
                    >
                      <span>{row.shortLabel}</span>
                      <span
                        className={
                          isSelected
                            ? "text-[var(--hw-signal-ink)]"
                            : "text-[var(--hw-muted)]"
                        }
                      >
                        {rowPct}%
                      </span>
                    </button>
                  );
                })}
                {(hiddenRowCount > 0 || showAllRows) && (
                  <button
                    type="button"
                    onClick={() => setShowAllRows((v) => !v)}
                    className="btn-crisp h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1 bg-[var(--hw-shell-elevated)] text-[var(--hw-muted)] hover:text-[#ffffff] hover:bg-[#2a2a2a] transition-colors duration-150"
                  >
                    <span>
                      {showAllRows ? "Show fewer" : `+${hiddenRowCount} more`}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Embedded Live Probability Curve (World-inspired Hero Chart) */}
          <HeroProbabilityChart
            history={activeMarket.history}
            currentProb={prob}
            label={`${activeMarket.lambLabel} · Live pm-AMM curve`}
          />
        </div>

        {/* Bottom Instrument Bar: 24-LED Meter + Hardware Action Keys */}
        <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] gap-4 items-center pt-1 border-t border-white/10">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="font-display text-2xl font-semibold text-[#ffffff] leading-none tabular-nums">
                {yesPctWhole}
                <span className="text-sm text-[var(--hw-signal)] ml-0.5">%</span>
                <span className="text-xs font-sans font-normal text-[var(--hw-muted)] ml-2">
                  {activeMarket.lambLabel}
                </span>
              </span>
              <span className="font-mono-num text-[var(--hw-muted)]">
                24-bar pm-AMM gauge
              </span>
            </div>
            <div
              className="grid grid-cols-[repeat(24,minmax(0,1fr))] gap-0.5 h-4"
              aria-hidden="true"
            >
              {LED_SEGMENT_INDICES.map((idx) => (
                <span
                  key={idx}
                  className={`rounded-xs h-full ${
                    idx < litTicks ? "hw-led-lit" : "bg-[var(--hw-tick-off)]"
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:min-w-72">
            <button
              type="button"
              title={`Buy Yes at ${yesCents}¢ (${yesMult} payout)`}
              onClick={() => onOpenArena(activeMarket.id, "YES")}
              className="btn-crisp h-11 rounded-full bg-[var(--hw-signal)] hover:bg-[var(--hw-signal-hover)] text-[#141414] px-4 text-xs font-semibold inline-flex items-center justify-between gap-2"
            >
              <span>Yes · {yesCents}¢</span>
              <span className="font-mono-num">{yesMult}</span>
            </button>

            <button
              type="button"
              title={`Buy No at ${noCents}¢ (${noMult} payout)`}
              onClick={() => onOpenArena(activeMarket.id, "NO")}
              className="btn-crisp h-11 rounded-full bg-[#ffffff] hover:bg-[#e6e5e1] text-[#141414] px-4 text-xs font-semibold inline-flex items-center justify-between gap-2"
            >
              <span>No · {noCents}¢</span>
              <span className="font-mono-num">{noMult}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Right: World-Inspired Ranked Trending Playlist (1..6) */}
      <aside
        aria-label="Ranked trending markets"
        className="hw-tile rounded-3xl p-4 flex flex-col justify-between gap-2"
      >
        <div className="px-2 pt-1 pb-2 flex items-center justify-between text-xs border-b border-white/10">
          <span className="font-medium text-[#ffffff]">Trending playlist</span>
          <span className="font-mono-num text-[var(--hw-muted)]">
            {playlist.length} active
          </span>
        </div>

        <div className="flex-1 flex flex-col justify-between gap-1">
          {playlist.map((entry, idx) => {
            const isSelected = entry.id === item.id;
            const summary = getPlaylistItemSummary(entry);
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => {
                  setSelectedItemId(entry.id);
                  setSelectedRowId(null);
                  setShowAllRows(false);
                }}
                className={`btn-crisp w-full text-left px-3 py-2.5 rounded-2xl flex items-center gap-3 transition-colors duration-150 ${
                  isSelected
                    ? "bg-[var(--hw-shell-elevated)] ring-1 ring-white/10"
                    : "hover:bg-white/5"
                }`}
              >
                <span
                  className={`font-mono-num text-xs w-4 shrink-0 text-center ${
                    isSelected
                      ? "text-[var(--hw-signal)] font-semibold"
                      : "text-[var(--hw-muted)]"
                  }`}
                >
                  {idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-[#ffffff] truncate">
                    {summary.title}
                  </div>
                  <div className="text-xs text-[var(--hw-muted)] truncate flex items-center gap-1.5 mt-0.5">
                    {summary.isLiveBadge && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--hw-signal)] shrink-0" />
                    )}
                    <span className="truncate font-mono-num">
                      {summary.subtitle}
                    </span>
                  </div>
                </div>
                <span className="font-mono-num text-sm font-semibold text-[#ffffff] shrink-0">
                  {summary.probPct}%
                </span>
              </button>
            );
          })}
        </div>
      </aside>
    </section>
  );
}

function MicroMarketsStrip({
  markets,
  onOpenArena,
}: {
  markets: KindredMarket[];
  onOpenArena: (id: string, side?: "YES" | "NO") => void;
}) {
  return (
    <section aria-label="Micro-markets 5m to 15m" className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[var(--hw-signal)] animate-live-dot shrink-0" />
          <h2 className="font-display text-base font-semibold text-[var(--ink-primary)]">
            Micro-markets
          </h2>
          <span className="text-xs text-[var(--ink-muted)] font-mono-num">
            5m–15m rolling · Same-feed settlement
          </span>
        </div>
        <span className="text-xs text-[var(--ink-muted)] font-mono-num">
          Min 300s pm-AMM compliant
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {markets.map((m) => {
          const prob = safeProb(m.yesProb, 0.5);
          const pct = Math.round(prob * 100);
          const yesMult = formatPayoutMultiplier(prob);
          const noMult = formatPayoutMultiplier(1 - prob);
          const tokenFeed = m.liveFeed.kind === "tokens" ? m.liveFeed : null;
          const title = tokenFeed
            ? `${tokenFeed.assetA.symbol} vs ${tokenFeed.assetB.symbol}`
            : getShortMarketTitle(m);
          const windowTag = m.isOnchain
            ? "On-chain micro"
            : m.categoryLabel || "5m micro";

          return (
            <article
              key={m.id}
              className="hw-card rounded-2xl p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center justify-between gap-2 text-xs font-mono-num text-[var(--ink-muted)]">
                  <span className="inline-flex items-center gap-1.5 text-[var(--hw-signal-ink)] font-medium truncate">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--hw-signal)] shrink-0" />
                    <span className="truncate">{windowTag}</span>
                  </span>
                  <span className="shrink-0">{formatCountdown(m.remainingSec)}</span>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenArena(m.id)}
                  className="text-left text-sm font-semibold text-[var(--ink-primary)] hover:text-[var(--hw-signal-ink)] transition-colors duration-150 line-clamp-2 w-full"
                >
                  {title}
                </button>

                <p className="text-xs text-[var(--ink-secondary)] truncate font-mono-num">
                  {tokenFeed
                    ? `${tokenFeed.assetA.symbol} ${tokenFeed.assetA.changePct >= 0 ? "+" : ""}${tokenFeed.assetA.changePct.toFixed(1)}% vs ${tokenFeed.assetB.symbol} ${tokenFeed.assetB.changePct >= 0 ? "+" : ""}${tokenFeed.assetB.changePct.toFixed(1)}%`
                    : getLiveContextLine(m)}
                </p>
              </div>

              <div className="space-y-2">
                <div className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--hw-signal)]"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenArena(m.id, "YES")}
                    className="btn-crisp h-8 rounded-full bg-[var(--hw-signal-soft)] hover:bg-[#ffe3d8] text-[var(--hw-signal-ink)] px-2.5 text-xs font-medium inline-flex items-center justify-between gap-1"
                  >
                    <span>Yes {pct}%</span>
                    <span className="font-mono-num">{yesMult}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenArena(m.id, "NO")}
                    className="btn-crisp h-8 rounded-full bg-[var(--bg-subtle)] hover:bg-[#dad8d0] text-[var(--ink-primary)] px-2.5 text-xs font-medium inline-flex items-center justify-between gap-1"
                  >
                    <span>No</span>
                    <span className="font-mono-num">{noMult}</span>
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

/* ===================== POLYMARKET-STYLE MULTI-OPTION EVENT CARD (WARM IVORY) ===================== */
function MultiOptionEventCard({
  event,
  network,
  onOpenArena,
}: {
  event: MultiOptionEventItem;
  network: SolanaNetwork;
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
    <article className="hw-card rounded-3xl p-5 flex flex-col justify-between gap-3.5">
      {/* Header + Title */}
      <div className="space-y-2 min-w-0">
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)] min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                event.isOnchain ? "bg-[var(--hw-signal)]" : "bg-[var(--ink-muted)]"
              }`}
            />
            <span className="font-medium text-[var(--ink-secondary)] truncate">
              {event.isOnchain ? "On-chain" : "Multi-option"} · {event.rows.length} pools
            </span>
          </div>
          <span className="font-mono-num shrink-0 whitespace-nowrap">
            {event.isOnchain ? `Vault ${volDisplay}` : volDisplay}
          </span>
        </div>

        <h2
          title={event.title}
          className="font-display text-base sm:text-lg font-semibold text-[var(--ink-primary)] leading-snug line-clamp-2 break-words"
        >
          {event.title}
        </h2>
      </div>

      {/* Multi-Option Rows */}
      <div className="divide-y divide-[var(--border-hairline)] flex-1">
        {visibleRows.map((row) => {
          const prob = safeProb(row.market.yesProb, 0.5);
          const pct = Math.round(prob * 100);
          const yesMult = formatPayoutMultiplier(prob);
          const noMult = formatPayoutMultiplier(1 - prob);
          return (
            <div
              key={row.market.id}
              role="button"
              tabIndex={0}
              onClick={() => onOpenArena(row.market.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onOpenArena(row.market.id);
                }
              }}
              className="py-2 first:pt-0.5 last:pb-0.5 flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)]/60 -mx-2 px-2 rounded-lg transition-colors duration-150 cursor-pointer"
            >
              <span
                title={row.market.question}
                className="text-xs font-medium text-[var(--ink-primary)] truncate min-w-0 flex-1"
              >
                {row.shortLabel}
              </span>

              <span className="font-mono-num text-xs font-semibold text-[var(--ink-primary)] w-9 text-right shrink-0">
                {pct}%
              </span>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  title={`Buy Yes at ${(prob * 100).toFixed(1)}¢ (${yesMult})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenArena(row.market.id, "YES");
                  }}
                  className="btn-crisp h-7 px-2.5 rounded-full bg-[var(--hw-signal-soft)] hover:bg-[var(--hw-signal)] border border-[var(--hw-signal-border)] hover:border-[var(--hw-signal)] text-[var(--hw-signal-ink)] hover:text-[#141414] font-mono-num text-xs font-medium whitespace-nowrap"
                >
                  Yes {yesMult}
                </button>
                <button
                  type="button"
                  title={`Buy No at ${((1 - prob) * 100).toFixed(1)}¢ (${noMult})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenArena(row.market.id, "NO");
                  }}
                  className="btn-crisp h-7 px-2.5 rounded-full bg-[var(--bg-elevated)] hover:bg-[#141414] text-[var(--ink-primary)] hover:text-[#ffffff] font-mono-num text-xs font-medium whitespace-nowrap"
                >
                  No {noMult}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer / Expand Toggle */}
      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)] text-xs font-mono-num text-[var(--ink-muted)]">
        {hiddenCount > 0 || expanded ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] font-sans font-medium"
          >
            <span>{expanded ? "Show fewer" : `+${hiddenCount} more outcomes`}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                expanded ? "rotate-180" : ""
              }`}
              strokeWidth={1.5}
            />
          </button>
        ) : (
          <span>Soonest {formatCountdown(event.soonestRemainingSec)}</span>
        )}

        {event.isOnchain && event.rows[0]?.market.onchainMarketPda && (
          <a
            href={solscanAccountUrl(
              event.rows[0].market.onchainMarketPda,
              event.rows[0].market.onchainNetwork ?? network
            )}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--hw-signal-ink)] transition-colors duration-150"
          >
            <span>Solscan</span>
            <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
          </a>
        )}
      </div>
    </article>
  );
}

/* ===================== CALM WARM-IVORY SINGLE MARKET CARD ===================== */
function MarketCard({
  market,
  network,
  onOpenArena,
}: {
  market: KindredMarket;
  network: SolanaNetwork;
  onOpenArena: (id: string, side?: "YES" | "NO") => void;
}) {
  const prob = safeProb(market.yesProb, 0.5);
  const yesPctWhole = Math.round(prob * 100);
  const yesCents = (prob * 100).toFixed(1);
  const noCents = ((1 - prob) * 100).toFixed(1);
  const yesMult = formatPayoutMultiplier(prob);
  const noMult = formatPayoutMultiplier(1 - prob);
  const litTicks = Math.max(1, Math.min(20, Math.round(prob * 20)));
  const volMeta = formatHonestVolume(market);
  const sourceTag = market.isOnchain
    ? "On-chain"
    : market.externalRef
      ? `${market.league || market.categoryLabel} · Poly`
      : market.league || market.categoryLabel;
  const contextLine = getLiveContextLine(market);

  return (
    <article
      role="button"
      tabIndex={0}
      onClick={() => onOpenArena(market.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpenArena(market.id);
        }
      }}
      className="hw-card rounded-3xl p-5 flex flex-col justify-between gap-4 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hw-signal)]"
    >
      {/* 1. Source Indicator + Countdown */}
      <div className="space-y-2.5 min-w-0">
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)] min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                market.isOnchain
                  ? "bg-[var(--hw-signal)]"
                  : "bg-[var(--ink-muted)]"
              }`}
            />
            <span className="truncate font-medium text-[var(--ink-secondary)]">
              {sourceTag}
            </span>
            {!market.isOnchain && (
              <span className="text-[var(--ink-muted)] shrink-0 whitespace-nowrap">
                · Paper
              </span>
            )}
          </div>

          <span className="font-mono-num text-[var(--ink-muted)] whitespace-nowrap shrink-0">
            {market.status === "vault"
              ? "Upcoming"
              : formatCountdown(market.remainingSec)}
          </span>
        </div>

        {/* 2. Question + Live Context */}
        <div className="space-y-1 min-w-0">
          <h2
            title={market.question}
            className="font-display text-base sm:text-lg font-semibold text-[var(--ink-primary)] leading-snug line-clamp-2 break-words min-h-12"
          >
            {market.question}
          </h2>
          {!market.isOnchain && (
            <p
              title={contextLine}
              className="font-mono-num text-xs text-[var(--ink-muted)] truncate"
            >
              {contextLine}
            </p>
          )}
        </div>

        {/* 3. Crisp Percentage Readout + Real Metric */}
        <div className="flex items-baseline justify-between gap-2 pt-0.5 min-w-0">
          <div className="font-display text-3xl font-semibold text-[var(--ink-primary)] leading-none tabular-nums">
            {yesPctWhole}
            <span className="text-base text-[var(--hw-signal-ink)] ml-0.5">%</span>
          </div>

          <div className="flex items-center gap-2 font-mono-num text-xs text-[var(--ink-muted)] min-w-0">
            <span className="truncate">
              {market.isOnchain
                ? `Vault ${volMeta.value}`
                : volMeta.value !== "—"
                  ? volMeta.value
                  : "Ref odds"}
            </span>
            {market.isOnchain && market.onchainMarketPda && (
              <a
                href={solscanAccountUrl(
                  market.onchainMarketPda,
                  market.onchainNetwork ?? network
                )}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                title={`View ${market.onchainMarketPda} on Solscan`}
                aria-label="View pool on Solscan"
                className="text-[var(--ink-secondary)] hover:text-[var(--hw-signal-ink)] shrink-0 transition-colors duration-150"
              >
                <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
              </a>
            )}
          </div>
        </div>
      </div>

      {/* 4. Calm 20-Tick Dieter Rams Scale (Charcoal + Single Signal Orange Tip) + Low-Fatigue Pills */}
      <div className="space-y-3">
        <div
          className="grid grid-cols-[repeat(20,minmax(0,1fr))] gap-0.5 h-3.5"
          aria-hidden="true"
        >
          {CARD_TICK_INDICES.map((idx) => {
            const isTip = idx === litTicks - 1;
            const isLit = idx < litTicks;
            return (
              <span
                key={idx}
                className={`rounded-xs h-full ${
                  isTip
                    ? "bg-[var(--hw-signal)]"
                    : isLit
                      ? "bg-[#1c1c1a]"
                      : "bg-[var(--bg-elevated)]"
                }`}
              />
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            title={`Buy Yes at ${yesCents}¢ (${yesMult} payout)`}
            onClick={(e) => {
              e.stopPropagation();
              onOpenArena(market.id, "YES");
            }}
            className="btn-crisp h-10 rounded-full bg-[var(--hw-signal-soft)] hover:bg-[var(--hw-signal)] border border-[var(--hw-signal-border)] hover:border-[var(--hw-signal)] text-[var(--hw-signal-ink)] hover:text-[#141414] px-3.5 text-xs font-semibold inline-flex items-center justify-between gap-2"
          >
            <span>Yes</span>
            <span className="font-mono-num">{yesMult}</span>
          </button>

          <button
            type="button"
            title={`Buy No at ${noCents}¢ (${noMult} payout)`}
            onClick={(e) => {
              e.stopPropagation();
              onOpenArena(market.id, "NO");
            }}
            className="btn-crisp h-10 rounded-full bg-[var(--bg-elevated)] hover:bg-[#141414] text-[var(--ink-primary)] hover:text-[#ffffff] px-3.5 text-xs font-semibold inline-flex items-center justify-between gap-2"
          >
            <span>No</span>
            <span className="font-mono-num">{noMult}</span>
          </button>
        </div>
      </div>
    </article>
  );
}
