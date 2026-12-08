import type { KindredMarket } from "@/data/markets";

export type LiveAssetSymbol = "BTC" | "ETH" | "SOL" | "GOLD";

export interface LivePricePoint {
  ts: number;
  price: number;
}

export interface LiveAssetTick {
  symbol: LiveAssetSymbol;
  price: number;
  prevPrice: number;
  sessionOpenPrice: number;
  open24hPrice: number | null;
  change24hPct: number | null;
  direction: "up" | "down" | "flat";
  tickSeq: number;
  updatedAtMs: number;
  source: "coinbase" | "kraken";
  history: LivePricePoint[];
}

export type LiveSpotPriceMap = Partial<Record<LiveAssetSymbol, LiveAssetTick>>;

export interface ParsedWsTick {
  symbol: LiveAssetSymbol;
  price: number;
  open24hPrice: number | null;
  tsMs: number;
  source: "coinbase" | "kraken";
}

export interface MarketSpotBinding {
  primary: LiveAssetSymbol;
  secondary?: LiveAssetSymbol;
  targetPrice?: number;
}

export const COINBASE_WS_URL = "wss://ws-feed.exchange.coinbase.com";
export const KRAKEN_WS_URL = "wss://ws.kraken.com/v2";

export const COINBASE_PRODUCT_TO_SYMBOL: Record<string, LiveAssetSymbol> = {
  "BTC-USD": "BTC",
  "ETH-USD": "ETH",
  "SOL-USD": "SOL",
};

export const KRAKEN_SYMBOL_TO_ASSET: Record<string, LiveAssetSymbol> = {
  "BTC/USD": "BTC",
  "ETH/USD": "ETH",
  "SOL/USD": "SOL",
  "PAXG/USD": "GOLD",
};

export const LIVE_HISTORY_LIMIT = 72;

export function parseCoinbaseTickerMessage(raw: string): ParsedWsTick | null {
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!msg || typeof msg !== "object") return null;
  const rec = msg as Record<string, unknown>;
  if (rec.type !== "ticker") return null;

  const productId = typeof rec.product_id === "string" ? rec.product_id : "";
  const symbol = COINBASE_PRODUCT_TO_SYMBOL[productId];
  if (!symbol) return null;

  const price = Number(rec.price);
  if (!Number.isFinite(price) || price <= 0) return null;

  const open24hRaw = Number(rec.open_24h);
  const open24hPrice =
    Number.isFinite(open24hRaw) && open24hRaw > 0 ? open24hRaw : null;

  const parsedTs =
    typeof rec.time === "string" ? Date.parse(rec.time) : Number.NaN;
  const tsMs = Number.isFinite(parsedTs) ? parsedTs : Date.now();

  return {
    symbol,
    price,
    open24hPrice,
    tsMs,
    source: "coinbase",
  };
}

export function parseKrakenTickerMessage(raw: string): ParsedWsTick[] {
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!msg || typeof msg !== "object") return [];
  const rec = msg as Record<string, unknown>;
  if (rec.channel !== "ticker" || !Array.isArray(rec.data)) return [];

  const now = Date.now();
  const out: ParsedWsTick[] = [];
  for (const entry of rec.data) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const krakenSym = typeof item.symbol === "string" ? item.symbol : "";
    const symbol = KRAKEN_SYMBOL_TO_ASSET[krakenSym];
    if (!symbol) continue;

    const price = Number(item.last);
    if (!Number.isFinite(price) || price <= 0) continue;

    const changePct = Number(item.change_pct);
    const open24hPrice =
      Number.isFinite(changePct) && changePct > -99
        ? price / (1 + changePct / 100)
        : null;

    out.push({
      symbol,
      price,
      open24hPrice:
        open24hPrice !== null && Number.isFinite(open24hPrice) && open24hPrice > 0
          ? open24hPrice
          : null,
      tsMs: now,
      source: "kraken",
    });
  }
  return out;
}

export function appendLiveTick(
  prev: LiveSpotPriceMap,
  tick: ParsedWsTick,
  maxPoints = LIVE_HISTORY_LIMIT
): LiveSpotPriceMap {
  if (!Number.isFinite(tick.price) || tick.price <= 0) return prev;
  const existing = prev[tick.symbol];

  // Prefer Coinbase for BTC/ETH/SOL if Coinbase updated within the last 6s
  if (
    existing &&
    tick.source === "kraken" &&
    existing.source === "coinbase" &&
    tick.symbol !== "GOLD" &&
    tick.tsMs - existing.updatedAtMs < 6_000
  ) {
    return prev;
  }

  const prevPrice = existing ? existing.price : tick.price;
  const direction: "up" | "down" | "flat" =
    tick.price > prevPrice
      ? "up"
      : tick.price < prevPrice
        ? "down"
        : existing?.direction ?? "flat";

  const priceChanged = !existing || tick.price !== existing.price;
  const tickSeq = existing
    ? priceChanged
      ? existing.tickSeq + 1
      : existing.tickSeq
    : 1;

  const sessionOpenPrice = existing ? existing.sessionOpenPrice : tick.price;
  const open24hPrice = tick.open24hPrice ?? existing?.open24hPrice ?? null;
  const change24hPct =
    open24hPrice && open24hPrice > 0
      ? ((tick.price - open24hPrice) / open24hPrice) * 100
      : null;

  // Throttle history array growth to at most 1 point per 400ms unless price actually changed
  const prevHistory = existing?.history ?? [];
  const lastPoint = prevHistory[prevHistory.length - 1];
  let nextHistory: LivePricePoint[];
  if (!lastPoint) {
    nextHistory = [{ ts: tick.tsMs, price: tick.price }];
  } else if (priceChanged || tick.tsMs - lastPoint.ts >= 1_000) {
    const appended = [...prevHistory, { ts: tick.tsMs, price: tick.price }];
    nextHistory =
      appended.length > maxPoints
        ? appended.slice(appended.length - maxPoints)
        : appended;
  } else {
    nextHistory = prevHistory;
  }

  return {
    ...prev,
    [tick.symbol]: {
      symbol: tick.symbol,
      price: tick.price,
      prevPrice,
      sessionOpenPrice,
      open24hPrice,
      change24hPct,
      direction,
      tickSeq,
      updatedAtMs: tick.tsMs,
      source: tick.source,
      history: nextHistory,
    },
  };
}

function parseTargetStrikePrice(question: string): number | undefined {
  const m = question.match(
    /(?:above|over|below|under|reach|hit|>|<|>=|<=)\s*\$?([\d,]+(?:\.\d+)?)\s*([kKmM])?/i
  );
  if (!m) return undefined;
  const raw = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(raw) || raw <= 0) return undefined;
  const suffix = (m[2] ?? "").toLowerCase();
  if (suffix === "k") return raw * 1_000;
  if (suffix === "m") return raw * 1_000_000;
  return raw;
}

export function detectMarketSpotBinding(
  market: Pick<KindredMarket, "id" | "question" | "category" | "lambLabel" | "wolfLabel">
): MarketSpotBinding | null {
  const q = market.question;
  const idLower = market.id.toLowerCase();

  // Head-to-head crypto sprints (e.g. SOL vs ETH 5m, BTC vs SOL 15m)
  const vsMatch = q.match(
    /\b(SOL|BTC|ETH|GOLD)\b[\s\S]{0,28}\b(?:outperform|beat|vs\.?)\b[\s\S]{0,28}\b(SOL|BTC|ETH|GOLD)\b/i
  );
  if (vsMatch) {
    const primary = vsMatch[1].toUpperCase() as LiveAssetSymbol;
    const secondary = vsMatch[2].toUpperCase() as LiveAssetSymbol;
    if (primary !== secondary) {
      return { primary, secondary };
    }
  }
  if (idLower.includes("sol-vs-eth")) {
    return { primary: "SOL", secondary: "ETH" };
  }
  if (idLower.includes("btc-vs-sol")) {
    return { primary: "BTC", secondary: "SOL" };
  }

  // Single-asset price target / crypto markets
  const targetPrice = parseTargetStrikePrice(q);
  if (/\b(?:BTC|Bitcoin)\b/i.test(q)) {
    return { primary: "BTC", targetPrice };
  }
  if (/\b(?:ETH|Ethereum)\b/i.test(q)) {
    return { primary: "ETH", targetPrice };
  }
  if (/\b(?:SOL|Solana)\b/i.test(q) && market.category !== "esports") {
    return { primary: "SOL", targetPrice };
  }
  if (/\b(?:GOLD|XAU)\b/i.test(q)) {
    return { primary: "GOLD", targetPrice };
  }
  return null;
}

/**
 * Computes real-time probability shift for head-to-head micro-sprints (e.g. SOL vs ETH)
 * using live relative session moves from real WebSocket ticks.
 */
export function computeLiveSprintYesProb(
  primary: LiveAssetTick | undefined,
  secondary: LiveAssetTick | undefined,
  baseYesProb: number
): number {
  const safeBase = Number.isFinite(baseYesProb)
    ? Math.min(0.95, Math.max(0.05, baseYesProb))
    : 0.5;
  if (!primary || !secondary) return safeBase;
  if (primary.sessionOpenPrice <= 0 || secondary.sessionOpenPrice <= 0) {
    return safeBase;
  }

  const pDeltaPct =
    ((primary.price - primary.sessionOpenPrice) / primary.sessionOpenPrice) * 100;
  const sDeltaPct =
    ((secondary.price - secondary.sessionOpenPrice) / secondary.sessionOpenPrice) *
    100;
  const spreadPct = pDeltaPct - sDeltaPct;

  // Smooth logistic mapping anchored at baseYesProb: +/-0.25% live relative move shifts ~10pp
  const baseLogit = Math.log(safeBase / (1 - safeBase));
  const nextLogit = baseLogit + spreadPct * 1.65;
  const prob = 1 / (1 + Math.exp(-nextLogit));
  return Math.min(0.95, Math.max(0.05, prob));
}

export function formatLiveSpotPrice(
  symbol: LiveAssetSymbol,
  price: number
): string {
  if (!Number.isFinite(price) || price <= 0) return "—";
  if (symbol === "BTC" || symbol === "ETH" || symbol === "GOLD") {
    return `$${price.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `$${price.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  })}`;
}
