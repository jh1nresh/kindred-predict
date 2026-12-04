"use client";

import React, { useState } from "react";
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

  if (!open) return null;

  const calibration = calibrateFromVolatility(volPct, durationMins);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const id = `custom-${Date.now()}`;
    const newMarket: KindredMarket = {
      id,
      slug: id,
      category: template === "tokens" ? "tokens" : "sports",
      categoryLabel:
        template === "tokens" ? "1v1 Token Sprint" : "Live Sports",
      status: "live",
      question:
        question.trim() ||
        (template === "tokens"
          ? `Will ${assetA} outperform ${assetB} in ${durationMins}m?`
          : "Custom Live Match Outcome"),
      lambLabel: template === "tokens" ? `${assetA} leads` : "YES outcome",
      wolfLabel: template === "tokens" ? `${assetB} leads` : "NO outcome",
      yesProb: 0.5,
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
              league: "Live Custom Match",
              clockLabel: "Q1 · Live",
              homeTeam: { name: "Home", code: "HOM", score: 0 },
              awayTeam: { name: "Away", code: "AWY", score: 0 },
              momentumNote:
                "Fresh pm-AMM pool initialized via Commitment Vault.",
              playByPlay: [
                {
                  clock: "00:00",
                  text: "Market launched on PREDICT pm-AMM.",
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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--ink-primary)]/40 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-lg bg-[var(--bg-surface)] border border-[var(--border-mist)] shadow-[0_16px_40px_rgba(20,18,43,0.12)] overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[var(--border-mist)] flex items-center justify-between gap-3">
          <div>
            <h2
              id="create-market-title"
              className="font-display text-xl font-bold text-[var(--ink-primary)]"
            >
              Create Live pm-AMM
            </h2>
            <p className="text-[11px] text-[var(--ink-muted)] mt-0.5">
              Gaussian invariant + dynamic √(T−t) liquidity decay
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="btn-crisp p-1.5 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]"
          >
            <X className="w-4 h-4" />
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
              className={`btn-crisp p-3 rounded-md border text-left ${
                template === "tokens"
                  ? "bg-[var(--lamb-muted)] border-[var(--lamb-border)] text-[var(--ink-primary)]"
                  : "bg-[var(--bg-void)] border-[var(--border-mist)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)]"
              }`}
            >
              <div
                className={`font-semibold ${
                  template === "tokens" ? "text-[var(--lamb)]" : ""
                }`}
              >
                1v1 Token Battle
              </div>
              <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                CoinGecko Onchain
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                setTemplate("sports");
                setQuestion("Will Knicks beat Heat in regulation?");
              }}
              className={`btn-crisp p-3 rounded-md border text-left ${
                template === "sports"
                  ? "bg-[var(--wolf-muted)] border-[var(--wolf-border)] text-[var(--ink-primary)]"
                  : "bg-[var(--bg-void)] border-[var(--border-mist)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)]"
              }`}
            >
              <div
                className={`font-semibold ${
                  template === "sports" ? "text-[var(--wolf)]" : ""
                }`}
              >
                Sports / Live Event
              </div>
              <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                Continuous clock
              </div>
            </button>
          </div>

          {template === "tokens" && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[var(--ink-muted)] mb-1">
                  Lamb Asset (YES)
                </label>
                <input
                  value={assetA}
                  onChange={(e) => {
                    setAssetA(e.target.value);
                    setQuestion(
                      `Will ${e.target.value.toUpperCase()} outperform ${assetB.toUpperCase()} over the next ${durationMins} minutes?`
                    );
                  }}
                  className="w-full rounded-md bg-[var(--bg-void)] border border-[var(--border-mist)] focus:border-[var(--lamb)] focus:bg-[var(--bg-surface)] focus:outline-none px-3 py-2 font-mono-num text-[var(--ink-primary)] transition-colors duration-150"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[var(--ink-muted)] mb-1">
                  Wolf Asset (NO)
                </label>
                <input
                  value={assetB}
                  onChange={(e) => {
                    setAssetB(e.target.value);
                    setQuestion(
                      `Will ${assetA.toUpperCase()} outperform ${e.target.value.toUpperCase()} over the next ${durationMins} minutes?`
                    );
                  }}
                  className="w-full rounded-md bg-[var(--bg-void)] border border-[var(--border-mist)] focus:border-[var(--wolf)] focus:bg-[var(--bg-surface)] focus:outline-none px-3 py-2 font-mono-num text-[var(--ink-primary)] transition-colors duration-150"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-medium text-[var(--ink-muted)] mb-1">
              Binary Question
            </label>
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="w-full rounded-md bg-[var(--bg-void)] border border-[var(--border-mist)] focus:border-[var(--lamb)] focus:bg-[var(--bg-surface)] focus:outline-none px-3 py-2 text-sm text-[var(--ink-primary)] transition-colors duration-150"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[var(--ink-muted)] mb-1">
                Countdown Horizon (T)
              </label>
              <select
                value={durationMins}
                onChange={(e) => setDurationMins(Number(e.target.value))}
                className="w-full rounded-md bg-[var(--bg-void)] border border-[var(--border-mist)] focus:border-[var(--lamb)] focus:bg-[var(--bg-surface)] focus:outline-none px-3 py-2 font-mono-num text-[var(--ink-primary)] transition-colors duration-150"
              >
                <option value={15}>15 minutes</option>
                <option value={60}>60 minutes</option>
                <option value={120}>2 hours</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--ink-muted)] mb-1">
                CoinGecko Vol (σ %)
              </label>
              <input
                type="number"
                value={volPct}
                onChange={(e) => setVolPct(Number(e.target.value))}
                className="w-full rounded-md bg-[var(--bg-void)] border border-[var(--border-mist)] focus:border-[var(--lamb)] focus:bg-[var(--bg-surface)] focus:outline-none px-3 py-2 font-mono-num text-[var(--ink-primary)] transition-colors duration-150"
              />
            </div>
          </div>

          <div className="rounded-md bg-[var(--bg-void)] border border-[var(--border-mist)] px-3.5 py-3 space-y-1.5 font-mono-num">
            <div className="flex justify-between text-[var(--ink-secondary)]">
              <span>Risk Tier</span>
              <span className="font-semibold text-[var(--ink-primary)]">
                {calibration.riskTier}
              </span>
            </div>
            <div className="flex justify-between text-[var(--ink-secondary)]">
              <span>Calibrated Depth L₀</span>
              <span className="font-semibold text-[var(--ink-primary)]">
                ${calibration.recommendedL0.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between text-[var(--ink-secondary)]">
              <span>LP Protection Fee</span>
              <span className="font-semibold text-[var(--lamb)]">
                {(calibration.recommendedFeeBps / 100).toFixed(2)}%
              </span>
            </div>
          </div>

          <button
            type="submit"
            className="btn-crisp w-full py-2.5 rounded-md bg-[var(--lamb)] hover:bg-[var(--lamb-hover)] text-white font-semibold text-sm"
          >
            Launch Arena on pm-AMM
          </button>
        </form>
      </div>
    </div>
  );
}
