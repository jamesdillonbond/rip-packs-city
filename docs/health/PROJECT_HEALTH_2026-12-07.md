# Rip Packs City — Project Health Report

**Date:** 2026-12-07
**Compiled by:** Claude (Cowork) — automated weekly run
**Sources:** `CLAUDE.md` + `docs/reference/known-issues.md` (generated STATUS INDEX, now reading **265 numbered items — 7 open · 2 partial · 256 closed**, newest slot **#267**), the canonical forward plan `docs/strategy/roadmap-2026-10-17.md`, `docs/reference/roadmap-status.md` (the 11-07 headline-metric block, the 11-04 price-accuracy block + the **12-06 onboarding/concierge/activity audit** and the 11-30 / 11-24 / 11-20 activity reviews, the 11-30 DB-baseline closure, and the "Open items" / "Needs Trevor" ledgers), `docs/reference/architecture-notes.md`, `docs/strategy/go-live-2026-09.md` §6, `docs/overnight/metrics-latest.json` (the 2026-12-07 ~1:25 AM PT overnight pass) + the 2026-12-07 ~1:02–1:25 AM PT overnight handoff and the 2026-12-07 ~12:47 AM PT weekly platform health check, a **first-hand read of `fmv_accuracy_weekly` (the gate)** at ~2:50 AM PT, and first-hand file-tool + shell scans over the connected repo (`git`, `git grep`, `wc`, `ls`) at ~2:30 AM PT. Mount HEAD `f98ec3499` 2026-12-07 ~1:14 AM PT, level with `origin/main`.
**Scope:** A single consolidated, themed view of open work — the numbered known-issue slots (`#0–#267`), the go-live framing, the prioritized actions, the overnight operational queue, and the in-code marker inventory — with suggested severity, effort, and a recommended sequence.
**Prior report:** `PROJECT_HEALTH_2026-11-30.md` (7 days ago). This regeneration mirrors its structure. `_2026-11-23.md` … `_2026-05-22.md` (thirty earlier reports) also live in `docs/health/`.

> **Biggest change since 2026-11-30 — the accuracy gate advanced to 3 of 4 weeks (week 3 MET), traction ticked UP after three down weeks, and the register grew for the first time in a month (open+partial 6 → 9).** The week shipped **689 commits since 11-30** (down from last week's record 1,277), again almost all interactive Cowork / Claude Code; the autonomous pass stayed green-and-idle on all seven nights (11-30 → 12-06), shipping 0 and reverting 0. Four things define the week. **(1) The Top Shot realised-sales gate reached week 3.** Read first-hand from `fmv_accuracy_weekly`: week 3 (the 11-23 PT week, written Mon 11-30) landed **HIGH 82.2 % (n 5,996) / MEDIUM 73.3 % (n 10,269)** — both ≥ 70 %, **week 3 of 4 MET**, so the gate now stands at **3 of 4 consecutive weeks** (11-09 80.1/74.1 ✓ · 11-16 83.3/73.1 ✓ · 11-23 82.2/73.3 ✓). Week 4's row (the 11-30 PT week) is **not yet written** at this ~2:50 AM scan — the Monday 3:37 AM PT gate job had not run — so week 4 and the drop-day leg remain the last two things the gate waits on. **(2) Traction turned up.** The 12-06 audit read engaged browsers **45 (11-22→11-28) then 78 (11-29→12-05, excluding a Meta crawler on 12-04)**, and the weekly health check found 7-day traction up across the board — concierge **5** human messages (0 for the two weeks before), outbound clicks **63** (was 31), email subscribers **67** (was 50) — with concierge's first real human use in weeks. The funnel is still leaky and small (two weeks: 52 home views → 36 wallet look-ups → 9 sign-in clicks → 5 accounts → 3 saved a wallet → 2 active on a second day; 16 of 26 accounts since 11-08 trace to the Dame Time days). **(3) The register grew, reversing the drain:** **+4 slots (#264–#267)**, **+1 closed (#265)**, open 5 → 7 and partial 1 → 2, so **open+partial moved 6 → 9.** The three new live items are the Helius DAS 429 quota wall on the Candy ingest cluster (#267, contained), the ISR-cached entity-page degraded-panel decision (#266), and a Top Shot wrong-base-parallel data repair with one Moment left (#264); #265 (a benign Vercel ipfs-media log line) was closed as accepted noise. **(4) DB crossed the 64 GB flag line** (~65.1 GB), not a leak.

> **⚠ UPDATE 2026-12-07 ~6:45 AM PT (post-publish) — the gate's week-4 row is now in, and the gate did NOT pass.** Week 4 (the 11-30 PT week) read Top Shot **HIGH 76.4 % (n 7,625) ✓** but **MEDIUM 63.1 % (n 11,369) ✗ (< 70)**, so the four-week streak is **broken** and the clock resets. At publish (~2:50 AM PT) the week-4 row was missing because the Monday 12-07 3:37 AM PT gate job (pg_cron **828**, runid 2691264) **FAILED on a statement timeout** (ran ~122 s vs 52–66 s the prior weeks — the `sales_market` LATERAL scans outgrew the ~120 s budget as the DB grew); it was restored by re-running `refresh_fmv_accuracy_weekly(<top shot>, '2026-11-30')` with a higher timeout (77 rows). The gate therefore ran **11-09 ✓ · 11-16 ✓ · 11-23 ✓ · 11-30 ✗** — three consecutive, then a MEDIUM miss, **not a pass**. Driver: MEDIUM fell across the board — last-sale ≤ 7 d **74.7 → 65.4** (n 8,765, the bulk, now under 70), 8–30 d **67.0 → 55.6** (n 2,502, #234's flagged cell); HIGH held. Per #234 the lever is MEDIUM's price (last-sale age) — pricing-route logic, handed to Trevor / the fmv-recalc owner. Two follow-ups: job 828 will time out again ~12-14 until its statement budget is raised (a one-line `cron.schedule` edit, attempted here but blocked by the session write classifier, so handed off); and **this note reverses the "3 of 4 / week 4 reads today" framing in the lines below — read it over them.**

> **Overnight reality — GREEN and idle by design, every night, through one deep IO spell.** The 2026-12-07 ~1:25 AM PT pass (Cowork cloud clone with the repo attached; push GREEN from the clone; no laptop folders connected, so the lock / mount-FREEZE / stranded-output sweep were skipped; no `FREEZE`) **shipped nothing** and logged a quiet night with one weather event: a **deep IO spell 1:01 → ~1:09 AM PT** in which 34 of 34 active sessions sat in IO wait, driven by the hourly `wallet_moments_cache` autovacuum (7.8 GB, 0.02 scale factors by design) overlapping `refresh_panini_sales_analytics` (job 984, 411 s vs 27–84 s) and `refresh_mv_pack_ev_latest` (job 73). Statement-timeout kills 11 PM–1:15 AM were **6 (5 inside the spell) vs 0/0/0 on the three prior nights — pacing rule 5 tripped, no code push.** `rpc_ops_snapshot()` timed out twice during the spell and returned on the third call (the ops instrument shares the DB it measures). Security scans clean on all four arms; RLS-off 0; beacon 0/24 h. **Trust: 1 breach, `topshot_container_missing_recipe_count` = 2 — known / by design** (Origins Box 8967 + Origins Case 8968, whose inner packs Dapper has not released, so there is no recipe to build; no EV shown for them). The seven nightly autonomous passes shipped nothing and auto-reverted nothing.

> **Traction reality — demand ticked UP after a three-week slide, but it is still small and Dame-Time-dependent.** The 12-06 onboarding/concierge/activity audit (11-22 → 12-05 PT, `scripts/demand-read.sql`, Project doc `claude/onboarding-concierge-activity-audit-2026-12-06.md`) reads engaged browsers **45 → 78** across the two PT weeks (78 is the 11-29→12-05 week minus a Meta agent on 12-04 evening), external signed-in members **11 → 12**, signups **2 → 3**, concierge human messages **0 (0 sessions) → 4 (3 sessions)**. The weekly health check (12-07) adds 7-day traction up across the board: concierge 5 (was 0), outbound clicks 63 (was 31), email subscribers 67 total (was 50), portfolio snapshots 421. The two-week funnel is honest and thin: **52 home views → 36 wallet look-ups → 9 sign-in clicks → 5 accounts → 3 saved a wallet → 2 active on a second day**, and 16 of the 26 accounts created since 11-08 came in the three Dame Time days (the 26 days since produced 10). ⚠ The user gate is **100 WAU**; outreach is still off by directive (10-14). The honest read: the activation layer and the restyle shipped this week are converting a little more than the dead weeks before, but the only event that has ever moved daily users is a challenge, whose date remains Trevor's call.

> **Accuracy gate — week 3 MET, 3 of 4; week 4 reads today.** On the Top Shot realised-sales gate (`fmv_accuracy_weekly`, within ±25 %, HIGH and MEDIUM each ≥ 70 % for four consecutive weekly reads + a drop day), the weeks now read **11-09 80.1 / 74.1 ✓ · 11-16 83.3 / 73.1 ✓ · 11-23 82.2 / 73.3 ✓** — **3 of 4 consecutive weeks met** (first-hand roll-up `sum(within_25_pct·n)/sum(n)`). Week 4 is the 11-30 PT week, whose row the Mon 12-07 3:37 AM PT job writes — **not present at this ~2:50 AM scan**, so it and the drop-day leg are the gate's remaining gates. The gate is still scored on the **current** label definition: #234's one-segment relabel (MEDIUM ≤ 7 d · 3+/90d → HIGH) is computed but **deferred until after the gate**, because applying it mid-streak re-scores 11-16 MEDIUM from 73.1 → 62.6 and would restart the clock (the pooled-across-a-change trap). ⚠ Watch the MEDIUM 8–30 d segment (read 62.9 % on 11-16): MEDIUM overall held at 73.3 in week 3, but if it slips the lever is its price (last-sale age), not its label. The older HIGH/MEDIUM-share weekly-mean legs (`rpc_trust_health_history`, 11-07 block, **now 30 days old**; no FMV route change re-measured them this week) still read Top Shot 45.6 %, All Day 26.8 %.

> **Cost / storage — ~65.1 GB, over the 64 GB flag line, up ~4.7 GB on the Panini walk + sawtooth.** Live read: DB **65,056 MB (~65.1 GB)** at the 12-07 1:25 AM pass (up from 60,330 MB last week; the health check read 64,884 MB at 12:47 AM — a ~2.3 GB sawtooth within the hour). The operating band has stepped up again, now **crossing the 64 GB flag line Trevor set.** It is **not a leak**: `panini_card_serials` is flat at 15 GB and `wallet_moments_cache` flat at 7.7 GB, so the period's growth is distributed across high-churn tables (`net._http_response` sawtooth), index/dead-tuple bloat, and the measurement sawtooth. Durable growth is still mostly Panini: editions **58,928 → 62,275 (+~3,347 week-over-week)**. Candy editions have **fully recovered to 21,552** (past the 21,535 target) after the job-851 census rebuild. Compute stays **LARGE** (resized 09-20). ✅ The stale ~4.2 GB June DB-size baseline housekeeping item was **CLOSED 11-30** — there is no doc behind it (roadmap-status).

> **Platform context.** Top Shot's public REST API stays dead; the Atlas backend is the feed and answers a Cloudflare 403/404 on some lanes by design (self-healing; the chronic Atlas/Flow lanes account for the info-level pipeline alerts). **Flowty stays RETIRED (10-30).** The Dapper Studio GraphQL 530 (#218) stays CLOSED as an accepted upstream outage. **Candy/Solana is LIVE** — but Helius DAS began refusing every holdings read with **`HTTP 429: max usage reached` on 2026-12-04** (#267): the Candy census, editions-ingest and wallet-refresh lanes all failed against it. It was **contained 12-06** by building a keyless Solana **chain fallback** (`lib/chains/solana/core-chain.ts` + `das.ts`) so census, registry sets, wallet refresh and single-card reads all read on-chain when the provider 429s — no Candy lane now depends on the allowance — and `prune_stale_wmc` was guarded (`20261206170423`) so no Candy holding is deleted without a clean census walk. The item stays open only for Trevor's Helius dashboard read. **UFC Strike is on Aptos since 2026-11-15; the Flow side is closed** (0 Flow sales; honestly labelled). NFL All Day secondary-market only. **Panini = WC Prizm + basketball plane** (`PANINI_PUBLIC = true`); the collector-walk runs on Trevor's laptop (8-hourly FULL regime). **MFL + BALLERZ stay LIVE (11-28)**, item-grain, in `flow_items` / `flow_item_sales`; the post-launch tail continued this week (an MFL ladder cache shipped 12-06; a new Ballerz item URL shape was proxy-gated signed-out for 13 min on 12-06 — a new caller lesson, architecture-notes). **Giveaway instant delivery is LIVE and proven** (vault `0x38300125d58f76d1`). **Dune work (#190/#261/#263/#264) remains blocked on the Dune credit reset (Dec 13 4 PM PT)**; three scheduled tasks are armed for 12-14.

> This is a snapshot. `CLAUDE.md` + `docs/reference/known-issues.md` are the source of truth for project memory; `docs/overnight/` for what shipped; `docs/strategy/roadmap-2026-10-17.md` for the plan. This doc reorganizes them for triage. **Severity and effort tags throughout are suggestions, not gospel.**

> **Report location stays clean.** All reports (this one included) live in `docs/health/`; the repo root holds none (verified this run).

---

## 1. At a glance

| Bucket | Count | Notes |
|---|---|---|
| Known-issue slots tracked | **#0–#267** | Register STATUS INDEX: **265 numbered items — 7 open · 2 partial · 256 closed**. 4 new slots (#264–#267) since last week. See §9. |
| Known issues — resolved/closed since last week | **+1 net** | Closed count rose 255 → 256 (#265, the Vercel ipfs-media log line, accepted as noise). Separately, the stale DB-size baseline housekeeping item was closed 11-30 (not a numbered slot). See §6 / §9. |
| Known issues — open / partial | **9** | **7 open** (#190, #234, #261, #262, #263, #266, #267) + **2 partial** (#66, #264). Up from 6 last week — the first increase in a month. — §3 / §9 |
| Known issues — 🚨 live trust breach | **1 (known/by design)** | On the 12-07 pass: `topshot_container_missing_recipe_count` **= 2** (bar 1) — Origins Box 8967 + Case 8968, inner packs unreleased, no recipe to build, no EV shown; clears when Dapper ships them. `offer_edition_gap` 0; security vector all `[]`; RLS-off 0; `v_fmv_sanity_flags` 0. — §2.4 |
| Known issues — needs Trevor, operator | **few** | **#267** Helius dashboard read (allowance / usage / reset); **#266** a/b/c decision on ISR entity-page degraded panels; **#190** Cloudflare worker secret + go/no-go on staged imports; **#190/#261/#263/#264** Dune credits (reset ~12-13); secret-rotation TIERS + S1/S3/S6 console tokens + **C2** postal address + **#22** residue; **#58** OpenSea key (optional); **#66** external links (gated on the gate pass); the 2026-27 leaderboard scoring question. — §2.6 |
| Known issues — removed from the tree by decision | 3 | #1 Cart, #3 Trade Hub, #3b Gifting — DELETED (read-only pivot). Verified still absent this run. |
| Go-live plan | **M1–M11 + B1–B5** | `docs/strategy/go-live-2026-09.md`. Top Shot = realised-sales accuracy (HIGH+MED each ≥ 70 % ×4 weeks + a drop-day); **3 of 4 weeks met**; week 4 reads today. Demand is the binding bar. — §2.1 |
| Commits since last report | **689** | `git log --since 2026-11-30` on the connected mount. Authors: Claude (interactive) 606, Trevor 38, rpc-daytime-monitor 21, Claude (surface QA) 8, Claude (Cowork) 6, Cowork (Claude) 4, RPC nightly 3, Opus 4.8 2, rpc-migration-autorecover 1. Mount HEAD `f98ec3499` 2026-12-07 ~1:14 AM PT; mount is level with origin. |
| Accuracy — the HIGH/MEDIUM-share legs | **Per-collection weekly-mean legs (11-07 read, 30 d old)** | Top Shot **45.6 %**, All Day **26.8 %**, Pinnacle 32.7, Candy 48.1, Panini 45.7, Golazos 0.2, UFC 0.0 (sentinel). Not re-measured this week (no FMV route change). — §2.1/§2.3 |
| Accuracy — the realised-sales number (the gate) | **`fmv_accuracy_weekly`, within ±25 %** | **wk 11-09 HIGH 80.1 / MED 74.1 ✓; 11-16 83.3 / 73.1 ✓; 11-23 HIGH 82.2 (n 5,996) / MED 73.3 (n 10,269) ✓.** 3 of 4 consecutive weeks met; week 4 (11-30 week) row not yet written at scan, due today 3:37 AM PT. — §2.3 |
| Demand (the critical-path number) | **up after three down weeks; still small** | 12-06 audit: engaged browsers **45 → 78**, signed-in **11 → 12**, signups **2 → 3**, concierge **0 → 4 (3 sessions)**. 7-day: outbound clicks 63 (↑31), subscribers 67 (↑50). Funnel: 5 accounts / 2 day-two over two weeks. Gate **100+ WAU**; **no outreach** (10-14). — §2.1 |
| Open overnight operational items | **standing queue** | #267 Helius dashboard read (Trevor); #266 ISR-panel decision (Trevor); #190 Dune→DB lane (worker secret + staged-import go/no-go); #190/#261/#263/#264 Dune credits (~12-13); #58 OpenSea (optional); secret-rotation tiers + S1/S3/S6 + C2; `pack-index-mints` re-check (due today). — §2.6 |
| Net-new structural workstream | **2 live item-grain collections** + utility + giveaways + physical-cards proto | **MFL + BALLERZ LIVE (11-28), item-grain** (`flow_items`/`flow_item_sales`); post-launch tail continued (MFL ladder cache; Ballerz URL-shape proxy lesson). Plus Candy/Solana LIVE (now chain-fallback-backed), Panini (heavy walk, 62,275 editions), the collector-utility layer, live giveaways, Fast Break, the off-by-default physical-cards prototype. — §2.8 |
| Prioritized next actions | **canonical** | `roadmap-2026-10-17.md` (accuracy-is-the-gate) + `go-live-2026-09.md` + the 11-22 gate redefinition. Gate: **100+ WAU**, no outreach, no infra spend pre-revenue. See §4. |
| In-code TODO markers | **0 actionable** | Measured this run (`git grep` over tracked non-docs source, **8,380** files): **6** match lines, all narrative/false-positive (incl. the `$X,XXX.XX` literal). — §5 |
| Test / DB-invariant pins | **336 `supabase/tests/*.sql` files** | +13 vs last week's 323 (measured this run, `ls`). |
| CI jobs (ci.yml) | **21** | Measured this run under `jobs:` — unchanged from last week. See §8. |
| Public `/insights` surfaces | **46** | Measured this run: 46 `app/insights/*/` surface dirs (flat vs last week's 46; 48 `page.tsx` incl. the index, +1). |
| Active revenue-blocking items | 0 | By decision — monetization tabled until 100+ WAU. |

**Health read:** A healthier week than the shipping volume alone suggests. The gate advanced to 3 of 4 weeks — the clearest green light the product has — with HIGH and MEDIUM both comfortably over 70 % in week 3, read first-hand from the DB; week 4's row simply hadn't been written at scan time. Traction, which had fallen three weeks running, turned modestly up: engaged browsers to 78, concierge's first real human use in weeks, outbound clicks and subscribers both up week-over-week. The counterweights are (1) the funnel is still thin and Dame-Time-dependent — 5 new accounts and 2 second-day-active users over two weeks, 16 of 26 recent accounts from one challenge; (2) the register grew for the first time in a month (open+partial 6 → 9), though the three new live items are a contained provider-quota wall (#267, already routed around on-chain), a product decision (#266), and a one-Moment data residue (#264), not regressions; (3) DB crossed 64 GB (not a leak); and (4) a one-night IO spell that tripped a pacing rule. Live user-facing trust is clean apart from one known, by-design container-recipe breach that shows no EV. The single most important line in the next report is whether week 4 holds HIGH+MED ≥ 70 % (completing the four-week gate) and whether the traction uptick survives another week.

### Themes

| Theme | Items |
|---|---|
| **Launch / activation (the whole critical path)** | Public + self-serve. **Demand turned up** after three down weeks (engaged → 78; signed-in 11 → 12; concierge 0 → 4) but is still small and Dame-Time-heavy (5 accounts / 2 day-two per two weeks). Gate **100+ WAU**, **outreach off** (10-14); next lever is a challenge (date Trevor's). (§2.1) |
| **Accuracy gate — 3 of 4 weeks met** | Realised-sales gate: wk 11-09 ✓, 11-16 ✓, **11-23 HIGH 82.2 / MED 73.3 ✓ (NEW, read first-hand)**. Week 4 (11-30 week) reads today; drop-day leg still owed. #234 relabel computed, **deferred** until after the gate. (§2.3) |
| **Helius 429 quota wall + chain fallback (#267, NEW)** | Helius DAS refused Candy holdings reads (`429 max usage`) since 12-04; three failure-rate alerts. **Contained 12-06:** keyless Solana chain fallback for census, editions-ingest, wallet-refresh, single-card reads; prune guarded. Open only for Trevor's Helius dashboard read. (§2.3/§2.4) |
| **Top Shot wrong-base parallels + phantom editions (#264, NEW partial)** | June–July 2026 backfill wrote the wrong base edition on some Top Shot parallels; the catalogue made phantom `::N` editions. 67 queue rows / 21 cache / 24 sales / 28 moments repaired on chain 11-30; phantom prices cleared. One Moment (`39192471`) left, needs the Moment's mint event (Dune reset). (§2.3) |
| **ISR entity-page degraded panels (#266, NEW open — decision)** | An ISR-cached `/[collection]/player|set` (and whole-page hub) can serve a degraded panel for its whole revalidate window when a read times out in a busy minute. Option (b) (throw on regeneration) was measured and **retracted 12-02** (bare Next 500 on first renders); option (a) stands. Trevor's a/b/c call. (§2.2/§2.3) |
| **Register grew — first increase in a month** | +4 slots (#264–#267), +1 closed (#265 Vercel ipfs-media noise). Open+partial 6 → 9. #265 was a benign gateway-race log line, accepted after two refuted fixes. (§6/§9) |
| **MFL + BALLERZ post-launch tail** | MFL ladder cache shipped 12-06 (~97 % fewer ladder calls). ⚠ A new Ballerz item URL shape (`/ballerz/item/baller/t<template>`) was proxy-gated signed-out for 13 min 12-06 — component/metadata tests can't see the proxy; widen the proxy test + check signed-out by status when a route's params widen. (§2.8) |
| **Pre-2023 / acquisition-date lanes (#190, #261, #263)** | Unchanged from last week: ~98k Top Shot acquisition rows imported; transfer-hop + N/S/X + held-moment dates + sold-pack reveals all blocked on the Dune reset (Dec 13). Three scheduled tasks armed for 12-14. (§2.3) |
| **NFL All Day placeholder plays (#262)** | Carried: standing/seasonal (new seasons mint new placeholders no insert-only writer refreshes); 297 + 530 editions repaired 11-25/26. (§2.3) |
| **SEO external-links hold (#66, PARTIAL)** | Carried: outreach waits on the 4-week realised-sales gate pass + drop-day leg, not on #234's relabel. Code items done. (§2.3) |
| **Live trust — user-facing CLEAR apart from one known breach** | `topshot_container_missing_recipe_count` 2 (known/by design, no EV shown); `topshot_impossible_parallel_serials` 0; `v_fmv_sanity_flags` 0; `offer_edition_gap` 0; all `*_fmv_stale` ≤ 1 h / ok; no UNKNOWN. (§2.4) |
| Security | scans clean all four arms + RLS-off 0; rotation tiers + S1/S3/S6 + C2 remain operator items; #60 (can't revoke anon from net/cron schemas) carried, needs Supabase support. (§2.4) |
| Product simplification — READ-ONLY pivot | Cart / Trade Hub / Gifting **DELETED** — verified still absent. (The Trade Room is no-custody, signed, user-to-user.) (§2.9) |
| Tech debt / refactor | Monoliths re-measured (grew): DashboardClient **3,452** / SniperClient **2,398** / CollectionTabClient **2,192** / CollectionAnalyticsClient **2,116** / MarketClient **1,429** (§3) |
| DB-size | ~65.1 GB, over the 64 GB flag line; not a leak (`panini_card_serials` flat 15 GB, wmc flat 7.7 GB); watch the Panini walk + `net._http_response` sawtooth. The stale baseline doc was closed 11-30. (§2.6) |
| FMV HIGH+MED watch | Top Shot 7,290 → 7,019 (−216 in one day, largest recent move), All Day 1,836 → 1,653, Pinnacle 752 → 707 (continuing dip). Backtest did not move with the one-day drop — likely a weekend thinning of recent sales, **not measured.** Candy 108 → 133 (up). (§2.3) |
| Deferred hardening (intentional) | Public INSERT-policy size-caps done; `owner_key`→`user_id`; `buildTopshotPoolPayload` fabricated-divisor (latent, no live caller); `INGEST_SECRET_TOKEN` rotation owed. |
| Pack EV | Top Shot 2,035 packs / 174 stale-3d (down from 397); All Day 3,154 / 302 stale-3d (down from 1,887); board fresh, 0 % depleted. Dapper 530 still degrades TS/AD/Golazos walkers upstream. (§2.7) |

---

## 2. Critical path — start here

Go-live is **operationally done** (public + self-serve). The forward plan is **`docs/strategy/roadmap-2026-10-17.md`** (canonical; accuracy is the GATE) plus **`docs/strategy/go-live-2026-09.md`**, amended by the **11-22 strategy read**: the Top Shot gate is realised-sales accuracy (HIGH and MEDIUM each ≥ 70 % within ±25 % for four consecutive weekly reads, plus a drop-day ≥ 70 %, plus M3–M11), and All Day's M2 no longer gates Top Shot. The binding user bar is **100+ WAU**, and **outreach is off** (Trevor, 10-14).

### 2.1 Launch + activation — demand turned up after three down weeks; still small — `Severity: High · Effort: Medium (built + measured, no outreach by directive)`

Read-only tabs are anonymous for the published Flow collections (including MFL + BALLERZ); cost-basis/P&L, saved wallets, watchlist, `/dashboard/*`, the Trade Room, and every mutation stay behind sign-in.

- **The 12-06 onboarding/concierge/activity audit (11-22 → 12-05 PT, `scripts/demand-read.sql`; Project doc `claude/onboarding-concierge-activity-audit-2026-12-06.md`):** engaged browsers **45 (11-22→11-28) → 78 (11-29→12-05, minus a Meta agent on 12-04 evening)**, external signed-in members **11 → 12**, signups **2 → 3**, concierge human messages **0 (0 sessions) → 4 (3 sessions)**. Visits direct/Google/ChatGPT/X/email: 264/18/20/2/4 then 591/26/17/7/4. The two-week funnel (non-bot): **52 home views → 36 wallet look-ups → 9 sign-in clicks → 5 accounts → 3 saved a wallet → 2 active on a second day.** 16 of the 26 accounts created since 11-08 came in the three Dame Time days; the 26 days since produced 10.
- **The weekly health check (12-07) 7-day traction, all up week-over-week:** concierge **5** (was 0), outbound clicks **63** (was 31), email subscribers **67** total (was 50), portfolio snapshots 421.
- **Shipped the same morning (ledger 12-06):** the sign-in return path (sign-ins that start off the dashboard land where they started), the sign-in code, concierge + value-page fixes, crawler tagging, new onboarding events; a "New on RPC" strip on /dashboard. Not built, Trevor's call: a "follow this rookie class" email (the rookie board is Google's largest landing — 19 in 14 days, 0 taps on its current next step).
- **Accuracy (the gate):** on `fmv_accuracy_weekly` (within ±25 %), wk 11-09 80.1/74.1 ✓, 11-16 83.3/73.1 ✓, **11-23 82.2/73.3 ✓** — three of four consecutive weeks met. Week 4 (11-30 week) reads today. ⚠ The old share-series legs (11-07, 30 d old) still read Top Shot 45.6 / All Day 26.8 — read the series, not the leg.

The critical-path read is cautiously better: the gate advanced and demand stopped falling, but the self-serve funnel is still thin and most new accounts trace to one past challenge. The single most important line in the next report is whether week 4 completes the four-week gate and whether the traction uptick survives. Hold outreach until the 100-WAU gate opens.

### 2.2 Public intelligence surfaces — 46 public — `Severity: n/a (shipped) · context`

All 46 built surface dirs in `app/insights/` are public (measured this run: 46 surface dirs, flat; 48 `page.tsx` including the `/insights` index, +1). The per-collection squeeze split persists so a crawler/unfurler sees the right collection. ⚠ **New standing design risk, #266:** an ISR-cached **entity** page (`/[collection]/player|set`, and the whole-page hub) can bake a degraded panel — or a whole "unavailable" page — into its `revalidate` window if a read times out in a busy minute; #33's board-cache ladder covers BOARDS, not per-entity pages. The "throw on regeneration" remedy was measured and retracted (bare Next 500 on first renders). Carried honesty risks `#50` (pack-reality ranker) and the `#33`-class remain standing design considerations.

### 2.3 Data-intelligence — the gate, the Helius wall, the parallel repair, the acquisition-date lanes — `Severity: Medium (correctness) · Effort: mixed`

**FMV HIGH/MEDIUM counts (12-07 overnight pass):** Panini 25,932 (HIGH 2,066 + MED 23,866), NBA Top Shot 7,019 (HIGH 1,952 + MED 5,067 — ⚠ down 7,235 → 7,019, −216, the largest one-day move in the overnight file's recent history), NFL All Day 1,653 (HIGH 116 + MED 1,537 — down 1,744 → 1,653), Pinnacle 707 (HIGH 173 + MED 534 — continuing the dip, 752 → 723 → 707), Candy 133 (MEDIUM 133, no HIGH — up from 108 last week), Golazos 1, UFC 0 (closed-market honest label). *(MFL/BALLERZ are item-grain, priced through the `flow_items` lane, not the edition FMV columns.)* ⚠ The one-day Top Shot/All Day drop did **not** move the R125 backtest accuracy with it (within ±25 % 67.2 %, HIGH 76.6 %), so the plain reading is a weekend thinning of recent sales (fewer editions with enough sales for MEDIUM) — **not measured**; if tomorrow's read falls again, split the drop by the confidence each edition left and by `sales_count_30d` before naming a cause (overnight watch item 12).

**Shipped / landed since last week:**

- **The accuracy gate reached week 3 (first-hand read).** `fmv_accuracy_weekly` week 3 (the 11-23 PT week, written Mon 11-30) landed Top Shot **HIGH 82.2 % (n 5,996) / MEDIUM 73.3 % (n 10,269)** — both ≥ 70 %, so week 3 is MET and the gate stands at 3 of 4 consecutive weeks. The latest week in the table is 11-23 for both Top Shot and All Day; week 4 (the 11-30 PT week) was not yet written at ~2:50 AM PT.
- **#267 — Helius DAS 429 quota wall, CONTAINED (NEW, 12-06).** Since 12-04 ~11:57 AM PT Helius DAS refused every Candy holdings read with `HTTP 429: max usage reached`, failing `candy-collections-census` (49/74 in 7 d), `candy-editions-ingest` (4/6) and `candy-wallet-refresh` (89/96). Across 12-06 a keyless Solana **chain fallback** was built — `lib/chains/solana/core-chain.ts` + the `das.ts` fallback answer `getAssetsByGroup(Cursor)`, `getAssetsByOwner` and `getAsset` from `api.mainnet-beta.solana.com` whenever the provider 429s (census 387,507 assets in 2.7 s, counts matched; registry-set run 5:10 PM PT ok, 57,700 assets; 42/42 sampled cards matched production's edition key + serial) — so **no Candy lane now depends on the allowance.** `prune_stale_wmc` was guarded (`20261206170423`) to delete a Candy row only on a clean census walk (0 of 1,373,862 prunable at the read), averting a Sun 12-20 deletion of every Candy holding. The alerts stay HIGH on purpose; the item is open only for Trevor's Helius dashboard read.
- **#264 — Top Shot wrong-base parallels + phantom `::N` editions REPAIRED-IN-PART (NEW partial, 11-30).** A June–July 2026 backfill wrote the wrong `base_external_id` on some Top Shot parallel rows, and the catalogue created phantom parallels on them; the split then moved cache rows and sales onto the phantoms (no bad row written since August — the writer is gone). Repaired 11-30, every Moment proven on chain: 67 queue rows / 21 cache rows / 24 sales / 28 moments rows re-keyed; 9 emptied phantoms that still published a STALE price written to NO_DATA. A 600-row scale check (held parallels resolved 2026-06..08) read 600/600 correct — the 67 were the residue, not the tip. **Left:** one Moment (`39192471`, likely burned, unreadable) sits on phantom `26:690::3`; proving its true edition needs the Moment's mint event (Dune, credits back 12-14; scheduled task "#264 last Moment + phantom-price hold check (12-15)"). Detail: Project doc `claude/topshot-held-parallels-gap-2026-11-30.md`.

**New / open (carried from last week, Dune-blocked):**

- **`#234` — relabel from measured accuracy (OPEN, computed, DEFERRED).** One segment earns a different label (MEDIUM · last sale ≤ 7 d · 3+/90d → HIGH); **not applied now** because moving it re-scores 11-16 MEDIUM 73.1 → 62.6, retroactively failing gate week 2 and restarting the clock for a label-definition change. Decision: score the gate on the current definition through the 11-30 week (reads today), then apply the relabel (one segment, label only). Labels stay INTERNAL (Concierge rule 3).
- **`#190` — pre-2023 custodial pack opens (OPEN, reopened 11-14).** Unchanged: ~98k Top Shot acquisition rows imported this cycle (39,274 marketplace + 59,283 provenance); remaining of 306,004 held ≈ 27,934 no-row + 3,280 unpriced — the 24,832 plain transfers (hop data computed, not loaded; one hop-v3 run cost 1,647 credits and paused the budget) and the N/S/X residue. **Blocked on the Dune credit reset (Dec 13 4 PM PT);** the hop lane resumes via scheduled task `trig_01UUaB7qr9Kz4zfDLUxVtwEP`. Still needs the `CLOUDFLARE_API_TOKEN` repo secret (Trevor) and the query id allowed in the dune-proxy var.
- **`#261` — acquisition DATE unprovable from our own tables (OPEN, NARROWED 11-23).** Unchanged: pack pulls dated from own tables (13,001 → 25); held moments with NO acquisition row (Pinnacle ~7.6k, All Day ~9.4k, UFC 609, Golazos 157) and Top Shot kind-S re-deposits need chain history (Dune reset). A 11-24 check found no own-table win left for *saved* wallets.
- **`#263` — Sold-tab pack-reveal history (OPEN, blocked on Dune).** Unchanged: 18,564 Top Shot + 3,375 All Day sold packs opened before block 130290659 have no pull rows; read-side fixes shipped 11-27. **Exit:** `PackNFT.Revealed` via Dune; scheduled task `trig_01815CPvwQcCAskR67UZdSVd` runs it 12-14 10:23 AM PT.
- **`#262` — NFL All Day placeholder plays (OPEN, standing/seasonal).** Unchanged: 297 + 530 editions repaired 11-25/26; new seasons mint new placeholders no insert-only writer refreshes; ~20 2025 plays All Day lists with one team twice stay NULL (honest).
- **`#266` — ISR entity-page degraded panel (OPEN, NEW 11-30, decision).** Measured: `get_player_top_sales`/`get_set_activity` timeouts in busy cron minutes cache a degraded panel for up to the 10-min revalidate window; 12-02 a PostgREST blip cached whole-page "HUB UNAVAILABLE" on ~6 slugs for 10 min. The throw-on-regeneration remedy was **retracted 12-02** (R19: a throw during ISR generation serves Next's bare 500, worse for first renders). Option (a) (leave it) stands; reopen with a measurement that cached-good-copy regenerations dominate. Trevor's a/b/c call.
- **`#66` — SEO (PARTIAL, needs Trevor):** unchanged — outreach waits on the 4-week realised-sales gate pass + drop-day leg (not #234's relabel). Code items done.
- ⚠ **FMV HIGH+MED watch (not a filed item).** The Pinnacle dip continues (752 → 707) and Top Shot/All Day fell in one day (see above). Re-derive per-tier before acting.

### 2.4 Security, confidentiality + test infrastructure — `Severity: Medium (clean scans; 1 known breach) · Effort: mostly landed`

- **Security scans clean** (invariants, anon-write holes, rls-off-base-tables, secdef-anon all `[]`, plus the search-path / txn-control / cursor / suppression drift arms all `[]`, per `rpc_ops_snapshot.security`, the 12-07 pass). 0 public base tables with RLS off; 0 anon write-grants.
- **Live trust — one known/by-design breach, user-facing clear.** `topshot_container_missing_recipe_count` **= 2** (bar 1) — Origins Box 8967 + Origins Case 8968, whose inner distributions Dapper has not released, so there is no recipe to build and no EV is shown for them; it clears when Dapper ships the inner packs. `topshot_impossible_parallel_serials` 0; `v_fmv_sanity_flags` **0**; `offer_edition_gap_max_usd` **0** (the 12-06 $80 June-offer breach closed); `trust_precompute_max_age` 5.36 h; all `*_fmv_stale` ≤ 1 h / ok; `sentinel_ts_uuid_editions_48h` 0; **no UNKNOWN rows**.
- **The CISO security-audit remediation (#229) remains CLOSED (accepted residual).** Still owed on the operator queue: the secret-rotation TIERS (`docs/operations/secret-rotation-plan-2026-11.md`), S1/S3/S6 console tokens, C2 postal address, and the #22 Dapper session residue. Re-audit cadence quarterly, next 2027-02-04.
- **`#60` (carried):** Postgres cannot revoke `anon`/`authenticated` from the `net`/`cron` schemas; real fix needs Supabase support.
- **DB-invariant SQL layer: 336 `supabase/tests/*.sql` files** (+13, measured this run). CI is **21 jobs** in `ci.yml` (unchanged). **Never lower thresholds to green a build.**

### 2.5 Automation / asset hygiene — `Severity: Low–Medium · Effort: ongoing`

⚠ **`#34` — Sentry dark; no-spend DECIDED** — the `window.onerror`/rejection beacon → `usage_events.client_error` is the detector (Sentry dark since 08-18); **0 beacon events / 24 h** on the 12-07 pass. ⭐ The `#114` dashboards stay ported to claude.ai artifacts. The true-mobile QA instrument (`scripts/qa/mobile-sweep.mjs`, real Chromium at 390/320 px) remains the only real mobile instrument. **`#265` (NEW, closed 11-30)** — the Vercel Error group `ipfs-media: another gateway answered first` (~1.4/day, benign; the client always gets its image) was accepted as noise after two plausible-mechanism fixes were refuted the same day and 30+ reproduction combinations outside Vercel produced zero events; do not ship a third change without a reproduction inside a Vercel function.

### 2.6 Overnight operational queue — `Severity: Low–High (mixed) · Effort: mixed`

Health scans GREEN on the 12-07 pass (through one IO spell). Open items for Trevor / operator / Claude Code:

| Item | Issue | Severity | Notes |
|---|---|---|---|
| **#267 — Helius dashboard read** | Helius DAS 429 quota wall on the Candy ingest cluster; routed around on-chain, so data is safe. | Med (needs Trevor) | Read the Helius dashboard (allowance, usage, reset day); decide whether to raise the plan. Do NOT add retries or raise budgets. Routed 3 nights. |
| **#266 — ISR entity-page panels** | A degraded/unavailable entity page can cache for its 10-min revalidate window. Throw remedy retracted. | Med (decision, Trevor) | a/b/c call; option (a) stands pending a measurement that cached-good regenerations dominate. |
| **#190 — Dune→DB lane** | Pre-2023 custodial pack opens; ~98k rows imported, transfer-hop + N/S/X residue blocked. | Med (needs Trevor) | Set `CLOUDFLARE_API_TOKEN` repo secret / allow the query id; go/no-go on staged imports; Dune credits reset ~12-13. |
| **#190/#261/#263/#264 — Dune-blocked data** | Transfer hops, held-moment dates, sold-pack reveals, the #264 last Moment. | Med (needs data) | Blocked on Dune credits until ~Dec 13 4 PM PT; scheduled tasks armed 12-14/12-15. |
| **`pack-index-mints` re-check** | pg_cron job 630 paused since 12-04; due on/after 12-07. | Low (attended) | Read one row, re-pause or retire. Due today. |
| **Secret-rotation tiers + S1/S3/S6 + C2** | CISO rotation TIERS + cron-job.org / GHA / Vercel console tokens + CAN-SPAM postal address. | Med (operator) | Do before marketing. |
| **#58 OpenSea key** | Candy fed on-chain (now with the chain fallback), so the ME key is optional. | Low (optional) | Create only if Candy needs a freeze-vs-move discriminator. |
| **DB over 64 GB** | ~65.1 GB, over the flag line; not a leak. | Low (watch) | Optional: cap the Panini walk or vacuum `net._http_response`. Baseline doc closed 11-30. |

### 2.7 Pack EV / pack-viz — `Severity: Low–Medium · Effort: upstream-blocked`

Pack-EV surfaces label rows for packs nobody can buy and disclose AllDay/Golazos EV as an original-supply model; Candy leads with Typical-Pull median; MFL pack returns show past openings valued from comparable Player sales. Freshness improved this week: Top Shot **2,035 packs, 174 stale-3d** (down from 397), All Day **3,154 packs, 302 stale-3d** (down from 1,887); board newest today, `pack_ev_board_max_stale_days` 0.006, 0 % depleted. The Dapper Studio 530 outage (#218, closed as upstream) still degrades the TS/AD/Golazos pack-sales walkers and AD/Golazos pack EV, but pack asks and chain pack sales move via Atlas and the Sniper marks a ≥ 2 h stale book as frozen.

### 2.8 Chain foundation — MFL + BALLERZ live (post-launch tail), Candy live + chain-fallback, Panini walked heavily, physical-cards proto, live giveaways — `Severity: Low (shipped) · Effort: landed`

- **MFL + BALLERZ — LIVE (11-28), item-grain; post-launch tail continued.** Rows in `flow_items` / `flow_item_sales`; registered in `lib/collections.ts` (18 references, verified). This week: an **MFL ladder cache** shipped 12-06 (`cfc0f52`, ~97 % fewer ladder calls, deploy READY). ⚠ **Architecture lesson (12-06):** a new Ballerz item URL shape (`/ballerz/item/baller/t<template>`) was gated signed-out by `proxy.ts` for 13 min because the public-path rule matched digits only, and component/metadata tests cannot see the proxy — when a route's params widen, add the new shape to the proxy test in the same commit and request it signed-out by status code the moment the deploy is READY.
- **Candy / Solana — LIVE, now chain-fallback-backed (#267).** Every Candy ingest lane now reads on-chain (keyless) when Helius DAS 429s; census, registry sets, wallet refresh and single-card reads all covered. Candy editions **fully recovered to 21,552** (past the 21,535 target) after the job-851 census rebuild. Live FMV MEDIUM 133 (no HIGH).
- **Panini — the WC Prizm + basketball plane** (`PANINI_PUBLIC = true`, verified this run). Another heavy collector-walk week on the 8-hourly FULL regime: editions **58,928 → 62,275 (+~3,347)**, the main durable DB-size driver (`panini_card_serials` ~15 GB, flat this period).
- **Physical cards / Panini paper — prototype (off by default), carried.**
- **Collector-utility layer + Fast Break:** the no-custody Trade Room (signing live since 10-31), the trade-in finder, follow-a-player, player checklists, trophy challenges, and the Fast Break contest-tracking feature.
- **Giveaway instant delivery — LIVE and PROVEN (11-10).** Vault `0x38300125d58f76d1`, `RPC_GIVEAWAY_INSTANT_DELIVERY=1`.
- **Rewards economy — exists but PAUSED (dial-in).** 25 participants, 13,950 outstanding, 10 wallets verified, 0 activity this week — still thin; not warm enough to justify a Flow grant / Dapper pitch yet.

### 2.9 Read-only product pivot — carried, verified still in effect — `Severity: n/a (landed) · Effort: (done)`

Cart, Trade Hub, and Gifting remain **deleted from the tree** — verified this run by absence: `lib/cart`, `lib/trade-escrow`, `app/dashboard/trade-hub`, `app/dashboard/gift`, `lib/blazers-trivia.ts`, `docs/FREEZE.md` all absent. The product is read-only except for admin-signed giveaway delivery and the **no-custody user Trade Room** (`/trades`; signing live since 10-31, kill switch `RPC_TRADE_ROOM_EXECUTE`).

---

## 3. Known issues — by theme

Severity/effort are suggestions. "#" = the item number in `docs/reference/known-issues.md`. **§9 has the verified open/moved status.**

### Launch / activation (the whole critical path)

| # | Issue | Severity | Effort |
|---|---|---|---|
| — | **Traffic / WAU.** Demand turned up after three down weeks (engaged → 78; signed-in 11 → 12; concierge 0 → 4; outbound clicks 31 → 63) but is still small and Dame-Time-heavy. **No outreach** (10-14). | **High** | Medium (assets built, retention still unproven) |
| — | **Go-live bars.** Top Shot gate = realised-sales accuracy (HIGH+MED each ≥ 70 % ×4 weeks + a drop-day); **3 of 4 met**, week 4 reads today. All Day M2 no longer gates. Demand is the binding bar. | High | Mixed |

### Data completeness / accuracy / pricing

| # | Issue | Severity | Effort |
|---|---|---|---|
| 234 | FMV confidence labels are a 30-day sales COUNT, not measured accuracy; one segment's relabel computed; **deferred until after the gate** (applying it mid-streak re-scores week 2). | **Med–High (open)** | Measurement + relabel |
| 190 | Pre-2023 custodial pack opens — ~98k Top Shot acquisition rows imported; transfer-hop + N/S/X residue blocked on the Dune reset + a Cloudflare worker secret. | Med (open, blocked) | Operator secret + Dune→DB lane |
| 261 | Acquisition DATE for held moments; pack pulls dated from own tables (13,001 → 25); the rest needs chain history (Dune reset ~12-13). | Med (open, narrowed) | Dune lane |
| 263 | Binder Sold-tab cannot say what a buyer pulled from a pack opened before 2025-10-14 (18,564 TS + 3,375 AD sold packs); read-side fixes shipped; reveal history blocked on Dune. | Med (open, blocked) | Dune `PackNFT.Revealed` |
| 262 | NFL All Day placeholder plays — the chain is not the game record; 297 + 530 editions repaired; standing/seasonal (new seasons mint new placeholders). | Low–Med (open, seasonal) | Chrome read + repair migration per season |
| 264 | Top Shot parallels got the wrong base edition in a Jun–Jul backfill + phantom `::N` editions; 67 rows repaired on chain, phantom prices cleared; **one Moment left** (needs its mint event, Dune reset). | Low–Med (partial) | Dune mint-event read |
| 66 | Zero external links (gated on the gate pass); code items done; re-gated onto the 4-week gate + drop-day. | Med | Off-platform (not code) |

### Platform / provider / product-decision

| # | Issue | Severity | Effort |
|---|---|---|---|
| 267 | Helius DAS 429 "max usage" refuses Candy holdings reads since 12-04; contained 12-06 by a keyless on-chain fallback for every Candy lane + a prune guard. | Med (open, account) | Trevor's Helius dashboard read |
| 266 | An ISR-cached entity/hub page can serve a degraded panel for its 10-min revalidate window; throw-on-regeneration remedy retracted (bare 500). | Med (open, decision) | Trevor's a/b/c call |

### Security / operator

| # | Issue | Severity | Effort |
|---|---|---|---|
| 60 | Cannot revoke anon/authenticated from net/cron schemas; needs Supabase support. | Low–Med | External |
| 34 | Sentry dark (beacon is detector; 0 events on the 12-07 pass). | Med | Decided (no spend) |

### Tech debt / refactor

| # | Issue | Severity | Effort |
|---|---|---|---|
| 14 / 10 | Monolith page refactor — re-measured this run (grew): DashboardClient **3,452**, SniperClient **2,398**, CollectionTabClient **2,192**, CollectionAnalyticsClient **2,116**, MarketClient **1,429**. | Low–Medium | Large |

### Stalled / scaffolded + deferred hardening

- Cart / Trade Hub / Gifting — **DELETED, verified still absent** (the Trade Room is a separate no-custody signed feature).
- Deferred hardening (intentional): public anon INSERT size-caps DONE; `portfolio_snapshots` has no anon INSERT policy; `user_achievements`+`watchlist_items` still on `owner_key` (text); `buildTopshotPoolPayload` fabricated-divisor (latent, no live caller — exit when the pool lane revives, #65); `INGEST_SECRET_TOKEN` rotation owed.

### Architecture notes worth tracking

- **Two "collection vocabulary" and two "confidence vocabulary" footguns** persist by design. (The FMV-count keys use `panini_blockchain`, not `panini`.)
- **A new URL shape on an existing public route is proxy-gated until `proxy.ts` says otherwise (12-06)** — component/metadata tests can't see the proxy; widen the proxy test and check signed-out by status code when params widen.
- **A new collection has two go-live footguns (11-29):** saved wallets are scoped per collection (binder needs the any-saved-Flow fallback); a new art host must be in BOTH the page CSP and `CSP_ALLOWED_IMAGE_HOSTS`. QA signed-in on a real account.
- **Flowty is fully retired (10-30); Dapper Studio GraphQL is 530 to everyone (#218, closed as upstream).**
- **Supabase compute is `LARGE`** (resized 2026-09-20). Any pre-09-20 finding citing the SMALL-tier disk-IO floor is stale — re-derive.
- **A metadata fix is not a page fix; a green suite is not a deploy gate for segment/RSC semantics** — verify the rendered BODY and a real render.
- **Eight+ caller sources** — including a laptop collector-walk runner and cron-job.org — are invisible to a repo grep. Enumerate all before calling any ingest dead.

---

## 4. Prioritized next actions — **canonical**

`CLAUDE.md`'s old list is replaced by **`docs/strategy/roadmap-2026-10-17.md`** (canonical; accuracy-is-the-gate), **`docs/strategy/go-live-2026-09.md`**, and the **11-22 gate redefinition**:

| Phase | Action | Status |
|---|---|---|
| Gate | **Accuracy is the GATE — Top Shot realised-sales accuracy: HIGH+MED each ≥ 70 % within ±25 % for 4 consecutive weeks + a drop-day ≥ 70 % + M3–M11. All Day M2 no longer gates.** | **3 of 4 weeks met** (11-09 80.1/74.1; 11-16 83.3/73.1; **11-23 82.2/73.3**). Week 4 (11-30 week) row lands today 3:37 AM PT; no drop day read. #234's relabel deferred until after. |
| Go-live | **M1–M11 bars.** | Latency/beacon/mobile bars met in prior cycles; accuracy gate advancing; demand is the binding bar. |
| 1 | **Prove the product with real users — 100+ WAU; no outreach (10-14).** | **Open — the critical path. Demand turned up after three down weeks (engaged → 78, concierge 0 → 4, outbound clicks 31 → 63), but the funnel is still thin (5 accounts / 2 day-two per two weeks) and Dame-Time-heavy. Only a challenge has moved daily users — date Trevor's.** |
| 2 | Cost / latency / saturation levers. | **Watch — DB ~65.1 GB, over the 64 GB flag line (not a leak), tier LARGE; the stale size baseline doc was closed 11-30. One night IO spell tripped a pacing rule.** |
| 3 | Durable debt. | #264 parallel repair (one Moment left); #265 closed; the Dune-blocked lanes (#190/#261/#263) wait on the Dec 13 reset. |
| 4 | Chain / collections, readiness-gated. | **MFL + BALLERZ live, post-launch tail continuing**; Candy live + chain-fallback-backed (#267); Panini walked heavily; physical-cards prototype off-by-default; Fast Break; giveaways live; Rewards paused/dial-in. |

**Standing guardrails:** no paywall/Stripe until 100+ WAU; no infra spend pre-revenue; **no outreach** (10-14); **verify pages by rendered DOM, not HTTP 200**; **before gating/short-circuiting any route, enumerate EVERY caller** (eight+ sources, and widen the proxy test when params change); **QA a new collection signed-in on a real account.**

**Housekeeping still outstanding:** read the gate week-4 row (today) and the drop-day leg; apply #234's relabel after the gate; get Trevor's Helius dashboard read (#267) and the ISR-panel a/b/c decision (#266); finish the secret-rotation tiers + S1/S3/S6 + C2 + #22 residue; set the #190 Cloudflare worker secret and decide the staged-import go/no-go; wait on the Dune credit reset for #190/#261/#263/#264 (~12-13); the `pack-index-mints` re-check (due today); watch the Top Shot/All Day/Pinnacle FMV HIGH+MED dips; and keep the Panini walk + DB size on watch.

---

## 5. In-code TODO inventory

A first-hand scan over tracked non-docs source (`git grep -nE '\b(TODO|FIXME|HACK|XXX)\b'` across `*.{ts,tsx,js,jsx,mjs,cjs,sql,toml,css}`, excluding `docs/` and `vendor/`; **8,380** tracked non-docs source files per `git ls-files`) found **6 match lines, none actionable** — unchanged in character from prior weeks. (TODO 5 lines, XXX 2 occurrences on one line = the format literal; FIXME 0, HACK 0.)

### 5a. Narrative / resolved-work references + the format-literal false positive (6 lines)

- `app/api/rtr/lock-roi/route.ts:38` — "v2 folds in the two signals the v1 TODO called out — TIER and SERIAL" (describes resolved work).
- `lib/chains/solana/normalize.ts:49` — "It was previously held as a TODO placeholder…" (resolved).
- `lib/format.ts:6` — the `"$X,XXX.XX" / "-$X,XXX.XX"` format doc comment; the `XXX` here is a format-string literal (twice), the exact false positive the task names.
- `lib/rtr-lock-roi-weights.ts:7` — "resolves the standing 'calibrate the absolute curve' TODO…" (resolved).
- `supabase/migrations/20260713050000_audit_20260713_wmc_team_name_denorm.sql:4` — "Motivation (was a TODO in components/collection/CollectionMomentTable.tsx):" (shipped; past-tense reference).
- `supabase/migrations/20260919173527_panini_bridge_candidates…sql:30` — "FOUR GAPS THIS VIEW DELIBERATELY DOES NOT PAPER OVER — each is a pre-flip decision, **not a TODO**" (explicitly not a marker).

> **Net change since last week:** none of consequence. Live application code has **zero actionable** TODO/FIXME/HACK/XXX markers, despite 689 commits. `scripts/`, `workers/` (non-vendored) and `supabase/functions/` scanned clean. `TODO_`-prefixed launch-flag guard strings (which do not match `\bTODO\b`) persist by design.

---

## 6. Resolved / no action needed

Verified against the register STATUS INDEX, the 12-07 overnight metrics, and the 12-06/12-07 reviews:

**Newly resolved / closed / decided since last week (2026-11-30 → 2026-12-07):**
- **#265** — Vercel Error group `ipfs-media: another gateway answered first` (`/api/public/ipfs-media/[cid]`): CLOSED 11-30 as **accepted noise** (~1.4/day, benign — the client always gets its image; two plausible-mechanism fixes refuted the same day, 30+ reproduction combinations outside Vercel produced zero events). Do not ship a third change without a reproduction inside a Vercel function.
- **DB-size baseline housekeeping item** — CLOSED 11-30 (roadmap-status): the stale ~4.2 GB June baseline doc has no doc behind it, so there is nothing to reset; the operating band is tracked live.
- **#264 (partial), #263, #261** — made progress but stay open/blocked on the Dune reset (see §2.3).

**Note on churn:** the register grew 261 → 265 numbered items (+4: #264–#267), closed +1 (255 → 256, #265), and open+partial rose **6 → 9** — the first increase in a month after two heavy drain weeks. The three new live items are a contained provider-quota wall (#267), a product decision (#266), and a one-Moment data residue (#264) — not regressions.

---

## 7. Suggested sequence

A pragmatic order under **accuracy-is-the-gate** + the redefined go-live bars (outreach off, gate 100+ WAU):

1. **Read the gate week-4 row (Mon 12-07 ~3:37 AM PT) and the drop-day leg.** With 3 of 4 weeks met (11-23 HIGH 82.2 / MED 73.3, read first-hand), the gate is the nearest thing to a green light the product has; confirm week 4 holds HIGH+MED ≥ 70 % to complete the four-week streak, then plan the drop-day read. Hold #234's relabel until after the gate. ⚠ Watch the MEDIUM 8–30 d segment; if MEDIUM slips, the lever is its price (last-sale age), not its label.
2. **Build on the traction uptick.** Demand turned up for the first time in a month and concierge got real use; the highest-leverage product question is whether a next challenge is scheduled (Trevor's call) and what in the self-serve surfaces converts the Google/rookie-board landings that currently tap nothing.
3. **Get Trevor's two decisions:** the Helius dashboard read (#267 — the Candy lanes are routed around on-chain, so this only decides whether to raise the plan or make the chain the permanent primary) and the ISR entity-page a/b/c call (#266).
4. **Finish the #264 last Moment and the operator/security tail** — the one Top Shot Moment via the Dune reset, plus the secret-rotation tiers + S1/S3/S6 + C2 + #22 residue (before any marketing).
5. **Set / wait on the capability unblocks:** #190's `CLOUDFLARE_API_TOKEN` and the staged-import go/no-go; the Dune credit reset (~12-13) that unblocks #190's transfer hop, #261's held-moment dates, #263's sold-pack reveals and #264's last Moment; the `pack-index-mints` re-check (due today).
6. **Keep DB size and the FMV HIGH+MED dips on watch** (~65.1 GB over the flag line but not a leak; Top Shot/All Day/Pinnacle counts down — likely a weekend thinning, not yet measured), and keep QA-ing new-collection surfaces signed-in on a real account.

---

## 8. Notes from verification

- **Sandbox / device shell active this run.** `git`/`git grep`/`wc`/`ls` all work over the connected repo; counts are first-hand. **689 commits** since 2026-11-30 (`git log --since`); mount HEAD `f98ec3499` 2026-12-07 ~1:14 AM PT (Claude). Authors: Claude (interactive) 606, Trevor 38, rpc-daytime-monitor 21, Claude (surface QA) 8, Claude (Cowork) 6, Cowork (Claude) 4, RPC nightly 3, Opus 4.8 2, rpc-migration-autorecover 1. The mount is level with `origin/main` (both `f98ec3499`).
- **Counts measured this run:** CI = **21** jobs under `jobs:` in `.github/workflows/ci.yml` (unchanged; `push`/`pull_request` are `on:` triggers, not jobs). DB-invariant test files = **336** (`supabase/tests/*.sql`, `ls`, +13). `app/insights/*/` surface dirs = **46** (flat; 48 `page.tsx` including the `/insights` index, +1). Monoliths re-measured (`wc -l`): DashboardClient 3,452 / SniperClient 2,398 / CollectionTabClient 2,192 / CollectionAnalyticsClient 2,116 / MarketClient 1,429. Tracked non-docs source files = **8,380** (up from 8,099).
- **Live metrics (from the 2026-12-07 ~1:25 AM PT overnight pass, `docs/overnight/metrics-latest.json`, corroborated by the 12-07 ~12:47 AM PT health check):** DB size **65,056 MB** (~65.1 GB; the health check read 64,884 MB — a ~2.3 GB intra-hour sawtooth; up from 60,330 last week; over the 64 GB flag line; not a leak). Trust: **1 breach** `topshot_container_missing_recipe_count` 2 (known/by design); `offer_edition_gap` 0; `v_fmv_sanity_flags` 0; `topshot_impossible_parallel_serials` 0; all `*_fmv_stale` ≤ 1 h / ok; no UNKNOWN. FMV HIGH+MED by collection: Panini 25,932, NBA 7,019 (↓216 in one day), NFL 1,653 (↓91), Pinnacle 707 (↓ continuing), Candy 133 (↑), Golazos 1, UFC 0. Editions: Panini **62,275** (+~3,347 wk), Candy **21,552** (recovered past the 21,535 target), NBA 15,648, NFL 6,190, UFC 625, Golazos 575. Client-error beacon 0/24 h (Sentry dark since 08-18). Vercel: prod `cfc0f52` READY; 28 runtime-error groups/12 h, all chronic read/statement-timeout degradations served honestly (most newest stamped in the 1:01–1:09 AM IO spell), nothing new/clustered. Security clean (all four arms `[]`, RLS-off 0). 0 stalled pipelines. Pipelines 24 h success 99.90 %. **One deep IO spell 1:01–1:09 AM PT; statement-timeout kills 6 (5 in the spell) vs 0/0/0 prior nights — pacing rule 5 tripped, no code push.**
- **Accuracy — two numbers, the gate read first-hand.** The realised-sales gate (`fmv_accuracy_weekly`, within ±25 %, roll-up `sum(within_25_pct·n)/sum(n)`): wk 11-09 HIGH 80.1 / MED 74.1 ✓; 11-16 HIGH 83.3 (n 8,093) / MED 73.1 (n 14,096) ✓; **11-23 HIGH 82.2 (n 5,996) / MED 73.3 (n 10,269) ✓** — 3 of 4 consecutive weeks met; the latest `week_start` in the table is 2026-11-23 for both Top Shot and All Day, so the week-4 (11-30) row was **not yet written** at the ~2:50 AM PT read (the Mon 12-07 3:37 AM PT job had not run). The HIGH/MEDIUM-share weekly-mean legs (`rpc_trust_health_history`, 11-07 block) are 30 days old and were not re-read this week: Top Shot 45.6, All Day 26.8, Pinnacle 32.7, Candy 48.1, Panini 45.7, Golazos 0.2, UFC 0.0. **Read a series, not a leg.**
- **Demand (12-06 audit, 11-22 → 12-05 PT, `scripts/demand-read.sql`):** engaged browsers 45 → 78 (the second week minus a Meta agent on 12-04), external signed-in 11 → 12, signups 2 → 3, concierge human messages 0 → 4 (3 sessions). Two-week funnel 52 home views → 5 accounts → 2 day-two. 7-day (health check): concierge 5 (was 0), outbound clicks 63 (was 31), email subscribers 67 (was 50). `usage_events` ~31-day retention — windows complete.
- **TODO scan: 6 match lines, 0 actionable** (§5) — `git grep -nE '\b(TODO|FIXME|HACK|XXX)\b'` over tracked non-docs source; the two `XXX` occurrences are the `$X,XXX.XX` format literal on one line; the other 5 are past-tense/resolved TODO references.
- **Deletions verified by absence (`test -e`):** `lib/cart`, `lib/trade-escrow`, `app/dashboard/trade-hub`, `app/dashboard/gift`, `lib/blazers-trivia.ts`, `docs/FREEZE.md` — all absent.
- **Launch flags verified:** `lib/launch-flags.ts` `CANDY_MLB_PUBLIC = true`, `PANINI_PUBLIC = true`; MFL + BALLERZ registered in `lib/collections.ts` (18 references; go-live 11-28), not behind a launch flag.
- **Cited paths spot-checked — resolve this run** except two expected non-resolutions: `docs/strategy/{roadmap-2026-10-17,go-live-2026-09,strategy-2026-11-22}.md`, `docs/reference/{known-issues-archive,architecture-notes,database,packs}.md`, `workers/dune-proxy`, `docs/research/dune-rigged-custodial-opens-2026-09-29.sql`, `docs/integrations/dune-topshot-pack-reveals.sql`, `scripts/{allday-placeholder-plays-scan.mjs,demand-read.sql}`, `lib/{launch-flags,fmv-confidence}.ts`, `lib/chains/solana/{core-chain,das}.ts`, `components/dashboard/InlineWalletSave.tsx`, `lib/emails/weekly-digest-news.ts`, `lib/giveaways/vault-cadence.ts`, `docs/audits/2026-11-04-ciso-security-audit.md`, `docs/operations/secret-rotation-plan-2026-11.md` all resolve. ⚠ **Two expected non-resolutions:** #234 cites `docs/handoff-2026-11-04-*`, which live under `docs/archive/handoffs/` (confirmed present there — the bare path doesn't resolve; cosmetic staleness, carried from last week because `docs/archive/**` is frozen history); and #264 cites `claude/topshot-held-parallels-gap-2026-11-30.md`, which is a **claude.ai Project doc**, not a repo file (there is no `claude/` directory in the repo), so it is not expected on disk.
- This report did **not** edit `CLAUDE.md` or any source file and did **not** touch git — it only created this file.

---

## 9. Known-issues reconciliation (verified 2026-12-07)

The register's own generated STATUS INDEX reports **265 numbered items — 7 open · 2 partial · 256 closed**. ⛔ `closed`/`open` means the item *says* so — read its own date stamp. The current open/partial set and the items that moved since last week:

| # | Issue | Index status | Verified status | Evidence |
|---|---|---|---|---|
| 190 | Pre-2023 custodial pack opens | 🟡 **open** | Unchanged; ~98k rows imported; transfer-hop + N/S/X residue blocked on the Dune reset + the `CLOUDFLARE_API_TOKEN` worker secret | known-issues #190 |
| 234 | FMV confidence labels are a 30-d sales count, not measured accuracy | 🟡 **open** | Unchanged; one segment's relabel computed but **deferred until after the gate** (re-scores week 2) | known-issues #234 |
| 261 | Acquisition DATE unprovable from our own tables | 🟡 **open** | Unchanged (NARROWED 11-23); pack pulls dated from own tables (13,001 → 25); the rest needs chain history (Dune reset) | known-issues #261 |
| 262 | NFL All Day placeholder plays | 🟡 **open** | Unchanged (standing/seasonal); 297 + 530 editions repaired 11-25/26 | known-issues #262 |
| 263 | Binder Sold-tab pack-reveal history | 🟡 **open** | Unchanged; read-side fixes shipped; reveal history blocked on Dune (`PackNFT.Revealed`), reset ~12-14 | known-issues #263 |
| 264 | Top Shot wrong-base parallels + phantom editions | 🟠 **partial** | **NEW 11-30**; 67 rows / phantom prices repaired on chain; one Moment (`39192471`) left, needs its mint event (Dune reset) | known-issues #264 |
| 266 | ISR-cached entity/hub page serves a degraded panel | 🟡 **open** | **NEW 11-30 (decision, Trevor)**; throw-on-regeneration remedy measured + retracted 12-02; option (a) stands | known-issues #266 |
| 267 | Helius DAS 429 quota wall on the Candy ingest cluster | 🟡 **open** | **NEW 12-06 (account, Trevor)**; contained — keyless on-chain fallback for every Candy lane + a prune guard; open only for the Helius dashboard read | known-issues #267 |
| 66 | SEO / zero external links | 🟠 partial | Unchanged; code done; gated on the 4-week realised-sales gate pass + drop-day | known-issues #66 |
| 265 | Vercel ipfs-media "another gateway answered first" | ✅ closed | **NEW + CLOSED 11-30** as accepted noise (benign gateway-race log line; two fixes refuted) | STATUS INDEX |

**Tally (per the register's own STATUS INDEX):** **265 numbered items — 7 open · 2 partial · 256 closed**, newest slot **#267**. Plus the go-live plan, the per-collection accuracy legs (two numbers: the HIGH/MED-share series and realised-sales accuracy — the gate now at 3 of 4 weeks), **MFL + BALLERZ live (item-grain)** + Candy live (chain-fallback-backed) + Panini walked heavily + a physical-cards prototype (off by default) + Fast Break + the collector-utility layer + trophy challenges + live giveaway instant delivery + Rewards paused, **21-job CI**, **336 DB-invariant test files**, and **46 public `/insights` surfaces**.
