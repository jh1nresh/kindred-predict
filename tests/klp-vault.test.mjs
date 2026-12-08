import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  KLP_VAULT_ACCOUNT_DISCRIMINATOR,
  KLP_VAULT_IX_DISCRIMINATORS,
  KLP_VAULT_STATE_SIZE,
  computeKlpAllocationCap,
  computeKlpNavPerShare,
  createKlpDepositInstruction,
  createKlpWithdrawInstruction,
  decodeKlpVaultState,
  deriveKlpVaultPdas,
  encodeKlpVaultState,
  encodeU64InstructionData,
  previewKlpDepositShares,
  previewKlpWithdrawAssets,
  wouldExceedKlpAllocationCap,
} from "../src/lib/klp-vault.ts";
import {
  DEVNET_USDC_MINT,
  KLP_VAULT_DEVNET_PROGRAM_ID,
  normalizeSolanaNetwork,
  solscanAccountUrl,
  solscanTxUrl,
} from "../src/lib/solana-config.ts";
import {
  evaluateOnchainCuration,
  groupMarketsForLobby,
  parsePriceTargetQuestion,
} from "../src/lib/market-groups.ts";
import { detectRangePairs } from "../src/lib/range-ticket.ts";

const TEST_PROGRAM_ID = Keypair.generate().publicKey;

test("solana-config: normalizeSolanaNetwork and Solscan helpers default to mainnet", () => {
  assert.equal(normalizeSolanaNetwork(undefined), "mainnet");
  assert.equal(normalizeSolanaNetwork(null), "mainnet");
  assert.equal(normalizeSolanaNetwork(""), "mainnet");
  assert.equal(normalizeSolanaNetwork("mainnet"), "mainnet");
  assert.equal(normalizeSolanaNetwork("mainnet-beta"), "mainnet");
  assert.equal(normalizeSolanaNetwork("unknown-cluster"), "mainnet");
  assert.equal(normalizeSolanaNetwork("devnet"), "devnet");
  assert.equal(normalizeSolanaNetwork(" DEVNET "), "devnet");

  const sig = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";
  assert.equal(solscanTxUrl(sig), `https://solscan.io/tx/${sig}`);
  assert.equal(
    solscanTxUrl(sig, "devnet"),
    `https://solscan.io/tx/${sig}?cluster=devnet`
  );

  const addr = Keypair.generate().publicKey.toBase58();
  assert.equal(solscanAccountUrl(addr), `https://solscan.io/account/${addr}`);
  assert.equal(
    solscanAccountUrl(addr, "devnet"),
    `https://solscan.io/account/${addr}?cluster=devnet`
  );
});

test("mainnet range corridors: natural-language SOL $50-$70 questions parse into grouped cards and live corridors", () => {
  const dec15Ts = 1797364800;
  const strikes = [
    { strike: 50, prob: 0.839 },
    { strike: 55, prob: 0.666 },
    { strike: 60, prob: 0.469 },
    { strike: 65, prob: 0.293 },
    { strike: 70, prob: 0.171 },
  ];

  const mainnetMarkets = strikes.map(({ strike, prob }) => {
    const pda = Keypair.generate().publicKey.toBase58();
    return {
      id: `onchain-mainnet-${pda}`,
      slug: pda.toLowerCase(),
      category: "tokens",
      categoryLabel: "On-chain Mainnet",
      status: "live",
      question: `SOL above $${strike} at 20:00 UTC on 15 Dec 2026?`,
      lambLabel: "YES outcome",
      wolfLabel: "NO outcome",
      yesProb: prob,
      change24hPct: 0,
      initialL: 10,
      totalDurationSec: 702300,
      remainingSec: 649729,
      feeBps: 200,
      volumeUsdc: 5,
      tradersCount: 1,
      viewersCount: 0,
      history: [{ t: "Now", yesProb: prob }],
      recentFills: [],
      liveFeed: {
        kind: "tokens",
        dexVenue: "pm-AMM · Solana Mainnet",
        assetA: { symbol: "YES", name: "YES", priceUsd: prob, changePct: 0, series: [0] },
        assetB: { symbol: "NO", name: "NO", priceUsd: 1 - prob, changePct: 0, series: [0] },
        realizedVolPct: 45,
        fairYesProb: prob,
        calibratedFeeBps: 200,
      },
      resolutionRule: "On-chain",
      programPda: pda,
      onchainMarketPda: pda,
      isOnchain: true,
      onchainNetwork: "mainnet",
      onchainEndTs: dec15Ts,
      onchainEffectiveL: 9.5,
      onchainCollateralVaultUsdc: 5,
    };
  });

  for (const m of mainnetMarkets) {
    assert.equal(evaluateOnchainCuration(m, 1796715000).keep, true);
    const parsed = parsePriceTargetQuestion(m.question);
    assert.ok(parsed, `Expected parsePriceTargetQuestion to match "${m.question}"`);
    assert.equal(parsed.asset, "SOL");
    assert.equal(parsed.operator, ">");
    assert.equal(parsed.dateLabel, "Dec 15");
  }

  // Also verify "Will <ASSET> be above/below $X on Dec 31?"
  const willSol = parsePriceTargetQuestion("Will SOL be above $67 on Dec 31?");
  assert.deepEqual(willSol, {
    asset: "SOL",
    operator: ">",
    strikeText: "$67",
    strikeValue: 67,
    dateLabel: "Dec 31",
  });
  const willBtc = parsePriceTargetQuestion("Will BTC be below $40,000 on Dec 31?");
  assert.deepEqual(willBtc, {
    asset: "BTC",
    operator: "<",
    strikeText: "$40,000",
    strikeValue: 40000,
    dateLabel: "Dec 31",
  });

  const grouped = groupMarketsForLobby(mainnetMarkets);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].kind, "group");
  assert.equal(grouped[0].rows.length, 5);

  const pairs = detectRangePairs(mainnetMarkets, { onchainOnly: true });
  // 5 strikes choose 2 = 10 corridors (4 adjacent + 6 wider)
  assert.equal(pairs.length, 10);
  assert.equal(pairs.filter((p) => p.isAdjacent).length, 4);
  assert.equal(pairs[0].sameExpiry, true);
  assert.equal(pairs[0].isAdjacent, true);
  assert.equal(pairs[0].network, "mainnet");
  assert.equal(pairs[0].dateLabel, "Dec 15");
});

test("klp-vault: deriveKlpVaultPdas matches deployed Devnet program and canonical mUSDC PDAs", () => {
  assert.equal(
    KLP_VAULT_DEVNET_PROGRAM_ID,
    "3RU7K3ZJvJsWcg6EFcbt25U6csFcbh9kPghk1b5xNonW"
  );
  const livePdas = deriveKlpVaultPdas(KLP_VAULT_DEVNET_PROGRAM_ID, DEVNET_USDC_MINT);
  assert.equal(
    livePdas.vaultState.toBase58(),
    "9weUXtY84k3TDRzqj1FdeDYsmjT6X5vpvHxztisrRedf"
  );
  assert.equal(livePdas.vaultStateBump, 253);
  assert.equal(
    livePdas.vaultSigner.toBase58(),
    "625R8LMciKvkRMJ2MH1kL19y1RwgfBtsVWRbewnyVDCj"
  );
  assert.equal(livePdas.vaultSignerBump, 255);
  assert.equal(
    livePdas.klpMint.toBase58(),
    "2RAm4VGd2iRpaX3RkMKtRr3bK74d98gMD9ffmT7Xq3Qt"
  );
  assert.equal(
    livePdas.vaultCollateral.toBase58(),
    "33gBUcKeHm4rkR8oVxWPvBL37R3XEopr1WtgnoBobsB4"
  );

  const pdasA = deriveKlpVaultPdas(TEST_PROGRAM_ID, DEVNET_USDC_MINT);
  const pdasB = deriveKlpVaultPdas(TEST_PROGRAM_ID.toBase58(), DEVNET_USDC_MINT);

  assert.equal(pdasA.vaultState.toBase58(), pdasB.vaultState.toBase58());
  assert.equal(pdasA.vaultSigner.toBase58(), pdasB.vaultSigner.toBase58());
  assert.equal(pdasA.klpMint.toBase58(), pdasB.klpMint.toBase58());
  assert.equal(pdasA.vaultCollateral.toBase58(), pdasB.vaultCollateral.toBase58());

  const uniqueKeys = new Set([
    pdasA.vaultState.toBase58(),
    pdasA.vaultSigner.toBase58(),
    pdasA.klpMint.toBase58(),
    pdasA.vaultCollateral.toBase58(),
  ]);
  assert.equal(uniqueKeys.size, 4, "All 4 vault PDAs must be distinct");

  for (const pk of [pdasA.vaultState, pdasA.vaultSigner, pdasA.klpMint, pdasA.vaultCollateral]) {
    assert.equal(PublicKey.isOnCurve(pk.toBytes()), false, "PDA must lie off the ed25519 curve");
  }
});

test("klp-vault: Borsh VaultState encode/decode round-trip and malformed rejection", () => {
  const pdas = deriveKlpVaultPdas(TEST_PROGRAM_ID, DEVNET_USDC_MINT);
  const authority = Keypair.generate().publicKey.toBase58();
  const sample = {
    authority,
    collateralMint: DEVNET_USDC_MINT,
    klpMint: pdas.klpMint.toBase58(),
    vaultCollateral: pdas.vaultCollateral.toBase58(),
    reserveTargetBps: 7500,
    jupiterWeightBps: 7000,
    kaminoWeightBps: 3000,
    deployedPmAmmUsdcRaw: 20_000_000n,
    totalYieldAccruedUsdcRaw: 500_000n,
    totalDepositsCount: 3,
    totalAllocationsCount: 1,
    paused: false,
    bump: pdas.vaultStateBump,
    signerBump: pdas.vaultSignerBump,
  };

  const encoded = encodeKlpVaultState(sample);
  assert.equal(encoded.byteLength, KLP_VAULT_STATE_SIZE);
  assert.deepEqual(encoded.subarray(0, 8), KLP_VAULT_ACCOUNT_DISCRIMINATOR);

  const decoded = decodeKlpVaultState(encoded);
  assert.deepEqual(decoded, sample);

  // Truncated buffer rejected
  assert.throws(() => decodeKlpVaultState(encoded.subarray(0, KLP_VAULT_STATE_SIZE - 1)));

  // Corrupted discriminator rejected
  const badDisc = new Uint8Array(encoded);
  badDisc[0] ^= 0xff;
  assert.throws(() => decodeKlpVaultState(badDisc), /discriminator/i);
});

test("klp-vault property: ERC-4626 rounding-down anti-inflation invariant across 200 seeded scenarios", () => {
  // Zero & bootstrap boundary checks
  assert.equal(previewKlpDepositShares(0n, 100_000_000n, 100_000_000n), 0n);
  assert.equal(previewKlpDepositShares(100_000_000n, 0n, 0n), 100_000_000n);
  assert.equal(previewKlpWithdrawAssets(0n, 100_000_000n, 100_000_000n), 0n);
  assert.equal(previewKlpWithdrawAssets(50_000_000n, 100_500_000n, 100_000_000n), 50_250_000n);
  assert.equal(computeKlpNavPerShare(100_500_000n, 100_000_000n), 1.005);
  assert.equal(computeKlpNavPerShare(0n, 0n), 1);

  // Large u64-scale overflow safety (BigInt never loses precision)
  const huge = 10_000_000_000_000_000n;
  assert.equal(previewKlpDepositShares(huge, huge, huge), huge);
  assert.equal(previewKlpWithdrawAssets(huge, huge, huge), huge);

  // Property: deposit -> immediate withdraw NEVER extracts more assets than deposited
  let seed = 424242;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed;
  };

  for (let i = 0; i < 200; i += 1) {
    const supply = BigInt(1 + (nextRand() % 50_000_000));
    const yieldExtra = BigInt(nextRand() % 5_000_000);
    const totalAssets = supply + yieldExtra;
    const deposit = BigInt(1 + (nextRand() % 20_000_000));

    const minted = previewKlpDepositShares(deposit, totalAssets, supply);
    const postAssets = totalAssets + deposit;
    const postSupply = supply + minted;
    const redeemed = previewKlpWithdrawAssets(minted, postAssets, postSupply);

    assert.ok(
      redeemed <= deposit,
      `Anti-inflation violated: deposit=${deposit}, minted=${minted}, redeemed=${redeemed}`
    );
    assert.ok(
      minted * totalAssets <= deposit * supply,
      "Deposit share math must round down against depositor"
    );
    assert.ok(
      redeemed * postSupply <= minted * postAssets,
      "Withdraw asset math must round down against withdrawer"
    );
  }
});

test("klp-vault: 75%/25% on-chain risk cap allows exact boundary and rejects +1 micro-unit", () => {
  const totalAssets = 100_000_000n; // 100.00 mUSDC
  const reserveTargetBps = 7500; // 75% idle reserve => 25% max pm-AMM allocation

  const cap = computeKlpAllocationCap(totalAssets, 20_000_000n, reserveTargetBps);
  assert.equal(cap.capBps, 2500);
  assert.equal(cap.maxDeployableRaw, 25_000_000n);
  assert.equal(cap.remainingHeadroomRaw, 5_000_000n);
  assert.equal(cap.deployedShareBps, 2000);
  assert.equal(cap.idleShareBps, 8000);
  assert.equal(cap.withinCap, true);

  // Exact 25% boundary: allowed
  assert.equal(
    wouldExceedKlpAllocationCap(totalAssets, 20_000_000n, 5_000_000n, reserveTargetBps),
    false
  );
  // 25% + 1 micro-unit: strictly rejected
  assert.equal(
    wouldExceedKlpAllocationCap(totalAssets, 20_000_000n, 5_000_001n, reserveTargetBps),
    true
  );
  // Zero assets cannot allocate any positive amount
  assert.equal(wouldExceedKlpAllocationCap(0n, 0n, 1n, reserveTargetBps), true);
});

test("klp-vault: instruction encoding and account metadata alignment", () => {
  const amount = 123_456_789n;
  const data = encodeU64InstructionData(KLP_VAULT_IX_DISCRIMINATORS.deposit, amount);
  assert.equal(data.byteLength, 16);
  assert.deepEqual(new Uint8Array(data.subarray(0, 8)), KLP_VAULT_IX_DISCRIMINATORS.deposit);
  assert.equal(data.readBigUInt64LE(8), amount);

  assert.throws(() => encodeU64InstructionData(new Uint8Array(7), 1n));
  assert.throws(() => encodeU64InstructionData(KLP_VAULT_IX_DISCRIMINATORS.deposit, -1n));

  const user = Keypair.generate().publicKey;
  const userCollateralAta = Keypair.generate().publicKey;
  const userKlpAta = Keypair.generate().publicKey;
  const pdas = deriveKlpVaultPdas(TEST_PROGRAM_ID, DEVNET_USDC_MINT);

  const depIx = createKlpDepositInstruction({
    user,
    pdas,
    userCollateralAta,
    userKlpAta,
    amountRaw: 10_000_000n,
  });
  assert.equal(depIx.programId.toBase58(), TEST_PROGRAM_ID.toBase58());
  assert.equal(depIx.keys[0].pubkey.toBase58(), user.toBase58());
  assert.equal(depIx.keys[0].isSigner, true);
  assert.equal(depIx.keys[depIx.keys.length - 1].pubkey.toBase58(), TOKEN_PROGRAM_ID.toBase58());

  const wdIx = createKlpWithdrawInstruction({
    user,
    pdas,
    userCollateralAta,
    userKlpAta,
    klpSharesRaw: 5_000_000n,
  });
  assert.equal(wdIx.data.readBigUInt64LE(8), 5_000_000n);
  assert.equal(wdIx.keys[1].isWritable, false, "withdraw vault_state account is readonly on-chain");
  assert.deepEqual(
    new Uint8Array(wdIx.data.subarray(0, 8)),
    KLP_VAULT_IX_DISCRIMINATORS.withdraw
  );
});
