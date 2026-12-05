"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import { KindredMarket, PREDICT_PROGRAM_ID } from "@/data/markets";
import {
  formatCompactUsd,
  formatCtaAmount,
  formatShares,
  formatSignedUsd,
  formatUsdPrecise,
  safeNumber,
  safeProb,
} from "@/lib/format";
import { dynamicLiquidity, quoteBuyOutcome } from "@/lib/pm-amm";

export interface UserPosition {
  marketId: string;
  question: string;
  side: "YES" | "NO";
  shares: number;
  costUsdc: number;
  avgPrice: number;
}

interface TradeTicketProps {
  market: KindredMarket;
  selectedSide: "YES" | "NO";
  onSelectSide: (s: "YES" | "NO") => void;
  usdcBalance: number;
  walletConnected: boolean;
  network: "devnet" | "mainnet";
  onConnectWallet: () => void;
  onExecuteTrade: (params: {
    side: "YES" | "NO";
    usdcIn: number;
    sharesOut: number;
    newYesProb: number;
    avgPrice: number;
  }) => void;
  positions: UserPosition[];
}

type TicketTab = "buy" | "sell" | "liquidity";

export function TradeTicket({
  market,
  selectedSide,
  onSelectSide,
  usdcBalance,
  walletConnected,
  network,
  onConnectWallet,
  onExecuteTrade,
  positions,
}: TradeTicketProps) {
  const [ticketTab, setTicketTab] = useState<TicketTab>("buy");
  const [amountStr, setAmountStr] = useState<string>("250");
  const [lpAmountStr, setLpAmountStr] = useState<string>("1000");
  const [toast, setToast] = useState<{
    message: string;
    tone: "yes" | "no" | "neutral";
  } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const safeBalance = Math.max(0, safeNumber(usdcBalance, 0));
  const safeYes = safeProb(market.yesProb, 0.5);
  const safeFeeBps = safeNumber(market.feeBps, 35);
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

  const showToast = (message: string, tone: "yes" | "no" | "neutral") => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, tone });
    toastTimerRef.current = setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 4500);
  };

  const handleBuy = () => {
    if (!walletConnected) {
      onConnectWallet();
      return;
    }
    if (usdcIn <= 0 || usdcIn > safeBalance) return;

    onExecuteTrade({
      side: selectedSide,
      usdcIn,
      sharesOut: quote.sharesOut,
      newYesProb: quote.newYesProb,
      avgPrice: quote.avgPrice,
    });

    const sideLabel = selectedSide === "YES" ? "Yes" : "No";
    showToast(
      `Filled ${formatShares(quote.sharesOut, 1)} ${sideLabel} at ${(quote.avgPrice * 100).toFixed(1)}¢`,
      selectedSide === "YES" ? "yes" : "no"
    );
  };

  const handleSimulateSell = (pos: UserPosition) => {
    const mark = pos.side === "YES" ? safeYes : 1 - safeYes;
    const feeRate = safeFeeBps / 10000;
    const estProceeds = pos.shares * mark * (1 - feeRate);
    showToast(
      `Exit quote: ${formatShares(pos.shares, 1)} ${pos.side === "YES" ? "Yes" : "No"} ≈ ${formatUsdPrecise(estProceeds)} USDC`,
      "neutral"
    );
  };

  const presets = [
    { label: "$50", value: 50 },
    { label: "$250", value: 250 },
    { label: "$1,000", value: 1000 },
    { label: "Max", value: Math.floor(safeBalance) },
  ];

  const poolSharePct =
    activeL + lpUsdcIn > 0
      ? Math.min(100, (lpUsdcIn / (activeL + lpUsdcIn)) * 100)
      : lpUsdcIn > 0
        ? 100
        : 0;

  return (
    <aside className="space-y-4 lg:sticky lg:top-20">
      <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden">
        {/* Underline Ticket Tabs: Buy · Sell · Liquidity */}
        <div
          role="tablist"
          aria-label="Order ticket mode"
          className="px-4 border-b border-[var(--border-hairline)] flex items-center gap-6"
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
                className={`py-3 text-sm font-medium border-b-2 transition-colors duration-150 ${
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

        {/* BUY TAB */}
        {ticketTab === "buy" && (
          <div className="p-4 space-y-4 min-h-104 flex flex-col justify-between">
            {/* Crisp Binary Outcome Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
                <span>Outcome</span>
                <span className="font-mono tabular-nums">1 share pays $1.00</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onSelectSide("YES")}
                  aria-pressed={selectedSide === "YES"}
                  className={`btn-crisp min-w-0 overflow-hidden rounded-lg p-3 text-left border focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] ${
                    selectedSide === "YES"
                      ? "bg-[var(--yes-muted)] border-[var(--yes-border)]"
                      : "bg-[var(--bg-elevated)] border-[var(--border-hairline)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <div
                    className={`text-xs font-medium ${
                      selectedSide === "YES"
                        ? "text-[var(--yes-text)]"
                        : "text-[var(--ink-secondary)]"
                    }`}
                  >
                    Yes
                  </div>
                  <div
                    className={`font-mono-num text-xl font-medium mt-1 ${
                      selectedSide === "YES"
                        ? "text-[var(--yes-text)]"
                        : "text-[var(--ink-primary)]"
                    }`}
                  >
                    {yesCents}¢
                  </div>
                  <div
                    title={market.lambLabel}
                    className="text-xs text-[var(--ink-muted)] truncate mt-1"
                  >
                    {market.lambLabel}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onSelectSide("NO")}
                  aria-pressed={selectedSide === "NO"}
                  className={`btn-crisp min-w-0 overflow-hidden rounded-lg p-3 text-left border focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] ${
                    selectedSide === "NO"
                      ? "bg-[var(--no-muted)] border-[var(--no-border)]"
                      : "bg-[var(--bg-elevated)] border-[var(--border-hairline)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <div
                    className={`text-xs font-medium ${
                      selectedSide === "NO"
                        ? "text-[var(--no-text)]"
                        : "text-[var(--ink-secondary)]"
                    }`}
                  >
                    No
                  </div>
                  <div
                    className={`font-mono-num text-xl font-medium mt-1 ${
                      selectedSide === "NO"
                        ? "text-[var(--no-text)]"
                        : "text-[var(--ink-primary)]"
                    }`}
                  >
                    {noCents}¢
                  </div>
                  <div
                    title={market.wolfLabel}
                    className="text-xs text-[var(--ink-muted)] truncate mt-1"
                  >
                    {market.wolfLabel}
                  </div>
                </button>
              </div>
            </div>

            {/* Amount (USDC) Input + Unified 4-Cell Preset Bar */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor="trade-amount-usdc"
                  className="text-[var(--ink-secondary)]"
                >
                  Amount (USDC)
                </label>
                <span
                  title={`$${safeBalance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`}
                  className="font-mono-num text-[var(--ink-muted)] truncate"
                >
                  Avail{" "}
                  {safeBalance >= 1_000_000
                    ? formatCompactUsd(safeBalance)
                    : `$${safeBalance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                </span>
              </div>

              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-[var(--ink-muted)]">
                  $
                </span>
                <input
                  id="trade-amount-usdc"
                  type="number"
                  inputMode="decimal"
                  enterKeyHint="done"
                  min={0}
                  step={10}
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  placeholder="0.00"
                  className="w-full h-11 sm:h-10 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] focus:outline-none pl-7 pr-14 font-mono-num text-base sm:text-sm font-medium text-[var(--ink-primary)] transition-colors duration-150"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-xs text-[var(--ink-muted)]">
                  USDC
                </span>
              </div>

              <div className="grid grid-cols-4 divide-x divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-lg overflow-hidden bg-[var(--bg-void)]">
                {presets.map((preset) => {
                  const isActive = amountStr === String(preset.value);
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setAmountStr(String(preset.value))}
                      className={`h-10 sm:h-8 font-mono-num text-xs font-medium transition-colors duration-150 ${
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
            <div className="border-t border-b border-[var(--border-hairline)] py-3 space-y-2 text-xs">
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
                <span className="text-[var(--ink-muted)] shrink-0">Fee</span>
                <span className="font-mono-num text-[var(--ink-secondary)] whitespace-nowrap">
                  {formatUsdPrecise(quote.feeUsdc)} ({(safeFeeBps / 100).toFixed(2)}%)
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[var(--ink-primary)] font-medium shrink-0">
                  Potential payout
                </span>
                <span
                  className={`font-mono-num font-medium truncate ${
                    selectedSide === "YES"
                      ? "text-[var(--yes-text)]"
                      : "text-[var(--no-text)]"
                  }`}
                >
                  {formatUsdPrecise(quote.maxPayoutUsdc)} (+{Math.min(9999, quote.roiPct).toFixed(0)}%)
                </span>
              </div>
            </div>

            {/* Decisive 44px CTA Button */}
            <button
              type="button"
              onClick={handleBuy}
              disabled={walletConnected && (usdcIn <= 0 || usdcIn > safeBalance)}
              className={`btn-crisp h-11 w-full px-4 truncate rounded-lg text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] ${
                !walletConnected
                  ? "bg-[#eef1f7] text-[#0b0d13] hover:bg-[#dfe4ee]"
                  : selectedSide === "YES"
                    ? "bg-[var(--yes)] text-[#0b0d13] hover:bg-[#34c796]"
                    : "bg-[var(--no)] text-[#eef1f7] hover:bg-[#ea6070]"
              }`}
            >
              {!walletConnected
                ? "Connect wallet"
                : usdcIn > safeBalance
                  ? "Insufficient USDC"
                  : selectedSide === "YES"
                    ? `Buy Yes — ${formatCtaAmount(usdcIn)}`
                    : `Buy No — ${formatCtaAmount(usdcIn)}`}
            </button>

            {/* Fixed-height status / program footer slot (zero layout shift on toast) */}
            <div className="h-9 flex items-center">
              {toast ? (
                <div
                  role="status"
                  className={`toast-enter w-full h-9 flex items-center gap-2 px-3 rounded-lg border text-xs font-mono-num ${
                    toast.tone === "yes"
                      ? "bg-[var(--yes-muted)] border-[var(--yes-border)] text-[var(--yes-text)]"
                      : toast.tone === "no"
                        ? "bg-[var(--no-muted)] border-[var(--no-border)] text-[var(--no-text)]"
                        : "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                  <span className="truncate">{toast.message}</span>
                </div>
              ) : (
                <div className="w-full flex items-center justify-between text-xs font-mono-num text-[var(--ink-muted)]">
                  <span className="inline-flex items-center gap-2 min-w-0 truncate">
                    <ShieldCheck className="w-4 h-4 text-[var(--ink-muted)] shrink-0" strokeWidth={1.5} />
                    <span className="truncate">
                      PREDICT pm-AMM · {network === "devnet" ? "Devnet" : "Mainnet"}
                    </span>
                  </span>
                  <span className="shrink-0" title={PREDICT_PROGRAM_ID}>
                    {PREDICT_PROGRAM_ID.slice(0, 4)}..{PREDICT_PROGRAM_ID.slice(-4)}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* SELL TAB */}
        {ticketTab === "sell" && (
          <div className="p-4 space-y-4 text-xs min-h-104 flex flex-col justify-between">
            {marketPositions.length === 0 ? (
              <div className="py-4 space-y-3">
                <div className="text-sm font-medium text-[var(--ink-primary)]">
                  No open position in this market
                </div>
                <p className="text-xs text-[var(--ink-muted)] leading-relaxed">
                  Shares purchased in this arena appear here for secondary exit against the live pm-AMM pool before settlement.
                </p>
                <button
                  type="button"
                  onClick={() => setTicketTab("buy")}
                  className="btn-crisp h-10 w-full rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-medium text-[var(--ink-primary)]"
                >
                  Switch to Buy
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-[var(--ink-muted)] leading-relaxed">
                  Select an open lot below to preview an instant pm-AMM exit at current mark odds.
                </p>
                <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-lg overflow-hidden bg-[var(--bg-void)]">
                  {marketPositions.map((pos, idx) => {
                    const mark =
                      pos.side === "YES" ? safeYes : 1 - safeYes;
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
                          onClick={() => handleSimulateSell(pos)}
                          className="btn-crisp h-10 sm:h-8 px-3 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-medium text-[var(--ink-primary)] shrink-0"
                        >
                          Preview exit
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="h-9 flex items-center">
              {toast ? (
                <div
                  role="status"
                  className="toast-enter w-full h-9 flex items-center gap-2 px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono-num text-[var(--ink-primary)]"
                >
                  <CheckCircle2 className="w-4 h-4 text-[var(--yes-text)] shrink-0" strokeWidth={1.5} />
                  <span className="truncate">{toast.message}</span>
                </div>
              ) : (
                <div className="w-full flex items-center justify-between text-xs font-mono-num text-[var(--ink-muted)]">
                  <span>Secondary pm-AMM exit</span>
                  <span>{(safeFeeBps / 100).toFixed(2)}% fee</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* LIQUIDITY TAB */}
        {ticketTab === "liquidity" && (
          <div className="p-4 space-y-4 text-xs min-h-104 flex flex-col justify-between">
            <div className="space-y-4">
            <p className="text-[var(--ink-secondary)] leading-relaxed">
              Dynamic pm-AMM decays active depth with{" "}
              <span className="font-mono text-[var(--ink-primary)]">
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
                  Deposit (USDC)
                </label>
                <span className="font-mono-num text-[var(--ink-muted)]">
                  Pool share {poolSharePct.toFixed(2)}%
                </span>
              </div>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-[var(--ink-muted)]">
                  $
                </span>
                <input
                  id="lp-deposit-usdc"
                  type="number"
                  inputMode="decimal"
                  enterKeyHint="done"
                  min={0}
                  step={100}
                  value={lpAmountStr}
                  onChange={(e) => setLpAmountStr(e.target.value)}
                  className="w-full h-11 sm:h-10 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] focus:outline-none pl-7 pr-14 font-mono-num text-base sm:text-sm font-medium text-[var(--ink-primary)] transition-colors duration-150"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-xs text-[var(--ink-muted)]">
                  USDC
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
                <span className="text-[var(--kindred-lamb)] font-medium">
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
              onClick={() =>
                showToast(
                  `LP quote: ${formatCtaAmount(lpUsdcIn)} adds ${poolSharePct.toFixed(2)}% pool share`,
                  "neutral"
                )
              }
              className="btn-crisp h-11 w-full rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-sm font-medium text-[var(--ink-primary)]"
            >
              Preview LP deposit
            </button>
            </div>

            <div className="h-9 flex items-center">
              {toast ? (
                <div
                  role="status"
                  className="toast-enter w-full h-9 flex items-center gap-2 px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono-num text-[var(--ink-primary)]"
                >
                  <CheckCircle2 className="w-4 h-4 text-[var(--kindred-lamb)] shrink-0" strokeWidth={1.5} />
                  <span className="truncate">{toast.message}</span>
                </div>
              ) : (
                <div className="w-full flex items-center justify-between text-xs font-mono-num text-[var(--ink-muted)]">
                  <span>LP protection invariant</span>
                  <span>Uniform LVR</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* YOUR POSITIONS TABLE */}
      {marketPositions.length > 0 && (
        <section
          aria-label="Your positions"
          className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between text-xs">
            <span className="font-medium text-[var(--ink-primary)]">
              Your positions
            </span>
            <span
              className={`font-mono tabular-nums font-medium ${
                totalUnrealizedPnl >= 0
                  ? "text-[var(--yes-text)]"
                  : "text-[var(--no-text)]"
              }`}
            >
              {formatSignedUsd(totalUnrealizedPnl)}
            </span>
          </div>

          <div className="px-4 py-1 overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--ink-muted)]">
                  <th className="py-2 text-left font-normal">Side</th>
                  <th className="py-2 text-right font-normal">Shares</th>
                  <th className="py-2 text-right font-normal">Avg</th>
                  <th className="py-2 text-right font-normal">PnL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] font-mono tabular-nums">
                {marketPositions.map((pos, idx) => {
                  const mark =
                    pos.side === "YES" ? market.yesProb : 1 - market.yesProb;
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
