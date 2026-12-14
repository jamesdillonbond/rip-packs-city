# Rip Packs City — Project Health Report

**Date:** 2026-12-14
**Compiled by:** Claude (Cowork cloud session, repo attached) — automated weekly run, unattended
**Sources:** `CLAUDE.md` + `docs/reference/known-issues.md` (generated STATUS INDEX, reading **265 numbered items — 6 open · 2 partial · 257 closed**, newest slot still **#267**), the canonical forward plan `docs/strategy/roadmap-2026-10-17.md`, `docs/reference/roadmap-status.md` (the two 12-07 gate blocks, plus the standing "Open items" / "Needs Trevor" lists), `docs/reference/architecture-notes.md`, `docs/strategy/go-live-2026-09.md` §6, `docs/overnight/metrics-latest.json` + `docs/handoff-2026-12-14-overnight-pass.md` (the 2026-12-14 ~1:05 AM PT overnight pass), `docs/overnight/ledger.md` (331 dated headings 12-07 → 12-14), the Project docs `claude/health-check-2026-12-14-week.md` (~12:35 AM PT), `claude/activity-onboarding-concierge-review-2026-12-10.md` and `claude/handoff-2026-12-12-blazers-legends-3j.md`, a **first-hand read of `fmv_accuracy_weekly` and `cron.job_run_details` (the gate) at 3:42 AM PT**, and first-hand shell scans over the cloud clone (`git`, `git grep`, `wc`, `ls`) at ~3:10 AM PT. Clone HEAD `79b3bf7805` 2026-12-14 1:06 AM PT, level with `origin/main`.
**Scope:** A single consolidated, themed view of open work — the numbered known-issue slots (`#0–#267`), the go-live framing, the prioritized actions, the overnight operational queue, and the in-code marker inventory — with suggested severity, effort, and a recommended sequence.
**Prior report:** `PROJECT_HEALTH_2026-12-07.md` (7 days ago). This regeneration mirrors its structure. `_2026-11-30.md` … `_2026-05-22.md` (thirty-one earlier reports) also live in `docs/health/`.

> **Biggest change since 2026-12-07 — the accuracy gate missed a second week in a row and by more (MEDIUM 54.7 %), while demand had its best week since Dame Time and the register drained (open+partial 9 → 8).** The week shipped **710 commits since the last report** (689 the week before), 331 ledger entries, almost all interactive sessions Trevor directed; the nightly autonomous pass shipped **1** change in 7 nights and reverted 0. Four things define the week. **(1) The Top Shot realised-sales gate did not recover.** Read first-hand at 3:42 AM PT, minutes after the Monday job wrote it: week 12-07 landed **HIGH 71.8 % (n 7,963) ✓ / MEDIUM 54.7 % (n 14,188) ✗**. The gate now reads 11-09 ✓ · 11-16 ✓ · 11-23 ✓ · 11-30 ✗ (63.1) · **12-07 ✗ (54.7)** — **0 consecutive weeks met**, and HIGH itself is down to 1.8 points above the bar. The 12-07 analysis attributed the first miss to the market (a naive median fell in step); this week's row is consistent with that reading but does **not** prove it — see §2.3. **(2) Demand rose.** The 12-10 review read engaged browsers **78 → 117 in 4.9 days**, external signed-in members **12 → 17**, signups **3 → 6** (five saved a wallet), Google visits 26 → 53; then the **Blazers Legends: 3J** Trophy Challenge went live 12-12 5:44 PM PT and stood at **20 entries / 17 complete (16 external) and 3 new accounts** by Sunday evening. It closes **today, 6:00 PM PT**. **(3) The register drained by one and added none:** #267 (Helius quota wall) **closed 12-09**; #266 (ISR entity-page degraded panels) was **fixed 12-07** with a last-good data cache and is verifying; #262 (All Day placeholder plays) is **residue only**. No new numbered slot was opened. **(4) Two new workstreams started outside the published collections:** sealed TCG product prices (TCGCSV ingest, admin-only spread board, 765,673 rows backfilled 12-13) and vaulted-card gacha coverage (a public `/insights/gacha` board went live and was **taken down the same evening** because Courtyard and Collector Crypt terms bar automated access; on-chain data only from here).

> **Overnight reality — GREEN, 0 trust breaches, idle by design.** The 2026-12-14 ~1:05 AM PT pass (cloud clone, push working, no `FREEZE`) shipped nothing: security invariants / secdef-anon / RLS-off / anon-write all `[]`, 0 stalled pipelines, **trust 44 arms, 0 breaches** (last week's by-design container-recipe breach is gone from the list), statement-timeout kills 10:05 PM → 1:05 AM PT **0** (prior nights 0 / 0 / 3), client-error beacon 1 row / 24 h. Vercel showed 50 runtime-error groups in 6 h, nearly all one 90-second crawler burst (11:31–11:33 PM PT), re-measured as a one-off. Across the week the pass shipped once (12-08, the beacon now describes a non-Error rejection instead of `[object Object]`, commit `1f9f8b2`); two nights were blocked (12-10 by the timeout-kill pacing rule, 12-11 by a concurrent session).

> **Traction reality — the best week since Dame Time, and nobody came back.** The 12-10 review (12-06 → 12-10 PT, `scripts/demand-read.sql`) reads engaged browsers **117**, external signed-in **17**, signups **6**, concierge human messages **7 (6 sessions)**. All six new members signed in with the emailed code on the tab they asked from; five saved a wallet; **one returned on a second day; none set an alert, watch or wishlist.** Of the 32 accounts created since 11-08: 26 saved a wallet, 17 were active on 2+ days, 1 set an alert. The door that converts is `/insights/account-value` (ChatGPT sends people there); Google's edition-page landings are mostly satisfied price look-ups, not a leak (Search Console, 28 d: 40 clicks, 2,090 impressions, position 14). The weekly health check's 7-day read: concierge 5 (5), outbound clicks **48** (63, down), email subscribers **77** (67), portfolio snapshots 464 (421). ⚠ The user gate is **100 WAU**; outreach stays off (10-14). The 3J Challenge is the second event to move daily users, and its close-out read (finishers, funnel) runs today at 6:10 PM PT.

> **Accuracy gate — two misses running; the clock is at zero.** `fmv_accuracy_weekly`, within ±25 %, Top Shot, roll-up `sum(within_25_pct·n)/sum(n)`: **11-09 80.1 / 74.1 ✓ · 11-16 83.3 / 73.1 ✓ · 11-23 82.2 / 73.3 ✓ · 11-30 76.4 / 63.1 ✗ · 12-07 71.8 / 54.7 ✗.** MEDIUM by last-sale age this week: ≤ 7 d **55.3** (n 11,446; 65.4 last week, 74.7 the week before), 8–30 d **52.3** (n 2,666; 55.6, 67.0). By price band: < $10 **54.0** (n 13,594 — 96 % of MEDIUM), $10–50 67.5, $50–200 83.1. The job itself is healthy: it now runs as `cron_heavy` (jobid **986**, replacing 828) and **succeeded in 166 s** — it would have died again at the old ~120 s cap. #234's relabel stays deferred; #66's outreach stays held.

> **Cost / storage — 65–69 GB depending on the hour; a first Vercel cost item appeared.** DB read **69,324 MB** at the 1:05 AM pass, **67.6 GB** at the 12:35 AM health check, and **65,252 / 65,355 MB first-hand at 3:08 / 3:39 AM PT** — a ~4 GB intra-night sawtooth (`net._http_response` 5.5 GB at its nightly peak; `wallet_moments_cache` 7.8 → 9.1 GB refilling after the 12-12 reindex). Week-over-week at the same hour: **+2.7 GB** (64.9 → 67.6). Still over the 64 GB flag line, under the health check's 75 GB ceiling and 5 GB/week line; not a leak. Durable growth is Panini: editions **62,275 → 68,883 (+6,608)**, `panini_card_serials` 15 → 16 GB. ⚠ **New:** Vercel **ISR-write cost (~$100/mo, per the 12-13 ledger)** drove two changes that day — ISR windows raised on crawler-heavy public pages and entity/analytics pages moved 600 → 1800 s. Also 12-13: the hourly sentinel email was eating Resend's free 100/day (which blocks sign-in mail); it now sends only on a status change.

> **Platform context.** Top Shot's public REST API stays dead; Atlas is the feed (Cloudflare 403/404 on some lanes by design). **Flowty stays RETIRED (10-30).** Dapper Studio GraphQL 530 (#218) stays closed as an upstream outage. **Candy/Solana is LIVE and the Helius allowance is back** (#267 closed: reset 12-08 4 PM PT, day-1 use ~16.2K credits, inside the ~25K line; the keyless chain fallback stays). **UFC Strike is on Aptos** (fight card, fight-week records and a concierge tool shipped 12-11; a Dune link for the Aug–Oct 2025 migrants is sized and queued for Trevor's approval). **NFL All Day issuance ended 2026-05-13** — RPC holds 0 All Day editions created since (6,190). **Panini** walked heavily again and gained Top of Market, Set Completers, "one card away" and Newest Products. **MFL + BALLERZ stay LIVE** with a large feature tail (12-11). **Dune credits reset 12-13 4 PM PT**: #190's 102,800 transfer-hop rows are staged and wait on Trevor's decision; the #263 reveal run is scheduled for 10:23 AM PT today and the #264 last-Moment check for 12-15.

> This is a snapshot. `CLAUDE.md` + `docs/reference/known-issues.md` are the source of truth for project memory; `docs/overnight/` for what shipped; `docs/strategy/roadmap-2026-10-17.md` for the plan. This doc reorganizes them for triage. **Severity and effort tags throughout are suggestions, not gospel.**

> **Report location stays clean.** All reports (this one included) live in `docs/health/`; the repo root holds none (verified this run).

---

## 1. At a glance

| Bucket | Count | Notes |
|---|---|---|
| Known-issue slots tracked | **#0–#267** | Register STATUS INDEX: **265 numbered items — 6 open · 2 partial · 257 closed**. **0 new slots** since last week. See §9. |
| Known issues — resolved/closed since last week | **+1** | Closed 256 → 257 (**#267**, Helius DAS quota wall, 12-09). #266 fixed 12-07 (verifying); #262 reduced to residue 12-11. See §6 / §9. |
| Known issues — open / partial | **8** | **6 open** by the index (#190, #234, #261, #262, #263, #266) + **2 partial** (#66, #264). Down from 9. ⚠ Two of the six read "open" only because the index derives status from the item's first words: #262 says RESIDUE ONLY, #266 says FIXED, verifying. — §3 / §9 |
| Known issues — 🚨 live trust breach | **0** | 12-14 pass: 44 arms, 0 breaches; `v_fmv_sanity_flags` 0; security vector all `[]`; RLS-off 0. — §2.4 |
| Known issues — needs Trevor, operator | **several** | **3J close today 6 PM PT** (open the reward drop, or top up if > 30 finishers); **#190** which sender-price slices may stand as cost; the health check's 3 stale-queue verdicts + 1 autonomous change to confirm; the UFC Dune link approval; secret-rotation TIERS + S1/S3/S6 + **C2** postal address + **#22** Dapper session; **#66** external links (gated on the gate); the 2026-27 leaderboard scoring question. — §2.6 |
| Known issues — removed from the tree by decision | 3 | #1 Cart, #3 Trade Hub, #3b Gifting — DELETED (read-only pivot). Verified still absent this run. |
| Go-live plan | **M1–M11 + B1–B5** | `docs/strategy/go-live-2026-09.md`. Top Shot = realised-sales accuracy (HIGH+MED each ≥ 70 % ×4 weeks + a drop day). **0 consecutive weeks met** after two MEDIUM misses. Demand is the binding bar. — §2.1 |
| Commits since last report | **710** | `git log --since '2026-12-07 03:00'` on the cloud clone. Authors: Claude 616, Trevor 71, rpc-daytime-monitor 19, jamesdillonbond 3, rpc-migration-autorecover[bot] 1. HEAD `79b3bf7805` 12-14 1:06 AM PT, level with origin. |
| Accuracy — the realised-sales number (the gate) | **`fmv_accuracy_weekly`, within ±25 %** | **wk 11-30 HIGH 76.4 / MED 63.1 ✗; wk 12-07 HIGH 71.8 (n 7,963) / MED 54.7 (n 14,188) ✗** — read first-hand 3:42 AM PT. Streak 0. — §2.3 |
| Accuracy — the 7-day backtest (R125, overnight) | **a different instrument** | Top Shot published within ±25 % **54.6 %** (naive last-3 54.4 %), median ratio 1.000; HIGH 64.3 %. The naive estimator moved identically, so the night pass reads sale mix, not the estimator. — §2.3 |
| Demand (the critical-path number) | **up; retention unproven** | 12-10 review (4.9 d): engaged **117**, signed-in **17**, signups **6**, concierge **7**. 3J: 20 entries / 17 complete / 3 new accounts by 12-13 evening. 7-day: outbound clicks 48 (↓63), subscribers 77 (↑67). Gate **100+ WAU**; **no outreach** (10-14). — §2.1 |
| Open overnight operational items | **5 queued, none broken** | board-census ladder rule (11 nights), #266 watch (9), `/nba-top-shot/collection` plain-object rejection (8), Candy Market cold read (6), jobid 1024 first run (new). — §2.6 |
| Net-new structural workstream | **sealed TCG prices + vaulted-card gacha (on-chain only)** | Plus 7 new public insights boards, Trophy Challenges with a team rule, UFC fight card, Panini completers, All Day version premiums, a BALLERZ/MFL feature tail. — §2.8 |
| Prioritized next actions | **canonical** | `roadmap-2026-10-17.md` (accuracy-is-the-gate) + `go-live-2026-09.md` + the 11-22 gate redefinition. Gate: **100+ WAU**, no outreach, no infra spend pre-revenue. See §4. |
| In-code TODO markers | **0 actionable** | Measured this run (`git grep` over tracked non-docs source, **8,728** files): **6** match lines, all narrative/false-positive (incl. the `$X,XXX.XX` literal). Identical to last week. — §5 |
| Test / DB-invariant pins | **336 `supabase/tests/*.sql` files** | Flat vs last week (measured this run, `ls`). |
| CI jobs (ci.yml) | **21** | Measured this run under `jobs:` — unchanged. See §8. |
| Public `/insights` surfaces | **53** | Measured this run: 53 `app/insights/*/` dirs (**+7** vs 46); 55 `page.tsx` incl. the index. `gacha` is absent (taken down). |
| Active revenue-blocking items | 0 | By decision — monetization tabled until 100+ WAU. |

**Health read:** Operationally this is the cleanest week in a while — zero trust breaches, zero overnight timeout kills on the last night, the Helius wall closed, the ISR degraded-panel problem fixed and its last tail (set activity) rewritten, and the gate job moved off the budget that broke it. Demand also moved the right way: more engaged browsers in five days than the prior seven, six signups, and a Challenge that brought 16 external finishers in a day and a half. The two counterweights are both on the critical path. First, **the accuracy gate went backwards for a second week** — MEDIUM 54.7 % is the lowest read since the gate was defined, HIGH is barely over the bar, and the streak is at zero, so the earliest possible pass is now four more Mondays plus a drop day. The working explanation (a sub-$1 sell-off that any estimator scores as a miss) is plausible and partly measured, but this week's naive comparison on the gate's own instrument has not been run. Second, **new members do not return**: one of six came back for a second day and none set an alert; the first-session alert prompt shipped 12-11 is the test of that, due a read on 12-18. A third, smaller note: a lot of this week's volume went into surfaces outside the gate (sealed TCG, gacha, BALLERZ/MFL tail). That is Trevor's call, but none of it moves either number above.

### Themes

| Theme | Items |
|---|---|
| **Launch / activation (the whole critical path)** | Demand up (engaged 117 in 4.9 d, 6 signups); **retention is the gap** (1 of 6 returned; 0 alerts). 3J Challenge closes today 6 PM PT. Gate **100+ WAU**, outreach off. (§2.1) |
| **Accuracy gate — two misses, streak 0** | wk 11-30 76.4 / 63.1 ✗; **wk 12-07 71.8 / 54.7 ✗ (NEW, first-hand)**. MEDIUM is 96 % sub-$10 and fell in every age band. Gate job fixed (986, `cron_heavy`, 166 s). (§2.3) |
| **Helius quota wall (#267) — CLOSED** | Free plan 1M credits exhausted (census + editions = 95.9 %); reset 12-08; day-1 use ~16.2K, inside the line; no plan change. Chain fallback stays. (§6) |
| **ISR entity-page degraded panels (#266) — FIXED, verifying** | Option (c) as a last-good data cache (`lib/entity-section-rpc.ts`, 12-07). Coverage read 12-13: fallback fired 0× in 23 h; 6 readers saw "couldn't load" (was ~12/day), all cold long-tail. Set-activity read rewritten 12-13 (`20261214042127`); 0 timeout groups since. (§2.2) |
| **Pre-2023 / acquisition-date lanes (#190, #261, #263, #264)** | Dune reset landed 12-13. #190: 102,800 hop rows staged, **decision with Trevor**. #263 run scheduled today 10:23 AM PT; #264 last Moment 12-15; #261 not yet restarted. (§2.3) |
| **NFL All Day placeholder plays (#262) — residue only** | Issuance ended 05-13, so no new placeholders; 3 parallel editions dated 12-11; 9 rows stay NULL by rule. (§2.3) |
| **SEO external-links hold (#66, PARTIAL)** | Held on the gate pass, which moved further away. Code items done. (§2.3) |
| **New workstreams — sealed TCG + gacha** | Sealed: TCGCSV ingest, MSRP seed, admin spread board, release-week alert. Gacha: public board up and down in one evening (terms); on-chain only, registry slot `published: false`. (§2.8) |
| **Trophy Challenges as the demand lever** | 3J: 20 entries / 17 complete; team-minimum rule; ~15 funnel fixes shipped from live reads; a "Running the next challenge" checklist exists. (§2.1) |
| **Live trust — CLEAR** | 44 arms, 0 breaches; all `*_fmv_stale` green; `v_fmv_sanity_flags` 0. (§2.4) |
| Security | scans clean, RLS-off 0; rotation tiers + S1/S3/S6 + C2 + #22 remain operator items; #60 carried. (§2.4) |
| Product simplification — READ-ONLY pivot | Cart / Trade Hub / Gifting **DELETED** — verified still absent. (§2.9) |
| Tech debt / refactor | Monoliths re-measured (grew slightly): DashboardClient **3,486** / SniperClient **2,403** / CollectionTabClient **2,195** / CollectionAnalyticsClient **2,118** / MarketClient **1,429**; `lib/sitemap-data.ts` **1,545** (register noted 1,531 on 12-07). (§3) |
| DB-size + cost | 65–69 GB by hour, +2.7 GB/week, over the 64 GB flag line; Vercel ISR-write cost ~$100/mo addressed by longer windows 12-13. (§2.6) |
| pg_cron budget tail | Three jobs failed once on Sun 12-13 (two inside the old Sunday prune window, now moved to a daily 120 s slice; one vacuum at its 600 s limit); `health_check()` itself timed out on the 12-14 check. (§2.6) |
| Pack EV | Top Shot 2,076 packs / 177 stale-3d; All Day 3,156 / 297; Golazos 211 / 54; Pinnacle 104 / 11; board fresh. (§2.7) |

---

## 2. Critical path — start here

Go-live is **operationally done** (public + self-serve). The forward plan is **`docs/strategy/roadmap-2026-10-17.md`** (canonical; accuracy is the GATE) plus **`docs/strategy/go-live-2026-09.md`**, amended by the **11-22 strategy read**: the Top Shot gate is realised-sales accuracy (HIGH and MEDIUM each ≥ 70 % within ±25 % for four consecutive weekly reads, plus a drop day ≥ 70 %, plus M3–M11). The binding user bar is **100+ WAU**; **no paid tier is shown or considered before then**; **outreach is off** (Trevor, 10-14).

### 2.1 Launch + activation — demand up, retention unproven — `Severity: High · Effort: Medium (built + measured, no outreach by directive)`

- **The 12-10 review (12-06 → 12-10 PT, 4.9 days, `scripts/demand-read.sql`; Project doc `claude/activity-onboarding-concierge-review-2026-12-10.md`)** against the prior full week: engaged browsers **78 → 117**, external signed-in **12 → 17**, signups **3 → 6**, concierge human messages **4 (3 sessions) → 7 (6)**, visits Google/ChatGPT/X **26/17/7 → 53/21/11**, sign-in codes 7 ok / 2 wrong. The script was corrected the same day: 33 of 70 "wallet pastes" were an unnamed JavaScript-running crawler, so wallet look-ups read **37 (13 browsers)**, not 70.
- **New-member ramp, six signups:** 6 of 6 signed in on the tab they asked from; 5 saved a wallet in the first session; 2 finished the tour (4 closed it at step 1); **1 came back on a second day; 0 set an alert, watch or wishlist.** These are real collectors (1,101 to 8,535 Moments each). Since 11-08, 32 accounts: 26 saved a wallet, 17 active 2+ days, 8 active 4+ days, 10 built a trophy case, 1 set an alert.
- **Where they come from:** `/insights/account-value` converts (ChatGPT → paste a wallet → "Track this wallet" → signup). Google edition landings (45 of 47 single-page since 11-17) are satisfied price look-ups per Search Console, so proposal F2 was withdrawn. Three of six arrived cold on `/login` with no referrer.
- **Shipped from the read (12-10 → 12-11):** Sign Out is no longer the red button (one new member signed out 17 s after signing in); the "set your first alert" card shows in the first session instead of after 12 h (**read due 12-18**: `first-alert-prompt-shown` vs `-click`); the Collection value "?" opens the answer in place (five of six outside concierge chats were that one question); Pack History says a first read is still running instead of "No pack activity".
- **Blazers Legends: 3J (Trophy Challenge, live 12-12 5:44 PM PT → closes Mon 12-14 6:00 PM PT).** Status Sun ~6:55 PM PT per the thread handoff: **20 entries, 17 complete (16 external + Trevor's QA case), 3 new accounts since launch, 16 of 30 reward packs spoken for.** The three unfinished entrants lack qualifying pieces rather than being stuck. Email blast went to 69 accounts. Roughly fifteen funnel fixes shipped from live reads over the weekend (wallet-first entry, the team rule stated in the picker, ENTER above the slabs for visitors, sign-in that names the Challenge, a picker that loads for 40k+ Moment holders). The reward drop is **sealed on purpose** until Trevor opens it after close; a close-out read runs at 6:10 PM PT.
- **7-day traction (health check 12-14):** concierge 5 (5), outbound clicks 48 (63), email subscribers 77 (67), portfolio snapshots 464 (421). Rewards economy unchanged and quiet for a second week (25 participants, 13,950 outstanding).

The critical-path read: acquisition is working a little better and a Challenge again moved daily users, but there is still no evidence that a new member returns without one. The 12-18 alert-prompt read and the 3J close-out are the two reads that say whether this week changed that. Hold outreach until the 100-WAU gate opens.

### 2.2 Public intelligence surfaces — 53 public — `Severity: n/a (shipped) · context`

`app/insights/` holds **53** surface dirs (measured; +7): `allday-version-premiums`, `big-nights`, `candy-set-completers`, `panini-new-collectors`, `panini-set-completers`, `panini-top-of-market`, `trade-in-auctions`. `/insights/gacha` shipped and was removed on 12-13. Six boards moved onto the board-cache snapshot ladder this week (All Day serial premiums, version premiums and set squeeze; Top Shot rookie board, serial premiums, underpriced serials). **#266 is fixed and verifying:** every entity-section read goes through a last-good data cache (fresh ≤ 10 min, a failed live read serves a copy ≤ 2 h old marked stale, a failed read is never cached). It does not reduce DB load — the fallback is the whole benefit. The 12-13 coverage read found the fallback fired 0 times in 23 h and 6 readers still saw "couldn't load", all on cold long-tail entities, so the lever was the read itself; `get_set_activity` was rewritten that evening and shows 0 timeout groups since (was 24 groups / 24 h). Pre-existing and unchanged: that function orders by `sold_at` only, so a same-millisecond tie at a page edge can repeat or skip a row. ISR windows on these pages went 600 → 1800 s on 12-13 for cost, which also lengthens how long any degraded render lives.

### 2.3 Data-intelligence — the gate, the Dune lanes — `Severity: High for the gate, Medium otherwise · Effort: mixed`

**The gate (first-hand, 3:42 AM PT).**

| Week (PT) | HIGH within ±25 % | MEDIUM within ±25 % | Met? |
|---|---|---|---|
| 11-09 | 80.1 (n 5,176) | 74.1 (n 11,113) | ✓ |
| 11-16 | 83.3 (n 8,093) | 73.1 (n 14,096) | ✓ |
| 11-23 | 82.2 (n 5,996) | 73.3 (n 10,269) | ✓ |
| 11-30 | 76.4 (n 7,625) | 63.1 (n 11,369) | ✗ |
| **12-07** | **71.8 (n 7,963)** | **54.7 (n 14,188)** | **✗** |

- Week 12-07 other labels: LOW 49.9 (n 3,506), ASK_ONLY 56.6 (n 783). MEDIUM by age: ≤ 7 d 55.3 (n 11,446), 8–30 d 52.3 (n 2,666), 31–90 d 58.1 (n 74). MEDIUM by band: < $10 54.0 (n 13,594), $10–50 67.5 (n 459), $50–200 83.1 (n 124), $200+ 63.6 (n 11).
- **What is and is not established.** The 12-07 ~9:10 AM PT block in roadmap-status paired published against a naive last-5 median on the same sales and found both fell together for week 11-30 (73.5 / 70.1 → 63.2 / 61.0), concluding the miss was the market (sub-$1 WNBA sell-offs) and retracting "the lever is MEDIUM's price". It set a test for this week: if naive recovers and published does not, look at the sub-$1 WNBA editions. **That paired naive read has not been run for week 12-07.** The overnight R125 backtest (a different window and instrument) shows published 54.6 % vs naive 54.4 % over 7 days, which points the same way, but it is not the gate's own comparison. Until it is run, "the market" is a supported hypothesis for a second week, not a measurement.
- **What changed in pricing this week** (so the next read has a change point inside it): 12-12 a Top Shot offer posted between reprices now lifts the published FMV within 15 min; the offer pull floors at the lowest recent sale on long-traded editions and the haircut skips offer-pulled prices (1,505 prices restamped). An offer-rule read was scheduled for 12-14.
- **`#234` (OPEN, relabel deferred)** — unchanged; with the streak at zero, the "do not change the label mid-streak" reason no longer binds in the same way, which makes the relabel decision worth re-opening deliberately rather than by default.
- **`#66` (PARTIAL)** — outreach waits on the gate pass + drop day; now at least four Mondays away.

**FMV HIGH/MEDIUM counts (12-14 overnight pass):** Panini 28,504 (HIGH 2,392 + MED 26,112; 25,932 last week), NBA Top Shot 7,231 (2,118 + 5,113; 7,019), NFL All Day 1,566 (105 + 1,461; 1,653), Pinnacle 646 (184 + 462; 707 — still drifting down), Candy 132 (1 + 131; 133), Golazos 6, UFC 0. Candy −34 and Pinnacle −18 on the day were not traced; FMV is fresh on every collection.

**The Dune-blocked lanes, now unblocked (credits reset 12-13 4 PM PT; 164 / 4,000 used):**

- **`#190` — pre-2023 custodial pack opens / transfer hops (OPEN, awaiting Trevor).** Step 3 loaded 12-13: **102,800 / 102,800 hop rows staged**, nothing written to `moment_acquisitions`. Review population: 23,803 held Top Shot moments across 49 wallets and 2,022 senders. By the sender's own arrival: **4,985 priced ($162,662)** — the item's kind codes MP 3,482 · OC 528 · LC 975 — plus 7,322 the sender pulled from a pack, 8,610 the sender also received by transfer, and 2,568 with no hop row (2,096 of those come from another saved wallet). **Trevor's call:** may a sender's purchase price stand as the recipient's cost, and for which slices (one-wallet senders only; a gap ceiling; MP/LC/OC only; pack pulls → $0). The `CLOUDFLARE_API_TOKEN` repo-secret note in the item's opening is older text; the hop lane ran through a Vercel cron instead.
- **`#263` — Sold-tab pack-reveal history (OPEN).** 18,564 Top Shot + 3,375 All Day sold packs opened before block 130290659 have no pull rows. The `PackNFT.Revealed` Dune run is scheduled for **today 10:23 AM PT**.
- **`#264` — Top Shot wrong-base parallels (PARTIAL).** One Moment (`39192471`) left; the mint-event check is scheduled for 12-15.
- **`#261` — acquisition DATE (OPEN, narrowed).** Unchanged text; held moments with no acquisition row (Pinnacle ~7.6k, All Day ~9.4k, UFC 609, Golazos 157) still need chain history. No run recorded since the reset.
- **`#262` — NFL All Day placeholder plays (RESIDUE ONLY, 12-11).** Dapper ended All Day issuance 2026-05-13, so the "every new season" half no longer applies. Three Ground Greatness parallels were dated (`20261212012113`); 8 Rookie Debut: Signature Edition rows and edition 4214 stay NULL by rule. Nothing left unless Dapper revises its records. A candidate to close on the next register pass.

### 2.4 Security, confidentiality + test infrastructure — `Severity: Low–Medium (clean scans; 0 breaches) · Effort: mostly landed`

- **Security scans clean** (invariants, anon-write holes, RLS-off base tables, secdef-anon all `[]`; `when_others_timeout_blind` 0) per `rpc_ops_snapshot` on the 12-14 pass and the health check.
- **Live trust — 0 breaches of 44 arms**, precompute 5.3 h old. `v_fmv_sanity_flags` 0; every collection's FMV-staleness leg green; `sentinel_ts_uuid_editions_48h` 0.
- **Operator queue unchanged:** secret-rotation TIERS (`docs/operations/secret-rotation-plan-2026-11.md`), S1/S3/S6 console tokens, C2 postal address, #22 Dapper session rotation. CISO re-audit due 2027-02-04. **`#60`** (cannot revoke anon from `net`/`cron`) carried.
- **Terms compliance, new this week:** the Courtyard/Collector Crypt API board was live for about 90 minutes on 12-13 before being taken down. Scope from here is public chain data only.
- **Tests and CI:** 336 `supabase/tests/*.sql` files (flat), **21** CI jobs (unchanged). `main` went red several times on coverage and guard ratchets during the 12-11 and 12-13 high-volume passes and was fixed each time; a build-breaking test fixture left prod deploys in ERROR for ~12 minutes on 12-13 (4:58 → 5:10 PM PT). Preflight now says so when it checked nothing.

### 2.5 Automation / asset hygiene — `Severity: Low–Medium · Effort: ongoing`

`#34` (Sentry dark, no spend) stands; the beacon is the detector and read 1 row / 24 h. The nightly pass's one ship (12-08) made that beacon describe non-Error rejections. Still unexplained after 8 nights: what rejects with a plain object on `/nba-top-shot/collection`. Sentinel emails now send only on a status change (12-13) so they stop consuming the Resend free tier that sign-in mail depends on. Per-type email opt-outs shipped 12-12.

### 2.6 Overnight operational queue — `Severity: Low–Medium (mixed) · Effort: mixed`

| Item | Issue | Severity | Notes |
|---|---|---|---|
| **3J close — today 6:00 PM PT** | Reward drop is sealed until opened by hand. | Med (Trevor, dated) | ≤ 30 finishers: press Open. > 30: the top-up procedure in `claude/blazers-legends-3j-reward-pool.md`. Close-out read 6:10 PM PT. |
| **#190 sender-price decision** | 102,800 hop rows staged; 4,985 priced ($162,662). | Med (Trevor) | Choose the slices that may stand as cost; nothing is written until then. |
| **Gate follow-up** | Two MEDIUM misses; paired naive read for wk 12-07 not run. | High (measurement) | Run the 12-07 comparison before any pricing change; re-open the #234 relabel timing. |
| **Health-check verdicts** | 3 stale-queue items + 1 autonomous change to confirm. | Low (Trevor) | Suggested: decline the board-census item as a queue entry; re-date #266 to 12-16; drop the Sunday-prune watch. Confirm or roll back `1f9f8b2`. |
| **jobid 1024 first run** | Daily 120 s wmc prune replaced the Sunday run. | Low (watch) | First run 5:54 AM PT today; a 7:40 AM PT task reads it and the two jobs killed on 12-13. |
| **`maint-vacuum-panini-card-serials`** | Hit its 600 s limit once on 12-13 after 15 clean runs. | Low (watch) | Two misses in a row on a 16 GB table is worth a look. |
| **`health_check()` timeout** | The function timed out on the 12-14 weekly check. | Low | It has outgrown its budget; the check used `rpc_ops_snapshot()` instead. |
| **UFC Dune link** | 5,077 unmatched Aptos mint batches; saved query sized. | Low (Trevor approval) | Not run. |
| **Secret-rotation tiers + S1/S3/S6 + C2 + #22** | Operator items. | Med (operator) | Do before any marketing. |
| **DB size** | 65–69 GB by hour; +2.7 GB/week. | Low (watch) | Not a leak; Panini is the durable driver. |

### 2.7 Pack EV / pack-viz — `Severity: Low–Medium · Effort: upstream-blocked`

Top Shot **2,076 packs / 177 stale-3d** (174 last week), All Day **3,156 / 297** (302), Golazos 211 / 54, Pinnacle 104 / 11; newest snapshots within 2.5 h on every collection. Top Shot box/case drop-day recipes are now seeded automatically (12-07, verified on the schedule), and last week's container-recipe breach is no longer on the trust list. The Dapper Studio 530 outage still degrades the TS/AD/Golazos pack-sales walkers.

### 2.8 Chain foundation and new surfaces — `Severity: Low (shipped) · Effort: landed`

- **Sealed TCG products (NEW, 12-13).** Tables, a TCGCSV ingest with backfill (765,673 rows), a 17-product MSRP seed checked against published sources, an **admin-only** spread board and a release-week alert. Several same-day corrections (single cards ingested as sealed, an undated group reading as "released today", 429 back-off). A Monday check was scheduled. Project doc `claude/handoff-2026-12-13-sealed-product-flipping.md`.
- **Vaulted-card gacha (NEW, scoped 12-13).** In scope from public chain data only; plan in `docs/strategy/features/gacha-and-vaulted-cards.md`; registry slot `published: false`.
- **Trophy Challenges.** `rules.team_minimum`, Panini pieces count, static link cards with a versioned `og:url`, a "Live now" banner on home and dashboard, a launch-email route.
- **Top Shot:** Big Nights board, Trade-In Auction values with league/set filters, the offer-driven FMV lift.
- **NFL All Day:** Version Premiums board (also in the concierge and on edition pages), a "Supply today" panel.
- **Panini:** Top of Market, Set Completers, "one card away", Newest Products; products auto-admit to the card walk at 50+ listings within 14 days; editions 68,883. The 12-13 week read noted 15,903 editions past 7 days and the second walker list was halved.
- **Candy / Solana:** Printing Premiums on set pages, wallet rank on the Sets tab, a stored market board refreshed every 15 min; editions 21,595.
- **UFC Strike (Aptos):** Fight Card on the overview, fight-week records, a concierge fight-card tool; ESPN next-year schedule read from November.
- **MFL + BALLERZ:** biggest buyers, day-by-day chart, "Listed on MFL", pack returns; BALLERZ trait rarity, Streetball, Rumble pairings and power, H-O-R-S-E results.
- **Fast Break:** several reader/sync fixes after Top Shot relabelled a field on 12-11 and finished-night results stopped landing; 12 wiped Pro nights restored.
- **Giveaway instant delivery** stays live (vault `0x38300125d58f76d1`); funding a drop now removes the moved Moments from sponsor wallets' cache rows.

### 2.9 Read-only product pivot — carried, verified still in effect — `Severity: n/a (landed) · Effort: (done)`

Cart, Trade Hub and Gifting remain **deleted from the tree** — verified by absence: `lib/cart`, `lib/trade-escrow`, `app/dashboard/trade-hub`, `app/dashboard/gift`, `lib/blazers-trivia.ts`, `docs/FREEZE.md` all absent. The product is read-only except admin-signed giveaway delivery and the no-custody user Trade Room (`/trades`).

---

## 3. Known issues — by theme

Severity/effort are suggestions. "#" = the item number in `docs/reference/known-issues.md`. **§9 has the verified open/moved status.**

### Launch / activation (the whole critical path)

| # | Issue | Severity | Effort |
|---|---|---|---|
| — | **Retention.** 1 of 6 new members returned on a second day; 0 alerts set. First-session alert prompt shipped 12-11, read due 12-18. | **High** | Medium (measure, then iterate) |
| — | **Traffic / WAU.** Up (engaged 117 in 4.9 d) but far from 100 WAU; Challenge-dependent. **No outreach** (10-14). | **High** | Medium |
| — | **Go-live gate.** Realised-sales accuracy ×4 weeks + a drop day; **streak 0** after 63.1 and 54.7 MEDIUM. | **High** | Measurement first |

### Data completeness / accuracy / pricing

| # | Issue | Severity | Effort |
|---|---|---|---|
| 234 | FMV confidence labels are a 30-day sales count, not measured accuracy; one segment's relabel computed, deferred "until after the gate" — a premise the reset weakens. | **Med–High (open)** | Decision + relabel |
| 190 | Pre-2023 custodial opens / transfer hops — 102,800 hop rows staged 12-13; cost-attribution rule is Trevor's decision. | Med (open, decision) | Decision, then a guarded write |
| 263 | Binder Sold tab cannot say what a buyer pulled from a pack opened before 2025-10-14 (18,564 TS + 3,375 AD); Dune run scheduled today. | Med (open, in motion) | Dune `PackNFT.Revealed` |
| 261 | Acquisition DATE for held moments with no acquisition row; needs chain history; not restarted since the reset. | Med (open, narrowed) | Dune lane |
| 264 | Top Shot wrong-base parallels; one Moment left; check scheduled 12-15. | Low (partial) | Dune mint-event read |
| 262 | NFL All Day placeholder plays — residue only; 9 rows stay NULL by rule. | Low (open by index; closable) | None |
| 66 | Zero external links; held on the gate pass + drop day. | Med | Off-platform (not code) |

### Platform / provider / product-decision

| # | Issue | Severity | Effort |
|---|---|---|---|
| 266 | ISR-cached entity pages could bake in a degraded panel; fixed 12-07 with a last-good cache, set-activity read rewritten 12-13; verifying. | Low (fixed, verifying) | Close after a clean 24–48 h |

### Security / operator

| # | Issue | Severity | Effort |
|---|---|---|---|
| 60 | Cannot revoke anon/authenticated from net/cron schemas; needs Supabase support. | Low–Med | External |
| 34 | Sentry dark (beacon is the detector; 1 row / 24 h). | Med | Decided (no spend) |

### Tech debt / refactor

| # | Issue | Severity | Effort |
|---|---|---|---|
| 14 / 10 | Monolith page refactor (shelved) — re-measured: DashboardClient **3,486**, SniperClient **2,403**, CollectionTabClient **2,195**, CollectionAnalyticsClient **2,118**, MarketClient **1,429**; `lib/sitemap-data.ts` **1,545** (acknowledged, not scheduled). | Low–Medium | Large |

### Stalled / scaffolded + deferred hardening

- Cart / Trade Hub / Gifting — **DELETED, verified still absent**.
- Deferred hardening (intentional, carried): `user_achievements` + `watchlist_items` still on `owner_key` (text); `buildTopshotPoolPayload` fabricated-divisor (latent, no live caller); `INGEST_SECRET_TOKEN` rotation owed.
- **Not a bug, recorded so nobody builds on it (12-10):** `user_profiles.wallet_saved_at` and `.wallet_address` are empty on every profile and nothing reads them; "has a wallet" is a row in `saved_wallets`.

### Architecture notes worth tracking

- **A third-party API's terms are a caller constraint** (12-13): the gacha board had to come down the day it shipped. Check terms before building on a provider API; chain data is the safe source.
- **A pg_cron job run as `postgres` is cut at ~120 s; `cron_heavy` has a 600 s budget** — the gate job needed the move (166 s this week). The All Day accuracy job (829) still runs as `postgres`; its last run took 16 s, so there is no pressure yet.
- **ISR window length is now a cost lever as well as a freshness one** (600 → 1800 s on entity and analytics pages).
- **A long weekly maintenance run starves its neighbours:** the Sunday wmc prune killed two other jobs on 12-13 and now runs as a daily 120 s slice.
- Carried: two collection vocabularies and two confidence vocabularies; a new URL shape on a public route is proxy-gated until `proxy.ts` says otherwise; eight-plus caller sources are invisible to a repo grep; Supabase compute is LARGE since 09-20.

---

## 4. Prioritized next actions — **canonical**

`CLAUDE.md` points at **`docs/strategy/roadmap-2026-10-17.md`** (canonical; accuracy-is-the-gate), with **`docs/strategy/go-live-2026-09.md`** and the **11-22 gate redefinition**:

| Phase | Action | Status |
|---|---|---|
| Gate | **Top Shot realised-sales accuracy: HIGH+MED each ≥ 70 % within ±25 % for 4 consecutive weeks + a drop day ≥ 70 % + M3–M11.** | **Streak 0.** 11-09 ✓ · 11-16 ✓ · 11-23 ✓ · 11-30 ✗ (76.4 / 63.1) · 12-07 ✗ (71.8 / 54.7). Earliest pass: four more Monday reads. |
| Go-live | **M1–M11 bars.** | Latency/beacon/mobile bars met in prior cycles; accuracy regressed; demand is the binding bar. |
| 1 | **Prove the product with real users — 100+ WAU; no outreach (10-14); no paid tier before then.** | **Open — the critical path. Acquisition up, a Challenge live, retention unproven (1 of 6 returned).** |
| 2 | Cost / latency / saturation levers. | DB 65–69 GB (+2.7 GB/week, not a leak); Vercel ISR-write cost addressed 12-13; timeout kills 0 on the last night. |
| 3 | Durable debt. | #267 closed; #266 fixed/verifying; Dune lanes moving again (#190 staged, #263 today, #264 12-15). |
| 4 | Chain / collections, readiness-gated. | Heavy week across Panini, Candy, UFC, MFL, BALLERZ; sealed TCG (admin) and gacha (on-chain only, unpublished) are new and sit outside the gate. |

**Standing guardrails:** no paywall/Stripe until 100+ WAU; no infra spend pre-revenue; **no outreach** (10-14); verify pages by rendered DOM, not HTTP 200; enumerate every caller before gating a route; FMV confidence tiers stay internal.

**Housekeeping still outstanding:** run the paired naive read for gate week 12-07; open or top up the 3J reward drop after 6 PM PT; decide #190's cost-attribution slices; read the 12-18 alert-prompt result; give verdicts on the health check's stale-queue items; close #266 and #262 if their reads stay clean; finish the secret-rotation tiers + S1/S3/S6 + C2 + #22; watch the Panini vacuum job and `health_check()`'s budget.

---

## 5. In-code TODO inventory

A first-hand scan over tracked non-docs source (`git grep -nE '\b(TODO|FIXME|HACK|XXX)\b'` across `*.{ts,tsx,js,jsx,mjs,cjs,sql,toml,css}`, excluding `docs/` and `vendor/`; **8,728** such files, 8,991 tracked non-docs files of any type) found **6 match lines, none actionable** — the same six as last week. (TODO 5 lines; XXX 2 occurrences on one line = the format literal; FIXME 0; HACK 0.) A second pass over every other non-Markdown file type outside `docs/` and `vendor/` found 0.

### 5a. Narrative / resolved-work references + the format-literal false positive (6 lines)

- `app/api/rtr/lock-roi/route.ts:38` — "v2 folds in the two signals the v1 TODO called out — TIER and SERIAL" (describes resolved work).
- `lib/chains/solana/normalize.ts:49` — "It was previously held as a TODO placeholder…" (resolved).
- `lib/format.ts:6` — the `"$X,XXX.XX" / "-$X,XXX.XX"` format doc comment; `XXX` is a format-string literal (twice), the false positive the task names.
- `lib/rtr-lock-roi-weights.ts:7` — "resolves the standing 'calibrate the absolute curve' TODO…" (resolved).
- `supabase/migrations/20260713050000_audit_20260713_wmc_team_name_denorm.sql:4` — "Motivation (was a TODO in components/collection/CollectionMomentTable.tsx):" (shipped; past tense).
- `supabase/migrations/20260919173527_panini_bridge_candidates_shows_exactly_what_p1_would_write_and_writes_nothing.sql:30` — "each is a pre-flip decision, **not a TODO**" (explicitly not a marker).

> **Net change since last week:** none. Live application code has **zero actionable** TODO/FIXME/HACK/XXX markers after 710 commits. Open work in this repo is tracked in the register, the ledger and the handoffs, not in code comments.

---

## 6. Resolved / no action needed

Verified against the register STATUS INDEX, the 12-14 overnight metrics and handoff, and the 12-10 / 12-14 reviews:

**Newly resolved / closed / decided since last week (2026-12-07 → 2026-12-14):**
- **#267** — Helius DAS `429 max usage`: **RESOLVED 12-09 ~4:25 PM PT.** Dashboard read 12-08: Free plan, 1,000,000 / 1,000,000 credits, service halted, cycle Nov 9 → Dec 9; `getAssetsByGroup` was 95.9 % of use. After the reset the first full day used ~16.2K credits (1,622 DAS calls), about 490K a cycle, inside 1M — no plan change. One wallet-refresh defect surfaced with the allowance back and was fixed the same morning (`.in()` chunk 500 → 150).
- **#266** — ISR entity-page degraded panels: **FIXED 12-07** (last-good data cache), read tail fixed 12-13; verifying, not yet closed.
- **#262** — All Day placeholder plays: reduced to **residue only 12-11** (issuance ended; 3 editions dated; 9 stay NULL by rule).
- **Gate job 828** — replaced by **jobid 986 under `cron_heavy`** (12-07, migration `20261207151100`); ran clean today in 166 s.
- **Last week's `pack-index-mints` re-check and the container-recipe trust breach** — the box/case recipe seeder shipped and verified 12-07; the trust list reads 0 breaches.
- **Sunday wmc prune** — superseded by a daily 120 s slice (jobid 1024, `20261214062158`).
- **Proposal F2** (link edition pages to account-value) — withdrawn 12-11 on the Search Console read.

**Note on churn:** the register stayed at 265 numbered items (newest #267), closed rose 256 → 257, and open+partial fell **9 → 8**. By substance it is closer to 6: #262 and #266 are both awaiting a close rather than work.

---

## 7. Suggested sequence

A pragmatic order under **accuracy-is-the-gate** + the redefined go-live bars (outreach off, gate 100+ WAU). Suggestions, not instructions:

1. **Measure the gate miss before touching a price.** Run the paired published-vs-naive read on week 12-07's MEDIUM sales (the 12-07 method). If naive fell with it again, the gate is being scored through a sub-$10 sell-off and the question becomes whether the gate's own definition (a ≥ 1-day-old snapshot on sub-dollar editions) is measuring the estimator; if naive recovered and published did not, start with the sub-$1 WNBA editions and the 12-12 offer-lift change.
2. **Close out 3J today and read its funnel.** Open the reward drop (or top up) after 6 PM PT, then use the 6:10 PM read to decide the next Challenge's date — it is the only lever that has moved daily users twice.
3. **Read the retention test on 12-18.** The first-session alert prompt is the one shipped change aimed at "nobody came back". If it is ignored again, the offer is the problem, not the timing.
4. **Give the #190 decision.** 4,985 priced rows worth $162,662 are staged; a narrow first slice (one-wallet senders, priced kinds only) is the low-risk option.
5. **Let the scheduled Dune reads land** (#263 today, #264 12-15), restart #261, and close #266 / #262 on clean reads.
6. **Operator tail before any marketing:** secret-rotation tiers, S1/S3/S6, C2 postal address, #22.
7. **Keep an eye on spend and budgets:** Vercel ISR writes after the window change, DB growth (+2.7 GB/week), the Panini vacuum job, `health_check()`.

---

## 8. Notes from verification

- **Environment.** Cloud clone at `/home/claude/rip-packs-city`, pulled and level with `origin/main` at HEAD `79b3bf7805` (Claude, 2026-12-14 1:06 AM PT). No laptop access; no `docs/FREEZE.md`. Shell clock PST; DB `now()` agreed (3:08 AM PT at the first read).
- **Commits:** **710** via `git log --since='2026-12-07 03:00'` (author names as git records them: Claude 616, Trevor 71, rpc-daytime-monitor 19, jamesdillonbond 3, rpc-migration-autorecover[bot] 1). Ledger: 1,354 `^### ` headings in the file, 331 dated 12-07 → 12-14.
- **Counts measured this run:** CI = **21** jobs under `jobs:` in `.github/workflows/ci.yml`. DB-invariant tests = **336** (`ls supabase/tests/*.sql`). `app/insights/*/` = **53** dirs, 55 `page.tsx` (46 dirs at last week's commit `f98ec349`; the seven additions are named in §2.2). Monoliths (`wc -l`): 3,486 / 2,403 / 2,195 / 2,118 / 1,429; `lib/sitemap-data.ts` 1,545. Tracked non-docs files 8,991 (8,728 with the scanned extensions). ⚠ Last week's "8,380" was not labelled with its method, so the two are not directly comparable.
- **The gate, first-hand (Supabase `execute_sql`, read-only, 3:08 → 3:42 AM PT):** `fmv_accuracy_weekly` joined to `collections.slug = 'nba_top_shot'`, roll-up `sum(within_25_pct·n)/sum(n)` per week and label. The 12-07 row was absent at 3:08 and 3:39 AM PT (job 986 `running` from 3:37:00) and present at 3:42 AM PT (`computed_at` 3:37 AM PT; job `succeeded`, 166 s, "1 row"). Rows for 11-09 … 11-30 reproduce last week's figures exactly. Age and price-band splits for 12-07 are from the same table.
- **Live metrics** are from the 12-14 ~1:05 AM PT overnight pass (`metrics-latest.json`, handoff) and the ~12:35 AM PT weekly health check, not re-measured here except DB size (65,252 MB at 3:08 AM PT; 65,355 MB at 3:39 AM PT). The health check itself states it took one reading (the Sunday prune as the cause of two job kills) from the ledger rather than measuring it.
- **Demand figures** are from the 12-10 review and the 3J thread handoff (Project docs), dated samples; not re-run. The 12-10 column is 4.9 days against a 7-day comparison week. No full-week WAU figure for 12-07 → 12-13 exists in the sources read, so none is stated.
- **Register:** the STATUS INDEX line and the eight open/partial rows were read from the file; changes since `f98ec349` were diffed item by item (#190 gained the step-3 block; #262, #266, #267 changed status). ⚠ **Index vs item glyphs:** the index lists #262 and #266 as 🟡 open while the items open with 🟢 "RESIDUE ONLY" and 🟠 "FIXED, verifying"; the index is derived from the first words, so this is a classification gap, not a contradiction.
- **Cited paths spot-checked.** Every backticked repo path in the eight open/partial items resolves. Also resolve: `docs/strategy/{roadmap-2026-10-17,go-live-2026-09,strategy-2026-11-22}.md`, `docs/strategy/features/gacha-and-vaulted-cards.md`, `docs/strategy/seo-2026-09-06-search-console-read.md`, `docs/reference/{known-issues-archive,architecture-notes,database,packs}.md`, `workers/dune-proxy`, `.github/workflows/workers-deploy.yml`, `docs/research/dune-rigged-custodial-opens-2026-09-29.sql`, `docs/integrations/dune-topshot-pack-reveals.sql`, `scripts/{allday-placeholder-plays-scan.mjs,demand-read.sql,gen-known-issues-index.mjs}`, `lib/{launch-flags,fmv-confidence,entity-section-rpc}.ts`, `lib/chains/solana/{core-chain,das}.ts`, `lib/candy/refresh-wallet.ts`, `__tests__/entity-section-last-good.test.ts`, `docs/audits/2026-11-04-ciso-security-audit.md`, `docs/operations/secret-rotation-plan-2026-11.md`. **Stale or non-repo references (carried):** #234 cites `docs/handoff-2026-11-04-*`, which lives under `docs/archive/handoffs/` (frozen history); `claude/…` paths cited by #264 and by this report are claude.ai Project docs, not repo files. **Stale by content, not by path:** #190's opening still names the `CLOUDFLARE_API_TOKEN` repo secret as the Trevor step, while its newest block shows the lane ran without it.
- **Deletions verified by absence (`test -e`):** `lib/cart`, `lib/trade-escrow`, `app/dashboard/trade-hub`, `app/dashboard/gift`, `lib/blazers-trivia.ts`, `docs/FREEZE.md`, `app/insights/gacha`. **Launch flags:** `lib/launch-flags.ts` `CANDY_MLB_PUBLIC = true`, `PANINI_PUBLIC = true`.
- **Not checked:** rendered pages, Vercel deploy state after 1:05 AM PT, the 5:54 AM PT prune run and the 10:23 AM PT Dune run (both after this report), X/Search Console.
- This report did **not** edit `CLAUDE.md` or any source file. The one change is this file, committed alone and pushed to `main`.

---

## 9. Known-issues reconciliation (verified 2026-12-14)

The register's generated STATUS INDEX reports **265 numbered items — 6 open · 2 partial · 257 closed**. ⛔ `closed`/`open` means the item *says* so — read its own date stamp.

| # | Issue | Index status | Verified status | Evidence |
|---|---|---|---|---|
| 190 | Pre-2023 custodial pack opens / transfer hops | 🟡 **open** | **Moved 12-13:** 102,800 hop rows staged, 4,985 priced ($162,662); nothing written; awaiting Trevor's cost-attribution call | known-issues #190 (step-3 block); ledger 12-13 6:10 PM PT |
| 234 | FMV confidence labels are a 30-d sales count | 🟡 **open** | Unchanged text; its "defer until after the gate" premise is weakened by two gate misses | known-issues #234; first-hand gate read |
| 261 | Acquisition DATE unprovable from our own tables | 🟡 **open** | Unchanged (narrowed 11-23); Dune reset landed, no run recorded | known-issues #261 |
| 262 | NFL All Day placeholder plays | 🟡 **open** | **RESIDUE ONLY 12-11** — issuance ended 05-13; 3 editions dated; 9 rows NULL by rule; closable | known-issues #262 |
| 263 | Binder Sold-tab pack-reveal history | 🟡 **open** | Unchanged; Dune run scheduled today 10:23 AM PT | known-issues #263 |
| 266 | ISR-cached entity/hub page serves a degraded panel | 🟡 **open** | **FIXED 12-07, verifying**; set-activity read rewritten 12-13; 0 timeout groups since | known-issues #266; overnight handoff 12-14 |
| 264 | Top Shot wrong-base parallels + phantom editions | 🟠 **partial** | Unchanged; one Moment left; check scheduled 12-15 | known-issues #264 |
| 66 | SEO / zero external links | 🟠 partial | Unchanged; held on the gate pass + drop day | known-issues #66 |
| 267 | Helius DAS 429 quota wall | ✅ closed | **CLOSED 12-09** — allowance reset, day-1 use ~16.2K credits, no plan change | known-issues #267; ledger 12-09 4:25 PM PT |

**Tally (per the register's own STATUS INDEX):** **265 numbered items — 6 open · 2 partial · 257 closed**, newest slot **#267**. Plus the go-live plan with the gate streak at **0** (wk 12-07 HIGH 71.8 / MEDIUM 54.7), the 3J Trophy Challenge closing today, sealed TCG (admin) and gacha (on-chain only) as new workstreams, **21-job CI**, **336 DB-invariant test files**, and **53 public `/insights` surfaces**.
