import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchCoinGeckoTokenSprints,
  fetchEspnGameSummary,
  getLiveMarketsPayload,
  isMajorCryptoSymbol,
  isCleanTokenSymbol,
  resetLiveFeedsCache,
  sanitizeLogoUrl,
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
        id: "solana_sol_usdc",
        attributes: {
          name: "SOL / USDC",
          address: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
          base_token_price_usd: "61.98",
          price_change_percentage: { m5: "0.42", m15: "1.10", m30: "2.00", h1: "3.20", h24: "8.40" },
          volume_usd: { h24: "64785150" },
          reserve_in_usd: "14590289",
        },
        relationships: {
          dex: { data: { id: "orca" } },
        },
      },
      {
        id: "solana_weth_sol",
        attributes: {
          name: "WETH / SOL",
          address: "HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF",
          base_token_price_usd: "1489.51",
          price_change_percentage: { m5: "-0.12", m15: "0.35", m30: "0.80", h1: "1.44", h24: "4.10" },
          volume_usd: { h24: "20465119" },
          reserve_in_usd: "3498089",
        },
        relationships: {
          dex: { data: { id: "raydium" } },
        },
      },
      {
        id: "solana_cbbtc_usdc",
        attributes: {
          name: "cbBTC / USDC",
          address: "HxA6SKW5qA4o12fjVgTpXdq2YnZ5Zv1s7SB4FFomsyLM",
          base_token_price_usd: "47863.99",
          price_change_percentage: { m5: "0.18", m15: "0.62", m30: "1.10", h1: "1.55", h24: "5.20" },
          volume_usd: { h24: "20184700" },
          reserve_in_usd: "2880344",
        },
        relationships: {
          dex: { data: { id: "orca" } },
        },
      },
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
    if (url.includes("/pools/multi/")) {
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

    // Verify major-3 pools are paired cleanly and zero NaN/Infinity in token markets
    const tokenMarkets = a.markets.filter((m) => m.dataSource === "coingecko");
    assert.equal(tokenMarkets.length, 2, "Expected 2 live major-coin CoinGecko sprints");
    const tokenMarket = tokenMarkets[0];
    assert.ok(!tokenMarket.slug.startsWith("-vs-"), `Slug must not be empty: ${tokenMarket.slug}`);
    assert.ok(!tokenMarket.slug.includes("-vs--"), `Slug must not have empty tokenB: ${tokenMarket.slug}`);
    assert.equal(tokenMarket.slug, "sol-vs-eth-5m");
    assert.equal(tokenMarket.totalDurationSec, 300);
    assert.equal(tokenMarkets[1].slug, "btc-vs-sol-15m");
    assert.equal(tokenMarkets[1].totalDurationSec, 900);
    assert.ok(Number.isFinite(tokenMarket.yesProb));
    if (tokenMarket.liveFeed.kind === "tokens") {
      assert.equal(tokenMarket.liveFeed.assetA.symbol, "SOL");
      assert.equal(tokenMarket.liveFeed.assetB.symbol, "ETH");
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
        assert.equal(m.streamUrl, "https://www.youtube.com/watch?v=2XZsDc7i1Yw", "WSOP broadcast arena must point to official stream");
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

test("fetchCoinGeckoTokenSprints: enforces strict Major-3 (SOL/BTC/ETH) and liquidity floor", async () => {
  for (const excluded of ["BONK", "WIF", "DOGE", "PENGU", "STONK", "USELESS", "QI", "QST", "ORCA", "PYTH", "RAY"]) {
    assert.equal(isMajorCryptoSymbol(excluded), false, `Expected non-major "${excluded}" excluded`);
  }
  for (const major of ["SOL", "BTC", "ETH"]) {
    assert.equal(isMajorCryptoSymbol(major), true, `Expected major "${major}" allowed`);
  }

  resetLiveFeedsCache();
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/pools/multi/")) {
      return makeJsonResponse({
        data: [
          {
            id: "solana_sol_usdc",
            attributes: {
              name: "SOL / USDC",
              address: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
              base_token_price_usd: "62.0",
              price_change_percentage: { m5: "0.35", m15: "0.9", h1: "1.8" },
              volume_usd: { h24: "64000000" },
              reserve_in_usd: "14500000",
            },
            relationships: { dex: { data: { id: "orca" } } },
          },
          {
            id: "solana_weth_sol",
            attributes: {
              name: "WETH / SOL",
              address: "HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF",
              base_token_price_usd: "1490.0",
              price_change_percentage: { m5: "0.10", m15: "0.25", h1: "0.95" },
              volume_usd: { h24: "20000000" },
              reserve_in_usd: "3500000",
            },
            relationships: { dex: { data: { id: "raydium" } } },
          },
          // Illiquid dust BTC pool (< $10k reserve) must be excluded cleanly
          {
            id: "solana_cbbtc_dust",
            attributes: {
              name: "cbBTC / USDC",
              address: "HxA6SKW5qA4o12fjVgTpXdq2YnZ5Zv1s7SB4FFomsyLM",
              base_token_price_usd: "47800.0",
              price_change_percentage: { m5: "0.1", m15: "0.4", h1: "1.1" },
              volume_usd: { h24: "5000" },
              reserve_in_usd: "1200",
            },
            relationships: { dex: { data: { id: "orca" } } },
          },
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
    assert.equal(market.liveFeed.assetA.symbol, "SOL");
    assert.equal(market.liveFeed.assetB.symbol, "ETH");
    assert.equal(market.slug, "sol-vs-eth-5m");
    assert.equal(market.totalDurationSec, 300);
    assert.ok(market.liveFeed.assetA.logoUrl?.includes("solana.png"));
    assert.ok(market.liveFeed.assetB.logoUrl?.includes("ethereum.png"));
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
    if (url.includes("/pools/multi/")) {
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
    if (url.includes("/pools/multi/")) {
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
    assert.equal(cgMarkets1.length, 2);
    assert.equal(cgMarkets1[0].liveFeed.assetA.symbol, "SOL");
    assert.equal(cgMarkets1[0].liveFeed.assetB.symbol, "ETH");
    assert.equal(cgMarkets1[1].liveFeed.assetA.symbol, "BTC");
    assert.equal(cgMarkets1[1].liveFeed.assetB.symbol, "SOL");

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

test("sanitizeLogoUrl: accepts valid HTTPS team/coin icons and rejects unsafe or missing URLs", () => {
  assert.equal(
    sanitizeLogoUrl("https://a.espncdn.com/i/teamlogos/nba/500/scoreboard/den.png"),
    "https://a.espncdn.com/i/teamlogos/nba/500/scoreboard/den.png"
  );
  assert.equal(
    sanitizeLogoUrl("https://coin-images.coingecko.com/coins/images/4128/large/solana.png"),
    "https://coin-images.coingecko.com/coins/images/4128/large/solana.png"
  );
  assert.equal(sanitizeLogoUrl("https://assets.geckoterminal.com/missing.png"), undefined);
  assert.equal(sanitizeLogoUrl("http://a.espncdn.com/logo.png"), undefined);
  assert.equal(sanitizeLogoUrl("javascript:alert(1)"), undefined);
  assert.equal(sanitizeLogoUrl("data:image/svg+xml,<svg/>"), undefined);
  assert.equal(sanitizeLogoUrl(""), undefined);
  assert.equal(sanitizeLogoUrl(null), undefined);
});
