import { NextResponse, connection, type NextRequest } from "next/server";
import {
  fetchOnchainPmAmmMarkets,
  type OnchainKindredMarket,
} from "@/lib/pm-amm-onchain";
import {
  PM_AMM_PROGRAM_ID,
  normalizeSolanaNetwork,
  type SolanaNetwork,
} from "@/lib/solana-config";

const CACHE_TTL_MS = 15_000;

interface OnchainMarketsPayload {
  markets: OnchainKindredMarket[];
  network: SolanaNetwork;
  programId: string;
  count: number;
  ok: boolean;
  updatedAt: string;
}

interface CacheEntry {
  expiresAt: number;
  payload: OnchainMarketsPayload;
}

const marketCache = new Map<SolanaNetwork, CacheEntry>();
const inFlightRequests = new Map<
  SolanaNetwork,
  Promise<OnchainMarketsPayload>
>();

async function loadOnchainMarkets(
  network: SolanaNetwork
): Promise<OnchainMarketsPayload> {
  const now = Date.now();
  const cached = marketCache.get(network);
  if (cached && cached.expiresAt > now) {
    return cached.payload;
  }

  const existing = inFlightRequests.get(network);
  if (existing) {
    return existing;
  }

  const promise = (async (): Promise<OnchainMarketsPayload> => {
    try {
      const markets = await fetchOnchainPmAmmMarkets(network);
      const payload: OnchainMarketsPayload = {
        markets,
        network,
        programId: PM_AMM_PROGRAM_ID,
        count: markets.length,
        ok: markets.length > 0,
        updatedAt: new Date().toISOString(),
      };
      // Only cache successful non-empty fetches; transient RPC outages retry immediately
      if (payload.ok) {
        marketCache.set(network, {
          expiresAt: Date.now() + CACHE_TTL_MS,
          payload,
        });
      }
      return payload;
    } catch {
      return {
        markets: [],
        network,
        programId: PM_AMM_PROGRAM_ID,
        count: 0,
        ok: false,
        updatedAt: new Date().toISOString(),
      };
    } finally {
      inFlightRequests.delete(network);
    }
  })();

  inFlightRequests.set(network, promise);
  return promise;
}

export async function GET(request: NextRequest) {
  await connection();
  const network = normalizeSolanaNetwork(
    request.nextUrl.searchParams.get("network")
  );
  const payload = await loadOnchainMarkets(network);

  return NextResponse.json(payload, {
    status: 200,
    headers: {
      "Cache-Control": payload.ok
        ? "s-maxage=15, stale-while-revalidate=30"
        : "no-store",
    },
  });
}
