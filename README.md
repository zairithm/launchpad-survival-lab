# 🪦 Launchpad Survival Lab

**How many Solana launchpad tokens are still tradeable 1 hour, 6 hours, 1, 3 and 5 days after launch, and which launchpads do best?**

Live demo: **https://launchpad-survival-lab.vercel.app** · Demo video: https://youtu.be/tTzuMVn86ow · Track: *Analytics, Data & Media*, Long Tail hackathon (CoinGecko API × Superteam)

![Hero](docs/1-hero.png)

Every day, thousands of tokens launch on Pump.fun, Raydium LaunchLab, Meteora DBC, Bags.fm and other Solana launchpads. Most die fast, but "most" is a feeling, not a number. Launchpad Survival Lab measures it continuously:

- **Survival curves per launchpad.** The share of tokens launched *N* hours or days ago that are still tradeable right now.
- **Where they go.** Each cohort is split into *alive*, *struggling*, *zombie* (liquidity left, nobody trades) and *dead*.
- **Survivors, verified onchain.** The few tokens still trading at day 5, with mint and freeze authority read straight from their Solana mint accounts.
- **Tracked cohorts.** The same tokens are re-checked on every run, so 7, 14 and 30-day survival builds up without survivorship bias.
- **Check a token.** Paste any mint and get the same verdict live, with liquidity across all pools, last trade, holders, top-10 concentration, GT score and onchain authorities. Share it as `/?mint=<address>`.
- **Your bag's survival rate.** Connect a Solana wallet (read-only, nothing to sign) or paste an address to see which of your tokens are alive, struggling, zombies or dead. Share it as `/?wallet=<address>`.

**Who it's for:** memecoin traders deciding whether a fresh launch is worth the risk, researchers and writers covering Solana launchpads, and launchpad teams comparing themselves with competitors.

## What the first snapshot says (14 Dec 2026, 3,455 launches sampled)

- At **6 hours old, 32%** of launchpad tokens are still tradeable. By **day 5 it's 0.6%**, and 61% have under $1k of liquidity left.
- The drop happens between **6 hours and 1 day**. After day 1 almost everything that's left is a zombie: liquidity still sits in the pool, but nobody trades.
- **Raydium LaunchLab** tokens stay tradeable longest early on (66.7% at 6h). **Meteora DBC** has the most instant deaths (78–85% under $1k at every age, from the first hour).
- Almost no token reaches "alive" (≥ $10k liquidity and ≥ $1k daily volume): about 1 in 300 at any age.

These numbers refresh every 6 hours on the live site.

| Survival curves | Cohort breakdown |
|---|---|
| ![Curves](docs/2-survival-curves.png) | ![Breakdown](docs/3-cohort-breakdown.png) |
| ![Survivors and tracked cohorts](docs/4-survivors-tracked.png) | ![Token check](docs/5-token-check.png) |

## How CoinGecko API is used

CoinGecko data drives every number on the page. Pro API, Analyst plan:

| Endpoint | Used for |
|---|---|
| `GET /onchain/networks/solana/dexes` | Find the launchpad DEX ids (`pump-fun`, `raydium-launchlab`, `meteora-dbc`, `bags-fm`, `letsbonk-fun`, `boop-fun`, `heaven`, `moonshot`, `moonit`). |
| `GET /onchain/pools/megafilter` | Build launch cohorts: `networks=solana`, `dexes=<launchpad>`, `sort=pool_created_at_desc`, `pool_created_hour_min/max` for 1-hour windows at each age (four windows per age, spread across the day). |
| `GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | The current state of every sampled token (50 per call): `total_reserve_in_usd` across *all* pools, so graduated tokens are followed to PumpSwap or Raydium, plus `volume_usd.h24`, `last_trade_timestamp`, `launchpad_details` and price. It also prices wallet holdings. |
| `GET /onchain/networks/solana/tokens/{address}/info` | Token check: holders and top-10 concentration, GT score, categories and launchpad details. |

**A finding about the data that shaped the method:** counting megafilter pools per creation hour shows the index stops listing most inactive pools after about 6 days (Raydium LaunchLab: 300+ pools in a 3-day-old window, 46 at 7 days, 5 at 30 days). A 30-day cohort pulled from it would contain only survivors. So the curve stops at 5 days, and longer horizons come from *tracked cohorts*: mints saved at day 1 and re-checked by address on every run.

Attribution ("Data by CoinGecko", linked) appears in the header stats, under each chart and table, in every token and wallet result, and in the footer.

## How Solana is used

- **Onchain mint data.** Survivors' and checked tokens' mint accounts are read directly from Solana mainnet with `getMultipleAccounts` (jsonParsed) to show whether the **mint authority** and **freeze authority** are still live, and whether the token uses SPL Token or Token-2022.
- **Wallet connection.** Users connect Phantom, Solflare or Backpack (read-only `connect()`, no signature). Their holdings are read with `getTokenAccountsByOwner` for both SPL Token and Token-2022, then each token is classified with CoinGecko data.
- **Solana launchpads are the subject.** The whole study covers Solana launchpad programs and their DEX pools.

## Architecture

```
GitHub Action (every 6h) ─► scripts/snapshot.mjs ─► public/data/snapshot.json + tracked.json + history/
                                │  CoinGecko megafilter + multi-token, Solana RPC
Vercel ─► public/ (static UI, reads snapshot.json)
       └► api/check.js   (live token verdict: CoinGecko + Solana RPC)
       └► api/wallet.js  (wallet holdings via Solana RPC, states via CoinGecko)
```

- The API key lives only in server-side env vars (Vercel and GitHub Actions secrets). The browser never sees it.
- The survival rules live in `lib/survival.js` and are shared by the snapshot job and the live API.
- There's no framework or build step: plain HTML, CSS and JS, Node 20+ serverless functions, and no dependencies.

### State definitions

| State | Rule |
|---|---|
| alive | ≥ $10k liquidity across all pools **and** ≥ $1k volume in 24h |
| struggling | ≥ $1k liquidity, ≥ $100 volume in 24h, traded in the last 72h, but below "alive" |
| zombie | ≥ $1k liquidity left but under $100 traded in 24h, or no trade for 72h+ |
| dead | under $1k liquidity, or CoinGecko no longer returns any pool for the mint |

"Tradeable" means alive or struggling.

## Run it locally

Requires Node 20+ and a CoinGecko API key with Analyst access (megafilter is an Analyst endpoint).

```bash
git clone https://github.com/zairithm/launchpad-survival-lab
cd launchpad-survival-lab
cp .env.example .env          # then put your key in COINGECKO_API_KEY
npm run snapshot              # ~3 min, writes public/data/snapshot.json
node --env-file=.env scripts/dev-server.mjs   # http://localhost:3000 (UI + /api/*)
```

`npx vercel dev` works too.

### Deploy

1. Import the repo in Vercel (no build command; output directory `public`, already set in `vercel.json`).
2. Add the env var `COINGECKO_API_KEY` (and optionally `SOLANA_RPC_URL`).
3. In GitHub, go to repo **Settings → Secrets → Actions** and add `COINGECKO_API_KEY`. The workflow `.github/workflows/snapshot.yml` refreshes the data every 6 hours, and each commit redeploys Vercel.

## Limits and honesty notes

- It's a sample (up to 160 of the newest pools per launchpad per age), not a census of every launch. Busy launchpads like Pump.fun launch far more per hour than one sample covers.
- Cohorts on the curve are *different* tokens at different ages, so the curve compares launch days rather than following one group. The tracked-cohorts table follows the same tokens over time.
- Launchpads with fewer than 20 sampled tokens in a cohort are left off the curve.
- Launchpad graduation data looked inconsistent across launchpads, so it isn't shown as a metric.
- This is not financial advice.

## Built during the hackathon

Everything here is new work, written from scratch in December 2026 for Long Tail. AI coding assistant (Claude Code) was used during development; the idea, data choices and final review are by the author.

## License

MIT
