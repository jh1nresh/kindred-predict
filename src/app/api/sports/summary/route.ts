import { NextRequest, NextResponse, connection } from "next/server";
import type { EspnLeague, EspnSport } from "@/data/markets";
import { fetchEspnGameSummary } from "@/lib/live-feeds";

const VALID_PAIRINGS: Record<EspnSport, Set<EspnLeague>> = {
  basketball: new Set<EspnLeague>(["nba"]),
  hockey: new Set<EspnLeague>(["nhl"]),
  football: new Set<EspnLeague>(["nfl"]),
  soccer: new Set<EspnLeague>(["eng.1", "esp.1", "ita.1", "ger.1", "fra.1"]),
};
const EVENT_ID_RE = /^\d+$/;

export async function GET(request: NextRequest) {
  await connection();
  const { searchParams } = new URL(request.url);
  const sportParam = searchParams.get("sport")?.trim().toLowerCase() ?? "";
  const leagueParam = searchParams.get("league")?.trim().toLowerCase() ?? "";
  const eventParam = searchParams.get("event")?.trim() ?? "";

  const allowedForSport = VALID_PAIRINGS[sportParam as EspnSport];
  if (
    !allowedForSport ||
    !allowedForSport.has(leagueParam as EspnLeague) ||
    !EVENT_ID_RE.test(eventParam)
  ) {
    return NextResponse.json(
      {
        error:
          "Invalid query parameters. Expected valid ESPN sport/league pairing and numeric event ID.",
      },
      { status: 400 }
    );
  }

  try {
    const summary = await fetchEspnGameSummary(
      sportParam as EspnSport,
      leagueParam as EspnLeague,
      eventParam
    );
    return NextResponse.json(summary, {
      status: 200,
      headers: {
        "Cache-Control": "s-maxage=15, stale-while-revalidate=30",
      },
    });
  } catch {
    return NextResponse.json(
      {
        plays: [],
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
