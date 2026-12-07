import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateOnchainCuration,
  getItemTrendingScore,
  groupMarketsForLobby,
  parsePriceTargetQuestion,
  rankTrendingLobbyItems,
  selectTrendingItem,
} from "../src/lib/market-groups.ts";

const DEC_6_2026_SEC = Math.floor(Date.UTC(2026, 11, 6, 12, 0, 0) / 1000);
const NOV_15_2026_SEC = Math.floor(Date.UTC(2026, 10, 15, 12, 0, 0) / 1000);

function makeMockMarket(overrides) {
  return {
    id: overrides.id,
    slug: overrides.id,
    category: "tokens",
    categoryLabel: "On-chain Devnet",
    status: "live",
    question: overrides.question,
    lambLabel: "YES",
    wolfLabel: "NO",
    yesProb: overrides.yesProb ?? 0.3,
    change24hPct: 0,
    initialL: 1000,
    totalDurationSec: 86400,
    remainingSec: overrides.remainingSec ?? 3600,
    feeBps: 200,
    volumeUsdc: overrides.volumeUsdc ?? 2000,
    tradersCount: 1,
    viewersCount: 0,
    history: [{ t: "Now", yesProb: 0.3 }],
    recentFills: [],
    liveFeed: {
      kind: "tokens",
      dexVenue: "pm-AMM",
      assetA: { symbol: "YES", name: "YES", priceUsd: 0.3, changePct: 0, series: [0] },
      assetB: { symbol: "NO", name: "NO", priceUsd: 0.7, changePct: 0, series: [0] },
      realizedVolPct: 45,
      fairYesProb: 0.3,
      calibratedFeeBps: 200,
    },
    resolutionRule: "On-chain",
    programPda: "pda",
    isOnchain: overrides.isOnchain ?? true,
    onchainEndTs: overrides.onchainEndTs,
    onchainCollateralVaultUsdc: overrides.volumeUsdc ?? 2000,
  };
}

test("market-groups: groups multi-date SOL and multi-strike BTC pools into Polymarket-style event cards", () => {
  const input = [
    makeMockMarket({ id: "sol-14", question: "SOL > $67 on Dec 14 20:00 UTC", yesProb: 0.26, volumeUsdc: 3500, onchainEndTs: 1797278400 }),
    makeMockMarket({ id: "sol-09", question: "SOL > $67 on Dec 9 20:00 UTC", yesProb: 0.19, volumeUsdc: 4500, onchainEndTs: 1796846400 }),
    makeMockMarket({ id: "btc-56", question: "BTC > $56,000 on Dec 14 20:00 UTC", yesProb: 0.17, volumeUsdc: 4800, onchainEndTs: 1797278400 }),
    makeMockMarket({ id: "btc-50", question: "BTC > $50,500 on Dec 17 20:00 UTC", yesProb: 0.27, volumeUsdc: 3100, onchainEndTs: 1797537600 }),
    makeMockMarket({ id: "p0-tvl", question: "Will Project 0 TVL be above $58.8M on 31 Dec 2026?", yesProb: 0.5, volumeUsdc: 2000 }),
    makeMockMarket({ id: "nhl-1", question: "Will the Bruins beat the Red Wings?", yesProb: 0.61, volumeUsdc: 0, isOnchain: false }),
  ];

  const grouped = groupMarketsForLobby(input);
  assert.equal(grouped.length, 4, "Should collapse 6 markets into 2 multi-option groups + 2 singles");

  const solGroup = grouped.find((g) => g.kind === "group" && g.asset === "SOL");
  assert.ok(solGroup && solGroup.kind === "group");
  assert.equal(solGroup.title, "SOL > $67 by…");
  assert.equal(solGroup.rows.length, 2);
  assert.equal(solGroup.rows[0].shortLabel, "Dec 9", "Rows should be sorted chronologically");
  assert.equal(solGroup.rows[1].shortLabel, "Dec 14");
  assert.equal(solGroup.totalVolumeUsdc, 8000);

  const btcGroup = grouped.find((g) => g.kind === "group" && g.asset === "BTC");
  assert.ok(btcGroup && btcGroup.kind === "group");
  assert.equal(btcGroup.title, "BTC price targets");
  assert.equal(btcGroup.rows.length, 2);
  assert.ok(btcGroup.rows[0].shortLabel.includes("$56,000"));

  // Exact 1-to-1 preservation invariant
  const outputIds = grouped.flatMap((item) =>
    item.kind === "single" ? [item.market.id] : item.rows.map((r) => r.market.id)
  );
  assert.equal(outputIds.length, input.length);
  assert.deepEqual(new Set(outputIds), new Set(input.map((m) => m.id)));

  // Trending picks highest-TVL on-chain group (SOL $8,000 > BTC $7,900)
  const trending = selectTrendingItem(grouped);
  assert.ok(trending && trending.id === solGroup.id);
});

test("market-groups: single-occurrence price market stays a single card and non-price questions return null", () => {
  assert.equal(parsePriceTargetQuestion("Will the Bruins beat the Red Wings?"), null);
  assert.equal(parsePriceTargetQuestion("SOL > $0 on Dec 10"), null);

  const solo = [makeMockMarket({ id: "gold-1", question: "Gold > $3,825 on Dec 17 20:00 UTC", volumeUsdc: 1200 })];
  const grouped = groupMarketsForLobby(solo);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].kind, "single");
});

test("parsePriceTargetQuestion: supports Unicode ≥/≤, at <date>, and ISO date normalization", () => {
  const sol52 = parsePriceTargetQuestion("SOL ≥ $52 at 2026-12-17");
  assert.deepEqual(sol52, {
    asset: "SOL",
    operator: ">=",
    strikeText: "$52",
    strikeValue: 52,
    dateLabel: "Dec 17",
  });

  const sol545 = parsePriceTargetQuestion("SOL ≥ $54.5 at 2026-12-17");
  assert.deepEqual(sol545, {
    asset: "SOL",
    operator: ">=",
    strikeText: "$54.5",
    strikeValue: 54.5,
    dateLabel: "Dec 17",
  });

  const solLeq = parsePriceTargetQuestion("SOL ≤ $48 at 2026-12-07");
  assert.deepEqual(solLeq, {
    asset: "SOL",
    operator: "<=",
    strikeText: "$48",
    strikeValue: 48,
    dateLabel: "Dec 7",
  });

  const isoWithTime = parsePriceTargetQuestion("BTC >= $50,500 at 2026-12-17T20:00:00Z");
  assert.equal(isoWithTime?.dateLabel, "Dec 17");
  assert.equal(isoWithTime?.strikeValue, 50500);

  const gold = parsePriceTargetQuestion("Gold > $3,625 on Dec 14 20:00 UTC");
  assert.equal(gold?.asset, "Gold");
  assert.equal(gold?.dateLabel, "Dec 14");
});

test("market-groups: groups mixed SOL > $67 and SOL ≥ $52 / $54.5 at 2026-12-17 cleanly with 1-to-1 preservation", () => {
  const input = [
    makeMockMarket({ id: "sol-07", question: "SOL > $67 on Dec 7 20:00 UTC", volumeUsdc: 1800, onchainEndTs: 1796673600 }),
    makeMockMarket({ id: "sol-09", question: "SOL > $67 on Dec 9 20:00 UTC", volumeUsdc: 2200, onchainEndTs: 1796846400 }),
    makeMockMarket({ id: "sol-11", question: "SOL > $67 on Dec 11 20:00 UTC", volumeUsdc: 2100, onchainEndTs: 1797019200 }),
    makeMockMarket({ id: "sol-14", question: "SOL > $67 on Dec 14 20:00 UTC", volumeUsdc: 2500, onchainEndTs: 1797278400 }),
    makeMockMarket({ id: "sol-17", question: "SOL > $67 on Dec 17 20:00 UTC", volumeUsdc: 2900, onchainEndTs: 1797537600 }),
    makeMockMarket({ id: "sol-52", question: "SOL ≥ $52 at 2026-12-17", volumeUsdc: 1500, onchainEndTs: 1797465600 }),
    makeMockMarket({ id: "sol-545", question: "SOL ≥ $54.5 at 2026-12-17", volumeUsdc: 1600, onchainEndTs: 1797465600 }),
    makeMockMarket({ id: "sol-eth", question: "SOL/ETH ratio closes above 0.08", volumeUsdc: 900 }),
  ];

  const grouped = groupMarketsForLobby(input);
  assert.equal(grouped.length, 2, "7 SOL price pools collapse into 1 group + 1 ratio single");

  const solGroup = grouped.find((item) => item.kind === "group" && item.asset === "SOL");
  assert.ok(solGroup && solGroup.kind === "group");
  assert.equal(solGroup.title, "SOL price targets");
  assert.equal(solGroup.subtitle, "7 price & date pools");
  assert.deepEqual(
    solGroup.rows.map((r) => r.shortLabel),
    [
      "> $67 · Dec 7",
      "> $67 · Dec 9",
      "> $67 · Dec 11",
      "> $67 · Dec 14",
      ">= $52 · Dec 17",
      ">= $54.5 · Dec 17",
      "> $67 · Dec 17",
    ]
  );

  // Exact 1-to-1 membership preservation
  const outputIds = grouped.flatMap((item) =>
    item.kind === "single" ? [item.market.id] : item.rows.map((r) => r.market.id)
  );
  assert.equal(outputIds.length, input.length);
  assert.deepEqual(new Set(outputIds), new Set(input.map((m) => m.id)));
});

test("evaluateOnchainCuration: keeps clean continuous-diffusion Devnet pools and rejects junk/macro/stale pools", () => {
  const keptQuestions = [
    "SOL > $67 on Dec 7 20:00 UTC",
    "SOL > $67 on Dec 9 20:00 UTC",
    "SOL > $67 on Dec 11 20:00 UTC",
    "SOL > $67 on Dec 14 20:00 UTC",
    "SOL > $67 on Dec 17 20:00 UTC",
    "SOL ≥ $52 at 2026-12-17",
    "SOL ≥ $54.5 at 2026-12-17",
    "BTC > $50,500 on Dec 17 20:00 UTC",
    "BTC > $56,000 on Dec 14 20:00 UTC",
    "ETH > $1,550 on Dec 14 20:00 UTC",
    "Gold > $3,625 on Dec 14 20:00 UTC",
    "Gold > $3,825 on Dec 17 20:00 UTC",
    "SOL/ETH ratio closes above 0.08",
    "BTC trades above $150k before 2027",
    "Will Project 0 TVL be above $58.8M on 31 Dec 2026?",
    "WSOP Paradise: Negreanu reaches Final Table?",
    // Counterexample: "latest" contains substring "test" and must NOT false-positive
    "Will latest SOL price exceed $100 on Dec 20?",
    // Counterexample: upcoming January without explicit year during December is NOT stale
    "Will SOL DEX volume cross $50B in January?",
    // Counterexample: explicit future year November 2027 is NOT stale
    "Will MetaDAO Dex volume cross $30M in November 2027?",
  ];

  for (const question of keptQuestions) {
    const decision = evaluateOnchainCuration(
      makeMockMarket({ id: `keep-${question}`, question, isOnchain: true }),
      DEC_6_2026_SEC
    );
    assert.equal(
      decision.keep,
      true,
      `Expected KEEP for "${question}", got REJECT (${decision.reason})`
    );
    assert.ok(decision.reason.length > 0);
  }

  const rejectedQuestions = [
    "EXITRA demo: SOL > $100 on Dec 15",
    "EXITRA demo market",
    "demo: BTC > $60,000 on Dec 15",
    "test SOL > $70 on Dec 15",
    "mock ETH > $2,000 on Dec 15",
    "Above $3.00",
    "Below $1.25",
    "> $100 on Dec 17",
    "Blue wins the set",
    "Will $PREDICT power every market in Sovereign by Jan 2027?",
    "Fed cuts rates at the December meeting",
    "Will FOMC lower interest rate by 25bps?",
    "US CPI prints above 3.0%",
    "Will the president win the 2028 election?",
    "Will MetaDAO Dex volume cross $30M in November month ?",
    "SOL ≥ $52 at 2026-11-17",
    "Hello world",
    "",
  ];

  for (const question of rejectedQuestions) {
    const decision = evaluateOnchainCuration(
      makeMockMarket({ id: `rej-${question}`, question, isOnchain: true }),
      DEC_6_2026_SEC
    );
    assert.equal(
      decision.keep,
      false,
      `Expected REJECT for "${question}", got KEEP (${decision.reason})`
    );
    assert.ok(decision.reason.length > 0);
  }

  // Same November question IS kept when evaluated during November
  const novInNov = evaluateOnchainCuration(
    makeMockMarket({
      id: "metadao-nov",
      question: "Will MetaDAO Dex volume cross $30M in November month ?",
      isOnchain: true,
    }),
    NOV_15_2026_SEC
  );
  assert.equal(novInNov.keep, true, "November question should be kept during November");
});

test("evaluateOnchainCuration: always keeps user-created custom-* and non-onchain markets and never throws", () => {
  const customMarket = makeMockMarket({
    id: "custom-user-1",
    question: "Blue wins the set",
    isOnchain: true,
  });
  assert.equal(evaluateOnchainCuration(customMarket, DEC_6_2026_SEC).keep, true);

  const customBare = makeMockMarket({
    id: "custom-user-2",
    question: "Above $3.00",
    isOnchain: true,
  });
  assert.equal(evaluateOnchainCuration(customBare, DEC_6_2026_SEC).keep, true);

  const nonOnchain = makeMockMarket({
    id: "espn-nhl-1",
    question: "Will the Bruins beat the Red Wings?",
    isOnchain: false,
  });
  assert.equal(evaluateOnchainCuration(nonOnchain, DEC_6_2026_SEC).keep, true);

  // Defensive: malformed input must never throw
  const malformed = { id: undefined, question: undefined, isOnchain: true };
  const decision = evaluateOnchainCuration(malformed, Number.NaN);
  assert.equal(decision.keep, false);
  assert.equal(typeof decision.reason, "string");
});

test("rankTrendingLobbyItems: deterministic, immutable, 1-to-1 preserving, and prioritizes live/high-TVL items", () => {
  const markets = [
    makeMockMarket({
      id: "paper-low",
      question: "Paper low-activity market",
      yesProb: 0.96,
      volumeUsdc: 0,
      isOnchain: false,
    }),
    makeMockMarket({
      id: "onchain-high-1",
      question: "SOL > $67 on Dec 14 20:00 UTC",
      yesProb: 0.48,
      volumeUsdc: 18500,
      isOnchain: true,
      onchainEndTs: 1797278400,
    }),
    makeMockMarket({
      id: "onchain-high-2",
      question: "SOL > $67 on Dec 17 20:00 UTC",
      yesProb: 0.52,
      volumeUsdc: 14200,
      isOnchain: true,
      onchainEndTs: 1797537600,
    }),
    {
      ...makeMockMarket({
        id: "cg-sprint",
        question: "Will SOL outperform ETH in the 5m micro-sprint?",
        yesProb: 0.51,
        volumeUsdc: 85_000_000,
        isOnchain: false,
      }),
      dataSource: "coingecko",
    },
    {
      ...makeMockMarket({
        id: "espn-live",
        question: "Will the Celtics beat the Knicks?",
        yesProb: 0.53,
        volumeUsdc: 0,
        isOnchain: false,
      }),
      category: "sports",
      status: "live",
      externalRef: { venue: "Polymarket", yesProb: 0.52, volumeUsd: 2_400_000 },
    },
  ];

  const grouped = groupMarketsForLobby(markets);
  const snapshotIds = grouped.map((g) => g.id);
  const ranked = rankTrendingLobbyItems(grouped);

  // Immutability & 1-to-1 preservation
  assert.deepEqual(grouped.map((g) => g.id), snapshotIds, "Input array must not be mutated");
  assert.equal(ranked.length, grouped.length);
  assert.deepEqual(new Set(ranked.map((r) => r.id)), new Set(snapshotIds));

  // Scores are finite and monotonically non-increasing
  for (let i = 0; i < ranked.length; i += 1) {
    const s = getItemTrendingScore(ranked[i]);
    assert.ok(Number.isFinite(s), "Trending score must always be finite");
    if (i > 0) {
      assert.ok(
        getItemTrendingScore(ranked[i - 1]) >= s - 1e-9,
        "Ranked items must be ordered descending by score"
      );
    }
  }

  // Zero-volume 96%-settled paper market must rank last
  assert.equal(ranked[ranked.length - 1].id, "paper-low");

  // Determinism across arbitrary input permutations
  const reversedRanked = rankTrendingLobbyItems([...grouped].reverse());
  assert.deepEqual(
    reversedRanked.map((r) => r.id),
    ranked.map((r) => r.id),
    "Trending rank must be invariant to input order"
  );
});
