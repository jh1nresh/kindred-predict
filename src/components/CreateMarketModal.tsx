"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  X,
} from "lucide-react";
import { KindredMarket } from "@/data/markets";
import { formatUsdPrecise, safeNumber } from "@/lib/format";
import { calibrateFromVolatility } from "@/lib/pm-amm";
import {
  buildCreateMarketTransaction,
  decodePmAmmError,
} from "@/lib/pm-amm-onchain";
import {
  PM_AMM_MAX_NAME_BYTES,
  PM_AMM_PROGRAM_ID,
  PM_AMM_SWAP_FEE_BPS,
  shortenAddress,
  solscanAccountUrl,
  solscanTxUrl,
  type SolanaNetwork,
} from "@/lib/solana-config";
import { useKindredWallet } from "./KindredWalletProvider";

interface CreateMarketModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (market: KindredMarket) => void;
}

interface DeployedReceipt {
  marketPda: string;
  signature: string;
  network: SolanaNetwork;
  question: string;
}

export function CreateMarketModal({
  open,
  onClose,
  onCreate,
}: CreateMarketModalProps) {
  const {
    authenticated,
    privyEnabled,
    walletMode,
    address,
    network,
    usdcBalance,
    login,
    signAndSendTransaction,
    refreshBalances,
  } = useKindredWallet();

  const [template, setTemplate] = useState<"tokens" | "poker" | "sports">("tokens");
  const [question, setQuestion] = useState(
    "Will SOL outperform ETH over the next 5 minutes?"
  );
  const [assetA, setAssetA] = useState("SOL");
  const [assetB, setAssetB] = useState("ETH");
  const [durationMins, setDurationMins] = useState(5);
  const [volPct, setVolPct] = useState(58);
  const [initialLiqStr, setInitialLiqStr] = useState("10");
  const [deploying, setDeploying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<DeployedReceipt | null>(null);
  const seqRef = useRef(1);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const prevFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    panelRef.current?.focus();

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deploying) onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("keydown", handleKey);
      prevFocused?.focus();
    };
  }, [open, deploying, onClose]);

  if (!open) return null;

  const canDeployOnchain = Boolean(
    authenticated && walletMode !== "demo" && address
  );
  const usdcSymbol =
    canDeployOnchain && network === "devnet" ? "mUSDC" : "USDC";

  const safeAssetA = assetA.trim().toUpperCase() || "TOKENA";
  const safeAssetB = assetB.trim().toUpperCase() || "TOKENB";
  const safeVol = Number.isFinite(volPct)
    ? Math.min(300, Math.max(10, volPct))
    : 45;
  const calibration = calibrateFromVolatility(safeVol, durationMins);
  const initialLiqUsdc = Math.max(0, Number.parseFloat(initialLiqStr) || 0);
  const safeBalance = Math.max(0, safeNumber(usdcBalance, 0));

  const resolvedQuestion =
    question.trim() ||
    (template === "tokens"
      ? `Will ${safeAssetA} outperform ${safeAssetB} in ${durationMins}m?`
      : template === "poker"
        ? "WSOP Paradise: Negreanu reaches Final Table?"
        : "Custom live match outcome");

  const handleClose = () => {
    if (deploying) return;
    setErrorMsg(null);
    setReceipt(null);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deploying) return;
    setErrorMsg(null);

    if (canDeployOnchain && address) {
      if (initialLiqUsdc > safeBalance) {
        setErrorMsg(
          `Initial liquidity (${formatUsdPrecise(initialLiqUsdc)}) exceeds available ${usdcSymbol} balance.`
        );
        return;
      }

      setDeploying(true);
      try {
        const durationSec = Math.max(300, durationMins * 60);
        const built = await buildCreateMarketTransaction({
          network,
          creatorPubkey: address,
          question: resolvedQuestion,
          durationSec,
          initialYesProb: 0.5,
          initialLiquidityUsdc: initialLiqUsdc,
        });

        const signature = await signAndSendTransaction(built.transaction);
        await refreshBalances();

        const clusterLabel =
          network === "devnet" ? "Solana Devnet" : "Solana Mainnet";
        const newOnchainMarket: KindredMarket = {
          id: `onchain-${network}-${built.marketPda}`,
          slug: built.marketPda.toLowerCase(),
          category:
            template === "tokens"
              ? "tokens"
              : template === "poker"
                ? "poker"
                : "sports",
          categoryLabel:
            template === "poker"
              ? `WSOP · ${network === "devnet" ? "Devnet" : "Mainnet"}`
              : network === "devnet"
                ? "On-chain Devnet"
                : "On-chain Mainnet",
          status: "live",
          question: resolvedQuestion,
          lambLabel:
            template === "tokens"
              ? `${safeAssetA} leads`
              : template === "poker"
                ? "Yes · Advances"
                : "YES outcome",
          wolfLabel:
            template === "tokens"
              ? `${safeAssetB} leads`
              : template === "poker"
                ? "No · Eliminated"
                : "NO outcome",
          yesProb: 0.5,
          change24hPct: 0,
          initialL: Math.max(1, initialLiqUsdc || 100),
          totalDurationSec: durationSec,
          remainingSec: durationSec,
          feeBps: PM_AMM_SWAP_FEE_BPS,
          volumeUsdc: initialLiqUsdc,
          tradersCount: 1,
          viewersCount: 1,
          history: [
            { t: "Seed", yesProb: 0.5 },
            { t: "Now", yesProb: 0.5 },
          ],
          recentFills: [],
          liveFeed: {
            kind: "tokens",
            dexVenue: `pm-AMM · ${clusterLabel}`,
            assetA: {
              symbol: "YES",
              name: "YES Outcome Token",
              priceUsd: 0.5,
              changePct: 0,
              series: [0, 0],
            },
            assetB: {
              symbol: "NO",
              name: "NO Outcome Token",
              priceUsd: 0.5,
              changePct: 0,
              series: [0, 0],
            },
            realizedVolPct: safeVol,
            fairYesProb: 0.5,
            calibratedFeeBps: PM_AMM_SWAP_FEE_BPS,
          },
          resolutionRule: `Settled on-chain via pm-AMM program (${shortenAddress(PM_AMM_PROGRAM_ID)}) by market authority ${shortenAddress(address)}.`,
          programPda: built.marketPda,
          league: template === "poker" ? "WSOP" : "Solana DEX",
          ...(template === "poker" ? { streamUrl: "https://www.youtube.com/watch?v=2XZsDc7i1Yw" } : {}),
          onchainMarketPda: built.marketPda,
          onchainNetwork: network,
          isOnchain: true,
          onchainMarketId: String(built.marketId),
          onchainCreator: address,
          onchainEndTs: built.endTs,
          onchainCollateralVaultUsdc: initialLiqUsdc,
        };

        onCreate(newOnchainMarket);
        setReceipt({
          marketPda: built.marketPda,
          signature,
          network,
          question: resolvedQuestion,
        });
      } catch (err) {
        const msg = decodePmAmmError(err);
        const lower = msg.toLowerCase();
        if (
          lower.includes("rejected") ||
          lower.includes("canceled") ||
          lower.includes("cancelled")
        ) {
          setErrorMsg("Transaction canceled in wallet.");
        } else if (lower.includes("insufficient") || lower.includes("0x1")) {
          setErrorMsg("Insufficient SOL or USDC balance to deploy market.");
        } else {
          setErrorMsg(msg);
        }
      } finally {
        setDeploying(false);
      }
      return;
    }

    const id = `custom-${seqRef.current++}`;
    const newMarket: KindredMarket = {
      id,
      slug: id,
      category:
        template === "tokens"
          ? "tokens"
          : template === "poker"
            ? "poker"
            : "sports",
      categoryLabel:
        template === "tokens"
          ? "Token sprint"
          : template === "poker"
            ? "WSOP Paradise"
            : "Live sports",
      status: "live",
      question: resolvedQuestion,
      lambLabel:
        template === "tokens"
          ? `${safeAssetA} leads`
          : template === "poker"
            ? "Yes · Advances"
            : "Yes outcome",
      wolfLabel:
        template === "tokens"
          ? `${safeAssetB} leads`
          : template === "poker"
            ? "No · Eliminated"
            : "No outcome",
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
                symbol: safeAssetA,
                name: safeAssetA,
                priceUsd: 1.12,
                changePct: 0.15,
                series: [0, 0.08, 0.12, 0.15],
              },
              assetB: {
                symbol: safeAssetB,
                name: safeAssetB,
                priceUsd: 3.45,
                changePct: 0.09,
                series: [0, 0.04, 0.11, 0.09],
              },
              realizedVolPct: safeVol,
              fairYesProb: 0.51,
              calibratedFeeBps: calibration.recommendedFeeBps,
            }
          : {
              kind: "sports",
              league: "Live custom match",
              clockLabel: "Q1 12:00",
              homeTeam: { name: "Home", code: "HOM", score: 0 },
              awayTeam: { name: "Away", code: "AWY", score: 0 },
              momentumNote:
                "Fresh pm-AMM pool initialized via Commitment Vault",
              playByPlay: [
                {
                  clock: "00:00",
                  text: "Market launched on PREDICT pm-AMM",
                  deltaSide: "NEUTRAL",
                },
              ],
              streamLabel: "Custom Stream",
            },
      ...(template === "poker"
        ? { league: "WSOP" as const, streamUrl: "https://www.youtube.com/watch?v=2XZsDc7i1Yw" }
        : {}),
      resolutionRule:
        template === "tokens"
          ? "Settled via CoinGecko Onchain Solana closing return spread at T = 0."
          : template === "poker"
            ? "Resolves via official WSOP Paradise tournament standings."
            : "Resolves upon official final whistle.",
      programPda: "NewP…da01",
    };

    onCreate(newMarket);
    handleClose();
  };

  return (
    <div
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-market-title"
      className="modal-backdrop-enter fixed inset-0 z-50 flex items-center justify-center p-4 safe-bottom bg-[var(--overlay-backdrop)] backdrop-blur-xs overscroll-contain"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="modal-panel-enter w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain modal-scroll rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-strong)] focus:outline-none"
      >
        <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="create-market-title"
              className="font-display text-base font-semibold text-[var(--ink-primary)] text-balance"
            >
              {canDeployOnchain
                ? "Deploy on Solana (pm-AMM)"
                : "New pm-AMM market"}
            </h2>
            <p className="text-[13px] text-[var(--ink-muted)] mt-0.5">
              Gaussian invariant with √(T − t) dynamic liquidity decay
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={deploying}
            aria-label="Close modal"
            className="btn-crisp h-10 w-10 sm:h-8 sm:w-8 inline-flex items-center justify-center rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] shrink-0 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
          >
            <X className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        {receipt ? (
          <div className="p-5 space-y-4 text-[13px]">
            <div className="rounded-xl bg-[var(--yes-muted)] border border-[var(--yes-border)] p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium text-[var(--yes-text)]">
                <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                <span>Market deployed on Solana</span>
              </div>
              <p className="text-[13px] text-[var(--ink-primary)] leading-relaxed break-words">
                {receipt.question}
              </p>
            </div>

            <div className="rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] px-3.5 py-3 space-y-2 font-mono-num">
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-[var(--ink-muted)]">Network</span>
                <span className="text-[var(--ink-primary)]">
                  {receipt.network === "devnet"
                    ? "Solana Devnet"
                    : "Solana Mainnet"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-[var(--ink-muted)]">
                  Market PDA
                </span>
                <a
                  href={solscanAccountUrl(receipt.marketPda, receipt.network)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={receipt.marketPda}
                  className="inline-flex items-center gap-1 text-[var(--accent-primary)] hover:underline rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                >
                  <span translate="no">{shortenAddress(receipt.marketPda, 6)}</span>
                  <ExternalLink className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                </a>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-[var(--ink-muted)]">
                  Transaction
                </span>
                <a
                  href={solscanTxUrl(receipt.signature, receipt.network)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--ink-primary)] hover:underline rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                >
                  <span translate="no">{shortenAddress(receipt.signature, 6)}</span>
                  <ExternalLink className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                </a>
              </div>
            </div>

            <button
              type="button"
              onClick={handleClose}
              className="btn-crisp w-full h-11 sm:h-10 rounded-lg bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-ink)] font-medium text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-1"
            >
              Open arena
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-4 text-[13px]">
            {/* Execution Mode Banner */}
            <div className="rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] px-3 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    canDeployOnchain
                      ? "bg-[var(--yes)]"
                      : "bg-[var(--ink-muted)]"
                  }`}
                />
                <span className="text-[13px] text-[var(--ink-secondary)] truncate">
                  {canDeployOnchain
                    ? `Live on-chain deploy · ${network === "devnet" ? "Devnet" : "Mainnet"}`
                    : "Paper mode · Local preview arena"}
                </span>
              </div>
              {!canDeployOnchain && (
                <button
                  type="button"
                  onClick={login}
                  className="text-[13px] font-medium text-[var(--accent-primary)] hover:underline shrink-0 rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                >
                  {privyEnabled ? "Sign in" : "Connect wallet"}
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                aria-pressed={template === "tokens"}
                onClick={() => {
                  setTemplate("tokens");
                  setDurationMins(60);
                  setVolPct(58);
                  setQuestion(
                    `Will ${assetA} outperform ${assetB} over the next 60 minutes?`
                  );
                }}
                className={`btn-crisp p-3 rounded-lg border text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                  template === "tokens"
                    ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                    : "bg-[var(--bg-void)] border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)]"
                }`}
              >
                <div className="font-medium text-[var(--ink-primary)]">
                  Token sprint
                </div>
                <div className="text-[13px] text-[var(--ink-muted)] mt-0.5">
                  CoinGecko DEX
                </div>
              </button>

              <button
                type="button"
                aria-pressed={template === "poker"}
                onClick={() => {
                  setTemplate("poker");
                  setDurationMins(240);
                  setVolPct(65);
                  setQuestion("WSOP Paradise: Negreanu reaches Final Table?");
                }}
                className={`btn-crisp p-3 rounded-lg border text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                  template === "poker"
                    ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                    : "bg-[var(--bg-void)] border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)]"
                }`}
              >
                <div className="font-medium text-[var(--ink-primary)]">
                  WSOP Poker
                </div>
                <div className="text-[13px] text-[var(--ink-muted)] mt-0.5">
                  Official stream
                </div>
              </button>

              <button
                type="button"
                aria-pressed={template === "sports"}
                onClick={() => {
                  setTemplate("sports");
                  setDurationMins(120);
                  setVolPct(48);
                  setQuestion("Will Dortmund beat Schalke 04 in regulation?");
                }}
                className={`btn-crisp p-3 rounded-lg border text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                  template === "sports"
                    ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                    : "bg-[var(--bg-void)] border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)]"
                }`}
              >
                <div className="font-medium text-[var(--ink-primary)]">
                  Live match
                </div>
                <div className="text-[13px] text-[var(--ink-muted)] mt-0.5">
                  Continuous clock
                </div>
              </button>
            </div>

            {template === "tokens" && (
              <div className="grid grid-cols-2 gap-3">
                <div className="min-w-0">
                  <label
                    htmlFor="create-asset-a"
                    className="block text-[13px] text-[var(--ink-muted)] mb-1.5"
                  >
                    Asset A (Yes)
                  </label>
                  <input
                    id="create-asset-a"
                    name="assetA"
                    maxLength={16}
                    autoComplete="off"
                    spellCheck={false}
                    autoCapitalize="characters"
                    autoCorrect="off"
                    placeholder="JUP…"
                    value={assetA}
                    onChange={(e) => {
                      setAssetA(e.target.value);
                      setQuestion(
                        `Will ${e.target.value.toUpperCase()} outperform ${assetB.toUpperCase()} over the next ${durationMins} minutes?`
                      );
                    }}
                    className="w-full h-10 sm:h-9 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--accent-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 px-3 font-mono-num text-base sm:text-sm text-[var(--ink-primary)] transition-colors duration-150"
                  />
                </div>
                <div className="min-w-0">
                  <label
                    htmlFor="create-asset-b"
                    className="block text-[13px] text-[var(--ink-muted)] mb-1.5"
                  >
                    Asset B (No)
                  </label>
                  <input
                    id="create-asset-b"
                    name="assetB"
                    maxLength={16}
                    autoComplete="off"
                    spellCheck={false}
                    autoCapitalize="characters"
                    autoCorrect="off"
                    placeholder="RAY…"
                    value={assetB}
                    onChange={(e) => {
                      setAssetB(e.target.value);
                      setQuestion(
                        `Will ${assetA.toUpperCase()} outperform ${e.target.value.toUpperCase()} over the next ${durationMins} minutes?`
                      );
                    }}
                    className="w-full h-10 sm:h-9 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--accent-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 px-3 font-mono-num text-base sm:text-sm text-[var(--ink-primary)] transition-colors duration-150"
                  />
                </div>
              </div>
            )}

            {/* One-click 5m–15m pm-AMM Micro-Market Presets */}
            <div className="space-y-1.5">
              <div className="text-[13px] text-[var(--ink-muted)]">
                Quick micro-market presets (≥ 5m on-chain)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  {
                    label: "SOL 5m Up/Down",
                    tmpl: "tokens" as const,
                    dur: 5,
                    vol: 72,
                    q: "SOL Up or Down in next 5m?",
                  },
                  {
                    label: "BTC 5m Up/Down",
                    tmpl: "tokens" as const,
                    dur: 5,
                    vol: 55,
                    q: "BTC Up or Down in next 5m?",
                  },
                  {
                    label: "NBA Qtr 12m",
                    tmpl: "sports" as const,
                    dur: 12,
                    vol: 48,
                    q: "Will Home team win the current NBA quarter?",
                  },
                  {
                    label: "Soccer 15m",
                    tmpl: "sports" as const,
                    dur: 15,
                    vol: 52,
                    q: "Goal scored in next 15m window?",
                  },
                  {
                    label: "WSOP 15m",
                    tmpl: "poker" as const,
                    dur: 15,
                    vol: 65,
                    q: "WSOP Paradise: Bustout before next blind level?",
                  },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setTemplate(preset.tmpl);
                      setDurationMins(preset.dur);
                      setVolPct(preset.vol);
                      setQuestion(preset.q);
                    }}
                    className="btn-crisp h-7 px-2.5 rounded-full bg-[var(--bg-void)] hover:bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[13px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="create-market-question"
                  className="text-[13px] text-[var(--ink-muted)]"
                >
                  Market question
                </label>
                {canDeployOnchain && (
                  <span className="font-mono-num text-[13px] text-[var(--ink-muted)]">
                    {Math.min(question.length, PM_AMM_MAX_NAME_BYTES)}/{PM_AMM_MAX_NAME_BYTES}B
                  </span>
                )}
              </div>
              <input
                id="create-market-question"
                name="marketQuestion"
                autoComplete="off"
                placeholder="Will SOL outperform ETH over 60 minutes?…"
                maxLength={canDeployOnchain ? PM_AMM_MAX_NAME_BYTES : 160}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                className="w-full h-10 sm:h-9 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--accent-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 px-3 text-base sm:text-sm text-[var(--ink-primary)] transition-colors duration-150"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0">
                <label
                  htmlFor="create-duration"
                  className="block text-[13px] text-[var(--ink-muted)] mb-1.5"
                >
                  Duration
                </label>
                <select
                  id="create-duration"
                  name="durationMinutes"
                  value={durationMins}
                  onChange={(e) => setDurationMins(Number(e.target.value))}
                  className="w-full h-10 sm:h-9 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--accent-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 px-3 font-mono-num text-base sm:text-sm text-[var(--ink-primary)] transition-colors duration-150"
                >
                  <option value={5}>5 minutes (pm-AMM min)</option>
                  <option value={12}>12 minutes (NBA quarter)</option>
                  <option value={15}>15 minutes (Micro window)</option>
                  <option value={60}>60 minutes</option>
                  <option value={120}>2 hours</option>
                  <option value={1440}>24 hours</option>
                </select>
              </div>
              {canDeployOnchain ? (
                <div className="min-w-0">
                  <label
                    htmlFor="create-initial-liq"
                    className="block text-[13px] text-[var(--ink-muted)] mb-1.5"
                  >
                    Seed liquidity (<span translate="no">{usdcSymbol}</span>)
                  </label>
                  <input
                    id="create-initial-liq"
                    name="initialLiquidityUsdc"
                    type="number"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="10…"
                    min={0}
                    step={5}
                    value={initialLiqStr}
                    onChange={(e) => setInitialLiqStr(e.target.value)}
                    className="w-full h-10 sm:h-9 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--accent-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 px-3 font-mono-num text-base sm:text-sm text-[var(--ink-primary)] transition-colors duration-150"
                  />
                </div>
              ) : (
                <div className="min-w-0">
                  <label
                    htmlFor="create-vol-pct"
                    className="block text-[13px] text-[var(--ink-muted)] mb-1.5"
                  >
                    Realized volatility (σ %)
                  </label>
                  <input
                    id="create-vol-pct"
                    name="realizedVolatilityPct"
                    type="number"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="58…"
                    min={10}
                    max={300}
                    value={Number.isFinite(volPct) ? volPct : ""}
                    onChange={(e) => {
                      const parsed = Number.parseFloat(e.target.value);
                      setVolPct(Number.isFinite(parsed) ? parsed : 10);
                    }}
                    className="w-full h-10 sm:h-9 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] focus:border-[var(--accent-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40 px-3 font-mono-num text-base sm:text-sm text-[var(--ink-primary)] transition-colors duration-150"
                  />
                </div>
              )}
            </div>

            <div className="rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)] px-3.5 py-3 space-y-2 font-mono-num">
              {canDeployOnchain ? (
                <>
                  <div className="flex justify-between text-[var(--ink-secondary)]">
                    <span className="font-sans text-[var(--ink-muted)]">
                      Program
                    </span>
                    <span
                      title={PM_AMM_PROGRAM_ID}
                      translate="no"
                      className="font-medium text-[var(--ink-primary)]"
                    >
                      {shortenAddress(PM_AMM_PROGRAM_ID)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[var(--ink-secondary)]">
                    <span className="font-sans text-[var(--ink-muted)]">
                      Seed deposit
                    </span>
                    <span className="font-medium text-[var(--ink-primary)]">
                      {formatUsdPrecise(initialLiqUsdc)}{" "}
                      <span translate="no">{usdcSymbol}</span>
                    </span>
                  </div>
                  <div className="flex justify-between text-[var(--ink-secondary)]">
                    <span className="font-sans text-[var(--ink-muted)]">
                      Protocol swap fee
                    </span>
                    <span className="font-medium text-[var(--yes-text)]">
                      {(PM_AMM_SWAP_FEE_BPS / 100).toFixed(2)}%
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex justify-between text-[var(--ink-secondary)]">
                    <span className="font-sans text-[var(--ink-muted)]">
                      Risk tier
                    </span>
                    <span className="font-medium text-[var(--ink-primary)]">
                      {calibration.riskTier}
                    </span>
                  </div>
                  <div className="flex justify-between text-[var(--ink-secondary)]">
                    <span className="font-sans text-[var(--ink-muted)]">
                      Initial depth L₀
                    </span>
                    <span className="font-medium text-[var(--ink-primary)]">
                      ${calibration.recommendedL0.toLocaleString("en-US")}
                    </span>
                  </div>
                  <div className="flex justify-between text-[var(--ink-secondary)]">
                    <span className="font-sans text-[var(--ink-muted)]">
                      LP protection fee
                    </span>
                    <span className="font-medium text-[var(--yes-text)]">
                      {(calibration.recommendedFeeBps / 100).toFixed(2)}%
                    </span>
                  </div>
                </>
              )}
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="rounded-lg bg-[var(--no-muted)] border border-[var(--no-border)] px-3 py-2 flex items-start gap-2 text-[13px] text-[var(--no-text)]"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.5} aria-hidden="true" />
                <span className="break-words">{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={deploying}
              className="btn-crisp w-full h-11 sm:h-10 px-4 rounded-lg bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-ink)] font-medium text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-1"
            >
              {deploying ? (
                <>
                  <Loader2 className="w-4 h-4 motion-safe:animate-spin shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  <span>Deploying on Solana…</span>
                </>
              ) : canDeployOnchain ? (
                <span>Deploy on Solana (pm-AMM)</span>
              ) : (
                <span className="truncate">
                  Create paper arena (connect wallet to deploy on-chain)
                </span>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
