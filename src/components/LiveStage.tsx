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

interface LiveStageProps {
  market: KindredMarket;
  liveSim: boolean;
}

interface StreamPreset {
  label: string;
  url: string;
}

const DEFAULT_STREAM_URL = "https://www.youtube.com/watch?v=4xDzrJKXOOY";
const WSOP_YT_URL = "https://www.youtube.com/channel/UCJPnb9ricOOYLFSlotSfOng";
const TWITCH_LCK_URL = "https://www.twitch.tv/lck";
const KICK_WSOP_URL = "https://kick.com/wsop";

function parseStreamEmbedUrl(
  rawInput: string,
  parentHost = "localhost"
): string | null {
  const input = rawInput.trim();
  if (!input) return null;

  // 1. YouTube Channel Live auto-embed (youtube.com/channel/UC... or embed/live_stream?channel=UC...)
  const ytChannelMatch = input.match(
    /(?:youtube\.com\/channel\/|youtube\.com\/embed\/live_stream\?[^#]*channel=)(UC[A-Za-z0-9_-]+)/i
  );
  if (ytChannelMatch) {
    return `https://www.youtube.com/embed/live_stream?channel=${ytChannelMatch[1]}&autoplay=1&mute=1`;
  }

  // 2. YouTube Watch / Live / Embed / Short URLs
  const ytVideoMatch = input.match(
    /(?:youtube\.com\/watch\?(?:[^#]*&)?v=|youtube\.com\/(?:live|embed)\/|youtu\.be\/)([A-Za-z0-9_-]{11})/
  );
  if (ytVideoMatch) {
    return `https://www.youtube.com/embed/${ytVideoMatch[1]}?autoplay=1&mute=1&rel=0`;
  }

  // 3. Twitch channels (player.twitch.tv/?channel=... or twitch.tv/{channel})
  const twitchPlayerMatch = input.match(
    /player\.twitch\.tv\/\?[^#]*channel=([A-Za-z0-9_]+)/i
  );
  if (twitchPlayerMatch) {
    return `https://player.twitch.tv/?channel=${twitchPlayerMatch[1]}&parent=${parentHost}&muted=true`;
  }
  const twitchChannelMatch = input.match(
    /(?:^|\/\/)(?:www\.)?twitch\.tv\/([A-Za-z0-9_]+)/i
  );
  if (
    twitchChannelMatch &&
    !["directory", "videos", "downloads", "settings"].includes(
      twitchChannelMatch[1].toLowerCase()
    )
  ) {
    return `https://player.twitch.tv/?channel=${twitchChannelMatch[1]}&parent=${parentHost}&muted=true`;
  }

  // 4. Kick channels (kick.com/{channel} or player.kick.com/{channel})
  const kickMatch = input.match(
    /(?:^|\/\/)(?:www\.|player\.)?kick\.com\/([A-Za-z0-9_-]+)/i
  );
  if (kickMatch) {
    return `https://player.kick.com/${kickMatch[1]}`;
  }

  return null;
}

function getStreamPresets(kind: KindredMarket["liveFeed"]["kind"]): StreamPreset[] {
  if (kind === "poker") {
    return [
      { label: "WSOP YT", url: WSOP_YT_URL },
      { label: "Kick WSOP", url: KICK_WSOP_URL },
      { label: "Watchalong", url: DEFAULT_STREAM_URL },
    ];
  }
  if (kind === "esports") {
    return [
      { label: "Twitch LCK", url: TWITCH_LCK_URL },
      { label: "Kick WSOP", url: KICK_WSOP_URL },
      { label: "Watchalong", url: DEFAULT_STREAM_URL },
    ];
  }
  return [
    { label: "Watchalong", url: DEFAULT_STREAM_URL },
    { label: "WSOP YT", url: WSOP_YT_URL },
    { label: "Twitch LCK", url: TWITCH_LCK_URL },
  ];
}

const subscribeNoop = () => () => {};
const getClientHostname = () =>
  typeof window !== "undefined" && window.location.hostname
    ? window.location.hostname
    : "localhost";
const getServerHostname = () => "localhost";

export function LiveStage({ market, liveSim }: LiveStageProps) {
  const { liveFeed } = market;
  const hostname = useSyncExternalStore(
    subscribeNoop,
    getClientHostname,
    getServerHostname
  );
  const [showStream, setShowStream] = useState<boolean>(true);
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

  const isLive = market.status === "live" && liveSim;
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
              className={`btn-crisp h-9 sm:h-7 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] ${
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
                className={`btn-crisp h-9 sm:h-7 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] ${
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
                className="btn-crisp h-9 sm:h-7 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-void)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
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
              className="btn-crisp h-9 sm:h-7 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-void)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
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
            <div className="pointer-events-none absolute top-3 left-3 max-w-[calc(100%-24px)] min-w-48 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0b0d13]/90 border border-[var(--border-hairline)] font-mono-num text-xs overflow-hidden">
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
            <div className="flex items-center gap-2 flex-1 min-w-52">
              <Link2 className="w-4 h-4 text-[var(--ink-muted)] shrink-0" strokeWidth={1.5} />
              <input
                type="text"
                inputMode="url"
                enterKeyHint="go"
                autoCapitalize="none"
                autoCorrect="off"
                value={streamInput}
                onChange={(e) =>
                  setDraftInput({ marketId: market.id, value: e.target.value })
                }
                placeholder="Paste YouTube, Twitch, or Kick stream URL"
                aria-label="Broadcast stream URL"
                className="flex-1 min-w-0 bg-transparent text-base sm:text-xs font-mono text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {presets.map((preset) => {
                const isSelected = streamInput.trim() === preset.url;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => handleSelectPreset(preset.url)}
                    className={`btn-crisp h-9 sm:h-7 px-2.5 rounded-md border text-xs font-medium shrink-0 ${
                      isSelected
                        ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]"
                        : "bg-transparent border-[var(--border-hairline)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}

              <button
                type="submit"
                className="btn-crisp h-9 sm:h-7 px-3 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--ink-primary)] shrink-0"
              >
                Load
              </button>
            </div>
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
        className="font-mono-num text-sm font-medium text-[var(--ink-primary)] truncate max-w-52"
      >
        {homeCode} {safeHome} – {safeAway} {awayCode}
      </span>
      <span className="font-mono-num text-xs text-[var(--ink-muted)] shrink-0">
        {cleanClock}
      </span>
      <span
        title={diffLabel}
        className={`font-mono-num text-xs font-medium truncate max-w-28 ${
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
        {teamA.name} {safeNumber(teamA.kills)} – {safeNumber(teamB.kills)}{" "}
        {teamB.name}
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
  const safeA = safeNumber(changeA, 0);
  const safeB = safeNumber(changeB, 0);
  const spread = safeA - safeB;

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
      <span className="inline-flex items-center gap-1 font-mono-num text-xs font-medium text-[var(--ink-primary)] min-w-0">
        <span title={symbolA} className="truncate max-w-24">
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
      <span className="text-xs text-[var(--ink-muted)]">vs</span>
      <span className="inline-flex items-center gap-1 font-mono-num text-xs font-medium text-[var(--ink-primary)] min-w-0">
        <span title={symbolB} className="truncate max-w-24">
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
            <span className="w-3 h-0.5 bg-[var(--yes)] inline-block shrink-0" />
            <span className="truncate max-w-28">{symbolA}</span>
            <span className="shrink-0">{formatTokenPrice(priceA)}</span>
          </span>
          <span
            title={`${symbolB} exact spot: ${formatExactTokenPrice(priceB)}`}
            className="inline-flex items-center gap-2 text-[var(--ink-secondary)] min-w-0"
          >
            <span className="w-3 h-0.5 bg-[var(--no)] inline-block shrink-0" />
            <span className="truncate max-w-28">{symbolB}</span>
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
      )}
    </div>
  );
}
