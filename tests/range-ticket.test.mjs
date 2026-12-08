import test from "node:test";
import assert from "node:assert/strict";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddress,
} from "@solana/spl-token";
import {
  assembleAtomicRangeTransaction,
  deduplicateAtaRequests,
  detectRangePairs,
  quoteRangeTicket,
} from "../src/lib/range-ticket.ts";
import { DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID } from "../src/lib/solana-config.ts";

const PROTOCOL_DAO = Keypair.generate().publicKey;
const CU_HEAVY = 1_400_000;

function makePriceMarket(overrides) {
  const id = overrides.id ?? "m-1";
  return {
    id,
    slug: id,
    category: "tokens",
    categoryLabel: "On-chain Devnet",
    status: "live",
    question: overrides.question,
    lambLabel: "YES outcome",
    wolfLabel: "NO outcome",
    yesProb: overrides.yesProb ?? 0.5,
    change24hPct: 0,
    initialL: overrides.initialL ?? 5000,
    totalDurationSec: overrides.totalDurationSec ?? 86400,
    remainingSec: overrides.remainingSec ?? 43200,
    feeBps: overrides.feeBps ?? 200,
    volumeUsdc: overrides.volumeUsdc ?? 2000,
    tradersCount: 1,
    viewersCount: 0,
    history: [{ t: "Now", yesProb: overrides.yesProb ?? 0.5 }],
    recentFills: [],
    liveFeed: {
      kind: "tokens",
      dexVenue: "pm-AMM · Solana Devnet",
      assetA: { symbol: "YES", name: "YES", priceUsd: 0.5, changePct: 0, series: [0] },
      assetB: { symbol: "NO", name: "NO", priceUsd: 0.5, changePct: 0, series: [0] },
      realizedVolPct: 45,
      fairYesProb: overrides.yesProb ?? 0.5,
      calibratedFeeBps: 200,
    },
    resolutionRule: "On-chain settlement",
    programPda: overrides.onchainMarketPda ?? Keypair.generate().publicKey.toBase58(),
    isOnchain: overrides.isOnchain ?? true,
    onchainNetwork: overrides.onchainNetwork ?? "devnet",
    onchainMarketPda:
      overrides.onchainMarketPda ?? Keypair.generate().publicKey.toBase58(),
    onchainEndTs: overrides.onchainEndTs ?? 1797278400,
    onchainEffectiveL: overrides.onchainEffectiveL ?? 3000,
    onchainCollateralVaultUsdc: overrides.onchainCollateralVaultUsdc ?? 2000,
  };
}

test("range-ticket: detectRangePairs finds valid same-asset strike corridors and rejects invalid pairings", () => {
  const dec14 = 1797278400;
  const dec17 = dec14 + 3 * 86400;
  const jan15 = dec14 + 32 * 86400;

  const markets = [
    // Valid close-expiry BTC corridor
    makePriceMarket({
      id: "btc-50500",
      question: "BTC > $50,500 on Dec 14 20:00 UTC",
      yesProb: 0.68,
      onchainEndTs: dec14,
      onchainCollateralVaultUsdc: 4000,
    }),
    makePriceMarket({
      id: "btc-56000",
      question: "BTC > $56,000 on Dec 17 20:00 UTC",
      yesProb: 0.34,
      onchainEndTs: dec17,
      onchainCollateralVaultUsdc: 5000,
    }),
    // Too far apart expiry (> 7d) -> excluded
    makePriceMarket({
      id: "btc-70000-far",
      question: "BTC > $70,000 on Jan 15 20:00 UTC",
      yesProb: 0.12,
      onchainEndTs: jan15,
      onchainCollateralVaultUsdc: 3000,
    }),
    // Valid same-expiry 3-strike ETH ladder
    makePriceMarket({
      id: "eth-1550",
      question: "ETH >= $1,550 on Dec 14 20:00 UTC",
      yesProb: 0.72,
      onchainEndTs: dec14,
      onchainCollateralVaultUsdc: 3200,
    }),
    makePriceMarket({
      id: "eth-1575",
      question: "ETH >= $1,575 on Dec 14 20:00 UTC",
      yesProb: 0.54,
      onchainEndTs: dec14,
      onchainCollateralVaultUsdc: 3100,
    }),
    makePriceMarket({
      id: "eth-1625",
      question: "ETH >= $1,625 on Dec 14 20:00 UTC",
      yesProb: 0.28,
      onchainEndTs: dec14,
      onchainCollateralVaultUsdc: 2900,
    }),
    // Same strike different dates -> must NOT pair
    makePriceMarket({
      id: "sol-67-a",
      question: "SOL > $67 on Dec 14 20:00 UTC",
      yesProb: 0.4,
      onchainEndTs: dec14,
    }),
    makePriceMarket({
      id: "sol-67-b",
      question: "SOL > $67 on Dec 17 20:00 UTC",
      yesProb: 0.45,
      onchainEndTs: dec17,
    }),
    // Lower-tail operator -> excluded from upper-tail spread detector
    makePriceMarket({
      id: "gold-below",
      question: "Gold < $3,625 on Dec 14 20:00 UTC",
      yesProb: 0.3,
      onchainEndTs: dec14,
    }),
    // Off-chain reference market -> excluded by default
    makePriceMarket({
      id: "eth-offchain",
      question: "ETH > $1,700 on Dec 14 20:00 UTC",
      yesProb: 0.15,
      isOnchain: false,
      onchainEndTs: dec14,
    }),
    // Different Solana network -> must NOT cross-pair with devnet
    makePriceMarket({
      id: "eth-mainnet",
      question: "ETH > $1,650 on Dec 14 20:00 UTC",
      yesProb: 0.2,
      onchainNetwork: "mainnet",
      onchainEndTs: dec14,
    }),
  ];

  const pairs = detectRangePairs(markets);
  // Expect: 3 ETH pairs (1550-1575, 1575-1625, 1550-1625) + 1 BTC pair (50500-56000) = 4
  assert.equal(pairs.length, 4);

  // Same-expiry adjacent ETH pairs should rank before non-adjacent and close-expiry pairs
  assert.equal(pairs[0].asset, "ETH");
  assert.equal(pairs[0].sameExpiry, true);
  assert.equal(pairs[0].isAdjacent, true);
  assert.equal(pairs[0].corridorLabel, "ETH $1,550 – $1,575");

  const ethWide = pairs.find((p) => p.strikeLow === 1550 && p.strikeHigh === 1625);
  assert.ok(ethWide);
  assert.equal(ethWide.isAdjacent, false, "1550..1625 skips intermediate 1575 strike");

  const btcPair = pairs.find((p) => p.asset === "BTC");
  assert.ok(btcPair);
  assert.equal(btcPair.corridorLabel, "BTC $50,500 – $56,000");
  assert.equal(btcPair.sameExpiry, false);
  assert.equal(btcPair.expiryDiffSec, 3 * 86400);
  assert.ok(Math.abs(btcPair.impliedRangeProb - 0.34) < 1e-9);

  // No SOL pairs (identical strikes), no off-chain or cross-network pairs
  assert.equal(pairs.filter((p) => p.asset === "SOL").length, 0);
  assert.equal(pairs.every((p) => p.strikeLow < p.strikeHigh), true);
  assert.equal(pairs.every((p) => p.lowMarket.onchainNetwork === p.highMarket.onchainNetwork), true);
});

test("range-ticket: quoteRangeTicket prices exact N-share YES(K_low) + NO(K_high) zero-liquidation spread", () => {
  const lowMarket = makePriceMarket({
    id: "btc-low",
    question: "BTC > $50,500 on Dec 14",
    yesProb: 0.72,
    onchainEffectiveL: 20_000,
    feeBps: 200,
  });
  const highMarket = makePriceMarket({
    id: "btc-high",
    question: "BTC > $56,000 on Dec 14",
    yesProb: 0.42,
    onchainEffectiveL: 20_000,
    feeBps: 200,
  });

  const q = quoteRangeTicket({ lowMarket, highMarket, unitsUsdc: 100 });

  assert.equal(q.liquidationRisk, false);
  assert.equal(q.priceMonotonicityValid, true);
  assert.equal(q.isArbSafe, true);
  assert.ok(Math.abs(q.lowLegQuote.sharesOut - 100) < 1e-6);
  assert.ok(Math.abs(q.highLegQuote.sharesOut - 100) < 1e-6);
  assert.ok(Math.abs(q.guaranteedFloorUsdc - 100) < 1e-6);
  assert.ok(Math.abs(q.rangeWinPayoutUsdc - 200) < 1e-6);
  assert.ok(Math.abs(q.totalCostUsdc - (q.legLowUsdc + q.legHighUsdc)) < 1e-9);
  assert.ok(q.totalCostUsdc > 130 && q.totalCostUsdc < 145);
  assert.ok(Math.abs(q.impliedRangeProb - 0.3) < 1e-9);
  assert.ok(q.maxNetRiskUsdc > 0);
  assert.ok(q.maxNetProfitUsdc > 0);
  assert.ok(
    Math.abs(q.maxNetRiskUsdc + q.maxNetProfitUsdc - (q.rangeWinPayoutUsdc - q.guaranteedFloorUsdc)) < 1e-6
  );
  assert.ok(q.rangeMultiplier > 2);
});

test("range-ticket: quoteRangeTicket flags inverted strikes (arb) and handles invalid sizes", () => {
  const lowMarket = makePriceMarket({
    id: "inv-low",
    question: "ETH > $1,550 on Dec 14",
    yesProb: 0.35,
    onchainEffectiveL: 15_000,
  });
  const highMarket = makePriceMarket({
    id: "inv-high",
    question: "ETH > $1,600 on Dec 14",
    yesProb: 0.65,
    onchainEffectiveL: 15_000,
  });

  const inverted = quoteRangeTicket({ lowMarket, highMarket, unitsUsdc: 50 });
  assert.equal(inverted.priceMonotonicityValid, false);
  assert.equal(inverted.isArbSafe, false);
  assert.equal(inverted.impliedRangeProb, 0);

  for (const badUnits of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
    const empty = quoteRangeTicket({
      lowMarket,
      highMarket,
      unitsUsdc: badUnits,
    });
    assert.equal(empty.totalCostUsdc, 0);
    assert.equal(empty.guaranteedFloorUsdc, 0);
    assert.equal(empty.rangeWinPayoutUsdc, 0);
    assert.equal(empty.isArbSafe, false);
  }
});

test("range-ticket property: conservation, exact floor/win payout, and cost monotonicity across 100 scenarios", () => {
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < 100; i += 1) {
    const pHigh = 0.05 + nextRand() * 0.65;
    const spread = 0.05 + nextRand() * (0.9 - pHigh);
    const pLow = Math.min(0.95, pHigh + spread);
    const activeL = 500 + nextRand() * 50_000;
    const feeBps = Math.floor(nextRand() * 250);
    const units = 5 + nextRand() * 200;

    const lowMarket = makePriceMarket({
      id: `p-low-${i}`,
      question: "BTC > $50,000 on Dec 14",
      yesProb: pLow,
      onchainEffectiveL: activeL,
      feeBps,
    });
    const highMarket = makePriceMarket({
      id: `p-high-${i}`,
      question: "BTC > $55,000 on Dec 14",
      yesProb: pHigh,
      onchainEffectiveL: activeL,
      feeBps,
    });

    const q = quoteRangeTicket({ lowMarket, highMarket, unitsUsdc: units });
    const qDouble = quoteRangeTicket({
      lowMarket,
      highMarket,
      unitsUsdc: units * 2,
    });

    assert.ok(
      Math.abs(q.guaranteedFloorUsdc - units) < 1e-4,
      `Floor must equal N shares (${q.guaranteedFloorUsdc} vs ${units})`
    );
    assert.ok(
      Math.abs(q.rangeWinPayoutUsdc - 2 * units) < 1e-4,
      `Inside-range payout must equal 2N shares (${q.rangeWinPayoutUsdc} vs ${2 * units})`
    );
    assert.ok(
      q.totalCostUsdc > q.guaranteedFloorUsdc,
      "Non-inverted monotonic spread with non-negative fee must cost strictly more than floor"
    );
    assert.ok(
      qDouble.totalCostUsdc > q.totalCostUsdc,
      "Total cost must strictly increase with unitsUsdc"
    );
    assert.equal(q.liquidationRisk, false);
    if (q.totalCostUsdc < q.rangeWinPayoutUsdc) {
      assert.equal(q.isArbSafe, true);
      assert.ok(
        Math.abs(q.maxNetRiskUsdc + q.maxNetProfitUsdc - units) < 1e-3,
        "Net risk + net profit must equal incremental corridor payout N"
      );
    }
  }
});

test("range-ticket: deduplicateAtaRequests and assembleAtomicRangeTransaction deduplicate compute budget & ATAs", async () => {
  const signer = Keypair.generate().publicKey;
  const creator = Keypair.generate().publicKey;
  const usdcMint = new PublicKey(DEVNET_USDC_MINT);
  const yesLowMint = Keypair.generate().publicKey;
  const noLowMint = Keypair.generate().publicKey;
  const yesHighMint = Keypair.generate().publicKey;
  const noHighMint = Keypair.generate().publicKey;

  const rawRequests = [
    { owner: signer, mint: yesLowMint },
    { owner: signer, mint: noLowMint },
    { owner: signer, mint: usdcMint },
    { owner: PROTOCOL_DAO, mint: usdcMint, allowOwnerOffCurve: true },
    { owner: creator, mint: usdcMint, allowOwnerOffCurve: true },
    // Second market duplicates signer USDC, PROTOCOL_DAO USDC, and shared creator USDC
    { owner: signer, mint: yesHighMint },
    { owner: signer, mint: noHighMint },
    { owner: signer, mint: usdcMint },
    { owner: PROTOCOL_DAO, mint: usdcMint, allowOwnerOffCurve: true },
    { owner: creator, mint: usdcMint, allowOwnerOffCurve: true },
  ];

  const deduped = await deduplicateAtaRequests(rawRequests);
  assert.equal(rawRequests.length, 10);
  assert.equal(deduped.length, 7, "Should collapse 3 duplicate collateral ATAs across both legs");

  const ataIxs = await Promise.all(
    deduped.map(async (entry) => {
      const ata = await getAssociatedTokenAddress(entry.mint, entry.owner, true);
      return createAssociatedTokenAccountIdempotentInstruction(
        signer,
        ata,
        entry.owner,
        entry.mint
      );
    })
  );

  const programId = new PublicKey(PM_AMM_PROGRAM_ID);
  const swapLowIx = new TransactionInstruction({
    programId,
    keys: [{ pubkey: signer, isSigner: true, isWritable: true }],
    data: Buffer.from([1, 2, 3]),
  });
  const swapHighIx = new TransactionInstruction({
    programId,
    keys: [{ pubkey: signer, isSigner: true, isWritable: true }],
    data: Buffer.from([4, 5, 6]),
  });

  const tx = assembleAtomicRangeTransaction({
    feePayer: signer,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
    ataIxs,
    swapLowIx,
    swapHighIx,
  });

  const computeBudgetIxs = tx.instructions.filter((ix) =>
    ix.programId.equals(ComputeBudgetProgram.programId)
  );
  assert.equal(
    computeBudgetIxs.length,
    1,
    "Atomic dual-leg tx must contain exactly ONE ComputeBudget limit instruction"
  );
  assert.equal(tx.instructions.length, 1 + 7 + 2);
  assert.equal(
    tx.instructions[tx.instructions.length - 2].data.equals(Buffer.from([1, 2, 3])),
    true
  );
  assert.equal(
    tx.instructions[tx.instructions.length - 1].data.equals(Buffer.from([4, 5, 6])),
    true
  );
  assert.equal(tx.feePayer?.toBase58(), signer.toBase58());
  // Verify CU.HEAVY encoded in SetComputeUnitLimit (byte 0 = 2, bytes 1..4 = u32 LE)
  assert.equal(computeBudgetIxs[0].data[0], 2);
  assert.equal(computeBudgetIxs[0].data.readUInt32LE(1), CU_HEAVY);
});
