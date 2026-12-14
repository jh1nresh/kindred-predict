import test from "node:test";
import assert from "node:assert/strict";
import {
  KLP_HARD_MAX_CAP_BPS,
  computeAnnualizedVolFromOhlcv,
  evaluateLongTailRisk,
  isPlausibleSolanaPool,
  isValidSolanaAddress,
  resolveCoinGeckoApiConfig,
} from "@/lib/coingecko-analyst";

test("resolveCoinGeckoApiConfig routes CG-* Analyst keys to pro-api.coingecko.com by default", () => {
  const proCfg = resolveCoinGeckoApiConfig({
    COINGECKO_API_KEY: "CG-test-analyst-key-placeholder",
  });
  assert.equal(proCfg.mode, "pro");
  assert.equal(proCfg.baseV3Url, "https://pro-api.coingecko.com/api/v3");
  assert.equal(proCfg.onchainBaseUrl, "https://pro-api.coingecko.com/api/v3/onchain");
  assert.equal(proCfg.headers["x-cg-pro-api-key"], "CG-test-analyst-key-placeholder");
  assert.equal(proCfg.headers["x-cg-demo-api-key"], undefined);

  const demoCfg = resolveCoinGeckoApiConfig({
    COINGECKO_API_KEY: "CG-test-demo-key-placeholder",
    COINGECKO_API_TIER: "demo",
  });
  assert.equal(demoCfg.mode, "demo");
  assert.equal(demoCfg.baseV3Url, "https://api.coingecko.com/api/v3");
  assert.equal(demoCfg.headers["x-cg-demo-api-key"], "CG-test-demo-key-placeholder");

  const pubCfg = resolveCoinGeckoApiConfig({});
  assert.equal(pubCfg.mode, "public");
  assert.equal(pubCfg.onchainBaseUrl, "https://api.geckoterminal.com/api/v2");
  assert.deepEqual(pubCfg.headers, {});
});

test("isPlausibleSolanaPool rejects spoofed $726B reserves, dust pools, and extreme wash pairs", () => {
  // Real-world spoofed Solana pool counterexample ($726B reserve)
  assert.equal(
    isPlausibleSolanaPool({
      priceUsd: 1.0,
      reserveUsd: 726_522_937_328,
      volume24hUsd: 1_365_288_408,
    }),
    false
  );
  // Dust liquidity
  assert.equal(
    isPlausibleSolanaPool({ priceUsd: 0.01, reserveUsd: 12_000, volume24hUsd: 600_000 }),
    false
  );
  // Extreme wash volume (vol/liq > 400x)
  assert.equal(
    isPlausibleSolanaPool({ priceUsd: 0.5, reserveUsd: 50_000, volume24hUsd: 25_000_000 }),
    false
  );
  // Healthy institutional Solana DEX pool (JUP / SOL)
  assert.equal(
    isPlausibleSolanaPool({ priceUsd: 0.2, reserveUsd: 1_365_000, volume24hUsd: 353_000 }),
    true
  );
});

test("isValidSolanaAddress accepts real Base58 pubkeys and rejects path traversal / invalid chars", () => {
  assert.equal(isValidSolanaAddress("AgJomjuwPVAv8EcKdeBdFyyrfnhBZtLFZpuTdwx7SGrJ"), true);
  assert.equal(isValidSolanaAddress("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"), true);
  assert.equal(isValidSolanaAddress("../admin"), false);
  assert.equal(isValidSolanaAddress("0x1234567890abcdef1234567890abcdef12345678"), false);
  assert.equal(isValidSolanaAddress(""), false);
});

test("computeAnnualizedVolFromOhlcv computes finite bounded volatility from 5m closes", () => {
  const candles = [
    [1700000300, 1.0, 1.02, 0.99, 1.01, 5000],
    [1700000000, 1.0, 1.01, 0.98, 1.0, 4500],
    [1700000600, 1.01, 1.03, 1.0, 1.025, 6200],
    [1700000900, 1.025, 1.03, 1.005, 1.012, 5100],
  ];
  const res = computeAnnualizedVolFromOhlcv(candles);
  assert.ok(res !== null);
  assert.equal(res.sampleCount, 4);
  assert.ok(res.annualizedVolPct >= 18 && res.annualizedVolPct <= 280);
  assert.equal(computeAnnualizedVolFromOhlcv([]), null);
});

test("evaluateLongTailRisk enforces hard avoid on active authorities and bounds kLP cap <= 2500 bps across 120 seeded inputs", () => {
  // Hard avoid: active mint authority
  const mintRisk = evaluateLongTailRisk({
    gtScore: 88,
    mintAuthority: "yes",
    freezeAuthority: "no",
    top10HolderPct: 25,
    holdersCount: 50_000,
    reserveUsd: 2_000_000,
    volume24hUsd: 800_000,
    annualizedVolPct: 60,
    change24hPct: 4,
    smartMoneyBuyUsd: 500_000,
    smartMoneySellUsd: 300_000,
    smartMoneyRealizedPnlUsd: 120_000,
  });
  assert.equal(mintRisk.verdict, "avoid");
  assert.equal(mintRisk.maxKlpCapBps, 0);

  // Clean high-liquidity allow case
  const cleanAllow = evaluateLongTailRisk({
    gtScore: 91,
    mintAuthority: "no",
    freezeAuthority: "no",
    top10HolderPct: 38,
    holdersCount: 250_000,
    reserveUsd: 3_500_000,
    volume24hUsd: 900_000,
    annualizedVolPct: 58,
    change24hPct: 3.2,
    smartMoneyBuyUsd: 900_000,
    smartMoneySellUsd: 400_000,
    smartMoneyRealizedPnlUsd: 250_000,
  });
  assert.equal(cleanAllow.verdict, "allow");
  assert.equal(cleanAllow.smartMoneyBias, "accumulating");
  assert.ok(cleanAllow.maxKlpCapBps > 0 && cleanAllow.maxKlpCapBps <= KLP_HARD_MAX_CAP_BPS);

  // Institutional SPL token (high GT score, >$1M depth, >50k holders, CEX/DEX vault top-10 ~82%) -> Allow
  const institutionalAllow = evaluateLongTailRisk({
    gtScore: 94.8,
    mintAuthority: "no",
    freezeAuthority: "no",
    top10HolderPct: 82.9,
    holdersCount: 214_000,
    reserveUsd: 5_140_000,
    volume24hUsd: 240_000,
    annualizedVolPct: 98,
    change24hPct: -1.6,
    smartMoneyBuyUsd: null,
    smartMoneySellUsd: null,
    smartMoneyRealizedPnlUsd: null,
  });
  assert.equal(institutionalAllow.verdict, "allow");
  assert.ok(
    institutionalAllow.maxKlpCapBps >= 1000 &&
      institutionalAllow.maxKlpCapBps <= KLP_HARD_MAX_CAP_BPS
  );

  // Deterministic PRNG property test across 120 adversarial long-tail states
  let seed = 0x5eed1234;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let i = 0; i < 120; i += 1) {
    const auths = ["yes", "no", "unknown"];
    const mintAuth = auths[Math.floor(rand() * 3)];
    const freezeAuth = auths[Math.floor(rand() * 3)];
    const gtScore = rand() < 0.15 ? null : rand() * 100;
    const reserveUsd = rand() * 5_000_000;
    const volume24hUsd = rand() * 50_000_000;
    const out = evaluateLongTailRisk({
      gtScore,
      mintAuthority: mintAuth,
      freezeAuthority: freezeAuth,
      top10HolderPct: rand() < 0.1 ? null : rand() * 100,
      holdersCount: Math.floor(rand() * 500_000),
      reserveUsd,
      volume24hUsd,
      annualizedVolPct: 10 + rand() * 280,
      change24hPct: (rand() - 0.5) * 1200,
      smartMoneyBuyUsd: rand() * 2_000_000,
      smartMoneySellUsd: rand() * 2_000_000,
      smartMoneyRealizedPnlUsd: (rand() - 0.5) * 1_000_000,
    });

    assert.ok(
      out.maxKlpCapBps >= 0 && out.maxKlpCapBps <= KLP_HARD_MAX_CAP_BPS,
      `cap ${out.maxKlpCapBps} must stay within [0, ${KLP_HARD_MAX_CAP_BPS}]`
    );
    assert.ok(out.riskScore >= 0 && out.riskScore <= 100);
    assert.ok(out.recommendedFeeBps >= 60 && out.recommendedFeeBps <= 450);
    if (mintAuth === "yes" || freezeAuth === "yes" || (gtScore !== null && gtScore < 45)) {
      assert.equal(out.verdict, "avoid");
      assert.equal(out.maxKlpCapBps, 0);
    }
    if (out.verdict === "avoid") {
      assert.equal(out.maxKlpCapBps, 0);
    }
  }
});
