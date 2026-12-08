import test from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import {
  calibrateFromVolatility,
  dynamicLiquidity,
  quoteBuyExactShares,
  quoteBuyOutcome,
} from "../src/lib/pm-amm.ts";
import { detectRangePairs, quoteRangeTicket } from "../src/lib/range-ticket.ts";
import {
  fromTokenRawAmount,
  isValidSolanaPubkey,
  toTokenRawAmount,
} from "../src/lib/jupiter-zap.ts";
import {
  computeEarnVaultMetrics,
  parseDeFiLlamaYieldAdapters,
} from "../src/lib/earn-vault.ts";
import {
  evaluateOnchainCuration,
  groupMarketsForLobby,
  rankTrendingLobbyItems,
} from "../src/lib/market-groups.ts";
import {
  buildPredictionShareUrl,
  computeStreakStats,
  computeWinPayoff,
  reconcileFreeCalls,
} from "../src/lib/predictions.ts";
import { matchPolymarketRef } from "../src/lib/polymarket.ts";
import { isCleanTokenSymbol, sanitizeLogoUrl } from "../src/lib/live-feeds.ts";

function createPrng(seedInit) {
  let seed = seedInit >>> 0;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function makeOnchainMarket(overrides) {
  const id = overrides.id ?? `m-${Math.random().toString(36).slice(2, 8)}`;
  const yesProb = overrides.yesProb ?? 0.5;
  return {
    id,
    slug: id,
    category: "tokens",
    categoryLabel: "On-chain Devnet",
    status: "live",
    question: overrides.question ?? "BTC > $56,000 on Dec 14 20:00 UTC",
    lambLabel: "YES outcome",
    wolfLabel: "NO outcome",
    yesProb,
    change24hPct: overrides.change24hPct ?? 0,
    initialL: overrides.initialL ?? 5000,
    totalDurationSec: overrides.totalDurationSec ?? 86400,
    remainingSec: overrides.remainingSec ?? 43200,
    feeBps: overrides.feeBps ?? 200,
    volumeUsdc: overrides.volumeUsdc ?? 2000,
    tradersCount: 1,
    viewersCount: 0,
    history: [{ t: "Now", yesProb }],
    recentFills: [],
    liveFeed: overrides.liveFeed ?? {
      kind: "tokens",
      dexVenue: "pm-AMM · Solana Devnet",
      assetA: {
        symbol: "YES",
        name: "YES Outcome Token",
        priceUsd: yesProb,
        changePct: overrides.assetAChangePct ?? 0,
        series: [0],
      },
      assetB: {
        symbol: "NO",
        name: "NO Outcome Token",
        priceUsd: 1 - yesProb,
        changePct: overrides.assetBChangePct ?? 0,
        series: [0],
      },
      realizedVolPct: overrides.realizedVolPct ?? 45,
      fairYesProb: yesProb,
      calibratedFeeBps: 200,
    },
    resolutionRule: "On-chain settlement",
    programPda: overrides.onchainMarketPda ?? Keypair.generate().publicKey.toBase58(),
    isOnchain: overrides.isOnchain ?? true,
    onchainNetwork: overrides.onchainNetwork ?? "devnet",
    onchainMarketPda:
      overrides.onchainMarketPda ?? Keypair.generate().publicKey.toBase58(),
    onchainEndTs: overrides.onchainEndTs ?? 1797278400,
    onchainEffectiveL: overrides.onchainEffectiveL ?? 4000,
    onchainCollateralVaultUsdc: overrides.onchainCollateralVaultUsdc ?? 2000,
  };
}

// =============================================================================
// 1. pm-AMM exact closed-form inverse proof (commit 028ec55 + quoteBuyExactShares)
// =============================================================================
test("invariant proof: quoteBuyExactShares is the exact inverse of quoteBuyOutcome across 200 random cases", () => {
  const rand = createPrng(20261208);

  for (let i = 0; i < 200; i += 1) {
    const side = i % 2 === 0 ? "YES" : "NO";
    const currentYesProb = 0.005 + rand() * 0.99;
    const activeL = 50 + rand() * 100_000;
    const feeBps = Math.floor(rand() * 1000);
    // Test tiny, medium, and extreme target shares
    const scale = i % 5 === 0 ? 1e-4 : i % 5 === 1 ? 10 : i % 5 === 2 ? 500 : 5000;
    const targetShares = (0.1 + rand()) * scale;

    const exact = quoteBuyExactShares({
      side,
      targetShares,
      currentYesProb,
      activeL,
      feeBps,
    });

    // Forward round-trip through Newton-Raphson quoteBuyOutcome
    const forward = quoteBuyOutcome({
      side,
      usdcIn: exact.usdcIn,
      currentYesProb,
      activeL,
      feeBps,
    });

    const relErr =
      Math.abs(forward.sharesOut - targetShares) / Math.max(1, targetShares);
    assert.ok(
      relErr < 1e-7,
      `Exact inverse round-trip failed (relErr=${relErr}, target=${targetShares}, got=${forward.sharesOut})`
    );
    assert.ok(exact.usdcIn > 0 && Number.isFinite(exact.usdcIn));
    assert.ok(exact.avgPrice >= exact.spotPriceBefore - 1e-12 && exact.avgPrice <= 1 + 1e-12);
    assert.ok(exact.newYesProb >= 0.0001 && exact.newYesProb <= 0.9999);
    assert.ok(
      Math.abs(exact.feeUsdc - exact.usdcIn * (feeBps / 10_000)) < 1e-7 * Math.max(1, exact.usdcIn)
    );
  }

  // Degenerate bounds: dynamicLiquidity and calibrateFromVolatility never emit NaN/negative
  for (const bad of [Number.NaN, -100, 0, Number.POSITIVE_INFINITY]) {
    assert.ok(Number.isFinite(dynamicLiquidity(bad, bad, bad)));
    assert.ok(dynamicLiquidity(bad, bad, bad) >= 0);
    const cal = calibrateFromVolatility(bad, bad);
    assert.ok(cal.recommendedFeeBps >= 25 && cal.recommendedFeeBps <= 120);
    assert.ok(cal.recommendedL0 >= 4000);
  }
});

// =============================================================================
// 2. Counterexample #1 (commit efb879e): reconcileFreeCalls on on-chain $PREDICT markets
// =============================================================================
test("counterexample #1: reconcileFreeCalls settles on-chain $PREDICT markets by liveYes >= 0.5, NOT seed-delta changePct", () => {
  // On-chain BTC market seeded at 20%, moved to 25% -> assetA.changePct = +5.0%, assetB.changePct = -5.0%
  // Market is 25% YES / 75% NO, so at expiry YES MUST LOSE (liveYes < 0.5)!
  const onchainBtc = makeOnchainMarket({
    id: "onchain-devnet-btc56k",
    isOnchain: true,
    yesProb: 0.25,
    assetAChangePct: 5.0,
    assetBChangePct: -5.0,
  });

  // Off-chain CoinGecko SOL vs ETH sprint: SOL +0.40%, ETH +0.15% -> SOL wins even if yesProb hovered near 0.49
  const cgSprint = makeOnchainMarket({
    id: "cg-sol-eth-5m",
    isOnchain: false,
    yesProb: 0.49,
    liveFeed: {
      kind: "tokens",
      dexVenue: "Orca",
      assetA: { symbol: "SOL", name: "Solana", priceUsd: 100, changePct: 0.4, series: [0] },
      assetB: { symbol: "ETH", name: "Ethereum", priceUsd: 2000, changePct: 0.15, series: [0] },
      realizedVolPct: 45,
      fairYesProb: 0.55,
      calibratedFeeBps: 50,
    },
  });

  const marketsById = new Map([
    [onchainBtc.id, onchainBtc],
    [cgSprint.id, cgSprint],
  ]);

  const calls = [
    {
      id: "call-onchain",
      marketId: onchainBtc.id,
      question: onchainBtc.question,
      side: "YES",
      entryProb: 0.25,
      createdAtMs: 1_000,
      expiresAtMs: 2_000,
      status: "open",
    },
    {
      id: "call-cg",
      marketId: cgSprint.id,
      question: "Will SOL outperform ETH?",
      side: "YES",
      entryProb: 0.49,
      createdAtMs: 1_000,
      expiresAtMs: 2_000,
      status: "open",
    },
  ];

  const settled = reconcileFreeCalls(calls, marketsById, 2_500);
  assert.equal(
    settled[0].status,
    "lost",
    "On-chain 25% YES pool must settle NO (YES call lost), NOT YES from +5% seed delta"
  );
  assert.equal(
    settled[1].status,
    "won",
    "Off-chain CoinGecko SOL vs ETH sprint must still settle by assetA.changePct >= assetB.changePct"
  );

  // Idempotency: reconciling already-settled calls returns exact same reference
  assert.strictEqual(reconcileFreeCalls(settled, marketsById, 3_000), settled);
});

// =============================================================================
// 3. Counterexample #2 & #3 (commit efb879e): streak monotonicity, permutation invariance, URL safety
// =============================================================================
test("counterexample #2 & #3: computeStreakStats permutation invariance + NaN timestamps, buildPredictionShareUrl XSS guard", () => {
  const rand = createPrng(991122);

  for (let trial = 0; trial < 60; trial += 1) {
    const n = 1 + Math.floor(rand() * 40);
    const chronological = [];
    for (let i = 0; i < n; i += 1) {
      const r = rand();
      const status = r < 0.2 ? "open" : r < 0.7 ? "won" : "lost";
      chronological.push({
        id: `c-${trial}-${i}`,
        marketId: "m-1",
        question: "Q",
        side: "YES",
        entryProb: 0.5,
        createdAtMs: 1_700_000_000_000 + i * 1000,
        expiresAtMs: 1_700_000_000_000 + i * 1000 + 500,
        status,
        resolvedAtMs: status === "open" ? undefined : 1_700_000_000_000 + i * 1000 + 500,
      });
    }

    // Fisher-Yates shuffle to test out-of-order path vs chronological fast path
    const shuffled = chronological.slice();
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const sChrono = computeStreakStats(chronological);
    const sShuffled = computeStreakStats(shuffled);

    assert.deepEqual(
      sShuffled,
      sChrono,
      "computeStreakStats must be permutation-invariant for distinct resolvedAtMs"
    );
    assert.equal(sChrono.openCount + sChrono.settledCount, n);
    assert.equal(sChrono.wonCount + sChrono.lostCount, sChrono.settledCount);
    assert.ok(sChrono.currentStreak >= 0 && sChrono.currentStreak <= sChrono.bestStreak);
    assert.ok(sChrono.bestStreak <= sChrono.wonCount);
    if (sChrono.settledCount === 0) {
      assert.equal(sChrono.hitRatePct, null);
    } else {
      assert.ok(sChrono.hitRatePct >= 0 && sChrono.hitRatePct <= 100);
    }
  }

  // Corrupted NaN resolvedAtMs must not crash or break invariants
  const corrupted = [
    { id: "a", marketId: "m", question: "q", side: "YES", entryProb: 0.5, createdAtMs: 100, expiresAtMs: 200, status: "won", resolvedAtMs: Number.NaN },
    { id: "b", marketId: "m", question: "q", side: "YES", entryProb: 0.5, createdAtMs: 200, expiresAtMs: 300, status: "won", resolvedAtMs: 300 },
  ];
  const stats = computeStreakStats(corrupted);
  assert.equal(stats.bestStreak, 2);
  assert.equal(stats.currentStreak, 2);

  // Adversarial origin protocol injection must be rejected
  for (const evilOrigin of [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "ftp://evil.example.com",
    "not a url",
  ]) {
    const url = buildPredictionShareUrl({
      marketId: "nba-lal-bos",
      side: "YES",
      origin: evilOrigin,
    });
    assert.ok(
      url.startsWith("https://kindred.jeezlabs.io/?"),
      `Evil origin "${evilOrigin}" must fall back to canonical HTTPS origin (got "${url}")`
    );
  }

  // computeWinPayoff bounds on adversarial inputs
  for (const [stake, shares] of [
    [-10, 50],
    [0, 0],
    [Number.NaN, Number.POSITIVE_INFINITY],
    [0.0001, 100_000],
  ]) {
    const p = computeWinPayoff(stake, shares);
    assert.ok(Number.isFinite(p.profitUsdc) && p.profitUsdc >= 0);
    assert.ok(Number.isFinite(p.roiPct) && p.roiPct >= 0 && p.roiPct <= 99999);
    assert.ok(Number.isFinite(p.multiplier) && p.multiplier >= 0 && p.multiplier <= 999);
  }
});

// =============================================================================
// 4. Counterexample #4: toTokenRawAmount scientific notation & overflow safety
// =============================================================================
test("counterexample #4: toTokenRawAmount always emits pure integer digits even for 1e21 and extreme floats", () => {
  const adversarial = [
    [1e21, 5],
    [1e30, 9],
    [Number.MAX_VALUE, 6],
    [Number.POSITIVE_INFINITY, 6],
    [Number.NaN, 6],
    [-0, 6],
    [-12.34, 6],
    [1e-18, 6],
    [0.000001, 6],
    [999_999_999.123456, 6],
  ];

  for (const [ui, dec] of adversarial) {
    const raw = toTokenRawAmount(ui, dec);
    assert.match(
      raw,
      /^(?:0|[1-9]\d*)$/,
      `toTokenRawAmount(${ui}, ${dec}) produced non-integer "${raw}"`
    );
    const back = fromTokenRawAmount(raw, dec);
    assert.ok(Number.isFinite(back) && back >= 0);
  }

  assert.equal(isValidSolanaPubkey("invalid"), false);
  assert.equal(isValidSolanaPubkey("11111111111111111111111111111111"), true);
});

// =============================================================================
// 5. Counterexample #5: Earn Vault corrupted pool shadowing & zero off-chain TVL bleed (commits 0ee0001, 20428ac)
// =============================================================================
test("counterexample #5: corrupted Earn pool apy=null never shadows valid live pool & off-chain markets never inflate TVL", () => {
  const pools = [
    // Corrupted "Earn" pool with apy: null MUST NOT shadow valid live Jupiter Lend pool
    {
      pool: "broken-earn",
      chain: "Solana",
      project: "jupiter-lend",
      symbol: "USDC",
      poolMeta: "Earn",
      tvlUsd: 999_000_000,
      apy: null,
    },
    {
      pool: "healthy-jup",
      chain: "Solana",
      project: "jupiter-lend",
      symbol: "USDC",
      poolMeta: "Main",
      tvlUsd: 250_000_000,
      apy: 3.85,
      apyBase: 3.85,
    },
  ];

  const parsed = parseDeFiLlamaYieldAdapters(pools);
  assert.equal(parsed.live, true);
  assert.equal(parsed.apyPct, 3.85);
  assert.equal(parsed.primaryAdapter.poolId, "healthy-jup");

  // Off-chain markets with massive volume must contribute 0 to on-chain vault TVL
  const mixed = [
    makeOnchainMarket({ id: "oc-1", isOnchain: true, onchainCollateralVaultUsdc: 1234.5 }),
    makeOnchainMarket({ id: "ref-1", isOnchain: false, volumeUsdc: 99_000_000, onchainCollateralVaultUsdc: 99_000_000 }),
  ];
  const metrics = computeEarnVaultMetrics(mixed, parsed);
  assert.equal(metrics.activePoolCount, 1);
  assert.equal(metrics.totalOnchainVaultTvlUsdc, 1234.5);
});

// =============================================================================
// 6. Historical bug classes (commits 29b26e8, 210a72a): Polymarket matching invariants
// =============================================================================
test("historical bug property (commits 29b26e8, 210a72a): Polymarket orientation flip, Unicode NFKD, and league isolation", () => {
  const makeSportsMarket = (home, away, league) => ({
    id: `sp-${home}-${away}`,
    slug: "sp",
    category: "sports",
    categoryLabel: league,
    status: "live",
    question: `Will ${home} beat ${away}?`,
    lambLabel: `${home} wins`,
    wolfLabel: `${away} wins`,
    yesProb: 0.5,
    initialL: 100000,
    totalDurationSec: 9000,
    remainingSec: 3600,
    feeBps: 35,
    volumeUsdc: 0,
    tradersCount: 0,
    viewersCount: 0,
    history: [],
    recentFills: [],
    liveFeed: {
      kind: "sports",
      league,
      clockLabel: "Q1",
      homeTeam: { name: home, code: home.slice(0, 3).toUpperCase(), score: 0 },
      awayTeam: { name: away, code: away.slice(0, 3).toUpperCase(), score: 0 },
      momentumNote: "",
      playByPlay: [],
      streamLabel: "",
    },
    resolutionRule: "",
    programPda: "pda",
    league,
    startsAtIso: "2026-12-08T18:00:00.000Z",
  });

  const market = makeSportsMarket("Atlético Madrid", "Real Betis", "EPL");
  const forwardPoly = {
    id: "pm-1",
    eventSlug: "epl-atletico-betis-2026-12-08",
    question: "Atletico Madrid vs Real Betis",
    outcomes: ["Atletico Madrid", "Real Betis"],
    outcomePrices: ["0.64", "0.36"],
    volumeNum: 500000,
    sportsMarketType: "moneyline",
    tags: ["epl"],
  };
  const flippedPoly = {
    ...forwardPoly,
    outcomes: ["Real Betis", "Atletico Madrid"],
    outcomePrices: ["0.36", "0.64"],
  };
  const wrongLeaguePoly = {
    ...forwardPoly,
    eventSlug: "nba-atletico-betis-2026-12-08",
    tags: ["nba"],
  };

  const refA = matchPolymarketRef(market, [forwardPoly]);
  const refB = matchPolymarketRef(market, [flippedPoly]);
  const refWrong = matchPolymarketRef(market, [wrongLeaguePoly]);

  assert.equal(refA?.yesProb, 0.64, "Unicode accent 'Atlético' must match ASCII 'Atletico'");
  assert.equal(refB?.yesProb, 0.64, "Flipped Away/Home outcome order must preserve exact YES alignment");
  assert.equal(refWrong, null, "Cross-league Polymarket candidate must be rejected");
});

// =============================================================================
// 7. Historical bug classes (commits 18589b9, 47b68c7): Curation year-rollover, 1-to-1 lobby conservation, & token safety
// =============================================================================
test("historical bug property (commits 18589b9, 47b68c7): curation year-rollover, 1-to-1 grouping conservation, & logo/ticker guards", () => {
  const dec8Sec = Math.floor(Date.UTC(2026, 11, 8, 12, 0, 0) / 1000);

  // December -> November is stale past month (rejected), December -> January is upcoming year (kept!)
  const staleNov = makeOnchainMarket({ id: "stale", question: "Will BTC hit $90,000 in November?" });
  const upcomingJan = makeOnchainMarket({ id: "jan", question: "Will BTC hit $90,000 in January?" });
  assert.equal(evaluateOnchainCuration(staleNov, dec8Sec).keep, false);
  assert.equal(evaluateOnchainCuration(upcomingJan, dec8Sec).keep, true);

  // 1-to-1 lobby grouping membership invariant across randomized mixed markets
  const rand = createPrng(778899);
  for (let t = 0; t < 25; t += 1) {
    const n = 5 + Math.floor(rand() * 25);
    const input = [];
    const assets = ["BTC", "ETH", "SOL", "Gold"];
    for (let i = 0; i < n; i += 1) {
      const a = assets[Math.floor(rand() * assets.length)];
      const k = 100 + Math.floor(rand() * 5) * 25;
      input.push(
        makeOnchainMarket({
          id: `m-${t}-${i}`,
          question: i % 4 === 0 ? `Will Team${i} beat Opp${i}?` : `${a} > $${k} on Dec 14`,
          isOnchain: rand() > 0.3,
          yesProb: 0.1 + rand() * 0.8,
          volumeUsdc: rand() * 10000,
        })
      );
    }

    const grouped = groupMarketsForLobby(input);
    const ranked = rankTrendingLobbyItems(grouped);
    assert.equal(ranked.length, grouped.length);

    // Every input market appears in EXACTLY one output item
    const outputIds = [];
    for (const item of grouped) {
      if (item.kind === "single") outputIds.push(item.market.id);
      else for (const r of item.rows) outputIds.push(r.market.id);
    }
    assert.deepEqual(
      outputIds.slice().sort(),
      input.map((m) => m.id).sort(),
      "groupMarketsForLobby must preserve exact 1-to-1 market membership"
    );

    // detectRangePairs invariant: every pair has strikeLow < strikeHigh, same asset, same network
    const rangePairs = detectRangePairs(input);
    for (const pair of rangePairs) {
      assert.ok(pair.strikeLow < pair.strikeHigh);
      assert.equal(pair.lowMarket.onchainNetwork, pair.highMarket.onchainNetwork);
      const quote = quoteRangeTicket({
        lowMarket: pair.lowMarket,
        highMarket: pair.highMarket,
        unitsUsdc: 25,
      });
      assert.equal(quote.liquidationRisk, false);
      assert.ok(Math.abs(quote.guaranteedFloorUsdc - 25) < 1e-6);
      assert.ok(Math.abs(quote.rangeWinPayoutUsdc - 50) < 1e-6);
    }
  }

  // Logo URL & ticker hygiene guards (commit 47b68c7)
  assert.equal(sanitizeLogoUrl("javascript:alert(1)"), undefined);
  assert.equal(sanitizeLogoUrl("http://insecure.example/logo.png"), undefined);
  assert.equal(sanitizeLogoUrl("data:image/svg+xml,<svg/>"), undefined);
  assert.equal(
    sanitizeLogoUrl("https://a.espncdn.com/i/teamlogos/nba/500/lal.png"),
    "https://a.espncdn.com/i/teamlogos/nba/500/lal.png"
  );
  assert.equal(isCleanTokenSymbol("SOL", "Solana"), true);
  assert.equal(isCleanTokenSymbol("SH1T", "Sh1tcoin"), false);
});
