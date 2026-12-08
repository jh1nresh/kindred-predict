import { NextResponse, connection, type NextRequest } from "next/server";
import {
  ZAP_DEFAULT_MAX_ACCOUNTS,
  ZAP_DEFAULT_SLIPPAGE_BPS,
  extractJupiterRouteLabels,
  isValidSolanaPubkey,
  type JupiterQuoteResponse,
} from "@/lib/jupiter-zap";
import { MAINNET_USDC_MINT, USDC_DECIMALS } from "@/lib/solana-config";

const JUPITER_QUOTE_URL = "https://lite-api.jup.ag/swap/v1/quote";
const UPSTREAM_TIMEOUT_MS = 8_000;
const POSITIVE_INT_RE = /^[1-9]\d{0,24}$/;
const MICRO_UNIT = 10 ** USDC_DECIMALS;

function parseBoundedInt(
  raw: string | null,
  fallback: number,
  min: number,
  max: number
): number | null {
  if (raw === null || raw.trim() === "") return fallback;
  if (!/^\d+$/.test(raw.trim())) return null;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

export async function GET(request: NextRequest) {
  await connection();

  const params = request.nextUrl.searchParams;
  const inputMint = params.get("inputMint")?.trim() ?? "";
  const outputMint = params.get("outputMint")?.trim() || MAINNET_USDC_MINT;
  const amount = params.get("amount")?.trim() ?? "";

  if (!isValidSolanaPubkey(inputMint)) {
    return NextResponse.json(
      { ok: false, error: "Invalid or missing inputMint Solana address." },
      { status: 400 }
    );
  }
  if (!isValidSolanaPubkey(outputMint)) {
    return NextResponse.json(
      { ok: false, error: "Invalid outputMint Solana address." },
      { status: 400 }
    );
  }
  if (inputMint === outputMint) {
    return NextResponse.json(
      { ok: false, error: "inputMint and outputMint must be different." },
      { status: 400 }
    );
  }
  if (!POSITIVE_INT_RE.test(amount)) {
    return NextResponse.json(
      { ok: false, error: "amount must be a positive integer in token base units." },
      { status: 400 }
    );
  }

  const slippageBps = parseBoundedInt(
    params.get("slippageBps"),
    ZAP_DEFAULT_SLIPPAGE_BPS,
    1,
    5000
  );
  if (slippageBps === null) {
    return NextResponse.json(
      { ok: false, error: "slippageBps must be an integer between 1 and 5000." },
      { status: 400 }
    );
  }

  const maxAccounts = parseBoundedInt(
    params.get("maxAccounts"),
    ZAP_DEFAULT_MAX_ACCOUNTS,
    8,
    40
  );
  if (maxAccounts === null) {
    return NextResponse.json(
      { ok: false, error: "maxAccounts must be an integer between 8 and 40." },
      { status: 400 }
    );
  }

  const upstreamQs = new URLSearchParams({
    inputMint,
    outputMint,
    amount,
    slippageBps: String(slippageBps),
    maxAccounts: String(maxAccounts),
  });

  try {
    const res = await fetch(`${JUPITER_QUOTE_URL}?${upstreamQs.toString()}`, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: "no-store",
    });

    const data = (await res.json().catch(() => null)) as
      | (JupiterQuoteResponse & { error?: string; errorCode?: string })
      | null;

    if (!res.ok || !data || !data.outAmount) {
      return NextResponse.json(
        {
          ok: false,
          error:
            data?.error ||
            `Jupiter quote API returned HTTP ${res.status}.`,
        },
        { status: res.status >= 400 && res.status < 500 ? res.status : 502 }
      );
    }

    const outAmountNum = Number(data.outAmount);
    const outAmountUsdc =
      outputMint === MAINNET_USDC_MINT && Number.isFinite(outAmountNum)
        ? outAmountNum / MICRO_UNIT
        : null;
    const rawImpact = Number.parseFloat(String(data.priceImpactPct ?? "0"));
    const priceImpactPct = Number.isFinite(rawImpact)
      ? Math.max(0, Math.abs(rawImpact) * 100)
      : 0;

    return NextResponse.json(
      {
        ok: true,
        quote: data,
        outAmountUsdc,
        priceImpactPct,
        routeLabels: extractJupiterRouteLabels(data),
        maxAccounts,
        updatedAt: new Date().toISOString(),
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    return NextResponse.json(
      {
        ok: false,
        error: isTimeout
          ? "Jupiter quote request timed out."
          : "Unable to reach Jupiter quote API.",
      },
      { status: isTimeout ? 504 : 502 }
    );
  }
}
