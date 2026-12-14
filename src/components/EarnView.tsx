"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  Layers,
  Loader2,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import type { KindredMarket } from "@/data/markets";
import {
  computeEarnVaultMetrics,
  fetchEarnYields,
  simulateKlpYieldPreview,
  type EarnDirectPoolRow,
  type EarnYieldsPayload,
} from "@/lib/earn-vault";
import {
  formatCompactUsd,
  formatCountdown,
  formatCtaAmount,
  formatProbCents,
  formatUsdPrecise,
  safeNumber,
} from "@/lib/format";
import {
  buildDepositLiquidityTransaction,
  decodePmAmmError,
} from "@/lib/pm-amm-onchain";
import {
  buildKlpDepositTransaction,
  buildKlpWithdrawTransaction,
  computeKlpAllocationCap,
  fetchKlpVaultSnapshot,
  fetchUserKlpBalance,
  fromMicroUnits,
  previewKlpDepositShares,
  previewKlpWithdrawAssets,
  toMicroUnits,
  type KlpVaultApiPayload,
  type UserKlpBalance,
} from "@/lib/klp-vault";
import {
  shortenAddress,
  solscanAccountUrl,
  solscanTxUrl,
} from "@/lib/solana-config";
import { detectRangePairs } from "@/lib/range-ticket";
import { useKindredWallet } from "./KindredWalletProvider";
import { MarketAvatar } from "./MarketAvatar";
import {
  Op1BoxTag,
  Op1LedMeter,
  Op1RotaryDial,
  Op1WaterfallSurface,
  Op1YieldSchematic,
} from "./Op1Primitives";
import {
  RangeTicketPanel,
  type RangeTicketPanelProps,
} from "./RangeTicketPanel";
import { LongTailRiskScreener } from "./LongTailRiskScreener";

export interface EarnViewProps {
  markets: KindredMarket[];
  onOpenArena: (marketId: string, side?: "YES" | "NO") => void;
  onBrowseMarkets?: () => void;
  onRefreshMarkets?: () => void;
  onExecutedRange?: RangeTicketPanelProps["onExecutedRange"];
}

interface PoolDepositStatus {
  tone: "pending" | "success" | "error";
  message: string;
  txUrl?: string;
}

function formatApy(apyPct: number | null): string {
  if (apyPct === null || !Number.isFinite(apyPct)) return "—";
  return `${apyPct.toFixed(2)}%`;
}

function formatFriendlyLpError(err: unknown): string {
  const raw = decodePmAmmError(err);
  const lower = raw.toLowerCase();
  if (
    lower.includes("user rejected") ||
    lower.includes("rejected the request") ||
    lower.includes("cancelled") ||
    lower.includes("canceled") ||
    lower.includes("denied")
  ) {
    return "Transaction canceled in wallet";
  }
  if (
    lower.includes("insufficient") ||
    lower.includes("0x1") ||
    lower.includes("not enough") ||
    lower.includes("lamports")
  ) {
    return "Insufficient SOL or USDC balance";
  }
  if (lower.includes("expired") || lower.includes("resolved")) {
    return "Pool closed. Liquidity deposits unavailable.";
  }
  return raw;
}

const CALC_DEPOSIT_PRESETS = [1_000, 5_000, 25_000, 100_000] as const;
const TURNOVER_OPTIONS = [
  { label: "0.5× / day", value: 0.5 },
  { label: "1.5× / day", value: 1.5 },
  { label: "3.0× / day", value: 3.0 },
] as const;
const INLINE_LP_PRESETS = [5, 25, 100, 500] as const;
const KLP_DEPOSIT_PRESETS = [10, 25, 50, 100] as const;
const KLP_WITHDRAW_PCTS = [25, 50, 75, 100] as const;

export function EarnView({
  markets,
  onOpenArena,
  onRefreshMarkets,
  onExecutedRange,
}: EarnViewProps) {
  const {
    authenticated,
    walletMode,
    address,
    network,
    setNetwork,
    onchainUsdcBalance,
    login,
    signAndSendTransaction,
    refreshBalances,
  } = useKindredWallet();

  // Live yield rates from /api/earn/yields (DeFiLlama public pools; never fabricated)
  const [yieldsPayload, setYieldsPayload] = useState<EarnYieldsPayload | null>(
    null
  );
  const [loadingYields, setLoadingYields] = useState<boolean>(true);
  const [yieldFetchError, setYieldFetchError] = useState<string | null>(null);

  // Live on-chain kLP Anchor Vault telemetry (/api/klp-vault on Solana Devnet)
  const [klpVault, setKlpVault] = useState<KlpVaultApiPayload | null>(null);
  const [loadingKlpVault, setLoadingKlpVault] = useState<boolean>(true);
  const [userKlpState, setUserKlpState] = useState<{
    key: string;
    balance: UserKlpBalance;
  } | null>(null);
  const [klpActionTab, setKlpActionTab] = useState<"deposit" | "withdraw">(
    "deposit"
  );
  const [klpAmountStr, setKlpAmountStr] = useState<string>("25");
  const [klpSubmitting, setKlpSubmitting] = useState<boolean>(false);
  const [klpStatus, setKlpStatus] = useState<PoolDepositStatus | null>(null);

  // Earn workspace navigation (kLP Vault | Direct LP | Range Corridors | Long-Tail Risk)
  const [activeDeskTab, setActiveDeskTab] = useState<
    "klp" | "direct" | "range" | "risk"
  >("klp");
  const [klpDetailTab, setKlpDetailTab] = useState<"telemetry" | "modeler">(
    "telemetry"
  );

  // Interactive kLP Yield Modeler state (transparent hypothetical inputs only)
  const [calcDepositStr, setCalcDepositStr] = useState<string>("10000");
  const [idleAllocPct, setIdleAllocPct] = useState<number>(75);
  const [turnoverMultiple, setTurnoverMultiple] = useState<number>(1.5);

  // Direct on-chain $PREDICT pool inline deposit drawer state
  const [activeDepositPda, setActiveDepositPda] = useState<string | null>(null);
  const [depositAmountStr, setDepositAmountStr] = useState<string>("10");
  const [submittingPda, setSubmittingPda] = useState<string | null>(null);
  const [poolStatuses, setPoolStatuses] = useState<
    Record<string, PoolDepositStatus>
  >({});

  const loadKlpVault = useCallback(async () => {
    setLoadingKlpVault(true);
    try {
      const snapshot = await fetchKlpVaultSnapshot();
      setKlpVault(snapshot);
    } finally {
      setLoadingKlpVault(false);
    }
  }, []);

  const loadYields = useCallback(async () => {
    setLoadingYields(true);
    setYieldFetchError(null);
    try {
      const payload = await fetchEarnYields();
      setYieldsPayload(payload);
      if (!payload.live && payload.error) {
        setYieldFetchError(payload.error);
      }
    } catch (err) {
      setYieldFetchError(
        err instanceof Error ? err.message : "Failed to fetch live yield rates"
      );
    } finally {
      setLoadingYields(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchEarnYields()
      .then((payload) => {
        if (!active) return;
        setYieldsPayload(payload);
        if (!payload.live && payload.error) {
          setYieldFetchError(payload.error);
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setYieldFetchError(
          err instanceof Error ? err.message : "Failed to fetch live yield rates"
        );
      })
      .finally(() => {
        if (active) setLoadingYields(false);
      });

    fetchKlpVaultSnapshot()
      .then((snapshot) => {
        if (!active) return;
        setKlpVault(snapshot);
      })
      .finally(() => {
        if (active) setLoadingKlpVault(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const metrics = useMemo(
    () => computeEarnVaultMetrics(markets, yieldsPayload),
    [markets, yieldsPayload]
  );

  const rangePairCount = useMemo(
    () => detectRangePairs(markets, { onchainOnly: true }).length,
    [markets]
  );

  const calcDepositUsdc = Math.max(
    0,
    safeNumber(Number.parseFloat(calcDepositStr), 0)
  );
  const effectiveCalcBaseApy =
    metrics.blendedBaseApyPct ?? metrics.primaryBaseApyPct;

  const klpSim = useMemo(
    () =>
      simulateKlpYieldPreview({
        depositUsdc: calcDepositUsdc,
        idleAllocationPct: idleAllocPct,
        baseApyPct: effectiveCalcBaseApy,
        dailyTurnoverMultiple: turnoverMultiple,
        feeBps: metrics.avgSwapFeeBps,
      }),
    [
      calcDepositUsdc,
      idleAllocPct,
      effectiveCalcBaseApy,
      turnoverMultiple,
      metrics.avgSwapFeeBps,
    ]
  );

  const isRealWalletConnected = Boolean(
    authenticated && walletMode !== "demo" && address
  );
  const availableUsdc = isRealWalletConnected
    ? Math.max(0, safeNumber(onchainUsdcBalance, 0))
    : 0;
  const walletUsdcSymbol = network === "devnet" ? "mUSDC" : "USDC";

  const userKlpKey =
    isRealWalletConnected &&
    address &&
    network === "devnet" &&
    klpVault?.ok &&
    klpVault.klpMint
      ? `${address}:${klpVault.klpMint}`
      : null;

  const refreshUserKlp = useCallback(async () => {
    if (!address || !klpVault?.ok || !klpVault.klpMint || network !== "devnet") {
      return;
    }
    const key = `${address}:${klpVault.klpMint}`;
    try {
      const bal = await fetchUserKlpBalance(address, klpVault.klpMint, "devnet");
      setUserKlpState({ key, balance: bal });
    } catch {
      // Leave existing kLP balance unchanged on transient RPC errors
    }
  }, [address, klpVault?.klpMint, klpVault?.ok, network]);

  useEffect(() => {
    if (!userKlpKey || !address || !klpVault?.klpMint) return;
    let active = true;
    fetchUserKlpBalance(address, klpVault.klpMint, "devnet")
      .then((bal) => {
        if (!active) return;
        setUserKlpState({ key: userKlpKey, balance: bal });
      })
      .catch(() => {
        // Keep last balance on transient RPC failure
      });
    return () => {
      active = false;
    };
  }, [userKlpKey, address, klpVault?.klpMint]);

  const userKlpBalance =
    userKlpKey && userKlpState?.key === userKlpKey
      ? userKlpState.balance.klpBalance
      : 0;
  const userKlpLoaded = Boolean(userKlpKey && userKlpState?.key === userKlpKey);

  const klpInputAmount = Math.max(
    0,
    safeNumber(Number.parseFloat(klpAmountStr), 0)
  );
  const klpTotalAssetsRaw = toMicroUnits(klpVault?.totalAssetsUsdc ?? 0);
  const klpSupplyRaw = toMicroUnits(klpVault?.klpSupply ?? 0);
  const displayVaultTelemetry =
    klpVault?.ok && klpVault.totalAssetsUsdc > 0
      ? {
          isE2eProof: false,
          vaultStatePda: klpVault.vaultStatePda,
          totalAssetsUsdc: klpVault.totalAssetsUsdc,
          reserveUsdc: klpVault.reserveUsdc,
          deployedPmAmmUsdc: klpVault.deployedPmAmmUsdc,
          klpSupply: klpVault.klpSupply,
          navPerKlp: klpVault.navPerKlp,
          totalYieldAccruedUsdc: klpVault.totalYieldAccruedUsdc,
          totalDepositsCount: klpVault.totalDepositsCount,
          totalAllocationsCount: klpVault.totalAllocationsCount,
        }
      : klpVault?.ok && klpVault.e2eProofVault
        ? {
            isE2eProof: true,
            vaultStatePda: klpVault.e2eProofVault.vaultStatePda,
            totalAssetsUsdc: klpVault.e2eProofVault.totalAssetsUsdc,
            reserveUsdc: klpVault.e2eProofVault.reserveUsdc,
            deployedPmAmmUsdc: klpVault.e2eProofVault.deployedPmAmmUsdc,
            klpSupply: klpVault.e2eProofVault.klpSupply,
            navPerKlp: klpVault.e2eProofVault.navPerKlp,
            totalYieldAccruedUsdc: klpVault.e2eProofVault.totalYieldAccruedUsdc,
            totalDepositsCount: klpVault.e2eProofVault.totalDepositsCount,
            totalAllocationsCount: klpVault.e2eProofVault.totalAllocationsCount,
          }
        : null;
  const klpDisplayTotalRaw = toMicroUnits(
    displayVaultTelemetry?.totalAssetsUsdc ?? 0
  );
  const klpDisplayDeployedRaw = toMicroUnits(
    displayVaultTelemetry?.deployedPmAmmUsdc ?? 0
  );
  const klpCapStatus = computeKlpAllocationCap(
    klpDisplayTotalRaw,
    klpDisplayDeployedRaw,
    klpVault?.reserveTargetBps ?? 7500
  );
  const klpPreviewOut = useMemo(() => {
    const rawIn = toMicroUnits(klpInputAmount);
    if (rawIn <= BigInt(0)) return 0;
    if (klpActionTab === "deposit") {
      return fromMicroUnits(
        previewKlpDepositShares(rawIn, klpTotalAssetsRaw, klpSupplyRaw)
      );
    }
    return fromMicroUnits(
      previewKlpWithdrawAssets(rawIn, klpTotalAssetsRaw, klpSupplyRaw)
    );
  }, [klpActionTab, klpInputAmount, klpSupplyRaw, klpTotalAssetsRaw]);

  const klpWithdrawExceedsIdle =
    klpActionTab === "withdraw" &&
    Boolean(klpVault?.ok) &&
    klpPreviewOut > (klpVault?.reserveUsdc ?? 0) + 1e-6;

  const handleKlpVaultAction = async () => {
    if (!isRealWalletConnected || !address) {
      login();
      return;
    }
    if (network !== "devnet") {
      setNetwork("devnet");
      setKlpStatus({
        tone: "pending",
        message: "Switched wallet to Solana Devnet. Ready to sign.",
      });
      return;
    }
    if (!klpVault?.ok) {
      setKlpStatus({
        tone: "error",
        message: "kLP Devnet Anchor Vault telemetry is unavailable. Refresh to retry.",
      });
      return;
    }
    if (klpVault.paused) {
      setKlpStatus({
        tone: "error",
        message: "kLP Vault is currently paused on-chain.",
      });
      return;
    }
    if (klpInputAmount <= 0) {
      setKlpStatus({
        tone: "error",
        message:
          klpActionTab === "deposit"
            ? "Enter a positive mUSDC deposit amount."
            : "Enter a positive kLP share amount to burn.",
      });
      return;
    }
    if (
      klpActionTab === "deposit" &&
      onchainUsdcBalance !== null &&
      klpInputAmount > availableUsdc
    ) {
      setKlpStatus({
        tone: "error",
        message: `Insufficient Devnet mUSDC (${formatUsdPrecise(availableUsdc)} avail).`,
      });
      return;
    }
    if (
      klpActionTab === "withdraw" &&
      userKlpLoaded &&
      klpInputAmount > userKlpBalance + 1e-6
    ) {
      setKlpStatus({
        tone: "error",
        message: `Insufficient kLP balance (${userKlpBalance.toFixed(4)} kLP avail).`,
      });
      return;
    }
    if (klpWithdrawExceedsIdle) {
      setKlpStatus({
        tone: "error",
        message: `Exceeds idle vault reserve (${formatUsdPrecise(klpVault.reserveUsdc)} mUSDC available).`,
      });
      return;
    }

    setKlpSubmitting(true);
    setKlpStatus({
      tone: "pending",
      message:
        klpActionTab === "deposit"
          ? "Building kLP Anchor deposit transaction on Devnet…"
          : "Building kLP Anchor withdraw transaction on Devnet…",
    });

    try {
      const signature =
        klpActionTab === "deposit"
          ? await signAndSendTransaction(
              (
                await buildKlpDepositTransaction({
                  userPubkey: address,
                  amountUsdc: klpInputAmount,
                  programId: klpVault.programId,
                  collateralMint: klpVault.collateralMint,
                })
              ).transaction
            )
          : await signAndSendTransaction(
              (
                await buildKlpWithdrawTransaction({
                  userPubkey: address,
                  klpShares: klpInputAmount,
                  programId: klpVault.programId,
                  collateralMint: klpVault.collateralMint,
                })
              ).transaction
            );

      await Promise.all([refreshBalances(), refreshUserKlp(), loadKlpVault()]);

      setKlpStatus({
        tone: "success",
        message:
          klpActionTab === "deposit"
            ? `Deposited ${formatCtaAmount(klpInputAmount)} mUSDC → minted ~${klpPreviewOut.toFixed(2)} kLP`
            : `Burned ${klpInputAmount.toFixed(2)} kLP → withdrew ~${formatUsdPrecise(klpPreviewOut)} mUSDC`,
        txUrl: solscanTxUrl(signature, "devnet"),
      });
    } catch (err) {
      setKlpStatus({
        tone: "error",
        message: formatFriendlyLpError(err),
      });
    } finally {
      setKlpSubmitting(false);
    }
  };

  const handleToggleDepositRow = (pda: string) => {
    setActiveDepositPda((prev) => (prev === pda ? null : pda));
    setDepositAmountStr(network === "mainnet" ? "5" : "25");
  };

  const handleDirectLpDeposit = async (row: EarnDirectPoolRow) => {
    if (!isRealWalletConnected || !address) {
      login();
      return;
    }

    if (row.network !== network) {
      setNetwork(row.network);
      setPoolStatuses((prev) => ({
        ...prev,
        [row.marketPda]: {
          tone: "error",
          message: `Switched wallet to Solana ${row.network === "devnet" ? "Devnet" : "Mainnet"}. Click deposit again to sign.`,
        },
      }));
      return;
    }

    const amountUsdc = Math.max(
      0,
      safeNumber(Number.parseFloat(depositAmountStr), 0)
    );
    if (amountUsdc <= 0) {
      setPoolStatuses((prev) => ({
        ...prev,
        [row.marketPda]: {
          tone: "error",
          message: "Enter a positive USDC deposit amount.",
        },
      }));
      return;
    }
    if (onchainUsdcBalance !== null && amountUsdc > availableUsdc) {
      setPoolStatuses((prev) => ({
        ...prev,
        [row.marketPda]: {
          tone: "error",
          message: `Insufficient ${row.network === "devnet" ? "mUSDC" : "USDC"} balance (${formatUsdPrecise(availableUsdc)} avail).`,
        },
      }));
      return;
    }

    setSubmittingPda(row.marketPda);
    setPoolStatuses((prev) => ({
      ...prev,
      [row.marketPda]: {
        tone: "pending",
        message: "Building & confirming LP deposit on Solana…",
      },
    }));

    try {
      const tx = await buildDepositLiquidityTransaction({
        network: row.network,
        marketPda: row.marketPda,
        userPubkey: address,
        amountUsdc,
      });
      const signature = await signAndSendTransaction(tx);
      await refreshBalances();
      onRefreshMarkets?.();

      setPoolStatuses((prev) => ({
        ...prev,
        [row.marketPda]: {
          tone: "success",
          message: `Deposited ${formatCtaAmount(amountUsdc)} ${row.network === "devnet" ? "mUSDC" : "USDC"}`,
          txUrl: solscanTxUrl(signature, row.network),
        },
      }));
    } catch (err) {
      setPoolStatuses((prev) => ({
        ...prev,
        [row.marketPda]: {
          tone: "error",
          message: formatFriendlyLpError(err),
        },
      }));
    } finally {
      setSubmittingPda(null);
    }
  };

  const formattedTvl =
    metrics.totalOnchainVaultTvlUsdc > 0 &&
    metrics.totalOnchainVaultTvlUsdc < 1_000
      ? formatUsdPrecise(metrics.totalOnchainVaultTvlUsdc)
      : formatCompactUsd(metrics.totalOnchainVaultTvlUsdc);

  const totalInitialLUsdc = useMemo(
    () =>
      metrics.pools.reduce((sum, row) => sum + Math.max(0, row.initialLUsdc), 0),
    [metrics.pools]
  );

  const aggregateDecayFrac =
    totalInitialLUsdc > 0
      ? Math.min(1, Math.max(0, metrics.totalActiveLUsdc / totalInitialLUsdc))
      : 0;

  const tvlDialLevel =
    totalInitialLUsdc > 0
      ? aggregateDecayFrac
      : metrics.totalOnchainVaultTvlUsdc > 0
        ? 0.5
        : 0.12;
  const primaryApyDialLevel =
    metrics.primaryBaseApyPct !== null
      ? Math.min(1, Math.max(0.08, metrics.primaryBaseApyPct / 15))
      : 0.1;
  const activePoolDialLevel = Math.min(
    1,
    Math.max(0.08, metrics.activePoolCount / 12)
  );

  const canonicalNavPerKlp =
    klpVault?.ok && klpVault.klpSupply > 0 ? klpVault.navPerKlp : 1;

  return (
    <div className="space-y-5">
      {/* Compact Desk Header + Connected 3-Mode Workspace Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold text-[var(--ink-primary)] leading-tight text-balance">
            Earn &amp; Liquidity
          </h1>
          <p className="text-sm text-[var(--ink-secondary)] mt-1 max-w-2xl">
            Mint <span translate="no">kLP</span> shares on the live Devnet
            Anchor vault, supply direct <span translate="no">$PREDICT</span>{" "}
            pool liquidity, or trade zero-liquidation range corridors.
          </p>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 flex-nowrap">
          <div
            role="tablist"
            aria-label="Earn workspace mode"
            className="inline-flex items-center p-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] gap-0.5 sm:gap-1 min-w-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeDeskTab === "klp"}
              onClick={() => setActiveDeskTab("klp")}
              className={`h-8 px-2.5 sm:px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                activeDeskTab === "klp"
                  ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]"
                  : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] border border-transparent"
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full ${
                  activeDeskTab === "klp"
                    ? "bg-[#4ade80]"
                    : "bg-[var(--ink-muted)]/50"
                }`}
              />
              <span translate="no">kLP Vault</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeDeskTab === "direct"}
              onClick={() => setActiveDeskTab("direct")}
              className={`h-8 px-2.5 sm:px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                activeDeskTab === "direct"
                  ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]"
                  : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] border border-transparent"
              }`}
            >
              <span>Direct LP</span>
              <span className="font-mono-num text-[var(--ink-muted)]">
                {metrics.pools.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeDeskTab === "range"}
              onClick={() => setActiveDeskTab("range")}
              className={`h-8 px-2.5 sm:px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                activeDeskTab === "range"
                  ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]"
                  : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] border border-transparent"
              }`}
            >
              <span className="sm:hidden">Range</span>
              <span className="hidden sm:inline">Range Corridors</span>
              <span className="font-mono-num text-[var(--ink-muted)]">
                {rangePairCount}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeDeskTab === "risk"}
              onClick={() => setActiveDeskTab("risk")}
              className={`h-8 px-2 sm:px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                activeDeskTab === "risk"
                  ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]"
                  : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] border border-transparent"
              }`}
            >
              <ShieldCheck
                className="w-3.5 h-3.5 text-[var(--accent-primary)] hidden sm:inline shrink-0"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span className="sm:hidden">Risk</span>
              <span className="hidden sm:inline">Long-Tail Risk</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              void loadYields();
              void loadKlpVault();
              void refreshUserKlp();
              onRefreshMarkets?.();
            }}
            disabled={loadingYields || loadingKlpVault}
            aria-label="Refresh live rates and vault telemetry"
            title="Refresh live rates and vault telemetry"
            className="btn-crisp h-10 w-10 shrink-0 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
          >
            <RefreshCw
              className={`w-4 h-4 ${loadingYields || loadingKlpVault ? "motion-safe:animate-spin" : ""}`}
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* 4-Channel OP-1 OLED Encoder KPI Strip */}
      <section
        aria-label="Earn vault summary"
        className="rounded-xl border border-[var(--op1-border)] bg-[var(--op1-border)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden"
      >
        {/* Encoder 1 (Cobalt): Live On-chain Vault TVL */}
        <div className="bg-[var(--op1-screen)] px-5 py-3.5 min-w-0 flex flex-col justify-between gap-2">
          <Op1RotaryDial
            index={1}
            tone="cobalt"
            compact
            value01={tvlDialLevel}
            displayValue={formattedTvl}
            label={`${network === "devnet" ? "Devnet" : "Mainnet"} Pool TVL`}
            sublabel={`Active depth L(t) ${formatCompactUsd(metrics.totalActiveLUsdc)}`}
          />
          <Op1LedMeter
            orientation="horizontal"
            segments={14}
            level={tvlDialLevel}
            tone="cobalt"
            ariaLabel={`Active depth ratio ${Math.round(aggregateDecayFrac * 100)}%`}
          />
        </div>

        {/* Encoder 2 (Emerald): Jupiter Lend jlUSDC Base Yield */}
        <div className="bg-[var(--op1-screen)] px-5 py-3.5 min-w-0 flex flex-col justify-between gap-2">
          <Op1RotaryDial
            index={2}
            tone="emerald"
            compact
            value01={primaryApyDialLevel}
            displayValue={
              loadingYields && !yieldsPayload
                ? "…"
                : formatApy(metrics.primaryBaseApyPct)
            }
            label="Jupiter Lend jlUSDC Yield"
            sublabel={
              metrics.primaryAdapter.live
                ? `DeFiLlama live · Kamino ${formatApy(metrics.secondaryBaseApyPct)}`
                : loadingYields
                  ? "Fetching DeFiLlama Solana rates…"
                  : "Upstream rate unavailable"
            }
          />
          <Op1LedMeter
            orientation="horizontal"
            segments={14}
            level={metrics.primaryAdapter.live ? primaryApyDialLevel : 0}
            tone="emerald"
            labelBottom={metrics.primaryAdapter.live ? "Live" : "Offline"}
            ariaLabel={`Jupiter Lend jlUSDC yield ${formatApy(metrics.primaryBaseApyPct)}`}
          />
        </div>

        {/* Encoder 3 (Chalk White): Yield Adapter Stack */}
        <div className="bg-[var(--op1-screen)] px-5 py-3.5 min-w-0 flex flex-col justify-between gap-2">
          <div className="flex flex-col gap-1 min-w-0">
            <div className="flex items-center justify-between gap-2 h-8">
              <span className="truncate text-xs font-medium text-[var(--ink-secondary)]">
                Yield Adapter Stack
              </span>
              <Op1BoxTag tone="chalk">70 / 30</Op1BoxTag>
            </div>
            <div className="op1-numeral font-light text-2xl sm:text-3xl text-[#f4f7fa] truncate">
              <span translate="no">jlUSDC</span> + <span translate="no">kUSDC</span>
            </div>
            <span className="font-mono-num truncate text-xs text-[var(--ink-muted)]">
              {metrics.blendedBaseApyPct !== null
                ? `70/30 blended ${formatApy(metrics.blendedBaseApyPct)} APY`
                : "70% Jupiter Lend · 30% Kamino"}
            </span>
          </div>
          <Op1LedMeter
            orientation="horizontal"
            segments={14}
            level={0.7}
            tone="chalk"
            labelBottom="70/30"
            ariaLabel="70% Jupiter Lend jlUSDC and 30% Kamino kUSDC adapter split"
          />
        </div>

        {/* Encoder 4 (Coral): Active $PREDICT Pools */}
        <div className="bg-[var(--op1-screen)] px-5 py-3.5 min-w-0 flex flex-col justify-between gap-2">
          <Op1RotaryDial
            index={4}
            tone="coral"
            compact
            value01={activePoolDialLevel}
            displayValue={String(metrics.activePoolCount).padStart(2, "0")}
            label="Active $PREDICT Pools"
            sublabel={`Avg fee ${(metrics.avgSwapFeeBps / 100).toFixed(2)}% · ${metrics.volatilityCalibration.riskTier} vol tier`}
          />
          <Op1LedMeter
            orientation="horizontal"
            segments={14}
            level={activePoolDialLevel}
            tone="spectrum"
            ariaLabel={`${metrics.activePoolCount} active $PREDICT pools`}
          />
        </div>
      </section>

      {/* WORKSPACE TAB 1: kLP Anchor Vault + Instrument Deck */}
      {activeDeskTab === "klp" && (
        <section
          aria-label="kLP Anchor Vault"
          className="yield-card rounded-xl overflow-hidden divide-y divide-[var(--yield-border)]"
        >
          {/* Tier 1: Vault Header + Core Telemetry + Live Execution Panel */}
          <div className="p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span
                  aria-hidden="true"
                  className="w-9 h-9 rounded-lg bg-[var(--yield-badge)] border border-[var(--yield-border)] inline-flex items-center justify-center shrink-0 text-[var(--yield-text)]"
                >
                  <Layers className="w-4 h-4" strokeWidth={1.75} />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="font-display text-base font-semibold text-[var(--ink-primary)]">
                      <span translate="no">kLP</span> Anchor Vault
                    </h2>
                    <span className="font-mono-num text-xs text-[var(--ink-muted)]">
                      {network === "devnet"
                        ? "Solana Devnet · Active"
                        : "Devnet live · Mainnet pending audit"}
                    </span>
                  </div>
                  <p className="text-[13px] text-[var(--ink-secondary)] mt-0.5">
                    SPL-tokenized Solana Anchor share vault enforcing an on-chain{" "}
                    {Math.round((klpVault?.reserveTargetBps ?? 7500) / 100)}%/
                    {Math.round(
                      (10_000 - (klpVault?.reserveTargetBps ?? 7500)) / 100
                    )}
                    % reserve cap with live CPI allocation into{" "}
                    <span translate="no">$PREDICT</span> pm-AMM pools.
                  </p>
                </div>
              </div>

              {network === "devnet" && isRealWalletConnected && klpVault?.ok && (
                <div className="font-mono-num text-xs text-[var(--ink-secondary)] bg-[var(--op1-screen)] border border-[var(--op1-border)] rounded-lg px-3 py-1.5 whitespace-nowrap">
                  Your <span translate="no">kLP</span>:{" "}
                  <span className="text-[#4ade80] font-medium">
                    {userKlpBalance.toFixed(4)} kLP
                  </span>{" "}
                  ({formatUsdPrecise(userKlpBalance * canonicalNavPerKlp)})
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              {/* Left 7 cols: Real On-Chain Vault Telemetry & Single-Line Solscan Receipts */}
              <div className="lg:col-span-7 flex flex-col justify-between gap-4 min-w-0">
                <div className="rounded-lg border border-[var(--op1-border)] bg-[var(--op1-border)] grid grid-cols-2 sm:grid-cols-4 gap-px overflow-hidden">
                  <div className="bg-[var(--op1-screen)] p-3.5 min-w-0">
                    <div className="text-xs text-[var(--ink-muted)] truncate">
                      {displayVaultTelemetry?.isE2eProof
                        ? "Devnet CPI Proof"
                        : "Total Vault Assets"}
                    </div>
                    <div className="op1-numeral font-light text-xl text-[#f4f7fa] mt-1 truncate">
                      {displayVaultTelemetry
                        ? formatUsdPrecise(displayVaultTelemetry.totalAssetsUsdc)
                        : loadingKlpVault
                          ? "…"
                          : "—"}
                    </div>
                    <div className="font-mono-num text-xs text-[var(--ink-muted)] mt-1 truncate">
                      {displayVaultTelemetry?.isE2eProof
                        ? "E2E proof vault"
                        : "Devnet mUSDC"}
                    </div>
                  </div>

                  <div className="bg-[var(--op1-screen)] p-3.5 min-w-0">
                    <div className="text-xs text-[var(--ink-muted)] truncate">
                      {displayVaultTelemetry?.isE2eProof
                        ? "Proof NAV / kLP"
                        : "NAV / kLP"}
                    </div>
                    <div className="op1-numeral font-light text-xl text-[#4ade80] mt-1 truncate">
                      {displayVaultTelemetry
                        ? displayVaultTelemetry.navPerKlp.toFixed(4)
                        : "—"}
                    </div>
                    <div className="font-mono-num text-xs text-[var(--ink-muted)] mt-1 truncate">
                      {displayVaultTelemetry &&
                      displayVaultTelemetry.totalYieldAccruedUsdc > 0
                        ? `+${formatUsdPrecise(displayVaultTelemetry.totalYieldAccruedUsdc)} harvested`
                        : "Checked floor NAV"}
                    </div>
                  </div>

                  <div className="bg-[var(--op1-screen)] p-3.5 min-w-0">
                    <div className="text-xs text-[var(--ink-muted)] truncate">
                      Idle Reserve
                    </div>
                    <div className="op1-numeral font-light text-xl text-[#4ade80] mt-1 truncate">
                      {displayVaultTelemetry
                        ? formatUsdPrecise(displayVaultTelemetry.reserveUsdc)
                        : "—"}
                    </div>
                    <div className="font-mono-num text-xs text-[var(--ink-muted)] mt-1 truncate">
                      {displayVaultTelemetry
                        ? `${(klpCapStatus.idleShareBps / 100).toFixed(1)}% liquid`
                        : "≥ 75% floor"}
                    </div>
                  </div>

                  <div className="bg-[var(--op1-screen)] p-3.5 min-w-0">
                    <div className="text-xs text-[var(--ink-muted)] truncate">
                      $PREDICT CPI
                    </div>
                    <div className="op1-numeral font-light text-xl text-[#60a5fa] mt-1 truncate">
                      {displayVaultTelemetry
                        ? formatUsdPrecise(
                            displayVaultTelemetry.deployedPmAmmUsdc
                          )
                        : "—"}
                    </div>
                    <div className="font-mono-num text-xs text-[var(--ink-muted)] mt-1 truncate">
                      {displayVaultTelemetry
                        ? `${(klpCapStatus.deployedShareBps / 100).toFixed(1)}% / ${(klpCapStatus.capBps / 100).toFixed(0)}% cap`
                        : "≤ 25% cap"}
                    </div>
                  </div>
                </div>

                {/* On-Chain 75%/25% Risk Cap Meter + Single-Line Solscan Verification Bar */}
                <div className="op1-screen rounded-lg p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num">
                    <span className="text-[var(--ink-secondary)]">
                      {displayVaultTelemetry?.isE2eProof
                        ? "Verified E2E CPI Vault · 75%/25% Cap"
                        : "On-Chain Reserve vs. $PREDICT CPI Cap"}
                    </span>
                    <span className="text-[#f4f7fa]">
                      {displayVaultTelemetry
                        ? `${displayVaultTelemetry.klpSupply.toFixed(2)} kLP · ${displayVaultTelemetry.totalDepositsCount} deposit · ${displayVaultTelemetry.totalAllocationsCount} CPI alloc`
                        : klpVault?.error ?? "Reading Solana Devnet RPC…"}
                    </span>
                  </div>

                  <Op1LedMeter
                    orientation="horizontal"
                    segments={24}
                    level={
                      displayVaultTelemetry &&
                      displayVaultTelemetry.totalAssetsUsdc > 0
                        ? klpCapStatus.idleShareBps / 10_000
                        : 0.75
                    }
                    tone="emerald"
                    labelTop={
                      displayVaultTelemetry
                        ? `${(klpCapStatus.idleShareBps / 100).toFixed(1)}%`
                        : "75%"
                    }
                    labelBottom={
                      displayVaultTelemetry
                        ? `${(klpCapStatus.deployedShareBps / 100).toFixed(1)}%`
                        : "25%"
                    }
                    ariaLabel="On-chain kLP vault idle reserve versus pm-AMM CPI deployed ratio"
                  />

                  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 pt-1 border-t border-[var(--op1-border)] text-xs font-mono-num text-[var(--ink-muted)]">
                    {klpVault && (
                      <>
                        <a
                          href={solscanAccountUrl(klpVault.programId, "devnet")}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--accent-primary)] transition-colors duration-150 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                        >
                          <span>
                            Program {shortenAddress(klpVault.programId, 4)}
                          </span>
                          <ExternalLink
                            className="w-3 h-3"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        </a>
                        <a
                          href={solscanAccountUrl(
                            klpVault.vaultStatePda,
                            "devnet"
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--accent-primary)] transition-colors duration-150 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                        >
                          <span>
                            mUSDC Vault{" "}
                            {shortenAddress(klpVault.vaultStatePda, 4)}
                          </span>
                          <ExternalLink
                            className="w-3 h-3"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        </a>
                        {klpVault.proofTxs.allocateToPmAmm && (
                          <a
                            href={solscanTxUrl(
                              klpVault.proofTxs.allocateToPmAmm,
                              "devnet"
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#4ade80] hover:opacity-80 transition-opacity duration-150 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                          >
                            <span>CPI Tx</span>
                            <ExternalLink
                              className="w-3 h-3"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                          </a>
                        )}
                        {klpVault.proofTxs.recordYieldHarvest && (
                          <a
                            href={solscanTxUrl(
                              klpVault.proofTxs.recordYieldHarvest,
                              "devnet"
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--accent-primary)] transition-colors duration-150 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                          >
                            <span>Yield Tx</span>
                            <ExternalLink
                              className="w-3 h-3"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                          </a>
                        )}
                        {klpVault.proofTxs.withdraw && (
                          <a
                            href={solscanTxUrl(
                              klpVault.proofTxs.withdraw,
                              "devnet"
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--accent-primary)] transition-colors duration-150 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                          >
                            <span>Withdraw Tx</span>
                            <ExternalLink
                              className="w-3 h-3"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                          </a>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Right 5 cols: Live Deposit / Withdraw Ticket (Devnet) OR Mainnet Action Switch */}
              <div className="lg:col-span-5 rounded-xl bg-[var(--bg-void)] border border-[var(--border-hairline)] p-4 flex flex-col justify-between gap-4 min-w-0">
                {network === "mainnet" ? (
                  <>
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-[var(--ink-primary)]">
                          Mint &amp; Redeem <span translate="no">kLP</span>
                        </span>
                        <span className="font-mono-num text-xs text-[#60a5fa]">
                          Devnet Live
                        </span>
                      </div>
                      <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                        The <span translate="no">kLP</span> Anchor Vault is live
                        on Solana Devnet while Mainnet undergoes security audit.
                        Switch to Devnet to deposit free{" "}
                        <span translate="no" className="font-mono-num">
                          mUSDC
                        </span>
                        , mint <span translate="no">kLP</span> shares, and test
                        redemptions on-chain.
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveDeskTab("direct")}
                        className="w-full rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] px-3 py-2 text-xs font-mono-num text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] flex items-center justify-between gap-2 transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                      >
                        <span>
                          Supply Mainnet <span translate="no">$PREDICT</span> LP
                          now ({metrics.pools.length} pools)
                        </span>
                        <span className="text-[var(--yes-text)] font-medium shrink-0">
                          Open Direct LP →
                        </span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setNetwork("devnet")}
                      className="btn-crisp h-10 w-full px-4 rounded-lg bg-[var(--yes)] hover:bg-[var(--yes-hover)] text-[#090b0f] text-sm font-semibold inline-flex items-center justify-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                    >
                      <span>Switch to Devnet to mint kLP</span>
                      <ArrowUpRight
                        className="w-4 h-4"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    </button>
                  </>
                ) : (
                  <>
                    <div className="space-y-3">
                      {/* Deposit / Withdraw Tab Switcher */}
                      <div
                        role="tablist"
                        aria-label="kLP Vault action"
                        className="grid grid-cols-2 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] gap-1"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={klpActionTab === "deposit"}
                          onClick={() => {
                            setKlpActionTab("deposit");
                            setKlpAmountStr("25");
                            setKlpStatus(null);
                          }}
                          className={`h-8 rounded-md text-xs font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                            klpActionTab === "deposit"
                              ? "bg-[var(--yield-badge)] text-[var(--yield-text)] border border-[var(--yield-border)]"
                              : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                          }`}
                        >
                          Deposit mUSDC
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={klpActionTab === "withdraw"}
                          onClick={() => {
                            setKlpActionTab("withdraw");
                            setKlpAmountStr(
                              userKlpBalance > 0
                                ? userKlpBalance.toFixed(2)
                                : "10"
                            );
                            setKlpStatus(null);
                          }}
                          className={`h-8 rounded-md text-xs font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                            klpActionTab === "withdraw"
                              ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]"
                              : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                          }`}
                        >
                          Withdraw kLP
                        </button>
                      </div>

                      {/* Balance + Input */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <label
                            htmlFor="klp-vault-amount"
                            className="text-[var(--ink-secondary)]"
                          >
                            {klpActionTab === "deposit"
                              ? "Deposit amount (Devnet mUSDC)"
                              : "Burn shares (kLP)"}
                          </label>
                          {isRealWalletConnected && (
                            <span className="font-mono-num text-[var(--ink-muted)]">
                              Avail{" "}
                              {klpActionTab === "deposit"
                                ? onchainUsdcBalance === null
                                  ? "…"
                                  : `${formatUsdPrecise(availableUsdc)} mUSDC`
                                : `${userKlpBalance.toFixed(4)} kLP`}
                            </span>
                          )}
                        </div>

                        <div className="relative">
                          <input
                            id="klp-vault-amount"
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step={5}
                            value={klpAmountStr}
                            onChange={(e) => {
                              setKlpAmountStr(e.target.value);
                              setKlpStatus(null);
                            }}
                            className="w-full h-10 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus:border-[var(--yield-text)] focus:outline-none pl-3 pr-16 font-mono-num text-sm font-medium text-[var(--ink-primary)] transition-colors duration-150"
                          />
                          <span
                            translate="no"
                            className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono-num text-xs text-[var(--ink-muted)]"
                          >
                            {klpActionTab === "deposit" ? "mUSDC" : "kLP"}
                          </span>
                        </div>

                        <div className="grid grid-cols-4 gap-1">
                          {klpActionTab === "deposit"
                            ? KLP_DEPOSIT_PRESETS.map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => {
                                    setKlpAmountStr(String(preset));
                                    setKlpStatus(null);
                                  }}
                                  className={`h-7 rounded-md font-mono-num text-xs font-medium border transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                                    klpAmountStr === String(preset)
                                      ? "bg-[var(--yield-badge)] border-[var(--yield-border)] text-[var(--yield-text)]"
                                      : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                                  }`}
                                >
                                  ${preset}
                                </button>
                              ))
                            : KLP_WITHDRAW_PCTS.map((pct) => (
                                <button
                                  key={pct}
                                  type="button"
                                  onClick={() => {
                                    const next = (userKlpBalance * pct) / 100;
                                    setKlpAmountStr(
                                      next > 0 ? next.toFixed(4) : "0"
                                    );
                                    setKlpStatus(null);
                                  }}
                                  className="h-7 rounded-md font-mono-num text-xs font-medium border bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                                >
                                  {pct === 100 ? "Max" : `${pct}%`}
                                </button>
                              ))}
                        </div>
                      </div>

                      {/* ERC-4626 Preview Output (explicitly referencing canonical mUSDC rate) */}
                      <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-3 py-2 text-xs font-mono-num space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--ink-muted)]">
                            {klpActionTab === "deposit"
                              ? "Est. kLP minted"
                              : "Est. mUSDC out"}
                          </span>
                          <span
                            className={
                              klpWithdrawExceedsIdle
                                ? "text-[var(--no-text)] font-medium"
                                : "text-[var(--ink-primary)] font-medium"
                            }
                          >
                            {klpActionTab === "deposit"
                              ? `${klpPreviewOut.toFixed(4)} kLP`
                              : `${formatUsdPrecise(klpPreviewOut)} mUSDC`}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[var(--ink-muted)]">
                          <span>Canonical mUSDC vault rate</span>
                          <span>
                            {canonicalNavPerKlp.toFixed(4)} NAV
                            {klpVault?.ok && klpVault.klpSupply === 0
                              ? " (1:1 init)"
                              : ""}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      {isRealWalletConnected ? (
                        <button
                          type="button"
                          disabled={
                            klpSubmitting ||
                            klpInputAmount <= 0 ||
                            !klpVault?.ok ||
                            klpVault.paused ||
                            klpWithdrawExceedsIdle
                          }
                          onClick={() => void handleKlpVaultAction()}
                          className="btn-crisp h-10 w-full px-4 rounded-lg bg-[var(--yes)] hover:bg-[var(--yes-hover)] text-[#090b0f] text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                        >
                          {klpSubmitting ? (
                            <>
                              <Loader2
                                className="w-4 h-4 motion-safe:animate-spin"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                              <span>Confirming on Devnet…</span>
                            </>
                          ) : !klpVault?.ok ? (
                            <span>Vault syncing…</span>
                          ) : klpActionTab === "deposit" ? (
                            <>
                              <ShieldCheck
                                className="w-4 h-4"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                              <span>
                                Deposit {formatCtaAmount(klpInputAmount)} mUSDC
                                → Mint kLP
                              </span>
                            </>
                          ) : (
                            <>
                              <ShieldCheck
                                className="w-4 h-4"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                              <span>
                                Burn {klpInputAmount.toFixed(2)} kLP → Withdraw
                                mUSDC
                              </span>
                            </>
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={login}
                          className="btn-crisp h-10 w-full px-4 rounded-lg bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-ink)] text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                        >
                          Connect wallet to mint kLP
                        </button>
                      )}

                      {klpStatus && (
                        <div
                          role="status"
                          className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs font-mono-num ${
                            klpStatus.tone === "success"
                              ? "bg-[var(--yes-muted)] border-[var(--yes-border)] text-[var(--yes-text)]"
                              : klpStatus.tone === "error"
                                ? "bg-[var(--no-muted)] border-[var(--no-border)] text-[var(--no-text)]"
                                : "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                            {klpStatus.tone === "pending" ? (
                              <Loader2
                                className="w-3.5 h-3.5 motion-safe:animate-spin shrink-0 text-[var(--accent-primary)]"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                            ) : klpStatus.tone === "error" ? (
                              <AlertCircle
                                className="w-3.5 h-3.5 shrink-0"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                            ) : (
                              <CheckCircle2
                                className="w-3.5 h-3.5 shrink-0"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                            )}
                            <span className="truncate">
                              {klpStatus.message}
                            </span>
                          </span>
                          {klpStatus.txUrl && (
                            <a
                              href={klpStatus.txUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 shrink-0 font-sans font-medium underline underline-offset-2 hover:opacity-80"
                            >
                              <span>Solscan</span>
                              <ExternalLink
                                className="w-3 h-3"
                                strokeWidth={1.5}
                                aria-hidden="true"
                              />
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Tier 2: Focused Sub-Deck (Live Telemetry vs Interactive Yield Modeler) */}
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="kLP Vault detail view"
                className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] gap-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={klpDetailTab === "telemetry"}
                  onClick={() => setKlpDetailTab("telemetry")}
                  className={`h-7 px-3 rounded-md text-xs font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                    klpDetailTab === "telemetry"
                      ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)]"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  Live Telemetry &amp; Adapters
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={klpDetailTab === "modeler"}
                  onClick={() => setKlpDetailTab("modeler")}
                  className={`h-7 px-3 rounded-md text-xs font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                    klpDetailTab === "modeler"
                      ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)]"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  Yield &amp; Split Modeler
                </button>
              </div>

              <span className="font-mono-num text-xs text-[var(--ink-muted)]">
                {klpDetailTab === "telemetry"
                  ? "Live DeFiLlama rates · Gaussian L(t) decay"
                  : "Hypothetical inputs only · No simulated balance"}
              </span>
            </div>

            {klpDetailTab === "telemetry" ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  <Op1WaterfallSurface
                    initialL={totalInitialLUsdc}
                    activeL={metrics.totalActiveLUsdc}
                    decayFrac={aggregateDecayFrac}
                    feeBps={metrics.avgSwapFeeBps}
                    poolCount={metrics.activePoolCount}
                  />
                  <Op1YieldSchematic
                    idlePct={klpSim.idleAllocationPct}
                    activePct={klpSim.activeAmmAllocationPct}
                    primaryApyPct={metrics.primaryBaseApyPct}
                    secondaryApyPct={metrics.secondaryBaseApyPct}
                  />
                </div>

                {/* Live DeFiLlama Solana Yield Adapter Stack (Compact 2-Col Strip) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {metrics.adapters.map((adapter) => (
                    <div
                      key={adapter.id}
                      className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            translate="no"
                            className="font-mono-num text-xs font-semibold px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--ink-primary)] shrink-0"
                          >
                            {adapter.tokenSymbol}
                          </span>
                          <span className="text-sm font-medium text-[var(--ink-primary)] truncate">
                            {adapter.protocol}
                          </span>
                          <span className="text-xs text-[var(--ink-muted)] shrink-0">
                            {adapter.allocationWeightPct}%
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 font-mono-num text-xs text-[var(--ink-muted)]">
                          <span>
                            TVL{" "}
                            {adapter.tvlUsd !== null
                              ? formatCompactUsd(adapter.tvlUsd)
                              : "—"}
                          </span>
                          {adapter.apyMean30dPct !== null && (
                            <span>
                              · 30d {adapter.apyMean30dPct.toFixed(2)}%
                            </span>
                          )}
                          {adapter.sourceUrl && (
                            <a
                              href={adapter.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--accent-primary)] transition-colors duration-150"
                            >
                              <span>Verify</span>
                              <ExternalLink
                                className="w-3 h-3"
                                strokeWidth={1.5}
                                aria-hidden="true"
                              />
                            </a>
                          )}
                        </div>
                      </div>

                      <span
                        className={`font-mono-num text-base font-semibold whitespace-nowrap ${
                          adapter.live
                            ? "text-[var(--yield-text)]"
                            : "text-[var(--ink-muted)]"
                        }`}
                      >
                        {formatApy(adapter.apyPct)}
                      </span>
                    </div>
                  ))}
                </div>

                {yieldFetchError && !metrics.yieldDataLive && (
                  <div className="rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] px-3 py-2 text-xs text-[var(--ink-muted)]">
                    Live rate feed offline ({yieldFetchError}). Displaying —
                    rather than fabricated APYs.
                  </div>
                )}

                {/* Compact LVR Risk Disclosure */}
                <div className="rounded-lg bg-[var(--yield-caution-bg)] border border-[var(--yield-caution-border)] px-3.5 py-2.5 flex items-start gap-2.5">
                  <AlertTriangle
                    className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--yield-caution-text)]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                    <span className="font-medium text-[var(--yield-caution-text)]">
                      LVR &amp; Yield Risk:
                    </span>{" "}
                    {metrics.lvrDisclaimer}
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left 7 cols: Interactive Inputs + Reserve/Sleeve Slider */}
                <div className="lg:col-span-7 space-y-4 min-w-0">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label
                        htmlFor="klp-sim-deposit"
                        className="block text-[13px] text-[var(--ink-secondary)]"
                      >
                        Hypothetical Vault Allocation (USDC)
                      </label>
                      <div className="relative">
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono-num text-sm text-[var(--ink-muted)]"
                        >
                          $
                        </span>
                        <input
                          id="klp-sim-deposit"
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step={500}
                          value={calcDepositStr}
                          onChange={(e) => setCalcDepositStr(e.target.value)}
                          className="w-full h-10 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--yield-text)] focus:outline-none pl-7 pr-14 font-mono-num text-sm font-medium text-[var(--ink-primary)] transition-colors duration-150"
                        />
                        <span
                          translate="no"
                          className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono-num text-xs text-[var(--ink-muted)]"
                        >
                          USDC
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {CALC_DEPOSIT_PRESETS.map((preset) => {
                          const active = calcDepositUsdc === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setCalcDepositStr(String(preset))}
                              className={`h-7 rounded-md font-mono-num text-xs font-medium border transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                                active
                                  ? "bg-[var(--yield-badge)] border-[var(--yield-border)] text-[var(--yield-text)]"
                                  : "bg-[var(--bg-void)] border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
                              }`}
                            >
                              {formatCompactUsd(preset)}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[var(--ink-secondary)]">
                          Active Pool Turnover
                        </span>
                        <span className="font-mono-num text-xs text-[var(--ink-muted)]">
                          {(metrics.avgSwapFeeBps / 100).toFixed(2)}% fee
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {TURNOVER_OPTIONS.map((opt) => {
                          const active = turnoverMultiple === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setTurnoverMultiple(opt.value)}
                              className={`h-10 rounded-lg font-mono-num text-xs font-medium border transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                                active
                                  ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                                  : "bg-[var(--bg-void)] border-[var(--border-hairline)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                      <div className="text-xs text-[var(--ink-muted)]">
                        Gross swap fees before LVR &amp; adverse selection.
                      </div>
                    </div>
                  </div>

                  <div className="op1-screen rounded-lg p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2 text-[13px]">
                      <label
                        htmlFor="klp-idle-slider"
                        className="text-[var(--ink-secondary)]"
                      >
                        Idle Lending Reserve vs. Active{" "}
                        <span translate="no">pm-AMM</span> Sleeve
                      </label>
                      <span className="font-mono-num text-[#f4f7fa] font-medium">
                        {klpSim.idleAllocationPct.toFixed(0)}% Idle ·{" "}
                        {klpSim.activeAmmAllocationPct.toFixed(0)}% Active AMM
                      </span>
                    </div>

                    <input
                      id="klp-idle-slider"
                      type="range"
                      min={50}
                      max={90}
                      step={5}
                      value={idleAllocPct}
                      onChange={(e) => setIdleAllocPct(Number(e.target.value))}
                      className="w-full accent-[#22c55e] cursor-pointer"
                    />

                    <Op1LedMeter
                      orientation="horizontal"
                      segments={24}
                      level={klpSim.idleAllocationPct / 100}
                      tone="emerald"
                      labelTop={`${klpSim.idleAllocationPct.toFixed(0)}%`}
                      labelBottom={`${klpSim.activeAmmAllocationPct.toFixed(0)}%`}
                      ariaLabel={`Reserve split: ${klpSim.idleAllocationPct.toFixed(0)}% idle yield adapters and ${klpSim.activeAmmAllocationPct.toFixed(0)}% active pm-AMM depth`}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono-num text-xs">
                      <span className="inline-flex items-center gap-1.5 text-[#4ade80]">
                        <span
                          aria-hidden="true"
                          className="w-2 h-2 rounded-full bg-[#4ade80]"
                        />
                        <span>
                          Idle Yield Adapters:{" "}
                          {formatUsdPrecise(klpSim.idleCapitalUsdc)}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-[#60a5fa]">
                        <span
                          aria-hidden="true"
                          className="w-2 h-2 rounded-full bg-[#60a5fa]"
                        />
                        <span>
                          Active pm-AMM Depth:{" "}
                          {formatUsdPrecise(klpSim.activeAmmCapitalUsdc)}
                        </span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right 5 cols: Projected Output Metrics + LVR Disclosure */}
                <div className="lg:col-span-5 flex flex-col justify-between gap-4 min-w-0">
                  <div className="rounded-lg border border-[var(--op1-border)] bg-[var(--op1-border)] grid grid-cols-1 gap-px overflow-hidden">
                    <div className="bg-[var(--op1-screen)] px-4 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--ink-muted)]">
                          Idle Base Yield (Live API)
                        </div>
                        <div className="font-mono-num text-xs text-[var(--ink-secondary)] mt-0.5">
                          {klpSim.projectedBaseYieldUsdcPerYear !== null
                            ? `${formatUsdPrecise(klpSim.projectedBaseYieldUsdcPerYear)} / yr`
                            : "Live rate unavailable"}
                        </div>
                      </div>
                      <div className="op1-numeral font-light text-2xl text-[#4ade80]">
                        {klpSim.effectiveBaseApyOnTotalPct !== null
                          ? `${klpSim.effectiveBaseApyOnTotalPct.toFixed(2)}%`
                          : "—"}
                      </div>
                    </div>

                    <div className="bg-[var(--op1-screen)] px-4 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--ink-muted)]">
                          Gross pm-AMM Fees (Illustrative)
                        </div>
                        <div className="font-mono-num text-xs text-[var(--ink-secondary)] mt-0.5">
                          {formatUsdPrecise(
                            klpSim.illustrativeGrossFeeUsdcPerYear
                          )}{" "}
                          / yr before LVR
                        </div>
                      </div>
                      <div className="op1-numeral font-light text-2xl text-[#f4f7fa]">
                        {klpSim.illustrativeGrossFeeApyOnTotalPct.toFixed(2)}%
                      </div>
                    </div>

                    <div className="bg-[var(--op1-screen)] px-4 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--ink-muted)]">
                          Vol-Calibrated Target
                        </div>
                        <div className="font-mono-num text-xs text-[var(--ink-secondary)] mt-0.5">
                          σ {metrics.volatilityCalibration.referenceVolPct.toFixed(0)}
                          % · L₀{" "}
                          {formatCompactUsd(
                            metrics.volatilityCalibration.recommendedL0
                          )}
                        </div>
                      </div>
                      <div className="op1-numeral font-light text-2xl text-[#60a5fa]">
                        {(
                          metrics.volatilityCalibration.recommendedFeeBps / 100
                        ).toFixed(2)}
                        %
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg bg-[var(--yield-caution-bg)] border border-[var(--yield-caution-border)] p-3.5 space-y-1">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--yield-caution-text)]">
                      <AlertTriangle
                        className="w-3.5 h-3.5 shrink-0"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <span>LVR &amp; Yield Risk Disclosure</span>
                    </div>
                    <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                      {metrics.lvrDisclaimer}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* WORKSPACE TAB 2: Live On-Chain $PREDICT Pools Direct LP Table */}
      {activeDeskTab === "direct" && (
        <section
          aria-label="Live on-chain direct liquidity pools"
          className="terminal-panel rounded-xl overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 flex-wrap">
              <TrendingUp
                className="w-4 h-4 text-[var(--yes-text)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <h2 className="font-display text-base font-semibold text-[var(--ink-primary)]">
                Live On-Chain <span translate="no">$PREDICT</span> Direct LP
                Pools
              </h2>
              <span className="font-mono-num text-xs text-[var(--ink-muted)]">
                {metrics.pools.length}{" "}
                {metrics.pools.length === 1 ? "pool" : "pools"}
              </span>
            </div>

            <div className="flex items-center gap-3 font-mono-num text-xs text-[var(--ink-muted)]">
              {isRealWalletConnected ? (
                <span>
                  Wallet{" "}
                  <span translate="no" className="text-[var(--ink-secondary)]">
                    {shortenAddress(address ?? "")}
                  </span>{" "}
                  ·{" "}
                  {onchainUsdcBalance === null
                    ? "Syncing…"
                    : `${formatUsdPrecise(availableUsdc)} ${walletUsdcSymbol}`}
                </span>
              ) : (
                <span>Connect Solana wallet to deposit directly on-chain</span>
              )}
            </div>
          </div>

          {metrics.pools.length === 0 ? (
            <div className="px-5 py-12 text-center space-y-2">
              <div className="text-sm font-medium text-[var(--ink-primary)]">
                No active on-chain <span translate="no">$PREDICT</span> pools
                loaded
              </div>
              <p className="text-sm text-[var(--ink-secondary)] max-w-md mx-auto">
                Switch between Solana Devnet and Mainnet in the top bar or
                refresh to scan active live binary pm-AMM pools.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto scroll-strip">
              <table className="w-full min-w-216 table-fixed border-collapse text-left">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--ink-muted)]">
                    <th className="py-3 pl-5 pr-4 font-normal">Pool Market</th>
                    <th className="py-3 px-3 font-normal text-right w-24">
                      Vault TVL
                    </th>
                    <th className="py-3 px-3 font-normal text-right w-24">
                      Depth L₀
                    </th>
                    <th className="py-3 px-3 font-normal text-right w-24">
                      Active L(t)
                    </th>
                    <th className="py-3 px-3 font-normal text-right w-20">
                      Fee
                    </th>
                    <th className="py-3 px-3 font-normal text-right w-24">
                      Expiry
                    </th>
                    <th className="py-3 pl-3 pr-5 font-normal text-right w-44">
                      Direct LP
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {metrics.pools.map((row) => {
                    const isOpen = activeDepositPda === row.marketPda;
                    const isBusy = submittingPda === row.marketPda;
                    const rowStatus = poolStatuses[row.marketPda];
                    const rowUsdcSymbol =
                      row.network === "devnet" ? "mUSDC" : "USDC";
                    const inputUsdc = Math.max(
                      0,
                      safeNumber(Number.parseFloat(depositAmountStr), 0)
                    );
                    const estSharePct =
                      row.effectiveLUsdc + inputUsdc > 0
                        ? Math.min(
                            100,
                            (inputUsdc / (row.effectiveLUsdc + inputUsdc)) * 100
                          )
                        : inputUsdc > 0
                          ? 100
                          : 0;

                    return (
                      <React.Fragment key={row.marketPda}>
                        <tr className="hover:bg-[var(--bg-hover)] transition-colors duration-150">
                          <td className="py-3.5 pl-5 pr-4 min-w-68">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <span className="mt-0.5 shrink-0">
                                <MarketAvatar market={row.market} size="sm" />
                              </span>
                              <div className="min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={() => onOpenArena(row.marketId)}
                                  title={row.question}
                                  className="text-left text-sm font-medium text-[var(--ink-primary)] hover:text-[var(--accent-primary)] line-clamp-1 transition-colors duration-150 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                                >
                                  {row.question}
                                </button>
                                <div className="flex flex-wrap items-center gap-2 text-xs font-mono-num text-[var(--ink-muted)] mt-1">
                                  <span className="text-[var(--yes-text)]">
                                    Yes {formatProbCents(row.yesProb)}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    {row.network === "devnet"
                                      ? "Devnet"
                                      : "Mainnet"}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <a
                                    href={row.solscanUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--accent-primary)] transition-colors duration-150 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                                  >
                                    <span translate="no">
                                      {shortenAddress(row.marketPda, 4)}
                                    </span>
                                    <ExternalLink
                                      className="w-3 h-3"
                                      strokeWidth={1.5}
                                      aria-hidden="true"
                                    />
                                  </a>
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="py-3.5 px-3 text-right font-mono-num text-sm text-[var(--ink-primary)] whitespace-nowrap">
                            {row.vaultTvlUsdc > 0 && row.vaultTvlUsdc < 1_000
                              ? formatUsdPrecise(row.vaultTvlUsdc)
                              : formatCompactUsd(row.vaultTvlUsdc)}
                          </td>

                          <td className="py-3.5 px-3 text-right font-mono-num text-sm text-[var(--ink-secondary)] whitespace-nowrap">
                            {row.initialLUsdc > 0 && row.initialLUsdc < 100
                              ? formatUsdPrecise(row.initialLUsdc)
                              : formatCompactUsd(row.initialLUsdc)}
                          </td>

                          <td className="py-3.5 px-3 text-right font-mono-num text-sm font-medium text-[var(--accent-primary)] whitespace-nowrap">
                            {row.effectiveLUsdc > 0 && row.effectiveLUsdc < 100
                              ? formatUsdPrecise(row.effectiveLUsdc)
                              : formatCompactUsd(row.effectiveLUsdc)}
                          </td>

                          <td className="py-3.5 px-3 text-right font-mono-num text-sm text-[var(--ink-secondary)] whitespace-nowrap">
                            {(row.feeBps / 100).toFixed(2)}%
                          </td>

                          <td className="py-3.5 px-3 text-right font-mono-num text-sm text-[var(--ink-secondary)] whitespace-nowrap">
                            {row.remainingSec > 0
                              ? formatCountdown(row.remainingSec)
                              : "Ended"}
                          </td>

                          <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleDepositRow(row.marketPda)
                                }
                                aria-expanded={isOpen}
                                className={`btn-crisp h-8 px-3 rounded-lg text-xs font-medium border focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                                  isOpen
                                    ? "bg-[var(--yield-badge)] border-[var(--yield-border)] text-[var(--yield-text)]"
                                    : "bg-[var(--yes-muted)] border-[var(--yes-border)] text-[var(--yes-text)] hover:bg-[#22c55e]/24"
                                }`}
                              >
                                {isOpen ? "Close" : `Deposit ${rowUsdcSymbol}`}
                              </button>
                              <button
                                type="button"
                                onClick={() => onOpenArena(row.marketId)}
                                aria-label={`Open ${row.question} arena`}
                                className="btn-crisp h-8 w-8 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                              >
                                <ArrowUpRight
                                  className="w-3.5 h-3.5"
                                  strokeWidth={1.5}
                                  aria-hidden="true"
                                />
                              </button>
                            </div>
                          </td>
                        </tr>

                        {/* Inline Direct On-Chain Deposit Drawer */}
                        {isOpen && (
                          <tr className="bg-[var(--bg-void)]">
                            <td colSpan={7} className="px-5 py-4">
                              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                                <div className="flex flex-wrap items-center gap-3 min-w-0">
                                  <div className="relative w-40">
                                    <span
                                      aria-hidden="true"
                                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono-num text-sm text-[var(--ink-muted)]"
                                    >
                                      $
                                    </span>
                                    <input
                                      type="number"
                                      inputMode="decimal"
                                      min={0}
                                      step={25}
                                      value={depositAmountStr}
                                      onChange={(e) =>
                                        setDepositAmountStr(e.target.value)
                                      }
                                      aria-label={`Deposit amount in ${rowUsdcSymbol}`}
                                      className="w-full h-9 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] focus:border-[var(--accent-primary)] focus:outline-none pl-7 pr-14 font-mono-num text-sm font-medium text-[var(--ink-primary)] transition-colors duration-150"
                                    />
                                    <span
                                      translate="no"
                                      className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-mono-num text-xs text-[var(--ink-muted)]"
                                    >
                                      {rowUsdcSymbol}
                                    </span>
                                  </div>

                                  <div className="inline-flex items-center gap-1">
                                    {INLINE_LP_PRESETS.map((val) => (
                                      <button
                                        key={val}
                                        type="button"
                                        onClick={() =>
                                          setDepositAmountStr(String(val))
                                        }
                                        className={`h-8 px-2.5 rounded-md font-mono-num text-xs font-medium border transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                                          depositAmountStr === String(val)
                                            ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                                            : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                                        }`}
                                      >
                                        ${val}
                                      </button>
                                    ))}
                                  </div>

                                  <span className="font-mono-num text-xs text-[var(--ink-muted)]">
                                    Est. share {estSharePct.toFixed(2)}% ·{" "}
                                    <span className="text-[var(--ink-secondary)]">
                                      L₀√((T−t)/(T−t₀))
                                    </span>
                                  </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-2.5">
                                  {isRealWalletConnected ? (
                                    <button
                                      type="button"
                                      disabled={isBusy || inputUsdc <= 0}
                                      onClick={() =>
                                        void handleDirectLpDeposit(row)
                                      }
                                      className="btn-crisp h-9 px-4 rounded-lg bg-[var(--yes)] hover:bg-[var(--yes-hover)] text-[#090b0f] text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                                    >
                                      {isBusy ? (
                                        <>
                                          <Loader2
                                            className="w-4 h-4 motion-safe:animate-spin"
                                            strokeWidth={1.75}
                                            aria-hidden="true"
                                          />
                                          <span>Confirming…</span>
                                        </>
                                      ) : row.network !== network ? (
                                        <span>
                                          Switch to{" "}
                                          {row.network === "devnet"
                                            ? "Devnet"
                                            : "Mainnet"}
                                        </span>
                                      ) : (
                                        <>
                                          <ShieldCheck
                                            className="w-4 h-4"
                                            strokeWidth={1.75}
                                            aria-hidden="true"
                                          />
                                          <span>
                                            Sign Deposit{" "}
                                            {formatCtaAmount(inputUsdc)}{" "}
                                            {rowUsdcSymbol}
                                          </span>
                                        </>
                                      )}
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={login}
                                      className="btn-crisp h-9 px-4 rounded-lg bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-ink)] text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                                    >
                                      Connect wallet to deposit
                                    </button>
                                  )}
                                </div>
                              </div>

                              {rowStatus && (
                                <div
                                  role="status"
                                  className={`mt-3 rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs font-mono-num ${
                                    rowStatus.tone === "success"
                                      ? "bg-[var(--yes-muted)] border-[var(--yes-border)] text-[var(--yes-text)]"
                                      : rowStatus.tone === "error"
                                        ? "bg-[var(--no-muted)] border-[var(--no-border)] text-[var(--no-text)]"
                                        : "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                                  }`}
                                >
                                  <span className="inline-flex items-center gap-2 min-w-0 truncate">
                                    {rowStatus.tone === "pending" ? (
                                      <Loader2
                                        className="w-3.5 h-3.5 motion-safe:animate-spin shrink-0 text-[var(--accent-primary)]"
                                        strokeWidth={1.75}
                                        aria-hidden="true"
                                      />
                                    ) : rowStatus.tone === "error" ? (
                                      <AlertCircle
                                        className="w-3.5 h-3.5 shrink-0"
                                        strokeWidth={1.75}
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <CheckCircle2
                                        className="w-3.5 h-3.5 shrink-0"
                                        strokeWidth={1.75}
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span className="truncate">
                                      {rowStatus.message}
                                    </span>
                                  </span>

                                  {rowStatus.txUrl && (
                                    <a
                                      href={rowStatus.txUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 shrink-0 font-sans font-medium underline underline-offset-2 hover:opacity-80"
                                    >
                                      <span>Solscan</span>
                                      <ExternalLink
                                        className="w-3 h-3"
                                        strokeWidth={1.5}
                                        aria-hidden="true"
                                      />
                                    </a>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* WORKSPACE TAB 3: Structured Yield Products (Zero-Liquidation Binary Range Corridors) */}
      {activeDeskTab === "range" && (
        <RangeTicketPanel
          markets={markets}
          onOpenArena={onOpenArena}
          onExecutedRange={onExecutedRange}
        />
      )}

      {/* WORKSPACE TAB 4: CoinGecko Analyst Solana Long-Tail Risk Screener */}
      {activeDeskTab === "risk" && <LongTailRiskScreener />}
    </div>
  );
}
