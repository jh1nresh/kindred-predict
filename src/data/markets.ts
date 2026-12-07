export type MarketCategory = "sports" | "poker" | "esports" | "tokens";
export type MarketStatus = "live" | "vault";
export type MarketLeague =
  | "NBA"
  | "NHL"
  | "NFL"
  | "EPL"
  | "La Liga"
  | "Serie A"
  | "Bundesliga"
  | "Ligue 1"
  | "WSOP"
  | "LoL"
  | "CS2"
  | "Solana DEX"
  | "RWA";
export type EspnSport = "basketball" | "hockey" | "football" | "soccer";
export type EspnLeague =
  | "nba"
  | "nhl"
  | "nfl"
  | "eng.1"
  | "esp.1"
  | "ita.1"
  | "ger.1"
  | "fra.1";
export type MarketDataSource = "espn" | "coingecko" | "pandascore" | "curated";

export interface OddsPoint {
  t: string;
  yesProb: number; // 0..1
  event?: string;
}

export interface TradeFill {
  id: string;
  side: "YES" | "NO";
  wallet: string;
  usdc: number;
  priceCents: number;
  timeAgo: string;
}

export interface SportsLiveFeed {
  kind: "sports";
  league: string;
  clockLabel: string;
  homeTeam: { name: string; code: string; score: number };
  awayTeam: { name: string; code: string; score: number };
  momentumNote: string;
  playByPlay: { clock: string; text: string; deltaSide: "YES" | "NO" | "NEUTRAL" }[];
  streamLabel: string;
}

export interface PokerLiveFeed {
  kind: "poker";
  eventSeries: string;
  blinds: string;
  playersRemaining: number;
  potChips: string;
  featuredPlayer: string;
  chipStack: string;
  chipRank: string;
  tableUpdates: { hand: string; text: string; deltaSide: "YES" | "NO" }[];
  streamLabel: string;
}

export interface EsportsLiveFeed {
  kind: "esports";
  tournament: string;
  gameClock: string;
  teamA: { name: string; kills: number; goldK: number };
  teamB: { name: string; kills: number; goldK: number };
  objectiveNote: string;
  events: { clock: string; text: string; deltaSide: "YES" | "NO" }[];
  streamLabel: string;
}

export interface TokenBattleFeed {
  kind: "tokens";
  dexVenue: string;
  assetA: { symbol: string; name: string; priceUsd: number; changePct: number; series: number[] };
  assetB: { symbol: string; name: string; priceUsd: number; changePct: number; series: number[] };
  realizedVolPct: number;
  fairYesProb: number;
  calibratedFeeBps: number;
}

export type LiveFeed = SportsLiveFeed | PokerLiveFeed | EsportsLiveFeed | TokenBattleFeed;

export interface ExternalVenueRef {
  venue: "Polymarket";
  yesProb: number; // 0..1 aligned to Kindred's YES side
  volumeUsd?: number;
  url?: string;
}

export interface KindredMarket {
  id: string;
  slug: string;
  category: MarketCategory;
  categoryLabel: string;
  status: MarketStatus;
  featured?: boolean;
  question: string;
  lambLabel: string; // YES outcome summary
  wolfLabel: string; // NO outcome summary
  yesProb: number; // 0..1
  change24hPct?: number; // percentage point delta over 24h
  initialL: number; // L_0 in USDC
  totalDurationSec: number;
  remainingSec: number;
  feeBps: number;
  volumeUsdc: number;
  tradersCount: number;
  viewersCount: number;
  vaultCommitYesUsdc?: number;
  vaultCommitNoUsdc?: number;
  history: OddsPoint[];
  recentFills: TradeFill[];
  liveFeed: LiveFeed;
  resolutionRule: string;
  programPda: string;
  league?: MarketLeague;
  espnSport?: EspnSport;
  espnLeague?: EspnLeague;
  espnEventId?: string;
  streamUrl?: string;
  dataSource?: MarketDataSource;
  trending?: boolean;
  startsAtIso?: string;
  onchainMarketPda?: string;
  onchainNetwork?: "devnet" | "mainnet";
  isOnchain?: boolean;
  onchainMarketId?: string;
  onchainCreator?: string;
  onchainEndTs?: number;
  onchainVaultPda?: string;
  onchainEffectiveL?: number;
  onchainCollateralVaultUsdc?: number;
  externalRef?: ExternalVenueRef;
}

export const PREDICT_PROGRAM_ID = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";

export const INITIAL_MARKETS: KindredMarket[] = [
  {
    id: "nba-lal-bos",
    slug: "lakers-beat-celtics-regulation",
    category: "sports",
    categoryLabel: "NBA live",
    status: "live",
    featured: true,
    question: "Will the Lakers beat the Celtics in regulation?",
    lambLabel: "Lakers win in 4Q",
    wolfLabel: "Celtics win or OT",
    yesProb: 0.634,
    change24hPct: 15.4,
    initialL: 740000,
    totalDurationSec: 9000,
    remainingSec: 1124,
    feeBps: 35,
    volumeUsdc: 3480000,
    tradersCount: 4180,
    viewersCount: 12450,
    history: [
      { t: "Tip", yesProb: 0.48 },
      { t: "Q1 6m", yesProb: 0.515 },
      { t: "Q1 End", yesProb: 0.492 },
      { t: "Q2 7m", yesProb: 0.464 },
      { t: "Half", yesProb: 0.542, event: "LAL 9-0 run" },
      { t: "Q3 8m", yesProb: 0.518 },
      { t: "Q3 4m", yesProb: 0.576 },
      { t: "Q3 End", yesProb: 0.594 },
      { t: "Q4 10m", yesProb: 0.562 },
      { t: "Q4 7m", yesProb: 0.652, event: "Corner 3PM" },
      { t: "Q4 5m", yesProb: 0.618 },
      { t: "Now", yesProb: 0.634 },
    ],
    recentFills: [
      { id: "f1", side: "YES", wallet: "7xKp...9mQz", usdc: 28400, priceCents: 63.4, timeAgo: "4s" },
      { id: "f2", side: "NO", wallet: "4vTr...2nLp", usdc: 14200, priceCents: 36.8, timeAgo: "19s" },
      { id: "f3", side: "YES", wallet: "9cWm...8kFa", usdc: 52500, priceCents: 62.9, timeAgo: "41s" },
      { id: "f4", side: "NO", wallet: "2bHs...6dRe", usdc: 9800, priceCents: 37.9, timeAgo: "1m" },
    ],
    liveFeed: {
      kind: "sports",
      league: "NBA Regular Season",
      clockLabel: "Q4 04:18",
      homeTeam: { name: "LA Lakers", code: "LAL", score: 104 },
      awayTeam: { name: "Boston Celtics", code: "BOS", score: 99 },
      momentumNote: "LAL +5 · Possession LAL · Shot clock 14s",
      playByPlay: [
        { clock: "04:18", text: "BOS timeout called after LAL fast-break dunk (+5 lead)", deltaSide: "YES" },
        { clock: "04:41", text: "Tatum pulls up from deep — off rim, LAL defensive rebound", deltaSide: "YES" },
        { clock: "05:09", text: "White hits step-back 3PT to trim deficit to 3", deltaSide: "NO" },
        { clock: "05:44", text: "LAL converts 2/2 free throws after bonus foul", deltaSide: "YES" },
      ],
      streamLabel: "Court Pulse + Watchalong",
    },
    resolutionRule: "Resolves YES if LA Lakers lead when Q4 clock hits 0:00 (excluding OT).",
    programPda: "8kLp...3xVa",
    league: "NBA",
    espnSport: "basketball",
    espnLeague: "nba",
    dataSource: "curated",
    trending: true,
  },
  {
    id: "cg-bonk-wif-1h",
    slug: "bonk-outperform-wif-1h",
    category: "tokens",
    categoryLabel: "Token sprint",
    status: "live",
    question: "Will BONK outperform WIF over the 1-hour live sprint?",
    lambLabel: "BONK % > WIF %",
    wolfLabel: "WIF % >= BONK %",
    yesProb: 0.578,
    change24hPct: 7.8,
    initialL: 520000,
    totalDurationSec: 3600,
    remainingSec: 1455,
    feeBps: 50,
    volumeUsdc: 2140000,
    tradersCount: 2890,
    viewersCount: 6420,
    history: [
      { t: "-35m", yesProb: 0.50 },
      { t: "-30m", yesProb: 0.47 },
      { t: "-25m", yesProb: 0.53 },
      { t: "-20m", yesProb: 0.49 },
      { t: "-15m", yesProb: 0.55, event: "Raydium vol spike" },
      { t: "-10m", yesProb: 0.61 },
      { t: "-5m", yesProb: 0.56 },
      { t: "Now", yesProb: 0.578 },
    ],
    recentFills: [
      { id: "t1", side: "YES", wallet: "3mNq...7xRt", usdc: 18500, priceCents: 57.8, timeAgo: "6s" },
      { id: "t2", side: "NO", wallet: "8pLk...1vCz", usdc: 24000, priceCents: 42.6, timeAgo: "24s" },
      { id: "t3", side: "YES", wallet: "5dQa...4wBn", usdc: 11200, priceCents: 57.1, timeAgo: "52s" },
    ],
    liveFeed: {
      kind: "tokens",
      dexVenue: "Raydium & Orca · Solana Mainnet",
      assetA: {
        symbol: "BONK",
        name: "Bonk",
        priceUsd: 0.0000284,
        changePct: 3.42,
        series: [0, 0.4, 0.9, 0.6, 1.5, 2.3, 2.1, 2.9, 3.42],
      },
      assetB: {
        symbol: "WIF",
        name: "dogwifhat",
        priceUsd: 1.482,
        changePct: 2.18,
        series: [0, 0.6, 0.3, 1.1, 1.4, 1.8, 2.5, 2.0, 2.18],
      },
      realizedVolPct: 74,
      fairYesProb: 0.602,
      calibratedFeeBps: 50,
    },
    resolutionRule: "Settled via CoinGecko Onchain Solana 1m close return spread at T = 0.",
    programPda: "4nRq...9zKe",
    league: "Solana DEX",
    dataSource: "curated",
    trending: true,
  },
  {
    id: "wsop-paradise-ft",
    slug: "wsop-paradise-table-chip-lead",
    category: "poker",
    categoryLabel: "WSOP Paradise",
    status: "live",
    question: "Will Table 1 chip leader hold the lead through Level 24?",
    lambLabel: "Holds #1 stack",
    wolfLabel: "Overtaken before break",
    yesProb: 0.465,
    change24hPct: -15.5,
    initialL: 410000,
    totalDurationSec: 5400,
    remainingSec: 2140,
    feeBps: 40,
    volumeUsdc: 1620000,
    tradersCount: 1940,
    viewersCount: 8310,
    history: [
      { t: "H1", yesProb: 0.62 },
      { t: "H6", yesProb: 0.58 },
      { t: "H11", yesProb: 0.64 },
      { t: "H16", yesProb: 0.51, event: "Lost 3-bet pot" },
      { t: "H21", yesProb: 0.44 },
      { t: "H26", yesProb: 0.49 },
      { t: "Now", yesProb: 0.465 },
    ],
    recentFills: [
      { id: "p1", side: "NO", wallet: "6aYv...3kMs", usdc: 19600, priceCents: 53.5, timeAgo: "11s" },
      { id: "p2", side: "YES", wallet: "8rFn...5tWp", usdc: 12400, priceCents: 46.8, timeAgo: "33s" },
      { id: "p3", side: "NO", wallet: "1qZx...9pLe", usdc: 7800, priceCents: 52.9, timeAgo: "1m" },
    ],
    liveFeed: {
      kind: "poker",
      eventSeries: "WSOP Paradise · Baha Mar",
      blinds: "100K / 200K · 200K Ante",
      playersRemaining: 6,
      potChips: "3.85M",
      featuredPlayer: "Seat 4 (Chip Leader)",
      chipStack: "14.2M (71 BB)",
      chipRank: "#1 · Lead narrowed to 1.4M",
      tableUpdates: [
        { hand: "Hand #27", text: "Seat 2 doubles up with AsKs vs QcQd on the river — closes gap to 7 BB", deltaSide: "NO" },
        { hand: "Hand #25", text: "Seat 4 defends BB and scoops 1.9M pot on turn check-raise", deltaSide: "YES" },
        { hand: "Hand #22", text: "Seat 6 folds river jam; blinds escalate in 35m", deltaSide: "YES" },
      ],
      streamLabel: "WSOP Live Feature Table",
    },
    resolutionRule: "Resolves YES if Seat 4 holds the #1 official chip stack when Level 24 ends.",
    programPda: "6tWx...2mQr",
    league: "WSOP",
    streamUrl: "https://kick.com/wsop",
    dataSource: "curated",
    trending: true,
  },
  {
    id: "esports-t1-geng",
    slug: "t1-wins-map-2-vs-geng",
    category: "esports",
    categoryLabel: "LCK esports",
    status: "live",
    question: "Will T1 destroy Gen.G's Nexus in Map 2?",
    lambLabel: "T1 takes Map 2",
    wolfLabel: "Gen.G takes Map 2",
    yesProb: 0.712,
    change24hPct: 21.2,
    initialL: 560000,
    totalDurationSec: 2700,
    remainingSec: 840,
    feeBps: 35,
    volumeUsdc: 2890000,
    tradersCount: 3620,
    viewersCount: 18900,
    history: [
      { t: "05:00", yesProb: 0.50 },
      { t: "10:00", yesProb: 0.44 },
      { t: "15:00", yesProb: 0.53 },
      { t: "20:00", yesProb: 0.66, event: "Baron steal" },
      { t: "23:00", yesProb: 0.69 },
      { t: "Now", yesProb: 0.712 },
    ],
    recentFills: [
      { id: "e1", side: "YES", wallet: "5kLp...8cVx", usdc: 34500, priceCents: 71.2, timeAgo: "8s" },
      { id: "e2", side: "NO", wallet: "9zRt...2hBm", usdc: 12800, priceCents: 29.1, timeAgo: "28s" },
    ],
    liveFeed: {
      kind: "esports",
      tournament: "LCK Cup · Bo3 Map 2",
      gameClock: "24:18",
      teamA: { name: "T1", kills: 14, goldK: 48.2 },
      teamB: { name: "Gen.G", kills: 9, goldK: 44.6 },
      objectiveNote: "T1 +3.6k gold · Dragon Soul Point in 01:45",
      events: [
        { clock: "23:40", text: "T1 secures Tier 2 mid turret with Baron buff active", deltaSide: "YES" },
        { clock: "21:12", text: "Gen.G catches support in river brush to slow siege", deltaSide: "NO" },
        { clock: "20:04", text: "T1 smites Baron Nashor cleanly (+2.8k gold swing)", deltaSide: "YES" },
      ],
      streamLabel: "Official Broadcast Feed",
    },
    resolutionRule: "Resolves YES upon official T1 victory screen for Map 2.",
    programPda: "3fYm...7vKd",
    league: "LoL",
    streamUrl: "https://www.twitch.tv/lck",
    dataSource: "curated",
    trending: true,
  },
  {
    id: "cg-nvda-tsla-rwa",
    slug: "nvdax-outperform-tslax-close",
    category: "tokens",
    categoryLabel: "RWA sprint",
    status: "live",
    question: "Will tokenized NVDAx outperform TSLAx into US market close?",
    lambLabel: "NVDAx leads",
    wolfLabel: "TSLAx leads",
    yesProb: 0.542,
    change24hPct: 5.2,
    initialL: 580000,
    totalDurationSec: 7200,
    remainingSec: 2480,
    feeBps: 30,
    volumeUsdc: 1950000,
    tradersCount: 2150,
    viewersCount: 4820,
    history: [
      { t: "-60m", yesProb: 0.49 },
      { t: "-45m", yesProb: 0.52 },
      { t: "-30m", yesProb: 0.48 },
      { t: "-15m", yesProb: 0.55 },
      { t: "Now", yesProb: 0.542 },
    ],
    recentFills: [
      { id: "r1", side: "YES", wallet: "2pWn...6sTr", usdc: 41000, priceCents: 54.2, timeAgo: "15s" },
      { id: "r2", side: "NO", wallet: "8jKp...4fLa", usdc: 16500, priceCents: 46.0, timeAgo: "49s" },
    ],
    liveFeed: {
      kind: "tokens",
      dexVenue: "Solana RWA Pools · CoinGecko Onchain",
      assetA: {
        symbol: "NVDAx",
        name: "Tokenized NVIDIA",
        priceUsd: 142.85,
        changePct: 1.84,
        series: [0, 0.2, 0.5, 0.4, 0.9, 1.3, 1.6, 1.75, 1.84],
      },
      assetB: {
        symbol: "TSLAx",
        name: "Tokenized Tesla",
        priceUsd: 358.2,
        changePct: 1.56,
        series: [0, 0.3, 0.1, 0.7, 1.1, 1.0, 1.4, 1.62, 1.56],
      },
      realizedVolPct: 28,
      fairYesProb: 0.551,
      calibratedFeeBps: 30,
    },
    resolutionRule: "Settled by CoinGecko Solana SPL closing return spread at 4:00 PM ET.",
    programPda: "9hBz...1cNp",
    league: "RWA",
    dataSource: "curated",
    trending: false,
  },
  {
    id: "epl-ars-liv-vault",
    slug: "arsenal-win-vs-liverpool",
    category: "sports",
    categoryLabel: "EPL vault",
    status: "vault",
    question: "Will Arsenal beat Liverpool in 90 minutes?",
    lambLabel: "Arsenal wins",
    wolfLabel: "Draw or Liverpool",
    yesProb: 0.582,
    change24hPct: 6.2,
    initialL: 420000,
    totalDurationSec: 6300,
    remainingSec: 6300,
    feeBps: 35,
    volumeUsdc: 1420000,
    tradersCount: 1480,
    viewersCount: 5140,
    vaultCommitYesUsdc: 244440,
    vaultCommitNoUsdc: 175560,
    history: [
      { t: "-40m", yesProb: 0.52 },
      { t: "-30m", yesProb: 0.55 },
      { t: "-20m", yesProb: 0.57 },
      { t: "Vault", yesProb: 0.582 },
    ],
    recentFills: [
      { id: "v1", side: "YES", wallet: "4mQz...8rKp", usdc: 45000, priceCents: 58.2, timeAgo: "2m" },
      { id: "v2", side: "NO", wallet: "7cLp...3nWs", usdc: 28000, priceCents: 41.8, timeAgo: "4m" },
    ],
    liveFeed: {
      kind: "sports",
      league: "English Premier League · Kickoff in 14m",
      clockLabel: "Vault open",
      homeTeam: { name: "Arsenal", code: "ARS", score: 0 },
      awayTeam: { name: "Liverpool", code: "LIV", score: 0 },
      momentumNote: "Bootstrapped odds: 58.2% Yes / 41.8% No · Pool opens at kickoff",
      playByPlay: [
        { clock: "Pre", text: "$420,000 USDC committed to pm-AMM Commitment Vault", deltaSide: "NEUTRAL" },
        { clock: "Pre", text: "Starting lineups confirmed — Yes commits add $64,000", deltaSide: "YES" },
      ],
      streamLabel: "Pre-Match Vault",
    },
    resolutionRule: "Commitment Vault seeds initial pm-AMM pool at kickoff. Resolves YES if ARS leads at 90'+ET.",
    programPda: "5vTn...8jQa",
    league: "EPL",
    dataSource: "curated",
    trending: false,
  },
];
