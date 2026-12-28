# Rip Packs City — Project Health Report

**Date:** 2026-12-28
**Compiled by:** Claude (Cowork cloud session, repo attached) — automated weekly run, unattended
**Sources:** `CLAUDE.md` + `docs/reference/known-issues.md` (generated STATUS INDEX, reading **266 numbered items — 4 open · 2 partial · 260 closed**, newest slot **#268**), the canonical forward plan `docs/strategy/roadmap-2026-10-17.md`, `docs/reference/roadmap-status.md` (one new block, 12-24 demand re-read), `docs/reference/architecture-notes.md`, `docs/handoff-2026-12-28-overnight-pass.md` (~1:01 AM PT), `docs/handoff-2026-12-23-evening-full-audit.md` (the week's main audit record and its open queue), `docs/handoff-2026-12-27-audit-thread-close.md`, `docs/overnight/focus.md`, `docs/overnight/ledger.md` (389 headings dated 12-21 → 12-28), the Project doc `claude/health-check-2026-12-28-week.md` (~12:35 AM PT), **first-hand read-only queries on the database, auth logs, Vercel billing and Resend delivery totals between 3:09 and 3:41 AM PT**, and first-hand shell scans over the cloud clone. Clone HEAD `42f3e5187`, 2026-12-28 1:04 AM PT, level with `origin/main` at the start of the run.
**Scope:** A single consolidated, themed view of open work — the numbered known-issue slots (`#0–#268`), the go-live framing, the prioritized actions, the overnight and audit queues, and the in-code marker inventory — with suggested severity, effort, and a recommended sequence.
**Prior report:** `PROJECT_HEALTH_2026-12-21.md` (7 days ago). This regeneration mirrors its structure. Thirty-three earlier reports (`_2026-12-14.md` … `_2026-05-22.md`) also live in `docs/health/`.

> **Biggest change since 2026-12-21 — the accuracy gate missed a fourth week, but by a hair (MEDIUM 69.7 % against 70), while signed-in members fell from 24 to 11.** The week shipped **951 commits** (448 the week before) and 389 ledger entries, nearly all from sessions Trevor directed; the nightly autonomous pass shipped 0 in 7 nights. Five things define the week. **(1) The gate.** Read first-hand at 3:41 AM PT, after the Monday job wrote it: week 12-21 landed **HIGH 84.8 % (n 5,671) ✓ / MEDIUM 69.7 % (n 10,710) ✗**. That is about 32 sales short of the bar, after 54.7 and 58.6. HIGH is the best in the run since 11-09. The streak stays at **0**. **(2) The owed comparison was run in this report.** For week 12-14, published prices scored 58.7 against 58.4 for a plain median of the last 5 sales, so that miss was the market again. One day (12-14) scored 36; without it the week reads 70.2. **(3) Members went quiet.** By the standard demand script, external signed-in members fell to **11** for the PT week 12-20 → 12-26, from 24 and 28; none appears after 12-25, and nobody has completed a new sign-in since 12-22 2:05 PM PT. The auth logs show no errors, so this reads as holiday quiet rather than a fault, but no completed sign-in proves it (§2.1). **(4) A crawler nearly tripled the Vercel bill for two days and it is back to normal:** $27.27 (12-25) → $22.66 (12-26) → **$7.78** (12-27). **(5) #266's fix was withdrawn on purpose on 12-26** to cut cost, while the register still heads the item "FIXED, verifying".

> **⏰ Dated risk this week: Thu 12-31, 4:00 PM PT.** `sales`, `fmv_snapshots` and `price_snapshots` roll into their 2027 partitions (year boundaries are UTC). The audit found and fixed the known gaps (indexes, a trigger, eleven functions, then the last two readers on 12-26). A scheduled check runs that evening. Nothing further is known to be broken; anything missed would go quiet rather than fail loudly.

> **Overnight reality — GREEN, idle all week.** The 12-28 ~1:01 AM PT pass shipped nothing: security arrays empty ×4, 0 stalled pipelines, **trust 44/44**, statement-timeout kills 8 in 24 h (22 a week ago). Seven nights ran; all shipped 0, mostly because attended sessions were still pushing. Its own queue holds 8 items, none broken for users; the audit's separate queue is in §2.6.

> **Traction reality — more visits, fewer members.** Script week 12-20 → 12-26 (PT): engaged browsers **122** (114 the week before), external signed-in members **11** (24), signups **2** (5; one of the two never confirmed), wallet look-ups 14 by 10 browsers (28 by 16), Google visits 58 (20; 56 of them one-page), concierge 7 messages in 5 sessions (1), challenge cases 0 (8). **No Challenge is live.** ⚠ Vercel request and page-view counts from 12-24 2:00 PM PT to 12-27 are mostly one crawler and are not people. The user gate is **100 WAU**; outreach stays off (10-14).

> **Accuracy gate.** `fmv_accuracy_weekly`, within ±25 %, Top Shot, HIGH / MEDIUM: 11-09 80.1 / 74.1 ✓ · 11-16 83.3 / 73.1 ✓ · 11-23 82.2 / 73.3 ✓ · 11-30 76.4 / 63.1 ✗ · 12-07 71.8 / 54.7 ✗ · 12-14 71.1 / 58.6 ✗ · **12-21 84.8 / 69.7 ✗**.

> **Cost / storage.** Database **71.6 GB at 3:09 AM PT** first-hand (70.5 GB at the same hour a week ago, **+1.1 GB**; last week's rise was +5.3). It peaks near 1 AM: 75.7 GB at tonight's pass, 78.1 GB on 12-26. Vercel: daily bill above; the plan's included request allowance for this billing month ran out on 12-24, so requests are charged until 1-13 whoever makes them.

> **Platform context.** `/sealed` (sealed TCG) is **public since 12-21 ~10:02 AM PT**. **UFC Strike on Aptos** moved off the failing full census onto a change feed (12-24). **Dune is still paused until 1-13 4 PM PT.** Pinnacle burns, Panini Challenges and Crafting, MFL alerts and the Top Shot rewards store are new. Panini editions 78,145. **Flowty stays RETIRED.** **MFL + BALLERZ stay LIVE.**

> This is a snapshot. `CLAUDE.md` + `docs/reference/known-issues.md` are the source of truth for project memory; `docs/overnight/` for what shipped; `docs/strategy/roadmap-2026-10-17.md` for the plan. **Severity and effort tags throughout are suggestions, not gospel.**

> **Report location stays clean.** All reports live in `docs/health/`; the repo root holds none (verified this run).

---

## 1. At a glance

| Bucket | Count | Notes |
|---|---|---|
| Known-issue slots tracked | **#0–#268** | **266 numbered items — 4 open · 2 partial · 260 closed.** Identical to last week: no slot opened, none closed. See §9. |
| Known issues — resolved/closed since last week | **0** | Work this week was tracked in the audit handoff's own numbered queue, not the register. See §6. |
| Known issues — open / partial | **6** | Open by index: #190, #234, #262, #266. Partial: #66, #264. Only #265 (closed; a rate note) and #266 changed text. — §3 / §9 |
| Known issues — 🚨 live trust breach | **0** | 12-28 pass: 44/44 arms ok; security vector all `[]`; sanity flags 0. — §2.4 |
| Known issues — needs Trevor | **several** | 5 health-check verdicts; audit items 3, 11, 17, 18, 23, 58; Support ticket SU-604983 to link; #190's cost rule; secret rotation, S1/S3/S6, C2, #22. — §2.6 |
| Removed from the tree by decision | 3 | Cart, Trade Hub, Gifting — verified still absent. |
| Go-live plan | **M1–M11 + B1–B5** | Top Shot = HIGH and MEDIUM each ≥ 70 % for 4 straight weeks + a drop day. **Streak 0.** — §2.3 |
| Commits since last report | **951** | `git log --since` 12-21 3:10 AM PT. Claude 926, rpc-daytime-monitor 19, Trevor 4, rpc-migration-autorecover[bot] 2. |
| Accuracy — the gate | **wk 12-21** | **HIGH 84.8 (n 5,671) / MEDIUM 69.7 (n 10,710) ✗** — first-hand. — §2.3 |
| Accuracy — 7-day backtest (overnight) | **a different instrument** | Top Shot published ratio **0.967**, abs. error 13.0 %; naive last-3 1.000, 11.8 %. Last week 0.900 vs 0.944: the gap narrowed from 0.044 to 0.033. — §2.3 |
| Demand | **members quiet** | 122 engaged browsers, 11 signed-in, 2 signups. Gate **100+ WAU**; no outreach. — §2.1 |
| Open operational items | **8 overnight + 23 audit** | Audit: 4 at P2 and 13 at P3 for Claude Code; 6 for Trevor. — §2.6 |
| In-code TODO markers | **0 actionable** | 6 match lines in **9,685** scanned files, all narrative or false-positive. Identical to last week. — §5 |
| Test / DB-invariant pins | **380 `supabase/tests/*.sql`** | +40 vs last week. |
| CI jobs (ci.yml) | **21** | Unchanged. |
| Public `/insights` surfaces | **62 dirs** | +6: `allday-big-weeks`, `allday-playoff-race`, `mfl-player-prices`, `pinnacle-burns`, `pinnacle-set-locks`, `topshot-rewards-store`. 65 `page.tsx`. ⚠ A directory is not proof of a live board. |
| Active revenue-blocking items | 0 | By decision — monetization tabled until 100+ WAU. |

**Health read:** The platform is running well: no trust breaches, timeout kills down again, database growth slowed to about a fifth of last week's, and the bill is back under its earlier level after a crawler episode. Accuracy recovered almost fully: HIGH is at 84.8 and MEDIUM missed by a third of a point, with each of the last four days of the week above 73. The weak spot is people: signed-in members roughly halved in a holiday week with no Challenge, and the first-alert card still has no clicks (29 shows, 19 members, since 12-11). The week's very large output went mostly to new collection surfaces and reliability, which do not directly move the two gate numbers.

### Themes

| Theme | Items |
|---|---|
| **Launch / activation (critical path)** | 11 signed-in members (24); no completed sign-in since 12-22; first-alert card 29 shows / 0 clicks / 0 new alerts. (§2.1) |
| **Accuracy gate** | wk 12-21 84.8 / 69.7 ✗; wk 12-14 now shown to be market. (§2.3) |
| **Year rollover** | Thu 12-31 4:00 PM PT; known gaps fixed, check scheduled. (§2.5) |
| **Crawler and page cost** | $27.27 → $7.78 a day; catalogue pages moved from ISR to the CDN; link prefetches cut. (§2.5) |
| **#266 fix withdrawn** | Last-good copies removed 12-26 for cost; a failed panel now shows as failed for 30–60 min. (§2.2) |
| **Security** | Five account tables were writable by any signed-in member through the public API; closed 12-23. (§2.4) |
| **New surfaces** | `/sealed` public, Pinnacle burns, Panini Challenges/Crafting, MFL alerts, rewards store, physical-card scanner (preview). (§2.8) |
| **Slow reads** | Analytics tab, Sales Analytics long windows, held-pack value for heavy wallets. (§2.6) |
| **Tech debt** | DashboardClient **3,500** / SniperClient **2,455** / CollectionTabClient **2,239** / CollectionAnalyticsClient **2,161** / MarketClient **1,524**; `lib/sitemap-data.ts` **1,701**. (§3) |

---

## 2. Critical path — start here

Go-live is **operationally done** (public + self-serve). The plan is **`docs/strategy/roadmap-2026-10-17.md`** plus **`docs/strategy/go-live-2026-09.md`**, as amended by the 11-22 strategy read. The binding user bar is **100+ WAU**; **no paid tier is shown or considered before then**; **outreach is off** (Trevor, 10-14).

### 2.1 Launch + activation — members went quiet — `Severity: High · Effort: Medium`

**Demand, by `scripts/demand-read.sql`** (first three columns from the 12-24 roadmap-status block and earlier; the last run first-hand for this report, params 12-20 08:00 → 12-27 08:00 UTC):

| PT week | 11-29 → 12-05 | 12-06 → 12-12 | 12-13 → 12-19 | **12-20 → 12-26** |
|---|---:|---:|---:|---:|
| Engaged browsers | 78 | 174 | 114 | **122** |
| External signed-in members | 12 | 28 | 24 | **11** |
| Signups (minus internal) | 3 | 9 | 5 | **2** |
| Google visits | 26 | 81 | 20 | **58** (56 one-page) |
| Wallet look-ups (browsers) | — | 48 (19) | 28 (16) | **14 (10)** |
| Challenge cases created | — | 13 | 8 | **0** |
| Concierge messages (sessions) | 4 (3) | 8 (7) | 1 (1) | **7 (5)** |
| Crawler-burst visits excluded | — | 366 | 3,189 | **4,225** |

- **Is sign-in broken? No evidence of it, but no proof that it works either.** External members with any activity, by PT day: 6 (12-20), 3, 3, 1, 0, 1, 0, 0 (12-27). The fall starts before the 12-23 permission changes and the 12-27 sign-in check change, so neither explains it. In the 24 h to 3:20 AM PT the auth service answered 20 of 20 token refreshes and 546 of 546 user reads with 200, and internal accounts stayed active on every day through 12-27. What is missing is a positive control: the last completed new sign-in by anyone was **12-22 2:05 PM PT**. The one signup since (12-26 12:08 AM PT) was sent a link and never confirmed; Resend shows one bounced email that day, which was not matched to that account. **One sign-in with a fresh email address settles it.**
- **First-alert card:** since 12-11, 29 shows to 19 members, 0 clicks, 0 alert subscriptions created (17 in total). The last show was 12-21 10:47 PM PT. Same conclusion as last week: the offer, not the timing. Nothing has replaced it.
- **External accounts:** 83 in total, 2 created since the last report.
- **7-day counts from the health check:** outbound clicks 25 (7) but from 3 sessions; email subscribers 84 (+1); rewards economy unchanged for a fourth week.
- **Search Console:** the Ballerz sitemap read found 42 of 9,902 pages indexed and no defect (12-27).
- **Shipped toward visitors:** a three-round phone design pass (12-25 → 12-26), a site menu on phones, search fixes, and the welcome tour can be replayed.

### 2.2 Public intelligence surfaces — 62 dirs — `Severity: Low · context`

Six new directories (§1). **#266 changed meaning on 12-26.** Its fix kept a last-good copy of each entity-page section. Vercel began billing those copies on 12-22 and only 11.3 % of lookups found one, so Trevor approved removing them ("Ship all three"). A section whose read fails now says so for the page's 30 or 60 minutes. That is the item's original option (a), accepted for cost. The body records this; the headline and the index do not. Suggested: close it as accepted, or re-title it. If it needs solving again, the item names the route: a stored table refreshed by one job.

### 2.3 Data-intelligence — the gate — `Severity: High for the gate, Medium otherwise · Effort: mixed`

| Week (PT) | HIGH within ±25 % | MEDIUM within ±25 % | Met? |
|---|---|---|---|
| 11-23 | 82.2 (n 5,996) | 73.3 (n 10,269) | ✓ |
| 11-30 | 76.4 (n 7,625) | 63.1 (n 11,369) | ✗ |
| 12-07 | 71.8 (n 7,963) | 54.7 (n 14,188) | ✗ |
| 12-14 | 71.1 (n 11,540) | 58.6 (n 17,709) | ✗ |
| **12-21** | **84.8 (n 5,671)** | **69.7 (n 10,710)** | **✗** |

- **Four misses, but the direction is up.** MEDIUM needed 7,497 hits and had 7,465 (counted in the paired read below, which has the same 10,710 sales). By sale day it read 62.5, 66.5, 67.9 (12-21 → 12-23), then 74.1, 75.0, 75.1, 73.7 (12-24 → 12-27). If that level holds, next week passes; that is a projection, not a result.
- **By last-sale age (MEDIUM):** ≤ 7 d 69.6 (n 8,861), 8–30 d 70.0 (n 1,820), 31–90 d 77.8 (n 27). **By price band:** < $10 69.7 (n 10,249), $10–50 65.9 (n 364), $50–200 80.0 (n 90), $200+ 85.7 (n 7). Other labels: LOW 56.5 (n 2,473), ASK_ONLY 60.4 (n 227).
- **One day stands out:** on 12-21 published MEDIUM scored 62.5 against 67.0 for naive (n 2,244), the only day in the two weeks where published trailed by more than 1 point. Not investigated. It is worth about 100 sales, more than the 32 the week missed by.

**The paired read (run for this report, read-only, ~3:13 AM PT).** Same rules as the gate table (snapshot at least a day before the sale, serial above 25), with a median of the edition's last 5 sales in 30 days beside it. It reproduces the stored week 12-14 to within 0.2 points (71.1 / 58.8 here against 71.1 / 58.6).

| Week · label | Paired n | Published | Naive last-5 |
|---|---:|---:|---:|
| 12-14 HIGH | 11,549 | 71.1 | 70.6 |
| 12-14 MEDIUM | 17,652 | 58.7 | 58.4 |
| — MEDIUM, sale under $2 | 14,343 | 61.6 | 60.8 |
| — MEDIUM, sale $2–10 | 2,739 | 44.8 | 45.9 |
| — MEDIUM, sale $10–50 | 498 | 52.0 | 53.6 |
| 12-21 HIGH | 5,671 | 84.8 | 84.3 |
| 12-21 MEDIUM | 10,681 | 69.7 | 68.8 |
| — MEDIUM, sale under $2 | 7,680 | 73.6 | 72.4 |
| — MEDIUM, sale $2–10 | 2,544 | 57.9 | 58.2 |
| — MEDIUM, sale $10–50 | 361 | 66.2 | 65.7 |

- **Week 12-14 was the market.** Published and naive fell together. MEDIUM on 12-14 alone scored 36.0 (naive 36.6) on 5,937 sales, a third of the week. Without that day: MEDIUM 70.2, HIGH 84.3.
- **The $2–10 cell answers the watch open since 12-18.** Published trails naive by 1.1 points in week 12-14 and 0.3 in week 12-21. That is a narrowing gap, not a defect, so the overnight item can close. But $2–10 is the weakest MEDIUM band for both methods, and it is what holds MEDIUM near the bar.
- **One cell to watch: sales of $50 and up.** Published trailed naive in HIGH both weeks (75.0 vs 92.2 on n 128; 80.2 vs 86.5 on n 111) and in MEDIUM in week 12-14 (59.7 vs 77.8 on n 72), then led in week 12-21 (80.2 vs 77.1 on n 96). Small samples; most of the HIGH gap is the single day 12-14 (20 vs 40 hits of 43).
- **Last week's backtest question is settled:** published 0.900 against naive 0.944 was the burst days in the window. It reads 0.967 against 1.000 now.
- **`#234` (OPEN, relabel deferred)** — unchanged. Its "after the gate" condition is worth restating as a date.
- **`#190` (OPEN)** — unchanged; 102,800 hop rows await Trevor's cost rule. **`#264` (PARTIAL)** — next check Sun 2-14. **`#262`** — residue only, closable. **`#66` (PARTIAL)** — outreach waits on the gate.
- **All Day** published 0.889 / 20.0 % error against naive 0.867 / 24.0 %: ahead of naive. The health check suggests closing that watch.
- **HIGH+MEDIUM editions (12-28 pass, vs 12-21):** Panini 32,253 (30,875), Top Shot 7,609 (7,603), All Day 1,701 (1,679), Pinnacle 1,226 (934), Candy 151 (187), Golazos 9 (9), UFC 0.

### 2.4 Security, confidentiality + test infrastructure — `Severity: Low–Medium · Effort: mostly landed`

- **Scans clean** on the 12-28 pass and the health check; trust 44/44.
- **Closed 12-23 5:41 PM PT:** five account tables were writable straight through the public API by any signed-in member; the unused write access was removed, and `check_member_write_surface()` now guards it. Trevor is asked to read that change (audit item 3).
- **Also closed:** `/api/smoke-test` now needs the scheduler's token (12-26); hand-rolled token compares banned under `app/`; `/admin` pages are `noindex`; Dependabot #43 (high) and #45 (medium) patched 12-22.
- **Still open (audit item 4, P2):** `/api/ufc-wallet-scan` POST and `/api/allday-pack-ev` POST are reachable by any signed-in account, and six edge functions run with no secret check if their secret is unset.
- **Operator queue unchanged:** secret-rotation tiers, S1/S3/S6 console tokens, C2 postal address, #22 Dapper session. **`#60`** carried. CISO re-audit due 2027-02-04.
- **Tests and CI:** 380 DB-invariant files (+40), 21 CI jobs. `main` went red several times on 12-24 and 12-25 while several sessions pushed at once; each was fixed.

### 2.5 Automation, cost and hygiene — `Severity: Low–Medium · Effort: ongoing`

- **⏰ Year rollover, Thu 12-31 4:00 PM PT.** 2027 partitions have the 2026 indexes, trigger and vacuum settings. A follow-up on 12-26 moved the early-access check and the First-Mint board to the parent table and dropped two unused functions. The check task has the repository, database and Vercel attached but has not run yet.
- **The MFL crawl.** From 12-24 2:00 PM PT one browser signature opened MFL player pages at 46 to 57 a minute. A firewall challenge on 12-26 stopped one network; the crawl returned from 19 others that afternoon, and was not running on 12-27 morning. The larger saving was our own: a crawled page view cost 66 requests, mostly footer link prefetches, and costs about 5 now.
- **Page cost.** Catalogue pages left ISR for the CDN on 12-26; Panini squeeze rebuilds hourly. Daily bill, first-hand (PT days): 12-25 $27.27, 12-26 $22.66, 12-27 **$7.78** (≈ $10 a day before the crawl). The latest day may still settle.
- **Dashboards.** Twelve artifacts deleted on Trevor's word; `rpc-live-health` and `rpc-deploys-and-cost` remain.
- **`#34`** (Sentry dark, no spend) stands.

### 2.6 Operational queues — `Severity: Low–Medium (mixed) · Effort: mixed`

| Item | Issue | Suggested severity | Notes |
|---|---|---|---|
| **Sign-in positive control** | No completed new sign-in since 12-22. | Med (Trevor, 2 minutes) | §2.1. Pairs with audit Cowork item 1 (walk the site as a new member). |
| **Market pages: "below FMV"** (audit 23) | On Golazos, Pinnacle, Candy and Panini Market no listing can read below FMV, yet three controls offer it; Panini shows two FMVs for one card. | Med (Trevor) | A pricing-display decision. |
| **Analytics under load** (audit 5, 25, 28) | Year and all-time Sales Analytics time out; the tab is slow when cold. | Med (Claude Code) | First steps shipped 12-24 → 12-25. |
| **Shared-secret routes** (audit 4) | §2.4. | Med (Claude Code) | Two routes + six edge functions. |
| **Pipelines over 50 failures/week** | `atlas-pack-market` ~530, `topshot-store-sales` 105 (new 12-24). 61 and 74 in the last 24 h, first-hand. | Low (upstream refusals) | Both still write. A refused single request should not count as a failed run. |
| **Held-pack value** (audit 59) | 20 s ceiling on wallets with thousands of opened packs; the saved figure answers at 5 s since 12-27. | Low–Med | First step: read the plan. |
| **MFL crawl** (audit 58) | Firewall rule covers one network. | Low while quiet (Trevor) | P1 only if it returns. |
| **`get_wallet_tc_report`**, **`candy/property-board`** | Not in tonight's error groups. | Low | Close if still absent. |
| **Health-check verdicts** | Five stale items: Support ticket (re-date 1-4), plan usage (decline), Top Shot $2–10 (**answered in §2.3**), All Day vs naive (decline), wmc prune backlog (re-date 1-4). | Low (Trevor) | |
| **Supabase Support** | Ticket SU-604983 sent 12-19, only auto-replies; needs linking to the account. | Low (Trevor) | The overnight queue still says "question to send"; that is out of date. |
| **`health_check()` timeout** | Third week. | Low | `rpc_ops_snapshot()` is used instead. |
| **Dune** | Paused to 1-13; nothing confirmed to unpause it. | Low | §2.8 gacha depends on it. |
| **Secret rotation + S1/S3/S6 + C2 + #22** | Operator items. | Med (operator) | Before any marketing. |

Remaining audit items: Trevor 3, 11, 17, 18; Claude Code P3 6, 7, 9, 10, 12, 14, 15, 19, 24, 27, 29, 33. Full text in `docs/handoff-2026-12-23-evening-full-audit.md`, "Queued for Trevor / Claude Code".

### 2.7 Pack EV / pack-viz — `Severity: Low–Medium · Effort: upstream-blocked`

Packs / stale over 3 days (health check): Top Shot **2,097 / 181**, All Day **3,157 / 242** (281), Golazos 211 / 54, Pinnacle 106 / 9. All have fresh snapshots. This week: Pinnacle packs use the published odds, sealed Candy and DC packs got contents and odds, and pack pages say when a supply count could not be checked.

### 2.8 New surfaces — `Severity: Low (shipped) · Effort: landed`

- **`/sealed` (public 12-21):** product and set pages, price history, search, "Below MSRP" and "Moving" views. Opened for One Piece, Riftbound, Magic and Lorcana; Pokémon followed the same day once products with no US price left its bar.
- **Physical cards:** a phone card scanner with photo reading, sealed products owned, Japanese Pokémon. The scanner is preview-only for Trevor's account.
- **Disney Pinnacle:** burns read from chain, set-lock board, burned pins no longer counted as held. Two date errors were caught and fixed (draw close 12-29, not 1-4; Muppets dates withdrawn).
- **Panini:** Challenges and Crafting, browse bar, line pages. **MFL:** price, rating and squad alerts, Clubs and Packs. **Ballerz:** stats, traits, team pages, head to head. **UFC Strike:** Aptos change feed, top owners, alerts. **NFL All Day:** Big Weeks, playoff race. **Top Shot:** rewards store, auctions, tonight's games with your Moments.
- **Vaulted-card gacha (public, not refreshing).** ⚠ `gacha_onchain_cohorts` still holds the same **1,332 rows** with pulls to **12-07** (first-hand). It is three weeks old and cannot move until after 1-13. Whether the page states its date was not checked, for a second week.

### 2.9 Read-only product pivot — carried — `Severity: n/a (landed)`

Cart, Trade Hub and Gifting remain deleted, verified by absence. The product is read-only except admin giveaway delivery and the no-custody Trade Room (`/trades`).

---

## 3. Known issues — by theme

Severity/effort are suggestions. "#" = the item number in `docs/reference/known-issues.md`. **§9 has verified status.**

### Launch / activation

| # | Issue | Severity | Effort |
|---|---|---|---|
| — | **Retention.** First-alert card: 29 shows, 0 clicks since 12-11. Nothing has replaced it. | **High** | Medium |
| — | **Members / WAU.** 11 signed-in (24); no live Challenge; no outreach. | **High** | Medium |
| — | **Go-live gate.** Streak 0. | **High** | Hold the pricing rules steady; measure |

### Data completeness / accuracy / pricing

| # | Issue | Severity | Effort |
|---|---|---|---|
| 234 | Confidence labels are a 30-day sales count, not measured accuracy; relabel computed, deferred. | **Med–High (open)** | Decision + relabel |
| 190 | Pre-2023 custodial opens / transfer hops; cost rule is Trevor's. | Med (open, decision) | Decision, then a guarded write |
| 264 | Top Shot wrong-base parallels; one Moment unproven; check 2-14. | Low (partial) | One Dune read |
| 262 | All Day placeholder plays — residue only. | Low (closable) | None |
| 66 | Zero external links; held on the gate. | Med | Off-platform |

### Platform / product-decision

| # | Issue | Severity | Effort |
|---|---|---|---|
| 266 | Entity pages can show a failed panel for 30–60 min. Fix withdrawn 12-26 for cost; accepted. | Low (needs a close or a re-title) | None, or a stored table |

### Security / operator

| # | Issue | Severity | Effort |
|---|---|---|---|
| 60 | Cannot revoke anon/authenticated from net/cron schemas; needs Supabase. | Low–Med | External |
| 34 | Sentry dark; the beacon is the detector. | Med | Decided (no spend) |

### Tech debt / refactor

| # | Issue | Severity | Effort |
|---|---|---|---|
| 14 / 10 | Monolith refactor (shelved). Re-measured: DashboardClient **3,500** (+14), SniperClient **2,455** (+52), CollectionTabClient **2,239** (+44), CollectionAnalyticsClient **2,161** (+22), MarketClient **1,524** (+95), `lib/sitemap-data.ts` **1,701** (+154). | Low–Medium | Large |

### Stalled / deferred hardening (carried)

- `user_achievements` + `watchlist_items` keyed on `owner_key` (text); `buildTopshotPoolPayload` fabricated divisor (latent); `INGEST_SECRET_TOKEN` rotation owed. Not re-verified this run.

### Architecture notes worth tracking

- **Vercel bills ISR writes and saved data copies by size.** For long-tail pages crawlers read once, a CDN header is free. One list: `lib/routing/cdn-cached-pages.ts`.
- **Every default link prefetch is a billed request**, and it carries nothing for a page rendered per request.
- **`unstable_cache` has no maximum age in a route handler**, and its key includes the compiled function text, so a deploy can empty it. Eleven files are still to be checked (audit 33).
- **A kept copy that only a visitor's request writes helps the second visitor, never the first.**
- **Partitioned-by-year tables need a yearly checklist** (`docs/reference/database.md`, "Year rollover").

---

## 4. Prioritized next actions — **canonical**

`CLAUDE.md` points at **`docs/strategy/roadmap-2026-10-17.md`** (accuracy is the gate), with `go-live-2026-09.md` and the 11-22 gate definition:

| Phase | Action | Status |
|---|---|---|
| Gate | **HIGH+MED each ≥ 70 % for 4 consecutive weeks + a drop day ≥ 70 % + M3–M11.** | **Streak 0.** wk 12-21 84.8 / 69.7 ✗. Earliest pass: four more Monday reads, so 1-25. |
| Go-live | **M1–M11 bars.** | Demand is the binding bar. |
| 1 | **Real users — 100+ WAU; no outreach; no paid tier before then.** | **Open — the critical path. Signed-in members 24 → 11.** |
| 2 | Cost / latency / saturation. | Bill back to $7.78 a day; DB +1.1 GB; timeout kills 8 per 24 h. |
| 3 | Durable debt. | Register flat at 6; audit queue 23. |
| 4 | Collections, readiness-gated. | Six new boards; `/sealed` public. |

**Standing guardrails:** no paywall until 100+ WAU; no infra spend pre-revenue; **no outreach**; verify by rendered DOM; FMV confidence tiers stay internal.

**Housekeeping outstanding:** prove one new sign-in; verdicts on the five stale items; close or re-title #266; close #262; decide #190; link ticket SU-604983; check the date shown on `/insights/gacha`; finish the secret-rotation tail.

---

## 5. In-code TODO inventory

`git grep -nE '\b(TODO|FIXME|HACK|XXX)\b'` over tracked `*.{ts,tsx,js,jsx,mjs,cjs,sql,toml,css}`, excluding `docs/` and `vendor/` (**9,685** files): **6 match lines, none actionable**, the same six as last week. (TODO 5 lines; XXX one line, a format literal; FIXME 0; HACK 0.) A second pass over every other file type outside `docs/` and `vendor/`, Markdown included, found 0.

### 5a. Narrative / resolved-work references + the format literal (6 lines)

- `app/api/rtr/lock-roi/route.ts:38` — "v2 folds in the two signals the v1 TODO called out" (resolved work).
- `lib/chains/solana/normalize.ts:49` — "It was previously held as a TODO placeholder…" (resolved).
- `lib/format.ts:6` — the `"$X,XXX.XX"` format doc comment (false positive).
- `lib/rtr-lock-roi-weights.ts:7` — "resolves the standing 'calibrate the absolute curve' TODO…" (resolved).
- `supabase/migrations/20260713050000_audit_20260713_wmc_team_name_denorm.sql:4` — "Motivation (was a TODO in …)" (shipped).
- `supabase/migrations/20260919173527_panini_bridge_candidates_shows_exactly_what_p1_would_write_and_writes_nothing.sql:30` — "a pre-flip decision, **not a TODO**".

> **Net change since last week:** none, after 951 commits. Open work lives in the register, the ledger and the handoffs.

---

## 6. Resolved / no action needed

**Since last week (12-21 → 12-28).** No register slot closed. Resolved elsewhere:

- **Week 12-14's miss explained** and **the $2–10 watch answered** — this report, §2.3.
- **The backtest gap** (0.900 vs 0.944) — closed with the burst days leaving the window.
- **`/sealed` switched on** 12-21. Last week's report listed it as off.
- **UFC Aptos census failing 11 of 11** — replaced by a change feed 12-24; the old table dropped.
- **Account-table write access** — closed 12-23.
- **MFL crawl cost** — bill back to $7.78 a day.
- **Year-rollover gaps** — known ones fixed 12-23 and 12-26; boundary not yet crossed.
- **`tc-report` 8 s limit** — reads the wallet once and waits 20 s (12-21).
- **Jobs 889 and 633** — moved off their time caps and holding (12-22 read).
- **Pack history** — recent sales show in about 2 minutes; a slow read shows the saved list.
- **Plan usage** — every night has run since the 12-17 miss.
- **Overnight watch closed 12-28:** `v_topshot_parallel_premiums`.

**Note on churn:** the register did not move while 951 commits landed. The audit handoff became a second numbered queue. Its 23 open items are invisible to anyone reading only `known-issues.md`.

---

## 7. Suggested sequence

Suggestions, not instructions:

1. **Prove a new sign-in** with a fresh address, today. It is two minutes, and it separates "quiet week" from "nobody can get in".
2. **Thursday 12-31:** let the rollover check run at 4 PM PT and read its result the same evening; look for anything that has gone quiet.
3. **Leave the price rules alone and read the gate again Mon 1-4.** Four straight days above 73 is the best evidence yet that the December burst has passed. The one thing worth looking at is Mon 12-21, where published trailed naive by 4.5 points.
4. **Pick the next retention test.** The alert card is finished as an experiment. The only thing members have finished in numbers is a Challenge, and none is live.
5. **Decide "below FMV" on four Market pages** (audit 23): it is a public price claim.
6. **Close the remaining open secret checks** (audit 4) and the Analytics timeouts (audit 5, 25, 28).
7. **Tidy the record:** give the five verdicts, close #262, close or re-title #266, and move the audit queue's P2 items into the register.
8. **Before 1-13:** write down how January's Dune credits are split, and who sets `paused = false`.
9. **Operator tail before any marketing:** secret-rotation tiers, S1/S3/S6, C2, #22.

---

## 8. Notes from verification

- **Environment.** Cloud clone at `/home/claude/rip-packs-city`, HEAD `42f3e5187`, level with `origin/main` at the start. No laptop access; no `docs/FREEZE.md`.
- **Commits:** 951 by `git log --since='2026-12-21 03:10 PST'`, and the same by `77ff0ec4d..HEAD`. 198 migration files added since `77ff0ec4d`. Ledger: 1,070 headings, 389 dated 12-21 → 12-28 (the file was rolled 12-24, so its total is not comparable with last week).
- **Counts measured this run:** 21 CI jobs (YAML parse); 380 `supabase/tests/*.sql`; 62 `app/insights/*/` dirs and 65 `page.tsx`, additions diffed by name; line counts by `wc -l`.
- **The gate:** `fmv_accuracy_weekly`, Top Shot, `sum(within_25_pct·n)/sum(n)`. At 3:10 AM PT the newest week was 12-14; at 3:41 AM PT week 12-21 was present (job 986 started 3:37 AM, succeeded in 75 s). The paired read had given the same 5,671 and 10,710 sales and the same percentages before the job ran. Earlier weeks reproduce last week's figures.
- **The paired read:** seven read-only queries, one to three days each, using the rules in `refresh_fmv_accuracy_weekly()`. Naive = median of up to 5 sales in the 30 days ending one day before the sale. Price bands use the sale price. Its n can differ from the stored table, because sales and corrections keep arriving.
- **Demand:** the script's query was run with only the dates changed and some output rows left out. The earlier columns are quoted from `roadmap-status.md`. By a stricter exclusion (matching `internal_accounts` by user id) and a Monday week, 12-21 → 12-27 has 6 external members against 24.
- **Auth:** `auth.users`, `auth.sessions`, and Supabase edge logs for 12-27 3:20 AM → 12-28 3:20 AM PT and for 12-26 UTC; other days' logs were not read. The bounced email was not matched to an account.
- **Billing:** Vercel charges by PT day, whole team, billed cost.
- **Cited paths spot-checked:** directory-prefixed file paths in the six open/partial items: **8 checked, 6 resolve in the repo.** ⚠ **Stale: #266 cites `__tests__/entity-section-last-good.test.ts`**, which was inverted and renamed `__tests__/entity-section-keeps-no-copy.test.ts` on 12-26. #264's `claude/topshot-held-parallels-gap-2026-11-30.md` is a claude.ai Project doc, not a repo file. The pattern does not catch glob or extensionless references. Also resolve: the roadmap, go-live and 11-22 strategy docs, `known-issues-archive.md`, `architecture-notes.md`, the secret-rotation plan, the 11-04 security audit, `scripts/demand-read.sql`, `lib/entity-section-rpc.ts`, `workers/dune-proxy`, `app/sealed`.
- **Stale by content:** #266's headline (§2.2); the overnight queue's Supabase Support line (ticket already sent).
- **Deletions verified by absence:** `lib/cart`, `lib/trade-escrow`, `app/dashboard/trade-hub`, `app/dashboard/gift`, `lib/blazers-trivia.ts`, `docs/FREEZE.md`. **Launch flags:** `CANDY_MLB_PUBLIC`, `PANINI_PUBLIC`, `GACHA_ONCHAIN_PUBLIC` and `SEALED_PUBLIC` are all `true`.
- **Not re-measured (dated sources):** everything attributed to the overnight pass, the health check, the audit handoffs and the ledger.
- **Not checked:** any rendered page (including what `/insights/gacha` says about its date), a signed-in browser, the Vercel deploy state after 1 AM PT, the first scheduled MFL census on its new body (4:07 AM PT today), Search Console.
- This report did **not** edit `CLAUDE.md` or any source file. The one change is this file, committed alone and pushed to `main`.

---

## 9. Known-issues reconciliation (verified 2026-12-28)

The generated STATUS INDEX reports **266 numbered items — 4 open · 2 partial · 260 closed**. ⛔ `closed`/`open` means the item *says* so — read its own date stamp.

| # | Issue | Index status | Verified status | Evidence |
|---|---|---|---|---|
| 190 | Pre-2023 custodial opens / transfer hops | 🟡 **open** | Text unchanged since 12-13; awaiting Trevor | known-issues #190 |
| 234 | Confidence labels are a 30-d sales count | 🟡 **open** | Text unchanged since 11-23 | known-issues #234 |
| 262 | NFL All Day placeholder plays | 🟡 **open** | **RESIDUE ONLY 12-11**; closable | known-issues #262 |
| 266 | Entity page serves a degraded panel | 🟡 **open** | ⚠ Headline says FIXED; **the fix was withdrawn 12-26** and the behaviour accepted for cost | known-issues #266 (last note); ledger 12-26 10:50 AM PT |
| 264 | Top Shot wrong-base parallels | 🟠 **partial** | Unchanged; next check 2-14 | known-issues #264 |
| 66 | Zero external links | 🟠 **partial** | Unchanged; held on the gate | known-issues #66 |
| 265 | `ipfs-media` "another gateway answered first" | ✅ closed | Rate re-read 12-24: 16 in 23 h against 1.4 a day when closed; the proxy asks one gateway first since 12-26 | known-issues #265; ledger 12-26 5:41 PM PT |

**Tally:** **266 numbered items — 4 open · 2 partial · 260 closed**, newest slot **#268**, unchanged from last week. Beside it: 23 open items in the audit handoff, the gate streak at **0** (wk 12-21 HIGH 84.8 / MEDIUM 69.7), signed-in members 11, Dune paused to 1-13, DB 71.6 GB at 3:09 AM PT, **21-job CI**, **380 DB-invariant test files**, and **62 `/insights` surface directories**.
