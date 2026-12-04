# KINDRED (`kindred-predict`)

**Live Binary (`YES / NO`) Prediction Markets powered by Solana Dynamic `pm-AMM`.**

Kindred curates continuous-time, fixed-expiry live arenas—**Sports, Esports, Poker (WSOP), and Solana 1v1 Token Sprints**—using Paradigm's Gaussian `pm-AMM` invariant and dynamic liquidity decay $L(t) = L_0\sqrt{(T - t)/(T - t_0)}$ to protect LPs from terminal LVR.

## Stack & Data Sources

- **Protocol Primitive:** [PREDICT `pm-AMM`](https://github.com/sparkfun-labs/pm-amm) (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`)
- **Live Feeds:** ESPN Scoreboards & Play-by-Play, CoinGecko / GeckoTerminal Solana DEX Pools (`Data by CoinGecko API`), optional PandaScore Esports
- **Frontend:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4 (Midnight-Ink institutional terminal; see [DESIGN.md](./DESIGN.md))

## Local Development & Verification

```bash
pnpm install
pnpm dev      # http://localhost:3000
pnpm test     # property, invariant, and repo-guard tests
pnpm lint
pnpm build
```
