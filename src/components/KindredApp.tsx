"use client";

import React, { useEffect, useState } from "react";
import { ArrowLeft, Clock, Eye, Plus, Shield } from "lucide-react";
import {
  INITIAL_MARKETS,
  KindredMarket,
  MarketCategory,
} from "@/data/markets";
import { dynamicLiquidity } from "@/lib/pm-amm";
import { TopNav } from "./TopNav";
import { DualityBar } from "./DualityBar";
import { MarketCard } from "./MarketCard";
import { LiveCourtBroadcast, LiveStage } from "./LiveStage";
import { ArenaCharts } from "./ArenaCharts";
import { TradeTicket, UserPosition } from "./TradeTicket";
import { CreateMarketModal } from "./CreateMarketModal";
import {
  LambMark,
  WolfMark,
  formatCompactUsd,
  formatCountdown,
} from "./KindredEmblem";

type FilterKey = "all" | MarketCategory | "vault";

export function KindredApp() {
  const [markets, setMarkets] = useState<KindredMarket[]>(INITIAL_MARKETS);
  const [activeMarketId, setActiveMarketId] = useState<string | null>(null);
  const [selectedSide, setSelectedSide] = useState<"YES" | "NO">("YES");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [network, setNetwork] = useState<"devnet" | "mainnet">("devnet");
  const [liveSim, setLiveSim] = useState<boolean>(true);
  const [walletConnected, setWalletConnected] = useState<boolean>(true);
  const [usdcBalance, setUsdcBalance] = useState<number>(1000);
  const [positions, setPositions] = useState<UserPosition[]>([]);
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [heroPhase, setHeroPhase] = useState<number>(0);
  const [heroShotClock, setHeroShotClock] = useState<number>(14);

  // 1-second live countdown + court animation tick
  useEffect(() => {
    if (!liveSim) return;
    const timer = setInterval(() => {
      setHeroPhase((p) => (p + 1) % 1000);
      setHeroShotClock((c) => (c <= 1 ? 24 : c - 1));
      setMarkets((prev) =>
        prev.map((m) =>
          m.status === "live" && m.remainingSec > 10
            ? { ...m, remainingSec: m.remainingSec - 1 }
            : m
        )
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [liveSim]);

  // Subtle live odds & token race ticks every 3s
  useEffect(() => {
    if (!liveSim) return;
    const ticker = setInterval(() => {
      setMarkets((prev) =>
        prev.map((m) => {
          if (m.status !== "live") return m;
          const jitter = (Math.random() - 0.5) * 0.012;
          const nextProb = Math.min(0.94, Math.max(0.06, m.yesProb + jitter));
          let nextFeed = m.liveFeed;
          if (m.liveFeed.kind === "tokens") {
            const dA = (Math.random() - 0.48) * 0.14;
            const dB = (Math.random() - 0.48) * 0.14;
            const nextA = Number((m.liveFeed.assetA.changePct + dA).toFixed(2));
            const nextB = Number((m.liveFeed.assetB.changePct + dB).toFixed(2));
            nextFeed = {
              ...m.liveFeed,
              assetA: {
                ...m.liveFeed.assetA,
                changePct: nextA,
                series: [...m.liveFeed.assetA.series.slice(-11), nextA],
              },
              assetB: {
                ...m.liveFeed.assetB,
                changePct: nextB,
                series: [...m.liveFeed.assetB.series.slice(-11), nextB],
              },
            };
          }
          return {
            ...m,
            yesProb: nextProb,
            liveFeed: nextFeed,
          };
        })
      );
    }, 3000);
    return () => clearInterval(ticker);
  }, [liveSim]);

  const activeMarket = activeMarketId
    ? markets.find((m) => m.id === activeMarketId) ?? null
    : null;

  const featuredMarket = markets.find((m) => m.featured) ?? markets[0];

  const filteredMarkets = markets.filter((m) => {
    if (filter === "all") return true;
    if (filter === "vault") return m.status === "vault";
    return m.category === filter;
  });

  const handleOpenArena = (marketId: string, side?: "YES" | "NO") => {
    setActiveMarketId(marketId);
    if (side) setSelectedSide(side);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleExecuteTrade = (params: {
    side: "YES" | "NO";
    usdcIn: number;
    sharesOut: number;
    newYesProb: number;
    avgPrice: number;
  }) => {
    if (!activeMarket) return;
    setUsdcBalance((b) => Math.max(0, b - params.usdcIn));

    setMarkets((prev) =>
      prev.map((m) => {
        if (m.id !== activeMarket.id) return m;
        const fillPriceCents =
          (params.side === "YES" ? params.newYesProb : 1 - params.newYesProb) *
          100;
        return {
          ...m,
          yesProb: params.newYesProb,
          volumeUsdc: m.volumeUsdc + params.usdcIn,
          history: [
            ...m.history.slice(-11),
            { t: "Fill", yesProb: params.newYesProb },
          ],
          recentFills: [
            {
              id: `fill-${Date.now()}`,
              side: params.side,
              wallet: "7xKp...9mQz (You)",
              usdc: params.usdcIn,
              priceCents: fillPriceCents,
              timeAgo: "Just now",
            },
            ...m.recentFills.slice(0, 9),
          ],
        };
      })
    );

    setPositions((prev) => [
      {
        marketId: activeMarket.id,
        question: activeMarket.question,
        side: params.side,
        shares: params.sharesOut,
        costUsdc: params.usdcIn,
        avgPrice: params.avgPrice,
      },
      ...prev,
    ]);
  };

  const handleCreateMarket = (newMarket: KindredMarket) => {
    setMarkets((prev) => [newMarket, ...prev]);
    setActiveMarketId(newMarket.id);
    setSelectedSide("YES");
  };

  return (
    <div className="min-h-screen flex flex-col">
      <TopNav
        activeView={activeMarket ? "arena" : "lobby"}
        onGoLobby={() => setActiveMarketId(null)}
        network={network}
        onToggleNetwork={setNetwork}
        liveSim={liveSim}
        onToggleLiveSim={() => setLiveSim((v) => !v)}
        walletConnected={walletConnected}
        usdcBalance={usdcBalance}
        onToggleWallet={() => setWalletConnected((v) => !v)}
        onOpenCreate={() => setCreateOpen(true)}
      />

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
        {!activeMarket ? (
          /* ===================== CRISP LOBBY VIEW ===================== */
          <div className="space-y-6">
            {/* Asymmetric Hero with Animated Live Court Monitor */}
            <FeaturedHero
              market={featuredMarket}
              phase={heroPhase}
              shotClock={heroShotClock}
              onOpenArena={handleOpenArena}
            />

            {/* Subtle Segmented Filter Bar & Action */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Filter markets"
                className="inline-flex flex-wrap items-center gap-0.5 p-1 rounded-md bg-[var(--bg-elevated)]"
              >
                {[
                  { id: "all", label: "All Arenas" },
                  { id: "sports", label: "Sports" },
                  { id: "tokens", label: "1v1 Token Battles" },
                  { id: "poker", label: "Poker" },
                  { id: "esports", label: "Esports" },
                  { id: "vault", label: "Commitment Vaults" },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={filter === item.id}
                    onClick={() => setFilter(item.id as FilterKey)}
                    className={`px-3 py-1.5 rounded-sm text-xs transition-colors duration-150 ${
                      filter === item.id
                        ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] font-semibold shadow-[0_1px_2px_rgba(20,18,43,0.06)]"
                        : "font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="btn-crisp inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-[var(--bg-surface)] border border-[var(--border-mist)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] text-[var(--ink-primary)]"
              >
                <Plus className="w-3.5 h-3.5 text-[var(--lamb)]" />
                Launch Market
              </button>
            </div>

            {/* Clean 3-Column Market Grid */}
            <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredMarkets.map((market) => (
                <MarketCard
                  key={market.id}
                  market={market}
                  onSelect={handleOpenArena}
                />
              ))}
            </section>
          </div>
        ) : (
          /* ===================== CRISP LIVE ARENA WORKSTATION ===================== */
          <div className="space-y-4">
            {/* Compact Breadcrumb & Quick-Switcher Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setActiveMarketId(null)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors duration-150"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                All Markets
              </button>

              <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-[var(--bg-elevated)] overflow-x-auto max-w-full">
                {markets.slice(0, 5).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setActiveMarketId(m.id)}
                    className={`px-2.5 py-1 rounded-sm text-[11px] font-mono-num whitespace-nowrap transition-colors duration-150 ${
                      m.id === activeMarket.id
                        ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] font-semibold shadow-[0_1px_2px_rgba(20,18,43,0.06)]"
                        : "font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    {m.categoryLabel} · {(m.yesProb * 100).toFixed(0)}¢
                  </button>
                ))}
              </div>
            </div>

            {/* Tight Architectural Arena Header */}
            <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-mist)] px-5 py-4 space-y-3.5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5 max-w-3xl">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono-num">
                    {activeMarket.status === "live" && (
                      <>
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--wolf)]">
                          <span className="w-1.5 h-1.5 rounded-full bg-[var(--wolf-bright)] animate-live-dot" />
                          LIVE
                        </span>
                        <span className="text-[var(--border-strong)]">·</span>
                      </>
                    )}
                    <span className="font-semibold text-[var(--lamb)]">
                      {activeMarket.categoryLabel}
                    </span>
                    <span className="text-[var(--border-strong)]">·</span>
                    <span className="inline-flex items-center gap-1 text-[var(--ink-primary)] font-semibold">
                      <Clock className="w-3.5 h-3.5 text-[var(--wolf)]" />
                      T-{formatCountdown(activeMarket.remainingSec)}
                    </span>
                    <span className="text-[var(--border-strong)]">·</span>
                    <span className="inline-flex items-center gap-1 text-[var(--ink-muted)]">
                      <Eye className="w-3.5 h-3.5" />
                      {activeMarket.viewersCount}
                    </span>
                  </div>
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--ink-primary)] leading-tight">
                    {activeMarket.question}
                  </h1>
                </div>

                <div className="flex items-center gap-4 text-right font-mono-num">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                      Volume
                    </div>
                    <div className="text-sm font-bold text-[var(--ink-primary)]">
                      {formatCompactUsd(activeMarket.volumeUsdc)}
                    </div>
                  </div>
                  <div className="h-7 w-px bg-[var(--border-mist)]" />
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                      Active L(t)
                    </div>
                    <div className="text-sm font-bold text-[var(--lamb)]">
                      {formatCompactUsd(
                        dynamicLiquidity(
                          activeMarket.initialL,
                          activeMarket.remainingSec,
                          activeMarket.totalDurationSec
                        )
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <DualityBar
                yesProb={activeMarket.yesProb}
                lambLabel={activeMarket.lambLabel}
                wolfLabel={activeMarket.wolfLabel}
                size="md"
              />
            </div>

            {/* Split Watch-to-Trade Workstation */}
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
              <div className="space-y-4">
                <LiveStage market={activeMarket} liveSim={liveSim} />
                <ArenaCharts market={activeMarket} />

                <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-mist)] px-4 py-3 flex items-start gap-2.5 text-xs text-[var(--ink-muted)]">
                  <Shield className="w-4 h-4 text-[var(--lamb)] shrink-0 mt-0.5" />
                  <div>
                    <span className="text-[var(--ink-primary)] font-semibold">
                      Settlement:{" "}
                    </span>
                    {activeMarket.resolutionRule}
                  </div>
                </div>
              </div>

              <TradeTicket
                market={activeMarket}
                selectedSide={selectedSide}
                onSelectSide={setSelectedSide}
                usdcBalance={usdcBalance}
                walletConnected={walletConnected}
                network={network}
                onConnectWallet={() => setWalletConnected(true)}
                onExecuteTrade={handleExecuteTrade}
                positions={positions}
              />
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-[var(--border-mist)] bg-[var(--bg-surface)] mt-12">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-[11px] text-[var(--ink-muted)]">
          <div className="flex items-center gap-2.5">
            <span className="font-brand font-bold text-[var(--ink-primary)]">
              KINDRED
            </span>
            <span>·</span>
            <span>Live Binary pm-AMM Prediction Markets on Solana</span>
          </div>
          <div className="flex items-center gap-3 font-mono-num">
            <span>PREDICT pm-AMM</span>
            <span>·</span>
            <span className="text-[var(--ink-secondary)] font-medium">
              Data by CoinGecko API
            </span>
          </div>
        </div>
      </footer>

      <CreateMarketModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={handleCreateMarket}
      />
    </div>
  );
}

/* ===================== FEATURED LIVE HERO WITH LIVE COURT ===================== */
function FeaturedHero({
  market,
  phase,
  shotClock,
  onOpenArena,
}: {
  market: KindredMarket;
  phase: number;
  shotClock: number;
  onOpenArena: (id: string, side?: "YES" | "NO") => void;
}) {
  const activeL = dynamicLiquidity(
    market.initialL,
    market.remainingSec,
    market.totalDurationSec
  );
  const yesCents = (market.yesProb * 100).toFixed(1);
  const noCents = ((1 - market.yesProb) * 100).toFixed(1);

  return (
    <section className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-mist)] p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-[1.12fr_0.88fr] gap-6 lg:gap-8 items-center">
      {/* Left: Crisp Binary Market Thesis */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono-num">
          <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--wolf)]">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--wolf-bright)] animate-live-dot" />
            LIVE NOW
          </span>
          <span className="text-[var(--border-strong)]">·</span>
          <span className="font-semibold text-[var(--ink-primary)]">
            {market.categoryLabel}
          </span>
          <span className="text-[var(--border-strong)]">·</span>
          <span className="text-[var(--ink-secondary)]">
            T-{formatCountdown(market.remainingSec)}
          </span>
          <span className="text-[var(--border-strong)]">·</span>
          <span className="text-[var(--lamb)] font-semibold">
            L(t) {formatCompactUsd(activeL)}
          </span>
        </div>

        <h1 className="font-display text-3xl sm:text-4xl font-bold text-[var(--ink-primary)] leading-[1.08] max-w-xl">
          {market.question}
        </h1>

        <div className="max-w-lg">
          <DualityBar
            yesProb={market.yesProb}
            lambLabel={market.lambLabel}
            wolfLabel={market.wolfLabel}
            size="lg"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => onOpenArena(market.id, "YES")}
            className="btn-crisp inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-[var(--lamb)] hover:bg-[var(--lamb-hover)] text-white font-semibold text-xs"
          >
            <LambMark className="w-3.5 h-3.5 text-white" />
            <span>Buy YES</span>
            <span className="font-mono-num opacity-90">{yesCents}¢</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenArena(market.id, "NO")}
            className="btn-crisp inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-[var(--wolf)] hover:bg-[var(--wolf-hover)] text-white font-semibold text-xs"
          >
            <WolfMark className="w-3.5 h-3.5 text-white" />
            <span>Buy NO</span>
            <span className="font-mono-num opacity-95">{noCents}¢</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenArena(market.id)}
            className="btn-crisp inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-md border border-[var(--border-mist)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
          >
            <span>Enter Arena</span>
            <span aria-hidden="true">→</span>
          </button>
        </div>
      </div>

      {/* Right: Compact Animated Live Court Broadcast Preview */}
      <div
        onClick={() => onOpenArena(market.id)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpenArena(market.id);
          }
        }}
        className="cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lamb)] rounded-lg"
      >
        {market.liveFeed.kind === "sports" && (
          <LiveCourtBroadcast
            homeCode={market.liveFeed.homeTeam.code}
            homeName={market.liveFeed.homeTeam.name}
            homeScore={market.liveFeed.homeTeam.score}
            awayCode={market.liveFeed.awayTeam.code}
            awayName={market.liveFeed.awayTeam.name}
            awayScore={market.liveFeed.awayTeam.score}
            clockLabel={market.liveFeed.clockLabel}
            shotClock={shotClock}
            phase={phase}
            yesProb={market.yesProb}
            latestPlay={market.liveFeed.momentumNote}
            compact
          />
        )}
        <div className="flex items-center justify-between text-[11px] font-mono-num text-[var(--ink-muted)] mt-2 px-0.5">
          <span>Click broadcast to open full stream &amp; pm-AMM terminal</span>
          <span className="text-[var(--ink-secondary)] group-hover:text-[var(--lamb)] font-semibold transition-colors duration-150">
            Vol {formatCompactUsd(market.volumeUsdc)}
          </span>
        </div>
      </div>
    </section>
  );
}
