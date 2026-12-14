import { NextRequest, NextResponse, connection } from "next/server";
import {
  fetchCoinGeckoWalletPortfolio,
  isValidSolanaAddress,
} from "@/lib/coingecko-analyst";

export async function GET(request: NextRequest) {
  await connection();
  const address = request.nextUrl.searchParams.get("address")?.trim() ?? "";

  if (!isValidSolanaAddress(address)) {
    return NextResponse.json(
      {
        ok: false,
        mode: "unavailable",
        address,
        updatedAt: new Date().toISOString(),
        totalValueUsd: 0,
        holdingsCount: 0,
        totalRealizedPnlUsd: null,
        totalUnrealizedPnlUsd: null,
        holdings: [],
        endpointsUsed: [],
        error: "Valid Solana wallet address required",
      },
      {
        status: 400,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }

  try {
    const payload = await fetchCoinGeckoWalletPortfolio(address);
    return NextResponse.json(payload, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      {
        ok: false,
        mode: "unavailable",
        address,
        updatedAt: new Date().toISOString(),
        totalValueUsd: 0,
        holdingsCount: 0,
        totalRealizedPnlUsd: null,
        totalUnrealizedPnlUsd: null,
        holdings: [],
        endpointsUsed: [],
        error: "CoinGecko wallet lookup failed",
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
}
