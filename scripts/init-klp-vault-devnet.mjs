#!/usr/bin/env node
/**
 * Initializes the live Solana Devnet Kindred `kLP` Anchor Vault (`kindred_klp_vault`),
 * executes a real `deposit` (100 mUSDC -> 100 kLP), executes a real risk-capped
 * `allocate_to_pm_amm` CPI (20 mUSDC <= 25% cap) into an active Devnet `$PREDICT` market,
 * and records a 0.50 mUSDC `record_yield_harvest` so `NAV / kLP > 1.0000` is proven on-chain.
 *
 * Usage:
 *   node scripts/init-klp-vault-devnet.mjs
 *   node scripts/init-klp-vault-devnet.mjs --mint <pubkey> --market <pubkey> --vault <pubkey>
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
} from "@solana/spl-token";

const DEFAULT_RPC_URL =
  process.env.SOLANA_DEVNET_RPC || "https://api.devnet.solana.com";
const KLP_VAULT_PROGRAM_ID = new PublicKey(
  process.env.KLP_VAULT_PROGRAM_ID ||
    "3RU7K3ZJvJsWcg6EFcbt25U6csFcbh9kPghk1b5xNonW"
);
const PM_AMM_PROGRAM_ID = new PublicKey(
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"
);
const DEFAULT_MUSDC_MINT = new PublicKey(
  "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"
);
const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
const MARKETS_API_URL =
  "https://kindred.jeezlabs.io/api/onchain/markets?network=devnet";

const RESERVE_TARGET_BPS = 7500;
const JUPITER_WEIGHT_BPS = 7000;
const KAMINO_WEIGHT_BPS = 3000;

const DEPOSIT_AMOUNT_RAW = 100_000_000n; // 100.00 mUSDC
const ALLOCATE_AMOUNT_RAW = 20_000_000n; // 20.00 mUSDC (<= 25% hard cap)
const HARVEST_AMOUNT_RAW = 500_000n; // 0.50 mUSDC -> NAV = 1.0050

const IX_DISCRIMINATORS = {
  initializeVault: Uint8Array.from([48, 191, 163, 44, 71, 129, 63, 164]),
  deposit: Uint8Array.from([242, 35, 198, 137, 82, 225, 242, 182]),
  withdraw: Uint8Array.from([183, 18, 70, 156, 148, 109, 161, 34]),
  allocateToPmAmm: Uint8Array.from([217, 106, 58, 227, 208, 134, 95, 229]),
  recordYieldHarvest: Uint8Array.from([228, 3, 191, 176, 156, 233, 203, 116]),
};

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        out[key] = true;
      } else {
        out[key] = next;
        i++;
      }
    }
  }
  return out;
}

function loadDeployerKeypair() {
  const keypairPath =
    process.env.SOLANA_WALLET ||
    path.join(os.homedir(), ".config", "solana", "id.json");
  const secret = JSON.parse(fs.readFileSync(keypairPath, "utf8"));
  return Keypair.fromSecretKey(Uint8Array.from(secret));
}

function derivePdas(programId, collateralMint) {
  const [vaultState, vaultStateBump] = PublicKey.findProgramAddressSync(
    [Buffer.from("klp_vault"), collateralMint.toBuffer()],
    programId
  );
  const [vaultSigner, vaultSignerBump] = PublicKey.findProgramAddressSync(
    [Buffer.from("klp_signer"), vaultState.toBuffer()],
    programId
  );
  const [klpMint, klpMintBump] = PublicKey.findProgramAddressSync(
    [Buffer.from("klp_mint"), vaultState.toBuffer()],
    programId
  );
  const [vaultCollateral, vaultCollateralBump] =
    PublicKey.findProgramAddressSync(
      [Buffer.from("klp_collateral"), vaultState.toBuffer()],
      programId
    );
  return {
    vaultState,
    vaultStateBump,
    vaultSigner,
    vaultSignerBump,
    klpMint,
    klpMintBump,
    vaultCollateral,
    vaultCollateralBump,
  };
}

function encodeInitializeData(reserveBps, jupiterBps, kaminoBps) {
  const buf = Buffer.alloc(14);
  Buffer.from(IX_DISCRIMINATORS.initializeVault).copy(buf, 0);
  buf.writeUInt16LE(reserveBps, 8);
  buf.writeUInt16LE(jupiterBps, 10);
  buf.writeUInt16LE(kaminoBps, 12);
  return buf;
}

function encodeU64Data(discriminator, amount) {
  const buf = Buffer.alloc(16);
  Buffer.from(discriminator).copy(buf, 0);
  buf.writeBigUInt64LE(BigInt(amount), 8);
  return buf;
}

function decodeVaultState(data) {
  if (!data || data.length < 177) {
    throw new Error(`Invalid VaultState length: ${data?.length ?? 0}`);
  }
  const buf = Buffer.from(data);
  return {
    authority: new PublicKey(buf.subarray(8, 40)).toBase58(),
    collateralMint: new PublicKey(buf.subarray(40, 72)).toBase58(),
    klpMint: new PublicKey(buf.subarray(72, 104)).toBase58(),
    vaultCollateral: new PublicKey(buf.subarray(104, 136)).toBase58(),
    reserveTargetBps: buf.readUInt16LE(136),
    jupiterWeightBps: buf.readUInt16LE(138),
    kaminoWeightBps: buf.readUInt16LE(140),
    deployedPmAmmUsdc: buf.readBigUInt64LE(142).toString(),
    totalYieldAccruedUsdc: buf.readBigUInt64LE(150).toString(),
    totalDepositsCount: buf.readBigUInt64LE(158).toString(),
    totalAllocationsCount: buf.readBigUInt64LE(166).toString(),
    paused: buf[174] === 1,
    bump: buf[175],
    signerBump: buf[176],
  };
}

async function discoverLiveDevnetMarket(connection, collateralMint) {
  const res = await fetch(MARKETS_API_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch markets (${res.status})`);
  }
  const payload = await res.json();
  const candidates = (payload.markets || []).filter(
    (m) => !m.onchainResolved && m.onchainMarketPda && m.onchainVaultPda
  );
  if (candidates.length === 0) {
    throw new Error("No active Devnet $PREDICT markets found");
  }

  const vaultKeys = candidates.map((m) => new PublicKey(m.onchainVaultPda));
  const infos = await connection.getMultipleParsedAccounts(vaultKeys);
  const targetMint = collateralMint.toBase58();

  for (let i = 0; i < candidates.length; i++) {
    const mint = infos.value[i]?.data?.parsed?.info?.mint;
    if (mint === targetMint) {
      return {
        question: candidates[i].question,
        marketPda: new PublicKey(candidates[i].onchainMarketPda),
        vaultPda: new PublicKey(candidates[i].onchainVaultPda),
      };
    }
  }
  throw new Error(`No live Devnet $PREDICT market matched mint ${targetMint}`);
}

async function getTokenBalanceOrZero(connection, ata) {
  try {
    const acc = await getAccount(connection, ata, "confirmed");
    return acc.amount;
  } catch {
    return 0n;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const collateralMint = args.mint
    ? new PublicKey(args.mint)
    : DEFAULT_MUSDC_MINT;
  const depositRaw = args["deposit-raw"]
    ? BigInt(args["deposit-raw"])
    : DEPOSIT_AMOUNT_RAW;
  const allocateRaw = args["allocate-raw"]
    ? BigInt(args["allocate-raw"])
    : ALLOCATE_AMOUNT_RAW;
  const harvestRaw = args["harvest-raw"]
    ? BigInt(args["harvest-raw"])
    : HARVEST_AMOUNT_RAW;

  const connection = new Connection(DEFAULT_RPC_URL, "confirmed");
  const deployer = loadDeployerKeypair();
  const pdas = derivePdas(KLP_VAULT_PROGRAM_ID, collateralMint);

  const receipts = {
    network: "devnet",
    programId: KLP_VAULT_PROGRAM_ID.toBase58(),
    deployer: deployer.publicKey.toBase58(),
    collateralMint: collateralMint.toBase58(),
    pdas: {
      vaultState: pdas.vaultState.toBase58(),
      vaultSigner: pdas.vaultSigner.toBase58(),
      klpMint: pdas.klpMint.toBase58(),
      vaultCollateral: pdas.vaultCollateral.toBase58(),
    },
    txs: {},
    notes: [],
  };

  // 1. Initialize vault if needed
  let vaultInfo = await connection.getAccountInfo(pdas.vaultState, "confirmed");
  if (!vaultInfo) {
    const initIx = new TransactionInstruction({
      programId: KLP_VAULT_PROGRAM_ID,
      keys: [
        { pubkey: deployer.publicKey, isSigner: true, isWritable: true },
        { pubkey: collateralMint, isSigner: false, isWritable: false },
        { pubkey: pdas.vaultState, isSigner: false, isWritable: true },
        { pubkey: pdas.vaultSigner, isSigner: false, isWritable: true },
        { pubkey: pdas.klpMint, isSigner: false, isWritable: true },
        { pubkey: pdas.vaultCollateral, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: encodeInitializeData(
        RESERVE_TARGET_BPS,
        JUPITER_WEIGHT_BPS,
        KAMINO_WEIGHT_BPS
      ),
    });

    const tx = new Transaction()
      .add(ComputeBudgetProgram.setComputeUnitLimit({ units: 250_000 }))
      .add(initIx);

    const sig = await sendAndConfirmTransaction(connection, tx, [deployer], {
      commitment: "confirmed",
    });
    receipts.txs.initializeVault = sig;
    vaultInfo = await connection.getAccountInfo(pdas.vaultState, "confirmed");
  } else {
    receipts.notes.push("VaultState already initialized on Devnet.");
  }

  let state = decodeVaultState(vaultInfo.data);

  // 2. Ensure deployer has collateral tokens
  const userCollateralAta = getAssociatedTokenAddressSync(
    collateralMint,
    deployer.publicKey
  );
  const userKlpAta = getAssociatedTokenAddressSync(
    pdas.klpMint,
    deployer.publicKey
  );

  const requiredCollateral = depositRaw + harvestRaw;
  let balance = await getTokenBalanceOrZero(connection, userCollateralAta);

  if (balance < requiredCollateral && collateralMint.equals(DEFAULT_MUSDC_MINT)) {
    try {
      const faucetRes = await fetch(FAUCET_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: deployer.publicKey.toBase58() }),
      });
      const faucetBody = await faucetRes.json().catch(() => ({}));
      receipts.notes.push(
        `Faucet response (${faucetRes.status}): ${JSON.stringify(faucetBody)}`
      );
      if (faucetRes.ok) {
        await new Promise((r) => setTimeout(r, 2500));
        balance = await getTokenBalanceOrZero(connection, userCollateralAta);
      }
    } catch (err) {
      receipts.notes.push(`Faucet call failed: ${err.message}`);
    }
  }

  if (balance >= depositRaw && (state.totalDepositsCount === "0" || args["force-ops"])) {
    const tx = new Transaction()
      .add(ComputeBudgetProgram.setComputeUnitLimit({ units: 250_000 }))
      .add(
        createAssociatedTokenAccountIdempotentInstruction(
          deployer.publicKey,
          userKlpAta,
          deployer.publicKey,
          pdas.klpMint
        )
      )
      .add(
        new TransactionInstruction({
          programId: KLP_VAULT_PROGRAM_ID,
          keys: [
            { pubkey: deployer.publicKey, isSigner: true, isWritable: true },
            { pubkey: pdas.vaultState, isSigner: false, isWritable: true },
            { pubkey: pdas.vaultSigner, isSigner: false, isWritable: false },
            { pubkey: collateralMint, isSigner: false, isWritable: false },
            { pubkey: pdas.klpMint, isSigner: false, isWritable: true },
            { pubkey: pdas.vaultCollateral, isSigner: false, isWritable: true },
            { pubkey: userCollateralAta, isSigner: false, isWritable: true },
            { pubkey: userKlpAta, isSigner: false, isWritable: true },
            { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: encodeU64Data(IX_DISCRIMINATORS.deposit, depositRaw),
        })
      );

    receipts.txs.deposit = await sendAndConfirmTransaction(
      connection,
      tx,
      [deployer],
      { commitment: "confirmed" }
    );
    balance = await getTokenBalanceOrZero(connection, userCollateralAta);
  } else if (balance < depositRaw) {
    receipts.notes.push(
      `Skipped deposit/allocate/harvest: deployer collateral balance ${balance.toString()} < required ${depositRaw.toString()}.`
    );
  }

  // Reload state after potential deposit
  vaultInfo = await connection.getAccountInfo(pdas.vaultState, "confirmed");
  state = decodeVaultState(vaultInfo.data);

  // 3. Allocate <= 25% to a live Devnet $PREDICT market via CPI
  const vaultColAccount = await getAccount(
    connection,
    pdas.vaultCollateral,
    "confirmed"
  );
  if (
    vaultColAccount.amount >= allocateRaw &&
    (state.totalAllocationsCount === "0" || args["force-ops"])
  ) {
    const targetMarket =
      args.market && args.vault
        ? {
            question: args.question || "CLI-specified Devnet $PREDICT market",
            marketPda: new PublicKey(args.market),
            vaultPda: new PublicKey(args.vault),
          }
        : await discoverLiveDevnetMarket(connection, collateralMint);

    const [pmAmmLpPosition] = PublicKey.findProgramAddressSync(
      [
        Buffer.from("lp"),
        targetMarket.marketPda.toBuffer(),
        pdas.vaultSigner.toBuffer(),
      ],
      PM_AMM_PROGRAM_ID
    );

    const allocateIx = new TransactionInstruction({
      programId: KLP_VAULT_PROGRAM_ID,
      keys: [
        { pubkey: deployer.publicKey, isSigner: true, isWritable: true },
        { pubkey: pdas.vaultState, isSigner: false, isWritable: true },
        { pubkey: pdas.vaultSigner, isSigner: false, isWritable: true },
        { pubkey: collateralMint, isSigner: false, isWritable: false },
        { pubkey: pdas.vaultCollateral, isSigner: false, isWritable: true },
        { pubkey: PM_AMM_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: targetMarket.marketPda, isSigner: false, isWritable: true },
        { pubkey: targetMarket.vaultPda, isSigner: false, isWritable: true },
        { pubkey: pmAmmLpPosition, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: encodeU64Data(IX_DISCRIMINATORS.allocateToPmAmm, allocateRaw),
    });

    const tx = new Transaction()
      .add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }))
      .add(allocateIx);

    receipts.txs.allocateToPmAmm = await sendAndConfirmTransaction(
      connection,
      tx,
      [deployer],
      { commitment: "confirmed" }
    );
    receipts.pmAmmTarget = {
      question: targetMarket.question,
      marketPda: targetMarket.marketPda.toBase58(),
      marketVaultPda: targetMarket.vaultPda.toBase58(),
      lpPositionPda: pmAmmLpPosition.toBase58(),
    };
  }

  // 4. Record small real yield harvest so NAV / kLP > 1.0000 on-chain
  vaultInfo = await connection.getAccountInfo(pdas.vaultState, "confirmed");
  state = decodeVaultState(vaultInfo.data);
  if (
    balance >= harvestRaw &&
    harvestRaw > 0n &&
    (state.totalYieldAccruedUsdc === "0" || args["force-ops"])
  ) {
    const harvestIx = new TransactionInstruction({
      programId: KLP_VAULT_PROGRAM_ID,
      keys: [
        { pubkey: deployer.publicKey, isSigner: true, isWritable: true },
        { pubkey: pdas.vaultState, isSigner: false, isWritable: true },
        { pubkey: pdas.vaultSigner, isSigner: false, isWritable: false },
        { pubkey: collateralMint, isSigner: false, isWritable: false },
        { pubkey: pdas.vaultCollateral, isSigner: false, isWritable: true },
        { pubkey: userCollateralAta, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: encodeU64Data(IX_DISCRIMINATORS.recordYieldHarvest, harvestRaw),
    });

    const tx = new Transaction()
      .add(ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }))
      .add(harvestIx);

    receipts.txs.recordYieldHarvest = await sendAndConfirmTransaction(
      connection,
      tx,
      [deployer],
      { commitment: "confirmed" }
    );
  }

  // 5. Final on-chain state readback
  const [finalVaultInfo, finalCol, finalMint, signerLamports] =
    await Promise.all([
      connection.getAccountInfo(pdas.vaultState, "confirmed"),
      getAccount(connection, pdas.vaultCollateral, "confirmed"),
      getMint(connection, pdas.klpMint, "confirmed"),
      connection.getBalance(pdas.vaultSigner, "confirmed"),
    ]);

  const finalState = decodeVaultState(finalVaultInfo.data);
  const reserveRaw = finalCol.amount;
  const deployedRaw = BigInt(finalState.deployedPmAmmUsdc);
  const totalAssetsRaw = reserveRaw + deployedRaw;
  const supplyRaw = finalMint.supply;
  const navPerKlp =
    supplyRaw > 0n ? Number(totalAssetsRaw) / Number(supplyRaw) : 1.0;

  receipts.onchainState = {
    ...finalState,
    reserveUsdcRaw: reserveRaw.toString(),
    totalAssetsUsdcRaw: totalAssetsRaw.toString(),
    klpSupplyRaw: supplyRaw.toString(),
    navPerKlp: Number(navPerKlp.toFixed(6)),
    vaultSignerLamports: signerLamports,
  };

  console.log(JSON.stringify(receipts, null, 2));
}

main().catch((err) => {
  console.error("init-klp-vault-devnet failed:", err);
  process.exit(1);
});
