"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  Layers,
  Loader2,
} from "lucide-react";
import type { KindredMarket } from "@/data/markets";
import {
  formatCompactUsd,
  formatCtaAmount,
  formatProbCents,
  formatShares,
  formatUsdPrecise,
  safeNumber,
} from "@/lib/format";
import { decodePmAmmError } from "@/lib/pm-amm-onchain";
import {
  buildAtomicRangeTransaction,
  detectRangePairs,
  quoteRangeTicket,
  type RangePair,
  type RangeTicketQuote,
} from "@/lib/range-ticket";
import {
  formatLiveSpotPrice,
  type LiveAssetSymbol,
  type LiveSpotPriceMap,
} from "@/lib/live-price-stream";
import { LiveMiniSparkline } from "./LivePriceChart";
import { solscanTxUrl } from "@/lib/solana-config";
import { useKindredWallet } from "./KindredWalletProvider";
import { AssetBadge } from "./MarketAvatar";
import {
  Op1BoxTag,
  Op1CursorNode,
  Op1LedMeter,
  Op1RotaryDial,
} from "./Op1Primitives";

export interface RangeTicketPanelProps {
  markets: KindredMarket[];
  liveSpotPrices?: LiveSpotPriceMap;
  onOpenArena?: (marketId: string, side?: "YES" | "NO") => void;
  onExecutedRange?: (params: {
    pair: RangePair;
    quote: RangeTicketQuote;
    txSignature: string;
  }) => void;
}

interface RangeStatus {
  tone: "pending" | "success" | "error";
  message: string;
  txUrl?: string;
}

const STAKE_PRESETS = [10, 25, 50, 100] as const;

function formatFriendlyRangeError(err: unknown): string {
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
    lower.includes("slippage") ||
    lower.includes("minoutput") ||
    lower.includes("exceeded")
  ) {
    return "Slippage exceeded on one leg. Retry with fresh odds.";
  }
  if (
    lower.includes("insufficient") ||
    lower.includes("0x1") ||
    lower.includes("not enough") ||
    lower.includes("lamports")
  ) {
    return "Insufficient SOL or USDC balance for both legs";
  }
  return raw;
}

export function RangeTicketPanel({
  markets,
  liveSpotPrices,
  onOpenArena,
  onExecutedRange,
}: RangeTicketPanelProps) {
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

  const pairs = useMemo(
    () => detectRangePairs(markets, { onchainOnly: true }),
    [markets]
  );

  const [selectedPairId, setSelectedPairId] = useState<string>("");
  const [unitsStr, setUnitsStr] = useState<string>("25");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [status, setStatus] = useState<RangeStatus | null>(null);

  const activePair = useMemo<RangePair | null>(() => {
    if (pairs.length === 0) return null;
    return pairs.find((p) => p.id === selectedPairId) ?? pairs[0];
  }, [pairs, selectedPairId]);

  const unitsUsdc = Math.max(0, safeNumber(Number.parseFloat(unitsStr), 0));

  const quote = useMemo<RangeTicketQuote | null>(() => {
    if (!activePair) return null;
    return quoteRangeTicket({
      lowMarket: activePair.lowMarket,
      highMarket: activePair.highMarket,
      unitsUsdc,
    });
  }, [activePair, unitsUsdc]);

  if (!activePair || !quote) {
    return null;
  }

  const pairNetwork = activePair.network ?? network;
  const usdcSymbol = pairNetwork === "devnet" ? "mUSDC" : "USDC";
  const isRealWalletConnected = Boolean(
    authenticated && walletMode !== "demo" && address
  );
  const availableUsdc = isRealWalletConnected
    ? Math.max(0, safeNumber(onchainUsdcBalance, 0))
    : 0;
  const hasEnoughBalance =
    !isRealWalletConnected ||
    onchainUsdcBalance === null ||
    quote.totalCostUsdc <= availableUsdc;

  const handleExecuteAtomicRange = async () => {
    if (!isRealWalletConnected || !address) {
      login();
      return;
    }
    if (
      !activePair.lowMarket.onchainMarketPda ||
      !activePair.highMarket.onchainMarketPda
    ) {
      setStatus({
        tone: "error",
        message: "Both corridor pools must have active on-chain PDAs.",
      });
      return;
    }
    if (pairNetwork !== network) {
      setNetwork(pairNetwork);
      setStatus({
        tone: "error",
        message: `Switched wallet to Solana ${pairNetwork === "devnet" ? "Devnet" : "Mainnet"}. Click execute again to sign.`,
      });
      return;
    }
    if (!quote.isArbSafe || unitsUsdc <= 0) return;

    setIsSubmitting(true);
    setStatus({
      tone: "pending",
      message: "Composing atomic 2-leg Solana transaction…",
    });

    try {
      const built = await buildAtomicRangeTransaction({
        network: pairNetwork,
        userPubkey: address,
        lowMarketPda: activePair.lowMarket.onchainMarketPda,
        highMarketPda: activePair.highMarket.onchainMarketPda,
        legLowUsdc: quote.legLowUsdc,
        legHighUsdc: quote.legHighUsdc,
      });

      const signature = await signAndSendTransaction(built.transaction);
      await refreshBalances();
      onExecutedRange?.({ pair: activePair, quote, txSignature: signature });

      setStatus({
        tone: "success",
        message: `Atomic range filled · ${formatShares(quote.unitsUsdc, 1)} corridor units`,
        txUrl: solscanTxUrl(signature, pairNetwork),
      });
    } catch (err) {
      setStatus({
        tone: "error",
        message: formatFriendlyRangeError(err),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Floor & win unit values for corridor payoff diagram
  const floorLabel =
    quote.guaranteedFloorUsdc > 0
      ? formatUsdPrecise(quote.guaranteedFloorUsdc)
      : "$1 / unit";
  const winLabel =
    quote.rangeWinPayoutUsdc > 0
      ? formatUsdPrecise(quote.rangeWinPayoutUsdc)
      : "$2 / unit";
  const netRiskLabel =
    quote.maxNetRiskUsdc > 0
      ? formatUsdPrecise(quote.maxNetRiskUsdc)
      : "$0.00";
  const payoffScaleLevel = Math.min(
    1,
    Math.max(0.5, 0.5 + quote.impliedRangeProb * 0.5)
  );
  const floorDialLevel =
    quote.rangeWinPayoutUsdc > 0
      ? quote.guaranteedFloorUsdc / quote.rangeWinPayoutUsdc
      : 0.5;
  const riskDialLevel =
    quote.guaranteedFloorUsdc > 0
      ? Math.min(1, quote.maxNetRiskUsdc / quote.guaranteedFloorUsdc)
      : 0;
  const winDialLevel = Math.min(
    1,
    Math.max(0.25, 0.4 + quote.impliedRangeProb * 0.6)
  );

  return (
    <section
      aria-label="Zero-liquidation range ticket"
      className="terminal-panel rounded-xl overflow-hidden"
    >
      {/* Header Bar */}
      <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 flex-wrap min-w-0">
          <span
            aria-hidden="true"
            className="w-7 h-7 rounded-lg bg-[var(--range-surface)] border border-[var(--range-border)] inline-flex items-center justify-center text-[var(--range-text)] shrink-0"
          >
            <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
          </span>
          <h2 className="font-display text-base font-semibold text-[var(--ink-primary)]">
            Binary Range Corridor
          </h2>
          <Op1BoxTag tone="emerald" dot>
            Zero Liq
          </Op1BoxTag>
          <Op1BoxTag tone="cobalt">2-Leg Atomic</Op1BoxTag>
          <span className="font-mono-num text-xs text-[var(--ink-muted)] whitespace-nowrap">
            {pairs.length} active {pairs.length === 1 ? "corridor" : "corridors"}
          </span>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {(() => {
            const sym = activePair.asset.toUpperCase() as LiveAssetSymbol;
            const liveTick = liveSpotPrices?.[sym];
            if (!liveTick) return null;
            const inCorridor =
              liveTick.price >= activePair.strikeLow &&
              liveTick.price <= activePair.strikeHigh;
            const flashClass =
              liveTick.direction === "up"
                ? "tick-flash-up"
                : liveTick.direction === "down"
                  ? "tick-flash-down"
                  : "";
            return (
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[var(--op1-screen)] border border-[var(--op1-border)] font-mono-num text-[13px]">
                <span className="text-[var(--ink-muted)]">Spot</span>
                <span
                  key={`rng-spot-${liveTick.tickSeq}`}
                  className={`font-semibold text-[var(--ink-primary)] ${flashClass}`}
                >
                  {formatLiveSpotPrice(sym, liveTick.price)}
                </span>
                <span
                  className={
                    inCorridor
                      ? "text-[var(--yes-text)]"
                      : "text-[var(--ink-muted)]"
                  }
                >
                  {inCorridor ? "In range" : liveTick.price < activePair.strikeLow ? "Below K₁" : "Above K₂"}
                </span>
                <LiveMiniSparkline tick={liveTick} width={44} height={16} />
              </div>
            );
          })()}
          <span className="font-mono-num text-xs text-[var(--ink-muted)]">
            Buy YES(K₁) + NO(K₂) in 1 atomic Solana tx
          </span>
        </div>
      </div>

      {/* Corridor Pair Selector Strip */}
      <div className="px-5 py-3 border-b border-[var(--border-hairline)] bg-[var(--bg-void)] flex items-center gap-2 overflow-x-auto scroll-strip">
        {pairs.map((pair) => {
          const selected = pair.id === activePair.id;
          return (
            <button
              key={pair.id}
              type="button"
              onClick={() => {
                setSelectedPairId(pair.id);
                setStatus(null);
              }}
              aria-pressed={selected}
              className={`btn-crisp shrink-0 h-9 px-3 rounded-lg border inline-flex items-center gap-2 text-xs font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                selected
                  ? "bg-[var(--range-surface)] border-[var(--range-border)] text-[var(--ink-primary)]"
                  : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <AssetBadge asset={pair.asset} size="xs" />
              <span className="font-mono-num whitespace-nowrap">
                {pair.corridorLabel}
              </span>
              <span
                className={`font-mono-num px-1.5 py-0.5 rounded text-xs ${
                  selected
                    ? "bg-[var(--range-muted)] text-[var(--range-text)]"
                    : "bg-[var(--bg-elevated)] text-[var(--ink-muted)]"
                }`}
              >
                {(pair.impliedRangeProb * 100).toFixed(0)}%
              </span>
            </button>
          );
        })}
      </div>

      {/* Main Two-Column Corridor Body */}
      <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left 7 cols: Corridor Payoff Diagram + Dual-Leg Breakdown */}
        <div className="lg:col-span-7 space-y-4 min-w-0">
          {/* Active Pair Title + Meta */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <AssetBadge asset={activePair.asset} size="md" />
              <div className="min-w-0">
                <div className="font-display text-lg font-semibold text-[var(--ink-primary)] truncate">
                  {activePair.corridorLabel}
                </div>
                <div className="font-mono-num text-xs text-[var(--ink-muted)]">
                  Expiry {activePair.dateLabel}
                  {!activePair.sameExpiry ? " · Staggered expiry" : ""} · Pool
                  TVL {formatCompactUsd(activePair.combinedLiquidityUsdc)}
                </div>
              </div>
            </div>

            <div className="text-right">
              <div className="text-xs text-[var(--ink-muted)]">
                Implied corridor prob
              </div>
              <div className="op1-numeral font-light text-2xl sm:text-3xl text-[#4ade80] mt-0.5">
                {(quote.impliedRangeProb * 100).toFixed(1)}%
              </div>
            </div>
          </div>

          {/* Recessed OP-1 OLED Stepped Oscilloscope Corridor Payoff */}
          <div className="op1-screen rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[var(--ink-secondary)]">
                  Settlement Payoff Profile
                </span>
                <Op1BoxTag tone="emerald">Zero Liq</Op1BoxTag>
                <Op1BoxTag tone="cobalt">2-Leg Atomic</Op1BoxTag>
              </div>
              <span className="font-mono-num text-[var(--ink-muted)]">
                Floor {floorLabel} · Win {winLabel}
              </span>
            </div>

            <div className="flex items-stretch gap-3">
              {/* Left Vertical OP-1 LED Payoff Scale */}
              <Op1LedMeter
                orientation="vertical"
                segments={14}
                level={payoffScaleLevel}
                tone="emerald"
                labelTop="$2"
                labelBottom="$1"
                className="shrink-0 py-1"
                ariaLabel={`Payoff scale: ${floorLabel} guaranteed floor to ${winLabel} corridor win`}
              />

              {/* Pure SVG OP-1 Stepped Oscilloscope Waveform */}
              <svg
                viewBox="0 0 600 156"
                role="img"
                aria-label={`Corridor payoff oscilloscope: below ${activePair.strikeLowText} pays $1 floor, between ${activePair.strikeLowText} and ${activePair.strikeHighText} pays $2 win, above ${activePair.strikeHighText} pays $1 floor`}
                className="w-full h-40 block flex-1 min-w-0"
              >
                {/* Recessed OLED reference gridlines */}
                <line
                  x1="12"
                  y1="28"
                  x2="588"
                  y2="28"
                  stroke="#1b2230"
                  strokeDasharray="3 4"
                  strokeWidth="1"
                />
                <line
                  x1="12"
                  y1="88"
                  x2="588"
                  y2="88"
                  stroke="#1b2230"
                  strokeDasharray="3 4"
                  strokeWidth="1"
                />
                <line
                  x1="12"
                  y1="124"
                  x2="588"
                  y2="124"
                  stroke="#222a3a"
                  strokeWidth="1"
                />

                {/* Vertical dashed strike drop-lines at K1 and K2 */}
                <line
                  x1="186"
                  y1="28"
                  x2="186"
                  y2="124"
                  stroke="#222a3a"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <line
                  x1="414"
                  y1="28"
                  x2="414"
                  y2="124"
                  stroke="#222a3a"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />

                {/* Subtle phosphor emerald active corridor glow column */}
                <rect
                  x="186"
                  y="28"
                  width="228"
                  height="96"
                  fill="rgba(34, 197, 94, 0.08)"
                />

                {/* Left Cobalt Floor Wing (< K1) */}
                <path
                  d="M 14 114 L 30 114 L 30 88 L 186 88"
                  fill="none"
                  stroke="#60a5fa"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {/* Right Cobalt Floor Wing (> K2) */}
                <path
                  d="M 414 88 L 570 88 L 570 114 L 586 114"
                  fill="none"
                  stroke="#60a5fa"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {/* Phosphor Emerald Elevated Corridor Peak ([K1 .. K2]) */}
                <path
                  d="M 186 88 L 186 28 L 414 28 L 414 88"
                  fill="none"
                  stroke="#4ade80"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {/* OP-1 baseline calibration ticks beneath active corridor */}
                {[214, 242, 270, 300, 330, 358, 386].map((tx, idx) => (
                  <line
                    key={tx}
                    x1={tx}
                    y1={124}
                    x2={tx}
                    y2={idx === 3 ? 116 : 119}
                    stroke="#22c55e"
                    strokeOpacity={0.7}
                    strokeWidth="1.2"
                  />
                ))}

                {/* Floor shoulder anchor dots */}
                <circle cx="186" cy="88" r="2.2" fill="#60a5fa" />
                <circle cx="414" cy="88" r="2.2" fill="#60a5fa" />

                {/* Ringed OP-1 Oscilloscope Cursor Nodes at K1 (emerald) & K2 (chalk) */}
                <Op1CursorNode cx={186} cy={28} tone="emerald" radius={6} />
                <Op1CursorNode cx={414} cy={28} tone="chalk" radius={6} />

                {/* Left Wing Floor Callout */}
                <text
                  x="108"
                  y="108"
                  textAnchor="middle"
                  fill="#60a5fa"
                  fontSize="11"
                  fontFamily="var(--font-inter), system-ui, sans-serif"
                >
                  &lt; {activePair.strikeLowText} · $1 floor
                </text>

                {/* Center Corridor Win Callout */}
                <text
                  x="300"
                  y="56"
                  textAnchor="middle"
                  fill="#4ade80"
                  fontSize="13"
                  fontWeight="500"
                  fontFamily="var(--font-inter), system-ui, sans-serif"
                >
                  $2.00 Corridor Win
                </text>
                <text
                  x="300"
                  y="75"
                  textAnchor="middle"
                  fill="#f4f7fa"
                  fontSize="11"
                  fontFamily="var(--font-inter), system-ui, sans-serif"
                >
                  {activePair.strikeLowText} – {activePair.strikeHighText}
                </text>
                <text
                  x="300"
                  y="95"
                  textAnchor="middle"
                  fill="#8b97a8"
                  fontSize="10.5"
                  fontFamily="var(--font-inter), system-ui, sans-serif"
                >
                  Payout {winLabel} · Zero path risk
                </text>

                {/* Right Wing Floor Callout */}
                <text
                  x="492"
                  y="108"
                  textAnchor="middle"
                  fill="#60a5fa"
                  fontSize="11"
                  fontFamily="var(--font-inter), system-ui, sans-serif"
                >
                  &gt; {activePair.strikeHighText} · $1 floor
                </text>

                {/* Strike Axis Ticks */}
                <text
                  x="186"
                  y="144"
                  textAnchor="middle"
                  fill="#4ade80"
                  fontSize="11"
                  fontWeight="500"
                  fontFamily="var(--font-inter), system-ui, sans-serif"
                >
                  K₁ {activePair.strikeLowText}
                </text>
                <text
                  x="414"
                  y="144"
                  textAnchor="middle"
                  fill="#f4f7fa"
                  fontSize="11"
                  fontWeight="500"
                  fontFamily="var(--font-inter), system-ui, sans-serif"
                >
                  K₂ {activePair.strikeHighText}
                </text>
              </svg>
            </div>
          </div>

          {/* 3-Channel OP-1 Rotary Readout Strip: Floor · Net Risk · Max Win */}
          <div className="rounded-xl border border-[var(--op1-border)] bg-[var(--op1-border)] grid grid-cols-1 sm:grid-cols-3 gap-px overflow-hidden">
            <div className="bg-[var(--op1-screen)] p-3.5 min-w-0">
              <Op1RotaryDial
                index={1}
                tone="cobalt"
                compact
                value01={floorDialLevel}
                displayValue={floorLabel}
                label="Floor"
                sublabel={`< ${activePair.strikeLowText} or > ${activePair.strikeHighText}`}
              />
            </div>
            <div className="bg-[var(--op1-screen)] p-3.5 min-w-0">
              <Op1RotaryDial
                index={2}
                tone="coral"
                compact
                value01={riskDialLevel}
                displayValue={netRiskLabel}
                label="Net Risk"
                sublabel="Exact max loss"
              />
            </div>
            <div className="bg-[var(--op1-screen)] p-3.5 min-w-0">
              <Op1RotaryDial
                index={3}
                tone="emerald"
                compact
                value01={winDialLevel}
                displayValue={winLabel}
                label="Max Win"
                sublabel={
                  quote.rangeMultiplier > 0
                    ? `${quote.rangeMultiplier.toFixed(2)}× risk inside corridor`
                    : "Inside corridor"
                }
              />
            </div>
          </div>

          {/* Two Component Legs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="px-1.5 py-0.5 rounded bg-[var(--yes-muted)] text-[var(--yes-text)] font-medium">
                    Leg 1 · Yes
                  </span>
                  <span className="font-mono-num text-[var(--ink-muted)]">
                    &gt; {activePair.strikeLowText}
                  </span>
                </div>
                <div className="font-mono-num text-sm font-medium text-[var(--ink-primary)] mt-1">
                  {formatUsdPrecise(quote.legLowUsdc)}{" "}
                  <span className="text-xs text-[var(--ink-muted)] font-normal">
                    @ {formatProbCents(quote.lowLegQuote.avgPrice)}
                  </span>
                </div>
              </div>
              {onOpenArena && (
                <button
                  type="button"
                  onClick={() => onOpenArena(activePair.lowMarket.id, "YES")}
                  className="btn-crisp h-7 px-2 rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center gap-1 text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                >
                  <span>Pool</span>
                  <ArrowUpRight className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="px-1.5 py-0.5 rounded bg-[var(--no-muted)] text-[var(--no-text)] font-medium">
                    Leg 2 · No
                  </span>
                  <span className="font-mono-num text-[var(--ink-muted)]">
                    ≤ {activePair.strikeHighText}
                  </span>
                </div>
                <div className="font-mono-num text-sm font-medium text-[var(--ink-primary)] mt-1">
                  {formatUsdPrecise(quote.legHighUsdc)}{" "}
                  <span className="text-xs text-[var(--ink-muted)] font-normal">
                    @ {formatProbCents(quote.highLegQuote.avgPrice)}
                  </span>
                </div>
              </div>
              {onOpenArena && (
                <button
                  type="button"
                  onClick={() => onOpenArena(activePair.highMarket.id, "NO")}
                  className="btn-crisp h-7 px-2 rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center gap-1 text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                >
                  <span>Pool</span>
                  <ArrowUpRight className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right 5 cols: Order Ticket & Atomic Execution */}
        <div className="lg:col-span-5 rounded-xl bg-[var(--bg-void)] border border-[var(--border-hairline)] p-4 flex flex-col justify-between gap-4 min-w-0">
          <div className="space-y-4">
            {/* Corridor Size Input + Presets */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor="range-corridor-units"
                  className="text-[var(--ink-secondary)]"
                >
                  Corridor Floor Size (1 unit = $1 floor / $2 win)
                </label>
                {isRealWalletConnected && (
                  <span className="font-mono-num text-[var(--ink-muted)]">
                    Avail{" "}
                    {onchainUsdcBalance === null
                      ? "…"
                      : formatUsdPrecise(availableUsdc)}
                  </span>
                )}
              </div>

              <div className="relative">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono-num text-sm text-[var(--ink-muted)]"
                >
                  $
                </span>
                <input
                  id="range-corridor-units"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step={5}
                  value={unitsStr}
                  onChange={(e) => {
                    setUnitsStr(e.target.value);
                    setStatus(null);
                  }}
                  placeholder="25"
                  className="w-full h-10 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus:border-[var(--accent-primary)] focus:outline-none pl-7 pr-16 font-mono-num text-sm font-medium text-[var(--ink-primary)] transition-colors duration-150"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono-num text-xs text-[var(--ink-muted)]">
                  units
                </span>
              </div>

              <div className="grid grid-cols-4 divide-x divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-lg overflow-hidden bg-[var(--bg-surface)]">
                {STAKE_PRESETS.map((preset) => {
                  const active = unitsStr === String(preset);
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setUnitsStr(String(preset));
                        setStatus(null);
                      }}
                      className={`h-8 font-mono-num text-xs font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-primary)] ${
                        active
                          ? "bg-[var(--range-surface)] text-[var(--range-text)]"
                          : "bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      ${preset}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Exact Net Risk vs Max Upside Breakdown */}
            <div className="border-t border-b border-[var(--border-hairline)] py-3 space-y-2 text-[13px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">
                  Total outlay (<span translate="no">{usdcSymbol}</span>)
                </span>
                <span className="font-mono-num font-medium text-[var(--ink-primary)]">
                  {formatUsdPrecise(quote.totalCostUsdc)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">
                  Guaranteed floor (always returned)
                </span>
                <span className="font-mono-num text-[var(--ink-secondary)]">
                  {formatUsdPrecise(quote.guaranteedFloorUsdc)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">
                  Exact net capital at risk
                </span>
                <span className="font-mono-num font-medium text-[var(--no-text)]">
                  {formatUsdPrecise(quote.maxNetRiskUsdc)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--border-hairline)]">
                <span className="text-[var(--ink-primary)] font-medium">
                  Max corridor profit
                </span>
                <span className="font-mono-num font-semibold text-[var(--yes-text)]">
                  +{formatUsdPrecise(quote.maxNetProfitUsdc)}{" "}
                  <span className="text-xs font-normal">
                    ({quote.rangeMultiplier.toFixed(2)}× risk)
                  </span>
                </span>
              </div>
            </div>

            {!quote.isArbSafe && unitsUsdc > 0 && (
              <div className="rounded-lg bg-[var(--yield-caution-bg)] border border-[var(--yield-caution-border)] px-3 py-2 flex items-start gap-2 text-xs text-[var(--yield-caution-text)]">
                <AlertTriangle
                  className="w-3.5 h-3.5 shrink-0 mt-0.5"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>
                  {!quote.priceMonotonicityValid
                    ? "Pool strike odds are currently inverted (K₁ YES ≤ K₂ YES). Inspect legs individually."
                    : "Slippage + fees push corridor cost above $2/unit max payout. Reduce unit size."}
                </span>
              </div>
            )}
          </div>

          {/* Atomic Execution CTA & Status */}
          <div className="space-y-2.5">
            {isRealWalletConnected ? (
              <button
                type="button"
                disabled={
                  isSubmitting ||
                  unitsUsdc <= 0 ||
                  !quote.isArbSafe ||
                  !hasEnoughBalance
                }
                onClick={() => void handleExecuteAtomicRange()}
                className="btn-crisp h-11 w-full px-4 rounded-lg bg-[var(--yes)] hover:bg-[var(--yes-hover)] text-[#090b0f] text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
              >
                {isSubmitting ? (
                  <>
                    <Loader2
                      className="w-4 h-4 motion-safe:animate-spin"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span>Executing atomic 2-leg tx…</span>
                  </>
                ) : pairNetwork !== network ? (
                  <span>
                    Switch to {pairNetwork === "devnet" ? "Devnet" : "Mainnet"}{" "}
                    to Execute
                  </span>
                ) : !hasEnoughBalance ? (
                  <span>
                    Insufficient {usdcSymbol} ({formatCtaAmount(quote.totalCostUsdc)} needed)
                  </span>
                ) : (
                  <span>
                    Execute Range · {formatCtaAmount(quote.totalCostUsdc)} → Win{" "}
                    {formatCompactUsd(quote.rangeWinPayoutUsdc)}
                  </span>
                )}
              </button>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={login}
                  className="btn-crisp h-11 w-full px-4 rounded-lg bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-ink)] text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                >
                  Connect wallet for atomic range
                </button>
                {onOpenArena && (
                  <button
                    type="button"
                    onClick={() => onOpenArena(activePair.lowMarket.id, "YES")}
                    className="btn-crisp h-9 w-full px-3 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center justify-center gap-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                  >
                    <span>Inspect {activePair.strikeLowText} leg in Arena</span>
                    <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            {status && (
              <div
                role="status"
                className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs font-mono-num ${
                  status.tone === "success"
                    ? "bg-[var(--yes-muted)] border-[var(--yes-border)] text-[var(--yes-text)]"
                    : status.tone === "error"
                      ? "bg-[var(--no-muted)] border-[var(--no-border)] text-[var(--no-text)]"
                      : "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0 truncate">
                  {status.tone === "pending" ? (
                    <Loader2
                      className="w-3.5 h-3.5 motion-safe:animate-spin shrink-0 text-[var(--accent-primary)]"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  ) : status.tone === "error" ? (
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
                  <span className="truncate">{status.message}</span>
                </span>
                {status.txUrl && (
                  <a
                    href={status.txUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 shrink-0 font-sans font-medium underline underline-offset-2 hover:opacity-80"
                  >
                    <span>Solscan</span>
                    <ExternalLink className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
