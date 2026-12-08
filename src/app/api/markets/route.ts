import { NextResponse, connection } from "next/server";
import { INITIAL_MARKETS } from "@/data/markets";
import { getLiveMarketsPayload } from "@/lib/live-feeds";

export async function GET() {
  await connection();
  try {
    const payload = await getLiveMarketsPayload();
    const hasAnyLiveSource =
      payload.sources.espn.ok ||
      payload.sources.coingecko.ok ||
      payload.sources.esports.ok ||
      payload.sources.polymarket.ok;
    return NextResponse.json(payload, {
      status: 200,
      headers: {
        "Cache-Control": hasAnyLiveSource
          ? "s-maxage=20, stale-while-revalidate=40"
          : "no-store",
      },
    });
  } catch {
    const sanitizedFallback = INITIAL_MARKETS.map((m) => ({
      ...m,
      volumeUsdc: 0,
      tradersCount: 0,
      viewersCount: 0,
      recentFills: [],
    }));
    return NextResponse.json(
      {
        markets: sanitizedFallback,
        sources: {
          espn: { ok: false, count: 0 },
          coingecko: { ok: false, count: 0, mode: "fallback" as const },
          esports: { ok: false, count: 0 },
          polymarket: { ok: false, matched: 0 },
        },
        updatedAt: new Date().toISOString(),
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  }
}
