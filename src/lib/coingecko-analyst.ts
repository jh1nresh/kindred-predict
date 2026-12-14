import { calibrateFromVolatility } from "@/lib/pm-amm";

export type CoinGeckoApiMode = "pro" | "demo" | "public";
export type LongTailVerdict = "allow" | "caution" | "avoid";
export type SmartMoneyBias =
  | "accumulating"
  | "balanced"
  | "distributing"
  | "unknown";

export interface CoinGeckoApiConfig {
  onchainBaseUrl: string;
  headers: Record<string, string>;
  mode: CoinGeckoApiMode;
}

export interface LongTailRiskInput {
  gtScore: number | null;
  mintAuthority: "yes" | "no" | "unknown";
  freezeAuthority: "yes" | "no" | "unknown";
  top10HolderPct: number | null;
  holdersCount: number | null;
  reserveUsd: number;
  volume24hUsd: number;
  annualizedVolPct: number;
  change24hPct: number;
  smartMoneyBuyUsd: number | null;
  smartMoneySellUsd: number | null;
  smartMoneyRealizedPnlUsd: number | null;
}

export interface LongTailRiskAssessment {
  verdict: LongTailVerdict;
  riskScore: number; // 0..100 (higher = safer)
  maxKlpCapBps: number; // 0..2500 (strictly bounded by on-chain Anchor 25% cap)
  recommendedFeeBps: number;
  smartMoneyBias: SmartMoneyBias;
  volToLiqRatio: number;
  reasons: string[];
}

export interface LongTailScreenerAsset {
  mint: string;
  poolAddress: string;
  symbol: string;
  name: string;
  logoUrl?: string;
  dexName: string;
  sourceBucket: "ecosystem" | "trending";
  priceUsd: number;
  change5mPct: number;
  change1hPct: number;
  change24hPct: number;
  volume24hUsd: number;
  reserveUsd: number;
  annualizedVolPct: number;
  ohlcvSampleCount: number;
  gtScore: number | null;
  holdersCount: number | null;
  top10HolderPct: number | null;
  mintAuthority: "yes" | "no" | "unknown";
  freezeAuthority: "yes" | "no" | "unknown";
  smartMoneyTopPnlUsd: number | null;
  smartMoneyBuyCount: number | null;
  smartMoneySellCount: number | null;
  assessment: LongTailRiskAssessment;
  geckoTerminalUrl: string;
}

export interface CoinGeckoLongTailPayload {
  ok: boolean;
  mode: CoinGeckoApiMode | "fallback";
  updatedAt: string;
  endpointsUsed: string[];
  summary: {
    screenedCount: number;
    allowCount: number;
    cautionCount: number;
    avoidCount: number;
    spoofedFilteredCount: number;
    avgRealizedVolPct: number;
  };
  assets: LongTailScreenerAsset[];
}

export interface CoinGeckoWalletHolding {
  mint: string;
  symbol: string;
  name: string;
  tokenType: string;
  balance: number;
  priceUsd: number;
  valueUsd: number;
  change24hPct: number | null;
  reserveUsd: number | null;
  logoUrl?: string;
}

export interface CoinGeckoWalletPayload {
  ok: boolean;
  mode: CoinGeckoApiMode | "unavailable";
  address: string;
  updatedAt: string;
  totalValueUsd: number;
  holdingsCount: number;
  totalRealizedPnlUsd: number | null;
  totalUnrealizedPnlUsd: number | null;
  holdings: CoinGeckoWalletHolding[];
  endpointsUsed: string[];
  error?: string;
}

/** Hard on-chain ceiling matching Anchor `kLP` Vault `MAX_PM_AMM_ALLOCATION_BPS = 2500` (25%). */
export const KLP_HARD_MAX_CAP_BPS = 2500;

const SOLANA_BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_PLAUSIBLE_RESERVE_USD = 2_000_000_000;
const MIN_PLAUSIBLE_RESERVE_USD = 25_000;
const MIN_PLAUSIBLE_VOLUME_24H_USD = 15_000;
const MAX_PLAUSIBLE_VOL_TO_LIQ = 400;

const MAJOR_OR_STABLE_SYMBOLS = new Set([
  "SOL",
  "WSOL",
  "USDC",
  "USDT",
  "PYUSD",
  "USDS",
  "USD1",
  "DAI",
  "BTC",
  "WBTC",
  "CBBTC",
  "ETH",
  "WETH",
]);

interface CuratedLongTailSpec {
  symbol: string;
  name: string;
  mint: string;
  poolAddress: string;
  logoUrl: string;
}

const CURATED_SOLANA_LONG_TAIL: CuratedLongTailSpec[] = [
  {
    symbol: "JUP",
    name: "Jupiter",
    mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    poolAddress: "C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg",
    logoUrl:
      "https://coin-images.coingecko.com/coins/images/34188/large/jup.png?1704266489",
  },
  {
    symbol: "RAY",
    name: "Raydium",
    mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
    poolAddress: "6UmmUiYoBjSrhakAobJw8BvkmJtDVxaeBtbt7rxWo1mg",
    logoUrl:
      "https://coin-images.coingecko.com/coins/images/13928/large/PSigc4ie_400x400.jpg?1696513668",
  },
  {
    symbol: "WIF",
    name: "dogwifhat",
    mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    poolAddress: "EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx",
    logoUrl:
      "https://coin-images.coingecko.com/coins/images/33566/large/dogwifhat.jpg?1702499428",
  },
  {
    symbol: "BONK",
    name: "Bonk",
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    poolAddress: "5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9",
    logoUrl:
      "https://coin-images.coingecko.com/coins/images/28600/large/bonk.jpg?1696527587",
  },
  {
    symbol: "PYTH",
    name: "Pyth Network",
    mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3",
    poolAddress: "9n3dSLrERZQp95dHXywft7xV8D8xnGFLaUHtEhQVaXaC",
    logoUrl:
      "https://coin-images.coingecko.com/coins/images/31924/large/pyth.png?1701245725",
  },
  {
    symbol: "JitoSOL",
    name: "Jito Staked SOL",
    mint: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn",
    poolAddress: "Hp53XEtt4S8SvPCXarsLSdGfZBuUr5mMmZmX2DRNXQKp",
    logoUrl:
      "https://coin-images.coingecko.com/coins/images/28046/large/JitoSOL-200.png?1696527060",
  },
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function roundTo(v: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(v * factor) / factor;
}

function toFinite(v: unknown, fallback = 0): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : fallback;
  if (typeof v === "string") {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function toNullableFinite(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number.parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}

function parseAuthorityFlag(v: unknown): "yes" | "no" | "unknown" {
  if (v === "yes" || v === true) return "yes";
  if (v === "no" || v === false) return "no";
  return "unknown";
}

function formatDexVenueName(dexId?: string): string {
  const id = (dexId ?? "").toLowerCase();
  if (id.includes("orca")) return "Orca";
  if (id.includes("meteora")) return "Meteora";
  if (id.includes("raydium")) return "Raydium";
  if (id.includes("pump")) return "PumpSwap";
  if (id.includes("phoenix")) return "Phoenix";
  if (id.includes("lifinity")) return "Lifinity";
  return "Solana DEX";
}

/**
 * Resolve CoinGecko API v3 & Onchain base URL + auth header.
 * CoinGecko Pro/Analyst keys (including hackathon Analyst keys) begin with "CG-"
 * and authenticate via `https://pro-api.coingecko.com/api/v3` + `x-cg-pro-api-key`.
 * Set `COINGECKO_API_TIER=demo` explicitly only for free public Demo keys.
 */
export function resolveCoinGeckoApiConfig(
  env: Record<string, string | undefined> = process.env
): CoinGeckoApiConfig {
  const apiKey = env.COINGECKO_API_KEY?.trim();
  const tier = env.COINGECKO_API_TIER?.trim().toLowerCase();

  if (apiKey) {
    if (tier === "demo") {
      return {
        onchainBaseUrl: "https://api.coingecko.com/api/v3/onchain",
        headers: { "x-cg-demo-api-key": apiKey },
        mode: "demo",
      };
    }
    return {
      onchainBaseUrl: "https://pro-api.coingecko.com/api/v3/onchain",
      headers: { "x-cg-pro-api-key": apiKey },
      mode: "pro",
    };
  }

  return {
    onchainBaseUrl: "https://api.geckoterminal.com/api/v2",
    headers: {},
    mode: "public",
  };
}

export function isValidSolanaAddress(address: string): boolean {
  return typeof address === "string" && SOLANA_BASE58_RE.test(address.trim());
}

/**
 * Reject spoofed reserves (e.g. $726B fake pools), dust liquidity, and extreme wash-trade pairs.
 */
export function isPlausibleSolanaPool(input: {
  priceUsd: number;
  reserveUsd: number;
  volume24hUsd: number;
}): boolean {
  const { priceUsd, reserveUsd, volume24hUsd } = input;
  if (
    !Number.isFinite(priceUsd) ||
    !Number.isFinite(reserveUsd) ||
    !Number.isFinite(volume24hUsd)
  ) {
    return false;
  }
  if (priceUsd <= 0) return false;
  if (
    reserveUsd < MIN_PLAUSIBLE_RESERVE_USD ||
    reserveUsd > MAX_PLAUSIBLE_RESERVE_USD
  ) {
    return false;
  }
  if (volume24hUsd < MIN_PLAUSIBLE_VOLUME_24H_USD) return false;
  if (volume24hUsd / reserveUsd > MAX_PLAUSIBLE_VOL_TO_LIQ) return false;
  return true;
}

export function computeAnnualizedVolFromOhlcv(
  ohlcvList?: [number, number, number, number, number, number][]
): { annualizedVolPct: number; sampleCount: number } | null {
  if (!Array.isArray(ohlcvList) || ohlcvList.length < 3) return null;
  const chronological = [...ohlcvList]
    .filter(
      (c) =>
        Array.isArray(c) &&
        c.length >= 5 &&
        Number.isFinite(c[0]) &&
        Number.isFinite(c[4]) &&
        c[4] > 0
    )
    .sort((a, b) => a[0] - b[0]);

  if (chronological.length < 3) return null;

  const logReturns: number[] = [];
  for (let i = 1; i < chronological.length; i += 1) {
    const prev = chronological[i - 1][4];
    const curr = chronological[i][4];
    if (prev > 0 && curr > 0) {
      logReturns.push(Math.log(curr / prev));
    }
  }
  if (logReturns.length < 2) return null;

  const mean = logReturns.reduce((acc, v) => acc + v, 0) / logReturns.length;
  const variance =
    logReturns.reduce((acc, v) => acc + (v - mean) ** 2, 0) /
    Math.max(1, logReturns.length - 1);
  const std5m = Math.max(0.003, Math.sqrt(variance));
  // 5-minute intervals per year: 365 * 24 * 12 = 105,120
  const annualizedVolPct = clamp(Math.round(std5m * Math.sqrt(105120) * 100), 18, 280);
  return { annualizedVolPct, sampleCount: chronological.length };
}

/**
 * Deterministic Track 4 Long-Tail Risk Engine.
 * Maps CoinGecko Onchain security, holder concentration, smart-money flow, and realized OHLCV
 * volatility to an Allow/Caution/Avoid verdict, pm-AMM swap fee floor, and kLP max allocation cap.
 */
export function evaluateLongTailRisk(
  input: LongTailRiskInput
): LongTailRiskAssessment {
  const reasons: string[] = [];
  const rawReserve =
    Number.isFinite(input.reserveUsd) && input.reserveUsd > 0 ? input.reserveUsd : 0;
  const safeReserve = Math.max(1, rawReserve);
  const safeVol24h =
    Number.isFinite(input.volume24hUsd) && input.volume24hUsd > 0
      ? input.volume24hUsd
      : 0;
  const volToLiqRatio = roundTo(safeVol24h / safeReserve, 2);
  const safeSigma = clamp(
    Number.isFinite(input.annualizedVolPct) ? input.annualizedVolPct : 95,
    15,
    300
  );
  const safeGtScore =
    input.gtScore !== null && Number.isFinite(input.gtScore)
      ? clamp(input.gtScore, 0, 100)
      : null;
  const safeTop10 =
    input.top10HolderPct !== null && Number.isFinite(input.top10HolderPct)
      ? clamp(input.top10HolderPct, 0, 100)
      : null;
  const safeHolders =
    input.holdersCount !== null && Number.isFinite(input.holdersCount)
      ? Math.max(0, input.holdersCount)
      : 0;
  const safeChange24h = Number.isFinite(input.change24hPct)
    ? input.change24hPct
    : null;
  const safeBuyUsd =
    input.smartMoneyBuyUsd !== null && Number.isFinite(input.smartMoneyBuyUsd)
      ? Math.max(0, input.smartMoneyBuyUsd)
      : null;
  const safeSellUsd =
    input.smartMoneySellUsd !== null && Number.isFinite(input.smartMoneySellUsd)
      ? Math.max(0, input.smartMoneySellUsd)
      : null;

  // Smart money flow from CoinGecko /top_traders
  let smartMoneyBias: SmartMoneyBias = "unknown";
  if (safeBuyUsd !== null && safeSellUsd !== null && safeBuyUsd + safeSellUsd > 0) {
    const buyShare = safeBuyUsd / (safeBuyUsd + safeSellUsd);
    if (buyShare >= 0.56) {
      smartMoneyBias = "accumulating";
    } else if (buyShare <= 0.44) {
      smartMoneyBias = "distributing";
    } else {
      smartMoneyBias = "balanced";
    }
  }

  let score = 100;
  let hardAvoid = false;
  let forceCaution = false;

  if (input.mintAuthority === "yes") {
    hardAvoid = true;
    score -= 45;
    reasons.push("Active mint authority can inflate supply");
  }
  if (input.freezeAuthority === "yes") {
    hardAvoid = true;
    score -= 40;
    reasons.push("Active freeze authority can lock LP accounts");
  }

  if (safeGtScore !== null) {
    if (safeGtScore < 45) {
      hardAvoid = true;
      score -= 35;
      reasons.push(`Low GT security score (${safeGtScore.toFixed(1)}/100)`);
    } else if (safeGtScore < 72) {
      forceCaution = true;
      score -= 18;
      reasons.push(`Moderate GT score (${safeGtScore.toFixed(1)}/100)`);
    } else {
      reasons.push(`GT score ${safeGtScore.toFixed(1)}/100 · authorities clean`);
    }
  } else {
    forceCaution = true;
    score -= 10;
    reasons.push("GT score unavailable — capped at Caution");
  }

  if (rawReserve < 100_000) {
    hardAvoid = true;
    score -= 30;
    reasons.push(`Thin pool depth ($${Math.round(rawReserve).toLocaleString("en-US")})`);
  } else if (rawReserve < 350_000) {
    forceCaution = true;
    score -= 14;
    reasons.push("Sub-$350K DEX liquidity — size-capped");
  }

  const isInstitutionalSpl =
    safeGtScore !== null &&
    safeGtScore >= 85 &&
    rawReserve >= 1_000_000 &&
    safeHolders >= 50_000;

  if (safeTop10 !== null) {
    if (safeTop10 > (isInstitutionalSpl ? 92 : 85)) {
      hardAvoid = true;
      score -= 28;
      reasons.push(`Extreme top-10 concentration (${safeTop10.toFixed(1)}%)`);
    } else if (safeTop10 > (isInstitutionalSpl ? 85 : 60)) {
      forceCaution = true;
      score -= 12;
      reasons.push(`Elevated top-10 holders (${safeTop10.toFixed(1)}%)`);
    }
  }

  if (safeChange24h === null) {
    forceCaution = true;
    score -= 10;
    reasons.push("24h return unavailable — capped at Caution");
  } else if (Math.abs(safeChange24h) > 400 || volToLiqRatio > 120) {
    hardAvoid = true;
    score -= 35;
    reasons.push(
      `Wash/blow-off anomaly (${volToLiqRatio.toFixed(1)}× vol/liq, ${roundTo(safeChange24h, 0)}% 24h)`
    );
  } else if (volToLiqRatio > 25) {
    forceCaution = true;
    score -= 12;
    reasons.push(`High turnover vs depth (${volToLiqRatio.toFixed(1)}× vol/liq)`);
  }

  if (safeSigma > 140) {
    forceCaution = true;
    score -= 14;
    reasons.push(`High 5m realized σ (${Math.round(safeSigma)}%)`);
  } else if (safeSigma > 95) {
    score -= 6;
  }

  if (smartMoneyBias === "distributing") {
    score -= 6;
    reasons.push("Top traders net selling");
  } else if (smartMoneyBias === "accumulating") {
    score += 3;
    reasons.push("Top traders net accumulating");
  }

  const riskScore = clamp(Math.round(score), 0, 100);
  const verdict: LongTailVerdict = hardAvoid
    ? "avoid"
    : forceCaution || riskScore < 72
      ? "caution"
      : "allow";

  // Calibrate pm-AMM fee from real realized volatility + risk tier surcharge
  const baseCal = calibrateFromVolatility(safeSigma, 15);
  const surchargeBps = verdict === "avoid" ? 150 : verdict === "caution" ? 45 : 0;
  const recommendedFeeBps = clamp(baseCal.recommendedFeeBps + surchargeBps, 60, 450);

  // Calibrate kLP max pool allocation cap strictly bounded by Anchor 25% (2500 bps) invariant
  let maxKlpCapBps = 0;
  if (verdict === "allow") {
    const volScale = safeSigma <= 70 ? 1 : safeSigma <= 105 ? 0.85 : 0.7;
    const liqScale = rawReserve >= 1_500_000 ? 1 : 0.8;
    maxKlpCapBps = clamp(
      Math.round(KLP_HARD_MAX_CAP_BPS * volScale * liqScale),
      1000,
      KLP_HARD_MAX_CAP_BPS
    );
  } else if (verdict === "caution") {
    const scoreScale = clamp((riskScore - 35) / 65, 0.35, 0.75);
    maxKlpCapBps = clamp(Math.round(1600 * scoreScale), 500, 1500);
  } else {
    maxKlpCapBps = 0;
  }

  return {
    verdict,
    riskScore,
    maxKlpCapBps,
    recommendedFeeBps,
    smartMoneyBias,
    volToLiqRatio,
    reasons: reasons.slice(0, 3),
  };
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 7000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", ...headers },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

interface RawGeckoPool {
  id?: string;
  attributes?: {
    address?: string;
    name?: string;
    base_token_price_usd?: string;
    reserve_in_usd?: string;
    volume_usd?: { h24?: string };
    price_change_percentage?: { m5?: string; h1?: string; h24?: string };
  };
  relationships?: {
    base_token?: { data?: { id?: string } };
    dex?: { data?: { id?: string } };
  };
}

interface RawGeckoIncludedToken {
  id: string;
  type?: string;
  attributes?: {
    address?: string;
    name?: string;
    symbol?: string;
    image_url?: string;
  };
}

interface RawGeckoPoolsResponse {
  data?: RawGeckoPool[];
  included?: RawGeckoIncludedToken[];
}

interface RawTokenInfoResponse {
  data?: {
    attributes?: {
      gt_score?: number | null;
      mint_authority?: string | boolean | null;
      freeze_authority?: string | boolean | null;
      image_url?: string | null;
      holders?: {
        count?: number | null;
        distribution_percentage?: {
          top_10?: string | number | null;
        };
      };
    };
  };
}

interface RawTopTradersResponse {
  data?: {
    attributes?: {
      traders?: {
        realized_pnl_usd?: string | number | null;
        total_buy_count?: number | null;
        total_sell_count?: number | null;
        total_buy_usd?: string | number | null;
        total_sell_usd?: string | number | null;
      }[];
    };
  };
}

interface RawOhlcvResponse {
  data?: {
    attributes?: {
      ohlcv_list?: [number, number, number, number, number, number][];
    };
  };
}

interface RawWalletBalancesResponse {
  data?: {
    attributes?: {
      total_value_usd?: string | number;
      total_holdings?: number;
      balances?: {
        network?: string;
        address?: string;
        token_type?: string;
        name?: string;
        symbol?: string;
        balance?: string | number;
        price_usd?: string | number;
        value_usd?: string | number;
        h24_price_change_percentage?: string | number | null;
        total_reserve_in_usd?: string | number | null;
        image_url?: string | null;
      }[];
    };
  };
}

interface RawWalletPnlResponse {
  data?: {
    attributes?: {
      total_realized_pnl_usd?: string | number | null;
      total_unrealized_pnl_usd?: string | number | null;
    };
  };
}

const LONGTAIL_CACHE_TTL_MS = 30_000;
const STALE_ON_ERROR_TTL_MS = 5 * 60_000;
let longTailCache: {
  expiresAt: number;
  cachedAt: number;
  payload: CoinGeckoLongTailPayload;
} | null = null;
let inFlightLongTail: Promise<CoinGeckoLongTailPayload> | null = null;

const WALLET_CACHE_TTL_MS = 20_000;
export const MAX_WALLET_CACHE_ENTRIES = 128;
const walletCache = new Map<
  string,
  { expiresAt: number; payload: CoinGeckoWalletPayload }
>();
const inFlightWallet = new Map<string, Promise<CoinGeckoWalletPayload>>();

export function resetCoinGeckoAnalystCache(): void {
  longTailCache = null;
  inFlightLongTail = null;
  walletCache.clear();
  inFlightWallet.clear();
}

export function getWalletCacheSize(): number {
  return walletCache.size;
}

function setBoundedWalletCache(
  address: string,
  entry: { expiresAt: number; payload: CoinGeckoWalletPayload }
): void {
  if (walletCache.has(address)) {
    walletCache.delete(address);
  } else if (walletCache.size >= MAX_WALLET_CACHE_ENTRIES) {
    const oldestKey = walletCache.keys().next().value;
    if (oldestKey !== undefined) {
      walletCache.delete(oldestKey);
    }
  }
  walletCache.set(address, entry);
}

export async function fetchCoinGeckoLongTailScreener(): Promise<CoinGeckoLongTailPayload> {
  const now = Date.now();
  if (longTailCache && longTailCache.expiresAt > now) {
    return longTailCache.payload;
  }
  if (inFlightLongTail) {
    return inFlightLongTail;
  }

  const run = runFetchCoinGeckoLongTailScreener(now);
  inFlightLongTail = run;
  try {
    return await run;
  } finally {
    if (inFlightLongTail === run) {
      inFlightLongTail = null;
    }
  }
}

async function runFetchCoinGeckoLongTailScreener(
  now: number
): Promise<CoinGeckoLongTailPayload> {

  let cfg = resolveCoinGeckoApiConfig();
  const curatedPoolAddrs = CURATED_SOLANA_LONG_TAIL.map((t) => t.poolAddress).join(
    ","
  );
  const endpointsUsed = [
    "/onchain/networks/solana/pools/multi/{addresses}",
    "/onchain/networks/solana/trending_pools",
    "/onchain/networks/solana/pools/{pool}/ohlcv/minute",
  ];
  if (cfg.mode === "pro") {
    endpointsUsed.push(
      "/onchain/pools/megafilter",
      "/onchain/networks/solana/tokens/{mint}/info",
      "/onchain/networks/solana/tokens/{mint}/top_traders"
    );
  } else {
    endpointsUsed.push("/onchain/networks/solana/tokens/{mint}/info");
  }

  let multiRes: RawGeckoPoolsResponse | null = null;
  let megafilterRes: RawGeckoPoolsResponse | null = null;
  let trendingRes: RawGeckoPoolsResponse | null = null;

  const fetchPoolBatches = async (activeCfg: CoinGeckoApiConfig) => {
    const [m, mf, tr] = await Promise.allSettled([
      fetchJsonWithTimeout<RawGeckoPoolsResponse>(
        `${activeCfg.onchainBaseUrl}/networks/solana/pools/multi/${curatedPoolAddrs}?include=base_token`,
        activeCfg.headers
      ),
      activeCfg.mode === "pro"
        ? fetchJsonWithTimeout<RawGeckoPoolsResponse>(
            `${activeCfg.onchainBaseUrl}/pools/megafilter?networks=solana&checks=good_gt_score&sort=h24_volume_usd_desc&reserve_in_usd_min=150000&h24_volume_usd_min=150000&include=base_token&page=1`,
            activeCfg.headers
          )
        : Promise.resolve(null),
      fetchJsonWithTimeout<RawGeckoPoolsResponse>(
        `${activeCfg.onchainBaseUrl}/networks/solana/trending_pools?include=base_token&duration=24h`,
        activeCfg.headers
      ),
    ]);
    return {
      multi: m.status === "fulfilled" ? m.value : null,
      megafilter: mf.status === "fulfilled" ? mf.value : null,
      trending: tr.status === "fulfilled" ? tr.value : null,
    };
  };

  let batches = await fetchPoolBatches(cfg);
  if (!batches.multi && !batches.trending && cfg.mode !== "public") {
    cfg = {
      onchainBaseUrl: "https://api.geckoterminal.com/api/v2",
      headers: {},
      mode: "public",
    };
    batches = await fetchPoolBatches(cfg);
  }
  multiRes = batches.multi;
  megafilterRes = batches.megafilter;
  trendingRes = batches.trending;

  if (!multiRes && !trendingRes && !megafilterRes) {
    if (
      longTailCache &&
      now - longTailCache.cachedAt <= STALE_ON_ERROR_TTL_MS &&
      longTailCache.payload.ok
    ) {
      return longTailCache.payload;
    }
    return {
      ok: false,
      mode: "fallback",
      updatedAt: new Date().toISOString(),
      endpointsUsed,
      summary: {
        screenedCount: 0,
        allowCount: 0,
        cautionCount: 0,
        avoidCount: 0,
        spoofedFilteredCount: 0,
        avgRealizedVolPct: 0,
      },
      assets: [],
    };
  }

  interface CandidatePool {
    mint: string;
    poolAddress: string;
    symbol: string;
    name: string;
    logoUrl?: string;
    dexName: string;
    sourceBucket: "ecosystem" | "trending";
    priceUsd: number;
    change5mPct: number;
    change1hPct: number;
    change24hPct: number;
    volume24hUsd: number;
    reserveUsd: number;
  }

  const candidates: CandidatePool[] = [];
  const seenMints = new Set<string>();
  let spoofedFilteredCount = 0;

  // 1. Canonical Solana ecosystem long-tail tokens (JUP, RAY, WIF, BONK, PYTH, JitoSOL)
  const poolByAddr = new Map<string, RawGeckoPool>();
  for (const p of multiRes?.data ?? []) {
    if (p.attributes?.address) poolByAddr.set(p.attributes.address, p);
  }
  for (const spec of CURATED_SOLANA_LONG_TAIL) {
    const pool = poolByAddr.get(spec.poolAddress);
    const attrs = pool?.attributes;
    if (!pool || !attrs) continue;
    const priceUsd = toFinite(attrs.base_token_price_usd);
    const reserveUsd = toFinite(attrs.reserve_in_usd);
    const volume24hUsd = toFinite(attrs.volume_usd?.h24);
    if (!isPlausibleSolanaPool({ priceUsd, reserveUsd, volume24hUsd })) {
      spoofedFilteredCount += 1;
      continue;
    }
    seenMints.add(spec.mint);
    candidates.push({
      mint: spec.mint,
      poolAddress: spec.poolAddress,
      symbol: spec.symbol,
      name: spec.name,
      logoUrl: spec.logoUrl,
      dexName: formatDexVenueName(pool.relationships?.dex?.data?.id),
      sourceBucket: "ecosystem",
      priceUsd,
      change5mPct: roundTo(toFinite(attrs.price_change_percentage?.m5), 2),
      change1hPct: roundTo(toFinite(attrs.price_change_percentage?.h1), 2),
      change24hPct: roundTo(toFinite(attrs.price_change_percentage?.h24), 2),
      volume24hUsd,
      reserveUsd,
    });
  }

  // 2. Live Solana long-tail movers from CoinGecko megafilter + trending_pools (up to 4)
  const includedTokens = new Map<string, RawGeckoIncludedToken["attributes"]>();
  for (const item of [
    ...(megafilterRes?.included ?? []),
    ...(trendingRes?.included ?? []),
  ]) {
    if (item?.id && item.attributes) includedTokens.set(item.id, item.attributes);
  }

  const discoveryPools = [
    ...(megafilterRes?.data ?? []),
    ...(trendingRes?.data ?? []),
  ];
  let addedTrending = 0;
  for (const pool of discoveryPools) {
    if (addedTrending >= 4) break;
    const attrs = pool.attributes;
    const poolAddress = attrs?.address;
    const baseTokenId = pool.relationships?.base_token?.data?.id ?? "";
    const tokenAttrs = includedTokens.get(baseTokenId);
    const mint = tokenAttrs?.address ?? baseTokenId.replace(/^solana_/, "");
    const symbol = (tokenAttrs?.symbol ?? "").trim();
    const name = (tokenAttrs?.name ?? symbol).trim();

    if (!poolAddress || !isValidSolanaAddress(mint) || !symbol) continue;
    if (seenMints.has(mint)) continue;
    if (MAJOR_OR_STABLE_SYMBOLS.has(symbol.toUpperCase())) continue;
    if (!/^[A-Za-z0-9._-]{2,14}$/.test(symbol)) continue;

    const priceUsd = toFinite(attrs?.base_token_price_usd);
    const reserveUsd = toFinite(attrs?.reserve_in_usd);
    const volume24hUsd = toFinite(attrs?.volume_usd?.h24);
    if (!isPlausibleSolanaPool({ priceUsd, reserveUsd, volume24hUsd })) {
      spoofedFilteredCount += 1;
      continue;
    }

    seenMints.add(mint);
    addedTrending += 1;
    const rawLogo = tokenAttrs?.image_url;
    const safeLogo =
      typeof rawLogo === "string" &&
      rawLogo.startsWith("https://") &&
      !rawLogo.includes("missing.png")
        ? rawLogo
        : undefined;

    candidates.push({
      mint,
      poolAddress,
      symbol,
      name,
      ...(safeLogo ? { logoUrl: safeLogo } : {}),
      dexName: formatDexVenueName(pool.relationships?.dex?.data?.id),
      sourceBucket: "trending",
      priceUsd,
      change5mPct: roundTo(toFinite(attrs?.price_change_percentage?.m5), 2),
      change1hPct: roundTo(toFinite(attrs?.price_change_percentage?.h1), 2),
      change24hPct: roundTo(toFinite(attrs?.price_change_percentage?.h24), 2),
      volume24hUsd,
      reserveUsd,
    });
  }

  // 3. Enrich every candidate in parallel with Token Info + Top Traders + 5m OHLCV
  const enriched = await Promise.all(
    candidates.map(async (c): Promise<LongTailScreenerAsset> => {
      const [infoRes, tradersRes, ohlcvRes] = await Promise.allSettled([
        fetchJsonWithTimeout<RawTokenInfoResponse>(
          `${cfg.onchainBaseUrl}/networks/solana/tokens/${encodeURIComponent(c.mint)}/info`,
          cfg.headers,
          6000
        ),
        cfg.mode === "pro"
          ? fetchJsonWithTimeout<RawTopTradersResponse>(
              `${cfg.onchainBaseUrl}/networks/solana/tokens/${encodeURIComponent(c.mint)}/top_traders`,
              cfg.headers,
              6000
            )
          : Promise.resolve(null),
        fetchJsonWithTimeout<RawOhlcvResponse>(
          `${cfg.onchainBaseUrl}/networks/solana/pools/${encodeURIComponent(c.poolAddress)}/ohlcv/minute?aggregate=5&limit=24`,
          cfg.headers,
          6000
        ),
      ]);

      const infoAttrs =
        infoRes.status === "fulfilled" ? infoRes.value?.data?.attributes : undefined;
      const gtScore = toNullableFinite(infoAttrs?.gt_score);
      const holdersCount = toNullableFinite(infoAttrs?.holders?.count);
      const top10HolderPct = toNullableFinite(
        infoAttrs?.holders?.distribution_percentage?.top_10
      );
      const mintAuthority = parseAuthorityFlag(infoAttrs?.mint_authority);
      const freezeAuthority = parseAuthorityFlag(infoAttrs?.freeze_authority);

      const traders =
        tradersRes.status === "fulfilled"
          ? tradersRes.value?.data?.attributes?.traders ?? []
          : [];
      let smartMoneyBuyUsd: number | null = null;
      let smartMoneySellUsd: number | null = null;
      let smartMoneyRealizedPnlUsd: number | null = null;
      let smartMoneyBuyCount: number | null = null;
      let smartMoneySellCount: number | null = null;

      if (traders.length > 0) {
        let buyUsdSum = 0;
        let sellUsdSum = 0;
        let pnlSum = 0;
        let buyCnt = 0;
        let sellCnt = 0;
        for (const t of traders.slice(0, 10)) {
          buyUsdSum += Math.max(0, toFinite(t.total_buy_usd));
          sellUsdSum += Math.max(0, toFinite(t.total_sell_usd));
          pnlSum += toFinite(t.realized_pnl_usd);
          buyCnt += Math.max(0, toFinite(t.total_buy_count));
          sellCnt += Math.max(0, toFinite(t.total_sell_count));
        }
        smartMoneyBuyUsd = buyUsdSum;
        smartMoneySellUsd = sellUsdSum;
        smartMoneyRealizedPnlUsd = pnlSum;
        smartMoneyBuyCount = Math.round(buyCnt);
        smartMoneySellCount = Math.round(sellCnt);
      }

      const ohlcvMetrics =
        ohlcvRes.status === "fulfilled"
          ? computeAnnualizedVolFromOhlcv(ohlcvRes.value?.data?.attributes?.ohlcv_list)
          : null;
      const fallbackVol = clamp(
        Math.round(Math.max(Math.abs(c.change1hPct) * 5.2, Math.abs(c.change24hPct) * 1.1) + 42),
        35,
        240
      );
      const annualizedVolPct = ohlcvMetrics?.annualizedVolPct ?? fallbackVol;

      const assessment = evaluateLongTailRisk({
        gtScore,
        mintAuthority,
        freezeAuthority,
        top10HolderPct,
        holdersCount,
        reserveUsd: c.reserveUsd,
        volume24hUsd: c.volume24hUsd,
        annualizedVolPct,
        change24hPct: c.change24hPct,
        smartMoneyBuyUsd,
        smartMoneySellUsd,
        smartMoneyRealizedPnlUsd,
      });

      const resolvedLogo =
        c.logoUrl ??
        (typeof infoAttrs?.image_url === "string" &&
        infoAttrs.image_url.startsWith("https://") &&
        !infoAttrs.image_url.includes("missing.png")
          ? infoAttrs.image_url
          : undefined);

      return {
        ...c,
        ...(resolvedLogo ? { logoUrl: resolvedLogo } : {}),
        annualizedVolPct,
        ohlcvSampleCount: ohlcvMetrics?.sampleCount ?? 0,
        gtScore: gtScore !== null ? roundTo(gtScore, 1) : null,
        holdersCount: holdersCount !== null ? Math.round(holdersCount) : null,
        top10HolderPct: top10HolderPct !== null ? roundTo(top10HolderPct, 1) : null,
        mintAuthority,
        freezeAuthority,
        smartMoneyTopPnlUsd:
          smartMoneyRealizedPnlUsd !== null
            ? Math.round(smartMoneyRealizedPnlUsd)
            : null,
        smartMoneyBuyCount,
        smartMoneySellCount,
        assessment,
        geckoTerminalUrl: `https://www.geckoterminal.com/solana/pools/${encodeURIComponent(c.poolAddress)}`,
      };
    })
  );

  // Order cleanly: Allow first, then Caution, then Avoid; within verdict sort by liquidity desc
  const rankOrder: Record<LongTailVerdict, number> = {
    allow: 0,
    caution: 1,
    avoid: 2,
  };
  enriched.sort((a, b) => {
    const rDiff = rankOrder[a.assessment.verdict] - rankOrder[b.assessment.verdict];
    if (rDiff !== 0) return rDiff;
    return b.reserveUsd - a.reserveUsd;
  });

  const allowCount = enriched.filter((a) => a.assessment.verdict === "allow").length;
  const cautionCount = enriched.filter((a) => a.assessment.verdict === "caution").length;
  const avoidCount = enriched.filter((a) => a.assessment.verdict === "avoid").length;
  const avgRealizedVolPct =
    enriched.length > 0
      ? Math.round(
          enriched.reduce((acc, a) => acc + a.annualizedVolPct, 0) / enriched.length
        )
      : 0;

  const payload: CoinGeckoLongTailPayload = {
    ok: enriched.length > 0,
    mode: cfg.mode,
    updatedAt: new Date().toISOString(),
    endpointsUsed,
    summary: {
      screenedCount: enriched.length,
      allowCount,
      cautionCount,
      avoidCount,
      spoofedFilteredCount,
      avgRealizedVolPct,
    },
    assets: enriched,
  };

  // Never poison cache with an empty/degraded snapshot
  if (payload.ok && payload.assets.length > 0) {
    longTailCache = {
      expiresAt: Date.now() + LONGTAIL_CACHE_TTL_MS,
      cachedAt: Date.now(),
      payload,
    };
  } else if (
    longTailCache &&
    now - longTailCache.cachedAt <= STALE_ON_ERROR_TTL_MS &&
    longTailCache.payload.ok
  ) {
    return longTailCache.payload;
  }
  return payload;
}

export async function fetchCoinGeckoWalletPortfolio(
  rawAddress: string
): Promise<CoinGeckoWalletPayload> {
  const address = rawAddress.trim();
  const endpointsUsed = [
    "/onchain/wallets/{address}/balances?networks=solana",
    "/onchain/wallets/{address}/pnl?networks=solana",
  ];

  if (!isValidSolanaAddress(address)) {
    return {
      ok: false,
      mode: "unavailable",
      address,
      updatedAt: new Date().toISOString(),
      totalValueUsd: 0,
      holdingsCount: 0,
      totalRealizedPnlUsd: null,
      totalUnrealizedPnlUsd: null,
      holdings: [],
      endpointsUsed,
      error: "Invalid Solana wallet address",
    };
  }

  const now = Date.now();
  const cached = walletCache.get(address);
  if (cached && cached.expiresAt > now) {
    return cached.payload;
  }

  const existing = inFlightWallet.get(address);
  if (existing) {
    return existing;
  }

  const cfg = resolveCoinGeckoApiConfig();
  if (cfg.mode !== "pro") {
    return {
      ok: false,
      mode: "unavailable",
      address,
      updatedAt: new Date().toISOString(),
      totalValueUsd: 0,
      holdingsCount: 0,
      totalRealizedPnlUsd: null,
      totalUnrealizedPnlUsd: null,
      holdings: [],
      endpointsUsed,
      error: "CoinGecko Analyst API key required for wallet valuation",
    };
  }

  const run = (async (): Promise<CoinGeckoWalletPayload> => {
    const [balRes, pnlRes] = await Promise.allSettled([
      fetchJsonWithTimeout<RawWalletBalancesResponse>(
        `${cfg.onchainBaseUrl}/wallets/${encodeURIComponent(address)}/balances?networks=solana`,
        cfg.headers,
        7000
      ),
      fetchJsonWithTimeout<RawWalletPnlResponse>(
        `${cfg.onchainBaseUrl}/wallets/${encodeURIComponent(address)}/pnl?networks=solana`,
        cfg.headers,
        7000
      ),
    ]);

    if (balRes.status !== "fulfilled") {
      return {
        ok: false,
        mode: "unavailable",
        address,
        updatedAt: new Date().toISOString(),
        totalValueUsd: 0,
        holdingsCount: 0,
        totalRealizedPnlUsd: null,
        totalUnrealizedPnlUsd: null,
        holdings: [],
        endpointsUsed,
        error: "Unable to load CoinGecko wallet balances",
      };
    }

    const balAttrs = balRes.value?.data?.attributes;
    const pnlAttrs =
      pnlRes.status === "fulfilled" ? pnlRes.value?.data?.attributes : undefined;

    const holdings: CoinGeckoWalletHolding[] = (balAttrs?.balances ?? [])
      .map((b) => {
        const balance = toFinite(b.balance);
        const priceUsd = toFinite(b.price_usd);
        const valueUsd = toFinite(b.value_usd);
        const logoUrl =
          typeof b.image_url === "string" && b.image_url.startsWith("https://")
            ? b.image_url
            : undefined;
        return {
          mint: b.address ?? "",
          symbol: (b.symbol ?? "SPL").trim(),
          name: (b.name ?? b.symbol ?? "Solana token").trim(),
          tokenType: b.token_type ?? "spl",
          balance,
          priceUsd,
          valueUsd,
          change24hPct: toNullableFinite(b.h24_price_change_percentage),
          reserveUsd: toNullableFinite(b.total_reserve_in_usd),
          ...(logoUrl ? { logoUrl } : {}),
        };
      })
      .filter((h) => h.balance > 0)
      .sort((a, b) => b.valueUsd - a.valueUsd);

    const totalValueUsd = toFinite(
      balAttrs?.total_value_usd,
      holdings.reduce((acc, h) => acc + h.valueUsd, 0)
    );

    const payload: CoinGeckoWalletPayload = {
      ok: true,
      mode: cfg.mode,
      address,
      updatedAt: new Date().toISOString(),
      totalValueUsd: roundTo(totalValueUsd, 2),
      holdingsCount: holdings.length,
      totalRealizedPnlUsd: toNullableFinite(pnlAttrs?.total_realized_pnl_usd),
      totalUnrealizedPnlUsd: toNullableFinite(pnlAttrs?.total_unrealized_pnl_usd),
      holdings,
      endpointsUsed,
    };

    setBoundedWalletCache(address, {
      expiresAt: Date.now() + WALLET_CACHE_TTL_MS,
      payload,
    });
    return payload;
  })();

  inFlightWallet.set(address, run);
  try {
    return await run;
  } finally {
    if (inFlightWallet.get(address) === run) {
      inFlightWallet.delete(address);
    }
  }
}
