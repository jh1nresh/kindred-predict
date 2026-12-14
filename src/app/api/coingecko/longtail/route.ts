import { NextResponse, connection } from "next/server";
import { fetchCoinGeckoLongTailScreener } from "@/lib/coingecko-analyst";

export async function GET() {
  await connection();
  try {
    const payload = await fetchCoinGeckoLongTailScreener();
    return NextResponse.json(payload, {
      status: 200,
      headers: {
        "Cache-Control": payload.ok
          ? "s-maxage=30, stale-while-revalidate=60"
          : "no-store",
      },
    });
  } catch {
    return NextResponse.json(
      {
        ok: false,
        mode: "fallback",
        updatedAt: new Date().toISOString(),
        endpointsUsed: [],
        summary: {
          screenedCount: 0,
          allowCount: 0,
          cautionCount: 0,
          avoidCount: 0,
          spoofedFilteredCount: 0,
          avgRealizedVolPct: 0,
        },
        assets: [],
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
}
