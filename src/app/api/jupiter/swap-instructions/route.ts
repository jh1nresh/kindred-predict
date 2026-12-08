import { NextResponse, connection, type NextRequest } from "next/server";
import {
  isValidSolanaPubkey,
  type JupiterQuoteResponse,
  type JupiterSwapInstructionsResponse,
} from "@/lib/jupiter-zap";

const JUPITER_SWAP_INSTRUCTIONS_URL =
  "https://lite-api.jup.ag/swap/v1/swap-instructions";
const UPSTREAM_TIMEOUT_MS = 10_000;
const POSITIVE_INT_RE = /^[1-9]\d{0,24}$/;

interface SwapInstructionsRequestBody {
  quoteResponse?: JupiterQuoteResponse;
  userPublicKey?: string;
  wrapAndUnwrapSol?: boolean;
  dynamicComputeUnitLimit?: boolean;
}

function isValidQuoteResponse(value: unknown): value is JupiterQuoteResponse {
  if (!value || typeof value !== "object") return false;
  const q = value as Record<string, unknown>;
  return (
    typeof q.inputMint === "string" &&
    isValidSolanaPubkey(q.inputMint) &&
    typeof q.outputMint === "string" &&
    isValidSolanaPubkey(q.outputMint) &&
    typeof q.inAmount === "string" &&
    POSITIVE_INT_RE.test(q.inAmount) &&
    typeof q.outAmount === "string" &&
    POSITIVE_INT_RE.test(q.outAmount)
  );
}

export async function POST(request: NextRequest) {
  await connection();

  let body: SwapInstructionsRequestBody;
  try {
    body = (await request.json()) as SwapInstructionsRequestBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const userPublicKey =
    typeof body?.userPublicKey === "string" ? body.userPublicKey.trim() : "";
  if (!isValidSolanaPubkey(userPublicKey)) {
    return NextResponse.json(
      { ok: false, error: "Invalid or missing userPublicKey Solana address." },
      { status: 400 }
    );
  }

  if (!isValidQuoteResponse(body?.quoteResponse)) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Invalid quoteResponse: must include valid inputMint, outputMint, inAmount, and outAmount.",
      },
      { status: 400 }
    );
  }

  try {
    const res = await fetch(JUPITER_SWAP_INSTRUCTIONS_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        quoteResponse: body.quoteResponse,
        userPublicKey,
        wrapAndUnwrapSol: body.wrapAndUnwrapSol ?? true,
        dynamicComputeUnitLimit: body.dynamicComputeUnitLimit ?? true,
      }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: "no-store",
    });

    const data = (await res.json().catch(() => null)) as
      | (JupiterSwapInstructionsResponse & { error?: string })
      | null;

    if (!res.ok || !data || !data.swapInstruction) {
      return NextResponse.json(
        {
          ok: false,
          error:
            data?.error ||
            `Jupiter swap-instructions API returned HTTP ${res.status}.`,
        },
        { status: res.status >= 400 && res.status < 500 ? res.status : 502 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        instructions: {
          tokenLedgerInstruction: data.tokenLedgerInstruction ?? null,
          computeBudgetInstructions: data.computeBudgetInstructions ?? [],
          setupInstructions: data.setupInstructions ?? [],
          swapInstruction: data.swapInstruction,
          cleanupInstruction: data.cleanupInstruction ?? null,
          otherInstructions: data.otherInstructions ?? [],
          addressLookupTableAddresses: data.addressLookupTableAddresses ?? [],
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
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    return NextResponse.json(
      {
        ok: false,
        error: isTimeout
          ? "Jupiter swap-instructions request timed out."
          : "Unable to reach Jupiter swap-instructions API.",
      },
      { status: isTimeout ? 504 : 502 }
    );
  }
}
