import test from "node:test";
import assert from "node:assert/strict";
import {
  KLP_HARD_MAX_CAP_BPS,
  MAX_WALLET_CACHE_ENTRIES,
  computeAnnualizedVolFromOhlcv,
  evaluateLongTailRisk,
  fetchCoinGeckoLongTailScreener,
  fetchCoinGeckoWalletPortfolio,
  getWalletCacheSize,
  isPlausibleSolanaPool,
  isValidSolanaAddress,
  resetCoinGeckoAnalystCache,
  resolveCoinGeckoApiConfig,
} from "@/lib/coingecko-analyst";

async function withMockFetchAndEnv(envPatch, mockImpl, fn) {
  const originalFetch = globalThis.fetch;
  const savedEnv = {};
  for (const [k, v] of Object.entries(envPatch)) {
    savedEnv[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  globalThis.fetch = mockImpl;
  resetCoinGeckoAnalystCache();
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetCoinGeckoAnalystCache();
  }
}

test("resolveCoinGeckoApiConfig routes CG-* Analyst keys to pro-api.coingecko.com by default", () => {
  const proCfg = resolveCoinGeckoApiConfig({
    COINGECKO_API_KEY: "CG-test-analyst-key-placeholder",
  });
  assert.equal(proCfg.mode, "pro");
  assert.equal(proCfg.onchainBaseUrl, "https://pro-api.coingecko.com/api/v3/onchain");
  assert.equal(proCfg.headers["x-cg-pro-api-key"], "CG-test-analyst-key-placeholder");
  assert.equal(proCfg.headers["x-cg-demo-api-key"], undefined);

  const demoCfg = resolveCoinGeckoApiConfig({
    COINGECKO_API_KEY: "CG-test-demo-key-placeholder",
    COINGECKO_API_TIER: "demo",
  });
  assert.equal(demoCfg.mode, "demo");
  assert.equal(demoCfg.onchainBaseUrl, "https://api.coingecko.com/api/v3/onchain");
  assert.equal(demoCfg.headers["x-cg-demo-api-key"], "CG-test-demo-key-placeholder");

  const pubCfg = resolveCoinGeckoApiConfig({});
  assert.equal(pubCfg.mode, "public");
  assert.equal(pubCfg.onchainBaseUrl, "https://api.geckoterminal.com/api/v2");
  assert.deepEqual(pubCfg.headers, {});
});

test("isPlausibleSolanaPool rejects spoofed $726B reserves, dust pools, and extreme wash pairs", () => {
  assert.equal(
    isPlausibleSolanaPool({
      priceUsd: 1.0,
      reserveUsd: 726_522_937_328,
      volume24hUsd: 1_365_288_408,
    }),
    false
  );
  assert.equal(
    isPlausibleSolanaPool({ priceUsd: 0.01, reserveUsd: 12_000, volume24hUsd: 600_000 }),
    false
  );
  assert.equal(
    isPlausibleSolanaPool({ priceUsd: 0.5, reserveUsd: 50_000, volume24hUsd: 25_000_000 }),
    false
  );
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

test("Overlord replay seed: NaN / Infinity / negative adversarial inputs never bypass risk guards or emit NaN strings", () => {
  const nanAttack = evaluateLongTailRisk({
    gtScore: Number.NaN,
    mintAuthority: "no",
    freezeAuthority: "no",
    top10HolderPct: Number.NaN,
    holdersCount: Number.POSITIVE_INFINITY,
    reserveUsd: Number.NaN,
    volume24hUsd: Number.POSITIVE_INFINITY,
    annualizedVolPct: Number.NaN,
    change24hPct: Number.NaN,
    smartMoneyBuyUsd: -500_000,
    smartMoneySellUsd: -100_000,
    smartMoneyRealizedPnlUsd: Number.NaN,
  });
  assert.equal(nanAttack.verdict, "avoid");
  assert.equal(nanAttack.maxKlpCapBps, 0);
  assert.equal(nanAttack.smartMoneyBias, "unknown");
  assert.ok(Number.isFinite(nanAttack.riskScore));
  assert.ok(Number.isFinite(nanAttack.recommendedFeeBps));
  assert.ok(Number.isFinite(nanAttack.volToLiqRatio));
  assert.ok(!nanAttack.reasons.some((r) => r.includes("NaN") || r.includes("Infinity")));

  const negReserveAttack = evaluateLongTailRisk({
    gtScore: 95,
    mintAuthority: "no",
    freezeAuthority: "no",
    top10HolderPct: 20,
    holdersCount: 100_000,
    reserveUsd: -500,
    volume24hUsd: -100,
    annualizedVolPct: 50,
    change24hPct: Number.NEGATIVE_INFINITY,
    smartMoneyBuyUsd: 100,
    smartMoneySellUsd: 0,
    smartMoneyRealizedPnlUsd: 50,
  });
  assert.equal(negReserveAttack.verdict, "avoid");
  assert.equal(negReserveAttack.maxKlpCapBps, 0);
});

test("evaluateLongTailRisk enforces hard avoid on active authorities and bounds kLP cap <= 2500 bps across 120 seeded inputs", () => {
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

test("100x + Overlord burst: 20 concurrent long-tail calls coalesce to 1 upstream batch and never poison cache on empty pools", async () => {
  let multiCalls = 0;
  let phase = "spoofed";

  await withMockFetchAndEnv(
    { COINGECKO_API_KEY: "CG-test-burst-placeholder" },
    async (url) => {
      const s = String(url);
      if (s.includes("/pools/multi/")) {
        multiCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        if (phase === "spoofed") {
          // Only a $726B spoofed pool -> gets filtered to 0 assets -> must NOT poison cache
          return new Response(
            JSON.stringify({
              data: [
                {
                  attributes: {
                    address: "C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg",
                    base_token_price_usd: "1.0",
                    reserve_in_usd: "726522937328",
                    volume_usd: { h24: "1365288408" },
                  },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            data: [
              {
                attributes: {
                  address: "C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg",
                  base_token_price_usd: "0.21",
                  reserve_in_usd: "1365000",
                  volume_usd: { h24: "352992" },
                  price_change_percentage: { m5: "0.4", h1: "1.2", h24: "4.5" },
                },
                relationships: { dex: { data: { id: "meteora" } } },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (s.includes("/tokens/") && s.includes("/info")) {
        return new Response(
          JSON.stringify({
            data: {
              attributes: {
                gt_score: 89.6,
                mint_authority: "no",
                freeze_authority: "no",
                holders: { count: 824402, distribution_percentage: { top_10: "64.7" } },
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (s.includes("/top_traders")) {
        return new Response(
          JSON.stringify({
            data: {
              attributes: {
                traders: [
                  {
                    realized_pnl_usd: "120000",
                    total_buy_count: 100,
                    total_sell_count: 40,
                    total_buy_usd: "800000",
                    total_sell_usd: "300000",
                  },
                ],
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (s.includes("/ohlcv/minute")) {
        return new Response(
          JSON.stringify({
            data: {
              attributes: {
                ohlcv_list: [
                  [1700000000, 0.2, 0.201, 0.199, 0.2, 1000],
                  [1700000300, 0.2, 0.201, 0.199, 0.2002, 1100],
                  [1700000600, 0.2002, 0.201, 0.2, 0.2005, 1200],
                  [1700000900, 0.2005, 0.201, 0.2, 0.2007, 1300],
                ],
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ data: [], included: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    async () => {
      // 1) Spoofed batch returns ok:false and must NOT poison cache
      const spoofed = await fetchCoinGeckoLongTailScreener();
      assert.equal(spoofed.ok, false);
      assert.equal(spoofed.summary.spoofedFilteredCount, 1);

      // 2) Immediately recover & fire 20 concurrent calls -> must coalesce to 1 multi fetch!
      phase = "healthy";
      const beforeBurst = multiCalls;
      const results = await Promise.all(
        Array.from({ length: 20 }, () => fetchCoinGeckoLongTailScreener())
      );
      assert.equal(multiCalls - beforeBurst, 1, "20 concurrent callers must coalesce into 1 upstream batch");
      for (const r of results) {
        assert.equal(r.ok, true);
        assert.equal(r.assets.length, 1);
        assert.equal(r.assets[0].symbol, "JUP");
        assert.equal(r.assets[0].assessment.verdict, "allow");
      }
    }
  );
});

test("Overlord memory grief: walletCache stays strictly bounded at <= MAX_WALLET_CACHE_ENTRIES under 150-wallet flood", async () => {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const makeAddr = (i) => {
    const a = alphabet[Math.floor(i / 58) % 58];
    const b = alphabet[i % 58];
    return (`WAA${a}${b}` + alphabet).slice(0, 44);
  };

  let fetchCalls = 0;
  await withMockFetchAndEnv(
    { COINGECKO_API_KEY: "CG-test-wallet-placeholder" },
    async (url) => {
      fetchCalls += 1;
      const s = String(url);
      if (s.includes("/balances")) {
        return new Response(
          JSON.stringify({
            data: {
              attributes: {
                total_value_usd: "100.00",
                balances: [
                  {
                    address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
                    symbol: "USDC",
                    name: "USD Coin",
                    token_type: "spl",
                    balance: "100",
                    price_usd: "1",
                    value_usd: "100",
                  },
                ],
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          data: {
            attributes: { total_realized_pnl_usd: 12.5, total_unrealized_pnl_usd: -1.2 },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    },
    async () => {
      // 1) Coalescing proof: 10 concurrent lookups for same address -> only 2 upstream fetches (balances + pnl)
      const hotAddr = makeAddr(1);
      const concurrent = await Promise.all(
        Array.from({ length: 10 }, () => fetchCoinGeckoWalletPortfolio(hotAddr))
      );
      assert.equal(fetchCalls, 2);
      assert.equal(concurrent[0].totalValueUsd, 100);

      // 2) Flood 150 distinct valid Base58 addresses -> cache must remain <= MAX_WALLET_CACHE_ENTRIES
      for (let i = 2; i <= 151; i += 1) {
        await fetchCoinGeckoWalletPortfolio(makeAddr(i));
      }
      assert.equal(getWalletCacheSize(), MAX_WALLET_CACHE_ENTRIES);
    }
  );
});
