# Rip Packs City — Project Health Report

**Date:** 2026-11-30
**Compiled by:** Claude (Cowork) — automated weekly run
**Sources:** `CLAUDE.md` + `docs/reference/known-issues.md` (generated STATUS INDEX, now reading **261 numbered items — 5 open · 1 partial · 255 closed**, newest slot **#263**), the canonical forward plan `docs/strategy/roadmap-2026-10-17.md`, `docs/reference/roadmap-status.md` (the 11-07 headline-metric block, the 11-04 price-accuracy block + the **11-23 gate-week-2 read**, the **11-24 demand re-read** of 11-17..11-24 PT, the 11-20 activity+concierge review, the 11-17 activity review, and the **11-22 "Decisions taken"** block + the "Open items" / "Needs Trevor" ledgers), `docs/reference/architecture-notes.md`, `docs/strategy/go-live-2026-09.md` §6, `docs/overnight/metrics-latest.json` (the 2026-11-30 ~1:10 AM PT overnight pass) plus the 2026-11-30 ~1:15 AM PT mount HEAD for the most recent live read, and first-hand file-tool + shell scans over the connected repo (`git`, `grep`, `wc`, `ls`) at ~03:10 AM PT.
**Scope:** A single consolidated, themed view of open work — the numbered known-issue slots (`#0–#263`), the go-live framing, the prioritized actions, the overnight operational queue, and the in-code marker inventory — with suggested severity, effort, and a recommended sequence.
**Prior report:** `PROJECT_HEALTH_2026-11-23.md` (7 days ago). This regeneration mirrors its structure. `_2026-11-16.md` … `_2026-05-22.md` (twenty-nine earlier reports) also live in `docs/health/`.

> **Biggest change since 2026-11-23 — two new collections went live (MFL + BALLERZ, 11-28), the register drained hard (open+partial 12 → 6), and the week's honest headline is that demand kept falling for a third straight week and the activation emails are not converting.** The week shipped **1,277 commits since 11-23** (up from last week's 830 — the heaviest week in this report's history), again almost all interactive Cowork / Claude Code; the autonomous pass stayed green-and-idle every night (the 11-30 pass shipped 0, reverted 0). The dominant workstreams were (1) **the MFL + BALLERZ go-live** — two new **item-grain** Flow collections (every NFT one-of-a-kind, no edition/serial; rows in `flow_items` / `flow_item_sales`), registered in `lib/collections.ts` on Trevor's "go live with both collections" (11-28), with a heavy wave of post-launch fixes on 11-29 (a signed-in collector's binder now opens their saved Dapper wallet; MFL Player card art and Ballerz IPFS art added to the CSP and served through a same-origin IPFS proxy on the Filebase gateway; MFL pack-return values; MFL Player fresh-pull-aware pricing); (2) **the "resolve these still open" register pass (11-23 late morning)** — eight items closed in one sitting: **#235, #249, #258** (were open) and **#209, #210, #218, #228, #229** (were partial), with their full text moved verbatim to the new `known-issues-archive.md` on 11-24; (3) **the demand re-read owed "on/after 11-24"** — the first measurement of whether the activation email layer converts, and it did not: the 11-23 weekly email went to 56 members and brought **4 visits**, engaged browsers fell **82 → 51** (third week of decline), signups **3 → 1**; and (4) **the Top Shot realised-sales gate held through week 2** (11-16: HIGH 83.3 / MEDIUM 73.1, both ≥ 70 %), with **week 3's row landing today (Mon 11-30 ~3:37 AM PT)**. The register grew **+2 slots (#262–#263)** and **closed +8 (247 → 255)**; open+partial moved **16 → 6** (now **5 open · 1 partial**). The current open set is the FMV relabel (#234, computed but deferred), the Dune pre-2023 lane (#190), the acquisition-date fill (#261, narrowed), and two new items — the All Day placeholder plays (#262) and the Sold-tab pack-reveal history (#263) — plus one partial, the SEO external-links hold (#66).

> **Overnight reality — GREEN and idle by design, again, every night this week.** The 2026-11-30 ~1:10 AM PT pass (Cowork cloud, push-capable via the laptop-VM `.rpc-git-cred` route — cloud push denied, repo not in this scheduled session's authorized set; no `FREEZE`) **shipped nothing** and logged a quiet, healthy night: the two monitor-inbox candidates since the last pass (a Panini collector-walk browser-reopen; a `wallet-pack-value-cache` budget revert to 90 s) were both **already fixed by the 11-29 evening Claude Code wave** and verified here. Security scans clean on all four arms; **0 trust breaches, 43/43 arms ok, no UNKNOWN rows.** The one stalled pipeline is the deliberately-paused Candy `candy-orphan-one-of-one-editions` deleter (job 851, see §2.3); the one MEDIUM alert (`gha-schedule-watchdog`) is fully attributed to that paused job plus GitHub Actions schedule jitter and self-clears daily. The week's shipping was all interactive Cowork / Claude Code sessions.

> **Traction reality — demand fell for the THIRD straight week and the activation emails are not bringing people back.** The 11-24 read (11-17 8:30 PM → 11-24 8:30 PM PT, `scripts/demand-read.sql`) shows **184 human browsers / 258 visits**, **51 engaged browsers** (82 the week before, 134 the week before that — a third consecutive drop), **11 external signed-in users** (down from 20, from 36 two weeks ago), **1 signup**, and **0 concierge human messages** (second week at zero, instrument proven live). The 11-23 weekly email went to **56** members (0 skipped, 0 guard errors) and brought **4 one-page visits** via `utm_source=email`; the per-member player-deal-alert line produced **0** targeted alert subscriptions (the 3 alerts created came from one member, all Discord, no player filter). The honest read, in the roadmap-status block's own words: engagement is down for the third week running, and the only thing that has moved daily users is a challenge — whose date remains Trevor's call (deferred 11-20: "we'll do a challenge later"). ⚠ The user gate is **100 WAU**; outreach is still off by directive (10-14). The activation layer (Day-1 wallet email, weekly email, player deal-alerts, binder save card, no-account look-up) is built and measured, and the measurement says it is not yet the lever.

> **Accuracy gate — week 2 MET; week 3's read lands today.** On the Top Shot realised-sales gate (`fmv_accuracy_weekly`, within ±25 %, HIGH and MEDIUM each ≥ 70 % for four consecutive weekly reads + a drop day), the weeks read **10-26 74.3 / 69.1 ✗ · 11-02 75.5 / 69.7 ✗ · 11-09 80.1 / 74.1 ✓ (week 1) · 11-16 83.3 / 73.1 ✓ (week 2)** — **2 of 4 consecutive weeks met.** Weeks 3 and 4 are the 11-23 and 11-30 PT weeks, whose rows land **Mon 11-30 ~3:37 AM PT (today, ~30 min after this scan)** and **Mon 12-07**; no drop day has been read. The gate is scored on the **current** label definition: #234's one-segment relabel (MEDIUM ≤ 7 d · 3+/90d → HIGH) is computed but **deferred until after the gate**, because applying it mid-streak re-scores 11-16 MEDIUM from 73.1 → 62.6 and would restart the clock (the pooled-across-a-change trap). ⚠ Watch the MEDIUM 8–30 d segment (n ≈ 2,300/week, read 62.9 % on 11-16): if MEDIUM fails the gate, that is the segment, and the lever is its price (last-sale age), not its label. The older HIGH/MEDIUM-share weekly-mean legs (`rpc_trust_health_history`, 11-07 block, **now 23 days old**; no FMV route change re-measured them this week) still read Top Shot 45.6 %, All Day 26.8 %.

> **Cost / storage — ~60.3 GB, up ~3.5 GB on the Panini walk plus the two new collections.** Live read: DB **60,330 MB (~60.3 GB)** at the 11-30 1:10 AM pass (up from 56,823 MB last week; +869 MB vs the prior overnight read). The operating band has stepped up again to **~58–60 GB**. Durable growth is still mostly Panini: editions **55,857 → 58,928 (+~3,071 week-over-week — another heavy collector-walk week)**, `panini_card_serials` remains the main DB-size driver; MFL/BALLERZ item rows add to it. Compute stays **LARGE** (resized 09-20). ⚠ The ~4.2 GB June DB-size baseline doc remains **badly stale** — the real operating baseline is now ~58–60 GB; resetting it so it stops reading as a ~14× regression is still an open housekeeping item.

> **Platform context.** Top Shot's public REST API stays dead; the Atlas backend is the feed and answers a Cloudflare 403/404 on some lanes by design (self-healing; the chronic Atlas/Flow lanes account for the info-level pipeline alerts on the 11-30 pass, all designed outcomes). **Flowty stays RETIRED (10-30).** **`#218` (Dapper Studio GraphQL 530 to every request) was CLOSED 11-23** as an accepted upstream outage — the Sniper reads book freshness from on-chain secondary sales and marks a stale book as frozen; pack asks and chain pack sales still move via Atlas. **Candy/Solana is LIVE** — its on-chain 7Aru / Tensor capture keeps real sales flowing (live FMV HIGH+MED 33 → 108), but the `candy-orphan-one-of-one-editions` deleter (job 851) was found deleting *held* 1/1 editions after a wmc prune and was **deliberately paused 11-29**; the census is re-creating them (editions dipped to 17,463, now recovering through 21,384 toward 21,535; resume owned by a scheduled task Mon 5 PM PT). **UFC Strike is on Aptos since 2026-11-15; the Flow side is closed** (0 Flow sales; honestly labelled). NFL All Day secondary-market only. Panini = WC Prizm + basketball plane (`PANINI_PUBLIC = true`); the collector-walk runs on Trevor's laptop (now on an 8-hourly FULL regime). **MFL + BALLERZ are NEW and LIVE (11-28)**, item-grain, in `flow_items` / `flow_item_sales`; Ballerz art is served through a same-origin IPFS proxy (Filebase gateway, after ipfs.io bot-challenged browsers). **Giveaway instant delivery is LIVE and proven** (vault `0x38300125d58f76d1`). **Dune work advanced heavily on #190** (≈98k Top Shot acquisition rows imported); the remaining hop/N/S/X passes and #261/#263 are **blocked on the Dune credit reset Dec 13 4 PM PT**.

> This is a snapshot. `CLAUDE.md` + `docs/reference/known-issues.md` are the source of truth for project memory; `docs/overnight/` for what shipped; `docs/strategy/roadmap-2026-10-17.md` for the plan. This doc reorganizes them for triage. **Severity and effort tags throughout are suggestions, not gospel.**

> **Report location stays clean.** All reports (this one included) live in `docs/health/`; the repo root holds none (verified this run).

---

## 1. At a glance

| Bucket | Count | Notes |
|---|---|---|
| Known-issue slots tracked | **#0–#263** | Register STATUS INDEX: **261 numbered items — 5 open · 1 partial · 255 closed**. 2 new slots (#262–#263) since last week. See §9. |
| Known issues — resolved/closed since last week | **+8 net** | Closed count rose 247 → 255. Moved off the open/partial list: #235, #249, #258 (were open) and #209, #210, #218, #228, #229 (were partial) — all CLOSED 11-23, text archived to `known-issues-archive.md` 11-24. See §6 / §9. |
| Known issues — open / partial | **6** | **5 open** (#190, #234, #261, #262, #263) + **1 partial** (#66). Down from 12 last week. — §3 / §9 |
| Known issues — 🚨 live trust breach | **0** | On the 11-30 pass: **0 breaches, 43/43 arms ok, no UNKNOWN rows**. `topshot_impossible_parallel_serials` 0; `v_fmv_sanity_flags` 0; `edition_integrity_flags` **8** (bar 250); all `*_fmv_stale` ≤ 1.5 h / ok. — §2.4 |
| Known issues — needs Trevor, operator | **few** | **#190** Cloudflare worker secret for the Dune lane + go/no-go on staged imports; **#261/#263** Dune credits (reset ~12-13); secret-rotation TIERS + S1/S3/S6 console tokens + **C2** postal address + **#22** Dapper session rotation; **#58** OpenSea key (optional); **#66** external links (gated on the gate pass); the 2026-27 leaderboard scoring question. — §2.6 |
| Known issues — removed from the tree by decision | 3 | #1 Cart, #3 Trade Hub, #3b Gifting — DELETED (read-only pivot). Verified still absent this run. |
| Go-live plan | **M1–M11 + B1–B5** | `docs/strategy/go-live-2026-09.md`. Top Shot = realised-sales accuracy (HIGH+MED each ≥ 70 % ×25 for 4 weeks + a drop-day); **2 of 4 weeks met**; weeks 3–4 land 11-30/12-07. Demand is the binding bar. — §2.1 |
| Commits since last report | **1,277** | `git log --since 2026-11-23` on the connected mount. Authors: Claude (interactive) 1,152, Trevor 65, rpc-daytime-monitor 16, Cowork / Claude (Cowork) 27, rpc-migration-autorecover 6, assorted nightly/overnight/surface-QA passes ~11. Mount HEAD `c35acb42a` 2026-11-30 ~1:15 AM PT (RPC nightly); mount is level with origin. |
| Accuracy — the HIGH/MEDIUM-share legs | **Per-collection weekly-mean legs (11-07 read, 23 d old)** | Top Shot **45.6 %**, All Day **26.8 %**, Pinnacle 32.7, Candy 48.1, Panini 45.7, Golazos 0.2, UFC 0.0 (sentinel). Not re-measured this week (no FMV route change). — §2.1/§2.3 |
| Accuracy — the realised-sales number (the gate) | **`fmv_accuracy_weekly`, within ±25 %** | **wk 11-09 HIGH 80.1 / MED 74.1 ✓; wk 11-16 HIGH 83.3 (n 8,093) / MED 73.1 (n 14,096) ✓.** 2 of 4 consecutive weeks met; week 3's row lands Mon 11-30. — §2.3 |
| Demand (the critical-path number) | **third weekly decline; emails not converting** | 11-24 read: **184 browsers / 258 visits, 51 engaged (↓ from 82), 11 signed-in (↓ from 20), 1 signup, 0 concierge human msgs.** Weekly email 56 sent → 4 visits. Gate **100+ WAU**; **no outreach** (10-14). — §2.1 |
| Open overnight operational items | **standing queue** | #190 Dune→DB lane (worker secret + staged-import go/no-go); #261/#263 Dune credits (~12-13); #58 OpenSea (optional); secret-rotation tiers + S1/S3/S6 + C2 + #22; DB-size baseline reset. — §2.6 |
| Net-new structural workstream | **2 new collections** + 2 live + utility + giveaways + physical-cards proto | **MFL + BALLERZ LIVE (11-28), item-grain** (`flow_items`/`flow_item_sales`). Plus Candy/Solana LIVE, Panini (heavy walk, 58,928 editions), the collector-utility layer, live giveaways, Fast Break, the off-by-default physical-cards prototype. — §2.8 |
| Prioritized next actions | **canonical** | `roadmap-2026-10-17.md` (accuracy-is-the-gate) + `go-live-2026-09.md` + the 11-22 gate redefinition. Gate: **100+ WAU**, no outreach, no infra spend pre-revenue. See §4. |
| In-code TODO markers | **0 actionable** | Measured this run (`git ls-files` + tree-walk `grep` over **8,099** tracked non-docs source files): **6** match lines, all narrative/false-positive (incl. the `$X,XXX.XX` literal). — §5 |
| Test / DB-invariant pins | **323 `supabase/tests/*.sql` files** | +6 vs last week's 317 (measured this run, `ls`). |
| CI jobs (ci.yml) | **21** | Measured this run under `jobs:` — unchanged from last week (same 21). See §8. |
| Public `/insights` surfaces | **46** | Measured this run: 46 `app/insights/*/page.tsx` surface dirs (+7 vs last week's 39; 47 `page.tsx` incl. the index). |
| Active revenue-blocking items | 0 | By decision — monetization tabled until 100+ WAU. |

**Health read:** The heaviest shipping week on record — 1,277 commits, almost all interactive, the autonomous pass green-and-idle every night — and most of the volume went into **standing up two new collections (MFL + BALLERZ) and stabilizing them** after a signed-in collector (Trevor, on his phone) hit two go-live defects the unit tests could not see. The register's open work *shrank dramatically* (12 → 6) in a single "resolve these still open" pass that closed eight items at once, including the Dapper 530 outage (#218) accepted as upstream and the two pricing-cap partials. The honest counterweight is the traction read: the Dame Time surge's residual kept bleeding off, engagement fell for a third straight week, and the activation email layer — the explicit bet after the surge did not retain — converted essentially nobody (56 sends → 4 visits, 0 targeted alerts, 1 signup). The concentrated risks: **(1) retention/activation** — nothing in the self-serve product is yet pulling users back, and by the roadmap's own read only a challenge moves daily users (date is Trevor's); **(2) the new collections' data quality** — MFL/BALLERZ are a week old and still being corrected, and the Candy 1/1 deleter (job 851) had to be paused after it deleted held editions; and **(3)** DB growth — ~60.3 GB and climbing. The accuracy gate, by contrast, is genuinely healthy: 2 of 4 weeks met, week 3 reading today. Live user-facing trust is clean (0 breaches, 0 impossible serials, 0 FMV sanity flags).

### Themes

| Theme | Items |
|---|---|
| **Launch / activation (the whole critical path)** | Public + self-serve. **Demand fell a third week** (engaged 134 → 82 → 51; signed-in 36 → 20 → 11; signups 21 → 3 → 1); the activation email layer did not convert (56 sends → 4 visits, 0 targeted alerts). Gate **100+ WAU**, **outreach off** (10-14); next lever is a challenge (date Trevor's). (§2.1) |
| **MFL + BALLERZ go-live (the week's build arc)** | Two new **item-grain** Flow collections live 11-28; a heavy 11-29 fix wave (collector binder opens the saved Dapper wallet; CSP for MFL/Ballerz art; IPFS proxy on Filebase; MFL pack-return values + fresh-pull-aware Player pricing). QA signed-in on a real account before calling a new collection live. (§2.8) |
| **Register drain — eight items closed in one pass** | 11-23 "resolve these still open": #235, #249, #258 (open) and #209, #210, #218, #228, #229 (partial) all CLOSED; text archived to `known-issues-archive.md` 11-24. Open+partial 12 → 6. (§6/§9) |
| **Pricing accuracy — "the anchor of everything"** | Realised-sales gate: wk 11-09 HIGH 80.1 / MED 74.1 ✓, wk 11-16 HIGH 83.3 / MED 73.1 ✓ (2 of 4). #234 relabel computed, **deferred** until after the gate (applying it mid-streak re-scores week 2). Week 3 reads today. (§2.3) |
| **Candy 1/1 deleter paused (data-quality)** | `candy-orphan-one-of-one-editions` (pg_cron 851) was deleting *held* 1/1 editions after a wmc prune; PAUSED 11-29; census recovering editions (17,463 → 21,384 → 21,535). Candy live FMV HIGH+MED 33 → 108. (§2.3) |
| **Pre-2023 / acquisition-date lanes (#190, #261, #263)** | #190: ~98k Top Shot acquisition rows imported from Dune this cycle; remaining transfer-hop + N/S/X passes blocked on the Dune reset (Dec 13). #261 narrowed (pack pulls dated from own tables, 13,001 → 25). #263 NEW — Sold-tab pack-reveal history, blocked on Dune. (§2.3) |
| **NFL All Day placeholder plays (#262, NEW)** | The chain is not the game record for plays Dapper mints before the play exists; 297 placeholder editions repaired from All Day's own records + 530 home=away editions fixed; standing/seasonal because every new season mints new placeholders no writer refreshes. (§2.3) |
| **SEO external-links hold (#66, PARTIAL)** | Re-gated 11-23: outreach now waits on the **4-week realised-sales gate pass** (weeks 3–4 read 11-30 and 12-07) + its drop-day leg, not on #234's relabel (labels are never shown). Code items done. (§2.3) |
| **Live trust — user-facing CLEAR, 0 breaches** | 43/43 arms ok; `topshot_impossible_parallel_serials` 0; `v_fmv_sanity_flags` 0; `edition_integrity_flags` 8; all `*_fmv_stale` ≤ 1.5 h; no UNKNOWN. (§2.4) |
| Security | scans clean all four arms + drift checks `[]`; CISO remediation closed (#229 accepted-residual); rotation tiers + S1/S3/S6 + C2 remain operator items; #60 (can't revoke anon from net/cron schemas) carried, needs Supabase support. (§2.4) |
| Product simplification — READ-ONLY pivot | Cart / Trade Hub / Gifting **DELETED** — verified still absent. (The Trade Room is no-custody, signed, user-to-user.) (§2.9) |
| Tech debt / refactor | Monoliths re-measured (grew): DashboardClient **3,415** / SniperClient **2,366** / CollectionTabClient **2,101** / CollectionAnalyticsClient **2,057** / MarketClient **1,429** (§3) |
| DB-size baseline | The June ~4.2 GB baseline doc is still stale; operating ~58–60 GB on the Panini walk + new collections. Reset it (§2.6) |
| Pinnacle FMV dip (watch) | FMV HIGH+MED Pinnacle **930 → 752** (−117 vs the prior overnight too); unexplained, not a staleness breach (`pinnacle_fmv_stale` 1.5 h / ok). Re-derive before acting. (§2.3) |
| Deferred hardening (intentional) | Public INSERT-policy size-caps done, rate-limit/`bot_score` half open; `owner_key`→`user_id`; Golazos `highest_offer` gap (settled); `INGEST_SECRET_TOKEN` rotation owed; `buildTopshotPoolPayload` fabricated-divisor (latent, no live caller) |

---

## 2. Critical path — start here

Go-live is **operationally done** (public + self-serve). The forward plan is **`docs/strategy/roadmap-2026-10-17.md`** (canonical; accuracy is the GATE) plus **`docs/strategy/go-live-2026-09.md`**, amended by the **11-22 strategy read** (`docs/strategy/strategy-2026-11-22.md`): the Top Shot gate is realised-sales accuracy (HIGH and MEDIUM each ≥ 70 % within ±25 % for four consecutive weekly reads, plus a drop-day ≥ 70 %, plus M3–M11), and All Day's M2 no longer gates Top Shot. The binding user bar is **100+ WAU**, and **outreach is off** (Trevor, 10-14).

### 2.1 Launch + activation — demand fell a third week; the activation emails did not convert — `Severity: High · Effort: Medium (built + measured, no outreach by directive)`

Read-only tabs are anonymous for the published Flow collections (now including MFL + BALLERZ); cost-basis/P&L, saved wallets, watchlist, `/dashboard/*`, the Trade Room, and every mutation stay behind sign-in.

- **The 11-24 demand re-read (11-17 8:30 PM → 11-24 8:30 PM PT, `scripts/demand-read.sql`):** **184 human browsers / 258 visits**, **51 engaged browsers** (82 the prior week, 134 the week before — three consecutive declines), **11 external signed-in users** (down from 20, from 36 two weeks ago), **1 signup**, **0 concierge human messages** (second week at zero; a headless open+close confirmed the instrument is live, so the zero is real). Sources: direct 218 (182 one-page) · Google 18 · ChatGPT 16 · email 4 · X 2. Window complete (`usage_events` retains ~31 days).
- **The activation emails are not converting.** The 11-23 weekly email sent **56** (0 skipped, 0 guard errors) and brought **4 one-page `utm_source=email` visits** in the ~36 h after. The per-member player deal-alert line produced **0** targeted subscriptions; the 3 `alert_subscriptions` created came from one external member, all Discord, no player filter. `fmv_alerts` is still 0 rows ever. The 11-17 surfaces, second week: `anon-value-lookup` 1, `anon-save-cta-shown` 2, `binder_save_signup` 0, `watch-edition-open` 1.
- **The honest verdict (roadmap-status 11-24 block):** engagement is down for the third week running, and the email is not bringing people back. Per the 11-20 note, the only thing that has moved daily users is a challenge, and its date is Trevor's call (deferred 11-20: "we'll do a challenge later").
- **Accuracy (the gate):** on `fmv_accuracy_weekly` (within ±25 %), wk 11-09 HIGH 80.1 / MED 74.1 and wk 11-16 HIGH 83.3 / MED 73.1 — two of four consecutive weeks met. The old share-series legs (11-07, 23 d old) still read Top Shot 45.6 / All Day 26.8. ⚠ Read the series, not the leg.

The critical-path read stays sober: the first demand event (Dame Time) did not retain, and the activation layer built in response has not converted its first real audience. The single most important line in the next report is whether a challenge is scheduled and whether anything in the self-serve product gives one-time traffic a reason to return. Hold outreach until the 100-WAU gate opens.

### 2.2 Public intelligence surfaces — 46 public — `Severity: n/a (shipped) · context`

All 46 built surface dirs in `app/insights/` are public (measured this run: 46 surface `page.tsx`, up from 39; 47 including the `/insights` index). The +7 reflect new boards shipped this week (several tied to the new collections and to Fast Break). The per-collection squeeze split persists so a crawler/unfurler sees the right collection (the 10-27 architecture note). Carried honesty risks `#50` (`/insights/pack-reality` ranker) and `#33`-class (ISR bakes a failed read into the `revalidate` window) remain as standing design considerations; the per-page #249 that tracked the latter was **closed 11-23**.

### 2.3 Data-intelligence — the register drain + two new collections + the acquisition-date lanes — `Severity: Medium (correctness) · Effort: mixed`

**FMV HIGH/MEDIUM counts (11-30 overnight pass):** Panini 25,510 (HIGH 2,575 + MED 22,935), NBA Top Shot 7,290 (HIGH 2,025 + MED 5,265), NFL All Day 1,836 (HIGH 189 + MED 1,647), Pinnacle 752 (HIGH 216 + MED 536 — ⚠ down from 930 last week; watch), Candy 108 (MEDIUM 108 / LOW 1,015 / STALE 2,050, no HIGH — recovered from 33 last week), Golazos 1, UFC 0 (closed-market honest label; STALE 579 / NO_DATA 43 / SALES_ONLY 3 — market on Aptos since 11-15). *(MFL/BALLERZ are item-grain and priced through the `flow_items` lane, not the edition FMV columns.)*

**Shipped / landed since last week:**

- **MFL + BALLERZ went LIVE (11-28) and were stabilized 11-29.** Two new item-grain collections (every NFT one-of-a-kind, no edition/serial), registered in `lib/collections.ts`. Fixes: a signed-in collector's binder now opens their saved Dapper wallet (saved wallets are scoped per collection, so a new Dapper-wallet collection needs the any-saved-Flow fallback); MFL Player card art host and Ballerz IPFS art added to the CSP; Ballerz art served through a same-origin IPFS proxy on the Filebase gateway (ipfs.io bot-challenged browsers); MFL pack-return values from comparable Player sales; MFL Player prices made fresh-pull-aware. Scoping + handoffs live in Project docs (`claude/mfl-ballerz-scoping-2026-11-28.md`, `claude/handoff-2026-11-28-mfl-ballerz-go-live.md`).
- **#262 — NFL All Day placeholder plays RESOLVED-IN-PART (NEW, 11-25, standing).** The chain is not the game record for plays Dapper mints before the play exists. Closed in-thread: All Day series show the contract's names; 530 home=away editions fixed (Top Shot 292 restored from chain, guard trigger added); 297 All Day placeholder editions repaired from All Day's own records; the on-chain edition builders now write no game for a placeholder play. Still open by nature: ~20 2025 plays All Day itself lists with one team twice (left NULL — honest), and every new season mints new placeholders that no insert-only writer refreshes.
- **The Candy 1/1 orphan deleter was PAUSED (11-29).** `candy-orphan-one-of-one-editions` (pg_cron 851) was deleting *held* 1/1 editions after a wmc prune; paused by focus/ledger; the census is re-creating them (editions 21,535 → trough 17,463 → 21,384 and climbing). Resume owned by a scheduled task Mon 5 PM PT.

**New / open:**

- **`#234` — relabel from measured accuracy (OPEN, computed, DEFERRED).** Both post-11-04 weeks are in (11-09, 11-16). Exactly one segment earns a different label: MEDIUM · last sale ≤ 7 d · 3+/90d → HIGH (75.0 / 75.2). It is **not applied now** because moving it out of MEDIUM re-scores 11-16 MEDIUM 73.1 → 62.6, retroactively failing gate week 2 and restarting the clock for a label-definition change (not a price change). Decision: score the gate on the current definition through the 11-30 week (read Mon 12-07), then apply the relabel (one segment, label only). Labels stay INTERNAL (Concierge rule 3).
- **`#190` — pre-2023 custodial pack opens (OPEN, reopened 11-14).** Dune Analyst (4,000 credits/mo) was bought and connected; this cycle imported **39,274 marketplace + 59,283 provenance Top Shot acquisition rows** (≈$1.3M + $124k of priced buys) into `moment_acquisitions`, staged and reviewed before each write. Remaining of 306,004 held: ~27,934 no-row + 3,280 unpriced — the 24,832 plain transfers (hop data computed, not loaded; one hop-v3 run cost 1,647 credits and paused the budget) and the N/S/X residue. **Blocked on the Dune credit reset (Dec 13 4 PM PT);** the hop lane resumes via a standalone scheduled task. The Dune→DB worker lane still needs the `CLOUDFLARE_API_TOKEN` repo secret (Trevor) and the new query id allowed in the dune-proxy var.
- **`#261` — acquisition DATE unprovable from our own tables (OPEN, NARROWED 11-23).** The undated **pack pulls** did not need Dune — `pack_open_pulls.pack_nft_id` → `pack_rips.sealed_at` is the open-event block time (equals the independent `allday_pack_pull.sealed_at` on all 1,487,682 shared packs), so `backfill_pack_pull_dates()` dated **Top Shot 1,746 + All Day 11,230** and the undated-pack-pull count fell **13,001 → 25**. Still needs chain history (Dune reset): held moments with NO acquisition row (Pinnacle ~7.6k, All Day ~9.4k, UFC 609, Golazos 157) and Top Shot kind-S re-deposits. A 11-24 check found no own-table win left for *saved* wallets.
- **`#263` — Sold-tab pack-reveal history (OPEN, NEW 11-27, blocked on Dune).** The binder Sold tab cannot say what a buyer pulled from a pack opened before block 130290659 / 2025-10-14 — **18,564 Top Shot + 3,375 All Day sold packs** have no pull rows, and no Flow node, Atlas, Top Shot GraphQL or Find Labs serves them. Many read-side fixes shipped 11-27 (marketplace sales now read, boxes/cases from chain, a due-list instead of re-probing 40k packs a tick). **Exit:** `PackNFT.Revealed` via Dune; scheduled task runs it 12-14. Decided 11-27: no paid credits — wait for the reset.
- **`#66` — SEO (PARTIAL, needs Trevor):** every code item done; **re-gated 11-23** — outreach now waits on the **4-week realised-sales gate pass** (weeks 3–4 read 11-30 and 12-07) plus its drop-day leg, not on #234's relabel (labels are never shown, Concierge rule 3). Then the order is the Flow ecosystem directory listing, the public README, a community tools thread. External, under Trevor's name.
- ⚠ **Pinnacle FMV dip (watch, not a filed item).** FMV HIGH+MED Pinnacle fell **930 → 752** week-over-week (−117 vs the prior overnight read as well). It is not a staleness breach (`pinnacle_fmv_stale` 1.5 h / ok) and the metrics do not explain it. Re-derive the per-tier counts before acting.

### 2.4 Security, confidentiality + test infrastructure — `Severity: Medium (clean scans; 0 breaches) · Effort: mostly landed`

- **The CISO security-audit remediation (#229) was CLOSED 11-23 (accepted residual).** The full vuln/pentest pass (`docs/audits/2026-11-04-ciso-security-audit.md`) had shipped the trade-room relay guard, wallet-verification binding, input validation, `.npmrc` hardening, constant-time secret compares, Dependabot, WAF deny rules, 9 sensitive env secrets, MFA across every provider, and `main`-branch protection; the two generic rate-limit rules were decided dropped. **Still owed (now operator-queue, not a filed open item):** the secret-rotation TIERS in `docs/operations/secret-rotation-plan-2026-11.md`, plus S1/S3/S6 console tokens, C2 postal address, and the #22 Dapper session rotation. Re-audit cadence quarterly, next 2027-02-04.
- **Security scans clean** (invariants, anon-write holes, rls-off-base-tables, secdef-anon all `[]`, plus search-path / txn-control / cursor-rewind / cross-collection-mat / suppression-parked / suppression-count / backward-cursor drift all `[]`, per `rpc_ops_snapshot.security`, the 11-30 pass).
- **Live trust — user-facing clear, 0 breaches.** 43/43 arms ok; `topshot_impossible_parallel_serials` 0; `v_fmv_sanity_flags` **0**; `edition_integrity_flags` **8** (bar 250); `trust_precompute_max_age` 5.3 h; all `*_fmv_stale` ≤ 1.5 h / ok; `sentinel_ts_uuid_editions_48h` 0; **no UNKNOWN rows**.
- **`#60` (carried):** Postgres cannot revoke `anon`/`authenticated` from the `net`/`cron` schemas; real fix needs Supabase support.
- **DB-invariant SQL layer: 323 `supabase/tests/*.sql` files** (+6, measured this run). CI is **21 jobs** in `ci.yml` (unchanged). **Never lower thresholds to green a build.**

### 2.5 Automation / asset hygiene — `Severity: Low–Medium · Effort: ongoing`

**`#235` — the unnamed external crawler was CLOSED 11-23.** Both WAF rules (a Vercel rule keyed on JA4 digest, Challenge; a custom Challenge on the Tencent Cloud ASN) remain live; the item closed as the WAF mitigations standing. ⚠ Challenge will also challenge our own cloud QA sweeps — keep `RPC_QA_CONC` low and read a challenge page in a sweep as this rule, not an outage.

⚠ **`#34` — Sentry dark; no-spend DECIDED** — the `window.onerror`/rejection beacon → `usage_events.client_error` is the detector (Sentry dark since 08-18). ⭐ The `#114` dashboards stay ported to claude.ai artifacts. The true-mobile QA instrument (`scripts/qa/mobile-sweep.mjs`, real Chromium at 390/320 px) remains the only real mobile instrument. On the 11-30 pass the one new runtime line is a benign IPFS-media race-loser logged as Error (×4) from the new Ballerz proxy.

### 2.6 Overnight operational queue — `Severity: Low–High (mixed) · Effort: mixed`

Health scans GREEN on the 11-30 pass (the one stalled pipeline is the deliberately-paused Candy job 851). Open items for Trevor / operator / Claude Code:

| Item | Issue | Severity | Notes |
|---|---|---|---|
| **#190 — Dune→DB lane** | Pre-2023 custodial pack opens; ~98k rows imported, transfer-hop + N/S/X residue blocked. | Med (needs Trevor) | Set `CLOUDFLARE_API_TOKEN` repo secret / allow the new query id; go/no-go on staged imports; Dune credits reset ~12-13. |
| **#261 / #263 — acquisition-date + sold-pack reveals** | Held-moment dates and sold-pack pull history that need chain history. | Med (needs data) | Blocked on Dune credits until ~Dec 13 4 PM PT; scheduled tasks armed for 12-14. |
| **Secret-rotation tiers + S1/S3/S6** | CISO rotation TIERS (`secret-rotation-plan-2026-11.md`) + cron-job.org / GHA / Vercel console tokens. | Med (operator) | Do before marketing. |
| **C2 postal address** | CAN-SPAM commercial-email footer; digests stay flag-off until it exists. | Med (operator) | Set `RPC_SENDER_POSTAL_ADDRESS` (one Vercel env var). |
| **#22 Dapper session rotation** | GitHub purge done; the exposed Dapper session still wants rotating. | Med (operator) | Trevor's account. |
| **#58 OpenSea key** | Candy fed on-chain, so the ME key is optional. | Low (optional) | Create only if Candy needs a freeze-vs-move discriminator. |
| **DB-size baseline doc** | The June ~4.2 GB baseline reads as a ~14× regression against ~58–60 GB operating. | Low (housekeeping) | Reset it; keep the Panini walk + new collections on watch. |
| **Candy job 851 resume** | The 1/1 orphan deleter is paused after deleting held editions. | Low–Med (scheduled) | Resume + fix owned by a scheduled task Mon 5 PM PT; census recovering meanwhile. |

### 2.7 Pack EV / pack-viz — `Severity: Low–Medium · Effort: upstream-blocked`

Pack-EV surfaces label rows for packs nobody can buy and disclose AllDay/Golazos EV as an original-supply model; Candy leads with Typical-Pull median; **MFL pack returns** now show past openings valued from comparable Player sales (minimum-50 / stale-guarded). The Dapper Studio 530 outage (formerly #218) was **closed 11-23** as an accepted upstream outage — it still degrades the TS/AD/Golazos pack-sales walkers, Golazos/Pinnacle pack opens and AD/Golazos pack EV, but pack asks and chain pack sales move via Atlas and the Sniper marks a ≥ 2 h stale book as frozen. Upstream, not an RPC regression.

### 2.8 Chain foundation — MFL + BALLERZ NEW and LIVE, Candy LIVE, Panini walked heavily, physical-cards proto, live giveaways — `Severity: Low (shipped) · Effort: landed`

- **MFL + BALLERZ — NEW, LIVE (11-28), item-grain.** Every NFT is one-of-a-kind (no edition/serial); rows live in `flow_items` / `flow_item_sales` (`lib/flow-items`). MFL = Metaverse Football League Players / Clubs / Packs (`MFLPlayer`, `/public/MFLPlayerCollection`); BALLERZ = 9,902 minted one-of-a-kind avatars (Gaia sets 1–3; 10,024 templates). A heavy 11-29 fix wave followed (collector binder opens the saved Dapper wallet; CSP + Filebase IPFS proxy for art; pack-return values; fresh-pull-aware Player pricing; division-priced Clubs; Concierge answers MFL/BALLERZ and refuses them on edition tools). ⭐ Lesson pinned: QA the Binder and Dashboard tile **signed in on a real account** before calling a new collection live.
- **Candy / Solana — LIVE.** On-chain 7Aru/Tensor capture keeps real sales flowing (live FMV HIGH+MED 33 → 108). The `candy-orphan-one-of-one-editions` deleter (job 851) is paused after deleting held 1/1s; census recovering. Candy editions 21,384 (toward 21,535).
- **Panini — the WC Prizm + basketball plane** (`PANINI_PUBLIC = true`, verified this run). Another heavy collector-walk week on an 8-hourly FULL regime: editions **55,857 → 58,928 (+~3,071)**, the main durable DB-size driver.
- **Physical cards / Panini paper — prototype (off by default), carried.** Valuation, backtest, cert, holdings, an eBay module, Courtyard probes, plus a Panini paper crosswalk.
- **Collector-utility layer + Fast Break:** the no-custody user-to-user Trade Room (signing live since 10-31), the trade-in finder, follow-a-player, player checklists, trophy challenges, and the Fast Break contest-tracking feature (heavily iterated this week — finished-night parsing, projection snapshots, track record).
- **Giveaway instant delivery — LIVE and PROVEN (11-10).** Vault `0x38300125d58f76d1`, `RPC_GIVEAWAY_INSTANT_DELIVERY=1`.
- **Rewards economy — exists but PAUSED (dial-in). Chain-abstraction Phases A–F complete.**

### 2.9 Read-only product pivot — carried, verified still in effect — `Severity: n/a (landed) · Effort: (done)`

Cart, Trade Hub, and Gifting remain **deleted from the tree** — verified this run by absence: `lib/cart`, `lib/trade-escrow`, `app/dashboard/trade-hub`, `app/dashboard/gift`, `lib/blazers-trivia.ts`, `docs/FREEZE.md` all absent. The product is read-only except for admin-signed giveaway delivery and the **no-custody user Trade Room** (`/trades`; signing live since 10-31, kill switch `RPC_TRADE_ROOM_EXECUTE`).

---

## 3. Known issues — by theme

Severity/effort are suggestions. "#" = the item number in `docs/reference/known-issues.md`. **§9 has the verified open/moved status.**

### Launch / activation (the whole critical path)

| # | Issue | Severity | Effort |
|---|---|---|---|
| — | **Traffic / WAU.** Demand fell a third week (engaged 82 → 51; signed-in 20 → 11; signups 3 → 1); activation emails did not convert (56 sends → 4 visits). **No outreach** (10-14). | **High** | Medium (assets built, retention unproven) |
| — | **Go-live bars.** Top Shot gate = realised-sales accuracy (HIGH+MED each ≥ 70 % ×25 for 4 weeks + a drop-day); 2 of 4 met, week 3 reads 11-30. All Day M2 no longer gates. Demand is the binding bar. | High | Mixed |

### Data completeness / accuracy / pricing

| # | Issue | Severity | Effort |
|---|---|---|---|
| 234 | FMV confidence labels are a 30-day sales COUNT, not measured accuracy; relabel RULE decided + one segment computed; **deferred until after the gate** (applying it mid-streak re-scores week 2). | **Med–High (open)** | Measurement + relabel |
| 190 | Pre-2023 custodial pack opens — ~98k Top Shot acquisition rows imported from Dune; transfer-hop + N/S/X residue blocked on the Dune reset + a Cloudflare worker secret. | Med (open, blocked) | Operator secret + Dune→DB lane |
| 261 | Acquisition DATE for held moments; pack pulls dated from own tables (13,001 → 25); the rest needs chain history (Dune reset ~12-13). | Med (open, narrowed) | Dune lane |
| 263 | Binder Sold-tab cannot say what a buyer pulled from a pack opened before 2025-10-14 (18,564 TS + 3,375 AD sold packs); read-side fixes shipped; reveal history blocked on Dune. | Med (open, blocked) | Dune `PackNFT.Revealed` |
| 262 | NFL All Day placeholder plays — the chain is not the game record; 297 editions + 530 home=away repaired; standing/seasonal (new seasons mint new placeholders). | Low–Med (open, seasonal) | Chrome read + repair migration per season |
| 66 | Zero external links (gated on the gate pass); code items done; re-gated 11-23 onto the 4-week gate + drop-day. | Med | Off-platform (not code) |

### Security / operator

| # | Issue | Severity | Effort |
|---|---|---|---|
| 60 | Cannot revoke anon/authenticated from net/cron schemas; needs Supabase support. | Low–Med | External |
| 34 | Sentry dark (beacon is detector; ~1 benign event / 24 h). | Med | Decided (no spend) |

### Tech debt / refactor

| # | Issue | Severity | Effort |
|---|---|---|---|
| 14 / 10 | Monolith page refactor — re-measured this run (grew): DashboardClient **3,415**, SniperClient **2,366**, CollectionTabClient **2,101**, CollectionAnalyticsClient **2,057**, MarketClient **1,429**. | Low–Medium | Large |

### Stalled / scaffolded + deferred hardening

- Cart / Trade Hub / Gifting — **DELETED, verified still absent** (the Trade Room is a separate no-custody signed feature).
- Deferred hardening (intentional): `email_subscribers`/`outbound_clicks`/`support_conversations`/`funnel_events` anon INSERT size-caps **DONE** (re-read 11-28), rate-limit/`bot_score` half open; `portfolio_snapshots` has no anon INSERT policy; `user_achievements`+`watchlist_items` still on `owner_key` (text); Golazos `highest_offer` gap SETTLED (no offer source — do NOT build the indexer); `sales-serial-backfill` substring-token check (latent dead code; `INGEST_SECRET_TOKEN` rotation owed); `buildTopshotPoolPayload` fabricated-divisor (latent, no live caller — exit when the pool lane revives, #65); `solUsdOn` historical-vs-spot basis (FIXED 11-03).

### Architecture notes worth tracking

- **Two "collection vocabulary" and two "confidence vocabulary" footguns** persist by design. Re-read `CLAUDE.md` before any new query. (The FMV-count keys use `panini_blockchain`, not `panini`.)
- **A new collection has two go-live footguns (11-29):** saved wallets are scoped per collection, so a new Dapper-wallet collection's binder must fall back to any saved Flow wallet; and a new art host must be in BOTH the page CSP and `CSP_ALLOWED_IMAGE_HOSTS`. QA signed-in on a real account.
- **Flowty is fully retired (10-30); Dapper Studio GraphQL is 530 to everyone (#218, closed as upstream)** — All Day / Golazos / Pinnacle asks come from Dapper's own storefronts / Atlas; pack walkers are upstream-blocked.
- **Supabase compute is `LARGE`** (resized 2026-09-20). Any pre-09-20 finding citing the SMALL-tier disk-IO floor is stale — re-derive.
- **The June ~4.2 GB DB-size baseline doc is badly stale** — the DB now operates at ~58–60 GB; reset the baseline.
- **A metadata fix is not a page fix; a green suite is not a deploy gate for segment/RSC semantics** — verify the rendered BODY and a real render, not the `<head>` or `tsc`/vitest/lint. (Several 2026-10/11 cases in `architecture-notes.md`.)
- **Eight+ caller sources** — including a laptop collector-walk runner and cron-job.org — are invisible to a repo grep. Enumerate all before calling any ingest dead.

---

## 4. Prioritized next actions — **canonical**

`CLAUDE.md`'s old list is replaced by **`docs/strategy/roadmap-2026-10-17.md`** (canonical; accuracy-is-the-gate), **`docs/strategy/go-live-2026-09.md`**, and the **11-22 gate redefinition** (`docs/strategy/strategy-2026-11-22.md`):

| Phase | Action | Status |
|---|---|---|
| Gate | **Accuracy is the GATE — Top Shot realised-sales accuracy: HIGH+MED each ≥ 70 % within ±25 % for 4 consecutive weeks + a drop-day ≥ 70 % + M3–M11. All Day M2 no longer gates.** | **2 of 4 weeks met** (11-09 80.1/74.1; 11-16 83.3/73.1). Week 3's row lands Mon 11-30 ~3:37 AM PT; week 4 Mon 12-07; no drop day read. #234's relabel deferred until after. |
| Go-live | **M1–M11 bars.** | Latency/beacon/mobile bars met in prior cycles; accuracy gate advancing on the new instrument; demand is the binding bar. |
| 1 | **Prove the product with real users — 100+ WAU; no outreach (10-14).** | **Open — the critical path. Demand fell a third week; the activation emails did not convert (56 sends → 4 visits). By the roadmap's own read, only a challenge moves daily users — date Trevor's.** |
| 2 | Cost / latency / saturation levers. | **Watch — DB ~58–60 GB and climbing on the Panini walk + new collections, tier LARGE; reset the stale size baseline doc.** |
| 3 | Durable debt. | Heavy advance — eight register items closed in one pass (#209/#210/#218/#228/#229/#235/#249/#258), ~98k Dune acquisition rows imported (#190), #261 narrowed. |
| 4 | Chain / collections, readiness-gated. | **MFL + BALLERZ LIVE (11-28), item-grain**; Candy LIVE; Panini walked heavily; a physical-cards prototype off-by-default; Fast Break; giveaways live; Rewards paused/dial-in. |

**Standing guardrails:** no paywall/Stripe until 100+ WAU; no infra spend pre-revenue; **no outreach** (10-14); **verify pages by rendered DOM, not HTTP 200**; **before gating/short-circuiting any route, enumerate EVERY caller** (eight+ sources); **QA a new collection signed-in on a real account.**

**Housekeeping still outstanding:** read the gate week-3 row (Mon 11-30) and week-4 (12-07); apply #234's relabel after the gate; finish the secret-rotation tiers + S1/S3/S6 + C2 + #22 Dapper session; set the #190 Cloudflare worker secret and decide the staged-import go/no-go; wait on the Dune credit reset for #190/#261/#263 (~12-13); resume + fix the Candy job 851 deleter; keep watch on the Pinnacle FMV HIGH+MED dip; finish the MFL/BALLERZ post-launch tail; and reset the stale DB-size baseline doc.

---

## 5. In-code TODO inventory

A first-hand scan over tracked non-docs source (a tree walk with `grep -nE '\b(TODO|FIXME|HACK|XXX)\b'` across `*.{ts,tsx,js,jsx,mjs,cjs,sql,toml,css}`, excluding `docs/`, `node_modules`, `.next`, `.git`, `vendor`, `coverage*`, `playwright-report`, `test-results`, `.claude`, `.cowork-backups`, `_to_delete`; **8,099** tracked non-docs source files per `git ls-files`) found **6 match lines, none actionable** — unchanged in character from prior weeks. (TODO 5 lines, XXX 1 line carrying two format-literal hits; FIXME 0, HACK 0.)

### 5a. Narrative / resolved-work references + the format-literal false positive (6 lines)

- `app/api/rtr/lock-roi/route.ts:38` — "v2 folds in the two signals the v1 TODO called out — TIER and SERIAL" (describes resolved work).
- `lib/chains/solana/normalize.ts:49` — "It was previously held as a TODO placeholder…" (resolved).
- `lib/format.ts:6` — the `"$X,XXX.XX" / "-$X,XXX.XX"` format doc comment; the `XXX` here is a format-string literal (twice), the exact false positive the task names.
- `lib/rtr-lock-roi-weights.ts:7` — "resolves the standing 'calibrate the absolute curve' TODO…" (resolved).
- `supabase/migrations/20260713050000_audit_20260713_wmc_team_name_denorm.sql:4` — "Motivation (was a TODO in components/collection/CollectionMomentTable.tsx):" (shipped; past-tense reference).
- `supabase/migrations/20260919173527_panini_bridge_candidates…sql:30` — "FOUR GAPS THIS VIEW DELIBERATELY DOES NOT PAPER OVER — each is a pre-flip decision, **not a TODO**" (explicitly not a marker).

> **Net change since last week:** none of consequence. Live application code has **zero actionable** TODO/FIXME/HACK/XXX markers, despite 1,277 commits and two new collections. `scripts/`, `workers/` (non-vendored) and `supabase/functions/` scanned clean. `TODO_`-prefixed launch-flag guard strings (which do not match `\bTODO\b`) persist by design.

---

## 6. Resolved / no action needed

Verified against the register STATUS INDEX, the 11-30 overnight metrics, and the demand/activity reviews:

**Newly resolved / closed / decided since last week (2026-11-23 → 2026-11-30):**
- **#209** — Top Shot + All Day STALE cap: CLOSED 11-23 (accepted; text archived 11-24).
- **#210** — thin-sale haircut depth floor: CLOSED 11-23 (archived 11-24).
- **#218** — Dapper Studio GraphQL 530 to every request: CLOSED 11-23 as an accepted **upstream** outage (honest-degradation paths hold; archived 11-24).
- **#228** — cold-whale `/api/collection-snapshot` + `/api/wallet-summary` timeouts: CLOSED — accepted residual 11-23 (archived 11-24). *(This also retired the lone stale `wmc-snapshot-cover-index-swap-STAGED.sql` reference flagged in the last three reports.)*
- **#229** — the 2026-11-04 CISO security audit: CLOSED 11-23 (remediation shipped; rotation tiers moved to the operator queue; archived 11-24).
- **#235** — unnamed multi-region crawler: CLOSED 11-23 (both WAF rules standing; archived 11-24).
- **#249** — ISR caches a failed render: CLOSED 11-23 (archived 11-24).
- **#258** — Candy namesake collision (two "Luis Garcia"): CLOSED 11-23 (watch stayed empty; archived 11-24).

**Note on churn:** the register grew 259 → 261 numbered items (+2: #262 and #263 both opened), closed +8 (247 → 255), and open+partial fell **16 → 6**. This was the second heavy drain week in a row — a concentrated "resolve these still open" pass closed eight items at once, including the Dapper 530 outage accepted as upstream and both pricing-cap partials. The two new open items (#262 placeholder plays, #263 sold-pack reveals) are a seasonal data-quality item and a chain-history gap blocked on Dune, not regressions.

---

## 7. Suggested sequence

A pragmatic order under **accuracy-is-the-gate** + the redefined go-live bars (outreach off, gate 100+ WAU):

1. **Read the gate week-3 row (Mon 11-30 ~3:37 AM PT) and plan the week-4 read (12-07).** With 2 of 4 weeks met, the gate is the nearest thing to a green light the product has; confirm week 3 holds HIGH+MED ≥ 70 %, and watch the MEDIUM 8–30 d segment (62.9 % on 11-16) — if MEDIUM slips, the lever is its price (last-sale age), not its label. Hold #234's relabel until after the gate.
2. **Confront the retention problem head-on.** Demand has fallen three weeks and the activation emails converted ~nobody; by the roadmap's own read only a challenge moves daily users. The highest-leverage product question is what, if anything, in the self-serve surfaces gives one-time traffic a reason to return — and whether/when to schedule the next challenge (Trevor's call).
3. **Finish the MFL + BALLERZ post-launch tail** and keep QA-ing new-collection surfaces signed-in on a real account; the week shipped the collections but the fixes ran right up to the 11-29 evening.
4. **Resume + fix the Candy job 851 deleter** (paused after deleting held 1/1s) once the census has fully recovered editions, and keep an eye on the Pinnacle FMV HIGH+MED dip (930 → 752).
5. **Finish the operator/security tail:** the secret-rotation tiers + S1/S3/S6 console tokens + C2 postal address + #22 Dapper session (Trevor) — before any marketing.
6. **Set / wait on the capability unblocks:** #190's `CLOUDFLARE_API_TOKEN` and the staged-import go/no-go; the Dune credit reset (~12-13) that unblocks #190's transfer hop, #261's held-moment dates and #263's sold-pack reveals.
7. **Reset the stale DB-size baseline doc** (~4.2 GB June → operating ~58–60 GB) and keep the Panini walk + the new collections on watch.

---

## 8. Notes from verification

- **Sandbox / device shell active this run.** `git`/`grep`/`wc`/`ls` all work over the connected repo; counts are first-hand. **1,277 commits** since 2026-11-23 (`git log --since`); mount HEAD `c35acb42a` 2026-11-30 ~1:15 AM PT (Claude Opus 4.8, RPC nightly). Authors: Claude (interactive) 1,152, Trevor 65, rpc-daytime-monitor 16, Cowork / Claude (Cowork) 27, rpc-migration-autorecover 6, assorted nightly/overnight/night-pass/surface-QA ~11. The mount is level with `origin/main` (both `c35acb42a`).
- **Counts measured this run:** CI = **21** jobs under `jobs:` in `.github/workflows/ci.yml` (unchanged; changes, memory-docs, docs-tests, inherited-status, typecheck, eslint-ratchet, cadence-escrow-tests, unit-tests-shard, unit-tests, component-tests-shard, component-tests, workflow-lint, build-render, worker-tests, workers-typecheck, db-tests, ledger-guard, register-guard, inbox-guard, tree-corruption, edge-deno). DB-invariant test files = **323** (`supabase/tests/*.sql`, `ls`, +6). `app/insights/*/page.tsx` surface dirs = **46** (+7; 47 `page.tsx` including the `/insights` index). Monoliths re-measured (`wc -l`): DashboardClient 3,415 / SniperClient 2,366 / CollectionTabClient 2,101 / CollectionAnalyticsClient 2,057 / MarketClient 1,429. Tracked non-docs source files = **8,099** (up from 7,553).
- **Live metrics (from the 2026-11-30 ~1:10 AM PT overnight pass, `docs/overnight/metrics-latest.json`):** DB size **60,330 MB** (~60.3 GB; up from 56,823 last week, +869 vs the prior overnight read — the Panini walk + new collections; operating band now ~58–60 GB). Trust: **0 breaches, 43/43 arms ok, no UNKNOWN**; `v_fmv_sanity_flags` 0; `topshot_impossible_parallel_serials` 0; `edition_integrity_flags` **8** (bar 250); all `*_fmv_stale` ≤ 1.5 h / ok. FMV HIGH+MED by collection: Panini 25,510, NBA 7,290, NFL 1,836, Pinnacle 752 (⚠ down from 930), Candy 108, Golazos 1, UFC 0. Editions: Panini **58,928** (+~3,071 wk), Candy 21,384 (mid-recovery from the job-851 pause, toward 21,535), NBA 15,163, NFL 6,190, UFC 625, Golazos 575. Client-error beacon ~1 benign event / 24 h (Sentry dark since 08-18). Vercel: prod `27d723393` (Ballerz IPFS proxy) READY; 23 runtime-error groups, all chronic read/statement-timeout and schema-cache-retry degradations served honestly, nothing new/clustered. Security clean (all four arms + drift checks `[]`). 1 stalled pipeline (the deliberately-paused Candy job 851); 1 MEDIUM alert (`gha-schedule-watchdog`, fully attributed, self-clearing) + info-level Atlas/Flow 403/400 by-design base-rate.
- **Accuracy — two numbers.** The HIGH/MEDIUM-share weekly-mean legs (`rpc_trust_health_history`, 11-07 block) are the latest file-blessed read and are **23 days old** (no FMV route change re-read them this week): Top Shot 45.6, All Day 26.8, Pinnacle 32.7, Candy 48.1, Panini 45.7, Golazos 0.2, UFC 0.0. The realised-sales number (`fmv_accuracy_weekly`, the gate, within ±25 %): wk 11-09 Top Shot HIGH 80.1 / MED 74.1 ✓; wk 11-16 HIGH 83.3 (n 8,093) / MED 73.1 (n 14,096) ✓; weeks 1 and 2 of 4 met; week 3's row lands Mon 11-30 ~3:37 AM PT. **Read a series, not a leg.**
- **Demand (11-24 read, 11-17 8:30 PM → 11-24 8:30 PM PT):** 184 browsers / 258 visits, 51 engaged (82 the prior week, 134 before that — third decline), 11 external signed-in (↓ from 20), 1 signup, 0 concierge human messages. Weekly email 56 sent / 0 skipped → 4 one-page `utm_source=email` visits; 0 targeted player-deal-alert subscriptions; `fmv_alerts` 0 rows ever. Window complete (`usage_events` ~31-day retention).
- **TODO scan: 6 match lines, 0 actionable** (§5) — tree-walk `grep -nE '\b(TODO|FIXME|HACK|XXX)\b'`; the two `XXX` hits are the `$X,XXX.XX` format literal on one line; the other 5 are past-tense/resolved TODO references.
- **Deletions verified by absence (`test -e`):** `lib/cart`, `lib/trade-escrow`, `app/dashboard/trade-hub`, `app/dashboard/gift`, `lib/blazers-trivia.ts`, `docs/FREEZE.md` — all absent.
- **Launch flags verified:** `lib/launch-flags.ts` `CANDY_MLB_PUBLIC = true`, `PANINI_PUBLIC = true`; MFL + BALLERZ are registered in `lib/collections.ts` (go-live 11-28), not behind a launch flag. Trade Room kill switch `RPC_TRADE_ROOM_EXECUTE` present.
- **Cited paths spot-checked — all resolve this run.** Resolve (no issue): `docs/strategy/{roadmap-2026-10-17,go-live-2026-09,strategy-2026-11-22}.md`, `docs/reference/{known-issues,known-issues-archive,roadmap-status,architecture-notes,database,packs}.md`, `workers/dune-proxy`, `docs/research/dune-rigged-custodial-opens-2026-09-29.sql`, `docs/handoff-2026-07-28-golazos-offers-indexer.md`, `docs/strategy/seo-2026-09-06-search-console-read.md`, `scripts/{allday-placeholder-plays-scan.mjs,demand-read.sql,funnel-read.sql}`, `docs/integrations/dune-topshot-pack-reveals.sql`, `lib/{launch-flags,fmv-confidence}.ts`. ⚠ **Minor:** #234 cites "Handoffs: `docs/handoff-2026-11-04-*`"; those files now live under `docs/archive/handoffs/` (the bare path no longer resolves) — a cosmetic staleness, left because `docs/archive/**` is frozen history.
- This report did **not** edit `CLAUDE.md` or any source file and did **not** touch git — it only created this file.

---

## 9. Known-issues reconciliation (verified 2026-11-30)

The register's own generated STATUS INDEX reports **261 numbered items — 5 open · 1 partial · 255 closed**. ⛔ `closed`/`open` means the item *says* so — read its own date stamp. The current open/partial set and the items that moved since last week:

| # | Issue | Index status | Verified status | Evidence |
|---|---|---|---|---|
| 190 | Pre-2023 custodial pack opens | 🟡 **open** | Reopened 11-14; ~98k Top Shot acquisition rows imported from Dune; transfer-hop + N/S/X residue blocked on the Dune reset + the `CLOUDFLARE_API_TOKEN` worker secret | known-issues #190 |
| 234 | FMV confidence labels are a 30-d sales count, not measured accuracy | 🟡 **open** | Both post-11-04 weeks in; one segment's relabel computed but **deferred until after the gate** (re-scores week 2) | known-issues #234 |
| 261 | Acquisition DATE unprovable from our own tables | 🟡 **open** | NARROWED 11-23 — pack pulls dated from own tables (13,001 → 25); the rest needs chain history (Dune reset ~12-13) | known-issues #261 |
| 262 | NFL All Day placeholder plays | 🟡 **open** | NEW 11-25 (standing/seasonal); 297 editions + 530 home=away repaired; new seasons mint new placeholders | known-issues #262 |
| 263 | Binder Sold-tab pack-reveal history | 🟡 **open** | NEW 11-27; read-side fixes shipped; reveal history (21,939 sold packs) blocked on Dune (`PackNFT.Revealed`), reset ~12-13 | known-issues #263 |
| 66 | SEO / zero external links | 🟠 partial | Code done; RE-GATED 11-23 onto the 4-week realised-sales gate pass + drop-day (not #234's relabel) | known-issues #66 |
| 209 | Top Shot + All Day STALE cap | ✅ closed | CLOSED 11-23 (was partial last week) — archived to `known-issues-archive.md` 11-24 | STATUS INDEX |
| 210 | Thin-sale haircut depth floor | ✅ closed | CLOSED 11-23 (was partial last week) — archived 11-24 | STATUS INDEX |
| 218 | Dapper Studio GraphQL 530 | ✅ closed | CLOSED 11-23 as an accepted upstream outage (was partial last week) — archived 11-24 | STATUS INDEX |
| 228 | Cold-whale snapshot/summary timeouts | ✅ closed | CLOSED — accepted residual 11-23 (was partial last week); retires the stale STAGED.sql reference — archived 11-24 | STATUS INDEX |
| 229 | 2026-11-04 CISO security audit | ✅ closed | CLOSED 11-23 (was partial last week); rotation tiers → operator queue — archived 11-24 | STATUS INDEX |
| 235 | Unnamed multi-region crawler | ✅ closed | CLOSED 11-23 (was open last week) — both WAF rules standing — archived 11-24 | STATUS INDEX |
| 249 | ISR caches a failed render | ✅ closed | CLOSED 11-23 (was open last week) — archived 11-24 | STATUS INDEX |
| 258 | Candy namesake collision | ✅ closed | CLOSED 11-23 (was open last week) — watch stayed empty — archived 11-24 | STATUS INDEX |

**Tally (per the register's own STATUS INDEX):** **261 numbered items — 5 open · 1 partial · 255 closed**, newest slot **#263**. Plus the go-live plan, the per-collection accuracy legs (two numbers: the HIGH/MED-share series and realised-sales accuracy), **MFL + BALLERZ live (item-grain, new 11-28)** + Candy live + Panini walked heavily + a physical-cards prototype (off by default) + Fast Break + the collector-utility layer + trophy challenges + live giveaway instant delivery + Rewards paused, **21-job CI**, **323 DB-invariant test files**, and **46 public `/insights` surfaces**.
