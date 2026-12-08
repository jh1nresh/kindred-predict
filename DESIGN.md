---
version: alpha
name: Kindred Obsidian Terminal
description: Institutional Solana DeFi binary pm-AMM prediction terminal combining a deep obsidian canvas, 1px hairline grids, emerald/rose binary execution, kLP yield vault cards, zero-liquidation range corridor badges, and any-token Jupiter Zap currency pills.
colors:
  primary: "#FFFFFF"
  secondary: "#C7D1DC"
  tertiary: "#22C55E"
  neutral: "#090B0F"
  surface: "#11141B"
  elevated: "#171B24"
  subtle: "#1C222D"
  hover: "#212836"
  border-hairline: "#1E2430"
  border-strong: "#2E3748"
  ink-muted: "#8B97A8"
  yes: "#22C55E"
  yes-hover: "#16A34A"
  yes-text: "#4ADE80"
  no: "#F43F5E"
  no-hover: "#E11D48"
  no-text: "#FB7185"
  accent-sky: "#38BDF8"
  yield-surface: "#0F1716"
  yield-badge: "#122620"
  yield-text: "#34D399"
  yield-border: "#1E3A32"
  yield-caution-bg: "#1F1A11"
  yield-caution-text: "#FBBF24"
  range-surface: "#0E1722"
  range-text: "#7DD3FC"
  range-border: "#1E3A54"
  zap-surface: "#151423"
  zap-accent: "#A78BFA"
  zap-text: "#C4B5FD"
  zap-border: "#2E2A4A"
  op1-screen: "#07090D"
  op1-border: "#222A3A"
  op1-grid: "#1B2230"
  op1-cobalt: "#60A5FA"
  op1-cobalt-soft: "#6C8CFF"
  op1-chalk: "#F4F7FA"
  y2k-chrome: "#DCE6F2"
typography:
  display-lg:
    fontFamily: Space Grotesk
    fontSize: 2.25rem
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: -0.03em
  h1:
    fontFamily: Space Grotesk
    fontSize: 1.875rem
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: -0.025em
  h2:
    fontFamily: Space Grotesk
    fontSize: 1.125rem
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: -0.015em
  h3:
    fontFamily: Space Grotesk
    fontSize: 0.9375rem
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: -0.01em
  body:
    fontFamily: Inter
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: Inter
    fontSize: 0.8125rem
    fontWeight: 500
    lineHeight: 1.4
  metric-lg:
    fontFamily: Inter
    fontSize: 1.5rem
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: -0.02em
    fontFeature: '"tnum" 1'
  metric-sm:
    fontFamily: Inter
    fontSize: 0.8125rem
    fontWeight: 500
    lineHeight: 1.35
    fontFeature: '"tnum" 1'
  op1-numeral:
    fontFamily: Space Grotesk
    fontSize: 2rem
    fontWeight: 300
    lineHeight: 1
    letterSpacing: -0.04em
    fontFeature: '"tnum" 1'
rounded:
  xs: 6px
  sm: 8px
  md: 12px
  lg: 16px
  pill: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.neutral}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: 36px
  button-yes:
    backgroundColor: "{colors.yes}"
    textColor: "{colors.neutral}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: 36px
  button-yes-hover:
    backgroundColor: "{colors.yes-hover}"
    textColor: "{colors.neutral}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: 36px
  button-no:
    backgroundColor: "{colors.no}"
    textColor: "{colors.neutral}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: 36px
  button-no-hover:
    backgroundColor: "{colors.no-hover}"
    textColor: "{colors.primary}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: 36px
  button-no-outline:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.no-text}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: 36px
  card-market:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: "{spacing.md}"
  card-elevated:
    backgroundColor: "{colors.elevated}"
    textColor: "{colors.secondary}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "{spacing.md}"
  card-subtle:
    backgroundColor: "{colors.subtle}"
    textColor: "{colors.secondary}"
    typography: "{typography.metric-sm}"
    rounded: "{rounded.sm}"
    padding: "{spacing.sm}"
  row-hover:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.primary}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "{spacing.sm}"
  nav-segment-active:
    backgroundColor: "{colors.elevated}"
    textColor: "{colors.primary}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: 28px
  nav-segment-inactive:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: 28px
  badge-yes:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.yes-text}"
    typography: "{typography.metric-sm}"
    rounded: "{rounded.pill}"
    padding: "{spacing.xs}"
  badge-live-telemetry:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.accent-sky}"
    typography: "{typography.metric-sm}"
    rounded: "{rounded.pill}"
    padding: "{spacing.xs}"
  card-earn-klp:
    backgroundColor: "{colors.yield-surface}"
    textColor: "{colors.primary}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: "{spacing.lg}"
  badge-earn-apy:
    backgroundColor: "{colors.yield-badge}"
    textColor: "{colors.yield-text}"
    typography: "{typography.metric-sm}"
    rounded: "{rounded.pill}"
    padding: "{spacing.xs}"
  callout-earn-caution:
    backgroundColor: "{colors.yield-caution-bg}"
    textColor: "{colors.yield-caution-text}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "{spacing.sm}"
  badge-range-corridor:
    backgroundColor: "{colors.range-surface}"
    textColor: "{colors.range-text}"
    typography: "{typography.metric-sm}"
    rounded: "{rounded.xs}"
    padding: "{spacing.xs}"
  pill-jupiter-zap:
    backgroundColor: "{colors.zap-surface}"
    textColor: "{colors.zap-text}"
    typography: "{typography.metric-sm}"
    rounded: "{rounded.pill}"
    padding: "{spacing.xs}"
  pill-jupiter-zap-active:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.zap-accent}"
    typography: "{typography.metric-sm}"
    rounded: "{rounded.pill}"
    padding: "{spacing.xs}"
  divider-hairline:
    backgroundColor: "{colors.border-hairline}"
    height: 1px
  divider-strong:
    backgroundColor: "{colors.border-strong}"
    height: 1px
  divider-yield:
    backgroundColor: "{colors.yield-border}"
    height: 1px
  divider-range:
    backgroundColor: "{colors.range-border}"
    height: 1px
  divider-zap:
    backgroundColor: "{colors.zap-border}"
    height: 1px
  op1-screen:
    backgroundColor: "{colors.op1-screen}"
    textColor: "{colors.op1-chalk}"
    typography: "{typography.op1-numeral}"
    rounded: "{rounded.md}"
    padding: "{spacing.md}"
  op1-tag-cobalt:
    backgroundColor: "{colors.op1-screen}"
    textColor: "{colors.op1-cobalt}"
    typography: "{typography.metric-sm}"
    rounded: "{rounded.xs}"
    padding: "{spacing.xs}"
  op1-tag-periwinkle:
    backgroundColor: "{colors.op1-screen}"
    textColor: "{colors.op1-cobalt-soft}"
    typography: "{typography.metric-sm}"
    rounded: "{rounded.xs}"
    padding: "{spacing.xs}"
  divider-op1-bezel:
    backgroundColor: "{colors.op1-border}"
    height: 1px
  divider-op1-grid:
    backgroundColor: "{colors.op1-grid}"
    height: 1px
  y2k-chrome-cta:
    backgroundColor: "{colors.y2k-chrome}"
    textColor: "{colors.neutral}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: 36px
---

## Overview

**Kindred Obsidian Terminal** is an institutional Solana DeFi prediction exchange built on continuous-time Gaussian `pm-AMM` liquidity pools (`$PREDICT`). The aesthetic pairs a deep jet-obsidian canvas (`#090B0F`), matte slate execution surfaces (`#11141B`), and razor-sharp `1px` hairline dividers (`#1E2430`) with high-contrast tabular numbers and disciplined semantic color coding across four core financial surfaces:

1. **Binary Market Execution**: Emerald (`#22C55E`) Yes signals, rose (`#F43F5E`) No signals, and a single pure-white (`#FFFFFF`) primary wallet CTA.
2. **Earn / `kLP` Yield Vaults**: Deep obsidian-emerald vault surfaces (`#0F1716`) with emerald-mint APY readouts (`#34D399`) and amber LVR/preview callouts (`#FBBF24`).
3. **Zero-Liquidation Range Corridors**: Deep obsidian-sky corridor badges (`#0E1722`) with sky-blue strike boundaries (`#7DD3FC`) distinguishing `$1` guaranteed floor wings from `$2` corridor payout zones.
4. **Any-Token Jupiter Zap**: Obsidian-violet currency pills (`#151423`) with crisp violet token tags (`#C4B5FD`) signaling atomic Solana swap-to-trade routing.

## Colors

All color pairs maintain WCAG AA (`>= 4.5:1`) or AAA contrast against their dark obsidian surfaces. Pure `#000000` black is forbidden to prevent OLED smearing and preserve surface hierarchy.

- **Canvas & Surface Ramp:** `#090B0F` (`neutral`) canvas -> `#11141B` (`surface`) panels -> `#171B24` (`elevated`) active segments and nested metrics -> `#1C222D` (`subtle`) recessed cells -> `#212836` (`hover`) interactive hover rows.
- **Hairline Borders:** `#1E2430` (`border-hairline`) defines grid cadence and table dividers; `#2E3748` (`border-strong`) marks active controls, focused rings, and hover states.
- **Typography Ink:** `#FFFFFF` (`primary`) for primary figures and titles, `#C7D1DC` (`secondary`) for supporting copy and inactive tabs, `#8B97A8` (`ink-muted`) for timestamps, units, and attribution (`Data by CoinGecko API`).
- **Binary Execution:** `#22C55E` / `#4ADE80` (`yes` / `yes-text`) for Yes bids and positive liquidity flow; `#F43F5E` / `#FB7185` (`no` / `no-text`) for No bids and risk alerts; `#38BDF8` (`accent-sky`) for focus rings and live telemetry curves.
- **Earn / `kLP` Yield Tokens:** `#0F1716` (`yield-surface`), `#122620` (`yield-badge`), `#34D399` (`yield-text`), `#1E3A32` (`yield-border`), plus `#1F1A11` / `#FBBF24` (`yield-caution-bg` / `yield-caution-text`) for honest LVR and V2 preview disclosures.
- **Range Corridor Tokens:** `#0E1722` (`range-surface`), `#7DD3FC` (`range-text`), `#1E3A54` (`range-border`) for `[K_low, K_high]` zero-liquidation spread badges and payoff indicators.
- **Jupiter Zap Tokens:** `#151423` (`zap-surface`), `#A78BFA` (`zap-accent`), `#C4B5FD` (`zap-text`), `#2E2A4A` (`zap-border`) for SPL currency selector pills (`USDC`, `SOL`, `JitoSOL`, `JUP`, `BONK`, `WIF`, and connected wallet SPL tokens).
- **OP-1 OLED Instrument Tokens:** `#07090D` (`op1-screen`) recessed matte OLED display wells, `#222A3A` (`op1-border`) crisp bezel hairlines, `#1B2230` (`op1-grid`) wireframe/unlit-LED grids, and the 4 OP-1 encoder phosphor channels: cobalt (`#60A5FA` / `#6C8CFF`), phosphor emerald (`#22C55E` / `#4ADE80`), chalk white (`#F4F7FA`), and coral-red (`#F43F5E` / `#FB7185`).

## Typography

Strict 2-font institutional system loaded via `next/font/google` with zero weights at or above `700`:

- **Display & Identity (`Space Grotesk`, `500`/`600`):** Brand wordmark, arena/lobby headlines, and hero percentage figures with tight `-0.025em` tracking.
- **UI & Tabular Financial Data (`Inter`, `400`/`500`/`600`):** All body copy, order tickets, APY tables, strike ranges, and live balances using `.font-mono-num` (`font-variant-numeric: tabular-nums`) so numbers never jitter during live updates.
- **OP-1 OLED Readout Numerals (`.op1-numeral`, `300`):** Tall ultra-light geometric tabular figures (`-0.04em` tracking, `line-height: 1`) paired with rotary encoder arcs and oscilloscope displays.
- **Size Floor:** No text smaller than `13px` (`0.8125rem`) above the fold. Sentence-case labels only — never `uppercase` or `tracking-wider`.

## Layout

- **Container:** Centered `max-w-[1440px]` responsive workspace with `px-3 sm:px-6` horizontal padding and sticky `h-14 sm:h-16` top navigation bar (`Markets | Earn | Portfolio`).
- **Spacing Rhythm:** Standard Tailwind 4px/8px scale (`xs: 4px`, `sm: 8px`, `md: 16px`, `lg: 24px`, `xl: 32px`). Arbitrary spacing classes (`p-[...]`, `m-[...]`, `gap-[...]`) are disallowed.
- **Viewport Stability:** Use `min-h-dvh` (never `min-h-screen`), `scrollbar-gutter: stable`, and `viewportFit: "cover"` with `interactiveWidget: "resizes-content"`.

## Elevation & Depth

Hierarchy is expressed through tonal contrast (`#090B0F` -> `#11141B` -> `#171B24`) and crisp `1px` borders (`#1E2430` / `#2E3748`), paired with a subtle `1px` top inner sheen (`rgba(255, 255, 255, 0.035)`) on terminal panels and modal popovers rather than heavy drop shadows.

## Shapes

- **Terminal Panels & Market Cards:** `16px` (`rounded-2xl` / `lg`) outer radius for hero/vault panels; `12px` (`rounded-xl` / `md`) for popovers, order tickets, and table containers.
- **Data Badges & Strike Chips:** `6px`–`8px` (`xs`–`sm`) for compact Range corridor tags and keyboard hints (`/`).
- **Navigation & Action Pills:** `9999px` (`pill`) for segmented nav controls (`Markets | Earn | Portfolio`, `Devnet | Mainnet`), binary execution buttons, and Jupiter Zap currency pills.

## Motion & Micro-interaction

Motion is restrained, non-layout, and interruptible using `--ease-out: cubic-bezier(0.22, 1, 0.36, 1)`:

- **State transitions (`140ms`):** Explicitly target `background-color`, `border-color`, `color`, `opacity`, or `transform`. Never use `transition-all`.
- **Modal & popover entry (`180ms`):** GPU-composited `@starting-style` fade + `scale(0.96 -> 1)` (never `scale(0)` or `ease-in`).
- **Tactile press (`120ms`):** `.btn-crisp` subtle `scale(0.98)` active feedback, disabled automatically under `@media (prefers-reduced-motion: reduce)`.

## Voice & Content Strategy

- **Tone of voice:** Institutional, verifiable, and transparent. Never fabricate APYs, TVLs, historical PnL, or synthetic balances; display `—` or explicit preview badges (`V2 Vault Contract · Preview`) when on-chain contracts or upstream feeds are unavailable.
- **Capitalization:** Sentence case across navigation, headings, buttons, and table headers (`Search markets…`, `Deposit USDC`, `Zero liquidation`).
- **Data Attribution:** Keep `Data by CoinGecko API` visibly attributed in the top navigation and market data surfaces.
- **Financial Notation:** Prefix USD amounts with `$`, show basis points / percentages with tabular alignment, and preserve `pm-AMM`, `kLP`, `jlUSDC`, `kUSDC`, and token tickers with `translate="no"`.

## Components

- **Top Navigation (`TopNav.tsx`):** Sticky obsidian bar housing the Kindred emblem, bordered segmented primary navigation (`Markets | Earn | Portfolio`), `/` quick-search pill, bordered `Devnet | Mainnet` network toggle with live status dot, `Data by CoinGecko API` attribution, and the sole pure-white wallet CTA pill.
- **Earn / `kLP` Yield Vault Cards (`.yield-card`):** Obsidian-emerald container (`#0F1716`, `1px` emerald hairline) pairing live DeFiLlama `jlUSDC` / `kUSDC` yield badges (`#122620` / `#34D399`) with transparent LVR caution callouts (`#1F1A11` / `#FBBF24`) and direct on-chain `$PREDICT` pool deposit rows.
- **Range Corridor Badges (`.corridor-badge`):** Deep sky-obsidian tags (`#0E1722` / `#7DD3FC`) highlighting `[K_low, K_high]` strike corridors, `Zero liquidation` status, and `$1 floor / $2 corridor win` payoff bars.
- **Jupiter Zap Currency Pills (`.zap-pill`):** Deep violet-obsidian selector pills (`#151423` / `#C4B5FD`) inside the Buy ticket enabling atomic SPL-to-USDC swap quotes and execution across preset and wallet-held tokens.
- **OP-1 OLED Instrument Primitives (`Op1Primitives.tsx`, `.op1-screen`, `.op1-box-tag`):** Recessed matte `#07090D` OLED wells housing crisp `1.5px` vector instrumentation — segmented LED meters (`Op1LedMeter`), 4-color rotary encoder dials (`Op1RotaryDial`), `1px` rectangular hardware tags (`Op1BoxTag`), 3D isometric `pm-AMM` liquidity decay waterfalls (`Op1WaterfallSurface`), USDC-to-`pm-AMM` yield schematics (`Op1YieldSchematic`), and dual-reel sprint tape clocks (`Op1TapeReelClock`).

## Do's and Don'ts

- Do preserve the exact Obsidian palette (`#090B0F` canvas, `#11141B` surface, `#1E2430` hairline borders, `#22C55E` Yes, `#F43F5E` No) across every terminal view.
- Do use `.font-mono-num` (`tabular-nums`) for every price, probability, APY, strike, and countdown.
- Don't use `#000`/`#000000`, `transition-all`, arbitrary spacing (`p-[...]`, `m-[...]`, `gap-[...]`), `uppercase`/`tracking-wider`, font weights `>= 700`, `min-h-screen`, `scale(0)`, or `ease-in`.
- Don't fabricate APYs, TVLs, or wallet cash balances; surface live on-chain or upstream states honestly.
