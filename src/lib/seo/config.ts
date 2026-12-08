import { PM_AMM_PROGRAM_ID, PM_AMM_SWAP_FEE_BPS } from "@/lib/solana-config";

export const SITE_URL = "https://kindred.jeezlabs.io";
export const SITE_NAME = "Kindred";
export const SITE_TITLE = "Kindred | Solana Binary pm-AMM Prediction Terminal";
export const SITE_DESCRIPTION =
  "Live Solana binary prediction exchange built on Paradigm's Dynamic pm-AMM ($PREDICT): 1-click broadcast trading, zero-liquidation binary range corridors, any-token Jupiter Zap, and yield-backed liquidity vaults.";
export const GITHUB_REPO_URL = "https://github.com/jh1nresh/kindred-predict";

export const SEO_KEYWORDS = [
  "Kindred",
  "Solana prediction market",
  "pm-AMM",
  "Paradigm pm-AMM",
  "PREDICT Solana",
  "binary prediction exchange",
  "zero liquidation range corridor",
  "Jupiter Zap prediction market",
  "kLP yield vault",
  "Solana DeFi terminal",
] as const;

export const PROTOCOL_FACTS = {
  programId: PM_AMM_PROGRAM_ID,
  swapFeeBps: PM_AMM_SWAP_FEE_BPS,
  creatorFeeSplitPct: 1.0,
  protocolDaoFeeSplitPct: 1.0,
  yieldStack: "70% Jupiter Lend (jlUSDC) + 30% Kamino Lend (kUSDC) via DeFiLlama live rates",
  invariant: "(y - x)Φ((y - x)/L) + Lφ((y - x)/L) - y = 0 with L(t) = L₀√((T - t)/(T - t₀))",
} as const;
