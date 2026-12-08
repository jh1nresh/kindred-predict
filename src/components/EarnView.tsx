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
import type { LiveSpotPriceMap } from "@/lib/live-price-stream";
import { shortenAddress, solscanTxUrl } from "@/lib/solana-config";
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

export interface EarnViewProps {
  markets: KindredMarket[];
  liveSpotPrices?: LiveSpotPriceMap;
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
const INLINE_LP_PRESETS = [25, 100, 250, 1_000] as const;

export function EarnView({
  markets,
  liveSpotPrices,
  onOpenArena,
  onBrowseMarkets,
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

  // Interactive kLP V2 Preview Calculator state (transparent hypothetical inputs only)
  const [calcDepositStr, setCalcDepositStr] = useState<string>("10000");
  const [idleAllocPct, setIdleAllocPct] = useState<number>(75);
  const [turnoverMultiple, setTurnoverMultiple] = useState<number>(1.5);

  // Direct on-chain $PREDICT pool inline deposit drawer state
  const [activeDepositPda, setActiveDepositPda] = useState<string | null>(null);
  const [depositAmountStr, setDepositAmountStr] = useState<string>("100");
  const [submittingPda, setSubmittingPda] = useState<string | null>(null);
  const [poolStatuses, setPoolStatuses] = useState<
    Record<string, PoolDepositStatus>
  >({});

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
    return () => {
      active = false;
    };
  }, []);

  const metrics = useMemo(
    () => computeEarnVaultMetrics(markets, yieldsPayload),
    [markets, yieldsPayload]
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

  const handleToggleDepositRow = (pda: string) => {
    setActiveDepositPda((prev) => (prev === pda ? null : pda));
    setDepositAmountStr("100");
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

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-display text-2xl font-semibold text-[var(--ink-primary)] leading-tight text-balance">
              Earn &amp; Liquidity
            </h1>
            <Op1BoxTag tone="emerald" dot>
              Direct LP Live · kLP V2 Preview
            </Op1BoxTag>
          </div>
          <p className="text-sm text-[var(--ink-secondary)] mt-1">
            Provide direct on-chain liquidity to active{" "}
            <span translate="no">$PREDICT</span> pm-AMM pools, model the V2{" "}
            <span translate="no">kLP</span> yield-backed vault, or trade
            zero-liquidation structured range corridors.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => {
              void loadYields();
              onRefreshMarkets?.();
            }}
            disabled={loadingYields}
            className="btn-crisp h-9 px-3 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center gap-1.5 text-sm font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loadingYields ? "motion-safe:animate-spin" : ""}`}
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <span>Refresh rates</span>
          </button>

          {!isRealWalletConnected && (
            <button
              type="button"
              onClick={login}
              className="btn-crisp h-9 px-3.5 rounded-lg bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-ink)] text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-1"
            >
              Connect wallet
            </button>
          )}

          {onBrowseMarkets && (
            <button
              type="button"
              onClick={onBrowseMarkets}
              className="btn-crisp h-9 px-3.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-sm font-medium text-[var(--ink-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
            >
              Markets
            </button>
          )}
        </div>
      </div>

      {/* 4-Channel OP-1 OLED Encoder KPI Strip */}
      <section
        aria-label="Earn vault summary"
        className="rounded-xl border border-[var(--op1-border)] bg-[var(--op1-border)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden"
      >
        {/* Encoder 1 (Cobalt): Live On-chain Vault TVL */}
        <div className="bg-[var(--op1-screen)] px-5 py-4 min-w-0 flex flex-col justify-between gap-2.5">
          <Op1RotaryDial
            index={1}
            tone="cobalt"
            compact
            value01={tvlDialLevel}
            displayValue={formattedTvl}
            label="Live On-chain Vault TVL"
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
        <div className="bg-[var(--op1-screen)] px-5 py-4 min-w-0 flex flex-col justify-between gap-2.5">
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
        <div className="bg-[var(--op1-screen)] px-5 py-4 min-w-0 flex flex-col justify-between gap-2.5">
          <div className="flex flex-col gap-1.5 min-w-0">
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
        <div className="bg-[var(--op1-screen)] px-5 py-4 min-w-0 flex flex-col justify-between gap-2.5">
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

      {/* SECTION A: Unified kLP Yield Vault Architecture Card (V2 Preview — Zero Fake Deposits) */}
      <section
        aria-label="Unified kLP yield vault architecture"
        className="yield-card rounded-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[var(--yield-border)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span
              aria-hidden="true"
              className="w-9 h-9 rounded-lg bg-[var(--yield-badge)] border border-[var(--yield-border)] inline-flex items-center justify-center shrink-0 text-[var(--yield-text)]"
            >
              <Layers className="w-4 h-4" strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-base font-semibold text-[var(--ink-primary)]">
                  Unified <span translate="no">kLP</span> Yield Vault
                </h2>
                <Op1BoxTag tone="emerald">
                  V2 Vault Contract · Preview
                </Op1BoxTag>
              </div>
              <p className="text-[13px] text-[var(--ink-secondary)] mt-0.5">
                Routes idle vault USDC into Solana money-market adapters while
                deploying bounded short-window depth into{" "}
                <span translate="no">pm-AMM</span> pools.
              </p>
            </div>
          </div>

          <div className="font-mono-num text-xs text-[var(--ink-muted)] bg-[var(--op1-screen)] border border-[var(--op1-border)] rounded-lg px-3 py-1.5 whitespace-nowrap">
            Your <span translate="no">kLP</span> deposit: $0.00 (V2 preview)
          </div>
        </div>

        {/* OP-1 OLED Instrument Deck: 3D pm-AMM Liquidity Waterfall + Live Yield Signal Path */}
        <div className="px-5 pt-5 grid grid-cols-1 xl:grid-cols-2 gap-4">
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

        <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left 7 cols: Interactive Transparent Yield Calculator */}
          <div className="lg:col-span-7 space-y-5 min-w-0">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-sm font-medium text-[var(--ink-primary)]">
                Interactive Yield &amp; Capital Split Simulator
              </div>
              <span className="text-xs text-[var(--ink-muted)]">
                Model inputs only · No simulated account balance
              </span>
            </div>

            {/* Deposit Input + Presets */}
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

              {/* Active Turnover Assumption */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[var(--ink-secondary)]">
                    Active Pool Turnover (Illustrative)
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

            {/* Idle vs Active AMM Slider + OP-1 Segmented LED Reserve/Sleeve Meter */}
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

              {/* Segmented OP-1 LED Reserve / Sleeve Split Meter */}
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

            {/* Output Metrics Strip */}
            <div className="rounded-lg border border-[var(--op1-border)] bg-[var(--op1-border)] grid grid-cols-1 sm:grid-cols-3 gap-px overflow-hidden">
              <div className="bg-[var(--op1-screen)] p-3.5 min-w-0">
                <div className="text-xs text-[var(--ink-muted)] truncate">
                  Idle Base Yield (Live API)
                </div>
                <div className="op1-numeral font-light text-2xl text-[#4ade80] mt-1.5">
                  {klpSim.effectiveBaseApyOnTotalPct !== null
                    ? `${klpSim.effectiveBaseApyOnTotalPct.toFixed(2)}%`
                    : "—"}
                </div>
                <div className="font-mono-num text-xs text-[var(--ink-secondary)] mt-1.5 truncate">
                  {klpSim.projectedBaseYieldUsdcPerYear !== null
                    ? `${formatUsdPrecise(klpSim.projectedBaseYieldUsdcPerYear)} / yr`
                    : "Live rate unavailable"}
                </div>
              </div>

              <div className="bg-[var(--op1-screen)] p-3.5 min-w-0">
                <div className="text-xs text-[var(--ink-muted)] truncate">
                  Gross pm-AMM Fees (Illustrative)
                </div>
                <div className="op1-numeral font-light text-2xl text-[#f4f7fa] mt-1.5">
                  {klpSim.illustrativeGrossFeeApyOnTotalPct.toFixed(2)}%
                </div>
                <div className="font-mono-num text-xs text-[var(--ink-secondary)] mt-1.5 truncate">
                  {formatUsdPrecise(klpSim.illustrativeGrossFeeUsdcPerYear)} / yr
                  before LVR
                </div>
              </div>

              <div className="bg-[var(--op1-screen)] p-3.5 min-w-0">
                <div className="text-xs text-[var(--ink-muted)] truncate">
                  Vol-Calibrated Target
                </div>
                <div className="op1-numeral font-light text-2xl text-[#60a5fa] mt-1.5">
                  {(
                    metrics.volatilityCalibration.recommendedFeeBps / 100
                  ).toFixed(2)}
                  %
                </div>
                <div className="font-mono-num text-xs text-[var(--ink-secondary)] mt-1.5 truncate">
                  σ {metrics.volatilityCalibration.referenceVolPct.toFixed(0)}% ·
                  L₀ {formatCompactUsd(metrics.volatilityCalibration.recommendedL0)}
                </div>
              </div>
            </div>
          </div>

          {/* Right 5 cols: Modular Yield Adapters + Explicit LVR Disclosure */}
          <div className="lg:col-span-5 flex flex-col justify-between gap-4 min-w-0">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-medium text-[var(--ink-primary)]">
                  Solana Yield Adapter Stack
                </div>
                <span className="font-mono-num text-xs text-[var(--ink-muted)]">
                  Source: DeFiLlama
                </span>
              </div>

              {metrics.adapters.map((adapter) => (
                <div
                  key={adapter.id}
                  className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        translate="no"
                        className="font-mono-num text-xs font-semibold px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--ink-primary)] shrink-0"
                      >
                        {adapter.tokenSymbol}
                      </span>
                      <span className="text-sm font-medium text-[var(--ink-primary)] truncate">
                        {adapter.protocol}
                      </span>
                      <span className="text-xs text-[var(--ink-muted)] shrink-0">
                        {adapter.role === "primary" ? "Primary" : "Modular"} ·{" "}
                        {adapter.allocationWeightPct}%
                      </span>
                    </div>

                    <span
                      className={`font-mono-num text-sm font-semibold whitespace-nowrap ${
                        adapter.live
                          ? "text-[var(--yield-text)]"
                          : "text-[var(--ink-muted)]"
                      }`}
                    >
                      {formatApy(adapter.apyPct)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono-num text-xs text-[var(--ink-muted)]">
                    <span>
                      TVL:{" "}
                      {adapter.tvlUsd !== null
                        ? formatCompactUsd(adapter.tvlUsd)
                        : "—"}
                      {adapter.apyMean30dPct !== null
                        ? ` · 30d avg ${adapter.apyMean30dPct.toFixed(2)}%`
                        : ""}
                    </span>
                    {adapter.sourceUrl ? (
                      <a
                        href={adapter.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--accent-primary)] transition-colors duration-150 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                      >
                        <span>Verify pool</span>
                        <ExternalLink
                          className="w-3 h-3"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      </a>
                    ) : (
                      <span>{adapter.live ? "Live" : "Offline"}</span>
                    )}
                  </div>
                </div>
              ))}

              {yieldFetchError && !metrics.yieldDataLive && (
                <div className="rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] px-3 py-2 text-xs text-[var(--ink-muted)]">
                  Live rate feed offline ({yieldFetchError}). Displaying{" "}
                  <span className="font-mono-num text-[var(--ink-secondary)]">
                    —
                  </span>{" "}
                  rather than fabricated APYs.
                </div>
              )}
            </div>

            {/* Explicit LVR & Smart-Contract Risk Disclosure */}
            <div className="rounded-lg bg-[var(--yield-caution-bg)] border border-[var(--yield-caution-border)] p-3.5 space-y-1.5">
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
      </section>

      {/* SECTION B: Live On-Chain $PREDICT Pools Direct LP Table */}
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
              Live On-Chain <span translate="no">$PREDICT</span> Direct LP Pools
            </h2>
            <Op1BoxTag tone="emerald" dot>
              {metrics.pools.length}{" "}
              {metrics.pools.length === 1 ? "pool" : "pools"}
            </Op1BoxTag>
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
              No active on-chain <span translate="no">$PREDICT</span> pools loaded
            </div>
            <p className="text-sm text-[var(--ink-secondary)] max-w-md mx-auto">
              Switch between Solana Devnet and Mainnet in the top bar or refresh
              to scan active live binary pm-AMM pools.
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
                          {formatCompactUsd(row.initialLUsdc)}
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono-num text-sm font-medium text-[var(--accent-primary)] whitespace-nowrap">
                          {formatCompactUsd(row.effectiveLUsdc)}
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

      {/* Structured Yield Products — Zero-Liquidation Binary Range Corridors */}
      <RangeTicketPanel
        markets={markets}
        liveSpotPrices={liveSpotPrices}
        onOpenArena={onOpenArena}
        onExecutedRange={onExecutedRange}
      />
    </div>
  );
}
