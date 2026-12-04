"use client";

import React, { useEffect, useRef } from "react";
import { Plus, Search, X } from "lucide-react";
import { formatCompactUsd, safeNumber } from "@/lib/format";
import { KindredEmblem } from "./KindredEmblem";

interface TopNavProps {
  activeView: "lobby" | "arena";
  activeNavSection: "markets" | "liquidity";
  onGoLobby: () => void;
  onGoLiquidity: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  network: "devnet" | "mainnet";
  onToggleNetwork: (n: "devnet" | "mainnet") => void;
  walletConnected: boolean;
  usdcBalance: number;
  onToggleWallet: () => void;
  onOpenCreate: () => void;
}

export function TopNav({
  activeView,
  activeNavSection,
  onGoLobby,
  onGoLiquidity,
  searchQuery,
  onSearchChange,
  network,
  onToggleNetwork,
  walletConnected,
  usdcBalance,
  onToggleWallet,
  onOpenCreate,
}: TopNavProps) {
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;

      if (e.key === "/" && !isTyping && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        if (activeView === "arena") {
          onGoLobby();
        }
        searchInputRef.current?.focus();
      } else if (
        e.key === "Escape" &&
        document.activeElement === searchInputRef.current
      ) {
        if (searchQuery) {
          onSearchChange("");
        } else {
          searchInputRef.current?.blur();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeView, onGoLobby, onSearchChange, searchQuery]);

  return (
    <header className="sticky top-0 z-40 safe-top border-b border-[var(--border-hairline)] bg-[var(--bg-void)]/95 backdrop-blur-md">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
        {/* Left: Emblem + Wordmark + Quiet Navigation */}
        <div className="flex items-center gap-6 min-w-0">
          <button
            type="button"
            onClick={onGoLobby}
            className="flex items-center gap-2.5 shrink-0 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
          >
            <KindredEmblem className="w-6 h-6" />
            <span className="text-base font-medium text-[var(--ink-primary)] leading-none">
              Kindred
            </span>
          </button>

          <nav className="hidden md:flex items-center gap-5" aria-label="Primary">
            <button
              type="button"
              onClick={onGoLobby}
              className={`rounded-md px-1 py-1 text-sm font-medium transition-colors duration-150 ${
                activeView === "lobby" && activeNavSection === "markets"
                  ? "text-[var(--ink-primary)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              Markets
            </button>
            <button
              type="button"
              onClick={onGoLiquidity}
              className={`rounded-md px-1 py-1 text-sm font-medium transition-colors duration-150 ${
                activeView === "lobby" && activeNavSection === "liquidity"
                  ? "text-[var(--ink-primary)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              Liquidity
            </button>
            <button
              type="button"
              onClick={onOpenCreate}
              className="rounded-md px-1 py-1 text-sm font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors duration-150"
            >
              New market
            </button>
          </nav>
        </div>

        {/* Center / Right: Compact Search + Utility Controls + Single Primary Wallet CTA */}
        <div className="flex items-center gap-3 min-w-0">
          {/* Search Input with / Keycap */}
          <div className="hidden sm:flex items-center h-8 w-52 lg:w-64 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus-within:border-[var(--border-strong)] px-2.5 gap-2 transition-colors duration-150">
            <Search
              className="w-4 h-4 text-[var(--ink-muted)] shrink-0"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="text"
              enterKeyHint="search"
              autoCapitalize="none"
              autoCorrect="off"
              value={searchQuery}
              onChange={(e) => {
                if (activeView === "arena") onGoLobby();
                onSearchChange(e.target.value);
              }}
              placeholder="Search markets"
              aria-label="Search markets"
              className="w-full min-w-0 bg-transparent text-base sm:text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                aria-label="Clear search"
                className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors duration-150"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            ) : (
              <kbd className="inline-flex items-center justify-center h-5 min-w-5 px-1 rounded bg-[var(--bg-elevated)] border border-[var(--border-hairline)] font-mono-num text-xs text-[var(--ink-muted)] leading-none">
                /
              </kbd>
            )}
          </div>

          {/* Quiet Devnet / Mainnet Toggle */}
          <div
            role="group"
            aria-label="Solana network"
            className="hidden md:flex items-center h-8 p-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
          >
            <button
              type="button"
              onClick={() => onToggleNetwork("devnet")}
              className={`h-full px-2.5 rounded-md text-xs font-mono-num font-medium transition-colors duration-150 ${
                network === "devnet"
                  ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
              }`}
            >
              Devnet
            </button>
            <button
              type="button"
              onClick={() => onToggleNetwork("mainnet")}
              className={`h-full px-2.5 rounded-md text-xs font-mono-num font-medium transition-colors duration-150 ${
                network === "mainnet"
                  ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
              }`}
            >
              Mainnet
            </button>
          </div>

          <span className="hidden xl:inline text-xs text-[var(--ink-muted)] whitespace-nowrap">
            Data by CoinGecko API
          </span>

          {/* Mobile New Market Trigger */}
          <button
            type="button"
            onClick={onOpenCreate}
            aria-label="New market"
            title="Create pm-AMM market"
            className="btn-crisp md:hidden h-10 w-10 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] shrink-0"
          >
            <Plus className="w-4 h-4" strokeWidth={1.5} />
          </button>

          {/* Single Crisp Off-White Primary Wallet Button */}
          <button
            type="button"
            onClick={onToggleWallet}
            title={
              walletConnected
                ? `$${safeNumber(usdcBalance, 0).toLocaleString("en-US", { maximumFractionDigits: 2 })} USDC · 7xKp...9mQz`
                : "Connect Solana wallet"
            }
            className="btn-crisp h-10 sm:h-8 max-w-48 px-3.5 sm:px-3 rounded-lg bg-[#eef1f7] hover:bg-[#dce2ee] text-[#0b0d13] text-xs font-medium whitespace-nowrap truncate shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
          >
            {walletConnected ? (
              <span className="font-mono-num">
                {safeNumber(usdcBalance, 0) >= 100_000
                  ? formatCompactUsd(usdcBalance)
                  : `$${Math.round(safeNumber(usdcBalance, 0)).toLocaleString("en-US")}`}{" "}
                · 7xKp..9m
              </span>
            ) : (
              <span>Connect wallet</span>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
