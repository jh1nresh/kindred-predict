"use client";

import React, { useMemo, useState } from "react";
import {
  Tv,
  Link2,
  LineChart,
  Maximize2,
  Minimize2,
  ChevronUp,
} from "lucide-react";
import { KindredMarket } from "@/data/markets";

interface LiveStageProps {
  market: KindredMarket;
  liveSim: boolean;
}

function parseStreamEmbedUrl(rawInput: string): string | null {
  const input = rawInput.trim();
  if (!input) return null;

  const ytMatch = input.match(
    /(?:youtube\.com\/(?:watch\?v=|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/
  );
  if (ytMatch) {
    return `https://www.youtube.com/embed/${ytMatch[1]}?autoplay=1&mute=1&rel=0`;
  }

  const twitchMatch = input.match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
  if (twitchMatch) {
    const parent =
      typeof window !== "undefined" ? window.location.hostname : "localhost";
    return `https://player.twitch.tv/?channel=${twitchMatch[1]}&parent=${parent}&muted=true`;
  }

  return null;
}

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatSignedPct(val: number): string {
  const sign = val >= 0 ? "+" : "";
  return `${sign}${val.toFixed(2)}%`;
}

function formatTokenPrice(price: number): string {
  if (price < 0.001) return `$${price.toFixed(7)}`;
  if (price < 1) return `$${price.toFixed(4)}`;
  return `$${price.toFixed(2)}`;
}

const DEFAULT_STREAM_URL = "https://www.youtube.com/watch?v=4xDzrJKXOOY";

export function LiveStage({ market, liveSim }: LiveStageProps) {
  const { liveFeed } = market;
  const [showStream, setShowStream] = useState<boolean>(true);
  const [showRaceChart, setShowRaceChart] = useState<boolean>(true);
  const [tokenStreamOpen, setTokenStreamOpen] = useState<boolean>(false);
  const [theaterMode, setTheaterMode] = useState<boolean>(false);
  const [streamInput, setStreamInput] = useState<string>(DEFAULT_STREAM_URL);
  const [activeEmbed, setActiveEmbed] = useState<string | null>(
    parseStreamEmbedUrl(DEFAULT_STREAM_URL)
  );

  const isLive = market.status === "live" && liveSim;
  const isTokenMarket = liveFeed.kind === "tokens";
  const isVideoVisible = isTokenMarket ? tokenStreamOpen : showStream;
  const isRaceChartVisible = isTokenMarket && showRaceChart && !tokenStreamOpen;
  const yesCents = (market.yesProb * 100).toFixed(1);
  const noCents = ((1 - market.yesProb) * 100).toFixed(1);

  const handleApplyStream = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveEmbed(parseStreamEmbedUrl(streamInput));
  };

  const handleToggleTokenStream = () => {
    if (tokenStreamOpen) {
      setTokenStreamOpen(false);
      setShowRaceChart(true);
    } else {
      setTokenStreamOpen(true);
    }
  };

  const handleToggleTokenCollapse = () => {
    if (tokenStreamOpen) {
      setTokenStreamOpen(false);
      setShowRaceChart(false);
    } else {
      setShowRaceChart((prev) => !prev);
    }
  };

  return (
    <section
      aria-label="Live broadcast stage"
      className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden"
    >
      {/* Compact Institutional Live Event Header Strip */}
      <div className="min-h-12 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 flex-1 text-sm">
          {/* Live status indicator dot */}
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isLive ? "bg-[var(--yes)] animate-live-dot" : "bg-[var(--ink-muted)]"
            }`}
            aria-label={isLive ? "Live feed active" : "Feed paused"}
          />

          {liveFeed.kind === "sports" && (
            <SportsBarSummary
              league={liveFeed.league}
              homeCode={liveFeed.homeTeam.code}
              homeScore={liveFeed.homeTeam.score}
              awayCode={liveFeed.awayTeam.code}
              awayScore={liveFeed.awayTeam.score}
              clockLabel={liveFeed.clockLabel}
              latestPlay={liveFeed.playByPlay[0]?.text ?? liveFeed.momentumNote}
            />
          )}

          {liveFeed.kind === "poker" && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
              <span className="font-medium text-[var(--ink-primary)] shrink-0">
                {liveFeed.eventSeries.split("·")[0]?.trim() || "WSOP Paradise"}
              </span>
              <span className="text-[var(--ink-muted)]" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums text-xs text-[var(--ink-secondary)]">
                Blinds{" "}
                <span className="text-[var(--ink-primary)] font-medium">
                  {liveFeed.blinds.split("·")[0]?.trim()}
                </span>
              </span>
              <span className="text-[var(--ink-muted)]" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums text-xs text-[var(--ink-secondary)]">
                Pot{" "}
                <span className="text-[var(--ink-primary)] font-medium">
                  {liveFeed.potChips}
                </span>
              </span>
              <span className="text-[var(--ink-muted)]" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums text-xs text-[var(--ink-secondary)]">
                #1 Stack{" "}
                <span className="text-[var(--ink-primary)] font-medium">
                  {liveFeed.chipStack}
                </span>
              </span>
            </div>
          )}

          {liveFeed.kind === "esports" && (
            <EsportsBarSummary
              tournament={liveFeed.tournament}
              teamA={liveFeed.teamA}
              teamB={liveFeed.teamB}
              gameClock={liveFeed.gameClock}
            />
          )}

          {liveFeed.kind === "tokens" && (
            <TokensBarSummary
              symbolA={liveFeed.assetA.symbol}
              changeA={liveFeed.assetA.changePct}
              symbolB={liveFeed.assetB.symbol}
              changeB={liveFeed.assetB.changePct}
              realizedVolPct={liveFeed.realizedVolPct}
            />
          )}
        </div>

        {/* Quiet Stage Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {isVideoVisible && (
            <button
              type="button"
              onClick={() => setTheaterMode((prev) => !prev)}
              aria-pressed={theaterMode}
              className={`h-7 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] ${
                theaterMode
                  ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                  : "bg-[var(--bg-void)] border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {theaterMode ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} />
                  <span>Compact</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} />
                  <span>Theater</span>
                </>
              )}
            </button>
          )}

          {isTokenMarket ? (
            <>
              <button
                type="button"
                onClick={handleToggleTokenStream}
                aria-pressed={tokenStreamOpen}
                className={`h-7 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] ${
                  tokenStreamOpen
                    ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                    : "bg-[var(--bg-void)] border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Tv className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} />
                <span>Stream</span>
              </button>

              <button
                type="button"
                onClick={handleToggleTokenCollapse}
                aria-expanded={tokenStreamOpen || showRaceChart}
                className="h-7 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-void)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 shrink-0 transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
              >
                {tokenStreamOpen ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} />
                    <span>Hide video</span>
                  </>
                ) : showRaceChart ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} />
                    <span>Hide chart</span>
                  </>
                ) : (
                  <>
                    <LineChart className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} />
                    <span>Show chart</span>
                  </>
                )}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setShowStream((prev) => !prev)}
              aria-expanded={showStream}
              className="h-7 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-void)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 shrink-0 transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
            >
              {showStream ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} />
                  <span>Hide video</span>
                </>
              ) : (
                <>
                  <Tv className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} />
                  <span>Show video</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Live Broadcast Window (Default Open for Sports / Poker / Esports; Optional Watchalong for Tokens) */}
      {isVideoVisible && (
        <div className="border-t border-[var(--border-hairline)]">
          <div
            className={`relative w-full bg-[var(--bg-void)] ${
              theaterMode ? "aspect-video" : "h-96"
            }`}
          >
            {activeEmbed ? (
              <iframe
                src={activeEmbed}
                title={market.question}
                className="w-full h-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center px-6 text-center text-xs text-[var(--ink-muted)]">
                Paste a YouTube Live or twitch.tv/channel URL below to load the broadcast
              </div>
            )}

            {/* Quiet Top-Left Broadcast Odds Overlay Pill */}
            <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0b0d13]/90 border border-[var(--border-hairline)] font-mono tabular-nums text-xs">
              <span className="text-[var(--yes-text)] font-medium">
                Yes {yesCents}¢
              </span>
              <span className="text-[var(--ink-muted)]" aria-hidden="true">
                ·
              </span>
              <span className="text-[var(--no-text)] font-medium">
                No {noCents}¢
              </span>
              <span className="text-[var(--ink-muted)]" aria-hidden="true">
                ·
              </span>
              <span className="text-[var(--ink-secondary)]">
                T-{formatCountdown(market.remainingSec)}
              </span>
            </div>
          </div>

          <form
            onSubmit={handleApplyStream}
            className="px-4 py-2 border-t border-[var(--border-hairline)] bg-[var(--bg-void)] flex items-center gap-3"
          >
            <Link2 className="w-4 h-4 text-[var(--ink-muted)] shrink-0" strokeWidth={1.5} />
            <input
              type="text"
              value={streamInput}
              onChange={(e) => setStreamInput(e.target.value)}
              placeholder="Paste YouTube Live or twitch.tv/channel URL"
              aria-label="Broadcast stream URL"
              className="flex-1 min-w-0 bg-transparent text-xs font-mono text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
            <button
              type="submit"
              className="h-7 px-3 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--ink-primary)] transition-colors duration-150 shrink-0"
            >
              Load
            </button>
          </form>
        </div>
      )}

      {/* Default-Open Dual-Line Token Race Chart (Tokens / CoinGecko 1v1) */}
      {isRaceChartVisible && (
        <TokenRaceExpanded
          symbolA={liveFeed.assetA.symbol}
          priceA={liveFeed.assetA.priceUsd}
          seriesA={liveFeed.assetA.series}
          symbolB={liveFeed.assetB.symbol}
          priceB={liveFeed.assetB.priceUsd}
          seriesB={liveFeed.assetB.series}
          fairYesProb={liveFeed.fairYesProb}
          calibratedFeeBps={liveFeed.calibratedFeeBps}
        />
      )}
    </section>
  );
}

function SportsBarSummary({
  league,
  homeCode,
  homeScore,
  awayCode,
  awayScore,
  clockLabel,
  latestPlay,
}: {
  league: string;
  homeCode: string;
  homeScore: number;
  awayCode: string;
  awayScore: number;
  clockLabel: string;
  latestPlay: string;
}) {
  const diff = homeScore - awayScore;
  const diffLabel =
    diff > 0
      ? `+${diff} ${homeCode}`
      : diff < 0
        ? `+${Math.abs(diff)} ${awayCode}`
        : "Tied";
  const cleanClock = clockLabel.replace("·", "").replace(/\s+/g, " ").trim();

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0 flex-1">
      <span className="text-xs text-[var(--ink-secondary)] shrink-0">
        {league}
      </span>
      <span className="text-[var(--ink-muted)]" aria-hidden="true">
        ·
      </span>
      <span className="font-mono tabular-nums text-sm font-medium text-[var(--ink-primary)] shrink-0">
        {homeCode} {homeScore} – {awayScore} {awayCode}
      </span>
      <span className="font-mono tabular-nums text-xs text-[var(--ink-muted)] shrink-0">
        {cleanClock}
      </span>
      <span
        className={`font-mono tabular-nums text-xs font-medium shrink-0 ${
          diff > 0
            ? "text-[var(--yes-text)]"
            : diff < 0
              ? "text-[var(--no-text)]"
              : "text-[var(--ink-muted)]"
        }`}
      >
        {diffLabel}
      </span>
      <span
        className="hidden xl:inline text-[var(--ink-muted)]"
        aria-hidden="true"
      >
        ·
      </span>
      <span className="hidden xl:inline text-xs text-[var(--ink-muted)] truncate min-w-0">
        {latestPlay.replace(/\.$/, "")}
      </span>
    </div>
  );
}

function EsportsBarSummary({
  tournament,
  teamA,
  teamB,
  gameClock,
}: {
  tournament: string;
  teamA: { name: string; kills: number; goldK: number };
  teamB: { name: string; kills: number; goldK: number };
  gameClock: string;
}) {
  const goldDiff = teamA.goldK - teamB.goldK;
  const goldText =
    goldDiff >= 0
      ? `+${goldDiff.toFixed(1)}k gold`
      : `${goldDiff.toFixed(1)}k gold`;

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
      <span className="text-xs text-[var(--ink-secondary)] shrink-0">
        {tournament}
      </span>
      <span className="text-[var(--ink-muted)]" aria-hidden="true">
        ·
      </span>
      <span className="font-mono tabular-nums text-sm font-medium text-[var(--ink-primary)] shrink-0">
        {teamA.name} {teamA.kills} – {teamB.kills} {teamB.name}
      </span>
      <span className="text-[var(--ink-muted)]" aria-hidden="true">
        ·
      </span>
      <span
        className={`font-mono tabular-nums text-xs font-medium shrink-0 ${
          goldDiff >= 0 ? "text-[var(--yes-text)]" : "text-[var(--no-text)]"
        }`}
      >
        {goldText}
      </span>
      <span className="text-[var(--ink-muted)]" aria-hidden="true">
        ·
      </span>
      <span className="font-mono tabular-nums text-xs text-[var(--ink-muted)] shrink-0">
        {gameClock}
      </span>
    </div>
  );
}

function TokensBarSummary({
  symbolA,
  changeA,
  symbolB,
  changeB,
  realizedVolPct,
}: {
  symbolA: string;
  changeA: number;
  symbolB: string;
  changeB: number;
  realizedVolPct: number;
}) {
  const spread = changeA - changeB;

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
      <span className="font-mono tabular-nums text-xs font-medium text-[var(--ink-primary)]">
        {symbolA}{" "}
        <span className={changeA >= 0 ? "text-[var(--yes-text)]" : "text-[var(--no-text)]"}>
          {formatSignedPct(changeA)}
        </span>
      </span>
      <span className="text-xs text-[var(--ink-muted)]">vs</span>
      <span className="font-mono tabular-nums text-xs font-medium text-[var(--ink-primary)]">
        {symbolB}{" "}
        <span className={changeB >= 0 ? "text-[var(--yes-text)]" : "text-[var(--no-text)]"}>
          {formatSignedPct(changeB)}
        </span>
      </span>
      <span className="font-mono tabular-nums text-xs text-[var(--ink-secondary)]">
        (Spread{" "}
        <span
          className={
            spread >= 0
              ? "text-[var(--yes-text)] font-medium"
              : "text-[var(--no-text)] font-medium"
          }
        >
          {formatSignedPct(spread)}
        </span>
        )
      </span>
      <span className="text-[var(--ink-muted)]" aria-hidden="true">
        ·
      </span>
      <span className="font-mono tabular-nums text-xs text-[var(--ink-secondary)]">
        σ {realizedVolPct}%
      </span>
      <span className="text-[var(--ink-muted)]" aria-hidden="true">
        ·
      </span>
      <span className="text-xs text-[var(--ink-muted)]">
        Data by CoinGecko API
      </span>
    </div>
  );
}

function TokenRaceExpanded({
  symbolA,
  priceA,
  seriesA,
  symbolB,
  priceB,
  seriesB,
  fairYesProb,
  calibratedFeeBps,
}: {
  symbolA: string;
  priceA: number;
  seriesA: number[];
  symbolB: string;
  priceB: number;
  seriesB: number[];
  fairYesProb: number;
  calibratedFeeBps: number;
}) {
  const chart = useMemo(() => {
    const w = 800;
    const h = 200;
    const padLeft = 12;
    const padRight = 52;
    const padTop = 16;
    const padBottom = 20;

    const all = [...seriesA, ...seriesB];
    const rawMin = Math.min(0, ...all);
    const rawMax = Math.max(0.5, ...all);
    const padVal = Math.max(0.25, (rawMax - rawMin) * 0.18);
    const minVal = rawMin - padVal;
    const maxVal = rawMax + padVal;
    const range = Math.max(0.5, maxVal - minVal);

    const toPoints = (arr: number[]) =>
      arr.map((val, idx) => ({
        x: padLeft + (idx / Math.max(1, arr.length - 1)) * (w - padLeft - padRight),
        y: h - padBottom - ((val - minVal) / range) * (h - padTop - padBottom),
        val,
      }));

    const ptsA = toPoints(seriesA);
    const ptsB = toPoints(seriesB);
    const toPath = (pts: { x: number; y: number }[]) =>
      pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

    const ticks = [0.2, 0.5, 0.8].map((frac) => {
      const value = minVal + (1 - frac) * range;
      const y = padTop + frac * (h - padTop - padBottom);
      return { value, y };
    });

    return {
      w,
      h,
      padLeft,
      padRight,
      pathA: toPath(ptsA),
      pathB: toPath(ptsB),
      lastA: ptsA[ptsA.length - 1],
      lastB: ptsB[ptsB.length - 1],
      ticks,
    };
  }, [seriesA, seriesB]);

  return (
    <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-void)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-2 text-[var(--ink-primary)]">
            <span className="w-3 h-0.5 bg-[var(--yes)] inline-block" />
            <span>
              {symbolA} {formatTokenPrice(priceA)}
            </span>
          </span>
          <span className="inline-flex items-center gap-2 text-[var(--ink-secondary)]">
            <span className="w-3 h-0.5 bg-[var(--no)] inline-block" />
            <span>
              {symbolB} {formatTokenPrice(priceB)}
            </span>
          </span>
        </div>
        <span className="text-[var(--ink-muted)]">
          Fair Yes {(fairYesProb * 100).toFixed(1)}¢ · Fee{" "}
          {(calibratedFeeBps / 100).toFixed(2)}%
        </span>
      </div>

      <svg
        viewBox={`0 0 ${chart.w} ${chart.h}`}
        className="w-full h-48 overflow-visible"
        role="img"
        aria-label={`${symbolA} versus ${symbolB} relative return race chart`}
      >
        {chart.ticks.map((tick, idx) => (
          <g key={idx}>
            <line
              x1={chart.padLeft}
              y1={tick.y}
              x2={chart.w - chart.padRight}
              y2={tick.y}
              stroke="rgba(232, 238, 248, 0.06)"
              strokeDasharray="3 4"
            />
            <text
              x={chart.w - 4}
              y={tick.y + 4}
              textAnchor="end"
              fill="#687185"
              fontSize="11"
              className="font-mono"
            >
              {tick.value >= 0 ? "+" : ""}
              {tick.value.toFixed(1)}%
            </text>
          </g>
        ))}

        <path
          d={chart.pathB}
          fill="none"
          stroke="#e05263"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={chart.pathA}
          fill="none"
          stroke="#2eb88a"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {chart.lastB && (
          <circle
            cx={chart.lastB.x}
            cy={chart.lastB.y}
            r="3.5"
            fill="#f27483"
            stroke="#0b0d13"
            strokeWidth="1.5"
          />
        )}
        {chart.lastA && (
          <circle
            cx={chart.lastA.x}
            cy={chart.lastA.y}
            r="3.5"
            fill="#4cd4a4"
            stroke="#0b0d13"
            strokeWidth="1.5"
          />
        )}
      </svg>
    </div>
  );
}
