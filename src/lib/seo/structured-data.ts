import {
  GITHUB_REPO_URL,
  PROTOCOL_FACTS,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_TITLE,
  SITE_URL,
} from "./config";

export interface AeoFaqItem {
  question: string;
  answer: string;
}

export const KINDRED_AEO_FAQS: readonly AeoFaqItem[] = [
  {
    question: "What is Kindred?",
    answer:
      "Kindred is a Solana binary (Yes/No) prediction market terminal built on Paradigm's continuous-time Gaussian Dynamic pm-AMM ($PREDICT, program GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y). It combines a live broadcast theater, real-time WebSocket crypto price charts, zero-liquidation binary range corridors, any-token Jupiter Zap execution, and liquidity vaults.",
  },
  {
    question: "How does Paradigm's Dynamic pm-AMM work on Kindred?",
    answer: `Each binary pool enforces the Gaussian invariant ${PROTOCOL_FACTS.invariant}. Liquidity depth decays smoothly as expiry approaches to bound Loss-Versus-Rebalancing (LVR), while quoting continuous two-sided odds from second zero without manual order books.`,
  },
  {
    question: "What is a Zero-Liquidation Binary Range Corridor on Kindred?",
    answer:
      "Kindred automatically pairs two live on-chain $PREDICT strike pools on the same asset (such as BTC K1 and K2) and buys equal shares of Yes(K1) and No(K2) in a single atomic Solana transaction. Settlement pays $2.00 inside [K1, K2] and guarantees a $1.00 floor outside, with zero margin calls or wick liquidations.",
  },
  {
    question: "Can I trade Kindred prediction markets using SOL, BONK, JitoSOL, or JUP?",
    answer:
      "Yes. On Solana Mainnet, Kindred's Any-Token Jupiter Zap routes SOL, JitoSOL, JUP, BONK, WIF, or any SPL/Token-2022 token held in the connected wallet through Jupiter Swap v1 into USDC and directly into a $PREDICT buy inside one atomic VersionedTransaction. Winning shares redeem for $1.00 USDC.",
  },
  {
    question: "How does Kindred Earn (Direct LP and kLP) work?",
    answer:
      "Liquidity providers can deposit USDC directly into live on-chain $PREDICT pm-AMM pools today to earn swap fees. Kindred also models the V2 kLP yield-backed vault architecture that allocates 75% of reserve USDC into live Solana lending adapters (70% Jupiter Lend jlUSDC and 30% Kamino kUSDC tracked live via DeFiLlama) and 25% into high-turnover pm-AMM pools. V2 kLP is currently a preview architecture.",
  },
] as const;

export function buildKindredJsonLdGraph(): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: SITE_NAME,
        url: SITE_URL,
        logo: `${SITE_URL}/icon.svg`,
        sameAs: [GITHUB_REPO_URL],
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: SITE_URL,
        name: SITE_NAME,
        description: SITE_DESCRIPTION,
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#app`,
        name: SITE_TITLE,
        applicationCategory: "FinanceApplication",
        operatingSystem: "Web",
        url: SITE_URL,
        description: SITE_DESCRIPTION,
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
      {
        "@type": "FAQPage",
        "@id": `${SITE_URL}/#faq`,
        mainEntity: KINDRED_AEO_FAQS.map((faq) => ({
          "@type": "Question",
          name: faq.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: faq.answer,
          },
        })),
      },
    ],
  };
}
