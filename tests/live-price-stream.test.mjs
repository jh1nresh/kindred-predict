import test from "node:test";
import assert from "node:assert/strict";
import {
  appendLiveTick,
  computeLiveSprintYesProb,
  detectMarketSpotBinding,
  formatLiveSpotPrice,
  parseCoinbaseTickerMessage,
  parseKrakenTickerMessage,
} from "@/lib/live-price-stream";

test("live-price-stream: parses Coinbase & Kraken ticker frames and rejects malformed payloads", () => {
  const cb = parseCoinbaseTickerMessage(
    JSON.stringify({
      type: "ticker",
      product_id: "SOL-USD",
      price: "142.38",
      open_24h: "140.00",
      time: "2026-12-08T05:45:00.000Z",
    })
  );
  assert.ok(cb);
  assert.equal(cb.symbol, "SOL");
  assert.equal(cb.price, 142.38);
  assert.equal(cb.open24hPrice, 140);
  assert.equal(cb.source, "coinbase");

  assert.equal(parseCoinbaseTickerMessage("{bad json"), null);
  assert.equal(
    parseCoinbaseTickerMessage(JSON.stringify({ type: "subscriptions" })),
    null
  );
  assert.equal(
    parseCoinbaseTickerMessage(
      JSON.stringify({ type: "ticker", product_id: "SOL-USD", price: "-5" })
    ),
    null
  );

  const kr = parseKrakenTickerMessage(
    JSON.stringify({
      channel: "ticker",
      type: "update",
      data: [
        { symbol: "PAXG/USD", last: 2655.4, change_pct: 0.45 },
        { symbol: "UNKNOWN/USD", last: 1.0, change_pct: 0 },
      ],
    })
  );
  assert.equal(kr.length, 1);
  assert.equal(kr[0].symbol, "GOLD");
  assert.equal(kr[0].price, 2655.4);
  assert.equal(kr[0].source, "kraken");
});

test("live-price-stream: appendLiveTick tracks direction, tickSeq, bounded history, and Coinbase precedence", () => {
  let state = {};
  state = appendLiveTick(
    state,
    { symbol: "BTC", price: 95_000, open24hPrice: 94_000, tsMs: 1_000, source: "coinbase" },
    5
  );
  assert.equal(state.BTC?.direction, "flat");
  assert.equal(state.BTC?.tickSeq, 1);

  state = appendLiveTick(
    state,
    { symbol: "BTC", price: 95_012.5, open24hPrice: 94_000, tsMs: 1_500, source: "coinbase" },
    5
  );
  assert.equal(state.BTC?.direction, "up");
  assert.equal(state.BTC?.tickSeq, 2);

  // Kraken tick within 6s of Coinbase BTC tick is ignored so ticks don't ping-pong across venues
  const ignored = appendLiveTick(
    state,
    { symbol: "BTC", price: 94_990, open24hPrice: 94_000, tsMs: 2_000, source: "kraken" },
    5
  );
  assert.equal(ignored.BTC?.price, 95_012.5);

  // Price drop increments tickSeq and flips direction to down
  state = appendLiveTick(
    state,
    { symbol: "BTC", price: 94_995, open24hPrice: 94_000, tsMs: 2_500, source: "coinbase" },
    5
  );
  assert.equal(state.BTC?.direction, "down");
  assert.equal(state.BTC?.tickSeq, 3);

  // Bounded history maxPoints = 5
  for (let i = 0; i < 10; i += 1) {
    state = appendLiveTick(
      state,
      { symbol: "BTC", price: 95_000 + i, open24hPrice: 94_000, tsMs: 3_000 + i * 1_000, source: "coinbase" },
      5
    );
  }
  assert.equal(state.BTC?.history.length, 5);
});

test("live-price-stream: detects spot asset & target strike and maps live sprint spreads monotonically", () => {
  const btcTarget = detectMarketSpotBinding({
    id: "btc-1",
    question: "BTC > $56,000 on Dec 14 20:00 UTC",
    category: "tokens",
    lambLabel: "YES",
    wolfLabel: "NO",
  });
  assert.deepEqual(btcTarget, { primary: "BTC", targetPrice: 56_000 });

  const sprint = detectMarketSpotBinding({
    id: "cg-sol-vs-eth-5m",
    question: "Will SOL outperform ETH over the next 5m?",
    category: "tokens",
    lambLabel: "SOL",
    wolfLabel: "ETH",
  });
  assert.deepEqual(sprint, { primary: "SOL", secondary: "ETH" });

  const solUp = {
    symbol: "SOL",
    price: 100.5,
    prevPrice: 100,
    sessionOpenPrice: 100,
    open24hPrice: 100,
    change24hPct: 0.5,
    direction: "up",
    tickSeq: 2,
    updatedAtMs: 2_000,
    source: "coinbase",
    history: [],
  };
  const ethFlat = {
    ...solUp,
    symbol: "ETH",
    price: 3000,
    prevPrice: 3000,
    sessionOpenPrice: 3000,
  };
  const pUp = computeLiveSprintYesProb(solUp, ethFlat, 0.5);
  const pDown = computeLiveSprintYesProb({ ...solUp, price: 99.5 }, ethFlat, 0.5);
  assert.ok(pUp > 0.5 && pUp < 0.95);
  assert.ok(pDown < 0.5 && pDown > 0.05);
  assert.equal(formatLiveSpotPrice("BTC", 51_234.5), "$51,234.50");
});
