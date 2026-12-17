# Daytime monitor 12-15 8:30 PM PT — UFC Aptos evening pass failed end-to-end ("indexer gave up")

Filed by `rpc-daytime-monitor`, 12-15 ~8:40 PM PT. Not in a saturation spell (0 IO-wait / 0 active at read time).

## 1. UFC Strike Aptos ingest: the 6:13 PM PT run failed in five steps (NEW)

- **Source:** GHA "UFC Strike Aptos sales ingest", run created 6:13 PM PT 12-15 on `e001184`, conclusion `failure`. Failed steps: Wallet links (Flow burn → Aptos mint) · Wallet links by Moment identity · Aptos holdings for linked wallets · Aptos listings (Rarible asks) · Aptos supply and holder counts · Aptos holder census.
- **`pipeline_runs` (honest, `ok=false`):** `ufc-aptos-identity-link` 6:17 PM PT "aptos indexer walk: indexer gave up" · `ufc-aptos-supply` 6:22 PM PT "supply listing incomplete" · `ufc-aptos-census` 6:23 PM PT "198 of 198 collections could not be trusted". `ufc-aptos-traits` ok. The 6:47 AM PT 12-15 run was clean across all lanes.
- **Read:** every failing step reads the Aptos indexer; one run, one upstream. Most likely an Aptos indexer outage/throttle in that window, not a code regression (the morning run on nearly the same tree was green; no UFC/Aptos commit in today's ledger). That is an inference from the error strings, not a measurement.
- **Blast radius:** UFC Aptos holdings/listings/supply/census are one run staler (~12 h). Nothing was written wrong: every lane reported failure instead of a partial result.
- **Risk:** low. **Suggested action:** read the next run (~6:47 AM PT 12-16). Clean → close this. Fails again with the same "indexer gave up" → it is a sustained upstream change; look at the indexer request shape/rate in `scripts/ufc-aptos-*.mjs` and the run's `extra.retries` / `avg_page_ms`.

## Everything else this tick (already filed, not re-raised)

- `public_board_slow_count` = 1 (trust BREACH; filed 12-15T0435Z and 1640Z).
- Dune 402 out-of-credits on the three `stage-topshot-acquisitions-dune-*` lanes (ledger #264 12-15).
- `candy-owner-cards-upstream-403` high, last 200 12-13 (filed 12-14T2235Z).
- pg_cron `rpc-candy-wmc-ghost-purge` (1:10 AM PT) and `rpc-chain-arrivals-seed` (3:13 AM PT) timeouts — both pre-date this tick and are filed in 12-15T1640Z.
- `/api/public/pinnacle-image/[renderId]` `MODULE_NOT_FOUND ./.next/server/pages/_next/image.js`, ~7 events 6:19–6:36 PM PT on `dpl_DaiEJ…` (known since 10-19, inbox 10-22T0313Z).
- Security invariants all `[]`, stalled pipelines `[]`, 13/13 dashboards' referenced objects exist, latest production deploy `b8e2269` READY (three newer docs-only commits CANCELED by `ignoreCommand`, expected).

## 🟢 Follow-up — 2026-12-16 12:57 PM PT (Claude Code): sustained, and the cause is a 429 on the KEY

The 12:58 AM PT 12-16 run failed the same way. Both failed runs log **HTTP 429 on every Aptos request, starting with the first one**. The 6:47 AM PT 12-15 run logged 0. The secret is present (redacted `***`, and the "not set" warning never fired), so the keyed requests are the ones being refused, which looks like a spent Geomi quota. That is inferred; nobody has read the dashboard. Shipped: a probe step in the workflow that logs the keyed and keyless status and body, and runs keyless when only the key is refused. **Next:** read the next run's `Aptos key probe` lines. Keyless 2xx with the lanes green means the run is working again (slower); then **Trevor** checks the key's quota/plan in Geomi. Both 429 means it is not the key.

**Probe verdict (dry-run dispatch `49903119977`, finished ~1:33 PM PT):** keyed `HTTP 429: Blocked due to MonthlyCredit cap. Your organization has used up its monthly credit. Your credit will refresh at the start of the next month.` Keyless `HTTP 200`. The run went keyless and **six of nine steps passed**: ingest, wallet links, traits, supply and census, and supply and census had failed in both earlier runs. **Still failing keyless:** identity link, holdings and listings, the GraphQL indexer walks ("gave up"; the keyless limit is tighter). Those three are stale until the credit refreshes **Jan 1** (Dec 31 4 PM PT). No spend: the alternative is attaching billing in Geomi, which is Trevor's call and goes against "no infra spend pre-revenue". The `failure_rate` medium rows for those three lanes are expected until then.

**⚠ Correction (4:08 PM PT, Claude Code): "six of nine passed" overstated it.** The dispatch was a DRY RUN, and in dry-run mode supply and census do not exit non-zero on an incomplete read. Read from their summaries: supply `supply_read 0 / 591, supply_listing_complete false`; census `read 144, trusted 7, untrusted 137, upserted 0`. In an applied run both would have failed as before. What actually works keyless: **sales ingest** (REST: 10 buys read, `caughtUp: true`) and **wallet links** (REST mint listing, 3,703 to match). Traits had nothing to do. **Down until the Jan 1 credit refresh: identity link, holdings, listings, supply, census**, all of them GraphQL-indexer reads, which the keyless limit mostly refuses. Their `failure_rate` rows are expected until then.
