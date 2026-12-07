---
version: alpha
name: Kindred Hardware Instruments
description: Warm architectural stone canvas with matte anodized carbon instrument tiles, 24-segment Signal Orange LED probability meters, and crisp tactile pill controls.
---

# Kindred Hardware Instruments

Visual source of truth for Kindred (`kindred-predict`), a continuous-time `pm-AMM` prediction market on Solana. Inspired by Dieter Rams, Teenage Engineering hardware modules, and `@desdivj`'s precision widget craft: an airy warm-stone canvas (`#E6E5E1`) holds matte carbon squircle instrument tiles (`#141414`), glowing 24-segment Signal Orange (`#FF4F17`) probability meters, and high-contrast payout multiplier pills (`Yes 3.85×` / `No 1.35×`).

## Colors

Warm stone backdrop (`#E6E5E1`) keeps the page bright and calm while matte carbon tiles (`#141414`) give every market physical object craft. Signal Orange (`#FF4F17`) serves as the single unmistakable hardware accent (paired with deep carbon `#141414` legends for `>= 5.8:1` WCAG AA contrast), alongside pure white (`#FFFFFF`) tactile pills and accessible semantic tokens (`#047857` / `#BE123C`) for PnL and status.

```yaml
colors:
  stone: "#ECEBE6"
  stone-soft: "#FAF9F6"
  stone-pill: "#DFDDD6"
  carbon: "#141414"
  carbon-raised: "#1F1F1F"
  primary: "#141414"
  ink-muted: "#52524E"
  ink-light: "#F5F5F3"
  ink-light-muted: "#A3A39E"
  signal-orange: "#FF4F17"
  signal-soft: "#FFF1EC"
  signal-ink: "#B83206"
  white: "#FFFFFF"
  yes-soft: "#ECFDF5"
  yes-ink: "#047857"
  no-soft: "#FFF1F2"
  no-ink: "#BE123C"
```

## Typography

`Space Grotesk` (500/600) for geometric display headlines and oversized probabilities/multipliers, `Inter` (400/500/600) for clean UI copy, and `JetBrains Mono` (`tabular-nums`) for live odds, vaults, shares, and countdowns. Sentence case everywhere; hold constant weight (`500`/`600`) across tab states.

```yaml
typography:
  display-prob:
    fontFamily: Space Grotesk
    fontSize: 34px
    fontWeight: 600
    lineHeight: 1
    letterSpacing: -0.03em
  h1:
    fontFamily: Space Grotesk
    fontSize: 24px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: -0.025em
  card-title:
    fontFamily: Space Grotesk
    fontSize: 17px
    fontWeight: 600
    lineHeight: 1.28
    letterSpacing: -0.015em
  body:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  caption:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.4
  mono-num:
    fontFamily: JetBrains Mono
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.2
    fontFeature: '"tnum" 1'
```

## Spacing & Radii

Generous squircle hardware geometry (`24px`–`28px` tiles, `9999px` pill controls) on a calm `16px` grid.

```yaml
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 22px
  xl: 24px
rounded:
  sm: 8px
  md: 12px
  lg: 20px
  tile: 28px
  full: 9999px
```

## Components

Single-source component bindings referencing the tokens above (all pairs verified WCAG AA `>= 4.5:1`).

```yaml
components:
  page-canvas:
    backgroundColor: "{colors.stone}"
    textColor: "{colors.primary}"
    typography: "{typography.body}"
  nav-bar:
    backgroundColor: "{colors.stone}"
    textColor: "{colors.primary}"
    height: 60px
  nav-pill-group:
    backgroundColor: "{colors.stone-pill}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
  instrument-tile:
    backgroundColor: "{colors.carbon}"
    textColor: "{colors.ink-light}"
    typography: "{typography.card-title}"
    rounded: "{rounded.tile}"
    padding: "{spacing.lg}"
  instrument-meta:
    backgroundColor: "{colors.carbon-raised}"
    textColor: "{colors.ink-light-muted}"
    typography: "{typography.mono-num}"
    rounded: "{rounded.sm}"
  pill-yes:
    backgroundColor: "{colors.signal-orange}"
    textColor: "{colors.primary}"
    typography: "{typography.mono-num}"
    rounded: "{rounded.full}"
  pill-no:
    backgroundColor: "{colors.white}"
    textColor: "{colors.primary}"
    typography: "{typography.mono-num}"
    rounded: "{rounded.full}"
  surface-panel:
    backgroundColor: "{colors.stone-soft}"
    textColor: "{colors.primary}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: "{spacing.xl}"
  badge-signal:
    backgroundColor: "{colors.signal-soft}"
    textColor: "{colors.signal-ink}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
  pnl-positive:
    backgroundColor: "{colors.yes-soft}"
    textColor: "{colors.yes-ink}"
    typography: "{typography.mono-num}"
    rounded: "{rounded.sm}"
  pnl-negative:
    backgroundColor: "{colors.no-soft}"
    textColor: "{colors.no-ink}"
    typography: "{typography.mono-num}"
    rounded: "{rounded.sm}"
```

## Layout, Motion & Craft Rules

- **Lobby (Calm Contrast Hierarchy, Zero Eye Fatigue):** Sticky warm-stone header with segmented `Markets | Portfolio` pill, followed by **one matte-carbon Trending Spotlight module** (`#141414` with glowing Signal Orange indicator) as the clear focal anchor. Below sits a single category bar and a 3-column grid of **calm warm-ivory cards (`#FAF9F6`)** — supporting both **single binary markets** and **Polymarket-style multi-option event cards** (grouping multi-date/multi-strike `$PREDICT` pools under one asset card).
- **Card Craft:** Regular cards use calm charcoal ticks with a single Signal Orange tip indicator and soft-tinted `Yes` / `No` keys (hovering fills solid) so scanning 20+ markets never causes visual fatigue.
- **Progressive Disclosure (Arena & Portfolio):** Clicking any tile or key opens the bright warm-paper Arena (probability chart, live stream/race stage, `pm-AMM` depth ladder, sticky `TradeTicket`) or Portfolio view with crisp dark ink and Signal Orange accents.
- **Motion:** Fast, interruptible transitions (`120–180ms`, `cubic-bezier(0.22, 1, 0.36, 1)`) on GPU-composited properties only; tactile press feedback (`scale(0.98)`); full `prefers-reduced-motion: reduce` support.
- **Data Integrity & Repo Guards:** Route all currency, odds, micro-prices, and countdowns through `src/lib/format.ts`; never fabricate volume, fills, or trader counts; preserve all mechanical checks in `tests/repo-guards.test.mjs`.
