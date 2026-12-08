import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

import { GET as getJupiterQuote } from "@/app/api/jupiter/quote/route";
import { POST as postJupiterSwapInstructions } from "@/app/api/jupiter/swap-instructions/route";
import { GET as getEarnYields } from "@/app/api/earn/yields/route";
import { GET as getSportsSummary } from "@/app/api/sports/summary/route";
import { GET as getMarkets } from "@/app/api/markets/route";
import { GET as getOnchainMarkets } from "@/app/api/onchain/markets/route";
import { MAINNET_USDC_MINT } from "@/lib/solana-config";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const VALID_WALLET = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";

async function withMockFetch(mockImpl, fn) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockImpl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("api/jupiter/quote: rejects invalid query inputs with HTTP 400", async () => {
  const badCases = [
    "http://localhost/api/jupiter/quote?inputMint=not-a-pubkey&amount=1000000",
    `http://localhost/api/jupiter/quote?inputMint=${SOL_MINT}&outputMint=bad&amount=1000000`,
    `http://localhost/api/jupiter/quote?inputMint=${MAINNET_USDC_MINT}&outputMint=${MAINNET_USDC_MINT}&amount=1000000`,
    `http://localhost/api/jupiter/quote?inputMint=${SOL_MINT}&amount=0`,
    `http://localhost/api/jupiter/quote?inputMint=${SOL_MINT}&amount=12.34`,
    `http://localhost/api/jupiter/quote?inputMint=${SOL_MINT}&amount=1000000&slippageBps=99999`,
    `http://localhost/api/jupiter/quote?inputMint=${SOL_MINT}&amount=1000000&maxAccounts=2`,
  ];

  for (const url of badCases) {
    const res = await getJupiterQuote(new NextRequest(url));
    assert.equal(res.status, 400, `Expected 400 for ${url}`);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(typeof body.error, "string");
  }
});

test("api/jupiter/quote: returns normalized USDC quote on 200 and maps upstream timeout/5xx to 504/502", async () => {
  await withMockFetch(
    async () =>
      new Response(
        JSON.stringify({
          inputMint: SOL_MINT,
          outputMint: MAINNET_USDC_MINT,
          inAmount: "1000000000",
          outAmount: "145500000",
          priceImpactPct: "0.0012",
          routePlan: [{ swapInfo: { label: "Whirlpool" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      ),
    async () => {
      const res = await getJupiterQuote(
        new NextRequest(
          `http://localhost/api/jupiter/quote?inputMint=${SOL_MINT}&amount=1000000000`
        )
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(body.outAmountUsdc, 145.5);
      assert.deepEqual(body.routeLabels, ["Whirlpool"]);
    }
  );

  await withMockFetch(
    async () => {
      const err = new Error("aborted");
      err.name = "TimeoutError";
      throw err;
    },
    async () => {
      const res = await getJupiterQuote(
        new NextRequest(
          `http://localhost/api/jupiter/quote?inputMint=${SOL_MINT}&amount=1000000000`
        )
      );
      assert.equal(res.status, 504);
      const body = await res.json();
      assert.equal(body.ok, false);
    }
  );

  await withMockFetch(
    async () => new Response(JSON.stringify({ error: "upstream fail" }), { status: 503 }),
    async () => {
      const res = await getJupiterQuote(
        new NextRequest(
          `http://localhost/api/jupiter/quote?inputMint=${SOL_MINT}&amount=1000000000`
        )
      );
      assert.equal(res.status, 502);
    }
  );
});

test("api/jupiter/swap-instructions: validates JSON/pubkeys/quote and returns no-store instructions", async () => {
  const invalidJsonReq = new NextRequest("http://localhost/api/jupiter/swap-instructions", {
    method: "POST",
    body: "{not-json",
    headers: { "content-type": "application/json" },
  });
  assert.equal((await postJupiterSwapInstructions(invalidJsonReq)).status, 400);

  const badPubkeyReq = new NextRequest("http://localhost/api/jupiter/swap-instructions", {
    method: "POST",
    body: JSON.stringify({ userPublicKey: "bad-key", quoteResponse: {} }),
    headers: { "content-type": "application/json" },
  });
  assert.equal((await postJupiterSwapInstructions(badPubkeyReq)).status, 400);

  const badQuoteReq = new NextRequest("http://localhost/api/jupiter/swap-instructions", {
    method: "POST",
    body: JSON.stringify({
      userPublicKey: VALID_WALLET,
      quoteResponse: { inputMint: SOL_MINT, outputMint: MAINNET_USDC_MINT, inAmount: "0", outAmount: "1" },
    }),
    headers: { "content-type": "application/json" },
  });
  assert.equal((await postJupiterSwapInstructions(badQuoteReq)).status, 400);

  const validBody = {
    userPublicKey: VALID_WALLET,
    quoteResponse: {
      inputMint: SOL_MINT,
      outputMint: MAINNET_USDC_MINT,
      inAmount: "1000000000",
      outAmount: "145500000",
    },
  };

  await withMockFetch(
    async () =>
      new Response(
        JSON.stringify({
          swapInstruction: { programId: SOL_MINT, accounts: [], data: "AA==" },
          addressLookupTableAddresses: [VALID_WALLET],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      ),
    async () => {
      const req = new NextRequest("http://localhost/api/jupiter/swap-instructions", {
        method: "POST",
        body: JSON.stringify(validBody),
        headers: { "content-type": "application/json" },
      });
      const res = await postJupiterSwapInstructions(req);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.equal(data.instructions.swapInstruction.programId, SOL_MINT);
      assert.deepEqual(data.instructions.addressLookupTableAddresses, [VALID_WALLET]);
    }
  );
});

test("api/earn/yields: never fabricates APY or caches outage, then serves live DeFiLlama adapters", async () => {
  // 1) Outage first — must return live: false, null APYs, Cache-Control: no-store, and NOT poison cache
  await withMockFetch(
    async () => new Response("upstream down", { status: 503 }),
    async () => {
      const res = await getEarnYields();
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const body = await res.json();
      assert.equal(body.live, false);
      assert.equal(body.blendedBaseApyPct, null);
    }
  );

  // 2) Subsequent healthy upstream — proves outage was NOT cached
  await withMockFetch(
    async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              pool: "jup-usdc-1",
              chain: "Solana",
              project: "jupiter-lend",
              symbol: "USDC",
              tvlUsd: 400_000_000,
              apy: 3.6,
              apyBase: 3.6,
              apyMean30d: 4.1,
            },
            {
              pool: "kamino-usdc-1",
              chain: "Solana",
              project: "kamino-lend",
              symbol: "USDC",
              tvlUsd: 80_000_000,
              apy: 3.0,
              apyBase: 3.0,
              apyMean30d: 3.2,
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      ),
    async () => {
      const res = await getEarnYields();
      assert.equal(res.status, 200);
      assert.match(res.headers.get("cache-control") ?? "", /s-maxage=120/);
      const body = await res.json();
      assert.equal(body.live, true);
      assert.equal(body.primaryAdapter?.apyPct, 3.6);
      assert.equal(body.secondaryAdapter?.apyPct, 3.0);
    }
  );
});

test("api/sports/summary: enforces strict sport/league pairing and no-store on upstream errors", async () => {
  const invalidCases = [
    "http://localhost/api/sports/summary?sport=basketball&league=nhl&event=12345",
    "http://localhost/api/sports/summary?sport=cricket&league=nba&event=12345",
    "http://localhost/api/sports/summary?sport=basketball&league=nba&event=abc",
    "http://localhost/api/sports/summary?sport=basketball&league=nba&event=",
  ];
  for (const url of invalidCases) {
    const res = await getSportsSummary(new NextRequest(url));
    assert.equal(res.status, 400, `Expected 400 for ${url}`);
  }

  await withMockFetch(
    async () => {
      throw new Error("network down");
    },
    async () => {
      const res = await getSportsSummary(
        new NextRequest(
          "http://localhost/api/sports/summary?sport=basketball&league=nba&event=401705000"
        )
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const body = await res.json();
      assert.deepEqual(body.plays, []);
    }
  );
});

test("api/markets & api/onchain/markets: degrade cleanly on total outage without caching empty RPC errors", async () => {
  await withMockFetch(
    async () => {
      throw new Error("total outage");
    },
    async () => {
      const marketsRes = await getMarkets();
      assert.equal(marketsRes.status, 200);
      assert.equal(
        marketsRes.headers.get("cache-control"),
        "no-store",
        "Total upstream outage on /api/markets must never poison CDN cache with s-maxage"
      );
      const marketsBody = await marketsRes.json();
      assert.ok(Array.isArray(marketsBody.markets) && marketsBody.markets.length > 0);
      for (const m of marketsBody.markets) {
        assert.equal(m.volumeUsdc, 0, "Outage fallback must never leak synthetic volume");
        assert.equal(m.tradersCount, 0, "Outage fallback must never leak synthetic tradersCount");
      }

      const onchainRes = await getOnchainMarkets(
        new NextRequest("http://localhost/api/onchain/markets?network=devnet")
      );
      assert.equal(onchainRes.status, 200);
      assert.equal(onchainRes.headers.get("cache-control"), "no-store");
      const onchainBody = await onchainRes.json();
      assert.equal(onchainBody.ok, false);
      assert.deepEqual(onchainBody.markets, []);
    }
  );
});
