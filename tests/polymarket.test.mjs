import test from "node:test";
import assert from "node:assert/strict";
import { INITIAL_MARKETS } from "../src/data/markets.ts";
import {
  buildPolymarketEventUrl,
  fetchPolymarketMarkets,
  flattenGammaEvents,
  matchPolymarketRef,
  parsePolymarketOutcomes,
  resetPolymarketCache,
} from "../src/lib/polymarket.ts";
import {
  getLiveMarketsPayload,
  resetLiveFeedsCache,
} from "../src/lib/live-feeds.ts";

function makeJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeSportsMarket({
  id = "espn-nba-test",
  league = "NBA",
  homeName = "LA Lakers",
  homeCode = "LAL",
  awayName = "Boston Celtics",
  awayCode = "BOS",
  lambLabel = "Lakers win",
  wolfLabel = "Celtics win",
  yesProb = 0.634,
  startsAtIso = "2026-12-05T02:30:00Z",
  isOnchain = false,
} = {}) {
  const base = INITIAL_MARKETS[0];
  return {
    ...base,
    id,
    league,
    lambLabel,
    wolfLabel,
    yesProb,
    startsAtIso,
    isOnchain,
    liveFeed: {
      ...base.liveFeed,
      kind: "sports",
      league,
      homeTeam: { name: homeName, code: homeCode, score: 0 },
      awayTeam: { name: awayName, code: awayCode, score: 0 },
    },
  };
}

test("polymarket: parsePolymarketOutcomes handles JSON strings, arrays, and rejects malformed/NaN/out-of-range", () => {
  const fromJson = parsePolymarketOutcomes(
    '["Spurs", "Mavericks"]',
    '["0.9995", "0.0005"]'
  );
  assert.deepEqual(fromJson, {
    outcomes: ["Spurs", "Mavericks"],
    prices: [0.9995, 0.0005],
  });

  const fromArrays = parsePolymarketOutcomes(
    ["Lakers", "Celtics"],
    [0.618, 0.382]
  );
  assert.deepEqual(fromArrays, {
    outcomes: ["Lakers", "Celtics"],
    prices: [0.618, 0.382],
  });

  // Malformed / invalid cases must return null
  assert.equal(parsePolymarketOutcomes("not-json", '["0.5","0.5"]'), null);
  assert.equal(parsePolymarketOutcomes('["A","B"]', "not-json"), null);
  assert.equal(parsePolymarketOutcomes('["A","B"]', '["NaN","0.5"]'), null);
  assert.equal(parsePolymarketOutcomes(["A", "B"], [Number.NaN, 0.5]), null);
  assert.equal(parsePolymarketOutcomes(["A", "B"], [Number.POSITIVE_INFINITY, 0.5]), null);
  assert.equal(parsePolymarketOutcomes(["A", "B"], [-0.1, 1.1]), null);
  assert.equal(parsePolymarketOutcomes(["A", "B"], [1.2, 0.2]), null);
  assert.equal(parsePolymarketOutcomes(["A", "B"], [0.9, 0.9]), null); // sum > 1.15
  assert.equal(parsePolymarketOutcomes(["A", "B"], [0.1, 0.1]), null); // sum < 0.85
  assert.equal(parsePolymarketOutcomes(["A"], [1]), null); // < 2 outcomes
  assert.equal(parsePolymarketOutcomes(["A", "B"], [0.5]), null); // length mismatch
  assert.equal(parsePolymarketOutcomes(["", "B"], [0.5, 0.5]), null); // empty label
  assert.equal(parsePolymarketOutcomes(null, undefined), null);
});

test("polymarket: matchPolymarketRef aligns YES orientation for both index-0 and index-1 home team", () => {
  const lakersHome = makeSportsMarket({
    homeName: "Los Angeles Lakers",
    homeCode: "LAL",
    awayName: "Boston Celtics",
    awayCode: "BOS",
    lambLabel: "Lakers win",
    wolfLabel: "Celtics win",
  });

  // Case 1: Home team (Lakers) is at index 0
  const idx0Ref = matchPolymarketRef(lakersHome, [
    {
      eventTitle: "Lakers vs. Celtics",
      eventSlug: "nba-lal-bos-2026-12-05",
      question: "Lakers vs. Celtics",
      sportsMarketType: "moneyline",
      outcomes: '["Lakers", "Celtics"]',
      outcomePrices: '["0.618", "0.382"]',
      volumeNum: 420150.4,
      tags: ["sports", "nba"],
    },
  ]);
  assert.deepEqual(idx0Ref, {
    venue: "Polymarket",
    yesProb: 0.618,
    volumeUsd: 420150,
    url: "https://polymarket.com/event/nba-lal-bos-2026-12-05",
  });

  // Case 2: Home team (Lakers) is at index 1 (standard Polymarket Away vs. Home order!)
  const idx1Ref = matchPolymarketRef(lakersHome, [
    {
      eventTitle: "Celtics vs. Lakers",
      eventSlug: "nba-bos-lal-2026-12-05",
      question: "Celtics vs. Lakers",
      sportsMarketType: "moneyline",
      outcomes: '["Celtics", "Lakers"]',
      outcomePrices: '["0.382", "0.618"]',
      volumeNum: 512000,
      tags: ["sports", "nba"],
    },
  ]);
  assert.deepEqual(idx1Ref, {
    venue: "Polymarket",
    yesProb: 0.618,
    volumeUsd: 512000,
    url: "https://polymarket.com/event/nba-bos-lal-2026-12-05",
  });

  // Multi-word team names (Trail Blazers vs Grizzlies, home at index 1)
  const blazersHome = makeSportsMarket({
    homeName: "Portland Trail Blazers",
    homeCode: "POR",
    awayName: "Memphis Grizzlies",
    awayCode: "MEM",
    lambLabel: "Trail Blazers win",
    wolfLabel: "Grizzlies win",
  });
  const blazersRef = matchPolymarketRef(blazersHome, [
    {
      eventTitle: "Grizzlies vs. Trail Blazers",
      eventSlug: "nba-mem-por-2026-12-05",
      question: "Grizzlies vs. Trail Blazers",
      sportsMarketType: "moneyline",
      outcomes: '["Grizzlies", "Trail Blazers"]',
      outcomePrices: '["0.395", "0.605"]',
      volumeNum: 7001,
      tags: ["nba"],
    },
  ]);
  assert.equal(blazersRef?.yesProb, 0.605);
  assert.equal(blazersRef?.url, "https://polymarket.com/event/nba-mem-por-2026-12-05");
});

test("polymarket: non-matching, prop/spread, cross-league, tokens/poker/onchain markets return null", () => {
  const tokenMarket = INITIAL_MARKETS.find((m) => m.category === "tokens");
  const pokerMarket = INITIAL_MARKETS.find((m) => m.category === "poker");
  const onchainSports = makeSportsMarket({ isOnchain: true });

  const polyPool = [
    {
      eventTitle: "Celtics vs. Lakers",
      eventSlug: "nba-bos-lal-2026-12-05",
      question: "Celtics vs. Lakers",
      sportsMarketType: "moneyline",
      outcomes: '["Celtics", "Lakers"]',
      outcomePrices: '["0.40", "0.60"]',
      tags: ["nba"],
    },
    {
      eventTitle: "Spread: Lakers (-4.5)",
      eventSlug: "nba-bos-lal-spread",
      question: "Spread: Lakers (-4.5)",
      sportsMarketType: "spreads",
      outcomes: '["Lakers", "Celtics"]',
      outcomePrices: '["0.52", "0.48"]',
      tags: ["nba"],
    },
    {
      eventTitle: "Jets vs. Panthers",
      eventSlug: "nhl-wpg-fla-2026-12-05",
      question: "Jets vs. Panthers",
      sportsMarketType: "moneyline",
      outcomes: '["Jets", "Panthers"]',
      outcomePrices: '["0.55", "0.45"]',
      tags: ["nhl"],
    },
  ];

  assert.equal(matchPolymarketRef(tokenMarket, polyPool), null);
  assert.equal(matchPolymarketRef(pokerMarket, polyPool), null);
  assert.equal(matchPolymarketRef(onchainSports, polyPool), null);

  // Spread / total / 2H markets must never match even if no moneyline exists
  const lakersHome = makeSportsMarket();
  assert.equal(
    matchPolymarketRef(lakersHome, [
      {
        eventTitle: "Lakers vs. Celtics",
        eventSlug: "nba-lal-bos-2026-12-05",
        question: "Spread: Lakers (-4.5)",
        sportsMarketType: "spreads",
        outcomes: '["Lakers", "Celtics"]',
        outcomePrices: '["0.50", "0.50"]',
      },
      {
        eventTitle: "Lakers vs. Celtics",
        eventSlug: "nba-lal-bos-2026-12-05",
        question: "Lakers vs. Celtics: 2H Moneyline",
        sportsMarketType: "second_half_moneyline",
        outcomes: '["Lakers", "Celtics"]',
        outcomePrices: '["0.50", "0.50"]',
      },
      {
        eventTitle: "Lakers vs. Celtics",
        eventSlug: "nba-lal-bos-2026-12-05",
        question: "Lakers vs. Celtics: O/U 221.5",
        sportsMarketType: "totals",
        outcomes: '["Over", "Under"]',
        outcomePrices: '["0.50", "0.50"]',
      },
    ]),
    null
  );

  // Cross-league collision guard: NFL NY Jets vs Carolina Panthers MUST NOT match NHL Winnipeg Jets vs Florida Panthers
  const nflJetsPanthers = makeSportsMarket({
    league: "NFL",
    homeName: "New York Jets",
    homeCode: "NYJ",
    awayName: "Carolina Panthers",
    awayCode: "CAR",
    lambLabel: "Jets win",
    wolfLabel: "Panthers win",
  });
  assert.equal(matchPolymarketRef(nflJetsPanthers, polyPool), null);

  // Date proximity guard: rematch 20 days later must not match
  const farMatch = matchPolymarketRef(
    makeSportsMarket({ startsAtIso: "2026-12-05T02:30:00Z" }),
    [
      {
        eventTitle: "Celtics vs. Lakers",
        eventSlug: "nba-bos-lal-2026-12-25",
        question: "Celtics vs. Lakers",
        sportsMarketType: "moneyline",
        outcomes: '["Celtics", "Lakers"]',
        outcomePrices: '["0.40", "0.60"]',
        tags: ["nba"],
      },
    ]
  );
  assert.equal(farMatch, null);

  // URL slug sanitization
  assert.equal(buildPolymarketEventUrl("nba-bos-det-2026-12-05"), "https://polymarket.com/event/nba-bos-det-2026-12-05");
  assert.equal(buildPolymarketEventUrl("../admin?x=1"), undefined);
  assert.equal(buildPolymarketEventUrl("javascript:alert(1)"), undefined);
  assert.equal(buildPolymarketEventUrl(""), undefined);
});

test("polymarket property (200 seeded cases): orientation invariance & malformed fuzz never crashes", () => {
  let seed = 0x51a7c3d1;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  const pairs = [
    { league: "NBA", home: "Detroit Pistons", homeCode: "DET", homeShort: "Pistons", away: "Boston Celtics", awayCode: "BOS", awayShort: "Celtics" },
    { league: "NHL", home: "Anaheim Ducks", homeCode: "ANA", homeShort: "Ducks", away: "Seattle Kraken", awayCode: "SEA", awayShort: "Kraken" },
    { league: "NFL", home: "Chicago Bears", homeCode: "CHI", homeShort: "Bears", away: "Jacksonville Jaguars", awayCode: "JAX", awayShort: "Jaguars" },
    { league: "NHL", home: "Vegas Golden Knights", homeCode: "VGK", homeShort: "Golden Knights", away: "Winnipeg Jets", awayCode: "WPG", awayShort: "Jets" },
  ];

  for (let i = 0; i < 200; i += 1) {
    const pair = pairs[i % pairs.length];
    const pHome = Math.round((0.01 + nextRand() * 0.98) * 10000) / 10000;
    const pAway = Math.round((1 - pHome) * 10000) / 10000;
    const homeFirst = (i & 1) === 0;
    const asJsonString = (i & 2) === 0;

    const outcomesArr = homeFirst
      ? [pair.homeShort, pair.awayShort]
      : [pair.awayShort, pair.homeShort];
    const pricesArr = homeFirst ? [pHome, pAway] : [pAway, pHome];

    const market = makeSportsMarket({
      league: pair.league,
      homeName: pair.home,
      homeCode: pair.homeCode,
      awayName: pair.away,
      awayCode: pair.awayCode,
      lambLabel: `${pair.homeShort} win`,
      wolfLabel: `${pair.awayShort} win`,
    });

    const ref = matchPolymarketRef(market, [
      {
        eventTitle: `${outcomesArr[0]} vs. ${outcomesArr[1]}`,
        eventSlug: `${pair.league.toLowerCase()}-${pair.awayCode.toLowerCase()}-${pair.homeCode.toLowerCase()}-2026-12-05`,
        question: `${outcomesArr[0]} vs. ${outcomesArr[1]}`,
        sportsMarketType: "moneyline",
        outcomes: asJsonString ? JSON.stringify(outcomesArr) : outcomesArr,
        outcomePrices: asJsonString
          ? JSON.stringify(pricesArr.map(String))
          : pricesArr,
        tags: [pair.league.toLowerCase()],
      },
    ]);

    assert.ok(ref, `Expected match on iteration ${i}`);
    assert.ok(
      Math.abs(ref.yesProb - pHome) < 1e-4,
      `Expected yesProb=${pHome} (homeFirst=${homeFirst}), got ${ref.yesProb}`
    );
  }

  // Adversarial malformed inputs never throw
  const adversarial = [
    { outcomes: "{broken", outcomePrices: "[0.5, 0.5]" },
    { outcomes: ["Lakers", "Celtics"], outcomePrices: ["NaN", "1"] },
    { outcomes: [123, null], outcomePrices: [0.5, 0.5] },
    { outcomes: ["Lakers", "Celtics"], outcomePrices: [-1, 2] },
    {},
    null,
  ];
  const sampleMarket = makeSportsMarket();
  assert.equal(matchPolymarketRef(sampleMarket, adversarial), null);
  assert.deepEqual(flattenGammaEvents(null), []);
});

test("polymarket: offline graceful fallback, in-flight dedup, stale-while-error, and live-feeds enrichment", async () => {
  resetLiveFeedsCache();
  resetPolymarketCache();
  const origFetch = globalThis.fetch;

  // 1. Offline Gamma fallback: fetchPolymarketMarkets returns { ok: false, markets: [] } cleanly
  globalThis.fetch = async () => {
    throw new Error("Simulated Gamma DNS failure");
  };
  try {
    const offline = await fetchPolymarketMarkets();
    assert.deepEqual(offline, { ok: false, markets: [] });

    const payloadOffline = await getLiveMarketsPayload();
    assert.ok(payloadOffline.markets.length > 0);
    assert.deepEqual(payloadOffline.sources.polymarket, { ok: false, matched: 0 });
  } finally {
    resetLiveFeedsCache();
    resetPolymarketCache();
  }

  // 2. Healthy Gamma + ESPN: verifies in-flight dedup, cache hit, stale-on-error, and live-feeds enrichment
  let gammaCalls = 0;
  let failGamma = false;

  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("gamma-api.polymarket.com")) {
      gammaCalls += 1;
      if (failGamma) {
        throw new Error("Gamma temporary 503");
      }
      return makeJsonResponse([
        {
          id: "ev-bos-lal",
          title: "Lakers vs. Celtics",
          slug: "nba-lal-bos-2026-12-05",
          active: true,
          closed: false,
          tags: [{ slug: "nba" }],
          markets: [
            {
              id: "m-ml",
              question: "Lakers vs. Celtics",
              sportsMarketType: "moneyline",
              outcomes: '["Lakers", "Celtics"]',
              outcomePrices: '["0.382", "0.618"]',
              volumeNum: 125000,
              active: true,
              closed: false,
            },
            {
              id: "m-spread",
              question: "Spread: Celtics (-4.5)",
              sportsMarketType: "spreads",
              outcomes: '["Celtics", "Lakers"]',
              outcomePrices: '["0.50", "0.50"]',
              volumeNum: 5000,
              active: true,
              closed: false,
            },
          ],
        },
      ]);
    }
    if (url.includes("espn.com")) {
      return makeJsonResponse({
        events: [
          {
            id: "401700099",
            date: "2026-12-05T01:00:00Z",
            status: {
              clock: 300,
              displayClock: "5:00",
              period: 3,
              type: { state: "in", shortDetail: "Q3 5:00" },
            },
            competitions: [
              {
                id: "401700099",
                competitors: [
                  {
                    id: "1",
                    homeAway: "home",
                    score: "82",
                    team: {
                      abbreviation: "BOS",
                      displayName: "Boston Celtics",
                      shortDisplayName: "Celtics",
                    },
                  },
                  {
                    id: "2",
                    homeAway: "away",
                    score: "78",
                    team: {
                      abbreviation: "LAL",
                      displayName: "Los Angeles Lakers",
                      shortDisplayName: "Lakers",
                    },
                  },
                ],
              },
            ],
          },
        ],
      });
    }
    return makeJsonResponse({}, 404);
  };

  try {
    // Concurrent fetchPolymarketMarkets calls must share one in-flight batch
    const [r1, r2] = await Promise.all([
      fetchPolymarketMarkets(),
      fetchPolymarketMarkets(),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r1.markets.length, 1, "Only moneyline market should be retained");
    const callsAfterBatch = gammaCalls;

    // Warm 30s cache hit makes 0 new requests
    const r3 = await fetchPolymarketMarkets();
    assert.equal(r3.ok, true);
    assert.equal(gammaCalls, callsAfterBatch);

    // Live-feeds payload enriches the matched Celtics-home ESPN game with YES=Celtics (0.618, index 1!)
    const livePayload = await getLiveMarketsPayload();
    assert.equal(livePayload.sources.polymarket.ok, true);
    assert.ok(livePayload.sources.polymarket.matched >= 1);
    const bosMarket = livePayload.markets.find((m) => m.id === "espn-nba-401700099");
    assert.ok(bosMarket?.externalRef, "Expected Celtics-home ESPN market to have Polymarket externalRef");
    assert.equal(bosMarket.externalRef.venue, "Polymarket");
    assert.equal(bosMarket.externalRef.yesProb, 0.618);
    assert.equal(bosMarket.externalRef.url, "https://polymarket.com/event/nba-lal-bos-2026-12-05");

    // Stale-while-error fallback after 30s TTL expires but within 5m stale window
    const store = globalThis.__kindredPolymarketCache;
    assert.ok(store?.cache);
    store.cache.ts = Date.now() - 35_000;
    failGamma = true;
    const stale = await fetchPolymarketMarkets();
    assert.equal(stale.ok, true);
    assert.equal(stale.markets.length, 1);
  } finally {
    globalThis.fetch = origFetch;
    resetLiveFeedsCache();
    resetPolymarketCache();
  }
});
