---
version: alpha
name: Kindred Obsidian Venue
description: High-conviction obsidian-slate Solana binary pm-AMM prediction exchange with bespoke asset/team emblems, emerald/coral binary actions, pure-white primary CTAs, and strict 2-font tabular typography.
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
typography:
  h1:
    fontFamily: Space Grotesk
    fontSize: 1.875rem
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: -0.025em
  h2:
    fontFamily: Space Grotesk
    fontSize: 1rem
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: -0.015em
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
rounded:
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
    rounded: "{rounded.pill}"
  button-yes:
    backgroundColor: "{colors.yes}"
    textColor: "{colors.neutral}"
    rounded: "{rounded.pill}"
  button-no:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.no-text}"
    rounded: "{rounded.pill}"
  card-market:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    rounded: "{rounded.lg}"
---

## Overview & Visual Direction

**Kindred Obsidian Venue** pairs a deep cool obsidian-slate canvas (`#0E1418`) and elevated slate cards (`#171F24`) with vivid asset/team emblems, electric emerald (`#5AC774`) Yes signals, coral-red (`#FE4E50`) No signals, and a single pure-white (`#FFFFFF`) primary wallet CTA.

## Typography Discipline

- Strict 2-font system: `Space Grotesk` (`500`, `600`) for display headlines and brand identity; `Inter` (`400`, `500`, `600`) with `font-variant-numeric: tabular-nums` for all body copy, prices, payouts, and countdowns.
- Zero `< 13px` text above the fold; sentence-case UI labels throughout.

## Live Data Visualization

- Multi-expiry on-chain `$PREDICT` groups plot their actual on-chain probability term structure across expiries in emerald (`#5AC774`) rather than flat 2-point lines.
- Live sports and micro-sprints render dual-line (`#5AC774` Yes vs `#38BDF8` No) probability curves and zero-DRM 2D obsidian pitch/court telemetry.
