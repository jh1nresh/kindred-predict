import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { KindredWalletProvider } from "@/components/KindredWalletProvider";
import "./globals.css";

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  adjustFontFallback: true,
});

const jetbrains = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  adjustFontFallback: true,
});

export const metadata: Metadata = {
  title: "Kindred — Live Binary pm-AMM Prediction Exchange",
  description:
    "Continuous-time binary prediction markets on Solana powered by dynamic Gaussian pm-AMM liquidity pools.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: "#0b0d13",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrains.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[var(--bg-void)] text-[var(--ink-primary)] selection:bg-[var(--yes-muted)] selection:text-[var(--yes-text)]">
        <KindredWalletProvider>{children}</KindredWalletProvider>
      </body>
    </html>
  );
}
