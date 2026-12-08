import type { KindredMarket } from "@/data/markets";
import { safeNumber, safeProb } from "@/lib/format";
import { calibrateFromVolatility, dynamicLiquidity } from "@/lib/pm-amm";
import {
  PM_AMM_SWAP_FEE_BPS,
  solscanAccountUrl,
  type SolanaNetwork,
} from "@/lib/solana-config";

export const JUPITER_LEND_ADAPTER_WEIGHT_PCT = 70 as const;
export const KAMINO_ADAPTER_WEIGHT_PCT = 30 as const;

export const KLP_LVR_DISCLAIMER =
  "Providing liquidity to dynamic pm-AMM pools (L(t) = L₀·√((T−t)/(T−t₀))) carries Loss-Versus-Rebalancing (LVR) and adverse-selection risk when informed order flow moves odds faster than swap fees accrue. Idle collateral lending rates (Jupiter Lend jlUSDC / Kamino kUSDC) are variable market rates read live from DeFiLlama and are not guaranteed. Unified kLP vault routing is a V2 contract preview; direct on-chain $PREDICT pool LP deposits execute live on Solana." as const;

export interface DeFiLlamaPool {
  pool?: string;
  chain?: string;
  project?: string;
  symbol?: string;
  poolMeta?: string | null;
  tvlUsd?: number | null;
  apy?: number | null;
  apyBase?: number | null;
  apyReward?: number | null;
  apyMean30d?: number | null;
}

export interface YieldAdapterRate {
  id: "jupiter-lend-jlusdc" | "kamino-kusdc";
  protocol: "Jupiter Lend" | "Kamino Lend";
  tokenSymbol: "jlUSDC" | "kUSDC";
  role: "primary" | "secondary";
  allocationWeightPct: number;
  chain: "Solana";
  assetSymbol: "USDC";
  live: boolean;
  apyPct: number | null;
  apyBasePct: number | null;
  apyRewardPct: number | null;
  apyMean30dPct: number | null;
  tvlUsd: number | null;
  poolId: string | null;
  poolMeta: string | null;
  source: "defillama" | "unavailable";
  sourceUrl: string | null;
  updatedAt: string;
}

export interface EarnYieldsPayload {
  live: boolean;
  /** Primary adapter (Jupiter Lend jlUSDC) live APY %, or null when upstream is unavailable. */
  apyPct: number | null;
  /** Allocation-weighted live base APY % across live adapters, or null when none are live. */
  blendedBaseApyPct: number | null;
  adapters: YieldAdapterRate[];
  primaryAdapter: YieldAdapterRate;
  secondaryAdapter: YieldAdapterRate;
  source: "defillama";
  updatedAt: string;
  error?: string;
}

export interface EarnDirectPoolRow {
  marketId: string;
  marketPda: string;
  question: string;
  network: SolanaNetwork;
  vaultTvlUsdc: number;
  initialLUsdc: number;
  effectiveLUsdc: number;
  feeBps: number;
  yesProb: number;
  remainingSec: number;
  endTs: number | null;
  solscanUrl: string;
  market: KindredMarket;
}

export interface EarnVolatilityCalibration {
  referenceVolPct: number;
  avgDurationMinutes: number;
  recommendedFeeBps: number;
  recommendedL0: number;
  riskTier: "Calm" | "Active" | "Feral";
}

export interface ComputeEarnVaultOptions {
  /** Optional fallback annualized volatility % if active on-chain pools carry no realizedVolPct (default: 45). */
  referenceVolPct?: number;
}

export interface EarnVaultMetrics {
  totalOnchainVaultTvlUsdc: number;
  activePoolCount: number;
  totalActiveLUsdc: number;
  avgSwapFeeBps: number;
  volatilityCalibration: EarnVolatilityCalibration;
  adapters: YieldAdapterRate[];
  primaryAdapter: YieldAdapterRate;
  secondaryAdapter: YieldAdapterRate;
  primaryBaseApyPct: number | null;
  secondaryBaseApyPct: number | null;
  blendedBaseApyPct: number | null;
  yieldDataLive: boolean;
  pools: EarnDirectPoolRow[];
  vaultStatus: "v2-preview";
  directLpLive: true;
  lvrDisclaimer: string;
}

export interface KlpYieldSimulationParams {
  depositUsdc: number;
  /** Share of kLP vault sitting in idle yield adapters (0..100, e.g. 75%). */
  idleAllocationPct: number;
  /** Live base APY % from Jupiter Lend / blended adapters, or null if unavailable. */
  baseApyPct: number | null;
  /** Illustrative daily volume / active AMM capital turnover (e.g. 1.5x/day). */
  dailyTurnoverMultiple?: number;
  /** Pool swap fee in bps (e.g. 200 bps = 2.00%). */
  feeBps?: number;
  /** Fraction of swap fee accruing to LPs (0..100, e.g. 50%). */
  lpFeeSharePct?: number;
}

export interface KlpYieldSimulation {
  depositUsdc: number;
  idleAllocationPct: number;
  activeAmmAllocationPct: number;
  idleCapitalUsdc: number;
  activeAmmCapitalUsdc: number;
  baseApyLive: boolean;
  baseApyPct: number | null;
  effectiveBaseApyOnTotalPct: number | null;
  projectedBaseYieldUsdcPerYear: number | null;
  /** Gross annualized fee capture BEFORE LVR / adverse selection (illustrative). */
  illustrativeGrossFeeUsdcPerYear: number;
  illustrativeGrossFeeApyOnTotalPct: number;
  isIllustrative: true;
}

function sanitizeApy(val: unknown): number | null {
  if (typeof val !== "number" || !Number.isFinite(val)) return null;
  if (val < 0 || val > 500) return null;
  return Number(val.toFixed(4));
}

function sanitizeTvl(val: unknown): number | null {
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0) return null;
  return Math.round(val);
}

function createOfflineAdapter(
  kind: "jupiter-lend-jlusdc" | "kamino-kusdc",
  updatedAt: string
): YieldAdapterRate {
  if (kind === "jupiter-lend-jlusdc") {
    return {
      id: "jupiter-lend-jlusdc",
      protocol: "Jupiter Lend",
      tokenSymbol: "jlUSDC",
      role: "primary",
      allocationWeightPct: JUPITER_LEND_ADAPTER_WEIGHT_PCT,
      chain: "Solana",
      assetSymbol: "USDC",
      live: false,
      apyPct: null,
      apyBasePct: null,
      apyRewardPct: null,
      apyMean30dPct: null,
      tvlUsd: null,
      poolId: null,
      poolMeta: null,
      source: "unavailable",
      sourceUrl: null,
      updatedAt,
    };
  }
  return {
    id: "kamino-kusdc",
    protocol: "Kamino Lend",
    tokenSymbol: "kUSDC",
    role: "secondary",
    allocationWeightPct: KAMINO_ADAPTER_WEIGHT_PCT,
    chain: "Solana",
    assetSymbol: "USDC",
    live: false,
    apyPct: null,
    apyBasePct: null,
    apyRewardPct: null,
    apyMean30dPct: null,
    tvlUsd: null,
    poolId: null,
    poolMeta: null,
    source: "unavailable",
    sourceUrl: null,
    updatedAt,
  };
}

export function createOfflineEarnYieldsPayload(
  error?: string,
  updatedAt = new Date().toISOString()
): EarnYieldsPayload {
  const primaryAdapter = createOfflineAdapter("jupiter-lend-jlusdc", updatedAt);
  const secondaryAdapter = createOfflineAdapter("kamino-kusdc", updatedAt);
  return {
    live: false,
    apyPct: null,
    blendedBaseApyPct: null,
    adapters: [primaryAdapter, secondaryAdapter],
    primaryAdapter,
    secondaryAdapter,
    source: "defillama",
    updatedAt,
    ...(error ? { error } : {}),
  };
}

function computeBlendedBaseApyPct(
  adapters: YieldAdapterRate[]
): number | null {
  let weightedSum = 0;
  let totalWeight = 0;
  for (const adapter of adapters) {
    if (
      adapter.live &&
      typeof adapter.apyPct === "number" &&
      Number.isFinite(adapter.apyPct) &&
      adapter.allocationWeightPct > 0
    ) {
      weightedSum += adapter.apyPct * adapter.allocationWeightPct;
      totalWeight += adapter.allocationWeightPct;
    }
  }
  if (totalWeight <= 0) return null;
  return Number((weightedSum / totalWeight).toFixed(4));
}

function buildAdapterFromPool(
  kind: "jupiter-lend-jlusdc" | "kamino-kusdc",
  pool: DeFiLlamaPool | undefined,
  updatedAt: string
): YieldAdapterRate {
  const base = createOfflineAdapter(kind, updatedAt);
  if (!pool) return base;

  const apyPct = sanitizeApy(pool.apy);
  if (apyPct === null) return base;

  const poolId = typeof pool.pool === "string" && pool.pool.trim() ? pool.pool.trim() : null;
  return {
    ...base,
    live: true,
    apyPct,
    apyBasePct: sanitizeApy(pool.apyBase),
    apyRewardPct: sanitizeApy(pool.apyReward),
    apyMean30dPct: sanitizeApy(pool.apyMean30d),
    tvlUsd: sanitizeTvl(pool.tvlUsd),
    poolId,
    poolMeta: typeof pool.poolMeta === "string" ? pool.poolMeta : null,
    source: "defillama",
    sourceUrl: poolId
      ? `https://defillama.com/yields/pool/${encodeURIComponent(poolId)}`
      : "https://defillama.com/yields",
    updatedAt,
  };
}

/**
 * Pure parser selecting live Solana USDC lending pools from DeFiLlama's `/pools` dataset:
 *   - Primary: Jupiter Lend (`jupiter-lend`, `USDC`, preferring `Earn` pool) -> `jlUSDC`
 *   - Secondary: Kamino Lend (`kamino-lend`, `USDC`, highest TVL single-asset pool) -> `kUSDC`
 *
 * Strictly returns `{ live: false, apyPct: null }` for any missing/invalid pool — never fabricates APY.
 */
export function parseDeFiLlamaYieldAdapters(
  pools: DeFiLlamaPool[],
  updatedAt = new Date().toISOString()
): EarnYieldsPayload {
  let bestJup: DeFiLlamaPool | undefined;
  let bestJupIsEarn = false;
  let bestJupTvl = -1;
  let bestKamino: DeFiLlamaPool | undefined;
  let bestKaminoTvl = -1;

  if (Array.isArray(pools)) {
    for (let i = 0; i < pools.length; i += 1) {
      const p = pools[i];
      if (!p || typeof p !== "object") continue;

      const chain = p.chain;
      if (
        chain !== "Solana" &&
        (typeof chain !== "string" ||
          chain.length !== 6 ||
          chain.toLowerCase() !== "solana")
      ) {
        continue;
      }

      const sym = p.symbol;
      if (
        sym !== "USDC" &&
        (typeof sym !== "string" || sym.trim().toUpperCase() !== "USDC")
      ) {
        continue;
      }

      const proj = p.project;
      const isJup =
        proj === "jupiter-lend" ||
        (typeof proj === "string" &&
          proj.length === 12 &&
          proj.toLowerCase() === "jupiter-lend");
      const isKamino =
        !isJup &&
        (proj === "kamino-lend" ||
          (typeof proj === "string" &&
            proj.length === 11 &&
            proj.toLowerCase() === "kamino-lend"));
      if (!isJup && !isKamino) continue;

      // Never allow an invalid/corrupted APY row to shadow a valid live pool
      if (sanitizeApy(p.apy) === null) continue;

      const tvl = safeNumber(p.tvlUsd, 0);
      if (isJup) {
        const isEarn =
          typeof p.poolMeta === "string" && /earn/i.test(p.poolMeta);
        if (
          !bestJup ||
          (isEarn && !bestJupIsEarn) ||
          (isEarn === bestJupIsEarn && tvl > bestJupTvl)
        ) {
          bestJup = p;
          bestJupIsEarn = isEarn;
          bestJupTvl = tvl;
        }
      } else if (!bestKamino || tvl > bestKaminoTvl) {
        bestKamino = p;
        bestKaminoTvl = tvl;
      }
    }
  }

  const primaryAdapter = buildAdapterFromPool(
    "jupiter-lend-jlusdc",
    bestJup,
    updatedAt
  );
  const secondaryAdapter = buildAdapterFromPool(
    "kamino-kusdc",
    bestKamino,
    updatedAt
  );

  const adapters = [primaryAdapter, secondaryAdapter];
  const blendedBaseApyPct = computeBlendedBaseApyPct(adapters);
  const anyLive = adapters.some((a) => a.live && a.apyPct !== null);

  return {
    live: anyLive,
    apyPct: primaryAdapter.live ? primaryAdapter.apyPct : null,
    blendedBaseApyPct,
    adapters,
    primaryAdapter,
    secondaryAdapter,
    source: "defillama",
    updatedAt,
  };
}

function normalizeAdaptersInput(
  yieldAdapters?: YieldAdapterRate[] | EarnYieldsPayload | null
): [YieldAdapterRate, YieldAdapterRate] {
  const fallbackTs = new Date(0).toISOString();
  const list: YieldAdapterRate[] = Array.isArray(yieldAdapters)
    ? yieldAdapters
    : yieldAdapters && Array.isArray(yieldAdapters.adapters)
      ? yieldAdapters.adapters
      : [];

  const primary =
    list.find((a) => a.id === "jupiter-lend-jlusdc") ??
    createOfflineAdapter("jupiter-lend-jlusdc", fallbackTs);
  const secondary =
    list.find((a) => a.id === "kamino-kusdc") ??
    createOfflineAdapter("kamino-kusdc", fallbackTs);

  return [primary, secondary];
}

/**
 * Pure aggregator computing real on-chain `$PREDICT` Earn Vault metrics:
 *   - Real total on-chain collateral vault TVL across active `$PREDICT` pools
 *   - Active on-chain pool count and effective pm-AMM depth `L(t)`
 *   - Volatility-calibrated fee tier via `calibrateFromVolatility`
 *   - Transparent Yield Adapter stack (`Jupiter Lend jlUSDC` primary + `Kamino kUSDC` secondary)
 *   - Explicit LVR & V2 architecture disclaimer
 */
export function computeEarnVaultMetrics(
  markets: KindredMarket[],
  yieldAdapters?: YieldAdapterRate[] | EarnYieldsPayload | null,
  options?: ComputeEarnVaultOptions
): EarnVaultMetrics {
  const pools: EarnDirectPoolRow[] = [];
  let rawTvlSum = 0;
  let rawActiveLSum = 0;
  let feeSum = 0;
  let volSum = 0;
  let volCount = 0;
  let durationSumSec = 0;

  if (Array.isArray(markets)) {
    for (let i = 0; i < markets.length; i += 1) {
      const m = markets[i];
      if (!m || !m.isOnchain) continue;

      const network: SolanaNetwork = m.onchainNetwork ?? "mainnet";
      const marketPda = m.onchainMarketPda ?? m.programPda;
      const vaultTvlUsdc = Math.max(
        0,
        safeNumber(
          m.onchainCollateralVaultUsdc !== undefined
            ? m.onchainCollateralVaultUsdc
            : m.volumeUsdc,
          0
        )
      );
      const initialLUsdc = Math.max(0, safeNumber(m.initialL, 0));
      const effectiveLUsdc =
        typeof m.onchainEffectiveL === "number" &&
        Number.isFinite(m.onchainEffectiveL) &&
        m.onchainEffectiveL >= 0
          ? m.onchainEffectiveL
          : dynamicLiquidity(
              initialLUsdc,
              safeNumber(m.remainingSec, 0),
              safeNumber(m.totalDurationSec, 3600)
            );
      const feeBps = Math.max(
        0,
        Math.round(safeNumber(m.feeBps, PM_AMM_SWAP_FEE_BPS))
      );

      rawTvlSum += vaultTvlUsdc;
      rawActiveLSum += effectiveLUsdc;
      feeSum += feeBps;
      durationSumSec += Math.max(300, safeNumber(m.totalDurationSec, 3600));
      if (m.liveFeed?.kind === "tokens") {
        const vol = safeNumber(m.liveFeed.realizedVolPct, NaN);
        if (Number.isFinite(vol) && vol > 0) {
          volSum += vol;
          volCount += 1;
        }
      }

      pools.push({
        marketId: m.id,
        marketPda,
        question: m.question,
        network,
        vaultTvlUsdc,
        initialLUsdc,
        effectiveLUsdc,
        feeBps,
        yesProb: safeProb(m.yesProb, 0.5),
        remainingSec: Math.max(0, safeNumber(m.remainingSec, 0)),
        endTs:
          typeof m.onchainEndTs === "number" && Number.isFinite(m.onchainEndTs)
            ? m.onchainEndTs
            : null,
        solscanUrl: solscanAccountUrl(marketPda, network),
        market: m,
      });
    }
  }

  pools.sort((a, b) => {
    const tvlDiff = b.vaultTvlUsdc - a.vaultTvlUsdc;
    if (Math.abs(tvlDiff) > 1e-6) return tvlDiff;
    const lDiff = b.effectiveLUsdc - a.effectiveLUsdc;
    if (Math.abs(lDiff) > 1e-6) return lDiff;
    if (a.remainingSec !== b.remainingSec) {
      return a.remainingSec - b.remainingSec;
    }
    return a.marketId.localeCompare(b.marketId);
  });

  const activePoolCount = pools.length;
  const totalOnchainVaultTvlUsdc = Number(rawTvlSum.toFixed(2));
  const totalActiveLUsdc = Number(rawActiveLSum.toFixed(2));
  const avgSwapFeeBps =
    activePoolCount > 0
      ? Math.round(feeSum / activePoolCount)
      : PM_AMM_SWAP_FEE_BPS;
  const referenceVolPct =
    volCount > 0
      ? Math.round(volSum / volCount)
      : Math.max(10, safeNumber(options?.referenceVolPct, 45));
  const avgDurationMinutes =
    activePoolCount > 0
      ? Math.max(5, Math.round(durationSumSec / activePoolCount / 60))
      : 60;

  const calibrated = calibrateFromVolatility(referenceVolPct, avgDurationMinutes);

  const [primaryAdapter, secondaryAdapter] =
    normalizeAdaptersInput(yieldAdapters);
  const adapters = [primaryAdapter, secondaryAdapter];
  const primaryBaseApyPct =
    primaryAdapter.live && primaryAdapter.apyPct !== null
      ? primaryAdapter.apyPct
      : null;
  const secondaryBaseApyPct =
    secondaryAdapter.live && secondaryAdapter.apyPct !== null
      ? secondaryAdapter.apyPct
      : null;
  const blendedBaseApyPct = computeBlendedBaseApyPct(adapters);
  const yieldDataLive =
    primaryBaseApyPct !== null || secondaryBaseApyPct !== null;

  return {
    totalOnchainVaultTvlUsdc,
    activePoolCount,
    totalActiveLUsdc,
    avgSwapFeeBps,
    volatilityCalibration: {
      referenceVolPct,
      avgDurationMinutes,
      recommendedFeeBps: calibrated.recommendedFeeBps,
      recommendedL0: calibrated.recommendedL0,
      riskTier: calibrated.riskTier,
    },
    adapters,
    primaryAdapter,
    secondaryAdapter,
    primaryBaseApyPct,
    secondaryBaseApyPct,
    blendedBaseApyPct,
    yieldDataLive,
    pools,
    vaultStatus: "v2-preview",
    directLpLive: true,
    lvrDisclaimer: KLP_LVR_DISCLAIMER,
  };
}

/**
 * Pure interactive calculator for the V2 kLP Yield Vault Architecture preview.
 * Strictly separates live idle lending yield from illustrative gross pm-AMM fee capture (pre-LVR),
 * and never fabricates base APY when `baseApyPct` is null.
 */
export function simulateKlpYieldPreview(
  params: KlpYieldSimulationParams
): KlpYieldSimulation {
  const depositUsdc = Math.max(0, safeNumber(params.depositUsdc, 0));
  const idleAllocationPct = Math.min(
    100,
    Math.max(0, safeNumber(params.idleAllocationPct, 75))
  );
  const activeAmmAllocationPct = 100 - idleAllocationPct;
  const idleCapitalUsdc = depositUsdc * (idleAllocationPct / 100);
  const activeAmmCapitalUsdc = depositUsdc - idleCapitalUsdc;

  const baseApyPct =
    typeof params.baseApyPct === "number" &&
    Number.isFinite(params.baseApyPct) &&
    params.baseApyPct >= 0
      ? params.baseApyPct
      : null;
  const baseApyLive = baseApyPct !== null;

  const effectiveBaseApyOnTotalPct =
    baseApyPct !== null
      ? Number(((baseApyPct * idleAllocationPct) / 100).toFixed(4))
      : null;
  const projectedBaseYieldUsdcPerYear =
    baseApyPct !== null
      ? Number((idleCapitalUsdc * (baseApyPct / 100)).toFixed(2))
      : null;

  const dailyTurnoverMultiple = Math.min(
    25,
    Math.max(0, safeNumber(params.dailyTurnoverMultiple, 1.0))
  );
  const feeBps = Math.min(
    1000,
    Math.max(0, safeNumber(params.feeBps, PM_AMM_SWAP_FEE_BPS))
  );
  const lpFeeSharePct = Math.min(
    100,
    Math.max(0, safeNumber(params.lpFeeSharePct, 50))
  );

  const annualizedFeeRateOnActive =
    dailyTurnoverMultiple * 365 * (feeBps / 10_000) * (lpFeeSharePct / 100);
  const illustrativeGrossFeeUsdcPerYear = Number(
    (activeAmmCapitalUsdc * annualizedFeeRateOnActive).toFixed(2)
  );
  const illustrativeGrossFeeApyOnTotalPct =
    depositUsdc > 0
      ? Number(
          ((illustrativeGrossFeeUsdcPerYear / depositUsdc) * 100).toFixed(2)
        )
      : 0;

  return {
    depositUsdc,
    idleAllocationPct,
    activeAmmAllocationPct,
    idleCapitalUsdc: Number(idleCapitalUsdc.toFixed(2)),
    activeAmmCapitalUsdc: Number(activeAmmCapitalUsdc.toFixed(2)),
    baseApyLive,
    baseApyPct,
    effectiveBaseApyOnTotalPct,
    projectedBaseYieldUsdcPerYear,
    illustrativeGrossFeeUsdcPerYear,
    illustrativeGrossFeeApyOnTotalPct,
    isIllustrative: true,
  };
}

/**
 * Client/server helper fetching live Jupiter Lend (jlUSDC) + Kamino (kUSDC) rates
 * from `/api/earn/yields`, returning honest `{ live: false, apyPct: null }` on failure.
 */
export async function fetchEarnYields(options?: {
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<EarnYieldsPayload> {
  const base = (options?.apiBaseUrl ?? "").replace(/\/$/, "");
  const fetchImpl = options?.fetchImpl ?? fetch;

  try {
    const res = await fetchImpl(`${base}/api/earn/yields`, {
      method: "GET",
      headers: { accept: "application/json" },
    });
    if (!res.ok) {
      return createOfflineEarnYieldsPayload(
        `Earn yields API returned HTTP ${res.status}.`
      );
    }
    const data = (await res.json().catch(() => null)) as EarnYieldsPayload | null;
    if (!data || !Array.isArray(data.adapters)) {
      return createOfflineEarnYieldsPayload("Malformed earn yields response.");
    }
    return data;
  } catch (err) {
    return createOfflineEarnYieldsPayload(
      err instanceof Error ? err.message : "Unable to load live yield rates."
    );
  }
}
