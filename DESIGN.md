# Kindred UI Craft & Judgment Rules

Irreducible design, layout, and interaction decisions for `src/`. Mechanically enforceable bans (`#000`, `transition-all`, arbitrary spacing, uppercase wide tracking, weight `700+`, `min-h-screen`, `scale(0)`/`ease-in`, client-side secrets, `Date.now()` in initial `useState`, viewport & CSS contracts) are enforced by [`tests/repo-guards.test.mjs`](./tests/repo-guards.test.mjs) (`pnpm test`) and live token values live in [`src/app/globals.css`](./src/app/globals.css) and [`src/app/layout.tsx`](./src/app/layout.tsx).

## Visual Hierarchy & Restraint

- **Midnight-Ink terminal:** Dark layered ink surfaces with hairline borders and tabular mono numerals (`.font-mono-num`). Reserve `--kindred-lamb` / `--kindred-wolf` strictly for the emblem and pm-AMM depth curves — never decorative chrome.
- **Radii scale:** Modals `rounded-2xl`, cards `rounded-xl`, inputs & primary CTAs `rounded-lg`, compact pills & table trade buttons `rounded-md`.
- **Editorial voice:** Sentence case everywhere; differentiate active tabs via ink color, surface fill, or underline border while holding constant `font-medium` weight (zero weight-swap jitter).

## Data Resilience & Truncation

- Route every live currency, percentage, micro-price, and countdown through [`src/lib/format.ts`](./src/lib/format.ts) — never duplicate formatters in components. Pair `formatTokenPrice` with `title={formatExactTokenPrice(price)}`.
- Variable-length text inside flex/grid must have `min-w-0` (`minmax(0, 1fr)`), `truncate` (single-line) or `line-clamp-2 break-words` (questions), plus a `title` attribute. Never truncate numeric prices, odds, or amounts.
- Never pair `flex-wrap` with a `min-w-0 flex-1` headline beside a `shrink-0` metrics/controls block on mobile; stack with `flex-col sm:flex-row` on `<sm`.
- Every collection surface must render a calm empty state with a recovery action when zero items exist.
- In dev mode, verify card, table, and chart edits against `?data=worst` and `?data=empty`.

## Layout Stability, Mobile & Motion Craft

- Reserve fixed/minimum heights for async feeds, charts (cap X-axis ticks to `<= 6`), tabs, and toast slots so live updates and feedback toasts produce zero vertical CLS.
- Keep critical mobile tap targets `>= 40px`, render inputs/selects at `text-base sm:text-sm` (or `sm:text-xs`) with appropriate `inputMode` / `enterKeyHint` / `autoCapitalize` / `autoCorrect`, and bind interactive charts with pointer events + `touch-pan-y`.
- Keep interactive motion tight (`120–200ms`) and interruptible (`.btn-crisp` for tactile press, GPU-composited `opacity`/`transform` only); preserve quiet color/opacity cues under `prefers-reduced-motion: reduce`.
