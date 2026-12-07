"use client";

import React from "react";
import type { KindredMarket } from "@/data/markets";

interface TeamPalette {
  bg: string;
  fg: string;
  ring: string;
}

const TEAM_PALETTES: Record<string, TeamPalette> = {
  // NBA
  DEN: { bg: "#1d3557", fg: "#facc15", ring: "#facc15" },
  SAC: { bg: "#4c1d95", fg: "#e9d5ff", ring: "#a855f7" },
  MIN: { bg: "#0c2340", fg: "#7dd3fc", ring: "#38bdf8" },
  LAC: { bg: "#1e3a8a", fg: "#fca5a5", ring: "#ef4444" },
  NYK: { bg: "#1d4ed8", fg: "#fb923c", ring: "#f97316" },
  WSH: { bg: "#1e293b", fg: "#f87171", ring: "#ef4444" },
  BOS: { bg: "#065f46", fg: "#bbf7d0", ring: "#22c55e" },
  LAL: { bg: "#581c87", fg: "#fde047", ring: "#eab308" },
  GSW: { bg: "#1d4ed8", fg: "#fde047", ring: "#facc15" },
  PHX: { bg: "#3b0764", fg: "#fb923c", ring: "#f97316" },
  HOU: { bg: "#7f1d1d", fg: "#fecaca", ring: "#ef4444" },
  CLE: { bg: "#6b152a", fg: "#fde047", ring: "#eab308" },
  ORL: { bg: "#0369a1", fg: "#e0f2fe", ring: "#38bdf8" },
  MIL: { bg: "#14532d", fg: "#dcfce7", ring: "#22c55e" },
  UTA: { bg: "#1e293b", fg: "#fde047", ring: "#facc15" },
  // NHL
  ANA: { bg: "#7c2d12", fg: "#fed7aa", ring: "#f97316" },
  WPG: { bg: "#1e3a5f", fg: "#bae6fd", ring: "#38bdf8" },
  MTL: { bg: "#881337", fg: "#ffe4e6", ring: "#f43f5e" },
  OTT: { bg: "#7f1d1d", fg: "#fef08a", ring: "#ef4444" },
  PIT: { bg: "#27272a", fg: "#facc15", ring: "#facc15" },
  SJS: { bg: "#115e59", fg: "#99f6e4", ring: "#14b8a6" },
  // Soccer
  DOR: { bg: "#422006", fg: "#fde047", ring: "#facc15" },
  BVB: { bg: "#422006", fg: "#fde047", ring: "#facc15" },
  S04: { bg: "#1e3a8a", fg: "#bfdbfe", ring: "#3b82f6" },
  RMA: { bg: "#1e293b", fg: "#fef08a", ring: "#eab308" },
  ATH: { bg: "#7f1d1d", fg: "#fecaca", ring: "#ef4444" },
  ARS: { bg: "#991b1b", fg: "#fee2e2", ring: "#ef4444" },
  TOT: { bg: "#1e293b", fg: "#e2e8f0", ring: "#94a3b8" },
  NEW: { bg: "#1f2937", fg: "#f8fafc", ring: "#94a3b8" },
  EVE: { bg: "#1d4ed8", fg: "#dbeafe", ring: "#3b82f6" },
  LAZ: { bg: "#0369a1", fg: "#e0f2fe", ring: "#38bdf8" },
  ATA: { bg: "#1e3a8a", fg: "#93c5fd", ring: "#3b82f6" },
  // NFL
  DET: { bg: "#0369a1", fg: "#e0f2fe", ring: "#38bdf8" },
  ATL: { bg: "#7f1d1d", fg: "#fecaca", ring: "#ef4444" },
  CHI: { bg: "#172554", fg: "#fb923c", ring: "#f97316" },
  JAX: { bg: "#115e59", fg: "#fde68a", ring: "#14b8a6" },
  CIN: { bg: "#7c2d12", fg: "#fdba74", ring: "#f97316" },
  CLE_NFL: { bg: "#431407", fg: "#fb923c", ring: "#ea580c" },
};

const FALLBACK_PALETTES: TeamPalette[] = [
  { bg: "#1e3a5f", fg: "#93c5fd", ring: "#3b82f6" },
  { bg: "#064e3b", fg: "#6ee7b7", ring: "#10b981" },
  { bg: "#4c1d95", fg: "#d8b4fe", ring: "#a855f7" },
  { bg: "#7c2d12", fg: "#fdba74", ring: "#f97316" },
  { bg: "#831843", fg: "#fbcfe8", ring: "#ec4899" },
  { bg: "#164e63", fg: "#a5f3fc", ring: "#06b6d4" },
];

function hashCode(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i += 1) {
    h = (h * 31 + input.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function getTeamPalette(code: string): TeamPalette {
  const key = code.trim().toUpperCase();
  if (TEAM_PALETTES[key]) return TEAM_PALETTES[key];
  return FALLBACK_PALETTES[hashCode(key || "K") % FALLBACK_PALETTES.length];
}

export function AssetBadge({
  asset,
  size = "md",
}: {
  asset: string;
  size?: "sm" | "md" | "lg";
}) {
  const solGradId = React.useId();
  const key = asset.trim().toUpperCase();
  const dim =
    size === "lg" ? "w-10 h-10" : size === "sm" ? "w-6 h-6" : "w-8 h-8";
  const iconDim =
    size === "lg" ? "w-5 h-5" : size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4";

  if (key === "SOL" || key.startsWith("SOL")) {
    return (
      <span
        translate="no"
        aria-hidden="true"
        className={`${dim} rounded-full inline-flex items-center justify-center shrink-0 bg-[#111520] border border-[#14f195]/55`}
      >
        <svg viewBox="0 0 24 24" className={iconDim} fill="none">
          <defs>
            <linearGradient id={solGradId} x1="0" y1="0" x2="24" y2="24">
              <stop offset="0%" stopColor="#a855f7" />
              <stop offset="50%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor="#14f195" />
            </linearGradient>
          </defs>
          <path d="M5 7.4h12l2-2.4H7L5 7.4Z" fill={`url(#${solGradId})`} />
          <path d="M5 13.2h12l2-2.4H7l-2 2.4Z" fill={`url(#${solGradId})`} />
          <path d="M19 16.6H7l-2 2.4h12l2-2.4Z" fill={`url(#${solGradId})`} />
        </svg>
      </span>
    );
  }

  if (key === "BTC" || key.startsWith("BITCOIN")) {
    return (
      <span
        translate="no"
        aria-hidden="true"
        className={`${dim} rounded-full inline-flex items-center justify-center shrink-0 bg-[#f7931a] text-[#ffffff] font-display font-semibold ${
          size === "lg" ? "text-lg" : size === "sm" ? "text-xs" : "text-sm"
        }`}
      >
        ₿
      </span>
    );
  }

  if (key === "ETH" || key.startsWith("ETHER")) {
    return (
      <span
        translate="no"
        aria-hidden="true"
        className={`${dim} rounded-full inline-flex items-center justify-center shrink-0 bg-[#627eea]`}
      >
        <svg viewBox="0 0 24 24" className={iconDim} fill="none">
          <path d="M12 2.8L6.3 12.1L12 15.5L17.7 12.1L12 2.8Z" fill="#ffffff" />
          <path d="M12 16.8L6.3 13.4L12 21.2L17.7 13.4L12 16.8Z" fill="#dbeafe" />
        </svg>
      </span>
    );
  }

  if (key === "GOLD" || key === "XAU") {
    return (
      <span
        translate="no"
        aria-hidden="true"
        className={`${dim} rounded-full inline-flex items-center justify-center shrink-0 bg-[#eab308] text-[#090b0f] font-display font-semibold ${
          size === "lg" ? "text-xs" : "text-[11px]"
        }`}
      >
        Au
      </span>
    );
  }

  if (key === "WSOP" || key === "POKER") {
    return (
      <span
        translate="no"
        aria-hidden="true"
        className={`${dim} rounded-full inline-flex items-center justify-center shrink-0 bg-[#d97706] text-[#ffffff] ${
          size === "lg" ? "text-lg" : "text-sm"
        }`}
      >
        ♠
      </span>
    );
  }

  const pal = getTeamPalette(key);
  const label = key.slice(0, 3) || "PM";
  return (
    <span
      translate="no"
      aria-hidden="true"
      style={{
        backgroundColor: pal.bg,
        color: pal.fg,
        borderColor: `${pal.ring}55`,
      }}
      className={`${dim} rounded-full border inline-flex items-center justify-center shrink-0 font-display font-semibold tracking-tight ${
        size === "lg" ? "text-xs" : size === "sm" ? "text-[10px]" : "text-[11px]"
      }`}
    >
      {label}
    </span>
  );
}

export function TeamBadge({
  code,
  size = "sm",
}: {
  code: string;
  size?: "sm" | "md";
}) {
  const pal = getTeamPalette(code);
  const dim = size === "md" ? "w-7 h-7 text-[11px]" : "w-6 h-6 text-[10px]";
  return (
    <span
      translate="no"
      aria-hidden="true"
      style={{
        backgroundColor: pal.bg,
        color: pal.fg,
        borderColor: `${pal.ring}66`,
      }}
      className={`${dim} rounded-full border inline-flex items-center justify-center shrink-0 font-display font-semibold tracking-tight`}
    >
      {code.slice(0, 3).toUpperCase()}
    </span>
  );
}

export function MarketAvatar({
  market,
  size = "md",
}: {
  market: KindredMarket;
  size?: "sm" | "md" | "lg";
}) {
  if (market.category === "poker" || market.league === "WSOP") {
    return <AssetBadge asset="WSOP" size={size} />;
  }

  if (market.liveFeed.kind === "sports") {
    const home = market.liveFeed.homeTeam.code;
    const away = market.liveFeed.awayTeam.code;
    return (
      <span className="inline-flex items-center shrink-0" aria-hidden="true">
        <TeamBadge code={home} size={size === "lg" ? "md" : "sm"} />
        <span className="-ml-2">
          <TeamBadge code={away} size={size === "lg" ? "md" : "sm"} />
        </span>
      </span>
    );
  }

  if (market.liveFeed.kind === "tokens" && !market.isOnchain) {
    return (
      <span className="inline-flex items-center shrink-0" aria-hidden="true">
        <TeamBadge code={market.liveFeed.assetA.symbol} size={size === "lg" ? "md" : "sm"} />
        <span className="-ml-2">
          <TeamBadge code={market.liveFeed.assetB.symbol} size={size === "lg" ? "md" : "sm"} />
        </span>
      </span>
    );
  }

  const q = market.question.toUpperCase();
  if (q.includes("SOL")) return <AssetBadge asset="SOL" size={size} />;
  if (q.includes("BTC") || q.includes("BITCOIN")) return <AssetBadge asset="BTC" size={size} />;
  if (q.includes("ETH") || q.includes("ETHER")) return <AssetBadge asset="ETH" size={size} />;
  if (q.includes("GOLD")) return <AssetBadge asset="GOLD" size={size} />;
  if (q.includes("WSOP") || q.includes("POKER")) return <AssetBadge asset="WSOP" size={size} />;
  return <AssetBadge asset={market.league || "PM"} size={size} />;
}
