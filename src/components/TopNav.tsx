"use client";

import React from "react";
import { Plus, Wallet } from "lucide-react";
import { KindredEmblem } from "./KindredEmblem";

interface TopNavProps {
  activeView: "lobby" | "arena";
  onGoLobby: () => void;
  network: "devnet" | "mainnet";
  onToggleNetwork: (n: "devnet" | "mainnet") => void;
  liveSim: boolean;
  onToggleLiveSim: () => void;
  walletConnected: boolean;
  usdcBalance: number;
  onToggleWallet: () => void;
  onOpenCreate: () => void;
}

export function TopNav({
  activeView,
  onGoLobby,
  network,
  onToggleNetwork,
  liveSim,
  onToggleLiveSim,
  walletConnected,
  usdcBalance,
  onToggleWallet,
  onOpenCreate,
}: TopNavProps) {
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border-mist)] bg-[var(--bg-surface)]/95 backdrop-blur-md">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
        {/* Left: Brand + Plain Text Nav Links */}
        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={onGoLobby}
            className="flex items-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lamb)] rounded-md"
          >
            <KindredEmblem className="w-6 h-6" />
            <span className="font-brand text-sm text-[var(--ink-primary)] font-bold">
              KINDRED
            </span>
            <span className="hidden sm:inline font-mono-num text-[11px] text-[var(--ink-muted)] border-l border-[var(--border-mist)] pl-2.5">
              pm-AMM
            </span>
          </button>

          <nav className="hidden md:flex items-center gap-5" aria-label="Primary">
            <button
              type="button"
              onClick={onGoLobby}
              className={`text-xs transition-colors duration-150 ${
                activeView === "lobby"
                  ? "font-semibold text-[var(--ink-primary)]"
                  : "font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              Live Markets
            </button>
            <button
              type="button"
              onClick={onOpenCreate}
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors duration-150"
            >
              <Plus className="w-3.5 h-3.5" />
              New Arena
            </button>
          </nav>
        </div>

        {/* Right: Minimal Utility Rail */}
        <div className="flex items-center gap-3.5">
          <button
            type="button"
            onClick={onToggleLiveSim}
            title="Toggle real-time live simulation"
            className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-mono-num font-semibold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors duration-150"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                liveSim
                  ? "bg-[var(--wolf-bright)] animate-live-dot"
                  : "bg-[var(--border-strong)]"
              }`}
            />
            <span
              className={
                liveSim ? "text-[var(--ink-primary)]" : "text-[var(--ink-muted)]"
              }
            >
              {liveSim ? "LIVE" : "PAUSED"}
            </span>
          </button>

          {/* Subtle Segmented Network Toggle */}
          <div
            role="group"
            aria-label="Solana network"
            className="flex items-center p-0.5 rounded-md bg-[var(--bg-elevated)]"
          >
            <button
              type="button"
              onClick={() => onToggleNetwork("devnet")}
              className={`px-2.5 py-1 rounded-sm text-[11px] font-mono-num font-medium transition-colors duration-150 ${
                network === "devnet"
                  ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-[0_1px_2px_rgba(20,18,43,0.06)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              Devnet
            </button>
            <button
              type="button"
              onClick={() => onToggleNetwork("mainnet")}
              className={`px-2.5 py-1 rounded-sm text-[11px] font-mono-num font-medium transition-colors duration-150 ${
                network === "mainnet"
                  ? "bg-[var(--bg-surface)] text-[var(--lamb)] shadow-[0_1px_2px_rgba(20,18,43,0.06)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              Mainnet
            </button>
          </div>

          <span className="hidden xl:inline text-[11px] font-mono-num text-[var(--ink-muted)]">
            Data by CoinGecko API
          </span>

          <button
            type="button"
            onClick={onToggleWallet}
            className="btn-crisp inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--ink-primary)] hover:bg-[var(--ink-primary)]/90 text-white text-xs font-semibold"
          >
            <Wallet className="w-3.5 h-3.5 opacity-85" />
            {walletConnected ? (
              <span className="font-mono-num">
                ${usdcBalance.toFixed(0)} · 7xKp..9m
              </span>
            ) : (
              <span>Connect</span>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
