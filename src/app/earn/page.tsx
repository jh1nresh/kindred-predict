import type { Metadata } from "next";
import { KindredApp } from "@/components/KindredApp";
import { SITE_NAME, SITE_URL } from "@/lib/seo/config";

export const metadata: Metadata = {
  title: "Earn & Liquidity — kLP Anchor Vault, Direct LP & Range Corridors",
  description:
    "Supply direct liquidity to live Solana $PREDICT pm-AMM pools, mint kLP shares on the Devnet Anchor vault with an on-chain 75%/25% reserve cap, or trade zero-liquidation binary range corridors.",
  alternates: {
    canonical: "/earn",
  },
  openGraph: {
    title: `Earn & Liquidity | ${SITE_NAME}`,
    description:
      "Live Solana $PREDICT Direct LP pools, Devnet kLP Anchor Vault, DeFiLlama jlUSDC/kUSDC adapters, and zero-liquidation range corridors.",
    url: `${SITE_URL}/earn`,
  },
};

export default function EarnPage() {
  return <KindredApp initialTab="earn" />;
}
