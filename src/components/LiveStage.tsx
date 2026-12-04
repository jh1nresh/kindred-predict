"use client";

import React, { useEffect, useState } from "react";
import { Tv, Activity, Link2, Radio } from "lucide-react";
import { KindredMarket } from "@/data/markets";
import { formatCountdown } from "./KindredEmblem";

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

const DEFAULT_STREAM_URL = "https://www.youtube.com/watch?v=jfKfPfyJRdk";

export function LiveStage({ market, liveSim }: LiveStageProps) {
  const { liveFeed } = market;
  const [stageMode, setStageMode] = useState<"live-canvas" | "video">("live-canvas");
  const [streamInput, setStreamInput] = useState<string>(DEFAULT_STREAM_URL);
  const [activeEmbed, setActiveEmbed] = useState<string | null>(
    parseStreamEmbedUrl(DEFAULT_STREAM_URL)
  );
  const [phase, setPhase] = useState<number>(0);
  const [shotClock, setShotClock] = useState<number>(14);

  useEffect(() => {
    if (!liveSim) return;
    const id = setInterval(() => {
      setPhase((p) => (p + 1) % 1000);
      setShotClock((c) => (c <= 1 ? 24 : c - 1));
    }, 900);
    return () => clearInterval(id);
  }, [liveSim]);

  const handleApplyStream = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveEmbed(parseStreamEmbedUrl(streamInput));
  };

  return (
    <section className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-mist)] overflow-hidden">
      {/* Broadcast Control Header */}
      <div className="px-4 py-2.5 border-b border-[var(--border-mist)] flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-surface)]">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-xs text-[10px] font-mono-num font-semibold uppercase tracking-[0.06em] bg-[var(--wolf)] text-white">
            <Radio className="w-2.5 h-2.5 animate-live-dot" />
            ON AIR
          </span>
          <span className="text-xs font-semibold text-[var(--ink-primary)]">
            {liveFeed.kind === "sports" && liveFeed.league}
            {liveFeed.kind === "poker" && liveFeed.eventSeries}
            {liveFeed.kind === "esports" && liveFeed.tournament}
            {liveFeed.kind === "tokens" && liveFeed.dexVenue}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {liveFeed.kind === "tokens" ? (
            <span className="font-mono-num text-[11px] font-medium text-[var(--lamb)] px-2 py-0.5 rounded-xs bg-[var(--lamb-muted)] border border-[var(--lamb-border)]">
              Data by CoinGecko API
            </span>
          ) : (
            <div className="inline-flex items-center p-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-mist)]">
              <button
                type="button"
                onClick={() => setStageMode("live-canvas")}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xs text-[11px] font-semibold border transition-colors duration-150 ${
                  stageMode === "live-canvas"
                    ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-mist)]"
                    : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Activity className="w-3 h-3 text-[var(--lamb)]" />
                Live Tracker
              </button>
              <button
                type="button"
                onClick={() => setStageMode("video")}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xs text-[11px] font-semibold border transition-colors duration-150 ${
                  stageMode === "video"
                    ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-mist)]"
                    : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Tv className="w-3 h-3 text-[var(--wolf)]" />
                Live Stream
              </button>
            </div>
          )}
        </div>
      </div>

      {/* LIVE VIDEO STREAM (REAL YOUTUBE / TWITCH EMBED) */}
      {liveFeed.kind !== "tokens" && stageMode === "video" && (
        <div>
          <div className="relative aspect-video w-full bg-[var(--bg-monitor)]">
            {activeEmbed ? (
              <iframe
                src={activeEmbed}
                title={market.question}
                className="w-full h-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-xs text-[#818CF8] font-mono-num">
                Paste a YouTube Live or Twitch URL below to watch live.
              </div>
            )}

            {/* Minimal Broadcast Odds Overlay */}
            <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#0F0E1D]/92 border border-[#6366F1]/50 font-mono-num text-[11px]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FF3B8D] animate-live-dot" />
              <span className="text-[#818CF8] font-semibold">
                YES {(market.yesProb * 100).toFixed(1)}¢
              </span>
              <span className="text-[#6B6A85]">/</span>
              <span className="text-[#FF3B8D] font-semibold">
                NO {((1 - market.yesProb) * 100).toFixed(1)}¢
              </span>
              <span className="text-white border-l border-[#2B294A] pl-2">
                T-{formatCountdown(market.remainingSec)}
              </span>
            </div>
          </div>

          <form
            onSubmit={handleApplyStream}
            className="px-4 py-2.5 border-t border-[var(--border-mist)] bg-[var(--bg-void)] flex items-center gap-2"
          >
            <Link2 className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
            <input
              type="text"
              value={streamInput}
              onChange={(e) => setStreamInput(e.target.value)}
              placeholder="Paste YouTube Live or twitch.tv/channel URL..."
              className="flex-1 bg-transparent text-xs font-mono-num text-[var(--ink-primary)] focus:outline-none placeholder:text-[var(--ink-muted)]"
            />
            <button
              type="submit"
              className="btn-crisp px-2.5 py-1 rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[11px] font-semibold text-[var(--ink-primary)]"
            >
              Load Stream
            </button>
          </form>
        </div>
      )}

      {/* LIVE SPORTS COURT TRACKER */}
      {liveFeed.kind === "sports" && stageMode === "live-canvas" && (
        <div>
          <LiveCourtBroadcast
            homeCode={liveFeed.homeTeam.code}
            homeName={liveFeed.homeTeam.name}
            homeScore={liveFeed.homeTeam.score}
            awayCode={liveFeed.awayTeam.code}
            awayName={liveFeed.awayTeam.name}
            awayScore={liveFeed.awayTeam.score}
            clockLabel={liveFeed.clockLabel}
            shotClock={shotClock}
            phase={phase}
            yesProb={market.yesProb}
            latestPlay={liveFeed.playByPlay[0]?.text ?? liveFeed.momentumNote}
          />
          <div className="divide-y divide-[var(--border-mist)] border-t border-[var(--border-mist)]">
            {liveFeed.playByPlay.slice(0, 3).map((item, idx) => (
              <div
                key={idx}
                className="px-4 py-2 flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="font-mono-num text-[11px] text-[var(--ink-muted)] shrink-0">
                    {item.clock}
                  </span>
                  <span className="text-[var(--ink-secondary)] truncate">{item.text}</span>
                </div>
                {item.deltaSide !== "NEUTRAL" && (
                  <span
                    className={`font-mono-num text-[10px] font-semibold px-1.5 py-0.5 rounded-xs shrink-0 ${
                      item.deltaSide === "YES"
                        ? "bg-[var(--lamb-muted)] text-[var(--lamb)]"
                        : "bg-[var(--wolf-muted)] text-[var(--wolf)]"
                    }`}
                  >
                    {item.deltaSide === "YES" ? "+YES" : "+NO"}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* LIVE POKER FEATURE TABLE */}
      {liveFeed.kind === "poker" && stageMode === "live-canvas" && (
        <div>
          <LivePokerBroadcast
            blinds={liveFeed.blinds}
            potChips={liveFeed.potChips}
            chipStack={liveFeed.chipStack}
            playersRemaining={liveFeed.playersRemaining}
            phase={phase}
            latestHand={liveFeed.tableUpdates[0]?.text ?? ""}
          />
          <div className="divide-y divide-[var(--border-mist)] border-t border-[var(--border-mist)]">
            {liveFeed.tableUpdates.map((item, idx) => (
              <div
                key={idx}
                className="px-4 py-2 flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="font-mono-num text-[11px] text-[var(--ink-muted)] shrink-0">
                    {item.hand}
                  </span>
                  <span className="text-[var(--ink-secondary)] truncate">{item.text}</span>
                </div>
                <span
                  className={`font-mono-num text-[10px] font-semibold px-1.5 py-0.5 rounded-xs shrink-0 ${
                    item.deltaSide === "YES"
                      ? "bg-[var(--lamb-muted)] text-[var(--lamb)]"
                      : "bg-[var(--wolf-muted)] text-[var(--wolf)]"
                  }`}
                >
                  {item.deltaSide}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* LIVE ESPORTS MAP */}
      {liveFeed.kind === "esports" && stageMode === "live-canvas" && (
        <div>
          <LiveEsportsBroadcast
            teamA={liveFeed.teamA}
            teamB={liveFeed.teamB}
            gameClock={liveFeed.gameClock}
            objectiveNote={liveFeed.objectiveNote}
            phase={phase}
          />
          <div className="divide-y divide-[var(--border-mist)] border-t border-[var(--border-mist)]">
            {liveFeed.events.map((ev, idx) => (
              <div
                key={idx}
                className="px-4 py-2 flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="font-mono-num text-[11px] text-[var(--ink-muted)] shrink-0">
                    {ev.clock}
                  </span>
                  <span className="text-[var(--ink-secondary)] truncate">{ev.text}</span>
                </div>
                <span
                  className={`font-mono-num text-[10px] font-semibold px-1.5 py-0.5 rounded-xs shrink-0 ${
                    ev.deltaSide === "YES"
                      ? "bg-[var(--lamb-muted)] text-[var(--lamb)]"
                      : "bg-[var(--wolf-muted)] text-[var(--wolf)]"
                  }`}
                >
                  {ev.deltaSide}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* LIVE COINGECKO 1v1 TOKEN RACE */}
      {liveFeed.kind === "tokens" && (
        <div>
          <div className="grid grid-cols-3 divide-x divide-[var(--border-mist)] border-b border-[var(--border-mist)] bg-[var(--bg-surface)]">
            <div className="px-4 py-3">
              <div className="flex items-center justify-between text-[10px] font-mono-num uppercase tracking-[0.06em]">
                <span className="text-[var(--lamb)] font-semibold">
                  YES · {liveFeed.assetA.symbol}
                </span>
                <span className="text-[var(--lamb)] font-semibold">
                  +{liveFeed.assetA.changePct.toFixed(2)}%
                </span>
              </div>
              <div className="font-mono-num text-base font-semibold text-[var(--ink-primary)] mt-1">
                $
                {liveFeed.assetA.priceUsd < 0.01
                  ? liveFeed.assetA.priceUsd.toFixed(7)
                  : liveFeed.assetA.priceUsd.toFixed(3)}
              </div>
            </div>

            <div className="px-4 py-3">
              <div className="flex items-center justify-between text-[10px] font-mono-num uppercase tracking-[0.06em]">
                <span className="text-[var(--wolf)] font-semibold">
                  NO · {liveFeed.assetB.symbol}
                </span>
                <span className="text-[var(--wolf)] font-semibold">
                  +{liveFeed.assetB.changePct.toFixed(2)}%
                </span>
              </div>
              <div className="font-mono-num text-base font-semibold text-[var(--ink-primary)] mt-1">
                $
                {liveFeed.assetB.priceUsd < 0.01
                  ? liveFeed.assetB.priceUsd.toFixed(7)
                  : liveFeed.assetB.priceUsd.toFixed(3)}
              </div>
            </div>

            <div className="px-4 py-3">
              <div className="flex items-center justify-between text-[10px] font-mono-num uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                <span>Vol Shield</span>
                <span className="text-[var(--ink-primary)] font-semibold">
                  σ {liveFeed.realizedVolPct}%
                </span>
              </div>
              <div className="font-mono-num text-xs font-medium text-[var(--ink-secondary)] mt-1.5">
                Fair YES {(liveFeed.fairYesProb * 100).toFixed(1)}¢ · Fee{" "}
                {(liveFeed.calibratedFeeBps / 100).toFixed(2)}%
              </div>
            </div>
          </div>

          <TokenRaceChart
            seriesA={liveFeed.assetA.series}
            seriesB={liveFeed.assetB.series}
            symbolA={liveFeed.assetA.symbol}
            symbolB={liveFeed.assetB.symbol}
          />
        </div>
      )}
    </section>
  );
}

/* ===================== LIVE COURT BROADCAST MONITOR ===================== */
export function LiveCourtBroadcast({
  homeCode,
  homeName,
  homeScore,
  awayCode,
  awayName,
  awayScore,
  clockLabel,
  shotClock,
  phase,
  yesProb,
  latestPlay,
  compact = false,
}: {
  homeCode: string;
  homeName: string;
  homeScore: number;
  awayCode: string;
  awayName: string;
  awayScore: number;
  clockLabel: string;
  shotClock: number;
  phase: number;
  yesProb: number;
  latestPlay: string;
  compact?: boolean;
}) {
  const t = phase * 0.7;
  const ballX = 485 + Math.sin(t) * 140 + Math.cos(t * 0.45) * 45;
  const ballY = 175 + Math.cos(t * 1.1) * 82;
  const defenderX = ballX + 36 * Math.cos(t + 1.1);
  const defenderY = ballY + 26 * Math.sin(t + 1.1);

  return (
    <div
      className={`relative w-full bg-[var(--bg-monitor)] overflow-hidden ${
        compact ? "h-52 rounded-md border border-[var(--border-mist)]" : "aspect-[16/9]"
      }`}
    >
      <svg
        viewBox="0 0 800 360"
        preserveAspectRatio="xMidYMid slice"
        className="w-full h-full"
      >
        {/* Crisp Broadcast Court on #0F0E1D */}
        <rect x="30" y="24" width="740" height="312" fill="#141328" stroke="#2D2B52" strokeWidth="1.5" />
        <line x1="400" y1="24" x2="400" y2="336" stroke="#2D2B52" strokeWidth="1.5" />
        <circle cx="400" cy="180" r="46" fill="none" stroke="#2D2B52" strokeWidth="1.5" />
        <circle cx="400" cy="180" r="14" fill="none" stroke="#6366F1" strokeWidth="1.4" />

        {/* Left Paint (Lamb YES — Indigo) */}
        <rect x="30" y="114" width="136" height="132" fill="rgba(99,102,241,0.16)" stroke="#6366F1" strokeWidth="1.5" />
        <path d="M 30 56 A 155 155 0 0 1 30 304" fill="none" stroke="#312F5C" strokeWidth="1.5" />
        <circle cx="62" cy="180" r="8" fill="none" stroke="#818CF8" strokeWidth="1.8" />

        {/* Right Paint (Wolf NO — Crimson-Pink) */}
        <rect x="634" y="114" width="136" height="132" fill="rgba(225,29,111,0.16)" stroke="#FF3B8D" strokeWidth="1.5" />
        <path d="M 770 56 A 155 155 0 0 0 770 304" fill="none" stroke="#312F5C" strokeWidth="1.5" />
        <circle cx="738" cy="180" r="8" fill="none" stroke="#FF3B8D" strokeWidth="1.8" />

        {/* Shot Vector Line */}
        <line
          x1={ballX}
          y1={ballY}
          x2={738}
          y2={180}
          stroke="#FFFFFF"
          strokeOpacity="0.45"
          strokeWidth="1.3"
          strokeDasharray="4 5"
        />

        {/* Defender Marker (Wolf Crimson-Pink) */}
        <circle
          cx={defenderX}
          cy={defenderY}
          r="7.5"
          fill="#FF3B8D"
          stroke="#0F0E1D"
          strokeWidth="2"
          className="transition-[cx,cy] duration-700 ease-[cubic-bezier(0.23,1,0.32,1)]"
        />

        {/* Live Ball Handler (Pure White + Crisp Indigo Ring) */}
        <circle
          cx={ballX}
          cy={ballY}
          r="17"
          fill="rgba(129,140,248,0.24)"
          className="transition-[cx,cy] duration-700 ease-[cubic-bezier(0.23,1,0.32,1)]"
        />
        <circle
          cx={ballX}
          cy={ballY}
          r="7.5"
          fill="#FFFFFF"
          stroke="#6366F1"
          strokeWidth="2.4"
          className="transition-[cx,cy] duration-700 ease-[cubic-bezier(0.23,1,0.32,1)]"
        />
      </svg>

      {/* Broadcast Score Bug */}
      <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none">
        <div className="flex items-center rounded-md bg-[#0F0E1D]/92 border border-[#2D2B52] overflow-hidden font-mono-num text-xs">
          <div className="flex items-center gap-2 px-2.5 py-1 border-r border-[#252344]">
            <span className="w-1.5 h-3 rounded-xs bg-[#6366F1]" />
            <span className="font-semibold text-white">{homeCode}</span>
            {!compact && <span className="text-[#818CF8] hidden sm:inline">{homeName}</span>}
            <span className="text-sm font-bold text-[#818CF8]">{homeScore}</span>
          </div>
          <div className="flex items-center gap-2 px-2.5 py-1 border-r border-[#252344]">
            <span className="text-sm font-bold text-[#FF3B8D]">{awayScore}</span>
            <span className="font-semibold text-white">{awayCode}</span>
            {!compact && <span className="text-[#D4D3E8] hidden sm:inline">{awayName}</span>}
            <span className="w-1.5 h-3 rounded-xs bg-[#E11D6F]" />
          </div>
          <div className="px-2.5 py-1 text-[11px] text-white">
            {clockLabel} · <span className="text-[#FF3B8D] font-semibold">:{String(shotClock).padStart(2, "0")}</span>
          </div>
        </div>

        <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0F0E1D]/92 border border-[#6366F1]/50 font-mono-num text-[11px]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#FF3B8D] animate-live-dot" />
          <span className="text-white font-semibold">YES {(yesProb * 100).toFixed(1)}¢</span>
        </div>
      </div>

      {!compact && (
        <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-3 px-3 py-1.5 rounded-md bg-[#0F0E1D]/92 border border-[#2D2B52] text-[11px]">
          <span className="text-white truncate">{latestPlay}</span>
          <span className="font-mono-num text-[10px] uppercase tracking-wider text-[#818CF8] shrink-0">
            LIVE COURT
          </span>
        </div>
      )}
    </div>
  );
}

/* ===================== LIVE POKER FEATURE TABLE ===================== */
function LivePokerBroadcast({
  blinds,
  potChips,
  chipStack,
  playersRemaining,
  phase,
  latestHand,
}: {
  blinds: string;
  potChips: string;
  chipStack: string;
  playersRemaining: number;
  phase: number;
  latestHand: string;
}) {
  const street = phase % 4;
  const cards = [
    { rank: "A", suit: "♠", color: "#14122B", visible: true },
    { rank: "K", suit: "♠", color: "#14122B", visible: true },
    { rank: "7", suit: "♦", color: "#E11D6F", visible: true },
    { rank: "2", suit: "♣", color: "#4338CA", visible: street >= 1 },
    { rank: "Q", suit: "♠", color: "#14122B", visible: street >= 2 },
  ];

  return (
    <div className="relative aspect-[16/9] w-full bg-[var(--bg-monitor)] flex flex-col items-center justify-center p-5 overflow-hidden">
      <div className="absolute top-3 left-3 right-3 flex items-center justify-between font-mono-num text-[11px]">
        <div className="px-2.5 py-1 rounded-md bg-[#17162B] border border-[#6366F1]/50 text-[#818CF8]">
          BLINDS <span className="text-white font-semibold">{blinds}</span> ·{" "}
          {playersRemaining}/9 LEFT
        </div>
        <div className="px-2.5 py-1 rounded-md bg-[#17162B] border border-[#FF3B8D]/60 text-white font-semibold">
          #1 STACK: {chipStack}
        </div>
      </div>

      <div className="relative w-full max-w-lg h-44 rounded-full border border-[#6366F1]/70 bg-[#17162B] flex flex-col items-center justify-center gap-3">
        <div className="font-mono-num text-[11px] uppercase tracking-[0.12em] text-[#818CF8]">
          POT <span className="text-white font-bold text-sm ml-1">{potChips}</span>
        </div>

        <div className="flex items-center gap-2">
          {cards.map((c, idx) => (
            <div
              key={idx}
              className={`w-10 h-14 rounded-md border flex flex-col items-center justify-center font-mono-num text-sm font-bold transition-opacity duration-300 ${
                c.visible
                  ? "bg-white border-[#2D2B52] opacity-100"
                  : "bg-[#1E1C38] border-[#6366F1]/50 opacity-60"
              }`}
              style={{ color: c.visible ? c.color : "#818CF8" }}
            >
              {c.visible ? (
                <>
                  <span>{c.rank}</span>
                  <span className="text-xs leading-none">{c.suit}</span>
                </>
              ) : (
                <span className="text-[10px]">?</span>
              )}
            </div>
          ))}
        </div>

        <div className="font-mono-num text-[10px] uppercase tracking-[0.14em] text-[#FF3B8D] font-semibold">
          {street === 0 && "FLOP LIVE"}
          {street === 1 && "TURN DEALT"}
          {street === 2 && "RIVER LIVE"}
          {street === 3 && "SHOWDOWN"}
        </div>
      </div>

      <div className="absolute bottom-3 left-3 right-3 px-3 py-1.5 rounded-md bg-[#17162B] border border-[#2D2B52] text-[11px] text-white truncate">
        {latestHand}
      </div>
    </div>
  );
}

/* ===================== LIVE ESPORTS TACTICAL MAP ===================== */
function LiveEsportsBroadcast({
  teamA,
  teamB,
  gameClock,
  objectiveNote,
  phase,
}: {
  teamA: { name: string; kills: number; goldK: number };
  teamB: { name: string; kills: number; goldK: number };
  gameClock: string;
  objectiveNote: string;
  phase: number;
}) {
  const pulseX = 340 + Math.sin(phase * 0.55) * 90;
  const pulseY = 175 + Math.cos(phase * 0.72) * 55;

  return (
    <div className="relative aspect-[16/9] w-full bg-[var(--bg-monitor)] overflow-hidden">
      <svg viewBox="0 0 800 360" preserveAspectRatio="xMidYMid slice" className="w-full h-full">
        <rect x="60" y="28" width="680" height="304" fill="#141328" stroke="#2D2B52" strokeWidth="1.5" />
        <line x1="60" y1="332" x2="740" y2="28" stroke="#3F3C70" strokeWidth="1.8" />
        <line x1="60" y1="28" x2="740" y2="332" stroke="rgba(129,140,248,0.18)" strokeWidth="22" />
        <circle cx="110" cy="290" r="18" fill="rgba(99,102,241,0.22)" stroke="#818CF8" strokeWidth="1.8" />
        <circle cx="690" cy="70" r="18" fill="rgba(225,29,111,0.22)" stroke="#FF3B8D" strokeWidth="1.8" />
        <circle cx="290" cy="115" r="14" fill="rgba(99,102,241,0.18)" stroke="#6366F1" strokeWidth="1.5" strokeDasharray="3 3" />
        <circle cx="510" cy="245" r="14" fill="rgba(255,59,141,0.18)" stroke="#FF3B8D" strokeWidth="1.5" strokeDasharray="3 3" />
        <circle
          cx={pulseX}
          cy={pulseY}
          r="18"
          fill="rgba(255,59,141,0.24)"
          className="transition-[cx,cy] duration-700 ease-[cubic-bezier(0.23,1,0.32,1)]"
        />
        <circle
          cx={pulseX}
          cy={pulseY}
          r="5.5"
          fill="#FFFFFF"
          stroke="#FF3B8D"
          strokeWidth="2"
          className="transition-[cx,cy] duration-700 ease-[cubic-bezier(0.23,1,0.32,1)]"
        />
      </svg>

      <div className="absolute top-3 left-3 flex items-center rounded-md bg-[#0F0E1D]/92 border border-[#2D2B52] font-mono-num text-xs overflow-hidden">
        <div className="px-3 py-1.5 border-r border-[#252344] flex items-center gap-2">
          <span className="font-bold text-[#818CF8]">{teamA.name}</span>
          <span className="text-white font-semibold">{teamA.kills}</span>
          <span className="text-[#8E8DA8]">{teamA.goldK}k</span>
        </div>
        <div className="px-2.5 py-1.5 border-r border-[#252344] text-white">{gameClock}</div>
        <div className="px-3 py-1.5 flex items-center gap-2">
          <span className="text-[#8E8DA8]">{teamB.goldK}k</span>
          <span className="text-white font-semibold">{teamB.kills}</span>
          <span className="font-bold text-[#FF3B8D]">{teamB.name}</span>
        </div>
      </div>

      <div className="absolute bottom-3 left-3 right-3 px-3 py-1.5 rounded-md bg-[#0F0E1D]/92 border border-[#2D2B52] text-[11px] text-white">
        {objectiveNote}
      </div>
    </div>
  );
}

/* ===================== LIVE 1v1 TOKEN RACE CHART ===================== */
function TokenRaceChart({
  seriesA,
  seriesB,
  symbolA,
  symbolB,
}: {
  seriesA: number[];
  seriesB: number[];
  symbolA: string;
  symbolB: string;
}) {
  const all = [...seriesA, ...seriesB];
  const rawMin = Math.min(...all);
  const rawMax = Math.max(...all);
  const padVal = Math.max(0.22, (rawMax - rawMin) * 0.25);
  const minVal = rawMin - padVal;
  const maxVal = rawMax + padVal;
  const range = Math.max(0.5, maxVal - minVal);
  const w = 800;
  const h = 240;
  const padX = 16;
  const padY = 20;

  const toCoords = (arr: number[]) =>
    arr.map((val, i) => ({
      x: padX + (i / Math.max(1, arr.length - 1)) * (w - padX * 2),
      y: h - padY - ((val - minVal) / range) * (h - padY * 2),
    }));

  const coordsA = toCoords(seriesA);
  const coordsB = toCoords(seriesB);
  const toPath = (pts: { x: number; y: number }[]) =>
    pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

  const lastA = seriesA[seriesA.length - 1] ?? 0;
  const lastB = seriesB[seriesB.length - 1] ?? 0;
  const lastPtA = coordsA[coordsA.length - 1];
  const lastPtB = coordsB[coordsB.length - 1];
  const spread = lastA - lastB;

  return (
    <div className="p-4 bg-[var(--bg-monitor)]">
      <div className="flex items-center justify-between text-xs mb-2 font-mono-num">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5 text-white">
            <span className="w-2.5 h-0.5 bg-[#818CF8] inline-block" />
            {symbolA} (+{lastA.toFixed(2)}%)
          </span>
          <span className="flex items-center gap-1.5 text-[#FF3B8D]">
            <span className="w-2.5 h-0.5 bg-[#FF3B8D] inline-block" />
            {symbolB} (+{lastB.toFixed(2)}%)
          </span>
        </div>
        <span className="text-[11px] text-[#818CF8]">
          Lead Spread:{" "}
          <span className={spread >= 0 ? "text-white font-semibold" : "text-[#FF3B8D] font-semibold"}>
            {spread >= 0 ? "+" : ""}
            {spread.toFixed(2)}% ({spread >= 0 ? symbolA : symbolB})
          </span>
        </span>
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-56 overflow-visible">
        {[0.25, 0.5, 0.75].map((g) => (
          <line
            key={g}
            x1={padX}
            y1={padY + g * (h - padY * 2)}
            x2={w - padX}
            y2={padY + g * (h - padY * 2)}
            stroke="#252344"
            strokeDasharray="3 4"
          />
        ))}
        <path
          d={toPath(coordsB)}
          fill="none"
          stroke="#FF3B8D"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={toPath(coordsA)}
          fill="none"
          stroke="#818CF8"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {lastPtA && (
          <circle cx={lastPtA.x} cy={lastPtA.y} r="4.5" fill="#FFFFFF" stroke="#6366F1" strokeWidth="2.2" />
        )}
        {lastPtB && (
          <circle cx={lastPtB.x} cy={lastPtB.y} r="4.5" fill="#FFFFFF" stroke="#E11D6F" strokeWidth="2.2" />
        )}
      </svg>
    </div>
  );
}
