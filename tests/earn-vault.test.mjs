import test from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import {
  JUPITER_LEND_ADAPTER_WEIGHT_PCT,
  KAMINO_ADAPTER_WEIGHT_PCT,
  KLP_LVR_DISCLAIMER,
  computeEarnVaultMetrics,
  createOfflineEarnYieldsPayload,
  fetchEarnYields,
  parseDeFiLlamaYieldAdapters,
  simulateKlpYieldPreview,
} from "../src/lib/earn-vault.ts";

function makeMarket(overrides) {
  const id = overrides.id ?? "m-onchain";
  return {
    id,
    slug: id,
    category: "tokens",
    categoryLabel: overrides.isOnchain ? "On-chain Devnet" : "NBA live",
    status: "live",
    question: overrides.question ?? "BTC > $56,000 on Dec 14",
    lambLabel: "YES",
    wolfLabel: "NO",
    yesProb: overrides.yesProb ?? 0.5,
    initialL: overrides.initialL ?? 4000,
    totalDurationSec: overrides.totalDurationSec ?? 7200,
    remainingSec: overrides.remainingSec ?? 3600,
    feeBps: overrides.feeBps ?? 200,
    volumeUsdc: overrides.volumeUsdc ?? 1000,
    tradersCount: 1,
    viewersCount: 0,
    history: [{ t: "Now", yesProb: 0.5 }],
    recentFills: [],
    liveFeed: {
      kind: "tokens",
      dexVenue: "pm-AMM",
      assetA: { symbol: "YES", name: "YES", priceUsd: 0.5, changePct: 0, series: [0] },
      assetB: { symbol: "NO", name: "NO", priceUsd: 0.5, changePct: 0, series: [0] },
      realizedVolPct: overrides.realizedVolPct ?? 52,
      fairYesProb: 0.5,
      calibratedFeeBps: 200,
    },
    resolutionRule: "On-chain",
    programPda: overrides.onchainMarketPda ?? Keypair.generate().publicKey.toBase58(),
    isOnchain: overrides.isOnchain ?? true,
    onchainNetwork: overrides.onchainNetwork ?? "devnet",
    onchainMarketPda:
      overrides.onchainMarketPda ?? Keypair.generate().publicKey.toBase58(),
    onchainEffectiveL: overrides.onchainEffectiveL ?? 2500,
    onchainCollateralVaultUsdc: overrides.onchainCollateralVaultUsdc ?? 1500,
    onchainEndTs: overrides.onchainEndTs ?? 1797278400,
  };
}

test("earn-vault: parseDeFiLlamaYieldAdapters selects real Jupiter Lend jlUSDC + Kamino Lend kUSDC pools", () => {
  const samplePools = [
    // Non-Solana pool -> ignored
    {
      pool: "eth-aave",
      chain: "Ethereum",
      project: "aave-v3",
      symbol: "USDC",
      tvlUsd: 9_000_000_000,
      apy: 5.5,
    },
    // Jupiter Lend Earn USDC (primary target)
    {
      pool: "d783c8df-e2ed-44b4-8317-161ccc1b5f06",
      chain: "Solana",
      project: "jupiter-lend",
      symbol: "USDC",
      poolMeta: "Earn",
      tvlUsd: 436_537_591,
      apy: 3.51,
      apyBase: 3.51,
      apyReward: null,
      apyMean30d: 4.31,
    },
    // Kamino LP pair (NOT single-asset USDC) -> ignored
    {
      pool: "kamino-lp",
      chain: "Solana",
      project: "kamino-liquidity",
      symbol: "PYUSD-USDC",
      tvlUsd: 90_000_000,
      apy: 0.25,
    },
    // Kamino SYRUPUSDC -> ignored
    {
      pool: "kamino-syrup",
      chain: "Solana",
      project: "kamino-lend",
      symbol: "SYRUPUSDC",
      tvlUsd: 50_000_000,
      apy: 0,
    },
    // Kamino Lend USDC smaller market
    {
      pool: "kamino-small",
      chain: "Solana",
      project: "kamino-lend",
      symbol: "USDC",
      poolMeta: "Steakhouse USDC",
      tvlUsd: 13_600_000,
      apy: 2.72,
    },
    // Kamino Lend USDC largest TVL market (secondary target)
    {
      pool: "d2141a59-c199-4be7-8d4b-c8223954836b",
      chain: "Solana",
      project: "kamino-lend",
      symbol: "USDC",
      poolMeta: "SOL/BTC Market",
      tvlUsd: 39_529_873,
      apy: 3.01,
      apyBase: 3.01,
      apyReward: null,
      apyMean30d: 3.75,
    },
  ];

  const parsed = parseDeFiLlamaYieldAdapters(samplePools, "2026-12-08T00:00:00.000Z");
  assert.equal(parsed.live, true);
  assert.equal(parsed.apyPct, 3.51);
  assert.equal(parsed.primaryAdapter.id, "jupiter-lend-jlusdc");
  assert.equal(parsed.primaryAdapter.tokenSymbol, "jlUSDC");
  assert.equal(parsed.primaryAdapter.live, true);
  assert.equal(parsed.primaryAdapter.apyPct, 3.51);
  assert.equal(parsed.primaryAdapter.allocationWeightPct, JUPITER_LEND_ADAPTER_WEIGHT_PCT);

  assert.equal(parsed.secondaryAdapter.id, "kamino-kusdc");
  assert.equal(parsed.secondaryAdapter.tokenSymbol, "kUSDC");
  assert.equal(parsed.secondaryAdapter.live, true);
  assert.equal(parsed.secondaryAdapter.apyPct, 3.01);
  assert.equal(parsed.secondaryAdapter.poolId, "d2141a59-c199-4be7-8d4b-c8223954836b");
  assert.equal(parsed.secondaryAdapter.allocationWeightPct, KAMINO_ADAPTER_WEIGHT_PCT);

  const expectedBlended = Number(((3.51 * 70 + 3.01 * 30) / 100).toFixed(4));
  assert.equal(parsed.blendedBaseApyPct, expectedBlended);
});

test("earn-vault: NEVER fabricates APY when upstream fails or returns invalid/missing pools", async () => {
  const empty = parseDeFiLlamaYieldAdapters([]);
  assert.equal(empty.live, false);
  assert.equal(empty.apyPct, null);
  assert.equal(empty.blendedBaseApyPct, null);
  assert.equal(empty.primaryAdapter.live, false);
  assert.equal(empty.primaryAdapter.apyPct, null);
  assert.equal(empty.secondaryAdapter.live, false);
  assert.equal(empty.secondaryAdapter.apyPct, null);

  // Corrupted / absurd APY values rejected
  const corrupted = parseDeFiLlamaYieldAdapters([
    { chain: "Solana", project: "jupiter-lend", symbol: "USDC", apy: -2, tvlUsd: 1000 },
    { chain: "Solana", project: "kamino-lend", symbol: "USDC", apy: 99999, tvlUsd: 1000 },
  ]);
  assert.equal(corrupted.live, false);
  assert.equal(corrupted.apyPct, null);
  assert.equal(corrupted.blendedBaseApyPct, null);

  // fetchEarnYields fallback on network error or HTTP 502
  const netErr = await fetchEarnYields({
    fetchImpl: async () => {
      throw new Error("Upstream timeout");
    },
  });
  assert.equal(netErr.live, false);
  assert.equal(netErr.apyPct, null);
  assert.equal(netErr.blendedBaseApyPct, null);

  const httpErr = await fetchEarnYields({
    fetchImpl: async () => new Response("Bad Gateway", { status: 502 }),
  });
  assert.equal(httpErr.live, false);
  assert.equal(httpErr.apyPct, null);
});

test("earn-vault: computeEarnVaultMetrics aggregates ONLY real on-chain $PREDICT TVL and calibrates fee tier", () => {
  const markets = [
    makeMarket({
      id: "onchain-1",
      isOnchain: true,
      onchainCollateralVaultUsdc: 4200.5,
      onchainEffectiveL: 3100,
      feeBps: 200,
      realizedVolPct: 50,
    }),
    makeMarket({
      id: "onchain-2",
      isOnchain: true,
      onchainCollateralVaultUsdc: 1800.25,
      onchainEffectiveL: 1400,
      feeBps: 200,
      realizedVolPct: 70,
    }),
    // Off-chain curated sports market with huge $3.48M volume -> MUST NOT pollute on-chain vault TVL!
    makeMarket({
      id: "curated-sports",
      isOnchain: false,
      volumeUsdc: 3_480_000,
      onchainCollateralVaultUsdc: 3_480_000,
    }),
  ];

  const offlineYields = createOfflineEarnYieldsPayload("DeFiLlama unavailable");
  const metrics = computeEarnVaultMetrics(markets, offlineYields);

  assert.equal(metrics.activePoolCount, 2);
  assert.equal(metrics.totalOnchainVaultTvlUsdc, 6000.75);
  assert.equal(metrics.totalActiveLUsdc, 4500);
  assert.equal(metrics.avgSwapFeeBps, 200);
  assert.equal(metrics.pools[0].marketId, "onchain-1", "Pools sorted by vault TVL desc");
  assert.equal(metrics.yieldDataLive, false);
  assert.equal(metrics.primaryBaseApyPct, null);
  assert.equal(metrics.blendedBaseApyPct, null);
  assert.equal(metrics.vaultStatus, "v2-preview");
  assert.equal(metrics.directLpLive, true);
  assert.equal(metrics.volatilityCalibration.referenceVolPct, 60);
  assert.equal(metrics.volatilityCalibration.riskTier, "Active");
  assert.ok(metrics.volatilityCalibration.recommendedFeeBps >= 25);
  assert.equal(metrics.lvrDisclaimer, KLP_LVR_DISCLAIMER);
  assert.ok(metrics.lvrDisclaimer.includes("LVR"));
});

test("earn-vault property: simulateKlpYieldPreview conserves capital split and never invents base yield", () => {
  for (const deposit of [0, 100, 2500, 100_000]) {
    for (const idlePct of [0, 25, 50, 75, 100]) {
      const liveSim = simulateKlpYieldPreview({
        depositUsdc: deposit,
        idleAllocationPct: idlePct,
        baseApyPct: 4.0,
        dailyTurnoverMultiple: 1.2,
        feeBps: 200,
        lpFeeSharePct: 50,
      });

      assert.ok(
        Math.abs(liveSim.idleCapitalUsdc + liveSim.activeAmmCapitalUsdc - deposit) < 0.02,
        "Idle + active AMM capital must sum to deposit"
      );
      assert.equal(liveSim.baseApyLive, true);
      assert.ok(liveSim.projectedBaseYieldUsdcPerYear !== null);
      assert.equal(liveSim.isIllustrative, true);

      const offlineSim = simulateKlpYieldPreview({
        depositUsdc: deposit,
        idleAllocationPct: idlePct,
        baseApyPct: null,
      });
      assert.equal(offlineSim.baseApyLive, false);
      assert.equal(offlineSim.projectedBaseYieldUsdcPerYear, null);
      assert.equal(offlineSim.effectiveBaseApyOnTotalPct, null);
    }
  }
});
