import { NextResponse, connection } from "next/server";
import {
  createOfflineEarnYieldsPayload,
  parseDeFiLlamaYieldAdapters,
  type DeFiLlamaPool,
  type EarnYieldsPayload,
} from "@/lib/earn-vault";

const DEFILLAMA_YIELDS_URL = "https://yields.llama.fi/pools";
const CACHE_TTL_MS = 120_000; // 2 minutes
const UPSTREAM_TIMEOUT_MS = 10_000;

interface CacheEntry {
  expiresAt: number;
  payload: EarnYieldsPayload;
}

let cachedEntry: CacheEntry | null = null;
let inFlightRequest: Promise<EarnYieldsPayload> | null = null;

async function loadEarnYields(): Promise<EarnYieldsPayload> {
  const now = Date.now();
  if (cachedEntry && cachedEntry.expiresAt > now) {
    return cachedEntry.payload;
  }

  if (inFlightRequest) {
    return inFlightRequest;
  }

  const promise = (async (): Promise<EarnYieldsPayload> => {
    try {
      const res = await fetch(DEFILLAMA_YIELDS_URL, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        cache: "no-store",
      });

      if (!res.ok) {
        return createOfflineEarnYieldsPayload(
          `DeFiLlama yields API returned HTTP ${res.status}.`
        );
      }

      const json = (await res.json().catch(() => null)) as {
        data?: DeFiLlamaPool[];
      } | null;

      if (!json || !Array.isArray(json.data)) {
        return createOfflineEarnYieldsPayload(
          "DeFiLlama yields API returned unexpected payload."
        );
      }

      const payload = parseDeFiLlamaYieldAdapters(
        json.data,
        new Date().toISOString()
      );

      // Only cache successful live parses; transient failures retry cleanly
      if (payload.live) {
        cachedEntry = {
          expiresAt: Date.now() + CACHE_TTL_MS,
          payload,
        };
      }

      return payload;
    } catch (err) {
      const isTimeout =
        err instanceof Error &&
        (err.name === "TimeoutError" || err.name === "AbortError");
      return createOfflineEarnYieldsPayload(
        isTimeout
          ? "DeFiLlama yields API timed out."
          : "Unable to reach DeFiLlama yields API."
      );
    } finally {
      inFlightRequest = null;
    }
  })();

  inFlightRequest = promise;
  return promise;
}

export async function GET() {
  await connection();
  const payload = await loadEarnYields();

  return NextResponse.json(payload, {
    status: 200,
    headers: {
      "Cache-Control": payload.live
        ? "s-maxage=120, stale-while-revalidate=300"
        : "no-store",
    },
  });
}
