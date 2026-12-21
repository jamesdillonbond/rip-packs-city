# Rip Packs City — Project Health Report

**Date:** 2026-12-21
**Compiled by:** Claude (Cowork cloud session, repo attached) — automated weekly run, unattended
**Sources:** `CLAUDE.md` + `docs/reference/known-issues.md` (generated STATUS INDEX, reading **266 numbered items — 4 open · 2 partial · 260 closed**, newest slot **#268**), the canonical forward plan `docs/strategy/roadmap-2026-10-17.md`, `docs/reference/roadmap-status.md` (three new accuracy blocks dated 12-18 and 12-19, plus the standing "Open items" / "Needs Trevor" lists), `docs/reference/architecture-notes.md`, `docs/strategy/go-live-2026-09.md`, `docs/handoff-2026-12-21-overnight-pass.md` (the ~1:01–1:20 AM PT overnight pass), `docs/overnight/ledger.md` (195 dated headings 12-14 → 12-21), the Project docs `claude/health-check-2026-12-21-week.md` (~12:35 AM PT), `claude/handoff-2026-12-12-blazers-legends-3j.md` (its close-out section) and `claude/x-post-2026-12-12-blazers-legends-3j.md`, **first-hand reads of `fmv_accuracy_weekly`, `cron.job_run_details`, `usage_events`, `auth.users`, `alert_subscriptions` and `gacha_onchain_cohorts` between 3:10 and 3:42 AM PT**, and first-hand shell scans over the cloud clone (`git`, `git grep`, `wc`, `ls`) at ~3:10 AM PT. Clone HEAD `77ff0ec4d` 2026-12-21 1:06 AM PT, level with `origin/main`.
**Scope:** A single consolidated, themed view of open work — the numbered known-issue slots (`#0–#268`), the go-live framing, the prioritized actions, the overnight operational queue, and the in-code marker inventory — with suggested severity, effort, and a recommended sequence.
**Prior report:** `PROJECT_HEALTH_2026-12-14.md` (7 days ago). This regeneration mirrors its structure. Thirty-two earlier reports (`_2026-12-07.md` … `_2026-05-22.md`) also live in `docs/health/`.

> **Biggest change since 2026-12-14 — the accuracy gate missed a third week (MEDIUM 58.6 %), the retention test came back empty (27 prompt shows, 0 clicks, 0 new alerts), and the register drained to its smallest open set yet (open+partial 8 → 6).** The week shipped **448 commits since the last report** (710 the week before) and 195 ledger entries, nearly all from sessions Trevor directed; the nightly autonomous pass shipped **0** changes in 7 nights and did not run at all on 12-17 (plan usage limit). Five things define the week. **(1) The gate.** Read first-hand at 3:42 AM PT, five minutes after the Monday job wrote it: week 12-14 landed **HIGH 71.1 % (n 11,540) ✓ / MEDIUM 58.6 % (n 17,709) ✗**. The run now reads 11-30 ✗ · 12-07 ✗ · **12-14 ✗** — **0 consecutive weeks met**. MEDIUM rose 3.9 points off its low and HIGH slipped 0.7 to 1.1 points above the bar. Last week's open question was answered on 12-18: the paired naive read for week 12-07 fell with the published price (54.8 vs 54.3), so that miss was the market. **The same paired read has not been run for week 12-14** — see §2.3. **(2) Retention.** The first-session "set your first alert" card, shipped 12-11 as the one change aimed at "nobody came back", was shown **27 times to 17 external members (6 of them accounts created since 12-11) and clicked 0 times**; no alert subscription has been created since 12-11. By the test's own pre-stated rule, the timing was not the problem and the offer is. **(3) The register:** #261 (acquisition dates) and #263 (sold-pack reveal history) both **closed 12-14** on Dune reads; a new slot **#268** (ULTIMATE editions published at the raw ask for ~16 h a day) opened and closed 12-20. **(4) Dune's monthly allowance was spent in about two days** (3,999.999 / 4,000 by 12-15) and is paused until 1-13 4 PM PT; #264's last check moved to 2-14. **(5) Database growth crossed the health check's own line: +5.8 GB on the week, 73.4 GB against a 75 GB ceiling.**

> **Overnight reality — GREEN, idle all week.** The 12-21 ~1:01 AM PT pass shipped nothing: security arrays empty ×4, 0 stalled pipelines, **trust 44/44**, 0 client errors in 24 h, statement-timeout kills **22 in 24 h (77 the day before)** after Postgres checkpoint settings were changed on 12-19. Across the week the pass ran six nights and shipped 0 (no eligible work, off-hours, or an attended session still pushing); 12-15 read AMBER on one already-filed breach; 12-17 did not run. Its queue holds **14 items, none broken for users**.

> **Traction reality — quiet after the Challenge.** No weekly activity review exists for this week in the sources read, so no engaged-browser or WAU figure is stated. What is measured: **4 external accounts created since the last report** (first-hand; 81 external accounts in total); the health check's 7-day counts read concierge **2** (5), outbound clicks **7** (48), email subscribers **83** (77), portfolio snapshots 502 (464). Blazers Legends: 3J closed 12-14 6 PM PT with **22 entrants, 17 external finishers and 4 new accounts**; the reward drop was opened and stood at 14 of 30 packs claimed, 0 delivery errors, on 12-18. **No Challenge is live now.** ⚠ The user gate is **100 WAU**; outreach stays off (10-14).

> **Accuracy gate — three misses running.** `fmv_accuracy_weekly`, within ±25 %, Top Shot, roll-up `sum(within_25_pct·n)/sum(n)`: **11-09 80.1 / 74.1 ✓ · 11-16 83.3 / 73.1 ✓ · 11-23 82.2 / 73.3 ✓ · 11-30 76.4 / 63.1 ✗ · 12-07 71.8 / 54.7 ✗ · 12-14 71.1 / 58.6 ✗.** MEDIUM by last-sale age this week: ≤ 7 d **58.0** (n 15,104; 55.3 last week), 8–30 d **62.1** (n 2,570; 52.3). By price band: < $10 **58.8** (n 17,132, 97 % of MEDIUM), $10–50 **52.0** (n 504; 67.5 last week), $50–200 57.8 (n 71; 83.1). The cheap band recovered; the two dearer bands fell on small samples. The job ran as `cron_heavy` jobid 986 and succeeded in 139 s.

> **Cost / storage — 70.5–75.2 GB depending on the hour.** DB read **75,235 MB** at the 1:01 AM pass (the nightly `net._http_response` peak), **73.4 GB** at the 12:35 AM health check, and **70,544 / 70,689 MB first-hand at 3:10 / 3:42 AM PT**. Same-hour week over week: **+5.3 GB** (65,252 MB at 3:08 AM PT on 12-14). The health check attributes about 2 GB to `panini_card_serials` (16 → 18 GB) and notes the level has held for three days. A 12-20 evening cleanup dropped a 204 MB duplicate index and 269 unreferenced backup tables and slimmed Panini's stored raw fields; whether that has returned space was not measured.

> **Platform context.** Top Shot's Atlas lanes moved onto the mount Top Shot documents (12-16 → 12-18) and RPC now keeps Top Shot's own listed count per edition. **Flowty stays RETIRED.** **Dune is paused until 1-13 4 PM PT** (cycle spent, no credit purchase). **UFC Strike's Aptos census failed 11 of 11 runs this week** (provider credit cap; Trevor declined that spend on 12-16), so UFC holder counts are a week old. **NFL All Day issuance ended 2026-05-13.** **Panini** editions 75,049. **Candy** editions 21,772. **MFL + BALLERZ stay LIVE.** Sealed TCG has a built board that is switched **off**; `/insights/gacha` is **live again** on public chain data (12-14).

> This is a snapshot. `CLAUDE.md` + `docs/reference/known-issues.md` are the source of truth for project memory; `docs/overnight/` for what shipped; `docs/strategy/roadmap-2026-10-17.md` for the plan. This doc reorganizes them for triage. **Severity and effort tags throughout are suggestions, not gospel.**

> **Report location stays clean.** All reports (this one included) live in `docs/health/`; the repo root holds none (verified this run).

---

## 1. At a glance

| Bucket | Count | Notes |
|---|---|---|
| Known-issue slots tracked | **#0–#268** | Register STATUS INDEX: **266 numbered items — 4 open · 2 partial · 260 closed**. **1 new slot** (#268, opened and closed 12-20). See §9. |
| Known issues — resolved/closed since last week | **+3** | Closed 257 → 260: **#261** (12-14), **#263** (12-14), **#268** (12-20). See §6 / §9. |
| Known issues — open / partial | **6** | **4 open** by the index (#190, #234, #262, #266) + **2 partial** (#66, #264). Down from 8. ⚠ Two of the four read "open" only because the index derives status from the item's first words: #262 says RESIDUE ONLY, #266 says FIXED, verifying. — §3 / §9 |
| Known issues — 🚨 live trust breach | **0** | 12-21 pass: 44/44 arms ok; security vector all `[]`; `v_fmv_sanity_flags` 0. — §2.4 |
| Known issues — needs Trevor, operator | **several** | Health-check verdicts (2 stale-queue items); the Supabase Support question on storage fsync stalls; plan usage after the 12-17 dark night; #190's cost-attribution slices (text unchanged since 12-13); a DB-size line; secret-rotation TIERS + S1/S3/S6 + **C2** postal address + **#22** Dapper session; **#66** external links (gated on the gate). — §2.6 |
| Known issues — removed from the tree by decision | 3 | #1 Cart, #3 Trade Hub, #3b Gifting — DELETED (read-only pivot). Verified still absent this run. |
| Go-live plan | **M1–M11 + B1–B5** | `docs/strategy/go-live-2026-09.md`. Top Shot = realised-sales accuracy (HIGH+MED each ≥ 70 % ×4 weeks + a drop day). **0 consecutive weeks met** after three MEDIUM misses. Demand is the binding bar. — §2.1 |
| Commits since last report | **448** | `git log --since '2026-12-14 03:00'` on the cloud clone. Authors: Claude 394, rpc-daytime-monitor 25, Trevor 22, rpc-migration-autorecover[bot] 6, jamesdillonbond 1. HEAD `77ff0ec4d` 12-21 1:06 AM PT, level with origin. |
| Accuracy — the realised-sales number (the gate) | **`fmv_accuracy_weekly`, within ±25 %** | **wk 12-14 HIGH 71.1 (n 11,540) / MED 58.6 (n 17,709) ✗** — read first-hand 3:42 AM PT. Streak 0. — §2.3 |
| Accuracy — the 7-day backtest (R125, overnight) | **a different instrument** | Top Shot published `median_ratio` **0.900**, within ±25 % 65.2 %; naive last-3 **0.944**, 64.2 %. Naive now sits 0.044 above published where the two used to be within 0.01. — §2.3 |
| Demand (the critical-path number) | **quiet; retention test failed** | 4 external signups in 7 d; concierge 2 (5); outbound clicks 7 (48); first-alert prompt 27 shows / 0 clicks. Gate **100+ WAU**; **no outreach** (10-14). — §2.1 |
| Open overnight operational items | **14 queued, none broken** | Oldest: `/nba-top-shot/collection` plain-object rejection (15 nights), Candy Market cold read (13). — §2.6 |
| Net-new structural workstream | **Pulls feed, whole-wallet alerts, Trade In or Sell, sealed board (off)** | Plus Pack Sniper folded into pack pages on every collection, Top Shot's own listed counts and auction values, a pre-2023 pack-cost estimate for every saved wallet. — §2.8 |
| Prioritized next actions | **canonical** | `roadmap-2026-10-17.md` (accuracy-is-the-gate) + `go-live-2026-09.md` + the 11-22 gate redefinition. Gate: **100+ WAU**, no outreach, no infra spend pre-revenue. See §4. |
| In-code TODO markers | **0 actionable** | Measured this run (`git grep` over tracked non-docs source, **8,959** files): **6** match lines, all narrative/false-positive (incl. the `$X,XXX.XX` literal). Identical to last week. — §5 |
| Test / DB-invariant pins | **340 `supabase/tests/*.sql` files** | +4 vs last week (measured this run, `ls`). |
| CI jobs (ci.yml) | **21** | Measured this run under `jobs:` — unchanged. See §8. |
| Public `/insights` surfaces | **56 dirs** | Measured this run: 56 `app/insights/*/` dirs (**+3** vs 53: `gacha`, `pulls`, `trade-in-or-sell`); 59 `page.tsx` incl. the index. ⚠ A directory is not a live board: the standalone Pack Sniper board now redirects to the Packs tab. |
| Active revenue-blocking items | 0 | By decision — monetization tabled until 100+ WAU. |

**Health read:** Operations are in good shape. There were no trust breaches at the last read, timeout kills fell by more than two thirds after the 12-19 checkpoint change, a monthly deep audit closed two real exposure findings within a day (§2.4), and the register is down to six items of which only #190 and #234 still need work or a decision. The critical path did not move. **The gate missed for a third week**, and although the 12-07 miss is now measured as market-driven, this week's has not been tested the same way and two things changed inside it (the 12-16 ASK_ONLY bid floor, the 12-19 clamp and haircut reads). **The one retention experiment returned a clear null:** 17 members saw the alert card, none clicked it, and no alert has been created since it shipped. Demand indicators after the Challenge are the lowest in several weeks. Much of the week's volume again went to surfaces outside the gate (sealed TCG, Pulls, gacha, Fast Break); that is Trevor's call, but none of it moves either number. Two smaller risks are new: Dune is unavailable until mid-January, and `/insights/gacha`, which is public, still holds only the 12-14 backfill (§2.8).

### Themes

| Theme | Items |
|---|---|
| **Launch / activation (the whole critical path)** | 4 signups; concierge 2; outbound clicks 7; **first-alert prompt 27 shows / 0 clicks / 0 new alerts**. 3J closed with 17 external finishers; no Challenge live. Gate **100+ WAU**, outreach off. (§2.1) |
| **Accuracy gate — three misses, streak 0** | wk 12-07 71.8 / 54.7 ✗; **wk 12-14 71.1 / 58.6 ✗ (NEW, first-hand)**. 12-07 measured as market (naive fell too); 12-14 not yet paired. (§2.3) |
| **Dune lanes — two closed, then the allowance ran out** | #261 and #263 closed 12-14. Cycle spent by 12-15; paused to 1-13 4 PM PT; #264 check moved to 2-14; January's cycle is committed to the every-wallet pack-history load. (§2.3) |
| **#268 ULTIMATE ask-only FMV — opened and closed 12-20** | The nightly ULTIMATE writer now applies the thin-sale haircut itself; two All Day editions had published the raw ask ~16 h a day. (§6) |
| **ISR entity-page degraded panels (#266) — still verifying** | A 12-16 closure was retracted on 12-18 (the read was capped at 50 error groups); wide Top Shot sets still time out on revalidation about once a day and readers get the last-good copy. (§2.2) |
| **Database growth** | +5.8 GB on the week, 73.4 GB vs a 75 GB line; `panini_card_serials` 18 GB. (§2.6) |
| **Deep audit 12-15 → 12-16** | Anon-readable `portfolio_snapshots` policy dropped; `pack_pull_log` closed to anon; priceless snapshots now written as NO_DATA; Giannis $2 → $500. (§2.4) |
| **New surfaces** | Pulls feed, Trade In or Sell, whole-wallet alerts, Pack Sniper on pack pages, Top Shot listed counts, sealed board (off), gacha (live, on-chain). (§2.8) |
| **UFC Aptos census** | 11 of 11 runs failed; spend declined; holder counts a week old. (§2.6) |
| **Live trust — CLEAR** | 44/44 arms ok; security arrays empty. (§2.4) |
| Security | scans clean, RLS-off 0; rotation tiers + S1/S3/S6 + C2 + #22 remain operator items; #60 carried; Dependabot `vite` (critical) + `semver` closed 12-18. (§2.4) |
| Product simplification — READ-ONLY pivot | Cart / Trade Hub / Gifting **DELETED** — verified still absent. (§2.9) |
| Tech debt / refactor | Monoliths re-measured: DashboardClient **3,486** / SniperClient **2,403** / CollectionTabClient **2,195** / CollectionAnalyticsClient **2,139** (+21) / MarketClient **1,429**; `lib/sitemap-data.ts` **1,547**. (§3) |
| pg_cron budget tail | Jobs 889 and 638 at their caps (both changed 12-20, not yet confirmed); job 303 deadlocks (3 in 72 h); `health_check()` timed out for a second week. (§2.6) |
| Pack EV | Top Shot 2,089 packs / 177 stale-3d; All Day 3,156 / 281; Golazos 211 / 54; Pinnacle 104 / 10; board fresh. (§2.7) |

---

## 2. Critical path — start here

Go-live is **operationally done** (public + self-serve). The forward plan is **`docs/strategy/roadmap-2026-10-17.md`** (canonical; accuracy is the GATE) plus **`docs/strategy/go-live-2026-09.md`**, amended by the **11-22 strategy read**: the Top Shot gate is realised-sales accuracy (HIGH and MEDIUM each ≥ 70 % within ±25 % for four consecutive weekly reads, plus a drop day ≥ 70 %, plus M3–M11). The binding user bar is **100+ WAU**; **no paid tier is shown or considered before then**; **outreach is off** (Trevor, 10-14).

### 2.1 Launch + activation — quiet week, retention test null — `Severity: High · Effort: Medium (built + measured, no outreach by directive)`

- **The retention test (first-hand, 3:10–3:20 AM PT).** The 12-10 review set the read: `first-alert-prompt-shown` against `first-alert-prompt-click`, and new alerts among accounts created after 12-11. Since 12-11 12:00 AM PT, excluding `internal_accounts`: **27 shows to 17 distinct signed-in members; 6 of those accounts were created since 12-11; 0 clicks; 0 dismissals recorded; 0 rows added to `alert_subscriptions` (17 total, none newer than 12-11).** The click event exists in code (`components/alerts/FirstAlertPrompt.tsx`), so the zero is not a missing tracker by name; whether the event reaches the table when clicked was not exercised. The review's own rule for this outcome: "the timing was not the problem and the offer is." Not counted here: the whole-wallet alerts shipped 12-20 (`wallet_move_alerts`), which are one day old.
- **Signups.** 4 external accounts were created since the last report (first-hand, `auth.users` minus `internal_accounts`); 81 external accounts exist. The 12-18 overnight entry notes two of them (12-16 10:04 PM and 12-17 8:52 PM PT) and that the 12-16 one fell outside the pending-signups run's 30 h window because the scheduled fleet was dark on 12-17.
- **7-day traction (health check 12-21):** concierge **2** (5), outbound clicks **7** (48), email subscribers **83** (77), portfolio snapshots 502 (464). The click fall was not investigated; it could be fewer visitors or the click logger. Rewards economy unchanged for a third week (25 participants, 13,950 outstanding).
- **Blazers Legends: 3J — closed 12-14 6:00 PM PT.** Close-out: 22 entrants (21 external), **17 external finishers**, 4 new accounts since launch (2 finished). 17 ≤ 30 packs, so the drop was opened; on 12-18 5:53 PM PT it read 14 of 30 claimed, 28 Moments delivered, 0 delivery errors. The shared-Case visitor bar got 0 clicks; 9 signed-out visitors viewed a shared Case and 1 signed in. Dame Time had 27 finishers.
- **Shipped toward visitors this week:** a three-part visitor check of every page the home and insights hub link to (84 pages plus 36 detail pages, 12-20); the challenge banner now states what finishing costs; the RPC logo replaced the Next.js starter favicon (12-14).
- **No full-week activity review was run.** The last one is the 12-10 review; the next is owed.

The critical-path read: the Challenge produced finishers but fewer than the first one, and the only product change aimed at return visits was ignored by everyone who saw it. The open question is no longer when to show the alert offer but what a member would come back for. Hold outreach until the 100-WAU gate opens.

### 2.2 Public intelligence surfaces — 56 dirs — `Severity: n/a (shipped) · context`

`app/insights/` holds **56** surface dirs (measured; +3): `gacha` (live again 12-14 on chain data), `pulls` (public rips ranked by pack, 12-20) and `trade-in-or-sell` (per edition a wallet holds, 12-20). The standalone Pack Sniper board now redirects (308) to the Packs tab, and the Sniper is on Panini's and Candy's pack pages too. All Day scarcity and Set squeeze moved onto the snapshot ladder (12-14). **#266 is still verifying:** the 12-16 overnight pass closed it on "0 groups over ~53 h", and the 12-18 pass retracted that because the error read was unfiltered and capped at 50 groups; route-filtered, `get_set_activity` timed out twice inside the 48 h window and about one reader-facing time a day since. The 12-14 note places the remainder on wide Top Shot sets (1,023 and 431 editions), where readers are served the last-good copy; the named lever is an index-only first pass for wide sets. Also filed 12-18: All Day `get_team_squeeze` produced 11 reader-facing degrades and ~25 revalidation timeouts in 7 days; a per-edition floor rewrite shipped the same morning (12-18 6:13 AM PT).

### 2.3 Data-intelligence — the gate, the Dune lanes — `Severity: High for the gate, Medium otherwise · Effort: mixed`

**The gate (first-hand, 3:42 AM PT).**

| Week (PT) | HIGH within ±25 % | MEDIUM within ±25 % | Met? |
|---|---|---|---|
| 11-09 | 80.1 (n 5,176) | 74.1 (n 11,113) | ✓ |
| 11-16 | 83.3 (n 8,093) | 73.1 (n 14,096) | ✓ |
| 11-23 | 82.2 (n 5,996) | 73.3 (n 10,269) | ✓ |
| 11-30 | 76.4 (n 7,625) | 63.1 (n 11,369) | ✗ |
| 12-07 | 71.8 (n 7,963) | 54.7 (n 14,188) | ✗ |
| **12-14** | **71.1 (n 11,540)** | **58.6 (n 17,709)** | **✗** |

- Week 12-14 other labels: LOW 47.5 (n 4,494), ASK_ONLY 55.6 (n 475). MEDIUM by age: ≤ 7 d 58.0 (n 15,104), 8–30 d 62.1 (n 2,570), 31–90 d 70.6 (n 34). MEDIUM by band: < $10 58.8 (n 17,132), $10–50 52.0 (n 504), $50–200 57.8 (n 71), $200+ 100.0 (n 2).
- **What is established for week 12-07 (roadmap-status, 12-18 ~8:50 PM PT).** The paired read this report asked for last week was run: published 54.8 against a naive last-5 median at 54.3, the third week in which both fell together (73.5 / 70.1 → 63.2 / 61.0 → 54.8 / 54.3). 12-13 alone had 51.6 % of prices more than 25 % *below* the sale (a sub-$1 buying burst: Base Set commons at an average $0.44 against a published $0.23); without that day the week reads 58.4 / 57.8. Verdict recorded there: no rule change is supported.
- **What is not established for week 12-14.** That block named one cell to watch — MEDIUM at $2–10, where published trailed naive by 2 points — and said to look at that band's last-sale age first if it trailed again this week. **`fmv_accuracy_weekly` stores `< $10` as one band, so the table cannot answer that; it needs the paired reproduction, which has not been run for week 12-14.** The week's sales include 12-14 itself, the second day of the buying burst (published 0.667 by sale day per the 12-20 read), so part of this miss is the same event. The table does show the miss is no longer confined to cheap editions: $10–50 fell 67.5 → 52.0 on n 504.
- **The overnight backtest changed shape.** On 12-21 the 7-day read was published 0.900 against naive 0.944; the two had sat within 0.01 of each other. Published still has the lower absolute error (15.8 % vs 16.0 %). This sits at the boundary of the falsifier written 12-17 ("still < 0.90 with naive above published"). The pass's own next step: if published reads < 0.90 with naive ≥ 0.93, split by day around the 12-19 3:21 PM PT clamp change before touching anything. The 12-20 read expected a rebound to 0.92–0.95 once 12-14 left the window (after ~7 PM PT today).
- **Pricing changes inside this gate week** (so the next read has change points in it): 12-15 a withheld over-$10k price is written as NO_DATA; 12-16 an ASK_ONLY price with a bid more than 3× above it is floored at the second buyer's best bid (population 2), and priceless snapshots stop being labelled MEDIUM/LOW; 12-19 the p90 clamp and the thin-sale haircut read only the latest snapshot per edition (cost fixes, stated as same-result), and a failed 90-day widening read no longer publishes a thin-set LOW; 12-20 #268.
- **HIGH+MEDIUM count drop (12-19, read-only):** 767 Top Shot editions went MEDIUM → LOW against 107 the other way and none went to NO_DATA; the cause measured was lost ask corroboration as cheap listings were bought and floors rose. Recorded as market, nothing to change.
- **`#234` (OPEN, relabel deferred)** — unchanged text. With three misses the "do not change the label mid-streak" reason has not applied for three weeks; the relabel timing is worth deciding on purpose.
- **`#66` (PARTIAL)** — outreach waits on the gate pass + drop day; at least four Mondays away.

**FMV HIGH+MEDIUM counts (12-21 overnight pass, vs 12-14):** Panini 30,875 (28,504), NBA Top Shot 7,603 (7,231), NFL All Day 1,679 (1,566), Pinnacle 934 (646), Candy 187 (132), Golazos 9 (6), UFC 0.

**The Dune lanes:**

- **`#261` — acquisition DATE: CLOSED 12-14 10:51 AM PT.** 20,088 date-only acquisition rows written (All Day 11,487 · Pinnacle 7,768 · UFC 674 · Golazos 159); the saved-wallet gap went 20,092 → 4.
- **`#263` — Sold-tab pack-reveal history: CLOSED 12-14 1:25 PM PT.** All 106,602 `PackNFT.Revealed` rows loaded; 93,101 reveal pulls across 20,714 Top Shot + 7,007 All Day packs. On Trevor's first 100 Sold rows, contents-unknown went 57 → 1 (Top Shot) and 37 → 0 (All Day). 3,615 unnamed pulls remain with the general naming lanes.
- **`#264` — Top Shot wrong-base parallels (PARTIAL).** The 12-15 check could not run (Dune out of credits); Moment `39192471` is unproven. The check moved to **Sun 2-14 1:23 PM PT** because Trevor chose to spend January's cycle on the every-wallet pack-history load. The 9 phantom editions read NO_DATA from the engine itself, so that half of the exit is met.
- **`#190` — pre-2023 custodial pack opens / transfer hops (OPEN).** Item text unchanged since the 12-13 step-3 block: 102,800 hop rows staged, awaiting Trevor's call on which sender prices may stand as cost. Adjacent work did ship on 12-14: a wallet chain ledger from Dune (`wallet_chain_history`, first loaded for one wallet at 224,060 rows) and an estimated drop and retail cost for reconstructed old pack opens across all 68 saved wallets (56,767 opens: 31,363 named, 31,228 costed; a 4,000-open backtest priced 90.5 % right at the ≥ 0.7 threshold). The item has not been updated to say how that changes the hop decision.
- **Dune budget.** The cycle that began 12-13 was at 3,999.999 / 4,000 by 12-15, mostly the wallet-ledger queries. `dune_budget_state.paused = true` (confirmed first-hand), resume after 1-13 4 PM PT, no credit purchase; a 402 latch was added so lanes stop asking. The MFL pre-2025-12-29 history load was not run and has a plan for the January cycle.
- **`#262` — NFL All Day placeholder plays (RESIDUE ONLY, 12-11).** Unchanged; closable.

### 2.4 Security, confidentiality + test infrastructure — `Severity: Low–Medium (clean scans; 0 breaches) · Effort: mostly landed`

- **Security scans clean** (invariants, anon-write holes, RLS-off base tables, secdef-anon all `[]`) per `rpc_ops_snapshot` on the 12-21 pass and the health check. **Live trust 44/44.**
- **Monthly deep audit (12-15), with the Trevor-held items shipped 12-16:**
  - **A-1** — the policy `public_read_portfolio_snapshots` was dropped; until then every wallet's portfolio snapshots were readable by anon. Now 0 policies, RLS on, anon count 0.
  - **A-2** — `pack_pull_log` closed to anon/authenticated and its IP hash keyed under the server secret.
  - **C-1** — Giannis `8:62` $2 → $500 via the ASK_ONLY bid floor. The mis-keyed sales behind the $2 cap are still open per the entry.
  - **C-3** — a snapshot with no price is written as NO_DATA rather than MEDIUM/LOW; the "23 other writers" claim was refuted.
  - **B-1** — Dune paused with a 402 latch.
- **Dependencies:** Dependabot #42 `vite` (critical) and #41 `semver` closed in the lockfile on 12-18.
- **Operator queue unchanged:** secret-rotation TIERS (`docs/operations/secret-rotation-plan-2026-11.md`), S1/S3/S6 console tokens, C2 postal address, #22 Dapper session rotation. CISO re-audit due 2027-02-04. **`#60`** carried.
- **Terms compliance:** the 12-13 Courtyard API data was permanently deleted on 12-14; the gacha board reads chain data only. Phygitals was examined and left off because its on-chain payouts exceed on-chain pull payments.
- **Tests and CI:** 340 `supabase/tests/*.sql` files (+4), **21** CI jobs. `main` did not build from 8:57 to 9:06 AM PT on 12-18 (a type error in a test; production stayed on the earlier build); the noon push that day did not build because GitHub was unreachable for about a minute; `main` went red several times on inbox-index date placement and was fixed each time.

### 2.5 Automation / asset hygiene — `Severity: Low–Medium · Effort: ongoing`

`#34` (Sentry dark, no spend) stands; the beacon read 0 rows in 24 h. **The scheduled fleet failed all of 12-17 on the plan usage limit**: no night pass, `mfl-api-sync` stale 37.7 h until it recovered at 6:04 AM PT 12-18, and one signup fell outside a monitor window. "Plan usage" has been on the Trevor queue for 5 nights. The sentinel gained three fixes on 12-19 (a blind "Pipeline Success" arm, a cadence bridge, a 4xx arm that says when its window is too short). The Pack Lifecycle dashboard artifact loads again (12-18).

### 2.6 Overnight operational queue — `Severity: Low–Medium (mixed) · Effort: mixed`

| Item | Issue | Severity | Notes |
|---|---|---|---|
| **Gate follow-up** | Third MEDIUM miss; paired naive read for wk 12-14 not run; $10–50 fell to 52.0. | High (measurement) | Run the 12-18 method on week 12-14, including the $2–10 cell, before any pricing change. |
| **Backtest ratio gap** | Published 0.900 vs naive 0.944 (queue item 11). | Med (watch) | Re-read after 7 PM PT today; split by day around 12-19 3:21 PM PT if it holds. |
| **DB size** | 73.4 GB at the health check, +5.8 GB/week, 75 GB line. | Med (Trevor: new line, or a look at Panini serial indexes) | 70.5 GB at 3:10 AM PT off-peak. Level held three days. |
| **`get_wallet_tc_report` 8 s bound** | 7 visitors in ~30 h hit it (queue item 6, new). | Med (user-facing) | Quiet-window `EXPLAIN (ANALYZE, BUFFERS)` on a large and a small wallet. |
| **10 PM PT timeout burst** | User-facing timeouts on 12-18 and 12-20 (item 7, new). | Low–Med (watch) | A third night means looking for a non-pg_cron caller. Also seen: `/api/wallet/pack-history` and `/api/wallet-summary` 20 s timeouts, 7 each. |
| **`ufc-aptos-census`** | 11 of 11 failed; writes nothing when untrusted. | Low–Med | Spend declined 12-16. UFC holder counts are a week old; whether the page says so was not checked. |
| **Atlas 403 class** | `atlas-pack-market` 118 fails / 7 d (18), `pack-nft-identity` 54, `atlas-pack-sales-ingest` 50 (10). | Low (upstream) | 1–6 % of runs, still draining; rate up about 5×. |
| **Jobs 889 / 638 at their caps** | Both changed 12-20; 889 timed out again at 1:01 AM PT 12-21. | Low (P3) | 638's first scheduled run after its fix was 3:13 AM PT today (after the pass). |
| **Job 303 deadlocks** | 3 in 72 h on `wallet_moments_cache`. | Low (watch) | Next tick re-runs. |
| **Daily wmc prune** | Candidates 521 → 464; both runs stop early. | Low (watch) | A second daily slot was added 12-20. |
| **`health_check()` timeout** | Second week. | Low | The weekly check uses `rpc_ops_snapshot()` instead. |
| **Health-check verdicts** | 2 stale-queue items (plain-object rejection 15 nights, Candy cold read 13). | Low (Trevor) | Suggested by the check: decline both as queue items. |
| **Supabase Support question** | Storage fsync stalls; text in inbox `2026-12-19T0305Z`. | Low (Trevor) | Less urgent after the kill count fell. |
| **Secret-rotation tiers + S1/S3/S6 + C2 + #22** | Operator items. | Med (operator) | Do before any marketing. |

### 2.7 Pack EV / pack-viz — `Severity: Low–Medium · Effort: upstream-blocked`

Top Shot **2,089 packs / 177 stale-3d** (flat), All Day **3,156 / 281** (297), Golazos 211 / 54, Pinnacle 104 / 10; newest snapshot under 2.5 h on every collection. This week: 65 multi-Moment Top Shot packs that had no Moments-per-pack value now take it from Atlas's own counts (12-20); the Origins Premium Box got a recipe (12-18); the busiest packs get their supply counts re-read (12-16); Golazos pack opens are read from the Flow chain again (12-20). The Panini pack-EV backtest re-run (12-14) found Stickers holds, WNBA now fails, nothing new publishable.

### 2.8 Chain foundation and new surfaces — `Severity: Low (shipped) · Effort: landed`

- **Pulls feed (NEW, 12-20).** `/insights/pulls`: public rips ranked by pack, with Pinnacle, Panini and Golazos sections; pull rates on pack pages and a Best ROI list; the concierge reads it.
- **Whole-wallet alerts (NEW, 12-20).** One alert per saved wallet when anything in it moves N %.
- **Trade In or Sell (NEW, 12-20).** `/insights/trade-in-or-sell`, per Top Shot edition a wallet holds.
- **Top Shot.** Every Atlas lane on the documented mount through one routing table (`atlas_host_routing`); Top Shot's own listed count per edition drives "% Listed" (13,408 of 15,679 editions had shown an em-dash) and "# Listed" on the Market tab; Top Shot's own trade-in auction values on the board, edition pages and concierge; Fast Break "How the field did" panel and several sync fixes; a decision record for the builder page's rules (`docs/strategy/topshot-builder-rules-2026-12-18.md`).
- **Binder / history.** Pre-2023 pack opens carry an estimated drop and retail cost; a wallet chain ledger adds early buys, sells and transfers; heavy wallets get precomputed first pages. One wallet's Opened tab still takes ~117 s against a 20 s timeout (35,442 packs).
- **Sealed TCG (built, OFF).** Board, nightly Pokémon singles prices, per-set values, 103 MSRPs from publisher or distributor sources, company-study pull rates for eight Pokémon sets. `/sealed` is on the proxy public list and 404s until `SEALED_BOARD_PUBLIC` is set; it shows only games that clear a launch bar (One Piece, Riftbound, Magic and Lorcana clear 75 %; Pokémon 37/70 and Pokémon JP 0/17 do not).
- **Vaulted-card gacha (LIVE 12-14, chain data).** `GACHA_ONCHAIN_PUBLIC = true`; Courtyard pull returns from a Dune query. ⚠ **`gacha_onchain_cohorts` holds 1,332 rows, exactly the 12-14 backfill (pull dates to 12-07), and Dune is paused until 1-13** — so this public board has not gained a day since launch. Whether the page states its as-of date was not checked.
- **Panini:** deal board served from a pg_cron copy; serials store only the three raw fields anything reads; editions 75,049.
- **Candy / Solana:** nine house-wallet candidates reviewed as collectors; chain-sales walk keeps progress when refused; editions 21,772 after a 130-alias retirement.
- **UFC Strike (Aptos):** a refused key no longer fails the whole ingest; census still failing (§2.6).
- **Top Fans:** all four Flow collections on a full-holder census; contract, vault and bridge-escrow accounts excluded.
- **Database hygiene:** `checkpoint_timeout` 5 → 15 min and `max_wal_size` 4 → 8 GB (12-19); several covering indexes; 269 unreferenced backup tables archived and dropped (12-20).

### 2.9 Read-only product pivot — carried, verified still in effect — `Severity: n/a (landed) · Effort: (done)`

Cart, Trade Hub and Gifting remain **deleted from the tree** — verified by absence: `lib/cart`, `lib/trade-escrow`, `app/dashboard/trade-hub`, `app/dashboard/gift`, `lib/blazers-trivia.ts`, `docs/FREEZE.md` all absent. The product is read-only except admin-signed giveaway delivery and the no-custody user Trade Room (`/trades`).

---

## 3. Known issues — by theme

Severity/effort are suggestions. "#" = the item number in `docs/reference/known-issues.md`. **§9 has the verified open/moved status.**

### Launch / activation (the whole critical path)

| # | Issue | Severity | Effort |
|---|---|---|---|
| — | **Retention.** First-session alert prompt: 27 shows, 17 members, 0 clicks, 0 new alerts since 12-11. The offer, not its timing, is what failed. | **High** | Medium (decide what replaces it) |
| — | **Traffic / WAU.** 4 signups, concierge 2, outbound clicks 7; no Challenge live; no weekly activity review this week. **No outreach** (10-14). | **High** | Medium |
| — | **Go-live gate.** Realised-sales accuracy ×4 weeks + a drop day; **streak 0** after 63.1, 54.7 and 58.6 MEDIUM. | **High** | Measurement first |

### Data completeness / accuracy / pricing

| # | Issue | Severity | Effort |
|---|---|---|---|
| 234 | FMV confidence labels are a 30-day sales count, not measured accuracy; one segment's relabel computed, deferred "until after the gate". | **Med–High (open)** | Decision + relabel |
| 190 | Pre-2023 custodial opens / transfer hops — 102,800 hop rows staged 12-13; cost-attribution rule is Trevor's decision; item not updated after the 12-14 estimate work. | Med (open, decision) | Decision, then a guarded write |
| 264 | Top Shot wrong-base parallels; one Moment unproven; check moved to 2-14 (Dune). | Low (partial) | Dune mint-event read |
| 262 | NFL All Day placeholder plays — residue only; 9 rows stay NULL by rule. | Low (open by index; closable) | None |
| 66 | Zero external links; held on the gate pass + drop day. | Med | Off-platform (not code) |

### Platform / provider / product-decision

| # | Issue | Severity | Effort |
|---|---|---|---|
| 266 | ISR-cached entity pages could bake in a degraded panel; fixed 12-07; closure retracted 12-18; wide Top Shot sets still time out about once a day, last-good copy served. | Low (fixed, verifying) | An index-only first pass for wide sets, or accept |

### Security / operator

| # | Issue | Severity | Effort |
|---|---|---|---|
| 60 | Cannot revoke anon/authenticated from net/cron schemas; needs Supabase support. | Low–Med | External |
| 34 | Sentry dark (beacon is the detector; 0 rows / 24 h). | Med | Decided (no spend) |

### Tech debt / refactor

| # | Issue | Severity | Effort |
|---|---|---|---|
| 14 / 10 | Monolith page refactor (shelved) — re-measured: DashboardClient **3,486**, SniperClient **2,403**, CollectionTabClient **2,195**, CollectionAnalyticsClient **2,139**, MarketClient **1,429**; `lib/sitemap-data.ts` **1,547**. | Low–Medium | Large |

### Stalled / scaffolded + deferred hardening

- Cart / Trade Hub / Gifting — **DELETED, verified still absent**.
- Deferred hardening (intentional, carried): `user_achievements` + `watchlist_items` still on `owner_key` (text); `buildTopshotPoolPayload` fabricated-divisor (latent, no live caller); `INGEST_SECRET_TOKEN` rotation owed.
- Built and switched off: the sealed board (`SEALED_BOARD_PUBLIC`).

### Architecture notes worth tracking

- **A monthly external-data allowance is a shared budget.** One evening's wallet-ledger queries spent Dune's cycle and pushed #264 and the MFL history load out by one and two months. A 402 latch now stops lanes from asking.
- **A scheduled fleet that depends on plan usage can go dark for a day** (12-17), and monitors with fixed look-back windows then miss what happened inside the gap.
- **An error read capped at N groups cannot prove absence** — the #266 closure was made on one and retracted.
- **A public board fed by a paused source keeps rendering** (gacha, §2.8) — the as-of date has to be on the page.
- Carried: a third-party API's terms are a caller constraint; `postgres` pg_cron jobs are cut at ~120 s and `cron_heavy` has 600 s; ISR window length is a cost lever; two collection vocabularies and two confidence vocabularies; Supabase compute is LARGE since 09-20.

---

## 4. Prioritized next actions — **canonical**

`CLAUDE.md` points at **`docs/strategy/roadmap-2026-10-17.md`** (canonical; accuracy-is-the-gate), with **`docs/strategy/go-live-2026-09.md`** and the **11-22 gate redefinition**:

| Phase | Action | Status |
|---|---|---|
| Gate | **Top Shot realised-sales accuracy: HIGH+MED each ≥ 70 % within ±25 % for 4 consecutive weeks + a drop day ≥ 70 % + M3–M11.** | **Streak 0.** 11-30 ✗ (76.4 / 63.1) · 12-07 ✗ (71.8 / 54.7) · 12-14 ✗ (71.1 / 58.6). Earliest pass: four more Monday reads. |
| Go-live | **M1–M11 bars.** | Latency/beacon/mobile bars met in prior cycles; accuracy below the bar; demand is the binding bar. |
| 1 | **Prove the product with real users — 100+ WAU; no outreach (10-14); no paid tier before then.** | **Open — the critical path. Quiet week; the retention test returned 0 clicks.** |
| 2 | Cost / latency / saturation levers. | DB +5.8 GB/week at 73.4 GB; timeout kills 77 → 22 per 24 h after the checkpoint change; three user-facing timeout items queued. |
| 3 | Durable debt. | #261, #263, #268 closed; #266 verifying; #264 and Dune-dependent work wait for 1-13 / 2-14. |
| 4 | Chain / collections, readiness-gated. | Pulls, wallet alerts, Trade In or Sell, sealed (off), gacha (live, not refreshing). |

**Standing guardrails:** no paywall/Stripe until 100+ WAU; no infra spend pre-revenue; **no outreach** (10-14); verify pages by rendered DOM, not HTTP 200; enumerate every caller before gating a route; FMV confidence tiers stay internal.

**Housekeeping still outstanding:** run the paired naive read for gate week 12-14; re-read the backtest after 7 PM PT today; decide what replaces the first-alert offer; run the weekly activity review; set a DB-size line or look at Panini serial indexes; check what `/insights/gacha` says about its data date; give the #190 decision and update the item; verdicts on the two stale-queue items; plan usage; the Supabase Support question; close #262; finish the secret-rotation tiers + S1/S3/S6 + C2 + #22.

---

## 5. In-code TODO inventory

A first-hand scan over tracked non-docs source (`git grep -nE '\b(TODO|FIXME|HACK|XXX)\b'` across `*.{ts,tsx,js,jsx,mjs,cjs,sql,toml,css}`, excluding `docs/` and `vendor/`; **8,959** such files, 9,227 tracked non-docs files of any type) found **6 match lines, none actionable** — the same six as last week. (TODO 5 lines; XXX 2 occurrences on one line = the format literal; FIXME 0; HACK 0.) A second pass over every other non-Markdown file type outside `docs/` and `vendor/` found 0.

### 5a. Narrative / resolved-work references + the format-literal false positive (6 lines)

- `app/api/rtr/lock-roi/route.ts:38` — "v2 folds in the two signals the v1 TODO called out — TIER and SERIAL" (describes resolved work).
- `lib/chains/solana/normalize.ts:49` — "It was previously held as a TODO placeholder…" (resolved).
- `lib/format.ts:6` — the `"$X,XXX.XX" / "-$X,XXX.XX"` format doc comment; `XXX` is a format-string literal (twice), the false positive the task names.
- `lib/rtr-lock-roi-weights.ts:7` — "resolves the standing 'calibrate the absolute curve' TODO…" (resolved).
- `supabase/migrations/20260713050000_audit_20260713_wmc_team_name_denorm.sql:4` — "Motivation (was a TODO in components/collection/CollectionMomentTable.tsx):" (shipped; past tense).
- `supabase/migrations/20260919173527_panini_bridge_candidates_shows_exactly_what_p1_would_write_and_writes_nothing.sql:30` — "each is a pre-flip decision, **not a TODO**" (explicitly not a marker).

> **Net change since last week:** none. Live application code has **zero actionable** TODO/FIXME/HACK/XXX markers after 448 commits. Open work in this repo is tracked in the register, the ledger and the handoffs, not in code comments.

---

## 6. Resolved / no action needed

Verified against the register STATUS INDEX, the register diff since `79b3bf7805`, the 12-21 overnight handoff and the ledger:

**Newly resolved / closed / decided since last week (2026-12-14 → 2026-12-21):**
- **#261** — acquisition DATE: **CLOSED 12-14 10:51 AM PT.** 20,088 date-only rows (migration `20261214185123`); gap 20,092 → 4. Top Shot kind S re-deposits stay out of scope.
- **#263** — Sold-tab pack-reveal history: **CLOSED 12-14 1:25 PM PT.** 106,602 reveal rows staged and loaded; 93,101 pulls on 27,721 sold packs; cron entry removed.
- **#268** — ASK_ONLY ULTIMATE editions published the raw ask from ~10:45 PM to ~2:35 PM PT each day: **opened 12-20 ~10:00 AM, RESOLVED ~10:55 AM PT** (migration `20261220185306`; the writer haircuts what it prices; the two rows / $3,674.70 matched in a dry run). A follow-up the same evening made its handler catch a statement-timeout kill. The first production run was 12-20 10:45 PM PT; its `extra.haircut_rows` was not read here.
- **Last week's gate question** — the paired naive read for week 12-07 was run 12-18: market, not the price rule.
- **3J Challenge** — closed, 17 external finishers, drop opened, 14 of 30 packs claimed by 12-18.
- **Deep-audit findings A-1, A-2, B-1, B-2, C-1, C-3, C-5, D-1, D-2, F-2** — shipped 12-15 → 12-16.
- **Dependabot #41 / #42** — closed 12-18.
- **Overnight watches closed 12-21:** job 70 duration, `apply-fmv-haircut` after its skip-scan fix, the 3–5:30 AM PT checkpoint window (4 kills vs 30), job 942 / `get_team_detail` indexes, Candy editions −130 (alias retirement, by design), `candy-chain-sales` rate limiting.
- **Declined (do not re-suggest):** Geomi spend for the UFC Aptos lanes (12-16).

**Note on churn:** the register went 265 → 266 numbered items (newest #268), closed rose 257 → 260, and open+partial fell **8 → 6**. By substance it is four: #262 awaits a close and #266 a verdict.

---

## 7. Suggested sequence

A pragmatic order under **accuracy-is-the-gate** + the redefined go-live bars (outreach off, gate 100+ WAU). Suggestions, not instructions:

1. **Pair week 12-14 before touching a price.** Repeat the 12-18 method (published vs naive last-5 on the gate's own rules), with the $2–10 cell the last read flagged and the $10–50 band this read shows falling. If naive fell with it, three misses are one market event and the question becomes whether a gate scored through sub-dollar bursts measures the estimator. If published now trails, the change points are 12-16 and 12-19.
2. **Decide what replaces the first-alert offer.** Seventeen members saw it and none acted. The week's evidence for what people do use is the Challenge (17 finishers) and account-value look-ups; the next test should start from one of those.
3. **Run the weekly activity review** so the week has an engaged-browser and returning-member figure, and so the outbound-click fall (48 → 7) is explained.
4. **Set the database line.** Either accept a higher ceiling with a reason, or look at `panini_card_serials` (10 GB table, 7.4 GB indexes) and measure what the 12-20 cleanup returned.
5. **Check `/insights/gacha` and UFC holder counts for an as-of date.** Both are public and both have a paused or failing source.
6. **Work the three user-facing timeout items** (tc-report 8 s bound, wallet-summary and pack-history 20 s, the 10 PM burst) in an attended session.
7. **Give the #190 decision and close #262;** keep the January Dune cycle plan written down against the 4,000-credit limit.
8. **Operator tail before any marketing:** secret-rotation tiers, S1/S3/S6, C2 postal address, #22.

---

## 8. Notes from verification

- **Environment.** Cloud clone at `/home/claude/rip-packs-city`, pulled and level with `origin/main` at HEAD `77ff0ec4d` (Claude, 2026-12-21 1:06 AM PT). No laptop access; no `docs/FREEZE.md`. Shell clock PST; DB `now()` agreed (3:10 AM PT at the first read).
- **Commits:** **448** via `git log --since='2026-12-14 03:00'` (author names as git records them: Claude 394, rpc-daytime-monitor 25, Trevor 22, rpc-migration-autorecover[bot] 6, jamesdillonbond 1). 121 migration files were added in that window. Ledger: 1,548 `^### ` headings in the file, 195 dated 12-14 → 12-21; none is dated 12-17.
- **Counts measured this run:** CI = **21** jobs under `jobs:` in `.github/workflows/ci.yml`. DB-invariant tests = **340** (`ls supabase/tests/*.sql`). `app/insights/*/` = **56** dirs, 59 `page.tsx` (53 dirs at last week's commit `79b3bf7805`; the three additions were diffed by name). Monoliths (`wc -l`): 3,486 / 2,403 / 2,195 / 2,139 / 1,429; `lib/sitemap-data.ts` 1,547. Tracked non-docs files 9,227 (8,959 with the scanned extensions).
- **The gate, first-hand (Supabase `execute_sql`, read-only):** `fmv_accuracy_weekly` joined to `collections.slug = 'nba_top_shot'`, roll-up `sum(within_25_pct·n)/sum(n)` per week and label. At 3:10 AM PT the newest week was 12-07 and job 986's last run was 12-14; at 3:42 AM PT week 12-14 was present (`computed_at` 3:37 AM PT; job `succeeded`, 139 s, "1 row"). Rows for 11-09 … 12-07 reproduce last week's figures exactly. Age and price-band splits are from the same table; its price bands are `<$10`, `$10-50`, `$50-200`, `$200+`.
- **Retention read, first-hand:** `usage_events` by `feature_name`, `occurred_at ≥ 2026-12-11 08:00 UTC`, rows whose `user_id` is in `internal_accounts` excluded: shown 27 events / 17 users (6 with `auth.users.created_at` on or after that time), click 0, dismissed 0. `alert_subscriptions`: 17 rows, 0 created since that time. `fmv_alerts`: 0 rows ever. ⚠ Events with a null `user_id` pass the exclusion; none of the shown rows changes the click count, which is zero under any filter. The event names were confirmed in `components/alerts/FirstAlertPrompt.tsx`; a click was not exercised end to end.
- **Other first-hand reads:** DB size 70,544 MB (3:10 AM PT) and 70,689 MB (3:42 AM PT); external signups since 2026-12-14 3:00 AM PT = 4 (also 4 in the trailing 7 days), external accounts 81; `gacha_onchain_cohorts` 1,332 rows; `dune_budget_state.paused = true`.
- **Not re-measured (taken from dated sources):** everything attributed to the overnight pass, the weekly health check, the roadmap-status accuracy blocks, the 3J close-out and the ledger. The health check says it did not investigate the outbound-click fall and did not measure the 12-20 cleanup.
- **Register:** the STATUS INDEX line and the six open/partial rows were read from the file; changes since `79b3bf7805` were diffed (#261, #263, #264, #266 changed; #268 added; #190, #234, #262, #66 unchanged). ⚠ **Index vs item glyphs:** the index lists #262 and #266 as 🟡 open while the items open with "RESIDUE ONLY" and "FIXED, verifying"; the index is derived from the first words, so this is a classification gap, not a contradiction.
- **Cited paths spot-checked.** Backticked repo paths with a directory prefix in the six open/partial items: **9 checked, 8 resolve** (#66 2, #190 2, #234 1, #262 1, #264 0, #266 3). An earlier version of this check had a broken pattern and inspected 0 paths while printing nothing; the counts above are from the corrected one. Bare file names without a directory were not checked. Also resolve: `docs/strategy/{roadmap-2026-10-17,go-live-2026-09,strategy-2026-11-22,topshot-builder-rules-2026-12-18}.md`, `docs/strategy/features/gacha-and-vaulted-cards.md`, `docs/reference/{known-issues-archive,architecture-notes}.md`, `docs/operations/secret-rotation-plan-2026-11.md`, `docs/audits/2026-11-04-ciso-security-audit.md`, `docs/integrations/dune-wallet-chain-history.sql`, `scripts/{demand-read.sql,gen-known-issues-index.mjs}`, `lib/entity-section-rpc.ts`, `workers/dune-proxy`, `app/sealed`, `app/insights/{pulls,trade-in-or-sell,gacha}`. **Stale or non-repo references (carried):** #234 cites `docs/handoff-2026-11-04-*`, which lives under `docs/archive/handoffs/` (frozen history); `claude/…` paths cited by this report are claude.ai Project docs, not repo files. **Stale by content, not by path:** #190's opening still names the `CLOUDFLARE_API_TOKEN` repo secret as the Trevor step, and the item does not mention the 12-14 estimate and ledger work.
- **Deletions verified by absence (`test -e`):** `lib/cart`, `lib/trade-escrow`, `app/dashboard/trade-hub`, `app/dashboard/gift`, `lib/blazers-trivia.ts`, `docs/FREEZE.md`. ⚠ `app/insights/gacha` was on this list last week and **exists again** (re-launched 12-14 on chain data). **Launch flags:** `lib/launch-flags.ts` `CANDY_MLB_PUBLIC = true`, `PANINI_PUBLIC = true`, `GACHA_ONCHAIN_PUBLIC = true`; the sealed board reads the `SEALED_BOARD_PUBLIC` environment variable, whose production value was not read.
- **Not checked:** rendered pages (including what the gacha and UFC pages say about data age), Vercel deploy state after 1:01 AM PT, the 3:13 AM PT run of job 638, the first production run of #268's fix, X/Search Console.
- This report did **not** edit `CLAUDE.md` or any source file. The one change is this file, committed alone and pushed to `main`.

---

## 9. Known-issues reconciliation (verified 2026-12-21)

The register's generated STATUS INDEX reports **266 numbered items — 4 open · 2 partial · 260 closed**. ⛔ `closed`/`open` means the item *says* so — read its own date stamp.

| # | Issue | Index status | Verified status | Evidence |
|---|---|---|---|---|
| 190 | Pre-2023 custodial pack opens / transfer hops | 🟡 **open** | Text unchanged since 12-13 (102,800 hop rows staged, awaiting Trevor); adjacent estimate + chain-ledger work shipped 12-14 and is not reflected in the item | known-issues #190; ledger 12-14 6:35 PM and 9:20 PM PT |
| 234 | FMV confidence labels are a 30-d sales count | 🟡 **open** | Unchanged text; three gate misses since its deferral | known-issues #234; first-hand gate read |
| 262 | NFL All Day placeholder plays | 🟡 **open** | **RESIDUE ONLY 12-11**; closable | known-issues #262 |
| 266 | ISR-cached entity/hub page serves a degraded panel | 🟡 **open** | **FIXED 12-07, verifying**; 12-16 closure retracted 12-18; wide-set timeouts ~1/day, last-good copy served | known-issues #266; ledger 12-18 6:01 AM PT |
| 264 | Top Shot wrong-base parallels + phantom editions | 🟠 **partial** | 12-15 check could not run (Dune spent); moved to 2-14; phantom half met | known-issues #264 |
| 66 | SEO / zero external links | 🟠 partial | Unchanged; held on the gate pass + drop day | known-issues #66 |
| 261 | Acquisition DATE unprovable from our own tables | ✅ closed | **CLOSED 12-14** — 20,088 rows written; gap 20,092 → 4 | known-issues #261; ledger 12-14 10:51 AM PT |
| 263 | Binder Sold-tab pack-reveal history | ✅ closed | **CLOSED 12-14** — 106,602 reveal rows loaded | known-issues #263; ledger 12-14 1:25 PM PT |
| 268 | ASK_ONLY ULTIMATE FMV = raw ask ~16 h/day | ✅ closed | **Opened and RESOLVED 12-20** (`20261220185306`); first production run not read here | known-issues #268; ledger 12-20 ~10:55 AM PT |

**Tally (per the register's own STATUS INDEX):** **266 numbered items — 4 open · 2 partial · 260 closed**, newest slot **#268**. Plus the go-live plan with the gate streak at **0** (wk 12-14 HIGH 71.1 / MEDIUM 58.6), a null retention test, Dune paused to 1-13, DB at 70.5–75.2 GB by hour, **21-job CI**, **340 DB-invariant test files**, and **56 `/insights` surface directories**.
