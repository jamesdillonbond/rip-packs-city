# Vaulted-card gacha and tokenized graded cards

Owner: Trevor. Started 2026-12-13. Scoping doc (Claude Docs): https://claude.ai/artifact/JqdHXqpAe8c7fgVT6sq18L

## Stance

RPC is the honest scorekeeper for vaulted-card gacha (Courtyard, Collector Crypt, Beezie, Phygitals, and the front-ends that
resell their packs: OpenSea, Jupiter, Solflare, Rarible, Trust Wallet). RPC measures machines and prices cards. It does not run a
machine, hold cards or money, earn referral fees, or promote pulls.

## ⛔ Platform APIs are off-limits — PUBLIC CHAIN DATA ONLY (Trevor, 2026-12-13 ~6:40 PM PT)

The first board (`/insights/gacha`, live ~5 PM PT 12-13) read Courtyard's API every 15 minutes and republished its odds, stated
values and showcase cards. That evening it was taken down, because:

- **Courtyard Terms of Service** (last updated 2024-12-23; https://intercom.help/courtyardio/en/articles/13854269-terms-of-service):
  §11.1 licenses the service for personal, non-commercial use only and excludes data mining / robots / extraction and public
  display of Content; §14.8 bars any robot, crawler, scraper, script or other automated means Courtyard has not authorised.
- **Collector Crypt Terms** (collectorcrypt.com/terms-of-service): bars "any robot, spider, or other automatic device, process or
  means to access the Website for any purpose, including monitoring or copying", and copying / republishing any part of the
  Service without express written consent. So its public `gacha.collectorcrypt.com/api/machines` feed was NOT built on.
- RPC had already recorded this for Courtyard on 2026-11-22 (`lib/physical/courtyard-trades.ts` header: card identity "needs a
  data partnership"). The board was built without re-reading it. **Before using any platform's API, read its terms.** An
  unauthenticated, public endpoint is not permission.

Trevor's choices: take the board down; cover gacha from **on-chain returns only** (what rippers paid and got back, read from the
public chain — no platform API, so odds and stated values cannot be shown). A platform's data comes back only with written
permission.

## What was removed (2026-12-13 evening)

- Page `/insights/gacha`, API `/api/public/insights/gacha`, `lib/insights/gacha-board.ts`, their tests, and every link (insights
  index card, Packs menu entry, sitemap, `llms.txt`, smoke list, board registry).
- pg_cron `rpc-gacha-courtyard-refresh` unscheduled; anon / authenticated read revoked on `v_insights_gacha_machines`,
  `gacha_machines`, `gacha_machine_snapshots`, `gacha_machine_cards` (the read policies were dropped). Migration
  `20261214022956_audit_20261213_gacha_courtyard_takedown.sql`. The tables stay, service-role only, holding one evening of
  Courtyard data; `refresh_gacha_courtyard()` stays defined but has no caller.
- **2026-12-14 ~1:56 PM PT: permanently deleted (Trevor: "Fix and delete").** Migration
  `20261214215607_audit_20261214_gacha_courtyard_delete.sql` drops `v_insights_gacha_machines`, the four `gacha_*` tables,
  `refresh_gacha_courtyard()` and `gacha_odds_stats()`, and deletes the 7 `gacha-courtyard-refresh` rows from `pipeline_runs`
  (+1 from `pipeline_runs_daily`). No revert by design: re-collecting needs Courtyard's written permission first. Do not
  recreate these objects or anything that stores platform API data.

## Facts measured 2026-12-13 (from the chain, Dune)

- Courtyard (Polygon) buybacks run mostly through router `0x7c57…e50e` into treasury `0x66db…e642` ($49.7M across 1.66M payouts
  in the 30 days to 12-13), with a smaller share as marketplace sales to the same treasury. Contract list: Project doc
  `claude/vaulted-card-gacha-census-2026-12-13.md`.
- Collector Crypt (Solana): pulls are paid in USDC to its gacha wallets (same doc).

## Rules

- Public chain data only, unless a platform grants written permission.
- A buyback fill and a pull are not sales. Comps exclude every transfer into a buyback wallet.
- The cert (grader + number) is the identity across platforms, never the token. Key tokens by platform, chain and contract.
- Units are "Cards". Pricing confidence stays internal.

## On-chain pull model — Courtyard (measured 2026-12-13 evening, Dune 9297850–9297859, ~3 credits)

- **A pull mints a new card token** (ERC-721 `0x251b…dcad`, `from` = 0x0) to the buyer. Two mint paths, both measured on 12-12:
  - `0x07d79f0f…6d16083e` (pack contract, event topic0 `0xcaa93258…`): 30,662 txs / 40,929 cards. Payment is in the same tx:
    buyer → `0x7760…516e` (USDC), forwarded to treasury `0x66db…e642`. ~1–3 % of txs carry $0 (paid off-chain or free).
  - `0x730f168c…183f74aa1`, sent by 5 relayer wallets: 13,285 txs / 15,607 cards to 4,505 recipients; USDC to `0x66db` in only
    8,677 txs. ⚠ Its 7-day sell-back on 12-05 pulls was 121 % of the USDC seen — payment on this path is only partly on-chain,
    so it cannot be used for a return figure until that is explained.
  - Together ≈ 56.5k cards/day, in line with Courtyard's own ~52k pulls/24 h.
- **Price per pull is readable on the pack-contract path**: $2, $4, $5, $6, $8, $10, $15, $25, $50, $75, $99, $100, $125, $250 …
  (12-05 had 42k pulls at $2 — a promotion day; volume mix moves a lot day to day).
- **Buyback**: router `0x7c57…e50e` pays USDC as the card moves to `0x66db`/`0x7760`; per-card amount = tx USDC ÷ cards in tx.
  The router handled 53.8k buyback txs on 12-12 (old pulls included), so "paid in" vs "paid back" must be a COHORT, never a
  same-day ratio.
- **Cohort result, pulls on 2026-12-05, pack-contract path, USDC-paid**: 90,338 cards, $1,102,676 paid; 86,616 (96 %) sold
  back within 7 days for $830,677 — **75 % of what was paid came back within a week**.

## Next

1. On-chain returns board (Courtyard first, pack-contract path): one row per pull-day × price point — cards pulled, USDC paid,
   share sold back within 7 days, USDC paid back, return %. A daily Dune query (≈1 credit) over a closed 7-day cohort, stored
   in Supabase through the existing Dune lane (respect `dune_budget_state`). Leave the relayer path out until its payment is
   explained, and say so on the page.
2. Collector Crypt (Solana) and Beezie (Base): same cohort model — trace pull payments and buyback payouts on-chain first.

### Required on the board before it ships (Trevor approved 2026-12-14 as part of the ethics and legal checklist)

The 12-14 1:37 PM PT build run stopped before building (Dune refused its sign-in), so none of this is live yet. Whoever builds
the board — the scheduled task re-fired, or anyone else — ships nothing until every item holds:

a. Visible on the page, exactly: "Rip Packs City is not affiliated with, endorsed by or sponsored by Courtyard."
b. Near the headline, exactly: "These are past results from public records. They are not odds, not a prediction for any pull,
   and not financial or gambling advice."
c. An 18+ note and, exactly: "If buying packs stops being fun, call 1-800-GAMBLER."
d. Source credit: "Public blockchain records, queried with Dune". Totals only, never raw Dune rows.
e. Courtyard by plain name only: no logo, images or card pictures anywhere, the OG/share image included.
f. A visible "Report an error" link to RPC's existing contact/feedback route (no new one).
g. No wallet addresses or transaction hashes on the page, in the public API or on the OG image.

Also: no ads, no ranking or "best pack" words, a short plain note on the method, estimates labelled as estimates, Courtyard the
only platform at launch (Phygitals later; Collector Crypt and Beezie off). The client component test asserts lines a–d render.

### Courtyard relayer path — re-checked 2026-12-14 ~7 PM PT, stays out of the return figure

Dune 9304987 (12-05, 0.8 credits): of 17,597 relayer-path Cards, 10,371 sit in txs with USDC paid to Courtyard, but only
1.5 % of those work out to a whole-dollar price per Card (median $12.57), against nearly all of the pack-contract path. So
the on-chain USDC there is a partial payment (the rest from a balance or card), not the pull price; its 7-day "return"
is 121 %. The other 7,226 Cards carry no USDC at all. The board keeps counting relayer Cards only.

### Phygitals — measured 2026-12-14 ~6:30 PM PT, NOT added to the board (on-chain payments do not cover its pulls)

Trevor said "Do it" to adding Phygitals. Measured first; the numbers do not support a published return figure.

- **Terms:** Phygitals ToS (updated 2026-10-26, docs.phygitals.com/user-agreements/terms-of-service) §9/§10 bar bots,
  scrapers and automated access to the *Service*; nothing on third-party analysis of public chain data. Same reading as
  Courtyard: chain data only, no Phygitals API or site reads.
- **Chain model (Dune, tokens_solana.transfers):** pulls are plain USDC transfers from the player into
  `62Q9…sS8dS` (the 2nd wallet `42oN…f97e` was idle 12-11), signed by Phygitals' server; memos tag the front-end
  (`pumpfun-<uuid>`, `jupiter-<uuid>`, or an 11-char id). Buybacks are plain USDC transfers back to the same wallet, no card
  token on-chain (cards are custodial). 86 % of payouts land ≤ 60 s after that wallet's latest pull (9304907, 12-11).
- **Why it stops here:** crediting each payout to the player's latest on-chain pull gives **91–103 % back within 1 hour**
  (11-30 → 12-06, 9304950; ~1 % more at 7 days) — more than was paid, which a platform paying an 85 %-of-FMV buyback
  cannot sustain. Phygitals' docs say packs can be paid by credit card or an in-app USDC/USDT balance, so many pulls never
  appear on-chain while their buybacks do. Same failure as Courtyard's relayer path (121 %). The 12-14 scoping figure for
  Dec 11 (67 %) paired each pull with ONE next payout; the two pairings disagree by ~30 points, so neither is a fact.
- **What would unblock it:** a per-pull on-chain link between payment and payout (none found: payout txs carry no memo,
  9304896) or Phygitals' written permission to use its data.
- Cost of this check: ~29 credits (9304886–9304950). Saved query 9304940 archived.

### LIVE 2026-12-14 ~5:27 PM PT — `/insights/gacha`, on-chain Courtyard pull returns

- **Dune query 9304703** (saved, non-temp; `GACHA_COHORTS_QUERY_ID` in Vercel production). Its 2026-12-05 rows equal
  9297858 exactly: 90,338 Cards · $1,102,676 paid · 86,616 sold back · $830,677 back (75.3 %). Definitions follow 9297858:
  paid = USDC into the payment wallet or treasury in the pull tx (internal hop excluded); sold back = the Card moves to
  Courtyard in a tx where router `0x7c57…` pays USDC, on the pull date through 7 UTC days after. Cost: `days_back` 3 =
  2.3 credits (medium); the 60-day backfill = 27.5 credits.
- **Floor `COHORT_FLOOR` = 2026-11-02.** Pulls before ~10-26 show 0 % sold back because buybacks did not yet run
  through that router (10-26: 26 %, 10-27 on: 82–96 %). Earlier dates are skipped, never written; the page says so.
- **Backfill** 11-02 → 12-07 (1,332 rows) loaded from `supabase/data/gacha-onchain-backfill-20261214.txt` through pg_net,
  because the worker could not be redeployed (next bullet). Latest closed week Nov 30 – Dec 6: **76.5 %** of USDC paid
  came back within 7 days (95.9 % of Cards sold back); earlier weeks 65.7 % → 72.6 %.
- **Daily lane** `.github/workflows/gacha-onchain-cohorts.yml` 10:53 UTC (2:53 AM PST), budget row enabled.
  ⚠ **It fails until dune-proxy is redeployed with 9304703 allowlisted** (in `wrangler.toml` `DUNE_ALLOWED_QUERY_IDS` on
  `main`): `workers-deploy.yml` skips without `CLOUDFLARE_API_TOKEN`, so run `node scripts/deploy-workers.mjs dune-proxy`
  from the laptop (or add the token as a repo secret). Until then the board holds the backfill and stops at Dec 7.
  ↳ **Bridge (Trevor chose "Both", 12-14 ~7:55 PM PT):** scheduled task `trig_01YWYkeUHZZ7Qq1YFPgcaXiL`, daily 3:23 AM PT,
  runs 9304703 (`days_back` 3) through the Dune and Supabase connectors, validates, upserts, logs pipeline
  `gacha-onchain-cohorts-bridge`, and disables itself once `gacha-onchain-cohorts-dune` logs ok with rows written.
- `GACHA_ONCHAIN_PUBLIC = true`: sitemap, /insights hub card, Packs menu entry, `llms.txt` line.
- **The `pack_contract_unpaid` Cards are $0 USDC transfers, not missing payments** (Dune 9304843, 12-03): every
  pack-contract pull tx carries a USDC transfer to Courtyard; 37,300 of that day's 255,153 Cards were in txs whose transfer
  was $0, i.e. free promotional pulls. They spike on promo days (12-01 13.9k, 12-03 37.3k, 12-04 14.7k). The page now says
  "$0 on-chain (mostly free promotional pulls)".
- **Lane check, 5:44 PM PT 12-14** (dispatched once): `execute HTTP 403: query_id_not_allowed` from dune-proxy, as expected
  until the worker is redeployed. Left enabled on purpose: the failure is the honest signal that the board is not refreshing.

### Built INERT 2026-12-14 ~3:15 PM PT (Trevor: "Build it inert now") — not live yet

The Dune connector was signed out, so nothing below has been run against Dune. Everything else is on `main`:

- **Migration** `20261214223641_audit_20261214_gacha_onchain_cohorts`: table `gacha_onchain_cohorts` (PK platform + path +
  pull_date + price_usd; RLS on, anon SELECT; a CHECK keeps money columns NULL on the count-only paths), view
  `v_insights_gacha_onchain_weekly` (security_invoker, Monday weeks), and the `dune_budget_allocation` row
  `gacha-onchain-cohorts-dune` created **enabled = false**. Table empty. `check_public_security_invariants()` → 0 rows after.
- **Dune SQL (DRAFT, never run):** `GACHA_COHORTS_SQL` in `lib/dune/gacha-onchain-cohorts.ts`. Parameter `{{days_back}}`
  (default 3); pull dates `[current_date − 7 − days_back, current_date − 8]`, so every row is a closed cohort.
- **Lane:** `/api/cron/gacha-onchain-cohorts-dune` (census shape: bearer, heartbeat, budget gate, execute via dune-proxy
  with `query_parameters.days_back`, paged results, upsert, `ok` derived from rows the upsert returned). Logs
  `dune_not_configured` until `GACHA_COHORTS_QUERY_ID` is set. **Not scheduled.**
- **Board:** `/insights/gacha` + `/api/public/insights/gacha`, registry entry (text OG card), required lines a–d, "Report an
  error" → `/help#contact-h`. Staged behind `GACHA_ONCHAIN_PUBLIC = false` (lib/launch-flags.ts): noindex, no sitemap
  slug, no hub card, no Packs menu entry. The page answers anonymously and shows "No closed week of public records is
  loaded yet." The smoke list carries it (the anon-public guard requires that).

### Go-live (in order; stop if step 2 misses)

1. Dune connector signed in. `getUsage` first (cycle 12-14 → 01-14 UTC, 4,000 credits).
2. Run `GACHA_COHORTS_SQL` as a temp query with `days_back` set so 2026-12-05 is in the window. Its 12-05
   `pack_contract` rows must sum within ~2 % of 9297858: 90,338 Cards · $1,102,676 paid · 86,616 sold back · $830,677
   back. Read its credits; the daily run (`days_back` 3) must be ~1–3 credits.
3. Save it non-temp. Vercel env `GACHA_COHORTS_QUERY_ID` = its id (production). Add the id to
   `DEFAULT_ALLOWED_QUERY_IDS` in `workers/dune-proxy/index.ts` and dispatch `workers-deploy.yml` (`dune-proxy`).
4. `UPDATE dune_budget_allocation SET enabled = true WHERE pipeline = 'gacha-onchain-cohorts-dune'`. Fire the route
   once with `?days_back=60` (backfill; stay under ~80 credits) and read its `pipeline_runs` row. Then schedule it daily
   at a quiet PT hour (not 6–9 AM PT; pick a free slot from `cron.job` and docs/reference/cron-and-schedulers.md).
5. Flip `GACHA_ONCHAIN_PUBLIC = true` in the same push as the `public/llms.txt` line and the sitemap-data test count
   (+1). Verify the rendered page and the JSON, anon read, `check_public_security_invariants()` = 0 rows.

**Scheduled:** item 1 is a one-time scheduled task, "RPC: build the on-chain Courtyard pull-returns board (Mon 12-14)", firing Mon 2026-12-14 1:37 PM PT in a fresh cloud session (auto approval, push notification). Its prompt carries the full spec above; it stops and reports instead of shipping if the 12-05 cohort does not reproduce within ~2 % or a platform API would be needed.

**Earlier work to reuse:** `scripts/physical/courtyard-pack-returns.mjs` (11-22, chain-only pack returns: median 0.70 per $1, dollar-weighted 0.82, n ≈ 430) and the Courtyard data-partnership draft in Project doc `claude/physical-cards-outreach-drafts-2026-11-22.md` §3 (the route to showing card identity, odds or values with permission).
2. Phase 2 (unchanged): one price per graded cert from real peer trades, then vaulted Cards in a portfolio by address — inside the
   physical-cards prototype (`docs/physical/README.md`). Card identity for Courtyard still needs a data partnership.
