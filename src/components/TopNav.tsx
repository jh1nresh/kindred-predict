"use client";

import React from "react";
import { Radio, Plus, Wallet } from "lucide-react";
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
      <div className="max-w-[1440px] mx-auto px-4 sm:px-5 h-13 flex items-center justify-between gap-3">
        {/* Left: Brand + Nav */}
        <div className="flex items-center gap-5">
          <button
            type="button"
            onClick={onGoLobby}
            className="flex items-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lamb)] rounded-sm"
          >
            <KindredEmblem className="w-7 h-7" />
            <span className="font-brand text-sm tracking-[0.2em] text-[var(--ink-primary)] font-bold">
              KINDRED
            </span>
            <span className="hidden sm:inline font-mono-num text-[10px] uppercase tracking-[0.1em] text-[var(--ink-muted)] border-l border-[var(--border-mist)] pl-2">
              pm-AMM
            </span>
          </button>

          <nav className="hidden md:flex items-center gap-1">
            <button
              type="button"
              onClick={onGoLobby}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors duration-150 ${
                activeView === "lobby"
                  ? "bg-[var(--bg-elevated)] text-[var(--lamb)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              Live Markets
            </button>
            <button
              type="button"
              onClick={onOpenCreate}
              className="px-2.5 py-1 rounded-md text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--ink-primary)] flex items-center gap-1 transition-colors duration-150"
            >
              <Plus className="w-3.5 h-3.5" />
              New Arena
            </button>
          </nav>
        </div>

        {/* Right: Crisp Utility Rail */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleLiveSim}
            title="Toggle real-time live simulation"
            className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono-num font-semibold border transition-colors duration-150 ${
              liveSim
                ? "border-[var(--wolf-border)] bg-[var(--wolf-muted)] text-[var(--wolf)]"
                : "border-[var(--border-mist)] bg-[var(--bg-surface)] text-[var(--ink-muted)]"
            }`}
          >
            <Radio
              className={`w-3 h-3 ${liveSim ? "text-[var(--wolf-bright)] animate-live-dot" : ""}`}
            />
            {liveSim ? "LIVE" : "PAUSED"}
          </button>

          {/* Network Switcher */}
          <div className="flex items-center p-0.5 rounded-md bg-[var(--bg-void)] border border-[var(--border-mist)]">
            <button
              type="button"
              onClick={() => onToggleNetwork("devnet")}
              className={`px-2 py-0.5 rounded-xs text-[11px] font-mono-num font-medium transition-colors duration-150 ${
                network === "devnet"
                  ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] border border-[var(--border-mist)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              Devnet
            </button>
            <button
              type="button"
              onClick={() => onToggleNetwork("mainnet")}
              className={`px-2 py-0.5 rounded-xs text-[11px] font-mono-num font-medium transition-colors duration-150 ${
                network === "mainnet"
                  ? "bg-[var(--bg-surface)] text-[var(--lamb)] border border-[var(--lamb-border)]/40"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              Mainnet
            </button>
          </div>

          <span className="hidden xl:inline-flex items-center px-2 py-1 rounded-md bg-[var(--bg-void)] border border-[var(--border-mist)] text-[10px] font-mono-num text-[var(--ink-muted)]">
            Data by CoinGecko API
          </span>

          <button
            type="button"
            onClick={onToggleWallet}
            className={`sakuga-btn flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold border-[1.5px] border-[var(--ink-primary)] ${
              walletConnected
                ? "bg-[var(--bg-surface)] text-[var(--ink-primary)]"
                : "bg-[var(--lamb)] text-white"
            }`}
          >
            <Wallet className="w-3.5 h-3.5" />
            {walletConnected ? (
              <span className="font-mono-num">${usdcBalance.toFixed(0)} · 7xKp..9m</span>
            ) : (
              <span>Connect</span>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
