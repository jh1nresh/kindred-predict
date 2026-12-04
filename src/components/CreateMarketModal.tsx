"use client";

import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { KindredMarket } from "@/data/markets";
import { calibrateFromVolatility } from "@/lib/pm-amm";

interface CreateMarketModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (market: KindredMarket) => void;
}

export function CreateMarketModal({
  open,
  onClose,
  onCreate,
}: CreateMarketModalProps) {
  const [template, setTemplate] = useState<"tokens" | "sports">("tokens");
  const [question, setQuestion] = useState(
    "Will JUP outperform RAY over the next 60 minutes?"
  );
  const [assetA, setAssetA] = useState("JUP");
  const [assetB, setAssetB] = useState("RAY");
  const [durationMins, setDurationMins] = useState(60);
  const [volPct, setVolPct] = useState(58);
  const seqRef = useRef(1);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const calibration = calibrateFromVolatility(volPct, durationMins);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const id = `custom-${seqRef.current++}`;
    const newMarket: KindredMarket = {
      id,
      slug: id,
      category: template === "tokens" ? "tokens" : "sports",
      categoryLabel: template === "tokens" ? "Token sprint" : "Live sports",
      status: "live",
      question:
        question.trim() ||
        (template === "tokens"
          ? `Will ${assetA} outperform ${assetB} in ${durationMins}m?`
          : "Custom live match outcome"),
      lambLabel: template === "tokens" ? `${assetA} leads` : "Yes outcome",
      wolfLabel: template === "tokens" ? `${assetB} leads` : "No outcome",
      yesProb: 0.5,
      change24hPct: 0,
      initialL: calibration.recommendedL0,
      totalDurationSec: durationMins * 60,
      remainingSec: durationMins * 60,
      feeBps: calibration.recommendedFeeBps,
      volumeUsdc: 0,
      tradersCount: 1,
      viewersCount: 12,
      history: [{ t: "Start", yesProb: 0.5 }],
      recentFills: [],
      liveFeed:
        template === "tokens"
          ? {
              kind: "tokens",
              dexVenue: "Raydium & Orca · Solana Mainnet",
              assetA: {
                symbol: assetA.toUpperCase(),
                name: assetA.toUpperCase(),
                priceUsd: 1.12,
                changePct: 0.15,
                series: [0, 0.08, 0.12, 0.15],
              },
              assetB: {
                symbol: assetB.toUpperCase(),
                name: assetB.toUpperCase(),
                priceUsd: 3.45,
                changePct: 0.09,
                series: [0, 0.04, 0.11, 0.09],
              },
              realizedVolPct: volPct,
              fairYesProb: 0.51,
              calibratedFeeBps: calibration.recommendedFeeBps,
            }
          : {
              kind: "sports",
              league: "Live custom match",
              clockLabel: "Q1 12:00",
              homeTeam: { name: "Home", code: "HOM", score: 0 },
              awayTeam: { name: "Away", code: "AWY", score: 0 },
              momentumNote: "Fresh pm-AMM pool initialized via Commitment Vault",
              playByPlay: [
                {
                  clock: "00:00",
                  text: "Market launched on PREDICT pm-AMM",
                  deltaSide: "NEUTRAL",
                },
              ],
              streamLabel: "Custom Stream",
            },
      resolutionRule:
        template === "tokens"
          ? "Settled via CoinGecko Onchain Solana closing return spread at T = 0."
          : "Resolves upon official final whistle.",
      programPda: "NewP...da01",
    };

    onCreate(newMarket);
    onClose();
  };

  return (
    <div
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-market-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0b0d13]/75 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-strong)] overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
          <div>
            <h2
              id="create-market-title"
              className="text-base font-medium text-[var(--ink-primary)]"
            >
              New pm-AMM market
            </h2>
            <p className="text-xs text-[var(--ink-muted)] mt-0.5">
              Gaussian invariant with √(T − t) dynamic liquidity decay
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="btn-crisp p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setTemplate("tokens");
                setQuestion(
                  `Will ${assetA} outperform ${assetB} over the next ${durationMins} minutes?`
                );
              }}
              className={`btn-crisp p-3 rounded-lg border text-left ${
                template === "tokens"
                  ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                  : "bg-[var(--bg-void)] border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)]"
              }`}
            >
              <div className="font-medium text-[var(--ink-primary)]">
                Token sprint
              </div>
              <div className="text-xs text-[var(--ink-muted)] mt-0.5">
                CoinGecko Onchain
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setTemplate("sports");
                setQuestion("Will Knicks beat Heat in regulation?");
              }}
              className={`btn-crisp p-3 rounded-lg border text-left ${
                template === "sports"
                  ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                  : "bg-[var(--bg-void)] border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)]"
              }`}
            >
              <div className="font-medium text-[var(--ink-primary)]">
                Live event
              </div>
              <div className="text-xs text-[var(--ink-muted)] mt-0.5">
                Continuous clock
              </div>
            </button>
          </div>

          {template === "tokens" && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[var(--ink-muted)] mb-1.5">
                  Asset A (Yes)
                </label>
                <input
                  value={assetA}
                  onChange={(e) => {
                    setAssetA(e.target.value);
                    setQuestion(
                      `Will ${e.target.value.toUpperCase()} outperform ${assetB.toUpperCase()} over the next ${durationMins} minutes?`
                    );
                  }}
                  className="w-full h-9 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] focus:outline-none px-3 font-mono-num text-xs text-[var(--ink-primary)] transition-colors duration-150"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--ink-muted)] mb-1.5">
                  Asset B (No)
                </label>
                <input
                  value={assetB}
                  onChange={(e) => {
                    setAssetB(e.target.value);
                    setQuestion(
                      `Will ${assetA.toUpperCase()} outperform ${e.target.value.toUpperCase()} over the next ${durationMins} minutes?`
                    );
                  }}
                  className="w-full h-9 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] focus:outline-none px-3 font-mono-num text-xs text-[var(--ink-primary)] transition-colors duration-150"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs text-[var(--ink-muted)] mb-1.5">
              Market question
            </label>
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="w-full h-9 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] focus:outline-none px-3 text-sm text-[var(--ink-primary)] transition-colors duration-150"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[var(--ink-muted)] mb-1.5">
                Duration
              </label>
              <select
                value={durationMins}
                onChange={(e) => setDurationMins(Number(e.target.value))}
                className="w-full h-9 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] focus:outline-none px-3 font-mono-num text-xs text-[var(--ink-primary)] transition-colors duration-150"
              >
                <option value={15}>15 minutes</option>
                <option value={60}>60 minutes</option>
                <option value={120}>2 hours</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[var(--ink-muted)] mb-1.5">
                Realized volatility (σ %)
              </label>
              <input
                type="number"
                value={volPct}
                onChange={(e) => setVolPct(Number(e.target.value))}
                className="w-full h-9 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] focus:outline-none px-3 font-mono-num text-xs text-[var(--ink-primary)] transition-colors duration-150"
              />
            </div>
          </div>

          <div className="rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] px-3.5 py-3 space-y-2 font-mono-num">
            <div className="flex justify-between text-[var(--ink-secondary)]">
              <span className="font-sans text-[var(--ink-muted)]">Risk tier</span>
              <span className="font-medium text-[var(--ink-primary)]">
                {calibration.riskTier}
              </span>
            </div>
            <div className="flex justify-between text-[var(--ink-secondary)]">
              <span className="font-sans text-[var(--ink-muted)]">Initial depth L₀</span>
              <span className="font-medium text-[var(--ink-primary)]">
                ${calibration.recommendedL0.toLocaleString("en-US")}
              </span>
            </div>
            <div className="flex justify-between text-[var(--ink-secondary)]">
              <span className="font-sans text-[var(--ink-muted)]">LP protection fee</span>
              <span className="font-medium text-[var(--kindred-lamb)]">
                {(calibration.recommendedFeeBps / 100).toFixed(2)}%
              </span>
            </div>
          </div>

          <button
            type="submit"
            className="btn-crisp w-full h-10 rounded-lg bg-[#eef1f7] hover:bg-[#dce2ee] text-[#0b0d13] font-medium text-sm"
          >
            Create market
          </button>
        </form>
      </div>
    </div>
  );
}
