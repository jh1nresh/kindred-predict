import test from "node:test";
import assert from "node:assert/strict";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddress,
} from "@solana/spl-token";
import {
  WRAPPED_SOL_MINT,
  ZAP_DEFAULT_MAX_ACCOUNTS,
  ZAP_PRESET_TOKENS,
  assembleAtomicJupiterZapTransaction,
  buildAtomicJupiterZapTransaction,
  deserializeJupiterInstruction,
  fetchWalletSplTokens,
  fromTokenRawAmount,
  isDirectCollateralMint,
  isValidSolanaPubkey,
  quoteAnyTokenZap,
  toTokenRawAmount,
} from "../src/lib/jupiter-zap.ts";
import {
  DEVNET_USDC_MINT,
  MAINNET_USDC_MINT,
  PM_AMM_PROGRAM_ID,
} from "../src/lib/solana-config.ts";

const CU_HEAVY = 1_400_000;

test("jupiter-zap: preset tokens include USDC, SOL, JitoSOL, JUP, BONK, WIF with valid Solana mints", () => {
  const symbols = ZAP_PRESET_TOKENS.map((t) => t.symbol);
  assert.deepEqual(symbols, ["USDC", "SOL", "JitoSOL", "JUP", "BONK", "WIF"]);
  for (const token of ZAP_PRESET_TOKENS) {
    assert.equal(
      isValidSolanaPubkey(token.mint),
      true,
      `Preset token ${token.symbol} must have valid base58 mint`
    );
    assert.ok(token.decimals >= 5 && token.decimals <= 9);
  }
  assert.equal(ZAP_DEFAULT_MAX_ACCOUNTS, 28);
});

test("jupiter-zap property: toTokenRawAmount and fromTokenRawAmount round-trip accurately", () => {
  const cases = [
    { ui: 1.25, decimals: 9, expectedRaw: "1250000000" },
    { ui: 100.5, decimals: 6, expectedRaw: "100500000" },
    { ui: 250000, decimals: 5, expectedRaw: "25000000000" },
    { ui: 0.00001, decimals: 5, expectedRaw: "1" },
  ];

  for (const c of cases) {
    const raw = toTokenRawAmount(c.ui, c.decimals);
    assert.equal(raw, c.expectedRaw);
    const back = fromTokenRawAmount(raw, c.decimals);
    assert.ok(Math.abs(back - c.ui) < 1e-12);
  }

  assert.equal(toTokenRawAmount(0, 6), "0");
  assert.equal(toTokenRawAmount(-5, 6), "0");
  assert.equal(toTokenRawAmount(Number.NaN, 6), "0");
  assert.equal(fromTokenRawAmount("not-a-number", 6), 0);
});

test("jupiter-zap: isDirectCollateralMint handles Mainnet USDC and Devnet mUSDC accurately", () => {
  assert.equal(isDirectCollateralMint(MAINNET_USDC_MINT, "mainnet"), true);
  assert.equal(isDirectCollateralMint(MAINNET_USDC_MINT, "devnet"), true);
  assert.equal(isDirectCollateralMint(DEVNET_USDC_MINT, "devnet"), true);
  assert.equal(isDirectCollateralMint(DEVNET_USDC_MINT, "mainnet"), false);
  assert.equal(isDirectCollateralMint(WRAPPED_SOL_MINT, "mainnet"), false);
});

test("jupiter-zap: quoteAnyTokenZap short-circuits direct USDC and proxies non-USDC quotes with maxAccounts=28", async () => {
  let fetchCalls = 0;
  const direct = await quoteAnyTokenZap({
    inputMint: MAINNET_USDC_MINT,
    inputAmountRaw: "25000000",
    inputDecimals: 6,
    network: "mainnet",
    fetchImpl: async () => {
      fetchCalls += 1;
      throw new Error("Should not fetch for direct USDC");
    },
  });
  assert.equal(fetchCalls, 0);
  assert.equal(direct.isDirectUsdc, true);
  assert.equal(direct.estimatedUsdcOut, 25);
  assert.equal(direct.canExecuteAtomicZap, true);

  let capturedUrl = "";
  const mockFetch = async (url) => {
    capturedUrl = String(url);
    return new Response(
      JSON.stringify({
        ok: true,
        quote: {
          inputMint: WRAPPED_SOL_MINT,
          inAmount: "1250000000",
          outputMint: MAINNET_USDC_MINT,
          outAmount: "168400000",
          otherAmountThreshold: "167558000",
          priceImpactPct: "0.0012",
          routePlan: [
            { swapInfo: { label: "Orca V2" } },
            { swapInfo: { label: "Raydium CLMM" } },
            { swapInfo: { label: "Orca V2" } },
          ],
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };

  // Mainnet quote
  const mainnetQuote = await quoteAnyTokenZap({
    inputMint: WRAPPED_SOL_MINT,
    inputAmountRaw: "1250000000",
    inputDecimals: 9,
    network: "mainnet",
    fetchImpl: mockFetch,
  });
  assert.ok(capturedUrl.includes("/api/jupiter/quote?"));
  assert.ok(capturedUrl.includes("maxAccounts=28"));
  assert.ok(capturedUrl.includes(`outputMint=${MAINNET_USDC_MINT}`));
  assert.equal(mainnetQuote.isDirectUsdc, false);
  assert.equal(mainnetQuote.estimatedUsdcOut, 168.4);
  assert.equal(mainnetQuote.minUsdcOut, 167.558);
  assert.equal(mainnetQuote.canExecuteAtomicZap, true);
  assert.equal(mainnetQuote.networkNote, null);
  assert.deepEqual(mainnetQuote.routeLabels, ["Orca V2", "Raydium CLMM"]);
  assert.ok(Math.abs(mainnetQuote.priceImpactPct - 0.12) < 1e-9);

  // Devnet quote still previews Mainnet conversion cleanly while marking Devnet execution note
  const devnetPreview = await quoteAnyTokenZap({
    inputMint: WRAPPED_SOL_MINT,
    inputAmountRaw: "1250000000",
    inputDecimals: 9,
    network: "devnet",
    fetchImpl: mockFetch,
  });
  assert.equal(devnetPreview.estimatedUsdcOut, 168.4);
  assert.equal(devnetPreview.canExecuteAtomicZap, false);
  assert.ok(devnetPreview.networkNote && devnetPreview.networkNote.includes("mUSDC"));
});

test("jupiter-zap: fetchWalletSplTokens reads native SOL, SPL, Token-2022, and arbitrary unknown tokens", async () => {
  const owner = Keypair.generate().publicKey.toBase58();
  const customMint = Keypair.generate().publicKey.toBase58();
  const jupMint = ZAP_PRESET_TOKENS.find((t) => t.symbol === "JUP").mint;

  const mockConnection = {
    async getBalance() {
      return 2_500_000_000; // 2.5 SOL
    },
    async getParsedTokenAccountsByOwner(_owner, filter) {
      if (filter.programId.equals(TOKEN_PROGRAM_ID)) {
        return {
          value: [
            // Non-zero JUP
            {
              account: {
                data: {
                  parsed: {
                    info: {
                      mint: jupMint,
                      tokenAmount: { amount: "50000000", decimals: 6 },
                    },
                  },
                },
              },
            },
            // Zero-balance account -> must be skipped
            {
              account: {
                data: {
                  parsed: {
                    info: {
                      mint: MAINNET_USDC_MINT,
                      tokenAmount: { amount: "0", decimals: 6 },
                    },
                  },
                },
              },
            },
            // Duplicate JUP account -> must aggregate
            {
              account: {
                data: {
                  parsed: {
                    info: {
                      mint: jupMint,
                      tokenAmount: { amount: "25000000", decimals: 6 },
                    },
                  },
                },
              },
            },
          ],
        };
      }
      if (filter.programId.equals(TOKEN_2022_PROGRAM_ID)) {
        return {
          value: [
            // Arbitrary Token-2022 SPL token
            {
              account: {
                data: {
                  parsed: {
                    info: {
                      mint: customMint,
                      tokenAmount: { amount: "420000000", decimals: 6 },
                    },
                  },
                },
              },
            },
          ],
        };
      }
      return { value: [] };
    },
  };

  const tokens = await fetchWalletSplTokens(owner, "mainnet", mockConnection);
  assert.equal(tokens.length, 3, "Should include SOL, aggregated JUP, and arbitrary Token-2022 mint");
  assert.equal(tokens[0].symbol, "SOL");
  assert.equal(tokens[0].uiAmount, 2.5);
  assert.equal(tokens[0].isNativeSol, true);

  assert.equal(tokens[1].symbol, "JUP");
  assert.equal(tokens[1].uiAmount, 75);
  assert.equal(tokens[1].rawAmount, "75000000");
  assert.equal(tokens[1].isPreset, true);

  assert.equal(tokens[2].mint, customMint);
  assert.equal(tokens[2].uiAmount, 420);
  assert.equal(tokens[2].isPreset, false);
  assert.equal(tokens[2].tokenProgram, "spl-token-2022");
});

test("jupiter-zap: buildAtomicJupiterZapTransaction rejects Devnet cleanly with mUSDC guidance", async () => {
  await assert.rejects(
    () =>
      buildAtomicJupiterZapTransaction({
        network: "devnet",
        userPubkey: Keypair.generate().publicKey.toBase58(),
        inputMint: WRAPPED_SOL_MINT,
        inputAmountRaw: "1000000000",
        marketPda: Keypair.generate().publicKey.toBase58(),
        side: "YES",
      }),
    /Devnet.*mUSDC/i
  );
});

test("jupiter-zap: assembleAtomicJupiterZapTransaction compiles v0 tx, deduplicates CU limit & ATAs", async () => {
  const payer = Keypair.generate().publicKey;
  const usdcMint = new PublicKey(MAINNET_USDC_MINT);
  const yesMint = Keypair.generate().publicKey;
  const jupProgram = Keypair.generate().publicKey;
  const predictProgram = new PublicKey(PM_AMM_PROGRAM_ID);

  const userUsdcAta = await getAssociatedTokenAddress(usdcMint, payer);
  const userYesAta = await getAssociatedTokenAddress(yesMint, payer);

  const serializeIx = (ix) => ({
    programId: ix.programId.toBase58(),
    accounts: ix.keys.map((k) => ({
      pubkey: k.pubkey.toBase58(),
      isSigner: k.isSigner,
      isWritable: k.isWritable,
    })),
    data: Buffer.from(ix.data).toString("base64"),
  });

  // Jupiter emits BOTH SetComputeUnitLimit(200k) and SetComputeUnitPrice(5000)
  const jupCuLimit = ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 });
  const jupCuPrice = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 5_000 });
  // Jupiter setup already creates user's USDC ATA
  const jupUsdcAtaIx = createAssociatedTokenAccountIdempotentInstruction(
    payer,
    userUsdcAta,
    payer,
    usdcMint
  );
  const jupSwapIx = new TransactionInstruction({
    programId: jupProgram,
    keys: [{ pubkey: payer, isSigner: true, isWritable: true }],
    data: Buffer.from([9, 9, 9]),
  });
  const jupCleanupIx = new TransactionInstruction({
    programId: jupProgram,
    keys: [{ pubkey: payer, isSigner: true, isWritable: true }],
    data: Buffer.from([8, 8]),
  });

  // $PREDICT requests BOTH userUsdcAta (duplicate!) and userYesAta (new!)
  const predictUsdcAtaDup = createAssociatedTokenAccountIdempotentInstruction(
    payer,
    userUsdcAta,
    payer,
    usdcMint
  );
  const predictYesAtaNew = createAssociatedTokenAccountIdempotentInstruction(
    payer,
    userYesAta,
    payer,
    yesMint
  );
  const predictSwapIx = new TransactionInstruction({
    programId: predictProgram,
    keys: [{ pubkey: payer, isSigner: true, isWritable: true }],
    data: Buffer.from([7, 7, 7, 7]),
  });

  const vtx = assembleAtomicJupiterZapTransaction({
    payerKey: payer,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
    jupiterInstructions: {
      computeBudgetInstructions: [serializeIx(jupCuLimit), serializeIx(jupCuPrice)],
      setupInstructions: [serializeIx(jupUsdcAtaIx)],
      swapInstruction: serializeIx(jupSwapIx),
      cleanupInstruction: serializeIx(jupCleanupIx),
      addressLookupTableAddresses: [],
    },
    predictAtaIxs: [predictUsdcAtaDup, predictYesAtaNew],
    predictSwapIx,
    lookupTableAccounts: [],
  });

  assert.equal(vtx.version, 0, "Must compile to Solana VersionedTransaction v0");
  const compiled = vtx.message.compiledInstructions;
  const keys = vtx.message.staticAccountKeys;

  // Expected order:
  // 0: SetComputeUnitLimit(CU.HEAVY)
  // 1: SetComputeUnitPrice(5000)
  // 2: Jupiter setup (userUsdcAta)
  // 3: $PREDICT setup (userYesAta) — duplicate userUsdcAta stripped!
  // 4: Jupiter swap
  // 5: Jupiter cleanup
  // 6: $PREDICT swap
  assert.equal(compiled.length, 7);

  const cbIxs = compiled.filter((ci) =>
    keys[ci.programIdIndex].equals(ComputeBudgetProgram.programId)
  );
  assert.equal(cbIxs.length, 2, "Must have exactly 1 CU limit + 1 CU price instruction");
  assert.equal(cbIxs[0].data[0], 2, "First CB ix must be SetComputeUnitLimit");
  assert.equal(Buffer.from(cbIxs[0].data).readUInt32LE(1), CU_HEAVY);
  assert.equal(cbIxs[1].data[0], 3, "Second CB ix must preserve SetComputeUnitPrice");

  const ataIxs = compiled.filter((ci) =>
    keys[ci.programIdIndex].equals(ASSOCIATED_TOKEN_PROGRAM_ID)
  );
  assert.equal(ataIxs.length, 2, "Duplicate userUsdcAta creation must be stripped");

  const lastIx = compiled[compiled.length - 1];
  assert.equal(
    keys[lastIx.programIdIndex].toBase58(),
    predictProgram.toBase58(),
    "Final atomic instruction must be $PREDICT swap"
  );

  // Sanity check deserializeJupiterInstruction rejects bad programId
  assert.throws(() =>
    deserializeJupiterInstruction({
      programId: "not-valid-pubkey",
      accounts: [],
      data: "",
    })
  );
});
