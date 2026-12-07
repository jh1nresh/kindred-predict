import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPredictionShareUrl,
  buildShareSlipCopy,
  computeStreakStats,
  computeWinPayoff,
  reconcileFreeCalls,
} from "../src/lib/predictions.ts";

test("computeWinPayoff: exact payoff math and finite bounds on edge/malformed inputs", () => {
  const normal = computeWinPayoff(25, 139.25);
  assert.equal(normal.stakeUsdc, 25);
  assert.equal(normal.payoutUsdc, 139.25);
  assert.equal(normal.profitUsdc, 114.25);
  assert.ok(Math.abs(normal.multiplier - 5.57) < 1e-6);
  assert.ok(Math.abs(normal.roiPct - 457) < 1e-6);

  // Zero, negative, NaN, Infinity never produce NaN or negative profit
  for (const [stake, shares] of [
    [0, 0],
    [-10, 5],
    [Number.NaN, Number.POSITIVE_INFINITY],
    [100, 50],
  ]) {
    const res = computeWinPayoff(stake, shares);
    assert.ok(Number.isFinite(res.payoutUsdc) && res.payoutUsdc >= 0);
    assert.ok(Number.isFinite(res.profitUsdc) && res.profitUsdc >= 0);
    assert.ok(Number.isFinite(res.roiPct) && res.roiPct >= 0);
    assert.ok(Number.isFinite(res.multiplier) && res.multiplier >= 0);
  }
});

test("computeStreakStats: chronological streak calculation and zero-state honesty", () => {
  const empty = computeStreakStats([]);
  assert.deepEqual(empty, {
    openCount: 0,
    wonCount: 0,
    lostCount: 0,
    settledCount: 0,
    currentStreak: 0,
    bestStreak: 0,
    hitRatePct: null,
  });

  // Unsorted timestamps: win(100), win(200), win(300), loss(400), win(500), win(600), open(700)
  const calls = [
    { id: "c5", marketId: "m5", question: "q5", side: "YES", entryProb: 0.5, createdAtMs: 500, expiresAtMs: 550, status: "won", resolvedAtMs: 550 },
    { id: "c1", marketId: "m1", question: "q1", side: "YES", entryProb: 0.5, createdAtMs: 100, expiresAtMs: 150, status: "won", resolvedAtMs: 150 },
    { id: "c4", marketId: "m4", question: "q4", side: "NO", entryProb: 0.4, createdAtMs: 400, expiresAtMs: 450, status: "lost", resolvedAtMs: 450 },
    { id: "c3", marketId: "m3", question: "q3", side: "YES", entryProb: 0.6, createdAtMs: 300, expiresAtMs: 350, status: "won", resolvedAtMs: 350 },
    { id: "c7", marketId: "m7", question: "q7", side: "NO", entryProb: 0.3, createdAtMs: 700, expiresAtMs: 900, status: "open" },
    { id: "c2", marketId: "m2", question: "q2", side: "NO", entryProb: 0.5, createdAtMs: 200, expiresAtMs: 250, status: "won", resolvedAtMs: 250 },
    { id: "c6", marketId: "m6", question: "q6", side: "YES", entryProb: 0.5, createdAtMs: 600, expiresAtMs: 650, status: "won", resolvedAtMs: 650 },
  ];

  const stats = computeStreakStats(calls);
  assert.equal(stats.openCount, 1);
  assert.equal(stats.wonCount, 5);
  assert.equal(stats.lostCount, 1);
  assert.equal(stats.settledCount, 6);
  assert.equal(stats.bestStreak, 3);
  assert.equal(stats.currentStreak, 2);
  assert.equal(stats.hitRatePct, 83);
});

test("reconcileFreeCalls: settles expired calls deterministically and preserves reference when unchanged", () => {
  const openCalls = [
    {
      id: "call-1",
      marketId: "cg-sol-eth",
      question: "Will SOL outperform ETH?",
      side: "YES",
      entryProb: 0.52,
      createdAtMs: 1000,
      expiresAtMs: 2000,
      status: "open",
    },
    {
      id: "call-2",
      marketId: "sol-67",
      question: "SOL > $67",
      side: "NO",
      entryProb: 0.25,
      createdAtMs: 1000,
      expiresAtMs: 9000,
      status: "open",
    },
  ];

  const marketsById = new Map([
    [
      "cg-sol-eth",
      {
        id: "cg-sol-eth",
        yesProb: 0.61,
        liveFeed: {
          kind: "tokens",
          assetA: { symbol: "SOL", changePct: 0.4 },
          assetB: { symbol: "ETH", changePct: -0.1 },
        },
      },
    ],
    [
      "sol-67",
      {
        id: "sol-67",
        yesProb: 0.22,
        liveFeed: { kind: "tokens", assetA: { changePct: 0 }, assetB: { changePct: 0 } },
      },
    ],
  ]);

  // Before expiry: identity preserved
  const unchanged = reconcileFreeCalls(openCalls, marketsById, 1500);
  assert.equal(unchanged, openCalls);

  // After call-1 expires: call-1 resolves to won, call-2 stays open
  const updated = reconcileFreeCalls(openCalls, marketsById, 2500);
  assert.notEqual(updated, openCalls);
  assert.equal(updated[0].status, "won");
  assert.equal(updated[0].resolvedAtMs, 2500);
  assert.equal(updated[1].status, "open");
});

test("buildPredictionShareUrl and buildShareSlipCopy: clean deep links and honest payout/streak copy", () => {
  const url = buildPredictionShareUrl({
    marketId: "onchain-abc",
    side: "YES",
    stakeUsdc: 25,
    origin: "https://kindred.jeezlabs.io/",
  });
  assert.equal(url, "https://kindred.jeezlabs.io/?market=onchain-abc&side=YES&stake=25");

  const paid = buildShareSlipCopy({
    marketId: "onchain-abc",
    question: "SOL > $67 on Dec 9",
    side: "YES",
    entrySideProb: 0.18,
    stakeUsdc: 25,
    payoutUsdc: 138.89,
    origin: "https://kindred.jeezlabs.io",
  });
  assert.ok(paid.text.includes("18.0¢"));
  assert.ok(paid.text.includes("5.56×"));
  assert.ok(paid.text.includes("$25.00 to win $138.89"));
  assert.ok(paid.xIntentUrl.startsWith("https://x.com/intent/tweet?"));

  const free = buildShareSlipCopy({
    marketId: "cg-sol-eth",
    question: "Will SOL outperform ETH in the 5m micro-sprint?",
    side: "NO",
    entrySideProb: 0.46,
    isFreeCall: true,
    currentStreak: 4,
    origin: "https://kindred.jeezlabs.io",
  });
  assert.ok(free.text.includes("4-call streak"));
  assert.ok(!free.url.includes("stake="));
});
