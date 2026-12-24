# Evening full audit — Wed 2026-12-23 5:13 PM PT onward (Claude Code cloud, autonomous)

Trevor, 5:13 PM PT 12-23: "work autonomously for the next 8 hours … audit of the entire platform, include the database, SEO, cybersecurity, cron job and pipeline, Vercel, and every tool we have in use, a full QA of every feature and user onboarding … fix any issues you encounter … look for cowork specific tasks. Connect to the repo."

**GREEN. Two code pushes and three migrations shipped. One security change to account tables is live and worth a read (first row below). 0 statement-timeout kills all evening. Oldest routed item is not from tonight: `/nba-top-shot/collection` plain-object rejection, 17 nights, in the 12-23 overnight handoff.**

The carried queue lives in `docs/handoff-2026-12-23-overnight-pass.md`; this file does not repeat it. The 1 AM overnight pass will carry it forward.

> ⚠ Nothing here is blocked by this session's environment. It pushed to `main` directly. Commit and deploy as usual. The reads it could not make are listed under "Tools" and belong to a signed-in browser, not to a broken environment.

## What shipped

| what | where | revert |
|---|---|---|
| **Five account tables were writable straight through the public API by any signed-in or anonymous caller.** Member write policies dropped and INSERT / UPDATE / DELETE revoked from `anon` and `authenticated` on `wallet_verification_challenges`, `trophy_moments`, `profile_bio`, `email_subscribers`, `user_profiles`. Every app write to them already goes through a server route with the service role, so nothing a member does in the product changes. | migrations `20261224013703`, `20261224014057` (applied 5:37 and 5:40 PM PT) | the `GRANT` and `CREATE POLICY` statements in each file's header |
| Welcome tour: a click on the dimmed page behind the first step no longer ends it for good; `/dashboard?tour=1` replays it and `/help` links that; the end event says how it ended (skip, finish, Escape) | `components/onboarding/FirstRunTour.tsx`, `FirstRunTourMount.tsx`, `app/help/page.tsx` | `git revert` the commit titled "onboarding tour replay, page metadata for simulator and Fast Break, smoke-route bearer for the live levels" (`7d864fc6f`) |
| Pack simulator pages: own title, `noindex, follow`, self-canonical (each was an indexable near-copy of the Packs tab) | `[collection]/packs/simulator/[distId]/layout.tsx` (new) | same commit |
| `/nba-top-shot/fast-break`: own title, description and canonical | `[collection]/fast-break/layout.tsx` (new), `lib/seo.ts` | same commit |
| Sealed boards per game in the sitemap; Below FMV title names all five collections; Pinnacle character pages no longer declare a `SportsTeam` | `lib/sitemap-data.ts`, `app/sealed/page.tsx`, `app/insights/deals/layout.tsx`, `lib/seo.ts` | same commit |
| `/api/smoke-test`: the paid concierge levels run only for the scheduler's bearer (any signed-in account could trigger them); the scheduled job fails if they did not run | `app/api/smoke-test/route.ts`, `scripts/smoke-gate.py`, `.github/workflows/smoke-tests.yml` | same commit |
| `/api/backfill-edition-names` accepted the header "Bearer undefined" when its secret was unset | `app/api/backfill-edition-names/route.ts` | same commit |
| Two new guards: every page under `[collection]/` declares its own metadata; a new migration that grants a member a write must say so on a marked line | `__tests__/collection-pages-declare-their-own-metadata.test.ts`, `__tests__/migration-new-member-write-grant-states-its-decision.test.ts` | same commit |
| Panini player page: "Most recent" and "Top sales" load for players with many cards (Damian Lillard's page said "Couldn't load these sales" on every load). Two read-only database functions read one edition at a time; the page calls them | migration `20261224022550` (applied 6:26 PM PT), `lib/panini/player-sales.ts` | `git revert` the commit titled "Panini player sales read per edition; Binder remembers only a search that loaded; QA copy and label fixes", then `DROP FUNCTION IF EXISTS public.panini_recent_sales_for_editions(text[], integer); DROP FUNCTION IF EXISTS public.panini_top_sales_for_editions(text[], integer);` |
| Binder: a mistyped wallet is no longer saved as this device's last search and replayed on the next visit | `[collection]/collection/CollectionTabClient.tsx` | same commit |
| Squeeze board: a full page says its four tiles cover the 200 rows shown | `app/insights/squeeze/SqueezeBoardClient.tsx` | same commit |
| A listing with a price is shown as at most 99% off (Panini's rounded figure printed "100% off" on a $1 ask) | `lib/market-format.ts` and four boards | same commit |
| Search empty state names collections and groups its numbers; sign-up tab title matches its heading; the sign-in form says what Trades, Alerts or My Teams is | `app/api/search/route.ts`, `lib/login-metadata.ts`, `lib/login-destinations.ts` (new), `app/login/LoginClient.tsx` | same commit |
| Six "Collection tab" strings now say Binder; two plurals; a grouped pack count; a Pack Reality note; two page landmarks; one input label | 12 files | same commit |
| `CLAUDE.md` Vercel line (approved 12-23 11:29 AM PT, item 13 of the Cowork handoff) | `CLAUDE.md` | `git revert` `f9e18f773` |

Ledger: three entries dated 2026-12-23 from this pass (5:41 PM, 6:14 PM, 7:16 PM). Checks before each code push: `npm run preflight` exit 0 on the final tree (`tsc`, lint ratchet, related tests, 271 tree-walking guards, the component coverage gate, migration parse). Planted defects were red for each new test.

## Verified after the 6:14 PM PT push (`7d864fc6f`)

- Production deploy READY; CI 28 checks passed, 3 skipped, 0 failed, including the full render build, DOM smoke and Smoke Tests.
- `/nba-top-shot/fast-break`: title "Fast Break Lineup Optimizer — NBA Top Shot | Rip Packs City", canonical to itself, indexable.
- `/nba-top-shot/packs/simulator/5639`: title "Pack Simulator — NBA Top Shot", `noindex, follow`, canonical to itself.
- `/help` carries "Skipped the welcome tour? … Take it again" linking `/dashboard?tour=1`. `/insights/deals` og:title names five collections. `/sitemap/12.xml` lists `sealed?game=` for lorcana, magic, one_piece and riftbound.
- After the two revokes: `anon` and `authenticated` hold no INSERT / UPDATE / DELETE on the five tables (`has_table_privilege`), `check_secdef_anon_execute_violations()` is empty, and the server routes that write them use the service role (read in code, one by one).
- **Not verified from here, needs a signed-in browser (Cowork item B7):** profile edit, pinning a trophy, verifying a wallet and subscribing, done as a real member after the revokes; the tour replay link and the welcome-step click, signed in.

## Verified after the second push

Written into this section once the deploy for the second push is READY and its pages have been read.

## Health (5:20 → 6:56 PM PT 12-23)

| check | result |
|---|---|
| statement-timeout kills in `pipeline_runs` since 5:13 PM | 0 (same window the three nights before: 0, 2, 0) |
| pipeline runs, last hour at 6:21 PM | 2,176 runs, 13 failed. All 13 are the known Atlas 403 / 502 lanes (`atlas-pack-market`, `wallet-backfill-allday`, `wallet-backfill-multicollection-complete`, `pinnacle-wmc-render-id`) |
| pg_cron | 410 jobs, 396 active; one failing, job 889, already known |
| `rpc_ops_snapshot()` | clean except `candy_house_wallet_candidates` = 1 (the 8:11 PM review lane owns it) and `public_board_slow_count` = 6, which is a stale reading |
| `check_when_others_timeout_blind()` | 0 |
| Supabase advisors | 0 ERROR |
| Vercel runtime errors, last 90 min at 6:25 PM | 2, both known shapes: a `collection-snapshot` read timeout and `get_set_activity` timing out on one Pinnacle set page |
| client-error beacon | 0 in the last 90 min |
| database size | 75,623 MB |
| Pinnacle held pins with no `render_id` | 1,910 (was 13,405; draining) |
| `topshot-parallel-on-base-watch` | 6:27 PM run ok in 26.8 s. Its 12:27 PM run was ended by the statement timeout at 120 s |
| Pinnacle FMV recalc | ran every 3 hours today, on schedule (the QA sweep's "listings look 6 hours old" was not reproduced) |

FMV against what collectors paid, 7 days (`fmv_sales_backtest`): Top Shot published, all sales, 15.0 % median error at ratio 0.947; the naive last-three median is 13.0 % at 1.000. Top Shot HIGH ratio 0.900 against naive 0.947 (the fourth read with that gap; trigger in the overnight handoff not met). All Day published 21.7 % at 0.875; naive 25.0 % at 0.851.

Seeded-wallet waves, early read: the 4:45 PM primary wave carried 17 + 21 + 21 + 17 = 76 wallets against about 77 expected under the new shape. The formal read is the standalone task `trig_014bPJvNCzHfhKgu87ufZ3za` (12-24 6:17 PM PT).

## QA

A signed-out desktop sweep of the live site ran from 5:20 PM. It covered the home page, search, each collection's tabs, the insights boards, Panini and Candy entity pages, sign-in, and the owner rules (no paid tier, no FMV confidence label, no cart or gifting: all clean). **It did not finish:** from about 5:25 PM the site's Vercel Security Checkpoint answered the sandbox with 403 off and on, so the 390 px phone pass, the 404 checks, a Candy wallet lookup and several tabs were not done. Images cannot be judged from the sandbox. Those are Cowork items below.

Onboarding, from 30 days of events: 14 people were shown the welcome tour, 8 left on the first step, 6 finished. Until tonight the event could not say how a person left. It can now, so the next read of this number can separate Skip from an accidental click.

Found by the sweep and fixed tonight (second push): the Panini player page's "Most recent" sales, the remembered mistyped wallet on Binder, the Squeeze tiles, "100% off" on a priced listing, the search empty state's database slugs, the sign-up tab title, the Sets and four other "Collection tab" strings, two plurals, the ungrouped pack count, Pack Reality's two counts, two missing page landmarks, one unlabelled input, and the sign-in form saying nothing about the tool behind it.

Found and left, each queued below with its reason: items 3 to 12.

## Tools

| tool | read | result |
|---|---|---|
| GitHub | push test, Dependabot | push to `main` works; 0 open Dependabot alerts |
| Vercel | deployments, runtime errors and logs | healthy; see Health |
| Supabase | advisors, cron, pipelines, grants | healthy; see Health |
| Resend | domain, usage, delivery, security checks | domain verified; 605 of 605 delivered; 989 of 3,000 monthly; 3 security checks failing, all about two-factor sign-in (Trevor's, carried) |
| Dune | usage | 3,999.999 of 4,000 credits used; paused until the 1-13 reset |
| Cloudflare | workers | 18 workers listed, none erroring |
| Scheduled tasks | `list_triggers` | five standalone tasks pending, none bound to this session; this pass created none |

Could not be read from this session: Vercel firewall and its vulnerability list (403 / 404 to the connector), GitHub secret scanning (403) and code scanning (no analysis configured), the cron-job.org console, and the apex-to-www redirect (the bare domain is not on the sandbox's allowed hosts).

## Read and left alone

- **Seventeen other tables a member can write directly** were reviewed one by one and left: each is a member's own row behind a row-level policy that names them (saved wallets, watchlists, alert rules, follows and the like).
- **Legacy 307 redirects** (`/pinnacle`, `/edition/[id]`, `[collection]/badges`): permanent redirects would be marginally better for search, several tests pin the current ones, and the gain is small.
- **Fast Break in the sitemap and its own share card:** a launch decision, not a fix.
- **`/trades/block` and `/trades/compare`** are indexable and not in the sitemap. Whether they should be found by search is a product call.
- **The trophy thumbnail read-side sanitize:** not done on purpose; the write side is now closed by the revoke.
- **Other reads shaped like the Panini one** (a long key list, ordered by a different column, with a limit): a scan found 22. The five on the largest tables were opened: Candy and Panini ask floors read 25 keys at a time, the Pinnacle special-serial read has two keys, the FMV sample is pinned to one collection and index-ordered, and the FMV backfill route chunks its keys. The wallet-cache ones are keyed on the wallet first. None reproduces the failure; no change. The other dozen are on small tables and were not opened.

## Cowork-specific tasks (need Trevor's Chrome, a signed-in dashboard or a connector)

1. **Walk the product as a brand-new member, signed in (B7).** Welcome tour start to finish, then `/dashboard?tour=1` to replay it, and click the dimmed page on the first step (nothing should happen). Then, because of tonight's revokes: edit the profile and bio, pin a trophy, verify a wallet, subscribe and unsubscribe to email. Each should work exactly as before. If one fails with a permission error, the revert is in the migration header and the ledger.
2. **Finish the QA sweep the checkpoint cut short:** the 390 px phone pass on every tab, the 404 pages, a Candy (Solana) wallet lookup on Binder, and the tabs not opened. Use the `rpc-surface-qa` skill.
3. **Vercel → Firewall:** which rule issued the Security Checkpoint 403s to the audit from 5:25 PM, and whether a real visitor behind a shared address could meet it.
4. **cron-job.org console:** confirm the header form the "stale FMV monitor" entry sends. The route matches it with `.includes`, which is looser than the shared helper, and tightening it blind could lock the job out. Follow `rpc-cron-ops` (no broad page read; the bearer is on the COMMON tab).
5. **GitHub → Security:** the secret-scanning page (the API refused this session).
6. **Ballerz Search Console read, 12-27 1:20 PM PT** (B1; task `trig_0131PCJqH99WTGzbAVz7Dgzh` exists), and the **Ballerz Flow EVM read 12-28** (B2; `trig_01JKAM3DCcPsvCdeqwJX7zYf`).
7. **Candy:** Gold Series auction results (candy.io answers the sandbox 429) and the relaunch watch, both through Chrome (B3, B4).
8. **MFL API read in Chrome** (B5) and the **UFC Dune link** for the Aug–Oct 2025 migrants (B6).
9. **Validate the 11 claude.ai dashboard artifacts** (#114, B8).
10. **Tonight's scheduled Smoke run (about 4:11 AM PT) is the first to require the live concierge levels.** If it is red with "did NOT run", the bearer the job sends was refused by the route: revert `7d864fc6f`'s smoke change, or dispatch the job once by hand to confirm.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 0 nights] Read the account-table revokes** (first row of "What shipped") and run Cowork item 1. They are the one change tonight that touches sign-in-adjacent tables. Everything measurable from here says members are unaffected.
2. **[P2, Claude Code, 0 nights] Other shared-secret routes.** The two cost-basis routes compare their secret with `!==`; `/api/ufc-wallet-scan` POST and `/api/allday-pack-ev` POST are reachable by any signed-in account; six edge functions run without a secret check if their secret is unset (`topshot-stub-resolver`, `ufc-stub-thumbnail-resolver`, `special-serial-delta`, `special-serial-sweep`, `backfill-topshot-subeditions`, `seed-allday-pack-distributions`) and about eleven accept the key in the query string. None is exploitable today that this pass could show; each is an auth surface, so it is queued, not shipped unattended.
3. **[P2, Claude Code, 0 nights] Top Shot Analytics cold load.** Signed out and cold, `/api/market-analytics?…period=30d&detail=full&comparison=true` answered 500 after about 30 s and `/api/analytics/packs/summary?collections=topshot` 500; warm, both are fine. Analytics route logic is on the night pass's off-limits list.
4. **[P3, Claude Code, 0 nights] Pinnacle Market has no variant filter** (the control reads "VARIANT —") and says "EDITIONS" where the unit is pins.
5. **[P3, Claude Code, 0 nights] Candy Market shows "TIER —"** (no Candy entry in the tier registry; needs the API's tier filter and a measured vocabulary) and one row per listing with no serial.
6. **[P3, Claude Code, 0 nights] Search:** "LeBron" is crowded by Panini combination cards ahead of his own page, and a one-character query shows nothing at all.
7. **[P3, Claude Code, 0 nights] A wallet that holds nothing may never leave "not scanned yet" on Sets.** Binder reads the chain live and shows zeros; Sets asks whether RPC ever walked the wallet (a cache row or a `wmc_clean_walks` record) and answers "This wallet hasn't been scanned yet. Open it on the Binder tab to start a scan". The Binder search route does not write that record (its writers are the backfill, `cache-refresh` and the Candy refresh), so for an empty wallet the advice may lead nowhere. Not confirmed end to end: whether a Binder search queues the backfill that would write it was not traced. Wallet ingest is off-limits to an unattended pass.
8. **[P3, Claude Code, 0 nights] `/trades` signed out, the home wallet lookup, Candy team thumbnails.** The sign-in form now says what Trades is (shipped tonight). Still open: the home page lookup took about 80 s for an empty wallet, and Candy team thumbnails stayed pending for 22 s.
9. **[P3, Trevor, 0 nights] Copy calls:** "Buy ↗" on outbound listing links (it leaves the site; RPC sells nothing); the home page says "7 collections" while the footer also links MFL and Ballerz.
10. **[P3, Claude Code, 0 nights] SEO residue:** Panini and Candy pages declare sports-shaped JSON-LD subjects for non-sport cards; long titles and descriptions on some entity pages; Product JSON-LD puts the modelled FMV in `Offer.price` with `InStock`; 70 thin profile pages are indexable; two sitemap reads use `.limit(1000)` with no check that they were not clamped.
11. **[P3, Claude Code, 0 nights] Database-side twin of the new migration guard:** a `check_member_write_surface()` that reads the catalog, so a grant made outside a migration file is seen too. `check_anon_write_surface()` still allowlists `email_subscribers`, now inert.
12. **[P3, Claude Code, 0 nights] Edition page ask and the Sniper disagreed once** on one edition during the sweep; not reproduced.

Backlog read from the roadmaps and known-issues, cloud-shippable when someone picks them up (none started tonight): All Day M2 re-cost; #264; #189; the Top Shot LOW residual test; the Candy STALE multiplier re-test; All Day `edition_offers` bids going stale; `topshot-pack-supply-atlas` failing 26 % of runs; pg_net DNS failures at about 1.4 %; the Pinnacle `render_id` backlog (1,910 and draining by itself); 29 Top Shot identities with no key.

Needs Trevor, unchanged from the roadmaps (listed so one place has them): secret rotation tiers 1–3; verifying the #22 credential purge; `RPC_SENDER_POSTAL_ADDRESS`; Resend two-factor and the idle member; Supabase Support ticket SU-604983; the dune-proxy redeploy from the laptop; #190; the #234 relabel; #66 outreach; the Golazos trading question; the RPCGiveawayPacks audit; Panini ingest latency; Yearbook board scoring; the Ballerz Sneakerz tab; Overview News copy; the Pinnacle ask-cap call; #208 residue; the first sealed multi-collection trade test; All Day Top Owners and the gacha cohorts (both wait on Dune credits, 1-13).
