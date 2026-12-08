import type { KindredMarket } from "@/data/markets";
import { safeNumber } from "@/lib/format";

export interface MultiOptionRow {
  market: KindredMarket;
  shortLabel: string;
  strikeValue: number | null;
  sortKey: number;
}

export interface SingleMarketCardItem {
  kind: "single";
  id: string;
  market: KindredMarket;
  totalVolumeUsdc: number;
}

export interface MultiOptionEventItem {
  kind: "group";
  id: string;
  asset: string;
  title: string;
  subtitle: string;
  isOnchain: boolean;
  rows: MultiOptionRow[];
  totalVolumeUsdc: number;
  soonestRemainingSec: number;
}

export type LobbyMarketItem = SingleMarketCardItem | MultiOptionEventItem;

export interface MarketCurationDecision {
  keep: boolean;
  reason: string;
}

interface ParsedPriceMarket {
  asset: string;
  operator: ">" | "<" | ">=" | "<=";
  strikeText: string;
  strikeValue: number;
  dateLabel: string;
}

const PRICE_QUESTION_RE =
  /^([A-Za-z][A-Za-z0-9]{1,7})\s*(>=|<=|≥|≤|>|<)\s*\$?([\d,]+(?:\.\d+)?)\s+(?:on|by|at)\s+(.+?)\??$/i;

const NATURAL_PRICE_QUESTION_RE =
  /^(?:Will\s+)?([A-Za-z][A-Za-z0-9]{1,7})\s+(?:(?:be|close|settle|trade|finish)\s+)?(above|over|below|under)\s+\$([\d,]+(?:\.\d+)?)\s+(?:(?:at\s+\d{1,2}:\d{2}\s*(?:UTC|GMT|ET)\s+)?(?:on|by)|at)\s+(.+?)\??$/i;

const DAY_MONTH_YEAR_RE =
  /^(\d{1,2})\s+(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)(?:\s*,?\s*20\d{2})?$/i;

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/;

const MONTH_INDEX_MAP: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const DEMO_TEST_MARKER_RE =
  /\b(?:exitra|mock|dummy|placeholder|sandbox)\b|\bdemo(?:\s*:|\b)|\btest(?:\s+|:|\b)/i;

const BARE_THRESHOLD_RE =
  /^(?:above|below|over|under|>=|<=|≥|≤|>|<)\s*\$?\s*[\d,]/i;

const SUBJECTIVE_PROMO_RE =
  /\b(?:sovereign|power\s+every\s+market|governance\s+proposal|dao\s+vote|airdrop\s+announcement)\b/i;

const MACRO_JUMP_RE =
  /\b(?:fed\s+(?:cuts?|hikes?|raises?|holds?|pauses?)\s+rates?|federal\s+reserve|fomc|interest\s+rates?|rate\s+(?:cut|hike)|cpi|pce|nonfarm\s+payrolls?|nfp|election|presidential|president|senate|congress|supreme\s+court|impeach|tariff)\b/i;

const CONTEXT_FREE_JUNK_RE =
  /^(?:blue|red|green|yellow|white|black|team\s+[ab12]|player\s+[12])\s+(?:wins?|loses?)\b/i;

const WSOP_POKER_RE =
  /\b(?:wsop|world\s+series\s+of\s+poker|wsop\s+paradise|poker|final\s+table|bracelet|hustler\s+casino|triton\s+poker)\b/i;

const HAS_ASSET_OR_METRIC_RE =
  /\b[A-Z]{2,6}\/[A-Z]{2,6}\b|\$[A-Za-z]{2,8}\b|\b(?:sol|solana|btc|bitcoin|eth|ethereum|gold|xau|silver|xag|oil|wti|spx|ndx|nasdaq|jup|jupiter|ray|raydium|orca|pyth|kmno|kamino|drift|bonk|wif|render|jito|jitosol|msol|jlp|met|meteora|metadao|avax|sui|apt|arb|op|link|uni|aave|hype|hyperliquid|usdc|usdt|usde|project\s*0|tvl|volume|price|ratio|market\s*cap|mcap|fdv|apy|apr|yield|dominance|hashrate|fees|revenue|open\s+interest|funding\s+rate|dex|perp|liquidity|staking|supply|tps|trades?\s+(?:above|below)|closes?\s+(?:above|below)|settles?\s+(?:above|below))\b/i;

const HAS_QUANTITATIVE_TARGET_RE =
  /\$\s*[\d,]+(?:\.\d+)?[kmb]?|\b\d+(?:\.\d+)?\s*%|\b(?:above|below|over|under|exceeds?|cross(?:es)?|hits?|reaches?|>=|<=|≥|≤|>|<)\s+\$?\d|\b(?:all-time\s+high|ath|outperform|surpass)\b/i;

const MONTH_REF_RE =
  /\b(?:in|for|during|of|on|by)\s+(?:(?:\d{1,2}\s+)?(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b(?:\s+month\b)?(?:\s+\d{1,2}\b)?(?:\s*,?\s*(20\d{2})\b)?)/gi;

const ISO_DATE_IN_TEXT_RE = /\b(20\d{2})-(\d{2})-(\d{2})\b/g;

function normalizeOperator(raw: string): ParsedPriceMarket["operator"] {
  const lower = raw.toLowerCase();
  if (lower === "≥") return ">=";
  if (lower === "≤") return "<=";
  if (lower === "above" || lower === "over") return ">";
  if (lower === "below" || lower === "under") return "<";
  return raw as ParsedPriceMarket["operator"];
}

function normalizeDateLabel(raw: string): string {
  const trimmed = raw.trim();
  // Strip leading or trailing "20:00 UTC" / "00:00 UTC" / "UTC" for compact multi-option row readability
  const compact = trimmed
    .replace(/^\d{1,2}:\d{2}\s*(?:UTC|GMT|ET)?\s+(?:on\s+)?/i, "")
    .replace(/\s+\d{1,2}:\d{2}\s*(?:UTC|GMT|ET)?$/i, "")
    .replace(/\s+UTC$/i, "")
    .trim();
  const candidate = compact || trimmed;

  const isoMatch = candidate.match(ISO_DATE_RE);
  if (isoMatch) {
    const monthNum = Number.parseInt(isoMatch[2], 10);
    const dayNum = Number.parseInt(isoMatch[3], 10);
    if (monthNum >= 1 && monthNum <= 12 && dayNum >= 1 && dayNum <= 31) {
      return `${SHORT_MONTHS[monthNum - 1]} ${dayNum}`;
    }
  }

  const dmyMatch = candidate.match(DAY_MONTH_YEAR_RE);
  if (dmyMatch) {
    const dayNum = Number.parseInt(dmyMatch[1], 10);
    const monthIdx = MONTH_INDEX_MAP[dmyMatch[2].toLowerCase()];
    if (monthIdx !== undefined && dayNum >= 1 && dayNum <= 31) {
      return `${SHORT_MONTHS[monthIdx]} ${dayNum}`;
    }
  }

  return candidate;
}

function findStalePastMonth(question: string, nowSec: number): string | null {
  const nowDate = new Date(nowSec * 1000);
  if (Number.isNaN(nowDate.getTime())) return null;
  const nowYear = nowDate.getUTCFullYear();
  const nowMonth = nowDate.getUTCMonth();

  MONTH_REF_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MONTH_REF_RE.exec(question)) !== null) {
    const rawMonth = match[1];
    const refMonth = MONTH_INDEX_MAP[rawMonth.toLowerCase()];
    if (refMonth === undefined) continue;

    const explicitYear = match[2] ? Number.parseInt(match[2], 10) : null;
    if (explicitYear !== null) {
      if (explicitYear < nowYear || (explicitYear === nowYear && refMonth < nowMonth)) {
        return rawMonth;
      }
      continue;
    }

    // Without an explicit year, a month 1..5 months before nowMonth is a stale recent past month
    // (e.g. "in November" during December -> monthsAgo = 1), whereas 1..5 months ahead
    // (e.g. "in January" during December -> monthsAgo = 11) refers to the upcoming year.
    const monthsAgo = (nowMonth - refMonth + 12) % 12;
    if (monthsAgo >= 1 && monthsAgo <= 5) {
      return rawMonth;
    }
  }

  ISO_DATE_IN_TEXT_RE.lastIndex = 0;
  while ((match = ISO_DATE_IN_TEXT_RE.exec(question)) !== null) {
    const year = Number.parseInt(match[1], 10);
    const monthNum = Number.parseInt(match[2], 10);
    const dayNum = Number.parseInt(match[3], 10);
    if (monthNum < 1 || monthNum > 12 || dayNum < 1 || dayNum > 31) continue;
    const refMonth = monthNum - 1;
    if (year < nowYear || (year === nowYear && refMonth < nowMonth)) {
      return SHORT_MONTHS[refMonth];
    }
  }

  return null;
}

/**
 * Pure, deterministic curation filter for public Devnet on-chain `$PREDICT` pools.
 * Keeps user-created session markets, non-onchain markets, and continuous-diffusion
 * asset/protocol pools while filtering demo/test junk, context-free titles, promo
 * jump-events, macro discrete jumps, and stale past-month questions.
 */
export function evaluateOnchainCuration(
  market: KindredMarket,
  nowSec?: number
): MarketCurationDecision {
  const id = typeof market?.id === "string" ? market.id : "";
  const question =
    typeof market?.question === "string" ? market.question.trim() : "";

  if (id.startsWith("custom-")) {
    return { keep: true, reason: "user-created session market" };
  }
  if (!market?.isOnchain) {
    return { keep: true, reason: "non-onchain market" };
  }
  if (!question) {
    return { keep: false, reason: "empty question" };
  }
  if (DEMO_TEST_MARKER_RE.test(question)) {
    return { keep: false, reason: "demo or test marker" };
  }
  if (BARE_THRESHOLD_RE.test(question)) {
    return { keep: false, reason: "context-free threshold without asset" };
  }
  if (SUBJECTIVE_PROMO_RE.test(question)) {
    return { keep: false, reason: "subjective or promotional jump event" };
  }
  if (MACRO_JUMP_RE.test(question)) {
    return { keep: false, reason: "macro discrete jump event" };
  }

  const effectiveNowSec =
    nowSec !== undefined && Number.isFinite(nowSec)
      ? nowSec
      : Math.floor(Date.now() / 1000);
  const staleMonth = findStalePastMonth(question, effectiveNowSec);
  if (staleMonth) {
    return { keep: false, reason: `stale past-month question (${staleMonth})` };
  }

  if (parsePriceTargetQuestion(question) !== null) {
    return { keep: true, reason: "continuous price target" };
  }

  if (WSOP_POKER_RE.test(question)) {
    return { keep: true, reason: "live poker tournament event" };
  }

  if (CONTEXT_FREE_JUNK_RE.test(question)) {
    return { keep: false, reason: "context-free non-market title" };
  }

  const hasAssetOrMetric = HAS_ASSET_OR_METRIC_RE.test(question);
  const hasQuantTarget = HAS_QUANTITATIVE_TARGET_RE.test(question);

  if (question.length <= 16 && !(hasAssetOrMetric && hasQuantTarget)) {
    return { keep: false, reason: "title too short without asset/metric" };
  }
  if (!hasAssetOrMetric || !hasQuantTarget) {
    return { keep: false, reason: "missing continuous asset or metric target" };
  }

  return { keep: true, reason: "continuous diffusion asset or protocol metric" };
}

const PARSED_PRICE_CACHE_LIMIT = 512;
const parsedPriceCache = new Map<string, ParsedPriceMarket | null>();

export function parsePriceTargetQuestion(
  question: string
): ParsedPriceMarket | null {
  if (typeof question !== "string") return null;
  const cached = parsedPriceCache.get(question);
  if (cached !== undefined) return cached;

  const trimmed = question.trim();
  const match =
    trimmed.match(PRICE_QUESTION_RE) ??
    trimmed.match(NATURAL_PRICE_QUESTION_RE);
  if (!match) {
    if (parsedPriceCache.size >= PARSED_PRICE_CACHE_LIMIT) {
      parsedPriceCache.clear();
    }
    parsedPriceCache.set(question, null);
    return null;
  }
  const rawAsset = match[1];
  const operator = normalizeOperator(match[2]);
  const strikeRaw = match[3];
  const dateRaw = match[4];

  const strikeValue = Number.parseFloat(strikeRaw.replace(/,/g, ""));
  if (!Number.isFinite(strikeValue) || strikeValue <= 0) {
    if (parsedPriceCache.size >= PARSED_PRICE_CACHE_LIMIT) {
      parsedPriceCache.clear();
    }
    parsedPriceCache.set(question, null);
    return null;
  }

  const isTitleCaseWord = rawAsset.length >= 4 && /^[A-Z][a-z]+$/.test(rawAsset);
  const asset =
    rawAsset.length <= 4 && !isTitleCaseWord
      ? rawAsset.toUpperCase()
      : rawAsset[0].toUpperCase() + rawAsset.slice(1).toLowerCase();

  const result: ParsedPriceMarket = {
    asset,
    operator,
    strikeText: `$${strikeRaw}`,
    strikeValue,
    dateLabel: normalizeDateLabel(dateRaw),
  };
  if (parsedPriceCache.size >= PARSED_PRICE_CACHE_LIMIT) {
    parsedPriceCache.clear();
  }
  parsedPriceCache.set(question, result);
  return result;
}

function getEffectiveVolume(market: KindredMarket): number {
  if (market.isOnchain) {
    return Math.max(
      0,
      safeNumber(market.onchainCollateralVaultUsdc ?? market.volumeUsdc, 0)
    );
  }
  if (
    market.externalRef?.volumeUsd !== undefined &&
    market.externalRef.volumeUsd > 0
  ) {
    return market.externalRef.volumeUsd;
  }
  return Math.max(0, safeNumber(market.volumeUsdc, 0));
}

/**
 * Groups related binary price-target markets (e.g. multiple SOL > $67 dates or BTC/ETH strikes)
 * into Polymarket-style multi-option Event Cards while preserving exact 1-to-1 market membership.
 * Every input market appears in exactly one output item (never dropped or duplicated).
 */
export function groupMarketsForLobby(
  markets: KindredMarket[]
): LobbyMarketItem[] {
  const buckets = new Map<
    string,
    {
      asset: string;
      isOnchain: boolean;
      firstIndex: number;
      entries: { market: KindredMarket; parsed: ParsedPriceMarket }[];
    }
  >();

  const parsedById = new Map<string, { groupKey: string; parsed: ParsedPriceMarket }>();

  markets.forEach((market, index) => {
    const parsed = parsePriceTargetQuestion(market.question);
    if (!parsed) return;
    const groupKey = `${market.isOnchain ? "onchain" : "ref"}:${parsed.asset.toLowerCase()}`;
    parsedById.set(market.id, { groupKey, parsed });
    const existing = buckets.get(groupKey);
    if (existing) {
      existing.entries.push({ market, parsed });
    } else {
      buckets.set(groupKey, {
        asset: parsed.asset,
        isOnchain: Boolean(market.isOnchain),
        firstIndex: index,
        entries: [{ market, parsed }],
      });
    }
  });

  const emittedGroups = new Set<string>();
  const output: LobbyMarketItem[] = [];

  for (const market of markets) {
    const meta = parsedById.get(market.id);
    if (!meta) {
      output.push({
        kind: "single",
        id: market.id,
        market,
        totalVolumeUsdc: getEffectiveVolume(market),
      });
      continue;
    }

    const bucket = buckets.get(meta.groupKey);
    if (!bucket || bucket.entries.length < 2) {
      output.push({
        kind: "single",
        id: market.id,
        market,
        totalVolumeUsdc: getEffectiveVolume(market),
      });
      continue;
    }

    if (emittedGroups.has(meta.groupKey)) {
      continue;
    }
    emittedGroups.add(meta.groupKey);

    const uniqueStrikes = new Set(bucket.entries.map((e) => e.parsed.strikeText));
    const uniqueOps = new Set(bucket.entries.map((e) => e.parsed.operator));
    const singleStrike = uniqueStrikes.size === 1 && uniqueOps.size === 1;

    const sortedEntries = bucket.entries.toSorted((a, b) => {
      const aTime =
        a.market.onchainEndTs !== undefined &&
        Number.isFinite(a.market.onchainEndTs)
          ? a.market.onchainEndTs
          : safeNumber(a.market.remainingSec, 0);
      const bTime =
        b.market.onchainEndTs !== undefined &&
        Number.isFinite(b.market.onchainEndTs)
          ? b.market.onchainEndTs
          : safeNumber(b.market.remainingSec, 0);
      return aTime - bTime || a.parsed.strikeValue - b.parsed.strikeValue;
    });

    let totalVolumeUsdc = 0;
    let soonestRemainingSec = Number.POSITIVE_INFINITY;
    const rows: MultiOptionRow[] = new Array(sortedEntries.length);

    for (let i = 0; i < sortedEntries.length; i += 1) {
      const { market: m, parsed } = sortedEntries[i];
      const timeKey =
        m.onchainEndTs !== undefined && Number.isFinite(m.onchainEndTs)
          ? m.onchainEndTs
          : safeNumber(m.remainingSec, 0);
      totalVolumeUsdc += getEffectiveVolume(m);
      const rem = Math.max(0, safeNumber(m.remainingSec, 0));
      if (rem < soonestRemainingSec) soonestRemainingSec = rem;
      rows[i] = {
        market: m,
        shortLabel: singleStrike
          ? parsed.dateLabel
          : `${parsed.operator} ${parsed.strikeText} · ${parsed.dateLabel}`,
        strikeValue: parsed.strikeValue,
        sortKey: timeKey * 1e6 + parsed.strikeValue,
      };
    }

    const first = bucket.entries[0].parsed;
    const title = singleStrike
      ? `${bucket.asset} ${first.operator} ${first.strikeText} by…`
      : `${bucket.asset} price targets`;

    const subtitle = singleStrike
      ? `${rows.length} expiry dates`
      : `${rows.length} price & date pools`;

    output.push({
      kind: "group",
      id: `group-${meta.groupKey}`,
      asset: bucket.asset,
      title,
      subtitle,
      isOnchain: bucket.isOnchain,
      rows,
      totalVolumeUsdc,
      soonestRemainingSec: Number.isFinite(soonestRemainingSec)
        ? soonestRemainingSec
        : 0,
    });
  }

  return output;
}

/**
 * Picks the single highest-signal Trending spotlight item for the Lobby hero:
 * prioritizes the highest-TVL on-chain event/market, falling back to the top live reference market.
 */
export function selectTrendingItem(
  items: LobbyMarketItem[]
): LobbyMarketItem | null {
  if (items.length === 0) return null;
  const onchainItems = items.filter((item) =>
    item.kind === "group" ? item.isOnchain : Boolean(item.market.isOnchain)
  );
  if (onchainItems.length > 0) {
    return onchainItems.toSorted(
      (a, b) => b.totalVolumeUsdc - a.totalVolumeUsdc
    )[0];
  }
  return items[0];
}

/**
 * Computes a pure, deterministic Trending score from real activity signals:
 * - On-chain Solana pm-AMM collateral vault liquidity
 * - Live in-progress games, official broadcasts, and active 5m–15m CoinGecko sprints
 * - Verified external reference volume (Polymarket) and Solana DEX 24h volume (CoinGecko)
 * - Market odds tension (closer to 50/50 implies active two-way trading interest)
 */
export function getItemTrendingScore(item: LobbyMarketItem): number {
  const safeVol = Math.max(0, safeNumber(item.totalVolumeUsdc, 0));

  if (item.kind === "group") {
    const leadProb = Math.min(
      0.99,
      Math.max(0.01, safeNumber(item.rows[0]?.market.yesProb, 0.5))
    );
    const tension = (1 - Math.abs(leadProb - 0.5) * 2) * 10;
    const depthBonus = Math.min(14, item.rows.length * 1.75);
    const capitalScore = item.isOnchain
      ? 48 + Math.log10(1 + safeVol) * 15
      : Math.log10(1 + safeVol) * 8;
    return capitalScore + depthBonus + tension;
  }

  const m = item.market;
  const prob = Math.min(0.99, Math.max(0.01, safeNumber(m.yesProb, 0.5)));
  const tension = (1 - Math.abs(prob - 0.5) * 2) * 10;
  let score = tension;

  if (m.isOnchain) {
    score += 45 + Math.log10(1 + safeVol) * 15;
  }

  if (m.category === "sports" && m.status === "live") {
    score += 56;
  } else if (m.streamUrl && (m.category === "poker" || m.category === "esports")) {
    score += 46;
  } else if (m.dataSource === "coingecko" && m.status === "live") {
    score += 44;
  }

  const polyVol = Math.max(0, safeNumber(m.externalRef?.volumeUsd, 0));
  if (polyVol > 0) {
    score += Math.log10(1 + polyVol) * 9;
  } else if (m.dataSource === "coingecko" && safeVol > 0) {
    score += Math.log10(1 + safeVol) * 4.5;
  } else if (!m.isOnchain && safeVol > 0) {
    score += Math.log10(1 + safeVol) * 3;
  }

  return score;
}

/**
 * Returns a new array of Lobby items ranked highest-to-lowest by deterministic Trending score,
 * breaking ties by effective volume and then stable ID.
 */
export function rankTrendingLobbyItems(
  items: LobbyMarketItem[]
): LobbyMarketItem[] {
  if (items.length <= 1) return items.slice();
  const scored = items.map((item) => ({
    item,
    score: getItemTrendingScore(item),
    vol: Math.max(0, safeNumber(item.totalVolumeUsdc, 0)),
  }));
  scored.sort((a, b) => {
    const scoreDiff = b.score - a.score;
    if (Math.abs(scoreDiff) > 1e-6) return scoreDiff;
    const volDiff = b.vol - a.vol;
    if (Math.abs(volDiff) > 1e-6) return volDiff;
    return a.item.id.localeCompare(b.item.id);
  });
  return scored.map((entry) => entry.item);
}
