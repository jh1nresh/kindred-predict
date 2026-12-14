"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  Droplets,
  ExternalLink,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  formatCompactUsd,
  formatUsdPrecise,
  safeNumber,
} from "@/lib/format";
import { requestDevnetAirdrop } from "@/lib/pm-amm-onchain";
import {
  COINGECKO_ATTRIBUTION_URL,
  PM_AMM_DEVNET_APP_URL,
  SOLANA_FAUCET_URL,
  shortenAddress,
  solscanAccountUrl,
  solscanTxUrl,
} from "@/lib/solana-config";
import { KindredEmblem } from "./KindredEmblem";
import { useKindredWallet, type WalletMode } from "./KindredWalletProvider";

interface TopNavProps {
  activeView: "lobby" | "earn" | "portfolio" | "arena";
  onGoMarkets: () => void;
  onGoEarn?: () => void;
  onGoPortfolio: () => void;
  positionCount: number;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  curatorMode?: boolean;
  onOpenCreate?: () => void;
}

function getWalletModeDetail(mode: WalletMode): string {
  if (mode === "privy-embedded") return "Embedded wallet";
  if (mode === "privy-external") return "Solana wallet";
  if (mode === "browser") return "Solana wallet";
  return "Paper account";
}

export function TopNav({
  activeView,
  onGoMarkets,
  onGoEarn,
  onGoPortfolio,
  positionCount,
  searchQuery,
  onSearchChange,
  curatorMode = false,
  onOpenCreate,
}: TopNavProps) {
  const {
    ready,
    privyEnabled,
    authenticated,
    walletMode,
    address,
    shortAddress,
    network,
    setNetwork,
    solBalance,
    onchainUsdcBalance,
    usdcBalance,
    login,
    logout,
    refreshBalances,
    walletError,
  } = useKindredWallet();

  const searchInputRef = useRef<HTMLInputElement>(null);
  const walletMenuRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [refreshingBalances, setRefreshingBalances] = useState(false);
  const [airdropping, setAirdropping] = useState(false);
  const [airdropStatus, setAirdropStatus] = useState<{
    ok: boolean;
    message: string;
    txUrl?: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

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
        if (activeView !== "lobby") {
          onGoMarkets();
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
      } else if (e.key === "Escape" && menuOpen) {
        setMenuOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeView, menuOpen, onGoMarkets, onSearchChange, searchQuery]);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        walletMenuRef.current &&
        !walletMenuRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [menuOpen]);

  const hasWallet = Boolean(address);
  const safeUsdc = Math.max(0, safeNumber(usdcBalance, 0));
  const usdcSymbol =
    network === "devnet" && address ? "mUSDC" : "USDC";
  const modeDetail = getWalletModeDetail(walletMode);
  const compactUsdc =
    hasWallet && onchainUsdcBalance === null
      ? null
      : safeUsdc >= 100_000
        ? formatCompactUsd(safeUsdc)
        : safeUsdc < 1_000
          ? formatUsdPrecise(safeUsdc)
          : `$${Math.round(safeUsdc).toLocaleString("en-US")}`;

  const handleWalletButtonClick = () => {
    if (!authenticated) {
      login();
      return;
    }
    setMenuOpen((prev) => !prev);
  };

  const handleCopyAddress = async () => {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleRefreshBalances = async () => {
    setRefreshingBalances(true);
    try {
      await refreshBalances();
    } finally {
      setRefreshingBalances(false);
    }
  };

  const handleDevnetAirdrop = async () => {
    if (!address || airdropping) return;
    setAirdropping(true);
    setAirdropStatus(null);
    try {
      const result = await requestDevnetAirdrop(address);
      const sig = result.faucetSignature ?? result.solAirdropSignature;
      setAirdropStatus({
        ok: result.ok,
        message: result.message,
        txUrl: sig ? solscanTxUrl(sig, "devnet") : undefined,
      });
      await refreshBalances();
    } catch (err) {
      setAirdropStatus({
        ok: false,
        message:
          err instanceof Error && err.message
            ? err.message
            : "Devnet airdrop failed. Try the faucet link below.",
      });
    } finally {
      setAirdropping(false);
    }
  };

  const handleLogout = async () => {
    setMenuOpen(false);
    setAirdropStatus(null);
    await logout();
  };

  const handleSwitchNetwork = (next: "devnet" | "mainnet") => {
    setAirdropStatus(null);
    setNetwork(next);
  };

  return (
    <header className="sticky top-0 z-40 safe-top bg-[var(--bg-void)]/90 backdrop-blur-md border-b border-[var(--border-hairline)] y2k-header-bar">
      <div className="max-w-[1440px] mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2.5 sm:gap-4">
        {/* Left: Y2K Chrome-Orbital Emblem + Wordmark + Segmented Terminal Navigation */}
        <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
          <button
            type="button"
            onClick={onGoMarkets}
            aria-label="Kindred home"
            className="group flex items-center gap-2 shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/50 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-void)]"
          >
            <KindredEmblem className="w-8 h-8 transition-transform duration-150 group-hover:scale-105" />
            <span className="hidden sm:inline-flex items-baseline gap-1.5 leading-none">
              <span
                translate="no"
                className="font-display text-lg font-semibold italic tracking-tight y2k-chrome-text"
              >
                Kindred
              </span>
              <span
                translate="no"
                className="op1-box-tag text-[11px] text-[var(--range-text)] border-[var(--range-border)]"
              >
                2K·PM
              </span>
            </span>
          </button>

          <nav
            className="flex items-center gap-0.5 p-1 rounded-full bg-[var(--op1-screen)] border border-[var(--border-strong)] shadow-[inset_0_1px_0_rgba(220,230,242,0.1)] shrink-0"
            aria-label="Primary"
          >
            <button
              type="button"
              onClick={onGoMarkets}
              aria-current={activeView === "lobby" ? "page" : undefined}
              className={`rounded-full px-2 sm:px-3.5 py-1 text-xs sm:text-sm font-medium border transition-[background-color,border-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45 ${
                activeView === "lobby"
                  ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                  : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              Markets
            </button>
            <button
              type="button"
              onClick={() => onGoEarn?.()}
              aria-current={activeView === "earn" ? "page" : undefined}
              className={`rounded-full px-2 sm:px-3.5 py-1 text-xs sm:text-sm font-medium inline-flex items-center gap-1 sm:gap-1.5 border transition-[background-color,border-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45 ${
                activeView === "earn"
                  ? "bg-[var(--yield-surface)] border-[var(--yield-border)] text-[var(--yield-text)]"
                  : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-[var(--yield-text)] shrink-0"
              />
              <span>Earn</span>
            </button>
            <button
              type="button"
              onClick={onGoPortfolio}
              aria-current={activeView === "portfolio" ? "page" : undefined}
              className={`rounded-full px-2 sm:px-3.5 py-1 text-xs sm:text-sm font-medium inline-flex items-center gap-1 sm:gap-1.5 border transition-[background-color,border-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45 ${
                activeView === "portfolio"
                  ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                  : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <span>Portfolio</span>
              {positionCount > 0 && (
                <span
                  className={`h-5 min-w-5 px-1.5 rounded-full font-mono-num text-[13px] inline-flex items-center justify-center leading-none ${
                    activeView === "portfolio"
                      ? "bg-[var(--yes-muted)] text-[var(--yes-text)] border border-[var(--yes-border)]"
                      : "bg-[var(--bg-subtle)] text-[var(--ink-primary)] border border-[var(--border-hairline)]"
                  }`}
                >
                  {positionCount}
                </span>
              )}
            </button>
          </nav>

          {curatorMode && onOpenCreate && (
            <button
              type="button"
              onClick={onOpenCreate}
              className="hidden lg:inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium text-[var(--yes-text)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] transition-[border-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45"
            >
              <span>Curator · New market</span>
            </button>
          )}
        </div>

        {/* Center / Right: Pill Search + Network Toggle + Attribution + Wallet CTA */}
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          {/* Search Input with / Keycap */}
          <div className="hidden sm:flex items-center h-9 w-44 lg:w-60 rounded-full bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus-within:border-[var(--accent-primary)] focus-within:ring-2 focus-within:ring-[var(--accent-primary)]/25 px-3 gap-2 transition-[border-color,box-shadow] duration-150">
            <label htmlFor="top-nav-market-search" className="sr-only">
              Search markets
            </label>
            <Search
              className="w-4 h-4 text-[var(--ink-muted)] shrink-0"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <input
              id="top-nav-market-search"
              name="market-search"
              ref={searchInputRef}
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={searchQuery}
              onChange={(e) => {
                if (activeView !== "lobby") onGoMarkets();
                onSearchChange(e.target.value);
              }}
              placeholder="Search markets…"
              aria-label="Search markets"
              className="w-full min-w-0 bg-transparent text-base sm:text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none [&::-webkit-search-cancel-button]:appearance-none"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                aria-label="Clear search"
                className="rounded-full p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              </button>
            ) : (
              <kbd
                aria-hidden="true"
                className="inline-flex items-center justify-center h-5 min-w-5 px-1 rounded bg-[var(--bg-elevated)] border border-[var(--border-hairline)] font-mono-num text-[13px] text-[var(--ink-muted)] leading-none"
              >
                /
              </kbd>
            )}
          </div>

          {/* Connected Mainnet / Devnet Segmented Toggle */}
          <div
            role="group"
            aria-label="Solana network"
            className="hidden md:flex items-center h-9 p-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-hairline)] gap-0.5"
          >
            <button
              type="button"
              aria-pressed={network === "mainnet"}
              title="Solana Mainnet — live $PREDICT pools & Jupiter Any-Token Zap"
              onClick={() => handleSwitchNetwork("mainnet")}
              className={`h-full px-2.5 rounded-full text-[13px] font-mono-num font-medium inline-flex items-center gap-1.5 border transition-[background-color,border-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45 ${
                network === "mainnet"
                  ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                  : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {network === "mainnet" && (
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-[var(--yes)] shrink-0"
                />
              )}
              <span>Mainnet</span>
            </button>
            <button
              type="button"
              aria-pressed={network === "devnet"}
              title="Solana Devnet — free mUSDC faucet & live kLP Anchor Vault"
              onClick={() => handleSwitchNetwork("devnet")}
              className={`h-full px-2.5 rounded-full text-[13px] font-mono-num font-medium inline-flex items-center gap-1.5 border transition-[background-color,border-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45 ${
                network === "devnet"
                  ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                  : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {network === "devnet" && (
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-[var(--accent-primary)] shrink-0"
                />
              )}
              <span>Devnet</span>
            </button>
          </div>

          <a
            href={COINGECKO_ATTRIBUTION_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden xl:inline text-[13px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors duration-150 whitespace-nowrap"
          >
            Data by CoinGecko API
          </a>

          {/* Mobile Curator-only New Market Trigger */}
          {curatorMode && onOpenCreate && (
            <button
              type="button"
              onClick={onOpenCreate}
              aria-label="Curator: New market"
              title="Curator: Create pm-AMM market"
              className="btn-crisp lg:hidden h-9 w-9 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center justify-center text-[var(--accent-primary)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45"
            >
              <Plus className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
            </button>
          )}

          {/* Wallet Trigger + Popover */}
          <div ref={walletMenuRef} className="relative shrink-0">
            <button
              type="button"
              disabled={!ready}
              onClick={handleWalletButtonClick}
              aria-expanded={authenticated ? menuOpen : undefined}
              aria-haspopup={authenticated ? "dialog" : undefined}
              title={
                authenticated
                  ? hasWallet
                    ? `${onchainUsdcBalance === null ? "Syncing" : formatUsdPrecise(safeUsdc)} ${usdcSymbol} · ${address} (${modeDetail})`
                    : "Paper simulator active (no Solana wallet connected)"
                  : privyEnabled
                    ? "Sign in with Privy or Solana wallet"
                    : "Connect Solana wallet"
              }
              className={`btn-crisp h-9 rounded-full text-xs sm:text-sm whitespace-nowrap inline-flex items-center gap-2 shrink-0 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-void)] ${
                authenticated
                  ? "max-w-52 sm:max-w-64 px-3 bg-[var(--op1-screen)] hover:bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--ink-primary)] font-medium transition-colors duration-150"
                  : "y2k-chrome-btn max-w-44 sm:max-w-64 px-3.5 sm:px-4 text-[var(--cta-ink)] font-semibold"
              }`}
            >
              {authenticated ? (
                <>
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      hasWallet
                        ? network === "devnet"
                          ? "bg-[var(--accent-primary)]"
                          : "bg-[var(--yes)]"
                        : "bg-[var(--ink-muted)]"
                    }`}
                  />
                  {hasWallet ? (
                    <span className="inline-flex items-center gap-1.5 font-mono-num min-w-0 truncate">
                      {compactUsdc && (
                        <>
                          <span className="text-[var(--ink-primary)] font-medium">
                            {compactUsdc}
                          </span>
                          <span
                            aria-hidden="true"
                            className="h-3 w-px bg-[var(--border-strong)] shrink-0"
                          />
                        </>
                      )}
                      <span className="text-[var(--ink-secondary)] truncate">
                        {shortAddress}
                      </span>
                    </span>
                  ) : (
                    <span className="font-mono-num truncate">Paper mode</span>
                  )}
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0 transition-transform duration-150 ${
                      menuOpen ? "rotate-180" : ""
                    }`}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </>
              ) : privyEnabled ? (
                <span>Sign in</span>
              ) : (
                <>
                  <span className="sm:hidden">Connect</span>
                  <span className="hidden sm:inline">Connect wallet</span>
                </>
              )}
            </button>

            {authenticated && menuOpen && (
              <div
                role="dialog"
                aria-label="Wallet menu"
                className="modal-panel-enter absolute right-0 top-full mt-2 w-76 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto overscroll-contain rounded-xl bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl z-50"
              >
                {/* Account Header: Wallet Identity + Address Actions */}
                <div className="px-4 py-3.5 border-b border-[var(--border-hairline)] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        aria-hidden="true"
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          walletMode === "demo"
                            ? "bg-[var(--ink-muted)]"
                            : network === "devnet"
                              ? "bg-[var(--accent-primary)]"
                              : "bg-[var(--yes)]"
                        }`}
                      />
                      <span className="text-xs font-medium text-[var(--ink-secondary)] truncate">
                        {modeDetail}
                      </span>
                    </div>
                    <span
                      className={`font-mono-num text-xs px-2 py-0.5 rounded-full border shrink-0 ${
                        network === "devnet"
                          ? "bg-[var(--range-muted)] border-[var(--range-border)] text-[var(--range-text)]"
                          : "bg-[var(--yes-muted)] border-[var(--yes-border)] text-[var(--yes-text)]"
                      }`}
                    >
                      {network === "devnet" ? "Devnet" : "Mainnet"}
                    </span>
                  </div>

                  {address ? (
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={handleCopyAddress}
                        title={`Copy ${address}`}
                        className="group inline-flex items-center gap-1.5 font-mono-num text-sm font-medium text-[var(--ink-primary)] hover:text-[var(--accent-primary)] transition-colors duration-150 truncate min-w-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45"
                      >
                        <span translate="no" className="truncate">
                          {shortenAddress(address, 6)}
                        </span>
                        {copied ? (
                          <Check
                            className="w-3.5 h-3.5 text-[var(--yes-text)] shrink-0"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        ) : (
                          <Copy
                            className="w-3.5 h-3.5 text-[var(--ink-muted)] group-hover:text-[var(--accent-primary)] shrink-0 transition-colors duration-150"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        )}
                      </button>

                      <a
                        href={solscanAccountUrl(address, network)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors duration-150 shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45"
                      >
                        <span translate="no">Solscan</span>
                        <ExternalLink
                          className="w-3 h-3"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      </a>
                    </div>
                  ) : (
                    <p className="text-xs text-[var(--ink-muted)] leading-relaxed">
                      Simulated paper account active. Connect a Solana wallet to
                      sign live transactions.
                    </p>
                  )}
                </div>

                {/* Balances: Single Unified OP-1 Hairline Split */}
                <div className="px-4 py-3.5 border-b border-[var(--border-hairline)] space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--ink-muted)]">Balances</span>
                    {address && (
                      <button
                        type="button"
                        onClick={handleRefreshBalances}
                        disabled={refreshingBalances}
                        className="inline-flex items-center gap-1 rounded text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors duration-150 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${
                            refreshingBalances ? "motion-safe:animate-spin" : ""
                          }`}
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        <span>Refresh</span>
                      </button>
                    )}
                  </div>

                  <div className="rounded-lg border border-[var(--op1-border)] bg-[var(--op1-border)] grid grid-cols-2 gap-px overflow-hidden">
                    <div className="bg-[var(--op1-screen)] px-3 py-2.5 min-w-0">
                      <div
                        translate="no"
                        className="text-xs text-[var(--ink-muted)]"
                      >
                        {usdcSymbol}
                      </div>
                      <div
                        title={
                          hasWallet
                            ? onchainUsdcBalance === null
                              ? walletError
                                ? "Balance unavailable"
                                : "Syncing balance"
                              : `${formatUsdPrecise(safeUsdc)} ${usdcSymbol}`
                            : "Connect a Solana wallet to view live USDC balance"
                        }
                        className="font-mono-num text-sm font-medium text-[var(--ink-primary)] mt-1 truncate"
                      >
                        {!hasWallet
                          ? "—"
                          : onchainUsdcBalance === null
                            ? walletError
                              ? "—"
                              : "Syncing…"
                            : formatUsdPrecise(safeUsdc)}
                      </div>
                    </div>
                    <div className="bg-[var(--op1-screen)] px-3 py-2.5 min-w-0">
                      <div
                        translate="no"
                        className="text-xs text-[var(--ink-muted)]"
                      >
                        SOL
                      </div>
                      <div className="font-mono-num text-sm font-medium text-[var(--ink-primary)] mt-1 truncate">
                        {address
                          ? solBalance !== null
                            ? `${safeNumber(solBalance, 0).toFixed(3)} SOL`
                            : walletError
                              ? "—"
                              : "Loading…"
                          : "N/A"}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Mobile Network Switcher inside Popover */}
                <div className="md:hidden px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2">
                  <span className="text-[13px] text-[var(--ink-muted)]">
                    Network
                  </span>
                  <div
                    role="group"
                    aria-label="Solana network"
                    className="flex items-center h-8 p-0.5 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)]"
                  >
                    <button
                      type="button"
                      aria-pressed={network === "mainnet"}
                      title="Solana Mainnet — live $PREDICT pools & Jupiter Any-Token Zap"
                      onClick={() => handleSwitchNetwork("mainnet")}
                      className={`h-full px-2.5 rounded-md text-[13px] font-mono-num font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45 ${
                        network === "mainnet"
                          ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                          : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                      }`}
                    >
                      Mainnet
                    </button>
                    <button
                      type="button"
                      aria-pressed={network === "devnet"}
                      title="Solana Devnet — free mUSDC faucet & live kLP Anchor Vault"
                      onClick={() => handleSwitchNetwork("devnet")}
                      className={`h-full px-2.5 rounded-md text-[13px] font-mono-num font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45 ${
                        network === "devnet"
                          ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                          : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                      }`}
                    >
                      Devnet
                    </button>
                  </div>
                </div>

                {/* Devnet Faucet Actions */}
                {network === "devnet" && (
                  <div className="px-4 py-3 border-b border-[var(--border-hairline)] space-y-2">
                    <div className="text-[13px] text-[var(--ink-muted)]">
                      Devnet funding
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={handleDevnetAirdrop}
                        disabled={!address || airdropping}
                        title={
                          address
                            ? "Request Devnet mUSDC and 1 SOL drip"
                            : "Connect a Solana wallet to airdrop on Devnet"
                        }
                        className="btn-crisp h-9 sm:h-8 px-2.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] inline-flex items-center justify-center gap-1.5 text-[13px] font-medium text-[var(--ink-primary)] disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45"
                      >
                        <Droplets
                          className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {airdropping ? "Funding…" : "Airdrop 1 SOL"}
                        </span>
                      </button>

                      <a
                        href={PM_AMM_DEVNET_APP_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-crisp h-9 sm:h-8 px-2.5 rounded-lg bg-[var(--bg-void)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] inline-flex items-center justify-center gap-1 text-[13px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45"
                      >
                        <span className="truncate">mUSDC faucet</span>
                        <ExternalLink
                          className="w-3 h-3 shrink-0"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      </a>
                    </div>

                    {airdropStatus && (
                      <div
                        role="status"
                        aria-live="polite"
                        className={`rounded-lg px-2.5 py-2 border text-[13px] leading-snug ${
                          airdropStatus.ok
                            ? "bg-[var(--yes-muted)] border-[var(--yes-border)] text-[var(--yes-text)]"
                            : "bg-[var(--no-muted)] border-[var(--no-border)] text-[var(--no-text)]"
                        }`}
                      >
                        <p className="break-words">{airdropStatus.message}</p>
                        <div className="mt-1 flex items-center gap-3">
                          {airdropStatus.txUrl && (
                            <a
                              href={airdropStatus.txUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45"
                            >
                              <span>View on Solscan</span>
                              <ExternalLink
                                className="w-3 h-3"
                                strokeWidth={1.5}
                                aria-hidden="true"
                              />
                            </a>
                          )}
                          {!airdropStatus.ok && (
                            <a
                              href={SOLANA_FAUCET_URL}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45"
                            >
                              <span>Solana faucet</span>
                              <ExternalLink
                                className="w-3 h-3"
                                strokeWidth={1.5}
                                aria-hidden="true"
                              />
                            </a>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {walletError && (
                  <div
                    role="alert"
                    aria-live="polite"
                    className="px-4 py-2.5 border-b border-[var(--border-hairline)]"
                  >
                    <div className="rounded-lg bg-[var(--no-muted)] border border-[var(--no-border)] px-3 py-2 text-xs text-[var(--no-text)] leading-relaxed break-words">
                      {walletError}
                    </div>
                  </div>
                )}

                {/* Disconnect / Sign out */}
                <div className="p-2">
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="btn-crisp w-full h-9 sm:h-8 px-3 rounded-lg hover:bg-[var(--no-muted)] inline-flex items-center justify-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--no-text)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45"
                  >
                    <LogOut
                      className="w-3.5 h-3.5"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <span>{privyEnabled ? "Sign out" : "Disconnect"}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
