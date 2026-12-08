import { NextRequest, NextResponse, connection } from "next/server";
import { normalizeSolanaNetwork } from "@/lib/solana-config";

const ALLOWED_RPC_METHODS = new Set<string>([
  "getBalance",
  "getTokenAccountsByOwner",
  "getParsedTokenAccountsByOwner",
  "getAccountInfo",
  "getMultipleAccounts",
  "getLatestBlockhash",
  "getSignatureStatuses",
  "simulateTransaction",
  "sendTransaction",
  "getFeeForMessage",
  "getMinimumBalanceForRentExemption",
  "getTokenSupply",
  "getTokenAccountBalance",
  "getEpochInfo",
  "getSlot",
]);

const MAINNET_PUBLIC_RPCS = [
  "https://solana-rpc.publicnode.com",
  "https://api.mainnet-beta.solana.com",
] as const;

const DEVNET_PUBLIC_RPCS = ["https://api.devnet.solana.com"] as const;

const MAX_BODY_BYTES = 64 * 1024;
const UPSTREAM_TIMEOUT_MS = 8_000;

function getUpstreamEndpoints(network: "mainnet" | "devnet"): string[] {
  const candidates =
    network === "devnet"
      ? [process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC?.trim(), ...DEVNET_PUBLIC_RPCS]
      : [
          process.env.SOLANA_RPC_URL?.trim(),
          process.env.NEXT_PUBLIC_SOLANA_MAINNET_RPC?.trim(),
          ...MAINNET_PUBLIC_RPCS,
        ];

  const deduped: string[] = [];
  for (const raw of candidates) {
    if (!raw || !/^https?:\/\//i.test(raw)) continue;
    if (raw.includes("/api/rpc/solana")) continue;
    if (!deduped.includes(raw)) deduped.push(raw);
  }
  return deduped;
}

export async function POST(request: NextRequest) {
  await connection();

  const network = normalizeSolanaNetwork(
    request.nextUrl.searchParams.get("network")
  );

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Invalid JSON-RPC request body" },
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (!rawBody || rawBody.length > MAX_BODY_BYTES) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "JSON-RPC payload empty or too large" },
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Malformed JSON-RPC payload" },
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    typeof (parsed as { method?: unknown }).method !== "string"
  ) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid JSON-RPC request object" },
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const rpcReq = parsed as {
    jsonrpc?: string;
    id?: string | number | null;
    method: string;
    params?: unknown;
  };

  if (!ALLOWED_RPC_METHODS.has(rpcReq.method)) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: rpcReq.id ?? null,
        error: {
          code: -32601,
          message: `Method ${rpcReq.method} is not allowlisted`,
        },
      },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  const endpoints = getUpstreamEndpoints(network);
  let lastStatus = 502;
  let lastError = "Solana RPC upstream unavailable";

  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      const upstream = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: rawBody,
        cache: "no-store",
        signal: controller.signal,
      });

      if (
        upstream.status === 403 ||
        upstream.status === 429 ||
        upstream.status >= 500
      ) {
        lastStatus = upstream.status === 429 ? 429 : 502;
        lastError = `Upstream RPC HTTP ${upstream.status}`;
        continue;
      }

      const text = await upstream.text();
      return new NextResponse(text, {
        status: upstream.status,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    } catch (err) {
      lastStatus =
        err instanceof Error && err.name === "AbortError" ? 504 : 502;
      lastError =
        err instanceof Error ? err.message : "Solana RPC network failure";
    } finally {
      clearTimeout(timer);
    }
  }

  return NextResponse.json(
    {
      jsonrpc: "2.0",
      id: rpcReq.id ?? null,
      error: { code: -32000, message: lastError },
    },
    { status: lastStatus, headers: { "Cache-Control": "no-store" } }
  );
}
