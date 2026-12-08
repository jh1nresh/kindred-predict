import type { KindredMarket } from "@/data/markets";
import {
  formatCompactUsd,
  formatSignedPct,
  formatUsdPrecise,
  safeNumber,
} from "./format";

export function isMicroMarket(market: KindredMarket): boolean {
  return (
    market.status === "live" &&
    market.totalDurationSec > 0 &&
    market.totalDurationSec <= 3600
  );
}

export function formatCompactOptionLabel(raw: string): string {
  const cleaned = raw
    .replace(/\b\d{1,2}:\d{2}\s*(?:UTC|GMT|ET)\b/gi, "")
    .replace(/\b(?:UTC|GMT)\b/gi, "")
    .replace(/\s*·\s*(?:\d+[hm]|12h|24h|rolling)\s*$/i, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s*·\s*·\s*/g, " · ")
    .replace(/\s*·\s*$/g, "")
    .trim();
  return cleaned || raw.trim();
}

export function formatPayoutMultiplier(prob: number): string {
  const safe = Math.min(0.99, Math.max(0.01, prob));
  return `${(1 / safe).toFixed(2)}×`;
}

export function mergeIncomingMarkets(
  prev: KindredMarket[],
  incoming: KindredMarket[],
  customIds: Set<string>,
  tradedIds: Set<string>,
  activeMarketId: string | null
): KindredMarket[] {
  const prevById = new Map(prev.map((m) => [m.id, m]));
  const incomingIds = new Set(incoming.map((m) => m.id));

  const customMarkets = prev.filter((m) => customIds.has(m.id));

  const mergedIncoming = incoming.map((inc) => {
    const existing = prevById.get(inc.id);
    if (!existing) return inc;

    let mergedFeed = inc.liveFeed;
    if (
      existing.liveFeed.kind === "sports" &&
      inc.liveFeed.kind === "sports" &&
      existing.liveFeed.playByPlay.length > inc.liveFeed.playByPlay.length
    ) {
      mergedFeed = {
        ...inc.liveFeed,
        playByPlay: existing.liveFeed.playByPlay,
      };
    }

    const hasUserTrade = tradedIds.has(inc.id);
    const mergedHistory =
      existing.history.length > inc.history.length
        ? existing.history
        : inc.history;

    return {
      ...existing,
      ...inc,
      liveFeed: mergedFeed,
      history: mergedHistory,
      yesProb: hasUserTrade ? existing.yesProb : inc.yesProb,
      recentFills: hasUserTrade ? existing.recentFills : inc.recentFills,
      volumeUsdc: Math.max(existing.volumeUsdc, inc.volumeUsdc),
    };
  });

  const preservedActive =
    activeMarketId &&
    !customIds.has(activeMarketId) &&
    !incomingIds.has(activeMarketId)
      ? prevById.get(activeMarketId)
      : undefined;

  return preservedActive
    ? [...customMarkets, preservedActive, ...mergedIncoming]
    : [...customMarkets, ...mergedIncoming];
}

export function formatHonestVolume(market: KindredMarket): {
  label: string;
  value: string;
  compact: string;
  tooltip: string;
  isMuted: boolean;
} {
  if (market.isOnchain) {
    const vault = Math.max(
      0,
      safeNumber(market.onchainCollateralVaultUsdc ?? market.volumeUsdc, 0)
    );
    const amount =
      vault > 0 && vault < 1000
        ? formatUsdPrecise(vault)
        : formatCompactUsd(vault);
    return {
      label: "Vault TVL",
      value: `Vault ${amount}`,
      compact: `Vault ${amount}`,
      tooltip: "On-chain Solana pm-AMM USDC collateral vault",
      isMuted: false,
    };
  }
  if (
    market.externalRef?.volumeUsd !== undefined &&
    market.externalRef.volumeUsd > 0
  ) {
    const amount = formatCompactUsd(market.externalRef.volumeUsd);
    return {
      label: "Polymarket vol",
      value: `Poly Vol ${amount}`,
      compact: `Poly ${amount}`,
      tooltip: "Verified Polymarket reference market volume",
      isMuted: false,
    };
  }
  if (market.dataSource === "coingecko" && market.volumeUsdc > 0) {
    const amount = formatCompactUsd(market.volumeUsdc);
    return {
      label: "DEX 24h vol",
      value: `24h DEX Vol ${amount}`,
      compact: `DEX ${amount}`,
      tooltip: "Live CoinGecko Solana DEX 24h pool volume",
      isMuted: false,
    };
  }
  if (market.volumeUsdc > 0) {
    const amount =
      market.volumeUsdc < 1000
        ? formatUsdPrecise(market.volumeUsdc)
        : formatCompactUsd(market.volumeUsdc);
    return {
      label: "Paper vol",
      value: `Paper Vol ${amount}`,
      compact: `Vol ${amount}`,
      tooltip: "Local paper-trade session volume",
      isMuted: true,
    };
  }
  return {
    label: "Pool volume",
    value: "$0 Vol · Paper",
    compact: "$0 Vol",
    tooltip: "No on-chain pool deployed yet ($0 volume)",
    isMuted: true,
  };
}

export function getShortMarketTitle(market: KindredMarket): string {
  if (market.isOnchain) {
    return market.question;
  }
  if (market.liveFeed.kind === "sports") {
    return `${market.liveFeed.homeTeam.code} vs ${market.liveFeed.awayTeam.code}`;
  }
  if (market.liveFeed.kind === "tokens") {
    return `${market.liveFeed.assetA.symbol} vs ${market.liveFeed.assetB.symbol}`;
  }
  if (market.liveFeed.kind === "esports") {
    return `${market.liveFeed.teamA.name} vs ${market.liveFeed.teamB.name}`;
  }
  if (market.liveFeed.kind === "poker") {
    return "WSOP Table 1";
  }
  return market.categoryLabel;
}

export function getLiveContextLine(market: KindredMarket): string {
  if (market.isOnchain) {
    const vaultUsdc = market.onchainCollateralVaultUsdc ?? market.volumeUsdc;
    const feePct = (safeNumber(market.feeBps, 200) / 100).toFixed(2);
    const vaultLabel =
      vaultUsdc > 0 && vaultUsdc < 100
        ? formatUsdPrecise(vaultUsdc)
        : formatCompactUsd(vaultUsdc);
    return `Vault ${vaultLabel} · ${feePct}% fee`;
  }
  const feed = market.liveFeed;
  if (feed.kind === "sports") {
    if (market.status === "vault") {
      return `${feed.league} · ${feed.clockLabel}`;
    }
    return `${feed.homeTeam.code} ${feed.homeTeam.score}–${feed.awayTeam.score} ${feed.awayTeam.code} · ${feed.clockLabel}`;
  }
  if (feed.kind === "tokens") {
    return `${feed.assetA.symbol} ${formatSignedPct(feed.assetA.changePct, 2)} vs ${feed.assetB.symbol} ${formatSignedPct(feed.assetB.changePct, 2)} · σ ${Math.round(safeNumber(feed.realizedVolPct))}%`;
  }
  if (feed.kind === "poker") {
    const remaining = Math.max(0, Math.floor(safeNumber(feed.playersRemaining)));
    if (remaining <= 0) {
      return "WSOP Paradise 2026 · Official live stream · Baha Mar";
    }
    const blinds =
      feed.blinds && feed.blinds !== "—" ? feed.blinds : "Final table";
    const pot =
      feed.potChips && feed.potChips !== "—"
        ? `Pot ${feed.potChips}`
        : "Live table";
    return `${blinds} · ${pot} · ${remaining} left`;
  }
  const killsA = safeNumber(feed.teamA.kills);
  const killsB = safeNumber(feed.teamB.kills);
  if (killsA === 0 && killsB === 0 && feed.tournament) {
    return feed.tournament;
  }
  return `${feed.teamA.name} ${killsA}–${killsB} ${feed.teamB.name} · ${feed.gameClock || "Live"}`;
}
