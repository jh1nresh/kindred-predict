import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

import { GET as getJupiterQuote } from "@/app/api/jupiter/quote/route";
import { POST as postJupiterSwapInstructions } from "@/app/api/jupiter/swap-instructions/route";
import { GET as getEarnYields } from "@/app/api/earn/yields/route";
import { GET as getSportsSummary } from "@/app/api/sports/summary/route";
import { GET as getMarkets } from "@/app/api/markets/route";
import { GET as getOnchainMarkets } from "@/app/api/onchain/markets/route";
import { GET as getKlpVault } from "@/app/api/klp-vault/route";
import { POST as postSolanaRpc } from "@/app/api/rpc/solana/route";
import { GET as getCoinGeckoLongTail } from "@/app/api/coingecko/longtail/route";
import { GET as getCoinGeckoWallet } from "@/app/api/coingecko/wallet/route";
import { resetCoinGeckoAnalystCache } from "@/lib/coingecko-analyst";
import { AccountLayout, MintLayout, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  deriveKlpVaultPdas,
  encodeKlpVaultState,
} from "@/lib/klp-vault";
import {
  DEVNET_USDC_MINT,
  KLP_VAULT_DEVNET_PROGRAM_ID,
  MAINNET_USDC_MINT,
} from "@/lib/solana-config";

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

test("api/klp-vault: returns no-store on RPC outage without poisoning cache, then serves decoded VaultState", async () => {
  // 1) RPC failure -> degraded ok: false + Cache-Control: no-store
  await withMockFetch(
    async () => {
      throw new Error("devnet rpc unreachable");
    },
    async () => {
      const degradedRes = await getKlpVault();
      assert.equal(degradedRes.status, 200);
      assert.equal(degradedRes.headers.get("cache-control"), "no-store");
      const degradedBody = await degradedRes.json();
      assert.equal(degradedBody.ok, false);
      assert.equal(degradedBody.programId, KLP_VAULT_DEVNET_PROGRAM_ID);
      assert.equal(typeof degradedBody.error, "string");
    }
  );

  // 2) Healthy RPC getMultipleAccountsInfo -> decodes canonical VaultState + SPL reserve & supply
  const pdas = deriveKlpVaultPdas(KLP_VAULT_DEVNET_PROGRAM_ID, DEVNET_USDC_MINT);
  const authority = Keypair.generate().publicKey;
  const stateBytes = encodeKlpVaultState({
    authority: authority.toBase58(),
    collateralMint: DEVNET_USDC_MINT,
    klpMint: pdas.klpMint.toBase58(),
    vaultCollateral: pdas.vaultCollateral.toBase58(),
    reserveTargetBps: 7500,
    jupiterWeightBps: 7000,
    kaminoWeightBps: 3000,
    deployedPmAmmUsdcRaw: 20_000_000n,
    totalYieldAccruedUsdcRaw: 500_000n,
    totalDepositsCount: 2,
    totalAllocationsCount: 1,
    paused: false,
    bump: pdas.vaultStateBump,
    signerBump: pdas.vaultSignerBump,
  });

  const tokenBuf = Buffer.alloc(AccountLayout.span);
  AccountLayout.encode(
    {
      mint: new PublicKey(DEVNET_USDC_MINT),
      owner: pdas.vaultSigner,
      amount: 80_500_000n,
      delegateOption: 0,
      delegate: PublicKey.default,
      state: 1,
      isNativeOption: 0,
      isNative: 0n,
      delegatedAmount: 0n,
      closeAuthorityOption: 0,
      closeAuthority: PublicKey.default,
    },
    tokenBuf
  );

  const mintBuf = Buffer.alloc(MintLayout.span);
  MintLayout.encode(
    {
      mintAuthorityOption: 1,
      mintAuthority: pdas.vaultSigner,
      supply: 100_000_000n,
      decimals: 6,
      isInitialized: true,
      freezeAuthorityOption: 0,
      freezeAuthority: PublicKey.default,
    },
    mintBuf
  );

  const mkRpcAccount = (buf, owner) => ({
    data: [Buffer.from(buf).toString("base64"), "base64"],
    executable: false,
    lamports: 1_000_000,
    owner,
    rentEpoch: 0,
  });

  await withMockFetch(
    async (_url, init) => {
      const reqJson = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: reqJson.id ?? 1,
          result: {
            context: { slot: 530760200 },
            value: [
              mkRpcAccount(stateBytes, KLP_VAULT_DEVNET_PROGRAM_ID),
              mkRpcAccount(tokenBuf, TOKEN_PROGRAM_ID.toBase58()),
              mkRpcAccount(mintBuf, TOKEN_PROGRAM_ID.toBase58()),
              null,
              null,
              null,
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    },
    async () => {
      const okRes = await getKlpVault();
      assert.equal(okRes.status, 200);
      assert.match(okRes.headers.get("cache-control") ?? "", /s-maxage=10/);
      const body = await okRes.json();
      assert.equal(body.ok, true);
      assert.equal(body.programId, KLP_VAULT_DEVNET_PROGRAM_ID);
      assert.equal(body.vaultStatePda, pdas.vaultState.toBase58());
      assert.equal(body.reserveUsdc, 80.5);
      assert.equal(body.deployedPmAmmUsdc, 20);
      assert.equal(body.totalAssetsUsdc, 100.5);
      assert.equal(body.klpSupply, 100);
      assert.equal(body.navPerKlp, 1.005);
      assert.equal(body.totalYieldAccruedUsdc, 0.5);
      assert.equal(body.totalDepositsCount, 2);
      assert.equal(body.totalAllocationsCount, 1);
      assert.equal(body.e2eProofVault, null);
    }
  );
});

test("api/rpc/solana: enforces method allowlist, validates JSON, and fails over from 403 upstream", async () => {
  // 1) Malformed JSON -> 400 + no-store
  const badRes = await postSolanaRpc(
    new NextRequest("http://localhost/api/rpc/solana?network=mainnet", {
      method: "POST",
      body: "{bad",
    })
  );
  assert.equal(badRes.status, 400);
  assert.equal(badRes.headers.get("cache-control"), "no-store");

  // 2) Disallowed RPC method -> 403 + no-store
  const blockedRes = await postSolanaRpc(
    new NextRequest("http://localhost/api/rpc/solana?network=mainnet", {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "getProgramAccounts",
        params: [],
      }),
    })
  );
  assert.equal(blockedRes.status, 403);
  assert.equal(blockedRes.headers.get("cache-control"), "no-store");

  // 3) Upstream 403 fails over cleanly to backup RPC -> 200 + no-store
  let callCount = 0;
  await withMockFetch(
    async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            error: { code: 403, message: "Access forbidden" },
          }),
          { status: 403, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 9,
          result: { context: { slot: 310000000 }, value: 641594898 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    },
    async () => {
      const okRes = await postSolanaRpc(
        new NextRequest("http://localhost/api/rpc/solana?network=mainnet", {
          method: "POST",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 9,
            method: "getBalance",
            params: [VALID_WALLET],
          }),
        })
      );
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get("cache-control"), "no-store");
      assert.equal(callCount, 2);
      const body = await okRes.json();
      assert.equal(body.result.value, 641594898);
    }
  );
});

test("api/coingecko/longtail & api/coingecko/wallet: validate addresses, never cache failures, and serve CoinGecko Analyst payloads", async () => {
  resetCoinGeckoAnalystCache();

  // 1) Invalid wallet address -> HTTP 400 + no-store
  const badWalletRes = await getCoinGeckoWallet(
    new NextRequest("http://localhost/api/coingecko/wallet?address=../etc/passwd")
  );
  assert.equal(badWalletRes.status, 400);
  assert.equal(badWalletRes.headers.get("cache-control"), "no-store");

  // 2) Outage on /api/coingecko/longtail -> HTTP 200 ok:false + no-store (never cached!)
  await withMockFetch(
    async () => new Response("upstream down", { status: 503 }),
    async () => {
      const outageRes = await getCoinGeckoLongTail();
      assert.equal(outageRes.status, 200);
      assert.equal(outageRes.headers.get("cache-control"), "no-store");
      const outageBody = await outageRes.json();
      assert.equal(outageBody.ok, false);
    }
  );

  // 3) Recovery on /api/coingecko/wallet with mocked Analyst key -> HTTP 200 + no-store
  const prevKey = process.env.COINGECKO_API_KEY;
  process.env.COINGECKO_API_KEY = "CG-test-route-integration-key";
  resetCoinGeckoAnalystCache();
  try {
    await withMockFetch(
      async (url) => {
        const s = String(url);
        if (s.includes("/balances")) {
          return new Response(
            JSON.stringify({
              data: {
                attributes: {
                  total_value_usd: "123.37",
                  balances: [
                    {
                      address: MAINNET_USDC_MINT,
                      symbol: "USDC",
                      name: "USD Coin",
                      token_type: "spl",
                      balance: "86.18",
                      price_usd: "1.0",
                      value_usd: "86.18",
                    },
                  ],
                },
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            data: {
              attributes: {
                total_realized_pnl_usd: 42.5,
                total_unrealized_pnl_usd: 5.25,
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
      async () => {
        const okWallet = await getCoinGeckoWallet(
          new NextRequest(
            `http://localhost/api/coingecko/wallet?address=${VALID_WALLET}`
          )
        );
        assert.equal(okWallet.status, 200);
        assert.equal(okWallet.headers.get("cache-control"), "no-store");
        const body = await okWallet.json();
        assert.equal(body.ok, true);
        assert.equal(body.totalValueUsd, 123.37);
        assert.equal(body.totalRealizedPnlUsd, 42.5);
        assert.equal(body.holdingsCount, 1);
      }
    );
  } finally {
    if (prevKey === undefined) delete process.env.COINGECKO_API_KEY;
    else process.env.COINGECKO_API_KEY = prevKey;
    resetCoinGeckoAnalystCache();
  }
});
