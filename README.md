# Kindred (`kindred-predict`)

**Continuous-time binary prediction markets on Solana, built natively on Paradigm's Dynamic `pm-AMM`.**

- **Live App:** https://kindred.jeezlabs.io
- **Solana Program (`$PREDICT` `pm-AMM`):** `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (`@pm-amm/sdk@0.2.0`)
- **Design System:** [DESIGN.md](./DESIGN.md) (*Hardware Instruments*, validated with `@google/design.md lint` — 0 errors, 0 warnings)
- **Distribution Wedge:** [Chrome Side-Panel Extension](./extension/README.md) (Manifest V3 — trade live pools alongside any stream with zero DRM friction)

---

## The Wedge: Continuous Diffusion & Long-Tail Binary Markets

Order-book prediction venues (CLOBs) dominate long-dated macro and political headlines where professional market makers quote tight spreads. They break down on **short-expiry, long-tail, continuously evolving markets**—crypto/commodity strike ladders, 1-hour Solana DEX token sprints, live in-game sports scorelines, and poker/esports broadcasts—where order books sit empty or stale.

Kindred focuses strictly on markets that fit the mathematical assumptions of **Dynamic `pm-AMM`** (including the on-chain `$PREDICT` minimum duration of `300s / 5m` and 200 bps LP protection fee):
1. **5m–15m Same-Feed Micro-Markets (`$1 / $5` Micro-Stakes):** Rolling 5m/15m CoinGecko Solana DEX micro-sprints, 12m/15m live sports quarter/checkpoint windows, and 1-click on-chain `5m / 12m / 15m` micro-pool creation (`?curator=1`). Unlike ultra-short 15-second broadcast markets that suffer from 4–40s stream latency arbitrage, Kindred enforces **Observation Feed === Settlement Feed** (CoinGecko Onchain / official ESPN linescores) over `≥ 300s` continuous windows so LPs stay protected.
2. **On-Chain Crypto & Commodity Target Ladders (`$PREDICT` Devnet/Mainnet):** Multi-expiry / multi-strike binary pools (`SOL`, `BTC`, `ETH`, `Gold`, `SOL/ETH ratio`, DeFi TVL) grouped into Polymarket-style multi-option event cards where every row executes directly against its own real Solana `pm-AMM` PDA pool.
3. **Live In-Game Sports, 2D Telemetry & Official Broadcast Arenas:** Real-time ESPN scoreboards, 2D hardware pitch/court momentum telemetry (zero DRM), play-by-play, and Polymarket cross-venue reference pricing across **Premier League, Bundesliga, Serie A, La Liga, Ligue 1, NBA, NHL, and NFL**. Pre-game slates stay tucked in `Upcoming` and automatically promote to the main Lobby only once live play begins, alongside 1-click on-chain **WSOP Poker** pool creation with official free-to-embed YouTube/Kick streams.

---

## Why `pm-AMM` (vs. CLOB, LMSR, CPMM, Parimutuel)

| Mechanism | Failure Mode on Short-Expiry Long-Tail Markets | How Kindred + Dynamic `pm-AMM` Solves It |
| --- | --- | --- |
| **Order Book (CLOB)** | Requires active market makers per pool; long-tail token sprints & live niche matches have wide spreads or zero depth. | Single passive liquidity pool provides continuous 2-sided quotes from second 0 without human MMs. |
| **Constant-Product (`xy = k`)** | Treats outcome tokens like unbounded spot assets; massive LP loss near `p → 0` or `p → 1` and near expiry `T`. | Gaussian score invariant `(y - x)Φ((y - x)/L) + Lφ((y - x)/L) - y = 0` matches bounded binary option dynamics. |
| **Static LMSR** | Liquidity never adapts to time-to-expiry; LPs suffer severe terminal LVR right before settlement. | Dynamic liquidity decay `L(t) = L_0 * sqrt((T - t) / (T - t_0))` achieves uniform LVR across probability and time. |
| **Parimutuel** | No continuous exit before settlement; poor price discovery during live games or 1h sprints. | Instant continuous buy/sell execution at fair implied odds throughout the entire live window. |

---

## Why Solana

- **Sub-second Live Repricing:** Live sports goals, poker all-ins, and 1-hour DEX sprints reprice in seconds; high-latency chains make continuous `pm-AMM` exits unusable during live action.
- **Permissionless Micro-Pool Economics:** Low rent and sub-cent transaction fees make deploying isolated binary `$PREDICT` pools for individual strikes, expiry dates, and 60-minute long-tail token sprints economically viable.
- **Native Wallet & Token Ecosystem:** Privy v3 embedded + external Solana wallet onboarding (`Phantom`, `Solflare`, social/email login) plus direct SPL USDC / outcome-token settlement on `@pm-amm/sdk`.

---

## Architecture & Real Integrations

- **On-Chain Execution ([src/lib/pm-amm-onchain.ts](./src/lib/pm-amm-onchain.ts)):** Live `@pm-amm/sdk` integration for reading `$PREDICT` program accounts, building `buy` / `sell` swaps, creating new markets (`?curator=1`), and linking every pool and transaction directly to Solscan.
- **Mathematical Engine ([src/lib/pm-amm.ts](./src/lib/pm-amm.ts)):** Safeguarded Newton-Raphson solver for Paradigm's Gaussian `pm-AMM` invariant, verified to `< 1e-9` equivalence against reference bisection across 1,000+ randomized inputs and 1,200 seeded property tests.
- **Curation & Multi-Option Grouping ([src/lib/market-groups.ts](./src/lib/market-groups.ts)):** Deterministic 1-to-1 grouping of binary `$PREDICT` pools into multi-option event cards (`SOL`, `BTC`, `ETH`, `Gold`), with default Devnet curation that hides non-diffusion macro jumps and third-party test spam (with an optional raw Devnet toggle).
- **Live Data Pipelines ([src/lib/live-feeds.ts](./src/lib/live-feeds.ts), [src/lib/polymarket.ts](./src/lib/polymarket.ts)):**
  - **CoinGecko API (`Data by CoinGecko API`):** Server-side Solana DEX pool discovery, realized volatility calibration, and strict ticker/liquidity hygiene (zero API keys exposed to client bundles).
  - **ESPN Public Scoreboards & Play-by-Play:** Live European Soccer (EPL, Bundesliga, Serie A, La Liga, Ligue 1) + NBA, NHL, NFL with win-probability telemetry.
  - **Polymarket Gamma API:** Automated cross-venue reference probability matching for sports markets.
- **Chrome Side-Panel Extension ([extension/](./extension/)):** Manifest V3 Side Panel that detects the active streaming tab (YouTube, Kick, Twitch, ESPN, NBA League Pass, DexScreener), surfaces matching Kindred pools with a 20-segment LED gauge, and deep-links straight into `/?market=<id>&side=YES|NO`.

---

## Business Model & Unit Economics (Native On-Chain Revenue)

The `$PREDICT` `pm-AMM` program on Solana Mainnet & Devnet charges a **200 bps (2.0%) swap fee** that splits automatically on-chain on every trade:
- **1.0% (50% of fee)** → `$PREDICT` Protocol DAO
- **1.0% (50% of fee)** → **Directly into the Market Creator's USDC wallet (`market.authority`) on every single buy/sell swap**

This gives Kindred immediate, protocol-native monetization from day one:
1. **First-Party High-Velocity Micro-Markets (`1.0%` USDC per swap):** Every 5m/15m token sprint, sports quarter window, and WSOP pool launched by Kindred automatically streams `1.0%` of trading volume in real USDC to Kindred's treasury (`$100K` daily volume = `$1,000/day` / `$30K/month`; `$1M` daily volume = `$10,000/day`).
2. **Streamer & Curator Revenue Sharing:** Split Kindred's `1.0%` creator fee (e.g., 50/50) with poker, esports, and sports streamers who host live pools for their audiences—turning streamers into zero-CAC distribution partners.
3. **Router Platform Fee on Third-Party Pools:** Optional lightweight frontend fee on trades routed into external `$PREDICT` pools.

---

## Defensibility: From Distribution Wedge to 4-Layer Moat

The Chrome Side-Panel is an **acquisition wedge** (bypassing multi-million-dollar TV broadcast rights so users can trade alongside any legal stream). Long-term defensibility compounds across four layers:

1. **Creator & Streamer Fee-Split Flywheel:** Permissionless pool creation paired with on-chain creator/referral fee sharing (turning poker, esports, and sports streamers into liquidity and flow distribution partners).
2. **High-Velocity Automated Settlement:** Oracle-driven sub-minute resolution for 15m/1h long-tail token sprints and live matches so trader capital turns over 10× per day.
3. **Empirical Volatility & LP Calibration Data:** Historical realized-volatility vs. LVR telemetry across long-tail categories to auto-tune `L_0` and dynamic swap fees so LPs stay profitable.
4. **On-Chain Trader Reputation & Copy-Trading Graph:** Public realized PnL leaderboards, live trade receipts, and 1-click social copy flows built on Solana wallet history.

---

## On-Chain Proof (`$PREDICT` `pm-AMM`)

- **Program ID:** [`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`](https://solscan.io/account/GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y?cluster=devnet)
- **Live Devnet Pools Surfaced & Curated:** Reads all active `$PREDICT` Devnet pools live via `/api/onchain/markets?network=devnet`, grouping multi-strike/multi-expiry ladders while allowing direct 1-click swaps and new pool creation (`/?curator=1`).
- **Verified Session Swaps / Created Pools:** *(Update with Solscan transaction links after running live curator pool creation & swap pass.)*

---

## Local Development & Verification

```bash
pnpm install
pnpm dev      # http://localhost:3000
pnpm test     # 41/41 unit, property, invariant, and repo-guard tests
npx tsc --noEmit
pnpm lint
npx -y @google/design.md lint DESIGN.md
pnpm build
```

### Loading the Chrome Side-Panel Extension
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `./extension`.
3. Click the **Kindred** icon on any YouTube, Kick, Twitch, ESPN, or DexScreener tab (toggle `Live` / `Local` in the top bar).

---

*Market data powered by ESPN, Polymarket Gamma, and **Data by CoinGecko API**.*
