import {
  ComputeBudgetProgram,
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  type GetProgramAccountsFilter,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  AccountLayout,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAccount,
  getAssociatedTokenAddress,
} from "@solana/spl-token";
import {
  CU,
  PROTOCOL_DAO,
  PmAmmClient,
  decodeName,
  mapAnchorError,
  randomU48,
  type MarketAccount,
  type SwapDirection,
} from "@pm-amm/sdk";
import {
  estimateSwapOutput,
  i80f48ToNumber,
  poolValue,
  priceFromReserves,
  toRaw,
} from "@pm-amm/sdk/math";
import type { KindredMarket, MarketCategory } from "@/data/markets";
import {
  PM_AMM_DEVNET_APP_URL,
  PM_AMM_DEVNET_FAUCET_URL,
  PM_AMM_MARKET_ACCOUNT_SIZE,
  PM_AMM_MAX_NAME_BYTES,
  PM_AMM_MIN_DURATION_SECS,
  PM_AMM_PROGRAM_ID,
  PM_AMM_SWAP_FEE_BPS,
  SOLANA_FAUCET_URL,
  USDC_DECIMALS,
  getSolanaClusterConfig,
  shortenAddress,
  type SolanaNetwork,
} from "@/lib/solana-config";

const MICRO_UNIT = 10 ** USDC_DECIMALS;
const RESOLVED_FIELD_OFFSET = 312;
const UNRESOLVED_BYTE_BASE58 = "1"; // 0x00 (false) in base58

export interface OnchainKindredMarket extends KindredMarket {
  onchainMarketPda: string;
  isOnchain: true;
  network: SolanaNetwork;
  onchainNetwork: SolanaNetwork;
  onchainMarketId: string;
  onchainCreator: string;
  onchainStartTs: number;
  onchainEndTs: number;
  onchainVaultPda: string;
  onchainYesMint: string;
  onchainNoMint: string;
  onchainEffectiveL: number;
  onchainCollateralVaultUsdc: number;
  onchainPoolValueUsdc: number;
  onchainReserveYes: number;
  onchainReserveNo: number;
  onchainResolved: boolean;
  onchainWinningSide: number;
}

export interface WalletBalances {
  sol: number;
  usdc: number;
  usdcRaw: bigint;
  usdcAta: string;
  network: SolanaNetwork;
}

export interface OnchainOutcomeHolding {
  marketId: string;
  question: string;
  side: "YES" | "NO";
  shares: number;
  mint: string;
  network: SolanaNetwork;
}

export interface BuildSwapTransactionParams {
  network: SolanaNetwork;
  marketPda: string;
  userPubkey: string;
  side: "YES" | "NO";
  direction: "buy" | "sell" | SwapDirection;
  amountUsdcOrShares: number;
  minOutput?: number;
  slippageBps?: number;
}

export interface BuiltSwapTransaction {
  transaction: Transaction;
  swapDirection: SwapDirection;
  amountInMicro: number;
  minOutputMicro: number;
  estimatedOutput: number;
  marketPda: string;
}

export interface BuildCreateMarketTransactionParams {
  network: SolanaNetwork;
  creatorPubkey: string;
  question: string;
  durationSec: number;
  initialYesProb?: number;
  initialLiquidityUsdc?: number;
}

export interface BuiltCreateMarketTransaction {
  transaction: Transaction;
  marketId: number;
  marketPda: string;
  endTs: number;
  initialPriceBps: number;
}

export interface BuildDepositLiquidityParams {
  network: SolanaNetwork;
  marketPda: string;
  userPubkey: string;
  amountUsdc: number;
}

export interface DevnetAirdropResult {
  ok: boolean;
  musdcAmount: number;
  solAmount: number;
  faucetSignature: string | null;
  solAirdropSignature: string | null;
  message: string;
  faucetUrl: string;
  solanaFaucetUrl: string;
  retryAfterSec?: number;
}

export function createSolanaConnection(
  network: SolanaNetwork,
  abortSignal?: AbortSignal
): Connection {
  const { rpcUrl } = getSolanaClusterConfig(network);
  if (!abortSignal) {
    return new Connection(rpcUrl, "confirmed");
  }

  return new Connection(rpcUrl, {
    commitment: "confirmed",
    fetch: (input, init) =>
      fetch(input, {
        ...init,
        signal: abortSignal,
      }),
  });
}

export function createReadOnlyPmAmmClient(
  network: SolanaNetwork,
  connection?: Connection
): PmAmmClient {
  const config = getSolanaClusterConfig(network);
  const conn = connection ?? createSolanaConnection(network);
  return PmAmmClient.readOnly(
    conn,
    new PublicKey(config.programId),
    new PublicKey(config.usdcMint)
  );
}

export function decodePmAmmError(err: unknown): string {
  const mapped = mapAnchorError(err);
  if (mapped) {
    return mapped.msg
      ? `${mapped.name} (${mapped.code}): ${mapped.msg}`
      : `${mapped.name} (${mapped.code})`;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return "Unknown Solana transaction error";
}

function clampProb(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(0.99, Math.max(0.01, value));
}

function inferOnchainCategory(question: string): MarketCategory {
  const lower = question.toLowerCase();
  if (
    /\b(nba|nfl|nhl|mlb|ufc|epl|premier league|lakers|celtics|match|vs\.?|game|win|goal|cup)\b/.test(
      lower
    )
  ) {
    return "sports";
  }
  if (/\b(lol|cs2|dota|valorant|esports|worlds|major|t1|g2)\b/.test(lower)) {
    return "esports";
  }
  if (/\b(wsop|poker|hold'em|hand|river|flop|all-in)\b/.test(lower)) {
    return "poker";
  }
  return "tokens";
}

function truncateUtf8Bytes(input: string, maxBytes: number): string {
  const trimmed = input.trim();
  if (!trimmed) return "Untitled pm-AMM market";
  const encoder = new TextEncoder();
  if (encoder.encode(trimmed).length <= maxBytes) return trimmed;

  let out = "";
  let bytes = 0;
  for (const ch of trimmed) {
    const chBytes = encoder.encode(ch).length;
    if (bytes + chBytes > maxBytes) break;
    out += ch;
    bytes += chBytes;
  }
  return out.trim() || trimmed.slice(0, maxBytes);
}

function resolveSwapDirection(
  side: "YES" | "NO",
  direction: "buy" | "sell" | SwapDirection
): SwapDirection {
  if (direction === "buy") {
    return side === "YES" ? "usdcToYes" : "usdcToNo";
  }
  if (direction === "sell") {
    return side === "YES" ? "yesToUsdc" : "noToUsdc";
  }
  return direction;
}

interface RawScoredMarket {
  pda: string;
  account: MarketAccount;
  name: string;
  startTs: number;
  endTs: number;
  remainingSec: number;
  totalDurationSec: number;
  yesProb: number;
  seedProb: number;
  effectiveLUsdc: number;
  initialLUsdc: number;
  poolValueUsdc: number;
  reserveYesUsdc: number;
  reserveNoUsdc: number;
}

function scoreMarketAccount(
  publicKey: PublicKey,
  account: MarketAccount,
  nowSec: number
): RawScoredMarket | null {
  if (account.resolved) return null;

  const endTs = account.endTs.toNumber();
  if (!Number.isFinite(endTs) || endTs <= nowSec) return null;

  const name = decodeName(account.name).trim();
  if (!name) return null;

  const startTs = account.startTs.toNumber();
  const remainingSec = Math.max(1, endTs - nowSec);
  const totalDurationSec = Math.max(
    PM_AMM_MIN_DURATION_SECS,
    endTs - startTs,
    remainingSec
  );

  const lZeroMicro = i80f48ToNumber(account.lZero);
  const lEffMicro = lZeroMicro * Math.sqrt(remainingSec);
  const reserveYesMicro = i80f48ToNumber(account.reserveYes);
  const reserveNoMicro = i80f48ToNumber(account.reserveNo);

  const seedProb = clampProb(
    account.initialPriceBps > 0 ? account.initialPriceBps / 10_000 : 0.5
  );
  const yesProb =
    lEffMicro > 0
      ? clampProb(priceFromReserves(reserveYesMicro, reserveNoMicro, lEffMicro))
      : seedProb;

  const effectiveLUsdc = Math.max(0, lEffMicro / MICRO_UNIT);
  const initialLUsdc = Math.max(
    0,
    (lZeroMicro / MICRO_UNIT) * Math.sqrt(totalDurationSec)
  );
  const poolValueUsdc =
    lEffMicro > 0 ? Math.max(0, poolValue(yesProb, lEffMicro) / MICRO_UNIT) : 0;

  return {
    pda: publicKey.toBase58(),
    account,
    name,
    startTs,
    endTs,
    remainingSec,
    totalDurationSec,
    yesProb,
    seedProb,
    effectiveLUsdc,
    initialLUsdc,
    poolValueUsdc,
    reserveYesUsdc: Math.max(0, reserveYesMicro / MICRO_UNIT),
    reserveNoUsdc: Math.max(0, reserveNoMicro / MICRO_UNIT),
  };
}

function mapToOnchainKindredMarket(
  item: RawScoredMarket,
  vaultUsdc: number,
  network: SolanaNetwork
): OnchainKindredMarket {
  const category = inferOnchainCategory(item.name);
  const creator = item.account.authority.toBase58();
  const marketId = item.account.marketId.toString();
  const vaultPda = item.account.vault.toBase58();
  const yesMint = item.account.yesMint.toBase58();
  const noMint = item.account.noMint.toBase58();
  const change24hPct = Number(
    ((item.yesProb - item.seedProb) * 100).toFixed(1)
  );
  const clusterLabel =
    network === "devnet" ? "Solana Devnet" : "Solana Mainnet";
  const expiryLabel = new Date(item.endTs * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";

  return {
    id: `onchain-${network}-${item.pda}`,
    slug: item.pda.toLowerCase(),
    category,
    categoryLabel: network === "devnet" ? "On-chain Devnet" : "On-chain Mainnet",
    status: "live",
    question: item.name,
    lambLabel: "YES outcome",
    wolfLabel: "NO outcome",
    yesProb: item.yesProb,
    change24hPct,
    initialL: Math.max(1, Number(item.initialLUsdc.toFixed(2))),
    totalDurationSec: item.totalDurationSec,
    remainingSec: item.remainingSec,
    feeBps: PM_AMM_SWAP_FEE_BPS,
    volumeUsdc: Number((vaultUsdc > 0 ? vaultUsdc : item.poolValueUsdc).toFixed(2)),
    tradersCount: 1,
    viewersCount: 0,
    history: [
      { t: "Seed", yesProb: item.seedProb },
      { t: "Now", yesProb: item.yesProb },
    ],
    recentFills: [],
    liveFeed: {
      kind: "tokens",
      dexVenue: `pm-AMM · ${clusterLabel}`,
      assetA: {
        symbol: "YES",
        name: "YES Outcome Token",
        priceUsd: Number(item.yesProb.toFixed(4)),
        changePct: change24hPct,
        series: [0, change24hPct],
      },
      assetB: {
        symbol: "NO",
        name: "NO Outcome Token",
        priceUsd: Number((1 - item.yesProb).toFixed(4)),
        changePct: Number((-change24hPct).toFixed(1)),
        series: [0, Number((-change24hPct).toFixed(1))],
      },
      realizedVolPct: 45,
      fairYesProb: item.yesProb,
      calibratedFeeBps: PM_AMM_SWAP_FEE_BPS,
    },
    resolutionRule: `Settled on-chain via pm-AMM program (${shortenAddress(PM_AMM_PROGRAM_ID)}) by market authority ${shortenAddress(creator)} after ${expiryLabel}.`,
    programPda: item.pda,
    league: "Solana DEX",
    startsAtIso: new Date(item.startTs * 1000).toISOString(),
    onchainMarketPda: item.pda,
    isOnchain: true,
    network,
    onchainNetwork: network,
    onchainMarketId: marketId,
    onchainCreator: creator,
    onchainStartTs: item.startTs,
    onchainEndTs: item.endTs,
    onchainVaultPda: vaultPda,
    onchainYesMint: yesMint,
    onchainNoMint: noMint,
    onchainEffectiveL: Number(item.effectiveLUsdc.toFixed(4)),
    onchainCollateralVaultUsdc: Number(vaultUsdc.toFixed(4)),
    onchainPoolValueUsdc: Number(item.poolValueUsdc.toFixed(4)),
    onchainReserveYes: Number(item.reserveYesUsdc.toFixed(4)),
    onchainReserveNo: Number(item.reserveNoUsdc.toFixed(4)),
    onchainResolved: item.account.resolved,
    onchainWinningSide: item.account.winningSide,
  };
}

export async function fetchOnchainPmAmmMarkets(
  network: SolanaNetwork = "mainnet",
  options?: { limit?: number; timeoutMs?: number }
): Promise<OnchainKindredMarket[]> {
  const limit = Math.max(1, Math.min(100, options?.limit ?? 24));
  const timeoutMs = Math.max(1000, options?.timeoutMs ?? 5000);
  const controller = new AbortController();

  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`Solana ${network} RPC timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    const task = (async (): Promise<OnchainKindredMarket[]> => {
      const conn = createSolanaConnection(network, controller.signal);
      const client = createReadOnlyPmAmmClient(network, conn);
      const nowSec = Math.floor(Date.now() / 1000);

      const filters: GetProgramAccountsFilter[] = [
        { dataSize: PM_AMM_MARKET_ACCOUNT_SIZE },
        { memcmp: { offset: RESOLVED_FIELD_OFFSET, bytes: UNRESOLVED_BYTE_BASE58 } },
      ];

      let rawAccounts: { publicKey: PublicKey; account: MarketAccount }[];
      try {
        rawAccounts = await client.accounts.market.all(
          filters as unknown as { dataSize: number }[]
        );
      } catch {
        rawAccounts = await client.fetchAllMarkets(PM_AMM_MARKET_ACCOUNT_SIZE);
      }

      const scored: RawScoredMarket[] = [];
      for (const entry of rawAccounts) {
        const item = scoreMarketAccount(entry.publicKey, entry.account, nowSec);
        if (item) scored.push(item);
      }

      scored.sort((a, b) => {
        const aFunded = a.poolValueUsdc > 0 ? 1 : 0;
        const bFunded = b.poolValueUsdc > 0 ? 1 : 0;
        if (bFunded !== aFunded) return bFunded - aFunded;
        if (b.poolValueUsdc !== a.poolValueUsdc) {
          return b.poolValueUsdc - a.poolValueUsdc;
        }
        return b.startTs - a.startTs;
      });

      const selected = scored.slice(0, limit);
      if (selected.length === 0) return [];

      let vaultBalances: number[] = selected.map(() => 0);
      try {
        const vaultKeys = selected.map((m) => m.account.vault);
        const vaultInfos = await conn.getMultipleAccountsInfo(vaultKeys);
        vaultBalances = vaultInfos.map((info) => {
          if (!info || info.data.length < AccountLayout.span) return 0;
          try {
            const decoded = AccountLayout.decode(info.data);
            return Number(decoded.amount) / MICRO_UNIT;
          } catch {
            return 0;
          }
        });
      } catch {
        // Keep 0 vault balance fallback if batch read fails
      }

      return selected.map((item, idx) =>
        mapToOnchainKindredMarket(item, vaultBalances[idx] ?? 0, network)
      );
    })();

    return await Promise.race([task, timeoutPromise]);
  } catch {
    return [];
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchWalletBalances(
  address: string,
  network: SolanaNetwork
): Promise<WalletBalances> {
  const config = getSolanaClusterConfig(network);
  const conn = createSolanaConnection(network);
  const ownerPk = new PublicKey(address);
  const usdcMintPk = new PublicKey(config.usdcMint);
  const usdcAtaPk = await getAssociatedTokenAddress(usdcMintPk, ownerPk);

  const [lamports, tokenAccount] = await Promise.all([
    conn.getBalance(ownerPk, "confirmed"),
    getAccount(conn, usdcAtaPk, "confirmed").catch(() => null),
  ]);

  const usdcRaw = tokenAccount ? tokenAccount.amount : BigInt(0);

  return {
    sol: lamports / LAMPORTS_PER_SOL,
    usdc: Number(usdcRaw) / MICRO_UNIT,
    usdcRaw,
    usdcAta: usdcAtaPk.toBase58(),
    network,
  };
}

async function buildMissingIdempotentAtaIxs(
  connection: Connection,
  payer: PublicKey,
  requests: { owner: PublicKey; mint: PublicKey; allowOwnerOffCurve?: boolean }[]
): Promise<TransactionInstruction[]> {
  const uniqueMap = new Map<
    string,
    { ata: PublicKey; owner: PublicKey; mint: PublicKey }
  >();

  for (const req of requests) {
    const ata = await getAssociatedTokenAddress(
      req.mint,
      req.owner,
      Boolean(req.allowOwnerOffCurve)
    );
    const key = ata.toBase58();
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, { ata, owner: req.owner, mint: req.mint });
    }
  }

  const entries = Array.from(uniqueMap.values());
  if (entries.length === 0) return [];

  const infos = await connection.getMultipleAccountsInfo(
    entries.map((entry) => entry.ata)
  );

  const ixs: TransactionInstruction[] = [];
  entries.forEach((entry, idx) => {
    if (!infos[idx]) {
      ixs.push(
        createAssociatedTokenAccountIdempotentInstruction(
          payer,
          entry.ata,
          entry.owner,
          entry.mint
        )
      );
    }
  });

  return ixs;
}

export async function buildSwapTransaction(
  params: BuildSwapTransactionParams
): Promise<BuiltSwapTransaction> {
  const {
    network,
    marketPda,
    userPubkey,
    side,
    direction,
    amountUsdcOrShares,
    minOutput,
    slippageBps = 100,
  } = params;

  if (!Number.isFinite(amountUsdcOrShares) || amountUsdcOrShares <= 0) {
    throw new Error("Swap amount must be greater than zero.");
  }

  const conn = createSolanaConnection(network);
  const client = createReadOnlyPmAmmClient(network, conn);
  const marketPk = new PublicKey(marketPda);
  const signerPk = new PublicKey(userPubkey);

  const market = await client.fetchMarket(marketPk);
  if (!market) {
    throw new Error(`On-chain market ${shortenAddress(marketPda)} not found on ${network}.`);
  }
  if (market.resolved) {
    throw new Error("This on-chain market is already resolved.");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const endTs = market.endTs.toNumber();
  if (endTs <= nowSec) {
    throw new Error("This on-chain market has already expired.");
  }

  const swapDirection = resolveSwapDirection(side, direction);
  const amountInMicro = Math.max(1, Math.floor(amountUsdcOrShares * MICRO_UNIT));

  let estimatedOutputMicro = 0;
  const remainingSec = Math.max(1, endTs - nowSec);
  const lEffMicro = i80f48ToNumber(market.lZero) * Math.sqrt(remainingSec);
  const reserveYesMicro = i80f48ToNumber(market.reserveYes);
  const reserveNoMicro = i80f48ToNumber(market.reserveNo);

  if (swapDirection === "usdcToYes" || swapDirection === "usdcToNo") {
    const netAmountInMicro = amountInMicro * (1 - PM_AMM_SWAP_FEE_BPS / 10_000);
    const quote = estimateSwapOutput(
      reserveYesMicro,
      reserveNoMicro,
      lEffMicro,
      netAmountInMicro,
      swapDirection === "usdcToYes" ? "yes" : "no"
    );
    estimatedOutputMicro = Math.max(0, Math.floor(quote.output));
  }

  let minOutputMicro: number;
  if (typeof minOutput === "number" && Number.isFinite(minOutput) && minOutput >= 0) {
    minOutputMicro = Math.floor(minOutput * MICRO_UNIT);
  } else if (estimatedOutputMicro > 0) {
    const safeSlippage = Math.min(5000, Math.max(0, slippageBps));
    minOutputMicro = Math.floor(
      estimatedOutputMicro * (1 - safeSlippage / 10_000)
    );
  } else {
    minOutputMicro = 0;
  }

  const collateralMint = market.collateralMint;
  const ataRequests: {
    owner: PublicKey;
    mint: PublicKey;
    allowOwnerOffCurve?: boolean;
  }[] = [
    { owner: signerPk, mint: client.yesMint(marketPk) },
    { owner: signerPk, mint: client.noMint(marketPk) },
    { owner: signerPk, mint: collateralMint },
    { owner: PROTOCOL_DAO, mint: collateralMint, allowOwnerOffCurve: true },
  ];

  if (!market.authority.equals(signerPk)) {
    ataRequests.push({
      owner: market.authority,
      mint: collateralMint,
      allowOwnerOffCurve: true,
    });
  }

  const [ataIxs, swapIx, latestBlockhash] = await Promise.all([
    buildMissingIdempotentAtaIxs(conn, signerPk, ataRequests),
    client.ix.swap({
      signer: signerPk,
      market: marketPk,
      direction: swapDirection,
      amountIn: amountInMicro,
      minOutput: minOutputMicro,
      creatorAuthority: market.authority,
      collateralMint,
    }),
    conn.getLatestBlockhash("confirmed"),
  ]);

  const tx = new Transaction();
  tx.feePayer = signerPk;
  tx.recentBlockhash = latestBlockhash.blockhash;
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }));
  for (const ix of ataIxs) tx.add(ix);
  tx.add(swapIx);

  return {
    transaction: tx,
    swapDirection,
    amountInMicro,
    minOutputMicro,
    estimatedOutput: estimatedOutputMicro / MICRO_UNIT,
    marketPda,
  };
}

export async function buildCreateMarketTransaction(
  params: BuildCreateMarketTransactionParams
): Promise<BuiltCreateMarketTransaction> {
  const {
    network,
    creatorPubkey,
    question,
    durationSec,
    initialYesProb = 0.5,
    initialLiquidityUsdc = 0,
  } = params;

  const conn = createSolanaConnection(network);
  const client = createReadOnlyPmAmmClient(network, conn);
  const config = getSolanaClusterConfig(network);
  const authorityPk = new PublicKey(creatorPubkey);
  const collateralMint = new PublicKey(config.usdcMint);

  const safeDurationSec = Math.max(
    PM_AMM_MIN_DURATION_SECS,
    Math.floor(Number.isFinite(durationSec) ? durationSec : 3600)
  );
  const safeName = truncateUtf8Bytes(question, PM_AMM_MAX_NAME_BYTES);
  const initialPriceBps = Math.min(
    9900,
    Math.max(100, Math.round(clampProb(initialYesProb) * 10_000))
  );

  const marketId = randomU48();
  const marketPda = client.marketPda(marketId);
  const endTs = Math.floor(Date.now() / 1000) + safeDurationSec;

  const initIx = await client.ix.initializeMarket({
    authority: authorityPk,
    marketId,
    endTs,
    name: safeName,
    initialPriceBps,
    collateralMint,
  });

  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    initIx,
  ];

  if (Number.isFinite(initialLiquidityUsdc) && initialLiquidityUsdc > 0) {
    const ataIxs = await buildMissingIdempotentAtaIxs(conn, authorityPk, [
      { owner: authorityPk, mint: collateralMint },
    ]);
    ixs.push(...ataIxs);
    ixs.push(
      await client.ix.depositLiquidity({
        signer: authorityPk,
        market: marketPda,
        amount: toRaw(initialLiquidityUsdc, USDC_DECIMALS),
        collateralMint,
      })
    );
  }

  const latestBlockhash = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction();
  tx.feePayer = authorityPk;
  tx.recentBlockhash = latestBlockhash.blockhash;
  for (const ix of ixs) tx.add(ix);

  return {
    transaction: tx,
    marketId,
    marketPda: marketPda.toBase58(),
    endTs,
    initialPriceBps,
  };
}

export async function buildDepositLiquidityTransaction(
  params: BuildDepositLiquidityParams
): Promise<Transaction> {
  const { network, marketPda, userPubkey, amountUsdc } = params;
  if (!Number.isFinite(amountUsdc) || amountUsdc <= 0) {
    throw new Error("Liquidity amount must be greater than zero.");
  }

  const conn = createSolanaConnection(network);
  const client = createReadOnlyPmAmmClient(network, conn);
  const marketPk = new PublicKey(marketPda);
  const signerPk = new PublicKey(userPubkey);

  const market = await client.fetchMarket(marketPk);
  if (!market) {
    throw new Error(`On-chain market ${shortenAddress(marketPda)} not found on ${network}.`);
  }

  const [ataIxs, depositIx, latestBlockhash] = await Promise.all([
    buildMissingIdempotentAtaIxs(conn, signerPk, [
      { owner: signerPk, mint: market.collateralMint },
    ]),
    client.ix.depositLiquidity({
      signer: signerPk,
      market: marketPk,
      amount: toRaw(amountUsdc, USDC_DECIMALS),
      collateralMint: market.collateralMint,
    }),
    conn.getLatestBlockhash("confirmed"),
  ]);

  const tx = new Transaction();
  tx.feePayer = signerPk;
  tx.recentBlockhash = latestBlockhash.blockhash;
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU.DEFAULT }));
  for (const ix of ataIxs) tx.add(ix);
  tx.add(depositIx);

  return tx;
}

export async function requestDevnetAirdrop(
  address: string
): Promise<DevnetAirdropResult> {
  // Validate address early
  const pubkey = new PublicKey(address);
  let musdcAmount = 0;
  let solAmount = 0;
  let faucetSignature: string | null = null;
  let solAirdropSignature: string | null = null;
  let retryAfterSec: number | undefined;
  const notes: string[] = [];

  // 1. Official pm-AMM Devnet Faucet (1,000 mUSDC + devnet SOL drip, creates ATA)
  try {
    const res = await fetch(PM_AMM_DEVNET_FAUCET_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: pubkey.toBase58() }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      signature?: string;
      amount?: number;
      sol?: number;
      error?: string;
    };

    if (res.ok && data.ok) {
      musdcAmount = typeof data.amount === "number" ? data.amount : 1000;
      solAmount = typeof data.sol === "number" ? data.sol : 0;
      faucetSignature = typeof data.signature === "string" ? data.signature : null;
      notes.push(
        `Funded ${musdcAmount.toLocaleString()} mUSDC${solAmount > 0 ? ` + ${solAmount} SOL` : ""} via pm-AMM Devnet faucet.`
      );
    } else if (res.status === 429) {
      const retryHeader = res.headers.get("retry-after");
      if (retryHeader) {
        const parsed = Number.parseInt(retryHeader, 10);
        if (Number.isFinite(parsed)) retryAfterSec = parsed;
      }
      notes.push(
        data.error || "pm-AMM mUSDC faucet rate limit reached (1 claim/wallet/hour)."
      );
    } else {
      notes.push(data.error || `pm-AMM faucet returned HTTP ${res.status}.`);
    }
  } catch (err) {
    notes.push(
      err instanceof Error
        ? `pm-AMM faucet unreachable: ${err.message}`
        : "pm-AMM faucet unreachable."
    );
  }

  // 2. Fallback Devnet SOL airdrop if faucet did not drip SOL
  if (solAmount <= 0) {
    try {
      const conn = createSolanaConnection("devnet");
      const sig = await conn.requestAirdrop(pubkey, LAMPORTS_PER_SOL);
      solAirdropSignature = sig;
      solAmount = 1;
      notes.push("Requested 1 SOL Devnet airdrop.");
    } catch {
      if (musdcAmount === 0) {
        notes.push(
          `Public Devnet SOL faucet rate-limited; use ${SOLANA_FAUCET_URL} or ${PM_AMM_DEVNET_APP_URL}.`
        );
      }
    }
  }

  return {
    ok: musdcAmount > 0 || solAmount > 0,
    musdcAmount,
    solAmount,
    faucetSignature,
    solAirdropSignature,
    message: notes.join(" "),
    faucetUrl: PM_AMM_DEVNET_APP_URL,
    solanaFaucetUrl: SOLANA_FAUCET_URL,
    retryAfterSec,
  };
}

/**
 * Reads real on-chain SPL outcome token balances (`yesMint` / `noMint`) owned by `ownerPubkey`
 * across active `$PREDICT` pm-AMM markets on the selected Solana cluster.
 */
export async function fetchUserOnchainHoldings(
  ownerPubkey: string,
  network: SolanaNetwork,
  markets: KindredMarket[]
): Promise<OnchainOutcomeHolding[]> {
  const mintIndex = new Map<
    string,
    { market: KindredMarket; side: "YES" | "NO" }
  >();

  for (const m of markets) {
    if (!m.isOnchain) continue;
    if (m.onchainYesMint) {
      mintIndex.set(m.onchainYesMint, { market: m, side: "YES" });
    }
    if (m.onchainNoMint) {
      mintIndex.set(m.onchainNoMint, { market: m, side: "NO" });
    }
  }

  if (mintIndex.size === 0) return [];

  const owner = new PublicKey(ownerPubkey);
  const conn = createSolanaConnection(network);
  const parsed = await conn.getParsedTokenAccountsByOwner(owner, {
    programId: TOKEN_PROGRAM_ID,
  });

  const holdings: OnchainOutcomeHolding[] = [];
  for (const accountInfo of parsed.value) {
    const info = (
      accountInfo.account.data as {
        parsed?: {
          info?: {
            mint?: string;
            tokenAmount?: { uiAmount?: number | null; uiAmountString?: string };
          };
        };
      }
    )?.parsed?.info;

    const mint = info?.mint;
    if (!mint) continue;
    const matched = mintIndex.get(mint);
    if (!matched) continue;

    const rawUi =
      typeof info?.tokenAmount?.uiAmount === "number"
        ? info.tokenAmount.uiAmount
        : Number.parseFloat(info?.tokenAmount?.uiAmountString ?? "0");
    if (!Number.isFinite(rawUi) || rawUi <= 1e-6) continue;

    holdings.push({
      marketId: matched.market.id,
      question: matched.market.question,
      side: matched.side,
      shares: rawUi,
      mint,
      network: matched.market.onchainNetwork ?? network,
    });
  }

  return holdings;
}
