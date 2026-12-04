import test from "node:test";
import assert from "node:assert/strict";
import {
  formatCompactUsd,
  formatCountdown,
  formatCountLabel,
  formatCtaAmount,
  formatExactTokenPrice,
  formatShares,
  formatSignedPct,
  formatSignedUsd,
  formatTokenPrice,
  formatUsdPrecise,
  formatWholeUsd,
  safeNumber,
  safeProb,
} from "../src/lib/format.ts";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FORBIDDEN_PATTERNS = [
  /\$-/,
  /^-\$0(?:\.0+)?$/,
  /^-0(?:\.0+)?%?$/,
  /NaN/,
  /Infinity/,
  /undefined/,
  /null/,
];

function assertSafeFormattedString(label, output) {
  assert.equal(typeof output, "string", `${label} must return string`);
  assert.ok(output.length > 0, `${label} must not return empty string`);
  for (const re of FORBIDDEN_PATTERNS) {
    assert.ok(!re.test(output), `${label} produced forbidden output "${output}" (matched ${re})`);
  }
}

test("format counterexamples: -0, -0.004, -0.4, 999_999, 1e-13, NaN, ±Infinity", () => {
  // Negative sub-rounding values must NEVER produce -$0, -$0.00, -0.00, -0.0%, or $-
  for (const v of [-0, -0.004, -0.0001, -0.49]) {
    assert.equal(formatCompactUsd(v), "$0", `formatCompactUsd(${v})`);
    assert.equal(formatWholeUsd(v), "$0", `formatWholeUsd(${v})`);
  }
  for (const v of [-0, -0.004, -0.0001]) {
    assert.equal(formatUsdPrecise(v), "$0.00", `formatUsdPrecise(${v})`);
    assert.equal(formatSignedUsd(v), "$0.00", `formatSignedUsd(${v})`);
    assert.equal(formatShares(v, 2), "0.00", `formatShares(${v})`);
  }
  assert.equal(formatSignedPct(-0.004, 1), "+0.0%");
  assert.equal(formatSignedPct(-0.04, 1), "+0.0%");
  assert.equal(formatSignedPct(-0.004, 2), "+0.00%");
  assert.equal(formatSignedPct(-0, 1), "+0.0%");

  // Boundary rollover: 999,999 must become $1.00M, never $1000.0K
  assert.equal(formatCompactUsd(999_999), "$1.00M");
  assert.equal(formatCompactUsd(-999_999), "-$1.00M");
  assert.equal(formatCompactUsd(1e15), "$1000.00T");

  // Micro-prices must never collapse to $0 or $0.000000
  assert.equal(formatTokenPrice(1e-12), "$0.0₁₁1");
  assert.notEqual(formatExactTokenPrice(1e-13), "$0");
  assert.notEqual(formatExactTokenPrice(1e-15), "$0");
  assert.ok(formatExactTokenPrice(1e-13).startsWith("$1.0000e-13"));

  // Safe decimals clamping (never throws RangeError)
  assertSafeFormattedString("formatShares(10, -3)", formatShares(10, -3));
  assertSafeFormattedString("formatShares(10, 99)", formatShares(10, 99));
  assertSafeFormattedString("formatSignedPct(5, -2)", formatSignedPct(5, -2));
  assertSafeFormattedString("formatSignedPct(5, 99)", formatSignedPct(5, 99));

  // Non-finite inputs
  for (const bad of [Number.NaN, Infinity, -Infinity]) {
    assert.equal(safeNumber(bad, 7), 7);
    assert.equal(safeProb(bad, 0.5), 0.5);
    assert.equal(formatCompactUsd(bad), "$0");
    assert.equal(formatUsdPrecise(bad), "$0.00");
    assert.equal(formatSignedUsd(bad), "$0.00");
    assert.equal(formatTokenPrice(bad), "$0.00");
    assert.equal(formatExactTokenPrice(bad), "$0.00");
    assert.equal(formatCountdown(bad), "00:00");
    assert.equal(formatCountLabel(bad, "trader", "traders"), "0 traders");
  }
});

test("format property (1,200 seeded cases): universal output hygiene across 27 orders of magnitude", () => {
  const rng = mulberry32(424242);
  const edgeValues = [
    -0,
    0,
    -1e-12,
    1e-12,
    -0.004,
    0.004,
    -0.049,
    -0.499,
    -0.5,
    0.5,
    999.4,
    999.9,
    999_949,
    999_950,
    999_999,
    -999_999,
    1e6,
    1e9,
    1e12,
    1e15,
    -1e15,
    Number.NaN,
    Infinity,
    -Infinity,
  ];

  const allValues = [...edgeValues];
  while (allValues.length < 1200) {
    const sign = rng() < 0.5 ? -1 : 1;
    const exp = -15 + rng() * 30; // 1e-15 .. 1e15
    allValues.push(sign * Math.pow(10, exp));
  }

  for (let i = 0; i < allValues.length; i += 1) {
    const v = allValues[i];
    const dec = i % 5;

    assertSafeFormattedString(`formatCompactUsd(${v})`, formatCompactUsd(v));
    assertSafeFormattedString(`formatWholeUsd(${v})`, formatWholeUsd(v));
    assertSafeFormattedString(`formatSignedUsd(${v})`, formatSignedUsd(v));
    assertSafeFormattedString(`formatUsdPrecise(${v})`, formatUsdPrecise(v));
    assertSafeFormattedString(`formatCtaAmount(${v})`, formatCtaAmount(v));
    assertSafeFormattedString(`formatShares(${v}, ${dec})`, formatShares(v, dec));
    assertSafeFormattedString(`formatSignedPct(${v}, ${dec})`, formatSignedPct(v, dec));
    assertSafeFormattedString(`formatTokenPrice(${v})`, formatTokenPrice(v));
    assertSafeFormattedString(`formatExactTokenPrice(${v})`, formatExactTokenPrice(v));
    assertSafeFormattedString(`formatCountdown(${v})`, formatCountdown(v, i % 2 === 0));
    assertSafeFormattedString(`formatCountLabel(${v})`, formatCountLabel(v, "market", "markets"));

    const sp = safeProb(v, 0.5);
    assert.ok(sp >= 0.001 && sp <= 0.999, `safeProb(${v}) out of [0.001, 0.999]: ${sp}`);

    // Ensure compact USD never prints "$1000.0K" or "-$1000.0K"
    assert.ok(!/1000\.0K/.test(formatCompactUsd(v)), `Rollover bug on ${v}: ${formatCompactUsd(v)}`);
  }
});
