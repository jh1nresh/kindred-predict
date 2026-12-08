import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddress,
} from "@solana/spl-token";
import {
  DEVNET_USDC_MINT,
  MAINNET_USDC_MINT,
  PM_AMM_SWAP_FEE_BPS,
  USDC_DECIMALS,
  getSolanaClusterConfig,
  shortenAddress,
  type SolanaNetwork,
} from "@/lib/solana-config";

export const WRAPPED_SOL_MINT =
  "So11111111111111111111111111111111111111112" as const;
export const ZAP_DEFAULT_MAX_ACCOUNTS = 28 as const;
export const ZAP_DEFAULT_SLIPPAGE_BPS = 50 as const;

const MICRO_UNIT = 10 ** USDC_DECIMALS;
const DEFAULT_COMPUTE_UNIT_LIMIT = 400_000;
const HEAVY_COMPUTE_UNIT_LIMIT = 1_400_000;
const BASE58_PUBKEY_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const POSITIVE_INT_STR_RE = /^[1-9]\d{0,24}$/;

export interface ZapTokenInfo {
  symbol: string;
  name: string;
  mint: string;
  decimals: number;
  isNativeSol?: boolean;
  isStablecoin?: boolean;
}

export const ZAP_PRESET_TOKENS: readonly ZapTokenInfo[] = [
  {
    symbol: "USDC",
    name: "USD Coin",
    mint: MAINNET_USDC_MINT,
    decimals: 6,
    isStablecoin: true,
  },
  {
    symbol: "SOL",
    name: "Solana",
    mint: WRAPPED_SOL_MINT,
    decimals: 9,
    isNativeSol: true,
  },
  {
    symbol: "JitoSOL",
    name: "Jito Staked SOL",
    mint: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn",
    decimals: 9,
  },
  {
    symbol: "JUP",
    name: "Jupiter",
    mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    decimals: 6,
  },
  {
    symbol: "BONK",
    name: "Bonk",
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    decimals: 5,
  },
  {
    symbol: "WIF",
    name: "dogwifhat",
    mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    decimals: 6,
  },
] as const;

const PRESET_BY_MINT = new Map<string, ZapTokenInfo>(
  ZAP_PRESET_TOKENS.map((t) => [t.mint, t])
);

const PRESET_ORDER = new Map<string, number>(
  ZAP_PRESET_TOKENS.map((t, idx) => [t.mint, idx])
);

export interface WalletSplTokenBalance {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  rawAmount: string;
  uiAmount: number;
  isNativeSol: boolean;
  isPreset: boolean;
  tokenProgram: "native" | "spl-token" | "spl-token-2022";
}

export interface JupiterRoutePlanStep {
  swapInfo?: {
    ammKey?: string;
    label?: string;
    inputMint?: string;
    outputMint?: string;
    inAmount?: string;
    outAmount?: string;
    feeAmount?: string;
    feeMint?: string;
  };
  percent?: number;
}

export interface JupiterQuoteResponse {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  otherAmountThreshold?: string;
  swapMode?: string;
  slippageBps?: number;
  priceImpactPct?: string | number;
  routePlan?: JupiterRoutePlanStep[];
  contextSlot?: number;
  swapUsdValue?: string;
}

export interface SerializedJupiterAccountMeta {
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}

export interface SerializedJupiterInstruction {
  programId: string;
  accounts: SerializedJupiterAccountMeta[];
  data: string; // base64
}

export interface JupiterSwapInstructionsResponse {
  tokenLedgerInstruction?: SerializedJupiterInstruction | null;
  computeBudgetInstructions?: SerializedJupiterInstruction[];
  setupInstructions?: SerializedJupiterInstruction[];
  swapInstruction: SerializedJupiterInstruction;
  cleanupInstruction?: SerializedJupiterInstruction | null;
  otherInstructions?: SerializedJupiterInstruction[];
  addressLookupTableAddresses?: string[];
}

export interface QuoteAnyTokenZapParams {
  inputMint: string;
  inputAmountRaw: string | bigint | number;
  inputDecimals: number;
  network: SolanaNetwork;
  slippageBps?: number;
  maxAccounts?: number;
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface AnyTokenZapQuote {
  inputMint: string;
  outputMint: string;
  inputAmountRaw: string;
  inputUiAmount: number;
  estimatedUsdcOut: number;
  minUsdcOut: number;
  minUsdcOutMicro: number;
  effectiveRateUsdcPerToken: number;
  priceImpactPct: number;
  routeLabels: string[];
  slippageBps: number;
  isDirectUsdc: boolean;
  canExecuteAtomicZap: boolean;
  network: SolanaNetwork;
  networkNote: string | null;
  quoteResponse: JupiterQuoteResponse | null;
}

export interface BuildAtomicJupiterZapParams {
  network: SolanaNetwork;
  userPubkey: string;
  inputMint: string;
  inputAmountRaw: string | bigint | number;
  marketPda: string;
  side: "YES" | "NO";
  slippageBps?: number;
  maxAccounts?: number;
  quoteResponse?: JupiterQuoteResponse;
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
  connection?: Connection;
}

export interface BuiltAtomicJupiterZapTransaction {
  transaction: VersionedTransaction;
  marketPda: string;
  side: "YES" | "NO";
  inputMint: string;
  inputAmountRaw: string;
  estimatedUsdcIn: number;
  minUsdcIn: number;
  minUsdcInMicro: number;
  estimatedSharesOut: number;
  minSharesOut: number;
  minSharesOutMicro: number;
  routeLabels: string[];
  lookupTableCount: number;
  computeUnitLimit: number;
}

export function isValidSolanaPubkey(value: string): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!BASE58_PUBKEY_RE.test(trimmed)) return false;
  try {
    new PublicKey(trimmed);
    return true;
  } catch {
    return false;
  }
}

export function isDirectCollateralMint(
  mint: string,
  network: SolanaNetwork
): boolean {
  const trimmed = mint.trim();
  if (trimmed === MAINNET_USDC_MINT) return true;
  if (network === "devnet" && trimmed === DEVNET_USDC_MINT) return true;
  return false;
}

function normalizeRawAmountString(
  raw: string | bigint | number
): string {
  if (typeof raw === "bigint") {
    if (raw <= BigInt(0)) return "0";
    return raw.toString(10);
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return "0";
    return Math.floor(raw).toString(10);
  }
  const trimmed = raw.trim();
  if (!POSITIVE_INT_STR_RE.test(trimmed)) return "0";
  return trimmed;
}

/**
 * Converts a decimal human UI token amount (e.g. `1.25` SOL) into integer base-unit string
 * (`"1250000000"`) without float precision artifacts.
 */
export function toTokenRawAmount(uiAmount: number, decimals: number): string {
  if (!Number.isFinite(uiAmount) || uiAmount <= 0 || uiAmount >= 1e15) {
    return "0";
  }
  const safeDec = Math.min(18, Math.max(0, Math.floor(decimals)));
  const fixed = uiAmount.toFixed(safeDec);
  if (!/^\d+(?:\.\d+)?$/.test(fixed)) return "0";
  const [wholePart = "0", fracPart = ""] = fixed.split(".");
  const paddedFrac = fracPart.padEnd(safeDec, "0").slice(0, safeDec);
  const combined = `${wholePart}${paddedFrac}`.replace(/^0+/, "");
  return combined || "0";
}

export function fromTokenRawAmount(
  rawAmount: string | bigint,
  decimals: number
): number {
  const safeDec = Math.min(18, Math.max(0, Math.floor(decimals)));
  const rawStr =
    typeof rawAmount === "bigint" ? rawAmount.toString(10) : rawAmount.trim();
  if (!/^\d+$/.test(rawStr)) return 0;
  const parsed = Number(rawStr) / 10 ** safeDec;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function extractJupiterRouteLabels(
  quote: JupiterQuoteResponse | null | undefined
): string[] {
  if (!quote || !Array.isArray(quote.routePlan)) return [];
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const step of quote.routePlan) {
    const label = step?.swapInfo?.label?.trim();
    if (label && !seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels;
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return Uint8Array.from(Buffer.from(base64, "base64"));
  }
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function deserializeJupiterInstruction(
  raw: SerializedJupiterInstruction
): TransactionInstruction {
  if (!raw || !isValidSolanaPubkey(raw.programId)) {
    throw new Error("Invalid serialized Jupiter instruction programId.");
  }
  return new TransactionInstruction({
    programId: new PublicKey(raw.programId),
    keys: (raw.accounts ?? []).map((acc) => ({
      pubkey: new PublicKey(acc.pubkey),
      isSigner: Boolean(acc.isSigner),
      isWritable: Boolean(acc.isWritable),
    })),
    data: Buffer.from(decodeBase64ToBytes(raw.data)),
  });
}

/**
 * Reads native SOL plus ALL SPL & Token-2022 tokens with non-zero balance in the connected wallet.
 */
export async function fetchWalletSplTokens(
  ownerPubkey: string,
  network: SolanaNetwork,
  connection?: Connection
): Promise<WalletSplTokenBalance[]> {
  if (!isValidSolanaPubkey(ownerPubkey)) {
    throw new Error("Invalid Solana wallet address.");
  }

  const conn =
    connection ??
    new Connection(getSolanaClusterConfig(network).rpcUrl, "confirmed");
  const ownerPk = new PublicKey(ownerPubkey);

  const [lamportsRes, splRes, token2022Res] = await Promise.allSettled([
    conn.getBalance(ownerPk, "confirmed"),
    conn.getParsedTokenAccountsByOwner(ownerPk, {
      programId: TOKEN_PROGRAM_ID,
    }),
    conn.getParsedTokenAccountsByOwner(ownerPk, {
      programId: TOKEN_2022_PROGRAM_ID,
    }),
  ]);

  const byMint = new Map<
    string,
    {
      mint: string;
      decimals: number;
      rawAmount: bigint;
      isNativeSol: boolean;
      tokenProgram: "native" | "spl-token" | "spl-token-2022";
    }
  >();

  if (lamportsRes.status === "fulfilled" && lamportsRes.value > 0) {
    byMint.set(WRAPPED_SOL_MINT, {
      mint: WRAPPED_SOL_MINT,
      decimals: 9,
      rawAmount: BigInt(lamportsRes.value),
      isNativeSol: true,
      tokenProgram: "native",
    });
  }

  const ingestParsedAccounts = (
    res: PromiseSettledResult<
      Awaited<ReturnType<Connection["getParsedTokenAccountsByOwner"]>>
    >,
    tokenProgram: "spl-token" | "spl-token-2022"
  ) => {
    if (res.status !== "fulfilled") return;
    for (const item of res.value.value) {
      const info = (
        item.account.data as {
          parsed?: {
            info?: {
              mint?: string;
              tokenAmount?: {
                amount?: string;
                decimals?: number;
              };
            };
          };
        }
      )?.parsed?.info;

      const mint = info?.mint;
      const amountStr = info?.tokenAmount?.amount;
      const decimals = info?.tokenAmount?.decimals;
      if (!mint || !amountStr || typeof decimals !== "number") continue;
      if (!/^\d+$/.test(amountStr)) continue;

      const raw = BigInt(amountStr);
      if (raw <= BigInt(0)) continue;

      const existing = byMint.get(mint);
      if (existing) {
        existing.rawAmount += raw;
      } else {
        byMint.set(mint, {
          mint,
          decimals,
          rawAmount: raw,
          isNativeSol: false,
          tokenProgram,
        });
      }
    }
  };

  ingestParsedAccounts(splRes, "spl-token");
  ingestParsedAccounts(token2022Res, "spl-token-2022");

  const tokens: WalletSplTokenBalance[] = [];
  for (const entry of byMint.values()) {
    const preset = PRESET_BY_MINT.get(entry.mint);
    const isDevnetMusdc =
      network === "devnet" && entry.mint === DEVNET_USDC_MINT;
    const symbol = isDevnetMusdc
      ? "mUSDC"
      : preset?.symbol ?? shortenAddress(entry.mint, 3);
    const name = isDevnetMusdc
      ? "Devnet mUSDC"
      : preset?.name ?? `SPL Token (${shortenAddress(entry.mint, 4)})`;

    tokens.push({
      mint: entry.mint,
      symbol,
      name,
      decimals: entry.decimals,
      rawAmount: entry.rawAmount.toString(10),
      uiAmount: fromTokenRawAmount(entry.rawAmount, entry.decimals),
      isNativeSol: entry.isNativeSol,
      isPreset: Boolean(preset) || isDevnetMusdc,
      tokenProgram: entry.tokenProgram,
    });
  }

  return tokens.toSorted((a, b) => {
    const aOrder =
      network === "devnet" && a.mint === DEVNET_USDC_MINT
        ? -1
        : (PRESET_ORDER.get(a.mint) ?? Number.POSITIVE_INFINITY);
    const bOrder =
      network === "devnet" && b.mint === DEVNET_USDC_MINT
        ? -1
        : (PRESET_ORDER.get(b.mint) ?? Number.POSITIVE_INFINITY);
    if (aOrder !== bOrder) return aOrder - bOrder;
    if (b.uiAmount !== a.uiAmount) return b.uiAmount - a.uiAmount;
    return a.mint.localeCompare(b.mint);
  });
}

/**
 * Quotes converting ANY SPL token (or SOL) to Mainnet USDC via Kindred's `/api/jupiter/quote` proxy.
 * Works on both Mainnet (full atomic execution) and Devnet (live Mainnet quote preview with explicit network note).
 */
export async function quoteAnyTokenZap(
  params: QuoteAnyTokenZapParams
): Promise<AnyTokenZapQuote> {
  const {
    inputMint,
    inputDecimals,
    network,
    slippageBps = ZAP_DEFAULT_SLIPPAGE_BPS,
    maxAccounts = ZAP_DEFAULT_MAX_ACCOUNTS,
    apiBaseUrl = "",
    fetchImpl = fetch,
  } = params;

  const cleanMint = inputMint.trim();
  if (!isValidSolanaPubkey(cleanMint)) {
    throw new Error("Invalid input token mint address.");
  }

  const rawAmountStr = normalizeRawAmountString(params.inputAmountRaw);
  const inputUiAmount = fromTokenRawAmount(rawAmountStr, inputDecimals);
  const safeSlippage = Math.min(5000, Math.max(1, Math.floor(slippageBps)));
  const safeMaxAccounts = Math.min(40, Math.max(8, Math.floor(maxAccounts)));

  if (rawAmountStr === "0" || inputUiAmount <= 0) {
    throw new Error("Input token amount must be greater than zero.");
  }

  if (isDirectCollateralMint(cleanMint, network)) {
    const usdcMicro = Math.max(1, Math.floor(inputUiAmount * MICRO_UNIT));
    const usdcUi = usdcMicro / MICRO_UNIT;
    return {
      inputMint: cleanMint,
      outputMint: cleanMint,
      inputAmountRaw: rawAmountStr,
      inputUiAmount,
      estimatedUsdcOut: usdcUi,
      minUsdcOut: usdcUi,
      minUsdcOutMicro: usdcMicro,
      effectiveRateUsdcPerToken: 1,
      priceImpactPct: 0,
      routeLabels: [network === "devnet" ? "Direct mUSDC" : "Direct USDC"],
      slippageBps: 0,
      isDirectUsdc: true,
      canExecuteAtomicZap: true,
      network,
      networkNote: null,
      quoteResponse: null,
    };
  }

  const qs = new URLSearchParams({
    inputMint: cleanMint,
    outputMint: MAINNET_USDC_MINT,
    amount: rawAmountStr,
    slippageBps: String(safeSlippage),
    maxAccounts: String(safeMaxAccounts),
  });

  const base = apiBaseUrl.replace(/\/$/, "");
  const res = await fetchImpl(`${base}/api/jupiter/quote?${qs.toString()}`, {
    method: "GET",
    headers: { accept: "application/json" },
  });

  const body = (await res.json().catch(() => null)) as {
    ok?: boolean;
    error?: string;
    quote?: JupiterQuoteResponse;
  } | null;

  if (!res.ok || !body?.ok || !body.quote) {
    throw new Error(
      body?.error || `Jupiter quote request failed with HTTP ${res.status}.`
    );
  }

  const quote = body.quote;
  const outAmountMicro = Number(quote.outAmount);
  const minOutMicro = Number(quote.otherAmountThreshold ?? quote.outAmount);
  if (!Number.isFinite(outAmountMicro) || outAmountMicro <= 0) {
    throw new Error("Jupiter returned an empty USDC output quote.");
  }

  const estimatedUsdcOut = outAmountMicro / MICRO_UNIT;
  const minUsdcOutMicro =
    Number.isFinite(minOutMicro) && minOutMicro > 0
      ? Math.floor(minOutMicro)
      : Math.floor(outAmountMicro * (1 - safeSlippage / 10_000));
  const minUsdcOut = minUsdcOutMicro / MICRO_UNIT;

  const rawImpact = Number.parseFloat(String(quote.priceImpactPct ?? "0"));
  const priceImpactPct = Number.isFinite(rawImpact)
    ? Math.max(0, Math.abs(rawImpact) * 100)
    : 0;
  const effectiveRateUsdcPerToken =
    inputUiAmount > 0 ? estimatedUsdcOut / inputUiAmount : 0;

  return {
    inputMint: cleanMint,
    outputMint: MAINNET_USDC_MINT,
    inputAmountRaw: rawAmountStr,
    inputUiAmount,
    estimatedUsdcOut,
    minUsdcOut,
    minUsdcOutMicro,
    effectiveRateUsdcPerToken,
    priceImpactPct,
    routeLabels: extractJupiterRouteLabels(quote),
    slippageBps: safeSlippage,
    isDirectUsdc: false,
    canExecuteAtomicZap: network === "mainnet",
    network,
    networkNote:
      network === "devnet"
        ? "Devnet pools settle in mUSDC — switch to Mainnet for live atomic Jupiter Zap. Showing live Mainnet quote preview."
        : null,
    quoteResponse: quote,
  };
}

/**
 * Pure helper that merges Jupiter swap instructions + missing $PREDICT ATA setups + $PREDICT swap
 * into a single deduplicated VersionedTransaction (`MessageV0`) with Address Lookup Tables.
 */
export function assembleAtomicJupiterZapTransaction(params: {
  payerKey: PublicKey;
  recentBlockhash: string;
  jupiterInstructions: JupiterSwapInstructionsResponse;
  predictAtaIxs: TransactionInstruction[];
  predictSwapIx: TransactionInstruction;
  lookupTableAccounts: AddressLookupTableAccount[];
  computeUnitLimit?: number;
}): VersionedTransaction {
  const computeUnitLimit = Math.min(
    HEAVY_COMPUTE_UNIT_LIMIT,
    Math.max(
      DEFAULT_COMPUTE_UNIT_LIMIT,
      params.computeUnitLimit ?? HEAVY_COMPUTE_UNIT_LIMIT
    )
  );

  const instructions: TransactionInstruction[] = [];

  // 1. Deduplicated Compute Budget: emit single SetComputeUnitLimit(CU.HEAVY) + preserve Jupiter priority fee if present
  instructions.push(
    ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnitLimit })
  );

  for (const rawCb of params.jupiterInstructions.computeBudgetInstructions ?? []) {
    const ix = deserializeJupiterInstruction(rawCb);
    const isComputeBudget = ix.programId.equals(ComputeBudgetProgram.programId);
    // Discriminator byte 2 = SetComputeUnitLimit (skip duplicate); byte 3 = SetComputeUnitPrice (keep)
    if (isComputeBudget && ix.data.length > 0 && ix.data[0] === 2) {
      continue;
    }
    instructions.push(ix);
  }

  // 2. Track ATA addresses already created by Jupiter setupInstructions to avoid redundant setup ixs
  const createdAtaKeys = new Set<string>();
  for (const rawSetup of params.jupiterInstructions.setupInstructions ?? []) {
    const ix = deserializeJupiterInstruction(rawSetup);
    if (
      ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID) &&
      ix.keys.length >= 2
    ) {
      createdAtaKeys.add(ix.keys[1].pubkey.toBase58());
    }
    instructions.push(ix);
  }

  if (params.jupiterInstructions.tokenLedgerInstruction) {
    instructions.push(
      deserializeJupiterInstruction(
        params.jupiterInstructions.tokenLedgerInstruction
      )
    );
  }

  // 3. Append missing $PREDICT ATA instructions not already created by Jupiter
  for (const ataIx of params.predictAtaIxs) {
    const ataKey =
      ataIx.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID) &&
      ataIx.keys.length >= 2
        ? ataIx.keys[1].pubkey.toBase58()
        : null;
    if (ataKey && createdAtaKeys.has(ataKey)) continue;
    if (ataKey) createdAtaKeys.add(ataKey);
    instructions.push(ataIx);
  }

  // 4. Jupiter swap instruction (inputMint -> USDC)
  instructions.push(
    deserializeJupiterInstruction(params.jupiterInstructions.swapInstruction)
  );

  // 5. Jupiter cleanup & other instructions (e.g. close temporary wSOL account)
  if (params.jupiterInstructions.cleanupInstruction) {
    instructions.push(
      deserializeJupiterInstruction(
        params.jupiterInstructions.cleanupInstruction
      )
    );
  }
  for (const rawOther of params.jupiterInstructions.otherInstructions ?? []) {
    instructions.push(deserializeJupiterInstruction(rawOther));
  }

  // 6. $PREDICT pm-AMM swap instruction (USDC -> YES/NO outcome shares)
  instructions.push(params.predictSwapIx);

  const messageV0 = new TransactionMessage({
    payerKey: params.payerKey,
    recentBlockhash: params.recentBlockhash,
    instructions,
  }).compileToV0Message(params.lookupTableAccounts);

  return new VersionedTransaction(messageV0);
}

/**
 * Builds ONE atomic Solana VersionedTransaction combining:
 *   Jupiter Swap (ANY SPL token or SOL -> Mainnet USDC) + Address Lookup Tables + $PREDICT pm-AMM Swap.
 *
 * Strictly requires `network === "mainnet"` because Jupiter liquidity routes settle in Mainnet USDC;
 * on Devnet, cleanly throws an informative message explaining Devnet uses mUSDC directly.
 */
export async function buildAtomicJupiterZapTransaction(
  params: BuildAtomicJupiterZapParams
): Promise<BuiltAtomicJupiterZapTransaction> {
  const {
    network,
    userPubkey,
    inputMint,
    marketPda,
    side,
    slippageBps = ZAP_DEFAULT_SLIPPAGE_BPS,
    maxAccounts = ZAP_DEFAULT_MAX_ACCOUNTS,
    apiBaseUrl = "",
    fetchImpl = fetch,
    connection,
  } = params;

  if (network !== "mainnet") {
    throw new Error(
      "Devnet $PREDICT pools settle directly in mUSDC. Switch to Solana Mainnet for live atomic Jupiter Zap execution."
    );
  }

  const cleanMint = inputMint.trim();
  if (!isValidSolanaPubkey(cleanMint)) {
    throw new Error("Invalid input token mint address.");
  }
  if (cleanMint === MAINNET_USDC_MINT) {
    throw new Error(
      "Input token is already USDC — use standard buildSwapTransaction without Jupiter Zap."
    );
  }
  if (!isValidSolanaPubkey(userPubkey)) {
    throw new Error("Invalid user wallet public key.");
  }
  if (!isValidSolanaPubkey(marketPda)) {
    throw new Error("Invalid $PREDICT market PDA.");
  }

  const rawAmountStr = normalizeRawAmountString(params.inputAmountRaw);
  if (rawAmountStr === "0") {
    throw new Error("Zap input amount must be greater than zero.");
  }

  const safeSlippage = Math.min(5000, Math.max(1, Math.floor(slippageBps)));
  const safeMaxAccounts = Math.min(40, Math.max(8, Math.floor(maxAccounts)));
  const base = apiBaseUrl.replace(/\/$/, "");

  // 1. Obtain Jupiter quote (use caller-provided quote if matching, otherwise fetch fresh)
  let quoteResponse = params.quoteResponse;
  if (
    !quoteResponse ||
    quoteResponse.inputMint !== cleanMint ||
    quoteResponse.outputMint !== MAINNET_USDC_MINT ||
    quoteResponse.inAmount !== rawAmountStr
  ) {
    const qs = new URLSearchParams({
      inputMint: cleanMint,
      outputMint: MAINNET_USDC_MINT,
      amount: rawAmountStr,
      slippageBps: String(safeSlippage),
      maxAccounts: String(safeMaxAccounts),
    });
    const quoteRes = await fetchImpl(`${base}/api/jupiter/quote?${qs.toString()}`);
    const quoteBody = (await quoteRes.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      quote?: JupiterQuoteResponse;
    } | null;
    if (!quoteRes.ok || !quoteBody?.ok || !quoteBody.quote) {
      throw new Error(
        quoteBody?.error ||
          `Failed to fetch Jupiter quote (HTTP ${quoteRes.status}).`
      );
    }
    quoteResponse = quoteBody.quote;
  }

  const outAmountMicro = Number(quoteResponse.outAmount);
  const thresholdMicro = Number(
    quoteResponse.otherAmountThreshold ?? quoteResponse.outAmount
  );
  const minUsdcInMicro =
    Number.isFinite(thresholdMicro) && thresholdMicro > 0
      ? Math.floor(thresholdMicro)
      : Math.floor(outAmountMicro * (1 - safeSlippage / 10_000));

  if (!Number.isFinite(minUsdcInMicro) || minUsdcInMicro <= 0) {
    throw new Error("Jupiter quote produced zero minimum USDC output.");
  }

  const [{ CU, PROTOCOL_DAO }, { estimateSwapOutput, i80f48ToNumber }, { createReadOnlyPmAmmClient, createSolanaConnection }] =
    await Promise.all([
      import("@pm-amm/sdk"),
      import("@pm-amm/sdk/math"),
      import("@/lib/pm-amm-onchain"),
    ]);

  const conn = connection ?? createSolanaConnection("mainnet");
  const client = createReadOnlyPmAmmClient("mainnet", conn);
  const signerPk = new PublicKey(userPubkey);
  const marketPk = new PublicKey(marketPda);

  // 2. Fetch Jupiter swap instructions & on-chain $PREDICT market in parallel
  const [swapIxRes, market] = await Promise.all([
    fetchImpl(`${base}/api/jupiter/swap-instructions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        quoteResponse,
        userPublicKey: signerPk.toBase58(),
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
      }),
    }),
    client.fetchMarket(marketPk),
  ]);

  const swapIxBody = (await swapIxRes.json().catch(() => null)) as {
    ok?: boolean;
    error?: string;
    instructions?: JupiterSwapInstructionsResponse;
  } | null;

  if (!swapIxRes.ok || !swapIxBody?.ok || !swapIxBody.instructions?.swapInstruction) {
    throw new Error(
      swapIxBody?.error ||
        `Failed to build Jupiter swap instructions (HTTP ${swapIxRes.status}).`
    );
  }

  if (!market) {
    throw new Error(
      `On-chain market ${shortenAddress(marketPda)} not found on Mainnet.`
    );
  }
  if (market.resolved) {
    throw new Error("This on-chain market is already resolved.");
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const endTs = market.endTs.toNumber();
  if (endTs <= nowSec) {
    throw new Error("This on-chain market has already expired.");
  }
  if (market.collateralMint.toBase58() !== MAINNET_USDC_MINT) {
    throw new Error(
      `Market collateral mint ${shortenAddress(market.collateralMint.toBase58())} is not Mainnet USDC.`
    );
  }

  // 3. Estimate $PREDICT swap output using minUsdcInMicro so Jupiter slippage never starves the pm-AMM leg
  const remainingSec = Math.max(1, endTs - nowSec);
  const lEffMicro = i80f48ToNumber(market.lZero) * Math.sqrt(remainingSec);
  const reserveYesMicro = i80f48ToNumber(market.reserveYes);
  const reserveNoMicro = i80f48ToNumber(market.reserveNo);
  const netPredictInMicro = minUsdcInMicro * (1 - PM_AMM_SWAP_FEE_BPS / 10_000);
  const predictQuote = estimateSwapOutput(
    reserveYesMicro,
    reserveNoMicro,
    lEffMicro,
    netPredictInMicro,
    side === "YES" ? "yes" : "no"
  );
  const estimatedSharesMicro = Math.max(0, Math.floor(predictQuote.output));
  const minSharesOutMicro = Math.floor(
    estimatedSharesMicro * (1 - safeSlippage / 10_000)
  );

  // 4. Build missing $PREDICT ATAs, $PREDICT swap instruction, ALT lookups, and latest blockhash in parallel
  const ataTargets: {
    owner: PublicKey;
    mint: PublicKey;
    allowOwnerOffCurve?: boolean;
  }[] = [
    { owner: signerPk, mint: client.yesMint(marketPk) },
    { owner: signerPk, mint: client.noMint(marketPk) },
    { owner: signerPk, mint: market.collateralMint },
    { owner: PROTOCOL_DAO, mint: market.collateralMint, allowOwnerOffCurve: true },
  ];
  if (!market.authority.equals(signerPk)) {
    ataTargets.push({
      owner: market.authority,
      mint: market.collateralMint,
      allowOwnerOffCurve: true,
    });
  }

  const dedupedAtas = new Map<
    string,
    { ata: PublicKey; owner: PublicKey; mint: PublicKey }
  >();
  for (const target of ataTargets) {
    const ata = await getAssociatedTokenAddress(
      target.mint,
      target.owner,
      Boolean(target.allowOwnerOffCurve)
    );
    const key = ata.toBase58();
    if (!dedupedAtas.has(key)) {
      dedupedAtas.set(key, { ata, owner: target.owner, mint: target.mint });
    }
  }
  const ataEntries = Array.from(dedupedAtas.values());
  const altAddresses = (
    swapIxBody.instructions.addressLookupTableAddresses ?? []
  ).filter((addr) => isValidSolanaPubkey(addr));

  const [ataInfos, predictSwapIx, altResults, latestBlockhash] =
    await Promise.all([
      ataEntries.length > 0
        ? conn.getMultipleAccountsInfo(ataEntries.map((e) => e.ata))
        : Promise.resolve([]),
      client.ix.swap({
        signer: signerPk,
        market: marketPk,
        direction: side === "YES" ? "usdcToYes" : "usdcToNo",
        amountIn: minUsdcInMicro,
        minOutput: minSharesOutMicro,
        creatorAuthority: market.authority,
        collateralMint: market.collateralMint,
      }),
      Promise.all(
        altAddresses.map((addr) =>
          conn.getAddressLookupTable(new PublicKey(addr)).catch(() => null)
        )
      ),
      conn.getLatestBlockhash("confirmed"),
    ]);

  const predictAtaIxs: TransactionInstruction[] = [];
  ataEntries.forEach((entry, idx) => {
    if (!ataInfos[idx]) {
      predictAtaIxs.push(
        createAssociatedTokenAccountIdempotentInstruction(
          signerPk,
          entry.ata,
          entry.owner,
          entry.mint
        )
      );
    }
  });

  const lookupTableAccounts: AddressLookupTableAccount[] = [];
  for (const res of altResults) {
    if (res?.value) {
      lookupTableAccounts.push(res.value);
    }
  }

  const transaction = assembleAtomicJupiterZapTransaction({
    payerKey: signerPk,
    recentBlockhash: latestBlockhash.blockhash,
    jupiterInstructions: swapIxBody.instructions,
    predictAtaIxs,
    predictSwapIx,
    lookupTableAccounts,
    computeUnitLimit: CU.HEAVY,
  });

  return {
    transaction,
    marketPda,
    side,
    inputMint: cleanMint,
    inputAmountRaw: rawAmountStr,
    estimatedUsdcIn: outAmountMicro / MICRO_UNIT,
    minUsdcIn: minUsdcInMicro / MICRO_UNIT,
    minUsdcInMicro,
    estimatedSharesOut: estimatedSharesMicro / MICRO_UNIT,
    minSharesOut: minSharesOutMicro / MICRO_UNIT,
    minSharesOutMicro,
    routeLabels: extractJupiterRouteLabels(quoteResponse),
    lookupTableCount: lookupTableAccounts.length,
    computeUnitLimit: CU.HEAVY,
  };
}
