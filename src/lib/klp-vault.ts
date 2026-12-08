import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  AccountLayout,
  MintLayout,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAccount,
  getAssociatedTokenAddress,
} from "@solana/spl-token";
import {
  DEVNET_USDC_MINT,
  KLP_VAULT_DEVNET_PROGRAM_ID,
  KLP_VAULT_DEVNET_PROOF_TXS,
  USDC_DECIMALS,
  getSolanaRpcUrl,
  type KlpVaultProofTxs,
  type SolanaNetwork,
} from "@/lib/solana-config";

const MICRO_UNIT = 10 ** USDC_DECIMALS;
const ZERO = BigInt(0);
const BPS_DENOMINATOR = BigInt(10_000);
const NAV_SCALE = BigInt(1_000_000);
const MAX_U64 = (BigInt(1) << BigInt(64)) - BigInt(1);
const KLP_COMPUTE_UNIT_LIMIT = 200_000;

export const KLP_VAULT_SEEDS = {
  vaultState: "klp_vault",
  vaultSigner: "klp_signer",
  klpMint: "klp_mint",
  vaultCollateral: "klp_collateral",
} as const;

// Anchor 8-byte discriminators: sha256("account:VaultState")[0..8] and sha256("global:<ix>")[0..8]
export const KLP_VAULT_ACCOUNT_DISCRIMINATOR = new Uint8Array([
  228, 196, 82, 165, 98, 210, 235, 152,
]);

export const KLP_VAULT_IX_DISCRIMINATORS = {
  initializeVault: new Uint8Array([48, 191, 163, 44, 71, 129, 63, 164]),
  deposit: new Uint8Array([242, 35, 198, 137, 82, 225, 242, 182]),
  withdraw: new Uint8Array([183, 18, 70, 156, 148, 109, 161, 34]),
  allocateToPmAmm: new Uint8Array([217, 106, 58, 227, 208, 134, 95, 229]),
  recordYieldHarvest: new Uint8Array([228, 3, 191, 176, 156, 233, 203, 116]),
} as const;

/**
 * Exact VaultState Borsh layout (177 bytes):
 *   [0..8]     Anchor discriminator
 *   [8..40]    authority: Pubkey
 *   [40..72]   collateral_mint: Pubkey
 *   [72..104]  klp_mint: Pubkey
 *   [104..136] vault_collateral: Pubkey
 *   [136..138] reserve_target_bps: u16
 *   [138..140] jupiter_weight_bps: u16
 *   [140..142] kamino_weight_bps: u16
 *   [142..150] deployed_pm_amm_usdc: u64
 *   [150..158] total_yield_accrued_usdc: u64
 *   [158..166] total_deposits_count: u64
 *   [166..174] total_allocations_count: u64
 *   [174]      paused: bool
 *   [175]      bump: u8
 *   [176]      signer_bump: u8
 */
export const KLP_VAULT_STATE_SIZE = 177 as const;

export interface KlpVaultPdas {
  programId: PublicKey;
  collateralMint: PublicKey;
  vaultState: PublicKey;
  vaultStateBump: number;
  vaultSigner: PublicKey;
  vaultSignerBump: number;
  klpMint: PublicKey;
  klpMintBump: number;
  vaultCollateral: PublicKey;
  vaultCollateralBump: number;
}

export interface DecodedKlpVaultState {
  authority: string;
  collateralMint: string;
  klpMint: string;
  vaultCollateral: string;
  reserveTargetBps: number;
  jupiterWeightBps: number;
  kaminoWeightBps: number;
  deployedPmAmmUsdcRaw: bigint;
  totalYieldAccruedUsdcRaw: bigint;
  totalDepositsCount: number;
  totalAllocationsCount: number;
  paused: boolean;
  bump: number;
  signerBump: number;
}

export interface KlpAllocationCapStatus {
  maxDeployableRaw: bigint;
  remainingHeadroomRaw: bigint;
  deployedShareBps: number;
  idleShareBps: number;
  capBps: number;
  withinCap: boolean;
}

export interface KlpVaultProofSummary {
  vaultStatePda: string;
  collateralMint: string;
  klpMint: string;
  reserveUsdc: number;
  deployedPmAmmUsdc: number;
  totalAssetsUsdc: number;
  klpSupply: number;
  navPerKlp: number;
  totalYieldAccruedUsdc: number;
  totalDepositsCount: number;
  totalAllocationsCount: number;
}

export interface KlpVaultApiPayload {
  ok: boolean;
  network: "devnet";
  programId: string;
  vaultStatePda: string;
  vaultSignerPda: string;
  klpMint: string;
  vaultCollateralPda: string;
  collateralMint: string;
  authority: string | null;
  reserveUsdc: number;
  deployedPmAmmUsdc: number;
  totalAssetsUsdc: number;
  klpSupply: number;
  navPerKlp: number;
  reserveTargetBps: number;
  jupiterWeightBps: number;
  kaminoWeightBps: number;
  totalYieldAccruedUsdc: number;
  totalDepositsCount: number;
  totalAllocationsCount: number;
  paused: boolean;
  proofTxs: KlpVaultProofTxs;
  e2eProofVault: KlpVaultProofSummary | null;
  updatedAt: string;
  error?: string;
}

export interface BuildKlpDepositParams {
  userPubkey: string;
  amountUsdc: number;
  programId?: string;
  collateralMint?: string;
  connection?: Connection;
}

export interface BuiltKlpDepositTransaction {
  transaction: Transaction;
  amountRaw: bigint;
  vaultStatePda: string;
  klpMint: string;
  userKlpAta: string;
}

export interface BuildKlpWithdrawParams {
  userPubkey: string;
  klpShares: number;
  programId?: string;
  collateralMint?: string;
  connection?: Connection;
}

export interface BuiltKlpWithdrawTransaction {
  transaction: Transaction;
  klpSharesRaw: bigint;
  vaultStatePda: string;
  klpMint: string;
  userCollateralAta: string;
}

export interface UserKlpBalance {
  klpBalance: number;
  klpRaw: bigint;
  klpAta: string;
}

const UTF8_ENCODER = new TextEncoder();

function toSeedBytes(seed: string): Uint8Array {
  return UTF8_ENCODER.encode(seed);
}

function toPublicKey(value: string | PublicKey): PublicKey {
  return value instanceof PublicKey ? value : new PublicKey(value);
}

export function deriveKlpVaultPdas(
  programId: string | PublicKey = KLP_VAULT_DEVNET_PROGRAM_ID,
  collateralMint: string | PublicKey = DEVNET_USDC_MINT
): KlpVaultPdas {
  const programPk = toPublicKey(programId);
  const collateralMintPk = toPublicKey(collateralMint);

  const [vaultState, vaultStateBump] = PublicKey.findProgramAddressSync(
    [toSeedBytes(KLP_VAULT_SEEDS.vaultState), collateralMintPk.toBytes()],
    programPk
  );
  const [vaultSigner, vaultSignerBump] = PublicKey.findProgramAddressSync(
    [toSeedBytes(KLP_VAULT_SEEDS.vaultSigner), vaultState.toBytes()],
    programPk
  );
  const [klpMint, klpMintBump] = PublicKey.findProgramAddressSync(
    [toSeedBytes(KLP_VAULT_SEEDS.klpMint), vaultState.toBytes()],
    programPk
  );
  const [vaultCollateral, vaultCollateralBump] = PublicKey.findProgramAddressSync(
    [toSeedBytes(KLP_VAULT_SEEDS.vaultCollateral), vaultState.toBytes()],
    programPk
  );

  return {
    programId: programPk,
    collateralMint: collateralMintPk,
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

function readPubkey(bytes: Uint8Array, offset: number): string {
  return new PublicKey(bytes.subarray(offset, offset + 32)).toBase58();
}

export function decodeKlpVaultState(data: Uint8Array): DecodedKlpVaultState {
  if (!(data instanceof Uint8Array) || data.byteLength < KLP_VAULT_STATE_SIZE) {
    throw new Error(
      `Invalid VaultState buffer length: expected at least ${KLP_VAULT_STATE_SIZE} bytes, got ${data?.byteLength ?? 0}.`
    );
  }

  for (let i = 0; i < 8; i += 1) {
    if (data[i] !== KLP_VAULT_ACCOUNT_DISCRIMINATOR[i]) {
      throw new Error("Invalid VaultState Anchor account discriminator.");
    }
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const authority = readPubkey(data, 8);
  const collateralMint = readPubkey(data, 40);
  const klpMint = readPubkey(data, 72);
  const vaultCollateral = readPubkey(data, 104);

  const reserveTargetBps = view.getUint16(136, true);
  const jupiterWeightBps = view.getUint16(138, true);
  const kaminoWeightBps = view.getUint16(140, true);
  const deployedPmAmmUsdcRaw = view.getBigUint64(142, true);
  const totalYieldAccruedUsdcRaw = view.getBigUint64(150, true);
  const totalDepositsCount = Number(view.getBigUint64(158, true));
  const totalAllocationsCount = Number(view.getBigUint64(166, true));
  const paused = data[174] !== 0;
  const bump = data[175];
  const signerBump = data[176];

  return {
    authority,
    collateralMint,
    klpMint,
    vaultCollateral,
    reserveTargetBps,
    jupiterWeightBps,
    kaminoWeightBps,
    deployedPmAmmUsdcRaw,
    totalYieldAccruedUsdcRaw,
    totalDepositsCount,
    totalAllocationsCount,
    paused,
    bump,
    signerBump,
  };
}

export function encodeKlpVaultState(state: DecodedKlpVaultState): Uint8Array {
  const bytes = new Uint8Array(KLP_VAULT_STATE_SIZE);
  const view = new DataView(bytes.buffer);
  bytes.set(KLP_VAULT_ACCOUNT_DISCRIMINATOR, 0);
  bytes.set(new PublicKey(state.authority).toBytes(), 8);
  bytes.set(new PublicKey(state.collateralMint).toBytes(), 40);
  bytes.set(new PublicKey(state.klpMint).toBytes(), 72);
  bytes.set(new PublicKey(state.vaultCollateral).toBytes(), 104);
  view.setUint16(136, state.reserveTargetBps, true);
  view.setUint16(138, state.jupiterWeightBps, true);
  view.setUint16(140, state.kaminoWeightBps, true);
  view.setBigUint64(142, state.deployedPmAmmUsdcRaw, true);
  view.setBigUint64(150, state.totalYieldAccruedUsdcRaw, true);
  view.setBigUint64(158, BigInt(Math.max(0, Math.floor(state.totalDepositsCount))), true);
  view.setBigUint64(166, BigInt(Math.max(0, Math.floor(state.totalAllocationsCount))), true);
  bytes[174] = state.paused ? 1 : 0;
  bytes[175] = state.bump & 0xff;
  bytes[176] = state.signerBump & 0xff;
  return bytes;
}

/**
 * ERC-4626 checked floor share minting math matching on-chain Rust u128 arithmetic:
 *   - Bootstrap (supply == 0 or totalAssets == 0): 1:1 (`amountRaw`)
 *   - Otherwise: `floor(amountRaw * klpSupplyRaw / totalAssetsRaw)` (rounds down against depositor)
 */
export function previewKlpDepositShares(
  amountRaw: bigint,
  totalAssetsRaw: bigint,
  klpSupplyRaw: bigint
): bigint {
  if (amountRaw <= ZERO) return ZERO;
  if (klpSupplyRaw <= ZERO || totalAssetsRaw <= ZERO) {
    return amountRaw;
  }
  return (amountRaw * klpSupplyRaw) / totalAssetsRaw;
}

/**
 * ERC-4626 checked floor redemption math matching on-chain Rust u128 arithmetic:
 *   - `floor(klpSharesRaw * totalAssetsRaw / klpSupplyRaw)` (rounds down against withdrawer)
 */
export function previewKlpWithdrawAssets(
  klpSharesRaw: bigint,
  totalAssetsRaw: bigint,
  klpSupplyRaw: bigint
): bigint {
  if (klpSharesRaw <= ZERO || totalAssetsRaw <= ZERO || klpSupplyRaw <= ZERO) {
    return ZERO;
  }
  return (klpSharesRaw * totalAssetsRaw) / klpSupplyRaw;
}

export function computeKlpNavPerShare(
  totalAssetsRaw: bigint,
  klpSupplyRaw: bigint
): number {
  if (klpSupplyRaw <= ZERO || totalAssetsRaw <= ZERO) {
    return 1;
  }
  const scaled = (totalAssetsRaw * NAV_SCALE) / klpSupplyRaw;
  return Number(scaled) / 1_000_000;
}

export function computeKlpAllocationCap(
  totalAssetsRaw: bigint,
  deployedPmAmmRaw: bigint,
  reserveTargetBps: number
): KlpAllocationCapStatus {
  const safeReserveBps = Math.min(10_000, Math.max(0, Math.floor(reserveTargetBps)));
  const capBps = 10_000 - safeReserveBps;
  if (totalAssetsRaw <= ZERO) {
    return {
      maxDeployableRaw: ZERO,
      remainingHeadroomRaw: ZERO,
      deployedShareBps: 0,
      idleShareBps: 10_000,
      capBps,
      withinCap: deployedPmAmmRaw === ZERO,
    };
  }

  const capBpsBig = BigInt(capBps);
  const maxDeployableRaw = (totalAssetsRaw * capBpsBig) / BPS_DENOMINATOR;
  const remainingHeadroomRaw =
    maxDeployableRaw > deployedPmAmmRaw ? maxDeployableRaw - deployedPmAmmRaw : ZERO;
  const withinCap = deployedPmAmmRaw * BPS_DENOMINATOR <= totalAssetsRaw * capBpsBig;
  const deployedShareBps = Number((deployedPmAmmRaw * BPS_DENOMINATOR) / totalAssetsRaw);
  const idleShareBps = Math.max(0, 10_000 - deployedShareBps);

  return {
    maxDeployableRaw,
    remainingHeadroomRaw,
    deployedShareBps,
    idleShareBps,
    capBps,
    withinCap,
  };
}

export function wouldExceedKlpAllocationCap(
  totalAssetsRaw: bigint,
  deployedPmAmmRaw: bigint,
  additionalAmountRaw: bigint,
  reserveTargetBps: number
): boolean {
  if (additionalAmountRaw <= ZERO) return false;
  const safeReserveBps = Math.min(10_000, Math.max(0, Math.floor(reserveTargetBps)));
  const capBpsBig = BigInt(10_000 - safeReserveBps);
  return (deployedPmAmmRaw + additionalAmountRaw) * BPS_DENOMINATOR > totalAssetsRaw * capBpsBig;
}

export function encodeU64InstructionData(
  discriminator: Uint8Array,
  valueRaw: bigint
): Buffer {
  if (discriminator.byteLength !== 8) {
    throw new Error("Anchor discriminator must be exactly 8 bytes.");
  }
  if (valueRaw < ZERO || valueRaw > MAX_U64) {
    throw new Error("u64 instruction argument out of range.");
  }
  const bytes = new Uint8Array(16);
  bytes.set(discriminator, 0);
  const view = new DataView(bytes.buffer);
  view.setBigUint64(8, valueRaw, true);
  return Buffer.from(bytes);
}

export function toMicroUnits(uiAmount: number): bigint {
  if (!Number.isFinite(uiAmount) || uiAmount <= 0) return ZERO;
  return BigInt(Math.floor(uiAmount * MICRO_UNIT));
}

export function fromMicroUnits(raw: bigint): number {
  return Number(raw) / MICRO_UNIT;
}

export function isKlpVaultProgramConfigured(
  programId: string = KLP_VAULT_DEVNET_PROGRAM_ID
): boolean {
  const trimmed = programId.trim();
  return trimmed.length >= 32 && trimmed !== "11111111111111111111111111111111";
}

export function createDegradedKlpVaultPayload(
  error: string,
  programId: string = KLP_VAULT_DEVNET_PROGRAM_ID,
  collateralMint: string = DEVNET_USDC_MINT,
  updatedAt = new Date().toISOString()
): KlpVaultApiPayload {
  const pdas = deriveKlpVaultPdas(programId, collateralMint);
  return {
    ok: false,
    network: "devnet",
    programId: pdas.programId.toBase58(),
    vaultStatePda: pdas.vaultState.toBase58(),
    vaultSignerPda: pdas.vaultSigner.toBase58(),
    klpMint: pdas.klpMint.toBase58(),
    vaultCollateralPda: pdas.vaultCollateral.toBase58(),
    collateralMint: pdas.collateralMint.toBase58(),
    authority: null,
    reserveUsdc: 0,
    deployedPmAmmUsdc: 0,
    totalAssetsUsdc: 0,
    klpSupply: 0,
    navPerKlp: 1,
    reserveTargetBps: 7500,
    jupiterWeightBps: 7000,
    kaminoWeightBps: 3000,
    totalYieldAccruedUsdc: 0,
    totalDepositsCount: 0,
    totalAllocationsCount: 0,
    paused: false,
    proofTxs: KLP_VAULT_DEVNET_PROOF_TXS,
    e2eProofVault: null,
    updatedAt,
    error,
  };
}

export function decodeSplTokenAccountAmount(data: Uint8Array): bigint {
  if (data.byteLength < AccountLayout.span) {
    throw new Error("SPL TokenAccount buffer too short.");
  }
  const decoded = AccountLayout.decode(data);
  return decoded.amount;
}

export function decodeSplMintSupply(data: Uint8Array): bigint {
  if (data.byteLength < MintLayout.span) {
    throw new Error("SPL Mint buffer too short.");
  }
  const decoded = MintLayout.decode(data);
  return decoded.supply;
}

export function createKlpDepositInstruction(params: {
  user: PublicKey;
  pdas: KlpVaultPdas;
  userCollateralAta: PublicKey;
  userKlpAta: PublicKey;
  amountRaw: bigint;
}): TransactionInstruction {
  const { user, pdas, userCollateralAta, userKlpAta, amountRaw } = params;
  return new TransactionInstruction({
    programId: pdas.programId,
    keys: [
      { pubkey: user, isSigner: true, isWritable: true },
      { pubkey: pdas.vaultState, isSigner: false, isWritable: true },
      { pubkey: pdas.vaultSigner, isSigner: false, isWritable: false },
      { pubkey: pdas.collateralMint, isSigner: false, isWritable: false },
      { pubkey: pdas.klpMint, isSigner: false, isWritable: true },
      { pubkey: pdas.vaultCollateral, isSigner: false, isWritable: true },
      { pubkey: userCollateralAta, isSigner: false, isWritable: true },
      { pubkey: userKlpAta, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: encodeU64InstructionData(KLP_VAULT_IX_DISCRIMINATORS.deposit, amountRaw),
  });
}

export function createKlpWithdrawInstruction(params: {
  user: PublicKey;
  pdas: KlpVaultPdas;
  userCollateralAta: PublicKey;
  userKlpAta: PublicKey;
  klpSharesRaw: bigint;
}): TransactionInstruction {
  const { user, pdas, userCollateralAta, userKlpAta, klpSharesRaw } = params;
  return new TransactionInstruction({
    programId: pdas.programId,
    keys: [
      { pubkey: user, isSigner: true, isWritable: true },
      { pubkey: pdas.vaultState, isSigner: false, isWritable: false },
      { pubkey: pdas.vaultSigner, isSigner: false, isWritable: false },
      { pubkey: pdas.collateralMint, isSigner: false, isWritable: false },
      { pubkey: pdas.klpMint, isSigner: false, isWritable: true },
      { pubkey: pdas.vaultCollateral, isSigner: false, isWritable: true },
      { pubkey: userCollateralAta, isSigner: false, isWritable: true },
      { pubkey: userKlpAta, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: encodeU64InstructionData(
      KLP_VAULT_IX_DISCRIMINATORS.withdraw,
      klpSharesRaw
    ),
  });
}

export async function buildKlpDepositTransaction(
  params: BuildKlpDepositParams
): Promise<BuiltKlpDepositTransaction> {
  const {
    userPubkey,
    amountUsdc,
    programId = KLP_VAULT_DEVNET_PROGRAM_ID,
    collateralMint = DEVNET_USDC_MINT,
    connection,
  } = params;

  if (!isKlpVaultProgramConfigured(programId)) {
    throw new Error("kLP Devnet Anchor Vault program ID is not configured.");
  }
  const amountRaw = toMicroUnits(amountUsdc);
  if (amountRaw <= ZERO) {
    throw new Error("Deposit amount must be greater than zero.");
  }

  const conn =
    connection ?? new Connection(getSolanaRpcUrl("devnet"), "confirmed");
  const userPk = new PublicKey(userPubkey);
  const pdas = deriveKlpVaultPdas(programId, collateralMint);

  const [userCollateralAta, userKlpAta] = await Promise.all([
    getAssociatedTokenAddress(pdas.collateralMint, userPk),
    getAssociatedTokenAddress(pdas.klpMint, userPk),
  ]);

  const [ataInfos, latestBlockhash] = await Promise.all([
    conn.getMultipleAccountsInfo([userCollateralAta, userKlpAta]),
    conn.getLatestBlockhash("confirmed"),
  ]);

  const tx = new Transaction();
  tx.feePayer = userPk;
  tx.recentBlockhash = latestBlockhash.blockhash;
  tx.add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: KLP_COMPUTE_UNIT_LIMIT })
  );

  if (!ataInfos[0]) {
    tx.add(
      createAssociatedTokenAccountIdempotentInstruction(
        userPk,
        userCollateralAta,
        userPk,
        pdas.collateralMint
      )
    );
  }
  if (!ataInfos[1]) {
    tx.add(
      createAssociatedTokenAccountIdempotentInstruction(
        userPk,
        userKlpAta,
        userPk,
        pdas.klpMint
      )
    );
  }

  tx.add(
    createKlpDepositInstruction({
      user: userPk,
      pdas,
      userCollateralAta,
      userKlpAta,
      amountRaw,
    })
  );

  return {
    transaction: tx,
    amountRaw,
    vaultStatePda: pdas.vaultState.toBase58(),
    klpMint: pdas.klpMint.toBase58(),
    userKlpAta: userKlpAta.toBase58(),
  };
}

export async function buildKlpWithdrawTransaction(
  params: BuildKlpWithdrawParams
): Promise<BuiltKlpWithdrawTransaction> {
  const {
    userPubkey,
    klpShares,
    programId = KLP_VAULT_DEVNET_PROGRAM_ID,
    collateralMint = DEVNET_USDC_MINT,
    connection,
  } = params;

  if (!isKlpVaultProgramConfigured(programId)) {
    throw new Error("kLP Devnet Anchor Vault program ID is not configured.");
  }
  const klpSharesRaw = toMicroUnits(klpShares);
  if (klpSharesRaw <= ZERO) {
    throw new Error("Withdraw kLP share amount must be greater than zero.");
  }

  const conn =
    connection ?? new Connection(getSolanaRpcUrl("devnet"), "confirmed");
  const userPk = new PublicKey(userPubkey);
  const pdas = deriveKlpVaultPdas(programId, collateralMint);

  const [userCollateralAta, userKlpAta] = await Promise.all([
    getAssociatedTokenAddress(pdas.collateralMint, userPk),
    getAssociatedTokenAddress(pdas.klpMint, userPk),
  ]);

  const [collateralAtaInfo, latestBlockhash] = await Promise.all([
    conn.getAccountInfo(userCollateralAta),
    conn.getLatestBlockhash("confirmed"),
  ]);

  const tx = new Transaction();
  tx.feePayer = userPk;
  tx.recentBlockhash = latestBlockhash.blockhash;
  tx.add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: KLP_COMPUTE_UNIT_LIMIT })
  );

  if (!collateralAtaInfo) {
    tx.add(
      createAssociatedTokenAccountIdempotentInstruction(
        userPk,
        userCollateralAta,
        userPk,
        pdas.collateralMint
      )
    );
  }

  tx.add(
    createKlpWithdrawInstruction({
      user: userPk,
      pdas,
      userCollateralAta,
      userKlpAta,
      klpSharesRaw,
    })
  );

  return {
    transaction: tx,
    klpSharesRaw,
    vaultStatePda: pdas.vaultState.toBase58(),
    klpMint: pdas.klpMint.toBase58(),
    userCollateralAta: userCollateralAta.toBase58(),
  };
}

export async function fetchUserKlpBalance(
  userPubkey: string,
  klpMint: string,
  network: SolanaNetwork = "devnet"
): Promise<UserKlpBalance> {
  const conn = new Connection(getSolanaRpcUrl(network), "confirmed");
  const ownerPk = new PublicKey(userPubkey);
  const klpMintPk = new PublicKey(klpMint);
  const klpAtaPk = await getAssociatedTokenAddress(klpMintPk, ownerPk);

  const tokenAccount = await getAccount(conn, klpAtaPk, "confirmed").catch(
    () => null
  );
  const klpRaw = tokenAccount ? tokenAccount.amount : ZERO;

  return {
    klpBalance: fromMicroUnits(klpRaw),
    klpRaw,
    klpAta: klpAtaPk.toBase58(),
  };
}

export async function fetchKlpVaultSnapshot(options?: {
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<KlpVaultApiPayload> {
  const base = (options?.apiBaseUrl ?? "").replace(/\/$/, "");
  const fetchImpl = options?.fetchImpl ?? fetch;

  try {
    const res = await fetchImpl(`${base}/api/klp-vault`, {
      method: "GET",
      headers: { accept: "application/json" },
    });
    if (!res.ok) {
      return createDegradedKlpVaultPayload(
        `kLP vault API returned HTTP ${res.status}.`
      );
    }
    const data = (await res.json().catch(() => null)) as KlpVaultApiPayload | null;
    if (!data || typeof data.programId !== "string") {
      return createDegradedKlpVaultPayload("Malformed kLP vault API response.");
    }
    return data;
  } catch (err) {
    return createDegradedKlpVaultPayload(
      err instanceof Error ? err.message : "Unable to load kLP vault telemetry."
    );
  }
}
