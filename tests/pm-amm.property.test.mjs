import test from "node:test";
import assert from "node:assert/strict";
import {
  calibrateFromVolatility,
  dynamicLiquidity,
  normalCdf,
  normalInvCdf,
  normalPdf,
  quoteBuyOutcome,
  reservesAtZ,
} from "../src/lib/pm-amm.ts";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Independent 64-iteration reference bisection solver on dimensionless gY(z) = phi(z) + z * Phi(z) */
function referenceBisectionQuote({ side, usdcIn, currentYesProb, activeL, feeBps = 35 }) {
  const pYes = Math.min(0.999, Math.max(0.001, currentYesProb));
  const safeFeeBps = Math.min(9999, Math.max(0, feeBps));
  const netIn = usdcIn * (1 - safeFeeBps / 10000);
  const L = Math.max(50, activeL);
  const z0 = normalInvCdf(pYes);
  const w0 = side === "YES" ? z0 : -z0;
  const g0 = normalPdf(w0) + w0 * normalCdf(w0);
  const target = g0 + netIn / L;

  let lo = w0;
  let hi = Math.max(w0 + netIn / L, target + 1);
  while (normalPdf(hi) + hi * normalCdf(hi) < target) {
    hi = hi * 2 + 1;
  }
  for (let i = 0; i < 64; i += 1) {
    const mid = 0.5 * (lo + hi);
    if (normalPdf(mid) + mid * normalCdf(mid) < target) lo = mid;
    else hi = mid;
  }
  const w1 = 0.5 * (lo + hi);
  const dz = Math.max(netIn / L, w1 - w0);
  const z1 = side === "YES" ? z0 + dz : z0 - dz;
  const sharesOut = Math.max(netIn, L * dz);
  const newYesProb = Math.min(0.9999, Math.max(0.0001, normalCdf(z1)));
  return {
    sharesOut,
    avgPrice: Math.min(1, netIn / sharesOut),
    newYesProb,
  };
}

function gaussianInvariantResidual(x, y, L) {
  const diff = y - x;
  const u = diff / L;
  return Math.abs(diff * normalCdf(u) + L * normalPdf(u) - y);
}

test("pm-AMM counterexamples: concrete bugs caught and fixed permanently", () => {
  // CE1: Huge trade on small L with fee must never produce avgPrice > 1
  const ce1 = quoteBuyOutcome({
    side: "YES",
    usdcIn: 1e6,
    currentYesProb: 0.5,
    activeL: 50,
    feeBps: 35,
  });
  assert.ok(ce1.avgPrice > 0 && ce1.avgPrice <= 1, `Expected avgPrice in (0,1], got ${ce1.avgPrice}`);
  assert.ok(ce1.sharesOut >= ce1.usdcIn - ce1.feeUsdc);

  // CE2: Tiny trade on huge L must not suffer catastrophic cancellation (was 227x wrong!)
  const ce2 = quoteBuyOutcome({
    side: "YES",
    usdcIn: 1e-6,
    currentYesProb: 0.5,
    activeL: 1e9,
    feeBps: 0,
  });
  assert.ok(
    Math.abs(ce2.sharesOut - 2e-6) / 2e-6 < 1e-6,
    `Expected ~2e-6 shares for $1e-6 at 50c, got ${ce2.sharesOut}`
  );
  assert.ok(Math.abs(ce2.avgPrice - 0.5) < 1e-6, `Expected avgPrice ~0.5, got ${ce2.avgPrice}`);

  // CE3: Extreme probabilities p = 0.001 and p = 0.999 must not be distorted to 0.015/0.985
  const ce3Low = quoteBuyOutcome({
    side: "YES",
    usdcIn: 10,
    currentYesProb: 0.001,
    activeL: 10_000,
    feeBps: 0,
  });
  assert.equal(ce3Low.spotPriceBefore, 0.001);
  assert.ok(ce3Low.avgPrice >= 0.001 && ce3Low.avgPrice <= 1);
  assert.ok(ce3Low.newYesProb >= 0.001);

  const ce3High = quoteBuyOutcome({
    side: "YES",
    usdcIn: 10,
    currentYesProb: 0.999,
    activeL: 10_000,
    feeBps: 0,
  });
  assert.equal(ce3High.spotPriceBefore, 0.999);
  assert.ok(ce3High.avgPrice >= 0.999 && ce3High.avgPrice <= 1);
  assert.ok(ce3High.newYesProb >= 0.999);

  // CE4: High feeBps up to 9999 must still preserve 0 < avgPrice <= 1 and sharesOut >= netIn
  const ce4 = quoteBuyOutcome({
    side: "NO",
    usdcIn: 1000,
    currentYesProb: 0.5,
    activeL: 10_000,
    feeBps: 9999,
  });
  const netIn4 = 1000 * (1 - 9999 / 10000);
  assert.ok(ce4.sharesOut >= netIn4);
  assert.ok(ce4.avgPrice > 0 && ce4.avgPrice <= 1);

  // CE5: Massive trade on L = 1e9 must satisfy Paradigm Gaussian invariant residual < 1e-6
  const L5 = 1e9;
  const ce5 = quoteBuyOutcome({
    side: "YES",
    usdcIn: 1e9,
    currentYesProb: 0.5,
    activeL: L5,
    feeBps: 0,
  });
  const z0 = normalInvCdf(0.5);
  const { xYes: x0, yNo: y0 } = reservesAtZ(z0, L5);
  const y1 = y0 + ce5.usdcIn;
  const x1 = x0 - (ce5.sharesOut - ce5.usdcIn);
  const res5 = gaussianInvariantResidual(x1, y1, L5);
  assert.ok(res5 < 1e-6, `Gaussian invariant residual too large: ${res5}`);

  // CE6: Non-finite / non-positive guards on helpers
  assert.deepEqual(reservesAtZ(-5, -5), { xYes: 0, yNo: 0 });
  assert.deepEqual(reservesAtZ(0, 0), { xYes: 0, yNo: 0 });
  assert.deepEqual(reservesAtZ(Number.NaN, 1000), { xYes: 0, yNo: 0 });
  assert.equal(normalCdf(0), 0.5);
  assert.equal(normalCdf(Number.NaN), 0.5);
  assert.equal(normalCdf(Infinity), 1);
  assert.equal(normalCdf(-Infinity), 0);
  assert.equal(normalInvCdf(Number.NaN), 0);
  assert.equal(normalPdf(Number.NaN), 0);
  assert.equal(normalPdf(Infinity), 0);
});

test("pm-AMM property (1,200 seeded cases): Gaussian invariant, bounds, monotonicity & symmetry", () => {
  const rng = mulberry32(13372026);
  const CASES = 1200;

  for (let i = 0; i < CASES; i += 1) {
    const side = rng() < 0.5 ? "YES" : "NO";
    const usdcIn = Math.pow(10, -6 + rng() * 15); // 1e-6 .. 1e9
    const currentYesProb = 0.001 + rng() * 0.998; // 0.001 .. 0.999
    const activeL =
      i % 25 === 0
        ? 0
        : i % 25 === 1
          ? -5
          : Math.pow(10, 1.7 + rng() * 7.3); // ~50 .. 1e9
    const feeBps = i % 20 === 0 ? 0 : i % 20 === 1 ? 9999 : Math.floor(rng() * 10000);

    const q = quoteBuyOutcome({ side, usdcIn, currentYesProb, activeL, feeBps });

    // 1. All fields strictly finite
    for (const [key, val] of Object.entries(q)) {
      if (key === "side") continue;
      assert.ok(Number.isFinite(val), `Case ${i}: ${key} not finite (${val})`);
    }

    // 2. Core economic bounds: 0 < avgPrice <= 1, sharesOut >= netIn
    const netIn = usdcIn - q.feeUsdc;
    assert.ok(q.sharesOut >= netIn - 1e-12 * Math.max(1, netIn), `Case ${i}: sharesOut < netIn`);
    assert.ok(q.avgPrice > 0 && q.avgPrice <= 1, `Case ${i}: avgPrice ${q.avgPrice} out of (0, 1]`);
    assert.ok(
      q.avgPrice >= q.spotPriceBefore - 1e-12,
      `Case ${i}: avgPrice ${q.avgPrice} < spotPriceBefore ${q.spotPriceBefore}`
    );
    assert.ok(q.spotPriceAfter >= q.spotPriceBefore - 1e-12, `Case ${i}: negative price impact`);
    assert.ok(q.priceImpactPct >= 0, `Case ${i}: negative priceImpactPct`);

    // 3. Paradigm Gaussian invariant residual at reservesAtZ(z, L) and post-trade state
    const effL = Math.max(50, activeL);
    const z0 = normalInvCdf(currentYesProb);
    const r0 = reservesAtZ(z0, effL);
    const res0 = gaussianInvariantResidual(r0.xYes, r0.yNo, effL);
    assert.ok(res0 < 1e-6, `Case ${i}: pre-trade invariant residual ${res0}`);

    // Post-trade reserves (check when netIn is representable above float64 ULP of reserves)
    const swapOut = q.sharesOut - netIn;
    const x1 = side === "YES" ? Math.max(0, r0.xYes - swapOut) : r0.xYes + netIn;
    const y1 = side === "YES" ? r0.yNo + netIn : Math.max(0, r0.yNo - swapOut);
    const scale = Math.max(effL, x1, y1);
    const res1 = gaussianInvariantResidual(x1, y1, effL);
    const tol = Math.max(1e-6, scale * 1e-13);
    assert.ok(
      res1 < tol,
      `Case ${i}: post-trade invariant residual ${res1} >= ${tol} (L=${effL}, usdcIn=${usdcIn}, p=${currentYesProb})`
    );

    // 4. Strict monotonicity in trade size (2x larger order => more shares, >= avgPrice, >= spotPriceAfter)
    const qBigger = quoteBuyOutcome({
      side,
      usdcIn: usdcIn * 2,
      currentYesProb,
      activeL,
      feeBps,
    });
    assert.ok(qBigger.sharesOut > q.sharesOut, `Case ${i}: sharesOut not strictly increasing`);
    assert.ok(
      qBigger.avgPrice >= q.avgPrice - 1e-12,
      `Case ${i}: avgPrice decreased on larger trade`
    );
    assert.ok(
      qBigger.spotPriceAfter >= q.spotPriceAfter - 1e-12,
      `Case ${i}: spotPriceAfter decreased on larger trade`
    );

    // 5. Exact YES/NO symmetry at complementary probability
    if (i < 400) {
      const oppSide = side === "YES" ? "NO" : "YES";
      const qSym = quoteBuyOutcome({
        side: oppSide,
        usdcIn,
        currentYesProb: 1 - currentYesProb,
        activeL,
        feeBps,
      });
      const relSharesDiff = Math.abs(q.sharesOut - qSym.sharesOut) / Math.max(1e-12, q.sharesOut);
      assert.ok(relSharesDiff < 1e-9, `Case ${i}: YES/NO symmetry shares diff ${relSharesDiff}`);
      assert.ok(
        Math.abs(q.avgPrice - qSym.avgPrice) < 1e-9,
        `Case ${i}: YES/NO symmetry avgPrice diff`
      );
    }
  }
});

test("pm-AMM equivalence (1,000 random inputs): safeguarded Newton-Raphson matches reference bisection (< 1e-9)", () => {
  const rng = mulberry32(987654321);
  let maxSharesRelDiff = 0;
  let maxAvgPriceDiff = 0;
  let maxProbDiff = 0;

  for (let i = 0; i < 1000; i += 1) {
    const activeL = Math.pow(10, 2 + rng() * 3); // 100 .. 100,000
    const usdcIn = Math.pow(10, rng() * 5); // 1 .. 100,000 (delta >= 1e-5 so reference bisection has < 1e-11 ULP noise)
    const input = {
      side: rng() < 0.5 ? "YES" : "NO",
      usdcIn,
      currentYesProb: 0.005 + rng() * 0.99,
      activeL,
      feeBps: Math.floor(rng() * 500),
    };
    const fast = quoteBuyOutcome(input);
    const ref = referenceBisectionQuote(input);

    const sharesRelDiff = Math.abs(fast.sharesOut - ref.sharesOut) / Math.max(1, ref.sharesOut);
    const avgPriceDiff = Math.abs(fast.avgPrice - ref.avgPrice);
    const probDiff = Math.abs(fast.newYesProb - ref.newYesProb);

    if (sharesRelDiff > maxSharesRelDiff) maxSharesRelDiff = sharesRelDiff;
    if (avgPriceDiff > maxAvgPriceDiff) maxAvgPriceDiff = avgPriceDiff;
    if (probDiff > maxProbDiff) maxProbDiff = probDiff;

    assert.ok(sharesRelDiff < 1e-9, `Case ${i}: sharesOut rel diff ${sharesRelDiff}`);
    assert.ok(avgPriceDiff < 1e-9, `Case ${i}: avgPrice diff ${avgPriceDiff}`);
    assert.ok(probDiff < 1e-9, `Case ${i}: newYesProb diff ${probDiff}`);
  }

  assert.ok(maxSharesRelDiff < 1e-9);
  assert.ok(maxAvgPriceDiff < 1e-9);
  assert.ok(maxProbDiff < 1e-9);
});

test("pm-AMM extreme & non-finite inputs never throw or return NaN/Infinity", () => {
  const badNumbers = [0, -0, -5, -1e9, Number.NaN, Infinity, -Infinity];
  for (const usdcIn of badNumbers) {
    for (const p of [0.001, 0.5, 0.999, Number.NaN, Infinity, -Infinity]) {
      for (const L of [0, -5, 1e9, Number.NaN, Infinity]) {
        const q = quoteBuyOutcome({
          side: "YES",
          usdcIn,
          currentYesProb: p,
          activeL: L,
          feeBps: Number.NaN,
        });
        for (const [key, val] of Object.entries(q)) {
          if (key === "side") continue;
          assert.ok(Number.isFinite(val), `Non-finite ${key}=${val}`);
        }
      }
    }
  }

  assert.equal(dynamicLiquidity(-10, 100, 1000), 0);
  assert.equal(dynamicLiquidity(Number.NaN, 100, 1000), 0);
  assert.ok(Number.isFinite(dynamicLiquidity(10000, Number.NaN, 0)));
  const cal = calibrateFromVolatility(Number.NaN, Number.NaN);
  assert.ok(Number.isFinite(cal.recommendedFeeBps) && Number.isFinite(cal.recommendedL0));
});
