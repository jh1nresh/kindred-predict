import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchCoinGeckoTokenSprints,
  fetchEspnGameSummary,
  getLiveMarketsPayload,
  isCleanTokenSymbol,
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
        id: "pool-vulgar",
        attributes: {
          name: "P=NIS / SOL",
          address: "PoolAddrVulgar",
          base_token_price_usd: "0.0042",
          price_change_percentage: { m5: "1.2", m15: "2.4", m30: "3.1", h1: "5.0", h24: "42.0" },
          volume_usd: { h24: "5000000" },
          reserve_in_usd: "800000",
        },
        relationships: {
          base_token: { data: { id: "tok-vulgar" } },
          dex: { data: { id: "pumpswap" } },
        },
      },
      {
        id: "pool-emoji",
        attributes: {
          name: "🐸 / SOL",
          address: "PoolAddrEmoji",
          base_token_price_usd: "0.0000042",
          price_change_percentage: { m5: "-0.2", m15: "0.5", m30: "0.9", h1: "1.4", h24: "4.1" },
          volume_usd: { h24: "950000" },
          reserve_in_usd: "300000",
        },
        relationships: {
          base_token: { data: { id: "tok-emoji" } },
          dex: { data: { id: "orca" } },
        },
      },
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
          name: "RAY / SOL",
          address: "PoolAddr2",
          base_token_price_usd: "4.82",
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
      { id: "tok-vulgar", type: "token", attributes: { symbol: "P=NIS", name: "P=NIS Coin" } },
      { id: "tok-emoji", type: "token", attributes: { symbol: "🐸", name: "Frog" } },
      { id: "tok-1", type: "token", attributes: { symbol: "JUP", name: "Jupiter" } },
      { id: "tok-2", type: "token", attributes: { symbol: "RAY", name: "Raydium" } },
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

    // Verify vulgar/emoji pools are stripped, clean tokens are paired, and zero NaN/Infinity in token market
    const tokenMarket = a.markets.find((m) => m.dataSource === "coingecko");
    assert.ok(tokenMarket, "Expected live coingecko market");
    assert.ok(!tokenMarket.slug.startsWith("-vs-"), `Slug must not be empty: ${tokenMarket.slug}`);
    assert.ok(!tokenMarket.slug.includes("-vs--"), `Slug must not have empty tokenB: ${tokenMarket.slug}`);
    assert.equal(tokenMarket.slug, "jup-vs-ray-5m");
    assert.equal(tokenMarket.totalDurationSec, 300);
    assert.ok(Number.isFinite(tokenMarket.yesProb));
    if (tokenMarket.liveFeed.kind === "tokens") {
      assert.equal(tokenMarket.liveFeed.assetA.symbol, "JUP");
      assert.equal(tokenMarket.liveFeed.assetB.symbol, "RAY");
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
      if (m.category === "poker") {
        assert.equal(m.volumeUsdc, 0, `WSOP broadcast preview ${m.id} must not fabricate volume`);
        assert.equal(m.tradersCount, 0, `WSOP broadcast preview ${m.id} must not fabricate trader counts`);
        assert.equal(m.viewersCount, 0, `WSOP broadcast preview ${m.id} must not fabricate viewer counts`);
        assert.equal(m.streamUrl, "https://kick.com/wsop", "WSOP broadcast arena must point to official stream");
      }
      assert.notEqual(m.id, "esports-t1-geng", "Healthy live feeds must not inject hardcoded mock esports market");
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

test("isCleanTokenSymbol: rejects malformed, vulgar, NSFW, and leetspeak tickers/names", () => {
  const rejectedSymbols = [
    "",
    "   ",
    "A",
    "W",
    "TOO_LONG_TICKER_NAME",
    "ABCDEFGHIJK",
    "P=NIS",
    "PEN1S",
    "PENIS",
    "PNIS",
    "C0CK",
    "COCK",
    "D1CK",
    "CUM",
    "F*CK",
    "FUCK",
    "FUK",
    "SH1T",
    "B1TCH",
    "ASS",
    "A55",
    "ASS420",
    "TITS",
    "B00B",
    "P0RN",
    "SEX",
    "NAZI",
    "H1TLER",
    "RAPE",
    "S1UT",
    "WHORE",
    "RETARD",
    "RETARDIO",
    "FAGGOT",
    "NIGG",
    "CUNT",
    "PUSSY",
    "ANAL",
    "ANA1",
    "FART",
    "FARTCOIN",
    "POOP",
    "BUTT",
    "BUTTCOIN",
    "$JUP",
    "JUP!",
    "JUP/SOL",
    "JUP@1",
    "JU P",
    "🐸",
    "SOL🚀",
    "-JUP",
    "JUP.",
    "A--B",
    "420",
  ];

  for (const sym of rejectedSymbols) {
    assert.equal(isCleanTokenSymbol(sym), false, `Expected symbol "${sym}" to be rejected`);
  }

  // Clean symbol with vulgar/NSFW token name must also be rejected
  assert.equal(isCleanTokenSymbol("SAFE", "Big P=nis Coin"), false);
  assert.equal(isCleanTokenSymbol("MEME", "F*ck Protocol"), false);
  assert.equal(isCleanTokenSymbol("TEST", "P E N I S"), false);
  assert.equal(isCleanTokenSymbol("TOK", "C0CK Swap"), false);
  assert.equal(isCleanTokenSymbol("MYSOL", "My Ass Token"), false);
});

test("isCleanTokenSymbol: accepts clean Solana long-tail symbols without substring false positives", () => {
  const acceptedSymbols = [
    "JUP",
    "RAY",
    "ORCA",
    "PYTH",
    "KMNO",
    "DRIFT",
    "GRASS",
    "WIF",
    "BONK",
    "RENDER",
    // False-positive counterexamples (contain short substrings like ass/rape/anal/tit/butt/cum)
    "ASSERT",
    "CLASS",
    "BASS",
    "ASSET",
    "GRAPE",
    "ANALOG",
    "TITAN",
    "BUTTON",
    "POPCAT",
    "PENGU",
    "ACCUM",
    // Valid simple hyphen/dot tickers
    "JUP-V2",
    "AI.X",
  ];

  for (const sym of acceptedSymbols) {
    assert.equal(isCleanTokenSymbol(sym), true, `Expected symbol "${sym}" to be accepted`);
  }

  // Multi-word clean names that could collide if naively concatenated
  assert.equal(isCleanTokenSymbol("GRASS", "Grass Network"), true);
  assert.equal(isCleanTokenSymbol("BCH", "Bit Chain"), true);
  assert.equal(isCleanTokenSymbol("GRAPE", "Grape Protocol"), true);
});

test("fetchCoinGeckoTokenSprints: enforces hygiene, stablecoin/wrapped exclusion, and liquidity floor", async () => {
  resetLiveFeedsCache();
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("trending_pools")) {
      return makeJsonResponse({
        data: [
          // Should be rejected: vulgar symbol
          {
            id: "p-pnis",
            attributes: {
              name: "P=NIS / SOL",
              address: "AddrPnis",
              base_token_price_usd: "0.02",
              price_change_percentage: { h1: "5.0" },
              volume_usd: { h24: "4000000" },
              reserve_in_usd: "900000",
            },
            relationships: { base_token: { data: { id: "t-pnis" } }, dex: { data: { id: "pumpswap" } } },
          },
          // Should be rejected: clean symbol, vulgar name
          {
            id: "p-badname",
            attributes: {
              name: "CLEAN / SOL",
              address: "AddrBadName",
              base_token_price_usd: "0.5",
              price_change_percentage: { h1: "2.0" },
              volume_usd: { h24: "2000000" },
              reserve_in_usd: "500000",
            },
            relationships: { base_token: { data: { id: "t-badname" } }, dex: { data: { id: "raydium" } } },
          },
          // Should be rejected: stablecoin
          {
            id: "p-usdc",
            attributes: {
              name: "USDC / SOL",
              address: "AddrUsdc",
              base_token_price_usd: "1.0",
              price_change_percentage: { h1: "0.0" },
              volume_usd: { h24: "9000000" },
              reserve_in_usd: "9000000",
            },
            relationships: { base_token: { data: { id: "t-usdc" } }, dex: { data: { id: "orca" } } },
          },
          // Should be rejected: illiquid dust pool (< $10k reserve)
          {
            id: "p-dust",
            attributes: {
              name: "ORCA / SOL",
              address: "AddrOrcaDust",
              base_token_price_usd: "3.1",
              price_change_percentage: { h1: "1.0" },
              volume_usd: { h24: "80000" },
              reserve_in_usd: "1200",
            },
            relationships: { base_token: { data: { id: "t-orca" } }, dex: { data: { id: "orca" } } },
          },
          // Should be accepted: clean & liquid ORCA pool (must not be shadowed by dust pool above)
          {
            id: "p-orca-deep",
            attributes: {
              name: "ORCA / SOL",
              address: "AddrOrcaDeep",
              base_token_price_usd: "3.12",
              price_change_percentage: { h1: "2.4" },
              volume_usd: { h24: "650000" },
              reserve_in_usd: "420000",
            },
            relationships: { base_token: { data: { id: "t-orca" } }, dex: { data: { id: "orca" } } },
          },
          // Should be accepted: clean & liquid GRASS pool (with leading $ stripped from metadata)
          {
            id: "p-grass",
            attributes: {
              name: "GRASS / SOL",
              address: "AddrGrass",
              base_token_price_usd: "1.85",
              price_change_percentage: { h1: "4.1" },
              volume_usd: { h24: "850000" },
              reserve_in_usd: "510000",
            },
            relationships: { base_token: { data: { id: "t-grass" } }, dex: { data: { id: "raydium" } } },
          },
        ],
        included: [
          { id: "t-pnis", type: "token", attributes: { symbol: "P=NIS", name: "P=NIS" } },
          { id: "t-badname", type: "token", attributes: { symbol: "CLEAN", name: "Pen1s Finance" } },
          { id: "t-usdc", type: "token", attributes: { symbol: "USDC", name: "USD Coin" } },
          { id: "t-orca", type: "token", attributes: { symbol: "ORCA", name: "Orca" } },
          { id: "t-grass", type: "token", attributes: { symbol: "$GRASS", name: "Grass Network" } },
        ],
      });
    }
    return makeJsonResponse({}, 404);
  };

  try {
    const res = await fetchCoinGeckoTokenSprints();
    assert.equal(res.ok, true);
    assert.equal(res.markets.length, 1);
    const market = res.markets[0];
    assert.equal(market.liveFeed.kind, "tokens");
    assert.equal(market.liveFeed.assetA.symbol, "ORCA");
    assert.equal(market.liveFeed.assetB.symbol, "GRASS");
    assert.equal(market.slug, "orca-vs-grass-5m");
    assert.equal(market.totalDurationSec, 300);
  } finally {
    globalThis.fetch = origFetch;
    resetLiveFeedsCache();
  }
});

test("live-feeds invariant: stale/orphaned inFlightMarkets recovers cleanly without hanging", async () => {
  resetLiveFeedsCache();
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("espn.com")) {
      return makeJsonResponse(makeHealthyEspnBoard());
    }
    if (url.includes("trending_pools")) {
      return makeJsonResponse(makeHealthyGeckoPools());
    }
    return makeJsonResponse({}, 404);
  };

  try {
    // 1. Orphaned promise with missing inFlightMarketsStartedAt (simulating pre-HMR stuck promise)
    const neverSettling = new Promise(() => {});
    globalThis.__kindredLiveFeedsCache = {
      marketsCache: null,
      inFlightMarkets: neverSettling,
      lastGoodEspn: null,
      lastGoodCoinGecko: null,
      summaryCache: new Map(),
      inFlightSummaries: new Map(),
    };

    const res1 = await getLiveMarketsPayload();
    assert.ok(res1.markets.length > 0, "Should recover from orphaned inFlightMarkets with missing timestamp");
    assert.equal(globalThis.__kindredLiveFeedsCache.inFlightMarkets, null);

    // 2. Stalled promise with expired inFlightMarketsStartedAt (> 15_000 ms old)
    globalThis.__kindredLiveFeedsCache.marketsCache = null;
    globalThis.__kindredLiveFeedsCache.inFlightMarkets = neverSettling;
    globalThis.__kindredLiveFeedsCache.inFlightMarketsStartedAt = Date.now() - 20_000;

    const res2 = await getLiveMarketsPayload();
    assert.ok(res2.markets.length > 0, "Should recover from expired inFlightMarkets");
    assert.equal(globalThis.__kindredLiveFeedsCache.inFlightMarkets, null);
  } finally {
    globalThis.fetch = origFetch;
    resetLiveFeedsCache();
  }
});

test("live-feeds invariant: dirty cached token sprints in marketsCache and lastGoodCoinGecko are never served", async () => {
  resetLiveFeedsCache();
  const origFetch = globalThis.fetch;
  let cgShouldFail = false;

  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("espn.com")) {
      return makeJsonResponse(makeHealthyEspnBoard());
    }
    if (url.includes("trending_pools")) {
      if (cgShouldFail) throw new Error("Simulated CoinGecko outage");
      return makeJsonResponse(makeHealthyGeckoPools());
    }
    return makeJsonResponse({}, 404);
  };

  const dirtyTokenMarket = {
    id: "cg-solana-1-p=nis-jup",
    slug: "pnis-vs-jup-1h",
    category: "tokens",
    categoryLabel: "Token sprint",
    status: "live",
    question: "Will P=NIS outperform JUP over the 1-hour live sprint?",
    lambLabel: "P=NIS % > JUP %",
    wolfLabel: "JUP % >= P=NIS %",
    yesProb: 0.5,
    change24hPct: 0,
    initialL: 300000,
    totalDurationSec: 3600,
    remainingSec: 1800,
    feeBps: 35,
    volumeUsdc: 500000,
    tradersCount: 0,
    viewersCount: 0,
    history: [{ t: "Now", yesProb: 0.5 }],
    recentFills: [],
    liveFeed: {
      kind: "tokens",
      dexVenue: "Raydium · Solana Mainnet",
      assetA: { symbol: "P=NIS", name: "P=NIS", priceUsd: 0.01, changePct: 1, series: [0, 1] },
      assetB: { symbol: "JUP", name: "Jupiter", priceUsd: 1.1, changePct: 0, series: [0, 0] },
      realizedVolPct: 70,
      fairYesProb: 0.5,
      calibratedFeeBps: 35,
    },
    resolutionRule: "test",
    programPda: "1111...1111",
    league: "Solana DEX",
    dataSource: "coingecko",
    trending: true,
  };

  try {
    // 1. Pre-HMR warm marketsCache containing dirty P=NIS market must be invalidated and refetched cleanly
    globalThis.__kindredLiveFeedsCache = {
      marketsCache: {
        ts: Date.now(),
        degraded: false,
        data: {
          markets: [dirtyTokenMarket],
          sources: {
            espn: { ok: false, count: 0 },
            coingecko: { ok: true, count: 1, mode: "public" },
            esports: { ok: false, count: 0 },
            polymarket: { ok: false, matched: 0 },
          },
          updatedAt: new Date().toISOString(),
        },
      },
      inFlightMarkets: null,
      inFlightMarketsStartedAt: null,
      lastGoodEspn: null,
      lastGoodCoinGecko: null,
      summaryCache: new Map(),
      inFlightSummaries: new Map(),
    };

    const refreshed = await getLiveMarketsPayload();
    const cgMarkets1 = refreshed.markets.filter((m) => m.dataSource === "coingecko");
    assert.equal(cgMarkets1.length, 1);
    assert.equal(cgMarkets1[0].liveFeed.assetA.symbol, "JUP");
    assert.equal(cgMarkets1[0].liveFeed.assetB.symbol, "RAY");

    // 2. Dirty lastGoodCoinGecko must NOT be served when CoinGecko fails
    cgShouldFail = true;
    globalThis.__kindredLiveFeedsCache.marketsCache = null;
    globalThis.__kindredLiveFeedsCache.lastGoodCoinGecko = {
      markets: [dirtyTokenMarket],
      mode: "public",
      ts: Date.now(),
    };

    const degraded = await getLiveMarketsPayload();
    const dirtyFound = degraded.markets.some(
      (m) =>
        m.liveFeed.kind === "tokens" &&
        (m.liveFeed.assetA.symbol === "P=NIS" || m.liveFeed.assetB.symbol === "P=NIS")
    );
    assert.equal(dirtyFound, false, "Dirty lastGoodCoinGecko market must never be served");
    assert.equal(degraded.sources.coingecko.ok, false);
    assert.equal(globalThis.__kindredLiveFeedsCache.lastGoodCoinGecko, null);
  } finally {
    globalThis.fetch = origFetch;
    resetLiveFeedsCache();
  }
});
