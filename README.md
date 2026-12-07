# Kindred (`kindred-predict`)

Binary (`Yes / No`) prediction markets on Solana, built directly on Paradigm's Dynamic `pm-AMM`.

- **Live app:** https://kindred.jeezlabs.io
- **Solana program (`$PREDICT` `pm-AMM`):** `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (`@pm-amm/sdk@0.2.0`)
- **Design system:** [DESIGN.md](./DESIGN.md) (*Kindred Obsidian Venue*, validated with `@google/design.md lint`)
- **Chrome side-panel extension:** [extension/README.md](./extension/README.md) (Manifest V3 side panel for trading alongside any live stream)

## What Kindred focuses on

Order-book prediction exchanges (CLOBs) work well on long-dated macro and political headlines where market makers quote tight spreads. On short-expiry, continuously moving markets, order books thin out or go stale.

Kindred sticks to markets that fit the assumptions of Dynamic `pm-AMM` (minimum on-chain duration `300s / 5m`, `200 bps` swap fee):

1. **Live broadcast theater:** The homepage opens to a Twitch-style broadcast frame with live `Yes / No` pricing directly below the player and a two-tab sidebar (`Channels` and `Quick bet`). When a sports game is in progress, the hero opens on a 2D ESPN match stage with official team crests and live play-by-play. Between game slates, it defaults to the official `@WSOP` YouTube broadcast.
2. **5m and 15m major-coin micro-sprints (`$1 / $5 / $25 / $100` stakes):** Rolling `SOL vs ETH 5m` and `BTC vs SOL 15m` sprints priced from canonical Solana DEX pools (`SOL/USDC`, `WETH/SOL`, `cbBTC/USDC`) via the CoinGecko Onchain API. Concentrating crypto sprints on `SOL`, `BTC`, and `ETH` avoids splitting LP capital across illiquid meme coins. Using the same feed for observation and settlement over `>= 300s` windows avoids stream-latency arbitrage.
3. **On-chain target ladders (`$PREDICT` Devnet and Mainnet):** Multi-expiry and multi-strike binary pools (`SOL`, `BTC`, `ETH`, `Gold`) grouped into multi-option event cards. Each row routes directly to its own Solana `pm-AMM` PDA pool.
4. **Live sports scoreboards and 2D telemetry:** Real-time ESPN scoreboards, official team crests, 2D court/pitch momentum tracking, and Polymarket reference odds across EPL, Bundesliga, Serie A, La Liga, Ligue 1, NBA, NHL, and NFL. Pre-game matchups stay in `Upcoming` until kickoff or tip-off.

## Why `pm-AMM` fits these markets

| Mechanism | Weakness on short-expiry live markets | How Dynamic `pm-AMM` handles it |
| --- | --- | --- |
| **Order book (CLOB)** | Needs active market makers on every pool; niche matches and short sprints sit empty or wide. | One passive pool quotes both sides continuously from second zero. |
| **Constant product (`xy = k`)** | Treats bounded binary outcomes like unbounded spot tokens, causing heavy LP loss near `0%`, `100%`, or expiry. | Gaussian invariant `(y - x)Φ((y - x)/L) + Lφ((y - x)/L) - y = 0` matches binary option payoffs. |
| **Static LMSR** | Liquidity never decays with time, exposing LPs to terminal LVR right before settlement. | Dynamic decay `L(t) = L_0 * sqrt((T - t) / (T - t_0))` keeps LVR uniform over probability and time. |
| **Parimutuel** | Locks funds until settlement with no mid-game exit. | Traders buy and sell continuously at implied odds throughout the window. |

## Why Solana

- **Fast repricing:** Goals, poker hands, and 5-minute coin sprints move odds within seconds. Slow confirmation times break continuous AMM exits during live action.
- **Low pool overhead:** Cheap rent and sub-cent fees make isolated binary `$PREDICT` pools viable for individual strikes, expiry dates, and 5m/15m windows.
- **Wallet onboarding:** Privy v3 embedded and external Solana wallets (`Phantom`, `Solflare`, email/social login) settle SPL USDC and outcome tokens directly through `@pm-amm/sdk`.

## Codebase & real integrations

- **On-chain execution ([src/lib/pm-amm-onchain.ts](./src/lib/pm-amm-onchain.ts)):** Reads `$PREDICT` program accounts via `@pm-amm/sdk`, builds `buy` and `sell` swaps, supports curator pool creation (`/?curator=1`), and links every pool and transaction to Solscan.
- **Math engine ([src/lib/pm-amm.ts](./src/lib/pm-amm.ts)):** Safeguarded Newton-Raphson solver for the Gaussian `pm-AMM` invariant, tested to `< 1e-9` equivalence against bisection across 1,000 random inputs and 1,200 seeded property cases.
- **Grouping and curation ([src/lib/market-groups.ts](./src/lib/market-groups.ts)):** Groups binary `$PREDICT` pools into multi-option cards (`SOL`, `BTC`, `ETH`, `Gold`) and hides noisy Devnet test spam by default, with a toggle to inspect raw pools.
- **Live data pipelines ([src/lib/live-feeds.ts](./src/lib/live-feeds.ts), [src/lib/polymarket.ts](./src/lib/polymarket.ts)):**
  - **CoinGecko API (`Data by CoinGecko API`):** Server-side Solana DEX pool feeds and 5-minute OHLCV candles for `SOL`, `BTC`, and `ETH` with zero client-exposed API keys.
  - **ESPN public APIs:** Live scoreboards, team crests, and play-by-play across five European soccer leagues plus NBA, NHL, and NFL.
  - **Polymarket Gamma API:** Automated cross-venue reference probability matching on sports markets.
- **Chrome side-panel extension ([extension/](./extension/)):** Manifest V3 extension that reads the active YouTube, Kick, Twitch, ESPN, or DexScreener tab, matches relevant Kindred pools, and deep-links into `/?market=<id>&side=YES|NO`.

## Revenue model (protocol-native fees)

The `$PREDICT` `pm-AMM` contract on Solana Mainnet and Devnet charges a `200 bps` (`2.0%`) swap fee and splits it on-chain on every trade:

- `1.0%` goes to the `$PREDICT` Protocol DAO.
- `1.0%` goes directly in USDC to the market creator's wallet (`market.authority`) on every buy and sell.

That gives Kindred direct unit economics without custom fee hacks:

1. **First-party micro-markets:** Every 5m/15m major-coin sprint, sports quarter window, and WSOP pool created by Kindred pays `1.0%` of swap volume in USDC (`$100K` daily volume = `$1,000/day`; `$1M` daily volume = `$10,000/day`).
2. **Streamer fee splits:** Kindred can split its `1.0%` creator fee (for example 50/50) with poker, esports, and sports streamers who host live pools for their viewers.
3. **Optional router fee:** A small frontend fee can be added later when routing into third-party `$PREDICT` pools.

## Roadmap beyond the Chrome wedge

The Chrome side panel gets Kindred beside existing streams without buying TV rights. Four product layers come next:

1. **Creator and streamer fee-split routing:** On-chain referral and creator splits for hosts who bring live order flow.
2. **Automated sub-minute settlement:** Oracle-driven resolution for 5m/15m sprints and completed games so trader capital turns over multiple times per day.
3. **LP volatility calibration:** Recording realized volatility against actual LP LVR per category to tune `L_0` and swap fees from real outcomes.
4. **On-chain leaderboards and copy trading:** Verified wallet PnL history and one-click trade copying built from Solana transaction logs.

## On-chain status & honest boundaries

- **Program ID:** [`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`](https://solscan.io/account/GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y?cluster=devnet)
- **Live Devnet and Mainnet pools:** `/api/onchain/markets` reads real `$PREDICT` pools on Solana Devnet and Mainnet. On-chain swaps and pool creation execute live when a Solana wallet is connected.
- **Paper / reference feeds:** ESPN sports, WSOP broadcast, and CoinGecko 5m/15m sprints run in paper mode with zero fabricated volume or trader counts until deployed on-chain.
- **Verified session swaps / created pools:** *(Add Solscan transaction links here after running a live curator swap and pool-creation pass.)*

## Local development & verification

```bash
pnpm install
pnpm dev      # http://localhost:3000
pnpm test     # 42/42 unit, property, invariant, and repo-guard tests
npx tsc --noEmit
pnpm lint
npx -y @google/design.md lint DESIGN.md
pnpm build
```

### Loading the Chrome side-panel extension

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `./extension`.
3. Open YouTube, Kick, Twitch, ESPN, or DexScreener and click the **Kindred** icon (switch between `Live` and `Local` in the panel header).

---

*Market data powered by ESPN, Polymarket Gamma, and **Data by CoinGecko API**.*
