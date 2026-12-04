import { NextRequest, NextResponse } from "next/server";
import type { EspnLeague, EspnSport } from "@/data/markets";
import { fetchEspnGameSummary } from "@/lib/live-feeds";

const ALLOWED_SPORTS = new Set<EspnSport>(["basketball", "hockey", "football"]);
const ALLOWED_LEAGUES = new Set<EspnLeague>(["nba", "nhl", "nfl"]);
const VALID_PAIRINGS: Record<EspnSport, EspnLeague> = {
  basketball: "nba",
  hockey: "nhl",
  football: "nfl",
};
const EVENT_ID_RE = /^\d+$/;

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const sportParam = searchParams.get("sport")?.trim().toLowerCase() ?? "";
  const leagueParam = searchParams.get("league")?.trim().toLowerCase() ?? "";
  const eventParam = searchParams.get("event")?.trim() ?? "";

  if (
    !ALLOWED_SPORTS.has(sportParam as EspnSport) ||
    !ALLOWED_LEAGUES.has(leagueParam as EspnLeague) ||
    VALID_PAIRINGS[sportParam as EspnSport] !== leagueParam ||
    !EVENT_ID_RE.test(eventParam)
  ) {
    return NextResponse.json(
      {
        error:
          "Invalid query parameters. Expected sport in {basketball, hockey, football}, matching league in {nba, nhl, nfl}, and numeric event ID.",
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
          "Cache-Control": "s-maxage=15, stale-while-revalidate=30",
        },
      }
    );
  }
}
