# Kindred (`kindred-predict`)

**Solana Prediction Exchange, `kLP` Yield Vault & CoinGecko Long-Tail Risk Terminal**  
Built for **Long Tail: A Solana Hackathon (Track 4 — Trading & Financial Markets)** with [CoinGecko API](https://www.coingecko.com?utm_source=kindred&utm_medium=referral).

- **Live app:** https://kindred.jeezlabs.io (`/earn` · `/portfolio`)
- **Demo video (2m 12s):** https://youtu.be/_Cki9up37aQ
- **Solana `$PREDICT` `pm-AMM` Program:** [`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`](https://solscan.io/account/GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y) (`@pm-amm/sdk@0.2.0`, Mainnet & Devnet)
- **Kindred `kLP` Anchor Vault Program (Devnet):** [`3RU7K3ZJvJsWcg6EFcbt25U6csFcbh9kPghk1b5xNonW`](https://solscan.io/account/3RU7K3ZJvJsWcg6EFcbt25U6csFcbh9kPghk1b5xNonW?cluster=devnet) (Anchor 0.32.1 · SPL-tokenized share vault · on-chain `75% / 25%` CPI cap)
- **Design system:** [DESIGN.md](./DESIGN.md) (*Kindred Obsidian Venue*, validated with `@google/design.md lint`)
- **Chrome side-panel extension:** [extension/README.md](./extension/README.md)

---

## Screenshots

| Markets Lobby & Live Tape | CoinGecko Solana Long-Tail Risk Screener |
| :---: | :---: |
| ![Kindred Markets Lobby](./docs/screenshots/01-markets-lobby.png) | ![Kindred Long-Tail Risk Screener](./docs/screenshots/02-longtail-risk-screener.png) |

| `kLP` Anchor Vault & Yield Stack (`/earn`) | On-Chain `$PREDICT` Arena & Jupiter Zap |
| :---: | :---: |
| ![Kindred kLP Vault](./docs/screenshots/03-klp-vault-earn.png) | ![Kindred Trade Arena](./docs/screenshots/04-trade-arena.png) |

---

## How CoinGecko API is used

CoinGecko API is the **core risk, volatility, and portfolio valuation engine** driving Kindred's trading and liquidity allocation decisions (all calls run strictly server-side in [src/lib/coingecko-analyst.ts](./src/lib/coingecko-analyst.ts) and [src/lib/live-feeds.ts](./src/lib/live-feeds.ts) with `COINGECKO_API_KEY` never exposed to the browser, enforced by CI repo guards in [tests/repo-guards.test.mjs](./tests/repo-guards.test.mjs)):

1. **Solana Long-Tail Pool Discovery & Wash/Spoof Filtering (`/api/coingecko/longtail`):**
   - Calls `/onchain/pools/megafilter?networks=solana&checks=good_gt_score`, `/onchain/networks/solana/trending_pools`, and `/onchain/networks/solana/pools/multi/{addresses}` to screen Solana ecosystem tokens (`JUP`, `RAY`, `WIF`, `BONK`, `PYTH`, `JitoSOL`) alongside live trending Solana long-tail DEX pools.
   - Deterministically rejects spoofed reserve pools (`> $2B` fake liquidity), dust pools (`< $25K`), and extreme wash-trading pairs (`vol/liq > 400×`) before any risk scoring runs.
2. **Token Security & Holder Concentration Audit:**
   - Calls `/onchain/networks/solana/tokens/{mint}/info` for live **GT Security Scores**, **Mint Authority**, **Freeze Authority**, **Holder Count**, and **Top-10 Holder Concentration**.
   - Active mint/freeze authorities, sub-45 GT scores, thin liquidity, or blow-off anomalies automatically trigger a hard **`Avoid`** decision with **`0%` `kLP` vault exposure cap**.
3. **Smart-Money Flow Telemetry:**
   - Calls `/onchain/networks/solana/tokens/{mint}/top_traders` to aggregate top-10 trader buy/sell volume bias (`Accumulating` / `Balanced` / `Distributing`) and realized PnL into the expandable Decision Log on `/earn` → **Long-Tail Risk**.
4. **5-Minute OHLCV Realized Volatility → `pm-AMM` & `kLP` Calibration:**
   - Calls `/onchain/networks/solana/pools/{pool}/ohlcv/minute?aggregate=5` to compute annualized realized volatility $\sigma$ from chronological 5-minute log returns.
   - Feeds real $\sigma$ directly into Kindred's continuous-time Gaussian `pm-AMM` swap fee calibrator (`calibrateFromVolatility`) and scales each asset's permitted `kLP` Vault exposure cap strictly inside the Anchor contract's on-chain `<= 25%` (`2500 bps`) ceiling.
   - Also prices Kindred's rolling 5m/15m Solana DEX micro-sprint markets (`SOL vs ETH`, `BTC vs SOL`) using same-feed CoinGecko Onchain OHLCV candles.
5. **Connected Solana Wallet Valuation & Onchain PnL (`/api/coingecko/wallet`):**
   - Calls `/onchain/wallets/{address}/balances?networks=solana` and `/onchain/wallets/{address}/pnl?networks=solana` on `/portfolio` to display live USD-priced Solana holdings, 24h deltas, DEX reserve depth, and realized/unrealized on-chain PnL for any connected Mainnet wallet.
6. **Attribution:** Every surface backed by CoinGecko data displays a clickable **[Data by CoinGecko API](https://www.coingecko.com?utm_source=kindred&utm_medium=referral)** link per the CoinGecko Attribution Guide.

---

## How Solana is used

- **Continuous-time Dynamic `pm-AMM` (`$PREDICT`):** Reads live Mainnet and Devnet pools from [`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`](https://solscan.io/account/GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y) via `@pm-amm/sdk@0.2.0` ([src/lib/pm-amm-onchain.ts](./src/lib/pm-amm-onchain.ts)), builds direct `buy`, `sell`, and `deposit_liquidity` transactions, and auto-assembles zero-liquidation **Binary Range Corridors** (`SOL $50–$70` strike pairs in [src/lib/range-ticket.ts](./src/lib/range-ticket.ts)).
- **Atomic Jupiter Any-Token Zap ([src/lib/jupiter-zap.ts](./src/lib/jupiter-zap.ts)):** Detects every SPL token in the user's connected Solana wallet and builds an atomic Jupiter swap + `$PREDICT` `pm-AMM` trade instruction so traders can enter any binary market with `SOL`, `USDC`, `JitoSOL`, `JUP`, `BONK`, `WIF`, or any wallet SPL asset.
- **Deployed `kLP` Anchor Vault (`programs/kindred-klp-vault`):** SPL-tokenized share vault deployed on Solana Devnet (`3RU7K3ZJvJsWcg6EFcbt25U6csFcbh9kPghk1b5xNonW`) with on-chain `75%` idle reserve / `25%` max `$PREDICT` `pm-AMM` CPI allocation enforcement (`Custom(6011) AllocationCapExceeded`), zero-data `vault_signer` PDA, and finalized Devnet E2E CPI proof receipts:
  - **Deploy:** [`2eW4Py7t...`](https://solscan.io/tx/2eW4Py7t7FjtN977wkuNW5tUnASjPWwuEZnS9XdRXmPj7nDcJ8N9w67fAV76BV7EfFv6aLJY4wQvJPXLzSk38woe?cluster=devnet)
  - **Canonical `mUSDC` Vault Init (`9weUXtY84k3TDRzqj1FdeDYsmjT6X5vpvHxztisrRedf`):** [`32hfsan1...`](https://solscan.io/tx/32hfsan1eq5i2pmQGgkNqd2ZDtcHjxtospg4dVnpLGk4BnhCx5zKDN41j8r1WnegYcEZSQUo5tsXLrbFL8NZuDbY?cluster=devnet)
  - **Deposit (`100 -> 100 kLP`):** [`4xRMKCH9...`](https://solscan.io/tx/4xRMKCH9x2mfk3SLgCmxxA7h7zmM4ZDyQmvnhVB7za98xHv1q69KvUcbPxFnMBodHTF9t7Z4G8LZs4FU43eDSxRH?cluster=devnet)
  - **Live `$PREDICT` `deposit_liquidity` CPI (`20 <= 25%` cap):** [`3xeH4Pho...`](https://solscan.io/tx/3xeH4Pho3Z5e7NrvryJsU3tPqXVeYKe65JcjNYghTskmn92WCvJrNTvPKpMMpoAXetHuBQtHvhGfZQkfiMdDWfsT?cluster=devnet)
  - **Yield Harvest (`+0.50 -> NAV 1.0050`):** [`AfXnHEqq...`](https://solscan.io/tx/AfXnHEqqwCj3qJKZwmGzhWrxhsKrBpPqvfPgceXtmAHPbvkb79AwNaCeRDMtaXPTFdvqCv2N8owaEQdPxWjQYCP?cluster=devnet)
  - **Withdraw (`10 kLP -> 10.05`):** [`344FTGzu...`](https://solscan.io/tx/344FTGzuzaw5VWwX5aZPdzefnxrz8NsMJpm1W8xE4e5TBz8WE33YAQCxSRHAHdJEFnBeY9kfidNB7JzoYmV1Kfbm?cluster=devnet)
- **Resilient Mainnet RPC Proxy ([src/app/api/rpc/solana/route.ts](./src/app/api/rpc/solana/route.ts)):** Allowlisted server-side JSON-RPC proxy with automatic failover so browser wallets load live Mainnet SOL/SPL balances without CORS or 403 failures.

---

## What was built from 1 Dec 2026 onwards

Kindred's full production application and Long Tail Track 4 upgrade were built from **1 Dec 2026 onwards**:
- **CoinGecko Analyst Long-Tail Risk Screener & Calibration Engine (14 Dec):** Server-only [src/lib/coingecko-analyst.ts](./src/lib/coingecko-analyst.ts), `/api/coingecko/longtail`, `/api/coingecko/wallet`, interactive **Long-Tail Risk** tab in `/earn` ([src/components/LongTailRiskScreener.tsx](./src/components/LongTailRiskScreener.tsx)), live CoinGecko Wallet Valuation & Onchain PnL card on `/portfolio`, 120-seed risk/cap property tests, and clickable CoinGecko attribution across the app.
- **`kLP` Anchor Vault & Earn Desk (8–9 Dec):** Rust Anchor 0.32.1 vault program (`programs/kindred-klp-vault`, 11/11 Rust tests), live Devnet deploy + verified `$PREDICT` CPI receipts, standalone `/earn` and `/portfolio` routes, Mainnet default with live RPC proxy, wallet-aware Jupiter Zap `Pay with` dropdown, and 60fps WebSocket price tape.
- **Core Exchange, Math & Feeds (4–7 Dec):** Safeguarded Newton-Raphson Gaussian `pm-AMM` solver, ESPN/Polymarket Sports & Esports feeds, CoinGecko 5m/15m DEX sprints, OP-1 Obsidian Venue design system, SEO/GEO/AEO endpoints, Chrome side-panel extension, and 26 automated CI repo guards.

---

## Local setup & `.env.example`

Kindred runs locally with zero required keys (falling back to public GeckoTerminal & public Solana RPCs). To enable full **CoinGecko Analyst** endpoints (`megafilter`, `top_traders`, wallet balances & PnL), add your key to `.env.local` (never commit real keys):

```bash
cp .env.example .env.local
# Edit .env.local and set COINGECKO_API_KEY=<your_coingecko_analyst_key>

pnpm install
pnpm dev      # http://localhost:3000
```

### Deterministic verification suite

```bash
pnpm check                                         # 115/115 JS tests + 27 repo guards + typecheck + eslint
cd programs/kindred-klp-vault && cargo test        # 11/11 Rust Anchor vault invariant tests
npx -y @google/design.md lint DESIGN.md            # 0 errors
pnpm build                                         # 22/22 Next.js 16 production routes
```

---

## Honest status & boundaries

- **On-chain Mainnet & Devnet:** `$PREDICT` swaps, LP deposits, Range Corridors, and Jupiter Zap execute real Solana transactions when a wallet is connected. The `kLP` Anchor Vault is live on Solana Devnet with verified CPI receipts while Mainnet undergoes audit.
- **Off-chain / Paper feeds:** ESPN sports, Polymarket Esports, WSOP broadcast, and CoinGecko 5m/15m sprints are labeled `Off-chain · Paper` with zero fabricated volumes or APYs.

---

*Market, security, volatility, and wallet valuation telemetry powered by **[Data by CoinGecko API](https://www.coingecko.com?utm_source=kindred&utm_medium=referral)**, ESPN, DeFiLlama, and Polymarket Gamma.*
