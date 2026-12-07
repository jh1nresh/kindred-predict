"use client";

import React, { useState } from "react";
import type { KindredMarket } from "@/data/markets";

interface TeamPalette {
  bg: string;
  fg: string;
  ring: string;
}

const KNOWN_COIN_LOGOS: Record<string, string> = {
  BTC: "https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png?1696501400",
  BITCOIN: "https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png?1696501400",
  ETH: "https://coin-images.coingecko.com/coins/images/279/large/ethereum.png?1696501628",
  ETHEREUM: "https://coin-images.coingecko.com/coins/images/279/large/ethereum.png?1696501628",
  SOL: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png?1718769756",
  SOLANA: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png?1718769756",
  USDC: "https://coin-images.coingecko.com/coins/images/6319/large/USDC.png?1769615602",
};

const COIN_DETECT_KEYS = ["SOL", "BTC", "ETH", "GOLD", "USDC"] as const;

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
  SEA: { bg: "#134e4a", fg: "#99f6e4", ring: "#2dd4bf" },
  BUF: { bg: "#1e3a8a", fg: "#fde047", ring: "#facc15" },
  // Soccer
  DOR: { bg: "#422006", fg: "#fde047", ring: "#facc15" },
  BVB: { bg: "#422006", fg: "#fde047", ring: "#facc15" },
  S04: { bg: "#1e3a8a", fg: "#bfdbfe", ring: "#3b82f6" },
  RMA: { bg: "#1e293b", fg: "#fef08a", ring: "#eab308" },
  ATH: { bg: "#7f1d1d", fg: "#fecaca", ring: "#ef4444" },
  ARS: { bg: "#991b1b", fg: "#fee2e2", ring: "#ef4444" },
  LIV: { bg: "#991b1b", fg: "#fecaca", ring: "#f43f5e" },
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

export function resolveCoinLogoUrl(symbol: string, explicitLogoUrl?: string): string | undefined {
  if (explicitLogoUrl) return explicitLogoUrl;
  const key = symbol.trim().toUpperCase().replace(/^\$/, "");
  return KNOWN_COIN_LOGOS[key];
}

function LogoCircle({
  src,
  dimClass,
  variant,
  ringColor,
  fallback,
}: {
  src?: string;
  dimClass: string;
  variant: "crest" | "coin";
  ringColor?: string;
  fallback: React.ReactNode;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!src || failedSrc === src) {
    return <>{fallback}</>;
  }

  return (
    <span
      aria-hidden="true"
      style={ringColor ? { borderColor: `${ringColor}66` } : undefined}
      className={`${dimClass} rounded-full inline-flex items-center justify-center shrink-0 overflow-hidden bg-[#161b24] border border-white/15 ${
        variant === "crest" ? "p-0.5" : ""
      }`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt=""
        width={40}
        height={40}
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setFailedSrc(src)}
        className={
          variant === "crest"
            ? "w-full h-full object-contain"
            : "w-full h-full object-cover rounded-full"
        }
      />
    </span>
  );
}

export function AssetBadge({
  asset,
  logoUrl,
  size = "md",
}: {
  asset: string;
  logoUrl?: string;
  size?: "xs" | "sm" | "md" | "lg";
}) {
  const solGradId = React.useId();
  const key = asset.trim().toUpperCase().replace(/^\$/, "");
  const dim =
    size === "lg"
      ? "w-10 h-10"
      : size === "sm"
        ? "w-6 h-6"
        : size === "xs"
          ? "w-4 h-4"
          : "w-8 h-8";
  const iconDim =
    size === "lg"
      ? "w-5 h-5"
      : size === "sm"
        ? "w-3.5 h-3.5"
        : size === "xs"
          ? "w-2.5 h-2.5"
          : "w-4 h-4";

  if (key === "GOLD" || key === "XAU") {
    return (
      <span
        translate="no"
        aria-hidden="true"
        className={`${dim} rounded-full inline-flex items-center justify-center shrink-0 bg-[#eab308] text-[#090b0f] font-display font-semibold ${
          size === "lg" ? "text-xs" : size === "xs" ? "text-[9px]" : "text-[11px]"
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
          size === "lg" ? "text-lg" : size === "xs" ? "text-[10px]" : "text-sm"
        }`}
      >
        ♠
      </span>
    );
  }

  let fallback: React.ReactNode;
  if (key === "SOL" || key === "SOLANA") {
    fallback = (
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
  } else if (key === "BTC" || key === "BITCOIN") {
    fallback = (
      <span
        translate="no"
        aria-hidden="true"
        className={`${dim} rounded-full inline-flex items-center justify-center shrink-0 bg-[#f7931a] text-[#ffffff] font-display font-semibold ${
          size === "lg" ? "text-lg" : size === "xs" ? "text-[10px]" : "text-sm"
        }`}
      >
        ₿
      </span>
    );
  } else if (key === "ETH" || key === "ETHEREUM") {
    fallback = (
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
  } else {
    const pal = getTeamPalette(key);
    const label = key.slice(0, 3) || "PM";
    fallback = (
      <span
        translate="no"
        aria-hidden="true"
        style={{
          backgroundColor: pal.bg,
          color: pal.fg,
          borderColor: `${pal.ring}55`,
        }}
        className={`${dim} rounded-full border inline-flex items-center justify-center shrink-0 font-display font-semibold tracking-tight ${
          size === "lg"
            ? "text-xs"
            : size === "xs"
              ? "text-[8px]"
              : size === "sm"
                ? "text-[10px]"
                : "text-[11px]"
        }`}
      >
        {label}
      </span>
    );
  }

  const resolvedUrl = resolveCoinLogoUrl(key, logoUrl);
  return (
    <LogoCircle
      src={resolvedUrl}
      dimClass={dim}
      variant="coin"
      fallback={fallback}
    />
  );
}

export function TeamBadge({
  code,
  logoUrl,
  teamColor,
  size = "sm",
  variant = "crest",
}: {
  code: string;
  logoUrl?: string;
  teamColor?: string;
  size?: "xs" | "sm" | "md" | "lg";
  variant?: "crest" | "coin";
}) {
  const pal = getTeamPalette(code);
  const dim =
    size === "lg"
      ? "w-9 h-9 text-xs"
      : size === "md"
        ? "w-7 h-7 text-[11px]"
        : size === "xs"
          ? "w-4.5 h-4.5 text-[8px]"
          : "w-6 h-6 text-[10px]";
  const monogram = (
    <span
      translate="no"
      aria-hidden="true"
      style={{
        backgroundColor: pal.bg,
        color: pal.fg,
        borderColor: `${teamColor || pal.ring}66`,
      }}
      className={`${dim} rounded-full border inline-flex items-center justify-center shrink-0 font-display font-semibold tracking-tight`}
    >
      {code.slice(0, 3).toUpperCase()}
    </span>
  );

  const src = variant === "coin" ? resolveCoinLogoUrl(code, logoUrl) : logoUrl;
  return (
    <LogoCircle
      src={src}
      dimClass={dim.split(" ").slice(0, 2).join(" ")}
      variant={variant}
      ringColor={teamColor || pal.ring}
      fallback={monogram}
    />
  );
}

function detectCoinFromQuestion(question: string): string | null {
  const upper = question.toUpperCase();
  if (upper.includes("BITCOIN")) return "BTC";
  if (upper.includes("ETHEREUM")) return "ETH";
  if (upper.includes("SOLANA")) return "SOL";
  for (const sym of COIN_DETECT_KEYS) {
    const re = new RegExp(`(?:^|[^A-Z0-9])${sym}(?:[^A-Z0-9]|$)`);
    if (re.test(upper)) return sym;
  }
  return null;
}

export function MarketAvatar({
  market,
  size = "md",
}: {
  market: KindredMarket;
  size?: "xs" | "sm" | "md" | "lg";
}) {
  if (market.category === "poker" || market.league === "WSOP") {
    return <AssetBadge asset="WSOP" size={size} />;
  }

  if (market.liveFeed.kind === "sports") {
    const { homeTeam, awayTeam } = market.liveFeed;
    const badgeSize = size === "lg" ? "md" : size === "xs" ? "xs" : "sm";
    return (
      <span className="inline-flex items-center shrink-0" aria-hidden="true">
        <TeamBadge
          code={homeTeam.code}
          logoUrl={homeTeam.logoUrl}
          teamColor={homeTeam.color}
          size={badgeSize}
          variant="crest"
        />
        <span className={size === "xs" ? "-ml-1.5" : "-ml-2"}>
          <TeamBadge
            code={awayTeam.code}
            logoUrl={awayTeam.logoUrl}
            teamColor={awayTeam.color}
            size={badgeSize}
            variant="crest"
          />
        </span>
      </span>
    );
  }

  if (market.liveFeed.kind === "tokens" && !market.isOnchain) {
    const { assetA, assetB } = market.liveFeed;
    const badgeSize = size === "lg" ? "md" : size === "xs" ? "xs" : "sm";
    return (
      <span className="inline-flex items-center shrink-0" aria-hidden="true">
        <TeamBadge
          code={assetA.symbol}
          logoUrl={assetA.logoUrl}
          size={badgeSize}
          variant="coin"
        />
        <span className={size === "xs" ? "-ml-1.5" : "-ml-2"}>
          <TeamBadge
            code={assetB.symbol}
            logoUrl={assetB.logoUrl}
            size={badgeSize}
            variant="coin"
          />
        </span>
      </span>
    );
  }

  if (market.liveFeed.kind === "esports") {
    const { teamA, teamB } = market.liveFeed;
    const badgeSize = size === "lg" ? "md" : size === "xs" ? "xs" : "sm";
    return (
      <span className="inline-flex items-center shrink-0" aria-hidden="true">
        <TeamBadge
          code={teamA.name}
          logoUrl={teamA.logoUrl}
          size={badgeSize}
          variant="crest"
        />
        <span className={size === "xs" ? "-ml-1.5" : "-ml-2"}>
          <TeamBadge
            code={teamB.name}
            logoUrl={teamB.logoUrl}
            size={badgeSize}
            variant="crest"
          />
        </span>
      </span>
    );
  }

  const detectedCoin = detectCoinFromQuestion(market.question);
  if (detectedCoin) return <AssetBadge asset={detectedCoin} size={size} />;
  if (market.question.toUpperCase().includes("WSOP") || market.question.toUpperCase().includes("POKER")) {
    return <AssetBadge asset="WSOP" size={size} />;
  }
  return <AssetBadge asset={market.league || "PM"} size={size} />;
}
