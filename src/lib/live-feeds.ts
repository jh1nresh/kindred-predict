import {
  INITIAL_MARKETS,
  type EspnLeague,
  type EspnSport,
  type EsportsLiveFeed,
  type KindredMarket,
  type MarketLeague,
  type OddsPoint,
  type SportsLiveFeed,
  type TokenBattleFeed,
} from "@/data/markets";
import { calibrateFromVolatility, normalCdf } from "@/lib/pm-amm";
import {
  fetchPolymarketMarkets,
  matchPolymarketRef,
  resetPolymarketCache,
} from "@/lib/polymarket";

const FETCH_TIMEOUT_MS = 5000;
const MARKETS_CACHE_TTL_MS = 20_000;
const DEGRADED_CACHE_TTL_MS = 5_000;
const IN_FLIGHT_MAX_AGE_MS = 15_000;
const SUMMARY_CACHE_TTL_MS = 15_000;
const STALE_ON_ERROR_TTL_MS = 5 * 60_000;
const MAX_SUMMARY_CACHE_ENTRIES = 64;

interface LiveFeedsCacheStore {
  marketsCache: { data: LiveMarketsResponse; ts: number; degraded: boolean } | null;
  inFlightMarkets: Promise<LiveMarketsResponse> | null;
  inFlightMarketsStartedAt?: number | null;
  lastGoodEspn: { markets: KindredMarket[]; ts: number } | null;
  lastGoodCoinGecko: {
    markets: KindredMarket[];
    mode: "pro" | "public";
    ts: number;
  } | null;
  summaryCache: Map<string, { data: EspnSummaryResponse; ts: number }>;
  inFlightSummaries: Map<string, Promise<EspnSummaryResponse>>;
}

const globalForLiveFeeds = globalThis as typeof globalThis & {
  __kindredLiveFeedsCache?: LiveFeedsCacheStore;
};

function getCacheStore(): LiveFeedsCacheStore {
  if (!globalForLiveFeeds.__kindredLiveFeedsCache) {
    globalForLiveFeeds.__kindredLiveFeedsCache = {
      marketsCache: null,
      inFlightMarkets: null,
      inFlightMarketsStartedAt: null,
      lastGoodEspn: null,
      lastGoodCoinGecko: null,
      summaryCache: new Map(),
      inFlightSummaries: new Map(),
    };
  }
  return globalForLiveFeeds.__kindredLiveFeedsCache;
}

export function resetLiveFeedsCache(): void {
  globalForLiveFeeds.__kindredLiveFeedsCache = undefined;
  resetPolymarketCache();
}

export interface LiveMarketsSources {
  espn: { ok: boolean; count: number };
  coingecko: { ok: boolean; count: number; mode: "pro" | "public" | "fallback" };
  esports: { ok: boolean; count: number };
  polymarket: { ok: boolean; matched: number };
}

export interface LiveMarketsResponse {
  markets: KindredMarket[];
  sources: LiveMarketsSources;
  updatedAt: string;
}

export interface EspnPlayItem {
  clock: string;
  text: string;
  deltaSide: "YES" | "NO" | "NEUTRAL";
}

export interface EspnWinProbPoint {
  t: string;
  yesProb: number;
}

export interface EspnSummaryResponse {
  plays: EspnPlayItem[];
  winProbHistory?: EspnWinProbPoint[];
  updatedAt: string;
}

function parseTimestampMs(iso: string | undefined, fallback: number): number {
  if (!iso) return fallback;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function deterministicHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeProgramPda(seed: string): string {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let h1 = deterministicHash(`${seed}:a`);
  let h2 = deterministicHash(`${seed}:b`);
  let head = "";
  let tail = "";
  for (let i = 0; i < 4; i += 1) {
    head += alphabet[h1 % alphabet.length];
    h1 = Math.floor(h1 / alphabet.length) + 17;
    tail += alphabet[h2 % alphabet.length];
    h2 = Math.floor(h2 / alphabet.length) + 31;
  }
  return `${head}...${tail}`;
}

function buildSmoothHistory(
  seed: string,
  endYesProb: number,
  labels: string[],
  startYesProb = 0.5
): OddsPoint[] {
  const h = deterministicHash(seed);
  const count = labels.length;
  return labels.map((t, idx) => {
    if (idx === count - 1) {
      return { t, yesProb: roundTo(clamp(endYesProb, 0.06, 0.94), 3) };
    }
    const progress = count > 1 ? idx / (count - 1) : 1;
    const base = startYesProb + (endYesProb - startYesProb) * progress;
    const wave = Math.sin(progress * Math.PI * 2.2 + (h % 7)) * 0.032 * (1 - progress * 0.5);
    return {
      t,
      yesProb: roundTo(clamp(base + wave, 0.06, 0.94), 3),
    };
  });
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init?: RequestInit & { next?: { revalidate?: number } },
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<T> {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = init?.signal
    ? AbortSignal.any([init.signal, timeoutSignal])
    : timeoutSignal;
  const res = await fetch(url, {
    ...init,
    signal,
    headers: {
      Accept: "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new Error(`Upstream HTTP ${res.status} for ${url}`);
  }
  return (await res.json()) as T;
}

/* -------------------------------------------------------------------------- */
/* 1. ESPN Public Scoreboards (NBA / NHL / NFL)                               */
/* -------------------------------------------------------------------------- */

export function sanitizeLogoUrl(raw?: string | null): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return undefined;
  if (trimmed.toLowerCase().includes("missing.png")) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function sanitizeTeamColor(raw?: string | null): string | undefined {
  if (typeof raw !== "string") return undefined;
  const hex = raw.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return undefined;
  return `#${hex.toLowerCase()}`;
}

interface EspnTeamRef {
  id?: string;
  abbreviation?: string;
  displayName?: string;
  shortDisplayName?: string;
  name?: string;
  logo?: string;
  logos?: { href?: string }[];
  color?: string;
}

interface EspnCompetitor {
  id?: string;
  homeAway?: "home" | "away";
  score?: string;
  winner?: boolean;
  team?: EspnTeamRef;
  records?: { summary?: string }[];
}

interface EspnOddsEntry {
  details?: string;
  spread?: number;
  overUnder?: number;
  homeTeamOdds?: { moneyLine?: number; favorite?: boolean };
  awayTeamOdds?: { moneyLine?: number; favorite?: boolean };
  moneyline?: {
    home?: { close?: { odds?: string }; open?: { odds?: string } };
    away?: { close?: { odds?: string }; open?: { odds?: string } };
  };
}

interface EspnCompetition {
  id?: string;
  date?: string;
  venue?: { fullName?: string };
  competitors?: EspnCompetitor[];
  odds?: EspnOddsEntry[];
  broadcasts?: { names?: string[] }[];
  situation?: {
    shortDownDistanceText?: string;
    possessionText?: string;
    lastPlay?: { text?: string };
  };
}

interface EspnEvent {
  id: string;
  date?: string;
  name?: string;
  shortName?: string;
  status?: {
    clock?: number;
    displayClock?: string;
    period?: number;
    type?: {
      id?: string;
      name?: string;
      state?: "pre" | "in" | "post";
      completed?: boolean;
      description?: string;
      detail?: string;
      shortDetail?: string;
    };
  };
  competitions?: EspnCompetition[];
}

interface EspnScoreboardResponse {
  events?: EspnEvent[];
}

const ESPN_LEAGUES: {
  sport: EspnSport;
  league: EspnLeague;
  label: "NBA" | "NHL" | "NFL" | "EPL" | "La Liga" | "Serie A" | "Bundesliga" | "Ligue 1";
  fullName: string;
  totalDurationSec: number;
  regulationPeriods: number;
  periodSec: number;
  perLeagueLimit: number;
}[] = [
  {
    sport: "soccer",
    league: "eng.1",
    label: "EPL",
    fullName: "Premier League",
    totalDurationSec: 6300,
    regulationPeriods: 2,
    periodSec: 2700,
    perLeagueLimit: 3,
  },
  {
    sport: "soccer",
    league: "ger.1",
    label: "Bundesliga",
    fullName: "Bundesliga",
    totalDurationSec: 6300,
    regulationPeriods: 2,
    periodSec: 2700,
    perLeagueLimit: 2,
  },
  {
    sport: "soccer",
    league: "ita.1",
    label: "Serie A",
    fullName: "Serie A",
    totalDurationSec: 6300,
    regulationPeriods: 2,
    periodSec: 2700,
    perLeagueLimit: 2,
  },
  {
    sport: "soccer",
    league: "esp.1",
    label: "La Liga",
    fullName: "La Liga",
    totalDurationSec: 6300,
    regulationPeriods: 2,
    periodSec: 2700,
    perLeagueLimit: 2,
  },
  {
    sport: "soccer",
    league: "fra.1",
    label: "Ligue 1",
    fullName: "Ligue 1",
    totalDurationSec: 6300,
    regulationPeriods: 2,
    periodSec: 2700,
    perLeagueLimit: 2,
  },
  {
    sport: "basketball",
    league: "nba",
    label: "NBA",
    fullName: "NBA Regular Season",
    totalDurationSec: 9000,
    regulationPeriods: 4,
    periodSec: 720,
    perLeagueLimit: 3,
  },
  {
    sport: "hockey",
    league: "nhl",
    label: "NHL",
    fullName: "NHL Regular Season",
    totalDurationSec: 9000,
    regulationPeriods: 3,
    periodSec: 1200,
    perLeagueLimit: 3,
  },
  {
    sport: "football",
    league: "nfl",
    label: "NFL",
    fullName: "NFL Regular Season",
    totalDurationSec: 10800,
    regulationPeriods: 4,
    periodSec: 900,
    perLeagueLimit: 3,
  },
];

function isSoccerLeague(league: EspnLeague): boolean {
  return (
    league === "eng.1" ||
    league === "esp.1" ||
    league === "ita.1" ||
    league === "ger.1" ||
    league === "fra.1"
  );
}

function getUsEasternYyyyMmDd(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value ?? "2026";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}${month}${day}`;
}

function parseAmericanOdds(raw?: string | number): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw !== 0) return raw;
  if (typeof raw === "string") {
    const cleaned = raw.trim().toUpperCase();
    if (cleaned === "EVEN" || cleaned === "EV") return 100;
    const parsed = Number.parseInt(cleaned.replace("+", ""), 10);
    if (Number.isFinite(parsed) && parsed !== 0) return parsed;
  }
  return null;
}

function americanOddsToProb(ml: number): number {
  if (ml < 0) return -ml / (-ml + 100);
  return 100 / (ml + 100);
}

function extractEspnOddsHomeProb(
  odds: EspnOddsEntry | undefined,
  homeCode: string,
  awayCode: string,
  league: EspnLeague
): number | null {
  if (!odds) return null;

  const homeMl =
    parseAmericanOdds(odds.moneyline?.home?.close?.odds) ??
    parseAmericanOdds(odds.moneyline?.home?.open?.odds) ??
    parseAmericanOdds(odds.homeTeamOdds?.moneyLine);
  const awayMl =
    parseAmericanOdds(odds.moneyline?.away?.close?.odds) ??
    parseAmericanOdds(odds.moneyline?.away?.open?.odds) ??
    parseAmericanOdds(odds.awayTeamOdds?.moneyLine);

  if (homeMl !== null && awayMl !== null) {
    const rawH = americanOddsToProb(homeMl);
    const rawA = americanOddsToProb(awayMl);
    if (rawH + rawA > 0) {
      return clamp(rawH / (rawH + rawA), 0.08, 0.92);
    }
  } else if (homeMl !== null) {
    return clamp(americanOddsToProb(homeMl), 0.08, 0.92);
  } else if (awayMl !== null) {
    return clamp(1 - americanOddsToProb(awayMl), 0.08, 0.92);
  }

  // Fallback to point spread details like "PHI -1.5" or "DET -4.5"
  const k = league === "nhl" ? 0.42 : league === "nfl" ? 0.145 : 0.135;
  if (odds.details) {
    const match = odds.details.trim().match(/^([A-Z]{2,4})\s+(-?\d+(?:\.\d+)?)$/);
    if (match) {
      const teamCode = match[1].toUpperCase();
      const spreadNum = Math.abs(Number.parseFloat(match[2]));
      if (Number.isFinite(spreadNum)) {
        const homeAdvantage =
          teamCode === homeCode.toUpperCase()
            ? spreadNum
            : teamCode === awayCode.toUpperCase()
              ? -spreadNum
              : 0;
        if (homeAdvantage !== 0) {
          return clamp(1 / (1 + Math.exp(-k * homeAdvantage)), 0.08, 0.92);
        }
      }
    }
  }

  if (typeof odds.spread === "number" && Number.isFinite(odds.spread) && odds.spread !== 0) {
    // ESPN spread is positive when away is favored, negative when home is favored
    const homeAdvantage = -odds.spread;
    return clamp(1 / (1 + Math.exp(-k * homeAdvantage)), 0.08, 0.92);
  }

  return null;
}

function estimateRemainingGameSec(
  event: EspnEvent,
  regulationPeriods: number,
  periodSec: number,
  totalDurationSec: number,
  league?: EspnLeague
): number {
  const state = event.status?.type?.state ?? "pre";
  if (state === "post") return 180;
  if (state === "pre") return totalDurationSec;

  if (league && isSoccerLeague(league)) {
    const shortDetail = (event.status?.type?.shortDetail ?? "").trim().toUpperCase();
    if (shortDetail === "HT") {
      return Math.round(totalDurationSec * 0.5);
    }
    const elapsedSec = Math.max(0, Math.min(5400, event.status?.clock ?? 2700));
    const frac = clamp(1 - elapsedSec / 5400, 0.04, 1);
    return Math.max(120, Math.round(totalDurationSec * frac));
  }

  const period = Math.max(1, event.status?.period ?? 1);
  const clockSec = Math.max(0, Math.min(periodSec, event.status?.clock ?? periodSec / 2));
  const remainingRegPeriods = Math.max(0, regulationPeriods - period);
  const remainingPlaySec = remainingRegPeriods * periodSec + clockSec;
  const totalPlaySec = regulationPeriods * periodSec;
  const frac = clamp(remainingPlaySec / Math.max(1, totalPlaySec), 0.03, 1);
  return Math.max(120, Math.round(totalDurationSec * frac));
}

function formatEspnClockLabel(event: EspnEvent, league: EspnLeague): string {
  const state = event.status?.type?.state ?? "pre";
  const shortDetail = event.status?.type?.shortDetail?.trim();

  if (state === "in") {
    if (isSoccerLeague(league)) {
      if (shortDetail) return shortDetail;
      const displayClock = event.status?.displayClock?.trim();
      return displayClock || "Live";
    }
    const period = event.status?.period ?? 1;
    const displayClock = event.status?.displayClock?.trim();
    if (displayClock && displayClock !== "0:00" && displayClock !== "0.0") {
      if (league === "nhl") {
        const ord = period === 1 ? "1st" : period === 2 ? "2nd" : period === 3 ? "3rd" : "OT";
        return `${ord} ${displayClock}`;
      }
      const qLabel = period <= 4 ? `Q${period}` : "OT";
      return `${qLabel} ${displayClock}`;
    }
    return shortDetail || "Live";
  }

  if (state === "pre") {
    if (event.date) {
      const start = new Date(event.date);
      if (!Number.isNaN(start.getTime())) {
        const todayEt = getUsEasternYyyyMmDd(new Date());
        const eventEt = getUsEasternYyyyMmDd(start);
        const timeStr = new Intl.DateTimeFormat("en-US", {
          timeZone: "America/New_York",
          hour: "numeric",
          minute: "2-digit",
        }).format(start);
        if (eventEt === todayEt) {
          return `Today ${timeStr} ET`;
        }
        const dateStr = new Intl.DateTimeFormat("en-US", {
          timeZone: "America/New_York",
          month: "short",
          day: "numeric",
        }).format(start);
        return `${dateStr} · ${timeStr} ET`;
      }
    }
    return shortDetail || "Scheduled";
  }

  return shortDetail || "Final";
}

function computeEspnYesProb(
  event: EspnEvent,
  league: EspnLeague,
  homeScore: number,
  awayScore: number,
  oddsHomeProb: number | null,
  remainingSec: number,
  totalDurationSec: number
): number {
  const state = event.status?.type?.state ?? "pre";
  const diff = homeScore - awayScore;

  if (state === "pre") {
    if (oddsHomeProb !== null) return roundTo(oddsHomeProb, 3);
    // Mild home-court/ice/field prior
    return league === "nfl" ? 0.545 : league === "nba" ? 0.555 : 0.535;
  }

  if (state === "post") {
    if (diff === 0) return 0.5;
    const scale = league === "nhl" ? 0.95 : 0.28;
    const prob = 1 / (1 + Math.exp(-scale * diff));
    return roundTo(clamp(prob, 0.08, 0.92), 3);
  }

  // Live game (`in`): logistic win probability from score diff + remaining time
  const remFrac = clamp(remainingSec / Math.max(1, totalDurationSec), 0.04, 1);
  const baseScale = isSoccerLeague(league)
    ? 0.85
    : league === "nhl"
      ? 0.72
      : league === "nfl"
        ? 0.17
        : 0.14;
  const timeAmplifier = 1 / Math.sqrt(Math.max(0.08, remFrac));
  const scoreProb = 1 / (1 + Math.exp(-baseScale * diff * timeAmplifier));
  const prior = oddsHomeProb ?? 0.53;
  // Weight pre-game prior more early, live score differential more late
  const priorWeight = clamp(remFrac * 0.45, 0.05, 0.45);
  const blended = prior * priorWeight + scoreProb * (1 - priorWeight);
  return roundTo(clamp(blended, 0.08, 0.92), 3);
}

function mapEspnEventToMarket(
  event: EspnEvent,
  cfg: (typeof ESPN_LEAGUES)[number],
  indexInLeague: number
): KindredMarket | null {
  const comp = event.competitions?.[0];
  const competitors = comp?.competitors ?? [];
  const home = competitors.find((c) => c.homeAway === "home") ?? competitors[0];
  const away = competitors.find((c) => c.homeAway === "away") ?? competitors[1];
  if (!home?.team || !away?.team) return null;

  const homeName = home.team.displayName || home.team.shortDisplayName || home.team.name || "Home";
  const awayName = away.team.displayName || away.team.shortDisplayName || away.team.name || "Away";
  const homeShort = home.team.shortDisplayName || home.team.name || homeName;
  const awayShort = away.team.shortDisplayName || away.team.name || awayName;
  const homeCode = (home.team.abbreviation || homeShort.slice(0, 3)).toUpperCase();
  const awayCode = (away.team.abbreviation || awayShort.slice(0, 3)).toUpperCase();
  const homeLogoUrl = sanitizeLogoUrl(home.team.logo ?? home.team.logos?.[0]?.href);
  const awayLogoUrl = sanitizeLogoUrl(away.team.logo ?? away.team.logos?.[0]?.href);
  const homeColor = sanitizeTeamColor(home.team.color);
  const awayColor = sanitizeTeamColor(away.team.color);
  const homeScore = Number.parseInt(home.score ?? "0", 10) || 0;
  const awayScore = Number.parseInt(away.score ?? "0", 10) || 0;

  const state = event.status?.type?.state ?? "pre";
  if (state === "post") return null;

  const status: "live" | "vault" = state === "in" ? "live" : "vault";

  const remainingSec = estimateRemainingGameSec(
    event,
    cfg.regulationPeriods,
    cfg.periodSec,
    cfg.totalDurationSec,
    cfg.league
  );
  const oddsEntry = comp?.odds?.[0];
  const oddsHomeProb = extractEspnOddsHomeProb(oddsEntry, homeCode, awayCode, cfg.league);
  const yesProb = computeEspnYesProb(
    event,
    cfg.league,
    homeScore,
    awayScore,
    oddsHomeProb,
    remainingSec,
    cfg.totalDurationSec
  );

  const startPrior = oddsHomeProb ?? 0.5;
  const change24hPct = roundTo((yesProb - startPrior) * 100, 1);

  const hash = deterministicHash(`espn:${cfg.league}:${event.id}`);
  const baseL = cfg.league === "nfl" ? 680000 : cfg.league === "nba" ? 560000 : 410000;
  const initialL = Math.round((baseL + (hash % 240000)) / 10000) * 10000;
  // Paper/reference ESPN markets do not have Kindred on-chain volume until deployed
  const volumeUsdc = 0;
  const tradersCount = 0;
  const viewersCount = 0;

  const clockLabel = formatEspnClockLabel(event, cfg.league);
  const homeRec = home.records?.[0]?.summary;
  const awayRec = away.records?.[0]?.summary;
  const recordNote = homeRec && awayRec ? ` · ${awayCode} (${awayRec}) @ ${homeCode} (${homeRec})` : "";
  const oddsNote = oddsEntry?.details ? ` · Line ${oddsEntry.details}` : "";
  const broadcast = comp?.broadcasts?.[0]?.names?.[0];

  const momentumNote =
    state === "in"
      ? comp?.situation?.shortDownDistanceText
        ? `${comp.situation.shortDownDistanceText} · ${homeCode} ${homeScore}–${awayScore} ${awayCode}`
        : `${homeCode} ${homeScore}–${awayScore} ${awayCode} · ${clockLabel}${oddsNote}`
      : `Bootstrapped odds ${roundTo(yesProb * 100, 1)}% ${homeCode}${oddsNote}${recordNote}`;

  const playByPlay: SportsLiveFeed["playByPlay"] = [];
  if (comp?.situation?.lastPlay?.text) {
    playByPlay.push({
      clock: clockLabel,
      text: comp.situation.lastPlay.text,
      deltaSide: homeScore >= awayScore ? "YES" : "NO",
    });
  }
  if (state === "pre") {
    playByPlay.push({
      clock: "Pre",
      text: `${awayName} at ${homeName}${comp?.venue?.fullName ? ` · ${comp.venue.fullName}` : ""}`,
      deltaSide: "NEUTRAL",
    });
    if (oddsEntry?.details) {
      playByPlay.push({
        clock: "Odds",
        text: `Consensus market line: ${oddsEntry.details}${oddsEntry.overUnder ? ` · O/U ${oddsEntry.overUnder}` : ""}`,
        deltaSide: yesProb >= 0.5 ? "YES" : "NO",
      });
    }
  } else if (playByPlay.length === 0) {
    playByPlay.push({
      clock: clockLabel,
      text: `Live ESPN telemetry active — ${awayCode} ${awayScore} at ${homeCode} ${homeScore}`,
      deltaSide: homeScore >= awayScore ? "YES" : "NO",
    });
  }

  const historyLabels =
    state === "pre"
      ? ["-6h", "-4h", "-2h", "-1h", "Open", "Now"]
      : isSoccerLeague(cfg.league)
        ? ["KO", "15'", "30'", "HT", "65'", "Now"]
        : cfg.league === "nhl"
          ? ["Puck", "1st", "2nd", "3rd", "Now"]
          : ["Tip", "Q1", "Half", "Q3", "Q4", "Now"];

  const slug = `${cfg.league}-${awayCode.toLowerCase()}-at-${homeCode.toLowerCase()}-${event.id}`;
  const categoryLabel =
    state === "in"
      ? `${cfg.label} live`
      : status === "vault"
        ? `${cfg.label} vault`
        : `${cfg.label} slate`;

  const question = isSoccerLeague(cfg.league)
    ? `Will ${homeShort} beat ${awayShort}?`
    : `Will the ${homeShort} beat the ${awayShort}?`;

  const market: KindredMarket = {
    id: `espn-${cfg.league}-${event.id}`,
    slug,
    category: "sports",
    categoryLabel,
    status,
    question,
    lambLabel: `${homeShort} win`,
    wolfLabel: `${awayShort} win`,
    yesProb,
    change24hPct,
    initialL,
    totalDurationSec: cfg.totalDurationSec,
    remainingSec,
    feeBps: 35,
    volumeUsdc,
    tradersCount,
    viewersCount,
    ...(status === "vault"
      ? {
          vaultCommitYesUsdc: Math.round(initialL * yesProb),
          vaultCommitNoUsdc: Math.round(initialL * (1 - yesProb)),
        }
      : {}),
    history: buildSmoothHistory(`espn-hist:${event.id}`, yesProb, historyLabels, startPrior),
    recentFills: [],
    liveFeed: {
      kind: "sports",
      league: `${cfg.fullName}${broadcast ? ` · ${broadcast}` : ""}`,
      clockLabel,
      homeTeam: {
        name: homeName,
        code: homeCode,
        score: homeScore,
        ...(homeLogoUrl ? { logoUrl: homeLogoUrl } : {}),
        ...(homeColor ? { color: homeColor } : {}),
      },
      awayTeam: {
        name: awayName,
        code: awayCode,
        score: awayScore,
        ...(awayLogoUrl ? { logoUrl: awayLogoUrl } : {}),
        ...(awayColor ? { color: awayColor } : {}),
      },
      momentumNote,
      playByPlay,
      streamLabel: broadcast ? `${broadcast} Watchalong` : `${cfg.label} Live Pulse`,
    },
    resolutionRule: `Resolves YES if ${homeName} wins official ESPN ${cfg.label} game #${event.id}.`,
    programPda: makeProgramPda(`espn:${event.id}`),
    league: cfg.label,
    espnSport: cfg.sport,
    espnLeague: cfg.league,
    espnEventId: event.id,
    dataSource: "espn",
    trending: state === "in" || indexInLeague < 2,
    startsAtIso: event.date,
  };

  return market;
}

async function fetchSingleEspnLeague(
  cfg: (typeof ESPN_LEAGUES)[number]
): Promise<KindredMarket[]> {
  const baseUrl = `https://site.api.espn.com/apis/site/v2/sports/${cfg.sport}/${cfg.league}/scoreboard`;
  const primary = await fetchJsonWithTimeout<EspnScoreboardResponse>(baseUrl, {
    next: { revalidate: 15 },
  });

  const eventMap = new Map<string, EspnEvent>();
  for (const ev of primary.events ?? []) {
    if (ev?.id) eventMap.set(ev.id, ev);
  }

  // If NBA/NHL morning slate only shows yesterday's completed games, also pull today's ET slate
  const hasLiveOrPre = Array.from(eventMap.values()).some(
    (e) => e.status?.type?.state === "in" || e.status?.type?.state === "pre"
  );
  if (!hasLiveOrPre && (cfg.league === "nba" || cfg.league === "nhl")) {
    const todayEt = getUsEasternYyyyMmDd();
    try {
      const todayBoard = await fetchJsonWithTimeout<EspnScoreboardResponse>(
        `${baseUrl}?dates=${todayEt}`,
        { next: { revalidate: 20 } }
      );
      for (const ev of todayBoard.events ?? []) {
        if (ev?.id && !eventMap.has(ev.id)) {
          eventMap.set(ev.id, ev);
        }
      }
    } catch {
      // Keep primary scoreboard events if secondary date fetch times out
    }
  }

  const nowMs = Date.now();
  const stateRank = (state?: string): number => {
    if (state === "in") return 0;
    if (state === "pre") return 1;
    return 2;
  };

  const sorted = Array.from(eventMap.values()).sort((a, b) => {
    const ra = stateRank(a.status?.type?.state);
    const rb = stateRank(b.status?.type?.state);
    if (ra !== rb) return ra - rb;
    const ta = parseTimestampMs(a.date, nowMs);
    const tb = parseTimestampMs(b.date, nowMs);
    // Upcoming: soonest first; Post: most recent first
    return ra === 2 ? tb - ta : ta - tb;
  });

  const markets: KindredMarket[] = [];
  for (const ev of sorted) {
    if (markets.length >= cfg.perLeagueLimit) break;
    const mapped = mapEspnEventToMarket(ev, cfg, markets.length);
    if (mapped) markets.push(mapped);
  }
  return markets;
}

async function fetchEspnMarkets(): Promise<{ ok: boolean; markets: KindredMarket[] }> {
  const results = await Promise.allSettled(ESPN_LEAGUES.map((cfg) => fetchSingleEspnLeague(cfg)));
  const combined: KindredMarket[] = [];
  let anyOk = false;

  for (const res of results) {
    if (res.status === "fulfilled") {
      if (res.value.length > 0) anyOk = true;
      combined.push(...res.value);
    }
  }

  // Sort globally: live in-progress games first, then soonest upcoming (today's slate before future days), then recent finals
  combined.sort((a, b) => {
    const score = (m: KindredMarket) => {
      if (m.status === "live" && m.categoryLabel.includes("live")) return 0;
      if (m.status === "vault") return 1;
      return 2;
    };
    const diff = score(a) - score(b);
    if (diff !== 0) return diff;
    if (score(a) === 1) {
      const ta = parseTimestampMs(a.startsAtIso, Number.MAX_SAFE_INTEGER);
      const tb = parseTimestampMs(b.startsAtIso, Number.MAX_SAFE_INTEGER);
      if (ta !== tb) return ta - tb;
    }
    return b.volumeUsdc - a.volumeUsdc;
  });

  // Derive 12m/15m continuous-score sports micro-markets from actively LIVE games only (same-feed ESPN)
  const liveGames = combined.filter(
    (m) => m.status === "live" && m.liveFeed.kind === "sports"
  );
  const sportsMicroMarkets: KindredMarket[] = [];
  for (const game of liveGames.slice(0, 2)) {
    if (game.liveFeed.kind !== "sports") continue;
    const isSoccer = game.espnSport === "soccer";
    const windowSec = isSoccer ? 900 : game.espnLeague === "nba" ? 720 : 900;
    const windowLabel = isSoccer ? "15m" : game.espnLeague === "nba" ? "12m Qtr" : "15m Qtr";
    const microRem = Math.max(120, Math.min(windowSec, game.remainingSec % windowSec || windowSec));
    const homeShort = game.liveFeed.homeTeam.name.split(" ").slice(-1)[0] || game.liveFeed.homeTeam.code;
    const awayShort = game.liveFeed.awayTeam.name.split(" ").slice(-1)[0] || game.liveFeed.awayTeam.code;
    const microProb = roundTo(clamp(0.5 + (game.yesProb - 0.5) * 0.72, 0.14, 0.86), 3);

    sportsMicroMarkets.push({
      ...game,
      id: `${game.id}-micro`,
      slug: `${game.slug}-micro`,
      categoryLabel: `${game.league ?? "Sports"} ${windowLabel} micro`,
      question: isSoccer
        ? `Will ${homeShort} lead ${awayShort} at the next 15m checkpoint?`
        : `Will ${homeShort} outscore ${awayShort} in the active ${windowLabel}?`,
      lambLabel: `${homeShort} ${windowLabel}`,
      wolfLabel: `${awayShort} ${windowLabel}`,
      yesProb: microProb,
      totalDurationSec: windowSec,
      remainingSec: microRem,
      resolutionRule: `Same-feed settlement via official ESPN ${game.league ?? "Sports"} linescore at the end of this ${windowLabel} micro-window (min 300s pm-AMM compliant).`,
    });
  }

  return { ok: anyOk && combined.length > 0, markets: [...sportsMicroMarkets, ...combined] };
}

/* -------------------------------------------------------------------------- */
/* 2. ESPN Single-Game Summary (Play-by-Play + Win Probability)               */
/* -------------------------------------------------------------------------- */

interface EspnSummaryRawPlay {
  id?: string;
  text?: string;
  shortDescription?: string;
  homeScore?: number;
  awayScore?: number;
  scoringPlay?: boolean;
  period?: { number?: number; displayValue?: string };
  clock?: { displayValue?: string };
  team?: { id?: string };
  start?: { team?: { id?: string } };
}

interface EspnSummaryRawDrive {
  plays?: EspnSummaryRawPlay[];
}

interface EspnSummaryRaw {
  header?: {
    competitions?: {
      competitors?: { id?: string; homeAway?: "home" | "away" }[];
    }[];
  };
  plays?: EspnSummaryRawPlay[];
  drives?: {
    previous?: EspnSummaryRawDrive[];
    current?: EspnSummaryRawDrive;
  };
  winprobability?: {
    homeWinPercentage?: number;
    playId?: string;
  }[];
}

export async function fetchEspnGameSummary(
  sport: EspnSport,
  league: EspnLeague,
  eventId: string
): Promise<EspnSummaryResponse> {
  const store = getCacheStore();
  const key = `${sport}:${league}:${eventId}`;
  const now = Date.now();
  const cached = store.summaryCache.get(key);
  if (cached && now - cached.ts < SUMMARY_CACHE_TTL_MS) {
    return cached.data;
  }

  const existing = store.inFlightSummaries.get(key);
  if (existing) return existing;

  const task = fetchEspnGameSummaryUncached(sport, league, eventId)
    .then((data) => {
      if (store.summaryCache.has(key)) {
        store.summaryCache.delete(key);
      } else if (store.summaryCache.size >= MAX_SUMMARY_CACHE_ENTRIES) {
        const oldestKey = store.summaryCache.keys().next().value;
        if (oldestKey) store.summaryCache.delete(oldestKey);
      }
      store.summaryCache.set(key, { data, ts: Date.now() });
      return data;
    })
    .catch((err) => {
      if (cached && Date.now() - cached.ts < STALE_ON_ERROR_TTL_MS) {
        return cached.data;
      }
      throw err;
    })
    .finally(() => {
      store.inFlightSummaries.delete(key);
    });

  store.inFlightSummaries.set(key, task);
  return task;
}

async function fetchEspnGameSummaryUncached(
  sport: EspnSport,
  league: EspnLeague,
  eventId: string
): Promise<EspnSummaryResponse> {
  const url = `https://site.api.espn.com/apis/site/v2/sports/${sport}/${league}/summary?event=${encodeURIComponent(
    eventId
  )}`;
  const raw = await fetchJsonWithTimeout<EspnSummaryRaw>(url, {
    next: { revalidate: 15 },
  });

  const homeTeamId = raw.header?.competitions?.[0]?.competitors?.find(
    (c) => c.homeAway === "home"
  )?.id;

  const allRawPlays: EspnSummaryRawPlay[] = [];
  if (Array.isArray(raw.plays) && raw.plays.length > 0) {
    allRawPlays.push(...raw.plays);
  } else if (raw.drives) {
    for (const d of raw.drives.previous ?? []) {
      if (Array.isArray(d.plays)) allRawPlays.push(...d.plays);
    }
    if (Array.isArray(raw.drives.current?.plays)) {
      allRawPlays.push(...raw.drives.current.plays);
    }
  }

  const playClockById = new Map<string, string>();
  const formatPlayClock = (p: EspnSummaryRawPlay): string => {
    const periodNum = p.period?.number;
    const clk = p.clock?.displayValue?.trim();
    if (periodNum && clk) {
      const prefix = league === "nhl" ? `P${periodNum}` : `Q${periodNum}`;
      return `${prefix} ${clk}`;
    }
    return clk || (periodNum ? `P${periodNum}` : "Live");
  };

  for (const p of allRawPlays) {
    if (p.id) playClockById.set(p.id, formatPlayClock(p));
  }

  const meaningful = allRawPlays.filter((p) => (p.text || p.shortDescription || "").trim().length > 0);
  const startIdx = Math.max(0, meaningful.length - 8);
  const latestSlice = meaningful.slice(startIdx);

  const plays: EspnPlayItem[] = latestSlice
    .map((p, idx) => {
      const prev = startIdx + idx > 0 ? meaningful[startIdx + idx - 1] : undefined;
      let deltaSide: "YES" | "NO" | "NEUTRAL" = "NEUTRAL";

      if (
        prev &&
        typeof p.homeScore === "number" &&
        typeof prev.homeScore === "number" &&
        p.homeScore > prev.homeScore
      ) {
        deltaSide = "YES";
      } else if (
        prev &&
        typeof p.awayScore === "number" &&
        typeof prev.awayScore === "number" &&
        p.awayScore > prev.awayScore
      ) {
        deltaSide = "NO";
      } else if (homeTeamId) {
        const actorTeamId = p.team?.id ?? p.start?.team?.id;
        if (actorTeamId && p.scoringPlay) {
          deltaSide = actorTeamId === homeTeamId ? "YES" : "NO";
        }
      }

      return {
        clock: formatPlayClock(p),
        text: (p.text || p.shortDescription || "").trim(),
        deltaSide,
      };
    })
    .reverse();

  let winProbHistory: EspnWinProbPoint[] | undefined;
  if (Array.isArray(raw.winprobability) && raw.winprobability.length > 0) {
    const valid = raw.winprobability.filter(
      (w) => typeof w.homeWinPercentage === "number" && Number.isFinite(w.homeWinPercentage)
    );
    if (valid.length > 0) {
      const maxPoints = 20;
      const step = Math.max(1, Math.floor((valid.length - 1) / (maxPoints - 1)));
      const sampled: typeof valid = [];
      for (let i = 0; i < valid.length; i += step) {
        sampled.push(valid[i]);
      }
      if (sampled[sampled.length - 1] !== valid[valid.length - 1]) {
        sampled.push(valid[valid.length - 1]);
      }

      winProbHistory = sampled.map((pt, idx) => {
        const isLast = idx === sampled.length - 1;
        const t = isLast
          ? "Now"
          : (pt.playId ? playClockById.get(pt.playId) : undefined) ??
            (idx === 0 ? "Start" : `${Math.round((idx / (sampled.length - 1)) * 100)}%`);
        return {
          t,
          yesProb: roundTo(clamp(pt.homeWinPercentage ?? 0.5, 0.02, 0.98), 3),
        };
      });
    }
  }

  return {
    plays,
    ...(winProbHistory ? { winProbHistory } : {}),
    updatedAt: new Date().toISOString(),
  };
}

/* -------------------------------------------------------------------------- */
/* 3. CoinGecko / GeckoTerminal Solana Trending Pools + 5m OHLCV              */
/* -------------------------------------------------------------------------- */

interface GeckoPoolItem {
  id: string;
  attributes?: {
    name?: string;
    address?: string;
    base_token_price_usd?: string;
    price_change_percentage?: {
      m5?: string;
      m15?: string;
      m30?: string;
      h1?: string;
      h6?: string;
      h24?: string;
    };
    volume_usd?: {
      h1?: string;
      h24?: string;
    };
    reserve_in_usd?: string;
  };
  relationships?: {
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
    dex?: { data?: { id?: string } };
  };
}

interface GeckoIncludedItem {
  id: string;
  type: string;
  attributes?: {
    symbol?: string;
    name?: string;
    image_url?: string;
  };
}

interface GeckoTrendingPoolsResponse {
  data?: GeckoPoolItem[];
  included?: GeckoIncludedItem[];
}

interface GeckoOhlcvResponse {
  data?: {
    attributes?: {
      ohlcv_list?: [number, number, number, number, number, number][];
    };
  };
}

interface ParsedSolanaTokenPool {
  symbol: string;
  name: string;
  logoUrl?: string;
  poolAddress: string;
  dexName: string;
  priceUsd: number;
  change5m: number;
  change15m: number;
  change30m: number;
  change1h: number;
  change24h: number;
  volume24hUsd: number;
  reserveUsd: number;
}

/**
 * Strict Major-3 crypto allowlist to concentrate pm-AMM liquidity into deep markets only.
 * Backed by canonical multi-million-dollar Solana DEX pools via CoinGecko Onchain API.
 */
const MAJOR_CRYPTO_SYMBOLS = new Set(["SOL", "BTC", "ETH"]);

const CANONICAL_MAJOR_SOLANA_POOLS: {
  symbol: "SOL" | "BTC" | "ETH";
  name: string;
  poolAddress: string;
  logoUrl: string;
}[] = [
  {
    symbol: "SOL",
    name: "Solana",
    poolAddress: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE", // Orca SOL / USDC
    logoUrl: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png?1718769756",
  },
  {
    symbol: "ETH",
    name: "Ethereum",
    poolAddress: "HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF", // Solana WETH / SOL
    logoUrl: "https://coin-images.coingecko.com/coins/images/279/large/ethereum.png?1696501628",
  },
  {
    symbol: "BTC",
    name: "Bitcoin",
    poolAddress: "HxA6SKW5qA4o12fjVgTpXdq2YnZ5Zv1s7SB4FFomsyLM", // Solana cbBTC / USDC
    logoUrl: "https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png?1696501400",
  },
];

export function isMajorCryptoSymbol(symbol: string): boolean {
  if (typeof symbol !== "string") return false;
  return MAJOR_CRYPTO_SYMBOLS.has(symbol.trim().toUpperCase());
}

const MIN_POOL_VOLUME_24H_USD = 10_000;
const MIN_POOL_RESERVE_USD = 10_000;

const CLEAN_SYMBOL_RE = /^[A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9]$/;

const SUBSTRING_BLOCKED_TERMS = [
  "penis",
  "pnis",
  "dick",
  "fuck",
  "shit",
  "bitch",
  "tits",
  "titty",
  "titties",
  "boob",
  "porn",
  "nazi",
  "hitler",
  "slut",
  "whore",
  "retard",
  "faggot",
  "fagot",
  "nigg",
  "cunt",
  "pussy",
  "fart",
  "poop",
  "dildo",
  "jizz",
  "vagina",
  "orgasm",
  "hentai",
  "blowjob",
  "handjob",
  "bukkake",
  "scrotum",
  "boner",
  "horny",
  "nsfw",
  "asshole",
  "butthole",
  "buttplug",
  "dickbutt",
  "dumbass",
  "jackass",
  "fatass",
  "bigass",
  "badass",
  "cummies",
  "cumshot",
  "cumrocket",
  "cocksuck",
  "rapist",
  "pedophile",
  "asscoin",
  "buttcoin",
  "cumcoin",
  "cockcoin",
  "sexcoin",
  "analcoin",
  "fukcoin",
  "rapecoin",
] as const;

const EXACT_BLOCKED_TERMS = new Set<string>([
  ...SUBSTRING_BLOCKED_TERMS,
  "ass",
  "asses",
  "cock",
  "cocks",
  "bigcock",
  "cum",
  "cums",
  "cumming",
  "fuk",
  "fuks",
  "fukd",
  "fuked",
  "fuking",
  "fuker",
  "fck",
  "fcks",
  "fcked",
  "fcking",
  "fcker",
  "sex",
  "sexy",
  "sexx",
  "sexxx",
  "sexual",
  "rape",
  "rapes",
  "raped",
  "raping",
  "anal",
  "butt",
  "butts",
  "tit",
  "fag",
  "fags",
  "milf",
  "milfs",
  "clit",
  "clits",
  "pedo",
  "pedos",
  "chode",
  "kys",
  "piss",
  "turd",
  "turds",
  "smut",
  "thot",
  "thots",
]);

function mapLeetspeak(raw: string, oneAs: "i" | "l", mapSymbols: boolean): string {
  let out = "";
  for (const ch of raw.toLowerCase()) {
    switch (ch) {
      case "0":
        out += "o";
        break;
      case "1":
        out += oneAs;
        break;
      case "3":
        out += "e";
        break;
      case "4":
        out += "a";
        break;
      case "5":
        out += "s";
        break;
      case "7":
        out += "t";
        break;
      case "8":
        out += "b";
        break;
      case "@":
        if (mapSymbols) out += "a";
        break;
      case "$":
        if (mapSymbols) out += "s";
        break;
      case "!":
        if (mapSymbols) out += "i";
        break;
      case "=":
        if (mapSymbols) out += "e";
        break;
      default:
        if (ch >= "a" && ch <= "z") {
          out += ch;
        }
        break;
    }
  }
  return out;
}

function tokenHasBlockedTerm(token: string): boolean {
  const candidates = new Set<string>();
  const addVariants = (src: string) => {
    for (const base of [
      mapLeetspeak(src, "i", true),
      mapLeetspeak(src, "l", true),
      mapLeetspeak(src, "i", false),
    ]) {
      if (!base) continue;
      candidates.add(base);
      const collapsed2 = base.replace(/(.)\1{2,}/g, "$1$1");
      const collapsed1 = base.replace(/(.)\1{2,}/g, "$1");
      candidates.add(collapsed2);
      candidates.add(collapsed1);
    }
  };

  addVariants(token);
  const withoutTrailingDigits = token.replace(/\d+$/, "");
  if (withoutTrailingDigits && withoutTrailingDigits !== token) {
    addVariants(withoutTrailingDigits);
  }

  for (const variant of candidates) {
    if (EXACT_BLOCKED_TERMS.has(variant)) return true;
    for (const term of SUBSTRING_BLOCKED_TERMS) {
      if (variant.includes(term)) return true;
    }
  }
  return false;
}

function textHasBlockedTerm(text: string): boolean {
  const words = text
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return false;

  // Catch spaced-out single-character obfuscation like "P E N I S" without merging normal words like "Bit Chain"
  let singleCharRun = "";
  for (const word of words) {
    if (word.length === 1) {
      singleCharRun += word;
    } else {
      if (singleCharRun.length >= 3 && tokenHasBlockedTerm(singleCharRun)) return true;
      singleCharRun = "";
    }

    if (tokenHasBlockedTerm(word)) return true;
    const parts = word.split(/[.\-_/]+/).filter(Boolean);
    if (parts.length > 1) {
      for (const part of parts) {
        if (tokenHasBlockedTerm(part)) return true;
      }
    }
  }
  if (singleCharRun.length >= 3 && tokenHasBlockedTerm(singleCharRun)) return true;

  return false;
}

export function isCleanTokenSymbol(symbol: string, name?: string): boolean {
  if (typeof symbol !== "string") return false;
  if (symbol.length < 2 || symbol.length > 10) return false;
  if (!CLEAN_SYMBOL_RE.test(symbol)) return false;
  if (/[.-]{2,}/.test(symbol)) return false;
  if (!/[A-Za-z]/.test(symbol)) return false;

  if (textHasBlockedTerm(symbol)) return false;
  if (typeof name === "string" && name.trim().length > 0 && textHasBlockedTerm(name)) {
    return false;
  }

  return true;
}

function formatDexVenue(rawDexId?: string): string {
  const id = (rawDexId || "raydium").toLowerCase();
  if (id.includes("raydium")) return "Raydium";
  if (id.includes("pumpswap") || id.includes("pump")) return "PumpSwap";
  if (id.includes("meteora")) return "Meteora";
  if (id.includes("orca")) return "Orca";
  if (id.includes("jupiter")) return "Jupiter";
  if (id.includes("lifinity")) return "Lifinity";
  return id.charAt(0).toUpperCase() + id.slice(1);
}

function toFiniteFloat(raw?: string): number {
  const n = raw ? Number.parseFloat(raw) : Number.NaN;
  return Number.isFinite(n) ? n : 0;
}

function getCoinGeckoConfig(): {
  baseUrl: string;
  headers: Record<string, string>;
  mode: "pro" | "public";
} {
  const apiKey = process.env.COINGECKO_API_KEY?.trim();
  if (apiKey) {
    if (apiKey.startsWith("CG-")) {
      return {
        baseUrl: "https://api.coingecko.com/api/v3/onchain",
        headers: { "x-cg-demo-api-key": apiKey },
        mode: "pro",
      };
    }
    return {
      baseUrl: "https://pro-api.coingecko.com/api/v3/onchain",
      headers: { "x-cg-pro-api-key": apiKey },
      mode: "pro",
    };
  }

  return {
    baseUrl: "https://api.geckoterminal.com/api/v2",
    headers: {},
    mode: "public",
  };
}

function computeOhlcvMetrics(ohlcvList?: [number, number, number, number, number, number][]): {
  series: number[];
  timestamps: number[];
  annualizedVolPct: number;
  std5m: number;
  latestReturnPct: number;
} | null {
  if (!Array.isArray(ohlcvList) || ohlcvList.length < 3) return null;

  // GeckoTerminal returns newest-first; sort ascending by timestamp
  const chronological = [...ohlcvList]
    .filter(
      (c) =>
        Array.isArray(c) &&
        c.length >= 5 &&
        Number.isFinite(c[0]) &&
        Number.isFinite(c[4]) &&
        c[4] > 0
    )
    .sort((a, b) => a[0] - b[0]);

  if (chronological.length < 3) return null;

  const baseClose = chronological[0][4];
  const series = chronological.map((c) => roundTo(((c[4] - baseClose) / baseClose) * 100, 2));
  const timestamps = chronological.map((c) => c[0]);

  const logReturns: number[] = [];
  for (let i = 1; i < chronological.length; i += 1) {
    const prev = chronological[i - 1][4];
    const curr = chronological[i][4];
    if (prev > 0 && curr > 0) {
      logReturns.push(Math.log(curr / prev));
    }
  }

  let std5m = 0.012;
  let annualizedVolPct = 68;
  if (logReturns.length >= 2) {
    const mean = logReturns.reduce((acc, v) => acc + v, 0) / logReturns.length;
    const variance =
      logReturns.reduce((acc, v) => acc + (v - mean) ** 2, 0) / Math.max(1, logReturns.length - 1);
    std5m = Math.max(0.005, Math.sqrt(variance));
    // 5-minute intervals per year: 365 * 24 * 12 = 105,120
    annualizedVolPct = clamp(Math.round(std5m * Math.sqrt(105120) * 100), 25, 220);
  }

  return {
    series,
    timestamps,
    annualizedVolPct,
    std5m,
    latestReturnPct: series[series.length - 1] ?? 0,
  };
}

function synthesizeReturnSeriesFromChanges(token: ParsedSolanaTokenPool): number[] {
  // Reconstruct a clean 9-point 1-hour return curve from real GeckoTerminal m5/m15/m30/h1 changes
  const total1h = token.change1h;
  const r30 = total1h - token.change30m;
  const r45 = total1h - token.change15m;
  const r55 = total1h - token.change5m;
  const points = [
    0,
    r30 * 0.28,
    r30 * 0.62,
    r30,
    (r30 + r45) * 0.5,
    r45,
    (r45 + r55) * 0.5,
    r55,
    total1h,
  ];
  return points.map((v) => roundTo(v, 2));
}

function buildTokenSprintMarket(
  tokenA: ParsedSolanaTokenPool,
  tokenB: ParsedSolanaTokenPool,
  ohlcvA: ReturnType<typeof computeOhlcvMetrics>,
  ohlcvB: ReturnType<typeof computeOhlcvMetrics>,
  pairIndex: number
): KindredMarket {
  const seriesA = ohlcvA?.series ?? synthesizeReturnSeriesFromChanges(tokenA);
  const seriesB = ohlcvB?.series ?? synthesizeReturnSeriesFromChanges(tokenB);

  const isFiveMin = pairIndex === 0;
  const durationMins = isFiveMin ? 5 : 15;
  const totalDurationSec = durationMins * 60;
  const windowLabel = isFiveMin ? "5m" : "15m";

  const changeA = isFiveMin
    ? roundTo(tokenA.change5m || (ohlcvA ? ohlcvA.latestReturnPct : tokenA.change1h), 2)
    : roundTo(tokenA.change15m || (ohlcvA ? ohlcvA.latestReturnPct : tokenA.change1h), 2);
  const changeB = isFiveMin
    ? roundTo(tokenB.change5m || (ohlcvB ? ohlcvB.latestReturnPct : tokenB.change1h), 2)
    : roundTo(tokenB.change15m || (ohlcvB ? ohlcvB.latestReturnPct : tokenB.change1h), 2);

  // Realized volatility from real OHLCV log returns (or real 1h/24h dispersion fallback)
  const fallbackVol = clamp(
    Math.round(Math.max(Math.abs(tokenA.change1h), Math.abs(tokenB.change1h)) * 4.5 + 38),
    35,
    145
  );
  const realizedVolPct =
    ohlcvA && ohlcvB
      ? Math.round(Math.sqrt(0.5 * (ohlcvA.annualizedVolPct ** 2 + ohlcvB.annualizedVolPct ** 2)))
      : ohlcvA?.annualizedVolPct ?? ohlcvB?.annualizedVolPct ?? fallbackVol;

  const { recommendedFeeBps, recommendedL0 } = calibrateFromVolatility(realizedVolPct, durationMins);

  // Remaining time in the active 5m / 15m rolling pm-AMM micro-sprint window
  const nowSec = Math.floor(Date.now() / 1000);
  const remainingSec = Math.max(
    isFiveMin ? 45 : 90,
    totalDurationSec - (nowSec % totalDurationSec)
  );
  // Spread volatility Var(R_A - R_B) = Var(R_A) + Var(R_B) over remaining 5m intervals
  const remainingSteps5m = Math.max(1, remainingSec / 300);
  const std5mA = ohlcvA?.std5m ?? Math.max(0.012, Math.abs(tokenA.change1h) / 100 / Math.sqrt(12));
  const std5mB = ohlcvB?.std5m ?? Math.max(0.012, Math.abs(tokenB.change1h) / 100 / Math.sqrt(12));
  const sigmaT = Math.max(0.02, Math.sqrt(std5mA ** 2 + std5mB ** 2) * Math.sqrt(remainingSteps5m));
  const spreadReturn = (changeA - changeB) / 100;
  const fairYesProb = roundTo(clamp(normalCdf(spreadReturn / sigmaT), 0.14, 0.86), 3);

  // Build Black-Scholes probability history from aligned return series
  const minLen = Math.min(seriesA.length, seriesB.length);
  const history: OddsPoint[] = [];
  for (let i = 0; i < minLen; i += 1) {
    const frac = minLen > 1 ? i / (minLen - 1) : 1;
    const isLast = i === minLen - 1;
    const sp = ((seriesA[seriesA.length - minLen + i] ?? 0) - (seriesB[seriesB.length - minLen + i] ?? 0)) / 100;
    const pAtStep = isLast ? fairYesProb : roundTo(clamp(normalCdf(sp / sigmaT), 0.12, 0.88), 3);
    const minsAgo = Math.round((1 - frac) * durationMins);
    history.push({
      t: isLast ? "Now" : `-${minsAgo}m`,
      yesProb: pAtStep,
    });
  }

  const combinedVol24h = Math.max(0, Math.round(tokenA.volume24hUsd + tokenB.volume24hUsd));
  const initialL = Math.max(220000, Math.min(680000, recommendedL0 * 28));
  const dexVenues = Array.from(new Set([tokenA.dexName, tokenB.dexName])).join(" & ");
  const cleanSymA = tokenA.symbol.toUpperCase();
  const cleanSymB = tokenB.symbol.toUpperCase();
  const slugA = cleanSymA.toLowerCase().replace(/[^a-z0-9]/g, "") || "tokena";
  const slugB = cleanSymB.toLowerCase().replace(/[^a-z0-9]/g, "") || "tokenb";
  const slug = `${slugA}-vs-${slugB}-${windowLabel}`;

  const feed: TokenBattleFeed = {
    kind: "tokens",
    dexVenue: `${dexVenues} · Solana Mainnet`,
    assetA: {
      symbol: cleanSymA,
      name: tokenA.name,
      priceUsd: tokenA.priceUsd,
      changePct: changeA,
      series: seriesA,
      volume24hUsd: Math.max(0, Math.round(tokenA.volume24hUsd)),
      ...(tokenA.logoUrl ? { logoUrl: tokenA.logoUrl } : {}),
    },
    assetB: {
      symbol: cleanSymB,
      name: tokenB.name,
      priceUsd: tokenB.priceUsd,
      changePct: changeB,
      series: seriesB,
      volume24hUsd: Math.max(0, Math.round(tokenB.volume24hUsd)),
      ...(tokenB.logoUrl ? { logoUrl: tokenB.logoUrl } : {}),
    },
    realizedVolPct,
    fairYesProb,
    calibratedFeeBps: recommendedFeeBps,
  };

  return {
    id: `cg-solana-${pairIndex + 1}-${cleanSymA.toLowerCase()}-${cleanSymB.toLowerCase()}`,
    slug,
    category: "tokens",
    categoryLabel: `${windowLabel} micro-sprint`,
    status: "live",
    question: `Will ${cleanSymA} outperform ${cleanSymB} in the ${windowLabel} micro-sprint?`,
    lambLabel: `${cleanSymA} leads ${windowLabel}`,
    wolfLabel: `${cleanSymB} leads ${windowLabel}`,
    yesProb: fairYesProb,
    change24hPct: roundTo((fairYesProb - 0.5) * 100, 1),
    initialL,
    totalDurationSec,
    remainingSec,
    feeBps: recommendedFeeBps,
    volumeUsdc: combinedVol24h,
    tradersCount: 0,
    viewersCount: 0,
    history:
      history.length >= 2
        ? history
        : buildSmoothHistory(slug, fairYesProb, [`-${durationMins}m`, "Mid", "Now"]),
    recentFills: [],
    liveFeed: feed,
    resolutionRule: `Same-feed settlement via CoinGecko Onchain Solana ${windowLabel} close return spread (${cleanSymA} vs ${cleanSymB}) at T = 0.`,
    programPda: makeProgramPda(`cg:${tokenA.poolAddress}:${tokenB.poolAddress}`),
    league: "Solana DEX",
    dataSource: "coingecko",
    trending: true,
  };
}

export async function fetchCoinGeckoTokenSprints(): Promise<{
  ok: boolean;
  mode: "pro" | "public" | "fallback";
  markets: KindredMarket[];
}> {
  let cfg = getCoinGeckoConfig();
  let raw: GeckoTrendingPoolsResponse | null = null;
  const multiAddrs = CANONICAL_MAJOR_SOLANA_POOLS.map((p) => p.poolAddress).join(",");

  try {
    raw = await fetchJsonWithTimeout<GeckoTrendingPoolsResponse>(
      `${cfg.baseUrl}/networks/solana/pools/multi/${multiAddrs}?include=base_token`,
      { headers: cfg.headers, next: { revalidate: 20 } }
    );
  } catch {
    if (cfg.mode === "pro") {
      // Fallback cleanly to zero-key public GeckoTerminal API if Pro/Demo key fails
      cfg = {
        baseUrl: "https://api.geckoterminal.com/api/v2",
        headers: {},
        mode: "public",
      };
      try {
        raw = await fetchJsonWithTimeout<GeckoTrendingPoolsResponse>(
          `${cfg.baseUrl}/networks/solana/pools/multi/${multiAddrs}?include=base_token`,
          { next: { revalidate: 20 } }
        );
      } catch {
        return { ok: false, mode: "fallback", markets: [] };
      }
    } else {
      return { ok: false, mode: "fallback", markets: [] };
    }
  }

  const poolByAddr = new Map<string, GeckoPoolItem>();
  for (const pool of raw?.data ?? []) {
    const addr = pool.attributes?.address;
    if (addr) poolByAddr.set(addr, pool);
  }

  const parsedBySymbol = new Map<string, ParsedSolanaTokenPool>();
  for (const spec of CANONICAL_MAJOR_SOLANA_POOLS) {
    const pool = poolByAddr.get(spec.poolAddress);
    const attrs = pool?.attributes;
    if (!pool || !attrs) continue;

    const priceUsd = toFiniteFloat(attrs.base_token_price_usd);
    if (priceUsd <= 0) continue;

    const volume24hUsd = toFiniteFloat(attrs.volume_usd?.h24);
    const reserveUsd = toFiniteFloat(attrs.reserve_in_usd);
    if (volume24hUsd < MIN_POOL_VOLUME_24H_USD || reserveUsd < MIN_POOL_RESERVE_USD) {
      continue;
    }

    parsedBySymbol.set(spec.symbol, {
      symbol: spec.symbol,
      name: spec.name,
      logoUrl: spec.logoUrl,
      poolAddress: spec.poolAddress,
      dexName: formatDexVenue(pool.relationships?.dex?.data?.id),
      priceUsd,
      change5m: toFiniteFloat(attrs.price_change_percentage?.m5),
      change15m: toFiniteFloat(attrs.price_change_percentage?.m15),
      change30m: toFiniteFloat(attrs.price_change_percentage?.m30),
      change1h: toFiniteFloat(attrs.price_change_percentage?.h1),
      change24h: toFiniteFloat(attrs.price_change_percentage?.h24),
      volume24hUsd,
      reserveUsd,
    });
  }

  const solPool = parsedBySymbol.get("SOL");
  const ethPool = parsedBySymbol.get("ETH");
  const btcPool = parsedBySymbol.get("BTC");

  if (!solPool || (!ethPool && !btcPool)) {
    return { ok: false, mode: "fallback", markets: [] };
  }

  // Fetch real 5-minute OHLCV candles for the available canonical major pools
  const activeSpecs = [solPool, ethPool, btcPool].filter(
    (p): p is ParsedSolanaTokenPool => Boolean(p)
  );
  const ohlcvSettled = await Promise.allSettled(
    activeSpecs.map((tok) =>
      fetchJsonWithTimeout<GeckoOhlcvResponse>(
        `${cfg.baseUrl}/networks/solana/pools/${encodeURIComponent(
          tok.poolAddress
        )}/ohlcv/minute?aggregate=5&limit=10`,
        { headers: cfg.headers, next: { revalidate: 30 } }
      )
    )
  );
  const ohlcvBySymbol = new Map<string, ReturnType<typeof computeOhlcvMetrics>>();
  activeSpecs.forEach((tok, idx) => {
    const res = ohlcvSettled[idx];
    ohlcvBySymbol.set(
      tok.symbol,
      res?.status === "fulfilled"
        ? computeOhlcvMetrics(res.value.data?.attributes?.ohlcv_list)
        : null
    );
  });

  const markets: KindredMarket[] = [];
  if (solPool && ethPool) {
    markets.push(
      buildTokenSprintMarket(
        solPool,
        ethPool,
        ohlcvBySymbol.get("SOL") ?? null,
        ohlcvBySymbol.get("ETH") ?? null,
        0
      )
    );
  }
  if (btcPool && solPool) {
    markets.push(
      buildTokenSprintMarket(
        btcPool,
        solPool,
        ohlcvBySymbol.get("BTC") ?? null,
        ohlcvBySymbol.get("SOL") ?? null,
        1
      )
    );
  }

  return { ok: markets.length > 0, mode: cfg.mode, markets };
}

/* -------------------------------------------------------------------------- */
/* 4. Esports (PandaScore if keyed, else curated) & WSOP Paradise 2026        */
/* -------------------------------------------------------------------------- */

interface PandaScoreMatch {
  id: number;
  name?: string;
  slug?: string;
  status?: "running" | "not_started" | "finished";
  begin_at?: string;
  number_of_games?: number;
  videogame?: { slug?: string; name?: string };
  league?: { name?: string };
  tournament?: { name?: string };
  opponents?: { opponent?: { id?: number; name?: string; acronym?: string; image_url?: string } }[];
  results?: { team_id?: number; score?: number }[];
  streams_list?: { embed_url?: string | null; raw_url?: string | null; main?: boolean }[];
}

function mapPandaScoreLeague(slug?: string): MarketLeague {
  const s = (slug || "").toLowerCase();
  if (s.includes("cs") || s.includes("counter-strike")) return "CS2";
  return "LoL";
}

function buildCuratedCs2Market(): KindredMarket {
  return {
    id: "esports-navi-faze-cs2",
    slug: "navi-wins-map-1-vs-faze",
    category: "esports",
    categoryLabel: "CS2 live",
    status: "live",
    question: "Will NAVI beat FaZe Clan on Map 1 (Mirage)?",
    lambLabel: "NAVI takes Mirage",
    wolfLabel: "FaZe takes Mirage",
    yesProb: 0.594,
    change24hPct: 9.4,
    initialL: 460000,
    totalDurationSec: 3300,
    remainingSec: 1180,
    feeBps: 35,
    volumeUsdc: 1840000,
    tradersCount: 2310,
    viewersCount: 14600,
    history: [
      { t: "R1", yesProb: 0.5 },
      { t: "R4", yesProb: 0.56 },
      { t: "R8", yesProb: 0.48 },
      { t: "Half", yesProb: 0.54, event: "6-6 CT split" },
      { t: "R16", yesProb: 0.62, event: "Pistol clutch" },
      { t: "Now", yesProb: 0.594 },
    ],
    recentFills: [
      { id: "cs1", side: "YES", wallet: "6pQm...4vKx", usdc: 22400, priceCents: 59.4, timeAgo: "9s" },
      { id: "cs2", side: "NO", wallet: "3rTn...9dWa", usdc: 15100, priceCents: 40.8, timeAgo: "31s" },
    ],
    liveFeed: {
      kind: "esports",
      tournament: "ESL Pro League · Bo3 Map 1",
      gameClock: "Round 18 · 01:12",
      teamA: { name: "NAVI", kills: 10, goldK: 24.4 },
      teamB: { name: "FaZe Clan", kills: 7, goldK: 18.8 },
      objectiveNote: "NAVI leads 10–7 on T-side · Full buy vs Eco",
      events: [
        { clock: "R17", text: "NAVI executes A-site split cleanly to break FaZe economy", deltaSide: "YES" },
        { clock: "R15", text: "FaZe holds B apartments with double AWP setup", deltaSide: "NO" },
        { clock: "R13", text: "NAVI converts 2nd-half pistol round with 3 players alive", deltaSide: "YES" },
      ],
      streamLabel: "ESL CS2 Official Twitch",
    },
    resolutionRule: "Resolves YES upon official NAVI victory on Map 1 (including OT).",
    programPda: "7mRx...5nLp",
    league: "CS2",
    streamUrl: "https://www.twitch.tv/eslcs",
    dataSource: "curated",
    trending: true,
  };
}

function buildCuratedWsopAndEsports(): { wsop: KindredMarket; esports: KindredMarket[] } {
  const wsop: KindredMarket = {
    id: "wsop-paradise-broadcast",
    slug: "wsop-paradise-2026-main-event",
    category: "poker",
    categoryLabel: "WSOP Paradise",
    status: "live",
    question: "WSOP Paradise 2026: Will the chip leader survive the next blind level?",
    lambLabel: "Survives level",
    wolfLabel: "Eliminated",
    yesProb: 0.5,
    change24hPct: 0,
    initialL: 100000,
    totalDurationSec: 3600,
    remainingSec: 1800,
    feeBps: 200,
    volumeUsdc: 0,
    tradersCount: 0,
    viewersCount: 0,
    history: [
      { t: "Open", yesProb: 0.5 },
      { t: "Now", yesProb: 0.5 },
    ],
    recentFills: [],
    liveFeed: {
      kind: "poker",
      eventSeries: "WSOP Paradise 2026 · Dec 2–17 · Baha Mar",
      blinds: "Official live broadcast",
      playersRemaining: 0,
      potChips: "Live table",
      featuredPlayer: "WSOP Main Event",
      chipStack: "Official stream",
      chipRank: "Baha Mar",
      tableUpdates: [
        {
          hand: "Live",
          text: "Official free-to-embed WSOP Kick & YouTube broadcast active. Deploy an on-chain $PREDICT pool via ?curator=1 to trade with live USDC.",
          deltaSide: "YES",
        },
      ],
      streamLabel: "WSOP Official Broadcast",
    },
    resolutionRule:
      "Broadcast preview arena (paper mode). Launch a live Solana $PREDICT pm-AMM pool via ?curator=1 to settle against official WSOP standings.",
    programPda: makeProgramPda("wsop:paradise:2026"),
    league: "WSOP",
    streamUrl: "https://www.youtube.com/watch?v=2XZsDc7i1Yw",
    dataSource: "curated",
    trending: true,
  };

  const lolBase =
    INITIAL_MARKETS.find((m) => m.id === "esports-t1-geng") ?? INITIAL_MARKETS[0];
  const lol: KindredMarket = {
    ...lolBase,
    league: "LoL",
    streamUrl: "https://www.twitch.tv/lck",
    dataSource: "curated",
    trending: true,
  };

  return { wsop, esports: [lol, buildCuratedCs2Market()] };
}

interface GammaEsportsMarket {
  id?: string;
  slug?: string;
  question?: string;
  outcomes?: string;
  outcomePrices?: string;
  volume24hr?: number | string;
  volume?: number | string;
  closed?: boolean;
  endDate?: string;
}

interface GammaEsportsEvent {
  id?: string;
  slug?: string;
  title?: string;
  endDate?: string;
  volume24hr?: number | string;
  markets?: GammaEsportsMarket[];
}

function inferEsportsLeague(text: string): MarketLeague {
  const lower = text.toLowerCase();
  if (
    lower.includes("counter-strike") ||
    lower.includes("cs2") ||
    lower.includes("cs:") ||
    lower.includes("pgl major") ||
    lower.includes("esl")
  ) {
    return "CS2";
  }
  if (lower.includes("dota")) return "Dota 2";
  if (lower.includes("valorant") || lower.includes("vct")) return "Valorant";
  return "LoL";
}

function parseJsonStringArray(raw?: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((x) => String(x)) : [];
  } catch {
    return [];
  }
}

async function fetchPolymarketEsportsMarkets(): Promise<KindredMarket[]> {
  try {
    const events = await fetchJsonWithTimeout<GammaEsportsEvent[]>(
      "https://gamma-api.polymarket.com/events?tag_slug=esports&active=true&closed=false&limit=14&order=volume24hr&ascending=false",
      {
        headers: { Accept: "application/json", "User-Agent": "Kindred/1.0" },
        next: { revalidate: 30 },
      }
    );
    if (!Array.isArray(events)) return [];

    const mapped: KindredMarket[] = [];
    const nowMs = Date.now();

    for (const ev of events) {
      if (mapped.length >= 6) break;
      const evTitle = (ev.title ?? "").trim();
      const evSlug = (ev.slug ?? "").trim();
      if (!evTitle || !Array.isArray(ev.markets)) continue;

      let chosen: GammaEsportsMarket | null = null;
      let chosenOutcomes: string[] = [];
      let chosenPrices: number[] = [];

      for (const m of ev.markets) {
        if (m.closed) continue;
        const q = (m.question ?? "").trim();
        const lower = q.toLowerCase();
        if (
          !q ||
          lower.includes("map ") ||
          lower.includes("game ") ||
          lower.includes("handicap") ||
          lower.includes("total") ||
          lower.includes("o/u") ||
          lower.includes("both teams") ||
          lower.includes("odd/even") ||
          lower.includes("first blood")
        ) {
          continue;
        }
        const outcomes = parseJsonStringArray(m.outcomes);
        const prices = parseJsonStringArray(m.outcomePrices).map((x) =>
          Number.parseFloat(x)
        );
        if (
          outcomes.length === 2 &&
          prices.length === 2 &&
          Number.isFinite(prices[0]) &&
          Number.isFinite(prices[1]) &&
          prices[0] >= 0.03 &&
          prices[0] <= 0.97
        ) {
          chosen = m;
          chosenOutcomes = outcomes;
          chosenPrices = prices;
          break;
        }
      }

      if (!chosen) continue;

      const league = inferEsportsLeague(`${evTitle} ${chosen.question ?? ""}`);
      const yesProb = roundTo(clamp(chosenPrices[0], 0.03, 0.97), 3);
      const isGenericYesNo =
        chosenOutcomes[0].toLowerCase() === "yes" &&
        chosenOutcomes[1].toLowerCase() === "no";
      const teamA = isGenericYesNo ? league : chosenOutcomes[0];
      const teamB = isGenericYesNo ? "Field" : chosenOutcomes[1];

      const rawQuestion = (chosen.question ?? evTitle).trim();
      const cleanQuestion = isGenericYesNo
        ? rawQuestion
        : `Will ${teamA} defeat ${teamB}? (${league})`;

      const endIso = chosen.endDate ?? ev.endDate;
      const endMs = endIso ? Date.parse(endIso) : Number.NaN;
      const remainingSec = Number.isFinite(endMs)
        ? Math.max(600, Math.round((endMs - nowMs) / 1000))
        : 7200;
      const isLiveWindow = !isGenericYesNo && remainingSec <= 86_400 * 2;
      const polyVol24 = Number(chosen.volume24hr ?? ev.volume24hr ?? 0);
      const polyUrl = evSlug
        ? `https://polymarket.com/event/${encodeURIComponent(evSlug)}`
        : undefined;
      const id = `poly-esports-${chosen.id ?? ev.id ?? mapped.length}`;
      const hash = deterministicHash(id);

      const feed: EsportsLiveFeed = {
        kind: "esports",
        tournament: evTitle,
        gameClock: isLiveWindow ? "Live match · Polymarket ref" : "Tournament outright",
        teamA: { name: teamA, kills: 0, goldK: 0 },
        teamB: { name: teamB, kills: 0, goldK: 0 },
        objectiveNote: `${teamA} ${Math.round(yesProb * 100)}¢ vs ${teamB} ${Math.round((1 - yesProb) * 100)}¢ · Live Polymarket reference`,
        events: [
          {
            clock: isLiveWindow ? "Live" : "Open",
            text: evTitle,
            deltaSide: yesProb >= 0.5 ? "YES" : "NO",
          },
        ],
        streamLabel: `${league} Esports Reference`,
      };

      mapped.push({
        id,
        slug: chosen.slug || evSlug || id,
        category: "esports",
        categoryLabel: isLiveWindow ? `${league} live` : `${league} outright`,
        status: isLiveWindow ? "live" : "vault",
        question: cleanQuestion,
        lambLabel: isGenericYesNo ? "Yes" : `${teamA} wins`,
        wolfLabel: isGenericYesNo ? "No" : `${teamB} wins`,
        yesProb,
        change24hPct: roundTo((yesProb - 0.5) * 100, 1),
        initialL: 320_000 + (hash % 180_000),
        totalDurationSec: Math.max(3600, remainingSec),
        remainingSec,
        feeBps: 50,
        volumeUsdc: 0,
        tradersCount: 0,
        viewersCount: 0,
        history: buildSmoothHistory(`poly-es:${id}`, yesProb, [
          "-30m",
          "-20m",
          "-10m",
          "Now",
        ]),
        recentFills: [],
        liveFeed: feed,
        resolutionRule: `Reference odds synced from Polymarket Gamma (${evTitle}).`,
        programPda: makeProgramPda(id),
        league,
        dataSource: "polymarket",
        trending: isLiveWindow,
        startsAtIso: endIso,
        externalRef: {
          venue: "Polymarket",
          yesProb,
          ...(Number.isFinite(polyVol24) && polyVol24 > 0
            ? { volumeUsd: Math.round(polyVol24) }
            : {}),
          ...(polyUrl ? { url: polyUrl } : {}),
        },
      });
    }

    return mapped;
  } catch {
    return [];
  }
}

async function fetchEsportsAndWsop(): Promise<{
  ok: boolean;
  wsop: KindredMarket;
  esports: KindredMarket[];
}> {
  const curated = buildCuratedWsopAndEsports();
  const apiKey = process.env.PANDASCORE_API_KEY?.trim();

  if (!apiKey) {
    const polyEsports = await fetchPolymarketEsportsMarkets();
    return {
      ok: polyEsports.length > 0,
      wsop: curated.wsop,
      esports: polyEsports,
    };
  }

  const headers = { Authorization: `Bearer ${apiKey}` };
  const [runningRes, upcomingRes] = await Promise.allSettled([
    fetchJsonWithTimeout<PandaScoreMatch[]>(
      "https://api.pandascore.co/matches/running?per_page=4",
      { headers, next: { revalidate: 20 } }
    ),
    fetchJsonWithTimeout<PandaScoreMatch[]>(
      "https://api.pandascore.co/matches/upcoming?per_page=3",
      { headers, next: { revalidate: 30 } }
    ),
  ]);

  const rawMatches: PandaScoreMatch[] = [];
  if (runningRes.status === "fulfilled" && Array.isArray(runningRes.value)) {
    rawMatches.push(...runningRes.value);
  }
  if (upcomingRes.status === "fulfilled" && Array.isArray(upcomingRes.value)) {
    rawMatches.push(...upcomingRes.value);
  }

  const mapped: KindredMarket[] = [];
  for (const m of rawMatches) {
    if (mapped.length >= 3) break;
    const oppA = m.opponents?.[0]?.opponent;
    const oppB = m.opponents?.[1]?.opponent;
    if (!oppA?.name || !oppB?.name) continue;

    const scoreA = m.results?.find((r) => r.team_id === oppA.id)?.score ?? 0;
    const scoreB = m.results?.find((r) => r.team_id === oppB.id)?.score ?? 0;
    const diff = scoreA - scoreB;
    const isRunning = m.status === "running";
    const yesProb = roundTo(clamp(1 / (1 + Math.exp(-0.85 * diff)), 0.14, 0.86), 3);
    const league = mapPandaScoreLeague(m.videogame?.slug);
    const mainStream =
      m.streams_list?.find((s) => s.main && (s.raw_url || s.embed_url)) ?? m.streams_list?.[0];
    const streamUrl = mainStream?.raw_url || mainStream?.embed_url || undefined;
    const hash = deterministicHash(`ps:${m.id}`);
    const volumeUsdc = 0;
    const initialL = 380000 + (hash % 180000);

    const feed: EsportsLiveFeed = {
      kind: "esports",
      tournament: `${m.league?.name || league}${m.tournament?.name ? ` · ${m.tournament.name}` : ""}`,
      gameClock: isRunning ? `Bo${m.number_of_games || 3} · Live` : "Upcoming",
      teamA: {
        name: oppA.acronym || oppA.name,
        kills: scoreA,
        goldK: 0,
        ...(sanitizeLogoUrl(oppA.image_url) ? { logoUrl: sanitizeLogoUrl(oppA.image_url) } : {}),
      },
      teamB: {
        name: oppB.acronym || oppB.name,
        kills: scoreB,
        goldK: 0,
        ...(sanitizeLogoUrl(oppB.image_url) ? { logoUrl: sanitizeLogoUrl(oppB.image_url) } : {}),
      },
      objectiveNote: `${oppA.name} ${scoreA}–${scoreB} ${oppB.name} · PandaScore live feed`,
      events: [
        {
          clock: isRunning ? "Live" : "Pre",
          text: `${m.name || `${oppA.name} vs ${oppB.name}`} (${m.videogame?.name || league})`,
          deltaSide: diff >= 0 ? "YES" : "NO",
        },
      ],
      streamLabel: "Official Esports Broadcast",
    };

    mapped.push({
      id: `ps-${m.id}`,
      slug: m.slug || `esports-${m.id}`,
      category: "esports",
      categoryLabel: isRunning ? `${league} live` : `${league} vault`,
      status: isRunning ? "live" : "vault",
      question: `Will ${oppA.name} defeat ${oppB.name}?`,
      lambLabel: `${oppA.acronym || oppA.name} wins`,
      wolfLabel: `${oppB.acronym || oppB.name} wins`,
      yesProb,
      change24hPct: roundTo((yesProb - 0.5) * 100, 1),
      initialL,
      totalDurationSec: 3600,
      remainingSec: isRunning ? 1400 : 3600,
      feeBps: 35,
      volumeUsdc,
      tradersCount: 0,
      viewersCount: 0,
      history: buildSmoothHistory(`ps-h:${m.id}`, yesProb, ["-30m", "-20m", "-10m", "Now"]),
      recentFills: [],
      liveFeed: feed,
      resolutionRule: `Resolves YES upon official PandaScore match #${m.id} victory for ${oppA.name}.`,
      programPda: makeProgramPda(`ps:${m.id}`),
      league,
      streamUrl,
      dataSource: "pandascore",
      trending: true,
      startsAtIso: m.begin_at,
    });
  }

  if (mapped.length === 0) {
    const polyEsports = await fetchPolymarketEsportsMarkets();
    return {
      ok: polyEsports.length > 0,
      wsop: curated.wsop,
      esports: polyEsports,
    };
  }

  return { ok: true, wsop: curated.wsop, esports: mapped };
}

/* -------------------------------------------------------------------------- */
/* 5. Unified Aggregator                                                      */
/* -------------------------------------------------------------------------- */

function isCleanTokenSprintMarket(market: KindredMarket): boolean {
  if (market.dataSource !== "coingecko" || market.liveFeed.kind !== "tokens") {
    return true;
  }
  const { assetA, assetB } = market.liveFeed;
  return (
    isCleanTokenSymbol(assetA.symbol, assetA.name) &&
    isCleanTokenSymbol(assetB.symbol, assetB.name) &&
    MAJOR_CRYPTO_SYMBOLS.has(assetA.symbol.toUpperCase()) &&
    MAJOR_CRYPTO_SYMBOLS.has(assetB.symbol.toUpperCase())
  );
}

export async function getLiveMarketsPayload(): Promise<LiveMarketsResponse> {
  const store = getCacheStore();
  const now = Date.now();

  if (store.marketsCache) {
    const { data, ts, degraded } = store.marketsCache;
    const ttl = degraded ? DEGRADED_CACHE_TTL_MS : MARKETS_CACHE_TTL_MS;
    const hasUncleanCachedToken = data.markets.some((m) => !isCleanTokenSprintMarket(m));
    if (hasUncleanCachedToken) {
      store.marketsCache = null;
    } else if (now - ts < ttl) {
      return data;
    }
  }

  if (store.inFlightMarkets) {
    const startedAt = store.inFlightMarketsStartedAt;
    if (typeof startedAt === "number" && now - startedAt < IN_FLIGHT_MAX_AGE_MS) {
      return store.inFlightMarkets;
    }
    store.inFlightMarkets = null;
    store.inFlightMarketsStartedAt = null;
  }

  const startedAt = now;
  const task = computeLiveMarketsPayload(store)
    .then(({ payload, degraded }) => {
      store.marketsCache = { data: payload, ts: Date.now(), degraded };
      return payload;
    })
    .finally(() => {
      if (store.inFlightMarkets === task) {
        store.inFlightMarkets = null;
        store.inFlightMarketsStartedAt = null;
      }
    });

  store.inFlightMarkets = task;
  store.inFlightMarketsStartedAt = startedAt;
  return task;
}

async function computeLiveMarketsPayload(
  store: LiveFeedsCacheStore
): Promise<{ payload: LiveMarketsResponse; degraded: boolean }> {
  const [espnSettled, cgSettled, esportsSettled, polySettled] = await Promise.allSettled([
    fetchEspnMarkets(),
    fetchCoinGeckoTokenSprints(),
    fetchEsportsAndWsop(),
    fetchPolymarketMarkets(),
  ]);

  const now = Date.now();

  let espnDegraded = false;
  let espnResult =
    espnSettled.status === "fulfilled" ? espnSettled.value : { ok: false, markets: [] };
  if (espnResult.ok && espnResult.markets.length > 0) {
    store.lastGoodEspn = { markets: espnResult.markets, ts: now };
  } else {
    espnDegraded = true;
    if (store.lastGoodEspn && now - store.lastGoodEspn.ts < STALE_ON_ERROR_TTL_MS) {
      espnResult = { ok: true, markets: store.lastGoodEspn.markets };
    }
  }

  let cgDegraded = false;
  let cgResult =
    cgSettled.status === "fulfilled"
      ? cgSettled.value
      : { ok: false, mode: "fallback" as const, markets: [] };
  if (cgResult.ok && cgResult.markets.length > 0 && cgResult.mode !== "fallback") {
    store.lastGoodCoinGecko = {
      markets: cgResult.markets,
      mode: cgResult.mode,
      ts: now,
    };
  } else {
    cgDegraded = true;
    if (
      store.lastGoodCoinGecko &&
      now - store.lastGoodCoinGecko.ts < STALE_ON_ERROR_TTL_MS
    ) {
      const cleanStaleMarkets = store.lastGoodCoinGecko.markets.filter(isCleanTokenSprintMarket);
      if (cleanStaleMarkets.length > 0) {
        cgResult = {
          ok: true,
          mode: store.lastGoodCoinGecko.mode,
          markets: cleanStaleMarkets,
        };
      } else {
        store.lastGoodCoinGecko = null;
      }
    }
  }

  const esportsFallback = buildCuratedWsopAndEsports();
  const esportsResult =
    esportsSettled.status === "fulfilled"
      ? esportsSettled.value
      : { ok: false, wsop: esportsFallback.wsop, esports: esportsFallback.esports };

  const hasLiveSports = espnResult.ok && espnResult.markets.length > 0;
  const hasLiveTokens = cgResult.ok && cgResult.markets.length > 0;
  const hasLiveEsports = esportsResult.ok && esportsResult.esports.length > 0;
  const anyLiveUpstream = hasLiveSports || hasLiveTokens || hasLiveEsports;

  // Only emit markets backed by live upstreams; degrade to INITIAL_MARKETS solely on total upstream outage
  const sportsMarkets = hasLiveSports ? espnResult.markets : [];
  const tokenMarkets = hasLiveTokens ? cgResult.markets : [];
  const esportsMarkets = hasLiveEsports ? esportsResult.esports : [];

  const combined: KindredMarket[] = anyLiveUpstream
    ? [
        ...sportsMarkets.slice(0, 2),
        ...tokenMarkets.slice(0, 2),
        esportsResult.wsop,
        ...esportsMarkets,
        ...sportsMarkets.slice(2),
        ...tokenMarkets.slice(2),
      ]
    : INITIAL_MARKETS.map((m) => ({
        ...m,
        volumeUsdc: 0,
        tradersCount: 0,
        viewersCount: 0,
        recentFills: [],
      }));

  const seenIds = new Set<string>();
  const deduped: KindredMarket[] = [];
  for (const m of combined) {
    if (!seenIds.has(m.id)) {
      seenIds.add(m.id);
      deduped.push(m);
    }
  }

  const polyResult =
    polySettled.status === "fulfilled"
      ? polySettled.value
      : { ok: false, markets: [] };

  let polymarketMatched = 0;
  // Mark the #1 highest-priority live market as featured and enrich with Polymarket ref when matched
  const markets = deduped.map((m, idx) => {
    const externalRef =
      polyResult.markets.length > 0
        ? matchPolymarketRef(m, polyResult.markets)
        : null;
    if (externalRef) polymarketMatched += 1;
    return {
      ...m,
      featured: idx === 0,
      ...(externalRef ? { externalRef } : {}),
    };
  });

  return {
    degraded: espnDegraded || cgDegraded,
    payload: {
      markets,
      sources: {
        espn: { ok: espnResult.ok, count: espnResult.markets.length },
        coingecko: {
          ok: cgResult.ok,
          count: cgResult.markets.length,
          mode: cgResult.ok ? cgResult.mode : "fallback",
        },
        esports: { ok: hasLiveEsports, count: esportsMarkets.length },
        polymarket: { ok: polyResult.ok, matched: polymarketMatched },
      },
      updatedAt: new Date().toISOString(),
    },
  };
}
