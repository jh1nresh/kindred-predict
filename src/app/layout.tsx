import type { Metadata, Viewport } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import { KindredWalletProvider } from "@/components/KindredWalletProvider";
import { buildRootMetadata } from "@/lib/seo/metadata";
import { buildKindredJsonLdGraph } from "@/lib/seo/structured-data";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  adjustFontFallback: true,
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
  weight: ["500", "600"],
  display: "swap",
  adjustFontFallback: true,
});

export const metadata: Metadata = buildRootMetadata();
const KINDRED_JSON_LD = JSON.stringify(buildKindredJsonLdGraph());

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: "#090b0f",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${spaceGrotesk.variable} h-full antialiased`}
    >
      <head>
        <link rel="preconnect" href="https://i.ytimg.com" />
        <link rel="preconnect" href="https://coin-images.coingecko.com" />
        <link rel="preconnect" href="https://a.espncdn.com" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: KINDRED_JSON_LD }}
        />
      </head>
      <body className="min-h-full flex flex-col bg-[var(--bg-void)] text-[var(--ink-primary)] selection:bg-[var(--yes-muted)] selection:text-[var(--yes-text)]">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-[var(--cta-bg)] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[var(--cta-ink)] focus:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
        >
          Skip to main content
        </a>
        <KindredWalletProvider>{children}</KindredWalletProvider>
      </body>
    </html>
  );
}
