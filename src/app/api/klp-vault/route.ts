import { Connection } from "@solana/web3.js";
import { NextResponse, connection } from "next/server";
import {
  computeKlpNavPerShare,
  createDegradedKlpVaultPayload,
  decodeKlpVaultState,
  decodeSplMintSupply,
  decodeSplTokenAccountAmount,
  deriveKlpVaultPdas,
  fromMicroUnits,
  isKlpVaultProgramConfigured,
  type KlpVaultApiPayload,
  type KlpVaultProofSummary,
} from "@/lib/klp-vault";
import {
  DEVNET_USDC_MINT,
  KLP_VAULT_DEVNET_E2E_PROOF_MINT,
  KLP_VAULT_DEVNET_PROGRAM_ID,
  KLP_VAULT_DEVNET_PROOF_TXS,
  getSolanaRpcUrl,
} from "@/lib/solana-config";

const CACHE_TTL_MS = 10_000;
const RPC_TIMEOUT_MS = 7_500;

interface CacheEntry {
  expiresAt: number;
  payload: KlpVaultApiPayload;
}

let cachedEntry: CacheEntry | null = null;
let inFlightRequest: Promise<KlpVaultApiPayload> | null = null;

async function loadKlpVaultTelemetry(): Promise<KlpVaultApiPayload> {
  const now = Date.now();
  if (cachedEntry && cachedEntry.expiresAt > now) {
    return cachedEntry.payload;
  }

  if (inFlightRequest) {
    return inFlightRequest;
  }

  const promise = (async (): Promise<KlpVaultApiPayload> => {
    const updatedAt = new Date().toISOString();

    if (!isKlpVaultProgramConfigured(KLP_VAULT_DEVNET_PROGRAM_ID)) {
      return createDegradedKlpVaultPayload(
        "kLP Devnet Anchor Vault program is awaiting deployment.",
        KLP_VAULT_DEVNET_PROGRAM_ID,
        DEVNET_USDC_MINT,
        updatedAt
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);

    try {
      const pdas = deriveKlpVaultPdas(
        KLP_VAULT_DEVNET_PROGRAM_ID,
        DEVNET_USDC_MINT
      );
      const proofPdas = deriveKlpVaultPdas(
        KLP_VAULT_DEVNET_PROGRAM_ID,
        KLP_VAULT_DEVNET_E2E_PROOF_MINT
      );
      const rpcUrl = getSolanaRpcUrl("devnet");
      const conn = new Connection(rpcUrl, {
        commitment: "confirmed",
        fetch: (input, init) =>
          fetch(input, {
            ...init,
            signal: controller.signal,
          }),
      });

      const [
        vaultStateInfo,
        vaultCollateralInfo,
        klpMintInfo,
        proofStateInfo,
        proofCollateralInfo,
        proofMintInfo,
      ] = await conn.getMultipleAccountsInfo(
        [
          pdas.vaultState,
          pdas.vaultCollateral,
          pdas.klpMint,
          proofPdas.vaultState,
          proofPdas.vaultCollateral,
          proofPdas.klpMint,
        ],
        "confirmed"
      );

      if (!vaultStateInfo || !vaultCollateralInfo || !klpMintInfo) {
        return createDegradedKlpVaultPayload(
          "kLP Vault accounts not initialized on Solana Devnet.",
          KLP_VAULT_DEVNET_PROGRAM_ID,
          DEVNET_USDC_MINT,
          updatedAt
        );
      }

      const state = decodeKlpVaultState(vaultStateInfo.data);
      const reserveRaw = decodeSplTokenAccountAmount(vaultCollateralInfo.data);
      const klpSupplyRaw = decodeSplMintSupply(klpMintInfo.data);
      const totalAssetsRaw = reserveRaw + state.deployedPmAmmUsdcRaw;

      let e2eProofVault: KlpVaultProofSummary | null = null;
      if (proofStateInfo && proofCollateralInfo && proofMintInfo) {
        try {
          const pState = decodeKlpVaultState(proofStateInfo.data);
          const pReserveRaw = decodeSplTokenAccountAmount(
            proofCollateralInfo.data
          );
          const pSupplyRaw = decodeSplMintSupply(proofMintInfo.data);
          const pTotalRaw = pReserveRaw + pState.deployedPmAmmUsdcRaw;
          e2eProofVault = {
            vaultStatePda: proofPdas.vaultState.toBase58(),
            collateralMint: proofPdas.collateralMint.toBase58(),
            klpMint: proofPdas.klpMint.toBase58(),
            reserveUsdc: Number(fromMicroUnits(pReserveRaw).toFixed(6)),
            deployedPmAmmUsdc: Number(
              fromMicroUnits(pState.deployedPmAmmUsdcRaw).toFixed(6)
            ),
            totalAssetsUsdc: Number(fromMicroUnits(pTotalRaw).toFixed(6)),
            klpSupply: Number(fromMicroUnits(pSupplyRaw).toFixed(6)),
            navPerKlp: computeKlpNavPerShare(pTotalRaw, pSupplyRaw),
            totalYieldAccruedUsdc: Number(
              fromMicroUnits(pState.totalYieldAccruedUsdcRaw).toFixed(6)
            ),
            totalDepositsCount: pState.totalDepositsCount,
            totalAllocationsCount: pState.totalAllocationsCount,
          };
        } catch {
          e2eProofVault = null;
        }
      }

      const payload: KlpVaultApiPayload = {
        ok: true,
        network: "devnet",
        programId: pdas.programId.toBase58(),
        vaultStatePda: pdas.vaultState.toBase58(),
        vaultSignerPda: pdas.vaultSigner.toBase58(),
        klpMint: pdas.klpMint.toBase58(),
        vaultCollateralPda: pdas.vaultCollateral.toBase58(),
        collateralMint: pdas.collateralMint.toBase58(),
        authority: state.authority,
        reserveUsdc: Number(fromMicroUnits(reserveRaw).toFixed(6)),
        deployedPmAmmUsdc: Number(
          fromMicroUnits(state.deployedPmAmmUsdcRaw).toFixed(6)
        ),
        totalAssetsUsdc: Number(fromMicroUnits(totalAssetsRaw).toFixed(6)),
        klpSupply: Number(fromMicroUnits(klpSupplyRaw).toFixed(6)),
        navPerKlp: computeKlpNavPerShare(totalAssetsRaw, klpSupplyRaw),
        reserveTargetBps: state.reserveTargetBps,
        jupiterWeightBps: state.jupiterWeightBps,
        kaminoWeightBps: state.kaminoWeightBps,
        totalYieldAccruedUsdc: Number(
          fromMicroUnits(state.totalYieldAccruedUsdcRaw).toFixed(6)
        ),
        totalDepositsCount: state.totalDepositsCount,
        totalAllocationsCount: state.totalAllocationsCount,
        paused: state.paused,
        proofTxs: KLP_VAULT_DEVNET_PROOF_TXS,
        e2eProofVault,
        updatedAt,
      };

      cachedEntry = {
        expiresAt: Date.now() + CACHE_TTL_MS,
        payload,
      };

      return payload;
    } catch (err) {
      const isTimeout =
        err instanceof Error &&
        (err.name === "AbortError" || err.name === "TimeoutError");
      return createDegradedKlpVaultPayload(
        isTimeout
          ? "Solana Devnet RPC timed out reading kLP Vault."
          : err instanceof Error && err.message
            ? err.message
            : "Failed to read live kLP Vault state from Solana Devnet.",
        KLP_VAULT_DEVNET_PROGRAM_ID,
        DEVNET_USDC_MINT,
        updatedAt
      );
    } finally {
      clearTimeout(timer);
      inFlightRequest = null;
    }
  })();

  inFlightRequest = promise;
  return promise;
}

export async function GET() {
  await connection();
  const payload = await loadKlpVaultTelemetry();

  return NextResponse.json(payload, {
    status: 200,
    headers: {
      "Cache-Control": payload.ok
        ? "s-maxage=10, stale-while-revalidate=30"
        : "no-store",
    },
  });
}
