export type SolanaNetwork = "devnet" | "mainnet";

export const PM_AMM_PROGRAM_ID =
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y" as const;

export const DEVNET_USDC_MINT =
  "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ" as const;

export const MAINNET_USDC_MINT =
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as const;

export const USDC_DECIMALS = 6 as const;
export const PM_AMM_SWAP_FEE_BPS = 200 as const;
export const PM_AMM_MARKET_ACCOUNT_SIZE = 443 as const;
export const PM_AMM_MIN_DURATION_SECS = 300 as const;
export const PM_AMM_MAX_NAME_BYTES = 64 as const;

export const PM_AMM_DEVNET_APP_URL = "https://pm-amm-devnet.vercel.app" as const;
export const PM_AMM_DEVNET_FAUCET_URL =
  "https://pm-amm-devnet.vercel.app/api/faucet" as const;
export const SOLANA_FAUCET_URL = "https://faucet.solana.com" as const;

export const DEFAULT_DEVNET_RPC_URL = "https://api.devnet.solana.com" as const;
export const DEFAULT_MAINNET_RPC_URL =
  "https://api.mainnet-beta.solana.com" as const;

export interface SolanaClusterConfig {
  network: SolanaNetwork;
  clusterLabel: string;
  privyChainId: "solana:devnet" | "solana:mainnet";
  programId: string;
  usdcMint: string;
  usdcSymbol: "mUSDC" | "USDC";
  usdcDecimals: number;
  rpcUrl: string;
  faucetUrl: string | null;
}

export function getSolanaRpcUrl(network: SolanaNetwork): string {
  if (network === "devnet") {
    const custom = process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC?.trim();
    return custom || DEFAULT_DEVNET_RPC_URL;
  }

  const customPublic = process.env.NEXT_PUBLIC_SOLANA_MAINNET_RPC?.trim();
  if (customPublic) return customPublic;

  if (typeof window === "undefined") {
    const serverRpc = process.env.SOLANA_RPC_URL?.trim();
    if (serverRpc) return serverRpc;
  }

  return DEFAULT_MAINNET_RPC_URL;
}

export function getUsdcMintAddress(network: SolanaNetwork): string {
  return network === "devnet" ? DEVNET_USDC_MINT : MAINNET_USDC_MINT;
}

export function getSolanaClusterConfig(
  network: SolanaNetwork
): SolanaClusterConfig {
  if (network === "devnet") {
    return {
      network: "devnet",
      clusterLabel: "Solana Devnet",
      privyChainId: "solana:devnet",
      programId: PM_AMM_PROGRAM_ID,
      usdcMint: DEVNET_USDC_MINT,
      usdcSymbol: "mUSDC",
      usdcDecimals: USDC_DECIMALS,
      rpcUrl: getSolanaRpcUrl("devnet"),
      faucetUrl: PM_AMM_DEVNET_FAUCET_URL,
    };
  }

  return {
    network: "mainnet",
    clusterLabel: "Solana Mainnet",
    privyChainId: "solana:mainnet",
    programId: PM_AMM_PROGRAM_ID,
    usdcMint: MAINNET_USDC_MINT,
    usdcSymbol: "USDC",
    usdcDecimals: USDC_DECIMALS,
    rpcUrl: getSolanaRpcUrl("mainnet"),
    faucetUrl: null,
  };
}

export function normalizeSolanaNetwork(value?: string | null): SolanaNetwork {
  return value === "mainnet" || value === "mainnet-beta" ? "mainnet" : "devnet";
}

export function shortenAddress(address: string, chars = 4): string {
  const trimmed = address.trim();
  if (trimmed.length <= chars * 2 + 3) return trimmed;
  return `${trimmed.slice(0, chars)}...${trimmed.slice(-chars)}`;
}

export function solscanTxUrl(
  signature: string,
  network: SolanaNetwork = "devnet"
): string {
  const encoded = encodeURIComponent(signature);
  return network === "devnet"
    ? `https://solscan.io/tx/${encoded}?cluster=devnet`
    : `https://solscan.io/tx/${encoded}`;
}

export function solscanAccountUrl(
  address: string,
  network: SolanaNetwork = "devnet"
): string {
  const encoded = encodeURIComponent(address);
  return network === "devnet"
    ? `https://solscan.io/account/${encoded}?cluster=devnet`
    : `https://solscan.io/account/${encoded}`;
}

export function pmAmmMarketUrl(
  marketId: number | string,
  network: SolanaNetwork = "devnet"
): string {
  const encoded = encodeURIComponent(String(marketId));
  return network === "devnet"
    ? `${PM_AMM_DEVNET_APP_URL}/market/${encoded}`
    : solscanAccountUrl(PM_AMM_PROGRAM_ID, "mainnet");
}
