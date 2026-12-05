# Kindred Design System & UI Craft Rules

Durable visual, layout, mobile, motion, and interaction standards for the Kindred institutional live binary pm-AMM prediction exchange. Every UI edit in `src/` must preserve these invariants.

---

## 1. Visual Identity (Midnight-Ink Institutional Terminal)

- **Canvas & Surfaces (`src/app/globals.css`)**:
  - Void canvas: `--bg-void: #0b0d13` (never `#000` or `#000000`)
  - Primary card surface: `--bg-surface: #11141d`
  - Elevated control / active tab: `--bg-elevated: #181c28`
  - Hover surface: `--bg-hover: #1f2433`
- **Borders**:
  - Quiet hairline: `--border-hairline: rgba(232, 238, 248, 0.08)`
  - Focused / active border: `--border-strong: rgba(232, 238, 248, 0.16)`
- **Typography & Ink**:
  - UI sans: `Inter` (`--font-sans`, weights `400`, `500`, `600` only — never `700+` / `font-bold`)
  - Numeric mono: `JetBrains Mono` (`--font-mono`, `.font-mono-num` with `font-variant-numeric: tabular-nums`)
  - Ink hierarchy: `--ink-primary: #eef1f7`, `--ink-secondary: #9aa3b5`, `--ink-muted: #687185`
  - **Sentence case only**: never uppercase wide-tracked labels (`uppercase`, `tracking-wider`, `tracking-widest`).
- **Semantic Binary Trading Tokens**:
  - Yes (Lamb): `--yes: #2eb88a`, `--yes-text: #4cd4a4`, `--yes-muted`, `--yes-border`
  - No (Wolf): `--no: #e05263`, `--no-text: #f27483`, `--no-muted`, `--no-border`
  - Signature accents (emblem & pm-AMM depth only): `--kindred-lamb: #7ee8df`, `--kindred-wolf: #8b7cf6`
- **Radii & Spacing Discipline**:
  - Modals: `rounded-2xl` | Cards: `rounded-xl` | Inputs & primary buttons: `rounded-lg` | Compact pills & table trade buttons: `rounded-md`
  - Zero arbitrary spacing utilities (`p-[...]`, `m-[...]`, `gap-[...]`). Safe-area insets belong in named CSS classes (`.safe-top`, `.safe-bottom`) in `src/app/globals.css`.

---

## 2. Data Resilience (`src/lib/format.ts`, `src/lib/pm-amm.ts`)

All live ESPN, CoinGecko, and user-created market fields must pass through safe formatters and defensive bounds:

- **Shared formatters (`src/lib/format.ts`)**: Never duplicate currency, micro-price, or countdown helpers across components. Always guard `NaN`, `Infinity`, `<= 0`, and extreme magnitudes (`$999.9M` / `$1.48B`).
- **Sub-cent Solana micro-prices**: Use `formatTokenPrice` (subscript notation such as `$0.0₇123` for `< $0.0001`) paired with `title={formatExactTokenPrice(price)}` so micro-cap tokens never collapse to `$0.0000000`.
- **Flex & grid truncation**: Every variable-length text container inside flex/grid must have `min-w-0` (`minmax(0, 1fr)` in grid), `truncate` for single-line metadata or `line-clamp-2 break-words` for market questions, plus `title` attributes for full inspection. Never pair `flex-wrap` with a `min-w-0 flex-1` headline beside a `shrink-0` metrics/controls block on mobile (flexbox will shrink the title to ~100px instead of wrapping) — always stack with `flex-col sm:flex-row` on `<sm`. Never truncate numeric prices, odds, or amounts.
- **Explicit empty states**: Every collection surface (`TodaySlate`, `FeaturedLiveMarket`, `LiveFlowPanel`, Markets Table, `ArenaCharts` history/trades/feed, `TradeTicket` Sell tab) must render a calm empty state with a recovery action when zero items exist.
- **Dev stress fixture**: In development mode, test `?data=worst` and `?data=empty` (`src/data/worst-case-markets.ts`) whenever modifying card, table, or chart layouts.

---

## 3. Layout Stability (Zero CLS)

- **Viewport & scrollbar stability**: `html { scrollbar-gutter: stable; }` prevents horizontal jumps when navigating between Lobby and Arena or opening modals.
- **Font metric matching**: Both `Inter` and `JetBrains_Mono` use `display: "swap"` and `adjustFontFallback: true`.
- **No weight-swap jitter**: Nav links, filter tabs, timeframe tabs, and ticket tabs keep a constant `font-medium` weight across active and inactive states, differentiating state via ink color, surface fill, or underline border only.
- **Reserved geometry**:
  - `TodaySlate` cards use fixed `h-32` inside a `min-h-34` track.
  - Lobby showcase panels (`FeaturedLiveMarket`, `LiveFlowPanel`) share `min-h-104` with a `min-h-14` headline slot.
  - Markets Table uses `table-fixed` (`min-w-196`) with fixed numeric column widths (`w-24`, `w-20`, `w-28`) and `.font-mono-num` on all ticking odds and countdowns.
  - `ArenaCharts` probability chart has fixed `h-56` and caps X-axis labels to at most 6 ticks; bottom analytics panels share `min-h-72` so async `/api/sports/summary` loads never jump the footer.
  - `TradeTicket` tabs share `min-h-104` and render confirmation toasts inside the fixed `h-9` footer status slot so firing/dismissing toasts causes `0px` vertical shift.

---

## 4. Mobile-Native Platform Rules

- **Viewport metadata (`src/app/layout.tsx`)**: Export `viewport` with `viewportFit: "cover"`, `interactiveWidget: "resizes-content"`, `themeColor: "#0b0d13"`, and `colorScheme: "dark"`. Never set `userScalable: false` or `maximumScale: 1`.
- **Prevent iOS Safari input auto-zoom**: Every `<input>`, `<select>`, and `<textarea>` renders at `16px` on mobile (`text-base sm:text-sm` or `text-base sm:text-xs`), backed by `@media (pointer: coarse)` in `globals.css`. Always set `inputMode`, `enterKeyHint`, `autoCapitalize`, and `autoCorrect` appropriately.
- **Dynamic viewport & safe areas**: Use `min-h-dvh` (never `min-h-screen`), `.safe-top` on sticky headers, `.safe-bottom` on footers and modal backdrops, and `max-h-[calc(100dvh-2rem)]` on modal panels.
- **Touch & scroll physics**:
  - Global `-webkit-tap-highlight-color: transparent`, `-webkit-text-size-adjust: 100%`, and `overscroll-behavior-y: none`.
  - `touch-action: manipulation` and `user-select: none` on controls only (never on `body` so addresses/rules stay selectable).
  - Horizontal scroll tracks (`TodaySlate`, filter tabs, Markets Table, Arena switcher, Analytics tabs) use `.scroll-strip` (`-webkit-overflow-scrolling: touch; overscroll-behavior-x: contain`).
  - Critical mobile tap targets are `>= 40px` (`h-10 sm:h-8` / `h-11 sm:h-9` / `h-10 w-10 sm:h-7 sm:w-7`).
  - Interactive charts bind pointer events (`onPointerDown` / `onPointerMove`) with `touch-pan-y` so mobile scrubbing works without blocking vertical scroll.

---

## 5. Motion & Craft Standards

- **Single easing curve**: `--ease-out: cubic-bezier(0.22, 1, 0.36, 1)` configured globally in `@theme inline` as `--default-transition-timing-function`.
- **Tight durations**: `120ms` tactile press scale, `140–160ms` color/opacity feedback, `180ms` modal `@starting-style` entry (`scale(0.96)` + `opacity: 0` -> `scale(1)` + `opacity: 1`), `200ms` `DualityBar` `scaleX` transition.
- **Forbidden motion**: Zero `transition-all`, zero animated layout properties (`width`, `height`, `top`, `left`, `margin`, `padding`), zero `scale(0)`, zero `ease-in`.
- **Interruptible press feedback**: Use `.btn-crisp` (`active:scale(0.98)` on `120ms var(--ease-out)`) for all tactile buttons.
- **Strict `prefers-reduced-motion: reduce`**: Disables pulsing dots, spin animations, press transforms, smooth scrolling, and modal scale transforms while preserving quiet opacity/color cues.
- **Keyboard accessibility**: Global `:focus-visible` outline (`2px solid var(--border-strong)`, `2px` offset) across buttons, links, tabs, inputs, and keyboard-activatable table rows (`tabIndex={0}` + `Enter`/`Space`).
