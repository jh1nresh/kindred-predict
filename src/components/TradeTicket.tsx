"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { KindredMarket, PREDICT_PROGRAM_ID } from "@/data/markets";
import { TeamBadge } from "./MarketAvatar";
import {
  formatCompactUsd,
  formatCtaAmount,
  formatProbCents,
  formatShares,
  formatSignedCentsDelta,
  formatSignedUsd,
  formatUsdPrecise,
  safeNumber,
  safeProb,
} from "@/lib/format";
import { dynamicLiquidity, quoteBuyOutcome } from "@/lib/pm-amm";
import {
  buildDepositLiquidityTransaction,
  buildSwapTransaction,
  decodePmAmmError,
} from "@/lib/pm-amm-onchain";
import {
  PM_AMM_SWAP_FEE_BPS,
  solscanTxUrl,
  type SolanaNetwork,
} from "@/lib/solana-config";
import {
  computeWinPayoff,
  type FreePredictionCall,
  type StreakStats,
} from "@/lib/predictions";
import { useKindredWallet } from "./KindredWalletProvider";
import { ShareSlipButton } from "./ShareSlipButton";

export interface UserPosition {
  id?: string;
  marketId: string;
  question: string;
  side: "YES" | "NO";
  shares: number;
  costUsdc: number;
  avgPrice: number;
  isOnchain?: boolean;
  txSignature?: string;
  network?: SolanaNetwork;
  costBasisUnknown?: boolean;
}

interface TradeTicketProps {
  market: KindredMarket;
  selectedSide: "YES" | "NO";
  initialStake?: number;
  onSelectSide: (s: "YES" | "NO") => void;
  onExecuteTrade: (params: {
    side: "YES" | "NO";
    usdcIn: number;
    sharesOut: number;
    newYesProb: number;
    avgPrice: number;
    txSignature?: string;
    isOnchainExecution?: boolean;
  }) => void;
  onPlaceFreeCall?: (market: KindredMarket, side: "YES" | "NO") => FreePredictionCall;
  positions: UserPosition[];
  freeCalls?: FreePredictionCall[];
  streakStats?: StreakStats;
}

type TicketTab = "buy" | "sell" | "liquidity";

interface TicketStatus {
  message: string;
  tone: "yes" | "no" | "neutral" | "pending" | "error";
  txUrl?: string;
}

function formatFriendlySolanaError(err: unknown): string {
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
    lower.includes("min_output") ||
    lower.includes("exceeded")
  ) {
    return "Slippage exceeded. Retry with a fresh quote.";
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
    return "Market closed. Swaps unavailable.";
  }

  return raw;
}

export function TradeTicket({
  market,
  selectedSide,
  initialStake,
  onSelectSide,
  onExecuteTrade,
  onPlaceFreeCall,
  positions,
  freeCalls = [],
  streakStats,
}: TradeTicketProps) {
  const {
    authenticated,
    privyEnabled,
    walletMode,
    address,
    network,
    onchainUsdcBalance,
    usdcBalance,
    demoUsdcBalance,
    login,
    signAndSendTransaction,
    refreshBalances,
  } = useKindredWallet();

  const [ticketTab, setTicketTab] = useState<TicketTab>("buy");
  const [amountStr, setAmountStr] = useState<string>(() =>
    initialStake && Number.isFinite(initialStake) && initialStake > 0
      ? String(initialStake)
      : "25"
  );
  const [lpAmountStr, setLpAmountStr] = useState<string>("100");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [status, setStatus] = useState<TicketStatus | null>(null);
  const [lastSlip, setLastSlip] = useState<{
    side: "YES" | "NO";
    entrySideProb: number;
    stakeUsdc?: number;
    payoutUsdc?: number;
    isFreeCall: boolean;
  } | null>(null);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    };
  }, []);

  const marketNetwork = market.onchainNetwork ?? network;
  const isLiveOnchain = Boolean(
    market.isOnchain &&
      market.onchainMarketPda &&
      authenticated &&
      walletMode !== "demo" &&
      address
  );
  const usdcSymbol =
    isLiveOnchain && marketNetwork === "devnet" ? "mUSDC" : "USDC";

  const safeBalance = isLiveOnchain
    ? Math.max(0, safeNumber(onchainUsdcBalance ?? usdcBalance, 0))
    : authenticated
      ? Math.max(0, safeNumber(demoUsdcBalance, 0))
      : 0;
  const safeYes = safeProb(market.yesProb, 0.5);
  const safeFeeBps = market.isOnchain
    ? PM_AMM_SWAP_FEE_BPS
    : safeNumber(market.feeBps, 35);
  const usdcIn = Math.max(0, Number.parseFloat(amountStr) || 0);
  const lpUsdcIn = Math.max(0, Number.parseFloat(lpAmountStr) || 0);

  const activeL = dynamicLiquidity(
    market.initialL,
    market.remainingSec,
    market.totalDurationSec
  );

  const quote = useMemo(
    () =>
      quoteBuyOutcome({
        side: selectedSide,
        usdcIn,
        currentYesProb: safeYes,
        activeL,
        feeBps: safeFeeBps,
      }),
    [selectedSide, usdcIn, safeYes, activeL, safeFeeBps]
  );

  const yesCents = (safeYes * 100).toFixed(1);
  const noCents = ((1 - safeYes) * 100).toFixed(1);
  const sideProb = selectedSide === "YES" ? safeYes : 1 - safeYes;
  const sideMult = `${Math.min(99, 1 / Math.max(0.01, sideProb)).toFixed(2)}×`;
  const payoff = computeWinPayoff(usdcIn, quote.sharesOut);
  const openMarketCall = useMemo(
    () => freeCalls.find((c) => c.marketId === market.id && c.status === "open"),
    [freeCalls, market.id]
  );

  const marketPositions = useMemo(
    () => positions.filter((p) => p.marketId === market.id),
    [positions, market.id]
  );

  const totalUnrealizedPnl = useMemo(
    () =>
      marketPositions.reduce((acc, pos) => {
        const mark = pos.side === "YES" ? safeYes : 1 - safeYes;
        return acc + (pos.shares * mark - pos.costUsdc);
      }, 0),
    [marketPositions, safeYes]
  );

  const showStatus = (
    next: TicketStatus,
    autoClearMs: number | null = 4500
  ) => {
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    setStatus(next);
    if (autoClearMs !== null) {
      statusTimerRef.current = setTimeout(() => {
        setStatus((curr) => (curr?.message === next.message ? null : curr));
      }, autoClearMs);
    }
  };

  const handleBuy = async () => {
    if (!authenticated) {
      login();
      return;
    }
    if (isSubmitting || usdcIn <= 0 || usdcIn > safeBalance) return;

    if (isLiveOnchain && market.onchainMarketPda && address) {
      setIsSubmitting(true);
      showStatus(
        { message: "Confirming on Solana…", tone: "pending" },
        null
      );

      try {
        const built = await buildSwapTransaction({
          network: marketNetwork,
          marketPda: market.onchainMarketPda,
          userPubkey: address,
          side: selectedSide,
          direction: "buy",
          amountUsdcOrShares: usdcIn,
        });

        const signature = await signAndSendTransaction(built.transaction);
        await refreshBalances();

        const filledShares =
          built.estimatedOutput > 0 ? built.estimatedOutput : quote.sharesOut;
        onExecuteTrade({
          side: selectedSide,
          usdcIn,
          sharesOut: filledShares,
          newYesProb: quote.newYesProb,
          avgPrice: quote.avgPrice,
          txSignature: signature,
          isOnchainExecution: true,
        });
        setLastSlip({
          side: selectedSide,
          entrySideProb: quote.avgPrice,
          stakeUsdc: usdcIn,
          payoutUsdc: filledShares,
          isFreeCall: false,
        });

        showStatus(
          {
            message: "Confirmed",
            tone: selectedSide === "YES" ? "yes" : "no",
            txUrl: solscanTxUrl(signature, marketNetwork),
          },
          15_000
        );
      } catch (err) {
        showStatus(
          {
            message: formatFriendlySolanaError(err),
            tone: "error",
          },
          7000
        );
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    onExecuteTrade({
      side: selectedSide,
      usdcIn,
      sharesOut: quote.sharesOut,
      newYesProb: quote.newYesProb,
      avgPrice: quote.avgPrice,
      isOnchainExecution: false,
    });
    setLastSlip({
      side: selectedSide,
      entrySideProb: quote.avgPrice,
      stakeUsdc: usdcIn,
      payoutUsdc: quote.sharesOut,
      isFreeCall: false,
    });

    const sideLabel = selectedSide === "YES" ? "Yes" : "No";
    showStatus({
      message: `Filled ${formatShares(quote.sharesOut, 1)} ${sideLabel} at ${(quote.avgPrice * 100).toFixed(1)}¢`,
      tone: selectedSide === "YES" ? "yes" : "no",
    });
  };

  const handleFreeCall = () => {
    if (!onPlaceFreeCall) return;
    const locked = onPlaceFreeCall(market, selectedSide);
    const lockedSideProb =
      selectedSide === "YES" ? locked.entryProb : 1 - locked.entryProb;
    setLastSlip({
      side: selectedSide,
      entrySideProb: lockedSideProb,
      isFreeCall: true,
    });
    showStatus({
      message: `Locked ${selectedSide === "YES" ? "Yes" : "No"} at ${(lockedSideProb * 100).toFixed(1)}¢ · Tracking live`,
      tone: selectedSide === "YES" ? "yes" : "no",
    });
  };

  const handleSellPosition = async (pos: UserPosition) => {
    if (isLiveOnchain && market.onchainMarketPda && address) {
      if (isSubmitting) return;
      setIsSubmitting(true);
      showStatus(
        { message: "Confirming on Solana…", tone: "pending" },
        null
      );
      try {
        const built = await buildSwapTransaction({
          network: marketNetwork,
          marketPda: market.onchainMarketPda,
          userPubkey: address,
          side: pos.side,
          direction: "sell",
          amountUsdcOrShares: pos.shares,
        });
        const signature = await signAndSendTransaction(built.transaction);
        await refreshBalances();
        showStatus(
          {
            message: "Confirmed",
            tone: "neutral",
            txUrl: solscanTxUrl(signature, marketNetwork),
          },
          15_000
        );
      } catch (err) {
        showStatus(
          {
            message: formatFriendlySolanaError(err),
            tone: "error",
          },
          7000
        );
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    const mark = pos.side === "YES" ? safeYes : 1 - safeYes;
    const feeRate = safeFeeBps / 10000;
    const estProceeds = pos.shares * mark * (1 - feeRate);
    showStatus({
      message: `Exit quote: ${formatShares(pos.shares, 1)} ${pos.side === "YES" ? "Yes" : "No"} ≈ ${formatUsdPrecise(estProceeds)} ${usdcSymbol}`,
      tone: "neutral",
    });
  };

  const handleLiquidityAction = async () => {
    if (isLiveOnchain && market.onchainMarketPda && address) {
      if (isSubmitting || lpUsdcIn <= 0 || lpUsdcIn > safeBalance) return;
      setIsSubmitting(true);
      showStatus(
        { message: "Confirming on Solana…", tone: "pending" },
        null
      );
      try {
        const tx = await buildDepositLiquidityTransaction({
          network: marketNetwork,
          marketPda: market.onchainMarketPda,
          userPubkey: address,
          amountUsdc: lpUsdcIn,
        });
        const signature = await signAndSendTransaction(tx);
        await refreshBalances();
        showStatus(
          {
            message: "Confirmed",
            tone: "yes",
            txUrl: solscanTxUrl(signature, marketNetwork),
          },
          15_000
        );
      } catch (err) {
        showStatus(
          {
            message: formatFriendlySolanaError(err),
            tone: "error",
          },
          7000
        );
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    showStatus({
      message: `LP quote: ${formatCtaAmount(lpUsdcIn)} adds ${poolSharePct.toFixed(2)}% pool share`,
      tone: "neutral",
    });
  };

  const presets = [
    { label: "$1", value: 1 },
    { label: "$5", value: 5 },
    { label: "$25", value: 25 },
    { label: "$100", value: 100 },
  ];

  const poolSharePct =
    activeL + lpUsdcIn > 0
      ? Math.min(100, (lpUsdcIn / (activeL + lpUsdcIn)) * 100)
      : lpUsdcIn > 0
        ? 100
        : 0;

  const renderStatusSlot = (fallbackLeft: React.ReactNode, fallbackRight: React.ReactNode) => (
    <div className="h-9 flex items-center" aria-live="polite" aria-atomic="true">
      {status ? (
        <div
          role="status"
          title={status.message}
          className={`toast-enter w-full h-9 flex items-center justify-between gap-2 px-3 rounded-lg border text-[13px] font-mono-num ${
            status.tone === "yes"
              ? "bg-[var(--yes-muted)] border-[var(--yes-border)] text-[var(--yes-text)]"
              : status.tone === "no" || status.tone === "error"
                ? "bg-[var(--no-muted)] border-[var(--no-border)] text-[var(--no-text)]"
                : "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
          }`}
        >
          <span className="inline-flex items-center gap-2 min-w-0 truncate">
            {status.tone === "pending" ? (
              <Loader2 className="w-4 h-4 motion-safe:animate-spin shrink-0 text-[var(--accent-primary)]" strokeWidth={1.5} aria-hidden="true" />
            ) : status.tone === "error" ? (
              <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            )}
            <span className="truncate">{status.message}</span>
          </span>

          {status.txUrl && (
            <a
              href={status.txUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 shrink-0 font-sans font-medium underline underline-offset-2 hover:opacity-80 rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
            >
              <span>Solscan</span>
              <ExternalLink className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
            </a>
          )}
        </div>
      ) : (
        <div className="w-full flex items-center justify-between gap-2 text-[13px] font-mono-num text-[var(--ink-muted)]">
          {fallbackLeft}
          {fallbackRight}
        </div>
      )}
    </div>
  );

  return (
    <aside className="space-y-4 lg:sticky lg:top-20">
      <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden">
        {/* Underline Ticket Tabs: Buy · Sell · Liquidity + Quiet Execution Mode Indicator */}
        <div className="px-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Order ticket mode"
            className="flex items-center gap-5"
          >
            {(
              [
                { id: "buy", label: "Buy" },
                { id: "sell", label: "Sell" },
                { id: "liquidity", label: "Liquidity" },
              ] as const
            ).map((tab) => {
              const active = ticketTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTicketTab(tab.id)}
                  className={`py-3 text-sm font-medium border-b-2 transition-colors duration-150 rounded-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                    active
                      ? "border-[var(--ink-primary)] text-[var(--ink-primary)]"
                      : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {isLiveOnchain ? (
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--yes-text)] whitespace-nowrap shrink-0">
              <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[var(--yes)]" />
              <span>On-chain</span>
            </span>
          ) : (
            <span
              title={
                market.isOnchain
                  ? "Connect a Privy or Phantom Solana wallet to trade this pool live on-chain"
                  : "Simulated paper execution on live market odds"
              }
              className="text-[13px] font-medium text-[var(--ink-muted)] whitespace-nowrap shrink-0"
            >
              Paper mode
            </span>
          )}
        </div>

        {/* BUY TAB */}
        {ticketTab === "buy" && (
          <div className="p-4 space-y-4 min-h-104 flex flex-col justify-between">
            {/* Crisp Binary Outcome Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[13px] text-[var(--ink-muted)]">
                <span>Outcome</span>
                <span className="font-mono-num">1 share pays $1.00</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onSelectSide("YES")}
                  aria-pressed={selectedSide === "YES"}
                  className={`btn-crisp min-w-0 overflow-hidden rounded-lg p-3 text-left border focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                    selectedSide === "YES"
                      ? "bg-[var(--yes-muted)] border-[var(--yes-border)]"
                      : "bg-[var(--bg-elevated)] border-[var(--border-hairline)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <div
                    className={`flex items-center justify-between gap-1.5 text-[13px] font-medium ${
                      selectedSide === "YES"
                        ? "text-[var(--yes-text)]"
                        : "text-[var(--ink-secondary)]"
                    }`}
                  >
                    <span>Yes</span>
                    {market.liveFeed.kind === "sports" ? (
                      <TeamBadge
                        code={market.liveFeed.homeTeam.code}
                        logoUrl={market.liveFeed.homeTeam.logoUrl}
                        teamColor={market.liveFeed.homeTeam.color}
                        size="xs"
                        variant="crest"
                      />
                    ) : market.liveFeed.kind === "tokens" && !market.isOnchain ? (
                      <TeamBadge
                        code={market.liveFeed.assetA.symbol}
                        logoUrl={market.liveFeed.assetA.logoUrl}
                        size="xs"
                        variant="coin"
                      />
                    ) : null}
                  </div>
                  <div
                    className={`font-mono-num text-xl font-semibold mt-1 ${
                      selectedSide === "YES"
                        ? "text-[var(--yes-text)]"
                        : "text-[var(--ink-primary)]"
                    }`}
                  >
                    {yesCents}¢
                  </div>
                  <div
                    title={market.lambLabel}
                    className="text-[13px] text-[var(--ink-muted)] truncate mt-1"
                  >
                    {market.lambLabel}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onSelectSide("NO")}
                  aria-pressed={selectedSide === "NO"}
                  className={`btn-crisp min-w-0 overflow-hidden rounded-lg p-3 text-left border focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                    selectedSide === "NO"
                      ? "bg-[var(--no-muted)] border-[var(--no-border)]"
                      : "bg-[var(--bg-elevated)] border-[var(--border-hairline)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <div
                    className={`flex items-center justify-between gap-1.5 text-[13px] font-medium ${
                      selectedSide === "NO"
                        ? "text-[var(--no-text)]"
                        : "text-[var(--ink-secondary)]"
                    }`}
                  >
                    <span>No</span>
                    {market.liveFeed.kind === "sports" ? (
                      <TeamBadge
                        code={market.liveFeed.awayTeam.code}
                        logoUrl={market.liveFeed.awayTeam.logoUrl}
                        teamColor={market.liveFeed.awayTeam.color}
                        size="xs"
                        variant="crest"
                      />
                    ) : market.liveFeed.kind === "tokens" && !market.isOnchain ? (
                      <TeamBadge
                        code={market.liveFeed.assetB.symbol}
                        logoUrl={market.liveFeed.assetB.logoUrl}
                        size="xs"
                        variant="coin"
                      />
                    ) : null}
                  </div>
                  <div
                    className={`font-mono-num text-xl font-semibold mt-1 ${
                      selectedSide === "NO"
                        ? "text-[var(--no-text)]"
                        : "text-[var(--ink-primary)]"
                    }`}
                  >
                    {noCents}¢
                  </div>
                  <div
                    title={market.wolfLabel}
                    className="text-[13px] text-[var(--ink-muted)] truncate mt-1"
                  >
                    {market.wolfLabel}
                  </div>
                </button>
              </div>
            </div>

            {/* Amount (USDC) Input + Unified 4-Cell Preset Bar */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[13px]">
                <label
                  htmlFor="trade-amount-usdc"
                  className="text-[var(--ink-secondary)]"
                >
                  Amount (<span translate="no">{usdcSymbol}</span>)
                </label>
                <span
                  title={
                    !authenticated
                      ? "Connect wallet to view available balance"
                      : isLiveOnchain
                        ? `$${safeBalance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${usdcSymbol}`
                        : `Paper simulator balance: $${safeBalance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                  }
                  className="font-mono-num text-[var(--ink-muted)] truncate"
                >
                  {!authenticated
                    ? "Connect wallet"
                    : isLiveOnchain
                      ? onchainUsdcBalance === null
                        ? "Syncing…"
                        : `Avail ${formatUsdPrecise(safeBalance)}`
                      : `Paper sim ${formatUsdPrecise(safeBalance)}`}
                </span>
              </div>

              <div className="relative">
                <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono-num text-sm text-[var(--ink-muted)]">
                  $
                </span>
                <input
                  id="trade-amount-usdc"
                  name="tradeAmountUsdc"
                  type="number"
                  inputMode="decimal"
                  enterKeyHint="done"
                  autoComplete="off"
                  spellCheck={false}
                  min={0}
                  step={1}
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  placeholder="0.00…"
                  className="w-full h-11 sm:h-10 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--accent-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 pl-7 pr-16 font-mono-num text-base sm:text-sm font-medium text-[var(--ink-primary)] transition-colors duration-150"
                />
                <span translate="no" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono-num text-[13px] text-[var(--ink-muted)]">
                  {usdcSymbol}
                </span>
              </div>

              <div className="grid grid-cols-4 divide-x divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-lg overflow-hidden bg-[var(--bg-void)]">
                {presets.map((preset) => {
                  const isActive = amountStr === String(preset.value);
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setAmountStr(String(preset.value))}
                      className={`h-10 sm:h-8 font-mono-num text-[13px] font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-primary)] ${
                        isActive
                          ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)]"
                          : "bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quiet Tabular Quote Breakdown */}
            <div className="border-t border-b border-[var(--border-hairline)] py-3 space-y-2 text-[13px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)] shrink-0">Shares</span>
                <span className="font-mono-num text-[var(--ink-primary)] font-medium truncate">
                  {formatShares(quote.sharesOut, 2)} {selectedSide === "YES" ? "Yes" : "No"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)] shrink-0">Avg price</span>
                <span className="font-mono-num text-[var(--ink-secondary)] whitespace-nowrap">
                  {(quote.avgPrice * 100).toFixed(2)}¢
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)] shrink-0">Price impact</span>
                <span
                  className={`font-mono-num whitespace-nowrap ${
                    quote.priceImpactPct >= 2
                      ? "text-[var(--no-text)]"
                      : "text-[var(--ink-secondary)]"
                  }`}
                >
                  +{quote.priceImpactPct.toFixed(2)}%
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)] shrink-0">Active depth L(t)</span>
                <span className="font-mono-num text-[var(--ink-secondary)] whitespace-nowrap">
                  {formatCompactUsd(activeL)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)] shrink-0">
                  {market.isOnchain ? "Protocol fee" : "Fee"}
                </span>
                <span className="font-mono-num text-[var(--ink-secondary)] whitespace-nowrap">
                  {formatUsdPrecise(quote.feeUsdc)} ({(safeFeeBps / 100).toFixed(2)}%)
                </span>
              </div>
              {market.externalRef &&
                Number.isFinite(market.externalRef.yesProb) && (() => {
                  const refProb = Math.min(
                    1,
                    Math.max(0, market.externalRef.yesProb)
                  );
                  const deltaCents = (safeYes - refProb) * 100;
                  const deltaClass =
                    Math.abs(deltaCents) < 0.05
                      ? "text-[var(--ink-muted)]"
                      : deltaCents > 0
                        ? "text-[var(--yes-text)]"
                        : "text-[var(--no-text)]";
                  return (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
                      {market.externalRef.url ? (
                        <a
                          href={market.externalRef.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] shrink-0 rounded-sm transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                        >
                          <span>Polymarket ref</span>
                          <ExternalLink
                            className="w-3 h-3 shrink-0"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        </a>
                      ) : (
                        <span className="text-[var(--ink-muted)] shrink-0">
                          Polymarket ref
                        </span>
                      )}
                      <span className="font-mono-num text-[var(--ink-secondary)] whitespace-nowrap">
                        {formatProbCents(refProb)}{" "}
                        <span className={deltaClass}>
                          (Δ {formatSignedCentsDelta(deltaCents)})
                        </span>
                      </span>
                    </div>
                  );
                })()}
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[var(--ink-primary)] font-medium shrink-0">
                  To win
                </span>
                <span
                  className={`font-mono-num font-medium truncate ${
                    selectedSide === "YES"
                      ? "text-[var(--yes-text)]"
                      : "text-[var(--no-text)]"
                  }`}
                >
                  {formatUsdPrecise(payoff.payoutUsdc)} (+{formatUsdPrecise(payoff.profitUsdc)} · +{Math.min(9999, payoff.roiPct).toFixed(0)}%)
                </span>
              </div>
            </div>

            {/* Decisive 44px CTA Button + Zero-Wall Free Call when Disconnected */}
            <div className="space-y-2">
              <button
                type="button"
                onClick={handleBuy}
                disabled={
                  isSubmitting ||
                  (authenticated && (usdcIn <= 0 || usdcIn > safeBalance))
                }
                className={`btn-crisp h-11 w-full px-4 truncate rounded-lg text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-1 ${
                  !authenticated
                    ? "bg-[var(--cta-bg)] text-[var(--cta-ink)] hover:bg-[var(--cta-hover)] font-semibold"
                    : selectedSide === "YES"
                      ? "bg-[var(--yes)] text-[#090b0f] hover:bg-[var(--yes-hover)] font-semibold"
                      : "bg-[var(--no)] text-[#ffffff] hover:bg-[var(--no-hover)] font-semibold"
                }`}
              >
                {!authenticated
                  ? privyEnabled
                    ? "Sign in to trade USDC"
                    : "Connect wallet to trade"
                  : isSubmitting
                    ? "Confirming on Solana…"
                    : usdcIn > safeBalance
                      ? `Insufficient ${usdcSymbol}`
                      : selectedSide === "YES"
                        ? `Buy Yes · ${formatCtaAmount(usdcIn)} → Win ${formatCompactUsd(payoff.payoutUsdc)}`
                        : `Buy No · ${formatCtaAmount(usdcIn)} → Win ${formatCompactUsd(payoff.payoutUsdc)}`}
              </button>

              {!authenticated && onPlaceFreeCall && (
                <button
                  type="button"
                  onClick={handleFreeCall}
                  className={`btn-crisp h-10 w-full px-4 rounded-lg border text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                    selectedSide === "YES"
                      ? "bg-[var(--yes-muted)] border-[var(--yes-border)] text-[var(--yes-text)] hover:bg-[#22c55e]/24"
                      : "bg-[var(--no-muted)] border-[var(--no-border)] text-[var(--no-text)] hover:bg-[#f43f5e]/24"
                  }`}
                >
                  <Zap className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                  <span>
                    Call {selectedSide === "YES" ? "Yes" : "No"} · {sideMult} (Free)
                  </span>
                </button>
              )}

              {(lastSlip || openMarketCall) && (() => {
                const slip = lastSlip ?? {
                  side: openMarketCall!.side,
                  entrySideProb:
                    openMarketCall!.side === "YES"
                      ? safeProb(openMarketCall!.entryProb, 0.5)
                      : 1 - safeProb(openMarketCall!.entryProb, 0.5),
                  isFreeCall: true,
                };
                return (
                  <div className="rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] px-3 py-2 flex items-center justify-between gap-2 text-[13px]">
                    <span className="font-mono-num text-[var(--ink-secondary)] truncate">
                      {slip.isFreeCall ? "Call locked" : "Slip ready"} ·{" "}
                      <span
                        className={
                          slip.side === "YES"
                            ? "text-[var(--yes-text)] font-medium"
                            : "text-[var(--no-text)] font-medium"
                        }
                      >
                        {slip.side === "YES" ? "Yes" : "No"} @ {(slip.entrySideProb * 100).toFixed(1)}¢
                      </span>
                    </span>
                    <ShareSlipButton
                      marketId={market.id}
                      question={market.question}
                      side={slip.side}
                      entrySideProb={slip.entrySideProb}
                      stakeUsdc={slip.stakeUsdc}
                      payoutUsdc={slip.payoutUsdc}
                      isFreeCall={slip.isFreeCall}
                      currentStreak={streakStats?.currentStreak}
                      compact
                      showDownload
                    />
                  </div>
                );
              })()}
            </div>

            {/* Fixed-height status / program footer slot (zero layout shift on toast) */}
            {renderStatusSlot(
              <span className="inline-flex items-center gap-2 min-w-0 truncate">
                <ShieldCheck
                  className={`w-4 h-4 shrink-0 ${
                    isLiveOnchain
                      ? "text-[var(--yes-text)]"
                      : "text-[var(--ink-muted)]"
                  }`}
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span className="truncate">
                  <span translate="no">PREDICT</span> pm-AMM · {marketNetwork === "devnet" ? "Devnet" : "Mainnet"}
                </span>
              </span>,
              <span className="shrink-0" translate="no" title={PREDICT_PROGRAM_ID}>
                {PREDICT_PROGRAM_ID.slice(0, 4)}…{PREDICT_PROGRAM_ID.slice(-4)}
              </span>
            )}
          </div>
        )}

        {/* SELL TAB */}
        {ticketTab === "sell" && (
          <div className="p-4 space-y-4 text-[13px] min-h-104 flex flex-col justify-between">
            {marketPositions.length === 0 ? (
              <div className="py-4 space-y-3">
                <div className="text-sm font-medium text-[var(--ink-primary)]">
                  No open position in this market
                </div>
                <p className="text-[13px] text-[var(--ink-muted)] leading-relaxed">
                  Shares purchased in this arena appear here for secondary exit against the live pm-AMM pool before settlement.
                </p>
                <button
                  type="button"
                  onClick={() => setTicketTab("buy")}
                  className="btn-crisp h-10 w-full rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-sm font-medium text-[var(--ink-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                >
                  Switch to Buy
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-[var(--ink-muted)] leading-relaxed">
                  {isLiveOnchain
                    ? "Select an open lot below to execute an on-chain pm-AMM exit swap."
                    : "Select an open lot below to preview an instant pm-AMM exit at current mark odds."}
                </p>
                <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-lg overflow-hidden bg-[var(--bg-void)]">
                  {marketPositions.map((pos, idx) => {
                    const mark = pos.side === "YES" ? safeYes : 1 - safeYes;
                    const proceeds =
                      pos.shares * mark * (1 - safeFeeBps / 10000);
                    return (
                      <div
                        key={idx}
                        className="p-3 flex items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5 font-mono-num min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`font-sans font-medium ${
                                pos.side === "YES"
                                  ? "text-[var(--yes-text)]"
                                  : "text-[var(--no-text)]"
                              }`}
                            >
                              {pos.side === "YES" ? "Yes" : "No"}
                            </span>
                            <span className="text-[var(--ink-primary)] truncate">
                              {formatShares(pos.shares, 1)} sh
                            </span>
                          </div>
                          <div className="text-[var(--ink-muted)] truncate">
                            Mark {(mark * 100).toFixed(1)}¢ · Est {formatUsdPrecise(proceeds)}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => void handleSellPosition(pos)}
                          className="btn-crisp h-10 sm:h-8 px-3 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[13px] font-medium text-[var(--ink-primary)] shrink-0 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                        >
                          {isLiveOnchain ? "Sell on-chain" : "Preview exit"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {renderStatusSlot(
              <span>Secondary pm-AMM exit</span>,
              <span>{(safeFeeBps / 100).toFixed(2)}% fee</span>
            )}
          </div>
        )}

        {/* LIQUIDITY TAB */}
        {ticketTab === "liquidity" && (
          <div className="p-4 space-y-4 text-[13px] min-h-104 flex flex-col justify-between">
            <div className="space-y-4">
              <p className="text-[var(--ink-secondary)] leading-relaxed">
                Dynamic pm-AMM decays active depth with{" "}
                <span className="font-mono-num text-[var(--ink-primary)]">
                  L₀√((T − t)/(T − t₀))
                </span>{" "}
                so passive LPs earn uniform swap fees into expiry without terminal LVR drain.
              </p>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="lp-deposit-usdc"
                    className="text-[var(--ink-secondary)]"
                  >
                    Deposit (<span translate="no">{usdcSymbol}</span>)
                  </label>
                  <span className="font-mono-num text-[var(--ink-muted)]">
                    Pool share {poolSharePct.toFixed(2)}%
                  </span>
                </div>
                <div className="relative">
                  <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono-num text-sm text-[var(--ink-muted)]">
                    $
                  </span>
                  <input
                    id="lp-deposit-usdc"
                    name="lpDepositUsdc"
                    type="number"
                    inputMode="decimal"
                    enterKeyHint="done"
                    autoComplete="off"
                    spellCheck={false}
                    min={0}
                    step={50}
                    value={lpAmountStr}
                    onChange={(e) => setLpAmountStr(e.target.value)}
                    placeholder="100.00…"
                    className="w-full h-11 sm:h-10 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--accent-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 pl-7 pr-16 font-mono-num text-base sm:text-sm font-medium text-[var(--ink-primary)] transition-colors duration-150"
                  />
                  <span translate="no" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono-num text-[13px] text-[var(--ink-muted)]">
                    {usdcSymbol}
                  </span>
                </div>
              </div>

              <div className="border-t border-b border-[var(--border-hairline)] py-3 space-y-2 font-mono-num">
                <div className="flex justify-between">
                  <span className="font-sans text-[var(--ink-muted)]">Initial depth L₀</span>
                  <span className="text-[var(--ink-primary)]">
                    {formatCompactUsd(market.initialL)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-[var(--ink-muted)]">Active depth L(t)</span>
                  <span className="text-[var(--accent-primary)] font-medium">
                    {formatCompactUsd(activeL)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-[var(--ink-muted)]">Swap fee tier</span>
                  <span className="text-[var(--ink-primary)]">
                    {(safeFeeBps / 100).toFixed(2)}%
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={
                  isSubmitting ||
                  (isLiveOnchain && (lpUsdcIn <= 0 || lpUsdcIn > safeBalance))
                }
                onClick={() => void handleLiquidityAction()}
                className="btn-crisp h-11 w-full rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-sm font-medium text-[var(--ink-primary)] disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
              >
                {isSubmitting
                  ? "Confirming on Solana…"
                  : isLiveOnchain
                    ? `Deposit ${formatCtaAmount(lpUsdcIn)} on Solana`
                    : "Preview LP deposit"}
              </button>
            </div>

            {renderStatusSlot(
              <span>LP protection invariant</span>,
              <span>Uniform LVR</span>
            )}
          </div>
        )}
      </div>

      {/* YOUR POSITIONS TABLE */}
      {marketPositions.length > 0 && (
        <section
          aria-label="Your positions"
          className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between text-[13px]">
            <span className="font-medium text-[var(--ink-primary)]">
              Your positions
            </span>
            <span
              className={`font-mono-num font-medium ${
                totalUnrealizedPnl >= 0
                  ? "text-[var(--yes-text)]"
                  : "text-[var(--no-text)]"
              }`}
            >
              {formatSignedUsd(totalUnrealizedPnl)}
            </span>
          </div>

          <div className="px-4 py-1 overflow-x-auto">
            <table className="w-full table-fixed text-[13px] border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--ink-muted)]">
                  <th className="py-2 text-left font-normal w-14">Side</th>
                  <th className="py-2 text-right font-normal">Shares</th>
                  <th className="py-2 text-right font-normal w-16">Avg</th>
                  <th className="py-2 text-right font-normal w-20">PnL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] font-mono-num">
                {marketPositions.map((pos, idx) => {
                  const mark = pos.side === "YES" ? safeYes : 1 - safeYes;
                  const pnl = pos.shares * mark - pos.costUsdc;
                  return (
                    <tr key={idx}>
                      <td className="py-2.5 text-left font-sans">
                        <span
                          className={`font-medium ${
                            pos.side === "YES"
                              ? "text-[var(--yes-text)]"
                              : "text-[var(--no-text)]"
                          }`}
                        >
                          {pos.side === "YES" ? "Yes" : "No"}
                        </span>
                      </td>
                      <td className="py-2.5 text-right text-[var(--ink-primary)] whitespace-nowrap">
                        {formatShares(pos.shares, 1)}
                      </td>
                      <td className="py-2.5 text-right text-[var(--ink-muted)] whitespace-nowrap">
                        {(safeNumber(pos.avgPrice, 0.5) * 100).toFixed(1)}¢
                      </td>
                      <td
                        className={`py-2.5 text-right font-medium whitespace-nowrap ${
                          pnl >= 0
                            ? "text-[var(--yes-text)]"
                            : "text-[var(--no-text)]"
                        }`}
                      >
                        {formatSignedUsd(pnl)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </aside>
  );
}
