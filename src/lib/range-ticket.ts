import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddress,
} from "@solana/spl-token";
import type { KindredMarket } from "@/data/markets";
import { safeNumber, safeProb } from "@/lib/format";
import { parsePriceTargetQuestion } from "@/lib/market-groups";
import {
  dynamicLiquidity,
  quoteBuyExactShares,
  type PmAmmQuote,
} from "@/lib/pm-amm";
import {
  PM_AMM_SWAP_FEE_BPS,
  USDC_DECIMALS,
  shortenAddress,
  type SolanaNetwork,
} from "@/lib/solana-config";

const MICRO_UNIT = 10 ** USDC_DECIMALS;
const DEFAULT_COMPUTE_UNIT_LIMIT = 400_000;
const HEAVY_COMPUTE_UNIT_LIMIT = 1_400_000;
const DEFAULT_MAX_EXPIRY_DIFF_SEC = 7 * 86_400; // 7 days
const SAME_EXPIRY_TOLERANCE_SEC = 3_600; // 1 hour

export interface DetectRangePairsOptions {
  /** Only include live on-chain Solana $PREDICT markets (default: true). */
  onchainOnly?: boolean;
  /** Maximum allowed expiry difference between low & high strike pools in seconds (default: 7 days). */
  maxExpiryDiffSec?: number;
}

export interface RangePair {
  id: string;
  asset: string;
  lowMarket: KindredMarket;
  highMarket: KindredMarket;
  strikeLow: number;
  strikeHigh: number;
  strikeLowText: string;
  strikeHighText: string;
  corridorLabel: string;
  dateLabel: string;
  sameExpiry: boolean;
  expiryDiffSec: number;
  isAdjacent: boolean;
  isOnchain: boolean;
  network: SolanaNetwork | null;
  combinedLiquidityUsdc: number;
  impliedRangeProb: number;
}

export interface QuoteRangeTicketParams {
  lowMarket: KindredMarket;
  highMarket: KindredMarket;
  /**
   * Target share count N to buy on BOTH legs:
   * N shares of YES(K_low) + N shares of NO(K_high).
   * Guarantees $N floor outside [K_low, K_high] and $2N payout inside [K_low, K_high].
   */
  unitsUsdc: number;
}

export interface RangeTicketQuote {
  unitsUsdc: number;
  legLowUsdc: number;
  legHighUsdc: number;
  lowLegQuote: PmAmmQuote;
  highLegQuote: PmAmmQuote;
  totalCostUsdc: number;
  guaranteedFloorUsdc: number;
  rangeWinPayoutUsdc: number;
  maxNetProfitUsdc: number;
  maxNetRiskUsdc: number;
  /** Payoff-at-risk multiple: (rangeWinPayoutUsdc - guaranteedFloorUsdc) / maxNetRiskUsdc */
  rangeMultiplier: number;
  /** Gross payout over total capital outlay: rangeWinPayoutUsdc / totalCostUsdc */
  grossPayoutMultiplier: number;
  /** Net ROI on capital at risk: (maxNetProfitUsdc / maxNetRiskUsdc) * 100 */
  roiOnRiskPct: number;
  /** Spot implied probability P(K_low <= S <= K_high) = clamp(pLow - pHigh, 0, 1) */
  impliedRangeProb: number;
  /** Execution-adjusted cost of the corridor per unit: (totalCostUsdc - guaranteedFloorUsdc) / unitsUsdc */
  effectiveCostProb: number;
  /** True when pLow > pHigh and floor < totalCostUsdc < rangeWinPayoutUsdc (no inverted-book arb or overpay). */
  isArbSafe: boolean;
  /** True when low strike YES probability is at least high strike YES probability. */
  priceMonotonicityValid: boolean;
  /** Structural property of binary spreads: zero mid-flight liquidation. */
  liquidationRisk: false;
}

export interface BuildAtomicRangeTransactionParams {
  network: SolanaNetwork;
  userPubkey: string;
  lowMarketPda: string;
  highMarketPda: string;
  legLowUsdc: number;
  legHighUsdc: number;
  slippageBps?: number;
  connection?: Connection;
}

export interface BuiltAtomicRangeTransaction {
  transaction: Transaction;
  lowMarketPda: string;
  highMarketPda: string;
  legLowAmountMicro: number;
  legHighAmountMicro: number;
  minOutputLowMicro: number;
  minOutputHighMicro: number;
  estimatedLowShares: number;
  estimatedHighShares: number;
  deduplicatedAtaCount: number;
  computeUnitLimit: number;
}

export interface AtaSetupRequest {
  owner: PublicKey;
  mint: PublicKey;
  allowOwnerOffCurve?: boolean;
}

function getEffectiveMarketLiquidityUsdc(market: KindredMarket): number {
  if (
    typeof market.onchainCollateralVaultUsdc === "number" &&
    Number.isFinite(market.onchainCollateralVaultUsdc) &&
    market.onchainCollateralVaultUsdc > 0
  ) {
    return market.onchainCollateralVaultUsdc;
  }
  return Math.max(0, safeNumber(market.volumeUsdc, 0));
}

function getMarketActiveL(market: KindredMarket): number {
  if (
    typeof market.onchainEffectiveL === "number" &&
    Number.isFinite(market.onchainEffectiveL) &&
    market.onchainEffectiveL > 0
  ) {
    return market.onchainEffectiveL;
  }
  return dynamicLiquidity(
    safeNumber(market.initialL, 100),
    safeNumber(market.remainingSec, 60),
    safeNumber(market.totalDurationSec, 3600)
  );
}

function getMarketFeeBps(market: KindredMarket): number {
  const fee = safeNumber(market.feeBps, market.isOnchain ? PM_AMM_SWAP_FEE_BPS : 35);
  return Math.min(9999, Math.max(0, fee));
}

function isUpperTailOperator(op: ">" | "<" | ">=" | "<="): boolean {
  return op === ">" || op === ">=";
}

/**
 * Pure detector for valid same-asset, same-expiry (or close-expiry) binary spread pairs
 * `(lowMarket, highMarket)` where `strikeLow < strikeHigh` on upper-tail price targets.
 */
export function detectRangePairs(
  markets: KindredMarket[],
  options?: DetectRangePairsOptions
): RangePair[] {
  const onchainOnly = options?.onchainOnly ?? true;
  const maxExpiryDiffSec = Math.max(
    0,
    safeNumber(options?.maxExpiryDiffSec, DEFAULT_MAX_EXPIRY_DIFF_SEC)
  );

  interface Candidate {
    market: KindredMarket;
    asset: string;
    strikeValue: number;
    strikeText: string;
    dateLabel: string;
    dateLabelLower: string;
    network: SolanaNetwork | null;
    endTs: number | null;
    remainingSec: number;
    liquidityUsdc: number;
    yesProb: number;
  }

  const buckets = new Map<string, Candidate[]>();

  for (let idx = 0; idx < markets.length; idx += 1) {
    const market = markets[idx];
    if (!market || typeof market.question !== "string") continue;
    if (onchainOnly && (!market.isOnchain || !market.onchainMarketPda)) {
      continue;
    }

    const parsed = parsePriceTargetQuestion(market.question);
    if (!parsed || !isUpperTailOperator(parsed.operator)) continue;

    const network: SolanaNetwork | null = market.isOnchain
      ? (market.onchainNetwork ?? "mainnet")
      : null;
    const bucketKey = `${market.isOnchain ? "onchain" : "ref"}:${network ?? "none"}:${parsed.asset.toLowerCase()}`;

    const entry: Candidate = {
      market,
      asset: parsed.asset,
      strikeValue: parsed.strikeValue,
      strikeText: parsed.strikeText,
      dateLabel: parsed.dateLabel,
      dateLabelLower: parsed.dateLabel.toLowerCase(),
      network,
      endTs:
        typeof market.onchainEndTs === "number" &&
        Number.isFinite(market.onchainEndTs)
          ? market.onchainEndTs
          : null,
      remainingSec: safeNumber(market.remainingSec, 0),
      liquidityUsdc: getEffectiveMarketLiquidityUsdc(market),
      yesProb: safeProb(market.yesProb, 0.5),
    };

    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.push(entry);
    } else {
      buckets.set(bucketKey, [entry]);
    }
  }

  const pairs: RangePair[] = [];
  const seenPairIds = new Set<string>();

  for (const candidates of buckets.values()) {
    if (candidates.length < 2) continue;

    candidates.sort(
      (a, b) =>
        a.strikeValue - b.strikeValue ||
        (a.endTs ?? a.remainingSec) - (b.endTs ?? b.remainingSec) ||
        a.market.id.localeCompare(b.market.id)
    );

    const len = candidates.length;
    for (let i = 0; i < len; i += 1) {
      const low = candidates[i];
      // Track lowest strike > low.strikeValue that shares low's expiry so adjacency is O(1)
      let minSameExpiryMidStrike = Number.POSITIVE_INFINITY;

      for (let j = i + 1; j < len; j += 1) {
        const high = candidates[j];

        if (!(low.strikeValue < high.strikeValue)) continue;
        if (low.market.id === high.market.id) continue;
        if (
          low.market.onchainMarketPda &&
          high.market.onchainMarketPda &&
          low.market.onchainMarketPda === high.market.onchainMarketPda
        ) {
          continue;
        }

        const expiryDiffSec =
          low.endTs !== null && high.endTs !== null
            ? Math.abs(low.endTs - high.endTs)
            : Math.abs(low.remainingSec - high.remainingSec);
        const sameDateLabel = low.dateLabelLower === high.dateLabelLower;
        const sameExpiry =
          sameDateLabel || expiryDiffSec <= SAME_EXPIRY_TOLERANCE_SEC;

        const isAdjacent = !(high.strikeValue > minSameExpiryMidStrike);
        if (sameExpiry && high.strikeValue < minSameExpiryMidStrike) {
          minSameExpiryMidStrike = high.strikeValue;
        }

        if (!sameExpiry && expiryDiffSec > maxExpiryDiffSec) {
          continue;
        }

        const pairId = `${low.market.id}__${high.market.id}`;
        if (seenPairIds.has(pairId)) continue;
        seenPairIds.add(pairId);

        const impliedRangeProb = Math.min(
          1,
          Math.max(0, low.yesProb - high.yesProb)
        );
        const combinedLiquidityUsdc = low.liquidityUsdc + high.liquidityUsdc;

        pairs.push({
          id: pairId,
          asset: low.asset,
          lowMarket: low.market,
          highMarket: high.market,
          strikeLow: low.strikeValue,
          strikeHigh: high.strikeValue,
          strikeLowText: low.strikeText,
          strikeHighText: high.strikeText,
          corridorLabel: `${low.asset} ${low.strikeText} – ${high.strikeText}`,
          dateLabel: sameDateLabel
            ? low.dateLabel
            : `${low.dateLabel} / ${high.dateLabel}`,
          sameExpiry,
          expiryDiffSec,
          isAdjacent,
          isOnchain: Boolean(low.market.isOnchain && high.market.isOnchain),
          network: low.network,
          combinedLiquidityUsdc,
          impliedRangeProb,
        });
      }
    }
  }

  pairs.sort((a, b) => {
    if (a.sameExpiry !== b.sameExpiry) return a.sameExpiry ? -1 : 1;
    if (a.isAdjacent !== b.isAdjacent) return a.isAdjacent ? -1 : 1;
    const liqDiff = b.combinedLiquidityUsdc - a.combinedLiquidityUsdc;
    if (Math.abs(liqDiff) > 1e-6) return liqDiff;
    if (a.expiryDiffSec !== b.expiryDiffSec) {
      return a.expiryDiffSec - b.expiryDiffSec;
    }
    if (a.strikeLow !== b.strikeLow) return a.strikeLow - b.strikeLow;
    if (a.strikeHigh !== b.strikeHigh) return a.strikeHigh - b.strikeHigh;
    return a.id.localeCompare(b.id);
  });

  return pairs;
}

/**
 * Pure zero-liquidation binary spread pricer.
 *
 * Buying `N = unitsUsdc` shares of `YES(K_low)` + `N = unitsUsdc` shares of `NO(K_high)`
 * guarantees:
 * - Outside `[K_low, K_high]`: exactly one leg wins -> `$N` guaranteed floor payout.
 * - Inside `[K_low, K_high]`: both legs win -> `$2N` corridor payout.
 * - Zero mid-flight liquidation risk regardless of intra-window price wicks.
 */
export function quoteRangeTicket(
  params: QuoteRangeTicketParams
): RangeTicketQuote {
  const { lowMarket, highMarket } = params;
  const rawUnits = safeNumber(params.unitsUsdc, 0);
  const unitsUsdc = rawUnits > 0 ? rawUnits : 0;

  const pLow = safeProb(lowMarket.yesProb, 0.5);
  const pHigh = safeProb(highMarket.yesProb, 0.5);
  const priceMonotonicityValid = pLow >= pHigh;
  const impliedRangeProb = Math.min(1, Math.max(0, pLow - pHigh));

  const activeLLow = getMarketActiveL(lowMarket);
  const activeLHigh = getMarketActiveL(highMarket);
  const feeLowBps = getMarketFeeBps(lowMarket);
  const feeHighBps = getMarketFeeBps(highMarket);

  const lowLegQuote = quoteBuyExactShares({
    side: "YES",
    targetShares: unitsUsdc,
    currentYesProb: pLow,
    activeL: activeLLow,
    feeBps: feeLowBps,
  });
  const highLegQuote = quoteBuyExactShares({
    side: "NO",
    targetShares: unitsUsdc,
    currentYesProb: pHigh,
    activeL: activeLHigh,
    feeBps: feeHighBps,
  });

  if (unitsUsdc <= 0) {
    return {
      unitsUsdc: 0,
      legLowUsdc: 0,
      legHighUsdc: 0,
      lowLegQuote,
      highLegQuote,
      totalCostUsdc: 0,
      guaranteedFloorUsdc: 0,
      rangeWinPayoutUsdc: 0,
      maxNetProfitUsdc: 0,
      maxNetRiskUsdc: 0,
      rangeMultiplier: 0,
      grossPayoutMultiplier: 0,
      roiOnRiskPct: 0,
      impliedRangeProb,
      effectiveCostProb: 0,
      isArbSafe: false,
      priceMonotonicityValid,
      liquidationRisk: false,
    };
  }

  const legLowUsdc = lowLegQuote.usdcIn;
  const legHighUsdc = highLegQuote.usdcIn;
  const totalCostUsdc = legLowUsdc + legHighUsdc;

  const guaranteedFloorUsdc = Math.min(
    lowLegQuote.sharesOut,
    highLegQuote.sharesOut
  );
  const rangeWinPayoutUsdc = lowLegQuote.sharesOut + highLegQuote.sharesOut;

  const maxNetRiskUsdc = Math.max(0, totalCostUsdc - guaranteedFloorUsdc);
  const maxNetProfitUsdc = Math.max(0, rangeWinPayoutUsdc - totalCostUsdc);

  const incrementalCorridorPayout = Math.max(
    0,
    rangeWinPayoutUsdc - guaranteedFloorUsdc
  );
  const rangeMultiplier =
    maxNetRiskUsdc > 1e-9 ? incrementalCorridorPayout / maxNetRiskUsdc : 0;
  const grossPayoutMultiplier =
    totalCostUsdc > 1e-9 ? rangeWinPayoutUsdc / totalCostUsdc : 0;
  const roiOnRiskPct =
    maxNetRiskUsdc > 1e-9 ? (maxNetProfitUsdc / maxNetRiskUsdc) * 100 : 0;
  const effectiveCostProb =
    unitsUsdc > 0
      ? Math.max(0, (totalCostUsdc - guaranteedFloorUsdc) / unitsUsdc)
      : 0;

  const isArbSafe =
    pLow > pHigh &&
    totalCostUsdc > guaranteedFloorUsdc + 1e-9 &&
    totalCostUsdc < rangeWinPayoutUsdc - 1e-9;

  return {
    unitsUsdc,
    legLowUsdc,
    legHighUsdc,
    lowLegQuote,
    highLegQuote,
    totalCostUsdc,
    guaranteedFloorUsdc,
    rangeWinPayoutUsdc,
    maxNetProfitUsdc,
    maxNetRiskUsdc,
    rangeMultiplier,
    grossPayoutMultiplier,
    roiOnRiskPct,
    impliedRangeProb,
    effectiveCostProb,
    isArbSafe,
    priceMonotonicityValid,
    liquidationRisk: false,
  };
}

/**
 * Pure helper that deduplicates ATA requests by derived Associated Token Account address.
 */
export async function deduplicateAtaRequests(
  requests: AtaSetupRequest[]
): Promise<{ ata: PublicKey; owner: PublicKey; mint: PublicKey }[]> {
  const unique = new Map<
    string,
    { ata: PublicKey; owner: PublicKey; mint: PublicKey }
  >();

  for (const req of requests) {
    const ata = await getAssociatedTokenAddress(
      req.mint,
      req.owner,
      Boolean(req.allowOwnerOffCurve)
    );
    const key = ata.toBase58();
    if (!unique.has(key)) {
      unique.set(key, { ata, owner: req.owner, mint: req.mint });
    }
  }

  return Array.from(unique.values());
}

/**
 * Pure helper that combines a single ComputeBudget limit, deduplicated ATA setup instructions,
 * and both pm-AMM swap legs into ONE atomic legacy Solana Transaction.
 */
export function assembleAtomicRangeTransaction(params: {
  feePayer: PublicKey;
  recentBlockhash: string;
  ataIxs: TransactionInstruction[];
  swapLowIx: TransactionInstruction;
  swapHighIx: TransactionInstruction;
  computeUnitLimit?: number;
}): Transaction {
  const computeUnitLimit = Math.min(
    HEAVY_COMPUTE_UNIT_LIMIT,
    Math.max(
      DEFAULT_COMPUTE_UNIT_LIMIT,
      params.computeUnitLimit ?? HEAVY_COMPUTE_UNIT_LIMIT
    )
  );
  const tx = new Transaction();
  tx.feePayer = params.feePayer;
  tx.recentBlockhash = params.recentBlockhash;
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnitLimit }));
  for (const ix of params.ataIxs) {
    tx.add(ix);
  }
  tx.add(params.swapLowIx);
  tx.add(params.swapHighIx);
  return tx;
}

/**
 * Builds ONE atomic Solana Transaction executing BOTH legs of a Zero-Liquidation Range Ticket:
 *   1. Single deduplicated ComputeBudget `setComputeUnitLimit(CU.HEAVY)`
 *   2. Deduplicated missing idempotent ATA creations across BOTH markets in one RPC batch
 *   3. `usdcToYes` swap on `lowMarketPda`
 *   4. `usdcToNo` swap on `highMarketPda`
 */
export async function buildAtomicRangeTransaction(
  params: BuildAtomicRangeTransactionParams
): Promise<BuiltAtomicRangeTransaction> {
  const {
    network,
    userPubkey,
    lowMarketPda,
    highMarketPda,
    legLowUsdc,
    legHighUsdc,
    slippageBps = 100,
    connection,
  } = params;

  if (!Number.isFinite(legLowUsdc) || legLowUsdc <= 0) {
    throw new Error("Low-strike leg USDC amount must be greater than zero.");
  }
  if (!Number.isFinite(legHighUsdc) || legHighUsdc <= 0) {
    throw new Error("High-strike leg USDC amount must be greater than zero.");
  }
  if (lowMarketPda.trim() === highMarketPda.trim()) {
    throw new Error(
      "Range ticket requires two distinct strike markets (lowMarketPda !== highMarketPda)."
    );
  }

  const [{ CU, PROTOCOL_DAO }, { estimateSwapOutput, i80f48ToNumber }, { createReadOnlyPmAmmClient, createSolanaConnection }] =
    await Promise.all([
      import("@pm-amm/sdk"),
      import("@pm-amm/sdk/math"),
      import("@/lib/pm-amm-onchain"),
    ]);

  const conn = connection ?? createSolanaConnection(network);
  const client = createReadOnlyPmAmmClient(network, conn);
  const signerPk = new PublicKey(userPubkey);
  const lowMarketPk = new PublicKey(lowMarketPda);
  const highMarketPk = new PublicKey(highMarketPda);

  const [lowMarket, highMarket] = await Promise.all([
    client.fetchMarket(lowMarketPk),
    client.fetchMarket(highMarketPk),
  ]);

  if (!lowMarket) {
    throw new Error(
      `Low-strike on-chain market ${shortenAddress(lowMarketPda)} not found on ${network}.`
    );
  }
  if (!highMarket) {
    throw new Error(
      `High-strike on-chain market ${shortenAddress(highMarketPda)} not found on ${network}.`
    );
  }
  if (lowMarket.resolved || highMarket.resolved) {
    throw new Error("One of the selected range markets is already resolved.");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const lowEndTs = lowMarket.endTs.toNumber();
  const highEndTs = highMarket.endTs.toNumber();
  if (lowEndTs <= nowSec || highEndTs <= nowSec) {
    throw new Error("One of the selected range markets has already expired.");
  }

  const legLowAmountMicro = Math.max(1, Math.floor(legLowUsdc * MICRO_UNIT));
  const legHighAmountMicro = Math.max(1, Math.floor(legHighUsdc * MICRO_UNIT));
  const safeSlippage = Math.min(5000, Math.max(0, slippageBps));

  const estimateLegOutputMicro = (
    market: typeof lowMarket,
    amountInMicro: number,
    side: "yes" | "no"
  ): number => {
    const remainingSec = Math.max(1, market.endTs.toNumber() - nowSec);
    const lEffMicro = i80f48ToNumber(market.lZero) * Math.sqrt(remainingSec);
    const reserveYesMicro = i80f48ToNumber(market.reserveYes);
    const reserveNoMicro = i80f48ToNumber(market.reserveNo);
    const netAmountInMicro = amountInMicro * (1 - PM_AMM_SWAP_FEE_BPS / 10_000);
    const q = estimateSwapOutput(
      reserveYesMicro,
      reserveNoMicro,
      lEffMicro,
      netAmountInMicro,
      side
    );
    return Math.max(0, Math.floor(q.output));
  };

  const estimatedLowMicro = estimateLegOutputMicro(
    lowMarket,
    legLowAmountMicro,
    "yes"
  );
  const estimatedHighMicro = estimateLegOutputMicro(
    highMarket,
    legHighAmountMicro,
    "no"
  );

  const minOutputLowMicro = Math.floor(
    estimatedLowMicro * (1 - safeSlippage / 10_000)
  );
  const minOutputHighMicro = Math.floor(
    estimatedHighMicro * (1 - safeSlippage / 10_000)
  );

  const ataRequests: AtaSetupRequest[] = [
    // Low-strike market outcome mints + collateral
    { owner: signerPk, mint: client.yesMint(lowMarketPk) },
    { owner: signerPk, mint: client.noMint(lowMarketPk) },
    { owner: signerPk, mint: lowMarket.collateralMint },
    {
      owner: PROTOCOL_DAO,
      mint: lowMarket.collateralMint,
      allowOwnerOffCurve: true,
    },
    // High-strike market outcome mints + collateral (deduplicated with low market!)
    { owner: signerPk, mint: client.yesMint(highMarketPk) },
    { owner: signerPk, mint: client.noMint(highMarketPk) },
    { owner: signerPk, mint: highMarket.collateralMint },
    {
      owner: PROTOCOL_DAO,
      mint: highMarket.collateralMint,
      allowOwnerOffCurve: true,
    },
  ];

  if (!lowMarket.authority.equals(signerPk)) {
    ataRequests.push({
      owner: lowMarket.authority,
      mint: lowMarket.collateralMint,
      allowOwnerOffCurve: true,
    });
  }
  if (!highMarket.authority.equals(signerPk)) {
    ataRequests.push({
      owner: highMarket.authority,
      mint: highMarket.collateralMint,
      allowOwnerOffCurve: true,
    });
  }

  const dedupedAtas = await deduplicateAtaRequests(ataRequests);

  const [ataInfos, swapLowIx, swapHighIx, latestBlockhash] = await Promise.all([
    dedupedAtas.length > 0
      ? conn.getMultipleAccountsInfo(dedupedAtas.map((entry) => entry.ata))
      : Promise.resolve([]),
    client.ix.swap({
      signer: signerPk,
      market: lowMarketPk,
      direction: "usdcToYes",
      amountIn: legLowAmountMicro,
      minOutput: minOutputLowMicro,
      creatorAuthority: lowMarket.authority,
      collateralMint: lowMarket.collateralMint,
    }),
    client.ix.swap({
      signer: signerPk,
      market: highMarketPk,
      direction: "usdcToNo",
      amountIn: legHighAmountMicro,
      minOutput: minOutputHighMicro,
      creatorAuthority: highMarket.authority,
      collateralMint: highMarket.collateralMint,
    }),
    conn.getLatestBlockhash("confirmed"),
  ]);

  const ataIxs: TransactionInstruction[] = [];
  dedupedAtas.forEach((entry, idx) => {
    if (!ataInfos[idx]) {
      ataIxs.push(
        createAssociatedTokenAccountIdempotentInstruction(
          signerPk,
          entry.ata,
          entry.owner,
          entry.mint
        )
      );
    }
  });

  const transaction = assembleAtomicRangeTransaction({
    feePayer: signerPk,
    recentBlockhash: latestBlockhash.blockhash,
    ataIxs,
    swapLowIx,
    swapHighIx,
    computeUnitLimit: CU.HEAVY,
  });

  return {
    transaction,
    lowMarketPda,
    highMarketPda,
    legLowAmountMicro,
    legHighAmountMicro,
    minOutputLowMicro,
    minOutputHighMicro,
    estimatedLowShares: estimatedLowMicro / MICRO_UNIT,
    estimatedHighShares: estimatedHighMicro / MICRO_UNIT,
    deduplicatedAtaCount: dedupedAtas.length,
    computeUnitLimit: CU.HEAVY,
  };
}
