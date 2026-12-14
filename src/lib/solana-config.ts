export type SolanaNetwork = "devnet" | "mainnet";

export const PM_AMM_PROGRAM_ID =
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y" as const;

export const KLP_VAULT_DEVNET_PROGRAM_ID =
  "3RU7K3ZJvJsWcg6EFcbt25U6csFcbh9kPghk1b5xNonW" as const;

export const KLP_VAULT_DEVNET_E2E_PROOF_MINT =
  "8pspP6tHrar7CBeuS3qbvH3bmi9q3CmbKVH52pqayFw4" as const;

export interface KlpVaultProofTxs {
  deploy: string | null;
  initializeVault: string | null;
  deposit: string | null;
  allocateToPmAmm: string | null;
  recordYieldHarvest: string | null;
  withdraw: string | null;
}

export const KLP_VAULT_DEVNET_PROOF_TXS: KlpVaultProofTxs = {
  deploy:
    "2eW4Py7t7FjtN977wkuNW5tUnASjPWwuEZnS9XdRXmPj7nDcJ8N9w67fAV76BV7EfFv6aLJY4wQvJPXLzSk38woe",
  initializeVault:
    "32hfsan1eq5i2pmQGgkNqd2ZDtcHjxtospg4dVnpLGk4BnhCx5zKDN41j8r1WnegYcEZSQUo5tsXLrbFL8NZuDbY",
  deposit:
    "4xRMKCH9x2mfk3SLgCmxxA7h7zmM4ZDyQmvnhVB7za98xHv1q69KvUcbPxFnMBodHTF9t7Z4G8LZs4FU43eDSxRH",
  allocateToPmAmm:
    "3xeH4Pho3Z5e7NrvryJsU3tPqXVeYKe65JcjNYghTskmn92WCvJrNTvPKpMMpoAXetHuBQtHvhGfZQkfiMdDWfsT",
  recordYieldHarvest:
    "AfXnHEqqwCj3qJKZwmGzhWrxhsKrBpPqvfPgceXtmAHPbvkb79AwNaCeRDMtaXPTFdvqCv2N8owaEQdPxWjQYCP",
  withdraw:
    "344FTGzuzaw5VWwX5aZPdzefnxrz8NsMJpm1W8xE4e5TBz8WE33YAQCxSRHAHdJEFnBeY9kfidNB7JzoYmV1Kfbm",
};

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

const DEFAULT_DEVNET_RPC_URL = "https://api.devnet.solana.com" as const;
const DEFAULT_MAINNET_RPC_URL = "https://api.mainnet-beta.solana.com" as const;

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

  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/api/rpc/solana?network=mainnet`;
  }

  const serverRpc = process.env.SOLANA_RPC_URL?.trim();
  if (serverRpc) return serverRpc;

  return DEFAULT_MAINNET_RPC_URL;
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
  const normalized = value?.trim().toLowerCase();
  return normalized === "devnet" ? "devnet" : "mainnet";
}

export function shortenAddress(address: string, chars = 4): string {
  const trimmed = address.trim();
  if (trimmed.length <= chars * 2 + 3) return trimmed;
  return `${trimmed.slice(0, chars)}...${trimmed.slice(-chars)}`;
}

export function solscanTxUrl(
  signature: string,
  network: SolanaNetwork = "mainnet"
): string {
  const encoded = encodeURIComponent(signature);
  return network === "devnet"
    ? `https://solscan.io/tx/${encoded}?cluster=devnet`
    : `https://solscan.io/tx/${encoded}`;
}

export function solscanAccountUrl(
  address: string,
  network: SolanaNetwork = "mainnet"
): string {
  const encoded = encodeURIComponent(address);
  return network === "devnet"
    ? `https://solscan.io/account/${encoded}?cluster=devnet`
    : `https://solscan.io/account/${encoded}`;
}

/** Official CoinGecko API attribution link (per CoinGecko Brand Attribution Guide). */
export const COINGECKO_ATTRIBUTION_URL =
  "https://www.coingecko.com?utm_source=kindred&utm_medium=referral";
