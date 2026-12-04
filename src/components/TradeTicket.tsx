"use client";

import React, { useMemo, useState } from "react";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import { KindredMarket, PREDICT_PROGRAM_ID } from "@/data/markets";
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

function formatCompactUsd(amount: number): string {
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 1_000) return `$${(amount / 1_000).toFixed(1)}K`;
  return `$${amount.toFixed(0)}`;
}

function formatSignedUsd(value: number): string {
  if (Math.abs(value) < 0.005) return "$0.00";
  return value > 0
    ? `+$${value.toFixed(2)}`
    : `-$${Math.abs(value).toFixed(2)}`;
}

function formatCtaAmount(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return "$0";
  if (Math.abs(amount - Math.round(amount)) < 0.005) {
    return `$${Math.round(amount).toLocaleString("en-US")}`;
  }
  return `$${amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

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

  const usdcIn = Math.max(0, parseFloat(amountStr) || 0);
  const lpUsdcIn = Math.max(0, parseFloat(lpAmountStr) || 0);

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
        currentYesProb: market.yesProb,
        activeL,
        feeBps: market.feeBps,
      }),
    [selectedSide, usdcIn, market.yesProb, activeL, market.feeBps]
  );

  const yesCents = (market.yesProb * 100).toFixed(1);
  const noCents = ((1 - market.yesProb) * 100).toFixed(1);

  const marketPositions = useMemo(
    () => positions.filter((p) => p.marketId === market.id),
    [positions, market.id]
  );

  const totalUnrealizedPnl = useMemo(
    () =>
      marketPositions.reduce((acc, pos) => {
        const mark = pos.side === "YES" ? market.yesProb : 1 - market.yesProb;
        return acc + (pos.shares * mark - pos.costUsdc);
      }, 0),
    [marketPositions, market.yesProb]
  );

  const showToast = (message: string, tone: "yes" | "no" | "neutral") => {
    setToast({ message, tone });
    setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 4500);
  };

  const handleBuy = () => {
    if (!walletConnected) {
      onConnectWallet();
      return;
    }
    if (usdcIn <= 0 || usdcIn > usdcBalance) return;

    onExecuteTrade({
      side: selectedSide,
      usdcIn,
      sharesOut: quote.sharesOut,
      newYesProb: quote.newYesProb,
      avgPrice: quote.avgPrice,
    });

    const sideLabel = selectedSide === "YES" ? "Yes" : "No";
    showToast(
      `Filled ${quote.sharesOut.toFixed(1)} ${sideLabel} at ${(quote.avgPrice * 100).toFixed(1)}¢`,
      selectedSide === "YES" ? "yes" : "no"
    );
  };

  const handleSimulateSell = (pos: UserPosition) => {
    const mark = pos.side === "YES" ? market.yesProb : 1 - market.yesProb;
    const feeRate = market.feeBps / 10000;
    const estProceeds = pos.shares * mark * (1 - feeRate);
    showToast(
      `Exit quote: ${pos.shares.toFixed(1)} ${pos.side === "YES" ? "Yes" : "No"} ≈ $${estProceeds.toFixed(2)} USDC`,
      "neutral"
    );
  };

  const presets = [
    { label: "$50", value: 50 },
    { label: "$250", value: 250 },
    { label: "$1,000", value: 1000 },
    { label: "Max", value: Math.floor(usdcBalance) },
  ];

  const poolSharePct =
    activeL + lpUsdcIn > 0 ? (lpUsdcIn / (activeL + lpUsdcIn)) * 100 : 0;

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
                className={`py-3 text-sm border-b-2 transition-colors duration-150 ${
                  active
                    ? "border-[var(--ink-primary)] text-[var(--ink-primary)] font-medium"
                    : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-secondary)] font-normal"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* BUY TAB */}
        {ticketTab === "buy" && (
          <div className="p-4 space-y-4">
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
                  className={`rounded-lg p-3 text-left border transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] ${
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
                    className={`font-mono tabular-nums text-xl font-medium mt-1 ${
                      selectedSide === "YES"
                        ? "text-[var(--yes-text)]"
                        : "text-[var(--ink-primary)]"
                    }`}
                  >
                    {yesCents}¢
                  </div>
                  <div className="text-xs text-[var(--ink-muted)] truncate mt-1">
                    {market.lambLabel}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onSelectSide("NO")}
                  aria-pressed={selectedSide === "NO"}
                  className={`rounded-lg p-3 text-left border transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] ${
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
                    className={`font-mono tabular-nums text-xl font-medium mt-1 ${
                      selectedSide === "NO"
                        ? "text-[var(--no-text)]"
                        : "text-[var(--ink-primary)]"
                    }`}
                  >
                    {noCents}¢
                  </div>
                  <div className="text-xs text-[var(--ink-muted)] truncate mt-1">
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
                <span className="font-mono tabular-nums text-[var(--ink-muted)]">
                  Avail ${usdcBalance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-[var(--ink-muted)]">
                  $
                </span>
                <input
                  id="trade-amount-usdc"
                  type="number"
                  min={0}
                  step={10}
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  placeholder="0.00"
                  className="w-full h-10 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] focus:outline-none pl-7 pr-14 font-mono tabular-nums text-sm font-medium text-[var(--ink-primary)] transition-colors duration-150"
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
                      className={`h-8 font-mono tabular-nums text-xs transition-colors duration-150 ${
                        isActive
                          ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)] font-medium"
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
              <div className="flex items-center justify-between">
                <span className="text-[var(--ink-muted)]">Shares</span>
                <span className="font-mono tabular-nums text-[var(--ink-primary)] font-medium">
                  {quote.sharesOut.toFixed(2)} {selectedSide === "YES" ? "Yes" : "No"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--ink-muted)]">Avg price</span>
                <span className="font-mono tabular-nums text-[var(--ink-secondary)]">
                  {(quote.avgPrice * 100).toFixed(2)}¢
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--ink-muted)]">Price impact</span>
                <span
                  className={`font-mono tabular-nums ${
                    quote.priceImpactPct >= 2
                      ? "text-[var(--no-text)]"
                      : "text-[var(--ink-secondary)]"
                  }`}
                >
                  +{quote.priceImpactPct.toFixed(2)}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--ink-muted)]">Active depth L(t)</span>
                <span className="font-mono tabular-nums text-[var(--ink-secondary)]">
                  {formatCompactUsd(activeL)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--ink-muted)]">Fee</span>
                <span className="font-mono tabular-nums text-[var(--ink-secondary)]">
                  ${quote.feeUsdc.toFixed(2)} ({(market.feeBps / 100).toFixed(2)}%)
                </span>
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="text-[var(--ink-primary)] font-medium">
                  Potential payout
                </span>
                <span
                  className={`font-mono tabular-nums font-medium ${
                    selectedSide === "YES"
                      ? "text-[var(--yes-text)]"
                      : "text-[var(--no-text)]"
                  }`}
                >
                  ${quote.maxPayoutUsdc.toFixed(2)} (+{quote.roiPct.toFixed(0)}%)
                </span>
              </div>
            </div>

            {/* Decisive 44px CTA Button */}
            <button
              type="button"
              onClick={handleBuy}
              disabled={walletConnected && (usdcIn <= 0 || usdcIn > usdcBalance)}
              className={`h-11 w-full rounded-lg text-sm font-medium transition-[background-color,opacity,transform] duration-150 active:scale-[0.985] disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] ${
                !walletConnected
                  ? "bg-[#eef1f7] text-[#0b0d13] hover:bg-[#dfe4ee]"
                  : selectedSide === "YES"
                    ? "bg-[var(--yes)] text-[#0b0d13] hover:bg-[#34c796]"
                    : "bg-[var(--no)] text-[#eef1f7] hover:bg-[#ea6070]"
              }`}
            >
              {!walletConnected
                ? "Connect wallet"
                : usdcIn > usdcBalance
                  ? "Insufficient USDC"
                  : selectedSide === "YES"
                    ? `Buy Yes — ${formatCtaAmount(usdcIn)}`
                    : `Buy No — ${formatCtaAmount(usdcIn)}`}
            </button>

            {/* Subtle Crisp Confirmation Toast */}
            {toast && (
              <div
                role="status"
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-mono tabular-nums ${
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
            )}

            {/* Quiet Program Footer */}
            <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[var(--ink-muted)]">
              <span className="inline-flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--ink-muted)]" strokeWidth={1.5} />
                <span>
                  PREDICT pm-AMM · {network === "devnet" ? "Devnet" : "Mainnet"}
                </span>
              </span>
              <span title={PREDICT_PROGRAM_ID}>
                {PREDICT_PROGRAM_ID.slice(0, 4)}..{PREDICT_PROGRAM_ID.slice(-4)}
              </span>
            </div>
          </div>
        )}

        {/* SELL TAB */}
        {ticketTab === "sell" && (
          <div className="p-4 space-y-4 text-xs">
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
                  className="h-10 w-full rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-medium text-[var(--ink-primary)] transition-colors duration-150"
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
                      pos.side === "YES" ? market.yesProb : 1 - market.yesProb;
                    const proceeds =
                      pos.shares * mark * (1 - market.feeBps / 10000);
                    return (
                      <div
                        key={idx}
                        className="p-3 flex items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5 font-mono tabular-nums">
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
                            <span className="text-[var(--ink-primary)]">
                              {pos.shares.toFixed(1)} sh
                            </span>
                          </div>
                          <div className="text-[var(--ink-muted)]">
                            Mark {(mark * 100).toFixed(1)}¢ · Est ${proceeds.toFixed(2)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSimulateSell(pos)}
                          className="h-8 px-3 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-medium text-[var(--ink-primary)] transition-colors duration-150 shrink-0"
                        >
                          Preview exit
                        </button>
                      </div>
                    );
                  })}
                </div>

                {toast && (
                  <div
                    role="status"
                    className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--ink-primary)]"
                  >
                    <CheckCircle2 className="w-4 h-4 text-[var(--yes-text)] shrink-0" strokeWidth={1.5} />
                    <span className="truncate">{toast.message}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* LIQUIDITY TAB */}
        {ticketTab === "liquidity" && (
          <div className="p-4 space-y-4 text-xs">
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
                <span className="font-mono tabular-nums text-[var(--ink-muted)]">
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
                  min={0}
                  step={100}
                  value={lpAmountStr}
                  onChange={(e) => setLpAmountStr(e.target.value)}
                  className="w-full h-10 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] focus:outline-none pl-7 pr-14 font-mono tabular-nums text-sm font-medium text-[var(--ink-primary)] transition-colors duration-150"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-xs text-[var(--ink-muted)]">
                  USDC
                </span>
              </div>
            </div>

            <div className="border-t border-b border-[var(--border-hairline)] py-3 space-y-2 font-mono tabular-nums">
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
                  {(market.feeBps / 100).toFixed(2)}%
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
              className="h-11 w-full rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-sm font-medium text-[var(--ink-primary)] transition-colors duration-150"
            >
              Preview LP deposit
            </button>

            {toast && (
              <div
                role="status"
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--ink-primary)]"
              >
                <CheckCircle2 className="w-4 h-4 text-[var(--kindred-lamb)] shrink-0" strokeWidth={1.5} />
                <span className="truncate">{toast.message}</span>
              </div>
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
                      <td className="py-2.5 text-right text-[var(--ink-primary)]">
                        {pos.shares.toFixed(1)}
                      </td>
                      <td className="py-2.5 text-right text-[var(--ink-muted)]">
                        {(pos.avgPrice * 100).toFixed(1)}¢
                      </td>
                      <td
                        className={`py-2.5 text-right font-medium ${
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
