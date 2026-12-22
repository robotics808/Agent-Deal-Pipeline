# Agent Deal Pipeline

A phone-first web app for a real estate agent with about 30 active deals spread across spreadsheets and sticky notes. It answers one question within 30 seconds of opening: **which deals need my attention today, and what should I do next?**

**Live app:** https://agent-deal-pipeline.hillolsaha15.workers.dev/

No login. Each browser gets its own private workspace on the first visit. To look around quickly, open the app and tap **View with sample deals**.

## The core flow

1. **Import** a CSV: match columns, check every row, and decide on each possible duplicate.
2. **Today** ranks what is late or due, with one top priority.
3. **Act**: mark it done, reschedule it, send a follow-up, or open the deal.
4. Refresh, or open your private link on another device. The change is still there.

## Run it locally

You need [Node.js](https://nodejs.org) 22.5 or newer. No accounts or keys are needed.

```bash
npm install
npm run dev
```

Open the address it prints, usually http://localhost:8787. Local data is kept in `.wrangler/`.

## Test it

```bash
npm test                          # rules and API, under a second
npx playwright install chromium   # once
npm run test:e2e                  # the core flow on a phone-sized screen, with a server restart
```

| File | What it checks |
| --- | --- |
| `test/core.test.mjs` | Today's ranking, deadline dates, undo, CSV and date reading, duplicates, quick add, commission |
| `test/api.test.mjs` | Saving, restarts, privacy between workspaces, simultaneous edits, bad input |
| `e2e/run.mjs` | Import, act, refresh, restart, change a stage, open on a second device |

To test a deployed copy: `E2E_URL=https://your-app.workers.dev/ npm run test:e2e`

## Deploy it

The app runs on Cloudflare Workers with a D1 (SQLite) database. The database is created on the first deploy and reused by later ones, so a redeploy does not touch saved data.

**From the command line** (free Cloudflare account):

```bash
npx wrangler login
npm run deploy
```

**From GitHub:** in the Cloudflare dashboard, create a Worker by importing this repository. Use `npm run deploy` as the deploy command. Each push to `main` then redeploys.

## How it is built

| Path | Role |
| --- | --- |
| `public/core.js` | The rules. No page or network code, so it can be tested alone |
| `public/app.js`, `public/extras.js` | Screens and actions |
| `public/store.js` | Saves through the API and refreshes other open devices |
| `src/api.mjs` | The API: reads, merges and writes one JSON document per deal |
| `docs/` | [Decision log](docs/DECISION_LOG.md), [AI log](docs/AI_LOG.md), [AI history](docs/AI_HISTORY.md) |

There is no build step or front-end framework.

## Known limits

- **The private link is the key.** Anyone with it can open and change that workspace. If browser data is cleared and the link was not saved, the workspace cannot be recovered. Do not store sensitive client data in a public demo.
- Two people changing the same field at once: the last save wins. Changes to different fields are both kept.
- Template day counts are examples, not legal deadlines. Check them against the signed contract.
- No push notifications or calendar sync. Homes shown cannot have photos in this version.
- There is no rate limiting beyond what the host provides.
