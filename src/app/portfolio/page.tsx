import type { Metadata } from "next";
import { KindredApp } from "@/components/KindredApp";
import { SITE_NAME, SITE_URL } from "@/lib/seo/config";

export const metadata: Metadata = {
  title: "Portfolio & Positions — Live On-Chain Solana Holdings",
  description:
    "Track live on-chain Solana $PREDICT outcome token balances, Free Prediction Call win streaks, and shareable 1200x630 PNG prediction slips.",
  alternates: {
    canonical: "/portfolio",
  },
  openGraph: {
    title: `Portfolio & Positions | ${SITE_NAME}`,
    description:
      "Live on-chain Solana $PREDICT outcome positions, Free Prediction Call streaks, and Solscan receipts.",
    url: `${SITE_URL}/portfolio`,
  },
};

export default function PortfolioPage() {
  return <KindredApp initialTab="portfolio" />;
}
