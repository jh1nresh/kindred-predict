# KINDRED (`kindred-predict`)

**Live Binary (`YES / NO`) Prediction Markets powered by Solana Dynamic `pm-AMM`.**

Kindred curates continuous-time, fixed-expiry live arenas—**Sports, Esports, Poker (WSOP), and CoinGecko 1v1 Token Battles**—where Paradigm's Gaussian `pm-AMM` invariant and dynamic liquidity decay $L(t) = L_0\sqrt{(T - t)/(T - t_0)}$ protect LPs from terminal LVR while delivering sub-second live binary trading on Solana.

## Architecture

- **Protocol Primitive:** [PREDICT `pm-AMM`](https://github.com/sparkfun-labs/pm-amm) (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` on Solana Devnet & Mainnet-Beta)
- **Market Data:** Solana Onchain DEX Pools & Realized Volatility calibration (`Data by CoinGecko API`)
- **Frontend:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4
- **Visual System:** Kindred binary duality (**Lamb `YES`** vs **Wolf `NO`**) styled with the `sakuga-vfx` cel-paper & deep-indigo ink palette + Canvas impact bursts

## Local Development

```bash
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

## Project Structure

- `src/lib/pm-amm.ts` — Paradigm Gaussian `pm-AMM` pricing, dynamic $L(t)$ decay, and volatility calibration math
- `src/components/LiveStage.tsx` — Live Court / Poker Table / Esports Tactical Map / CoinGecko 1v1 Race + YouTube/Twitch live stream embed
- `src/components/TradeTicket.tsx` — Binary `YES / NO` execution panel, live quote breakdown, LP Vault view, and Sakuga impact burst trigger
- `src/components/ArenaCharts.tsx` — Interactive probability curve, $L(t)$ decay curve, Gaussian depth profile $\phi(z)$, and live trade tape
