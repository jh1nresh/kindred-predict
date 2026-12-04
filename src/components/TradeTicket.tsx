"use client";

import React, { useMemo, useState } from "react";
import { ShieldCheck, Layers, CheckCircle2 } from "lucide-react";
import { KindredMarket, PREDICT_PROGRAM_ID } from "@/data/markets";
import { dynamicLiquidity, quoteBuyOutcome } from "@/lib/pm-amm";
import { LambMark, WolfMark, formatCompactUsd } from "./KindredEmblem";
import { fireSakugaBurst } from "./SakugaBurst";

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
  const [ticketTab, setTicketTab] = useState<"trade" | "vault">("trade");
  const [amountStr, setAmountStr] = useState<string>("50");
  const [lastReceipt, setLastReceipt] = useState<string | null>(null);
  const [impactFlash, setImpactFlash] = useState<boolean>(false);

  const usdcIn = Math.max(0, parseFloat(amountStr) || 0);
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

  const handleAction = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!walletConnected) {
      onConnectWallet();
      return;
    }
    if (usdcIn <= 0 || usdcIn > usdcBalance) return;

    const rect = e.currentTarget.getBoundingClientRect();
    fireSakugaBurst(rect.left + rect.width / 2, rect.top + rect.height / 2, selectedSide);

    onExecuteTrade({
      side: selectedSide,
      usdcIn,
      sharesOut: quote.sharesOut,
      newYesProb: quote.newYesProb,
      avgPrice: quote.avgPrice,
    });
    setImpactFlash(true);
    setTimeout(() => setImpactFlash(false), 260);
    setLastReceipt(
      `Filled ${quote.sharesOut.toFixed(1)} ${selectedSide} @ ${(quote.avgPrice * 100).toFixed(1)}¢`
    );
    setTimeout(() => setLastReceipt(null), 4000);
  };

  const marketPositions = positions.filter((p) => p.marketId === market.id);

  return (
    <aside className="space-y-3 lg:sticky lg:top-16">
      <div
        className={`rounded-lg bg-[var(--bg-surface)] border border-[var(--border-mist)] overflow-hidden ${
          impactFlash ? "animate-impact" : ""
        }`}
      >
        <div className="grid grid-cols-2 border-b border-[var(--border-mist)] bg-[var(--bg-void)]">
          <button
            type="button"
            onClick={() => setTicketTab("trade")}
            className={`py-2.5 text-xs font-semibold border-b-2 transition-colors duration-150 ${
              ticketTab === "trade"
                ? "border-[var(--lamb)] text-[var(--ink-primary)] bg-[var(--bg-surface)]"
                : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            }`}
          >
            Trade Outcome
          </button>
          <button
            type="button"
            onClick={() => setTicketTab("vault")}
            className={`py-2.5 text-xs font-semibold border-b-2 flex items-center justify-center gap-1.5 transition-colors duration-150 ${
              ticketTab === "vault"
                ? "border-[var(--wolf)] text-[var(--ink-primary)] bg-[var(--bg-surface)]"
                : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            LP Vault
          </button>
        </div>

        {ticketTab === "trade" ? (
          <div className="p-4 space-y-4">
            {/* Binary YES (Lamb) vs NO (Wolf) Selector */}
            <div>
              <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] mb-2">
                <span className="font-medium">Choose Outcome</span>
                <span className="font-mono-num">1 share = $1.00</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onSelectSide("YES")}
                  className={`btn-crisp rounded-md p-3 text-left border ${
                    selectedSide === "YES"
                      ? "bg-[var(--lamb)] border-[var(--lamb)] text-white"
                      : "bg-[var(--bg-elevated)] border-[var(--border-mist)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-bold ${
                        selectedSide === "YES" ? "text-white" : "text-[var(--lamb)]"
                      }`}
                    >
                      <LambMark className="w-3.5 h-3.5" />
                      YES
                    </span>
                    <span
                      className={`text-[10px] font-mono-num ${
                        selectedSide === "YES" ? "text-white/75" : "text-[var(--ink-muted)]"
                      }`}
                    >
                      LAMB
                    </span>
                  </div>
                  <div
                    className={`font-mono-num text-xl font-bold mt-1 ${
                      selectedSide === "YES" ? "text-white" : "text-[var(--ink-primary)]"
                    }`}
                  >
                    {yesCents}¢
                  </div>
                  <div
                    className={`text-[11px] truncate mt-0.5 ${
                      selectedSide === "YES" ? "text-white/80" : "text-[var(--ink-muted)]"
                    }`}
                  >
                    {market.lambLabel}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onSelectSide("NO")}
                  className={`btn-crisp rounded-md p-3 text-left border ${
                    selectedSide === "NO"
                      ? "bg-[var(--wolf)] border-[var(--wolf)] text-white"
                      : "bg-[var(--bg-elevated)] border-[var(--border-mist)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-bold ${
                        selectedSide === "NO" ? "text-white" : "text-[var(--wolf)]"
                      }`}
                    >
                      <WolfMark className="w-3.5 h-3.5" />
                      NO
                    </span>
                    <span
                      className={`text-[10px] font-mono-num ${
                        selectedSide === "NO" ? "text-white/75" : "text-[var(--ink-muted)]"
                      }`}
                    >
                      WOLF
                    </span>
                  </div>
                  <div
                    className={`font-mono-num text-xl font-bold mt-1 ${
                      selectedSide === "NO" ? "text-white" : "text-[var(--ink-primary)]"
                    }`}
                  >
                    {noCents}¢
                  </div>
                  <div
                    className={`text-[11px] truncate mt-0.5 ${
                      selectedSide === "NO" ? "text-white/80" : "text-[var(--ink-muted)]"
                    }`}
                  >
                    {market.wolfLabel}
                  </div>
                </button>
              </div>
            </div>

            {/* USDC Stake Input */}
            <div>
              <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] mb-1.5">
                <span className="font-medium">Amount</span>
                <span className="font-mono-num">Avail ${usdcBalance.toFixed(2)}</span>
              </div>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono-num text-sm text-[var(--ink-muted)]">
                  $
                </span>
                <input
                  type="number"
                  min={0}
                  step={5}
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  className="w-full rounded-md bg-[var(--bg-void)] border border-[var(--border-mist)] focus:border-[var(--border-ink)] focus:bg-[var(--bg-surface)] focus:outline-none pl-7 pr-14 py-2 font-mono-num text-sm font-semibold text-[var(--ink-primary)] transition-colors duration-150"
                  placeholder="0.00"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 font-mono-num text-[11px] text-[var(--ink-muted)]">
                  USDC
                </span>
              </div>

              <div className="grid grid-cols-4 divide-x divide-[var(--border-mist)] border border-[var(--border-mist)] rounded-md overflow-hidden mt-2 bg-[var(--bg-surface)]">
                {[10, 50, 100, 250].map((preset) => {
                  const isActive = amountStr === String(preset);
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAmountStr(String(preset))}
                      className={`py-1.5 font-mono-num text-[11px] transition-colors duration-150 ${
                        isActive
                          ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)] font-semibold"
                          : "bg-[var(--bg-surface)] text-[var(--ink-secondary)] font-medium hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      ${preset}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Hairline Quote Table */}
            <div className="border-t border-b border-[var(--border-mist)] py-3 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[var(--ink-muted)]">Est. Shares</span>
                <span className="font-mono-num text-[var(--ink-primary)] font-semibold">
                  {quote.sharesOut.toFixed(2)} {selectedSide}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--ink-muted)]">Avg Price</span>
                <span className="font-mono-num text-[var(--ink-secondary)]">
                  {(quote.avgPrice * 100).toFixed(2)}¢ (+{quote.priceImpactPct.toFixed(2)}%)
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--ink-muted)]">Active L(t)</span>
                <span className="font-mono-num text-[var(--ink-secondary)]">
                  {formatCompactUsd(activeL)} · {(market.feeBps / 100).toFixed(2)}% fee
                </span>
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="text-[var(--ink-primary)] font-semibold">
                  Max Payout
                </span>
                <span
                  className={`font-mono-num font-bold ${
                    selectedSide === "YES" ? "text-[var(--lamb)]" : "text-[var(--wolf)]"
                  }`}
                >
                  ${quote.maxPayoutUsdc.toFixed(2)} (+{quote.roiPct.toFixed(0)}%)
                </span>
              </div>
            </div>

            {/* Primary Execution CTA */}
            <button
              type="button"
              onClick={handleAction}
              disabled={walletConnected && (usdcIn <= 0 || usdcIn > usdcBalance)}
              className={`btn-crisp h-11 w-full rounded-md text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed ${
                selectedSide === "YES"
                  ? "bg-[var(--lamb)] text-white hover:bg-[var(--lamb-hover)]"
                  : "bg-[var(--wolf)] text-white hover:bg-[var(--wolf-hover)]"
              }`}
            >
              {!walletConnected
                ? "Connect Wallet"
                : usdcIn > usdcBalance
                  ? "Insufficient USDC"
                  : selectedSide === "YES"
                    ? `Buy YES · $${usdcIn.toFixed(0)}`
                    : `Buy NO · $${usdcIn.toFixed(0)}`}
            </button>

            {lastReceipt && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-[var(--lamb-muted)] border border-[var(--lamb-border)] text-xs text-[var(--ink-primary)] font-mono-num font-semibold">
                <CheckCircle2 className="w-3.5 h-3.5 text-[var(--lamb)] shrink-0" />
                <span>{lastReceipt}</span>
              </div>
            )}

            <div className="flex items-center justify-between text-[10px] font-mono-num text-[var(--ink-muted)]">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3 h-3 text-[var(--lamb)]" />
                PREDICT pm-AMM · {network}
              </span>
              <span title={PREDICT_PROGRAM_ID}>
                {PREDICT_PROGRAM_ID.slice(0, 4)}..{PREDICT_PROGRAM_ID.slice(-4)}
              </span>
            </div>
          </div>
        ) : (
          <div className="p-4 space-y-4 text-xs">
            <p className="text-[var(--ink-secondary)] leading-relaxed">
              Dynamic pm-AMM decays active depth with{" "}
              <span className="font-mono-num font-semibold text-[var(--ink-primary)]">√(T − t)</span> so passive LPs earn fees without terminal LVR drain.
            </p>

            <div className="border-t border-b border-[var(--border-mist)] py-3 space-y-2 font-mono-num">
              <div className="flex justify-between">
                <span className="text-[var(--ink-muted)]">Initial L₀</span>
                <span className="text-[var(--ink-primary)] font-semibold">{formatCompactUsd(market.initialL)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--ink-muted)]">Active L(t)</span>
                <span className="text-[var(--lamb)] font-semibold">{formatCompactUsd(activeL)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--ink-muted)]">Swap Fee</span>
                <span className="text-[var(--ink-primary)]">{(market.feeBps / 100).toFixed(2)}%</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setTicketTab("trade")}
              className="btn-crisp h-10 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--ink-primary)] font-semibold"
            >
              Deposit USDC to LP Pool
            </button>
          </div>
        )}
      </div>

      {/* Active Positions */}
      {marketPositions.length > 0 && (
        <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-mist)] overflow-hidden">
          <div className="px-4 py-2 border-b border-[var(--border-mist)] text-[10px] font-mono-num font-semibold uppercase tracking-[0.1em] text-[var(--ink-muted)] bg-[var(--bg-void)]">
            Your Positions
          </div>
          <div className="divide-y divide-[var(--border-mist)]">
            {marketPositions.map((pos, i) => {
              const markPrice = pos.side === "YES" ? market.yesProb : 1 - market.yesProb;
              const pnl = pos.shares * markPrice - pos.costUsdc;
              const formattedPnl =
                Math.abs(pnl) < 0.005
                  ? "$0.00"
                  : pnl > 0
                    ? `+$${pnl.toFixed(2)}`
                    : `-$${Math.abs(pnl).toFixed(2)}`;
              return (
                <div
                  key={i}
                  className="px-4 py-2.5 flex items-center justify-between text-xs font-mono-num"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-1.5 py-0.5 rounded-xs text-[10px] font-semibold ${
                        pos.side === "YES"
                          ? "bg-[var(--lamb-muted)] text-[var(--lamb)]"
                          : "bg-[var(--wolf-muted)] text-[var(--wolf)]"
                      }`}
                    >
                      {pos.side}
                    </span>
                    <span className="text-[var(--ink-primary)] font-semibold">
                      {pos.shares.toFixed(1)} sh
                    </span>
                    <span className="text-[var(--ink-muted)]">
                      @{(pos.avgPrice * 100).toFixed(1)}¢
                    </span>
                  </div>
                  <span
                    className={`font-semibold ${
                      pnl >= 0 ? "text-[var(--lamb)]" : "text-[var(--wolf)]"
                    }`}
                  >
                    {formattedPnl}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}
