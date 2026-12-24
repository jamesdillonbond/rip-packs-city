# Pinnacle packs: whole products, official odds, real opens. Ready to apply, not pushed

Built and tested 12-24 (Trevor, 9:55 AM PT: "Keep going"); yielded the 11:20 AM and 12:00 PM PT slots to other sessions. Its three migrations are live (`20261224180009`, `20261224182803`, and the burn board's), and nothing on the site is broken without this code. What stays wrong until it lands: the Daily Chance Pack pages (`/disney-pinnacle/pack/dist/9065`, `9071`, on sale from **Tue 12-29 9 AM PT**) read "Depletion 100 %" and an EV of $10.80 / $7.31, where the issuer's odds give $8.06 / $5.72.

## What it changes
- `/insights/pinnacle-pack-reality`: a section for calendars, Collector Packs and Boxes; the API and the concierge carry `bundles`.
- Edge function `compute-pinnacle-pack-ev` v4: published odds over mint counts; opened = opens read from the chain.
- Pin pages: a "copies burned" chip. Concierge: the cheapest set-lock route is stated as the cheapest.

## To ship it
```
git apply --3way docs/pending-sql/20261224-pinnacle-pack-truth.patch
npx vitest run __tests__/edge-pinnacle-pack-facts.test.ts __tests__/pinnacle-pack-reality-board.test.tsx __tests__/pinnacle-pin-insight-chips.test.ts
```
Commit and push (it needs a build: the function's test must land with it), then `gh workflow run edge-fn-deploy.yml --ref main -f function=compute-pinnacle-pack-ev -f gate_secret_is_set=false`. When that is green, fire cron job `rpc-compute-pinnacle-pack-ev`'s own command once and read `pipeline_runs`: `extra.nodes_official_odds` = 9, `nodes_official_odds_mismatch` = 0. Expect 9065 at about $8, 9071 about $5.70, 0 % depletion on both. Then delete these two files.

Proof in hand, 12:03 PM PT on main `803182acf`: tsc clean, 641 test files / 7,835 tests, ci:guards 0, Deno harness 129; the page rendered at 390 and 1200 px.
