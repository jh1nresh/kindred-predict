import {
  GITHUB_REPO_URL,
  PROTOCOL_FACTS,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_URL,
} from "./config";
import { KINDRED_AEO_FAQS } from "./structured-data";

export function buildLlmsTxt(): string {
  return [
    `# ${SITE_NAME}`,
    "",
    `> ${SITE_DESCRIPTION}`,
    "",
    "## Core Surfaces",
    `- [Markets & Live Broadcast Terminal](${SITE_URL}/): Live sports/poker broadcast slideshow, real-time BTC/ETH/SOL/GOLD WebSocket ticker & charts, 5m–15m micro-markets, and on-chain Solana $PREDICT pools.`,
    `- [Earn & Liquidity](${SITE_URL}/?tab=earn): Direct on-chain $PREDICT pool liquidity deposits, live DeFiLlama Solana USDC yield telemetry (Jupiter Lend jlUSDC + Kamino kUSDC), V2 kLP preview simulator, and Zero-Liquidation Binary Range Corridors.`,
    `- [Portfolio](${SITE_URL}/?tab=portfolio): Real on-chain Solana USDC & $PREDICT outcome token holdings plus free prediction call streak history.`,
    `- [Full Protocol Context (llms-full.txt)](${SITE_URL}/llms-full.txt): Complete technical specification, mathematical invariants, and honest live-vs-preview status.`,
    "",
    "## Protocol & Data Endpoints",
    `- Solana $PREDICT Program ID: \`${PROTOCOL_FACTS.programId}\``,
    `- Swap Fee Split: ${PROTOCOL_FACTS.swapFeeBps} bps (${PROTOCOL_FACTS.protocolDaoFeeSplitPct}% Protocol DAO / ${PROTOCOL_FACTS.creatorFeeSplitPct}% Market Creator in USDC)`,
    `- Live Markets JSON API: \`${SITE_URL}/api/markets\``,
    `- On-Chain $PREDICT Pools API: \`${SITE_URL}/api/onchain/markets?network=devnet\``,
    `- Live Earn Yield Adapters API: \`${SITE_URL}/api/earn/yields\``,
    `- Source Repository: ${GITHUB_REPO_URL}`,
    "",
  ].join("\n");
}

export function buildLlmsFullTxt(): string {
  const faqLines = KINDRED_AEO_FAQS.flatMap((faq) => [
    `### ${faq.question}`,
    faq.answer,
    "",
  ]);

  return [
    `# ${SITE_NAME} — Full Protocol & Product Specification`,
    "",
    `Canonical URL: ${SITE_URL}`,
    `Repository: ${GITHUB_REPO_URL}`,
    `Solana Program ID ($PREDICT pm-AMM): ${PROTOCOL_FACTS.programId}`,
    "",
    "## Architecture Overview",
    "Kindred is a Solana binary (Yes/No) prediction terminal built on Paradigm's continuous-time Gaussian Dynamic pm-AMM.",
    `- Invariant: ${PROTOCOL_FACTS.invariant}`,
    `- On-chain swap fee: ${PROTOCOL_FACTS.swapFeeBps} bps (${PROTOCOL_FACTS.protocolDaoFeeSplitPct}% Protocol DAO, ${PROTOCOL_FACTS.creatorFeeSplitPct}% creator authority in USDC)`,
    `- Real-time spot feeds: Coinbase Exchange & Kraken public WebSockets (BTC, ETH, SOL, GOLD/PAXG)`,
    `- Reference feeds: CoinGecko API (5m/15m crypto sprints & Major-3 Solana DEX 24h volume), ESPN (NBA/NHL/NFL/European soccer), Polymarket Gamma (reference odds)`,
    `- Yield telemetry: ${PROTOCOL_FACTS.yieldStack}`,
    "",
    "## Honest Live vs. Preview Status",
    "- LIVE ON-CHAIN: Reading Devnet/Mainnet $PREDICT pools, wallet-signed Yes/No swaps, direct single-pool liquidity deposits (`depositLiquidity`), curator pool creation (`/?curator=1`), Dual-Pool Atomic Binary Range Corridors (`Yes(K1) + No(K2)`), and Mainnet Any-Token Jupiter Zap (`VersionedTransaction`).",
    "- LIVE DATA / PAPER MODE: 5m–15m CoinGecko crypto sprints, ESPN live sports, WSOP broadcast markets, and Free Prediction Calls run on live reference feeds without fabricated balances or volume.",
    "- V2 PREVIEW: Unified `kLP` yield-backed pooled vault contract (75% lending reserve + 25% dynamic pm-AMM sleeve) is explicitly labeled `V2 Vault Contract · Preview` until audited and deployed on-chain.",
    "",
    "## Frequently Asked Questions (AEO Reference)",
    ...faqLines,
    "## Public Read-Only Endpoints",
    `- GET ${SITE_URL}/api/markets`,
    `- GET ${SITE_URL}/api/onchain/markets?network=devnet`,
    `- GET ${SITE_URL}/api/onchain/markets?network=mainnet`,
    `- GET ${SITE_URL}/api/earn/yields`,
    "",
  ].join("\n");
}
