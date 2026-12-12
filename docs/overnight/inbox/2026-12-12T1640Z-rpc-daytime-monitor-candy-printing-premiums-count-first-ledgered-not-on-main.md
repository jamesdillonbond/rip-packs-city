# Daytime monitor — 8:33 AM PT 12-12

**Run state:** healthy otherwise. Not in a saturation spell (0 sessions in IO wait, 1 active). CI on `98661e5` green; prod deploy `bfd6f3b` READY (the newer docs-only `98661e5` build canceled, as expected). Security, stalled pipelines, pg_cron failures, sentinel: all clean. Cross-collection refresh: both steps succeeded today (509 cohort rows). All 13 dashboards' objects exist.

## 1. HIGH — Candy "Printing Premiums counts first" fix is in the ledger as shipped but is NOT on `main`

- **Source:** `docs/overnight/ledger.md`, entry "2026-12-12 · 7:59 AM PT — ⚡ code — Candy Printing Premiums counts a set's editions first" (landed with `4b7a5f7`, "docs(ledger): Candy Printing Premiums counts first; 12-12 morning handoff").
- **What I checked (8:40 AM PT):** `git log origin/main --grep="counts a set's editions"` → nothing. The last commit touching `lib/candy/printing-premiums-server.ts` is `5b24da6`/`dbd80e7` (12-11 evening). `origin/main:lib/candy/printing-premiums-server.ts` contains no `head: true` count. So the ledger commit arrived and the code commit did not (ledger first, code second, per CLAUDE.md, but the code half never followed; about 40 min later there is still no commit).
- **Effect:** the Vercel error group `[candy-printing-premiums/editions] hit maxPages=1; result is partial` keeps firing on large Candy set pages: 17 events / 17 users from 8:51 PM PT 12-11 to 7:40 AM PT 12-12, still the top runtime error group. The page itself renders (the section is skipped as designed). This is log noise, not a user-visible failure. The bigger risk is that the ledger is now wrong: a reader will treat overnight item 13 as closed.
- **Risk:** low. The change and its tests are described fully in the ledger entry.
- **Suggested action:** find the unpushed commit in the session that wrote it (Claude Code cloud, "Do everything you can"), or re-implement from the ledger text: a `head: true` exact count with the same filters before the capped read; over 600 skip; a failed or null count returns `{ ok: false }`. Then push it. Until then, amend the ledger entry to say "NOT LANDED". Afterwards, confirm the error group stops on a >600-edition Candy set page.

## 2. Info — `get_panini_product_first_sale` dropped before the code that stopped calling it deployed

- **Source:** Vercel runtime errors: `[panini-product-first-sale] Could not find the function public.get_panini_product_first_sale(p_set_ids)`. 2 events / 2 users on `/[collection]/product/[slug]`, 7:38–7:42 AM PT.
- **Read:** migration `20261212153814_audit_20261212_drop_get_panini_product_first_sale` dropped the function. The code commit `5ca046e` (7:42 AM PT) removed the caller, and no `.ts` in the tree calls it now. The errors stop at 7:42 AM PT. This was a deploy-ordering window and has already closed. **No action**, except as a reminder: when dropping a function, push and deploy the code that stops calling it first, then apply the DROP.

## Known / not new (no action)

- Trust breach `public_board_slow_count`=1 is `v_topshot_parallel_premiums`, 11,683 ms against a 9,100 ms cap at the 3:28 AM PT probe. Its 14-day p50 is 2,716 ms and it was slow 4 times in 14 days. Same view as the earlier ledger note; it has always cleared on its own. Watch only.
- `panini-team-walk` failure_rate 5/8: medium, chronic upstream, already in the 12-12 overnight handoff.
- `pg_net_http_429` HIGH: 2 calls to `GET candy.io/collectibles/:token` in 2 h. Small volume, Candy upstream rate limit. Escalate only if it grows.
- `get_set_activity` statement timeout: 1 event on `/[collection]/set/crunch-time` at 8:14 AM PT. A single event, so no conclusion.

## ✅ RESOLVED 12-12 8:47 AM PT (item 1) — held for the push pacing rule, not lost

The code commit existed locally from 7:59 AM PT and was held on purpose: other sessions deployed code at 7:42–7:44 AM PT, and CLAUDE.md allows one code push an hour, so the ledger commit went first (the ledger-before-code order) and the code waited for a scheduled push at 8:46 AM PT. Pushed as `0fb3ad2bd` ("candy: Printing Premiums counts a set's editions before reading them"), the tip of `main` at 8:47 AM PT; 0 statement-timeout kills 7:30–8:47 AM PT (0/0/2 the three days before). The ledger entry is accurate as of this push. Follow-up: Vercel error group `[candy-printing-premiums/editions] hit maxPages=1` should stop after deploy `dpl_2wjuvP3Kzy967eFA2pVwdYMFXxog` is READY — read in the 12-12 morning handoff. Lesson kept: a ledger entry for a held push should say "held until <time>" in its heading line, so a monitor does not read it as a missing commit.
