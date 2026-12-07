"use client";

import React, { useMemo, useState, useSyncExternalStore } from "react";
import {
  Tv,
  Link2,
  LineChart,
  Maximize2,
  Minimize2,
  ChevronUp,
} from "lucide-react";
import { KindredMarket } from "@/data/markets";
import {
  formatCountdown,
  formatExactTokenPrice,
  formatSignedPct,
  formatTokenPrice,
  safeNumber,
  safeProb,
} from "@/lib/format";
import { parseStreamEmbedUrl } from "@/lib/streams";
import { TeamBadge } from "./MarketAvatar";

interface LiveStageProps {
  market: KindredMarket;
}

interface StreamPreset {
  label: string;
  url: string;
}

const WSOP_YT_URL = "https://www.youtube.com/channel/UCJPnb9ricOOYLFSlotSfOng";
const KICK_WSOP_URL = "https://kick.com/wsop";
const HUSTLER_POKER_YT_URL = "https://www.youtube.com/channel/UCQe7wB0o_cZgv1miyYB9TMA";
const TRITON_POKER_YT_URL = "https://www.youtube.com/channel/UCpcvFDvN4s_T5t4K0pM7a6A";
const TWITCH_ESL_CS2_URL = "https://www.twitch.tv/esl_csgo";
const TWITCH_LCK_URL = "https://www.twitch.tv/lck";
const DEFAULT_STREAM_URL = WSOP_YT_URL;

function getStreamPresets(kind: KindredMarket["liveFeed"]["kind"]): StreamPreset[] {
  if (kind === "poker") {
    return [
      { label: "WSOP YT", url: WSOP_YT_URL },
      { label: "Kick WSOP", url: KICK_WSOP_URL },
      { label: "Hustler Live", url: HUSTLER_POKER_YT_URL },
      { label: "Triton Poker", url: TRITON_POKER_YT_URL },
    ];
  }
  if (kind === "esports") {
    return [
      { label: "ESL CS2", url: TWITCH_ESL_CS2_URL },
      { label: "Twitch LCK", url: TWITCH_LCK_URL },
      { label: "Kick WSOP", url: KICK_WSOP_URL },
    ];
  }
  return [
    { label: "WSOP YT", url: WSOP_YT_URL },
    { label: "ESL CS2", url: TWITCH_ESL_CS2_URL },
    { label: "Hustler Live", url: HUSTLER_POKER_YT_URL },
  ];
}

const subscribeNoop = () => () => {};
const getClientHostname = () =>
  typeof window !== "undefined" && window.location.hostname
    ? window.location.hostname
    : "localhost";
const getServerHostname = () => "localhost";

export function LiveStage({ market }: LiveStageProps) {
  const { liveFeed } = market;
  const hostname = useSyncExternalStore(
    subscribeNoop,
    getClientHostname,
    getServerHostname
  );
  const [showStreamOverride, setShowStreamOverride] = useState<{
    marketId: string;
    open: boolean;
  } | null>(null);
  const defaultStreamOpen =
    liveFeed.kind === "poker" ||
    liveFeed.kind === "esports" ||
    Boolean(market.streamUrl);
  const showStream =
    showStreamOverride && showStreamOverride.marketId === market.id
      ? showStreamOverride.open
      : defaultStreamOpen;
  const setShowStream = (next: boolean | ((prev: boolean) => boolean)) => {
    setShowStreamOverride((prev) => {
      const current =
        prev && prev.marketId === market.id ? prev.open : defaultStreamOpen;
      const resolved = typeof next === "function" ? next(current) : next;
      return { marketId: market.id, open: resolved };
    });
  };
  const [theaterMode, setTheaterMode] = useState<boolean>(false);
  const [tokenPanel, setTokenPanel] = useState<{
    marketId: string;
    streamOpen: boolean;
    raceOpen: boolean;
  } | null>(null);
  const [draftInput, setDraftInput] = useState<{
    marketId: string;
    value: string;
  } | null>(null);
  const [appliedStream, setAppliedStream] = useState<{
    marketId: string;
    rawUrl: string;
  } | null>(null);

  const defaultMarketStream =
    market.streamUrl && parseStreamEmbedUrl(market.streamUrl, hostname)
      ? market.streamUrl
      : DEFAULT_STREAM_URL;

  const streamInput =
    draftInput && draftInput.marketId === market.id
      ? draftInput.value
      : defaultMarketStream;

  const activeRawUrl =
    appliedStream && appliedStream.marketId === market.id
      ? appliedStream.rawUrl
      : defaultMarketStream;

  const activeEmbed = useMemo(
    () => parseStreamEmbedUrl(activeRawUrl, hostname),
    [activeRawUrl, hostname]
  );

  const tokenStreamOpen =
    tokenPanel && tokenPanel.marketId === market.id
      ? tokenPanel.streamOpen
      : false;
  const showRaceChart =
    tokenPanel && tokenPanel.marketId === market.id
      ? tokenPanel.raceOpen
      : true;

  const presets = useMemo(
    () => getStreamPresets(liveFeed.kind),
    [liveFeed.kind]
  );

  const isLive = market.status === "live";
  const isTokenMarket = liveFeed.kind === "tokens";
  const isVideoVisible = isTokenMarket ? tokenStreamOpen : showStream;
  const isRaceChartVisible = isTokenMarket && showRaceChart && !tokenStreamOpen;
  const prob = safeProb(market.yesProb, 0.5);
  const yesCents = (prob * 100).toFixed(1);
  const noCents = ((1 - prob) * 100).toFixed(1);

  const handleApplyStream = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedStream({ marketId: market.id, rawUrl: streamInput });
  };

  const handleSelectPreset = (url: string) => {
    setDraftInput({ marketId: market.id, value: url });
    setAppliedStream({ marketId: market.id, rawUrl: url });
  };

  const handleToggleTokenStream = () => {
    if (tokenStreamOpen) {
      setTokenPanel({ marketId: market.id, streamOpen: false, raceOpen: true });
    } else {
      setTokenPanel({
        marketId: market.id,
        streamOpen: true,
        raceOpen: showRaceChart,
      });
    }
  };

  const handleToggleTokenCollapse = () => {
    if (tokenStreamOpen) {
      setTokenPanel({
        marketId: market.id,
        streamOpen: false,
        raceOpen: false,
      });
    } else {
      setTokenPanel({
        marketId: market.id,
        streamOpen: false,
        raceOpen: !showRaceChart,
      });
    }
  };

  return (
    <section
      aria-label="Live broadcast stage"
      className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden"
    >
      {/* Compact Institutional Live Event Header Strip */}
      <div className="min-h-12 px-4 py-2.5 flex flex-col items-stretch sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 flex-1 text-sm">
          {/* Live status indicator dot */}
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full shrink-0 ${
              isLive ? "bg-[var(--yes)]" : "bg-[var(--ink-muted)]"
            }`}
          />
          <span className="sr-only">
            {isLive ? "Live feed active" : "Feed paused"}
          </span>

          {liveFeed.kind === "sports" && (
            <SportsBarSummary
              league={liveFeed.league}
              homeCode={liveFeed.homeTeam.code}
              homeLogoUrl={liveFeed.homeTeam.logoUrl}
              homeColor={liveFeed.homeTeam.color}
              homeScore={liveFeed.homeTeam.score}
              awayCode={liveFeed.awayTeam.code}
              awayLogoUrl={liveFeed.awayTeam.logoUrl}
              awayColor={liveFeed.awayTeam.color}
              awayScore={liveFeed.awayTeam.score}
              clockLabel={liveFeed.clockLabel}
              latestPlay={liveFeed.playByPlay[0]?.text ?? liveFeed.momentumNote}
            />
          )}

          {liveFeed.kind === "poker" && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
              <span
                title={liveFeed.eventSeries}
                className="font-medium text-[var(--ink-primary)] truncate max-w-44"
              >
                {liveFeed.eventSeries.split("·")[0]?.trim() || "WSOP Paradise"}
              </span>
              <span className="text-[var(--ink-muted)]" aria-hidden="true">
                ·
              </span>
              <span className="font-mono-num text-xs text-[var(--ink-secondary)] truncate max-w-44">
                Blinds{" "}
                <span className="text-[var(--ink-primary)] font-medium">
                  {liveFeed.blinds.split("·")[0]?.trim() || "—"}
                </span>
              </span>
              <span className="text-[var(--ink-muted)]" aria-hidden="true">
                ·
              </span>
              <span className="font-mono-num text-xs text-[var(--ink-secondary)] whitespace-nowrap">
                Pot{" "}
                <span className="text-[var(--ink-primary)] font-medium">
                  {liveFeed.potChips || "—"}
                </span>
              </span>
              <span className="text-[var(--ink-muted)]" aria-hidden="true">
                ·
              </span>
              <span className="font-mono-num text-xs text-[var(--ink-secondary)] truncate max-w-44">
                #1 Stack{" "}
                <span className="text-[var(--ink-primary)] font-medium">
                  {liveFeed.chipStack || "—"}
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
              logoA={liveFeed.assetA.logoUrl}
              changeA={liveFeed.assetA.changePct}
              symbolB={liveFeed.assetB.symbol}
              logoB={liveFeed.assetB.logoUrl}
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
              className={`btn-crisp h-9 sm:h-7 px-2.5 rounded-lg border text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                theaterMode
                  ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                  : "bg-[var(--bg-void)] border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {theaterMode ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} aria-hidden="true" />
                  <span>Compact</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} aria-hidden="true" />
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
                className={`btn-crisp h-9 sm:h-7 px-2.5 rounded-lg border text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                  tokenStreamOpen
                    ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                    : "bg-[var(--bg-void)] border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Tv className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} aria-hidden="true" />
                <span>Stream</span>
              </button>

              <button
                type="button"
                onClick={handleToggleTokenCollapse}
                aria-expanded={tokenStreamOpen || showRaceChart}
                className="btn-crisp h-9 sm:h-7 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-void)] hover:bg-[var(--bg-hover)] text-[13px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
              >
                {tokenStreamOpen ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} aria-hidden="true" />
                    <span>Hide video</span>
                  </>
                ) : showRaceChart ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} aria-hidden="true" />
                    <span>Hide chart</span>
                  </>
                ) : (
                  <>
                    <LineChart className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} aria-hidden="true" />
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
              className="btn-crisp h-9 sm:h-7 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-void)] hover:bg-[var(--bg-hover)] text-[13px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
            >
              {showStream ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} aria-hidden="true" />
                  <span>Hide video</span>
                </>
              ) : (
                <>
                  <Tv className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.5} aria-hidden="true" />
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
              theaterMode ? "aspect-video" : "h-56 sm:h-96"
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
                Paste a YouTube, Twitch, or Kick stream URL below to load the broadcast
              </div>
            )}

            {/* Quiet Top-Left Broadcast Odds Overlay Pill */}
            <div className="pointer-events-none absolute top-3 left-3 max-w-[calc(100%-24px)] min-w-48 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[var(--bg-surface)]/95 border border-[var(--border-hairline)] shadow-sm font-mono-num text-xs overflow-hidden">
              <span className="text-[var(--yes-text)] font-medium whitespace-nowrap">
                Yes {yesCents}¢
              </span>
              <span className="text-[var(--ink-muted)] shrink-0" aria-hidden="true">
                ·
              </span>
              <span className="text-[var(--no-text)] font-medium whitespace-nowrap">
                No {noCents}¢
              </span>
              <span className="text-[var(--ink-muted)] shrink-0" aria-hidden="true">
                ·
              </span>
              <span className="text-[var(--ink-secondary)] truncate">
                T-{formatCountdown(market.remainingSec, true)}
              </span>
            </div>
          </div>

          <form
            onSubmit={handleApplyStream}
            className="px-4 py-2 border-t border-[var(--border-hairline)] bg-[var(--bg-void)] flex flex-wrap items-center gap-2.5"
          >
            <div className="flex items-center gap-2 flex-1 min-w-52 rounded-md px-2 py-1 focus-within:ring-2 focus-within:ring-[var(--accent-primary)]/40">
              <Link2 className="w-4 h-4 text-[var(--ink-muted)] shrink-0" strokeWidth={1.5} aria-hidden="true" />
              <input
                type="url"
                name="streamUrl"
                inputMode="url"
                enterKeyHint="go"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                value={streamInput}
                onChange={(e) =>
                  setDraftInput({ marketId: market.id, value: e.target.value })
                }
                placeholder="Paste YouTube, Twitch, or Kick stream URL…"
                aria-label="Broadcast stream URL"
                className="flex-1 min-w-0 bg-transparent text-base sm:text-[13px] font-mono-num text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {presets.map((preset) => {
                const isSelected = streamInput.trim() === preset.url;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleSelectPreset(preset.url)}
                    className={`btn-crisp h-9 sm:h-7 px-2.5 rounded-md border text-[13px] font-medium shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                      isSelected
                        ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                        : "bg-transparent border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}

              <button
                type="submit"
                className="btn-crisp h-9 sm:h-7 px-3 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-[13px] font-medium text-[var(--ink-primary)] shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
              >
                Load
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 2D Live Sports Telemetry Pitch / Court Visualizer (Same-Feed ESPN, Zero DRM) */}
      {liveFeed.kind === "sports" && !isVideoVisible && (
        <SportsTelemetryStage
          homeCode={liveFeed.homeTeam.code}
          homeName={liveFeed.homeTeam.name}
          homeLogoUrl={liveFeed.homeTeam.logoUrl}
          homeColor={liveFeed.homeTeam.color}
          homeScore={liveFeed.homeTeam.score}
          awayCode={liveFeed.awayTeam.code}
          awayName={liveFeed.awayTeam.name}
          awayLogoUrl={liveFeed.awayTeam.logoUrl}
          awayColor={liveFeed.awayTeam.color}
          awayScore={liveFeed.awayTeam.score}
          clockLabel={liveFeed.clockLabel}
          yesProb={prob}
          remainingSec={market.remainingSec}
          totalDurationSec={market.totalDurationSec}
          latestPlay={liveFeed.playByPlay[0]?.text ?? liveFeed.momentumNote}
          isLive={isLive}
        />
      )}

      {/* Default-Open Dual-Line Token Race Chart (Tokens / CoinGecko 1v1) */}
      {isRaceChartVisible && (
        <TokenRaceExpanded
          symbolA={liveFeed.assetA.symbol}
          logoA={liveFeed.assetA.logoUrl}
          priceA={liveFeed.assetA.priceUsd}
          seriesA={liveFeed.assetA.series}
          symbolB={liveFeed.assetB.symbol}
          logoB={liveFeed.assetB.logoUrl}
          priceB={liveFeed.assetB.priceUsd}
          seriesB={liveFeed.assetB.series}
          fairYesProb={liveFeed.fairYesProb}
          calibratedFeeBps={liveFeed.calibratedFeeBps}
        />
      )}
    </section>
  );
}

function SportsTelemetryStage({
  homeCode,
  homeName,
  homeLogoUrl,
  homeColor,
  homeScore,
  awayCode,
  awayName,
  awayLogoUrl,
  awayColor,
  awayScore,
  clockLabel,
  yesProb,
  remainingSec,
  totalDurationSec,
  latestPlay,
  isLive,
}: {
  homeCode: string;
  homeName: string;
  homeLogoUrl?: string;
  homeColor?: string;
  homeScore: number;
  awayCode: string;
  awayName: string;
  awayLogoUrl?: string;
  awayColor?: string;
  awayScore: number;
  clockLabel: string;
  yesProb: number;
  remainingSec: number;
  totalDurationSec: number;
  latestPlay: string;
  isLive: boolean;
}) {
  const safeHome = safeNumber(homeScore, 0);
  const safeAway = safeNumber(awayScore, 0);
  const clampedProb = Math.min(0.95, Math.max(0.05, yesProb));
  const markerX = 28 + clampedProb * 544;
  const elapsedFrac = Math.min(
    1,
    Math.max(0.04, 1 - safeNumber(remainingSec, 0) / Math.max(1, safeNumber(totalDurationSec, 3600)))
  );
  const homePct = Math.round(clampedProb * 100);
  const awayPct = 100 - homePct;

  return (
    <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-primary)] px-4 py-4 space-y-3">
      {/* Top Scoreboard Telemetry Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <TeamBadge
              code={homeCode}
              logoUrl={homeLogoUrl}
              teamColor={homeColor}
              size="md"
              variant="crest"
            />
            <span
              translate="no"
              className="text-sm font-medium text-[var(--ink-primary)] truncate max-w-36"
            >
              {homeName}
            </span>
            <span className="font-mono-num text-xl font-semibold text-[var(--ink-primary)]">
              {safeHome}
            </span>
          </div>
          <span className="text-[13px] font-mono-num text-[var(--ink-muted)]">vs</span>
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono-num text-xl font-semibold text-[var(--ink-secondary)]">
              {safeAway}
            </span>
            <span
              translate="no"
              className="text-sm font-medium text-[var(--ink-secondary)] truncate max-w-36"
            >
              {awayName}
            </span>
            <TeamBadge
              code={awayCode}
              logoUrl={awayLogoUrl}
              teamColor={awayColor}
              size="md"
              variant="crest"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 text-[13px] font-mono-num text-[var(--ink-muted)]">
          <span className="font-medium text-[var(--ink-primary)]">
            {clockLabel || (isLive ? "Live" : "Scheduled")}
          </span>
          <span aria-hidden="true">·</span>
          <span>Same-feed ESPN telemetry</span>
        </div>
      </div>

      {/* 2D Architectural Telemetry Track (Live Win-Prob Momentum Position) */}
      <div className="space-y-2.5">
        <svg
          viewBox="0 0 600 72"
          className="w-full h-18 overflow-visible"
          role="img"
          aria-label={`Live 2D match telemetry: ${homeCode} ${homePct}% vs ${awayCode} ${awayPct}%`}
        >
          {/* Outer Court / Pitch Field */}
          <rect
            x="4"
            y="6"
            width="592"
            height="60"
            rx="12"
            fill="#090b0f"
            stroke="#1e2430"
            strokeWidth="1.2"
          />
          {/* Halfway line & center circle */}
          <line
            x1="300"
            y1="6"
            x2="300"
            y2="66"
            stroke="#1e2430"
            strokeDasharray="3 3"
          />
          <circle
            cx="300"
            cy="36"
            r="15"
            fill="none"
            stroke="#1e2430"
            strokeWidth="1"
          />
          {/* Zone yard / court ticks */}
          {[152, 448].map((x) => (
            <line
              key={x}
              x1={x}
              y1="12"
              x2={x}
              y2="60"
              stroke="rgba(255,255,255,0.08)"
              strokeDasharray="2 4"
            />
          ))}
          {/* Live momentum trail from center to current probability coordinate */}
          <line
            x1="300"
            y1="36"
            x2={markerX}
            y2="36"
            stroke="#22c55e"
            strokeWidth="3"
            strokeLinecap="round"
            opacity="0.9"
          />
          {/* Live momentum marker */}
          <circle cx={markerX} cy="36" r="10" fill="rgba(90, 199, 116, 0.24)" />
          <circle
            cx={markerX}
            cy="36"
            r="5.5"
            fill="#22c55e"
            stroke="#090b0f"
            strokeWidth="1.8"
          />
          {/* Side labels */}
          <text
            x="18"
            y="24"
            fill="#8a9ba6"
            fontSize="12"
            fontWeight="500"
            className="font-mono-num"
          >
            {awayCode} {awayPct}%
          </text>
          <text
            x="582"
            y="24"
            textAnchor="end"
            fill="#72e08c"
            fontSize="12"
            fontWeight="500"
            className="font-mono-num"
          >
            {homeCode} {homePct}%
          </text>
        </svg>

        {/* Window / Game Clock Progress + Latest Telemetry Play */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <span className="text-[var(--ink-secondary)] truncate max-w-lg">
            {latestPlay || "Live ESPN scoreboard and win-probability telemetry active."}
          </span>
          <span className="font-mono-num text-[var(--ink-muted)] shrink-0">
            Window {Math.round(elapsedFrac * 100)}% elapsed · {formatCountdown(remainingSec)} left
          </span>
        </div>
      </div>
    </div>
  );
}

function SportsBarSummary({
  league,
  homeCode,
  homeLogoUrl,
  homeColor,
  homeScore,
  awayCode,
  awayLogoUrl,
  awayColor,
  awayScore,
  clockLabel,
  latestPlay,
}: {
  league: string;
  homeCode: string;
  homeLogoUrl?: string;
  homeColor?: string;
  homeScore: number;
  awayCode: string;
  awayLogoUrl?: string;
  awayColor?: string;
  awayScore: number;
  clockLabel: string;
  latestPlay: string;
}) {
  const safeHome = safeNumber(homeScore, 0);
  const safeAway = safeNumber(awayScore, 0);
  const diff = safeHome - safeAway;
  const diffLabel =
    diff > 0
      ? `+${diff} ${homeCode}`
      : diff < 0
        ? `+${Math.abs(diff)} ${awayCode}`
        : "Tied";
  const cleanClock = clockLabel.replace("·", "").replace(/\s+/g, " ").trim() || "Live";
  const cleanLatestPlay = latestPlay.trim().replace(/\.$/, "");

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0 flex-1">
      <span
        title={league}
        className="text-xs text-[var(--ink-secondary)] truncate max-w-44"
      >
        {league}
      </span>
      <span className="text-[var(--ink-muted)]" aria-hidden="true">
        ·
      </span>
      <span
        title={`${homeCode} ${safeHome} – ${safeAway} ${awayCode}`}
        className="inline-flex items-center gap-1.5 font-mono-num text-sm font-medium text-[var(--ink-primary)] truncate max-w-64"
      >
        <TeamBadge
          code={homeCode}
          logoUrl={homeLogoUrl}
          teamColor={homeColor}
          size="xs"
          variant="crest"
        />
        <span translate="no">{homeCode}</span> {safeHome} – {safeAway}{" "}
        <span translate="no">{awayCode}</span>
        <TeamBadge
          code={awayCode}
          logoUrl={awayLogoUrl}
          teamColor={awayColor}
          size="xs"
          variant="crest"
        />
      </span>
      <span className="font-mono-num text-[13px] text-[var(--ink-muted)] shrink-0">
        {cleanClock}
      </span>
      <span
        title={diffLabel}
        translate="no"
        className={`font-mono-num text-[13px] font-medium truncate max-w-28 ${
          diff > 0
            ? "text-[var(--yes-text)]"
            : diff < 0
              ? "text-[var(--no-text)]"
              : "text-[var(--ink-muted)]"
        }`}
      >
        {diffLabel}
      </span>
      {cleanLatestPlay && (
        <>
          <span
            className="hidden xl:inline text-[var(--ink-muted)] shrink-0"
            aria-hidden="true"
          >
            ·
          </span>
          <span
            title={cleanLatestPlay}
            className="hidden xl:inline text-xs text-[var(--ink-muted)] truncate min-w-0 flex-1"
          >
            {cleanLatestPlay}
          </span>
        </>
      )}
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
  const goldDiff = safeNumber(teamA.goldK) - safeNumber(teamB.goldK);
  const goldText =
    goldDiff >= 0
      ? `+${goldDiff.toFixed(1)}k gold`
      : `${goldDiff.toFixed(1)}k gold`;

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
      <span
        title={tournament}
        className="text-xs text-[var(--ink-secondary)] truncate max-w-44"
      >
        {tournament}
      </span>
      <span className="text-[var(--ink-muted)]" aria-hidden="true">
        ·
      </span>
      <span
        title={`${teamA.name} ${safeNumber(teamA.kills)} – ${safeNumber(teamB.kills)} ${teamB.name}`}
        className="font-mono-num text-sm font-medium text-[var(--ink-primary)] truncate max-w-56"
      >
        <span translate="no">{teamA.name}</span> {safeNumber(teamA.kills)} –{" "}
        {safeNumber(teamB.kills)} <span translate="no">{teamB.name}</span>
      </span>
      <span className="text-[var(--ink-muted)]" aria-hidden="true">
        ·
      </span>
      <span
        className={`font-mono-num text-xs font-medium shrink-0 ${
          goldDiff >= 0 ? "text-[var(--yes-text)]" : "text-[var(--no-text)]"
        }`}
      >
        {goldText}
      </span>
      <span className="text-[var(--ink-muted)]" aria-hidden="true">
        ·
      </span>
      <span className="font-mono-num text-xs text-[var(--ink-muted)] shrink-0">
        {gameClock || "Live"}
      </span>
    </div>
  );
}

function TokensBarSummary({
  symbolA,
  logoA,
  changeA,
  symbolB,
  logoB,
  changeB,
  realizedVolPct,
}: {
  symbolA: string;
  logoA?: string;
  changeA: number;
  symbolB: string;
  logoB?: string;
  changeB: number;
  realizedVolPct: number;
}) {
  const safeA = safeNumber(changeA, 0);
  const safeB = safeNumber(changeB, 0);
  const spread = safeA - safeB;

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
      <span className="inline-flex items-center gap-1.5 font-mono-num text-[13px] font-medium text-[var(--ink-primary)] min-w-0">
        <TeamBadge code={symbolA} logoUrl={logoA} size="xs" variant="coin" />
        <span title={symbolA} translate="no" className="truncate max-w-24">
          {symbolA}
        </span>
        <span
          className={`shrink-0 ${
            safeA >= 0 ? "text-[var(--yes-text)]" : "text-[var(--no-text)]"
          }`}
        >
          {formatSignedPct(safeA, 2)}
        </span>
      </span>
      <span className="text-[13px] text-[var(--ink-muted)]">vs</span>
      <span className="inline-flex items-center gap-1.5 font-mono-num text-[13px] font-medium text-[var(--ink-primary)] min-w-0">
        <TeamBadge code={symbolB} logoUrl={logoB} size="xs" variant="coin" />
        <span title={symbolB} translate="no" className="truncate max-w-24">
          {symbolB}
        </span>
        <span
          className={`shrink-0 ${
            safeB >= 0 ? "text-[var(--yes-text)]" : "text-[var(--no-text)]"
          }`}
        >
          {formatSignedPct(safeB, 2)}
        </span>
      </span>
      <span className="font-mono-num text-xs text-[var(--ink-secondary)] whitespace-nowrap">
        (Spread{" "}
        <span
          className={
            spread >= 0
              ? "text-[var(--yes-text)] font-medium"
              : "text-[var(--no-text)] font-medium"
          }
        >
          {formatSignedPct(spread, 2)}
        </span>
        )
      </span>
      <span className="text-[var(--ink-muted)]" aria-hidden="true">
        ·
      </span>
      <span className="font-mono-num text-xs text-[var(--ink-secondary)] whitespace-nowrap">
        σ {Math.round(safeNumber(realizedVolPct, 0))}%
      </span>
      <span className="text-[var(--ink-muted)]" aria-hidden="true">
        ·
      </span>
      <span className="text-xs text-[var(--ink-muted)] whitespace-nowrap">
        Data by CoinGecko API
      </span>
    </div>
  );
}

function TokenRaceExpanded({
  symbolA,
  logoA,
  priceA,
  seriesA,
  symbolB,
  logoB,
  priceB,
  seriesB,
  fairYesProb,
  calibratedFeeBps,
}: {
  symbolA: string;
  logoA?: string;
  priceA: number;
  seriesA: number[];
  symbolB: string;
  logoB?: string;
  priceB: number;
  seriesB: number[];
  fairYesProb: number;
  calibratedFeeBps: number;
}) {
  const chart = useMemo(() => {
    const w = 800;
    const h = 200;
    const padLeft = 12;
    const padRight = 56;
    const padTop = 16;
    const padBottom = 20;

    const cleanA = seriesA.filter((v) => Number.isFinite(v));
    const cleanB = seriesB.filter((v) => Number.isFinite(v));
    const hasSeries = cleanA.length > 0 || cleanB.length > 0;
    const all = [...cleanA, ...cleanB];
    const rawMin = all.length > 0 ? Math.min(0, ...all) : -1;
    const rawMax = all.length > 0 ? Math.max(0.5, ...all) : 1;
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

    const ptsA = toPoints(cleanA);
    const ptsB = toPoints(cleanB);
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
      hasSeries,
      pathA: toPath(ptsA),
      pathB: toPath(ptsB),
      lastA: ptsA[ptsA.length - 1],
      lastB: ptsB[ptsB.length - 1],
      ticks,
    };
  }, [seriesA, seriesB]);

  const safeFairProb = safeProb(fairYesProb, 0.5);
  const safeFeeBps = safeNumber(calibratedFeeBps, 35);

  return (
    <div className="min-h-64 border-t border-[var(--border-hairline)] bg-[var(--bg-void)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono-num">
        <div className="flex flex-wrap items-center gap-4 min-w-0">
          <span
            title={`${symbolA} exact spot: ${formatExactTokenPrice(priceA)}`}
            className="inline-flex items-center gap-2 text-[var(--ink-primary)] min-w-0"
          >
            <TeamBadge code={symbolA} logoUrl={logoA} size="xs" variant="coin" />
            <span aria-hidden="true" className="w-3 h-0.5 bg-[var(--yes)] inline-block shrink-0" />
            <span translate="no" className="truncate max-w-28">{symbolA}</span>
            <span className="shrink-0">{formatTokenPrice(priceA)}</span>
          </span>
          <span
            title={`${symbolB} exact spot: ${formatExactTokenPrice(priceB)}`}
            className="inline-flex items-center gap-2 text-[var(--ink-secondary)] min-w-0"
          >
            <TeamBadge code={symbolB} logoUrl={logoB} size="xs" variant="coin" />
            <span aria-hidden="true" className="w-3 h-0.5 bg-[var(--no)] inline-block shrink-0" />
            <span translate="no" className="truncate max-w-28">{symbolB}</span>
            <span className="shrink-0">{formatTokenPrice(priceB)}</span>
          </span>
        </div>
        <span className="text-[var(--ink-muted)] whitespace-nowrap shrink-0">
          Fair Yes {(safeFairProb * 100).toFixed(1)}¢ · Fee{" "}
          {(safeFeeBps / 100).toFixed(2)}%
        </span>
      </div>

      {!chart.hasSeries ? (
        <div className="w-full h-48 flex items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]/40 text-xs text-[var(--ink-muted)] px-4 text-center">
          Waiting for live relative-return telemetry from Solana DEX pools
        </div>
      ) : (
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
              stroke="var(--chart-grid)"
              strokeDasharray="3 4"
            />
            <text
              x={chart.w - 4}
              y={tick.y + 4}
              textAnchor="end"
              fill="#8a9ba6"
              fontSize="12"
              className="font-mono-num"
            >
              {tick.value >= 0 ? "+" : ""}
              {tick.value.toFixed(1)}%
            </text>
          </g>
        ))}

        <path
          d={chart.pathB}
          fill="none"
          stroke="#e11d48"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={chart.pathA}
          fill="none"
          stroke="#059669"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {chart.lastB && (
          <circle
            cx={chart.lastB.x}
            cy={chart.lastB.y}
            r="3.5"
            fill="#e11d48"
            stroke="#ffffff"
            strokeWidth="1.5"
          />
        )}
        {chart.lastA && (
          <circle
            cx={chart.lastA.x}
            cy={chart.lastA.y}
            r="3.5"
            fill="#059669"
            stroke="#ffffff"
            strokeWidth="1.5"
          />
        )}
      </svg>
      )}
    </div>
  );
}
