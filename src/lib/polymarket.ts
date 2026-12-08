import type { ExternalVenueRef, KindredMarket } from "@/data/markets";

const POLYMARKET_TIMEOUT_MS = 4_500;
const POLYMARKET_CACHE_TTL_MS = 30_000;
const POLYMARKET_STALE_TTL_MS = 5 * 60_000;
const MAX_DATE_DIFF_MS = 5 * 24 * 3600 * 1000;

const GAMMA_EVENT_URLS = [
  "https://gamma-api.polymarket.com/events?active=true&closed=false&tag_slug=nba&limit=50&order=volume24hr&ascending=false",
  "https://gamma-api.polymarket.com/events?active=true&closed=false&tag_slug=nhl&limit=50&order=volume24hr&ascending=false",
  "https://gamma-api.polymarket.com/events?active=true&closed=false&tag_slug=nfl&limit=50&order=volume24hr&ascending=false",
  "https://gamma-api.polymarket.com/events?active=true&closed=false&tag_slug=sports&limit=50&order=volume24hr&ascending=false",
] as const;

export interface PolymarketRawMarket {
  id?: string;
  question?: string;
  slug?: string;
  outcomes?: string | string[] | unknown;
  outcomePrices?: string | (string | number)[] | unknown;
  volumeNum?: number;
  volume?: string | number;
  active?: boolean;
  closed?: boolean;
  sportsMarketType?: string;
  line?: number;
  groupItemTitle?: string;
}

export interface PolymarketRawEvent {
  id?: string;
  title?: string;
  slug?: string;
  active?: boolean;
  closed?: boolean;
  startDate?: string;
  endDate?: string;
  volume?: number;
  tags?: { slug?: string; label?: string }[];
  markets?: PolymarketRawMarket[];
}

export interface PolymarketMarketInput {
  id?: string;
  eventTitle?: string;
  eventSlug?: string;
  slug?: string;
  question?: string;
  outcomes?: string | string[] | unknown;
  outcomePrices?: string | (string | number)[] | unknown;
  volumeNum?: number | string;
  volume?: number | string;
  volumeUsd?: number;
  active?: boolean;
  closed?: boolean;
  sportsMarketType?: string;
  tags?: (string | { slug?: string })[];
  startDate?: string;
  endDate?: string;
}

export interface PolymarketFetchResult {
  ok: boolean;
  markets: PolymarketMarketInput[];
}

interface PolymarketCacheStore {
  cache: { markets: PolymarketMarketInput[]; ts: number } | null;
  inFlight: Promise<PolymarketFetchResult> | null;
  lastGood: { markets: PolymarketMarketInput[]; ts: number } | null;
}

const globalForPolymarket = globalThis as typeof globalThis & {
  __kindredPolymarketCache?: PolymarketCacheStore;
};

function getPolymarketStore(): PolymarketCacheStore {
  if (!globalForPolymarket.__kindredPolymarketCache) {
    globalForPolymarket.__kindredPolymarketCache = {
      cache: null,
      inFlight: null,
      lastGood: null,
    };
  }
  return globalForPolymarket.__kindredPolymarketCache;
}

export function resetPolymarketCache(): void {
  globalForPolymarket.__kindredPolymarketCache = undefined;
}

const VALID_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,180}$/i;

export function buildPolymarketEventUrl(slug?: string): string | undefined {
  if (typeof slug !== "string") return undefined;
  const trimmed = slug.trim();
  if (!VALID_SLUG_RE.test(trimmed)) return undefined;
  return `https://polymarket.com/event/${trimmed}`;
}

function parseJsonOrArray(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed.startsWith("[")) return null;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function parseFiniteNonNegNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.trim());
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  }
  return undefined;
}

export function parsePolymarketOutcomes(
  outcomesRaw: unknown,
  pricesRaw: unknown
): { outcomes: string[]; prices: number[] } | null {
  const rawOutcomes = parseJsonOrArray(outcomesRaw);
  const rawPrices = parseJsonOrArray(pricesRaw);
  if (!rawOutcomes || !rawPrices) return null;
  if (rawOutcomes.length < 2 || rawOutcomes.length !== rawPrices.length) {
    return null;
  }

  const outcomes: string[] = [];
  const prices: number[] = [];
  let sum = 0;

  for (let i = 0; i < rawOutcomes.length; i += 1) {
    const o = rawOutcomes[i];
    if (typeof o !== "string") return null;
    const label = o.trim();
    if (!label) return null;

    const pRaw = rawPrices[i];
    const p =
      typeof pRaw === "number"
        ? pRaw
        : typeof pRaw === "string" && pRaw.trim() !== ""
          ? Number(pRaw.trim())
          : Number.NaN;

    if (!Number.isFinite(p) || p < 0 || p > 1) return null;

    outcomes.push(label);
    prices.push(p);
    sum += p;
  }

  // Guard against corrupted zero/overflow probability vectors
  if (sum < 0.85 || sum > 1.15) return null;

  return { outcomes, prices };
}

const DISQUALIFIED_QUESTION_RE =
  /\b(?:spread|o\/u|over\/under|total|1h|2h|1q|2q|3q|4q|1st\s+half|2nd\s+half|first\s+half|second\s+half|1st\s+quarter|2nd\s+quarter|3rd\s+quarter|4th\s+quarter|1st\s+period|2nd\s+period|3rd\s+period|exact\s+margin|champion|championship|mvp|playoffs|rookie\s+of\s+the\s+year|conference|division|win\s+total|points|rebounds|assists|yards|touchdowns|strikeouts|handicap|more\s+markets|both\s+teams\s+to\s+score|first\s+to\s+score)\b/i;

function isDisqualifiedMarket(poly: PolymarketMarketInput): boolean {
  if (poly.closed === true || poly.active === false) return true;

  if (typeof poly.sportsMarketType === "string" && poly.sportsMarketType.trim() !== "") {
    if (poly.sportsMarketType.trim().toLowerCase() !== "moneyline") {
      return true;
    }
  }

  const combinedTitle = `${poly.question ?? ""} ${poly.eventTitle ?? ""}`;
  if (DISQUALIFIED_QUESTION_RE.test(combinedTitle)) {
    return true;
  }

  return false;
}

const GENERIC_TEAM_WORDS = new Set([
  "fc",
  "sc",
  "cf",
  "ac",
  "club",
  "city",
  "united",
  "state",
  "team",
  "gaming",
  "esports",
  "hockey",
  "football",
  "basketball",
  "athletics",
  "new",
  "los",
  "san",
  "las",
  "st",
  "saint",
  "la",
  "ny",
  "sf",
  "north",
  "south",
  "east",
  "west",
  "golden",
  "red",
  "blue",
  "white",
  "black",
]);

const NON_ASCII_RE = /[^\x00-\x7f]/;
const NORMALIZE_PUNCT_RE = /[^a-z0-9]+/g;

function normalizeText(raw: string): string {
  const base = NON_ASCII_RE.test(raw)
    ? raw.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    : raw;
  return base.toLowerCase().replace(NORMALIZE_PUNCT_RE, " ").trim();
}

function cleanOutcomeHint(raw?: string): string {
  if (!raw) return "";
  return normalizeText(
    raw
      .replace(/^draw\s+or\s+/i, "")
      .replace(/\s+or\s+ot$/i, "")
      .replace(/\s+in\s+4q$/i, "")
      .replace(/\s+takes\s+map\s+\d+$/i, "")
      .replace(/\s+wins?$/i, "")
  );
}

interface TeamProfile {
  exactAliases: Set<string>;
  paddedAliases: { padded: string; score: number }[];
  codeToken?: string;
}

const NON_TEAM_OUTCOMES = new Set(["yes", "no", "over", "under", "draw", "tie"]);
const CLUB_SUFFIX_RE = /\b(?:fc|sc|cf|ac)\b/g;

function buildTeamProfile(fullName: string, hint?: string, code?: string): TeamProfile {
  const exactAliases = new Set<string>();
  const addAlias = (value: string) => {
    const norm = normalizeText(value);
    if (norm.length >= 2) {
      exactAliases.add(norm);
    }
  };

  const fullNorm = normalizeText(fullName);
  if (fullNorm) {
    addAlias(fullNorm);
    const words = fullNorm.split(" ").filter(Boolean);

    // Strip common soccer/esports club suffixes (e.g. "Liverpool FC" -> "Liverpool")
    const stripped = words.filter((w) => w !== "fc" && w !== "sc" && w !== "cf" && w !== "ac");
    if (stripped.length > 0 && stripped.length < words.length) {
      addAlias(stripped.join(" "));
    }

    const baseWords = stripped.length > 0 ? stripped : words;
    if (baseWords.length >= 2) {
      const lastTwo = baseWords.slice(-2).join(" ");
      addAlias(lastTwo);
      const lastOne = baseWords[baseWords.length - 1];
      if (lastOne.length >= 3 && !GENERIC_TEAM_WORDS.has(lastOne)) {
        addAlias(lastOne);
      }
      // Handle clubs like "Utah Hockey Club" -> "utah"
      if (
        baseWords.length >= 2 &&
        (baseWords[baseWords.length - 1] === "club" ||
          baseWords[baseWords.length - 1] === "hockey")
      ) {
        const firstWord = baseWords[0];
        if (firstWord.length >= 4 && !GENERIC_TEAM_WORDS.has(firstWord)) {
          addAlias(firstWord);
        }
      }
    }
  }

  const cleanedHint = cleanOutcomeHint(hint);
  if (cleanedHint) {
    addAlias(cleanedHint);
    const hintWords = cleanedHint.split(" ").filter(Boolean);
    if (hintWords.length >= 2) {
      const lastOne = hintWords[hintWords.length - 1];
      if (lastOne.length >= 3 && !GENERIC_TEAM_WORDS.has(lastOne)) {
        addAlias(lastOne);
      }
    }
  }

  const paddedAliases: { padded: string; score: number }[] = [];
  for (const alias of exactAliases) {
    if (alias.length >= 4) {
      paddedAliases.push({
        padded: ` ${alias} `,
        score: alias.includes(" ") ? 85 : 75,
      });
    }
  }

  const codeNorm = code ? normalizeText(code) : "";
  return {
    exactAliases,
    paddedAliases,
    codeToken: codeNorm.length >= 2 ? codeNorm : undefined,
  };
}

function scoreNormalizedOutcome(
  norm: string,
  strippedNorm: string,
  paddedNorm: string,
  profile: TeamProfile
): number {
  if (profile.exactAliases.has(norm)) {
    return 100;
  }
  if (strippedNorm && profile.exactAliases.has(strippedNorm)) {
    return 95;
  }

  // Exact word/phrase boundary match without RegExp compilation (norm is single-space separated [a-z0-9 ])
  let best = 0;
  const aliases = profile.paddedAliases;
  for (let i = 0; i < aliases.length; i += 1) {
    const entry = aliases[i];
    if (entry.score > best && paddedNorm.includes(entry.padded)) {
      best = entry.score;
      if (best === 85) break;
    }
  }

  if (best === 0 && profile.codeToken && norm === profile.codeToken) {
    best = 70;
  }

  return best;
}

const KNOWN_LEAGUE_KEYS = new Map<string, string>([
  ["nba", "nba"],
  ["basketball", "nba"],
  ["nhl", "nhl"],
  ["hockey", "nhl"],
  ["nfl", "nfl"],
  ["epl", "epl"],
  ["premier-league", "epl"],
  ["soccer", "epl"],
  ["cs2", "cs2"],
  ["counter-strike", "cs2"],
  ["lol", "lol"],
  ["league-of-legends", "lol"],
  ["mlb", "mlb"],
  ["cfb", "cfb"],
  ["cbb", "cbb"],
  ["ufc", "ufc"],
  ["mma", "ufc"],
  ["tennis", "tennis"],
  ["atp", "tennis"],
  ["wta", "tennis"],
]);

function normalizeKindredLeague(market: KindredMarket): string | null {
  const raw = (market.league ?? market.espnLeague ?? "").toLowerCase().trim();
  if (!raw) return null;
  return KNOWN_LEAGUE_KEYS.get(raw) ?? raw;
}

function extractPolymarketLeague(poly: PolymarketMarketInput): string | null {
  const slug = (poly.eventSlug ?? poly.slug ?? "").toLowerCase().trim();
  const slugPrefix = slug.split("-")[0];
  if (slugPrefix && KNOWN_LEAGUE_KEYS.has(slugPrefix)) {
    return KNOWN_LEAGUE_KEYS.get(slugPrefix) ?? null;
  }

  if (Array.isArray(poly.tags)) {
    for (const tag of poly.tags) {
      const slugVal =
        typeof tag === "string"
          ? tag.toLowerCase().trim()
          : typeof tag?.slug === "string"
            ? tag.slug.toLowerCase().trim()
            : "";
      if (slugVal && KNOWN_LEAGUE_KEYS.has(slugVal)) {
        return KNOWN_LEAGUE_KEYS.get(slugVal) ?? null;
      }
    }
  }

  return null;
}

function extractPolymarketDateMs(poly: PolymarketMarketInput): number | null {
  const slug = poly.eventSlug ?? poly.slug ?? "";
  const slugDateMatch = slug.match(/(\d{4}-\d{2}-\d{2})$/);
  if (slugDateMatch) {
    const parsed = Date.parse(`${slugDateMatch[1]}T12:00:00Z`);
    if (Number.isFinite(parsed)) return parsed;
  }
  for (const iso of [poly.endDate, poly.startDate]) {
    if (typeof iso === "string" && iso.trim() !== "") {
      const parsed = Date.parse(iso);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function roundTo4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function flattenGammaEvents(events: PolymarketRawEvent[]): PolymarketMarketInput[] {
  if (!Array.isArray(events)) return [];
  const out: PolymarketMarketInput[] = [];
  const seenEvents = new Set<string>();

  for (const event of events) {
    if (!event || event.closed === true || event.active === false) continue;
    const eventKey = String(event.id ?? event.slug ?? event.title ?? "");
    if (!eventKey || seenEvents.has(eventKey)) continue;
    seenEvents.add(eventKey);

    const rawMarkets = Array.isArray(event.markets) ? event.markets : [];
    const tagSlugs = Array.isArray(event.tags)
      ? event.tags
          .map((t) => (typeof t?.slug === "string" ? t.slug.trim().toLowerCase() : ""))
          .filter(Boolean)
      : [];

    for (const m of rawMarkets) {
      if (!m || m.closed === true || m.active === false) continue;
      if (typeof m.sportsMarketType === "string" && m.sportsMarketType.trim() !== "") {
        if (m.sportsMarketType.trim().toLowerCase() !== "moneyline") continue;
      }

      const candidate: PolymarketMarketInput = {
        id: m.id,
        eventTitle: event.title,
        eventSlug: event.slug,
        slug: m.slug,
        question: m.question ?? event.title,
        outcomes: m.outcomes,
        outcomePrices: m.outcomePrices,
        volumeNum: m.volumeNum,
        volume: m.volume ?? event.volume,
        active: m.active,
        closed: m.closed,
        sportsMarketType: m.sportsMarketType,
        tags: tagSlugs,
        startDate: event.startDate,
        endDate: event.endDate,
      };

      if (!isDisqualifiedMarket(candidate)) {
        out.push(candidate);
      }
    }
  }

  return out;
}

export function matchPolymarketRef(
  market: KindredMarket,
  polyMarkets: PolymarketMarketInput[]
): ExternalVenueRef | null {
  if (!market || market.isOnchain || !Array.isArray(polyMarkets) || polyMarkets.length === 0) {
    return null;
  }

  let yesProfile: TeamProfile;
  let noProfile: TeamProfile;

  if (market.liveFeed.kind === "sports") {
    yesProfile = buildTeamProfile(
      market.liveFeed.homeTeam.name,
      market.lambLabel,
      market.liveFeed.homeTeam.code
    );
    noProfile = buildTeamProfile(
      market.liveFeed.awayTeam.name,
      market.wolfLabel,
      market.liveFeed.awayTeam.code
    );
  } else if (market.liveFeed.kind === "esports") {
    yesProfile = buildTeamProfile(market.liveFeed.teamA.name, market.lambLabel);
    noProfile = buildTeamProfile(market.liveFeed.teamB.name, market.wolfLabel);
  } else {
    return null;
  }

  const kindredLeague = normalizeKindredLeague(market);
  const marketStartMs =
    typeof market.startsAtIso === "string" && market.startsAtIso.trim() !== ""
      ? Date.parse(market.startsAtIso)
      : Number.NaN;

  let bestMatch: {
    ref: ExternalVenueRef;
    score: number;
    dateDiffMs: number;
    volumeUsd: number;
  } | null = null;

  for (const poly of polyMarkets) {
    if (!poly || isDisqualifiedMarket(poly)) continue;

    // Enforce league compatibility when both sides declare a known league
    const polyLeague = extractPolymarketLeague(poly);
    if (kindredLeague && polyLeague && kindredLeague !== polyLeague) {
      continue;
    }

    const parsed = parsePolymarketOutcomes(poly.outcomes, poly.outcomePrices);
    if (!parsed || parsed.outcomes.length !== 2) continue;

    const [o0, o1] = parsed.outcomes;
    const [p0, p1] = parsed.prices;

    const norm0 = normalizeText(o0);
    if (!norm0 || NON_TEAM_OUTCOMES.has(norm0)) continue;
    const norm1 = normalizeText(o1);
    if (!norm1 || NON_TEAM_OUTCOMES.has(norm1)) continue;

  const stripped0 = CLUB_SUFFIX_RE.test(norm0)
      ? norm0.replace(CLUB_SUFFIX_RE, "").replace(/\s+/g, " ").trim()
      : norm0;
    CLUB_SUFFIX_RE.lastIndex = 0;
    const stripped1 = CLUB_SUFFIX_RE.test(norm1)
      ? norm1.replace(CLUB_SUFFIX_RE, "").replace(/\s+/g, " ").trim()
      : norm1;
    CLUB_SUFFIX_RE.lastIndex = 0;
    const padded0 = ` ${norm0} `;
    const padded1 = ` ${norm1} `;

    // Orientation A: Kindred YES team at index 0, NO team at index 1
    const aYes = scoreNormalizedOutcome(norm0, stripped0, padded0, yesProfile);
    const aNo = aYes > 0 ? scoreNormalizedOutcome(norm1, stripped1, padded1, noProfile) : 0;
    const scoreA = aYes > 0 && aNo > 0 ? aYes + aNo : 0;

    // Orientation B: Kindred YES team at index 1, NO team at index 0 (common Polymarket Away vs. Home)
    const bYes = scoreNormalizedOutcome(norm1, stripped1, padded1, yesProfile);
    const bNo = bYes > 0 ? scoreNormalizedOutcome(norm0, stripped0, padded0, noProfile) : 0;
    const scoreB = bYes > 0 && bNo > 0 ? bYes + bNo : 0;

    if (scoreA === 0 && scoreB === 0) continue;
    // Reject ambiguous tie where both orientations score identically
    if (scoreA === scoreB) continue;

    const yesIdx = scoreA > scoreB ? 0 : 1;
    const matchScore = Math.max(scoreA, scoreB);

    // Date proximity guard when both timestamps are available
    let dateDiffMs = 0;
    if (Number.isFinite(marketStartMs)) {
      const polyDateMs = extractPolymarketDateMs(poly);
      if (polyDateMs !== null) {
        dateDiffMs = Math.abs(marketStartMs - polyDateMs);
        if (dateDiffMs > MAX_DATE_DIFF_MS) {
          continue;
        }
      }
    }

    const yesProb = roundTo4(yesIdx === 0 ? p0 : p1);
    const volumeUsd =
      parseFiniteNonNegNumber(poly.volumeUsd) ??
      parseFiniteNonNegNumber(poly.volumeNum) ??
      parseFiniteNonNegNumber(poly.volume);
    const url = buildPolymarketEventUrl(poly.eventSlug ?? poly.slug);

    const candidateRef: ExternalVenueRef = {
      venue: "Polymarket",
      yesProb,
      ...(volumeUsd !== undefined ? { volumeUsd: Math.round(volumeUsd) } : {}),
      ...(url ? { url } : {}),
    };

    if (
      !bestMatch ||
      matchScore > bestMatch.score ||
      (matchScore === bestMatch.score && dateDiffMs < bestMatch.dateDiffMs) ||
      (matchScore === bestMatch.score &&
        dateDiffMs === bestMatch.dateDiffMs &&
        (volumeUsd ?? 0) > bestMatch.volumeUsd)
    ) {
      bestMatch = {
        ref: candidateRef,
        score: matchScore,
        dateDiffMs,
        volumeUsd: volumeUsd ?? 0,
      };
    }
  }

  return bestMatch ? bestMatch.ref : null;
}

async function fetchGammaEventsUrl(url: string): Promise<PolymarketRawEvent[]> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(POLYMARKET_TIMEOUT_MS),
    headers: { Accept: "application/json" },
    next: { revalidate: 30 },
  } as RequestInit & { next?: { revalidate?: number } });
  if (!res.ok) {
    throw new Error(`Gamma HTTP ${res.status}`);
  }
  const data: unknown = await res.json();
  return Array.isArray(data) ? (data as PolymarketRawEvent[]) : [];
}

export async function fetchPolymarketMarkets(): Promise<PolymarketFetchResult> {
  const store = getPolymarketStore();
  const now = Date.now();

  if (store.cache && now - store.cache.ts < POLYMARKET_CACHE_TTL_MS) {
    return { ok: true, markets: store.cache.markets };
  }

  if (store.inFlight) {
    return store.inFlight;
  }

  const task = (async (): Promise<PolymarketFetchResult> => {
    const settled = await Promise.allSettled(
      GAMMA_EVENT_URLS.map((url) => fetchGammaEventsUrl(url))
    );

    const rawEvents: PolymarketRawEvent[] = [];
    let anySucceeded = false;

    for (const res of settled) {
      if (res.status === "fulfilled") {
        anySucceeded = true;
        rawEvents.push(...res.value);
      }
    }

    const flattened = flattenGammaEvents(rawEvents);
    const ts = Date.now();

    if (anySucceeded && flattened.length > 0) {
      store.cache = { markets: flattened, ts };
      store.lastGood = { markets: flattened, ts };
      return { ok: true, markets: flattened };
    }

    if (store.lastGood && ts - store.lastGood.ts < POLYMARKET_STALE_TTL_MS) {
      return { ok: true, markets: store.lastGood.markets };
    }

    return { ok: false, markets: [] };
  })().finally(() => {
    store.inFlight = null;
  });

  store.inFlight = task;
  return task;
}
