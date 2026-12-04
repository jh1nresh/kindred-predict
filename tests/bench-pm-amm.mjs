import { quoteBuyOutcome } from "../src/lib/pm-amm.ts";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = mulberry32(20261204);
const QUOTES = 50_000;
const RUNS = 5;

const cases = Array.from({ length: QUOTES }, () => ({
  side: rng() < 0.5 ? "YES" : "NO",
  usdcIn: Math.pow(10, -2 + rng() * 7), // 0.01 .. 100,000
  currentYesProb: 0.01 + rng() * 0.98,
  activeL: Math.pow(10, 2 + rng() * 5), // 100 .. 10,000,000
  feeBps: Math.floor(rng() * 150),
}));

// Warmup JIT
for (let i = 0; i < 5000; i += 1) {
  quoteBuyOutcome(cases[i % cases.length]);
}

const timings = [];
let checksum = 0;
for (let r = 0; r < RUNS; r += 1) {
  const t0 = performance.now();
  let acc = 0;
  for (let i = 0; i < QUOTES; i += 1) {
    acc += quoteBuyOutcome(cases[i]).sharesOut;
  }
  const dt = performance.now() - t0;
  timings.push(dt);
  checksum = acc;
}

timings.sort((a, b) => a - b);
const medianMs = timings[Math.floor(timings.length / 2)];
const opsPerSec = Math.round(QUOTES / (medianMs / 1000));

console.log(
  JSON.stringify(
    {
      quotesPerRun: QUOTES,
      runs: RUNS,
      allRunsMs: timings.map((t) => Number(t.toFixed(2))),
      medianMs: Number(medianMs.toFixed(2)),
      opsPerSec,
      checksum: Number(checksum.toFixed(4)),
    },
    null,
    2
  )
);
