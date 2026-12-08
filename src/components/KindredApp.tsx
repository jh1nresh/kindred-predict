"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ArrowLeft, ArrowUpRight, CheckCircle2, ChevronDown, ExternalLink, Flame, Layers, Loader2, Play, Radio, RefreshCw, Search, TrendingUp, Zap } from "lucide-react";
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
  rankTrendingLobbyItems,
  selectTrendingItem,
  type LobbyMarketItem,
  type MultiOptionEventItem,
} from "@/lib/market-groups";
import { dynamicLiquidity, quoteBuyOutcome } from "@/lib/pm-amm";
import {
  buildSwapTransaction,
  decodePmAmmError,
  fetchUserOnchainHoldings,
  type OnchainOutcomeHolding,
} from "@/lib/pm-amm-onchain";
import {
  FREE_CALLS_STORAGE_KEY,
  computeStreakStats,
  computeWinPayoff,
  reconcileFreeCalls,
  type FreePredictionCall,
  type StreakStats,
} from "@/lib/predictions";
import {
  PM_AMM_SWAP_FEE_BPS,
  shortenAddress,
  solscanAccountUrl,
  solscanTxUrl,
  type SolanaNetwork,
} from "@/lib/solana-config";
import {
  detectRangePairs,
  type RangePair,
  type RangeTicketQuote,
} from "@/lib/range-ticket";
import { parseStreamEmbedUrl } from "@/lib/streams";
import {
  computeLiveSprintYesProb,
  detectMarketSpotBinding,
  formatLiveSpotPrice,
  type LiveAssetSymbol,
  type LiveSpotPriceMap,
} from "@/lib/live-price-stream";
import type { EspnSummaryResponse, LiveMarketsResponse } from "@/lib/live-feeds";
import { TopNav } from "./TopNav";
import { KindredEmblem } from "./KindredEmblem";
import { LiveStage } from "./LiveStage";
import {
  LiveMiniSparkline,
  LivePriceChart,
  LiveTickerBar,
  useLiveSpotPrices,
} from "./LivePriceChart";
import { ArenaCharts } from "./ArenaCharts";
import { TradeTicket, UserPosition } from "./TradeTicket";
import { CreateMarketModal } from "./CreateMarketModal";
import { PortfolioView } from "./PortfolioView";
import { EarnView } from "./EarnView";
import { RangeTicketPanel } from "./RangeTicketPanel";
import { ShareSlipButton } from "./ShareSlipButton";
import { AssetBadge, MarketAvatar, TeamBadge } from "./MarketAvatar";
import { useKindredWallet } from "./KindredWalletProvider";
import {
  Op1BoxTag,
  Op1CursorNode,
  Op1LedMeter,
  Op1TapeReelClock,
} from "./Op1Primitives";

type FilterKey =
  | "all"
  | "trending"
  | "range"
  | "onchain"
  | "micro"
  | "live_sports"
  | "poker"
  | "esports"
  | "vault";

function isMicroMarket(market: KindredMarket): boolean {
  return (
    market.status === "live" &&
    market.totalDurationSec > 0 &&
    market.totalDurationSec <= 3600
  );
}

function formatCompactOptionLabel(raw: string): string {
  const cleaned = raw
    .replace(/\b\d{1,2}:\d{2}\s*(?:UTC|GMT|ET)\b/gi, "")
    .replace(/\b(?:UTC|GMT)\b/gi, "")
    .replace(/\s*·\s*(?:\d+[hm]|12h|24h|rolling)\s*$/i, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s*·\s*·\s*/g, " · ")
    .replace(/\s*·\s*$/g, "")
    .trim();
  return cleaned || raw.trim();
}

interface OnchainMarketsApiResponse {
  markets?: KindredMarket[];
  network?: SolanaNetwork;
  count?: number;
  ok?: boolean;
  updatedAt?: string;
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
  compact: string;
  tooltip: string;
  isMuted: boolean;
} {
  if (market.isOnchain) {
    const vault = Math.max(
      0,
      safeNumber(market.onchainCollateralVaultUsdc ?? market.volumeUsdc, 0)
    );
    const amount =
      vault > 0 && vault < 1000 ? formatUsdPrecise(vault) : formatCompactUsd(vault);
    return {
      label: "Vault TVL",
      value: `Vault ${amount}`,
      compact: `Vault ${amount}`,
      tooltip: "On-chain Solana pm-AMM USDC collateral vault",
      isMuted: false,
    };
  }
  if (
    market.externalRef?.volumeUsd !== undefined &&
    market.externalRef.volumeUsd > 0
  ) {
    const amount = formatCompactUsd(market.externalRef.volumeUsd);
    return {
      label: "Polymarket vol",
      value: `Poly Vol ${amount}`,
      compact: `Poly ${amount}`,
      tooltip: "Verified Polymarket reference market volume",
      isMuted: false,
    };
  }
  if (market.dataSource === "coingecko" && market.volumeUsdc > 0) {
    const amount = formatCompactUsd(market.volumeUsdc);
    return {
      label: "DEX 24h vol",
      value: `24h DEX Vol ${amount}`,
      compact: `DEX ${amount}`,
      tooltip: "Live CoinGecko Solana DEX 24h pool volume",
      isMuted: false,
    };
  }
  if (market.volumeUsdc > 0) {
    const amount =
      market.volumeUsdc < 1000
        ? formatUsdPrecise(market.volumeUsdc)
        : formatCompactUsd(market.volumeUsdc);
    return {
      label: "Paper vol",
      value: `Paper Vol ${amount}`,
      compact: `Vol ${amount}`,
      tooltip: "Local paper-trade session volume",
      isMuted: true,
    };
  }
  return {
    label: "Pool volume",
    value: "$0 Vol · Paper",
    compact: "$0 Vol",
    tooltip: "No on-chain pool deployed yet ($0 volume)",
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
    return `${feed.homeTeam.code} ${feed.homeTeam.score}–${feed.awayTeam.score} ${feed.awayTeam.code} · ${feed.clockLabel}`;
  }
  if (feed.kind === "tokens") {
    return `${feed.assetA.symbol} ${formatSignedPct(feed.assetA.changePct, 2)} vs ${feed.assetB.symbol} ${formatSignedPct(feed.assetB.changePct, 2)} · σ ${Math.round(safeNumber(feed.realizedVolPct))}%`;
  }
  if (feed.kind === "poker") {
    const remaining = Math.max(0, Math.floor(safeNumber(feed.playersRemaining)));
    if (remaining <= 0) {
      return "WSOP Paradise 2026 · Official live stream · Baha Mar";
    }
    const blinds =
      feed.blinds && feed.blinds !== "—" ? feed.blinds : "Final table";
    const pot =
      feed.potChips && feed.potChips !== "—"
        ? `Pot ${feed.potChips}`
        : "Live table";
    return `${blinds} · ${pot} · ${remaining} left`;
  }
  return `${feed.teamA.name} ${safeNumber(feed.teamA.kills)}–${safeNumber(feed.teamB.kills)} ${feed.teamB.name} · ${feed.gameClock || "Live"}`;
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

function createLocalListStore<T>(
  storageKey: string,
  isItem: (value: unknown) => value is T
) {
  const empty: T[] = [];
  const listeners = new Set<() => void>();
  let cachedRaw: string | null = null;
  let cachedParsed: T[] = empty;

  const subscribe = (callback: () => void) => {
    listeners.add(callback);
    if (typeof window !== "undefined") {
      window.addEventListener("storage", callback);
    }
    return () => {
      listeners.delete(callback);
      if (typeof window !== "undefined") {
        window.removeEventListener("storage", callback);
      }
    };
  };

  const getClient = (): T[] => {
    if (typeof window === "undefined") return empty;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw === cachedRaw) return cachedParsed;
      cachedRaw = raw;
      if (!raw) {
        cachedParsed = empty;
        return empty;
      }
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        cachedParsed = empty;
        return empty;
      }
      cachedParsed = parsed.filter(isItem);
      return cachedParsed;
    } catch {
      return empty;
    }
  };

  const write = (next: T[]) => {
    cachedParsed = next;
    if (typeof window !== "undefined") {
      try {
        if (next.length === 0) {
          cachedRaw = null;
          window.localStorage.removeItem(storageKey);
        } else {
          const serialized = JSON.stringify(next);
          cachedRaw = serialized;
          window.localStorage.setItem(storageKey, serialized);
        }
      } catch {
        // Keep in-memory update when storage is unavailable
      }
    }
    listeners.forEach((listener) => listener());
  };

  return { subscribe, getClient, getServer: () => empty, write };
}

const positionsStore = createLocalListStore<UserPosition>(
  "kindred_positions_v1",
  (p): p is UserPosition => {
    const rec = p as Record<string, unknown> | null;
    return (
      Boolean(rec) &&
      typeof rec?.marketId === "string" &&
      typeof rec?.question === "string" &&
      (rec?.side === "YES" || rec?.side === "NO") &&
      typeof rec?.shares === "number" &&
      Number.isFinite(rec.shares) &&
      typeof rec?.costUsdc === "number" &&
      Number.isFinite(rec.costUsdc) &&
      typeof rec?.avgPrice === "number" &&
      Number.isFinite(rec.avgPrice)
    );
  }
);

function appendStoredPosition(position: UserPosition) {
  positionsStore.write([position, ...positionsStore.getClient()]);
}

function clearStoredPaperPositions() {
  positionsStore.write(
    positionsStore.getClient().filter((p) => Boolean(p.isOnchain))
  );
}

const freeCallsStore = createLocalListStore<FreePredictionCall>(
  FREE_CALLS_STORAGE_KEY,
  (c): c is FreePredictionCall => {
    const rec = c as Record<string, unknown> | null;
    return (
      Boolean(rec) &&
      typeof rec?.id === "string" &&
      typeof rec?.marketId === "string" &&
      typeof rec?.question === "string" &&
      (rec?.side === "YES" || rec?.side === "NO") &&
      typeof rec?.entryProb === "number" &&
      Number.isFinite(rec.entryProb) &&
      typeof rec?.createdAtMs === "number" &&
      typeof rec?.expiresAtMs === "number" &&
      (rec?.status === "open" || rec?.status === "won" || rec?.status === "lost")
    );
  }
);

function appendFreeCall(call: FreePredictionCall) {
  freeCallsStore.write([call, ...freeCallsStore.getClient()].slice(0, 50));
}

function clearStoredFreeCalls() {
  freeCallsStore.write([]);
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

function getClientDeepLinkStake(): number | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("stake")?.trim();
  if (!raw) return null;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 1_000_000 ? parsed : null;
}

function getServerNull(): null {
  return null;
}

export function KindredApp() {
  const { address, network, shortAddress, setDemoUsdcBalance } = useKindredWallet();

  const [offchainMarkets, setOffchainMarkets] = useState<KindredMarket[]>([]);
  const [onchainState, setOnchainState] = useState<{
    network: SolanaNetwork;
    items: KindredMarket[];
  }>({ network: "devnet", items: [] });
  const [onchainHoldingsState, setOnchainHoldingsState] = useState<{
    key: string;
    items: OnchainOutcomeHolding[];
  } | null>(null);
  const [customMarkets, setCustomMarkets] = useState<KindredMarket[]>([]);
  const [activeTab, setActiveTab] = useState<"markets" | "earn" | "portfolio">("markets");
  const [activeMarketId, setActiveMarketId] = useState<string | null>(null);
  const [dismissedDeepLink, setDismissedDeepLink] = useState<boolean>(false);
  const [selectedSideOverride, setSelectedSideOverride] = useState<"YES" | "NO" | null>(null);
  const [initialStakeOverride, setInitialStakeOverride] = useState<number | null>(null);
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
  const deepLinkStake = useSyncExternalStore(
    subscribeDevFixture,
    getClientDeepLinkStake,
    getServerNull
  );
  const effectiveActiveMarketId =
    activeMarketId ?? (dismissedDeepLink ? null : deepLinkMarketId);
  const selectedSide: "YES" | "NO" =
    selectedSideOverride ?? deepLinkSide ?? "YES";
  const effectiveInitialStake = initialStakeOverride ?? deepLinkStake ?? undefined;
  const setSelectedSide = (side: "YES" | "NO") => setSelectedSideOverride(side);
  const storedPositions = useSyncExternalStore(
    positionsStore.subscribe,
    positionsStore.getClient,
    positionsStore.getServer
  );
  const freeCalls = useSyncExternalStore(
    freeCallsStore.subscribe,
    freeCallsStore.getClient,
    freeCallsStore.getServer
  );
  const streakStats = useMemo(() => computeStreakStats(freeCalls), [freeCalls]);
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

  const holdingsKey =
    address && activeOnchainMarkets.length > 0
      ? `${address}:${network}`
      : null;

  // Sync real on-chain SPL outcome token balances when a Solana wallet is connected
  useEffect(() => {
    if (!address || !holdingsKey || activeOnchainMarkets.length === 0) {
      return;
    }

    let cancelled = false;

    fetchUserOnchainHoldings(address, network, activeOnchainMarkets)
      .then((holdings) => {
        if (cancelled) return;
        setOnchainHoldingsState({ key: holdingsKey, items: holdings });
      })
      .catch(() => {
        if (cancelled) return;
        setOnchainHoldingsState({ key: holdingsKey, items: [] });
      });

    return () => {
      cancelled = true;
    };
  }, [address, network, holdingsKey, activeOnchainMarkets]);

  const loadingOnchainHoldings = Boolean(
    holdingsKey && onchainHoldingsState?.key !== holdingsKey
  );

  const positions = useMemo<UserPosition[]>(() => {
    const key = address ? `${address}:${network}` : null;
    const liveHoldings =
      key && onchainHoldingsState?.key === key ? onchainHoldingsState.items : [];
    if (liveHoldings.length === 0) return storedPositions;

    const holdingMap = new Map<string, OnchainOutcomeHolding>();
    for (const h of liveHoldings) {
      holdingMap.set(`${h.marketId}:${h.side}`, h);
    }

    const matchedKeys = new Set<string>();
    const merged: UserPosition[] = storedPositions.map((pos) => {
      const k = `${pos.marketId}:${pos.side}`;
      const live = pos.isOnchain ? holdingMap.get(k) : undefined;
      if (!live) return pos;
      matchedKeys.add(k);
      return {
        ...pos,
        shares: live.shares,
      };
    });

    for (const h of liveHoldings) {
      const k = `${h.marketId}:${h.side}`;
      if (matchedKeys.has(k)) continue;
      merged.unshift({
        id: `spl-${h.mint}`,
        marketId: h.marketId,
        question: h.question,
        side: h.side,
        shares: h.shares,
        costUsdc: 0,
        avgPrice: 0,
        isOnchain: true,
        network: h.network,
        costBasisUnknown: true,
      });
    }

    return merged;
  }, [address, network, onchainHoldingsState, storedPositions]);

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

  const { prices: liveSpotPrices, wsConnected } = useLiveSpotPrices();

  const displayMarkets = useMemo(() => {
    if (devFixture === "worst") return WORST_CASE_MARKETS;
    if (devFixture === "empty") return [];
    const hasTicks =
      Boolean(liveSpotPrices.BTC) ||
      Boolean(liveSpotPrices.ETH) ||
      Boolean(liveSpotPrices.SOL) ||
      Boolean(liveSpotPrices.GOLD);
    if (!hasTicks) return markets;

    return markets.map((m) => {
      if (m.isOnchain || m.liveFeed.kind !== "tokens") return m;
      const binding = detectMarketSpotBinding(m);
      if (!binding || !binding.secondary) return m;
      const pTick = liveSpotPrices[binding.primary];
      const sTick = liveSpotPrices[binding.secondary];
      if (!pTick || !sTick) return m;

      const liveYesProb = computeLiveSprintYesProb(pTick, sTick, m.yesProb);
      return {
        ...m,
        yesProb: liveYesProb,
        liveFeed: {
          ...m.liveFeed,
          assetA: {
            ...m.liveFeed.assetA,
            priceUsd: pTick.price,
            changePct: pTick.change24hPct ?? m.liveFeed.assetA.changePct,
          },
          assetB: {
            ...m.liveFeed.assetB,
            priceUsd: sTick.price,
            changePct: sTick.change24hPct ?? m.liveFeed.assetB.changePct,
          },
        },
      };
    });
  }, [devFixture, liveSpotPrices, markets]);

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
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        return;
      }
      void fetchAllMarkets(network);
    }, 12_000);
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
        dex24hVolUsdc: 0,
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

    // Sum unique Major-3 CoinGecko Solana DEX 24h pool volumes without double-counting shared assets (e.g. SOL)
    const uniqueAssetDexVol = new Map<string, number>();
    let fallbackDexMax = 0;

    for (const m of displayMarkets) {
      if (m.dataSource === "coingecko" && m.liveFeed.kind === "tokens") {
        const volA = safeNumber(m.liveFeed.assetA.volume24hUsd, 0);
        const volB = safeNumber(m.liveFeed.assetB.volume24hUsd, 0);
        if (volA > 0) {
          const symA = m.liveFeed.assetA.symbol.toUpperCase();
          uniqueAssetDexVol.set(symA, Math.max(uniqueAssetDexVol.get(symA) ?? 0, volA));
        }
        if (volB > 0) {
          const symB = m.liveFeed.assetB.symbol.toUpperCase();
          uniqueAssetDexVol.set(symB, Math.max(uniqueAssetDexVol.get(symB) ?? 0, volB));
        }
        if (m.volumeUsdc > fallbackDexMax) {
          fallbackDexMax = m.volumeUsdc;
        }
      }
    }

    const dex24hVolUsdc =
      uniqueAssetDexVol.size > 0
        ? Array.from(uniqueAssetDexVol.values()).reduce((sum, v) => sum + v, 0)
        : fallbackDexMax;

    return {
      onchainTvlUsdc,
      onchainCount: onchainList.length,
      dex24hVolUsdc,
    };
  }, [effectiveActiveMarketId, displayMarkets]);

  const rangePairs = useMemo(
    () => detectRangePairs(displayMarkets, { onchainOnly: true }),
    [displayMarkets]
  );

  const availableCategoryCounts = useMemo(() => {
    let trending = 0;
    let micro = 0;
    let liveSports = 0;
    let poker = 0;
    let esports = 0;
    let vault = 0;
    for (const m of displayMarkets) {
      const isCuratedActive =
        Boolean(m.isOnchain) ||
        m.id.startsWith("custom-") ||
        m.category === "tokens" ||
        (m.category === "sports" && m.status === "live") ||
        ((m.category === "poker" || m.category === "esports") &&
          m.status === "live");
      if (isCuratedActive) trending += 1;
      if (isMicroMarket(m)) micro += 1;
      if (m.category === "sports" && m.status === "live") {
        liveSports += 1;
      }
      if (m.category === "poker") poker += 1;
      if (m.category === "esports") esports += 1;
      if (m.status === "vault") vault += 1;
    }
    return {
      trending,
      range: rangePairs.length,
      micro,
      liveSports,
      poker,
      esports,
      vault,
    };
  }, [displayMarkets, rangePairs.length]);

  const effectiveFilter: FilterKey = useMemo(() => {
    if (filter === "trending" && availableCategoryCounts.trending === 0) return "all";
    if (filter === "range" && availableCategoryCounts.range === 0) return "all";
    if (filter === "micro" && availableCategoryCounts.micro === 0) return "all";
    if (filter === "live_sports" && availableCategoryCounts.liveSports === 0) return "all";
    if (filter === "poker" && availableCategoryCounts.poker === 0) return "all";
    if (filter === "esports" && availableCategoryCounts.esports === 0) return "all";
    if (filter === "vault" && availableCategoryCounts.vault === 0) return "all";
    return filter;
  }, [filter, availableCategoryCounts]);

  const filteredMarkets = useMemo(() => {
    if (effectiveActiveMarketId || effectiveFilter === "range") return [];
    const q = searchQuery.trim().toLowerCase();
    return displayMarkets.filter((m) => {
      if (effectiveFilter === "all" || effectiveFilter === "trending") {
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
      if (effectiveFilter === "micro" && !isMicroMarket(m)) return false;
      if (
        effectiveFilter === "live_sports" &&
        !(m.category === "sports" && m.status === "live")
      ) {
        return false;
      }
      if (effectiveFilter === "vault" && m.status !== "vault") return false;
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

  const lobbyItems = useMemo(() => {
    const grouped = groupMarketsForLobby(filteredMarkets);
    if (effectiveFilter === "trending") {
      return rankTrendingLobbyItems(grouped);
    }
    return grouped;
  }, [filteredMarkets, effectiveFilter]);

  const showSpotlight = effectiveFilter === "all" && !searchQuery.trim();

  const heroPlaylist = useMemo(() => {
    if (!showSpotlight || lobbyItems.length === 0) return [];
    const selected: LobbyMarketItem[] = [];
    const seen = new Set<string>();
    const pushItem = (candidate: LobbyMarketItem | undefined) => {
      if (!candidate || seen.has(candidate.id) || selected.length >= 6) return;
      seen.add(candidate.id);
      selected.push(candidate);
    };

    // Smart Live-First Channel Ranking (Option 2):
    // Live in-progress sports game first when active; otherwise WSOP official live broadcast first.
    const liveSportsItems = lobbyItems.filter(
      (i) =>
        i.kind === "single" &&
        i.market.category === "sports" &&
        i.market.status === "live" &&
        !i.market.id.endsWith("-micro")
    );
    const liveSportsAny =
      liveSportsItems.length > 0
        ? liveSportsItems
        : lobbyItems.filter(
            (i) =>
              i.kind === "single" &&
              i.market.category === "sports" &&
              i.market.status === "live"
          );
    const streamItems = lobbyItems.filter(
      (i) =>
        i.kind === "single" &&
        Boolean(i.market.streamUrl) &&
        (i.market.category === "poker" || i.market.category === "esports")
    );
    const upcomingSportsItems: LobbyMarketItem[] = displayMarkets
      .filter((m) => m.category === "sports" && m.status === "vault")
      .slice(0, 2)
      .map((m) => ({
        kind: "single" as const,
        id: m.id,
        market: m,
        totalVolumeUsdc: m.volumeUsdc,
        isOnchain: false,
      }));
    const tokenSprintItems = lobbyItems.filter(
      (i) =>
        i.kind === "single" &&
        i.market.category === "tokens" &&
        !i.market.isOnchain
    );
    const onchainGroups = lobbyItems.filter(
      (i) => i.kind === "group" && i.isOnchain
    );

    if (liveSportsAny.length > 0) {
      pushItem(liveSportsAny[0]);
      pushItem(streamItems[0]);
      pushItem(liveSportsAny[1] ?? upcomingSportsItems[0]);
    } else {
      pushItem(streamItems[0]);
      pushItem(upcomingSportsItems[0]);
    }

    pushItem(tokenSprintItems[0]);
    pushItem(onchainGroups[0]);
    pushItem(onchainGroups[1]);
    pushItem(onchainGroups[2]);
    pushItem(tokenSprintItems[1]);

    const fallbackLead = selectTrendingItem(lobbyItems);
    pushItem(fallbackLead ?? undefined);

    for (const item of [
      ...liveSportsAny,
      ...streamItems,
      ...upcomingSportsItems,
      ...onchainGroups,
      ...tokenSprintItems,
      ...lobbyItems,
    ]) {
      pushItem(item);
      if (selected.length >= 6) break;
    }
    return selected;
  }, [showSpotlight, lobbyItems, displayMarkets]);

  const trendingItem = heroPlaylist[0] ?? null;

  const microMarkets = useMemo(() => {
    if (effectiveFilter === "micro") {
      return filteredMarkets.filter(isMicroMarket);
    }
    if (showSpotlight) {
      return filteredMarkets.filter(isMicroMarket).slice(0, 4);
    }
    return [];
  }, [effectiveFilter, showSpotlight, filteredMarkets]);

  const gridItems = useMemo(() => {
    if (effectiveFilter === "micro") return [];
    if (effectiveFilter === "trending") return lobbyItems;
    const microIds =
      effectiveFilter === "all" && microMarkets.length > 0
        ? new Set(microMarkets.map((m) => m.id))
        : null;

    return lobbyItems.filter((item) => {
      if (trendingItem && item.id === trendingItem.id) return false;
      if (microIds && item.kind === "single" && microIds.has(item.market.id)) {
        return false;
      }
      return true;
    });
  }, [effectiveFilter, lobbyItems, trendingItem, microMarkets]);

  const switcherMarkets = useMemo(() => {
    const base = displayMarkets.slice(0, 7);
    if (activeMarket && !base.some((m) => m.id === activeMarket.id)) {
      return [activeMarket, ...base.slice(0, 6)];
    }
    return base;
  }, [displayMarkets, activeMarket]);

  // Periodically reconcile expired Free Prediction Calls against real live market outcomes
  useEffect(() => {
    if (freeCalls.length === 0 || displayMarkets.length === 0) return;
    const byId = new Map(displayMarkets.map((m) => [m.id, m]));
    const checkNow = () => {
      const latest = freeCallsStore.getClient();
      const updated = reconcileFreeCalls(latest, byId, Date.now());
      if (updated !== latest) {
        freeCallsStore.write(updated);
      }
    };
    checkNow();
    const timer = setInterval(checkNow, 10_000);
    return () => clearInterval(timer);
  }, [freeCalls.length, displayMarkets]);

  const handlePlaceFreeCall = useCallback(
    (market: KindredMarket, side: "YES" | "NO"): FreePredictionCall => {
      const nowMs = Date.now();
      const remainingMs =
        Math.max(60, safeNumber(market.remainingSec, 300)) * 1000;
      const call: FreePredictionCall = {
        id: `call-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
        marketId: market.id,
        question: market.question,
        side,
        entryProb: safeProb(market.yesProb, 0.5),
        createdAtMs: nowMs,
        expiresAtMs: nowMs + remainingMs,
        status: "open",
      };
      appendFreeCall(call);
      return call;
    },
    []
  );

  const handleOpenArena = (
    marketId: string,
    side?: "YES" | "NO",
    stakeUsdc?: number
  ) => {
    setActiveMarketId(marketId);
    if (side) setSelectedSide(side);
    setInitialStakeOverride(
      stakeUsdc !== undefined && Number.isFinite(stakeUsdc) && stakeUsdc > 0
        ? stakeUsdc
        : null
    );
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

  const handleGoEarn = () => {
    setDismissedDeepLink(true);
    setActiveMarketId(null);
    setActiveTab("earn");
  };

  const handleGoPortfolio = () => {
    setDismissedDeepLink(true);
    setActiveMarketId(null);
    setActiveTab("portfolio");
  };

  const handleExecutedRange = ({
    pair,
    quote,
    txSignature,
  }: {
    pair: RangePair;
    quote: RangeTicketQuote;
    txSignature: string;
  }) => {
    const legNetwork = pair.network ?? network;
    tradedMarketIdsRef.current.add(pair.lowMarket.id);
    tradedMarketIdsRef.current.add(pair.highMarket.id);

    appendStoredPosition({
      id: `${txSignature}-low`,
      marketId: pair.lowMarket.id,
      question: pair.lowMarket.question,
      side: "YES",
      shares: quote.lowLegQuote.sharesOut,
      costUsdc: quote.legLowUsdc,
      avgPrice: quote.lowLegQuote.avgPrice,
      isOnchain: true,
      txSignature,
      network: legNetwork,
    });
    appendStoredPosition({
      id: `${txSignature}-high`,
      marketId: pair.highMarket.id,
      question: pair.highMarket.question,
      side: "NO",
      shares: quote.highLegQuote.sharesOut,
      costUsdc: quote.legHighUsdc,
      avgPrice: quote.highLegQuote.avgPrice,
      isOnchain: true,
      txSignature,
      network: legNetwork,
    });

    void fetchOnchainMarkets(network);
  };

  const handleExecuteTradeForMarket = (
    targetMarket: KindredMarket,
    params: {
      side: "YES" | "NO";
      usdcIn: number;
      sharesOut: number;
      newYesProb: number;
      avgPrice: number;
      txSignature?: string;
      isOnchainExecution?: boolean;
    }
  ) => {
    tradedMarketIdsRef.current.add(targetMarket.id);
    if (!params.isOnchainExecution) {
      setDemoUsdcBalance((b) => Math.max(0, b - params.usdcIn));
    }

    const applyTrade = (prev: KindredMarket[]) =>
      prev.map((m) => {
        if (m.id !== targetMarket.id) return m;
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
      marketId: targetMarket.id,
      question: targetMarket.question,
      side: params.side,
      shares: params.sharesOut,
      costUsdc: params.usdcIn,
      avgPrice: params.avgPrice,
      isOnchain: Boolean(params.isOnchainExecution),
      txSignature: params.txSignature,
      network: params.isOnchainExecution
        ? targetMarket.onchainNetwork ?? network
        : undefined,
    });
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
    handleExecuteTradeForMarket(activeMarket, params);
  };

  const handleCreateMarket = (newMarket: KindredMarket) => {
    customMarketIdsRef.current.add(newMarket.id);
    setCustomMarkets((prev) => [newMarket, ...prev]);
    setActiveTab("markets");
    setActiveMarketId(newMarket.id);
    setSelectedSide("YES");
  };

  const topNavActiveView: "lobby" | "earn" | "portfolio" | "arena" = activeMarket
    ? "arena"
    : activeTab === "earn"
      ? "earn"
      : activeTab === "portfolio"
        ? "portfolio"
        : "lobby";

  return (
    <div className="min-h-dvh flex flex-col">
      <TopNav
        activeView={topNavActiveView}
        onGoMarkets={handleGoMarkets}
        onGoEarn={handleGoEarn}
        onGoPortfolio={handleGoPortfolio}
        positionCount={positions.length}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        curatorMode={curatorMode}
        onOpenCreate={curatorMode ? () => setCreateOpen(true) : undefined}
      />

      <main
        id="main-content"
        className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6"
      >
        {!activeMarket && activeTab === "earn" ? (
          <EarnView
            markets={displayMarkets}
            liveSpotPrices={liveSpotPrices}
            onOpenArena={handleOpenArena}
            onBrowseMarkets={handleGoMarkets}
            onRefreshMarkets={() => void handleManualRefresh()}
            onExecutedRange={handleExecutedRange}
          />
        ) : !activeMarket && activeTab === "portfolio" ? (
          <PortfolioView
            positions={positions}
            freeCalls={freeCalls}
            streakStats={streakStats}
            markets={displayMarkets}
            onOpenArena={handleOpenArena}
            onBrowseMarkets={handleGoMarkets}
            onClearPaperPositions={clearStoredPaperPositions}
            onClearFreeCalls={clearStoredFreeCalls}
            loadingOnchainHoldings={loadingOnchainHoldings}
          />
        ) : !activeMarket ? (
          /* ===================== COOL ARCHITECTURAL EXCHANGE LOBBY ===================== */
          <div className="space-y-5">
            {/* Live Real-Time WebSocket Spot Tape (BTC · ETH · SOL · GOLD) */}
            <LiveTickerBar
              prices={liveSpotPrices}
              wsConnected={wsConnected}
              onSelectSymbol={(sym) => {
                setSearchQuery(sym);
                setFilter("all");
              }}
            />

            {/* Unified Obsidian Twitch Broadcast Theater + Live Quick-Bet Sidebar */}
            {heroPlaylist.length > 0 && (
              <TrendingSpotlight
                playlist={heroPlaylist}
                network={network}
                liveSpotPrices={liveSpotPrices}
                positions={positions}
                freeCalls={freeCalls}
                streakStats={streakStats}
                onOpenArena={handleOpenArena}
                onPlaceFreeCall={handlePlaceFreeCall}
                onExecuteQuickTrade={handleExecuteTradeForMarket}
              />
            )}

            {/* Clean Connected Category Bar Directly Under Hero + Quiet TVL Summary */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div
                role="tablist"
                aria-label="Filter markets"
                className="inline-flex items-center gap-0.5 p-1 rounded-full bg-[var(--bg-elevated)] overflow-x-auto max-w-full scroll-strip"
              >
                {[
                  { id: "all", label: "All", count: 0, icon: null as "flame" | "range" | null },
                  ...(availableCategoryCounts.trending > 0
                    ? [
                        {
                          id: "trending",
                          label: "Trending",
                          count: availableCategoryCounts.trending,
                          icon: "flame" as const,
                        },
                      ]
                    : []),
                  ...(availableCategoryCounts.range > 0
                    ? [
                        {
                          id: "range",
                          label: "Range",
                          count: availableCategoryCounts.range,
                          icon: "range" as const,
                        },
                      ]
                    : []),
                  { id: "onchain", label: "On-chain", count: onchainCount, icon: null },
                  ...(availableCategoryCounts.micro > 0
                    ? [
                        {
                          id: "micro",
                          label: "5m–15m Micro",
                          count: availableCategoryCounts.micro,
                          icon: null,
                        },
                      ]
                    : []),
                  ...(availableCategoryCounts.liveSports > 0
                    ? [
                        {
                          id: "live_sports",
                          label: "Live sports",
                          count: availableCategoryCounts.liveSports,
                          icon: null,
                        },
                      ]
                    : []),
                  ...(availableCategoryCounts.poker > 0
                    ? [
                        {
                          id: "poker",
                          label: "WSOP Poker",
                          count: availableCategoryCounts.poker,
                          icon: null,
                        },
                      ]
                    : []),
                  ...(availableCategoryCounts.esports > 0
                    ? [
                        {
                          id: "esports",
                          label: "Esports",
                          count: availableCategoryCounts.esports,
                          icon: null,
                        },
                      ]
                    : []),
                  ...(availableCategoryCounts.vault > 0
                    ? [
                        {
                          id: "vault",
                          label: "Upcoming",
                          count: availableCategoryCounts.vault,
                          icon: null,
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
                      className={`btn-crisp h-9 sm:h-8 px-3.5 rounded-full text-sm font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 ${
                        isActive
                          ? item.icon === "range"
                            ? "corridor-badge shadow-xs"
                            : "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                          : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      {item.icon === "flame" && (
                        <Flame
                          className={`w-3.5 h-3.5 ${
                            isActive
                              ? "text-[var(--yes-text)]"
                              : "text-[var(--ink-muted)]"
                          }`}
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      )}
                      {item.icon === "range" && (
                        <Layers
                          className={`w-3.5 h-3.5 ${
                            isActive
                              ? "text-[var(--range-text)]"
                              : "text-[var(--ink-muted)]"
                          }`}
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      )}
                      <span>{item.label}</span>
                      {item.count > 0 && (
                        <span
                          className={`font-mono-num text-[13px] ${
                            isActive
                              ? item.icon === "range"
                                ? "text-[var(--range-text)]"
                                : "text-[var(--ink-secondary)]"
                              : "text-[var(--ink-muted)]"
                          }`}
                        >
                          {item.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Mobile Search + Quiet On-chain TVL Summary + Refresh */}
              <div className="flex items-center gap-2.5 w-full sm:w-auto justify-between sm:justify-end">
                <div className="flex sm:hidden items-center h-10 flex-1 max-w-64 rounded-full bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus-within:border-[var(--accent-primary)] focus-within:ring-2 focus-within:ring-[var(--accent-primary)]/30 px-3 gap-2 transition-[border-color,box-shadow] duration-150">
                  <label htmlFor="mobile-market-search" className="sr-only">
                    Search markets
                  </label>
                  <Search
                    className="w-4 h-4 text-[var(--ink-muted)] shrink-0"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <input
                    id="mobile-market-search"
                    name="mobile-market-search"
                    type="search"
                    enterKeyHint="search"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search markets…"
                    aria-label="Search markets"
                    className="w-full min-w-0 bg-transparent text-base sm:text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none [&::-webkit-search-cancel-button]:appearance-none"
                  />
                </div>

                {(streakStats.openCount > 0 || streakStats.settledCount > 0) && (
                  <button
                    type="button"
                    onClick={handleGoPortfolio}
                    title="View your prediction calls and streak in Portfolio"
                    className="btn-crisp hidden lg:inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[var(--yes-muted)] border border-[var(--yes-border)] text-[13px] font-mono-num font-medium text-[var(--yes-text)] whitespace-nowrap hover:bg-[#22c55e]/22 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45"
                  >
                    <Flame className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span>
                      {streakStats.currentStreak >= 2
                        ? `${streakStats.currentStreak} streak`
                        : streakStats.settledCount > 0
                          ? `${streakStats.wonCount}/${streakStats.settledCount} calls`
                          : `${streakStats.openCount} live ${streakStats.openCount === 1 ? "call" : "calls"}`}
                    </span>
                  </button>
                )}

                <div className="hidden md:flex items-center gap-2 text-[13px] text-[var(--ink-muted)] font-mono-num whitespace-nowrap">
                  <span className="text-[var(--ink-primary)] font-medium">
                    {venueStats.onchainCount} on-chain
                  </span>
                  <span aria-hidden="true">·</span>
                  <span title="Total USDC collateral locked across curated on-chain Solana pm-AMM pools">
                    {venueStats.onchainTvlUsdc > 0 && venueStats.onchainTvlUsdc < 1000
                      ? formatUsdPrecise(venueStats.onchainTvlUsdc)
                      : formatCompactUsd(venueStats.onchainTvlUsdc)}{" "}
                    TVL
                  </span>
                  {venueStats.dex24hVolUsdc > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        title="Combined 24h CoinGecko Solana DEX volume across unique SOL, ETH, and BTC pools"
                        className="text-[var(--ink-secondary)]"
                      >
                        {formatCompactUsd(venueStats.dex24hVolUsdc)} 24h DEX Vol
                      </span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleManualRefresh()}
                  disabled={isRefreshing}
                  aria-label="Refresh markets"
                  title="Refresh live feeds"
                  className="btn-crisp h-9 w-9 sm:h-8 sm:w-8 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${isRefreshing ? "motion-safe:animate-spin" : ""}`}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>

            {effectiveFilter === "trending" && (
              <div className="terminal-panel flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--ink-secondary)] rounded-2xl px-4 py-3">
                <div className="inline-flex items-center gap-2">
                  <Flame className="w-4 h-4 text-[var(--yes-text)] shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>
                    Ranked by live activity, on-chain Vault TVL, and verified DEX / Polymarket volume.
                  </span>
                </div>
                <span className="font-mono-num text-[var(--ink-muted)]">
                  {filteredMarkets.length} active pools
                </span>
              </div>
            )}

            {effectiveFilter === "vault" && (
              <p className="terminal-panel text-sm text-[var(--ink-secondary)] rounded-2xl px-4 py-3 leading-relaxed">
                Live continuous-score sports automatically promote to the main Lobby once tip-off begins, where dynamic{" "}
                <span className="whitespace-nowrap">pm-AMM</span> liquidity decay shines.
              </p>
            )}

            {/* Integrated 5m–15m Micro-Markets Row (Only on All or Micro tab, never duplicated below) */}
            {(effectiveFilter === "all" || effectiveFilter === "micro") &&
              microMarkets.length > 0 && (
                <MicroMarketsStrip
                  markets={microMarkets}
                  freeCalls={freeCalls}
                  liveSpotPrices={liveSpotPrices}
                  onOpenArena={handleOpenArena}
                />
              )}

            {/* Zero-Liquidation Binary Range Corridors (Dedicated Range tab OR right below Micro strip on All view) */}
            {((effectiveFilter === "range" && rangePairs.length > 0) ||
              (effectiveFilter === "all" &&
                !searchQuery.trim() &&
                rangePairs.length > 0)) && (
              <RangeTicketPanel
                markets={displayMarkets}
                liveSpotPrices={liveSpotPrices}
                onOpenArena={handleOpenArena}
                onExecutedRange={handleExecutedRange}
              />
            )}

            {/* Scannable 3-Column Gallery Grid (Binary + Multi-Option Event Cards) */}
            {effectiveFilter === "range" ? null : lobbyItems.length === 0 ? (
              <section className="terminal-panel rounded-2xl py-16 px-6 text-center flex flex-col items-center justify-center gap-2.5">
                <div className="text-base font-semibold text-[var(--ink-primary)]">
                  {!hasLoadedFeeds
                    ? "Loading live markets…"
                    : displayMarkets.length === 0
                      ? "No markets available right now"
                      : "No markets match your filter"}
                </div>
                <p className="text-sm text-[var(--ink-muted)] max-w-sm leading-relaxed">
                  {!hasLoadedFeeds
                    ? "Syncing Solana $PREDICT pools and live reference feeds."
                    : searchQuery.trim()
                      ? `No results for “${searchQuery.trim()}”. Try clearing your search or switching categories.`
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
                    className="btn-crisp mt-2 h-10 px-4 rounded-xl bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-ink)] text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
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
            ) : gridItems.length > 0 ? (
              <section
                aria-label="Markets"
                className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
              >
                {gridItems.map((item, idx) =>
                  item.kind === "group" ? (
                    <MultiOptionEventCard
                      key={item.id}
                      event={item}
                      network={network}
                      rank={effectiveFilter === "trending" ? idx + 1 : undefined}
                      onOpenArena={handleOpenArena}
                    />
                  ) : (
                    <MarketCard
                      key={item.id}
                      market={item.market}
                      network={network}
                      rank={effectiveFilter === "trending" ? idx + 1 : undefined}
                      onOpenArena={handleOpenArena}
                    />
                  )
                )}
              </section>
            ) : null}

            {effectiveHiddenDevnetCount > 0 &&
              (effectiveFilter === "all" || effectiveFilter === "onchain") &&
              (() => {
                const rawPoolScope = network === "devnet" ? "Devnet" : "unlisted";
                const rawPoolUnit =
                  effectiveHiddenDevnetCount === 1 ? "pool" : "pools";
                return (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-hairline)]">
                    <p className="text-[13px] text-[var(--ink-muted)]">
                      {showUnlistedDevnet
                        ? `Showing ${effectiveHiddenDevnetCount} raw ${rawPoolScope} ${rawPoolUnit} alongside curated continuous `
                        : `${effectiveHiddenDevnetCount} noisy ${rawPoolScope} ${rawPoolUnit} hidden to keep the lobby focused on continuous `}
                      <span className="whitespace-nowrap">pm-AMM</span> markets.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowUnlistedDevnet((v) => !v)}
                      className="btn-crisp h-9 px-3.5 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-[13px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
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
          /* ===================== ARCHITECTURAL ARENA VIEW ===================== */
          <div className="space-y-4">
            {/* Compact Breadcrumb + Quiet Horizontal Market Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setActiveMarketId(null)}
                className="btn-crisp min-h-10 sm:min-h-8 px-2.5 -ml-2 rounded-lg inline-flex items-center gap-1.5 text-sm font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                <span>Markets</span>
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
                      aria-current={isCurrent ? "page" : undefined}
                      onClick={() => setActiveMarketId(m.id)}
                      className={`btn-crisp h-9 sm:h-8 max-w-52 px-3 rounded-lg border font-mono-num text-[13px] font-medium whitespace-nowrap inline-flex items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 ${
                        isCurrent
                          ? "bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--ink-primary)] shadow-xs"
                          : "bg-transparent border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface)]"
                      }`}
                    >
                      <MarketAvatar market={m} size="xs" />
                      <span className="truncate">{shortTitle}</span>
                      <span className="shrink-0">· {(prob * 100).toFixed(1)}¢</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Clean Architectural Market Header (Starts Directly with H1, Metadata Below) */}
            <section className="terminal-panel rounded-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <MarketAvatar market={activeMarket} size="lg" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <h1 className="font-display text-xl sm:text-2xl font-semibold text-[var(--ink-primary)] tracking-tight leading-snug break-words text-balance">
                    {activeMarket.question}
                  </h1>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-[var(--ink-muted)]">
                  {activeMarket.isOnchain ? (
                    <>
                      <span className="text-[var(--yes-text)] font-medium whitespace-nowrap">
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
                            className="inline-flex items-center gap-1 font-mono-num text-[var(--ink-secondary)] hover:text-[var(--accent-primary)] whitespace-nowrap transition-colors duration-150 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                          >
                            <span translate="no">
                              {shortenAddress(activeMarket.onchainMarketPda)}
                            </span>
                            <ExternalLink
                              className="w-3.5 h-3.5"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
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
                                className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--accent-primary)] transition-colors duration-150 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                              >
                                <span className="font-sans">Polymarket ref</span>
                                <span>{formatProbCents(refProb)}</span>
                                <ExternalLink
                                  className="w-3.5 h-3.5 shrink-0"
                                  strokeWidth={1.5}
                                  aria-hidden="true"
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
                </div>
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
                      <div className="font-sans text-[13px] text-[var(--ink-muted)]">
                        {arenaVol.label}
                      </div>
                      <div
                        title={arenaVol.tooltip}
                        className="text-base font-semibold text-[var(--ink-primary)] mt-0.5"
                      >
                        {arenaVol.value
                          .replace(/^(?:Vault|Poly Vol|24h DEX Vol|Paper Vol)\s+/i, "")
                          || "$0"}
                      </div>
                    </div>
                    <div className="h-8 w-px bg-[var(--border-hairline)]" />
                    <div className="text-left sm:text-right">
                      <div className="font-sans text-[13px] text-[var(--ink-muted)]">
                        {activeMarket.isOnchain ? "Active depth" : "Sim depth"}
                      </div>
                      <div
                        className={`text-base font-semibold mt-0.5 ${
                          activeMarket.isOnchain
                            ? "text-[var(--accent-primary)]"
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

            {/* 2-Column Split: Left (LivePriceChart -> LiveStage -> ArenaCharts) | Right (356px sticky TradeTicket) */}
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_356px] gap-4 items-start">
              <div className="space-y-4 min-w-0">
                {(() => {
                  const spotBinding = detectMarketSpotBinding(activeMarket);
                  if (!spotBinding) return null;
                  return (
                    <LivePriceChart
                      symbol={spotBinding.primary}
                      tick={liveSpotPrices[spotBinding.primary]}
                      secondarySymbol={spotBinding.secondary}
                      secondaryTick={
                        spotBinding.secondary
                          ? liveSpotPrices[spotBinding.secondary]
                          : undefined
                      }
                      targetPrice={spotBinding.targetPrice}
                    />
                  );
                })()}
                <LiveStage market={activeMarket} />
                <ArenaCharts market={activeMarket} />
              </div>

              <TradeTicket
                key={`${activeMarket.id}-${effectiveInitialStake ?? "d"}`}
                market={activeMarket}
                selectedSide={selectedSide}
                initialStake={effectiveInitialStake}
                onSelectSide={setSelectedSide}
                onExecuteTrade={handleExecuteTrade}
                onPlaceFreeCall={handlePlaceFreeCall}
                positions={positions}
                freeCalls={freeCalls}
                streakStats={streakStats}
              />
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-[var(--border-hairline)] mt-12 safe-bottom bg-[var(--op1-screen)]/70">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-[13px] text-[var(--ink-muted)]">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5">
              <KindredEmblem className="w-5 h-5" />
              <span translate="no" className="font-display italic font-semibold y2k-chrome-text">
                Kindred
              </span>
            </span>
            <span translate="no" className="op1-box-tag text-[11px] text-[var(--range-text)] border-[var(--range-border)]">
              2K·PM
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Continuous-time <span className="whitespace-nowrap">pm-AMM</span> prediction markets on Solana
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono-num">
            <span translate="no" className="whitespace-nowrap">
              PREDICT pm-AMM
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-sans text-[var(--ink-secondary)]">
              Live feeds: ESPN · Data by CoinGecko API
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
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1 p-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-sm text-[13px] font-mono-num"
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
              aria-pressed={devFixture === opt.id}
              onClick={() => handleSelectDevFixture(opt.id)}
              className={`h-8 px-3 rounded-full whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 ${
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

/* ===================== COOL ARCHITECTURAL EXCHANGE: HERO + GALLERY CARDS ===================== */
function formatPayoutMultiplier(prob: number): string {
  const safe = Math.min(0.99, Math.max(0.01, prob));
  return `${(1 / safe).toFixed(2)}×`;
}

function HeroProbabilityChart({
  history,
  currentProb,
  label,
  termPoints,
  yesLabel,
  noLabel,
}: {
  history: { t: string; yesProb: number }[];
  currentProb: number;
  label: string;
  termPoints?: { label: string; prob: number; active: boolean }[];
  yesLabel?: string;
  noLabel?: string;
}) {
  const gradientId = useId();
  const safeCurrent = safeProb(currentProb, 0.5);
  const useTermCurve = Boolean(termPoints && termPoints.length >= 2);

  const width = 760;
  const height = 164;
  const padLeft = 10;
  const padRight = 56;
  const padTop = 18;
  const padBottom = 18;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  if (useTermCurve && termPoints) {
    const coords = termPoints.map((pt, idx) => {
      const p = safeProb(pt.prob, 0.5);
      const x =
        padLeft +
        (termPoints.length > 1 ? (idx / (termPoints.length - 1)) * plotW : plotW);
      const y = padTop + (1 - p) * plotH;
      return { x, y, p, label: pt.label, active: pt.active };
    });

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(" ");
    const last = coords[coords.length - 1];
    const areaPath = `${linePath} L${last.x.toFixed(1)},${(height - padBottom).toFixed(1)} L${coords[0].x.toFixed(1)},${(height - padBottom).toFixed(1)} Z`;
    const activeNode = coords.find((c) => c.active) ?? coords[0];
    const activePct = `${(activeNode.p * 100).toFixed(1)}%`;

    return (
      <div className="op1-screen rounded-xl p-3.5 w-full space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] font-mono-num">
          <div className="flex items-center gap-2 min-w-0">
            <Op1BoxTag tone="emerald" dot>
              Expiry Curve
            </Op1BoxTag>
            <span className="text-[var(--ink-muted)] truncate">
              Implied probability across expiries
            </span>
          </div>
          <span className="text-[#4ade80] font-medium whitespace-nowrap">
            Selected: {activePct}
          </span>
        </div>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-36 sm:h-40 overflow-visible"
          role="img"
          aria-label={`${label}: expiry term structure curve, selected at ${activePct}`}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4ade80" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#4ade80" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75].map((level) => {
            const y = padTop + (1 - level) * plotH;
            return (
              <g key={level}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke={level === 0.5 ? "#2e3748" : "#1b2230"}
                  strokeDasharray="3 5"
                />
                <text
                  x={width - padRight + 8}
                  y={y + 4}
                  fill="#8b97a8"
                  fontSize="11"
                  fontFamily="var(--font-inter), sans-serif"
                >
                  {Math.round(level * 100)}%
                </text>
              </g>
            );
          })}
          <path d={areaPath} fill={`url(#${gradientId})`} />
          <path
            d={linePath}
            fill="none"
            stroke="#4ade80"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {coords.map((c) => {
            const pillX = Math.min(Math.max(c.x - 24, padLeft), width - padRight - 52);
            const pillY = Math.max(2, c.y - 28);
            return (
              <g key={c.label}>
                {c.active && (
                  <>
                    <rect
                      x={pillX}
                      y={pillY}
                      width="48"
                      height="20"
                      rx="3"
                      fill="#07090d"
                      stroke="#4ade80"
                      strokeWidth="1.2"
                    />
                    <text
                      x={pillX + 24}
                      y={pillY + 13.5}
                      textAnchor="middle"
                      fill="#4ade80"
                      fontSize="11"
                      fontWeight="500"
                      fontFamily="var(--font-inter), sans-serif"
                    >
                      {(c.p * 100).toFixed(1)}%
                    </text>
                  </>
                )}
                <Op1CursorNode
                  cx={c.x}
                  cy={c.y}
                  tone={c.active ? "emerald" : "cobalt"}
                  radius={c.active ? 5.5 : 3.6}
                />
              </g>
            );
          })}
        </svg>
        <div className="flex items-center justify-between text-[13px] font-mono-num text-[var(--ink-muted)] pr-12">
          {coords.map((c) => (
            <span
              key={c.label}
              className={c.active ? "text-[var(--ink-primary)] font-medium" : ""}
            >
              {c.label}
            </span>
          ))}
        </div>
      </div>
    );
  }

  const points =
    history.length >= 2
      ? history.map((pt) => safeProb(pt.yesProb, safeCurrent))
      : [Math.max(0.05, Math.min(0.95, safeCurrent - 0.04)), safeCurrent];

  const yesCoords = points.map((p, idx) => {
    const x =
      padLeft + (points.length > 1 ? (idx / (points.length - 1)) * plotW : plotW);
    const y = padTop + (1 - p) * plotH;
    return { x, y, p };
  });
  const noCoords = points.map((p, idx) => {
    const inv = 1 - p;
    const x =
      padLeft + (points.length > 1 ? (idx / (points.length - 1)) * plotW : plotW);
    const y = padTop + (1 - inv) * plotH;
    return { x, y, p: inv };
  });

  const yesPath = yesCoords
    .map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");
  const noPath = noCoords
    .map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");
  const lastYes = yesCoords[yesCoords.length - 1];
  const lastNo = noCoords[noCoords.length - 1];
  const areaPath = `${yesPath} L${lastYes.x.toFixed(1)},${(height - padBottom).toFixed(1)} L${yesCoords[0].x.toFixed(1)},${(height - padBottom).toFixed(1)} Z`;
  const yesPctStr = `${(safeCurrent * 100).toFixed(1)}%`;
  const noPctStr = `${((1 - safeCurrent) * 100).toFixed(1)}%`;

  return (
    <div className="op1-screen rounded-xl p-3.5 w-full space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] font-mono-num">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5 text-[var(--ink-primary)]">
            <span className="w-2 h-2 rounded-full bg-[#4ade80]" aria-hidden="true" />
            <span>{yesLabel || "Yes"}</span>
            <span className="text-[#4ade80] font-medium">{yesPctStr}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[var(--ink-secondary)]">
            <span className="w-2 h-2 rounded-full bg-[#60a5fa]" aria-hidden="true" />
            <span>{noLabel || "No"}</span>
            <span className="text-[#60a5fa] font-medium">{noPctStr}</span>
          </span>
        </div>
        <Op1BoxTag tone="emerald" dot>
          pm-AMM
        </Op1BoxTag>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-36 sm:h-40 overflow-visible"
        role="img"
        aria-label={`${label}: Yes at ${yesPctStr}, No at ${noPctStr}`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4ade80" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#4ade80" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((level) => {
          const y = padTop + (1 - level) * plotH;
          return (
            <g key={level}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke={level === 0.5 ? "#2e3748" : "#1b2230"}
                strokeDasharray="3 5"
              />
              <text
                x={width - padRight + 8}
                y={y + 4}
                fill="#8b97a8"
                fontSize="11"
                fontFamily="var(--font-inter), sans-serif"
              >
                {Math.round(level * 100)}%
              </text>
            </g>
          );
        })}
        <path d={areaPath} fill={`url(#${gradientId})`} />
        <path
          d={noPath}
          fill="none"
          stroke="#60a5fa"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.88"
        />
        <path
          d={yesPath}
          fill="none"
          stroke="#4ade80"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Op1CursorNode cx={lastNo.x} cy={lastNo.y} tone="cobalt" radius={4.2} />
        <Op1CursorNode cx={lastYes.x} cy={lastYes.y} tone="emerald" radius={5.5} />
        <rect
          x={Math.max(padLeft, lastYes.x - 56)}
          y={Math.max(2, lastYes.y - 26)}
          width="48"
          height="20"
          rx="3"
          fill="#07090d"
          stroke="#4ade80"
          strokeWidth="1.2"
        />
        <text
          x={Math.max(padLeft, lastYes.x - 56) + 24}
          y={Math.max(2, lastYes.y - 26) + 13.5}
          textAnchor="middle"
          fill="#4ade80"
          fontSize="11"
          fontWeight="500"
          fontFamily="var(--font-inter), sans-serif"
        >
          {yesPctStr}
        </text>
      </svg>
      <div className="flex items-center justify-between text-[13px] font-mono-num text-[var(--ink-muted)] pr-12">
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
  hasTokenTicker: boolean;
  isLiveChannel: boolean;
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
      hasTokenTicker: false,
      isLiveChannel: false,
    };
  }
  const m = item.market;
  const volMeta = formatHonestVolume(m);
  if (m.category === "poker" || m.league === "WSOP") {
    const provider = getStreamProviderName(m.streamUrl);
    return {
      title: "WSOP Paradise 2026",
      subtitle: m.streamUrl
        ? `${provider} Live · ${volMeta.compact}`
        : `WSOP Feature Table · ${volMeta.compact}`,
      probPct: Math.round(safeProb(m.yesProb, 0.5) * 100),
      hasTokenTicker: false,
      isLiveChannel: Boolean(m.streamUrl),
    };
  }
  if (m.liveFeed.kind === "sports") {
    const s = m.liveFeed;
    const isLive = m.status === "live";
    return {
      title: `${s.homeTeam.name} vs ${s.awayTeam.name}`,
      subtitle: isLive
        ? `${m.league ?? "Live"} · ${s.homeTeam.code} ${s.homeTeam.score}–${s.awayTeam.score} ${s.awayTeam.code} · ${volMeta.compact}`
        : `${m.league ?? "Match"} · ${s.clockLabel} · ${volMeta.compact}`,
      probPct: Math.round(safeProb(m.yesProb, 0.5) * 100),
      hasTokenTicker: false,
      isLiveChannel: isLive,
    };
  }
  if (m.liveFeed.kind === "tokens" && !m.isOnchain) {
    const mins = Math.max(1, Math.round(m.totalDurationSec / 60));
    const durTag = mins >= 60 ? `${Math.round(mins / 60)}h` : `${mins}m`;
    return {
      title: `${m.liveFeed.assetA.symbol} vs ${m.liveFeed.assetB.symbol} ${durTag}`,
      subtitle: `${volMeta.compact} · ${formatCountdown(m.remainingSec)}`,
      probPct: Math.round(safeProb(m.yesProb, 0.5) * 100),
      hasTokenTicker: true,
      isLiveChannel: false,
    };
  }
  return {
    title: getShortMarketTitle(m),
    subtitle: m.isOnchain
      ? `On-chain · ${volMeta.compact}`
      : `${m.categoryLabel} · ${volMeta.compact}`,
    probPct: Math.round(safeProb(m.yesProb, 0.5) * 100),
    hasTokenTicker: false,
    isLiveChannel: Boolean(m.streamUrl),
  };
}

function subscribeNoop() {
  return () => {};
}

function getClientHostname(): string {
  return typeof window !== "undefined" && window.location.hostname
    ? window.location.hostname
    : "localhost";
}

function getServerHostname(): string {
  return "localhost";
}

function getStreamProviderName(rawUrl?: string): string {
  if (!rawUrl) return "Live stream";
  const lower = rawUrl.toLowerCase();
  if (lower.includes("kick.com")) return "Kick";
  if (lower.includes("twitch.tv")) return "Twitch";
  if (lower.includes("youtube.com") || lower.includes("youtu.be")) return "YouTube";
  return "Official stream";
}

function extractYouTubeEmbedVideoId(embedUrl: string | null): string | null {
  if (!embedUrl) return null;
  const match = embedUrl.match(/youtube\.com\/embed\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
  return match ? match[1] : null;
}

function HeroSportsStage({
  sportsFeed,
  league,
  isLive,
  yesProb,
}: {
  sportsFeed: Extract<KindredMarket["liveFeed"], { kind: "sports" }>;
  league?: string;
  isLive: boolean;
  yesProb: number;
}) {
  const safeHome = safeNumber(sportsFeed.homeTeam.score, 0);
  const safeAway = safeNumber(sportsFeed.awayTeam.score, 0);
  const clampedProb = Math.min(0.95, Math.max(0.05, yesProb));
  const homePct = Math.round(clampedProb * 100);
  const awayPct = 100 - homePct;
  const markerX = 28 + clampedProb * 544;
  const latestNote =
    sportsFeed.playByPlay[0]?.text || sportsFeed.momentumNote || "Live ESPN telemetry";

  return (
    <div className="op1-screen rounded-xl p-4 sm:p-5 space-y-4">
      {/* Matchup Scoreboard Row with Large Official Team Crests */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <TeamBadge
            code={sportsFeed.homeTeam.code}
            logoUrl={sportsFeed.homeTeam.logoUrl}
            teamColor={sportsFeed.homeTeam.color}
            size="lg"
            variant="crest"
          />
          <div className="min-w-0">
            <div
              translate="no"
              className="text-sm sm:text-base font-semibold text-[var(--ink-primary)] truncate"
            >
              {sportsFeed.homeTeam.name}
            </div>
            <div className="font-mono-num text-[13px] text-[#4ade80]">
              <span translate="no">{sportsFeed.homeTeam.code}</span> · {homePct}%
            </div>
          </div>
        </div>

        <div className="text-center px-3.5 py-2 rounded-lg bg-[#090b0f] border border-[var(--op1-border)] shrink-0">
          {isLive ? (
            <div className="op1-numeral font-light text-3xl sm:text-4xl text-[#f4f7fa]">
              {safeHome}
              <span className="text-[var(--ink-muted)] mx-1.5">–</span>
              {safeAway}
            </div>
          ) : (
            <div className="font-display text-base font-semibold text-[var(--ink-primary)] leading-tight">
              {league ?? "Match"}
            </div>
          )}
          <div className="font-mono-num text-xs text-[var(--ink-secondary)] mt-1 whitespace-nowrap">
            {sportsFeed.clockLabel}
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 min-w-0 text-right">
          <div className="min-w-0">
            <div
              translate="no"
              className="text-sm sm:text-base font-semibold text-[var(--ink-primary)] truncate"
            >
              {sportsFeed.awayTeam.name}
            </div>
            <div className="font-mono-num text-[13px] text-[#fb7185]">
              {awayPct}% · <span translate="no">{sportsFeed.awayTeam.code}</span>
            </div>
          </div>
          <TeamBadge
            code={sportsFeed.awayTeam.code}
            logoUrl={sportsFeed.awayTeam.logoUrl}
            teamColor={sportsFeed.awayTeam.color}
            size="lg"
            variant="crest"
          />
        </div>
      </div>

      {/* 2D OP-1 OLED Win-Probability Court / Pitch Track */}
      <svg
        viewBox="0 0 600 68"
        className="w-full h-16 overflow-visible"
        role="img"
        aria-label={`2D match momentum: ${sportsFeed.homeTeam.code} ${homePct}% vs ${sportsFeed.awayTeam.code} ${awayPct}%`}
      >
        <rect
          x="4"
          y="6"
          width="592"
          height="56"
          rx="10"
          fill="#07090d"
          stroke="#222a3a"
          strokeWidth="1.25"
        />
        <line x1="300" y1="6" x2="300" y2="62" stroke="#222a3a" strokeDasharray="3 4" />
        <circle cx="300" cy="34" r="14" fill="none" stroke="#222a3a" strokeWidth="1.2" />
        <line
          x1="28"
          y1="34"
          x2="572"
          y2="34"
          stroke="#1b2230"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <line
          x1="28"
          y1="34"
          x2={markerX}
          y2="34"
          stroke="#4ade80"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <Op1CursorNode cx={markerX} cy={34} tone="emerald" radius={6} />
      </svg>

      {/* Latest Play-by-Play / Consensus Odds Line */}
      <div className="flex items-center justify-between gap-3 text-[13px] text-[var(--ink-secondary)]">
        <span className="truncate min-w-0">{latestNote}</span>
        <Op1BoxTag tone="cobalt" dot={isLive} className="shrink-0">
          ESPN Live
        </Op1BoxTag>
      </div>
    </div>
  );
}

function TrendingSpotlight({
  playlist,
  network,
  liveSpotPrices,
  positions,
  freeCalls,
  streakStats,
  onOpenArena,
  onPlaceFreeCall,
  onExecuteQuickTrade,
}: {
  playlist: LobbyMarketItem[];
  network: SolanaNetwork;
  liveSpotPrices: LiveSpotPriceMap;
  positions: UserPosition[];
  freeCalls: FreePredictionCall[];
  streakStats: StreakStats;
  onOpenArena: (id: string, side?: "YES" | "NO", stakeUsdc?: number) => void;
  onPlaceFreeCall: (market: KindredMarket, side: "YES" | "NO") => FreePredictionCall;
  onExecuteQuickTrade: (
    market: KindredMarket,
    params: {
      side: "YES" | "NO";
      usdcIn: number;
      sharesOut: number;
      newYesProb: number;
      avgPrice: number;
      txSignature?: string;
      isOnchainExecution?: boolean;
    }
  ) => void;
}) {
  const {
    authenticated,
    walletMode,
    address,
    onchainUsdcBalance,
    login,
    signAndSendTransaction,
    refreshBalances,
  } = useKindredWallet();

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [showAllRows, setShowAllRows] = useState<boolean>(false);
  const [heroView, setHeroView] = useState<"stage" | "curve">("stage");
  const [streamPlaying, setStreamPlaying] = useState<boolean>(false);
  const [railTab, setRailTab] = useState<"channels" | "bet">("channels");
  const [quickSide, setQuickSide] = useState<"YES" | "NO">("YES");
  const [quickStake, setQuickStake] = useState<number>(25);
  const [quickStakeInput, setQuickStakeInput] = useState<string>("25");
  const [quickSubmitting, setQuickSubmitting] = useState<boolean>(false);
  const [quickFeedback, setQuickFeedback] = useState<{
    marketId: string;
    side: "YES" | "NO";
    tone: "yes" | "no" | "error";
    message: string;
    isFreeCall?: boolean;
    stakeUsdc?: number;
    payoutUsdc?: number;
    entrySideProb?: number;
    txUrl?: string;
  } | null>(null);
  const embedParentHost = useSyncExternalStore(
    subscribeNoop,
    getClientHostname,
    getServerHostname
  );

  const item =
    playlist.find((entry) => entry.id === selectedItemId) ?? playlist[0];

  const isGroup = item.kind === "group";
  const visibleRows =
    isGroup && !showAllRows && item.rows.length > 6
      ? item.rows.slice(0, 6)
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
  const totalVol = item.totalVolumeUsdc;
  const volDisplay =
    totalVol > 0 && totalVol < 1000
      ? formatUsdPrecise(totalVol)
      : formatCompactUsd(totalVol);

  const sportsFeed =
    activeMarket.liveFeed.kind === "sports" ? activeMarket.liveFeed : null;
  const activeVolMeta = formatHonestVolume(activeMarket);
  const heroVolText = isGroup
    ? item.isOnchain
      ? `Vault ${volDisplay}`
      : `Vol ${volDisplay}`
    : activeVolMeta.value;
  const heroVolTooltip = isGroup
    ? "Combined USDC collateral vault across all expiry pools in this event"
    : activeVolMeta.tooltip;
  const streamEmbedUrl = activeMarket.streamUrl
    ? parseStreamEmbedUrl(activeMarket.streamUrl, embedParentHost)
    : null;
  const hasBroadcastStage = Boolean(streamEmbedUrl || sportsFeed);
  const showingStage = hasBroadcastStage && heroView === "stage";
  const streamProvider = getStreamProviderName(activeMarket.streamUrl);
  const ytVideoId = extractYouTubeEmbedVideoId(streamEmbedUrl);
  const isLiveBroadcast = Boolean(streamEmbedUrl || activeMarket.status === "live");

  const activeL = dynamicLiquidity(
    activeMarket.initialL,
    activeMarket.remainingSec,
    activeMarket.totalDurationSec
  );
  const effectiveQuickFeeBps = activeMarket.isOnchain
    ? PM_AMM_SWAP_FEE_BPS
    : safeNumber(activeMarket.feeBps, 35);
  const quickQuote = quoteBuyOutcome({
    currentYesProb: prob,
    activeL: Math.max(1000, activeL),
    side: quickSide,
    usdcIn: quickStake,
    feeBps: effectiveQuickFeeBps,
  });
  const quickPayoff = computeWinPayoff(quickStake, quickQuote.sharesOut);
  const isUrgentClose =
    activeMarket.status === "live" &&
    activeMarket.remainingSec > 0 &&
    activeMarket.remainingSec <= 60;

  const isLiveOnchainChannel = Boolean(
    activeMarket.isOnchain &&
      activeMarket.onchainMarketPda &&
      authenticated &&
      walletMode !== "demo" &&
      address
  );
  const availableOnchainCash = Math.max(0, safeNumber(onchainUsdcBalance, 0));
  const marketNetwork = activeMarket.onchainNetwork ?? network;
  const channelPosition = positions.find((p) => p.marketId === activeMarket.id);
  const channelFreeCall = freeCalls.find(
    (c) => c.marketId === activeMarket.id && c.status === "open"
  );
  const visibleQuickFeedback =
    quickFeedback && quickFeedback.marketId === activeMarket.id
      ? quickFeedback
      : null;

  const handleQuickExecute = async () => {
    if (quickSubmitting) return;

    // 1. Live on-chain Solana pm-AMM swap right inside the Hero sidebar (never leaves the stream!)
    if (isLiveOnchainChannel && activeMarket.onchainMarketPda && address) {
      if (quickStake > availableOnchainCash) {
        setQuickFeedback({
          marketId: activeMarket.id,
          side: quickSide,
          tone: "error",
          message: `Insufficient ${marketNetwork === "devnet" ? "mUSDC" : "USDC"} (${formatUsdPrecise(availableOnchainCash)} available)`,
        });
        return;
      }
      setQuickSubmitting(true);
      try {
        const built = await buildSwapTransaction({
          network: marketNetwork,
          marketPda: activeMarket.onchainMarketPda,
          userPubkey: address,
          side: quickSide,
          direction: "buy",
          amountUsdcOrShares: quickStake,
        });
        const signature = await signAndSendTransaction(built.transaction);
        await refreshBalances();
        const filledShares =
          built.estimatedOutput > 0 ? built.estimatedOutput : quickQuote.sharesOut;
        onExecuteQuickTrade(activeMarket, {
          side: quickSide,
          usdcIn: quickStake,
          sharesOut: filledShares,
          newYesProb: quickQuote.newYesProb,
          avgPrice: quickQuote.avgPrice,
          txSignature: signature,
          isOnchainExecution: true,
        });
        setQuickFeedback({
          marketId: activeMarket.id,
          side: quickSide,
          tone: quickSide === "YES" ? "yes" : "no",
          message: `Filled on Solana · Win ${formatUsdPrecise(filledShares)}`,
          isFreeCall: false,
          stakeUsdc: quickStake,
          payoutUsdc: filledShares,
          entrySideProb: quickQuote.avgPrice,
          txUrl: solscanTxUrl(signature, marketNetwork),
        });
      } catch (err) {
        setQuickFeedback({
          marketId: activeMarket.id,
          side: quickSide,
          tone: "error",
          message: decodePmAmmError(err),
        });
      } finally {
        setQuickSubmitting(false);
      }
      return;
    }

    // 2. Zero-friction 1-tap Free Prediction Call (no wallet wall, no fake cash!)
    const locked = onPlaceFreeCall(activeMarket, quickSide);
    const sideProb = quickSide === "YES" ? locked.entryProb : 1 - locked.entryProb;
    setQuickFeedback({
      marketId: activeMarket.id,
      side: quickSide,
      tone: quickSide === "YES" ? "yes" : "no",
      message: `Locked ${quickSide === "YES" ? "Yes" : "No"} at ${(sideProb * 100).toFixed(1)}¢ · Tracking live`,
      isFreeCall: true,
      entrySideProb: sideProb,
    });
  };

  const stageOverlayToggle = hasBroadcastStage ? (
    <div className="flex items-center gap-2">
      <div
        role="tablist"
        aria-label="Broadcast stage view"
        className="inline-flex items-center rounded-full bg-[#090b0f]/82 backdrop-blur-sm border border-white/12 p-0.5 text-[13px]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={showingStage}
          onClick={() => setHeroView("stage")}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/50 ${
            showingStage
              ? "bg-[var(--cta-bg)] text-[var(--cta-ink)]"
              : "text-[#c7d1dc] hover:text-[#ffffff]"
          }`}
        >
          <Radio className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
          <span>{streamEmbedUrl ? "Stream" : "Stage"}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={!showingStage}
          onClick={() => setHeroView("curve")}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/50 ${
            !showingStage
              ? "bg-[var(--cta-bg)] text-[var(--cta-ink)]"
              : "text-[#c7d1dc] hover:text-[#ffffff]"
          }`}
        >
          <TrendingUp className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
          <span>Odds</span>
        </button>
      </div>
    </div>
  ) : null;

  return (
    <section
      aria-label="Live broadcast theater"
      className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-4 items-stretch"
    >
      {/* LEFT: Twitch-Style Edge-to-Edge Broadcast Theater + Below-Player Channel Bar */}
      <div className="bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-hairline)] overflow-hidden flex flex-col justify-between min-w-0">
        {/* TOP FULL-BLEED VIEWPORT (Video / 2D Stadium / Live Curve) */}
        {showingStage && streamEmbedUrl ? (
          <div className="relative w-full h-72 sm:h-96 bg-[#06080c] overflow-hidden">
            {ytVideoId && !streamPlaying ? (
              <button
                type="button"
                onClick={() => setStreamPlaying(true)}
                aria-label={`Play ${activeMarket.question} official broadcast`}
                className="group relative w-full h-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-primary)]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`https://i.ytimg.com/vi/${ytVideoId}/maxresdefault.jpg`}
                  alt=""
                  width={1280}
                  height={720}
                  loading="eager"
                  fetchPriority="high"
                  referrerPolicy="no-referrer"
                  decoding="async"
                  className="w-full h-full object-cover opacity-92 group-hover:scale-[1.015] transition-transform duration-300"
                />
                <span
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-[#090b0f]/75 via-transparent to-[#090b0f]/50"
                />
                <span className="absolute inset-0 flex items-center justify-center">
                  <span className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-[#090b0f]/78 backdrop-blur-md border border-white/25 group-hover:bg-[#090b0f]/92 group-hover:border-white/45 text-[#ffffff] shadow-2xl transition-transform duration-150 group-hover:scale-105">
                    <Play className="w-6 h-6 ml-0.5 fill-current" aria-hidden="true" />
                  </span>
                </span>
              </button>
            ) : (
              <iframe
                key={streamEmbedUrl}
                src={streamEmbedUrl}
                title={`${activeMarket.question} live broadcast`}
                className="w-full h-full border-0"
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
              />
            )}

            {/* Twitch Top-Left Live Pill & Top-Right Stage Toggle */}
            <div className="pointer-events-none absolute top-3.5 left-4 right-4 flex items-center justify-between gap-2">
              <div className="pointer-events-auto inline-flex items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1.5 rounded-md bg-[#e11d48] px-2.5 py-0.5 text-[13px] font-semibold text-[#ffffff] shadow-sm">
                  <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#ffffff]" />
                  <span>Live</span>
                </span>
                <span className="hidden sm:inline-flex items-center gap-1.5 rounded-md bg-[#090b0f]/78 backdrop-blur-sm border border-white/12 px-2.5 py-0.5 text-[13px] font-medium text-[#ffffff] truncate">
                  <span>{streamProvider}</span>
                  {activeMarket.streamUrl && (
                    <a
                      href={activeMarket.streamUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center text-[#c7d1dc] hover:text-[#ffffff] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                      aria-label="Open original broadcast source"
                    >
                      <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                    </a>
                  )}
                </span>
              </div>
              <div className="pointer-events-auto shrink-0">{stageOverlayToggle}</div>
            </div>
          </div>
        ) : showingStage && sportsFeed ? (
          <div className="relative w-full min-h-72 sm:min-h-96 bg-[#090b0f] p-5 sm:p-6 flex flex-col justify-between gap-5">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-0.5 text-[13px] font-semibold text-[#ffffff] ${
                    activeMarket.status === "live" ? "bg-[#e11d48]" : "bg-[#1c222d] border border-[var(--border-strong)]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full ${
                      activeMarket.status === "live" ? "bg-[#ffffff]" : "bg-[var(--accent-primary)]"
                    }`}
                  />
                  <span>{activeMarket.status === "live" ? "Live" : "Upcoming"}</span>
                </span>
                <span className="text-[13px] font-medium text-[var(--ink-secondary)]">
                  {activeMarket.league ?? "Sports"} · Same-feed ESPN telemetry
                </span>
              </div>
              {stageOverlayToggle}
            </div>

            <HeroSportsStage
              sportsFeed={sportsFeed}
              league={activeMarket.league}
              isLive={activeMarket.status === "live"}
              yesProb={prob}
            />
          </div>
        ) : (
          <div className="relative w-full min-h-72 sm:min-h-96 bg-[#090b0f] p-5 sm:p-6 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 text-[13px] font-medium text-[var(--ink-secondary)]">
                <span aria-hidden="true" className="w-2 h-2 rounded-full bg-[var(--yes)]" />
                <span>
                  {isGroup
                    ? "On-chain pm-AMM expiry curve"
                    : activeMarket.category === "tokens"
                      ? "Live CoinGecko Onchain micro-sprint"
                      : "Live pm-AMM probability curve"}
                </span>
              </div>
              {stageOverlayToggle}
            </div>

            {(() => {
              const heroSpotBinding = detectMarketSpotBinding(activeMarket);
              if (heroSpotBinding && liveSpotPrices[heroSpotBinding.primary]) {
                return (
                  <LivePriceChart
                    compact
                    symbol={heroSpotBinding.primary}
                    tick={liveSpotPrices[heroSpotBinding.primary]}
                    secondarySymbol={heroSpotBinding.secondary}
                    secondaryTick={
                      heroSpotBinding.secondary
                        ? liveSpotPrices[heroSpotBinding.secondary]
                        : undefined
                    }
                    targetPrice={heroSpotBinding.targetPrice}
                  />
                );
              }
              return (
                <HeroProbabilityChart
                  history={activeMarket.history}
                  currentProb={prob}
                  label={`${activeMarket.lambLabel} pm-AMM curve`}
                  yesLabel={activeMarket.lambLabel}
                  noLabel={activeMarket.wolfLabel}
                  termPoints={
                    isGroup && item.rows.length >= 2
                      ? item.rows.slice(0, 6).map((row) => ({
                          label: formatCompactOptionLabel(row.shortLabel),
                          prob: row.market.yesProb,
                          active: row.market.id === activeMarket.id,
                        }))
                      : undefined
                  }
                />
              );
            })()}

            {isGroup && (
              <div className="flex flex-wrap items-center gap-1.5">
                {visibleRows.map((row) => {
                  const isSelected = row.market.id === activeMarket.id;
                  const rowPct = Math.round(safeProb(row.market.yesProb, 0.5) * 100);
                  const compactLabel = formatCompactOptionLabel(row.shortLabel);
                  return (
                    <button
                      key={row.market.id}
                      type="button"
                      aria-pressed={isSelected}
                      title={row.market.question}
                      onClick={() => setSelectedRowId(row.market.id)}
                      className={`btn-crisp h-8 px-3 rounded-full text-[13px] font-mono-num inline-flex items-center gap-1.5 max-w-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 ${
                        isSelected
                          ? "bg-[var(--cta-bg)] border-[var(--cta-bg)] text-[var(--cta-ink)] font-semibold"
                          : "bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      <span className="truncate">{compactLabel}</span>
                      <span
                        className={
                          isSelected
                            ? "text-[#090b0f]/75 shrink-0"
                            : "text-[var(--ink-muted)] shrink-0"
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
                    className="btn-crisp h-8 px-3 rounded-full text-[13px] font-medium inline-flex items-center bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                  >
                    {showAllRows ? "Show fewer" : `+${hiddenRowCount} more`}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* STICKY ACTIVE POSITION / FREE CALL TICKER BAR RIGHT BELOW THE STREAM */}
        {(channelPosition || channelFreeCall) && (() => {
          const isPaidPos = Boolean(channelPosition);
          const side = channelPosition ? channelPosition.side : channelFreeCall!.side;
          const entrySideProb = channelPosition
            ? safeProb(channelPosition.avgPrice, 0.5)
            : side === "YES"
              ? safeProb(channelFreeCall!.entryProb, 0.5)
              : 1 - safeProb(channelFreeCall!.entryProb, 0.5);
          const markSideProb = side === "YES" ? prob : 1 - prob;
          const deltaCents = (markSideProb - entrySideProb) * 100;
          const livePnlUsd =
            channelPosition && !channelPosition.costBasisUnknown && channelPosition.costUsdc > 0
              ? channelPosition.shares * markSideProb - channelPosition.costUsdc
              : null;
          const deltaPositive =
            livePnlUsd !== null ? livePnlUsd >= 0 : deltaCents >= 0;

          return (
            <div className="px-5 py-2.5 border-t border-[var(--border-hairline)] bg-[#0c0f15] flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0 font-mono-num">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[13px] font-medium ${
                    side === "YES"
                      ? "bg-[var(--yes-muted)] text-[var(--yes-text)] border border-[var(--yes-border)]"
                      : "bg-[var(--no-muted)] text-[var(--no-text)] border border-[var(--no-border)]"
                  }`}
                >
                  <Zap className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                  <span>
                    {isPaidPos
                      ? `Live ${side === "YES" ? "Yes" : "No"}`
                      : `Called ${side === "YES" ? "Yes" : "No"}`}
                  </span>
                </span>
                <span className="text-[var(--ink-secondary)]">
                  @ {(entrySideProb * 100).toFixed(1)}¢
                </span>
                <span aria-hidden="true" className="text-[var(--ink-muted)]">·</span>
                <span
                  className={`font-semibold ${
                    deltaPositive ? "text-[var(--yes-text)]" : "text-[var(--no-text)]"
                  }`}
                >
                  {livePnlUsd !== null
                    ? `${livePnlUsd >= 0 ? "+" : "-"}${formatUsdPrecise(Math.abs(livePnlUsd))}`
                    : `${formatSignedCentsDelta(deltaCents)} live`}
                </span>
                <span aria-hidden="true" className="text-[var(--ink-muted)]">·</span>
                <span
                  className={
                    isUrgentClose
                      ? "text-[var(--no-text)] font-semibold"
                      : "text-[var(--ink-muted)]"
                  }
                >
                  {isUrgentClose
                    ? `Closing in ${formatCountdown(activeMarket.remainingSec)}`
                    : formatCountdown(activeMarket.remainingSec)}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <ShareSlipButton
                  marketId={activeMarket.id}
                  question={activeMarket.question}
                  side={side}
                  entrySideProb={entrySideProb}
                  stakeUsdc={channelPosition?.costUsdc}
                  payoutUsdc={channelPosition?.shares}
                  isFreeCall={!isPaidPos}
                  currentStreak={streakStats.currentStreak}
                  compact
                  showDownload
                />
              </div>
            </div>
          );
        })()}

        {/* BELOW-PLAYER TWITCH CHANNEL INFO + INSTANT EXECUTION BAR */}
        <div className="px-5 py-4 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-3.5">
          <div className="flex items-start justify-between gap-4 min-w-0">
            <div className="flex items-center gap-3.5 min-w-0 flex-1">
              <span
                className={`shrink-0 rounded-full ${
                  isLiveBroadcast
                    ? "ring-2 ring-[#e11d48] ring-offset-2 ring-offset-[var(--bg-surface)]"
                    : ""
                }`}
              >
                {isGroup ? (
                  <AssetBadge asset={item.asset} size="lg" />
                ) : (
                  <MarketAvatar market={activeMarket} size="lg" />
                )}
              </span>

              <div className="min-w-0 flex-1 space-y-1">
                <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--ink-primary)] tracking-tight leading-snug text-balance break-words">
                  {isGroup
                    ? item.title
                    : sportsFeed
                      ? `${sportsFeed.homeTeam.name} vs ${sportsFeed.awayTeam.name}`
                      : activeMarket.question}
                </h1>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-[var(--ink-secondary)] font-mono-num">
                  {sportsFeed ? (
                    <>
                      <span>
                        {activeMarket.league ?? "Match"} · {sportsFeed.clockLabel}
                      </span>
                      {activeMarket.status === "live" && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            <span translate="no">{sportsFeed.homeTeam.code}</span>{" "}
                            {sportsFeed.homeTeam.score}–{sportsFeed.awayTeam.score}{" "}
                            <span translate="no">{sportsFeed.awayTeam.code}</span>
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span title={heroVolTooltip} className="text-[var(--ink-primary)] font-medium">
                        {heroVolText}
                      </span>
                    </>
                  ) : (
                    <>
                      <span title={heroVolTooltip} className="text-[var(--ink-primary)] font-medium">
                        {heroVolText}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          isUrgentClose
                            ? "text-[var(--no-text)] font-semibold"
                            : undefined
                        }
                      >
                        {activeMarket.status === "vault"
                          ? "Upcoming"
                          : isUrgentClose
                            ? `Closing in ${formatCountdown(activeMarket.remainingSec)}`
                            : `Closes in ${formatCountdown(activeMarket.remainingSec)}`}
                      </span>
                    </>
                  )}
                  {activeMarket.isOnchain && activeMarket.onchainMarketPda && (
                    <>
                      <span aria-hidden="true">·</span>
                      <a
                        href={solscanAccountUrl(
                          activeMarket.onchainMarketPda,
                          activeMarket.onchainNetwork ?? network
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--accent-primary)] transition-colors duration-150 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                      >
                        <span>Solscan</span>
                        <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                      </a>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="shrink-0 text-right">
              <div className="op1-numeral font-light text-3xl sm:text-4xl text-[#f4f7fa]">
                {yesPctWhole}
                <span className="text-base font-light text-[#4ade80] ml-0.5">%</span>
              </div>
              <div className="text-[13px] text-[var(--ink-muted)] mt-1 max-w-28 truncate">
                {activeMarket.lambLabel}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="grid grid-cols-2 gap-2.5 flex-1 sm:max-w-md">
              <button
                type="button"
                title={`Quick bet Yes at ${yesCents}¢ (${yesMult} payout) without leaving stream`}
                onClick={() => {
                  setQuickSide("YES");
                  setRailTab("bet");
                }}
                className="btn-crisp h-10 rounded-full bg-[var(--yes-muted)] hover:bg-[var(--yes)] text-[var(--yes-text)] hover:text-[#090b0f] border border-[var(--yes-border)] px-4 text-sm font-semibold inline-flex items-center justify-between gap-2 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/50"
              >
                <span>Yes · {yesCents}¢</span>
                <span className="font-mono-num">{yesMult}</span>
              </button>

              <button
                type="button"
                title={`Quick bet No at ${noCents}¢ (${noMult} payout) without leaving stream`}
                onClick={() => {
                  setQuickSide("NO");
                  setRailTab("bet");
                }}
                className="btn-crisp h-10 rounded-full bg-[var(--no-muted)] hover:bg-[var(--no)] text-[var(--no-text)] hover:text-[#ffffff] border border-[var(--no-border)] px-4 text-sm font-semibold inline-flex items-center justify-between gap-2 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/50"
              >
                <span>No · {noCents}¢</span>
                <span className="font-mono-num">{noMult}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => onOpenArena(activeMarket.id, quickSide, quickStake)}
              className="btn-crisp h-10 px-3.5 rounded-xl text-sm font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
            >
              <span>Open arena</span>
              <ArrowUpRight className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* RIGHT: Twitch-Style Live Channels & Quick-Bet Sidebar */}
      <aside
        aria-label="Live channels and quick bet"
        className="bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-hairline)] flex flex-col overflow-hidden min-w-0"
      >
        <div className="p-3 border-b border-[var(--border-hairline)]">
          <div
            role="tablist"
            aria-label="Broadcast sidebar mode"
            className="grid grid-cols-2 gap-1 rounded-xl bg-[#090b0f] border border-[var(--border-hairline)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={railTab === "channels"}
              onClick={() => setRailTab("channels")}
              className={`h-8 px-3 rounded-lg text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/50 ${
                railTab === "channels"
                  ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)] shadow-xs"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
              }`}
            >
              <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#e11d48]" />
              <span>Channels</span>
              <span className="font-mono-num text-[13px] text-[var(--ink-muted)]">
                {playlist.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={railTab === "bet"}
              onClick={() => setRailTab("bet")}
              className={`h-8 px-3 rounded-lg text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/50 ${
                railTab === "bet"
                  ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)] shadow-xs"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
              }`}
            >
              <span>Quick bet</span>
            </button>
          </div>
        </div>

        {railTab === "channels" ? (
          <div className="p-3.5 flex-1 flex flex-col justify-between divide-y divide-[var(--border-hairline)]/60">
            {playlist.map((entry, idx) => {
              const isSelected = entry.id === item.id;
              const summary = getPlaylistItemSummary(entry);
              return (
                <div key={entry.id} className="py-1.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedItemId(entry.id);
                      setSelectedRowId(null);
                      setShowAllRows(false);
                      setHeroView("stage");
                      setStreamPlaying(false);
                    }}
                    className={`btn-crisp relative w-full text-left px-3 py-2.5 rounded-xl flex items-center gap-3 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 ${
                      isSelected
                        ? "bg-[var(--bg-elevated)]"
                        : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    {isSelected && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-2.5 bottom-2.5 w-0.5 rounded-full bg-[#e11d48]"
                      />
                    )}
                    <span
                      className={`font-mono-num text-[13px] w-4 shrink-0 text-center ${
                        isSelected
                          ? "text-[var(--ink-primary)] font-semibold"
                          : "text-[var(--ink-muted)]"
                      }`}
                    >
                      {idx + 1}
                    </span>
                    {entry.kind === "group" ? (
                      <AssetBadge asset={entry.asset} size="sm" />
                    ) : (
                      <MarketAvatar market={entry.market} size="sm" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          translate={summary.hasTokenTicker ? "no" : undefined}
                          className="text-sm font-medium text-[var(--ink-primary)] truncate"
                        >
                          {summary.title}
                        </span>
                        {summary.isLiveChannel && (
                          <span
                            aria-hidden="true"
                            className="w-1.5 h-1.5 rounded-full bg-[#e11d48] shrink-0"
                          />
                        )}
                      </div>
                      <div className="text-[13px] text-[var(--ink-muted)] truncate font-mono-num mt-0.5">
                        {summary.subtitle}
                      </div>
                    </div>
                    <span className="font-mono-num text-sm font-semibold text-[var(--ink-primary)] shrink-0">
                      {summary.probPct}%
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="p-4 flex-1 flex flex-col justify-between gap-4">
            <div className="space-y-3.5">
              <div className="text-[13px] text-[var(--ink-secondary)] line-clamp-2 leading-snug">
                {activeMarket.question}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={quickSide === "YES"}
                  onClick={() => setQuickSide("YES")}
                  className={`btn-crisp rounded-xl p-3 text-left border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 ${
                    quickSide === "YES"
                      ? "bg-[var(--yes-muted)] border-[var(--yes-border)]"
                      : "bg-[var(--bg-elevated)] border-[var(--border-hairline)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <div className="text-[13px] text-[var(--yes-text)] font-medium">Yes</div>
                  <div className="font-mono-num text-lg font-semibold text-[var(--ink-primary)] mt-0.5">
                    {yesCents}¢
                  </div>
                </button>
                <button
                  type="button"
                  aria-pressed={quickSide === "NO"}
                  onClick={() => setQuickSide("NO")}
                  className={`btn-crisp rounded-xl p-3 text-left border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 ${
                    quickSide === "NO"
                      ? "bg-[var(--no-muted)] border-[var(--no-border)]"
                      : "bg-[var(--bg-elevated)] border-[var(--border-hairline)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <div className="text-[13px] text-[var(--no-text)] font-medium">No</div>
                  <div className="font-mono-num text-lg font-semibold text-[var(--ink-primary)] mt-0.5">
                    {noCents}¢
                  </div>
                </button>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[13px] text-[var(--ink-muted)]">
                  <label htmlFor="hero-quick-stake-input">Quick stake</label>
                  <span className="font-mono-num text-[var(--ink-primary)]">
                    ${quickStake} USDC
                  </span>
                </div>
                <div className="relative">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono-num text-sm text-[var(--ink-muted)]"
                  >
                    $
                  </span>
                  <input
                    id="hero-quick-stake-input"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={quickStakeInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (!/^\d*(?:\.\d{0,2})?$/.test(raw)) return;
                      setQuickStakeInput(raw);
                      const parsed = Number.parseFloat(raw);
                      if (Number.isFinite(parsed) && parsed > 0) {
                        setQuickStake(Math.min(100_000, parsed));
                      }
                    }}
                    onBlur={() => {
                      const parsed = Number.parseFloat(quickStakeInput);
                      const clamped =
                        Number.isFinite(parsed) && parsed >= 0.5
                          ? Math.min(100_000, Math.round(parsed * 100) / 100)
                          : quickStake;
                      setQuickStake(clamped);
                      setQuickStakeInput(String(clamped));
                    }}
                    placeholder="25"
                    aria-label="Custom stake in USDC"
                    className="w-full h-9 rounded-lg bg-[#090b0f] border border-[var(--border-hairline)] focus:border-[var(--accent-primary)]/70 pl-7 pr-14 font-mono-num text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]/60 focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]/25 transition-colors duration-150"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono-num text-[13px] text-[var(--ink-muted)]"
                  >
                    USDC
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[1, 5, 25, 100].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      aria-pressed={quickStake === amt}
                      onClick={() => {
                        setQuickStake(amt);
                        setQuickStakeInput(String(amt));
                      }}
                      className={`btn-crisp h-9 rounded-lg border font-mono-num text-[13px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 ${
                        quickStake === amt
                          ? "bg-[var(--cta-bg)] border-[var(--cta-bg)] text-[var(--cta-ink)]"
                          : "bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      ${amt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl bg-[#090b0f] border border-[var(--border-hairline)] p-3 space-y-1.5 text-[13px] font-mono-num">
                <div className="flex items-center justify-between">
                  <span className="font-sans text-[var(--ink-muted)]">To win</span>
                  <span className="text-[var(--yes-text)] font-semibold">
                    {formatUsdPrecise(quickPayoff.payoutUsdc)}{" "}
                    <span className="text-[var(--ink-secondary)] font-normal">
                      (+{formatUsdPrecise(quickPayoff.profitUsdc)})
                    </span>
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-sans text-[var(--ink-muted)]">Return</span>
                  <span className="text-[var(--ink-primary)]">
                    {quickPayoff.multiplier.toFixed(2)}× (+{Math.round(quickPayoff.roiPct)}%)
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-sans text-[var(--ink-muted)]">Avg fill</span>
                  <span className="text-[var(--ink-secondary)]">
                    {(quickQuote.avgPrice * 100).toFixed(1)}¢ ·{" "}
                    {isLiveOnchainChannel ? "Solana pm-AMM" : "Free call or Arena"}
                  </span>
                </div>
              </div>

              {visibleQuickFeedback && (
                <div
                  className={`rounded-xl border px-3 py-2.5 text-[13px] space-y-2 ${
                    visibleQuickFeedback.tone === "error"
                      ? "bg-[var(--no-muted)] border-[var(--no-border)] text-[var(--no-text)]"
                      : "bg-[#090b0f] border-[var(--yes-border)] text-[var(--ink-primary)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      {visibleQuickFeedback.tone !== "error" && (
                        <CheckCircle2
                          className="w-4 h-4 text-[var(--yes-text)] shrink-0"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      )}
                      <span className="truncate font-mono-num">
                        {visibleQuickFeedback.message}
                      </span>
                    </span>
                    {visibleQuickFeedback.txUrl && (
                      <a
                        href={visibleQuickFeedback.txUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--yes-text)] hover:underline shrink-0"
                      >
                        <span>Solscan</span>
                        <ExternalLink className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                      </a>
                    )}
                  </div>
                  {visibleQuickFeedback.tone !== "error" && (
                    <div className="flex items-center justify-between gap-2">
                      <ShareSlipButton
                        marketId={activeMarket.id}
                        question={activeMarket.question}
                        side={visibleQuickFeedback.side}
                        entrySideProb={visibleQuickFeedback.entrySideProb ?? quickQuote.avgPrice}
                        stakeUsdc={visibleQuickFeedback.stakeUsdc}
                        payoutUsdc={visibleQuickFeedback.payoutUsdc}
                        isFreeCall={visibleQuickFeedback.isFreeCall}
                        currentStreak={streakStats.currentStreak}
                        compact
                        showDownload
                      />
                      {visibleQuickFeedback.isFreeCall && (
                        <button
                          type="button"
                          onClick={() =>
                            authenticated
                              ? onOpenArena(activeMarket.id, quickSide, quickStake)
                              : login()
                          }
                          className="text-[13px] font-medium text-[var(--yes-text)] hover:underline shrink-0"
                        >
                          Back with USDC →
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <button
                type="button"
                disabled={quickSubmitting}
                onClick={() => void handleQuickExecute()}
                className={`btn-crisp w-full h-11 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/50 ${
                  quickSide === "YES"
                    ? "bg-[var(--yes)] hover:bg-[var(--yes-hover)] text-[#090b0f]"
                    : "bg-[var(--no)] hover:bg-[var(--no-hover)] text-[#ffffff]"
                }`}
              >
                {quickSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 motion-safe:animate-spin" aria-hidden="true" />
                    <span>Confirming on Solana…</span>
                  </>
                ) : isLiveOnchainChannel ? (
                  <span>
                    Buy {quickSide === "YES" ? "Yes" : "No"} · ${quickStake} → Win{" "}
                    {formatCompactUsd(quickPayoff.payoutUsdc)}
                  </span>
                ) : (
                  <>
                    <Zap className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                    <span>
                      Call {quickSide === "YES" ? "Yes" : "No"} ·{" "}
                      {quickSide === "YES" ? yesMult : noMult} (Free)
                    </span>
                  </>
                )}
              </button>

              {!isLiveOnchainChannel && (
                <button
                  type="button"
                  onClick={() => onOpenArena(activeMarket.id, quickSide, quickStake)}
                  className="btn-crisp w-full h-9 rounded-full bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-[13px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center justify-center gap-1.5 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                >
                  <span>
                    {activeMarket.isOnchain
                      ? `Trade $${quickStake} on Solana`
                      : `Open full arena · $${quickStake}`}
                  </span>
                  <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        )}
      </aside>
    </section>
  );
}

function MicroMarketsStrip({
  markets,
  freeCalls,
  liveSpotPrices,
  onOpenArena,
}: {
  markets: KindredMarket[];
  freeCalls: FreePredictionCall[];
  liveSpotPrices: LiveSpotPriceMap;
  onOpenArena: (id: string, side?: "YES" | "NO", stakeUsdc?: number) => void;
}) {
  return (
    <section
      aria-label="Micro-markets 5m to 15m"
      className="border-t border-[var(--border-hairline)] pt-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h2 className="font-display text-base font-semibold text-[var(--ink-primary)] text-balance">
            Micro-markets
          </h2>
          <Op1BoxTag tone="emerald" dot>
            5m–15m Tape
          </Op1BoxTag>
          <span className="text-[13px] text-[var(--ink-muted)] font-mono-num">
            Rolling · Same-feed settlement
          </span>
        </div>
        <span className="text-[13px] text-[var(--ink-muted)] font-mono-num">
          Min 300s <span className="whitespace-nowrap">pm-AMM</span> compliant
        </span>
      </div>

      <div
        className={`grid gap-4 ${
          markets.length === 1
            ? "grid-cols-1"
            : markets.length === 2
              ? "grid-cols-1 sm:grid-cols-2"
              : markets.length === 3
                ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
                : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"
        }`}
      >
        {markets.map((m) => {
          const prob = safeProb(m.yesProb, 0.5);
          const pct = Math.round(prob * 100);
          const yesMult = formatPayoutMultiplier(prob);
          const noMult = formatPayoutMultiplier(1 - prob);
          const tokenFeed = m.liveFeed.kind === "tokens" ? m.liveFeed : null;
          const windowTag = m.isOnchain
            ? "On-chain micro"
            : m.categoryLabel || "5m micro";
          const microVol = formatHonestVolume(m);
          const isClosingSoon = m.remainingSec > 0 && m.remainingSec <= 60;
          const elapsedFrac = Math.min(
            1,
            Math.max(
              0.04,
              1 - safeNumber(m.remainingSec, 0) / Math.max(1, safeNumber(m.totalDurationSec, 300))
            )
          );
          const activeCall = freeCalls.find(
            (c) => c.marketId === m.id && c.status === "open"
          );

          return (
            <article
              key={m.id}
              className={`bg-[var(--bg-surface)] rounded-2xl border p-4 flex flex-col justify-between gap-3.5 transition-colors duration-150 ${
                isClosingSoon
                  ? "border-[var(--no-border)] hover:border-[var(--no)]"
                  : "border-[var(--border-hairline)] hover:border-[var(--border-strong)]"
              }`}
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <MarketAvatar market={m} size="sm" />
                    <h3 className="text-sm font-semibold text-[var(--ink-primary)] leading-snug min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenArena(m.id)}
                        className="text-left w-full truncate hover:text-[var(--yes-text)] transition-colors duration-150 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                      >
                        {tokenFeed ? (
                          <span translate="no">
                            {tokenFeed.assetA.symbol} vs {tokenFeed.assetB.symbol}
                          </span>
                        ) : (
                          getShortMarketTitle(m)
                        )}
                      </button>
                    </h3>
                  </div>
                  <Op1TapeReelClock
                    compact
                    countdown={formatCountdown(m.remainingSec)}
                    urgent={isClosingSoon}
                    progress01={elapsedFrac}
                    className="shrink-0"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-[13px] font-mono-num text-[var(--ink-muted)]">
                  <span className="truncate inline-flex items-center gap-1.5">
                    <span>{windowTag}</span>
                    {activeCall && (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[12px] leading-none font-medium ${
                          activeCall.side === "YES"
                            ? "bg-[var(--yes-muted)] text-[var(--yes-text)]"
                            : "bg-[var(--no-muted)] text-[var(--no-text)]"
                        }`}
                      >
                        Called {activeCall.side === "YES" ? "Yes" : "No"}
                      </span>
                    )}
                  </span>
                  <span
                    title={microVol.tooltip}
                    className={`shrink-0 whitespace-nowrap ${
                      microVol.isMuted
                        ? "text-[var(--ink-muted)]"
                        : "text-[var(--ink-secondary)] font-medium"
                    }`}
                  >
                    {microVol.value}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] text-[var(--ink-secondary)] truncate font-mono-num min-w-0">
                    {tokenFeed ? (
                      (() => {
                        const symA = tokenFeed.assetA.symbol.toUpperCase() as LiveAssetSymbol;
                        const liveA = liveSpotPrices[symA];
                        const flashA =
                          liveA?.direction === "up"
                            ? "tick-flash-up"
                            : liveA?.direction === "down"
                              ? "tick-flash-down"
                              : "";
                        return (
                          <span className="inline-flex items-center gap-1.5">
                            <span translate="no">{tokenFeed.assetA.symbol}</span>
                            {liveA ? (
                              <span
                                key={`micro-${m.id}-${liveA.tickSeq}`}
                                className={`font-semibold text-[var(--ink-primary)] ${flashA}`}
                              >
                                {formatLiveSpotPrice(symA, liveA.price)}
                              </span>
                            ) : (
                              <span>
                                {tokenFeed.assetA.changePct >= 0 ? "+" : ""}
                                {tokenFeed.assetA.changePct.toFixed(1)}%
                              </span>
                            )}
                            <span className="text-[var(--ink-muted)]">vs</span>
                            <span translate="no">{tokenFeed.assetB.symbol}</span>
                          </span>
                        );
                      })()
                    ) : (
                      getLiveContextLine(m)
                    )}
                  </p>
                  {tokenFeed && (
                    <LiveMiniSparkline
                      tick={
                        liveSpotPrices[
                          tokenFeed.assetA.symbol.toUpperCase() as LiveAssetSymbol
                        ]
                      }
                      width={52}
                      height={18}
                    />
                  )}
                </div>
              </div>

              <div className="space-y-2.5">
                <Op1LedMeter
                  level={prob}
                  segments={16}
                  tone={isClosingSoon ? "coral" : "emerald"}
                  orientation="horizontal"
                  ariaLabel={`Yes probability ${pct} percent`}
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenArena(m.id, "YES")}
                    className="btn-crisp h-9 rounded-full bg-[var(--yes-muted)] hover:bg-[#22c55e]/25 border border-[var(--yes-border)] text-[var(--yes-text)] px-3 text-[13px] font-medium inline-flex items-center justify-between gap-1 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
                  >
                    <span>Yes {pct}%</span>
                    <span className="font-mono-num">{yesMult}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenArena(m.id, "NO")}
                    className="btn-crisp h-9 rounded-full bg-[var(--no-muted)] hover:bg-[#f43f5e]/24 border border-[var(--no-border)] text-[var(--no-text)] px-3 text-[13px] font-medium inline-flex items-center justify-between gap-1 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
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

/* ===================== MULTI-OPTION EVENT CARD (GALLERY WHITE) ===================== */
function MultiOptionEventCard({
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
      {/* Asset Avatar + Title + Quiet Metadata */}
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

      {/* Multi-Option Rows (No Nested Interactive Controls) */}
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

      {/* Unified Footer */}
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
}

/* ===================== GALLERY WHITE SINGLE MARKET CARD ===================== */
function MarketCard({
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
      {/* 1. Asset/Team Avatar + Title + Quiet Metadata */}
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

        {/* 2. Architectural OP-1 Percentage Readout + Volume */}
        <div className="flex items-baseline justify-between gap-2 min-w-0">
          <div className="op1-numeral font-light text-3xl text-[#f4f7fa]">
            {yesPctWhole}
            <span className="text-sm font-light text-[#4ade80] ml-0.5">
              %
            </span>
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

      {/* 3. Sleek Proportional Bar + Emerald/Rose Binary Pills + Unified Footer */}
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
}
