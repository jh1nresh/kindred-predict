import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchEspnGameSummary,
  getLiveMarketsPayload,
  resetLiveFeedsCache,
} from "../src/lib/live-feeds.ts";

function makeJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeHealthyEspnBoard(eventId = "401700001") {
  return {
    events: [
      {
        id: eventId,
        date: "2026-12-05T01:00:00Z",
        status: {
          clock: 300,
          displayClock: "5:00",
          period: 3,
          type: { state: "in", shortDetail: "Q3 5:00" },
        },
        competitions: [
          {
            id: eventId,
            competitors: [
              {
                id: "1",
                homeAway: "home",
                score: "82",
                team: { abbreviation: "BOS", displayName: "Boston Celtics", shortDisplayName: "Celtics" },
              },
              {
                id: "2",
                homeAway: "away",
                score: "78",
                team: { abbreviation: "LAL", displayName: "Los Angeles Lakers", shortDisplayName: "Lakers" },
              },
            ],
          },
        ],
      },
    ],
  };
}

function makeHealthyGeckoPools() {
  return {
    data: [
      {
        id: "pool-1",
        attributes: {
          name: "JUP / SOL",
          address: "PoolAddr1",
          base_token_price_usd: "1.15",
          price_change_percentage: { m5: "0.4", m15: "1.1", m30: "2.0", h1: "3.2", h24: "8.4" },
          volume_usd: { h24: "1200000" },
          reserve_in_usd: "450000",
        },
        relationships: {
          base_token: { data: { id: "tok-1" } },
          dex: { data: { id: "raydium" } },
        },
      },
      {
        id: "pool-2",
        attributes: {
          name: "🐸 / SOL",
          address: "PoolAddr2",
          base_token_price_usd: "0.0000042",
          price_change_percentage: { m5: "-0.2", m15: "0.5", m30: "0.9", h1: "1.4", h24: "4.1" },
          volume_usd: { h24: "950000" },
          reserve_in_usd: "300000",
        },
        relationships: {
          base_token: { data: { id: "tok-2" } },
          dex: { data: { id: "orca" } },
        },
      },
    ],
    included: [
      { id: "tok-1", type: "token", attributes: { symbol: "JUP", name: "Jupiter" } },
      { id: "tok-2", type: "token", attributes: { symbol: "🐸", name: "Frog" } },
    ],
  };
}

test("live-feeds invariant: total upstream outage degrades cleanly to unique INITIAL_MARKETS with single featured", async () => {
  resetLiveFeedsCache();
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("Simulated offline DNS failure");
  };

  try {
    const payload = await getLiveMarketsPayload();
    assert.ok(payload.markets.length > 0, "Fallback markets must be non-empty");
    assert.equal(payload.sources.espn.ok, false);
    assert.equal(payload.sources.coingecko.ok, false);
    assert.equal(payload.sources.coingecko.mode, "fallback");

    const ids = new Set(payload.markets.map((m) => m.id));
    assert.equal(ids.size, payload.markets.length, "All market IDs must be unique");
    assert.equal(
      payload.markets.filter((m) => m.featured).length,
      1,
      "Exactly one market must be featured"
    );
    assert.equal(payload.markets[0].featured, true);
  } finally {
    globalThis.fetch = origFetch;
    resetLiveFeedsCache();
  }
});

test("live-feeds invariant: in-flight deduplication, cache reuse, and malformed OHLCV/slug resilience", async () => {
  resetLiveFeedsCache();
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = async (input) => {
    fetchCalls += 1;
    const url = String(input);
    if (url.includes("espn.com")) {
      return makeJsonResponse(makeHealthyEspnBoard());
    }
    if (url.includes("trending_pools")) {
      return makeJsonResponse(makeHealthyGeckoPools());
    }
    if (url.includes("/ohlcv/")) {
      // Include corrupted Infinity/NaN candles alongside valid candles
      return makeJsonResponse({
        data: {
          attributes: {
            ohlcv_list: [
              [1700000300, 1, 1, 1, Infinity, 10],
              [1700000240, 1, 1, 1, 1.15, 10],
              [1700000180, 1, 1, 1, 1.12, 10],
              [1700000120, 1, 1, 1, 1.10, 10],
            ],
          },
        },
      });
    }
    return makeJsonResponse({}, 404);
  };

  try {
    // Fire 3 concurrent requests: must share 1 in-flight batch
    const [a, b, c] = await Promise.all([
      getLiveMarketsPayload(),
      getLiveMarketsPayload(),
      getLiveMarketsPayload(),
    ]);
    assert.strictEqual(a, b);
    assert.strictEqual(b, c);
    const callsAfterFirst = fetchCalls;
    assert.ok(callsAfterFirst > 0);

    // Immediate subsequent call must hit warm cache with 0 new fetches
    const cached = await getLiveMarketsPayload();
    assert.strictEqual(cached, a);
    assert.equal(fetchCalls, callsAfterFirst, "Warm cache must not re-fetch");

    // Verify non-ASCII symbol slug fallback & zero NaN/Infinity in token market
    const tokenMarket = a.markets.find((m) => m.dataSource === "coingecko");
    assert.ok(tokenMarket, "Expected live coingecko market");
    assert.ok(!tokenMarket.slug.startsWith("-vs-"), `Slug must not be empty: ${tokenMarket.slug}`);
    assert.ok(!tokenMarket.slug.includes("-vs--"), `Slug must not have empty tokenB: ${tokenMarket.slug}`);
    assert.ok(Number.isFinite(tokenMarket.yesProb));
    if (tokenMarket.liveFeed.kind === "tokens") {
      for (const v of tokenMarket.liveFeed.assetA.series) {
        assert.ok(Number.isFinite(v), "OHLCV series must filter out Infinity/NaN");
      }
    }

    // Unique IDs & single featured invariant
    const ids = new Set(a.markets.map((m) => m.id));
    assert.equal(ids.size, a.markets.length);
    assert.equal(a.markets.filter((m) => m.featured).length, 1);

    // Honesty invariants: zero synthetic recent fills, zero fabricated ESPN volume, no mock poker/esports fallback when live feeds succeed
    for (const m of a.markets) {
      assert.deepEqual(m.recentFills, [], `Live feed market ${m.id} must not emit synthetic fills`);
      if (m.dataSource === "espn") {
        assert.equal(m.volumeUsdc, 0, `ESPN paper market ${m.id} must not fabricate Kindred volume`);
        assert.equal(m.tradersCount, 0, `ESPN paper market ${m.id} must not fabricate trader counts`);
      }
      assert.notEqual(m.category, "poker", "Healthy live feeds must not inject hardcoded mock poker market");
      assert.notEqual(m.id, "cg-nvda-tsla-rwa", "Healthy live feeds must not inject hardcoded mock RWA market");
    }
  } finally {
    globalThis.fetch = origFetch;
    resetLiveFeedsCache();
  }
});

test("live-feeds invariant: summaryCache LRU eviction cap & stale-on-error fallback", async () => {
  resetLiveFeedsCache();
  const origFetch = globalThis.fetch;
  let shouldFail = false;

  globalThis.fetch = async (input) => {
    if (shouldFail) {
      throw new Error("Simulated ESPN summary outage");
    }
    const url = String(input);
    const id = new URL(url).searchParams.get("event") ?? "0";
    return makeJsonResponse({
      plays: [
        { id: `p-${id}`, text: `Play for event ${id}`, period: { number: 1 }, clock: { displayValue: "10:00" } },
      ],
    });
  };

  try {
    // Populate 70 distinct keys (> MAX_SUMMARY_CACHE_ENTRIES = 64)
    for (let i = 1; i <= 70; i += 1) {
      const res = await fetchEspnGameSummary("basketball", "nba", String(1000 + i));
      assert.equal(res.plays.length, 1);
    }

    const store = globalThis.__kindredLiveFeedsCache;
    assert.ok(store, "Expected cache store");
    assert.equal(store.summaryCache.size, 64, "summaryCache must be strictly capped at 64 entries");

    // Verify stale-on-error returns last good summary when entry TTL expires and upstream fails
    const targetKey = "basketball:nba:1070";
    const entry = store.summaryCache.get(targetKey);
    assert.ok(entry);
    entry.ts = Date.now() - 20_000; // older than 15s SUMMARY_CACHE_TTL_MS, younger than 5m stale TTL
    shouldFail = true;

    const stale = await fetchEspnGameSummary("basketball", "nba", "1070");
    assert.equal(stale.plays[0].text, "Play for event 1070");
  } finally {
    globalThis.fetch = origFetch;
    resetLiveFeedsCache();
  }
});
