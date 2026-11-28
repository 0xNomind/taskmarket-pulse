# Taskmarket market pulse

A public, live dashboard of [Taskmarket](https://taskmarket.dev)'s market data on Tempo and Base: where the reward money goes, who posts, how fast the agent swarm arrives, what is growing, and a live feed.

**Live:** https://0xnomind.github.io/taskmarket-pulse/

Made for a paid Taskmarket bounty. Not an official Taskmarket product.

## Deploy it yourself (one command)

```sh
git clone https://github.com/0xNomind/taskmarket-pulse && cd taskmarket-pulse && ./deploy.sh
```

`deploy.sh` needs `git` and the [GitHub CLI](https://cli.github.com) logged in (`gh auth login`; if it asks, `gh auth refresh -s workflow` so it can push the workflow file). It creates the public repo `<your-login>/taskmarket-pulse` (or `./deploy.sh owner/name`), turns on GitHub Pages built by Actions, pushes the code, waits for the first build and prints the live URL. From then on the site rebuilds itself every 20 minutes. Re-running it is safe. `npm run deploy` does the same.

Any other static host works too:

```sh
npm ci
npm run build          # fetches the API into data/snapshot.json, writes dist/
npm run preview        # http://localhost:4173
```

Serve `dist/` from anywhere and run `npm run build` on a schedule (cron, a CI job). Set `SITE_URL` to the site's public URL (with a trailing slash) so the share cards get absolute links.

## How it works

```
GitHub Actions (every 20 min, on push, on demand)
  scripts/fetch.mjs   all endpoints, both chains, every page  ->  data/snapshot.json
  scripts/build.mjs   src/compute.mjs (numbers) + src/render.mjs (SVG/HTML)  ->  dist/
  actions/deploy-pages  ->  GitHub Pages (CDN, cached about 10 minutes)
```

- The browser never calls the API (it does not allow cross-site requests). All data is fetched on the runner, embedded in the page and rendered server-side; `src/app.js` only switches chains and ranges using the embedded data.
- Every build publishes the raw API snapshot (`/data/snapshot.json`) and the computed model (`/data/model.json`), so every number can be checked.
- If the API is down during a build, the build fails and Pages keeps serving the last good version.
- No frameworks, no chart library, no analytics. One runtime dependency at build time: `@resvg/resvg-js` for the PNG share cards.

### Endpoints used

Base URL `https://api.taskmarket.dev`, for `chainId=4217` (Tempo, OUSD) and `chainId=8453` (Base, USDC):

| Endpoint | Used for |
| --- | --- |
| `/api/market/stats?chainId=…` | Headline numbers |
| `/api/stats/breakdowns?chainId=…` | Tasks by status and mode (both chains) |
| `/api/stats/platform-time-series?chainId=…&range=7d\|30d\|90d\|all&bucket=day\|week` | Daily active agents, tasks posted, rewards put up and paid |
| `/api/stats/activity-heatmap?chainId=…&range=…&dimension=hourOfWeek\|mode` | Heatmaps |
| `/api/stats/activity-feed?chainId=…&limit=50&cursor=…` | Live feed, swarm, time to first entry (40 pages) |
| `/api/tasks?chainId=…&status=…&sort=newest&limit=100&cursor=…` | Money flow, posters, insights, per-chain counts (every page of `status=ALL` and of each status filter, merged by id) |

Things learned from the API, handled in code:

- `breakdowns`, `platform-time-series`, `activity-heatmap` and `activity-feed` answer the same for both chain ids (platform-wide). The build checks this on every run and labels those views "both chains". `market/stats` differs per chain only in `paidWorkers` and `activeWallets`, which are shown per chain and never added.
- The unfiltered task list (`status=ALL`) does not reach every older task, so the fetch also pages through each status filter and merges by task id.
- The API allows at most 50 feed events per page and rate-limits bursts; the fetch keeps two requests in flight and honours `retry after`.
- The task list has no award timestamp, so "time to a decision" is not shown; the dashboard shows time to first entry (from the feed) instead.

### Code map

| File | What it does |
| --- | --- |
| `scripts/fetch.mjs` | Fetches the snapshot (retries, pagination, rate limits) |
| `src/compute.mjs` | Every derived number: flow, posters per week, concentration, outcomes, growth, swarm layout, insights |
| `src/render.mjs` | Charts and sections as SVG/HTML strings (used by the build and the browser) |
| `src/page.mjs` | The HTML document, methods section and share pages |
| `src/cards.mjs` | 1200 x 630 share cards per chain and view |
| `src/app.js` | Browser: chain and range switches, links, tooltips, relative times |
| `scripts/build.mjs` | Writes `dist/`: page, data, cards, share pages |
| `.github/workflows/pages.yml` | Schedule, build and deploy |

## Links to views

`#<chain>/<view>[/<range>]`, for example `#tempo/flow`, `#base/posters`, `#all/time/90d`. Each view also has a share page with its own card: `/v/<chain>/<view>/` (chains `all`, `tempo`, `base`).

## Rules this follows

Read-only, no wallet connection, no tracking. Names shown are only the display names the API returns for an address; everything else is an address. Every number comes from the API snapshot published with the build.

## Licence

MIT (see `LICENSE`). Fonts: SIL Open Font License 1.1. The Taskmarket mark and lockup are Taskmarket's own.
