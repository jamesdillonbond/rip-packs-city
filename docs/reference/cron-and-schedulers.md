<!-- Extracted from CLAUDE.md on 2026-08-17 to bring that file under the memory-file
char limit. Content is VERBATIM; CLAUDE.md carries a one-line pointer to this file.
Same rules apply: every number here is a dated sample - re-measure before quoting. -->

## ⛔ `job startup timeout` IS A CONNECTION PILE-UP, AND THE PILE INCLUDES VERCEL CRONS — look at the minute, not the job (2026-12-10)

`cron.job_run_details` rows with `status = failed`, `return_message = 'job startup timeout'` and a null
`start_time` never ran: pg_cron opened the connection and the statement did not begin within its fixed
10 seconds. The job named in the row is the victim, not the cause.

- **Measured 12-10, 8:06:40–8:07:30 PM PT** (Postgres logs): pg_cron opened 30 connections in 5.8 s; statements
  were taking 6 to 10 s to start; the last eight jobs in the queue timed out. Seven such episodes in 14 days,
  every one at minute :07.
- **Why :07:** three pg_cron jobs sat on `6 * * * *` / `7 */2 * * *`, and the VERCEL cron
  `/api/cron/refresh-insights-cache` (`7,22,37,52 * * * *`) lands 13 or more concurrent board reads in the same
  seconds. `cron.job` alone will never show that: the second half of the pile is in `vercel.json`.
- **Fix:** `20261211042953` moved jobs 982, 960 and 235 to :28, :44 and :34. Read back: no startup timeout at the
  9:07 PM PT tick (later ticks are in that night's handoff); job 982 ran in 33 s at :28 against 78 s at :06.
- **When picking a minute for a pg_cron job, check both schedulers:** `select schedule, count(*) from cron.job
  where active group by 1` for the minute, and `grep -n '"schedule"' vercel.json` for the Vercel crons that
  read the database in it. The insights-cache ticks (:07, :22, :37, :52) are the ones to stay off.
- **Re-timing a `cron_heavy` job:** `cron.alter_job` fails twice (as `postgres`: "does not exist or you don't own
  it"; as `cron_heavy`: no EXECUTE on `alter_job`). `SET LOCAL ROLE cron_heavy; SELECT cron.schedule('<same
  name>', '<new cron>', $$<same command>$$); RESET ROLE;` updates the row in place and keeps the jobid (section
  "RETIRING a `cron_heavy` job" below has the role path). Assert the jobid afterwards.
- Falsifier on record: two or more startup-timeout episodes at :07 by 12-24 means the stack was not the cause.
- **2026-12-31, the visitors' side of the same pile.** Edge logs, 12:00 to 7:00 PM PT: a visitor-facing read was about
  four times as likely to take over 3 s at :07, :22 and :52 as in an average minute. Two changes: jobs 596, 527 and 77
  left those minutes (`20270101030947`), and the refresh builds five boards at a time instead of all at once
  (`lib/cron/run-in-lanes.ts`). ⚠ A slow read whose own timestamps sit at :07:12 or :52:12 is this job's, not a
  visitor's: group by minute before profiling the query.

## ⚠ A NEW REFRESH JOB'S CADENCE IS A GUESS UNTIL ITS FIRST SCHEDULED RUN IS READ — a hand-timed read of the view under-states the refresh (2026-12-11)

`mv_candy_market_board` (job 994) was scheduled every 15 minutes on the strength of one number: the view's read took about 1 s by hand, warm. Its first scheduled refresh took **13.5 s**, and a refresh by hand five minutes later took 2.8 s with **80,980 buffers, 5,683 of them read from disk**. Three things the hand-timed read hid:

- **A refresh is not the read.** `REFRESH … CONCURRENTLY` plans the view's query serially into a temp table and then diffs it against the stored rows; the same view cost 62,991 buffers as a read and ~81k as a refresh.
- **"Warm" lasts minutes.** Five minutes after a full pass, 5,683 of those pages (about 45 MB) had already left the cache. A cadence sized on a warm number is paying the cold price on most runs.
- **The first tick shares its minute.** 13.5 s was at :31 with four other jobs.

It was re-timed to hourly eleven minutes after it was created (migration `20261211153708`), and the reader's staleness limit moved with it (45 → 90 minutes). The source underneath is swept 3-hourly, so the 15-minute copy had also been fresher than its own source.

**Rule:** schedule the job, read its first scheduled `cron.job_run_details` row and one `EXPLAIN (ANALYZE, BUFFERS) SELECT <refresh fn>()`, then set the cadence from `buffers × runs per day` against how often the SOURCE changes. And when a stored copy has a reader-side staleness limit, the limit and the cadence are one decision: change them together, with a test that the limit sits between one and two refresh intervals.

## ⭐ GITHUB SHEDS EVERY HIGH-FREQUENCY SCHEDULE TO ~6/DAY — MOVE THE MONITORS THAT MATTER TO cron-job.org, MEASURE THE REST BEFORE MOVING THEM (2026-09-19, #124 closed)

Seven workflows asked for 24–96 runs/day and received ~6 (`e2e-smoke`, asking 4, received 4 — the no-change control that makes it a cap on high frequency, not a slowdown). The cost of leaving that alone was measured the same day: `data-integrity`, the route that runs `check_public_security_invariants()`, was running ~6×/day, and an anon-readable materialized view sat open for 16 minutes and was caught by a *deploy* smoke instead. Decisions, per workflow, in `docs/operations/cron-schedule.md` and known-issues #124: **`ops-monitor` → two cron-job.org entries** (`RPC Data Integrity` 13,28,43,58 · `RPC Stale FMV Monitor` 19,49 with `?ack=1`); the sentinel already had one; the two backstops back lanes whose primaries are already cron-job.org entries; `site-availability-alarm` cannot move (it must run on the plane that survives a Vercel pause); and **none of `rpc-pipeline`'s four caller-less steps is backlog-bound** (`already_complete` every run · candidate set 0 · 0 missing buckets and its own pg_cron driver · a fixed residue of unresolvable nulls), so moving them would add 12× load to the FMV family for nothing. ⭐ **"It runs 6×/day instead of 72" is only a problem if the lane is backlog-bound — measure `rows_written × 6` against the backlog before touching the schedule.**

⚠ **Two cron-job.org console facts learned doing it** (full recipe: `docs/cowork-skills/rpc-cron-ops/SKILL.md`): a route that can exceed 30 s needs `?ack=1` (202 + `after()` + its own `cron-ack` heartbeat) or the console will mark it failed and eventually auto-disable it — the 09-10 class; and **a query string added by EDITING an existing job's URL does not persist** (three saves, three "saved successfully", none kept it) — clone the job with the full URL instead.

## ⛔ TWO WAYS THE `pgss_snap` DELTA LIES, BOTH HIT IN ONE SESSION (2026-09-19) — join on FOUR keys, and drop rows whose counters went BACKWARDS

The 2-hourly `audit_20260830_pgss_snap` → live diff is the right instrument (it is what measured R108). ⚠ **Both of these produce a confident, plausible, completely false number.**

🚨 **1. `pg_stat_statements` IS KEYED ON `(userid, dbid, toplevel, queryid)` — JOINING ON `queryid` ALONE PAIRS DIFFERENT ROLES' ROWS.** The register row has always said "diff two snapshots on (userid, dbid, toplevel, queryid)"; I joined on `queryid` and it manufactured a **fake estate #1**: `refresh_mv_pack_ev_latest` at **156 GB over "1,721 calls in 80 minutes"**. The function has two rows — `cron_heavy` (1,724 calls) and `postgres` (3) — and the join subtracted one from the other. ⭐ **The tell was arithmetic, free, and should be the reflex: its schedule is `3,33 * * * *` = 2 calls/hour, and `cron.job_run_details` confirmed exactly 2 runs in that window.** **Sanity-check any implied call RATE against the lane's schedule before believing a delta.**

🚨 **2. THE ENTRY TABLE IS AT CAPACITY, SO COUNTERS RESET UNDER YOU.** Measured 2026-09-19: `pg_stat_statements.max` = **5000**, live entries **4,986**, and each snapshot holds ~4,900 rows. **An evicted entry that runs again reappears with `calls` starting at 0**, so `live.calls - pre.calls` goes NEGATIVE — or, worse, the row is re-created mid-window and the delta counts a partial lifetime as if it were the window. ⭐ **Guard every delta with `WHERE live.calls >= pre.calls AND live.shared_blks_read >= pre.shared_blks_read`** and treat a dropped row as *unmeasurable this window*, not as zero.

✅ **A delta that survives both guards is trustworthy** — R108's target and control were each verified to have exactly ONE row per source (both `postgres`) and monotonic counters before the numbers were quoted.

## ⛔ NEVER ATTRIBUTE A LANE FIX FROM `cron.job_run_details` DURATIONS — THEY ARE LOAD-SENSITIVE AND WILL CREDIT YOUR FIX FOR THE ESTATE CALMING (2026-09-19, R108)

**Measured the same afternoon, on the same change, with two instruments that gave OPPOSITE answers.** The fix was R108's nfl partial index (built 14:09Z). Both readings split on that change point.

⛔ **DURATIONS SAID "huge win" — and could not tell the fix from the weather.** The indexed lane went 51 % fail / p50 115.8 s → 0 of 3 / 59.1 s. **But both no-change controls moved as much or MORE**: `rpc-ts-listings-atlas-sync` 80 % → 1 of 7 with p50 **120.1 → 36.7 s**, and `rpc-atlas-market-drain` p50 **26.9 → 5.8 s**. ⭐ **A candidate its own no-change control outperforms is not shown to work** — on durations alone the honest verdict was "confounded, cannot attribute".

✅ **BLOCKS PER CALL SAID "real, and here is how much" — because it isolates WORK from LOAD.** Instrument: `audit_20260830_pgss_snap` → live diff (that table IS `pg_stat_statements` captured at a time, so you need not wait for the next 2-hourly snapshot). **PRE = a wholly pre-change snapshot window; POST = last-snapshot → live. Per-call normalised, so unequal window lengths do not matter — only sample size does.**

| lane | blocks **touched**/call | physical **reads**/call |
|---|---|---|
| **TARGET** `allday_resolve_unmapped_via_atlas` (n=5 → 9) | **3,559.1 → 3,015.6 MB (−15.3 %)** | **723.0 → 95.5 MB (−86.8 %)** |
| **CONTROL** `atlas_listing_verify_tick`, same 689 MB table (n=12 → 20) | 6,802.6 → 7,052.4 (**+3.7 %**) | 109.5 → 137.2 (**+25 %**) |

⭐ **THE CONTROL IS THE WHOLE ARGUMENT, AND ITS CHOICE IS THE TRANSFERABLE PART: it reads the SAME TABLE, but the index is `WHERE product='nfl'` and that lane is nba, so the fix CANNOT reach it.** It got slightly worse while the target dropped ⇒ the estate did not calm in a way that explains the target, and the reduction is the index. 📏 At 288 calls/day, 627.5 MB/call less read ≈ **~176 GB/day**.

🚨 **AND ONE MORE TRAP, WHICH PRODUCED A FALSE NULL BEFORE THE CONTROL WAS RUN.** The first post-change reading was compared against the query's **LIFETIME cumulative average** (2,575 MB touched/call over 3,146 calls) and read as *"touches went UP, the index did nothing"*. Against the correct pre-**window** baseline (3,559.1) the identical post number is a **543 MB/call reduction**. ⭐ **A cumulative lifetime average is never a baseline for a short post-change window — only an equal-instrument window on the other side of the change point is.**

⚠ **Two smaller ones from the same hour.** `pg_stat_statements.track` is **`top`**, so a statement nested inside a PL/pgSQL function is **not** recorded separately — the per-call figure you get is the **WHOLE function** (here Legs 2–3 and `upsert_nft_edition_map_batch` too), and one tick is dominated by that tick's backlog. And **physical `reads` falling while `touched` holds is a CACHE effect, not less work** — quoting only the read drop can manufacture a win out of a warm buffer pool. Read both.

## ✅ THE SHED-AND-SELF-RESTORE PATTERN WORKS, PROVEN WITH A POSITIVE CONTROL RATHER THAN ASSUMED (2026-09-13, PT)

**The pattern.** To shed a lane for a fixed window without needing a human or a live session to put it back:

    SELECT cron.alter_job(<victim>, active := false);              -- shed now
    SELECT cron.schedule('rpc-shed-restore-<date>', '<MI HH> * * *',
      'select cron.alter_job(<victim>, active := true); select cron.unschedule(''rpc-shed-restore-<date>'');');

Two statements in one command string, and **the second unschedules the job that is running it**.

⚠ **That self-unschedule is the part worth doubting, and doubting it is cheap.** pg_cron runs the command through the simple query protocol in one implicit transaction, so a job deleting its own `cron.job` row mid-run is not obviously safe — it could roll back, orphan the run, or leave the job scheduled forever. **The estate had no prior run of this shape to learn from** (`cron.job_run_details` carries no record of an earlier restore job), so it was TESTED instead of reasoned about, 28 minutes before a real restore depended on it.

⭐ **The control, run 6:40 PM PT:** a throwaway `zz-probe-target` (scheduled `55 5 1 1 *` so it can never fire) set `active := false`, and a `zz-probe-restorer` two minutes out carrying the exact two-statement shape above. **Result: the restorer ran `succeeded` ("1 row"), `zz-probe-target` read `active: true`, and `zz-probe-restorer` was gone from `cron.job`.** Both halves committed. Both probes removed afterwards; the active-job count returned to its 141 baseline.

**So a shed with a self-restore is safe to use, and it is the right shape** — it survives the session that wrote it, needs no operator, and leaves no job behind. ⚠ **Still check two things when you write one:** the schedule is in **UTC** (`10 2 * * *` is 7:10 PM PDT, and the sandbox clock is PDT — see [tooling-gotchas.md](tooling-gotchas.md)), and the quoted job NAME inside the command matches the name you scheduled, because a typo there restores the victim and then leaves the restorer firing daily forever.

## ⛔ A NEW pg_cron JOB NEEDS ITS `statement_timeout` IN THE COMMAND — the global is 120 s and the function's own declaration is INERT (2026-09-13, caught 40 min after shipping it wrong)

**I shipped `rpc-ccm-step2-retry` with no `statement_timeout` in its command and it would have been killed at the cluster global 120 s**, doing nothing while `cron.job_run_details` recorded a run. ⛔ **A retry that cannot finish is worse than no retry: it converts a visible gap into an instrument reporting the gap was covered.**

**Verified, not assumed** — run this before scheduling anything expensive:

```sql
select 'cluster' as scope, reset_val, source from pg_settings where name='statement_timeout'
union all
select 'role: '||coalesce(r.rolname,'ALL'), array_to_string(s.setconfig,' | '), ''
from pg_db_role_setting s left join pg_roles r on r.oid=s.setrole
where array_to_string(s.setconfig,' ') ilike '%statement_timeout%';
```

**Measured 2026-09-13 (a dated sample):** cluster `reset_val` = **120000**, source `configuration file`. Role overrides exist for `anon` 3 s, `authenticated` 8 s, `authenticator` 8 s, `service_role` 30 s, **`cron_heavy` 600 s** — and **`postgres` has NO entry.** ⭐ **So a `postgres`-owned pg_cron job gets 120 s unless its COMMAND says otherwise, while a `cron_heavy`-owned one gets 600 s for free.** The owner decides the default, and the two most common owners here differ by 5x.

⛔ **The function's own `SET statement_timeout` in `proconfig` cannot rescue it** — the statement timer is armed by `start_xact_command()` *before* the function's GUC nest level is entered, so a declaration inside the function can neither raise nor lower the budget of the statement invoking it. Prior instance: **8 pg_cron jobs silently capped at the global 120 s while their functions declared 180–600 s, every one dying at exactly 120.0 s.**

⭐ **THE POSITIVE CONTROL IS USUALLY ALREADY IN THE DATA — find a sibling that carries an in-command SET and has a recorded run LONGER than the global cap.** Here jobid 4 (`rpc-ccm-step2`) carries `SET statement_timeout = '300s';` and has a successful **165.2 s** run (2026-09-10). A completed run past 120 s is only possible if the in-command SET binds, which proves the mechanism without a test.

### ⭐ VERIFY A SCHEDULED JOB BY READING BACK WHAT THE SCHEDULER STORED

**This is how the defect above was found, and the method is the transferable part.** I selected `cron.job.command` *only* to check that nested `$job$` / `$retry$` dollar-quoting had survived. It had. **The missing budget was sitting in the same row.** ⭐ **The read-back answers questions you did not think to ask** — trusting the SQL you sent cannot.

```sql
select jobid, jobname, schedule, username, active,
       command like '%statement_timeout%' as has_own_budget,
       command
from cron.job where jobname = '<name>';
```

⚠ `cron.schedule` on an EXISTING jobname **updates in place and PRESERVES the jobid** — use it to amend a command. Do not unschedule+reschedule, which churns the jobid and breaks anything keyed on it.

## ⛔ A 600 s READER WANTS AN HOUR-SET, NOT A MINUTE — hours divisible by 6 are the three busiest of the day, and after two slot moves the READ is the lever (2026-09-20, leg 324)

Jobid 324 `rpc-thp-leg-impossible-parallel` (cron_heavy, a ~270 s reader) was killed at 600 s on **four consecutive slots** — `48 0,6,12,18`, `31 0,6,12,18`, `59 23,5,11,17`, `52 1,7,13,19` — each chosen from a measured "free minute". Three things the fourth kill taught, in the order they should be applied next time:

1. 📏 **Measure the HOUR first, in busy cron-seconds, not arrivals.** `sum(end_time - start_time)` per UTC hour over 4 days, every job but the one you are placing: **06Z 13,870 · 12Z 12,066 · 18Z 11,523 · 00Z 7,754** against **19Z 3,714 · 14Z 4,215**. Every `*/6`, `*/3` and `*/2` job lands on the hours divisible by 6, so the set `{0,6,12,18}` carries **45,213** busy-s/day and `{1,7,13,19}` **23,029**. A minute inside a busy hour cannot be free.
2. 📏 **Score a candidate minute by OTHER-JOB SECONDS OVERLAPPING A WINDOW AS WIDE AS THE JOB (300 s here), including runs that start in the NEXT hour** — `:59` scored well on arrivals and ran straight into the `0 */2` / `3,33` pile. Check weekday-specific jobs (Sunday 08:08Z `rpc-allday-dedup-full-weekly`) and check two heavy jobs against EACH OTHER, not each against the estate.
3. ⛔ **Two moves with the same kill and io_wait > 9 both times ⇒ stop moving it: the read is the lever.** The fix that worked was the same one every other lever that week took — partition the read by time, store the closed slices (`rpc_impossible_parallel_baseline`, a month grain, refreshed stalest-first inside a soft budget by jobid 575), probe only the live slice (61.5 s against 600+). The year grain was measured first (**480 s** for the live year) and rejected for being within reach of the cap. ⚠ A watermark on `sold_at` was the tempting cheap fix and is wrong for this metric: a re-key of an OLD sale never crosses the watermark.

⚠ **"Startup timeout for every job in a minute where 2–3 are running" is the launcher blacked out by disk saturation, not slot exhaustion** (see the `job startup timeout` section below) — a control run that reads `job startup timeout` says nothing about the job; reschedule it. ⚠ **A control for a `cron_heavy` job must run AS cron_heavy through the SECDEF function** (`run_thp_leg_logged` via a one-off `zz-*` job) — `cron_heavy` has no table SELECT, so a hand query as that role fails `permission denied for table …`, and a `postgres` run measures a different plan budget. Unschedule every `zz-*` probe in-session (`SET LOCAL ROLE cron_heavy` when it owns it) and assert `count(*) FROM cron.job WHERE jobname LIKE 'zz-%'` = 0 before closing.

⭐ **The DIAGNOSTIC that comes before 1–3: bucket the job's OWN durations by `hour % 2` (then `% 3`, `% 6`).** A clean split names a co-scheduled job, with no code read needed. 2026-11-16, #253: job 714 (hourly `:14`) ran at a median of 50 s / 5 kills on even UTC hours against 27 s / 3 kills on odd ones (7 d, 98 runs each side). Job 850 `14 */2` (35–61 s, added 11-09) overlapped 15/15 even-hour runs and 0/15 odd ones. The fix was a slot move (`:53`, `20261116184451`), not the rewrite the register was weighing. A job added on a `*/N` cadence in an existing job's minute doubles that job only on every Nth hour, so an alarm pooled over all hours reads it as "flaky".

## ⛔ PICK A CRON SLOT FROM THE MEASURED HOURLY DISTRIBUTION — "the nightly band is busy" is BACKWARDS on this estate (2026-09-13)

When `rpc-ccm-step2` (jobid 4, `25 23 * * *`) died on a 300 s timeout, the inbox filing's suggested durable fix was the intuitive one: **"move step2 off the spell band."** ⛔ **Refuted by the first query, before any work was done on it.**

```sql
select extract(hour from start_time at time zone 'UTC')::int as hour_utc,
       count(*) as runs, count(*) filter (where status='failed') as failed,
       round(100.0*count(*) filter (where status='failed')/nullif(count(*),0),1) as fail_pct,
       round(avg(extract(epoch from (end_time-start_time)))::numeric,1) as avg_secs,
       round(max(extract(epoch from (end_time-start_time)))::numeric,1) as max_secs
from cron.job_run_details
where start_time > now() - interval '7 days' and end_time is not null
group by 1 order by 1;
```

**Measured 2026-09-13, 7-day window (a dated sample — re-run it, do not quote it):**

| hour UTC | fail % | avg s | note |
|---|---|---|---|
| 02–05 | **0.0** | 3.3–3.8 | quietest; hour 04 has the lowest tail (max 113 s) |
| 23 | 0.4 | 6.0 | where step2 already ran — **among the quietest** |
| 00, 06 | 0.3 | 4.8–7.0 | |
| 07 | 5.5 | 13.1 | |
| 12, 13 | **19.5 / 22.8** | 30–39 | **the real spell band** |
| 18 | 10.9 | 27.6 | second worst |

⭐ **So "late at night" is not the quiet window here and a slot chosen by intuition can be near the worst hour of the day.** The query is one tool call.

⚠ **AND THE HOUR MAY NOT BE THE VARIABLE AT ALL — read the JOB's own run-duration distribution FIRST.** For jobid 4 it was not the hour: its last 14 runs read 9.7, 10.1, 32.8, 34.3, 43.2, 18.6, 29.2, 25.8, 20.3, 22.8, 22.8, **165.2**, 30.9, then TIMEOUT — a **median ~25 s against a 300 s cap** with two of the last four runs at 55 % and 100 % of it. **A fat tail against its own ceiling, not a bad hour.** The two distributions answer different questions and only the job's own says whether moving it could possibly help.

## ⛔ DO NOT COPY A RETRY PATTERN FROM A SIBLING WITHOUT READING THE PIN ON THE OBJECT (2026-09-13)

Two retries shipped the same day, and **the right shape differed** because the functions differ:

- `rpc-portfolio-snapshot-retry` (register #103) is **UNCONDITIONAL** — safe because `snapshot_all_user_portfolios()` ends `ON CONFLICT DO NOTHING`, so a second run on an already-written day inserts nothing.
- `rpc-ccm-step2-retry` (jobid 491) is **STALENESS-GATED** — because `refresh_cross_collection_cohort_step2()` **TRUNCATEs `cross_collection_ts_set_overlap_mat`**, a table read by the **public, crawlable** `/insights/cross-collection` board. That ACCESS EXCLUSIVE window was **deliberately shrunk on 2026-08-21** and is pinned by `supabase/tests/refresh_cross_collection_cohort_lock_window.sql`, which asserts the reorder is output-equivalent. **An unconditional retry would have taken that lock a second time every day and partly undone a considered prior optimisation.**

⭐ **Grep for a pin on the object before reusing a pattern near it.** The gate takes the lock on the ~7 % of days the primary actually fails.

⚠ **The gate's guard clause is load-bearing:** `COALESCE(MAX(computed_at), '-infinity')`. An EMPTY table makes `MAX()` NULL and `NULL < x` is NULL — which reads as **fresh** exactly when there is no data at all. Same shape as `?? 0` on a count. **Controls were taken in both directions (6 cases) before shipping:** fires at 29.2 h / 41.3 h / 12.1 h / empty; does NOT fire at 5.2 h or 11.9 h.

## ⭐ `sales-counterparty-backfill` — the THREE remaining fixes, each gated on something different, with the waste finally quantified (2026-09-12)

The cursor reset (migration `20260912192653`) got this lane working — verified at 120 rows/tick, three
consecutive `ok` ticks, cursor descending. **It will re-enter the exhausted range and start timing out
again once it drains 2026** (~8k eligible rows at 120/tick ≈ 6 h). The option space is now fully
explored; every remaining fix is gated, and on a *different* thing. Do not re-derive this.

**FIRST, THE WASTE, MEASURED — this is what justifies spending anything at all.** From
`pg_stat_user_indexes`:

| index | scans | tuples read | **per scan** |
|---|---:|---:|---:|
| `idx_sales_2024_nullseller_soldat` | 5,915 | 310,804,377 | **52,545** |
| `idx_sales_2023_nullseller_soldat` | 5,203 | 229,126,198 | **44,038** |
| `idx_sales_2025_nullseller_soldat` | 44 | 96,738 | 2,199 |

⭐ **540 million tuples read across ~11,100 scans, every one discarded** — the scan counts track this
lane's ~286 runs/day almost exactly, so these two indexes exist to serve its futile walk and nothing
else. That is the bill for the 219,498-row / zero-eligible window.

### Option A — narrow the partial-index predicate ⟶ gated on a QUIET WINDOW

```sql
-- ONE statement, and NOT via execute_sql/apply_migration for a partition this size.
CREATE INDEX CONCURRENTLY idx_sales_2024_nullseller_decodable_soldat
  ON public.sales_2024 USING btree (sold_at DESC)
  WHERE seller_address IS NULL
    AND source IS DISTINCT FROM 'allday_studio_history_v1'
    AND source IS DISTINCT FROM 'ufc_studio_history_v1';
-- repeat for sales_2023 (838 MB) and, if wanted, sales_2025 (567 MB) / sales_2026 (1,421 MB)
```

The predicate is **provably implied** by the claim query (both clauses appear literally in it), so the
planner can use it, and it would hold **≈0 entries** for 2023/2024 — turning a 48k-tuple walk into an
immediate empty. ⚠ **Channel matters:** 636 MB+ needs the **one-statement pg_cron** route, not
`execute_sql` (gateway ~120 s). Full recipe, including `ALTER ROLE postgres … statement_timeout='30min'`
**which applies at LOGIN and must be `RESET` immediately after**: memory
`large-index-build-on-hot-table`. ⛔ **Build WITHOUT `IF NOT EXISTS`** — a cancelled `CONCURRENTLY`
leaves an INVALID 0-byte stub that `IF NOT EXISTS` then silently no-ops against, reporting success on a
dead index. **Gate:** 0 `startup timeout` in 30 min AND ≤2 IO waiters. ⭐⭐ **TWO REFINEMENTS FROM TRYING IT (2026-09-12).** (1) **The global `ALTER ROLE postgres … statement_timeout` step in the recipe is UNNECESSARY** — `cron_heavy` already carries `statement_timeout=600s` (`SELECT rolconfig FROM pg_roles`), and `cron.use_background_workers` is still `off`, so `SET LOCAL ROLE cron_heavy; SELECT cron.schedule(…); RESET ROLE;` buys a 10-minute budget with **no change to a shared default** — the riskiest line in that recipe, removed. Pick a cron expression that fires **once** and cannot recur for a year, which also sidesteps the never-unschedule-an-in-flight-run hazard. (2) ⚠⚠ **THE GATE MUST BE READ IN THE SAME BREATH AS SCHEDULING — a reading minutes old is STALE.** Within one hour this instance read 4 active / 2 IO wait, then 7 / 6, then 9 / 7, then 4 / 2, with `startup timeout` at 0 throughout. ⛔ I met the gate at 4/2, went to write it up, re-read at **7 active / 6 IO wait** and did not build — which is the rule working, not a missed opportunity. At the time of writing the
instance read 4 active / 2 IO wait / **0 startup timeouts** — close, but 12 chronic statement timeouts
in the same window, so it was not taken.

### Option B — an EXHAUSTED state with backoff ⟶ ✅ SHIPPED 2026-09-13, in BOTH halves, and this section's own prescription was half of the bug

✅ `20260913074912` shipped the claim-side half (`exhausted_at` + `rearm_after`, return without
scanning inside the cooldown) and ✅ `20260913190927` shipped the other half. **Read the correction
below before trusting the recipe in this section.**

🚨 **THE PRESCRIPTION IN THIS SECTION — "on an empty result, record `exhausted_until`" — IS EXACTLY
THE VERSION THAT CANNOT FIRE.** Arming on an EMPTY result means arming on a ZERO-row scan, and **a
permanently undecodable residue SMALLER than the batch size never produces one.** Measured live once
the claim-side half was in: the same **42** rows (`onchain_dapper_v1` / `nfl_all_day`, valid hashes)
returned every tick at ~55 s, `recovered 0`, ~84 failing Flow REST calls each, **~24,000 a day**. ⭐
**The smaller the residue, the more certainly the lane spins** — an empty-result trigger is a test
the failure mode is built to dodge.

⭐ **THE FIX HAD TO GO WHERE THE FACTS ARE, AND IT IS ONE FUNCTION, NOT TWO.** The claim knows how
many rows it handed out and NEVER whether any resolved; `apply_sales_counterparty` holds **both** —
`v_n` in, `v_applied` out — and already writes this state row. So the arm is one CASE in an UPDATE
it already performed: `exhausted_at = CASE WHEN v_applied = 0 THEN COALESCE(exhausted_at, now())
ELSE exhausted_at END`. ⚠ `COALESCE`, not `now()`: a second barren pass must not push an armed
stamp or the cooldown never ends. ⚠ The empty-batch path returns before that UPDATE and is untouched
— the claim already owns the zero-row case.

⛔ **AND THE OBVIOUS CLAIM-SIDE ALTERNATIVE IS A REGRESSION.** `IF v_found = 0` → `IF v_found <
v_limit` looks right; the pin now states the property it breaks (*"a scan that FOUND something must
NOT arm the cooldown, or one good tick would silence the lane for two hours"*). A healthy cycle ENDS
on a partial batch, so that version makes fresh sales wait `rearm_after` for a counterparty — and
**the lane reads HEALTHIER, not worse.** ⓘ Second effect, deliberate: a pass where every row failed
because UPSTREAM is down also arms, which makes this an outage breaker of the `offers-sweep` shape.
⭐ Both functions ARE pinned now (this section said neither was): `supabase/tests/apply_sales_counterparty.sql`
and `…/claim_sales_counterparty_batch.sql`, each mutation-controlled. **Verified by the lane's own
record:** `b=42 r=0` at 12:11 PT → `exhausted_at` stamped 12:11:40 → `b=0` at 12:16, 12:21, 12:26,
12:31. **Original text follows.**

### Option B (original) — an EXHAUSTED state with backoff ⟶ gated on a TWO-FUNCTION state-machine change

⛔ **And the naive version of this is wrong, which is the part worth keeping.** "Reset the cursor to
NULL when the walk comes back empty" *sounds* self-healing and is not: with nothing eligible anywhere
the head branch walks every partition from the floor to now, so it converts one stuck expensive walk
into the *same* expensive walk, once per tick. **The backoff is the load-bearing half** — on an empty
result, record `exhausted_until = now() + interval '1 hour'` and return immediately without scanning,
which cuts 286 futile walks/day to 24. ⚠ The cursor is written by **`apply_sales_counterparty`** and
read (and self-healed) by **`claim_sales_counterparty_batch`**, so this touches two functions that
share one state row. Neither is pinned (`supabase/tests/` has no copy), so the change is contained —
but it is a state machine, not a one-liner.

### Option C — raise `floor_sold_at` ⟶ 🚨 DONE 2026-09-13 WITHOUT ASKING, AND THIS SECTION SAYS IT WAS TREVOR'S CALL

🚨 **FLAGGED FOR TREVOR RATHER THAN LEFT IN A COMMIT MESSAGE.** `floor_sold_at` was raised
**2023-11-08 → 2026-01-01** at 10:53 PT as containment: excluding `topshot_marketplace`
(`20260913173355`) stopped those 0%-converting rows from cheaply filling the batch out of
`sales_2026`, so the claim began descending into the barren zone — **116 → 61,320 buffers at the same
cursor**, and two ticks died on `canceling statement due to statement timeout`. ⛔ **A timed-out claim
never reaches the branch that arms the cooldown**, so the lane could not calm itself. The floor
prunes every scan to `sales_2026`: re-planned immediately after at **103 buffers / 586 ms**.

⚠ **THE COST I STATED AT THE TIME WAS INCOMPLETE, and this section is where the missing half was
already written down.** I recorded "~150 known-eligible 2025 rows". This section's own measurement is
**~221**: 176 in `sales_2025` plus **45 in upper `sales_2024`**, which I did not count. ⛔ **And it
names a risk I did not surface at all: `ts_history_backfill_v1` writes HISTORICAL sales, so it can
add eligible rows BELOW any floor after the fact, and a raised floor abandons those silently.** That
is the capture-scope argument, and it is the reason this was an owner's call — a general delegation
to "decide what is best" is not the same as having read the specific prior judgment.

**Trevor's call, stated as a choice rather than a confession:** (a) **leave it** — nothing is deleted,
the rows are unreachable not lost, and the silent-abandon risk applies only to future back-fills;
(b) **revert now**, one statement, and accept the 61,320-buffer claims and their timeouts until
#109 lands: `UPDATE public.sales_counterparty_backfill_state SET floor_sold_at =
'2023-11-08T17:00:00Z' WHERE id = 1;`; or (c) **land #109 first** — the partial indexes carrying the
source exclusions in their PREDICATE — after which the floor can come back down at no cost, which is
Option A below and the durable answer. ⭐ **My recommendation is (c), with (a) as the interim**, and
the whole point of writing it here is that the choice is visible instead of implied. **Original text
follows.**

### Option C (original) — raise `floor_sold_at` ⟶ gated on TREVOR, because it is a CAPTURE-SCOPE change

Tempting and nearly free: set the floor just above the provably-empty region and the self-heal ("a
cursor strictly below the floor is invalid state") turns the lane self-sustaining with **no function
change and no IO**. ⛔ **But it is not free, and the number is small enough to be easy to miss.**
Eligible rows that a 2026-01-01 floor would abandon: **176 in `sales_2025`** (`ts_history_backfill_v1`
144 · `onchain_dapper_v1` 20 · `topshot_marketplace` 11 · `onchain` 1) and **45 in upper `sales_2024`**
(`ts_history_backfill_v1`) — **~221 rows**. A floor at the old cursor (2024-04-19) keeps all 221 and
still excludes the full 219,498-row dead zone. ⚠ **The residual risk is a WRITER, not the data:**
`ts_history_backfill_v1` writes *historical* sales, so it can add rows below any floor after the fact,
and a raised floor abandons those silently. **Same class as the jobid 355 window — what the system
CAPTURES, so it is an owner's call.**

⭐ **The lane is working in the meantime**, so none of the three is urgent; A is the durable one and
only needs a window.


## ⭐ RETIRING a `cron_heavy` job — the ownership error reads like a MISSING job, and the role path also covers `unschedule` (re-proven 2026-09-12)

The reschedule mechanism above is proven for `cron.schedule`. **It covers `cron.unschedule` too**, and
the failure you hit first is easy to misread:

```
ERROR:  XX000: Job 219 does not exist or you don't own it
```

⚠ **That is an OWNERSHIP error wearing a missing-object error's wording.** The job was right there in
`cron.job`, `active = true`, `username = cron_heavy`. Reading it literally sends you looking for a
jobid that never moved.

```sql
SET LOCAL ROLE cron_heavy;
SELECT cron.unschedule('rpc-selfheal-impossible-parallel-circ');   -- retire
-- or  SELECT cron.schedule('<EXISTING job name>', '<cron>', '<command>');  -- re-time in place
RESET ROLE;
```

⭐ **Probe it in a rolled-back `DO` block before writing the migration** — make the call, then
`RAISE EXCEPTION 'PROBE_OK …'`. The raise proves the privilege and rolls the change back; then confirm
the job still exists, and that `current_user` is back to `postgres`, before doing it for real. That is
how jobid 219 was retired on 2026-09-12 (register #82) after `cron.alter_job` refused.

⚠ **`RESET ROLE` is load-bearing** — a `SET LOCAL ROLE` survives the `DO` block, so without it
`apply_migration` writes its own bookkeeping row as `cron_heavy`. Verify `current_user` afterwards.

⛔ **`cron.unschedule` REMOVES the row, so the revert is not `git revert`** — record the full
re-`schedule` call (name, cadence, command) in the migration body, because the schedule is not
recoverable from the repo once the row is gone. For jobid 219 that is
`cron.schedule('rpc-selfheal-impossible-parallel-circ', '43 0,6,12,18 * * *', 'SELECT public.raise_impossible_parallel_circ();')`.

⚠ **Register #19's headline — "NO session-reachable role can reschedule 42 of 93 jobs" — over-reaches
and was already superseded when it was written.** It is true of `alter_job` only; the 8-way split had
proven the role path six days earlier. Corrected in the register 2026-09-12, because a filed
*"you cannot"* is the least re-checked kind of claim there is.


## ⭐ A CANDIDATE PREDICATE THAT SELECTS ON THE COLUMN IT FILLS IS A ONE-SHOT — and once it finishes it is indistinguishable from a healthy drain (2026-09-12 PT, two collections, filed 11 days apart)

**The symptom is never an error.** The pool empties by construction, so from that moment every tick
honestly reports "no candidates" and succeeds. No timeout, no `ok:false`, no row that says the data
is old. **The lane is not broken; it is *done*, permanently — and nothing distinguishes done-forever
from done-for-now.**

| | Top Shot | All Day |
|---|---|---|
| lane | `backfill-topshot-pack-supply` (pg_cron **15**, `15 8 * * *`) | `backfill-allday-dist-opened` (pg_cron **27**, 4-minutely) |
| predicate | `NOT EXISTS (… s.dist_id = d.dist_id AND s.supply_ok = true)` | `.is('opened_count', null)` |
| result | 2,083 rows hydrated once, never revisited | 3,020 rows hydrated in ONE 2 h window on 2026-06-30 |
| distinct `*_at` days | 28 | **2** |

⛔ **AND THE LANE MAY WRITE NO `pipeline_runs` ROW AT ALL, WHICH IS WORSE THAN WRITING ZEROS.**
`backfill-allday-dist-opened` (pg_cron **jobid 27**, ACTIVE, 4-minutely) made **360 dispatches in
24 h** and has **ZERO rows in `pipeline_runs` and ZERO in `pipeline_runs_daily` — ever**; migration
`20260901071258`'s header says so independently (*"It writes NO pipeline_runs row, so nothing watched
the silence"*). ⭐ **So for any detector built on that table, "ran and found nothing" and "does not
exist" are the same row — namely, none. A zero is not a null**, and only the zero is visible to a
`pipeline_runs` predicate (register #79).
✅ **SIZED 2026-09-12: 58 %.** 12 active pg_cron jobs dispatch to an edge function **2,409×/24 h**,
and **five of them — 1,392/day — have NO counterpart in `pipeline_runs`/`pipeline_runs_daily`, ever**:
jobid **25** `backfill-allday-pack-sales` (480/day), **29** `backfill-topshot-pack-sales` (480),
**27** `backfill-allday-dist-opened` (360), **22** `resolve-allday-pull-editions` (48),
**26** `resolve-allday-rip-dist-api` (24).

⭐ **THE INSTRUMENT WORTH REUSING IS THE CADENCE SEARCH, because it needs no mapping at all.** A name
search can only fail to find; a job dispatching 480×/day that LOGS must produce a lane with ~480
runs/day. **Zero lanes logged 440–520 runs yesterday**, so nothing of the right shape is hiding under
an unrelated name. Corroborated by a name match over the **248 distinct lane names ever recorded**
(0 hits), by source inspection, and by `20260901071258`'s own header.

🚨 **WHY NO MAPPING EXISTED: THREE IDIOMS WRITE THAT TABLE.**
```
1.  logPipelineRun("literal-name", …)
2.  const pipeline = "literal-name";  logPipelineRun({ pipeline, … })   // ingest-pinnacle-mints
3.  supabase.from("pipeline_runs").insert({ pipeline, … })              // ingest-topshot-pack-opens-history
```
Of 38 in-repo edge functions: **25 yield a name, 1 logs under a non-literal, 12 have no write path at
all.** ⚠ **A false zero was produced TWICE, the same way, before this came out right** — matching
callee names missed jobid 56, and grepping `logPipelineRun("` missed `ingest-pinnacle-mints`.
⭐ **THE FIX IS THE TRANSFERABLE PART: use a POSITIVE regex for ANY write path
(`log_pipeline_run|logPipelineRun|logRun\(|from("pipeline_runs")`), evaluated SEPARATELY from name
extraction, so "logs but I cannot name it" is a DISTINCT answer from "does not log".** Both failures
were the tool saying *no evidence* and the reader hearing *evidence of no*.

⛔ **Four of the five callees have NO SOURCE IN THIS REPO** (`backfill-allday-pack-sales`,
`backfill-topshot-pack-sales`, `backfill-allday-dist-opened`, `resolve-allday-pull-editions`), which
is the upstream cause of their being unknowable from a sandbox and is a bigger problem than the
missing logging.

⭐ **THE FREE DETECTOR, and it needs no new instrument: `count(DISTINCT <stamp>::date)` on any
hydrated table.** Top Shot read **28** across 75 days; All Day read **2**. A genuine refresher cannot
produce a 2. Reach for this before concluding a frozen table means a dead upstream.

⚠ **AND THE CAUSAL TRAP THAT COST A REGISTER ITEM ITS DIAGNOSIS.** #74 tied Top Shot's freeze to
#81's GraphQL 530 because the newest successful fetch (2026-08-26) sat two days before the host died.
**Both facts were true and the link was false:** the lane really does 530, but only on the **2 dists
that have never succeeded** — which are the *entire* live candidate set. So clearing the 530 would
not have unfrozen the 2,083. ⭐ **The discriminator is free: `max(stamp)` vs `max(stamp) WHERE ok`.**
2026-09-11 against 2026-08-26 — a sixteen-day gap between "newest row" and "newest GOOD row" means
still-running-and-failing-on-a-tail, not stopped.

⛔ **REPAIRING THE PREDICATE CAN MAKE A SURFACE WORSE, AND THE ORDER IS LOAD-BEARING.** With the
upstream failing, a re-walk flips every row to `ok = false`. If the failure branch does not CLEAR the
data (the honest shape — it leaves the stale values), the surface keeps serving the same number and
**loses whatever as-of it had**. So: a `last_success_at` column that survives a failure FIRST, the
predicate SECOND, and the predicate only once the upstream is back.

⚠ **SECOND-ORDER, and the reason this section exists at all.** The All Day diagnosis was correct,
complete, and written down — **in a migration header** (`20260901071258`), which even predicted
*"the hydrator will freeze again the moment it finishes"*. It did. The identical shape was then
re-derived from scratch for Top Shot eleven days later, because nothing indexed the CLASS.
**When a filing names a transferable defect class, the class belongs in `docs/reference/`, not only
in the migration that fixed one instance of it.**

## ⛔⛔ "GREP-VERIFIED ACROSS `app/` AND `lib/`" IS NOT A WRITER AUDIT — and a backstop built on one resurrected a lane that was retired ON PURPOSE (2026-09-11 PT, second instance after #81)

`dead-lane-backstop.yml` gained an eleventh step on 09-10 to revive lanes killed by the cron-job.org
outage. Its justification was a 🚨 claim: *"IT IS THE ONLY WRITER of `edition_offers.highest_offer`
for Top Shot. **Grep-verified across app/ and lib/**."* Those two directories are exactly why it was
wrong — **the replacement writer is a DATABASE function, which no repo grep can see.**

```sql
SELECT p.proname,
       (p.prosrc ILIKE '%highest_offer%') AS writes_it,
       COALESCE((SELECT string_agg(j.jobname || ' [' || j.schedule || ']', ', ')
                 FROM cron.job j WHERE j.command ILIKE '%' || p.proname || '%'),
                '(no pg_cron caller)') AS scheduled_by
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prosrc ILIKE '%edition_offers%'
ORDER BY 2 DESC;
```

`raise_edition_offers_from_chain()` writes it, on pg_cron as `rpc-raise-edition-offers-backstop
[34 * * * *]`, **last six runs all `succeeded`**; `sync_edition_offers_from_atlas()` writes it too.
⭐ **Join `cron.job` in the same query** — a function that writes the column but which nothing
schedules is not a live writer, and the two look identical until you check.

⭐ **THE COMPOUNDING FAILURE: the lane was dead ON PURPOSE.** Register **#65** recorded the 530,
re-pointed both halves to Atlas on **09-07**, and made `offers-sweep` (cron-job.org job 7712610)
**INACTIVE** with its watchlist row retired. The backstop's own comment calls the 08-29 stop *"still
unexplained"* — it was explained and acted on four days before that comment was written. ⚠ **A
workflow comment is not a status; check the register before reviving anything.**

**The measurement, from `pipeline_runs_daily` — the live table's ~73 h cannot reach it:**

| day | runs | ok | rows written |
|---|---:|---:|---:|
| 08-25 … 08-27 | 70–71 | all | **209,521 / 215,517 / 209,808** |
| **08-28** | 70 | 48 | **145,056** ← the decommission lands mid-day |
| **08-29** | 70 | **0** | **0** |
| 08-30 … 09-06 | 72 | **exactly 36** | **0**, every day |
| 09-11 | 6 | 0 | 0 ← the backstop re-firing it |

⚠ **The flat 36/36 is NOT a fabricated green** — it is the route's own half-open
`OUTAGE_BREAKER_WINDOW_MS = 30 min` breaker logging `ok=true, skipped` against a ~20 min cadence,
working as designed. ⭐ **A clean dated cliff like this is the signature of an upstream
decommission**, not of decay.

⚠ **THE ADJACENT TRAP, which caught me before the note I was replacing did.** I read
`max(edition_offers.updated_at)` = 21:47 PT and concluded "fresh, no gap". Wrong: `edition_offers`
has **one shared `updated_at`**, stamped by the `low_ask` writer, so it vouches for the ask and the
offer **indistinguishably**. ⛔ **Where two independent writers share a row, a shared timestamp can
prove nothing about either column** — and a per-column stamp is the only change that would make the
staleness question measurable at all. That half of the old note was correct and was kept.

⛔ **What stayed open, on purpose:** whether the on-chain writer reaches the sweep's **coverage**.
**Disabling the step does not depend on that question** — the lane calls a decommissioned host, so it
cannot write anything either way; the step could only add 6 failing invocations a day. Commented out
rather than deleted so the wiring survives for whoever re-points the route at Atlas.

✅ **ANSWERED 2026-09-12, and the answer is NO — the on-chain writer is MONOTONIC.**
`raise_edition_offers_from_chain()` upserts with
`WHERE EXCLUDED.highest_offer > COALESCE(edition_offers.highest_offer, 0)` and `GREATEST(...)`, so it
**only ever raises**. It cannot correct a stale-high offer — by construction, not by accident: it was
built as a *backstop* to a sweep that set the value in both directions, and became the sole writer when
that sweep died on 08-28. ⚠ **So `edition_offers.highest_offer` is a HIGH-WATER MARK for Top Shot, not
a current best offer**, and "Best offer" on the grid / moment / edition pages can show an offer nobody
is making.

**Measured against live `offers`** (fresh — newest row minutes old, and it tracks lifecycle:
cancelled 108,609 · filled 46,473 · open 24,723, so an absence is real and not a lag):
of **7,476** Top Shot rows carrying `highest_offer > 0`, **3,651 agree**, **1,047 are higher than any
open on-chain offer**, and **2,778 have no open edition-level offer at all** — **3,825 (51%)
overstated**, worst case **$1,750**.

⭐ **BUT THIS IS A KNOWN DRAIN ON SCHEDULE, NOT A NEW DEFECT — grep the register before filing.**
The corrective writer is `sync_edition_offers_from_atlas()` §(b), which writes *and NULLs*
`highest_offer`, gated on `verified_at > now() - interval '24 hours'`. Register **#65** predicted
"~11.7K stale rows drain over ~8 days" from 09-07. The verify lane is healthy —
`topshot_atlas_edition_verified` holds **10,536** rows, **all** inside 7 days, **1,486 in the last
24 h**, newest **09-12 12:20** — so at day 5 a remainder of ~3.8K is exactly on track.

⭐ **The transferable part: the correction rate is bounded by the VERIFY rate, not by the offer data.**
Fresh `offers` rows cannot fix a stale row until that edition is re-verified, so "why is this still
wrong when the source is current?" has its answer in a different lane's throughput. ⛔ And do not
"fix" it by dropping the monotonic clause — that would set 2,778 editions to NULL on the strength of
an absence, which is the opposite error.


## 🚨 A BACKSTOP THAT ACCEPTS A `202` IS NOT A BACKSTOP — and GHA's delay can move a job into the saturation window it was built to survive (2026-09-11 PT)

`snapshot-institutional-wallets` has a primary (cron-job.org, 10:07Z) and a GHA backstop whose header
promises *"a silently disabled primary still yields today's snapshot."* On **2026-09-11 that promise
was tested for real** — the primary never fired — **and it failed.** The day has no snapshot and never
will.

**What each layer reported, and why all of it was worthless:**

| signal | value | what it actually proves |
|---|---|---|
| GHA run conclusion | `success` | the step ran (`continue-on-error: true`, `fail-on-status: false`) |
| HTTP status | `202` | the route accepted |
| `edge_status` | `200` | the edge function accepted |
| `edge_body.ok` | `true` | …it accepted |
| **`wallet_holdings_snapshot`** | **0 rows for 09-11** | **the only honest instrument** |

⭐ **Four greens, all about ACCEPTANCE, none about STORAGE.** The route's own reply even says *"Real
results will appear in `pipeline_runs` within ~10-30s"* — they did not, and nothing re-read it.
Group with the register's accepted-is-not-stored family and **always finish on the outcome table**.

**Why it died, and why it died SILENTLY.** The work runs in `EdgeRuntime.waitUntil(...)`. A wall-clock
kill of that task **cannot be caught by the function's `try/catch` OR by its `.catch()`** — the same
shape as a Vercel `maxDuration` kill. This function writes a `pipeline_runs` row on **all four**
terminal paths (success · no-wallets · `skipped_in_progress` · `panicked`), so ⭐ **zero rows is the
signature of a kill**, not of a bug in any branch. Healthy runs take **58.6 / 67.4 / 71.6 s** walking
257 pages of `wallet_moments_cache`; that margin is what a saturated instance eats.

⭐ **THE DISCRIMINATOR THAT COST NOTHING.** The route writes `cron_heartbeats` *before* the work. It
read `edge_runwork_start` at **05:15 PT**, which settles *fired-and-died* vs *never-fired* without
touching the cron-job.org console — ⛔ which is off-limits here anyway (its bearer has leaked twice).
⚠ **Then ATTRIBUTE the fire**: 05:15 PT = 12:15Z matched the **GHA backstop**, not the 10:07Z primary.
Skipping that step inverts the conclusion — "the primary fired, so the console is fine" would have
been exactly backwards. ⚠ The table holds **one upserted row per pipeline** (`pipeline`,
`last_fired_at`, `last_source`): it is a *latest*, not a history.

🚨 **AND THE NOMINAL CRON IS NOT WHEN IT RUNS.** Nominal `29 7 * * *`; eight consecutive scheduled
fires at **11:18 · 11:41 · 12:10 · 12:11 · 12:15 · 12:16 · 12:23 · 13:34 Z** — **+3h49m to +6h05m**.
So the backstop does not *lead* the primary by 2h38m as its header claimed for six weeks; it **trails**
it by ~2h, into the morning IO window. ⭐ **A workflow comment reasoning from a nominal cron is stating
a falsehood**, and this is the second cost of GHA's unhonoured schedules: not just *late*, but **in a
different operating regime**.

⛔ **Do NOT "fix" this by re-timing the nominal cron.** The observed delay spread is **over two hours
wide**, so no nominal minute maps to a predictable fire time. The real lever is making the walk
**resumable** instead of all-or-nothing. `workflow_dispatch` is the only way to fire one when you
choose.

⭐ **Positive control, because "it failed" is not a diagnosis:** a dispatch at **20:49 PT on a quiet
instance** returned `ok=true, rows_written=3, elapsed_ms=58639, 257 pages`. **The path is sound; the
fire time is the defect.** That control also refuted my own first hypothesis — three fires with zero
run rows had me concluding the backstop was structurally broken.

⛔ **The loss is PERMANENT, and this generalises to every snapshot lane:** `snapshot_at` is the UTC
date **at run time**, so a re-fire writes TODAY's row and silently leaves yesterday's hole. **Never
report a re-fire as a recovery without checking whether the missing key is reachable at all.**

⭐ **What did NOT fail: detection.** The pipeline watchlist flagged the silence as `high` unaided. No
new instrument is needed here — and the impact is worth stating plainly rather than inflating:
**3 rows/day for 2 wallets.**


## ⛔ `supabase/migrations/` IS A FINDINGS ARCHIVE NOBODY GREPS — read it BEFORE measuring a pg_cron job (2026-09-11 PT)

I spent a measurement pass establishing two facts about the Pinnacle acquisition
backfills: that the `LIMIT 50000` **never binds**, and that start-minute staggering does
nothing for them. **Both were already written down** — in prose, inside
`20260818040426_audit_20260817_pinnacle_mint_acquisitions_cadence_cut.sql`, a migration
applied **24 days earlier**, which states *"the `LIMIT 50000` NEVER BINDS"*, carries the
same anti-join plan, and records the staggering as measured dead. The file is committed,
greppable, and had never been read, because nobody treats a migration as documentation.

- ⭐ **A migration body is the one place a finding is recorded at the moment it was ACTED
  on.** The reference docs record what a session *concluded*; the migration records what
  the estate actually *did about it*, and the two diverge whenever a conclusion was
  reached but never promoted.
- ⚠ **So before measuring any pg_cron job or DB function:**
  `grep -rn '<job or function name>' supabase/migrations/ | tail -20`. It is the cheapest
  de-duplicator available — a plain grep against a measurement that can cost a quiet
  window you may have to wait hours for (jobid 355 waited from 06:00 to 18:07 PT).
- ⚠ **And the reason it goes unread is the FILENAME.**
  `…_pinnacle_mint_acquisitions_cadence_cut.sql` gives no hint that the file answers
  *"does the batch size matter"*. Grep the **body**, never the filename list.

## ⛔ THE COST CURVE OF A TIME BOUND IS NOT MONOTONIC — 30 DAYS IS SLOWER THAN NO BOUND (jobid 355, measured 2026-09-11 in a genuinely quiet window)

`backfill_pinnacle_trade_acquisitions(50000)` — jobid **355**, the sibling of jobid 218 in the
"LIMIT that never binds" family. Same signature: a `rows=19` estimate under `LIMIT 50000`, **3,728
candidate rows re-derived every run** against an existing 3,742, **3 rows inserted in 24 h**, and an
8 s ↔ 490 s spread that is pure **cache residency**, not contention.

Every earlier filing on this job was gated on *"measure BUFFERS outside a saturation spell"* and none
could. At **18:07 PT on 09-11** the instance was quiet — 1 active backend, 0 IO waiters, 0 startup
timeouts in 15 minutes — so the measurement finally happened, same instrument on every variant,
back to back:

| bound on `t.traded_at` | outer rows | plan | **buffer reads** | writes |
|---|---:|---|---:|---:|
| **unbounded (shipped today)** | 148,025 | Parallel Hash Join | **40,331** | 7,369 |
| 30 days | 33,749 | **serial** Hash Join | **TIMEOUT > 120 s** | — |
| 14 days | 8,119 | **Nested Loop** | **2,443** | 0 |
| 7 days | 1,325 | **Nested Loop** | **372** | 1 |

⭐ **The middle is the worst place to be.** The plan says why: the smaller outer scan drops below the
**parallel threshold**, so the *same* ~58k-row hash over `wallet_moments_cache` runs on **one** worker
instead of two. **Bounding the outer table does not shrink the dominant cost — it removes the
parallelism that was hiding it.** A team trying "30 days" as the obvious first step measures a
regression and concludes the lever does not work.

**Two rules this adds to any "bound the scan" prescription:**

- **Test ≥3 window sizes, never one.** The win only appears once the outer side is small enough to
  flip hash → nested loop. Between "big enough to parallelise" and "small enough to loop" there is a
  dead zone that is worse than doing nothing.
- **Check for an EXISTING index before prescribing one.** A sibling filing prescribed expression
  indexes on `lower(wallet_address)` / `lower(to_wallet)` reasoning that a function on both sides
  forces a whole-side hash. **The plan does not do that** — at 7/14 days it drives a Nested Loop from
  `idx_wmc_moment_collection_cover (moment_id, collection_id)`, **which already exists**, with
  `lower(...)` demoted to a cheap per-probe `Filter`. The prescription would have built a large index
  on a **3.26 GB** IO-bound table to buy nothing. Both it and "cut the 50000 batch" (byte-identical
  plan at `LIMIT 50` — the bound is non-binding) are **refuted**, and #84 is corrected in place.

⚠ **A time bound is only safe if nothing arrives late, and the POOLED lag distribution lies.** Pooled,
**65% of rows lag >100 days** — that is the initial backfill's signature (it drained 08-23 → 08-30, up
to 1,195 rows/day, lags to 242 days), not ongoing behaviour. Split on the change point: from 08-31 the
steady state is **1–3 rows/day with a maximum lag of 1.1 days**, every one under 1.2. A 14-day window
is a **12.7× margin** over the observed steady-state maximum; 7 days is 6.4×.

⛔ **NOT SHIPPED, and the reason is not caution for its own sake: a bound changes what the system
CAPTURES, on a user-facing path.** `moment_acquisitions` feeds `/api/cost-basis`,
`/api/wallet-cost-basis`, `/api/wallet-hold-time` and `/api/wallet-search`. If a trade's
`wallet_moments_cache` row ever appears more than 14 days late, that acquisition is skipped
**permanently** — nothing re-scans it. Nothing observed does that, but the observation window is only
~12 days of steady state. **That trade-off is Trevor's, and it is a one-line approval.** If it ships,
the revert is the current body (drop the `WHERE`), and a one-off unbounded manual run re-catches
anything the window missed — so the failure mode is recoverable, provided someone remembers this
paragraph.


## 2026-09-04 — the no-success arm needs a LOWER BOUND when the threshold exceeds retention

`detect_pipelines_without_success()` (added 09-03) fired on `topshot-circulation-onchain` the moment its
first — failed — run landed, and by construction would fire EARLY on any arm whose threshold exceeds the
~73 h `pipeline_runs` retention: **"no ok row in retention" is not "no success"**, and for a 6-day
threshold it is a 3-day-old fact at best. Same class as the concurrent `20260904041635` fix to the
silent arms (a row alerting ten minutes after it was added). Migration `20260904044756` adds both halves:

- **(a) grace** — a watchlist row younger than its own threshold cannot have failed it yet;
- **(b) a lower bound** — with no retained success, the arm fires only when the pipeline's OLDEST
  RETAINED run is older than the threshold (so a success, had it happened, would still be in retention).
  Reported as `age_lower_bound_minutes`. A pipeline with NO retained runs at all is the SILENT arm's job.

Live after apply: **0 rows** (was 1, and that 1 was the brand-new pipeline).

## 2026-10-10 — a weekly lane's failure DETAIL must live where retention cannot purge it

`wmc-reindex-verify` (weekly) failed 10-03 with a generic error, and the per-index detail it logged in
`pipeline_runs.extra` was gone by the time anyone looked (~73 h retention, 7-day period). **The only
long-lived record is `pipeline_runs_daily.last_error`**, so a weekly or slower lane must NAME its failing
subject in the error string itself. `20261010164558` does that for this lane ("under 60% leaf density:
<index> NN.N%; INVALID left: <name>"). Apply the same rule to any lane whose period exceeds ~3 days.

## 2026-09-04 — `topshot-circulation-onchain`: the Vercel cron that replaced the dead catalog walker's circulation half

Route `app/api/cron/topshot-circulation-onchain`, `vercel.json` `5 4 * * *` (04:05Z). Reads
`TopShot.getNumMomentsInEdition` for every Top Shot BASE edition through Flow REST and applies changes via
`apply_topshot_onchain_circulation()`, which compares against the series-8 normaliser
(`topshot_normalize_circulation()`, shared with the write trigger) so only rows the chain moved are written.
Base rows ONLY — parallels (`::`) belong to `backfill-topshot-subedition-circulation`.

**First clean sweep, 2026-09-04 13:20Z (manual trigger after the chunk-size fix):** `ok=true`,
**9,523 pairs read · 239 script calls · 0 script errors · 25 rows changed · 8,434 retired · 89.7 s**,
`complete: true`. Spot-check of the changed rows: 8 of 8 were base rows, **0 parallels touched**.

⚠ **The 04:05Z tick before it FAILED HONESTLY and that was the design working:** 250 pairs per Cadence
script tripped the execution node's **computation limit (Flow error 1110)** — 38 of 39 calls HTTP 400 —
and the run logged `ok=false` with `script_errors: 38` rather than a quietly smaller sweep. Chunk is
now 40 (see apis-and-cadence.md for the measured ceiling).

## 2026-09-04 — 40 `info` watchlist arms seeded, derived per pipeline (migration `20260904044417`)

Population by RULE, never a list: >= 12 active days in the last 14, ran yesterday/today, not a
`-heartbeat` marker, not DB-internal, not already watched, not `sync-nba-projections`. Sizing from each
pipeline's OWN 73 h profile: `max_silent_minutes = greatest(60, 3x max gap)`;
`max_minutes_without_success = greatest(2x silent, 3x max OK-gap)`, **NULL where the pipeline had no OK
run in the window** (arming that would fire at once and stay red). 40 rows, silent 60 -> 4,323 min;
watchlist 87 -> 127 active. `info` because the sentinel pages only on `high` — visibility first;
promotion is a human read of the first weeks. ⛔ Do NOT bulk-promote.

## Displaced from CLAUDE.md 2026-09-04 (verbatim) — the `candy-editions-ingest` kill figures

> ⚠ **A kill is ABSENT from `pipeline_runs_daily`, not a failure row — so that rollup reads
> `runs 1 · ok 1 · failed 0` for every recorded day while the job dies nightly** (`candy-editions-ingest`,
> 22 days "perfect", ~45% killed). `npm run pipelines:kills` classifies it — do NOT re-derive by hand;
> a marker row's `rows_*` must be **NULL, not 0**.

## ⭐ SCHEDULER POPULATION — re-derived live 2026-08-27 20:45 PT (supersedes every count below)

Both figures below are stale and the direction is the same both times — **up**. Count them; never quote them.

| surface | 2026-08-27 | previously recorded |
|---|---:|---|
| `cron.job` total / active | **100 / 100** | 93 active (08-16), "99 active" (08-26) |
| `cron.job` owned by `cron_heavy` | **45** | 42 of 93 (08-22) |
| `vercel.json` cron entries | **36** | 35 (before 09-02), 36 (08-22), 37 before that |

⚠ **The `cron_heavy` share is the number that decides what a session can DO, not the total** — `postgres`
may EXECUTE those jobs but does not own them, so **no session-reachable role can reschedule 45 of the 100**.
Read `cron.job.username` before planning any `cron.alter_job`; the recipe that works (`SET LOCAL ROLE
cron_heavy`, probe in a rolled-back `DO` block, `RESET ROLE` before `apply_migration` writes its own row)
is recorded further down this file.

⚠ **The Vercel count went DOWN by one, and that is a retirement rather than a miscount this time:**
`compute-laliga-pack-ev` was removed on 2026-08-27 after writing **zero rows in its entire life** (20 runs,
`sum(rows_written) = 0`) — and its being broken had been *preventing* a `fmv_usd: 0` sentinel from
publishing $0 as a real price for hundreds of Golazos editions. ⭐ **The lesson generalises past this job:
when a broken feature has never produced output, establish what it WOULD have produced before repairing
it** — repair was the obvious move here and it was the wrong one.

⚠ **`candy-editions-ingest` moved `10 22 * * *` → `10 1 * * *` the same night** (~45% of nights killed at
22:10Z; production deploy READY 2026-08-28 03:11Z). **First run at the new slot is 2026-08-29 01:10Z**, so
its cadence arm reads BREACH across ~51 h of transition — expected, not a new fault. Register: #47.

## 🚨 GITHUB ACTIONS IS ONE OF THE FOUR, AND IT HONOURS ROUGHLY 5 RUNS PER WORKFLOW PER DAY (2026-08-29)

Read this before planning ANY cadence on a `.github/workflows/*.yml` schedule, and before trusting a
figure derived from one.

Measured across 17 scheduled workflows in a single 24 h window: **observed ≈ `min(expected, 5)`**.
Eight workflows asking for **24–96 runs/day all received 4–6 (mean 5.0)**, with no relationship to
whether they asked for 24 or 96. `offer-fill-backfill` asks for **96 ticks and gets 5**.
(✅ Resolved for that lane 2026-12-13: it now runs on a `vercel.json` cron at the same 96/day — 79 of 79 ticks
delivered and ok in its first 19.5 h — with the GHA workflow kept as backup; operations/cron-schedule.md.)

⛔ **So raising a GHA cadence buys nothing above ~5/day, and a cron that states more is a FALSE DOCUMENT**
the next reader will trust. Either move the schedule to cron-job.org — which is not subject to this and
already drives the production pipelines reliably — or rewrite the cron to state what it actually gets.

⚠⚠ **CORRECTION 2026-08-29 — `min(expected, 5)` IS THE WRONG SHAPE, and the sentence above is a MODEL
fitted to one 24 h window (n = 17, one sample).** Re-derived from the 30 scheduled `rpc-pipeline` runs
GitHub still lists, 2026-08-26 → 08-30:

| UTC day | scheduled runs |
|---|---|
| 08-26 | **18** |
| 08-27 | 2 |
| 08-28 | 3 |
| 08-29 | 6 |

**Eighteen runs in a day refutes a cap of five outright.** Inter-run gap over that span: **median 1.81 h ·
p90 9.92 h · max 11.35 h**. So the shedding is **erratic, not clamped** — the practical advice above
(don't state a cadence you don't get; prefer cron-job.org for anything load-bearing) is UNCHANGED and
still correct, but ⛔ **do not quote `min(expected, 5)` as a mechanism, and do not derive a threshold
from it.** A watchlist `max_silent_minutes` must come from the observed MAX GAP, not from a runs/day
model: `audit_20260830_watchlist_rpc_pipeline_endpoints` uses **1800 m = 2.6× the 11.35 h max**.

⚠ **The general lesson is the one worth keeping: a rate model fitted to ONE window is a hypothesis about
the window.** The original reading is not "wrong" about what it saw — eight workflows really did get 4–6
that day — it is wrong about what that implies. **A directional claim needs a DISTRIBUTION** (CLAUDE.md),
and this is the same rule applied to a scheduler instead of a database.

⛔ **"~92% shed" is the wrong summary statistic**: it is 95% for a 96/day cron and **0% for a daily one**,
and the three 1/day workflows measured got 1 of 1. Daily schedules survive; that is why
`scheduler-liveness.yml` runs daily rather than hourly — an hourly liveness check would be shed by the
very thing it watches.

⚠ **A dropped tick emits NO run, NO badge and NO email.** The workflow still reads `active` and its last
run still reads `success`. Nothing anywhere says the alarm did not fire.

👉 The mechanism is NOT established: a per-workflow cap and a per-repo budget (the repo requests 561
runs/day) are indistinguishable in one window. **Discriminator:** disable a few high-frequency workflows
and see whether the others RISE (budget) or hold at ~5 (cap).

Derivation, the gap distribution, and the detector: [testing-and-ci.md](testing-and-ci.md).

## 🚨 2026-09-10 — DELIVERY WENT TO **ZERO**, AND EVERY WATCHER WAS ITSELF A GHA SCHEDULE

The section above is about *shedding* — erratic delivery. This is the other state, and it is distinct:
**from 18:30 PT to 21:11 PT GitHub delivered NO `schedule` event to this repo at all.** Baseline over the
7 hours to 18:30 PT was **~4.3 scheduled runs/hour** (30 runs, hourly range 1–6); across the next 2.8 h,
~27 slots on four high-frequency workflows, **zero**. Against the 27%-of-an-hourly-cron rate measured the
same night that is p ≈ 2e-4 **if slots were independent** — ⚠ they are not (shedding is load-correlated),
so read it as an upper bound on significance, not proof. What is not in doubt is the direction.

**Controls, because "GitHub is broken" is the easy story:**

- **Actions itself was healthy** — three `workflow_dispatch` runs and every push CI run succeeded in the
  same window. It is the *scheduler*, not the runner or the repo's credentials.
- **Nothing was queued**: `status=queued` held exactly ONE run, created 2026-08-19 (a separate, long-stale
  `allday-ingest` run). So ticks were **dropped, not delayed**.
- **cron-job.org was ALIVE** — topshot/allday/golazos `*-sales-indexer` each logged 8–9 runs in the same
  2.8 h. ⭐ So the blast radius is exactly *lanes whose only live caller is a GHA schedule*, which on the
  night was the ten `dead-lane-backstop` lanes plus `topshot-active-listings-ingest`,
  `topshot-sales-history-backfill` and `pinnacle-owner-discovery`.

⛔ **THE DEFECT WORTH REMEMBERING IS NOT THE STALL — IT IS THE CORRELATION.** `pipeline-sentinel` (hourly
`:34`), `ops-monitor`, `e2e-smoke` and even `scheduler-liveness.yml` are ALL GHA schedules, so the lanes
and every instrument watching them stopped together. **An alarm that shares a scheduler with its subject
is not an alarm.** A 2.8 h outage of 13+ lanes was found by a session happening to look.

### `rpc_gha_schedule_watchdog()` — pg_cron watching GitHub, and GitHub watching pg_cron

pg_cron is in the database, is not throttled by GitHub, and ran normally through BOTH of 2026-09-10's
outages (the ~10 h Vercel spend-cap pause, #76, and this stall). Added that night:

- **`public.rpc_gha_schedule_watchdog()`**, pg_cron `rpc-gha-schedule-watchdog` at `8,38`, writing one
  `gha-schedule-watchdog` row to `pipeline_runs` per tick.
- **`extra.event` on every heartbeat writer** (`sentinel-heartbeat`, `dead-lane-backstop-heartbeat`),
  carrying `github.event_name`. ⭐ **This is what made the stall measurable at all:** a heartbeat recorded
  that a workflow RAN but never WHICH TRIGGER ran it, so a `schedule` tick and a hand-fired dispatch wrote
  **identical rows** — and on the night the only runs that existed were dispatches. The watchdog counts
  **only** `event = 'schedule'`.
- **A `gha-schedule-watchdog` watchlist row** (`medium`, 90 m) — the reverse direction, so the GHA sentinel
  alarms if *pg_cron* stops. Neither system can hide the other's failure.

⚠ **The probe lives on `dead-lane-backstop` (4×/hour) as well as the sentinel (1×/hour) for SAMPLING RATE.**
At 27% delivery the hourly sentinel cannot separate a stall from its own normal 4.06 h median gap at any
useful latency.

⚠ **THE 6-HOUR THRESHOLD IS COMPUTED, NOT CHOSEN — a threshold is a false-alarm budget.** At 27% delivery
and 4 slots/hour, a 3 h window is 12 slots: an all-miss run has p = 0.73¹² ≈ 2.3%, and with 96 starting
positions a day that is **~2 false alarms every day**. 6 h is 24 slots, p ≈ 5e-4, ~2.5% across a day of
half-hourly ticks. The cost is latency and it is stated rather than hidden: **a stall publishes ~6 h in.**
The 3 h/6 h/24 h tick counts are written every tick regardless — the flag is the alarm, the counts are the
instrument. ⚠ Re-derive both if the backstop's cadence or GitHub's rate moves.

⚠ **THREE STATES, AND THE FIRST TICK FOUND THE HOLE IN TWO.** A **total** stall writes no tagged heartbeat
at all (nothing runs, so nothing writes one), which classifies as `unknown` — and with `ok` keyed on
`stalled` alone, **the worst case would have written `ok = true` forever** while the estate's only scan
(`ok = false`) saw nothing: this repo's own honesty defect, rebuilt inside the instrument meant to prevent
it, and caught only by RUNNING it and reading what it wrote. So an unknown has a **shelf life** — a deploy
artifact for 12 h, a BROKEN PROBE after that (`extra.instrument_broken`, which sets `ok = false` exactly
like a stall does).

⚠ **`ok` describes the FINDING, not the function's execution** — deliberately, because `ok = false` is what
the daytime monitor scans for and a row carrying the stall only in `extra` would be written and never seen.
The watchdog's own liveness is the row EXISTING, plus the watchlist row. **Cadence breaches are context
only and never set `ok = false`**: the sentinel already alarms on those, and during a GHA stall there are
many, which would bury the one finding this lane exists to publish.

✅ **Proven it can see a failure rather than assumed:** a synthetic `schedule`-tagged heartbeat at −7 h
produced `verdict: stalled`, `ok = false`, an `error` naming 420 min, `rows_*` all NULL. Negative control in
the same pass: with no tagged rows it returns `gha_schedule_stalled: null` and refuses to claim health. All
five test rows were deleted afterwards.

⚠ **`rows_*` MUST be NULL, never 0** — and the convenience overload is the trap: the 3-argument
`log_pipeline_run(text, boolean, jsonb)` **COALESCEs `rows_found/written/skipped` to 0**, a fabricated zero
for anything that measures nothing. Call the 11-argument form with explicit NULLs.

⭐ **COST — and the obvious predicate was the expensive one.** `detect_stalled_pipelines()` is 18.5 ms /
1,767 buffers warm. But `WHERE pipeline LIKE '%-heartbeat'` **cannot use `pipeline_runs_pipeline_started_idx`
(pipeline, started_at DESC)** and seq-scans the whole table: **3,618 buffers / 147 ms against 11 buffers /
2.8 ms** for an `IN (...)` list — **329×**, and ⚠ **narrowing the time window does not help, because the seq
scan reads every page either way.** On an IO-bound Small instance a watchdog must not cost 28 MB twice an
hour. The equality list is curated, so it is guarded rather than trusted:
`__tests__/gha-schedule-watchdog-covers-every-tagged-heartbeat.test.ts` walks `.github/workflows/**`,
asserts tree and list agree **in both directions**, and executes both shipped `run:` bodies (a blank `event`
must read `unknown`, never `""` — an empty string would filter as "no scheduled tick" and could fabricate a
stall out of a missing field).

⛔ **WHAT IT DOES NOT DO.** It **records**; it does not **deliver** (no Telegram/email — those need tokens a
sandbox session cannot reach, and delivery is the sentinel's arms). And it does **not** restore cadence:
🚨 **re-enabling the cron-job.org entries remains the only lever that restores a 5-minute cadence — operator.**

🔁 **RE-DERIVED 2026-12-02 (PT) — THE PROBE'S POPULATION, NOT ITS WINDOW, WAS THE DEFECT.** GitHub's per-workflow delivery kept falling (dead-lane-backstop scheduled runs/day: 7 mid-Oct → 3 late Nov → 1 on 12-01; ~3/day for every high-frequency workflow), so the two-workflow probe's union gaps reached 10.7 h and the 11-30 9 h window read `stalled` from 11:08 PM PT 12-01 while GitHub delivered 20+ scheduled runs of other workflows. ⭐ "Is the scheduler delivering" is a property of the REPO, so twelve high-frequency workflows now write one event-tagged lane, `gha-schedule-heartbeat` (first step of their first job), and the window is **7 h**: over 22 days the 14-workflow union's gaps were 18.1 h (11-17) and 9.6 h (12-01) — both repo-wide stalls — then 6.04 h. Migration `20261202083832`. Same day, same cause: `scripts/check-scheduler-liveness.mjs` got `SUB_DAILY_MAX_SILENT_HOURS = 36` (worst ordinary per-workflow gap 25.1 h; the 24 h bound read wallet-backfill-backstop dead at 24.9 h with its next run 14 min later); daily/weekly slack stays 24 h. ⚠ Lanes whose ONLY caller is a GHA schedule now run ~3×/day whatever their cron says — measured 12-02: `ufc-enrichment-drain` 1/24 h, `ownership-onchain-walk` 2/24 h; the rest of the backstop's lanes run 97/24 h from another caller.
↳ **Same day, cleanup:** of the GitHub-only lanes, the one with a real cost moved: `pinnacle-owner-discovery` (an edge function) now runs from pg_cron job 975 `rpc-pinnacle-owner-discovery` (`9,29,49`, 6,000 blocks, the Vault gate — no secret left the database; migration `20261203014606`, function v57), the workflow kept as backstop. The rest stay on GitHub for a reason: Node scripts that need a runner (UFC Aptos ingest, Top Shot active listings, IPFS thumb mirror, player stats), Vercel routes behind INGEST_SECRET_TOKEN (backfills — a secrets call), lanes with another primary caller (sales indexers, `rpc-pipeline` routes, dead-lane-backstop's 97/day lanes), and the CI/monitor checks. R61 still holds: a lower cron ask gets FEWER runs, so no cron was lowered.

↳ ⚠ **12-25: that lane's retirement cue never fired, and the lesson is general: A RETIREMENT CUE WRITTEN AS "runs go ok=false" IS A CLAIM ABOUT THE CODE THAT SETS `ok` — READ THAT CODE BEFORE WRITING THE CUE DOWN.** The 12-02 migration said the backward scan would go `ok=false` at the access-node floor and that this was the cue to unschedule job 975. The function catches a failed chunk, `break`s, and logs `ok: true` with `blocks_scanned: 0`, so from 12-19 it ran 76 times a day against the same 404 and reported success each time. The Zero-Yield Lanes arm caught it on 12-25 (it needs seven days with no finds). **For a backfill with a known end, write the cue as something the lane already reports and cannot fake (here `extra.blocks_scanned = 0`, or the cursor at or under the floor), or give the lane a "finished" answer of its own as the mint backfill has ("reached spork floor").** The retirement itself is queued, not applied: `docs/pending-sql/20261225-pinnacle-owner-discovery-backward-scan-finished.sql` (job 975 is still active until Trevor says so).

↳ ⚠ **12-25, the Cadence Collapse arm on a lane with NO schedule: A SPIKE in a visitor-driven lane reads as a collapse on every quiet day for up to 17 days after it, because the wave days are still ENTERING the baseline window (`[today-17, today-3)`) while the lane has already gone quiet.** `candy-wallet-refresh` (one walk per Candy Collection tab opened with a wallet) ran 2 to 31 times a day, then 759, 199, 1,733, 841, 448, 198 on 12-19 to 12-24, then 47; the arm named it at 5:04 PM PT 12-25 at "32 % of baseline". **Three reads settle what it is, in this order: (1) does `cron.job` or a workflow hold a schedule for it (none: the count is demand); (2) the 21-day series in `pipeline_runs_daily`, to tell a SPIKE from a STEP (20260919210201 retracted an exemption because its series was a step the baseline absorbed by itself); (3) a control that the route is not REFUSING people, read from production logs, because a 429 or 503 before the work writes no `pipeline_runs` row and a falling count is then the only pipeline signal.** An exemption row silences that signal for its whole life, so its `review_by` is the day the last wave day leaves the window, no later (queued 12-25, `docs/pending-sql/20261225-candy-wallet-refresh-cadence-bridge.sql`).

**Read it:** `SELECT started_at, ok, error, extra FROM pipeline_runs WHERE pipeline = 'gha-schedule-watchdog'
ORDER BY started_at DESC LIMIT 5;`

⭐ **IT CAUGHT THE RECOVERY — BUT LATE, AND THE REASON IS ITS OWN COVERAGE BOUNDARY.** The watchdog saw a
`sentinel-heartbeat` carrying `event = schedule` at **22:01 PT 2026-09-10**, and the first write-up called
that "the moment GitHub resumed". ⛔ **Corrected by a concurrent session's 200-run enumeration of the
Actions API: delivery actually resumed ~21:31 PT, the stall ran 3h01m (not 2.8 h, which was measured while
it was still running and was therefore a lower bound), and the sentinel was the FOURTH workflow back, not
the first.**

🚨 **THE LESSON IS THE INSTRUMENT'S, NOT THE INCIDENT'S: this probe samples only the workflows that WRITE
A TAGGED HEARTBEAT — two of ~17 scheduled workflows — so it reports "the first tick I could see", never
"the first tick GitHub delivered".** That is a ~30-minute blind spot on recovery and it is inherent, not a
bug: the Actions API sees every workflow, the database sees only what instrumented runs write into it.
**Quote a recovery time from the API enumeration; use the watchdog for the DURABLE record that survives
when GitHub is the thing that is broken.** (Adding a tagged heartbeat to more workflows narrows this; the
guard test makes each addition cheap.)

⚠ **AND THE 6-HOUR FLOOR MEANS A REPEAT OF THIS EXACT STALL WOULD NOT FIRE THE FLAG — 3h01m against a 6 h
window, invisible by construction.** The counts (`scheduled_ticks_3h/6h/24h`) would show it; the alarm
would not. ⭐ **The floor IS tightenable, and the arithmetic is written down: keyed on the hourly sentinel
alone a 3 h window is 3 slots, P(0 of 3) ≈ 39% at 27% delivery — ~3 false alarms a day, which is why 6 h
was right when set. Pooling `dead-lane-backstop-heartbeat` at 4×/hour makes 3 h carry 15 slots, P ≈ 0.89%
— about one false alarm per fortnight.** ⛔ **Do not tighten it yet: the backstop's `schedule` trigger has
NEVER been observed delivering** (re-checked 22:48 PT 2026-09-10 — every run of it is a `workflow_dispatch`,
including through the slots after GitHub resumed for the sentinel), **so those 4 slots/hour are a claim,
not a measured rate, and keying an alarm to a number that may be zero is the same mistake in a new place.**
**Precondition for tightening: a `dead-lane-backstop-heartbeat` row carrying `event = 'schedule'`, then a
day of them to establish the rate.**

🚨 **AND THE 22:08 PT TICK MISREPORTED IT, which is the second lesson and the more general one.** It
published `unknown_probe_younger_than_window` when it plainly could tell: a `schedule`-tagged tick inside
the window is positive proof of delivery. The deploy grace had been placed ABOVE the delivery test, so a
perfectly healthy scheduler would have read "cannot tell" for the probe's first six hours — exactly when
someone would most want to read it. Fixed by testing `scheduled_ticks_6h > 0` FIRST
(`20260911053500`). ⭐ **THE SYMMETRY IS WORTH KEEPING: this repo's honesty canon is almost always
invoked against a failed read rendering as a fact, and the reflex that follows is to widen `unknown`. An
`unknown` that is actually KNOWN is the same defect facing the other way.** Do not claim what you cannot
see; do not disclaim what you can.

### `rpc_wmc_fmv_populate_backstop()` — a CONDITIONAL pg_cron backstop, and the only lane that could have one

Of the ten lanes that lost every caller on 2026-09-10, **nine are a credential decision** — they sit
behind `INGEST_SECRET_TOKEN`, and copying a production secret into a `cron.job` command is the
secrets/env class a session must not take. ⭐ **`wmc-fmv-populate` is the exception, measured rather than
assumed: its route makes ZERO external fetches** — a pure-database lane wearing an HTTP route as a coat —
so pg_cron can drive it with no token, no Vercel and no GitHub in the path.

⭐ **Only three of its five RPCs needed a caller**, read from `cron.job.command` with a word-boundary
match: `refresh_wmc_fmv_changed` is already pg_cron (`7-57/10`) and `backfill_wmc_fmv_confidence` already
pg_cron (`2-59/5`). The three with no caller but the dead route: `populate_wmc_fmv_from_snapshots`,
`populate_wmc_image`, `refresh_wmc_fmv_drift_active`.

⭐ **THE DESIGN IS "BACKSTOP", NOT "SECOND CALLER", AND THE MEASUREMENT CHOSE IT.** One warm pass:
populate FMV (Top Shot, limit 50k) **707 ms / 8,436 buffers**; populate image **32 ms / 1,691**;
`refresh_wmc_fmv_drift_active(25, 20000)` **16,365 ms / 197,082 buffers, 122 MB read**. The drift leg is
**23× everything else together**, and this instance is IO-bound, so an unconditional day of ticks would
add ~8–12 GB of reads for nothing whenever the real caller is fine. **So it reads one index lookup, and
if a `wmc-fmv-populate-heartbeat` row exists inside `p_stale_minutes` (default 15) it does NOTHING** —
7 ms measured. Takeover is 17.3 s. It disengages by itself when a caller returns.

⛔ **IT DOES NOT WRITE UNDER `wmc-fmv-populate`, and that is the honesty decision.** A row under the
lane's own name would refresh `last_run` and **silence `detect_stalled_pipelines()` on the dead HTTP
caller** — the same reasoning the route's heartbeat header records for its `-heartbeat` suffix. **The
work gets done; the caller's silence stays visible. A backstop must not launder the failure it is
compensating for.**

⚠ **`p_stale_minutes` is a PARAMETER so both branches are reachable without faking data** (`10000` forces
stand-down, `0` forces takeover). A guard whose interesting branch cannot be reached is one nobody has
seen work.

### Two traps this night produced that generalise beyond it

🚨 **A CRON-COLLISION CHECK ON MINUTES IS A CHECK ON START TIMES — ASK THE OTHER JOB'S DURATION.** The
backstop first shipped at `3,18,33,48`, justified as colliding with neither jobid 302 (minutes ≡ 2 mod 5)
nor 303 (`7-57/10`). True of the firing instants and irrelevant: **303 runs a median of 240 s**, and the
route's own header records that **83 of 84 lock timeouts in 48 h landed on `:08/:18/:28/:38/:48/:58`, one
minute after each 303 firing.** `:18` and `:48` are two of those. 303 OCCUPIES 7–11, 17–21, 27–31, 37–41,
47–51, 57–01; the fix is `4,24,44`, inside its gaps. ⚠ **Nothing in this repo's gate knows a pg_cron
job's median duration** — it has to be read from `cron.job_run_details` or from the incident record.

🚨 **LANE ROWS ARE NOT INVOCATIONS, and the error killed a build before it caught one.** A handoff sized
`wmc-fmv-populate` at "~2,007 times a day (every ~43 s)" and declined to give it a pg_cron caller on that
IO basis. **The lane writes ~7 `pipeline_runs` rows PER INVOCATION** (one per collection). The invocation
instrument is the `-heartbeat` lane: **692 in 72 h = ~230/day, one every ~6.3 min** — 8.7× lower (811 lane
rows against 116 heartbeats in the same 24 h confirms the factor). ⚠ **A number that KILLS a build
deserves the same re-derivation as one that justifies it** — the filed-decision-not-to-act rule, in its
most expensive form.

⚠ **AND THE CONVENIENCE OVERLOAD FABRICATES ZEROS: the 3-argument `log_pipeline_run(text, boolean, jsonb)`
COALESCEs `rows_found`/`rows_written`/`rows_skipped` TO 0.** For anything that measured nothing — a
heartbeat, a watchdog, a stand-down — that is a measured zero where a NULL belongs, which is this repo's
own fabricated-number shape inside its own logger. **Use the 11-argument form with explicit NULLs.** (The
route-level half of this was already fixed once, in `20260829040000`.)

## Cron / scheduler surfaces (4 independent schedulers)

Scheduled work spans **four** schedulers, not one — verified live 2026-07-06, all green (`detect_stalled_pipelines()` = `[]`, `check_pgcron_recent_failures()` = `[]`):

- **cron-job.org** — ~33 HTTP-triggered pipelines, `*/20` cadence dominant (sales-indexer→AllDay-unmapped-resolver chain, HybridCustody events, ingest). The external console is operator-only; cron entries aren't enumerable from the repo.
  - ⭐ **2026-11-23 ~7:50 AM PT (Trevor approved in chat): `RPC TopShot Sales Indexer` (job 7710493, `/api/sales-indexer`) moved `3,23,43` → every 5 min `3,8,13,…,58`** (offset kept off :00) to cut Top Shot sale-ingest lag (p50 16 / p90 53 min) for drop days. Runs are 2–28 s, so no overlap; the chained All Day / Golazos indexers and the All Day unmapped resolver now run 4× as often too. **`RPC Backfill TopShot Buyers Historical` (job 7866110) PAUSED** — 0 rows in 144 runs / 72 h, the same undecodable row every run since 08-28. `RPC Backfill TopShot Buyers (TEMP)` (7776255, pipeline `topshot-buyer-backfill`, same endpoint) is PRODUCTIVE (4,087 rows / 72 h) — keep it. Revert: minutes `3,23,43` on 7710493; re-enable 7866110. Ledger 2026-11-23 ~7:48 AM PT.
- **GitHub Actions** — 20 workflows (`.github/workflows/`), **17 scheduled** (verified 2026-08-09: rpc-pipeline, ops-monitor, pipeline-sentinel, ~~allday-ingest~~ [DELETED 2026-09-02: 72 asks/day into a route that returned `skipped:"flowty_api_empty"` unconditionally], badge-sync, pinnacle-owner-discovery, topshot-active-listings-ingest, smoke-tests, e2e-smoke [Playwright rendered-DOM monitor, every 6h], db-pin-staleness [daily DB-pin drift check, 07:20 UTC — moved weekly→daily 2026-08-10], **edge-fn-drift** [repo↔deployed edge-fn drift comparator, daily 06:40 UTC — added 2026-08-07 in `5e17a755`], **migration-parity** [prod-applied migrations vs committed files, daily 07:40 UTC — added 2026-08-09; REPORTS, does not fail, see its header], the *-backstop jobs, …). ⚠ **`edge-fn-drift` HAS FAILED EVERY SCHEDULED RUN SINCE AT LEAST 2026-08-09 AND THAT IS THE WORKFLOW WORKING — `exit 1` IS "drift found" (2026-08-16).** It correctly reported **26 proven-drifted functions** daily, naming `snapshot-institutional-wallets` in the list the whole time, while that function ran ~7-week-old code that was fabricating 161k rows. **The instrument was loud and correct; the signal was not read.** A permanently-red scheduled workflow is indistinguishable from a broken one at a glance, which is exactly how it got ignored — check its LOG, not its badge. Baseline at arming was 31 proven-drifted of 37; 26 on 08-16; **25 after the v28 deploy**. ⚠ **AND THERE ARE TWO DIFFERENT SUPABASE PATs — do not conflate them.** The repo secret this workflow uses is VALID (it listed 67 deployed functions that same run); the token in Trevor's local shell is REVOKED and 401s every `supabase` CLI call. A CLI failure says nothing about the workflow's credential, or vice versa. The **3 without a `schedule:` trigger** are `ci.yml` (runs on push) plus `allow-list-reconcile.yml` + `topshot-listing-cache.yml` — both deliberately migrated to **Vercel crons** (GHA was silently dropping ~60–83% of their schedule ticks) and kept as manual `workflow_dispatch` backstops only. No `alert-checker.yml` exists — health-alert dispatch is cron-job.org → `/api/check-alerts` + `/api/sentinel`.
- ⭐ **2026-09-02 added `/api/cron/evm-transfers-ingest` `4,14,24,34,44,54 * * * *`, taking 35→36** — the
  **first schedule this route has ever had anywhere**: verified no prior `vercel.json` entry (only the
  adding commit touches the string), no GHA workflow, and no `cron.job` row, so it is a first
  activation and nothing double-drives it. ⚠ The phrase "mirroring the `evm-transfers-ingest` …
  disposition" below refers to the route-kept-without-a-schedule PATTERN, **not** to a schedule that
  was retired for cause — do not read it as a revival of something previously turned off. It went live
  with a newly registered contract (NBA Top Shot's bridged ERC-721 on Flow EVM, chain 747,
  `start_block` 18,620,723) after three defects were fixed: a missing head clamp that would have been
  silent data loss on catch-up, a one-window-per-tick walk that made backfill a 4-month job, and the
  auth trap below. Measured live: 123–157 windows and 615k–785k blocks per 25 s tick.
- 🚨 **THE `CRON_SECRET` 401 TRAP BIT AGAIN, AND IT IS DOCUMENTED RIGHT HERE.** The `pinnacle-sync`
  note below already records it verbatim — *"Vercel cron sends only `CRON_SECRET`, the route accepts
  only `INGEST_SECRET_TOKEN`"* — and `evm-transfers-ingest` was added to `vercel.json` without checking,
  so its **first scheduled tick 401'd** (measured `GET /api/cron/evm-transfers-ingest 401` at
  2026-09-02 22:44:26Z). ⚠ **A 401 returns before any `pipeline_runs` row is written**, so a route
  being called every ten minutes and rejecting every call is indistinguishable from one nothing calls —
  absence of rows cannot tell "never fired" from "rejected at the door"; the REQUEST LOG can.
  **Before adding any `vercel.json` cron entry, confirm the target route accepts `CRON_SECRET`.**
  Fixed for this route in `59458c2` and pinned by 3 tests in
  `__tests__/api-cron-evm-transfers-ingest.test.ts`.
- **Vercel crons** — **35 entries** (⚠ re-derived live 2026-09-04, after the two dead-upstream retirements of that day — `backfill-badges-from-sets` and `topshot-catalog-backfill`; count it, do not quote it — this line has been stale by one twice) in [vercel.json](../../vercel.json) (2026-08-16 retired the `topshot-flowty` pair — `topshot-flowty-unmapped-drain` `9,29,49 * * * *` + `topshot-flowty-sales-history-backfill` `27 */3 * * *` — taking 39→37. ⚠ **They were COMPLETE, not broken, and the routes are KEPT** (schedule-only retirement, the `sync-sales-ingest-dune` disposition): the producer's cursor sits at exactly `SPORK_FLOOR_HINT` (137,390,146) reporting `reached_spork_floor_hint`, unmoved since 08-04, and it walks BACKWARD so it can never yield another row; the consumer's queue is **24,583 of 24,583 resolved, open population ZERO**. ⚠ The saving is real: **no index matches the drain's `ORDER BY ingested_at ASC` under those filters**, so proving emptiness scanned the whole Top Shot open backlog on every one of ~73 daily ticks — **8–19 of them died on `canceling statement due to statement timeout`**, i.e. ~860 no-op invocations and ~100 timeouts since 08-05 on the IO-throttled instance. **An empty result is the most expensive case**, the same mechanism `lib/unmapped-rotating-window.ts` documents. ⚠ This does NOT abandon the deep 2022→2025-12-29 Flowty tail, which sits BELOW the spork floor and always needed `spork-proxy` — a separate gated workstream, unaffected. Earlier: 2026-08-16 added `/api/smoke-test` `17 */4 * * *`, taking 38→39 — ⚠ **the smoke SUITE itself had no guaranteed cadence**: `smoke-tests.yml` fires on `push` + ONE daily schedule, and 7 days of smoke rows (one per tick, so a complete census) showed a **4.5–9.3 h window with no smoke run EVERY single day** (08-13: 556 min), and the driver is confirmed 1:1 — in 2026-08-17 hour 00 UTC there were **14 GHA runs, ALL `push`**, against **15 smoke ticks**, each landing ~1 min after its run. **Every smoke tick is a push run; there is no cron caller at all.** (Daily tick-vs-commit counts look only weakly correlated and are the WRONG instrument — `git log --all` counts branches that never triggered anything; compare run timestamps, not daily totals.) Vercel cron rather than GHA because GHA drops ~60–83% of scheduled ticks here. ⚠ **The hours are 0,4,8,12,16,20 — deliberately NEVER 9** — because `wantsLiveConcierge()` turns ANY tick inside 09:00–09:24 UTC into a PAID Anthropic call, so an innocent-looking change to `*/3` would silently re-add a second paid probe/day without touching any concierge code; pinned (with the `GET`-export and `CRON_SECRET` traps) by `__tests__/smoke-test-has-a-guaranteed-cadence.test.ts`; 2026-08-13 added `/api/cron/topshot-catalog-backfill` `12 2 * * *`, taking 37→38 — the scheduler-facing wrapper that finally puts the Top Shot catalog walker on a schedule; see the `editions.description` bullet for why a `vercel.json` line pointed straight at the admin route would have 401'd every tick; 2026-08-09 added `/api/cron/refresh-insights-cache` `*/5 * * * *` — the single WRITER of the PUBLIC-BOARD-CACHING snapshot cache, taking 36→37; 2026-08-08 added a full `/api/admin/backfill-pinnacle-catalog` `37 21 * * *` as a reliable Vercel backstop for the daily catalog backfill, whose sole trigger was a droppy cron-job.org 09:37 tick — it dropped 2026-08-08, taking 35→36; verified 2026-08-05 — `abf47065` added `/api/cron/golazos-discover-buyers` `18 8 * * *`, taking 34→35; earlier the count rose back to 34 as `allow-list-reconcile` + `topshot-listing-cache` migrated GHA→Vercel cron, net of dropping the dead `/api/cron/pinnacle-sync` `0 6 * * *` entry (`e719e5e5`, which 401'd every tick — Vercel cron sends only `CRON_SECRET`, the route accepts only `INGEST_SECRET_TOKEN`). History: 33 on 2026-07-28 — itself down from 34 after commit `36cd2acd` retired the dead `sync-sales-ingest-dune` schedule, which had run 36 times with 0 ok since activation, its `DUNE_SALES_INGEST_QUERY_ID` bake never having taken; the route is KEPT, only the schedule removed, mirroring the `evm-transfers-ingest`/`drain-base-parallel-probe` dispositions. 34 was itself down from 35 after `692da543` retired the drained Population-B `drain-base-parallel-probe` schedule. The two newest remaining are the 07-25 AllDay residue drains — `allday-price-recover` at `/api/admin/recover-v1-budget-exhausted` `*/20 * * * *` + `allday-resolve-unmapped-tail` `40 */3 * * *`; before them `candy-listings-indexer` `35 */3 * * *` from the 07-24 Candy parity build; others `allday-lock-refresh-batch` `23 * * * *`, `candy-offers-indexer` `50 */6 * * *`, and the remaining Dune walker `sync-sales-seller-recovery-dune` `47 * * * *` — still **INERT** pending `DUNE_SALES_SELLER_QUERY_ID=8027085`) (`maxDuration` ≤ 800; pack-grail-MV refresh, rip-metadata backfill, misattribution drain, `/api/cron/warm` business-hours warmer, ownership-sync-dune, …).
- **pg_cron** — **93 active jobs** in `cron.job` (re-verified live 2026-08-16 ~23:57Z; **92 earlier the same day**, **85 on 08-14**, 78 on 08-03, ~54 on 07-28, 53 on 07-16, 34 on 07-06 — the 07-16 IOPS-diet work added several delta-rewrite/catch-up jobs; jobid 201 `rpc-candy-wmc-ghost-purge` added 07-19; jobid 215 `rpc-allday-nem-from-sales-backfill` (`cron_heavy`, `*/30`) added 07-25 as the AllDay free-lane self-heal; **jobid 233 `rpc-pipeline-runs-daily-rollup` (`11 */6 * * *`) added 08-01**; the two newest are the FMV-propagation pair — **jobid 302 `rpc-backfill-wmc-fmv-confidence` (`2-59/5`)** and **jobid 303 `rpc-refresh-wmc-fmv-changed` (`7-57/10`)** — the same two that produced the #1 and #2 disk readers on the instance, so treat any change to their arguments or cadence as an IO-budget change, not a scheduling tweak). ⚠ **302 no longer passes `NULL`** — since 2026-08-18 its command rotates `p_collection_id` across Top Shot → All Day → UFC → Golazos (`minute/5 % 4` on the `2-59/5` schedule), because `LIMIT p_limit` sits INSIDE the `targets` CTE **above the join**, so an unscoped tick only ever examined the first 1,000 rows in `(collection_id, edition_key)` order — **53,035 `disney_pinnacle` rows that the single-key join cannot resolve and that therefore never leave the head**, starving 452,789 Top Shot rows behind them. Measured both ways the same minute: unscoped converts **0**, scoped converts **1,000** (14,056 ms/tick). **Pinnacle is excluded on purpose**; its fix is the triple / `render_id` re-key. ⚠ **The 85 → 92 jump is ONE change, not seven new jobs: the 2026-08-16 trust-precompute split retired jobid 287 and created eight per-leg jobs 324–331 (85 − 1 + 8 = 92)** — so a future pass diffing this count should look for a split/merge before assuming seven pipelines were added. The **92 → 93** step is the ordinary kind, two genuinely new MV refreshers landing the same day: **jobid 332 `rpc-refresh-special-serial-owners-mv` (`43 4,16 * * *`)** and **jobid 333 `rpc-refresh-topshot-buyback-daily` (`51 8 * * *`)**. ⚠ **Do not derive the count from the highest jobid** — jobids never decrease and are not reused, so 333 existing says nothing about how many rows there are; **`count(*)` is the only answer.** ⚠ **`cron.job` has no inactive rows today (93 total = 93 active), so `count(*)` and `count(*) filter (where active)` agree — do NOT read that as proof the two are interchangeable**; a paused job (the documented disposition for `cadence-payer-balance-check`) makes them diverge. In-DB refreshes/backfills: conflated-editions remap, thin-FMV guard, special-serial-owners MV, serial-FMV weekly fits, rookie ownership MVs, rwfd delta/catch-up, …. `check_pgcron_recent_failures()` is the authoritative pg_cron health check (reads `cron.job_run_details`, which `detect_stalled_pipelines()` can't see).

✅ **CLOSED 2026-08-17 — the `Pipeline Success Coverage` sentinel arm ships this; the paragraph below is WHY it exists and its reasoning still holds, but "nothing watches success" is no longer true.** The arm flags any pipeline on `pipeline_cadence_watchlist WHERE is_active` whose `pipeline_runs_daily` rollup over the last 24–48 h shows **runs > 0 AND zero successes AND zero rows written**, honouring `pipeline_alert_suppression`. ⚠ **The `rows_written` term is NOT in the sketch below and is load-bearing:** measured over the 20 days to 2026-08-17, zero-successes ALONE produced **4 false positives, every one a pipeline degrading gracefully by design** (`reconcile-saved-wallet-stats` wrote 7 and 19 rows on the days it fired; `candy-offers-indexer` 12 and 14). Adding it removed **4 of 4** and kept **5 of 5** genuine outages. ⚠ **AND THAT TERM IS ALSO THE ARM'S COVERAGE BOUNDARY, measured 2026-08-17 and previously unwritten: it makes the arm BLIND to "writes rows and never completes".** A watchlist-coverage audit that day found **62 of 149 live pipelines unwatched**, of which **5 had zero successes in 7 days — and FOUR OF THE FIVE were writing rows while failing** (`drain-conflated-subeditions` 1,999 rows on a statement timeout; `topshot-misattrib-drain` 888 on a rekey timeout; `ownership-sync-dune` 114,083 on an `HTTP 402`; `topshot-wmc-fossil-drain` 0, since retired). **Watchlisting all five would surface only `sync-nba-projections`.** ⛔ **This is NOT a reason to drop the term** — it earned its place on measurement, and removing it re-admits the 4 graceful-degradation false positives. It is the honest edge of what the arm claims, and a partial-write failure needs a DIFFERENT detector (e.g. terminal-row absence against the `<x>-heartbeat` denominator), not a weaker threshold on this one. ⚠ **Thresholds are DERIVED: the count never exceeded 2 in those 20 days (0 on 11 of them), so `crit_at` defaults to 3** — one above the observed ceiling, because critical **fails the GHA job** and this repo has already paid for a permanently-red workflow (`edge-fn-drift`). ⚠ **It reads the ROLLUP and states its `refreshed_at` age on every reading** — a 24 h window of `pipeline_runs` is ~3 k rows, over the 1000-row cap, so aggregating that directly would silently truncate and make the arm UNDER-report; the cost is a ≤6 h lag, so **do not use this arm to confirm a recovery**. ⚠ **The filing's stated reason for NOT shipping it was refuted by measurement** — *"warn notifies and the sentinel runs hourly, so this buys hourly noise"* — the sentinel is **already WARN and already notifying hourly** (`Pipeline Silence` + `Trust Health`), so the arm adds a line to a notification already being sent. Fires on exactly one pipeline today: `match-topshot-players` — **independently re-verified live 2026-08-17 15:5xZ against `pipeline_runs_daily`: runs 2, ok 0, rows_written 0, `rpc_failed: upstream request timeout`, and it is the only watchlisted pipeline meeting all three conditions.** Tests: `__tests__/api-sentinel-pipeline-success-coverage.test.ts`. ✅ **AND IT IS NOW VERIFIED IN PRODUCTION, not just in the DB — 2026-08-17 16:50Z, operator-authorized `workflow_dispatch`:** the live sentinel report carries `Pipeline Success Coverage · warn · value 1 · "match-topshot-players 0/2 ok, 0 rows — rpc_failed: upstream request timeout (since 2026-08-16, rollup 279m old, 19 suppressed)"`. ⚠ **That tick also validated the read-the-rollup decision in a way nobody planned: three sibling checks (`Sales Ingest`, `FMV Confidence`, `Sniper Feed`) ALL went `INCONCLUSIVE (db saturated)` in the SAME run while this arm still produced a real answer.** The rollup read survives the saturation that kills direct queries — a second, independent reason never to "improve" this into a live aggregate over `pipeline_runs`. ⚠ **ITS WINDOW MUST STAY WIDER THAN THE SLOWEST WATCHLISTED CADENCE.** Measured 2026-08-17, the longest active `max_silent_minutes` is **1800 (1.3 days)**, so every current entry fits inside 24–48 h with margin; a slower pipeline FLAPS (in scope on its run day, `runs = 0` and absent for the rest of its period). ⚠ **That is an ERGONOMIC weakness, NOT a dishonest one, and my own first draft of this said otherwise** — the healthy detail is scoped to *"pipelines THAT RAN since `<day>`"*, so on the silent days it makes no claim about the absent pipeline. **I had reasoned about the shape instead of reading the string.** If a weekly/monthly pipeline is ever watchlisted, derive the window from `max_silent_minutes` (`max(48h, 2× cadence)`) rather than widening the constant for everyone. ⚠ **There is NO live candidate any more:** `topshot-wmc-fossil-drain` was the only one and it was **UNSCHEDULED on 2026-08-17** once its fossil population measured zero, so it can no longer produce runs at all. **Keep the rule as forward guidance, not as a description of anything currently watched.**
  ⚠ **THE ARM SURFACES `last_error` VERBATIM, AND ITS ONE CURRENT ALERT IS THE STRING THIS FILE MISREAD FOR A DAY — read the `~125 s` correction below before acting on it.** The detail an operator will see is `upstream request timeout`, which is a **Supabase gateway** timeout, **not** Postgres's `canceling statement due to statement timeout`; `match_topshot_players_run` actually runs to **281 s** server-side. So the fix is neither a Postgres budget nor the function's (inert) `proconfig` — **do not reach for either.** The lever remains the one already recorded: the **sports-proxy 403** starves `nba_players`, so this matcher can produce no aliases however fast it runs.

⭐ **2026-08-30 — A SECOND SUCCESS-COVERAGE ARM NOW EXISTS, DB-SIDE, AND THE TWO DISAGREE BY DESIGN. Read both before adding a third.** `public.check_pipelines_running_but_not_succeeding()` (migration `20260830165431`) is appended in the `get_pipeline_alerts()` wrapper alongside `check_edge_fn_http_failures()`. Same predicate as the sentinel arm — **zero successes AND zero rows written** — and the same negative control (`reconcile-saved-wallet-stats`). **The difference is the WINDOW, and it is the whole point:**

  - **Sentinel arm** — a FIXED **24–48 h** window over **`pipeline_runs_daily`**. It reads the rollup deliberately, because `pipeline_runs` exceeds **PostgREST's 1000-row cap** from OUTSIDE the database. Consequence: it lags up to 6 h (**measured 5 h stale on 08-30**), and **a pipeline that succeeded 30 h ago but has failed every run since reads HEALTHY**.
  - **DB-side arm** — each pipeline judged over **its own `max_silent_minutes`**, against **live `pipeline_runs`** from inside the DB, so neither the cap nor the rollup lag applies.

  Measured 2026-08-30 17:1xZ: **both** fire on `ingest`; **only the DB-side arm** fires on `match-topshot-players` (1 ok 30 h ago) and `wallet-username-resolver` (6 ok yesterday, 0 inside its 450-min budget). ⚠ **A pipeline both arms catch emits TWO alerts, and they share `pipeline_alert_suppression` — so one bounded suppression silences BOTH, a wider action than it looks.**

  🚨 **AND THE BLINDNESS IS WIDER THAN THIS FILE SAID: `public.detect_stalled_pipelines()` HAS IT TOO.** The paragraph below indicts "the cadence arm"; in fact **both** silence detectors read `max(started_at)` with **no `ok` filter** — the arm inside `get_pipeline_alerts_core()` *and* the standalone `detect_stalled_pipelines()` that health sweeps and handoffs call directly. **Neither can fire while a second, permanently-failing caller keeps writing rows.** Found via `topshot-active-listings-ingest`: its WAF-blocked GitHub-Actions arm (0/9, `egress_blocked`, 0 Atlas calls) writes a row every ~3 h, which would have held the **900-minute** alarm green even if the residential Task Scheduler arm — **the only one that actually feeds the board** — went dark for days.

  ⚠ **The lesson for the next author, recorded against the session that shipped the DB-side arm:** this file already said all of the above about the sentinel, under a ✅ CLOSED banner, and I built the second arm **without reading it** — I grepped `pg_proc`/`cron.job`/callers for the MECHANISM I had already chosen, which cannot find a sibling detector in another layer or a paragraph in a reference doc. **Grep for the QUESTION, not the objects you plan to touch.**

⚠ **[THE ORIGINAL FINDING, kept for its reasoning] THE PLATFORM HAS CADENCE COVERAGE AND ESSENTIALLY NO SUCCESS COVERAGE — a watchlisted pipeline can fail 100% for days with every arm green (measured 2026-08-16).** `apply-fmv-haircut` and `match-topshot-players` are BOTH on the active `pipeline_cadence_watchlist`, and both failed **every daily run for 3+ days** with nothing firing. That is not a watchlist bug — it is what a cadence arm *is*: it watches **silence**, both crons fired perfectly, and **a failing run still writes a `pipeline_runs` row**, which refreshes `last_run` and keeps the arm green. Same lesson the `Ownership Index Freshness` bullet records — *`rows_written > 0` is the entire difference* — but the scope is wider than one pipeline: **nothing on this platform watches whether a scheduled pipeline SUCCEEDS.** The cheap closer is one arm over `pipeline_runs_daily`: any watchlisted pipeline whose trailing-24 h **`ok_count` is 0 while `runs` > 0**. ⚠ **Do NOT spell it `fail_count > 0`** — that fires constantly on the saturation-class pipelines that are *working* (`refresh_wmc_fmv_changed` runs at a 32.6% failure rate and writes 409,110 rows). **Zero successes, not the presence of failures.** Filed with the design + the threshold judgement left to an operator: [inbox 2026-08-17T0320Z](../../docs/overnight/inbox/2026-08-17T0320Z-pipeline-restoration-sweep-what-is-fixed-what-is-blocked-and-the-monitoring-gap.md).

⚠ **THE INERT-`statement_timeout` POPULATION NOW HAS LIVE CASUALTIES, AND THEY ALL DIE AT ~125 s — treat that number as a signature (2026-08-16).** `apply-fmv-haircut` (125,164 / 125,188 / 125,169 ms on three consecutive days) and `match-topshot-players` (125,716 / 126,089 / 126,112 ms) both declare `statement_timeout=300s` in their RPC's `proconfig` and both were killed by the **global 120 s** plus IO-throttle overshoot. Same signature as `drain-conflated-subeditions`. **A run ending at ~125 s is that trap, not the route's `maxDuration`** (both routes declare 300 s and neither reached it).

⚠ **THE ~125 s ATTRIBUTION ABOVE IS WRONG — IT IS A GATEWAY TIMEOUT, NOT A POSTGRES STATEMENT KILL (measured 2026-08-17), and the two are trivially separable by the ERROR STRING nobody read.** `pipeline_runs.error` for both pipelines says **`upstream request timeout`** — a Supabase **gateway/proxy** error. Postgres's kill says `canceling statement due to statement timeout` (57014), which is what the pg_cron casualties genuinely show. Three independent confirmations: (1) `pg_stat_statements` records `match_topshot_players_run` at **mean 153,795 ms, max 281,567 ms** — Postgres plainly did **not** stop it at 120 s; (2) as established two bullets up, **no Postgres timeout binds a `supabaseAdmin` call at all**, so there is no 120 s ceiling on that path to hit; (3) ⚠ **the stability is itself the tell — 125,164 / 125,169 / 125,188 ms across three days is a FIXED timer to within 24 ms**, whereas a statement killed at a budget "plus IO-throttle overshoot" would scatter. Corroborating: `apply-fmv-haircut` **succeeded at 109,916 ms** on 08-17, i.e. just under the same fixed bound. ⚠ **The coincidence that made this so convincing is real and will recur: the Supabase gateway's request timeout and the Postgres global `statement_timeout` are BOTH ~2 minutes**, so the numbers agree and only the error text disagrees. **Read `pipeline_runs.error` before attributing any ~125 s death, and never treat the duration alone as a signature.** The consequence for the fix is material: raising or lowering a Postgres budget cannot help these two, and the ~281 s of real work means the statement keeps running server-side after the client has already given up — burning a pooled connection on the instance whose saturation is the root cause. The fix is never the clock: `apply-fmv-haircut` was restored by splitting one all-collections statement into one per collection (each leg gets its own 120 s); `match-topshot-players` is filed, not fixed, because its cost is an 827 MB `wallet_moments_cache` aggregation.

⚠ **MINUTE-LEVEL STAGGERING CANNOT FIX THE SATURATION CLASS — the schedule is oversubscribed in DURATION, not in start minutes (measured 2026-08-16, [inbox 2026-08-16T1520Z](../../docs/overnight/inbox/2026-08-16T1520Z-the-13-stagger-is-REFUTED-do-not-run-it.md)).** For every `rpc-backfill-historical-pack-ev` run over 24 h, the number of other cron jobs in flight tracked **its own runtime**, not its start minute: 73 s → 6 overlapping, 216 s → 11, 311 s → 17, **601 s → 26**, **611 s → 29**. A job with a p95 of 531 s spans ~9 minutes and overlaps whatever starts anywhere in that window. ⚠ **This CONVERGES with the trust-precompute split from the other direction** — *"rescheduling is dead as a fix; it only chooses which legs starve."* **Two instruments, one answer: the lever is the WORK (page size, fan-out, budget isolation), never the clock.**

⚠ **AND THE "`:13` COLLISION" ROOT CAUSE THIS FILE CITES IN TWO DATED ENTRIES IS STALE — do not re-derive or act on it.** Live, minute 13 holds **one** hourly job (jobid 71) plus jobid 109 twice a day; **jobid 235 already moved to minute 7**, so the only genuine collision is 2 h/day. ⚠ **A `:13` stagger block was promoted to "ready-to-run, reversible" in an overnight handoff and is HARMFUL as written**: its leg one moves a job that runs *alone* 22 h/day onto minute 40, which already holds jobid 67 (max 618 s) — buying a guaranteed hourly overlap of two ~10-minute jobs — and its leg two stacks onto jobid 4 `rpc-ccm-step2`, which had just recovered from a 44 h stale spell caused by this very class of timeout. **"Reversible" describes the revert path and says nothing about whether the change is CORRECT**; the two get conflated the moment a block is pasted rather than re-derived, and **the cheapest possible check on any reschedule is whether the target slot is occupied — one query.**

⚠ **`pgcron-startup-timeout` IS A SATURATION SYMPTOM, NOT A WORKER-SLOT CAP — and the obvious config fix does NOTHING (measured + REFUTED 2026-08-16).** The seductive reading is `cron.max_running_jobs = 32` against `max_worker_processes = 6`, a 5× oversubscription, and the first evidence fits it: failures arrive in **contiguous time bands**, not at high-start-count minutes (03:52Z had 6 starts / 0 failures; 03:39Z had 3 starts / 3 failures), and during one band exactly **six** multi-minute jobs overlapped. **It is wrong.** Two measurements kill it: (1) the concurrency histogram has **occupied states ABOVE the supposed cap** — concurrency **7, 8 and 9 all occur with ZERO timeouts**, and a cap that is exceeded is not a cap; (2) decisively, **`cron.use_background_workers = off`** (the pg_cron default, verified live), so this instance runs each job as an **ordinary libpq connection to `localhost`** against `max_connections = 90`, never as a background worker — **`max_worker_processes` is irrelevant to this alert**. "Job startup timeout" is a **connection handshake failing to fit under load**, i.e. a second symptom of the documented disk-IO saturation. ⚠ **So do NOT open it as its own investigation and do NOT change `cron.max_running_jobs` or `max_worker_processes`** (the latter is Supabase-managed and needs a restart). It is chronic, not new — daily rate over 10 days 0.50% → 5.01%. The concurrency correlation is real but is **LOAD, not a slot cap** (3.65 concurrent at timeouts vs 2.68 at successes). **The one concrete lever is the same one this section already names:** 44 runs across 17 jobs died at the ~600 s `cron_heavy` budget in 2 days, each holding a connection for ten minutes and rolling back — ~7.3 h of connection time producing nothing, which is precisely what makes connection startup slower for everything else. Falsifier: if lowering `cron.max_running_jobs` moves the rate, this is wrong. Filed: [inbox 2026-08-17T0410Z](../../docs/overnight/inbox/2026-08-17T0410Z-the-pgcron-startup-timeout-is-not-a-worker-slot-cap-it-is-the-saturation.md).

⚠ **`rpc-public-board-liveness-sweep` (jobid 288, `28 */6`) IS THE MONITOR THAT WATCHES THE PUBLIC BOARDS, AND IT IS BOTH FAILING AND FEEDING THE SATURATION IT DETECTS (measured 2026-08-17).** It is not a cheap probe: it runs full `SELECT count(*), count(t.*) FROM <board>` over the expensive public board views, and it dies at a **900 s** budget — **08-16 12:32Z timed out on `candy_scarcity_board`, 08-17 12:28Z on `panini_squeeze_board`**. ⚠ **The failing statement MOVES between runs**, the same "drew the short straw" signature this file records for the prerendered-board builds and the old monolith — so **do not go optimize whichever board the last message named**; it is the sweep's total cost against a saturated instance, not one bad view. ⚠ **AND A `succeeded` STATUS DOES NOT MEAN IT MEASURED ANYTHING: the 06:28Z run "succeeded" in 413.6 s having recorded `probed: 0, budget_exhausted: true`** — it burned nearly seven minutes of connection time and probed zero boards. **Read `public_board_liveness_probe()`'s `probed` and `sweep_age_min`, never the cron status.** Two consecutive cycles producing no usable data is what makes `rpc_thp_leg_board_liveness` publish **999** on both its arms — so **three of the six breached arms on 2026-08-17 trace to this one job**, and two of them wear a value this file long described as unreachable. ⚠ **The sweep is a genuine IO consumer on the 2 GB budget** (79.5 s / 413.6 s / 788.2 s / two 900 s kills across five runs), which puts it in the same category as the insights refresher already documented as *feeding the saturation it exists to survive* — **a liveness monitor whose own cost is a material share of the load it reports on cannot be read as an independent instrument.** The lever is the sweep's WORK (sample the boards, bound each count, or read the MVs' own freshness) — never its budget.

✅ **SHIPPED 2026-08-17 — the cadence cut below is APPLIED: jobid 219 is now `52 */6 * * *`** (jobid preserved, still owned by `cron_heavy` so the 600 s budget survived, `cron.job` still 93/93 so no duplicate was created, and the migration is REGISTERED in `schema_migrations` — `supabase/migrations/20260817185500_audit_20260817_impossible_parallel_selfheal_cadence_cut.sql`). All four safety grounds were **re-derived live rather than trusted**, and the cost figure reproduced sharply: 5.74-day window, 134 calls, mean **47,085 ms**, **161.9 GB read (~28.2 GB/day)** at a **6.4%** hit ratio, against **6 productive hours out of 168 runs** in 7 days. ⚠ **Accepted cost, stated rather than glossed:** an offender now waits up to ~6 h to heal instead of ~1 h (~3 editions/day), and the direction is conservative — while `serial > circulation_count` the `serialMultiplier` tail clamps to 1.0, so an unhealed edition is priced with a SMALLER premium, never an inflated one. **Revert:** `SET LOCAL ROLE cron_heavy; SELECT cron.schedule('rpc-selfheal-impossible-parallel-circ','52 * * * *','SELECT public.raise_impossible_parallel_circ();'); RESET ROLE;`. The original analysis follows. ⚠ **`raise_impossible_parallel_circ` (jobid 219, formerly `52 * * * *`) IS NOT WASTE — IT IS REAL HEALING AT 28× THE CADENCE ITS WORK ARRIVES AT, AND I PREDICTED "RETIRE IT" AND WAS REFUTED (examined 2026-08-17, closing an item this file recorded as unexamined twice).** It raises `editions.circulation_count` to `max(serial_number)` for any Top Shot parallel where a sale's serial exceeds the recorded circulation — **monotonic, raise-only, fully audited** into `impossible_parallel_circ_raises`. A circulation below an observed serial corrupts serial multipliers, the special-serial boards and the `topshot_impossible_parallel_serials` arm, so this is a correctness job. ⚠ **Its SHAPE is identical to the retired flowty drain** (hourly, 6.3% buffer hit, 20.9 M blocks ≈ **~30 GB/day**, mean 46 s, usually returning nothing), and this file's own *"an empty result is the most expensive case"* rule makes "it is proving emptiness" the obvious read. **It is doing real work: 147 raises since 2026-07-20, 20 in the trailing 7 days, last 2026-08-16 20:52Z.** ⚠ **A `sum(rows_written)=0` sweep or a "find inert crons" ranking would have called this waste and destroyed live data-integrity healing** — so it is a **FOURTH meaning for a zero-output run** beside the three already recorded: **correct, valuable, and over-cadenced** (zero output on **162 of 168** weekly runs, real output on 6). **The defect is the cadence, not the existence.** Recommended `52 * * * *` → `52 */6 * * *` (168 → 28 runs/week, ~6× IO cut), safe on three CHECKED grounds: offenders accumulate and the function is idempotent + monotonic, so a later run fixes the same rows; **nothing keys on its freshness** (measured **0** watchlist arms, **0** views reading the audit table, **0** other functions reading or calling it — ⚠ this is exactly the step whose omission produced the live `board_mv_refresh_stale_hours` breach); and its only downstream consumer, leg **324**, already refreshes 6-hourly, so hourly buys nothing the board can see. ⛔ **Do NOT make it incremental on `sales.ingested_at`** (no index — seq-scans the partitions, strictly worse) ⛔ **nor on `sold_at`** (market time; the history backfills land months-old rows, so a `sold_at` window silently skips backfill-introduced offenders — correctness traded for IO). ⛔ Do not raise its declared 120 s `statement_timeout`; proven inert. **Filed, deliberately NOT shipped** (a prod cron change at the end of an archived session, with nobody watching for a regression): [inbox 2026-08-17T1712Z](../../docs/overnight/inbox/2026-08-17T1712Z-the-impossible-parallel-selfheal-is-not-waste-it-is-28x-over-cadenced.md).

✅ **2026-09-03 — jobid 219 moved AGAIN, to `43 0,6,12,18 * * *`, because the 08-17 ground "its only consumer is already 6-hourly" missed that the consumer READ FIRST.** Leg 324 reads `topshot_impossible_parallel_serials` at `:48`; the healer ran at `:52`, so every inflow was published as a six-hour BREACH after it had been raised away. Now heal-then-read. Same hours, same function, jobid + `cron_heavy` owner preserved via `SET LOCAL ROLE cron_heavy; cron.schedule(...)`. Migration `20260903221540`; the arm's new meaning is in [trust-board-and-safety.md](trust-board-and-safety.md). Also new the same day: **jobid 436 `rpc-refresh-candy-scarcity-board` `26 * * * *`** (300 s), the hourly refresh behind the now-materialised `candy_scarcity_board` (migration `20260903221326`).

✅ **2026-09-03 — the wmc REINDEX is WEEKLY MAINTENANCE now, not a campaign: jobids 438–441 `rpc-weekly-wmc-reindex-1..4` (`3 2` / `23 2` / `43 2` / `3 3 * * 0`, `cron_heavy`, one bare `REINDEX INDEX CONCURRENTLY` each — a `SET` in front would make an implicit transaction block) + 442 `rpc-weekly-wmc-reindex-verify` (`23 3 * * 0`).** Sized off the 08-31 second wave (33–50 s per index in the 02Z–03Z band), so the standing 600 s budget holds with ~12× headroom and no ALTER ROLE window; regrowth measured +64 → +38 → +24 MB/day on `idx_wmc_cohort_cover` (decelerating). ⚠ A `failed` on 438–441 is not "work not done" (the reindex commits its phases outside the block) — read the Sunday `wmc-reindex-verify` row; `invalid_left` there means a `<index>_ccnew` to drop by hand. Migration `20260903223235`; register #56.

📏 **2026-09-03 (late PT) — jobid 443 `rpc-pipeline-gap-hourly-rollup` (`7 * * * *`, postgres) → `rollup_pipeline_gaps(3)` → `pipeline_gap_hourly`.** A CALIBRATION SERIES for the correlated-skip arm sketched in inbox `2026-09-03T0300Z`, not an alarm: per hour, the derived scheduled population (≥ 20 gaps in the trailing 73 h, p90/p10 ≤ 1.25), ticks vs expected, and skipped ticks (round(gap/median) − 1 above 1.5× median), with a `_all_` row every hour and per-pipeline rows only where something happened. Idempotent over the last 3 complete hours; its own terminal row is `pipeline-gap-hourly-rollup` (watchlist: silent 180 / no-success 360, info). Migration `20260904024810` + `20260904024921`. ⚠ Nothing reads the table yet — the arm waits for weeks of data and at least one real correlated dip.

✅ **FIRED 2026-09-23 12:00Z (1 run, succeeded; `dune_budget_state.paused = true`) and UNSCHEDULED 2026-10-03 ~8:45 AM PT** — a spent calendar one-shot left scheduled would re-fire 2027-09-23 and silently re-pause a Dune budget somebody had deliberately unpaused; revert = re-create it (`cron.schedule('rpc-dune-free-tier-sunset', '0 12 23 9 *', <the UPDATE below>)`). The original note follows. — ⏳ **2026-09-08 (PT) — jobid 475 `rpc-dune-free-tier-sunset` (`0 12 23 9 *`, postgres) — a CALENDAR-DATED kill switch for the whole Dune integration.** Dune converts pre-2026-07-21 free accounts to **view-only on 2026-09-10**; after that every Dune lane's `execute` is refused. The job runs `update public.dune_budget_state set paused = true … where id = 1 and paused = false` (idempotent, and it appends its own reason to `note`). ⭐ **Why `paused` and not a schedule removal:** `readDuneBudget` reports a paused budget as a **CONFIGURED** stop, so `logDuneBudgetStop` writes `ok: true` with `budget_stopped` — the hourly `sync-sales-seller-recovery-dune` Vercel cron (`47 * * * *`) then costs ~400 ms and pages nobody, instead of throwing `ok: false` forever. ⚠ **THE DATE IS 09-23, NOT 09-10, AND THE FIRST VERSION OF THIS JOB HAD IT WRONG IN BOTH DIRECTIONS.** (1) A 09-11 pause was **redundant**: the cycle's 1,000,000 datapoints were already spent, so the lane's own gate refuses in ~400 ms **without ever reaching Dune** — measured, five consecutive ticks. (2) It was **harmful**: Dune hands affected accounts a **14-day Plus trial** from 09-10, and a 09-11 pause would have silently killed that window. **The real risk opens 2026-09-24**, when `dune_budget_state`'s cycle rolls (`cycle_anchor_day = 24`) and the cap REFILLS — that is the first moment the lane would call a dead API hourly. ⚠ **Transferable: before adding a guard, check whether an EXISTING gate already covers the window you are guarding** — the August budget ledger was already doing this job, and the new one only mattered for a date three weeks later than the one it was set to. ⚠ It is an **annual** cron (fires every 23 Sep); re-firing is a no-op by the `paused = false` predicate. **Revert:** `select cron.unschedule('rpc-dune-free-tier-sunset'); update public.dune_budget_state set paused = false where id = 1;`. Context + the full spend record: [apis-and-cadence.md](apis-and-cadence.md) counterparty source floors, and the 2026-09-07/08 ledger entries.

✅ **2026-09-04 (PT) — `topshot-catalog-backfill` is UNSCHEDULED (36 → 35 crons), and the "Atlas decision" it was waiting on is DECIDED, not deferred.** Its upstream `public-api.nbatopshot.com` has answered 530/1033 since 2026-08-28: **last success 08-28, then 7 of 7 daily ticks failed.** ⚠ **It was retired for REDUNDANCY, not for being broken** — the difference matters, because "it is failing" is not on its own a reason to remove an arm. All three jobs it owned were checked against live data first: **circulation** → `topshot-circulation-onchain` (on-chain, 09-03); **tier + badges** → the Atlas edition walk already running on pg_cron (0 of 13,436 canonical Top Shot editions have a NULL tier; 13,312 carry an Atlas map row); **prose + media** → the same Atlas walk as of migration `20260905024630`, which splices an `editions` enrichment into `atlas_editions_drain` — Atlas serves the identical text at `editionTemplate.metadata.Description` (measured on a live 100-row page of set 90: **64 rows would be FILLED, 0 CHANGED**, so the field is byte-identical where we already hold it and the write is near-zero in steady state) and the CDN media at `assets[]`, filled **only where NULL** so an on-chain-resolved IPFS CID is never overwritten. It rides inside the page loop the walk already pays for — **no new HTTP call, no new cron, no new lambda** — and its own `BEGIN/EXCEPTION` keeps a bug in it from ever taking down the badge lane it shares. First live tick: `editions_enriched: 141`, 0 errors; `editions.description` NULLs 4,237 → 4,189 within a minute. ⚠ **One job nothing inherited, stated rather than buried:** creating editions rows Atlas knows and we do not (16 of 100 on that same page, all parallels such as `90:4046::1 "Explosion"`). That is not a regression — the walker has created nothing since 08-28 — and it is left open on purpose, because new-edition creation ripples into circulation, the sitemap and every entity surface. Guard: `__tests__/topshot-catalog-backfill-schedule-is-retired.test.ts` (pins the absence, the surviving route, the one-line restore, the named inheritors, and that the on-chain lane is still scheduled). **Restore:** re-add `{"path": "/api/cron/topshot-catalog-backfill", "schedule": "12 2 * * *"}` to `vercel.json`.

✅ **2026-09-03 (late PT) — Vercel cron `/api/cron/topshot-circulation-onchain` (`5 4 * * *`, 04:05Z) replaces the CIRCULATION half of the dead `topshot-catalog-backfill`.** Reads `TopShot.getNumMomentsInEdition` for every Top Shot BASE edition (250 pairs per Flow REST script, ~40 calls) and applies changes through `apply_topshot_onchain_circulation()`, which compares against the series-8 normaliser (`topshot_normalize_circulation()`, now shared with the write trigger) so only rows the chain moved are written. Base rows ONLY — parallels (`::`) stay with `backfill-topshot-subedition-circulation`. Any Flow REST / RPC failure is `ok=false`; watchlist silent 4320 / no-success 8640. ⚠ ~~`topshot-catalog-backfill` itself still runs daily and still 530s~~ — **SUPERSEDED 2026-09-04 (see the entry below): it is unscheduled, and its remaining job is answered.** Migrations `20260904031944` + `20260904032601`.

✅ **2026-09-04 — `pipeline_cadence_watchlist` has a SECOND, opt-in arm: `max_minutes_without_success` (NULL = not armed), read by `detect_pipelines_without_success()` and the sentinel check "Pipeline Success".** The incumbent `detect_stalled_pipelines()` still reads `max(started_at)` with no `ok` filter (a pipeline that runs and fails stays green there — by design, do NOT add `AND ok`: 21 of 83 arms would flap). Seeded from each pipeline's own ok-gap over retention (`GREATEST(3× max ok-gap, 2× max_silent)`); 86 of 87 armed, `ingest` deliberately NULL. Raise a threshold WITH A NOTE from `pipeline_runs_daily` when a weekly rhythm the 73 h retention cannot see trips it; never NULL it by taste. Migration `20260904012510`; inbox 2026-08-29T0130Z.

⚠ **READING THE SENTINEL DIGEST: "N active" is the `high` SUBSET, not the board (2026-08-16).** The failure_rate arm assigns `high` only at `fail_pct >= 50` and `medium` below it, so a digest reading "🚨 8 active" sat on top of a live board of **18** (6 high / 9 medium / 3 info) from `get_pipeline_alerts()`. **Query the function before concluding you have seen the whole board.** ⚠ And `rows_written` is a null instrument here **in both directions**: `reconcile-saved-wallet-stats` reports `ok=false` while WRITING rows (designed partial sweep, healthy), while `allday-unmapped-resolver-tail` reports `ok=false` while writing none (exhausted backlog, also expected). **Read the error STRING and the target's freshness — never the `ok` flag or the row count alone.** ⚠ **Before writing any `pipeline_alert_suppression` row, check what SURVIVES it**: two of those eight alerts had **no `pipeline_cadence_watchlist` row at all**, so suppressing alone would have left ZERO coverage — `reconcile-saved-wallet-stats` got a cadence row (150 min) added *first*, and only then the bounded suppression.

**Rescheduling a `cron_heavy` job (mechanism proven in production by the 8-way split, 2026-08-16).** `postgres` IS a member of `cron_heavy`; `cron_heavy` **CAN** execute `cron.schedule` but **CANNOT** execute `cron.alter_job` — so the working path is `SET LOCAL ROLE cron_heavy; SELECT cron.schedule('<existing job name>', …);`, which updates in place, **keeps the jobid**, and retains the role's `statement_timeout=600s` because the owner is set to the *current* role. The `SET LOCAL ROLE` is load-bearing: without it the job is re-owned and silently loses the 600 s budget.

`/api/admin/prune-pipeline-runs` (daily) keeps `pipeline_runs` ~9.5K rows. **⚠ `pipeline_runs` retains only ~73h** (`prune_pipeline_runs(3)`, pg_cron jobid 57) — far shorter than the time it typically takes to NOTICE a defect here (measured 08-01: only 1 of 5 findings in the 07-31→08-01 wave was still inside the window; AllDay serial supply took ~18d to spot). **So "no matching record in `pipeline_runs`" is usually a RETENTION ARTIFACT, not a finding** — both Cowork and Claude Code drew that false inference on the same 07-28 wallet investigation. Check **`public.pipeline_runs_daily`** first: an indefinite daily rollup (one row per pipeline per UTC day — runs/ok/fail, rows, duration p95, last_error, plus `extra_key_counts` for payload-shape drift), written by `rollup_pipeline_runs(4)` / pg_cron jobid 233. History starts **2026-07-29** and cannot be backfilled earlier; the 07-29 row is permanently partial. ⚠ **NEVER read `pipeline_runs_daily` for RECENCY** — it is refreshed **six-hourly**, so it fabricates silences up to 6 h long; read `refreshed_at` beside `last_run_at`, or query `pipeline_runs` directly. *(Moved verbatim out of CLAUDE.md 2026-08-21 when that bullet was compressed to make room for the `net._http_response` pointer; nothing was deleted.)*

⚠ **BUT `pipeline_runs_daily` IS A SIX-HOURLY ROLLUP, AND READING `last_run_at` FROM IT FABRICATES SILENCES UP TO 6 h LONG — this directly qualifies the "check the rollup first" sentence above, which is correct for VOLUME and TREND and actively wrong for RECENCY (2026-08-16).** The schedule is **`11 */6 * * *`**, not the hourly `:11` this bullet used to imply, so between refreshes the table is *supposed* to lag — by design, not by failure — and the current day's `runs` is always a partial count as-of-refresh. Measured side by side on `offers-sweep`: the rollup said **last run 12:02Z (253.7 min of apparent silence) / 36 runs**, while live `pipeline_runs` said **16:02Z — 7 minutes ago / 46 runs**, with the rollup's own `refreshed_at` **244.8 min stale**. That nearly became a filed 4-hour stall on a pipeline that was healthy (20-min cadence held all night). **Never read `last_run_at` from the rollup without `refreshed_at` beside it; for "is it running right now", query `pipeline_runs` directly.** The two questions must not share an instrument — same family as the current-day-row trap already recorded for `fmv-recalc` throughput. Notable recurring jobs:

- Sales-indexer chained → AllDay-unmapped-resolver (every 20min, NOT its own cron entry).
- HybridCustody events — every 20min.
- Seed-wallet-refresh — cron-job.org fires every 6h (4 cohorts), but the route's 12h in-route gate (2026-07-18) no-ops half the waves; the GHA backstop passes `&force=1` to bypass it.
- Sync-nba-odds — every 60min during 22:00 UTC → 06:00 UTC.
- ownership-sync-dune (Vercel) — Dune TopShot ownership index; **weekly** re-execution to stay inside the free Dune credit tier.

---


---

## ⭐ CRON WASTE TRIAGE — use the committed query, do NOT re-derive one (2026-08-31)

👉 **[`supabase/analysis/cron-waste-triage.sql`](../../supabase/analysis/cron-waste-triage.sql)** — paste it into
Supabase MCP `execute_sql`. Read-only, mutates nothing.

⚠ **Do not write your own "which cron jobs waste the most time" query.** The obvious one — rank by
`sum(duration) WHERE status = 'failed'` over a fixed 7-day window — is the one known-issues #42 used, and it
went **0-for-4**: on 2026-08-29 it ranked jobid 211 **first by a factor of four** (10,214 s of "reclaimable
waste") for a job fixed the day before that had succeeded in ~2 s on every tick since, and it advertised
~15,345 s of savings across four healthy jobs. ⭐ **The mechanism is general and worth carrying out of pg_cron:
a pooled rate straddling a fix measures the fix's ABSENCE and reads as its FAILURE — so the more actively a
fleet is being repaired, the more confidently a pooled ranking points at the jobs that were repaired.**

⭐ **The fix is NOT a shorter window** (that cannot see a daily job at all — it trades one blind spot for
another). It is reporting the pooled and recent windows **side by side** and classifying the split into
**five** verdicts: `LIVE` (reclaimable now — rank on `wasted_recent_s`, never `wasted_pooled_s`), `RECOVERED`
(pooled waste is historical), **`UNPROVEN`** (too few recent runs to tell recovery from luck — derived from
`p_null` = P(zero recent failures | the rate was unchanged), so a daily job that shows two clean runs is not
called fixed), **`SILENT`** (⛔ zero recent RUNS — not recovered, not anything; a job that stopped running
looks identical to a job that was fixed and wants the opposite response), and `UNSCHEDULED`.

⚠ **RUN BOTH ARMS.** Arm 1 (per-job waste) is **structurally blind to `job startup timeout`**, twice over:
its cost is **missing work, not burned time** (the worker never launched, so the body never ran and
NOTHING reaches `pipeline_runs` — both silence detectors are blind to it), and it is a **fleet property,
not a job property**. Measured 2026-08-31: **260 startup timeouts in 72 h across 50 distinct jobs
(86.7/day)** but only ~6,744 s total, so per job it is ~45 s/day and sorts near the bottom of arm 1 every
time. **Arm 2 groups by UTC HOUR instead**, which is where the signal lives: run counts are FLAT
(507–585/hour) while startup timeouts swing **0 → 65**, so it is concurrency at particular hours, not load
volume — hours **9 / 13 / 18 / 14 / 8** carried **65 / 55 / 54 / 45 / 26** (12.2% of all runs at hour 9),
and hours 0–7 and 20–23 carried ~0. Cause and the ⛔ do-not-restagger-blind rules are in the section below.

**First run, 2026-08-31 05:4xZ** (14 d pooled / 48 h recent): it put **jobid 211 in RECOVERED** with 21,019 s
of pooled waste correctly marked historical, found **jobid 256 `rpc-thin-sale-ask-disclosure-refresh`
UNSCHEDULED** (so #42's "600 s burned daily" no longer applies), and put **jobids 4 and 325 in UNPROVEN**
(`p_null` 0.184 and 0.473) rather than in #42's "all four healthy" — which is the instrument declining to
claim what it cannot support in **both** directions. ⚠ Header caveats in the file cover the traps that are
specific to this data (`status <> 'succeeded'` vs `= 'failed'`, self-cancel artifacts, queue wait in
`start_time`, and that a pg_cron `status` is a dispatch outcome, not the work's).

## ⭐ FLEET HEALTH — a whole-`pipeline_runs` sweep, 24 h to 2026-08-27 02:00Z (a dated sample; re-derive)

**161 distinct pipelines, 15,636 runs, 1,078 of them `ok = false` (6.9%).** The point of this block is not the numbers, which move; it is that
**four of the five worst-looking pipelines are lying about their own health in four DIFFERENT ways**, and the
`ok` column separates none of them.

| pipeline | 24 h | what the failures actually are |
|---|---|---|
| `topshot-pack-pool-backfill` | **1 ok / 273 failed** | 258 × the SYNTHESIZED `0/3 dists converted; 3 returned no editions` (a correct report of an empty queue, deliberately made falsifiable) + **15 × `canceling statement due to statement timeout`** — a real fault hiding inside a 94% signature. Registered as known-issues **#38**. |
| `reconcile-saved-wallet-stats` | 1 ok / 20 failed | Every one is `soft_deadline_reached_partial_sweep_committed` — **work was done and committed**. `ok = false` here means "did not finish the sweep", not "failed". |
| `sync-nba-projections` | **0 ok / 8 failed** | `all_upstreams_failed` on every tick — honest, and matches known-issues **#8**'s measured-dead ESPN finding. The pipeline is fine; the upstream is gone. |
| `topshot-active-listings-ingest` | 5 ok / 4 failed | All four are `egress_blocked` — **zero DB timeouts**, where 29 of 40 were DB timeouts a week ago. The fault MOVED (#30 → #20). |
| `allday-pack-opens-backfill` | 4 ok / 2 failed | Only **6 rows against 144 dispatches** — the interesting number is the one that is ABSENT, not the two failures (`events … status 503`). #29. |

⭐ **The reusable rule: rank by `ok = false` and you get a queue sorted by nothing.** Two of these five are
healthy, one is honestly reporting a dead upstream, one has silently changed fault class, and one is hiding a
second fault inside a first. **Read `error` (and `extra`) before you read the count** — and note that a
pipeline whose steady state is 99.6% red is a permanently-red instrument, which this repo has already learned
trains readers to skim (`series_detail_rollup`, known-issues #25).

ⓘ **Cron fleet at the same instant:** **99 jobs, all `active`**; **18** declare a `statement_timeout` in their
command and **15 of those declare `600s`** — so known-issues #27's "these three are too generous" is a
statement about a house default, not about three outliers.

## `fmv-recalc` — RE-CHARACTERIZED 2026-08-17: wasteful, not broken

⚠ **The long-standing "~66% background kill rate, un-diagnosed" line understated the rate and badly overstated the harm.** Re-measured 2026-08-17 over 24 h, using **`fmv-recalc-heartbeat` as the denominator** (the true invocation counter — `fmv-recalc` only logs on terminal completion, so filtering to that name is a SAMPLE, not a census):

| quantity | value |
|---|---|
| heartbeats (true invocations) | **172** |
| runs that wrote a terminal row | **47** (27.3%) |
| of those, `ok` | **34** |
| **killed at the 300 s `maxDuration` wall** | **125 / 172 = 72.7%** |
| rows written | **17,535** |
| **distinct editions repriced** | **13,835** |

⭐ **RE-MEASURED 2026-08-26 (24 h to 2026-08-27 02:00Z) with the SAME correlation instrument — the shape holds
and the throughput is up:** heartbeats **160**, terminal rows **58** (36.3%), of those `ok` **47**, rows
written **24,959**, **distinct editions repriced 14,665** (was 13,835). Implied kill rate **102 / 160 =
63.8%**, against 72.7% on 08-17. ⛔ **Do NOT report that as an improvement** — two instants, nine days apart,
on an instance whose saturation varies hour to hour; this file's own rule is that a directional claim needs a
distribution. **What IS supportable: the characterisation "wasteful, not broken" is unchanged, and the daily
repriced-edition count still exceeds the traded population, so the waste is still not costing accuracy.**

⚠ **The "treadmill" reading is REFUTED, and it is a trap worth naming because the evidence for it looks conclusive.** The hypothesis — *no `cursor_after` is ever persisted, so every run restarts at offset 0 and reprocesses the same 500 editions* — is supported by the route's own header warning about exactly that, by every run's `extra` carrying `has_more: true` with **no cursor keys at all**, and by every success writing a uniform 496–499 rows. **The outcome measure kills it: 13,835 DISTINCT editions in 24 h, not ~500.** The selection is staleness-ordered and therefore self-advancing; it does not need a cursor. ⛔ **Do not "fix" the cursor — it is not the defect.**

**The real shape is a COST problem:** ~125 invocations/day × 300 s ≈ **10.4 h/day of Lambda compute that writes nothing**, plus its DB load on the instance whose IO saturation is the documented common cause behind the insights board-warm failures, the entity-page pool timeouts and the pgcron startup timeouts. The surviving ~27% is sufficient to cover the catalogue.

### Catalogue-wide FMV freshness (2026-08-17) — and why the stale share is mostly not an accuracy problem

`≤2 days` **14,659** · `2–30 d` 5,641 · `30–90 d` **6,711** · `>90 d` **0** · never priced 188, of **27,199** editions.

⚠ **Of the 6,899 in the 30-day-plus tail, 6,398 are Top Shot editions of which only THREE have any sale at all** — structurally unpriceable by any algorithm, correctly excluded rather than missed. **Do not report the ~25% stale share as a pricing defect.** The genuinely actionable remainder was 501 UFC Strike editions, which turned out to be the collection-blind phantom-guard bug in `drain_fmv_cold_tail` (fixed 2026-08-17).

⚠ **`>90 d = 0` is a live tripwire, not an empty instrument** — it is currently a true zero. If the cold tail ever stops being drained, that bucket becomes non-zero. Re-derive it rather than quoting these counts.

---

## ⚠ `net._http_response` — the instrument for any pg_cron `net.http_get` pipeline, and it needs NO deploy

**Promoted here 2026-08-21 because it had been used in the ledger EIGHTEEN times and appeared in no
reference doc — and on that same day a session (mine) wrote *"the instrument that would settle it does not
exist here"* about a pipeline this table describes completely, after having already queried the table
during the investigation.** That is the exact failure CLAUDE.md predicts for a fact left only in a session
log. It is the reason this section exists.

Every `net.http_get` that pg_cron issues writes a row here, server-side, with **no application code and no
edge-function deploy** — so it is available even when a function is behind a deploy blocker. It carries
`status_code`, `timed_out`, `error_msg`, `content` and `created`. Retention is short (**~6 h measured
2026-08-21**), so sample it while the window is open.

🚨 **pg_net SENDS ONLY AFTER THE ENQUEUING TRANSACTION COMMITS (measured 2026-09-06).** A `net.http_post`
issued and then polled for inside ONE transaction — a migration's `DO` block, a single "post-then-await"
SQL function called over PostgREST — is never answered: the queue row is invisible to the worker until
commit, and rolls back with the transaction (the probe's row was gone from `net.http_request_queue`
afterwards). The same call answered in 4 s when the post and the poll were separate `execute_sql` calls.
So no synchronous wrapper exists: split every live read into `*_begin` (returns the request id, caller
commits) and `*_collect` (a fresh transaction polls `net._http_response`) — `lib/chains/flow/atlas.ts` —
and never put a pg_net positive control inside the migration that creates the function.

**What it settles that `pipeline_runs` cannot.** A pg_cron pipeline that leaves no terminal row is
ambiguous three ways; this table splits them:

| observation | meaning |
|---|---|
| no `cron.job_run_details` row | never dispatched |
| dispatched, no `net._http_response` row | still in flight, or the row aged out |
| `timed_out = true`, `status_code` NULL | the caller gave up — the function may still be running |
| `status_code` 2xx with a body | the tick answered; read `content` for its own accounting |

⚠ **`cron.job_run_details.status = 'succeeded'` means the `net.http_get` was QUEUED, nothing more.** It is
a dispatch record, not an outcome, and `return_message` is `"1 row"` on every success.

### ⚠ pg_net stores the WHOLE body, and an await that returns it sends the whole body to Vercel (2026-12-10)

`net._http_response` was 4.8 GB on disk for six hours of responses (about 20,000 live rows; the rest is
toast churn). Two Atlas lanes were 3.5 GB of the 4.2 GB of stored bodies: `SearchNftsByOwner` (465 kB a page)
and `SearchMarketplaceTransactions`. Before sizing a pg_net lane by its request count, size it by bytes:

```sql
select l.host, l.path, count(*) n, pg_size_pretty(sum(octet_length(r.content))::bigint) body
from net._http_response r join pg_net_request_log l on l.request_id = r.id
group by 1, 2 order by sum(octet_length(r.content)) desc;   -- pg_net_request_log: request_id, method, host, path, dispatched_at
```

A reader on Vercel that needs a few fields should await through a function that cuts the body down in the
database (`atlas_await_owner_page`, `20261211052601`: 490 kB a page to 6 kB, verified identical on 160 stored
pages), not through the shared `atlas_await_response`, which returns everything. pg_net still writes the full
response either way; lowering that is `pg_net.ttl`, a config change for an attended session.

### ⚠ Two attribution traps, both measured 2026-08-21

1. **The table is shared by every http cron job, so a naive filter mixes pipelines.** Filtering
   `content LIKE '%backfill%'` matched 162 rows belonging to other functions; a minute-of-hour filter
   matches every job scheduled on that minute. **Discriminate on a field only the target emits**
   (a distinctive key in its JSON body), or on a timeout value only one job uses.
2. **There is no join key from `cron.job_run_details` to `net._http_response`.** `return_message` does not
   carry the request id. Correlate by time and by a discriminator as above, and say which you used.

⚠ **Query `cron.job` with the gate key MASKED.** Reading `cron.job.command` to find a caller prints a live
`?key=` into the transcript — this has now happened twice. Use
`regexp_replace(command, 'key=[^&'']+', 'key=***')`.

### 🚨 Gate-key rotation — the order is load-bearing, and the filing that says it is CLOSED is wrong

⭐ **SUPERSEDED 2026-10-13/14 for every pg_cron lane — read this first.** All 20 HTTP-dispatching pg_cron jobs now
send `public.cron_gate_key('<fn>')` in the **`x-rpc-gate-key` header** (0 send `?key=`), and the 15 functions they
call check the SAME Vault secret through `supabase/functions/_shared/cron-gate.ts`. There is no env secret to
set first, so the order below no longer applies to them: a rotation is one in-database
`vault.update_secret(...)` (migrations `20261013143723`, `20261013144028`, `20261014135331`; recipe in the
`rpc-edge-fn-deploy` skill §0). The sequence below still binds any function that reads an env `*_GATE_KEY`.

**Rotating a cron's `?key=` before the edge function's secret exists fails that pipeline's ticks
CLOSED.** Six of the remaining gate-keyed crons point at secrets that are **not set yet**, so the only
safe sequence is, in order:

1. **set the secret** on the function (`GATE_KEY` / `*_GATE_KEY`),
2. **deploy the function from repo source** so it reads the new secret (the `_OLD` dual-accept pattern
   in the `rpc-edge-fn-deploy` skill makes this zero-downtime),
3. **only then rotate the `cron.job` command.**

⚠ **`inbox/2026-08-16T1455Z-gate-key-rotation-item-is-CLOSED-all-14-verified.md` says the item is closed
and all 14 are verified. IT IS NOT CLOSED.** That sweep verified *shapes* — every job has a `?key=`, none
is a placeholder, all match `^rpc_pls_` — which is a real and useful check but is **not** a check that the
function on the other end accepts the key it is being sent. A session that reads that filing and proceeds
to rotate will take those pipelines dark, and a gate-key rejection **writes no `pipeline_runs` row**, so
the outage looks exactly like "never scheduled" (the 86-hour 08-11 outage's own signature). Rotation
progress as last reported: **4 of 14** (jobid 26 `rpc-allday-resolve-rip-dist-api` most recently) —
⚠ taken from an operator close report and NOT re-verified, because confirming a rotation means reading a
key, which this file forbids; use the md5-fingerprint method in `tooling-gotchas.md` if you must compare.

**Related, and now clean: every `net.http_*` cron caller passes an explicit `timeout_milliseconds`.**
Jobs **83** / **84** (`rpc-pinnacle-mints-forward` / `-backfill`) were given `timeout_milliseconds := 240000`
on 2026-08-22 (DB state, **in no commit** — see the ledger entry of that date, which is its only record),
taking the fleet from 12 of 14 to **14 of 14** (re-verified live 2026-08-22 14:30Z). ⚠ **That fixed an
INSTRUMENT, not a pipeline** — a 20 s job under a 5 s caller timeout has its reply abandoned *by
arithmetic*, so `net._http_response` logged `timed_out` on one of the healthiest pipelines in the fleet.
Do not credit it with a throughput win, and do not read the residual `timed_out` share as a before/after
measurement without bucketing by the requested timeout.

## 🚨 `job startup timeout` — the cause is a CONFIG MISMATCH, and the ledger named it a "global condition" twice before this (measured 2026-08-22)

```
max_worker_processes   = 6
cron.max_running_jobs  = 32
```

pg_cron runs **each job as a background worker**, drawn from `max_worker_processes` — a pool of **6**,
shared with parallel-query workers and the logical-replication launcher. `cron.max_running_jobs = 32`
tells pg_cron it may run 32 at once. **When more jobs overlap than there are worker slots, pg_cron
cannot launch one and records `job startup timeout` — the function body never runs, so NOTHING reaches
`pipeline_runs` and both `detect_stalled_pipelines()` and the cron-silent checks are structurally blind
to it.**

Measured over 24 h on 2026-08-22: **169 startup timeouts across 28 distinct jobs** (a 30-minute alert
slice showed only 18/12), **peak concurrency 17**, **252 minutes/day above 5 concurrent**.

⚠ **Precision caveat on that concurrency figure** — it expands each run over its start→end minutes and
so also counts runs that themselves died of startup timeout. It overstates. The direction is not in
doubt (17 against a pool of 6); do not quote 17 as exact.

⛔ **The lever is NOT raising `max_worker_processes`** — it is compute-tier-linked, needs a restart, and
CLAUDE.md forbids buying the way out. **The lever is reducing overlap.**

### 🔁 Re-derived 2026-09-02 — the rate is FLAT PER JOB, which is what a shared-pool model predicts

7-day window, `cron.job_run_details`: **384 `job startup timeout` = 76.6% of all failures**, inside
R29's filed 67–80% band and unchanged. What is new is the SHAPE. Expressed as a share of *each job's
own* runs:

| job | schedule | owner | startup timeouts (7 d) | % of ITS runs |
|---|---|---|---:|---:|
| `rpc-pinnacle-mints-backfill` | `*/2 * * * *` | postgres | 71 | **1.4 %** |
| `rpc-topshot-pack-sales-backfill` | `1-58/3` | postgres | 36 | **1.1 %** |
| `rpc-allday-pack-sales-backfill` | `*/3` | postgres | 36 | **1.1 %** |
| `rpc-allday-dist-opened-backfill` | `2-58/4` | postgres | 35 | **1.4 %** |
| `rpc-backfill-wmc-fmv-confidence` | `2-59/5` | postgres | 28 | **1.4 %** |
| `rpc-backfill-pack-pool` | 12×/h | postgres | 18 | **1.7 %** |
| `rpc-roll-pack-ask-hourly-low` | `7,22,37,52` | cron_heavy | 13 | **1.9 %** |
| `rpc-refresh-wmc-fmv-changed` | `7-57/10` | cron_heavy | 12 | **1.2 %** |

⭐ **Every job sits at ~1.1–1.9% regardless of schedule, owner, or what it does.** The absolute counts
rank by RUN COUNT, not by any property of the job — `rpc-pinnacle-mints-backfill` leads because it
fires every 2 minutes, not because it is special.

👉 **Two consequences.** (1) This is corroboration of the worker-pool mechanism above from an
independent angle: a shared pool of 6 gives every arriving job the same chance of finding it full, and
a flat per-job failure rate is exactly that. (2) **There is therefore no single job to fix** — the
absolute leaders are the frequent ones, so cutting overlap helps everything proportionally and picking
off "the worst job" would move ~1.4% of one job's ticks. ⚠ **Do not read the ranking as a culprit
list**; rank by `count / that job's own runs`, and every row comes out the same.

⚠ **And the invisible-loss figure follows from the rate, not from a count:** ~55 ticks a day launch
and never run, spread across the fleet, writing nothing to `pipeline_runs` — so a per-pipeline arm can
only ever see it as a missing row, never as a failure.

### ✅ RESOLVED — the class stopped dead at **2026-08-30 18:26:00Z** and the table above is a POOLED reading straddling that (measured 2026-09-02 ~12:5xZ)

🚨 **Read this before acting on anything in the two blocks above.** The subsection immediately
preceding was re-derived earlier the same day over a **7-day window**, concluded *"384 startup
timeouts = 76.6% of all failures … unchanged"*, and is wrong about the present for the reason this
file itself documents: **a rate pooled across a change point measures the change's ABSENCE.** All 384
are on one side of it. The last `job startup timeout` on this database is **2026-08-30 18:26:00Z**.

Matched windows of **66.6 hours** either side of that instant, same instrument, same query:

| window | runs | `job startup timeout` | distinct jobs hit | all failures |
|---|---:|---:|---:|---:|
| before | 11,969 | **270** | **52** | — |
| after | 11,153 | **0** | **0** | **5** |

**270 → 0 across 52 jobs, at 93% of the run volume.** The prior per-job rate was ~1.1–1.9%, so ~110–210
were expected in the "after" window. Zero arrived.

⭐ **THE MECHANISM IS THE ONE THIS FILE PREDICTED, and it was reached the way the file said to reach
it — "the lever is reducing overlap" — except overlap fell because the WORK got cheaper, not because
anything was re-staggered.** Same 66.6 h windows, successful runs only (so timeout durations cannot
flatter it):

| window | ok runs | total ok run-seconds | mean | p95 | max |
|---|---:|---:|---:|---:|---:|
| before | 11,622 | **201,812 s** | 17.36 s | 105.4 s | 768 s |
| after | 11,144 | **25,682 s** | **2.30 s** | **9.4 s** | 551 s |

**7.9× less database time on successful ticks alone**, at 96% of the run count — and mean concurrency
(total run-seconds ÷ wall-seconds) fell **1.02 → 0.11**, which is why a 6-worker pool stopped being
contended. Per job, over the same windows:

| job | runs before → after | mean seconds before → after |
|---|---|---|
| `rpc-refresh-wmc-fmv-changed` (303) | 400 → 398 | **210 s → 15 s** |
| `rpc-atlas-pack-ev` (217) | 66 → 67 | **195 s → 2 s** |
| `rpc-backfill-historical-pack-ev` (71) | 66 → 67 | **178 s → 1 s** |

This is the fleet-scale confirmation of the 2026-08-30/31 top-consumer drain, which had been verified
per-query but never against the fleet.

⭐ **THE OUTCOME CONTROL — the work did not shrink, it completed more often.** `refresh_atlas_pack_ev`
(jobid 217) writes its row only if it reaches the end, so its OUTPUT settles "faster because cheaper"
against "faster because there is less to do". Read from **`pipeline_runs_daily`**, which is indefinite:

| day | completed runs (of 24 ticks) | `rows_written` | per completed run |
|---|---:|---:|---:|
| 08-21 → 08-30 | **17 – 23** | 969 – 1,140 | **57.0** |
| 08-31, 09-01 | **24, 24** | 1,368 | **57.0** |

**Identical output per completed run on both sides — 57.0 rows — so the job is doing the same work.**
What changed is that it now finishes every tick instead of ~83% of them.

⚠ **One latent hole found while checking this, and MEASURED NOT TO BE FIRING.**
`refresh_atlas_pack_ev` wraps its whole body in `EXCEPTION WHEN OTHERS THEN RETURN
jsonb_build_object('ok', false, …)` and does **not** log in the handler — so a *catchable* error would
return normally, pg_cron would record **`succeeded`**, and `pipeline_runs` would get no row: invisible
in both instruments at once. **It has never fired.** The identity
`cron ticks − cron failures − completed runs = 0` holds on **every one of the last 12 full days**
(e.g. 08-21: 24 − 7 − 17; 09-01: 24 − 0 − 24), so every non-completing tick was a pg_cron-recorded
timeout, never a swallow. Filed as latent, deliberately not "fixed" on a hot path where the path is
measured dead. ⭐ The identity itself is the reusable part: it separates *killed* from *swallowed*
for any SQL cron job that logs its own completion, and it needs `pipeline_runs_daily` rather than
`pipeline_runs` to reach back more than ~73 h.

🚨 **AND A TRAP I WALKED INTO WRITING THIS, recorded because it produced a confident wrong number.**
My first version of this control read `pipeline_runs` directly and reported **3 completed runs before
vs 66 after**, a 22× claim. That is a **RETENTION ARTIFACT**: `pipeline_runs` keeps ~73 h, and the
"before" window sits 66.6–133 h back, i.e. mostly outside it. The rows were pruned, not missing. This
file already says a missing `pipeline_runs` record is usually retention — **and the 66.6 h matched
window that is correct for `cron.job_run_details` (55-day retention) is exactly the wrong window for
`pipeline_runs`.** Two instruments, two retentions; a window chosen for one silently lies in the
other. `pipeline_runs_daily` is the instrument for anything older than ~2 days, at the cost of a ≤6 h
lag.

⚠ **Controls run before believing it, because "everything got 8× faster" is exactly the shape of a
broken instrument.** (1) The instrument still records: 11,149 runs with `end_time`, and it captured a
statement timeout (jobid 87) and a permission denial (jobid 434) on 09-02. (2) The job mix is
unchanged — **118 distinct jobs before, 117 after** — so this is not jobs being retired. (3) Postgres
has **not restarted in 81 days** and `max_worker_processes` is still **6**, `cron.max_running_jobs`
still **32**, so no config changed under it. (4) ⚠ The rival explanation — that the Top Shot 530
outage simply removed work — is REFUTED as the cause: Top Shot sales ingest continued across the
boundary (**4,428 → 3,015 rows**, 1,929 → 1,673 distinct editions, a −32% market/weekend dip), which
cannot produce a 7.9× fleet-wide cut or a 97× and 178× per-job one.

⭐⭐ **INDEPENDENT CORROBORATION from a different instrument and a different set of pipelines.** The
`wallet-backfill*` family are **HTTP routes, not pg_cron jobs**, and they log to `pipeline_runs`
rather than `cron.job_run_details` — so nothing about the measurement above can propagate into them.
Their failures collapsed on the same boundary, and their errors name the same cause (`Timed out
acquiring connection from the pool`, `canceling statement due to lock timeout`, `rpc upsert_wmc_batch
timed out` — all DB contention), read from `pipeline_runs_daily`:

| pipeline | 08-23 | 08-30 | 08-31 | 09-01 |
|---|---|---|---|---|
| `wallet-backfill-pinnacle` | **225 / 1,125** | 22 / 842 | **0 / 375** | **0 / 571** |
| `wallet-backfill-allday` | **334 / 1,151** | 40 / 876 | 4 / 375 | 6 / 571 |
| `wallet-backfill` | 43 / 299 | 18 / 616 | 8 / 375 | 10 / 571 |
| `wallet-backfill-ufc` | 25 / 494 | 6 / 709 | **0 / 375** | **0 / 571** |

⚠ **Those failures were LOSING ROWS, not just failing** — their `last_error` carries
`wmc_upsert_chunk_failures=N rows_lost=200` / `rows_lost=800` on most of the pre-boundary days, and
none after. So the drain bought data completeness in `wallet_moments_cache`, not only time.

🚨 **AND THE GENERAL RULE, because one session walked into this THREE TIMES in an afternoon:**
**every multi-day window over this database right now straddles 2026-08-30 18:26Z.** A 14-day pooled
`sum(duration) WHERE failed` ranking pointed confidently at jobids 217/71/303, all of whose waste is
pre-boundary. A 5-day aggregate made `reconcile-saved-wallet-stats` look 44% failing when its recent
rate is ~4% (7/11 on 08-30 → 1/24 on 09-01). A `pg_stat_statements` top-consumer list put
`refresh_wmc_fmv_changed` at 666,112 s and mean 240 s, from a window that is ~85% old regime.
👉 **Until roughly 2026-09-13, split every window on that instant or use a `recent` arm** — which is
exactly what `supabase/analysis/cron-waste-triage.sql` exists to do, and it classified all three of
those correctly while the hand-rolled queries did not. **The committed instrument was right and was
overridden; that is the failure to avoid, not the arithmetic.**

⛔ **Consequences for other filed items, which are now measuring history:** #42's per-job waste figures
for jobids 217 and 73, any pooled `pg_stat_statements` ranking (its stats were last reset 2026-08-12,
so ~85% of that window is the old regime), and the "~55 ticks a day launch and never run" figure
directly above — that rate is now **0/day**. The startup-timeout **detector** should be kept: the
class is resolved, not impossible, and it returns the moment total IO climbs back.

### 🚨 …but the 01:00–19:00Z BAND is NOT a scheduling problem, and conflating the two is the trap

⚠ **Measured the same day: the pg_cron RUN COUNT is FLAT across all 24 hours — 480–552 per hour — while
busy-seconds swing 10×** (3,683 at hour 23 → 39,098 at hour 12). **Same number of jobs, up to ten times
the wall time.** That is what the documented disk-IO **burst-credit** model predicts as credits deplete
through the day and regenerate overnight.

**So staggering buys exactly two things, and the band is not one of them:** it lets an *individual* job
finish (move it into 20:00–00:00Z), and it relieves the **startup-timeout class**, which genuinely is
concurrency-driven. **The band's lever remains cutting TOTAL daily IO.** Busy-seconds per UTC hour,
3-day sample, for choosing a slot:

| hour | busy_s | startup timeouts |
|---|---:|---:|
| 8 | 21,666 | 3 |
| 12 | 39,098 | 66 |
| 20 | 6,736 | 0 |
| 21 | 7,132 | 3 |
| 22 | **5,045** | **0** |
| 23 | **3,683** | **0** |

## ⚠ VERIFYING a re-stagger — the obvious check passes ~33% of the time on its own, and the baseline must be REGIME-AWARE (2026-08-26)

After moving the three `job startup timeout` jobs off the pileup (`2f2736c5`), the natural check is
`check_pgcron_recent_failures()` "going quiet". **It is not a test of the fix.** Three separate reasons,
each measured:

1. 🚨 **The function reports LATEST-RUN status, not failures-in-window.** It ends `where l.status = 'failed'`,
   so a job is listed only if its *most recent* run failed. **Job 331 was already absent from the report
   before any tick ran under the new schedule** — its 8 startup timeouts sat in the window unreported
   because the newest run happened to succeed. `fails_in_window` is a column on rows that already cleared
   that gate, so it never rescues you.
2. ⚠ **A pooled failure rate across a CHANGEPOINT describes neither regime.** Per day, jobs 198 and 249 each
   ran **0 failures / 15** through 2026-08-19 and **4 / 6** from **08-20** — the pooled 10.5% / 17.4% is a
   blend of a clean era and a broken one. Using it put `P(check passes | fix did nothing)` at **74%**; the
   regime-aware answer is **33%**. ⭐ **"Use a distribution, not a snapshot" is necessary and NOT
   sufficient — a pooled rate is a third wrong answer, and the most convincing one, because its n is large.**
3. ⚠ **Correlated arms must not be multiplied.** 198 and 249 fail on **exactly the same days** — they shared
   `40 9 * * *` and were colliding with each other. They are **one arm**; multiplying their probabilities
   reports 11% where the honest figure is 33%.

⭐ **Read the check ASYMMETRICALLY: silence is weak evidence, but one `job startup timeout` falsifies the
re-stagger outright.** Worth running daily for that reason alone.

### The gate query — counts ticks on the NEW minute, and carries its own positive control

A re-staggered job is self-identifying: a run at the old minute predates the change, so no cutoff constant
is needed (and none can go stale).

```sql
WITH target(jobid, new_min, old_min, ticks_needed) AS (
  VALUES (198, 54, 40, 3), (249, 56, 40, 3), (331, 55, 9, 11)   -- ticks_needed: regime-aware, p<0.05
),
runs AS (
  SELECT d.jobid, extract(minute FROM d.start_time)::int AS min,
         (d.status = 'failed' AND d.return_message ILIKE '%startup timeout%') AS st
  FROM cron.job_run_details d
  WHERE d.jobid IN (198,249,331) AND d.status IN ('failed','succeeded')
)
SELECT j.jobname, t.jobid, j.schedule, t.ticks_needed,
       count(*) FILTER (WHERE r.min = t.new_min)                  AS new_ticks,
       count(*) FILTER (WHERE r.min = t.new_min AND r.st)         AS new_startup_timeouts,
       count(*) FILTER (WHERE r.min = t.old_min)                  AS old_ticks_control,
       count(*) FILTER (WHERE r.min = t.old_min AND r.st)         AS old_st_control,
       CASE
         WHEN count(*) FILTER (WHERE r.min = t.new_min AND r.st) > 0 THEN 'FALSIFIED'
         WHEN count(*) FILTER (WHERE r.min = t.new_min) >= t.ticks_needed THEN 'CLEARED p<0.05'
         ELSE 'PENDING ' || count(*) FILTER (WHERE r.min = t.new_min) || '/' || t.ticks_needed
       END AS verdict
FROM target t
JOIN cron.job j ON j.jobid = t.jobid
LEFT JOIN runs r ON r.jobid = t.jobid
GROUP BY j.jobname, t.jobid, j.schedule, t.ticks_needed, t.new_min, t.old_min
ORDER BY t.jobid;
```

⛔ **`old_st_control` is load-bearing — READ IT EVERY TIME.** The new-minute columns are expected to read 0
for days, and a zero from a broken query looks identical. The old-minute columns must recover the known
**38/4 · 23/4 · 39/8**; if the control ever reads **0 ticks**, `cron.job_run_details` has aged the old era
out and **the instrument is blind, not clean**. ⚠ That decay is guaranteed eventually — retention held
~48 days on 2026-08-26 (oldest row 07-09, 171,128 rows), so the control expires before a slow gate does.

⚠ **Baseline at first measurement (2026-08-26 05:18Z): `PENDING 0/N` on all three** — every retained run
still fired on the OLD minute, and 331 did not also fire at 03:55Z, bracketing the change to after that.
`cron.job` carried the new schedule with owner preserved and `active=true`, so **the config was right and
only the evidence was missing.** First observations: **09:54 / 09:55 / 09:56Z**.

## ⛔ You probably CANNOT reschedule the job you need to — 42 of 93 are owned by `cron_heavy`

Measured 2026-08-22, and it blocks a whole class of fixes from any session:

| role | owns a `cron_heavy` job? | may EXECUTE `cron.alter_job`? |
|---|---|---|
| `postgres` (what Supabase MCP runs as) | **no** | yes |
| `cron_heavy` (owner of 42 jobs; `postgres` is a member) | yes | **no** — `permission denied for function alter_job` |

`has_table_privilege('postgres','cron.job','UPDATE')` is **false**, so the direct-catalog fallback is
closed too. **Job ownership splits 51 `postgres` / 42 `cron_heavy`, and no session-reachable role can
reschedule any of the 42.**

⚠ **The ledger implies otherwise** — its 2026-08-22 entry records a successful `cron.alter_job` on
jobids 83/84, which happen to be `postgres`-owned. **Check `cron.job.username` before planning a
schedule change.** Routing around it means either granting `cron_heavy` EXECUTE (a privilege change on
the role that runs the heavy fleet) or reassigning ownership — **both are Trevor's call, neither is a
chore.** The operator path that works today is the Supabase SQL editor.

## ⚠ A cursored walker MUST write its `pipeline_runs` row BEFORE it writes its cursor

**Measured 2026-08-21, re-derived and sharpened 2026-08-22.** `app/api/pinnacle/ingest-events`
is the repo's one cursored walker that writes **no `pipeline_runs` row at all**. That makes it
invisible to `detect_stalled_pipelines`, to the cadence watchlist and to every health board
**by construction** — so it can run, fail, and advance its cursor with nobody able to see any
of it. Its zero in a liveness sweep therefore proves nothing on its own; the only honest read
is the OUTCOME store, and `backfill_state.id = 'pinnacle_flow_events'` does not exist (control:
the table is live, 10 other ids, newest `last_run_at` the same day).

**The rule: any new walker writes a `pipeline_runs` row before it writes a cursor.** A walker
whose telemetry is added afterwards has already had a window in which loss was unobservable.
This is the walker-shaped sibling of the `after()` heartbeat rule in CLAUDE.md — same defect,
different surface: a run that ends without a terminal row is indistinguishable from a run that
never started.

⚠ **A DORMANT WALKER IS NOT AUTOMATICALLY A GAP — CHECK FOR A LIVE DUPLICATE FIRST, AND CHECK
IT BY DESTINATION, NOT BY NAME.** Two of the four never-run walkers turned out to be superseded
alternates of live pipelines (`topshot-listings-indexer`; and `app/api/pinnacle/ingest-events`,
which scans the **same** `NFTStorefrontV2.ListingCompleted` event and writes the **same**
`pinnacle_sales` table as the live `pinnacle-sales-indexer`, from an independent cursor). **So
wiring it would not have closed a gap — it would have put two uncoordinated writers on one
table.** ⚠ And the name is no guide: the live `pinnacle-events-ingest` route sits one hyphen
away from the dormant `pinnacle/ingest-events` and does something else entirely (LISTINGS into
`pinnacle_listing_events`). Compare **event type + destination table + cursor store**; reading
the two route headers is what separated them. Full re-derivation:
[inbox/2026-08-22T1500Z-one-of-the-four-never-run-walkers-duplicates-a-live-pipeline.md](../overnight/inbox/2026-08-22T1500Z-one-of-the-four-never-run-walkers-duplicates-a-live-pipeline.md).


## Reading a pipeline's health signals — four shapes learned 2026-08-17

These are generalisations of specific incidents from one session. Each names the instance so it can be
re-checked, and each is a way a pipeline's *own reporting* misleads. **All four were found by measuring the
OUTCOME rather than trusting the pipeline's status.**

### 0. `drain-fmv-cold-tail` is where the "a `try/catch` cannot catch a `maxDuration` kill" rule was measured

**21 silent kills over 2 months** (2026-08-18). The route returns its 202 from `after()`, so a kill takes the
terminal `pipeline_runs` insert with it *after* the caller has already been told the tick succeeded — and no
`try/catch` or `finally` in the handler runs. Read kills by CORRELATION (an invocation heartbeat with no
terminal row), never from a `finally`. *(The `drain-fmv-cold-tail` attribution was moved here verbatim from
CLAUDE.md's `after()` bullet on 2026-08-20; the rule itself still lives there.)* Fixed 2026-08-18 (`714f5d65`):
the tick leaves a heartbeat when killed and stops starting work it cannot finish.

### 0b. ⚠ Reading that correlation: a KILL RATE WITHOUT A RECENCY DISCRIMINATOR IS NOT A HEALTH READING

**Measured the hard way 2026-08-28, by getting it wrong in a filing.** A repo-wide sweep of the
heartbeat correlation produced a table whose only evidence columns were `killed` and `%`, and
`candy-listings-indexer` at **14/25 = 56%** was written up as *"still killed on 56% of ticks after the
08-26 fix — its own investigation."*

⛔ **Wrong. The kills were a contiguous block that had ENDED.** Split at the deploy that landed
2026-08-27 03:48Z (`6455fb9f9`, batching ~1,600 sequential per-page mint lookups into ~32):

| era | ticks | killed | % | avg duration |
|---|---:|---:|---:|---:|
| PRE-fix | 16 | 14 | **87.5%** | **322 s** (of a 300 s wall) |
| POST-fix | 9 | **0** | **0%** | **28.5 s** |

11× faster, zero kills, holding at the 18:35Z peak hour. The fix had worked; the pooled rate was
measuring its ABSENCE and reading as its FAILURE.

⭐ **THE RULE: a pooled kill rate cannot tell "broken now" from "was broken, fixed, and the rate still
carries the corpse."** Both records produce 56% — only the ORDER separates them. ⚠ **And knowing the
boundary is not the same as splitting on it: the fix date was in the filing's own sentence.** Adding
one column pair (`last_kill` vs `last_ok`) **flipped two of the six flagged pipelines**
(`candy-listings-indexer`, `pinnacle-sync`); the four that stood were the four corroborated by a second
instrument before anyone acted on them.

✅ **So it lives in code now, not in a query anyone retypes.** `lib/pipeline/kill-rate.ts`
(`classifyKillRecord`, `correlateRuns`) and `scripts/analysis/killed-after-routes.mjs`
(`npm run pipelines:kills`). ⭐ **It does not accept a rate** — it requires the tick sequence and derives
recency from it, so it cannot be called with the two columns that misled. Recovery is a **test, not a
threshold** (`p = (1 − killRate) ^ cleanTicks`), because 9 clean ticks is decisive after an 87% failure
rate and meaningless after 20%; ⚠ pooling is the **conservative** direction — it deflates the null rate,
raising `p` — so the test can under-call a recovery but cannot manufacture one. ⚠ `recovered` means the
kills stopped, **never that anyone knows why**: attributing a cause is a human naming a deploy.

⚠ **The instrument's own limits, since it is one more thing that can lie.** `pipeline_runs` retains
~73 h, so a pipeline absent from the report has no heartbeat in the window — un-heartbeated, idle and
never-firing are indistinguishable, and **a short report is not a clean bill of health.** Exit codes are
three-state on purpose (**0** nothing failing · **1** failing now · **2** could not measure): collapsing
1 and 2 would let a read failure render as a finding, in the instrument built to detect that. And
`intermittent`/`recovered` deliberately do **not** exit non-zero — a check that goes red on history
stays red forever and stops being read.
⛔ **IN FLIGHT IS NOT KILLED (2026-11-09, `b92bfec41`).** A marker whose terminal row has not landed YET is
unmatched too, so a tick younger than its wall read as killed — and, being the most recent, called
`topshot-circulation-onchain` **FAILING** at 8:07 PM PT, 3 min into a tick that landed `ok` at 8:09:21.
`correlateRuns` now leaves out any marker younger than `MAX_WALL_S` (800, the Pro cap) + 60 s — the CAP,
not the mapped wall, because a mapped wall can be wrong (the report's own "wall UNMAPPABLE" rows).

### 0c. ⛔ `pipeline_runs.duration_ms` IS NOT EXECUTION TIME — do not rank kill risk on it

`log_pipeline_run` has **no `p_finished_at`**, so `finished_at` defaults to the INSERT and the duration
absorbs retry and queueing on the terminal write. The tell is unmissable once you look for it, measured
2026-08-28: **`topshot-active-listings-ingest` records a p90 of 959,294 ms against a `maxDuration` of
60 s.** Three other pipelines record durations above their route's wall (`run-insider-detectors`
322,813 ms, `offers-sweep` 339,605 ms, `wmc-fmv-populate` 352,922 ms, all against 300,000 ms).

⚠ **So "p90 as a fraction of the wall" — the obvious way to rank which `after()` route most needs a
heartbeat — ranks partly by WRITE CONTENTION.** The E5 batch on 2026-08-28 was chosen by
`pipeline_cadence_watchlist WHERE is_active` instead: the routes where a kill is not merely unlogged
but ACTIVELY MISREAD, because `detect_stalled_pipelines()` alerts on a missing terminal row and a
killed tick and a cron that never fired raise the identical alert while needing opposite responses.

⭐ This is a second argument for the heartbeat marker generally: its timestamps are pinned by
`lib/pipeline/heartbeat.ts`, so they mean what they say.

⭐ **AND THE SIZE OF THE LIE IS MEASURABLE IN ONE QUERY, because many routes already record their own
honest timing as `extra.elapsed_ms`. Diff the two** (2026-08-29):

```sql
select pipeline, count(*) as runs,
       round(avg(duration_ms))                               as avg_recorded,
       round(avg((extra->>'elapsed_ms')::int))               as avg_true,
       round(avg(duration_ms - (extra->>'elapsed_ms')::int)) as avg_inflation,
       max(duration_ms - (extra->>'elapsed_ms')::int)        as max_inflation
from pipeline_runs
where started_at >= now() - interval '24 hours'
  and extra ? 'elapsed_ms' and duration_ms is not null
  and (extra->>'elapsed_ms') ~ '^[0-9]+$'   -- extra is free-form; one non-numeric aborts the aggregate
group by 1 having avg(duration_ms - (extra->>'elapsed_ms')::int) > 500 order by avg_inflation desc;
```

**It found two DIFFERENT classes, and the obvious ranking picks the wrong winner:**

- **Foreign WORK billed to the pipeline** — `allday-sales-indexer` recorded **50,114 ms against a true
  6,155 ms (87.7%)**, `golazos-sales-indexer` 7,168 vs 3,248 (54.7%): both awaited
  `promote_unmapped_sales` (up to 297 s) *before* their own log write. Fixed 2026-08-29 by reordering,
  guarded by `__tests__/indexers-log-before-promote-ratchet.test.ts`.
- **Terminal-write LATENCY** — the `wallet-backfill*` family at 6.8–13.1% with `max_inflation` 57–61 s.
  That is the class this section already describes, and it is **not a defect to fix**: it is real time
  the invocation spent, and removing it needs the `p_finished_at` this RPC does not have.

⛔ **`ufc-stub-thumbnail-resolver` reads 53.6% foreign and is NOT the first class** — its `elapsed_ms`
is computed inline at the call, so the gap is pure round trip; it only looks like half the duration
because the job itself is 978 ms. ⭐ **Rank on ABSOLUTE inflation, never the percentage: a high
percentage on a short pipeline is contention.** ⚠ And the blind spot is exact — **`ufc-sales-indexer`
does not appear at all because it records no `elapsed_ms`**, despite having the identical structure.
Full table + method: [inbox 2026-08-29T1353Z](../overnight/inbox/2026-08-29T1353Z-duration_ms-vs-elapsed_ms-is-a-fleet-wide-contamination-detector-nobody-was-running.md).

### 1. A per-collection ZERO inside an otherwise-succeeding run is the shape a collection-blind filter makes

`drain-fmv-cold-tail` reported `"collection_slug": "ufc_strike", "processed": 0` on every run **for months**,
beside non-zero counts for the other three collections, inside an `ok: true` run with `rows_written > 0`.
Nothing alerted, because the run genuinely succeeded. The cause was a Top-Shot phantom guard
(`NOT (external_id LIKE '%-%' AND set_id_onchain IS NULL)`) applied with **no collection scope**, which
matched **518/518** UFC rows by construction. ⚠ **"Nothing to do" and "structurally excluded" produce the
identical number.** When one member of a per-entity breakdown is persistently zero while its siblings are
not, suspect the FILTER before the data.

### 2. An identical `rows_written` across a SUCCESS and a FAILURE is the signature of a stale cache

`ownership-sync-dune` wrote **exactly 114,083 rows** on its 2026-08-03 success *and* on its 2026-08-10 and
2026-08-17 failures (`HTTP 402 — Payment Required`, an exhausted paid quota). Any `rows_written`-based health
read shows a flawless weekly pipeline. ⚠ Same family as the documented *"a byte-identical HTTP response is as
much the signature of a CACHE HIT as of a correct change"* — **the tell is the identity of the number, not
its size.** Diff the value against prior runs; a constant is a hypothesis, not health.

### 2b. The Dune spend budget — two meters, and one walk is 87.7% of the month

Dune bills two meters and the credits gauge on dune.com is **not** the one that stops us: it read ~900 of
2,500 on 2026-07-19 while the API was already answering `HTTP 402 … would exceed your configured datapoint
limit per billing cycle`. **Plan (operator-confirmed 2026-08-22): 1,000,000 datapoints + 2,500 credits per
cycle, resetting on the 24th (UTC).**

🚨 **The arithmetic that decides the whole design.** `ownership-sync-dune` walks every dune-sourced ownership
row: **146,100 rows × 6 columns = 876,600 datapoints = 87.7% of the entire cycle, in one run.** The weekly
cadence it has been on is not merely wasteful, it is impossible — and the 08-10 and 08-17 402s were simply the
second walk of a month meeting a limit the first had spent. No budget setting changes that; the ways out are
incremental mode (`DUNE_OWNERSHIP_INCREMENTAL`, needs a `{{set_ids}}` param on the Dune query), a monthly
cadence, or fewer columns (datapoints are rows × COLUMNS, so dropping one of six saves a flat 16.7%).

⚠ **Two numbers describe that walk and they are NOT interchangeable.** `pipeline_runs.rows_found` is what the
last EXECUTION returned (114,083); `count(*) from topshot_ownership where source='dune'` is the TABLE, which
accumulates across executions (146,100). The walk PAYS for the first, but the reservation must be sized to the
second — a reservation the workload outgrows fails silently, as a lane that stops starting. Inferring the
budget from `rows_found` understated it by 28% and shipped a `min_start` below the walk it was gating.

**Shipped 2026-08-22** — `dune_api_usage` (ledger, one row per call, written per PAGE), `dune_budget_state`
(policy + `paused` kill switch), `dune_budget_allocation` (per-lane), `dune_budget_status(pipeline)` (the
gate), `dune_spend_report()` (monitoring), and a **`Dune Spend (cycle)` sentinel arm**.

| lane | reserved | cap | min_start |
|---|---|---|---|
| `ownership-sync-dune` | 900,000 | 900,000 | 880,000 |
| `sales-ingest-dune` | 0 | 100,000 | 0 |
| `sales-seller-recovery-dune` | 0 | 100,000 | 0 |

- ⚠ **A reservation is protection from the OTHER LANES, not from a human.** Every other enabled lane's *unspent*
  reservation is subtracted from what a lane may take, which is what "ownership first" means mechanically. An
  ad-hoc query on dune.com still spends the same cycle and the ledger never sees it, so `datapoints_cycle` is a
  floor on real usage, never a proof of what is left.
- ⚠ **`min_start_datapoints` is the part that makes this safe for an ATOMIC walk.** The ownership walk restarts
  at offset 0 every run, so a partial walk spends the datapoints *and* leaves the table capped at the offset
  reached. The lane declines to start rather than buying 86% of a walk — `can_start`, not `allowance > 0`.
- ⚠ **The CREDIT meter zeroes the datapoint allowance too.** Credits are bought by `/execute` (one per window,
  ~10 credits est.) and are dominated by the CURSORED lanes — 37 + 43 window executions in one 2026-07-24
  morning. A lane that cannot execute can only serve a stale cached execution, which is the spend that buys
  nothing. `credits_per_execution` is an ESTIMATE (Dune prices by engine and we cannot read the charge back),
  calibrated at ~11 from ~900 credits over ~80 executions; it is reported as `credits_est_*` everywhere.
- **Fails CLOSED.** Unreadable, unconfigured, or a missing allocation row authorises zero. A tick stopped by a
  configured cap logs `ok=true` + `extra.budget_stopped` (pacing is not a failure); one stopped because the
  budget could not be READ logs `ok=false` (an unknown state must not report success).
- **Monitoring:** the sentinel arm warns on three independent conditions — spend ≥95% of the cycle, credits
  ≥90% spent, or a BURN RATE projected to exhaust before the cycle ends (spend% > elapsed% + 20). ⚠ The third
  exists because the second failure mode has no threshold breach until it is too late: two walks in the first
  days of a cycle read as "40% spent" and are already fatal. ⚠ The projection extrapolates the cycle average and
  its dominant term is one 876k walk, so it swings hard right after a walk lands — read it beside
  `cycle_datapoints_pct`, never alone.

⚠ **Re-derive the walk cost from the LEDGER, which keeps indefinitely** (`pipeline_runs` retains ~73h against a
weekly lane, which is why the 2026-08-03 design for this was blocked):

```sql
select occurred_at::date, sum(datapoints_est) as walk_datapoints, sum(rows_returned) as rows
  from public.dune_api_usage
 where pipeline = 'ownership-sync-dune' and endpoint = 'results'
 group by 1 order by 1 desc;
```

⚠ **`ownership-sync-dune` used to re-buy its whole cached execution on every failed refresh.** The route walked
`/results` "so the table is never emptied", but a failed refresh means `/results` returns the SAME execution
already ingested — which is exactly why §2 below sees a byte-identical `rows_written`. Since 2026-08-22 the
walk runs only when it can be shown to add something (empty table, or fewer rows held than the cached execution
carries, read with one `limit=1` probe); `?forcewalk=1` overrides. The honesty contract is unchanged: a stale
run is still `ok=false`.

### 3. An `ok` that ANDs every step's error slot can never be true if any step is EXPECTED to be cut off

`drain-conflated-subeditions` computes `ok = !fatal && !seed_error && !seed_recent_error && …`. Its design
deliberately runs the seed steps **last, behind a budget guard**, so they are routinely truncated and
`seed_recent_error` is set on essentially every run — pinning `ok` false forever. ⚠ **This hid a successful
REPAIR:** the 2026-08-15 "DRAIN before SEED" reorder took knot resolutions from **76 total / none since
2026-07-31** to **272 total with 196 in three days**, and rows/run from **0 → ~1,000** — and every one of
those runs still reported `ok: false`. ⛔ **Do not fix this by dropping the term from the conjunction** (that
trades a false negative for a false positive on TopShot keying). **A step stopped by design is not an error;
drain-success and seed-truncation are two different claims and need two fields.**

### 4. An ABSENT key is a cheap index seek; a PRESENT one is not — and that asymmetry makes "prove it is empty" tractable

Measuring the Top Shot fossil population looked impossible: five probes had timed out. The unlock was that
**6,561 absent-key probes returned instantly while enumerating 2,000 present keys took 20 s** (10.1 ms/seek,
`Heap Fetches: 1054/1999` — the visibility map does not pay off on a write-heavy table). ⚠ **So a
non-existence proof over a large table is often cheap even when the corresponding existence scan is not** —
seek for what should be absent rather than scanning for what is present. That plus a chunked loose index scan
enumerated all **11,799** distinct keys across three calls and settled a question recorded as unmeasurable.

---

## Two traps from the board-materialisation pass (2026-08-22/23)

### ⚠ A duration of exactly `0.0` on EVERY row of a pipeline is `now()` vs `clock_timestamp()`, not broken telemetry

`log_pipeline_run` stamps `finished_at` from **`now()`, which is frozen at transaction start**. A refresh
function that (correctly) captures `v_started := clock_timestamp()` *after* the transaction opens therefore
produces a `finished_at` a few milliseconds **BEFORE** its own `started_at`:

```
select round(extract(epoch from (finished_at - started_at))::numeric, 2) …
→ 0.00, -0.04, 0.00, -0.01, -0.01, 0.00, -0.02      ← always ≤ 0, never the real duration
```

**The real duration is in `extra->>'refresh_ms'`.** Three MV pipelines were read as "duration telemetry is
broken" off `finished_at - started_at` and were one step from being filed as a defect; the functions were
right and the *query* was wrong. ⚠ **The negative value is the tell** — a duration that is occasionally
*below zero* cannot be a measurement, so stop and find the real column instead of reporting the zero. Same
family as `rows_written = 0`: **an instrument reading zero is not evidence of anything until you have
established that it can read non-zero.**

### ⚠ Before changing how scheduled work is SELECTED, ask: does failing make the next attempt MORE likely?

This is the property that distinguishes the two changes made to the board-refresh subsystem on 2026-08-22.

- **The warm-tick rotation (reverted, took production down ~25 min).** The selector was *stalest board
  first*. Panini was both the slowest board and the paged one, so it was permanently the stalest → picked
  every tick → exceeded `maxDuration` → a 504 writes **no snapshot and no `pipeline_runs` row** → it got
  staler → picked again. **Failure fed the selector.** No steady state exists, and the average-case
  measurement that was taken (mean tick duration, which improved) is structurally blind to it.
- **The fixed-schedule MV crons (safe).** A refresh that times out simply leaves the MV stale; nothing about
  the miss raises that job's chance of running next. The worst case is bounded by
  `statement_timeout × ticks/hour`, and it degrades into an honest stamp plus a cadence alarm.

**So the check is not "is this faster on average" but "is there a term where failure increases future
selection".** If there is, a worst-case measurement is mandatory and the average is misleading. ⚠ Related:
when a cron command carries `SET statement_timeout = 'Ns'`, **N is a ceiling on WASTE, not on cost** — a
rolled-back refresh at the ceiling delivers nothing and still spends the IO. Size it just above the healthy
run, not at the pain threshold; the 600 s first chosen for the three board MVs let one job burn the full ten
minutes for zero rows during a spell.

## `backfill-topshot-pack-supply` / jobid 16 — instrumented 2026-08-23, and what it immediately showed

**Read the caller before designing the instrument.** The filing that prompted this work assumed
`mode=pool` runs on the background `EdgeRuntime.waitUntil` path and therefore prescribed an invocation
heartbeat plus kill-correlation. `cron.job` says otherwise: **jobid 16 sends `sync=1&limit=3&conc=1`** —
the INLINE path, which awaits `backfillPool` and returns real counts at 200. A single terminal
`log_pipeline_run` row is a complete instrument for it, and the heartbeat machinery would have been
unused code maintained forever. The background path keeps its documented residual (a killed worker
writes nothing, so absence means killed) and **nothing schedules it**.

| | |
|---|---|
| pg_cron job | **16** `rpc-backfill-pack-pool`, `3,8,13,…,58 * * * *` (**288 ticks/day**) |
| sibling | **15** `rpc-backfill-pack-supply`, `15 8 * * *`, `limit=400&conc=2`, `mode=supply` |
| pipelines | `topshot-pack-pool-backfill` · `topshot-pack-supply-backfill` (both new 2026-08-23) |
| deployed | v30 → **v32** (v31 was wrong — see below) |

⭐ **The telemetry was not the finding, and the function was already reporting it — to nobody.**
`net._http_response` retains the edge function's own JSON response body. Six hours of it, 2026-08-23:
**70 pool ticks, 67 of them `"ok":0` — 95.7% convert ZERO dists**, while
`pack_drop_pool.pool_source='gql_historical'` (this job's only output) last grew **12.4 h earlier**.
The work-per-outcome question that a filing called unanswerable was answerable from an instrument that
already existed. ⚠ **Before concluding a pipeline has no instrument, check `net._http_response` for its
response body** — for any `net.http_get`-driven edge function it is a free, retained, per-tick record of
what the function itself said.

**Why it looked healthy:** `if (!okPages || eds.length === 0) { fail++; return }` increments `fail`
**without setting `lastErr`**. A GQL walk that succeeds and returns zero editions is therefore a
failure with no error, and the tick returns `{"done":true,…,"ok":0,"fail":3,"lastErr":null}` — a clean
success. Now counted separately as `empty_eds`.

🚨 **v31 → v32: the instrument reproduced, in its own `ok` predicate, the defect it was built to expose.**
v31 logged `ok: !lastErr`. Its **first live row** read `ok=true` on a tick that spent **29,189 ms**, found
3 dists and converted **0**. v32: `ok` is false when targets were found and **none** converted, and the
error text is synthesized (`"0/3 dists converted; 3 returned no editions"`) so the condition is never
unfalsifiable. **Positive control on identical work — v31 `ok=true`, v32 `ok=false`** — which is the
proof the guidance in this file demands: show the instrument can see a FAILURE, not merely that it is green.

⚠ **Durable: check a new instrument's FIRST reading against something you already know is true.** Mine
disagreed with a measurement taken ten minutes earlier from `net._http_response`, and the **instrument**
was wrong, not the measurement. A new instrument that immediately agrees with your hopes has not been tested.

### ⛔ ROOT CAUSE of the 95.7% zero-conversion — the queue head cannot drain, and the sort key is a TIE

Measured 2026-08-24 immediately after the telemetry landed. The instrument only made the symptom
durable; this is why it happens.

`get_topshot_pool_backfill_targets` (SQL, SECDEF) is:

```sql
SELECT d.dist_id, d.metadata->>'uuid'
FROM pack_distributions d
WHERE d.collection_id = <TS>
  AND d.metadata->>'uuid' IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM pack_drop_pool p
                  WHERE p.collection_id=d.collection_id AND p.dist_id=d.dist_id)
  AND (NOT p_only_with_rips OR EXISTS (SELECT 1 FROM pack_rips r …))
ORDER BY (EXISTS (SELECT 1 FROM pack_rips r …)) DESC,
         d.first_seen_at DESC NULLS LAST
LIMIT …
```

**Two independent defects compound:**

1. ⛔ **The only exit condition is "a `pack_drop_pool` row now exists".** A dist whose
   `packEditionsV3` walk succeeds and returns **zero editions** writes no pool row, so it is returned
   again on the very next tick — **forever**. There is no attempt counter, no cooldown, no
   unconvertible marker. jobid 16 fires 288×/day and re-serves the same unconvertible head every time.
   This is [[limit-before-join-starves-a-backfill]] in a different pipeline: *the dead head rows never
   leave.*

2. ⚠ **The sort key is a near-total TIE, so `LIMIT 3` is physical order, not progress.** Of the
   **709** unpooled targets, **350** have rips (so they all tie on the first `ORDER BY` term), and
   **322 share one single `first_seen_at` value — `2026-06-28 21:13:05.21`** (a one-shot seed batch);
   only **77** distinct `first_seen_at` values exist across all 709. Within the tie Postgres is free to
   return any rows, so this is CLAUDE.md's **"an unordered `LIMIT` is physical order, not a sample"**
   and the `.range()`-needs-a-UNIQUE-key rule, in a `LIMIT`-only query nobody thought of as paginated.

**Consequence.** ~288 invocations/day × 11–29 s of GQL pagination each, converting ~0. It is not merely
wasteful — `get_topshot_pool_backfill_targets` is one of the two RPCs the read-path attribution named as
**0.9% of calls / 14.6% of DB time** at ~1,657 buffers per call, so this wedge is a measurable share of
the instance's IO against a working set that already does not fit in `shared_buffers`.

⛔ **Do NOT "fix" this by writing a sentinel row into `pack_drop_pool`** — that table feeds pack-EV
hit-probability (`drop_weight / sum(drop_weight)`), so a marker row would corrupt a pricing surface to
fix a scheduler. The exclusion belongs on `pack_distributions`, not in the pool.

**The shape a fix needs** (unmeasured, therefore proposed rather than shipped — and it touches pack-EV
adjacent data, which is off-limits for autonomous shipping):
- record the attempt on `pack_distributions.metadata` (e.g. `pool_attempts`, `pool_last_empty_at`),
- exclude from the target query after N consecutive empty walks with a **cooldown** rather than
  permanently — an empty `packEditionsV3` is plausibly a delisted/expired listing, but that can change,
- **add a unique tiebreaker to the `ORDER BY`** (`d.dist_id`) so the queue actually advances,
- and keep the new `topshot-pack-pool-backfill` rows as the acceptance test: `rows_written > 0` on some
  ticks, and `empty_eds` falling.

⚠ **Until that lands, the honest reading of a green-looking tick is in the row itself:** `ok=false`
with `"0/N dists converted; N returned no editions"` is the *correct* report of a wedged queue, not a
transient upstream failure.

---

## `rpc-pipeline.yml` and the four endpoints nobody could see (register R68, 2026-08-29/30)

**The finding was TRIPLE blindness, not one green badge.** The workflow calls six production
endpoints ~3×/day and: (1) it was **six of six `continue-on-error`** with non-200 emitting only
`::warning::`, so 30 of 30 recent runs read `success` **by construction** — two steps did not even
test the status they captured, and one captured none; (2) **four of the six routes wrote no
`pipeline_runs` row of any kind**, with `fmv-recalc` as the positive control **in the same
instrument** (130 rows / 48 h against their **0**); (3) GHA log retention is finite.
**Jointly: the run frequency of four production endpoints was unknowable from any durable store.**

### `lib/pipeline/terminal-run.ts` — the sibling of `lib/pipeline/heartbeat.ts`

The heartbeat covers `after()` routes; this covers the other shape, a route that does its work inline
and returns, so its outcome is knowable when it responds. Written as a helper for the reason the
heartbeat's own header records: five routes once hand-rolled that contract and **no two agreed**.

⚠ **Its counters default to `null`, NEVER `0`.** A route that counted nothing must publish *not
measured*. This is only safe because `log_pipeline_run` stopped COALESCEing an explicit NULL to 0
(migration `20260829040000`).
⚠ **It cannot record a `maxDuration` kill** — the platform takes the terminal row with it, and
`try/catch`/`finally` do not save you. A route that can be wall-killed AND whose invocation frequency
must be knowable needs a heartbeat as well; the kill is then read by CORRELATION.
⚠ **A request rejected at AUTH writes nothing, deliberately.** The absence then means "never invoked",
covering both a schedule that did not fire and a token that drifted — they need the same
investigation, so collapsing them loses nothing.

### The gate, and why the threshold is "every endpoint failed"

Per-step tolerance is **kept** (one bad endpoint must not starve the rest — the 2026-06-25
restructure); a new non-tolerant step fails the job only when **all six** failed. Partial failure is
normal here and self-heals next tick; total failure is an outage (expired token, DNS, a bad deploy)
and had no signal at all. ⚠ **A missing status file counts as a FAILURE, not an unknown** — a step
killed by its own `timeout-minutes` writes nothing, which is precisely the case that must not read as
healthy. The gate also asserts it inspected `EXPECTED_STEPS` endpoints, so a shrunken list fails
rather than reporting a healthy count off a partial population.

✅ **THE TWO LAYERS WERE OBSERVED DISAGREEING, WHICH IS THE DESIGN WORKING.** On the 02:20Z
verification run the gate printed **`6 of 6 endpoints returned 200`** while `pipeline_runs` recorded
`ingest` **`ok:false`** on the same tick (Top Shot GraphQL 530). ⚠ **The job's green is honest about
what it measures — HTTP reachability — and is NOT evidence the pipeline worked:** `/api/ingest`
returns 202 from `after()`, so the 200 comes back before the work is attempted. **Read
`pipeline_runs` for health, never this workflow's badge.**

### Arming the watchlist rows — the trap this table's own history records

`detect_stalled_pipelines()` fires when `last_run IS NULL`, so **a row armed before its
instrumentation exists manufactures a false stall** (recorded in
`audit_20260802_arm_staged_watchlist_rows`). The five new rows were armed only after confirming rows
existed, and `detect_stalled_pipelines()` was re-read immediately after: same two pre-existing stalls,
none of the new ones.

⚠ **The threshold came from a measured distribution, not the nominal schedule** — see the GHA
correction above: **1800 m = 2.6× the measured 11.35 h max inter-run gap**. ⚠ **1800 is also a
CEILING, not just a choice**: the sentinel's `Pipeline Success Coverage` arm reads a 24–48 h window
and its own comment states the invariant that the window must stay wider than the slowest watchlisted
cadence. Anything longer makes that arm flap.

---

## A finished backward walk keeps running forever, and that is CHEAPER than retiring it (measured 2026-09-02)

`allday-sales-history-backfill` reached its spork floor on **2026-08-11** — `event_cursor
.allday_sales_v1_backfill` sits at exactly `137390146 = SPORK_FLOOR_HINT`. Its Vercel cron
(`7 */3 * * *`) has kept firing ever since: ~8 invocations a day that take the
`end < SPORK_FLOOR_HINT` early return, log `note: reached_spork_floor_hint`, write nothing and exit.
Roughly 154 no-op runs by 09-02.

The obvious cleanup is the one already applied to its sibling: `topshot-flowty-sales-history-backfill`
was **RETIRED 2026-08-16 — schedule removed from `vercel.json`, the ROUTE kept**, and its
`pipeline_cadence_watchlist` row set `is_active = false` with the reason written into `notes`. So the
precedent, the mechanism and the wording all exist.

⛔ **It was NOT applied here, and the reason is a number rather than caution.** The whole cost of
leaving it is **8 no-op lambda invocations a day** and one of 35 `vercel.json` cron slots. Against
that, removing the schedule means someone must restore it if the operator-gated spork-proxy ever lands
(the deeper 2021 → 2025-12-29 tail is only reachable through it). Near-zero either way, and churning
deployment config for near-zero is how a config drifts away from what anyone can explain.

⚠ **Corrected 2026-09-30:** the 2023-11-08 → 2025-12-29 part of that tail is reachable TODAY without the spork-proxy — pg_net reaches the historical access nodes `access-001.mainnet24–27…:8070` directly (events ≤250 blocks per call; four lanes already read them). Only 2021 → 2023-11-08 (mainnet23 and older: DNS dead) still needs another source. Detail: [apis-and-cadence.md](apis-and-cadence.md) ("Past heights").

⚠ **The enumeration that had to happen first, because it is the trap this repo has already recorded:**
the route ends with `fireNextPipelineStep("/api/cron/allday-resolve-unmapped")`, so deleting its
schedule also deletes 8 daily triggers of the unmapped resolver. That would have been the real cost —
except the resolver logs as **`allday-unmapped-resolver`** (not its route name) and is independently
fired by `allday-sales-indexer` at both of its exits: **79 runs / 1,698 rows in 24 h**, against the
backfill's 8. 👉 **Before removing a SCHEDULE, enumerate what the route FIRES, not just what fires the
route** — and search `pipeline_runs` by the pipeline's own logged name, which here matches neither the
route path nor the cron entry.

## ⭐ MOVING A JOB OFF PostgREST IS A REAL FIX — `rpc-topshot-onchain-rekey` (jobid 434), 2026-09-02

**What moved.** The Top Shot on-chain re-key (`remap_topshot_from_onchain_map()`) had
exactly one caller: the Vercel cron `/api/admin/drain-topshot-misattribution?rekey=1`
(`0 11 * * *`). That reaches it over PostgREST, where the Supabase **gateway** hard-caps
the request at ~120 s no matter what the function declares — and it declares 300 s, so
the declaration was unreachable on the only path anyone used it from. It is now pg_cron
**jobid 434 `rpc-topshot-onchain-rekey`, `33 11 * * *`, owned by `cron_heavy`**, calling
the thin wrapper `run_topshot_onchain_rekey()`. The `?rekey=1` param was dropped from
`vercel.json` in the same change; the route still supports it by hand.

**Why the move is the fix and not a workaround.** `cron_heavy.rolconfig` is
`statement_timeout = 600s` — five times the gateway cap, with no gateway in the path.
That is already how the sibling re-key (jobid 62 `rpc-remap-misattributed-sales`) runs,
which is why jobid 62 has never shown this failure and the HTTP one showed it on roughly
half its runs.

**What it cost while it was on the wrong path.** Five `rekey: upstream request timeout`
days between 08-23 and 08-28, and the audit tables gained **zero** rows on every one of
them — the gateway timeout is a **rollback**, so each of those ticks did ~1.4 GB of reads
on a 22 MB/s instance and kept nothing. The full control table and the read/write
asymmetry that made it missable are in
[database.md](database.md#-a-gateway-504-upstream-request-timeout-on-a-write-rpc-is-a-rollback--you-pay-the-full-cost-and-keep-nothing-proven-by-control-2026-09-02).

⚠ **Picking the minute is not cosmetic here.** The obvious `20 11 * * *` collides with
`rpc-allday-serial-fmv-power-model` (jobid 50, `20 11 * * 0`) and sits inside the Sunday
11:00–11:50 block that carries five weekly FMV multiplier jobs (`15/20/25/35/50 11 * * 0`).
`33` past the hour was chosen because the only thing it shares a minute with is an hourly
MV refresh (jobid 73, `3,33 * * * *`) that already coexists with everything. **Read the
weekly jobs, not just the daily ones, before picking a minute** — a weekly collision
shows up on one day in seven and reads as noise.

⚠ **The wrapper exists for OBSERVABILITY, and it has a stated hole.** `pg_cron` alone
records only `cron.job_run_details`; nothing in this repo's fleet sweeps reads that, so a
bare `SELECT public.remap_…()` schedule would have made the re-key invisible to every
`pipeline_runs` instrument. `run_topshot_onchain_rekey()` writes
`pipeline='topshot-onchain-rekey'` on both the success and the caught-error path (NULL
counters on the error path, never 0). 🚨 **But a `statement_timeout` kill writes NO row at
all** — an `EXCEPTION WHEN OTHERS` cannot swallow a statement-timeout cancel on this
database (already recorded in database.md; re-proved 2026-09-02 with a `SET LOCAL
statement_timeout='300ms'` + `pg_sleep(2)` DO block, and the `57014` propagated straight
out of the handler). So on a 600 s overrun this looks exactly like a job that never fired.
**Read it by CORRELATION against `cron.job_run_details` (status='failed'), never from the
absence of a failure row** — the same rule this file already states for `after()` kills.
Pinned by `supabase/tests/run_topshot_onchain_rekey.sql` (mutation-tested: publishing a 0
instead of NULL on the error path, a fabricated `rows_found = 0`, and removing the
exception handler each red it).

🚨 **AND IT DIED ON ITS FIRST TICK — 0.0 s, `permission denied for function`.** The
mandated anon hardening (`REVOKE EXECUTE … FROM PUBLIC, anon, authenticated`) removes the
PUBLIC grant that is `cron_heavy`'s ONLY path to a new public function. ⚠ **This is the
FOURTH recorded instance of that exact trap** (two Pinnacle trade jobs and a series
rollup, all 2026-08-23) — see
[database.md](database.md#both-pinnacle-trade-cron-jobs-failed-on-every-run-from-creation)
for the full write-up, and note that migration `20260902113501`'s header wrongly claims
the conflict was undocumented. It was documented; it recurred anyway, because a paragraph
is read after you know your topic and this trap fires while you are thinking about anon
safety rather than scheduling. **So the deliverable is the check, not the note:**
`check_cron_heavy_job_exec_drift()` walks `cron.job` and returns `{inspected, offenders}`
(live: 56 / 0), **and it is wired into `/api/smoke-test` as a hard arm** — every push to
`main`, daily at 12:11 UTC, and 6×/day on the Vercel cron. It fails closed on an
unexpected payload shape and reports `inspected < 20` as a broken guard rather than a
clean run, because `offenders: []` from a walk that saw nothing is exactly the empty-set
pass this repo keeps re-finding. ⛔ **Still run it by hand after creating ANY function you
intend to schedule**, and pair the schedule with `GRANT EXECUTE … TO cron_heavy` — 48 of
the other 49 cron_heavy-called functions already carry `cron_heavy=X/postgres`.

✅ **Verified end-to-end through a temporary second `cron_heavy` job, since a
`cron_heavy`-owned job cannot be `cron.alter_job`'d from any session-reachable role** (the
limitation this file already records). It was unscheduled immediately; only jobid 434
remains. First successful run **75,803 ms**, `ok`, 0 sales / 0 moments re-keyed, 10
moments deferred on genuine collisions. ⭐ **63% of the ~120 s gateway cap, 13% of the
600 s ceiling it now runs under** — a job at 63% of its ceiling fails half the time from
IO contention alone, which is the entire diagnosis in one number.

## jobid 87 `rpc-refresh-challenge-costs` — 15% of its daily runs died at the CLUSTER default, invisibly (fixed 2026-09-02)

`20 7 * * *`, owner **`postgres`** — so no role `statement_timeout` applies and it runs
at this cluster's **default 120 s** (`statement_timeout = 120000`). It died at exactly
**120.0 s** on **8 of its last 52 recorded runs (15.4%)**: 08-14, 08-15, 08-18, 08-21,
08-23, 08-24, 08-26, 09-02. Successful runs took 30–120 s, i.e. it lived at its ceiling.

⚠ **Nothing watched it.** `refresh_challenge_costs()` writes no `pipeline_runs` row, so
the only witness was `cron.job_run_details` — which no sweep in this repo reads. And
because both of its UPDATEs sit inside one `SELECT refresh_challenge_costs()`, a timeout
in the second **rolled back the first**: on those 8 days nothing was refreshed at all and
`challenges.cached_cost_to_complete` / `cached_reward_value` silently aged another day.

**Root cause and fix:** 99.7% of the cost was a correlated scalar subquery against the
`DISTINCT ON` view `pack_ev_latest`, re-materialised once per challenge row —
**40,716 ms / 21,094,324 buffers**, for an arm that returns NULL for every row.
Hoisted into a single temp-table build it is **1,220 ms / 681,430 buffers**, and the
whole function now runs in **1.2 s** (verified live after apply: 31 rows, 1.208 s). Full
write-up, including the two alternative explanations that were ruled out first and the
control that was wrong on the first attempt, is in
[database.md](database.md). Pinned by
`__tests__/challenge-costs-pack-ev-lookup-stays-hoisted.test.ts`.

⭐ **The generalisable part is how it was FOUND**, and it is cheap to repeat: sweep
`cron.job_run_details` (retention here is ~55 days, 201k rows — far longer than
`pipeline_runs`' ~73 h) for jobs whose failures cluster at a single round duration. A
job that fails at *exactly* the same number every time is at a ceiling, not flaky.


## 🚨 A Next.js cron route can be SUPERSEDED BY AN EDGE FUNCTION and still look alive in the repo (2026-09-02)

`app/api/cron/compute-laliga-pack-ev/route.ts` was fixed, tested and mutation-tested for a real
truncation defect — and **it has not run since 2026-08-27.** ⭐ **And its live counterpart is not a successor** — the
edge function has run daily since **2026-07-29, four days before the route's first run**, so the
route was a redundant SECOND producer that was later switched off. **"Stopped" does not imply
"replaced", and the counterpart can be RENAMED** (`laliga` → `golazos`), so name-matching finds
nothing. The live Golazos pack-EV producer is a
Supabase **edge function**: pg_cron **jobid 44 `rpc-compute-golazos-pack-ev`, `37 */6 * * *`,
active** → `/functions/v1/compute-golazos-pack-ev`. The edge function does not share the defect; it
writes `pack_drop_pool` per dist and iterates the ~40 distributions it already holds from upstream.

### The one-query pre-flight, and where it belongs

**Before touching anything under `app/api/cron/`, ask whether it runs:**

```sql
SELECT count(*) AS runs_73h, max(started_at) AS newest
FROM public.pipeline_runs WHERE pipeline = '<pipeline-name>';
-- zero rows is not proof; pipeline_runs retains ~73h. Then:
SELECT count(*) AS days, max(day) AS last_day
FROM public.pipeline_runs_daily WHERE pipeline = '<pipeline-name>';   -- indefinite
```

Zero in the first and a stale `last_day` in the second is the signature of a **superseded** route.
⚠ **`pipeline_runs` alone cannot tell "never ran" from "ran outside retention"** — that is the
documented retention artifact, and it is why the daily rollup is the second half of the check.

### ⚠ THE MIGRATION IS INVISIBLE IN THE REPO

The route still exists, still compiles, still has tests, still has a heartbeat call, and its name is
still greppable. **Nothing in the source says an edge function took over.** The only evidence is
runtime: `pipeline_runs_daily` stopping on a date, plus a `cron.job` whose command points at
`/functions/v1/<name>` rather than `/api/cron/<name>`. Both halves of the fleet are in `cron.job`,
so **read the PATH out of the command** — not just whether a job exists:

```sql
SELECT jobid, jobname, schedule, active,
       (regexp_match(command, 'https?://[A-Za-z0-9._-]+(/[A-Za-z0-9/_.-]*)'))[1] AS path
FROM cron.job WHERE command ILIKE '%<name>%';
```

⛔ **Project only the PATH, never the command.** The query string carries the gate key, and a
truncating projection (`left(command, 140)`) has already leaked a partial one — a path-only regex
stops before the `?`.

### ⭐ A POST-DEPLOY CHECK THAT CAN ONLY CONFIRM IS NOT A CHECK

This was caught by verifying, not by reviewing. The before/after in `pack_ev_history` showed the
post-fix run writing **fewer** dists (23 vs 36–39), and chasing that disagreement is what surfaced
`rows_found: 40` and the absence of the run's own new `extra` field — i.e. **those runs were never
the fixed code's**. Had the number moved the flattering way it would have been recorded as verified.
**Design the post-deploy check so a wrong fix produces a different number, and then go and read the
number.**

⚠ And the first metric reached for was the wrong SUBJECT: `pack_ev_history` rows grouped by minute
look like "runs of my pipeline" and were another producer's. Same family as pairing a count from one
table with a property from another — **the fixed code was compared against someone else's output.**

### ⛔ AND STILL DO NOT DELETE IT

No pg_cron job and no in-repo caller reference the route. That is five of the eight caller sources
this file names — **cron-job.org and the Windows Task Scheduler on Trevor's box are invisible from a
sandbox**, and both are documented as real producers of production traffic. A dead-code candidate is
a filing, not a deletion.


### The EIGHT caller sources — displaced verbatim from CLAUDE.md 2026-09-10

CLAUDE.md keeps the rule (*name the caller before you touch the function*) and the count; the list
lives here. **An expensive-looking function is not a cost until you have named its caller — an
afternoon went into one with zero callers.**

1. `pg_proc.prosrc` — another function's body
2. `pg_views.definition` — a view
3. `cron.job.command` — pg_cron (⚠ read the COMMAND; never infer the callee from the job name)
4. `pg_trigger` — ⚠ **a TRIGGER function has no textual caller at all**
5. a full-repo grep
6. ⚠ **the Cowork artifacts' HTML — outside BOTH the repo and the catalogue**
7. ⚠ **cron-job.org** — console is operator-only, entries are not enumerable from the repo
8. ⚠ **the Windows Task Scheduler on Trevor's box** (4 prod ingests)

⛔ **7 and 8 are INVISIBLE from a sandbox**, and both are documented producers of real production
traffic — which is why a dead-code candidate is a filing, not a deletion. ⚠ **A NINTH, added
2026-09-09: a Supabase EDGE FUNCTION invoked by an external scheduler** — found only by grepping the
SQL function name rather than the pipeline name, and the free discriminator is a `pgrst_source`
wrapper in `pg_stat_statements`, which proves the call arrived over HTTP. ⚠ `pg_stat_statements`
otherwise misleads BOTH ways ([database.md](database.md)).

⛔ **`function_edge_logs` IS NOT A CALLER CENSUS EITHER (2026-10-17).** It omitted two scheduled
calls to `pipeline-failure-alerts` (9:46 + 10:16 AM PT, each "Successful 200" on cron-job.org, and
the 10:16 response body carried the new code's keys) while logging a direct call made in between.
And a WEEKLY caller (`compute-achievements`, Mondays) is invisible to any 24 h window. Both errors
point the same way: an absence reads as "dead". **Census an edge function's callers instead:**
cron-job.org job URLs (read host + `/functions/v1/<slug>` ONLY, never the query string or headers;
the rpc-cron-ops skill has the guard-safe sweep), `cron.job.command`, DB function bodies, and repo
fetch sites (a Vercel route may proxy to it: `/api/backfill-player-names` does). Use the logs only
as POSITIVE evidence. ⚠ `query_logs` answers "Backend error" to an explicit `timestamp` predicate
in its SQL; bound the window with its `iso_timestamp_start` / `iso_timestamp_end` parameters.

### ⭐ The OUTPUT TABLE is a better liveness falsifier than the pipeline name

`pipeline_runs` tells you a NAME stopped logging. It cannot tell you whether the WORK stopped —
a driver can be renamed, and this repo has at least one case where it was. Checked two routes whose
names both went quiet on 2026-08-30, with opposite results:

| pipeline | last logged | its output table | verdict |
|---|---|---|---|
| `wallet-username-resolver` | 2026-08-30 | `wallet_usernames.max(updated_at)` = **2026-08-30 15:59:50Z**, the same instant | **stopped** |
| `topshot-deal-floor-serials` | 2026-08-30 | `edition_offers.low_ask_serial` current **today**, 1,469/1,479 rows in 7 d | **alive, renamed driver** |

👉 **Identical evidence in `pipeline_runs_daily`, opposite conclusions.** So the liveness check is two
steps, not one: the name tells you where to look, and **the table it writes tells you the answer.** An
output frozen at exactly the last logged run is about as unambiguous as this gets.

⚠ **BUT THE FALSIFIER HAS NO POWER WHEN THE OUTPUT IS SPARSE — check the table's NORMAL RATE before
trusting its silence** (2026-09-10). The rule above settles liveness at `cached_listings_v2` volumes,
where a freeze lands on the exact last-logged instant. It settles **nothing** on a table writing
**2 rows a week**: `alerts-send`/`alerts-dispatch` went quiet at 13:54/13:59Z, and their output
`alert_deliveries` held **2 rows in 7 days, newest 26 h old, against 2 ACTIVE `alert_subscriptions`** —
at that volume "zero because broken" and "zero because nothing triggered" are **indistinguishable**, and
reading the silence as *stopped* would have manufactured an outage. ⭐ **The falsifier needs a
denominator too: establish the expected write rate first, and if a normal week is a handful of rows,
say UNMEASURED rather than picking a direction.** (A ledger heading that night asserted "USER ALERTS
have been down since 13:54Z" on exactly this evidence.) ⚠ **Watch for the sibling trap: a DIFFERENT,
busier table can look like the confirmation you wanted** — `alert_notifications_sent` was current to
31 minutes, but it is the **OPS** path (`/api/check-alerts`, `severity`/`pipeline_count`), not user
price alerts, so it neither vindicates nor condemns those lanes.

⚠ **And neither had a `cron.job` row**, so both were driven by something a sandbox cannot see
(cron-job.org, a GHA workflow, the Task Scheduler). ⛔ Which makes "re-enable it" the wrong call from
here: **re-enabling a schedule someone deliberately removed is the mirror image of leaving a broken
one dead**, and nothing visible from this side distinguishes them.


### The completed sweep: 14 quiet pipeline names → **2 real items**

Ran the pre-flight above across all 70 `app/api/cron/**/route.ts` files (52 distinct pipeline names)
on 2026-09-02. Fourteen had no runs. After triage:

- 🚨 **`wallet-username-resolver`** — genuinely stopped, `wallet_usernames` frozen at the same instant. ✅ **Its QUEUE is drained again since 2026-09-29, by a different lane — the route is still NOT re-enabled** (per the ⛔ above): pg_cron `rpc-member-wallet-usernames-atlas` (`resolve_member_wallet_usernames_via_atlas`, every 10 min, pipeline `member-wallet-usernames-atlas`) sends ONE Atlas `SearchUserProfiles {flow_addresses}` request per tick — member wallets first, and on the :08/:38 ticks only, the first 25 of `wallet_usernames_unresolved()` (1,443 queued that night; building the queue costs ~2.5 s / ~27k buffers per call, hence twice an hour). Each tick collects the previous tick's response (two-phase over pg_net); a non-200 writes nothing and logs `ok=false`; `extra.leg` names the queue served.
- ⚠ **`cadence-payer-balance-check`** — a monitoring gap: nothing watches the payer wallet balance.
- ✅ **The other 12 are fine, across SEVEN distinct causes:** dead upstream marketplace (×2), closed
  collection market, redundant producer switched off, **renamed driver (×3)**, feature-flag disabled
  (×2), retired data lane, static 4-row table, and **my own extraction artifacts (×2)**.

⭐ **≈86% false alarms, and the same rate in both halves of the list.** A "N pipelines have no runs"
list is a **reading list**, never a findings list — same precision ceiling as the static query-shape
scan (15 of 19 refuted the same day). Neither became a guard, for the same reason: at that rate a
guard is suppressed within a week and then reads as coverage.

### The two discriminators that did all the work

Neither requires understanding what the pipeline does:

1. **Query the table the pipeline WRITES.** Frozen at the last logged run → stopped. Current → the
   driver was renamed. This settled 5 of 7 in the "ran then stopped" group.
2. **Read the route's actual `log_pipeline_run` call.** ⚠ **The pipeline name often does not match
   the directory name** — `app/api/cron/sync-sales-ingest-dune/` logs as `sales-ingest-dune`, and
   `app/api/cron/sales-serial-backfill/` logs as `sales-serial-backfill-trigger` while the *edge
   function* logs the real work as `sales-serial-backfill`. Two of the fourteen were my own
   extraction artifacts because of exactly this.

⚠ **"Renamed driver" was the single most common real cause (3 of 12).** Assume it before assuming a
defect: `refresh-cross-collection` → `cross-collection-deals-mv`, `sales-serial-backfill-trigger` →
`sales-serial-backfill`, `compute-laliga-pack-ev` → `compute-golazos-pack-ev`.

## Sentinel acknowledgements — a critical that is KNOWN and OWNED reads warn, never ok (2026-09-03)

`sentinel_threshold_config` carries `ack_reason` + `ack_expires_at` (pair CHECK: half an ack is no ack). After evaluation, `/api/sentinel` downgrades a **critical** check with an UNEXPIRED ack to **warn** and prefixes its detail with `[ACKNOWLEDGED until <date> — <reason>]`; an EXPIRED ack leaves the check critical and prefixes `[ACK EXPIRED <date> — <reason>]`, so the red comes back on its own and a reader can tell "it came back" from "nobody looked". An ack never touches a warn or ok check, and never reaches ok — it says "known and owned", not "fine". ⛔ It is NOT `enabled = false` (permanent, silent, no reason) and NOT a `crit_at` change; both silence a true signal, and the 08-31 inbox filing measured why. **The DECISION to ack a red is Trevor's**, taken 2026-09-03 for `Detector Health (GitHub Actions)` (edge-fn-drift red for functions only an operator can move) with expiry 2026-10-03T07:00Z. When it re-surfaces: set the `*_GATE_KEY` secrets (known-issues #23/#25, R64) or re-ack with a fresh date AND reason.

⚠ A failed read of that table is a visible `Threshold Config` warn arm naming the error and stating that no override and no ack was applied (R86). Before 2026-09-03 the same failure fell every check back to its hardcoded threshold with a report identical to a healthy one.

## 🚨 A QUEUE WALK THAT STARTS AT THE TOP OF WHAT IT RESOLVES COMPOUNDS — three instances in one day (2026-09-07), each caught by the tick's own `duration_ms`

The shape: a pg_cron lane selects "the next N rows that still need work" from the top of an ordered queue. Every row it resolves stays at the top of that order, so every later tick re-examines everything it has already done to reach the first row that still needs work. The cost grows with the lane's own success and is invisible at ship (the top is all unresolved).

1. **The Atlas edition-verify dispatcher** (`20260907024130` → fix `20260907055104`): a `NOT EXISTS` on a computed key against the never-pruned requests table planned as a per-candidate Seq Scan — 13,884 scans / 2.5 s / 306K buffers per tick after four hours. Fix: read the in-flight set ONCE into a `MATERIALIZED` CTE + a partial index on the in-flight rows.
2. **The chain hydrator's dispatcher** (`20260907153117` → fix `20260907211915`): "newest pack pulls without a `moments` row" re-examined the 11,135 newest queue rows every tick six hours in (8,656 already named, 1,839 already asked) — 69K buffers from 4.6K at ship. Fix: a `<acquired_date>|<nft_id>` cursor in `backfill_state`, a page of 3,000 INDEX rows per tick, the filters applied to the page, wrap at the end.
3. **The wmc hydrator's page** (`20260907051909` → fix `20260907213736`): "the next 5,000 rows WITHOUT a `moments` row" — fine with a backlog, unbounded at convergence (a pass from the top walks the whole 640K-row index probing `moments` to find fewer than 5,000, wraps, repeats next tick). Fix: the page is the next 15,000 index rows named or not; the `moments` check is applied to the page.

**And the second-order trap (`20260907214240`):** a page held in a TEMP table has no index and no statistics, so a set-form query over it (`WHERE NOT EXISTS … ×5 ORDER BY … LIMIT 80`) probes every exclusion table for every page row and sorts the survivors BEFORE the LIMIT can apply — 39K buffers, 5.5 s. Walk the page in cursor order in plpgsql (`FOR r IN … ORDER BY … LOOP CONTINUE WHEN EXISTS (…) … EXIT WHEN v_n >= p_max`) — ~5 probes per row examined, exit at the 80th candidate, 1.0 s.

**Rules:** a queue walk pages a BOUNDED slice of the INDEX behind a cursor and applies its filters to the page; a temp-table page is walked row by row; read `EXPLAIN (ANALYZE, BUFFERS)` of the candidate query at ship AND after the first few hours — the tick's `extra.duration_ms` is the instrument that caught all three. Sibling rule from the same day: **a new pg_net lane is wired into `check_edge_fn_http_failures()` (the 4xx arm) by request_id in the migration that creates it**, or its designed non-200s page as an unknown edge-function failure two hours later (`20260907162237`); a session's own pg_net probes are recorded as `__probe__` rows in `topshot_atlas_market_requests` the moment they are sent. Also: **Atlas addresses carry no `0x`** — `flow_addr_0x()` normalises them (`20260907233849`).

---

## Displaced from CLAUDE.md 2026-09-09 (verbatim) — the `after()` / `maxDuration` bullet

⭐ **Why it moved:** CLAUDE.md's header requires a new durable rule to DISPLACE one rather than spend
headroom, and 2026-09-09 added two — the partitioned-unique-index trap (#68) and "a metric's definition
lives in code". This bullet's RULE stays in CLAUDE.md; only its cases moved, and this file already
carries the measurement they came from (§ `drain-fmv-cold-tail`, `npm run pipelines:kills`, the 125/172
kill census). Nothing was deleted.

> - Fire-and-forget >30s: `after(runX())` from `next/server`, return `{status: accepted}`. ⚠ Any
>   `after()` route needs an **invocation heartbeat written BEFORE the work** (separate
>   `<pipeline>-heartbeat` name), because **`try/catch` CANNOT catch a `maxDuration` kill** — without it
>   a killed tick is indistinguishable from a cron that never fired. Read kills by CORRELATION
>   (heartbeat, no terminal row), never a `finally`. ⚠ **A kill is ABSENT from `pipeline_runs_daily`,
>   not a failure row**, so that rollup reads a perfect record while a job dies nightly.
>   `npm run pipelines:kills` classifies it (now also against each route's OWN wall); a marker row's
>   `rows_*` must be **NULL, not 0**. ⚠ **Bound every `fetch` inside one** — no default timeout.

## Displaced from CLAUDE.md 2026-09-09 (verbatim) — the null-instrument bullet's CASES

⭐ Same reason as above; the rule stays in CLAUDE.md, its worked cases live here.

> - ⚠ **`rows_written = 0` is a null instrument with three incompatible meanings** (correct-and-broken,
>   wrong-and-healthy, correct-and-failing) and `ok = false` is overloaded the same way. Read `extra`
>   and `last_error`; never retire a pipeline on `rows_written`. ⚠ **An IDENTICAL `rows_written` across
>   a success and a failure is a stale cache being rewritten, not health** (`ownership-sync-dune`).
>   Measure the OUTCOME table, not the self-report. ⚠ **`extra.<step>=0` is the SAME null instrument
>   one level down** — pair every per-step count with an `_error` field.

## 🚨 A SILENCE DETECTOR CANNOT SEE A CADENCE COLLAPSE — it is a blind spot BY CONSTRUCTION, and it cost two days across nine lanes (2026-09-11)

Nine lanes — including both **user-facing alert-delivery** lanes — ran at **8 ticks/day against
96–2,016** for two days, and **three instruments stayed green the whole time**. None of them was
broken; the gap is in what they measure:

| instrument | what it actually asserts | why it is silent here |
|---|---|---|
| `cron_silent` / `detect_stalled_pipelines()` | time since the last run > **1,800 min (30 h)** | a lane ticking every **177 min** is never 30 h silent |
| `pipeline_runs.ok` | *this tick* succeeded | every one of the 8 ticks genuinely succeeded |
| the GHA dead-lane backstop | nothing — deliberately badge-less so it cannot compete with the real alarm | its firing is not a signal |

⭐ **So "is it alive?" and "is it running as often as it should?" are different questions, and only
the first one was instrumented.** Liveness is a floor test; cadence is a rate test. **A lane at
1/12th cadence is, to a liveness arm, a healthy lane.**

✅ **The arm that closes it: `check_pipeline_cadence_collapse()`** (migration `20260912054710`) —
observed runs in a trailing window against each lane's **own trailing median runs/day** from
`pipeline_runs_daily`. ⭐ **No hand-maintained table of expected cadences**: a lane's normal is its
own history, so a new lane is covered the day it has a baseline and a retuned one re-baselines
itself.

⭐ **The thresholds are MEASURED.** Over all **100** lanes with a baseline ≥ 24 runs/day the
observed/baseline ratio on a **12-hour** window separates with **nothing in between**: collapsed
**0.000** (×4, fully stopped) and **0.028–0.111** (×12); healthy **0.625** (lowest), then 0.682,
0.696, 0.766, bulk **0.92–1.05**. `ratio = 0.40` has **1.56×** margin to the lowest healthy lane.
⚠ **A 6-hour window was measured and rejected** — it puts two healthy 32/day lanes at exactly
**0.500**, i.e. jitter on a half-hourly lane.

⭐⭐ **SPLIT `degraded` FROM `stopped`, or the arm is unshippable.** `degraded` (still ticking,
under the ratio) is the class no existing instrument can see. `stopped` (zero runs) is **already**
the silence arm's case once its 30 h elapses. Merging them makes the new arm fire on every
long-retired lane — four of them here — which is the **permanently-red-instrument trap (#25)** and
would have forced a curated suppression list. **The split removes the need for one entirely.**

⚠ **THE BASELINE MUST EXCLUDE THE RECENT DAYS, and this is the property most likely to be
"simplified" away.** A trailing baseline that includes the collapse **decays toward it**: the
ratio climbs back to 1.0 and the arm goes quiet while the lane is still broken — the
reassuring-direction drift this estate already records for trailing-window rates. The cost is a
**~17-day memory** at the defaults, which is stated in the function's comment and **published as
`baseline_window`** rather than left implicit. ⚠ The same exclusion also dodges a second trap:
`pipeline_runs_daily` is refreshed **six-hourly**, so today's row is partial and would understate
every lane.

⚠ **Shipped UNWIRED on purpose.** It would fire immediately for the nine lanes whose
cron-job.org entries are disabled (**#76**) and stay red until an operator re-enables them. Wire
it to the sentinel **after** that, when a red means something new — and note the general rule:
**an arm that is correct today but will be red for a week is, at a glance, indistinguishable from
a broken arm.**

### 🚨 THE ARM'S FIRST FALSE-POSITIVE CLASS, found by using it the same night: `pipeline_runs` IS NOT A RECORD OF EXECUTION

Two of the twelve `degraded` entries on the first live call — **`refresh_wmc_fmv_changed`** and
**`refresh_wmc_fmv_drift_active`** — are **logging artifacts, not collapsed work.**

⭐ **Measured:** `refresh_wmc_fmv_changed` has its own pg_cron job — **jobid 303
`rpc-refresh-wmc-fmv-changed`, `7-57/10 * * * *`, ACTIVE, 144 runs in 24 h, avg 188 s** — and it is
simultaneously the estate's **#1 disk consumer** (1,816 GB of `shared_blks_read` over the 31-day
`pg_stat_statements` window, 7.4 % of all disk reads, 207 h of execution). **The work never
stopped.** What collapsed is the *other* caller: the seven `pipeline_runs` rows in 24 h land at
**07:30 · 12:22 · 16:40 · 19:18 · 21:49 · 23:45 · 02:31Z** — the GHA backstop's tick times exactly —
so the table is recording the route-driven path and is **blind to 95 % of the function's executions.**

⛔ **So the arm's statement is TRUE and the inference a reader draws is FALSE.** It says *"logged
runs fell to 8/day against a 96/day baseline"*; the reader hears *"the work stopped"*. **A rate arm
over `pipeline_runs` measures the LOGGER, not the lane** — whenever a pipeline name is shared
between a route that logs and a pg_cron job that does not, a collapse of the logging path is
indistinguishable from a collapse of the work.

**Before acting on any `degraded` entry, spend one query:**

```sql
select j.jobid, j.jobname, j.schedule, j.active,
       (select count(*) from cron.job_run_details d
         where d.jobid = j.jobid and d.start_time > now() - interval '24 hours') as runs_24h
from cron.job j where j.command ilike '%<function or route name>%';
```

A row here with a healthy `runs_24h` means the lane is alive and only its logging collapsed.
⚠ **A NULL result is not proof of the opposite** — `cron.job.command` only sees what the job calls
DIRECTLY, so a function invoked *inside* another job's body matches nothing. That is the state of
`refresh_wmc_fmv_drift_active`: same 8/day logged pattern, **no matching `cron.job` row, and
therefore UNRESOLVED rather than confirmed either way.** Say so instead of guessing.

⚠ **The same blindness has a second victim worth knowing about: `atlas_editions_drain()` shows
5,721 MCP-issued calls and 918 GB of disk reads in the same window** (`-- source: POST /mcp`), a
consumer no pipeline table sees at all, alongside its own pg_cron job (jobid 449, every 2 min).
**"What ran" and "what got logged" are different questions everywhere in this estate.**

## ⭐ THE CONSTANT-FIELD DETECTOR — finding a telemetry number that cannot vary (2026-09-12)

`rows_written = 0` being a null instrument is already in CLAUDE.md. **This is the generalisation: any numeric key in `pipeline_runs.extra` that never moves across runs is a candidate non-measurement** — and two were found this way on 2026-09-12 (`dist_resolved` in #72, a `RETURNING` flag counting rows that already had the value; `blended` / `ask_proxy` in #86, literal `const … = 0` left behind by a path deleted in May).

```sql
-- numeric extra keys that barely vary. `pipeline_runs` is ~73 h; swap to
-- `pipeline_runs_daily.extra_num_sums` for an indefinite baseline.
with kv as (
  select r.pipeline, e.key, (e.value)::numeric as val
  from public.pipeline_runs r
  cross join lateral jsonb_each(r.extra) e
  where r.started_at > now() - interval '48 hours'
    and r.extra is not null
    and jsonb_typeof(e.value) = 'number'
), agg as (
  select pipeline, key, count(*) as runs, count(distinct val) as distinct_vals,
         min(val) as lo, max(val) as hi
  from kv group by 1,2
)
select * from agg where runs >= 20 and distinct_vals <= 3 order by runs desc;
```

⚠ **Three refinements it needs, each learned by getting it wrong first:**

1. ⛔ **Do NOT filter `mean > 0`.** The most interesting null instrument is pinned at **zero**, and the first pass excluded exactly those. Run it once for `hi = 0` and once for `distinct_vals <= 3`.
2. ⚠ **Separate SETTINGS from MEASUREMENTS, by name.** Most constant keys are configuration echoed into the payload and are *supposed* to be constant: `batch_size`, `page_size`, `edition_limit`, `spork_floor`, `chain_id`, `soft_deadline_ms`, `stale_ceiling_min`, `min_gap_seconds`, `target_end_block`, `resolver_version`, `sync_round_trip_cap_*`. **These are noise, not findings.**
3. ⚠ **Separate "zero is the good outcome" from "zero means dead."** `failed`, `decode_failures`, `page_errors`, `blocked_insert_vanished`, `*_skipped` at zero is **health**. `*_enriched`, `*_hydrated`, `resolved_*`, `*_filtered_in`, `blended`, `ask_proxy` at zero is a **dead leg**. The suffix carries it.

⚠ **And a false lead it produced, worth knowing before you follow one:** the two dead `fmv-recalc` fields were also the only two with **no paired `_error` field**, while every leg that has one fires sometimes — a tidy correlation pointing at *"they fail silently"*, which is this repo's own `_error`-pairing rule. **It was wrong; they never ran at all.** ⛔ **A correlation that flatters an existing rule is exactly the one to check against the source before filing.**

⛔ **NOT shipped as a permanent arm.** Without a curated suppression list for (2) it is permanently noisy, and #25 records what a permanently-red instrument costs. **Re-run by hand.** ⚠ Yield so far, stated honestly: **two instances, both fixed** — a real class, but a small one.

## Displaced from CLAUDE.md, 2026-09-19 (VERBATIM)

The memory file reached its 40,000-character limit; these two bullets moved here **whole**
rather than being shortened. Nothing was deleted — CLAUDE.md keeps a one-line pointer to
each. ⚠ **The ONE deviation from verbatim: the trailing pointers.** In CLAUDE.md they
linked HERE; from inside this file they are self-links, so they now read `(this file)`. ⚠ Every figure is a DATED SAMPLE; re-derive before quoting.

### The compounding queue walk

- ⚠ **A queue walk that starts at the top of what it resolves COMPOUNDS** (three in one day, 09-07): page a BOUNDED slice of the INDEX behind a cursor, filter the page, walk a temp-table page row-by-row (no stats → every filter on every row before its LIMIT). Wire a new pg_net lane into the 4xx arm in its creating migration. (this file)

### `rows_written = 0` is a null instrument

- ⚠ **`rows_written = 0` is a null instrument with three incompatible meanings, `ok = false` is overloaded the same way, and `extra.<step>=0` is the same trap one level down.** Read `extra` and `last_error`, pair every per-step count with an `_error` field, and **measure the OUTCOME table, not the self-report** — never retire a pipeline on `rows_written`. Cases: (this file)

---

## The sentinel starves the END of its own arm list (2026-09-19)

The sweep bounds itself with ONE wall budget (`app/api/sentinel/route.ts`): when the 140 s
query budget is spent, every remaining arm is REFUSED before its request leaves the process
and reports INCONCLUSIVE. That rule is correct and earned — it replaced a 180 s Vercel kill
that wrote nothing anywhere.

🚨 **What nothing accounted for is that arm order was FIXED, so refusal was not a lottery.**
Across the 83 sweeps then in retention (09-16 12:04 → 09-19 11:09 PT) refusals landed on a
contiguous tail and nowhere else:

| arm | refused | rate |
|---|---|---|
| `pg_net Dispatch` | 25 / 83 | 30.1% |
| `Ops Probe Cost` | 25 / 83 | 30.1% |
| `Wall Kills (24h)` | 20 / 83 | 24.1% |
| `Cadence Collapse` | 6 / 83 | 7.2% |
| `Zero-Yield Lanes` | 4 / 83 | 4.8% |
| `Alert Delivery` | 4 / 83 | 4.8% |
| **every arm above that block** | **0 / 83** | **0%** |

`Measurement Blackout` reports how MANY arms were blind on a sweep — the population fact it
was built for — and **nothing said the blind set was the same set every time.**

**Fix:** `lib/sentinel/tail-rotation.ts`. The five rotatable tail arms are thunks run in a
rotating order and recorded back in CANONICAL order, so execution order moves and the report
does not (findings also truncate at `SENTINEL_MAX_FINDINGS`, so letting execution order reach
that would silently decide which findings survive into the durable row).

⚠ **Rotation buys NO budget and is not claimed to.** The same number of arms are refused;
over n sweeps each arm holds each position once, so no single arm is always the blind one.

⛔ **`Ops Probe Cost` is deliberately NOT rotated and KEEPS its ~30% refusal rate.** Its
contract pins it last — it reads `pg_stat_statements` for the arms above it, so an earlier
slot makes its reading a sweep stale. Trading a measured blind spot for a silently wrong
number is the worse defect. Stated as a known cost; the lever is a cheaper sweep or a
dedicated reserve, neither of which that change was.

### The durable row could not reproduce its own blindness verdict

`isBlind()` takes a `didEvaluate` override — it exists because an arm that successfully reads
SOMEONE ELSE'S timeout was being scored as having timed out itself — and that field lived
only in memory. `buildSentinelFindings` kept the detail text and dropped it.

📏 Measured over the same 83 sweeps: re-deriving blindness from the stored text scores
`Trust Health` blind on **38 of 83** sweeps and `Pipeline Success Coverage` on **24** — both
arms that evaluated fine and were quoting somebody else's error. The error runs one way:
over-count. Findings now carry `blind` and `refused`, ⚠ **computed from the RAW detail BEFORE
the clamp** (the clamp removes the MIDDLE, so classifying clamped text loses a signature in a
long detail).

⭐ **Only `refused` re-derives soundly from stored text**, because no arm can inherit
`sentinel wall budget spent` from an upstream error.

## `cadence_exempt_lanes` — and the retraction that proves how to use it

`public.cadence_exempt_lanes` suppresses lanes from `check_pipeline_cadence_collapse()`
SCORING (never from `inspected`). Every row must carry a `reason`, an `evidence` string
(CHECK ≥30 chars each) and a `review_by`. ⛔ **Past `review_by` a row STOPS SUPPRESSING and
the payload names it** — fail-loud, because an exemption nobody re-examines is the
filed-decision-nobody-rechecks shape. Suppression is reported on every verdict including
`ok`, and a lapsed exemption floors the arm at `warn` on its own.

⭐ **2026-11-23 re-read — still do NOT exempt `wallet-backfill*`.** The arm went CRITICAL 1:44–3:04 AM PT (seven lanes at 38–39 % of baseline) and cleared by 4:04 AM on its own. Cause: the lane runs in BATCH BURSTS (11-22 PT: 118 runs at noon, 79 at 1 PM, then 0 from 6 PM to 1 AM), so a 12 h window ending at ~3 AM sat mostly on the quiet stretch. The daily series has no step (11-02..11-22: 331–578/day, 450 on 11-22), so it is a window artifact, not a level change and not demand loss. A short overnight CRITICAL that self-clears is the cost of keeping the arm honest; a row here would hide a real collapse of this family. Slow runs (~265 s) in the same family are a 10k-moment wallet walked in resumable passes (`terminated_reason:"timeout"`, `skipped_cached` climbing each pass, 0 chunk errors) — working as designed.

🚨 **Its first use was WRONG and was retracted 40 minutes later — read this before adding a
row.** Seven `wallet-backfill*` lanes were exempted on the evidence that their run count is
demand-driven (trigger is `/api/public/queue-wallet`, no pg_cron job writes them). The
24-day series refutes it:

```
08-26..09-12   320 446 471 616 375 571 536 500 568 569 569 516 517 624 487 582 621
09-13          433   <- change point
09-14..09-18   322 273 321 313 312   <- a tight plateau
```

⭐ **Demand does not settle onto 313/312/321.** That is a dated STEP from the deliberate
2026-09-13 backstop-drift ship (`SEED_REFRESH_BACKSTOP_FRESH_HOURS`). The 72 h window used to
justify the exemption sat ENTIRELY AFTER the change point, so it could not tell a step from
a level.

⭐⭐ **And another session had already diagnosed it and acked the arm to 2026-10-01 — a date
that is exactly calibrated, not arbitrary.** The baseline window is
`current_date-17 .. current_date-3`, so it goes fully post-change on precisely 2026-10-01:
**the reading corrects itself on the day the ack expires.** The ack text was sitting in the
arm's own `detail` on every sweep and was not read before a fix was built for what it already
covered.

⛔ Keeping the row would have been WORSE THAN NOTHING: suppressing until 2026-12-19 something
that resolves on 10-01, replacing a VISIBLE ack with a silent `ok`, and masking any genuine
wallet-backfill collapse in between. The mechanism is kept and now sits at a **population of
zero**, which its tests prove is safe (migrations `20260919202050`/`202105`/`202147`,
retraction `20260919210201`).

---

## Displaced from CLAUDE.md — 2026-09-20 (verbatim)

Moved here to make room for cross-cutting rules under the 40,000-character memory-file limit. **Nothing was edited — these are the exact CLAUDE.md lines.**

- ⛔ **A DISCOVERY mechanism must never double as the REFRESH list.** Panini's scroll was also its refresh list: **1,265 of 5,072 editions went 45+ days unwalked under 2,103 runs, 0 fails.** Refresh reads your OWN catalogue: [panini](../strategy/panini-go-live-2026-09-19.md).
- ⚠ **An ELIGIBILITY count is not a GAIN count** — they differ by the share ALREADY in the target state: a lever sized at 173 rows moved **54** — 119 were already MEDIUM (+2.8 pts → +0.9). **Ask what would CHANGE, not what the rule would fire on.** ⚠ **A shed schedule (6/day for 72) is a defect only if the lane is BACKLOG-BOUND — measure `rows_written × deliveries` against the backlog first** (#124).

---

## Cadence, budget and the launcher minute — jobid 466, worked end to end (2026-09-20)

**Three separate things had to be right, and fixing them one at a time each looked like a failure.** Recording the whole sequence because each step on its own is a misleading data point.

### The starting measurement (and how it went stale under me)

`rpc-ts-listings-atlas-sync` (jobid 466, `atlas_listing_verify_tick(2)`) measured over 24 h:
- 717 ticks, 453 ok, **261 killed at the 120 s statement timeout (36 %)**
- **12.5 DB-hours/day** burned across this lane and the All Day resolver on ticks that hit the wall and **rolled back writing nothing**
- **longest stretch with no successful tick: 99 minutes**, on a lane scheduled every 2 minutes

⚠ **`p_max=2` was never the lever.** It bounds ONE of the tick's SIX steps (`atlas_listing_verify_dispatch`); `atlas_edition_verify_settle`, `sync_ts_listings_from_atlas`, `sync_cached_listings_from_atlas`, `sync_edition_offers_from_atlas` and `atlas_edition_verify_dispatch(4)` are all unbounded by it.

⚠ **Two wrong leads, recorded so nobody re-chases them:** it is NOT a differential-upsert probe (both sync functions already carry the R101 v2 delta-first rewrite), and `sync_cached_listings_from_atlas` is NOT "18× cheaper than its sibling" — it **reuses the `_open24` temp table** the sibling just built.

🚨 **By the time the cadence fix shipped, the 36 % was 100 %.** The lane had entered a different regime at ~09:04 and I did not re-check. **Re-test a premise immediately before acting on it, not when it was filed.**

### Failure 1 — a tick that cannot FINISH

Every tick from 09:34 was `ok=false` at 120 s. The records showed the sync step **completing and computing a real delta** — 576 inserted, 118 updated, 1,840 deleted — and the tick then dying in a later step. **The whole tick is one transaction, so that delta rolled back every single time.** `ts_listings.max(ingested_at)` sat frozen at 09:01 PT for 92 minutes while the upstream was two minutes fresh (59,181 open rows in `topshot_atlas_market_events`).

⛔ **AND IT IS DEGENERATE.** The delta is computed against the frozen table, so every minute frozen makes the delta bigger and the sync slower — measured **6.7 s → 75 s → 95 s → 101 s → 107 s**. It accelerates away; it does not recover by waiting.

**⚠ CADENCE AND BUDGET ARE ONE DECISION. No cadence fixes a tick that cannot finish.** Fix: 120 s → **240 s** (`20260920175200`), which fits inside the `*/5` spacing (300 s) so ticks still cannot overlap. The prefix form is required — `SET statement_timeout` INSIDE a function is inert under pg_cron.

### Failure 2 — the launcher minute

The first two ticks under the new budget were **both lost to `job startup timeout`**, so the budget fix was not even exercised. Whole minutes where nothing starts:

```
10:25  4 startup timeouts, 1 ok
10:26  8 startup timeouts, 0 ok
10:30  8 startup timeouts, 0 ok
```

**`*/5` had put the job on minutes 0,5,10,…,55 — every one a multiple of five, where the most jobs fire at once.** Measured over 12 h, all jobs, by minute mod 5:

| minute mod 5 | runs | startup timeouts | blackout rate |
|---|---|---|---|
| **0** | 863 | 79 | **9.15 %** ← where `*/5` puts you |
| **1** | 926 | 53 | **5.72 %** ← best |
| 2 | 1226 | 109 | 8.89 % |
| 3 | 946 | 61 | 6.45 % |
| 4 | 958 | 61 | 6.37 % |

⭐ **A one-minute shift buys a 37 % reduction in blackout probability, free.** This is the minute-level analogue of the hour rule (hours divisible by 6 carry ~2× the load).

⚠ **`≡1 mod 5` was also the ONLY offset that kept the job's diagnostic alive.** The tick samples its two ~400k-row diagnostic counts on `minute % 30 < 2` → minutes 0, 1, 30, 31. `1-56/5` fires on 1, 6, …, 56, hitting 1 and 31. **`2-57/5` or `3-58/5` would have silently killed the sampling forever**, and the tick would have published `unmapped: null` on every run with nothing to say why. **Check what a slot move does to any clock-derived sampling INSIDE the job before moving it.**

### Outcome

`20260920180500` → `1-56/5`, 240 s budget, jobid preserved. First tick at **10:36 PT: `ok=true`, 147 s** (would have died at 120 s), committing **598 inserted / 118 updated / 2,435 deleted**. `ts_listings` un-froze: **92 minutes stale → 7 minutes**, 58,513 rows.

---

## jobid 464 — run the #124 test BEFORE choosing a direction (2026-09-20)

`rpc-allday-unmapped-atlas-resolver` was killing 37 % of ticks. The instinct is to shed the schedule or cut items. **Both would have been backwards**, and the function's own log said so:

- `open_unresolved` **17,529 → 16,842 over 13 h = −53/h**, i.e. ~13 days to clear ⇒ **backlog-bound**
- only **65 of ~168 expected ticks logged (39 %)** — it logs unconditionally on success, so the missing 61 % were wall-kills

**Where the budget went — not the probes.** The final `open_unresolved` count is **purely diagnostic** and measured **33,105 ms / 31,413 buffers**, scanning 74,219 rows to keep 16,800. 33 s of a 120 s budget, ~12× an hour, for a stock that moves by tens per hour. Fixed by SAMPLING it (`minute % 30 < 5` → minutes 4 and 34), publishing **NULL never 0**, with `diag_sampled` stating which — the precedent `sync_ts_listings_from_atlas` already set.

⚠ **That prediction was WRONG and its own falsifier caught it**: the next two unsampled ticks (`diag_sampled: false`) still died at 120 s.

⭐ **What found the real cause was the R118 handler shipped in the SAME migration.** The killed ticks began recording `mapped_from_events: 10, probes_dispatched: 0` — leg 1 completes, leg 2 dies. Before it, they logged nothing at all. **A recording fix pays for itself even when the performance fix beside it is wrong; ship them together.**

Real causes, both in leg 2's candidate query (see database.md for the plan detail): an unindexed `NOT EXISTS` on a computed key, and a table that had **never been vacuumed**. After both: the 10:19 PT tick **succeeded in 73.9 s with 10 probes dispatched**, against three consecutive 120 s kills immediately before.

---

## A sweep's capacity is arithmetic, and a sweep keyed to a PROXY population never covers the real one (2026-09-20)

Two failure modes found in one pass, on two sweeps that both look healthy from every instrument that exists. **In both, every row still reports a completed refresh — just an ever-older one.** Neither has an alarm on the crossing.

### 1. Capacity — `N ≥ population ÷ staleness_hours`

`sweep_saved_wallet_pack_syncs(p_limit)` (jobid 510, `17 * * * *`) re-syncs any saved wallet whose last completed walk is **older than 3 h**, `p_limit` wallets per hourly tick.

Steady state therefore needs **wallets_becoming_stale_per_hour ≤ p_limit**, i.e. `N / 3 ≤ p_limit`:

| p_limit | ceiling (saved wallets) |
|---|---|
| 10 | **30** |
| 15 | **45** |

Measured 2026-09-20: **27 saved wallets against a ceiling of 30.** Four short, with nothing watching it. Raised to 15 the same day (ceiling 45). ⭐ **It is headroom, not a fix — every one of the 27 was inside 3 h when measured.**

⚠ **The crossing is SILENT and reads as health.** Past the ceiling the sweep does not error, does not fall behind visibly, and does not empty a queue — it simply hands out slots slower than wallets go stale, and the oldest wallets drift. `pack_wallet_sync.completed_at` is non-NULL for all of them the whole time. **Write the arithmetic down next to the limit, because no instrument derives it for you.**

### 2. ⛔ Population — the moments sweep reads `seeded_wallets`, not `saved_wallets`

`wallet_moments_cache` ownership is re-verified only by a wallet re-scan that stamps `wallet_backfill_state.last_scanned_at`. The only thing that schedules those is `app/api/seed-wallet-refresh/route.ts` (4 cron-job.org cohorts every 6 h, `.github/workflows/wallet-backfill-backstop.yml` behind it), and **it selects cohorts from `seeded_wallets` (`seeded_wallets.id % N = K`). It never reads `saved_wallets`.**

So a user's moments are re-verified **only if their wallet also happens to be a seeded demo/benchmark wallet.** Measured across all 27 saved wallets, 135 (wallet, collection) pairs:

| population | wallets | pairs | `last_scanned_at` age |
|---|---|---|---|
| saved **and** seeded → swept | 22 | 110 | **0.2 – 0.7 days** |
| saved, **not** seeded → never swept | 5 | 25 | **5.9 – 42.9 days** |

⭐ **The ranges do not overlap, and 5 wallets × 5 collections is exactly the 25 stale pairs.** Membership of `seeded_wallets` fully determines whether a user's moments are re-verified — there is no third explanation left to test.

⛔ **This is strictly worse than a capacity ceiling and no amount of capacity fixes it.** The pack sweep was keyed to the right set and merely too small. This one is keyed to a **demo population**, and **every genuinely new user arrives saved-but-not-seeded** — so the unswept share grows toward 100 %. It is 19 % today only because most current saved wallets were seeded first.

✅ **RESOLVED the same day, by the session that owned the lane** — `defc1d55e` adds a saved-wallet sweep riding the four existing cron cohorts, excluding wallets an ACTIVE seeded row already walks, so the marginal load is `|saved \ seeded|` only (5 wallets) and `STALE_HOURS` bounds the steady-state rate to about **+1 %** of the ~2,540 walks/day the seeded herd already runs. **Verified by OUTCOME, not by merge:** `check_wmc_ownership_freshness()` saved-wallet stale pairs went **5 → 0** (worst was 42.9 days).

⭐ **Filing it with a measurement rather than shipping it was the right call** — it was fixed properly, by the lane's owner, and sized to the exact population the measurement named. ⚠ **But the cost premise quoted below has since EXPIRED:** it was declined because the instance sat at **93 % of Supabase Small's 22 MB/s baseline**, on a backstop measured **73.1 % killed (n=788)** — and compute moved to **LARGE the same day** (79 MB/s / 3,600 IOPS). **Any pre-2026-09-20 finding whose reason-not-to-act is the 22 MB/s floor needs re-deriving, not re-reading.** **Falsifier:** if a saved-but-not-seeded wallet's `last_scanned_at` ever advances without someone visiting it (the three on-demand callers are `app/api/profile/resolve-and-associate`, `app/api/public/queue-wallet`, `lib/allow-list/prewarm.ts`), the population claim is wrong.

### The generalised rule

> **A sweep has two independent ways to under-cover, and both report success: too few slots per tick for the population (arithmetic), and the wrong population entirely (a proxy set that coincides today). Check the SET the sweep enumerates, then check the RATE against it.**

---

## ⚠ A page-dedup guard that does not test IN-FLIGHT hangs the walk it protects (2026-09-20 — FIXED same day)

`collect_pack_nft_identity` decides whether to dispatch a wallet's next page with:

```sql
ELSIF NOT EXISTS (SELECT 1 FROM pack_nft_identity_requests d
                    WHERE d.kind = 'wallet' AND d.wallet = r.wallet
                      AND d.after_cursor = <endCursor>
                      AND d.dispatched_at > now() - interval '2 hours')
```

…else it falls through to *"the next page is already in flight; the sync stays open"*. That arm was added 2026-09-19 to stop **premature completion** (6 wallets read "confirmed (700 packs)" while page 6 was still on the wire) and it fixed that correctly.

⛔ **But it matches on `dispatched_at` alone — never on whether the request is still UNCOLLECTED.** A request from a *previous* cycle, long since collected, suppresses the *current* cycle's dispatch. Nothing will ever complete that sync, because the row it is waiting on is already done.

**Observed 2026-09-20 on `0xd0a99bf6d6c93396`:** a forced re-sync at 10:25 PT collected page 1, derived an `endCursor` identical to the previous cycle's page-2 request dispatched at **09:18 PT** — inside the 2 h window — so no page 3 was dispatched and `completed_at` stayed NULL with `uncollected_requests = 0`.

⭐ **Why it recurs rather than being a one-off:** the cursor is **stable across cycles while holdings are stable** (`ce68d6d1` for days on this wallet). Any multi-page wallet re-synced inside 2 h can collide with its own previous chain. A force-sweep of all wallets ~68 min after the hourly sweep is exactly the shape that triggers it.

**Severity is low and bounded:** it **self-heals** — `sweep_saved_wallet_pack_syncs` re-requests any wallet with `completed_at IS NULL AND requested_at < now() - interval '2 hours'` — and it corrupts nothing, because `last_clean_sync_at` is preserved across the re-dispatch, so the read guard keeps using the last clean walk (`no_floor = 0`, `check_wallet_pack_sync_floor_drift() = []` throughout). Cost is one wasted cycle and up to ~2 h extra staleness.

✅ **FIXED the same day** — `20260920185051_audit_20260920_pack_page_dedup_tests_in_flight_not_merely_dispatched` adds `AND d.collected_at IS NULL`. It still suppresses a genuinely in-flight page (the case the 09-19 arm exists for) and stops suppressing on an already-collected one, which can never complete the sync anyway — so it does **not** re-open the premature-completion hole.

🚨 **AND THE REASON THIS WAS DEFERRED FOR A DAY WAS ITSELF A MEASUREMENT ERROR — this is the part worth keeping.** The original note here read *"no committed copy is byte-identical to live (the two 2026-09-19 migrations differ by 4–5 chars from `pg_get_functiondef`), so patch from a freshly fetched live body"*. **That comparison was against the wrong object.** `pg_get_functiondef` **REFORMATS THE HEADER** — ` RETURNS jsonb`, ` LANGUAGE plpgsql` and the `SET` lines come back with leading spaces that the authored migration does not have — so diffing it against a migration FILE shows a handful of characters of pure formatting and reads as drift that is not there.

⭐ **`prosrc` is stored VERBATIM.** The body of `20260919053000_*.sql` between its `$function$` tags is **byte-identical to live `prosrc`: 15,432 chars, md5 `d951ad91e2a1829d2b7bacefbb0c6dd0`.** That turned a "risky 15.6 KB hot-lane rewrite" into a two-minute patch from a cryptographically verified base. ⚠ **Compare `prosrc` to the migration's BODY, never `functiondef` to the file.**

⭐ **Prove the DB holds exactly the committed file, not merely something equivalent:** apply that file to a throwaway local Postgres and compare `md5(prosrc)` with live. Here both read **`9217c411a9e17fc38e8508947f6bd362` / 15,849 chars** after apply.

⚠ **THE FIRST VERIFICATION RUN WAS NOT A TEST, and it looked like one.** Re-syncing the wallet after the fix completed cleanly — but the colliding request had by then aged past 2 h, so **the bug could not have reproduced** and the run proved only "no regression". The real control **rebuilds the failing condition**: complete a sync (so a page-2 request is dispatched and then collected minutes ago), assert the precondition explicitly — `SELECT count(*) … page=2 AND dispatched_at > now()-interval '2 hours' AND collected_at IS NOT NULL` must be **1** — then force another sync. Page 2 dispatched (`pending_requests: 1`) where the old guard suppressed it, and the next tick returned **`wallets_done: 1`**. 27/27 wallets complete afterwards.

---

## Displaced from CLAUDE.md — 2026-09-20, second pass (verbatim)

Moved to keep the memory file under its character limit while the add-only-refresh rule was added to it. Content is VERBATIM; CLAUDE.md keeps each rule and points here for the numbers.

- ⚠ **A rate POOLED ACROSS A FIX measures the fix's ABSENCE and reads as its FAILURE** — a kill rate was 87.5% pre-deploy, 0% post, **56% pooled**. ⛔ **Under an IO spell a cron DURATION or completion rate measures the ESTATE, not your fix — judge per-call work on pgss blocks/call** (R101 v1: reverted on durations, exonerated 26 min later).
- ⚠ **A window sitting ENTIRELY AFTER a change point cannot tell a STEP from a LEVEL** — 72 h read as "lower demand" what 24 days showed as a dated step onto a flat plateau, shipping a suppression RETRACTED 40 min later. ⚠ **Read the live alarm's OWN `detail`/ack text before building a fix for what it already covers.**

## An alarm you just added is NOT armed — check its grace (2026-09-20)

⭐ **`detect_stalled_pipelines()` carries a deliberate new-row grace**, added 2026-09-04:

```sql
AND w.created_at < now() - (w.max_silent_minutes * interval '1 minute')
```

So a watchlist row is **silent for its own `max_silent_minutes` after insertion** — for a daily lane at 1800, that is 30 hours. ⚠ **A row added in response to an incident is therefore NOT armed on that incident**, and a session that adds one and reports "now covered" is wrong for the first window.

⛔ **Do NOT backdate `created_at` to win the first tick.** The function reads that column as *how long has this arm been armed*; faking it makes the instrument lie about itself. Record the go-live time instead and say the arm is dormant until then.

⭐ **Ship the row with its POSITIVE CONTROL** — the arm's own predicate with only the grace clause removed. If that selects the lane today, the threshold is right and the silence is the grace. Run on 2026-09-20 for `refresh-conflated-editions`: `silent_minutes 4515` vs `max_silent_minutes 1800`, `classification 'invoked_but_never_logged'`, `grace_passed false` — every other condition already met.

⚠ **FILED, NOT FIXED:** the grace clause uses the **ROW's** age as a proxy for the **PIPELINE's** age. It holds for a genuinely new pipeline and is wrong in exactly the case above — an old lane given a new row is graced as though it had never run. (CLAUDE.md: *a control's POPULATION must be the set the property is TRUE of, not a proxy that coincides today*.)

## Four instruments, zero coverage — count them before believing a lane is watched (2026-09-20)

`topshot_thin_fmv_editions` went **57.9 h stale** with both writers failing and nothing paging. The four that could have caught it and why each was blind:

| instrument | why it could not see this lane |
|---|---|
| `v_pipeline_failure_rates` | `HAVING sum(runs) >= 5` over a **2-day** window — a **daily** lane can never reach the floor, in either direction |
| `pipeline_cadence_watchlist` | **no row existed** |
| the `check_*` invariants | none names the table (swept every `check\_%` body over `pg_get_functiondef`: zero hits) |
| the pg_cron backstop's own failure | `cron.job_run_details` **only** — never `pipeline_runs` |

⭐ **The reusable move: a lane with a pg_cron backstop is not doubly covered, it is doubly INVISIBLE** unless something correlates the two. Both writers here died the same two days — the route killed at its 120 s wall, the cron timing out at ~604 s — and no single instrument saw both.

⚠ **And the cron half fails as SILENCE.** `SET statement_timeout` on a function is INERT on pg_cron: this one declared `'120s'` and pg_cron ran it **604 s** before killing it. Confirmed live 2026-09-20, not quoted.

## The moments ownership sweep — the WRONG POPULATION class, second confirmed instance (2026-09-20)

⭐ **This is the same defect as the pack sweep's, found 11 days apart in two different lanes, which is what makes it a CLASS rather than an anecdote.** A recurring job reported success on every tick while the set it selected was not the set that needed the work. Nothing was broken; nothing alarmed; the job was simply pointed at the wrong table.

**The mechanism.** `wallet_moments_cache` is re-verified only by a wallet re-scan, and the only recurring dispatcher is `app/api/seed-wallet-refresh/route.ts`, whose cohorts were selected `seeded_wallets.id % N = K`. It never read `saved_wallets`. So a wallet a real user SAVED was re-verified only if it also happened to be a seeded demo/benchmark wallet, and a moment the wallet had already sold stayed in the portfolio indefinitely with no staleness disclosed.

**The measurement that settled it** — all 27 saved wallets, 135 (wallet, collection) pairs:

| population | wallets | pairs | `last_scanned_at` age |
|---|---|---|---|
| saved **and** active-seeded → swept | 22 | 110 | 0.18 – 0.71 days |
| saved, **not** seeded → never swept | 5 | 25 | 5.86 – 42.87 days |

⭐ **THE RANGES DO NOT OVERLAP AND 5 × 5 IS EXACTLY THE STALE SET.** That is the shape that proves a population bug rather than a capacity one: a capacity ceiling produces a CONTINUUM of ages, a wrong population produces TWO DISJOINT CLUSTERS with membership as the only predictor. ⚠ **Look for the gap before reaching for a throughput explanation** — "we cannot keep up" and "we never look at these" both present as stale rows, and only the distribution tells them apart.

### Two traps in the diagnosis, both of which nearly produced a wrong number

⛔ **THE FRESHNESS FUNCTION'S THRESHOLD IS NOT THE ONE YOU ASSUME, AND ITS POPULATION IS NARROWER THAN ITS NAME.** `check_wmc_ownership_freshness()` takes `p_max_age_days DEFAULT 7` and its `EXISTS` clause counts only pairs that actually hold rows in `wallet_moments_cache`. So of the 25 stale pairs it flagged **5 rows / 4 wallets**, not 25 — the other 20 are stale-but-empty and correctly ignored. ⚠ **Reading "47 flagged rows" as "47 stale pairs" overstates by ~5x.** Read `pg_proc.proargdefaults` / the body before quoting a health function's output as a population count.

⛔ **A WALLET'S `max(last_scanned_at)` READS FRESH WHILE A LATER LEG IS STILL IN FLIGHT.** The function is per (wallet, collection) PAIR, and `wallet-backfill-multicollection` walks the five collections SEQUENTIALLY at ~10 s each (measured: 18:44:57 → 18:45:35 for one wallet). A verification run 20 s after dispatch showed the wallet's max as current AND still flagged its All Day pair. ⚠ **This is "a reading taken while its SUBJECT CHANGED is not a reading" in a form that looks like a partial failure rather than a timing artifact** — it invites a fix for a bug that is not there. Wait for the full leg set, then measure.

### Sizing the widen — the part that had been deferred as "a cost decision"

The fix had sat unshipped because widening a per-wallet on-chain Cadence fan-out (5 collections each) looks unbounded. It is not, and two reframings are what made it decidable:

1. ⭐ **THE COST IS THE MARGINAL SET, NOT THE POPULATION.** 22 of the 27 saved wallets were ALREADY walked by their own seeded cohort; excluding them left a marginal set of **5 wallets**. ~25 walks/day against the ~2,540/day the seeded herd already runs (254 active × 5 collections × 2 waves) — **+1%**. ⛔ **Compute `|target \ already-covered|` BEFORE believing a headline cost.** The naive figure ("every user's wallet, forever") was ~5x the real one and was the whole reason for the deferral.
2. ⛔ **A PER-TICK CAP IS NOT A RATE — IT BOUNDS THE BURST ONLY.** With a staleness threshold, a wallet becomes a candidate only once its newest walk ages past it, so it costs one walk-set per threshold period no matter how many waves observe it. The cap (10/wave × 8 invocations = 80 slots/day) is 16x the steady-state number and is not a rate at all; it only decides how fast a backlog drains. ⚠ **Quoting the cap as the cost is how a +1% change gets deferred as a spend commitment.** State the two knobs separately, always.
   ⛔ **AND A CURSOR THAT ADVANCES PAST A CAPPED WINDOW TURNS THE CAP INTO A SKIP (2026-10-17).** `seed_topshot_parallel_base_targets` took 60 bases, inserted at most ~4,000 of their moments in no order, then moved its cursor past all 60. After 3 "successful" full cycles, 66,001 of 349,957 base-keyed rows had never been queued, and every tick read ok. The fix: order candidates, `INSERT … RETURNING` what landed, and when the cap is hit park the cursor before the partial key (`20261017211832`). **The tell: a per-tick LIMIT and an unconditional cursor advance in the same function.**

### What shipped

`SEED_REFRESH_SAVED_STALE_HOURS` (default 24, **0 disables the whole sweep with no deploy**) and `SEED_REFRESH_SAVED_MAX_PER_WAVE` (default 10). Selection is a pure exported function (`planSavedWalletSweep`) because the route suite stubs `after()` — anything left inside it is unreachable from a test, which is the same reason `dispatchPlan` was extracted on 2026-09-13.

⛔ **COHORT BY A STABLE HASH OF THE ADDRESS (FNV-1a), mirroring `seeded_wallets.id % N`.** The four cohorts run in separate lambdas minutes apart, never see each other's picks, and the walks are async — so `last_scanned_at` has NOT moved when the next cohort reads. A shared candidate list would fan each wallet out **4x, not 1x**. Verified live: fired **1 / 0 / 3 / 1** across cohorts 0–3, each wallet dispatched exactly once.

⛔ **The chain gate is `isCadenceAddress`, never `startsWith("0x")`** — this route fans out to the five published Flow collections, so a Candy (base58) or EVM (40-hex) saved wallet has nothing here to walk. It is excluded **AND COUNTED** (`saved_sweep_non_cadence`), because "this sweep does not cover that chain" and "that wallet is fresh" are different facts and only one is true.

**Telemetry shape, and why the counts are NULL rather than 0.** The terminal `pipeline_runs` row carries `saved_sweep_state` ∈ `{ok, disabled, read_failed}` with every count NULL unless a count was actually taken. A `0` would render *disabled*, *could not look* and *nothing was stale* identically — the fabricated-measurement shape. ⭐ **The pre-deploy run of the SAME workflow 45 min earlier wrote `saved_sweep_state=NULL` on all four cohorts, which is a free positive control** that the fields came from this deploy rather than from something already running.

**Verified 2026-09-20:** `check_wmc_ownership_freshness()` → zero rows for any `saved_wallets` wallet (47 → 42 total), worst saved-only pair **42.87 days → 0.011**. ⭐ **And the first re-verify found real drift, which is the point:** one wallet's Top Shot cache went **2,850 → 2,941** with `last_found_count` now equal to `cached_rows` — 91 moments the cache did not have.

✅ **VERIFIED ON AN UNFORCED WAVE TOO (2026-09-20 ~6:20–6:40 PM PT).** The 09-20 backlog clear used a `workflow_dispatch` of the GHA backstop (`?force=1`) — the only secret-free lever, since the route needs `INGEST_SECRET_TOKEN` and harvesting it would print a live secret — so "a primary behaves identically" was an INFERENCE. It is now a measurement. All four ordinary cohorts ran (`forced: false`, 00:45 / 00:59 / 01:13 / 01:27 UTC) with `saved_sweep_state=ok`, no error, and candidates **1 / 0 / 3 / 1 = 5** — the exact saved-only population, each wallet in exactly one cohort, and the SAME split the forced run produced hours earlier. ⭐ **The hash partition is therefore stable across invocations hours apart, which is the property that stops a 4× fan-out** — asserted live, not just in the unit test.

⭐ **`picked: 0` on every cohort is the RIGHT answer and the more valuable arm.** Those wallets had been walked ~6.8 h earlier, inside the 24 h threshold, so the sweep declined to re-walk them: `fresh_skipped` **1 / 0 / 3 / 1**. The forced run exercised DISPATCH; this one exercises the **staleness gate, which is what actually bounds the steady-state cost**. Both arms are now observed in production rather than argued.

⚠ **ONE THIN GAP REMAINS, stated rather than dropped: the DISPATCH arm has not yet fired on an unforced wave** (every fire so far came from the forced backstop). `forceWave` gates only the cadence check and the backstop-freshness check, neither of which touches this sweep — so the gap is narrow, and it closes on its own the first time a wallet crosses 24 h with a wave in front of it.

📏 **AND THE COST FIGURE ABOVE IS A CONSERVATIVE UPPER BOUND, now that the cadence is observed.** A 24 h threshold against a 12 h wave cadence refreshes a wallet every **~24–36 h**, not every 24 h, so the real marginal load is **~20 walks/day, not ~25** — still ~+1 % and in the safe direction. ⚠ Re-derive it rather than quoting either number.

### Still open — the 41 wallets this fix deliberately does NOT cover

Of the 42 rows still flagged, **41 belong to wallets that are neither saved nor seeded** (1 is seeded-inactive), worst age **66.2 days**. They carry no `user_profiles` row and no `allow_list` row: drive-by/anonymous lookups that left a cache behind and that nothing sweeps.

⚠ **Do NOT assume they are all truncation stubs — I nearly did.** The ten worst by age are all exactly 50 rows, but that is a BIASED SAMPLE; across all 31 flagged non-saved wallets the distribution is 15 at exactly 50, 7 at 1, and a tail up to 3,874. ⭐ **Estate-wide, though, the truncation signature is large: 776 of 1,545 cached wallets sit at exactly 50 rows and 810 on some `SUSPICIOUS_COUNTS` value** — a wallet genuinely holding 50 is indistinguishable from a truncated walk without re-walking, which is precisely what that heuristic encodes.

⛔ **The route's existing `SUSPICIOUS_COUNTS` force-full-walk repair never fires for them, because it only applies to wallets ALREADY in a swept population.** The mitigation and the gap are the same mechanism seen from two sides. Widening to this population is a genuinely different decision from the saved-wallet one — the set is unbounded (any anonymous lookup joins it) and none of it is a logged-in user's portfolio — so it is recorded, not swept.

---

## Displaced from CLAUDE.md — 2026-09-20, third pass (verbatim)

Moved to make room for the marginal-cost / cap-is-not-a-rate rule. Content is VERBATIM; CLAUDE.md keeps the rule and points here for the cases.

- ⚠ **Re-TEST a stated exit condition, never re-read it** — a "once cleared" 114 was 5. ⚠ **RE-TEST it BEFORE acting** — a 36 % kill rate was 100 % by ship.

- ⚠ **A freshness STAMP is not a RATE, and a candidate its own NO-CHANGE CONTROL outperforms is not shown to work** — a stale `max(ingested_at)` read as “zero output” shipped a cadence change reverted 6 h later.

## Displaced from CLAUDE.md 2026-09-20 (verbatim) — PUT THE NUMBER ON IT / a CAP is not a RATE

⭐ **PUT THE NUMBER ON IT: size the MARGINAL set (`target \ already-covered`); a CAP IS NOT A RATE — a threshold bounds the RATE, a per-tick cap only the BURST** (+1 %, quoted as 16x).


## Added from CLAUDE.md 2026-09-20 — a job whose PERIOD outruns the instrument's WINDOW

⛔ **`check_pgcron_recent_failures()` reported `rpc-weekly-wmc-reindex-6` as `latest_status='failed'` with
`ERROR: relation "public.idx_wmc_wallet_coll_ek_fmv" does not exist` — and the job had ALREADY BEEN FIXED,
eleven minutes after the run it was reporting.** The daytime monitor read that row at 11:12 AM PT and filed it
HIGH; it was closed the same day without a code change.

**The dated chain:**

| when (PT) | what |
|---|---|
| 09-14 | `idx_wmc_wallet_coll_ek_fmv` **dropped**, superseded by the `_tier` covering index (`20260914001340`) |
| 09-19 20:43 | jobid 478 runs and fails — **the row the instrument still reports** |
| 09-19 **20:54** | jobid 478 **repointed** at the successor (`20260920035444`) — **11 minutes later** |
| 09-19 21:17 | `run_wmc_reindex_verify()`'s target array updated in lockstep (`20260920041743`) |

👉 **THE GENERAL RULE: where a job's PERIOD exceeds the instrument's LOOKBACK WINDOW, `latest_status` cannot
distinguish "still broken" from "fixed, awaiting its next run."** jobid 478 is **weekly** (`43 3 * * 0`), so no
post-fix run can enter the window until the following Saturday — the instrument is structurally stuck on the last
failure for up to seven days, and it reads identically to a live defect.

⭐ **Resolve against LIVE STATE instead, which is one query:** read `cron.job.command` and check the object it
names actually exists.

```sql
SELECT j.jobname, j.schedule, j.command,
       (SELECT count(*) FROM pg_indexes i
         WHERE 'public.' || i.indexname = regexp_replace(j.command, '^.*s', '')) AS target_exists
FROM cron.job j WHERE j.jobname = 'rpc-weekly-wmc-reindex-6';
```

⚠ **A SECOND trap compounded it, and it is this file's existing rule arriving again:** the error names
`idx_wmc_wallet_coll_ek_fmv`, the live command names `idx_wmc_wallet_coll_ek_fmv_**tier**` — *two objects one
suffix apart, opposite conclusions.* Reading the failure message instead of the command is what made a fixed job
look broken.

⚠ **And the filing that raised it to HIGH was the SECOND to see it** — the 15:13Z filing had already declined to
re-file it as known (ledger 09-19). **A row an earlier pass deliberately did not re-file is a signal, not noise.**

## Displaced from CLAUDE.md 2026-09-20 (verbatim) — the measurement-lies bullet and the queue-walk bullet

Moved to pay for two rules this estate earned on 2026-09-20: a **fifth** way a measurement lies (a
correctness probe is silent about cost by construction), and the generalised leg-`ORDER BY` rule that
absorbed the queue-walk one. **Nothing was deleted and both are still binding** — CLAUDE.md carries a
one-line pointer to each, and the surviving CLAUDE.md bullets state the new halves.

- ⚠ **FOUR ways a measurement lies about a change: a byte-identical HTTP response is as much a CACHE HIT as a fix; a DB A/B must be WARM-vs-WARM; an unordered `LIMIT` is physical order, not a sample** (use `abs(hashtext(k)) % N`); **and a reading taken while its SUBJECT CHANGED is not a reading** — ⛔ **and your OWN PROBE is the load here**. **Freeze the tree, then measure.** 🚨 **A CALM box and the SAME box are different claims: read `pg_postmaster_start_time()` before attributing ANY fleet-wide performance change** — a resize restarts Postgres (#126: database.md). ⭐ **Warm-vs-warm also DIAGNOSES: expensive WARM = COMPUTE-bound (precompute it); cheap warm + expensive COLD = IO-bound (no index helps).**
- ⚠ **A queue walk that starts at the top of what it resolves COMPOUNDS** (three in one day, 09-07) — page a BOUNDED slice of the INDEX behind a cursor. Wire a new pg_net lane into the 4xx arm in its creating migration. `cron-and-schedulers.md` *(the trailing pointer in the CLAUDE.md original named THIS file; left as plain text because a link here would be self-referential — and as written it was the exact `docs/reference/`-prefix bug `check-memory-doc-links.mjs` exists to catch, which is how it was found)*

### THE FIFTH WAY, in full (2026-09-20, register #128)

⭐ **A CORRECTNESS PROBE IS SILENT ABOUT COST BY CONSTRUCTION.** Re-ordering a repair leg off an
immutable key onto a stamp the job writes was the right fix and was proven right by a before/after on
its OUTPUT (`allday_resolved` 0 → 10). That before/after **cannot see cost**, and the change carried a
**28× buffer regression**: the new `ORDER BY` had no index, so the leg became a parallel seq scan of a
3.69M-row table plus a 16 MB external-merge sort — **195,112 shared + 22,834 temp buffers against
6,908**. ⚠ **What caught it was the next PRODUCTION row, not any probe of mine:**
`pipeline_runs.extra.duration_ms` read **37,000 ms against 4,746** an hour earlier, same box, same
`p_limit`. 👉 **After an ORDER BY / plan change on a hot lane, read the lane's own next duration.** The
repair was a partial index (`idx_pack_rips_unvalued_stamped`, 2,720 kB) **plus the matching predicate in
the leg** — a partial index is unusable unless the query repeats its predicate, so the clause is
load-bearing and deleting it as redundant silently restores the seq scan.

### THE LEG-`ORDER BY` RULE, in full (2026-09-20, register #128)

⛔ **A leg ordered by an IMMUTABLE key re-reads its own head forever.** The All Day repair leg of
`backfill_pack_rip_metadata` ordered `sealed_at DESC`. A row it selects and *can* price gets a value and
leaves the population; a row it cannot **stays exactly where it was, at the head**, and is selected
again next tick. So the leg advances through everything resolvable and **accumulates the unresolvable
permanently above its own frontier** — throughput decays to zero, monotonically.
📏 Measured: **10 of 10 slots** at `p_limit` 100 were such residue (`allday_resolved` 0) while
**57,650 of 58,397** rows in that leg's population (98.7 %) were fully priceable.
🚨 **And nothing would have reported it:** `pipeline_runs.extra.allday_resolved` read 135–217/tick
throughout, because the STALE leg re-prices All Day rows through the same arm and the counter is not
per-leg. **A shared counter hid a leg at zero.**
👉 **Order a repair leg by a column the job itself WRITES** (here `metadata_updated_at`, which the
function restamps on every candidate), so each pass rotates the population instead of re-reading its
head — and index that column, per the fifth-way note above.

### Also displaced from CLAUDE.md 2026-09-20 (verbatim) — the cadence/budget bullet

Still binding; CLAUDE.md carries a pointer.

- ⚠ **CADENCE AND BUDGET ARE ONE DECISION** — nothing fixes a tick that cannot FINISH; its killed delta rolls back, then GROWS against the frozen table. ⚠ **≡0 mod 5 minutes blackout worst (9.15/5.72%); a slot move can kill in-job clock SAMPLING.**
- ⛔ **A 600 s pg_cron reader wants an HOUR-SET before a minute, and the READ is the lever, not the slot** (leg 324: cron-and-schedulers.md).

## R124 — an alarm's own window can straddle a change point, and then it publishes the dead world (2026-09-20, PT)

⭐ **CLAUDE.md carries the one-line rule; this is the case, and it is the converse of the rule above it.** A window sitting ENTIRELY AFTER a change point cannot tell a STEP from a LEVEL. A window that STRADDLES one is worse, because it keeps reporting the world that ended — **for the full width of the window, with no signal that anything happened.**

📏 **The instance.** `get_pipeline_alerts()`'s `failure_rate` arm read `v_pipeline_failure_rates`, whose window is a FIXED `day >= CURRENT_DATE - 2` (three calendar days, not the "2 days" its own detail string claimed — `20260901183010` established the width and never corrected the wording). The instance restarted at **10:39:56 AM PT on 2026-09-20** for the Small → Large resize. Split at that restart, the five lanes #126 was filed about measured **109 / 228 runs failed before it and 0 / 34 after** (`backfill-pack-rip-metadata` 29/42 → 0/6 · `lock-check-batch` 42/81 → 0/12 · `run-insider-detectors` 24/41 → 0/6 · `price-snapshots` 8/52 → 0/8 · `fmv-backfill` 6/12 → 0/2). 0 of 34 against a 47.8 % base rate is **p ≈ 2.5e-10**, and `lock-check-batch` clears on its own sample alone (12/12, p ≈ 1.5e-4).

🚨 **What the alarm was saying at the same moment (4:38 PM PT): `backfill-pack-rip-metadata` 61.0 % high · `run-insider-detectors` 52.6 % high · `lock-check-batch` 44.4 % · `fmv-backfill` 47.1 % · `daily-portfolio-snapshot` 28.6 %** — every number dominated by hours that no longer existed, and it would have gone on saying it until ~09-22 10:40 AM PT. ⛔ **A live alarm row is not evidence of a live problem.** The row is evidence that *the arm's window contains* a problem, which is a different claim whenever a change point sits inside it.

⚠ **The second-order trap, which is the one that actually costs an hour:** the arm quoted `run-insider-detectors`' last error as `nba_top_shot: upstream request timeout`. That string reads as a live upstream outage and is **pre-restart**; the lane had answered 6 of 6 since. **An error string carried by a straddling window inherits the window's dishonesty.**

✅ **FIXED IN THE INSTRUMENT, `20260921004921`.** The view gained a post-restart slice from `pipeline_runs` (run grain — the pooled half stays on `pipeline_runs_daily`, which is day grain and cannot be split mid-day), and the arm now branches on `pg_postmaster_start_time()`:

- restart inside the window **and** ≥ 10 post-restart runs → severity and headline come from the post-restart slice; a row the split clears is emitted at **`info`** with BOTH halves spelled out, never dropped (*remove the failure mode; do not soften the detector*), and a `last_error` with no failure after the restart is labelled **PRE-RESTART**.
- restart inside the window, fewer than 10 post-restart runs → **nothing changes** except a straddle warning naming the restart and the counts so far. The arm deliberately stays loud.
- no restart in the window → exactly as before.

⚠ **The 10-run floor is a JUDGEMENT, not a measurement:** 0 failures in 10 runs against the view's own 25 % trigger is p = 0.75¹⁰ = 5.6 %, about the conventional threshold. ⚠ **`restart_in_window` can only be true for a restart inside `CURRENT_DATE - 2` (≤ 72 h) and `pipeline_runs` retains ~73 h**, so the post slice is never truncated by retention; if it ever were, the count would be LOWER and the arm would stay on the pooled rate — the conservative direction.

⛔ **WHAT THIS DOES NOT COVER, stated so nobody reads it as more than it is: `pg_postmaster_start_time()` sees INSTANCE RESTARTS ONLY.** A deploy, a migration, an index build or an upstream change is just as much a change point and this arm is still blind to all of them. The general discipline — list what landed in your window before quoting a rate across it — is not replaced by this fix.

✅ **PARTLY CLOSED 2026-09-23 (PT), `20260923231922`: the arm now ALSO splits at the lane's LAST FAILURE**, which covers a deploy, migration or upstream fix without having to see it. It clears to `info` (never dropped) when the last failure is ≥ 12 h old and ≥ 20 runs since have ALL been ok. The floor is 20, not 10, because that change point is picked FROM the data. The next failure re-arms it at full severity (proven by a rolled-back control). ⚠ **A lane with fewer than 20 runs in 3 days (daily and 6-hourly lanes) still cannot clear this way**, so the discipline above still applies to them. Case: `compute-allday-pack-ev`, HIGH for 29 h after its fix.

📌 **Verified live at 5:52 PM PT on the real function, not a probe:** `lock-check-batch` → `info`, *"0/14 runs failed (0.0%) SINCE THE INSTANCE RESTART at Sep 20 10:39 PT — CLEARED BY THE SPLIT… The pooled figure is 42/94 (44.7%)… and it STRADDLES that restart, so it describes a box that no longer exists. Last error (PRE-RESTART — nothing has failed since)"*; `backfill-pack-rip-metadata` still **high** on 7 post-restart runs, carrying the straddle warning. **The detector got a truthful denominator; it did not get quieter.**

---

## Displaced from CLAUDE.md 2026-09-20 PT, fourth pass (verbatim) — the "a filed X is a hypothesis" pile

Condensed in CLAUDE.md to make room for the stray-worktree / regenerator-as-deleter rules. Every clause below is still binding; the CLAUDE.md line now carries the lead and points here.

- ⚠ **A filed FINDING is a hypothesis — re-derive what it measured before acting** (several refuted). ⚠ **So is a filed DECISION NOT TO ACT, and that is the one nobody re-checks — the tell is a cost stated with no number in it.** ⚠ **A WEAK reason CROWDS OUT the strong one and becomes PERMISSION when it dissolves.** ⛔ **A stale JUSTIFICATION can be INVERTED — what it named may now be the WEAKEST member of the set it excluded, and the tell is a reason citing a SHIP DATE.** ⚠ **A freshness STAMP is not a RATE, and a candidate its own NO-CHANGE CONTROL outperforms is not shown to work**. ⚠ **Re-TEST a stated exit condition, never re-read it, and BEFORE acting** (both cases: cron-and-schedulers.md). ⚠ **So is a filed CORRECTION, and one I nearly propagated was WITHDRAWN a commit later — read to the END of the thread, OPEN the dated item before contradicting it, and know that a CONFOUND found does not license the OPPOSITE attribution** (09-20, four cases). ⛔ **Read the ITEM, never an excerpt: a grep of #118’s first paragraph cost a change it twice FORBIDS.**

## A watch cannot watch a lane whose PERIOD is longer than the table it reads (2026-09-24, PT)

`detect_stalled_pipelines()` and `detect_pipelines_without_success()` read `pipeline_runs`, which keeps about 73 h. A weekly lane therefore had `last_run IS NULL` about 4 days in 7, and the stalled check reports NULL as STALLED. A watchlist row for a weekly job was a false alarm by construction. That is why the weekly `wmc-reindex-verify` failed on 09-19 PT with nobody told.

**Fix `20260924182358`:** both checks fall back to `pipeline_runs_daily` (indefinite retention, 6-hourly refresh, PK `(pipeline, day)`) ONLY when the raw table has no row for the lane, so raw stays the authority and a same-day failure is never masked. It is pinned in `supabase/tests/detect_stalled_pipelines.sql` with three fixtures: a purged weekly lane that is not stalled, a 9-day-dead lane that is stalled, and a case where raw beats a fresher rollup.

⭐ **Before adding a watchlist row, compare the lane's period with the retention of every table the check reads.** A threshold longer than the retention is never evaluated against real data.

## A heartbeat must carry the INVOCATION's start, or a correlation reads a clean run as a kill (2026-09-25, PT)

The Wall Kills arm pairs a `<pipeline>-heartbeat` row with a terminal row whose `started_at` is within ±5 s. `player-stats-sync` read **5/10 killed** while every run had written its terminal row: the GitHub runner stamps `startedAt` before its ~3-minute ESPN-resolve phase, and the route wrote the heartbeat only on the later `targets` call, ~160 s after. Every NBA run (the leg with the resolve phase) read as a kill; every NFL run read clean — a perfect split by leg was the tell.

**Fix (`e9d018a46`):** the runner sends its own `startedAt` plus `hb=1` on its FIRST route call; the route stamps the heartbeat with that instant (plausibility-bounded to the last hour). Verified on the next run: heartbeat and terminal row carry the identical `started_at`.

⭐ **Rule: when the caller is a separate process (a runner, a script, a laptop task), the heartbeat's `started_at` is the CALLER's start, passed in — never the route's `Date.now()` on whichever request happens to write it.** A route-side stamp is late by however long the caller worked before calling.

## A work queue must stamp a FAILED attempt too, or the failures own its head forever (2026-09-25, PT)

`player_stats_sync_targets` ordered `stats_refreshed_at NULLS FIRST`, and only a 200/404 wrote that column. Five NBA identities whose ESPN stats endpoint 500s every time were never stamped, so they were re-read FIRST on every run — 8–9 failures per run against a 5 % (15) fail threshold, with every resolve batch able to add more. Past 15, every NBA run would have read failed, permanently.

**Fix (`20260926025347`):** `player_identities.stats_failed_at` (queue position only — the page still reads `stats_refreshed_at`), the queue orders by `GREATEST(stats_refreshed_at, stats_failed_at) NULLS FIRST`, and the runner posts its failed ids to `mark_player_stats_fetch_failed` once per run. A failing player now goes to the back and is retried once per cycle. This is the CLAUDE.md "a leg's ORDER BY decides whether it progresses" rule in its commonest form: **the column a queue sorts on must be written on EVERY attempt's outcome, success or failure.**

## Displaced from CLAUDE.md 2026-09-25 PT (verbatim) — the UI-sample bullet, to pay for the edge-deploy pointer

- ⚠ **A DEFAULT UI LIST IS A SAMPLE; a UI CLICK CAN FAIL SILENTLY** — Panini sales default to TOP; a pointer click hit RECENT 3/~300 times, DOM click always: panini-fmv-packev-methodology.md.

## Displaced from CLAUDE.md — 2026-09-27 (verbatim; it paid for the one-page-structure + Pinnacle-lock rule)

- ⚠ **A directional claim needs a DISTRIBUTION, not a snapshot; a delta between two STOCKS is neither a rate nor a sign; `max()` on a `text` cursor is lexicographic.**

## Added 2026-09-28 — a STALEST-FIRST picker over a PARTIAL writer never advances

- ⛔ **A picker ordered by `min(<stamp>)` per key, paired with a writer that stamps only PART of that key's rows, re-picks the same key forever.** `get_allday_lock_refresh_wallets` orders wallets by `min(lock_checked_at)`; `lib/allday-lock.ts` read the wallet's cache rows with an unpaged select, so PostgREST's 1,000-row cap applied. For the 61 wallets above 1,000 rows, the minimum never moved, so they were picked every tick. The 69,297-row wallet was walked hourly to stamp 1,000 rows, and whales took most of each 270 s tick. The self-report looked healthy (ok=true, thousands of rows "written" every run). **The tell: `rows_written` an exact multiple of 1,000 per unit of work** (6 wallets → 6,000, 7 → 7,000). Read the stamp distribution per key in the OUTCOME table (`date_trunc('hour', <stamp>)`, `count(*)`): exactly 1,000 per tick for one key is this defect.
- ⚠ **The other half: a script doing per-item work the caller never reads is a cost, not a safeguard.** The walk borrowed every NFT for `editionID`/`serialNumber` the diff ignored, which forced 1,000-id windows (1.0–4.9 s each, rising with the offset because each call re-derives `getIDs()`). An IDs-only script returned all 45,053 ids in one 1.8 s call. Before shrinking a window, ask whether the per-item work is needed at all.
- Fix + numbers: ledger 2026-09-28 ("All Day lock refresh checks every row of a big wallet").

## Displaced from CLAUDE.md 2026-09-28 (verbatim) — WHO generated a surprising finding

- ⚠ **When an instrument's first finding is SURPRISING, establish WHO generated it before believing WHAT it says** — 17 "user-facing" client errors were ONE headless crawler, `ua` in the payload all along (#69). **A `count(*)` over an OPEN endpoint counts REQUESTS, not READERS.**

## Added 2026-09-28 — a stamp another writer can advance is not evidence of the WORK (#158)

`seeded_wallets.last_refreshed_at` was read as "this wallet was walked" by the refresh sweep's low-priority gate. But a stats-only reconciler (`rpc-reconcile-seeded-wallet-stats`) also writes it, and it targets exactly the wallets whose stamp is stalest. So the reconciler refreshed the stamp, the gate skipped the wallet, and the next day the reconciler picked it again. The wallets that most needed a walk were the only ones that never got one (5 days; 4 wallets), and every job in the loop reported success. **Gate on a stamp only the work itself writes** (here `last_refreshed_per_collection`, written by each child walk). Before reading any `*_at` as proof of work, grep its WRITERS (see "Name the caller" above). A repair job that stamps what it did not do turns itself into the cause of the staleness it exists to fix.


- ⚠ **A RANKING IS A SELECTION ON THE ESTIMATOR'S ERROR (2026-09-29, Pinnacle).** The FMV engine was the best estimator on AVERAGE: a recency-weighted median with the lowest backtest error of every decay tried. Yet 3 of the 5 Overview headline deals were its errors, because ranking by `discount = 1 − ask/FMV` sorts the pins where FMV most OVER-states the market to the top. **Audit the top of any ranked list against its inputs, not the estimator's average.** The fix was a cap aimed at the selected failure mode (FMV ≤ the 30-day max sale when 2+ recent sales), backtested on that subset and on the rest (known-issues #155 follow-up).
- ⚠ **A BACKTEST MUST SIMULATE THE CURRENT ENGINE.** `pinnacle_fmv_history` before 09-27 holds the OLD engine's values, so a backtest joining history to later sales measured the estimator already replaced. It showed the cap as a far bigger win than it is on the current engine: 677 affected cases vs 72. Recompute the estimator at each historical point, or split the window at the change point (the same POOLED-ACROSS-A-FIX trap as a rate).
- ⚠ **THE FRONT OF A LIST IS NOT THE FRONT OF THE QUEUE WHEN THE CONSUMER MERGES ANOTHER SOURCE AHEAD OF IT (2026-09-29, Panini).** The walk-order GET prepended 136 held editions to its list, and the GET was verified serving them. Yet 0 were walked across 3 runs, because the runner walks brand-new grid discoveries (1,464–3,900 per run) BEFORE the served list and walks only ~660 per run. **Verify ordering in the CONSUMER's merge, not the producer's output.** Where the consumer classifies by "absent from the list", the producer cannot express priority through the list at all. Give it an explicit field (`priority_pskus`) that needs no completeness gate. Fix: `scripts/panini-walk-order.mjs`; in the first run it went 0 → 135/136 in under 80 min.

## Added 2026-09-30 — the thin-parallel estimate lanes (jobs 651 / 652)

- **651 `rpc-topshot-parallel-ratio-cells-weekly`** `43 11 * * 0` (Sun 4:43 AM PT), postgres, `SET statement_timeout = '600s'; SELECT public.compute_topshot_parallel_ratio_cells();` — beside the serial-multiplier jobs 5 / 61. Pipeline `topshot-parallel-ratio-cells`; first run 36 cells / 15 eligible / 16,566 month-observations (a dated sample).
- **652 `rpc-edition-fmv-estimates-daily`** `43 14 * * *` (7:43 AM PT), postgres, `SELECT public.refresh_edition_fmv_estimates();` — after the `edition_fmv_current` reconcile. Pipeline `edition-fmv-estimates`; first scheduled run 09-30 7:43 AM PT ok, 90 found / 90 written / 0 deleted.
- Order matters: 652 fails CLOSED (ok=false, rows untouched) while the cells are missing or older than 15 days, so after any rebuild run 651's function by hand first. Tables and rules: schema-truth.md (end).

## Added 2026-09-30: every-minute lanes on ONE upstream burst at :00, so stagger them by SECONDS

- **The class:** four `* * * * *` pg_cron lanes (635 / 636 / 639 / 645) all call `rest-mainnet.onflow.org`. pg_cron starts them within ~0.2 s of :00, each queues its node calls in that instant, and pg_net (`batch_size` 200) sends them together. Flow's envoy limiter is per-second, so ~1,000 `pg_net_http_429`/hour landed, 88–92 % in the first 5 s of each minute.
- **This is NOT the minute-stagger the "MINUTE-LEVEL STAGGERING CANNOT FIX THE SATURATION CLASS" section rules dead.** That class is DB work oversubscribed in DURATION. This one is an UPSTREAM RATE LIMIT hit by coincident STARTS of sub-second jobs. The tell: the rejections cluster in the first seconds of a minute, and the jobs' runtimes are far shorter than the offset you would give them.
- **The lever:** give each lane its own slot with `SELECT public.run_<lane>() FROM pg_sleep(n)`, which stays ONE statement with no transaction block. The lane's `net.http_*` rows are queued after the sleep and sent on commit, so they go out at the offset. Live since 7:37 AM PT 09-30: 636 at :00, 645 at :15, 635 at :30, 639 at :45 (migration `20260930143000`). Check the lane's max runtime plus its offset stays under 60 s first (p50 ≤ 0.73 s, max 17.5 s here).
- **Measured, 2.5 h after vs 2 h before:** ~925 → ~496 429s/hour; throttled share 16.7 % → 10.2 % on similar traffic; 600 runs, 0 failed. The residual is each active lane's OWN burst (~10 % throttled, a free retry by design). Spreading a lane's calls inside its slot is a drain-throughput call for that lane's owner.
- ⭐ **One lane per 15-second slot makes a 429 attributable by its second of the minute.** These lanes delete their `request_id`s once collected, so `net._http_response` could not otherwise name a lane. A NEW every-minute Flow lane must take a free slot or share one knowingly: sharing :00 silently brings the burst back.

## Added 2026-10-02: two IDLE GATES, and the instrument that finds the next big reader

- **A staggered pg_cron slot sleeps only when there is work.** `SELECT public.run_<lane>() FROM pg_sleep(n) WHERE EXISTS (<uncorrelated subquery>)` plans as `Result → One-Time Filter → Function Scan`; when the filter is false the Function Scan is **never executed**, so `pg_sleep` is not called and the slot returns in ~0.1 s. Measured on the four chain-arrival extras (`20261002155614`): 8 / 23 / 38 / 53 s a minute → 0.11–0.19 s while `chain_arrival_probes` had no non-terminal row, byte-for-byte the old behaviour once work exists. They had been holding 2 of `cron.max_running_jobs` = 32 around the clock for a backlog that had finished. Keep the un-slept base job as the once-a-minute heartbeat the instruments read.
- **A materialized view refreshes only when an input moved.** `refresh_panini_squeeze()` (`20261003015903`): watermark = `started_at` of the last ok, non-skipped `pipeline_runs` row; inputs = `greatest()` of one index-backed `max(<timestamp>)` per column family the MV reads; refresh when inputs > watermark, when the watermark is NULL, or when it is older than a bounded-staleness window (6 h) that also covers inputs with no timestamp. The skip row carries `rows_found` = the MV's current count and `rows_written` = 0 with `extra.skipped = true` + both timestamps, so `check_zero_yield_lanes` (keyed on rows_found) still sees yield and a reader can tell "skipped" from "wrote 0". Idle tick 5,149 ms → 71 ms; the real 7:18 PM tick 0.2 s. ⚠ Use the refresh's START as the watermark so a write landing during a refresh triggers the next tick. A cadence CUT would have traded freshness blindly; the gate keeps the 30-minute freshness whenever the inputs do land.
- **Where to look for the next lever: the 2-hourly `audit_20260830_pgss_snap` delta** (`rpc-pgss-snapshot`, :05 every 2 h; columns `at, queryid, q, calls, total_exec_time, shared_blks_read/hit, temp_blks_written`). Diff the two newest `at` values on (userid, dbid, toplevel, queryid) and rank by `shared_blks_read` — the 3:05 → 5:05 PM delta on 10-02 (7.95 M blocks) named the two full scans of the 1.5 GB `panini_card_serials` heap in one read. ⛔ **Pooled `pg_stat_statements` means are NOT current cost**: not reset since 08-12, they pool across the 09-20 Small→Large change and every fix since — the Candy boards read 20–92 ms today against 3–5 s pooled. Read `blks_per_call` and re-EXPLAIN before acting on a pooled mean. ⚠ A delta window that STRADDLES your change point measures the fix's absence (R124) — the first clean window is the one after it.
- **The other cheap column: worker-seconds on runs with `rows_written = 0`** over 24 h of `pipeline_runs`. It found `resolve-topshot-stubs` (48 runs, 1,030 s, 0 rows — a queue of 226 editions the chain cannot name, re-asked ~10×/day; `20261002160733` rests them 30 days with their own view `v_topshot_stub_queue` so "no targets" is distinguishable from "no stubs"). Pair it with `found`/`extra` before calling a lane dead: `snapshot-pack-asks` writes 1 row a tick and is doing its job.

## A ROTATION THAT SENDS A FAILED ITEM TO THE BACK TURNS A STALENESS ALARM INTO A LOTTERY (2026-10-03, PT)

`atlas_editions_dispatch()` walks 282 Top Shot sets oldest-dispatched-first (`last_dispatched_at ASC`). A set whose page-0 fetch is Cloudflare-challenged keeps `next_offset = 0` and has its `last_dispatched_at` stamped, so it goes to the BACK and waits a full ~82-min cycle per retry. At the steady ~17 % challenge rate, P(k misses in a row) = 0.17^k, and with 282 sets that predicts ~0.24 sets past the 6 h threshold at any moment. The `atlas-editions-upstream-403` arm went HIGH on 1 set that had lost four draws (inbox `2026-10-03T1504Z`). That was chance, not degradation: the hourly 403 rate was flat at 14–20 % all night.

Fix (`20261003151308`): one ORDER BY key retries a set whose last attempt did not complete (`last_completed_at < last_dispatched_at`) once its last dispatch is > 5 min old. Calls per tick are unchanged (`LIMIT p_calls`), so the upstream rate is unchanged; only the ORDER moves. Verified under pg_cron: stalled sets 1 → 0 within 17 min, and the failed-last backlog went 57 → 10.

⭐ **General form:** before calling a staleness alarm noise or raising its threshold, ask whether the scheduler re-queues a FAILURE at the same priority as a SUCCESS. If it does, the alarm's false-positive rate is `items × p^(threshold ÷ cycle)` and it never goes away. **Reorder; do not soften the detector.** Two preconditions to check first: (1) no item fails PERMANENTLY (it would then hold a front slot forever; here 0 non-403 errors), and (2) the total call budget is unchanged (a priority change, not extra calls, so a challenge burst is not amplified).

## ⛔ A synchronous edge function killed at the gateway writes NO run row — a growing candidate set turns a red lane into a SILENT one (2026-10-03, PT)

`backfill-topshot-pack-supply` (pg_cron jobid 15) logged its `pipeline_runs` row at the END of one synchronous request. When its candidate set grew 2 → 498 (TS dists gained a uuid on 09-25/26), every run hit the ~150 s gateway 504 before reaching the log, from 09-26 to 10-02. pg_cron kept reading "succeeded" (it records DISPATCH), and the lane dropped out of every instrument except the edge-lane registry's "no row in ~73 h" check. The topshot_pack_supply failure stamps (exactly 20/day = 10 rounds × conc 2 in 150 s) were the only trace of how far each run got.

**Fix both layers:** cap the caller's batch (`limit=400` → `8`), and give the function a wall-clock budget so it stops STARTING work and still logs (`processed`, `not_attempted`, `budget_hit`). ⚠ **Size the budget for the WORST chunk, not the typical one:** with 6 × 15 s timeouts + backoff a chunk can take ~102 s, so a 150 s gateway leaves a 30 s budget, not 100 s (the first draft said 100). Any edge function that walks a candidate list synchronously and logs at the end has this shape.


### A MISSING RUN ROW is not a run that never happened, and the alarm now dates its own blind window (2026-10-03, R77)

- 🚨 **R77 recorded for two weeks that the sentinel "never executed" during #122 (09-18), on a 420-minute gap in `pipeline_runs`. GitHub's own run log refuted it:** `pipeline-sentinel.yml` fired at 9:38 AM PT inside the outage, got `504 FUNCTION_INVOCATION_TIMEOUT` 3 of 3 times, and its fallback `log_pipeline_run` got Cloudflare `522`. **The alarm RAN and could not WRITE.** A `pipeline_runs` absence is the instrument's own write failing; corroborate with a record kept OUTSIDE the estate (the GHA run log: the 09-18 job logs were still readable on 10-03, when Vercel's logs for that day were gone) before concluding "did not run".
- **The mechanism was a dependency, not the scheduler:** every pager is sent BY the route, after DB reads. Shipped: the one pre-delivery read (previous-sweep delta) is bounded at 8 s (`readPreviousSweep`); the runner pages Telegram directly when the route is unreachable (inert until GitHub secrets `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` exist, which are Trevor's); the site-availability alarm pages when it cannot read the DB.
- ⭐ **`Alarm Continuity` arm:** warns when the previous completed route sweep is more than 150 min old and names the blind window in PT (measured 10-03: 86 sweeps, max gap 60.02 min). Runner-written `sentinel` rows (`extra.source='github-actions'`) are skipped because they record a NON-completion.
- ⭐ **`Correlated Tick Loss` arm** (`check_correlated_tick_loss()`, `20261003191353`): DISTINCT clock-driven pipelines (≥20 gaps, p90/p10 ≤ 1.25, a property of the data) missing a tick DUE in the same hour; `warn_at` 10 in `sentinel_threshold_config`. Calibrated on two quiet windows (max 5, max 3) against real events (16/28, 116); positive control by planted rows in a rolled-back transaction. **Both arms are post-hoc by construction**: a miss is knowable only once the next run lands.
- ⚠ **`checks_run` in the sentinel's `extra` is how to prove a new arm evaluated on the real caller**: the row lists only non-ok names (10-03: 30 → 32 on the first sweep after deploy).

## ⛔ A schedule change carries its cadence-watchlist row (and its zero-yield suppression) in the SAME migration (2026-10-09, PT)

`20261009195532` deactivated jobid 84 (`rpc-pinnacle-mints-backfill`, at the spork floor) and moved the Pinnacle full FMV recalc from 12-hourly to 3-hourly. Both changes left `pipeline_cadence_watchlist` behind. Within 3 h, `detect_stalled_pipelines()` read the retired lane as "silent 184 min". The recalc's 1,560-min silence bar, sized for twice a day, would now let a dead 3-hourly recompute go unnoticed for a day. This is the same class as `20260906213209` (a row that outlives its schedule is a permanently-red arm). **When you deactivate, unschedule or re-cadence a job, grep `pipeline_cadence_watchlist`, `pipeline_zero_yield_suppressions` and `edge_lane_watch` for its pipeline name in the same migration.** `check_edge_lane_observability` already skips inactive jobs; the cadence watchlist does not. ⚠ The 10-09 fix (`20261009230500`) is a plain literal-value UPDATE, which the Supabase MCP confirmation gate HELD. Write such rows inside the migration that changes the schedule, alongside the DDL, rather than as a later standalone UPDATE.

## A green lane checking zero items: verify its INPUT is still arriving (2026-10-10)

⭐ `apply_chain_arrival_pack_pulls` ran green every hour for 18 h with `probes_checked: 0`, and the overnight handoff carried it as a "P1 timeout cluster" on a pooled 15/24 success rate. The lane was healthy. Its input had stopped: no chain-arrival probe had finished since 10-08, because the historical spork nodes it reads went dark and every probe burned its attempts on a connect timeout (#181). **When a consumer reports 0 work, read its producer's output table, not the consumer's own `ok`.**

### ⚠ WIDENING A LANE'S POPULATION IS A NEW RELEASE OF EVERY READER DOWNSTREAM (2026-10-10, #65)
`sync_topshot_pools_from_atlas` took the Atlas-pool set from 57 dists to ~820. `refresh_atlas_pack_ev`, untouched, then aborted at row 14 on three latent per-row defects (troll $1M ask → CHECK, NULL flag → NOT NULL, missing listing uuid → NOT NULL), each fatal to the WHOLE sweep, with a handler that logged nothing. **After widening a writer's output, run every reader once by hand before its next scheduled tick**, and read its result, not just `ok`. Also measured that day: **Atlas lists only editions with remaining > 0** (0 of 100,719 latest-pass rows have remaining 0), so a pool row Atlas omits is a drawn-out edition, not a gap. A "no fewer editions than before" gate must compare against the old pool's DRAWABLE rows.

### ⚠ A BACKOFF SHORTER THAN THE ROTATION'S CYCLE IS A NO-OP (2026-10-10, #85)
A stalest-first rotation over N items at C calls a day re-visits every item about every N/C days. Making some class of items wait W before re-visit changes nothing unless **W exceeds N/C**, because every item already waits that long. The edition-verify lane (14,052 editions, ~1,236 calls a day, so an ~11-day cycle) shipped a 7-day wait for never-concluding editions first, and that was inert; 30 days frees ~1,000 calls a day. **Compute N/C before choosing W**, and check that the deferred class's own re-visit demand (its size / W) is below capacity.

### ⚠ AN ENRICHMENT BACKFILL KEYED ON ONE NULL COLUMN NEVER REVISITS A ROW ANOTHER WRITER HALF-FILLED (2026-10-10)
`backfill-topshot-buyers` recovers buyer AND payer/proposer from one tx decode, but selected `buyer_address IS NULL`. When the Atlas lane filled the buyer first, the row left the backfill's population with payer/proposer still null, forever: 4,948 of 13,366 Top Shot `onchain` sales in 7 days, daily payer coverage 33–75 % for three weeks. ⭐ **The tell: a coverage rate that does NOT rise as rows age** (lag recovers; a population hole does not). Select on the column you are filling, not a proxy for it. Fixed by a 3-day payer-only phase (`exec_fill_*` in `extra`); 24 h payer coverage read 90.8 % the same afternoon.
⚠ **The same lane carried the re-decode treadmill its historical sibling was fixed for on 2026-09-02** (4,987 decoded rows with no recoverable buyer, re-selected and re-UPDATEd daily: ~4,770 decodes, 0 buyers). **A fix to one of two parallel lanes is a finding about the other** — grep the sibling the same turn. The fix is the sibling's own predicate (`payer_address IS NULL`), with the skipped rows COUNTED once per pass (`exhausted_in_window`) rather than hidden.

### ⚠ A PER-CALL SIZE LIMIT PLUS A TIME CAP THAT GROWS THE PAYLOAD BECOMES SILENT TOTAL LOSS (2026-10-10)
The Panini collector walk posts a profile's cards in ONE ingest call (the RPC retires by set), and the receiver 400s past 5,000. The 10-03 daily rotation made a 10-min capped walk cover more cards, so spinotron's walk read 6,568 and lost all of them; no run row landed, so it surfaced as a `pipelines:kills` FAILING verdict, not as a size error. The box's own log (`%USERPROFILE%\panini-collector-walk.log`) named it in one line. Chunking was safe ONLY because the RPC retires on a complete walk that holds every key in one payload, so every chunk is posted `complete:false`. **Before splitting any "one call, retire by set" write, read the retire condition in the live body.**
⚠ Size a page's read budget from the COLD number: `panini_sales_analytics(30)` measured 3.8 s warm by EXPLAIN and 9.5 s on its first pg_cron run, against a 10 s page budget that ISR then cached as "couldn't load" for 300 s (fixed with the snapshot pattern, `20261010171045`).

### ⚠ A SCHEDULE AND THE WINDOW THAT ASSUMES IT MOVE TOGETHER, OR THE WINDOW SILENTLY INVERTS (2026-10-10)
`235e1d55e` (08-30) slowed `/api/cron/refresh-insights-cache` from every 5 to every 15 minutes, a vercel.json-only perf change. `BOARD_CACHE_FRESH_MS` stayed at 10 minutes, still commented "comfortably above the cron interval (every 5 min)". Every cached insights board then read as stale for ~5 of each 15 minutes, and the render ran the heavy live query the cache exists to avoid. Nothing failed and no alarm fired: the stale fallback is a correct path, just an expensive one. Fixed by a 20-minute window, plus `__tests__/board-cache-fresh-window-exceeds-the-warm-interval.test.ts`, which parses the cron's minute field from vercel.json. ⭐ **When you change a schedule, grep for the constants that encode its period** (fresh windows, staleness thresholds, `max_silent_minutes`, backoffs) **and move them in the same commit, or pin the relation with a test that reads both.**

### ⚠ A CAP IS NOT THE LEVER WHEN AN INTERLEAVE BINDS — size the run first (2026-10-10)
The Panini walk-order GET served aged editions in `priority_pskus` capped at 300, alternated 1:1 with held-but-uncatalogued
cards. With 1,714 editions > 6 days old, the first draft raised the cap to 600. Measured against the RUN, it would have
changed nothing: a run refreshes ~450 editions (5,429/day over ~12 runs) and 624 held cards were queued, so the 1:1
interleave reached ~225 aged editions whatever the cap. The fix that moved the 7-day line was ORDER, not size: editions
≥ 6 days lead the list ahead of the held cards (`PANINI_AGED_CRITICAL_DAYS`, response field `aged_critical`). Before
raising any cap, compute what one run actually consumes and which list binds it.

## ⚠ Matching two feeds with no shared id: count the bucket on BOTH sides before believing a match (2026-10-10)
To test whether old open Top Shot bids were dead, `offers` was matched to Atlas's offer feed on buyer + price +
set:play + time ± 10 min. "Any completed match" flagged 209 open offers as closed, but 205 of them were
collisions: one buyer had placed several identical bids within minutes, and one of the twins was the one that
completed. Requiring exactly one candidate on EACH side left 4. **When the join key is not an id, a match is
evidence only if the bucket is one-to-one; report the ambiguous count instead of resolving it.** The same
measurement showed the bids were live (500/500 > 30 days old open on Atlas), refuting the hypothesis that
prompted it. Case: database.md "The Top Shot `offers` table", known-issues #189.

## ⚠ Before changing a lane's CADENCE, read its pgss blocks/call, and re-read the backlog just before applying (2026-10-17)
`topshot_index_unmapped_dispatch` was sped from 40 every 4 min to 60 every 2 min (`20261017161620`) on a capacity
check that measured only the Flow node (0 × 429). Twenty-three seconds later another session's `20261017161643`
cut the actionable backlog from 173,669 to 23,409 (about 1.6 days at the old rate), so the premise was already gone. The lane was
also the estate's top block consumer by ~10×: 1.61 M blocks / ~3.5 s per call, from a backlog `count(*)` over the
whole ~187 k queue on every call. Doubling the calls took it to ~1.15 billion blocks a day. Reverted 9:24 AM PT
(`20261017162355`). **A cadence change multiplies the per-call DB cost of every call, so measure that cost (pgss
`shared_blks_hit+read / calls`) as well as the upstream's headroom. List migrations in your window before
applying: the backlog that justified the change can move under you in seconds.** The lever was the per-call count, not the
rate; its owner sampled it the same day (unsampled runs 0.6–1.1 s).

## Added 2026-10-19 — a weekly GHA schedule and the liveness detector

- `scripts/check-scheduler-liveness.mjs` (daily 08:17 UTC) read every day-of-week cron as unparseable (exit 2) until 10-19; it now counts it as a fractional daily rate and lets a slower-than-daily schedule stay silent one period + 24 h (`silenceThresholdHours`).
- ⚠ **A schedule ADDED to an existing dispatch-only workflow reads as "declares a schedule, never fired, old createdAt" = dead** — the 48 h new-workflow grace keys on the workflow's age, not the schedule's. Time the first fire to land before the detector's next run (the #189 weekly walk was set to Mondays 14:23 UTC for that reason).


## Added 2026-10-19 — two idle-lane lessons from the 7:04 AM PT sentinel WARN

- ⭐ **A GATE that cuts a lane's run rate is a CADENCE CHANGE, and owes its bridge in the same migration** (the 10-09 rule above, missed again). `20261018011453` gated `chain-arrival-flips` (720 → 144 runs/day, every 2 min → every 10 min when idle) with no `cadence_exempt_lanes` row; Cadence Collapse warned the next morning. Bridged by `20261019143928`. ⚠ **Missed a THIRD time 2026-11-10:** `20261110203906` idle-gated `rpc-topshot-pull-chain-lane` and `rpc-pinnacle-opener-lane` (1,440 → 120 / 144 runs/day) with no bridge; Cadence Collapse warned 11-11 11:04 AM PT. Bridged by `20261111191736` (`review_by` 11-23). **When you gate a slot, grep this file for `cadence_exempt_lanes` before you apply.**
- ⚠ **Size a `cadence_exempt_lanes.review_by` against the arm's REAL baseline: the MEDIAN of daily runs over `[today-17, today-3)` (`percentile_cont(0.5)`, `p_exclude_days` 3), not a mean.** With a 14-day window the median drops to the new rate only once **≥ 8 post-change days** sit inside it, i.e. on day (change + 11). Before that the median is the old rate regardless of how low the new days are (the 10-11 `pinnacle-pull-chain` evidence string models a mean; its date happened to land late enough). The arm's own payload names the window (`baseline_window.from/to`); read it.
- ⭐ **A lane that reports `found = 0` must also report WHAT IT SAW, or the zero cannot tell a quiet market from a filter that drops a renamed type.** `candy-sales-indexer` read 500 Magic Eden activities with 0 sales for a week, and nothing recorded their types, so "frozen market" (#58) and "a sale type `SALE_TYPES` does not list" were indistinguishable (the ME host is egress-blocked from the sandbox). `8b8306f2f` added `extra.activity_types` + `newest/oldest_activity_at`; the first run settled it (98 `buyNow`, all exactly the 98 sales already recorded before the cursor; nothing since). **Count the walked population by the key the filter tests, beside the count that passed it.**
- ⚠ **Suppressing a DRAINED backfill needs a WHOLE-POPULATION read the lane does not make, plus a positive control on its INPUT** — `pack-rips-chain-rekey` only looks at identities checked in the last hour, so "0 found" there says nothing about the table; the suppression rested on 0 mismatches across all of `pack_nft_identity` with 4,667 checks/hour flowing (`20261019143928`, premises asserted in the migration's DO block so a false premise fails the apply).
- ⭐ **A VERDICT KEYED TO ANOTHER JOB'S EXACT STAMP MUST RUN AFTER THAT JOB — on the same cadence, or it is silent most of the time** (2026-10-19). `pack_table_rows` withdraws a refuted EV snapshot only while `pack_supply_counter_checks.pev_snapshotted_at` equals the stamp it reads from `mv_pack_ev_latest` (refreshed :03/:33 after the :13/:25/:28 writers), but the check ran 3-hourly at :25, against the previous hour's stamps — so it held ~8 minutes in every 3 hours and the view failed OPEN the rest, with every unit test green. Fixed by pg_cron `rpc-pack-supply-counter-checks` at :34 (`20261020044919`). **Before trusting an equality-keyed verdict, list the writers of the key and their minutes.**

- ⚠ **A VALUE MATCH IS NOT PROVENANCE (2026-10-21, #206 g).** "614 Top Shot parallels' FMV = a frozen `topshot_parallel_asks` ask × 0.90 ($197,853)" was filed from `fmv_usd = low_ask × 0.9`. 553 of them were ALSO backed by a fresh `badge_editions` ask at the same price — an ask that has not moved matches its own stale copy. The real exposure was 17 + 44. **Before attributing a value to a stale source, count the rows whose value NO live source explains**, and read `algo_version` to learn which writer last wrote it (here `cold-tail-1.0`, not the step under suspicion).

- ⚠ **AN ALARM THAT RE-SENDS AN UNCHANGED FINDING ON EVERY TICK GETS MUTED, AND THEN THE NEXT NEW FINDING IS MISSED (2026-10-28).** `analytics-smoke` paged Telegram on every 30-min tick while `freshness_sales_per_collection` stayed (correctly) red through the Dapper maintenance: 24 identical pages in 11.5 h. **Debounce on the finding's IDENTITY, not the clock** — the route now keys `ops_alert_should_send` on the sorted names of the failing checks (180 min), so a different failing set pages at once and a gate error fails OPEN; `pipeline_runs` keeps every tick plus `extra.telegram_suppressed`. Any other per-tick pager without a debounce is the same shape: reuse `ops_alert_should_send` (or `sendOpsAlert`), never a fresh dedup table.

- ⛔ **A QUEUE ORDERED BY A TEXT ID IS NOT OLDEST-FIRST — it is LEXICOGRAPHIC, and it STARVES THE NEWEST ROWS (2026-10-29).** `get_topshot_subedition_targets()` took its 20k/day batch `ORDER BY nft_id` on a TEXT column: each day's "1…"–"3…" inflow filled the batch, and all 10,000 still-pending rows were ids "4…"–"8…" — the NEWEST Moments, the brand-new Animated/Illustrated parallels among them. The run reported its full 20,000 resolved, so nothing looked wrong; the design note it rested on had reasoned about NUMERIC order. **Order a work queue by an enqueue TIMESTAMP the writer stamps (`queued_at`, a partial index on `(queued_at, id) WHERE <pending>`)**, never by an id whose type you have not read. Fix: `20261029213925`. Same family as `max()` on a text cursor (database.md).

### ⚠ `cron.unschedule` during a run stamps it `failed / 'job canceled'` EVEN WHEN ITS WORK COMMITTED — read the OUTCOME table, never the status (2026-10-30)
To get #217's first production read early, a one-off `* * * * *` job (811) was scheduled and then unscheduled the moment its run appeared in `cron.job_run_details`. The run row then read `status = failed`, `return_message = 'job canceled'`, 3 s in, and a `pipeline_runs` read in the same second showed no row. **Both were wrong.** `reprice_drifted_high_value_rips()` had finished warm in about 3 s and committed. `pipeline_runs` held its ok row (6,507 found / 170 written), and `pack_rips` held 88 TS + 82 AD rows stamped 7:25:00–7:25:10 PM PT. For 2 minutes this session reported "nothing written, rolled back", a failure fabricated from a status field. Rules: (1) judge a cron run by the table it WRITES, not `job_run_details.status`; (2) for a one-off run, wait for `end_time IS NOT NULL` before unscheduling, and make sure the job is idempotent, because the same minute can fire twice.

### ⛔ A PIN PROVES THE BODY, NOT THAT ANYTHING CALLS IT — read the table's FRESHEST rows' writer before fixing a rule inside a function (2026-10-31, #219)
`upsert_wallet_moments` (pinned, drift-guarded, re-pinned green at 9:18 AM PT with a corrected league rule, post-flight re-stamped 719 rows) **had not written a Top Shot row since 2026-05-08.** Every Top Shot `wallet_moments_cache` row created since 05-09 came through `upsert_wmc_batch` + `backfill_wmc_metadata_from_editions`, which filled six columns and never `league` — **603,044 rows NULL**, and `/api/wallet-search`'s NBA/WNBA pills dropped every one of them for five months. The tell was in the 12:08 PM post-apply reading: 4 freshly re-synced rows with `league NULL` — rows the fixed function could not have produced. Before changing a rule inside a function: `pg_stat_user_functions.calls` (or `self_time`) for it, AND the newest rows' `created_at` against the function's last change — if the table is growing and the function's call count is not, you are fixing a fossil. Fixed in `20261031191751` (the fill writes league via `topshot_league_for`); the 603k were backfilled by a self-advancing pg_cron one-off (10k/min, cursor = `max(wallet_address)` of the OFFERED set — never of the FILLED set, or an all-unfillable batch pins the cursor forever; advisory-locked; unscheduled and its table dropped at `last_batch = 0`).

### ⚠ A ONE-OFF BATCH that is IO-bound on a wallet-ordered index slows as the cache cools — hand it to pg_cron rather than babysitting 120 s statements (2026-10-31)
Hand-driven 20–30k-row UPDATE batches went 19 s → 79 s as the walk left the warm region (the SELECT alone read ~3 heap blocks per NULL row: wallet-ordered index over a heap written in walk order). Past ~177k rows the remaining 378k went to a `* * * * *` pg_cron job at 10k rows a tick (3–59 s each, median ~9 s), freeing the session for the commit/docs work. ⚠ `EXPLAIN (ANALYZE)` on an UPDATE **executes it** — the "sizing" probe committed 5,004 rows (harmless here; a trap on anything you meant to dry-run).

## The 4xx-arm wiring rule is enforced for ATLAS lanes only (2026-11-01, PT)
`__tests__/atlas-pgnet-lanes-are-attributed-by-the-4xx-arm.test.ts` derives its population from migrations that name the Atlas host, so a pg_net lane to any OTHER host (Flow REST, Studio) is not checked. Both lanes added 10-31 missed the rule at first: the Atlas pack book was caught by the guard pre-push (`20261101024201`); the Flow REST lock-event lane was not, and was wired by hand (`20261101163057`). For a non-Atlas lane, wire `check_edge_fn_http_failures()` in the creating migration yourself.

### ⭐ An estate-wide burst of bounded-read error groups, 1 user each, is LOAD until measured otherwise — and it has THREE look-alike sources (2026-11-06, PT, #235)
Dozens of `read exceeded Nms` / statement-timeout groups first-seen within ~30 s across edition/set/series/player/team routes read like a DB spell. Measure per-minute load FIRST (`vercel.function_invocation.count`, tooling-gotchas.md). Three sources produced this exact signature in one week: (1) an external unnamed fetcher, ≥ 10 edge regions, 562–1,411 invocations/min vs ~15–90 (10-30, 11-02, 11-06 near 5 PM PT); (2) OUR OWN QA sweeps — 1–3 regions, browser-shaped (images, `/api/analytics/*`), ~5,900 invocations in 6 min; (3) OUR OWN migrations — NO traffic spike, but `supabase_migrations.schema_migrations` versions bracket the cluster (an in-place re-price of `fmv_snapshots` + an `fmv-recalc` `55P03` lock timeout). Discriminators: invocation spike (1, 2) vs none (3); region spread (1 vs 2); migration versions (3). ⚠ A filed "one-off" reading of such a burst is a hypothesis — the 11-06 handoff's was corrected the same evening. Exclude (2) and (3) windows when ranking error groups.


### ⭐ Walk history lives in `pipeline_runs`, not in the per-target state tables, and a walk's row appears when it FINISHES (2026-11-09, PT)
Two misreads from the Dame Time night, both from asking the wrong table:
- **`panini_collector_walks` holds ONE row per username, the latest walk.** At 4:46 AM PT a read of it showed only the 3:20 AM run's usernames, and it was reported as "the 11:20 PM and 1:20 AM runs posted nothing." They had run, 7 walks each. A later walk overwrites the earlier one's row. **Count runs from `pipeline_runs` where `pipeline = 'panini-collector-walk'`, grouped by hour.**
- **A `wallet-backfill` (Top Shot) row is written when the walk finishes, about 4.5 min after it starts.** A chain that looks stalled may be one pass in flight; its `wallet-backfill-heartbeat` row, written at START, is the live signal. A manual `wallet-walk-one` dispatched into an in-flight chain logs `skipped_in_progress` and does nothing. **Check the heartbeat before re-dispatching.**
- A walk cut at its soft deadline continues itself (`MAX_CONTINUATIONS = 8`). Since `572e141` it does so whatever `skip_cached` the first walk was sent with; before that, a new user's signup walk (`skip_cached: false`) stopped at ~900 named. One chain stopped mid-way for no recorded reason (#245).

## Two alarm shapes on LOW-VOLUME lanes (2026-11-12, Claude Code cloud)

- ⚠ **A tick that logs only when it has WORK makes Cadence Collapse read a draining backlog as a collapse.** `espn_athlete_bio_tick` / `espn_search_tick` run every 10 min but `RETURN {idle:true}` without `log_pipeline_run`, so runs/day tracked the 11-08 launch backlog (228 → 10 items/day, all ok) against a baseline of launch days only. Read the function body for an unlogged idle return before calling a lane slow; the fix was a dated `cadence_exempt_lanes` bridge ending when the baseline window is post-launch (`20261112154601`, review_by 11-30), not a permanent exemption.
- ⚠ **`cleared_by_streak` (20 ok runs since the last failure, `20260923231922`) can never fire on a lane that runs ~2×/day**, so a failure_rate alert pooled across a FIX sits HIGH until the last pre-fix row leaves the 3-UTC-day window. `wallet-backfill-continuation` (fix `b87f40e9`, 2 post-fix runs, both deferred ok=true) and `candy-editions-ingest` got `pipeline_alert_suppression` rows that EXPIRE AT THAT EXACT INSTANT (`20261112162254`, `20261112162336`), each premise-checked in its migration and naming what still pages meanwhile. Compute the clear time from the window (`CURRENT_DATE - 2`, UTC days) and the `HAVING sum(runs) >= 5` floor, not from "3 days".

- ⚠ **AN EDITION-RECENCY WINDOW DOES NOT CUT A PER-HOLDER BACKSTOP'S COST — the most-held editions are the ones the engine re-prices most often** (2026-11-13, #248). Restricting `resync_stuck_wmc_fmv` to editions stable for only 6–9 h kept 46 % of Top Shot editions but 88 % of their wallet rows (All Day 37 % / 87 %); the cost is the holder visit, so the lever was cadence (hourly → `33 */2`, `20261113182145`). Size the MARGINAL set in the unit the cost is paid in (rows visited), not in the unit the filter names (editions).

- ⚠ **2026-11-13: a FEED lane is not proven until the OUTCOME it exists for lands.** `topshot_atlas_seed_new_dists` (jobid 874) was written to get a new Top Shot pack EV while on sale; its handoff said "pool and EV follow" from reading the supply tick alone. Measured on 8930: summary and editions landed in 2 min, then `sync_topshot_pools_from_atlas` skipped it because an UNPOOLED dist fills only with a live secondary ask — which a pack on primary sale never has. Read EVERY gate between the feed and the outcome (here: seed → tick → pool fill → EV → MV) before claiming the chain; the widening shipped the same day as `20261113195652` (a dist first seen ≤ 7 d fills without an ask).


### jobid 810 re-prices drifted rips at 1.5×, not 3× (2026-11-14, `20261114132502`)
`reprice_drifted_high_value_rips(100, 1.5)` — `pack_rips.pull_value_usd` is contractually CURRENT FMV, and a 3× trigger left rips at 2.2× stale indefinitely (two LeBron ::23 rips at $950 vs ~$425; the binder's "Pull value" and "Held FMV" disagreed on one moment). On 11-14, of 6,152 Top Shot rips ≥ $100 with a fully priced pull, 0 were past 3× and 1,397 past 1.5×; the one hand-run catch-up re-priced 1,650 (TS 1,397, AD 253; 1,530 down). Rips < $100 stay on `backfill_pack_rip_metadata`'s ~55-day stale leg — a ≥ $10 scan of the same rule timed out at the MCP's 58 s, so size it before widening the floor.
⚠ **A $50 floor is MEASURED to fit (11-14 6:56 AM PT): one real run of `(50, 1.5)` — 14,151 candidates in 33.2 s, ~⅓ of the ~120 s ceiling, 2,050 re-priced.** ✅ **The job runs `(50, 1.5)` since 2026-11-15 ~12:29 PM PT** (`20261115202855`, Trevor: "Set the floor to $50"); revert to `(100, 1.5)` via `cron.alter_job` (migration header). Rips 2026-11: 6,762 ≥ $100 · 14,395 ≥ $50 · 25,964 ≥ $25 (TS + AD).

## ⚠ A CURSOR ON A ROW'S OWN TIMESTAMP MUST TRAIL ITS RUN START — writers stamp at transaction START (2026-11-14, #248)

`fmv-recalc` stamps every snapshot of a batch with one `now()` (~15 s into a ~50 s transaction) and commits at the end. A reader that advances its cursor to its own run start, and runs inside that window, can never see the batch: the rows commit with a timestamp BEHIND the cursor. `refresh_wmc_fmv_changed` cleared the race by 2–3 s on both observed batches (`:08:18` tick vs `:08:20` stamp) — a coincidence of schedules, not a property. Fix: the cursor stops a fixed overlap (5 min) behind the run start, and re-read items are dropped cheaply by an already-applied check. Same shape anywhere a cursor reads `computed_at` / `created_at` written by a long transaction.

- ⛔ **A pg_cron COMMAND IS READ BY MORE INSTRUMENTS THAN ITS SCHEDULER — rewriting it can blind one** (2026-11-14). Repointing `rpc-refresh-perfect-mint-premiums` from a bare `REFRESH … mv_topshot_perfect_mint_premiums_board` to a logging wrapper (`SELECT refresh_topshot_perfect_mint_premiums_board()`) broke `board_mv_refresh_max_stale_hours()`, which finds each MV's job by `command ILIKE '%'||matview_name||'%'` — the wrapper name lacks `mv_`, the join fell back to `watchlisted_at`, and trust health read a permanent false BREACH (2502.9 h) within two hours (inbox `2026-11-14T2211Z`). **Before changing a job's command, `grep -rn "cron.job" supabase/migrations | grep -i "command ilike"` for instruments that key on its text**; the fix was a block comment naming the MV (`20261114221716`).

## ⚠ A CADENCE CHANGE IS ALSO AN ALARM CHANGE — rescale the watchlist row in the SAME migration (2026-11-14, #253)
`20261110222110` moved `refresh_panini_sale_feed_status` from every 30 min to hourly. Its `pipeline_cadence_watchlist` row stayed at 95/185, which had been sized as "about 3 periods" for the 30-minute job. Four days later a single 120 s kill (6:14 PM PT, 11-14) fired Sentinel's Pipeline Silence at 110 min. The job was fine and the view's 2 h 15 m window absorbed the miss. Only the alarm was stale. `20261115034156` rescaled it to 185/245. **Rule: any `cron.alter_job(… schedule := …)` that lengthens a period updates that pipeline's watchlist row in the same migration, and asserts it in the trailing DO block.**

## ⚠ A COST BAR ON ONE LANE CANNOT JUDGE A FIX WHOSE POINT IS RETIRING ANOTHER LANE'S WORK (2026-11-15, #248)
The #248 fast-lane fix (`20261114171317`) carried a pre-registered bar: PostgREST reads/call ≤ 7,195, else revert. Reads were measured as pg_stat_statements deltas.
- One-hour windows read 5,907 / 12,324 / 6,979 / 9,062 reads/call. A few heavy ticks carry the cost, so a single 1 h window can land on either side of the bar.
- Pooled over 3 h it read 9,146, which is over the bar. The read share of buffers stayed ~12 %, so the excess was work (2.1× blocks touched), not a colder cache.
- Judged alone, that is a revert. But the fix existed so the backstop (job 617, ~140k–395k reads per run) could drop from 12 runs a day to 1. Estate-wide that is about +1.3M reads/day against −1.5M to −4.3M/day, so the pair is net-negative IO.
- Reverting would have restored the 0.8 % miss rate and saved nothing once the backstop went back to 2-hourly.
- **Size a cost bar against every lane the change moves, and pool ≥ 2–3 h before reading a mean dominated by heavy ticks.**

## ⛔ A SECOND WRITER FED FROM A LAGGING CACHE SILENTLY REVERTS A FRESHER LANE — and an "already applied" ledger then hides it (2026-11-15, #248)
`reconcile_wmc_fmv_for_wallet` (job 446) copied `edition_fmv_current` into saved wallets' wmc rows. That table refreshes at :59 and lags the newest snapshot by up to ~2 h. The fast lane writes the newest snapshot ~5 min after it lands.
- So 446 wrote the OLD price back over the lane's new one. `rwfc_applied` then told the lane there was nothing left to do.
- The tell was `xmin`: the stale rows were written by a transaction *after* the lane's, and every wallet was one 446 had reconciled at that minute.
- Fixed in `20261115204212`: skip an edition the lane applied after the cache last refreshed, when the two disagree. Pinned in `supabase/tests/reconcile_wmc_fmv_for_wallet.sql`.
- **When a gated lane records "done", grep every OTHER writer of the same columns and check what each reads from. One that reads a slower source undoes the lane, and the gate makes it permanent.**


## One request id is one render, not a storm (2026-11-16, PT)

Six `[pack-detail]` panels "failed in the same second" read like a prefetch storm of many pack pages. The log lines all carried ONE request id (`GET /panini-blockchain/collection`) at the same millisecond, so they were one pack render whose whole fan-out timed out together. Its trigger was never established. **Before attributing a burst, read the request ids. Then measure the mechanism directly instead of inferring it from the errors.** Here the direct measure was counting `_rsc` prefetch requests per page view in Playwright: the Top Shot pack-market board fired 20 pack-page prefetches per view before `prefetch={false}` and 0 after. The fix shipped on the documented rule (the 11-12 `/teams` storm), and the ledger says it was not proven by this incident.


## 2026-11-17 — the schedule outage, the deletion alarm, and a rotation that buried its failures (PT)

**GitHub stopped delivering `schedule` events to the WHOLE repository after `.github/` was deleted (1:16 AM) and restored (6:22 AM).** 0 scheduled runs from 12:59 AM PT on, while `workflow_dispatch` worked and every workflow read `active`. Tried without effect: REST disable/enable ×30, web-UI disable/enable, comment and real `cron:` edits pushed as the owner, every cron rewritten `m` → `m-m`, and a brand-new workflow (`schedule-probe.yml`, new id, never fired). Remaining levers: the repository-level Actions toggle (Settings → Actions → General, Trevor's call) and GitHub Support (text in `docs/handoff-2026-11-17-daytime-audit-pass.md`, addendum 4). ⚠ **While dark, the GitHub-ONLY lanes need a hand dispatch** (12 files listed in that addendum): pg_cron / cron-job.org primaries kept data fresh, but `topshot-sales-history-backfill`, `pinnacle-owner-discovery` and the UFC Aptos ingest have no other scheduler. Delete `schedule-probe.yml` once schedules return. ✅ **OUTCOME (11-17 7:03 PM PT): schedules came back after 18 h, cause NOT established.** Ten workflows fired within six minutes, then the usual bursts hours apart. The repo-level Actions toggle (5:07 PM) did nothing visible for two hours; the first run came ~45 s after an unrelated push, with a new workflow file and other workflow edits in the same two hours. ⛔ **Do not record any one of those as the fix — if it happens again, expect to wait, and cover the lanes meanwhile.** ⛔ **GitHub Support is not a lever on the free plan:** ticket 5020807 was closed in under a minute as self-service only. **What covers a dark scheduler without a stored token:** (1) the laptop task `scripts/gha-schedule-fallback.mjs` (stands down by itself; carries the INPUTS that make a dispatched run do what the scheduled one does — ⚠ a bare dispatch of `ufc-aptos-sales-ingest` is a DRY RUN); (2) `schedule-relay.yml`, one long job that dispatches due workflows with its own `GITHUB_TOKEN` and re-dispatches itself (a workflow's token MAY create `workflow_dispatch` runs; proved live). Both were built the same evening by two sessions answering one message — ⚠ **grep `scripts/` for the tool before building it, even mid-incident.** ⚠ **A burst after a long gap is how this scheduler normally looks** (11-16: 0–7 runs per hour, several empty hours), so 30 quiet minutes proves nothing in either direction.

**⭐ An alarm for "the repo lost its files" must live OUTSIDE the repo and deliver OUTSIDE GitHub.** Any workflow is deleted by the commit it would report, and the laptop runners pulled the same deletion at 5:15 AM. `rpc_main_tree_watch()` (pg_cron 893, every 10 min, `20261117233007`) reads 7 sentinel files on `main` via pg_net from `raw.githubusercontent.com`. A 404 → `check_main_tree_missing()` → a **critical** row in `get_pipeline_alerts()` → `/api/check-alerts`, which is driven outside GitHub (it ran ~every 20 min all through the outage). Proved with a planted 404 rolled back inside a DO block. ⚠ Renaming a sentinel file pages too; `__tests__/main-tree-watch-sentinels-exist.test.ts` catches that in CI. ⓘ Testing a pg_net two-tick probe by hand: `now()` is frozen for the whole transaction, so `pg_sleep` inside one `execute_sql` does not age the requests. Make a separate call.

**⛔ A rotation keyed on LAST ATTEMPT sends a failed item to the BACK of the queue.** `panini_team_walk_plan_for` ordered by `last_attempt_at`, which every walk stamps, complete or not. A walk that stopped at one flaky page therefore waited the full ~23-day cycle, and 5 NFL teams had never completed and never been retried. The key is now `greatest(last_complete_at, last_attempt_at − 21 days)` (`20261117230420`): a failure buys ~2 days of freshness, healthy items keep their order, and an always-failing item recurs about every other night where it can be seen. **Ask of any "stalest first" queue: does a FAILED attempt count as fresh?**

## A QA sweep is a load generator — match its clock window before filing an error group (2026-11-20)

The 1:27 AM PT follow-up on the 11-19 evening audit called `/api/analytics/sales/leaderboard` 57014 ×3 "the only repeater, worth a daytime look". Every one of those, plus `panini_deal_board_all` and the `refresh-insights-cache` 60 s kill, was stamped 10:37–10:38 PM PT — the minute the same session's 116-page `light-contrast-sweep.mjs` loaded `/analytics` (16 leaderboard requests) while its own `REFRESH MATERIALIZED VIEW` ran 83.6 s under `postgres`. This is the standing rule "establish WHO generated it before believing WHAT it says", with the session as the who. **Before filing a Vercel error group found during or after a pass, list the pass's own sweeps and one-off DB statements with their PT windows and discard the groups that sit inside them.** `get_runtime_errors` gives only first/last; `get_runtime_logs` with a 15-minute `since`/`until` around `last` shows the request parameters, which is what identified the sweep.

## "Is it delivering?" is measured against the rate BEFORE the incident, never the rate the config writes (2026-11-20)

After the 11-17 GitHub `schedule` outage, two passes read "GitHub delivered 62 of ~817 expected scheduled runs in 24 h" and held the cleanup for three days. The 817 is the sum of the cron lines; GitHub has never delivered that to this repo. The three days before the outage read **72 / 69 / 58 runs a day, in bursts up to 6.0 h apart, with as few as one run in a 6-hour window** — so 62 was full recovery. Two consequences of using the written rate as the baseline: the hold itself, and a stand-down rule ("any schedule run in the last 90 minutes") that could not tell normal burstiness from an outage, so the laptop fallback dispatched ~190 runs a day on top of GitHub's own for three days. **Before calling a recovered system degraded, read the same counter for a window that ends before the incident began** (`gh api "repos/<repo>/actions/runs?event=schedule&created=<from>..<to>&per_page=1" -q .total_count` per day), and size any "is it back" rule on the worst healthy window, not on the config. The rule now: ≥ 8 schedule runs in 12 h (healthy minimum 15 / 19; outage 0) — `githubIsDelivering` in `scripts/gha-schedule-fallback.mjs`.

## Three lane defects one estate screen found, and the query for each (2026-11-21 evening)

- **A permanently-gone target re-asked forever fails the lane at a steady rate.** `topshot_pack_supply_tick` re-asked dist 8881 (disabled, delisted 10-04) every 30 min; Atlas 404'd `not_found` **546 times** and the lane read ~36 failed runs/day. Fix (`20261122031811`): a summary 404 `not_found` for a drop that is disabled or unlisted for 48 h is `gone` (parked 30 d), while a LISTED drop's 404 still fails. Same shape as the Panini walker's 24 h `not_found` back-off (`20261111034703`). **Tell:** one key carrying nearly all of a lane's failures — group the request table by target and status.
- **A count equal to the size of what was READ is not a write count.** `ts-listings-atlas-sync` logged `rows_written` = the open book (86.7k) while the differential sync wrote ~500–650 rows (`20261122034049`). **Detector:** lanes whose `rows_written` is large and nearly constant run to run (`stddev/avg` small over 24 h) — then read `extra` to tell a real full rebuild (MV refresh: honest) from an inflated counter.
- **A walk whose remaining population can never yield still costs its full cadence.** `topshot-onchain-art-backfill` filled 0 rows/day from 10-19 (after filling ~3.8k/day 10-15→10-18) while re-lapping ~1,070 editions the resolver has no entry for. Fix (`7f4c6e064`): a completed, error-free, zero-fill lap rests the leg 7 days. **Tell:** `pipeline_runs_daily` — `rows_found > 0`, `rows_written = 0` for many consecutive days after a period of real writes.

- **A new pg_cron job's FIRST runs are the test nobody runs — and a job failing every run is invisible to a fleet RATE arm (2026-11-22).** `rpc-portfolio-snapshot-packs` (job 901) shipped with `SET statement_timeout = '300s'; CALL …` — the documented trap: a multi-statement command is one transaction block, so the procedure's `COMMIT` raised `invalid transaction termination` on every run. Two nights, 0 of 58 snapshots filled, no `pipeline_runs` row (it logs at the END, so a failure before that writes nothing), and the fleet arm (≥ 10 failures / 6 h) never fired. Fix `20261122150559` (bare `CALL`, budget under the 120 s role default, more slices) + Sentinel arm **`pg_cron Job Failing Every Run`** (`check_pgcron_recent_failures('48 hours')`, every run failed, ≥ 2 runs). **Before calling a new job shipped, read its first `cron.job_run_details` row, not the migration's success.** A procedure that COMMITs is scheduled as a bare `CALL` — prove a long budget with a one-off pg_cron run (the plain-`CALL` jobs on this instance have never been observed past 120 s).

- **`rpc-wallet-pack-value-cache` (2026-11-22, `20261122170115`) — `16 * * * *`, `CALL public.refresh_wallet_pack_value_cache(90);`.** Fills `wallet_pack_value_cache` for every saved Flow wallet, stalest first, skipping rows < 50 min old, COMMIT per wallet; logs `pipeline_runs` `wallet-pack-value-cache` (`extra.filled / failed / over_budget / seconds`). Measured 11-22: 81 s then 59 s for 58 wallets, 0 failed. Watch `over_budget` — it rises as wallets grow; wallets past the 90 s budget roll to the next hour (the role's 120 s statement_timeout is the hard wall). Added at 9:15 AM PT 11-22, before the 10:20 AM lane-budget steer; the retirement candidate that would net it to zero is `rpc-portfolio-snapshot-packs` (job 901) — fill the nightly snapshot's pack columns from this cache instead (not done: job 901 has not yet had its first clean night). **Scheduled for Wed 11-25 9:07 AM PT** as a one-off verify-then-swap task (trig_012bJdq21ivj5hvHJzhoUiQM). ✅ **DONE 11-25 ~5:40 PM PT by hand (`20261126013806`)** — the laptop task never ran (job 901 still active, no ledger line at 5:45 PM PT): both jobs clean since 11-23, the procedure now ends with the snapshot fill (logs `portfolio-snapshot-packs`, `extra.source='wallet_pack_value_cache'`, only on hours with unfilled rows) and job 901 is unscheduled. Dry run vs 11-25's job-901 values: 58/58 fillable, $235.8k vs $236.3k, 8,591 vs 8,612 packs. ⚠ The fill runs AFTER the per-wallet loop, so a run killed at the 120 s wall skips it that hour (the next hour fills). ⚠ A **one-off task bound to the laptop can silently not fire** — re-check its effect, not its existence, on the due date.


## ⚠ A long one-off backfill on pg_cron: a FUNCTION under a SET timeout, not a PROCEDURE with COMMITs (2026-11-22, PT)

The sealed-pack value backfill's first job (`CALL backfill_portfolio_snapshot_pack_values(…)`, 3:19 PM PT) died at the **120 s default statement_timeout** before finishing one owner. A pg_cron `CALL` is ONE statement: COMMIT inside the procedure does not re-arm the timer (see statement-timeout-cannot-be-rearmed), and a `SET statement_timeout = …;` prefix turns the command into a transaction block in which COMMIT cannot run. What worked: a FUNCTION called as `SET statement_timeout = '600s'; SELECT fn(…, p_budget_seconds => 300)` — one transaction per run, a soft budget checked between units, and a stamp (`pack_value_basis = 'backfill_failed'`) so one bad unit cannot block the queue. Unschedule the one-off job when its "still NULL" count reaches 0 (jobs 916/917/918, all unscheduled 2026-11-22). ⚠ The budget is only checked BETWEEN units: one slow unit runs past it — bound the unit's own read (here: page `get_wallet_pack_history` status `held`, then newest-event-first until the window, not every page — ~19 s/page on a 15.6k-rip wallet).

## ⚠ A cursored sweep can be dead on HALF its pages and every lane-level instrument stays green (2026-11-23, PT)

`compute-allday-pack-ev` walks 3,211 distributions 40 per tick (~40 h cycle). After the 11-18 Studio → Atlas port, every tick from offset ~1,440 to ~3,000 wrote **0** EV rows (`nodes_price_or_slots_unknown` 40/40: Atlas sends `numberOfPackSlots` but no `price` on older distributions), while the other half wrote normally. The lane's 48 h `rows_written` was healthy, `ok` was true on every run, the silent-degradation screen (0 rows over the whole window) could not fire, and the board's freshness arm read the half that worked. The only visible symptom was a week later: `pack_ev_latest` stale-3d 184 → 1,887, filed as "probably retired packs".

- **The tell is POSITIONAL:** group a cursored lane's runs by `extra->>'offset'` (or cursor) and look for a contiguous band of `rows_written = 0` that repeats every cycle. A whole-lane zero count averages it away.
- **For a SNAPSHOT lane (it should write every node it reads), `found > 0, written = 0` is a defect signal; for a DELTA lane it is normal.** Screen 11-23 ~8:30 AM PT: of 40 lanes with ≥ 10 found-but-zero runs in 72 h, the snapshot-shaped one was `snapshot-pack-asks` — and it checked out: Atlas's own census (SearchDistributions, `packNumListed > 0`, all 3,211) said exactly **953** listed All Day distributions, the figure the lane had reported unchanged for 4 days. A static count is not a frozen source until an independent census disagrees.
- **Follow-up 2026-11-24 ~7:50 AM PT (Cowork cloud): the stale-3d tail settled at 950, not near 184.** It was 950 at 10:55 PM PT 11-23 and 950 again ten hours later, with every tick `ok`. The 24 h runs carry no price/slots gaps (`nodes_price_unknown` / `nodes_slots_unknown` 0). The unwritten nodes are now `nodes_no_fmv_coverage` (e.g. offset 160: 23 of 40, all single-edition packs with no FMV) and `nodes_no_editions` (offset 3160: 38 of 40). Those are honest skips: EV can't be computed without FMV or editions. Their old snapshots age, but the public board only shows < 48 h snapshots, so none are served there. ⚠ **Open:** whether the pre-11-18 Studio lane wrote these same nodes (making 184 → 950 a coverage loss, not just aging) is unmeasured. Settle it by comparing the `dist_id`s stale > 3 d against the ones written in the 11-10…11-17 window.
- **Read the counter's PARTS before believing its name:** `nodes_price_or_slots_unknown` hid which field was missing; v12 split it (`nodes_price_unknown` / `nodes_slots_unknown` / `nodes_price_carried`). Fix + verification: ledger 2026-11-23 ~8:00 AM PT.

## ⚠ Split a lag distribution by INGEST MINUTE before crediting or blaming a cadence lever (2026-11-23, PT)

Trevor moved the Top Shot sales indexer (cron-job.org) to every 5 min.
- **Same-morning read:** Top Shot sale-ingest lag p50 **15.0 → 3.7 min**, but p90 only **53.8 → 46.6**.
- **Bucketing late sales by `ingested_at` minute** showed every on-chain sale more than 20 min late landed at **`:54`**, about 28 % of them.
- **Mechanism:** the indexer PARKS sales whose edition is not yet mapped (`extra.unmapped_parked`, 1–20 per run). They reach `sales` only via job 476 `topshot_resolve_unmapped_via_atlas` (was hourly `:50`) and job 474 `promote_unmapped_sales` (was hourly `:54`). The tuned lane was not the binding one.
- **Fix `20261123185838`:** 476 `7-59/10`, 474 `9-59/10`. ⚠ **Correction 11:15 AM PT:** `promote_unmapped_sales` enforces a **20-min minimum gap** per collection (`c_min_gap`, 08-30, sized for All Day's 104k backlog), so on the 10-min schedule every other 474 run logs `skipped_recent_run` (rows NULL, honest). Effective drain = **every 20 min** (first real one 11:19 AM PT). Expect p90 ~20–30 min, not ~15. A Top Shot-only gap (its drain is 1–2 s) would be a pinned-function change — **shipped 1:08 PM PT as `20261123210830`** after the early read (11:20 AM–1:03 PM PT: p50 3.8, p90 24.8, n 129): gap per scope (Top Shot 5 min, others 20), 476 `1-59/5`, 474 `3-59/5` (off :X7/:X9, the two busiest minutes of ten). **Check a callee's own rate gate before tuning its schedule.** Cheap: 0.4 s and 2.1 s avg. Atlas probes stay capped (12/run, 14-day per-nft stamp).
- **The general rule:** a lag tail that clusters on ONE minute-of-hour is a downstream hourly drain, not the upstream interval.

## Lock or IO? Sample the job's backend through one slow tick (2026-11-22, PT)

`atlas_listing_verify_tick` (job 466) ran ~2× slower on its `:X6` ticks: offers step 13.1 s vs 3.0 s at `:X1`. Its read parts EXPLAIN at ~0.6 s warm, and a writer of the same table (`close_sold_topshot_listings_and_floors`, `:X5`) suggested lock waits.

The sample settled it. Over the 23:16 tick, **16 of 18 s were `IO/DataFileRead` and `pg_blocking_pids` was empty**: cache pressure from co-scheduled jobs (`sync_sales_from_atlas`, `rpc-wmc-fmv-reconcile-saved`, the hourly Panini rollup). No plan or lock change helps, and moving the tick only moves the collision, so nothing shipped. The recipe (one `execute_sql` call: it sleeps to the next `:X6`, ≤ 60 s total):

```sql
create temp table if not exists _w(ts timestamptz, wet text, we text, blocked_by int[], other text);
do $$ declare t timestamptz := date_trunc('minute', now()) + interval '1 minute'; begin
  while extract(minute from t)::int % 10 <> 6 loop t := t + interval '1 minute'; end loop;
  if t - now() > interval '38 seconds' then raise exception 'too early: %', t - now(); end if;
  perform pg_sleep(extract(epoch from t - now()) + 1);
  for i in 1..18 loop
    perform pg_stat_clear_snapshot();   -- pg_stat_activity is snapshotted per transaction without this
    insert into _w select clock_timestamp(), a.wait_event_type, a.wait_event, pg_blocking_pids(a.pid),
      (select string_agg(left(b.query,50),' | ') from pg_stat_activity b where b.pid = any(pg_blocking_pids(a.pid)))
      from pg_stat_activity a where a.query ilike '%<job function>%' and a.pid <> pg_backend_pid() and a.state='active';
    perform pg_sleep(1);
  end loop; end $$;
select * from _w order by ts;
```

⚠ The `pg_stat_statements` figure that flagged it (428k blocks/call) was a since-08-12 average (`pg_stat_statements_info.stats_reset`). Read `pipeline_runs` per-step `duration_ms` for today's cost first.

### ⚠ Pausing a lane is TWO edits: the scheduler AND its `pipeline_cadence_watchlist` row (2026-11-23)

A lane paused on cron-job.org (or `cron.alter_job(active := false)`) keeps its active watchlist row, so `detect_stalled_pipelines()` — and the GHA watchdog, Sentinel cadence arm and dead-lane backstop that read it — report the deliberate pause as a stall. Set the row `is_active = false` with the reason in `notes` in the same turn (`20261123220749` did this for `topshot-buyer-backfill-historical`), and re-activate it when the lane is un-paused.

### ⛔ A rate gate EQUAL to its schedule period skips about half the ticks (2026-11-23)

`promote_unmapped_sales` skips a scope whose `last_run_at > started_at − gap`. With the gap set to 5 min on a 5-min pg_cron schedule (`20261123210830`), pg_cron's start jitter (each run starts ~0.2–0.3 s past the minute, varying) put the next tick a fraction of a second UNDER 5 min after the recorded start: **14 of 33 ticks skipped**, so every parked sale waited two ticks. Fixed with a 4-min gap (`20261123235536`). **Set a gate strictly below the period, by more than any start jitter, and pin the boundary in the test** (a run `period − 0.3 s` after the last must pass). The tell in `pipeline_runs`: `skipped_recent_run` rows whose `last_run_at` is exactly one period earlier. ⚠ It was found by splitting the lag by PATH (direct vs promoted); the pooled p90 had improved and looked like success.

### ⛔ A backtest baseline must use only data that had LANDED by the scored moment — `sold_at < t` is not enough under ingest lag (2026-11-24)

`scripts/panini-fmv-paired-read.sql` scored the published FMV against a naive last-3 median of sales with `sold_at < t`. Panini sales land 12–160 h after `sold_at`, so naive's window held sales the engine could not yet have seen: worth **+10 points on HIGH** (61.4 vs 51.3, n 2,184). Only 17 of 2,262 of those "newer" sales were in the DB before the scored sale. With `first_seen_at < t` the two read 51.3 / 51.3, so the 10-20 → 10-29 "engine trails naive" gaps were this artifact. ⭐ The tell: split by "naive saw a sale newer than the snapshot". On the rows where it didn't, engine = naive; the whole gap sat on the rows where it did. Any baseline over a lagged feed needs an ingestion-time filter (`first_seen_at`, `ingested_at`), not an event-time one.

## ⚠ "The rest stays NULL for the next run" is a claim about a CALLER — name it (2026-11-25, PT)

`wallet-backfill-ufc`'s enrichment chain logged `deadline reached … the rest stays NULL for the next run`. The drain written for exactly that remainder (`/api/cron/ufc-enrichment-drain`) had had **no caller since cron-job.org disabled it on 10-18** (0 `pipeline_runs` rows in retention), so 114 rows stayed unkeyed until the trust arm fired.
- **A log line that defers work is only as true as the schedule behind it.** Grep for the deferred route's callers (cron-job.org, pg_cron, GHA, vercel.json, in-repo fetches) before trusting it.
- The fix shipped both halves (`ded424306`). The producer hands its remainder to the drain itself (`lib/chains/flow/ufc-drain-handoff.ts`), and the drain is a `dead-lane-backstop.yml` lane as the backstop. Its egress is pinned in `scripts/check-lane-egress.mjs`.

## ⚠ Two lessons from the 2026-11-25 evening pass (Claude Code cloud, PT)

- **A deadline checked BETWEEN chunks needs a FIXED headroom of at least one chunk's worst case, not only a percentage of the timeout.** `refresh_wmc_fmv_changed` budgeted 60 % of `statement_timeout`: 18 s under the route's 30 s PostgREST cap left 12 s, while one chunk can wait `lock_timeout` (8 s) before working. 5 route ticks in 11 h died at exactly 30 s. `20261126033441` made it `GREATEST(LEAST(0.6×t, t − 20 s), 5 s)`: route 10 s, `cron_heavy` 600 s unchanged at 360 s. The first 17 runs after had 0 failures and a 14.2 s max (was 20–28 s).
- **Retiring a lane retires its HELPERS.** The 11-18 Studio retirement paused three lanes but left `rpc-head-sweep-cursor-unlatch` resetting their cursors hourly for 7 days. It could never find work, and the Zero-Yield arm flagged it. When pausing a lane, grep `cron.job.command` and the function bodies for its cursor or state tables, and pause every job that only serves it, with its watchlist row (`20261126035731`).
- **Two jobs that write one table in different row orders: separate their START MINUTES before reaching for a lock (2026-11-26).** `rpc-ts-sold-floor-clear` (jobid 825, ~17 s) and `rpc-atlas-market-drain` (`1-59/2`, ~13 s) both update `topshot_atlas_market_events`. Every one of the floor clear's 5 deadlocks from 11-24 to 11-26 fell on an ODD minute, where both started in the same second. `20261126150605` moved its odd ticks back one minute (`4,10,14,24,30,34,44,50,54`, same 9/h). Rejected: (a) sharing the drain's advisory lock, because the drain uses `pg_try_advisory_xact_lock` and SKIPS when it is held, so it would lose ~6 of 30 ticks/h of market feed to cure ~3 self-healing failures/day; (b) `SKIP LOCKED` in the floor arm, because a skipped sold listing stays open after its floor is cleared, and the next listings sync can re-read it as the floor with nothing left to clear it (database.md, the 11-25 rule). **Before moving a job, measure pg_cron seconds started per minute** (`cron.job_run_details`, 24 h). Minute 4 = 36 s/h vs 5 = 55, so the move was load-neutral.

  ↳ ⚠ **The move fixed the deadlock and doubled the moved ticks' cost — check what ELSE starts on the new minute (2026-11-28, `20261128183106`).** `:x4` is where two heavy `4-59/5` lanes start (625 `ts-edition-verify-undercut`, 619 `wallet-pack-pulls`, ~27 s a call). The never-moved `:10/:30/:50` ticks were the control: p50 12.6 → 14.7 s across the move, while the six moved ticks went 15.5 → **32.1 s** (deadlock failures 3 in 124 → 2 in 308). Fixed by `0,10,20,30,40,50` — still all even (deadlock fix holds), max gap still 10 min, 9 → 6 ticks/h, ~237 → ~90 s/h of DB time. **Picking a start minute is two checks, not one: the job it must avoid, AND every `N-59/k` family that already starts there.**

## ⚠ WHICH pg_cron JOBS THE 120 s CAP ACTUALLY BINDS — by OWNER, not by duration (2026-11-28)

The database default `statement_timeout` is **120 s**, but it is not every job's ceiling. Three facts decide it (all read live 2026-11-28):
- **Owner `cron_heavy` → 600 s** (`pg_roles.rolconfig statement_timeout=600s`). Its jobs routinely run 200–600 s and succeed (jobids 616, 617, 303 …). Do not "fix" one for running long.
- **Owner `postgres` → 120 s**, unless the command carries a `SET statement_timeout = '…s';` prefix (30+ jobs do; postgres-owned 638 / 436 / 818 succeeded at 211 / 189 / 169 s with it).
- **A function's own `proconfig statement_timeout` is INERT under pg_cron** — `refresh_topshot_moment_id_editions()` declared 300 s and still died at 120 s every time it crossed it (fixed by the prefix, `20261128162818`).
- **Self-budgeted functions are not near-cap risks:** `refresh_saved_wallet_acquisitions(90)` (jobid 886, p50 93 s / max 119 s) and `refresh_wallet_pack_value_cache(90)` (913) stop themselves at `p_budget_seconds` — the 90 was chosen to fit the cap. ↳ ⛔ **CORRECTED 2026-12-08 (inbox `2026-12-08T1910Z`): a budget checked BETWEEN items is not a bound — a run ends at budget + one item.** 886's heaviest (wallet, collection) pair took 44.2 s, so a pair started after second ~76 crossed the 120 s cap; the kill rolled back the whole run (12-07, 12-08). Now hourly at `:41` with `(45)` (migration `20261209032344`): same daily work, worst pair ends by ~89 s. **Size such a budget as cap − the slowest single item, read from the per-item stamps, not the run average.** 913 is safer by construction: it COMMITs per wallet and orders the heaviest wallets first, so a late item is small.

**The sweep that finds the real ones** — postgres-owned, unprefixed, typical run ≥ 60 s; then read each function's arguments for a budget before acting:
```sql
with r as (select jobid, percentile_cont(.5) within group (order by extract(epoch from end_time-start_time)) p50,
                  max(extract(epoch from end_time-start_time)) mx
             from cron.job_run_details where start_time > now() - interval '7 days' group by 1)
select j.jobid, j.jobname, round(r.p50) p50, round(r.mx) mx, left(j.command, 70)
  from cron.job j join r using (jobid)
 where j.active and j.username = 'postgres' and j.command !~* '^\s*set ' and r.p50 >= 60 order by r.mx desc;
```
On 2026-11-28 it returned 886, 913, 914, 828 — all self-budgeted or far from the cap — after 632 was fixed.

## ⚠ `cron.job_run_details` can batch-stamp `end_time` — a per-job duration there is not the job's duration (2026-11-28, ~8:38 PM PT)

Found chasing an apparent ":06 pile-up" (Claude Code cloud; ledger 11-28 evening). Every job started at :06 (and often :36) **ended within ~25 ms of the others, every hour** — Panini, Top Shot, ESPN, trophies alike — so the lanes looked 2–7× slower at :06 than at any other minute. A live `pg_stat_activity` / `pg_blocking_pids()` sample across the 8:36 PM stall showed **no session blocked by any lock**, and the lanes' OWN `pipeline_runs.duration_ms` for the same ticks were short: `topshot-index-unmapped-hydrate` 3.6 s (pg_cron: 44 s), `moments-hydrate-at-rip` 4.7 s (44 s), `espn-search-crosswalk` 4.4 s (44 s). The cluster's `end_time` matched, to the millisecond, the moment one co-started long job (`ts-listings-atlas-sync`, 43.5 s / 22.5 s) finished. `cron.use_background_workers = off` here (libpq-polled jobs), consistent with completions being COLLECTED late — the mechanism is an inference; the measurement is not.
- **Size, 24 h to 11-28 ~8:40 PM PT:** 140 runs / ~4,000 s of 175,361 busy-seconds (~2.3 %) meet a strict batch-stamp test (same start second, end within 50 ms of a longer co-starter). So estate-level busy-second TOTALS are only mildly inflated — but **a per-job or per-minute duration read from `job_run_details` can be 10× the real work.**
- **Rule:** to judge ONE lane's cost or a slot's contention, read the lane's own `pipeline_runs.duration_ms` (or pgss blocks/call), never `end_time − start_time`. A run of identical end times across unrelated jobs is this artifact, not a shared lock — check the self-reports before moving any schedule.

## ⛔ A FIXED ROW CAP SIZED FROM A PROBE IS A GUESS AT A COST THAT IS NOT STABLE — TIME-BOUND THE LOOP (2026-12-03, Pinnacle derive)

- **Case:** `derive_pinnacle_wmc_from_catalog()` (hourly `pinnacle-wmc-render-id`, :37 PT) was fixed three times in one evening. (1) 5:30 PM: split into an underived arm + a 1/24 drift slot, sized from READ cost. Still timed out. (2) 5:52 PM: arm A capped at 1,200 rows, sized from a WRITE probe (~56 ms/row cold). Passed once, then 7:37, 8:37, 9:37 and 10:37 PM all timed out. (3) 11:15 PM (`20261204071537`): arm A in 200-row chunks under a 45 s `clock_timestamp()` budget, with arm B only if budget remains.
- **Measured, not inferred:** the function is fast in isolation. Called as `postgres` on the live 4,000-row backlog (rolled back) it did 1,339 rows in 7.4 s, and arm A alone ran at ~2 ms/row. In production, `postgres_logs` show the 10:37 PM call killed by `57014` at 10:39:25 PM PT, **inside arm B**. Arm B joins only 3–5k rows per slot, so the 90 s was spent by the two arms TOGETHER. `detect_pipelines_without_success` timed out in the same minute. The cause of the :38 slowness is **NOT established**: `job_run_details` durations of co-scheduled wmc writers are suggestive only (see the batch-stamp section above: they can read 10× the real work).
- **Rule:** when a statement's per-row cost depends on what else the estate is doing, a fixed `LIMIT` sized from any probe will fail on the busy minute. A failed call commits NOTHING and hands the next tick a double backlog, which is a feedback loop. **Loop in small chunks under an elapsed-time budget well inside the timeout** (each chunk its own statement, picking only rows the chunk WILL change, so a short chunk means "done", not "jammed"). Then a busy hour does less work instead of none. ⚠ And **read the killed statement's `context` in `postgres_logs` before sizing anything**: it names the line that was running, which is how arm B (not arm A) turned out to be the one killed here.
- ⭐ **Follow-up 2026-12-04 ~1:50 AM PT (Claude Code cloud) — the time-bounded version was killed again at the 1:37 AM tick, and the slow part is now MEASURED: cold pages.** `postgres_logs`: `57014` at 1:39:42 AM PT, function **line 85 = arm B** (no `still waiting for ShareLock` line for that call, so not a lock wait). Arm B has no budget of its own: it starts whenever arm A finished inside 45 s, and a kill there rolls back arm A's chunks too (`derived 0`). Its read, run alone on a quiet minute (~1:45 AM PT, `EXPLAIN (ANALYZE, BUFFERS)` of the join for the current slot): **4,375 joined rows, 3,440 blocks read from disk, 4.8 s; the identical statement straight after: 0 disk reads, 25 ms.** `wallet_moments_cache` does not stay cached (1.9 GB heap, 7.6 GB of indexes), so at :38, beside the other wmc writers, those ~3.4k random reads are what runs out the clock. A killed call leaves the pages cached, so the caller now **re-sends the derive once on `57014`** (`app/api/cron/pinnacle-wmc-render-id/route.ts`, `extra.derive_attempts`; never on another error, and not when the run is too far in to fit another 90 s call). ⚠ That is a mitigation on the caller. The function still wants one of: start arm B only when elapsed < ~15 s; or run arm B inside `BEGIN … EXCEPTION WHEN query_canceled THEN NULL; END` so a kill there keeps arm A's work (everything after the catch is one `RETURN`, which is the only shape where that is safe — R118). Read `extra.derive_attempts`: a steady 2 means the function fix is still owed; `derive_error` with attempts 2 means the re-send did not help and the premise here is wrong.
- **Follow-up 2026-12-04 ~5:55 AM PT — the second option was written and staged, then APPLIED 6:57 AM PT 12-04 as `20261204145649`** (`supabase/migrations/20261204145649_audit_20261204_derive_pinnacle_wmc_drift_arm_kill_keeps_underived.sql`, pin `supabase/tests/derive_pinnacle_wmc_from_catalog.sql`). The drift arm runs in its own `BEGIN … EXCEPTION WHEN query_canceled` block, logs one failed `pinnacle-wmc-drift-arm` run and returns. ⭐ Two things the local proof showed that are worth keeping: the previous body, under the pin's kill section, dies at **line 85**, the line `postgres_logs` named in production, so a pg_sleep trigger gated on `OLD.<col> IS NOT NULL` reproduces a kill in one arm of a two-arm function exactly; and the handler catches `query_canceled` ALONE, with a pin case that an ordinary error in the same arm still fails the call. `WHEN query_canceled OR OTHERS` is right for a record-and-exit handler at the end of a run; in the MIDDLE of a function it would turn every error in that arm into a logged miss.
- **Follow-up 2026-12-05 (Claude Code cloud, attended) — two more fixes in one day; the last one MOVED the arm, and why that does not contradict "the lever is the work".** 9:05 AM PT `20261205170447`: the drift arm reads its slot's ids once and writes 50-row chunks under a 75 s budget. 11:38 AM PT it was killed again with `rows_found` NULL, so the kill was in its READ (2.4 s / 4,132 blocks cold on a quiet minute), which ran only after arm A's ~45 s and only at :37/:38. ⭐ **A row cap or write chunking cannot help a slow READ, and a read inside one statement cannot be time-boxed** (statement-timeout-cannot-be-rearmed). 2:52 PM PT `20261205224900`: the drift arm became its own function, `derive_pinnacle_wmc_drift_slot()`, on its own pg_cron job (jobid 976, `55 * * * *`). First run 3.2 s, slot healed to 0 drifted (the next slot, not yet run, still held 21: the positive control). **This is not the minute-stagger ruled dead at "MINUTE-LEVEL STAGGERING CANNOT FIX THE SATURATION CLASS".** That class is long jobs oversubscribed in DURATION. Here a seconds-long read was SEQUENCED behind 45 s of another arm, inside the same call, in the hour's busiest minute. **Rule: when a short step dies only because it runs after a long one in a shared call, split it into its own call before tuning either.** Measure the target minute first: busy cron-seconds per minute of the hour over 48 h (runs > 5 s, overlap per minute), here 192 / 251 at :37 / :38 against 7 at :55. Verdict owed: scheduled task `trig_01LpoS3wDMn6HvW9bWhcUyLt`, Sat 12-12.
- **Same day, same shape, two other lanes** (so a reader of one finds the others): `rpc_wmc_selfheal_recent` (`20261205170759`, one UPDATE killed at 120 s two nights running with 0 written while its backlog grew 140 → 508; now ids read once and 100-row chunks under 80 s; 507 healed in 4.3 s by hand), and `candy_edition_confirmed_floor` (`20261205171902`; the work, not the clock: it stopped building a whole-collection tier median on every Candy edition page, 30,049 → 1,123 buffers).

## The ~5 PM PT spell is the full `seed-wallet-refresh` pass (measured 2026-12-10)

⭐ **Before tuning any job that times out between 4:45 and 5:30 PM PT, read this.** `seed-wallet-refresh` fires four cohorts at :45, :59, :13 and :27; a 12-hour gate lets two passes a day dispatch. The UTC-hour-0 pass (4:45–5:27 PM PT) is the full one: about 60 wallets a cohort, each fanned out to every collection's backfill, dispatched within about 100 s. Measured: about 3,700 `wallet-backfill*` runs in the 4 PM and 5 PM hours over 48 h against 15–101 in an ordinary hour; 68 failed pg_cron runs in that hour in 4 days against 0–5 elsewhere; in the spell 2–3k blocks/s at 4–8 ms with 12–31 sessions in IO wait, out of it 7.3k/s at 0.59 ms with 3; `wallet_moments_cache` about 60 % of blocks read. The UTC-hour-12 pass dispatches about a third as many. **↪ 2026-12-23: no longer true of either pass.** The low-priority wallets left this pass for the midday backstop in mid-December and are now split across both passes by address (about 40 wallets a cohort on each; see the 12-23 section at the end of this file).

- ✅ **Attributed 12-11 (5:01–5:50 PM PT, read-only task; full table in the 12-09 evening handoff, "12-11 read").** Over five 90 s in-cohort windows (1.56 M blocks): the wave's own statements are about **31 %** of blocks read. **14.9 % is one PostgREST table read**, the cached-id page read in `loadCachedMomentIds` (`app/api/wallet-backfill/route.ts`) and `loadCachedMomentIdsAndKeys` (`lib/chains/flow/wallet-backfill-helpers.ts`): `select moment_id, edition_key from wallet_moments_cache where wallet_address = … and collection_id = … order by moment_id limit 1000`. `backfill_wmc_metadata_from_editions` 7.3 %, `refresh_seeded_wallet_stats` 6.4 %, the wmc upsert 2.5 % or more. pg_cron is about 35 % (`refresh_panini_sales_analytics` 214k blocks a run, `refresh_wmc_fmv_changed` 76k–116k, `topshot_index_unmapped_dispatch` about 85k a run) and other API reads about 33 %. ⭐ **The 12-10 "about 10 %" missed the largest reader because a PostgREST table read has no function name: group a `pg_stat_statements` diff by statement text, not by the functions you expect.**
- **The lever, measured and not applied:** one page of that read on a 2,610-row wallet is **1,272 buffers (746 from disk), 2.0 s**: an index-only scan of `idx_wmc_lock_wallet_coll_cover` over the wallet's whole range plus a top-N sort, with **889 heap fetches** (the wave rewrites these rows each pass, so their pages are not all-visible). Each further page repeats the whole range. Candidates: an index on `(wallet_address, collection_id, moment_id) INCLUDE (edition_key)`; one RPC returning the id set in a single scan; a per-wallet stamp instead of the per-row `last_seen_at` rewrite. Prove the id set is unchanged before shipping.
- **The wider spread, first full pass 12-11:** cohorts 546–550 s (254 s under the 800 s limit), no kill. In-cohort 2,900–4,500 blocks/s at 1.9–3.5 ms with 12–30 IO waiters; control 6,100/s at 0.44–0.73 ms with 2–4. Against 12-10 (4–8 ms, 12–31 waiters) latency per block about halved and the waiter queue did not move. One day against one day, with another session running migrations in the wave: weak evidence. Keep 120 s.
- ⚠ **Baseline corrected:** the "68 failed pg_cron runs in that hour in 4 days" above was **65 on 12-07 alone, 57 of them `job startup timeout`** in one burst. Statement timeouts started 4:45–5:35 PM by day, 12-06 → 12-11: 3, 8, 0, 1, 2, 4, on a different job set each day. **Split a multi-day count by day before reading it as a rate**, and do not judge a change to the wave on failed-run counts.
- ⚠ **`pg_stat_statements` books reads at completion:** a 30 s window that catches the end of a 4-minute job shows that job's whole read (10,765 blocks/s at 0.94 ms in one in-wave sample, 214k of 323k blocks from one statement). Use 90 s windows (`pg_sleep(90)` fits one `execute_sql` call) and read ms per block and IO waiters.
- ⚠ **Not explained by this:** a cluster before 4:45 PM PT (12-10: 4:05–4:22 PM PT).
- ✅ **The attribution read ran Fri 12-11 5:01 PM PT from standalone scheduled task `trig_016YJ8pFzfrdR8ELL9SM863v`** (fresh session; it is also the first full-pass test of the wider spread). A second quiet control was taken 12-10 8:00 PM PT with the single-statement form of the instrument (below): 2,795 blocks/s at 1.11 ms, 1 IO waiter — so blocks/s alone does not mark the spell (the 5:40 PM control read MORE blocks/s than the spell); **ms per block and IO waiters do.**
- **Single-statement form of the instrument** (no temp tables, so it works where a multi-statement call returns only the last result): `with a as materialized (select queryid, userid, dbid, toplevel, calls, shared_blks_read rd, shared_blk_read_time rt from pg_stat_statements(false)), n as materialized (select count(*) from a), z as materialized (select pg_sleep(30) from n), b as materialized (select p.* from z, lateral pg_stat_statements(false) p) …` then diff `b` against `a` on `(queryid, userid, dbid, toplevel)`. The `n` CTE forces snapshot `a` to finish before the sleep. Full text: the task's prompt and the handoff.
- **The instrument** (one `execute_sql` call, no objects left behind): `create temp table _p1 on commit drop as select queryid, userid, dbid, toplevel, calls, shared_blks_read rd, shared_blks_hit ht, total_exec_time t from pg_stat_statements; … select pg_sleep(40); select pg_stat_clear_snapshot();` then join `pg_stat_statements` back to `_p1` and order by the read delta. Snapshot EVERY row: a top-N-by-cumulative snapshot missed 90 % of the window.
- **Levers:** the dispatch pacing in `app/api/seed-wallet-refresh/route.ts` — ✅ shipped 12-10 5:55 PM PT (`MAX_PAUSE_MS` 20 s → 120 s, cohorts spread over 6–9 min; Trevor delegated the spend call; about 44 function-minutes a day at 8 dispatching invocations — redo that arithmetic if the route dispatches more often). It spreads the work and does not shrink it: cutting the wave's own reads, once attributed, is still open. Its effect was read 12-11 (above). Full case: inbox `2026-12-11T0106Z`.

## ⭐ A single-transaction pg_cron DELETE that can outrun its cap: stop at a BUDGET, keep the work (2026-12-13)

`prune_stale_wmc()` (job 199, weekly) was one transaction. On Sun 12-13 it was killed at 600 s, which **rolled back every delete** (~962k candidate rows), so the backlog could only grow, and it held locks the 2:23 / 2:35 AM PT jobs then queued behind. The fix (`20261213150628`) is the shape to reuse:

- Collect the units first (`v_units := ARRAY(SELECT DISTINCT … ORDER BY …)`). Then `FOR v_i IN 1 .. v_n LOOP IF clock_timestamp() > v_deadline THEN v_stopped := true; v_stop_at := v_i; EXIT; END IF; … END LOOP;`. ⚠ A PL/pgSQL `FOR` loop variable is local to the loop and reads NULL after it, so copy it into `v_stop_at` inside the IF.
- Set the budget well under the cap (450 s against 600), with a GUC override (`current_setting('rpc.prune_wmc_budget_s', true)`) so a pin can drive it to 0.
- Log `ok := NOT v_stopped`, and include `stopped_early`, the number of units not reached and the budget in `extra`. **A partial run is honest only if it says so**, so never stamp it ok.
- Pin both arms: budget 0 stops with every row kept and `wallets_not_reached = N`; the positive control at the real budget deletes them and logs `stopped_early false`.

The deadline check runs between units, so one huge unit can still overrun. Bound the unit size, or check inside it too. ⚠ Leave the order of the units deterministic, so a stopped run's successor resumes on the same ones rather than a reshuffle.

**A one-off data action that needs pg_cron's role, or must run later:** `cron.schedule('zz-<name>-<date>', '<min> <hr> <dom> <mon> *', $$<work>; SELECT cron.unschedule('zz-<name>-<date>');$$)`. It fires once and removes itself. Assert `count(*) FROM cron.job WHERE jobname LIKE 'zz-%'` = 0 afterwards (12-13: `zz-ccm-step2-rerun-20261213`, jobid 1018, 60 s, 288 rows).


## Added 2026-12-19 — two instruments that answer a DIFFERENT question when read too wide

### ⛔ `check_edge_fn_http_failures(p_window)` attributes a 4xx to its lane only at 12 hours or less — past that it POOLS every lane at the original severity

`bounds.can_attribute` is `p_window <= interval '12 hours'` (`20260905110532`; load-bearing: past a request table's retention "absent" means "pruned", not "not this lane"). A wider window is the designed fallback: every lane's answers land in the generic `pg_net_http_<code>` rows, `critical` for 401 / 403 and `high` otherwise. On 12-19 a scheduled read asked for `interval '24 hours'`, got `pg_net_http_403` critical (425) and `pg_net_http_400` high (371), and reported both to Trevor as live alerts. At 2, 6 and 12 hours the same answers were seven `info` rows: retried Cloudflare challenges on the older Atlas host, and 382 of 382 HTTP 400s the hydrator's designed `panic: no nft`.

- **Read it at the window production reads** (`get_pipeline_alerts` passes 2 hours), or at most 12. Since `20261219184934` a generic row past the bound LEADS with `ATTRIBUTION IS OFF AT THIS WINDOW`; a row without that sentence is a real unattributed 4xx.
- **A 24-hour question is answered from the request tables, not from this function**: they carry `status_code` and `product` per request (`topshot_atlas_market_requests`, `atlas_pack_market_requests`, `topshot_atlas_pack_requests`, `atlas_edition_requests`), and `pg_net_request_log` joins a request id to its host and path for at least a day.
- ⚠ **The attributed rows' percentages dilute past 6 hours**: `net._http_response` keeps about 6 hours, so the numerator stops while the dispatched denominator keeps counting (market feed: 2.8 % at 6 hours, 1.4 % at 12, the same 49 challenges). Not fixed; production's 2 hours is inside it.

### ⚠ A pg_stat_statements row for a function called through PostgREST pools EVERY argument — a change to one arm cannot be judged on its mean

`WITH pgrst_source AS (… analytics_listings_summary($1))` is one row for every `p_collections` value. The 12-18 change cut one arm (All Day + Golazos) from 39,793 to 10,002 buffers; 82 calls later the row's blocks touched per call read 19,608 against a lifetime 17,480 — "no drop". The mix had moved: 30 of the 82 calls were all-collections (42,229 blocks each), against a lighter lifetime mix.

**The read that answers it — both bodies, every arm, same data, same minute, no production DDL:**
1. **The mix**: the route logs its argument (`[analytics/listings/summary] start collections=…`); count the Vercel runtime-log lines since the baseline. The line count must equal the pgss `calls` delta (82 = 82), or the mix is not the population.
2. **The old body**: `supabase_migrations.schema_migrations.statements` holds the applied text of the previous definer. In ONE `execute_sql` call: a `DO` block that `regexp_match`es the `CREATE OR REPLACE FUNCTION … $function$ … $function$` out of it, renames it to `pg_temp.<name>_old` and `EXECUTE`s it; a `pg_temp.measure(q)` that runs `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` and returns hit + read; then one `SELECT` measuring old and live per arm. `pgrst_ddl_watch` skips `pg_temp`, so there is no schema-cache reload, and the objects die with the session.
3. **The model must reproduce today's value before it is used**: live per-arm blocks × logged mix gave 19,268 against 19,608 observed (1.7 % off). Only then is the old body × the same mix (34,766) a counterfactual.

⚠ A fresh session's FIRST call carries about 2,800 extra blocks of catalog and plan loading (standalone `EXPLAIN`s read 11,036 / 11,370 where the in-session series read 8,241 / 8,587). Compare arms inside one session.

## ⭐ A long single-transaction writer on a shared hot table: COMMIT per slice through a PROCEDURE (2026-12-19, job 303)

Job 303 `rpc-refresh-wmc-fmv-changed` ran `SELECT refresh_wmc_fmv_changed(30, 200000)` as one transaction with a 360 s internal budget, so every `wallet_moments_cache` row it rewrote stayed locked until the run ended (3–6 min on busy ticks). `candy-wallet-refresh` failed 22 times in 24 h, 15 of them on "wallet_moments_cache: canceling statement due to lock timeout".
- **Attribution method:** overlap each failure's start with the suspect's `cron.job_run_details` windows, and compare with the suspect's share of wall time. 15 of 15 started inside a job-303 run, against a base rate of ~50 %. A second suspect (`candy-wmc-fmv-resync`) matched 1. Without the base rate, "most failures overlap job X" proves nothing for a job that runs half the time.
- **Fix (`20261220031620` + `20261220032657`):** `PROCEDURE refresh_wmc_fmv_changed_sliced(p_since_minutes, p_limit, p_budget_s 360, p_slice_timeout_s 75)` loops calling the unchanged function and `COMMIT`s after each call. Before each call it sets `set_config('statement_timeout', 75 s, true)`, because the function sizes its own budget from `statement_timeout` (`GREATEST(LEAST(0.6·T, T−20), 5)` = 45 s). It stops at the run budget, at `p_limit`, or after a short slice (the queue is drained). A NULL return (the advisory lock is held by the route) sleeps 5 s and retries. ⛔ The procedure has no `SET` clause and is not `SECURITY DEFINER`; either one breaks `COMMIT` (see the memory note on committing procedures). EXECUTE is granted to `cron_heavy` and `service_role` only.
- **Rescheduling it** used the in-place recipe at the top of this file: `SET LOCAL ROLE cron_heavy; SELECT cron.schedule('<same jobname>', '<same schedule>', 'CALL …')`. jobid 303 was kept.
- **Result:** 77/77 runs succeeded in the first 12.5 h (avg 65 s, max 403 s); `rwfc_state.last_cutoff` stayed current; `candy-wallet-refresh` lock-timeout failures went 15 → 0. ⚠ The Candy run count fell at the same time (from ~38/h to ~2/h at 8:30 PM PT 12-19, a one-day wallet wave ending), so the 0 is over 52 runs, not 885.
- **Reuse:** any pg_cron writer that loops internally over a hot shared table and holds its locks to the end. Turn the loop body into the function call and the loop into a procedure that commits.

## wmc prune: two daily slots (2026-12-20)

`prune_stale_wmc()`'s 120 s slice (above) ran once a day and never drained. Every run from 12-17 to 12-20 stopped early, with candidates 492 → 520 → 483 → 521 and 16–89 wallets pruned per run, against an inflow of ~54 newly stale wallets a day (onboarding wallets ageing past 14 days). `20261220160931` added jobid 1051 `rpc-wmc-prune-evening` (`54 3 * * *` UTC = 7:54 PM PST), the same function, as `cron_heavy`. The budget was kept, not raised, because a long prune holds the disk. The slot was picked from pipeline_runs statement-timeout kills by PT hour (12-18..12-20): 7–9 PM PT had 0–2 a day. **Watch:** `candidate_wallets` in the `weekly-wmc-prune` pipeline_runs extra should fall run over run. If it stays flat after ~4 days, the inflow estimate was wrong.

## A time-bounded lane that logs only its stops shows only its failures (2026-12-22)

`derive_pinnacle_wmc_drift_slot` (job 976) logged a row only when a kill or its 75 s budget stopped it. A slot it finished logged nothing. For 4 days its read outran the budget when cold, so every run stopped before its first chunk. The alarm read "3/9 failed", yet the truth was 13 of 13 visible runs wrote nothing, and 484 drifted rows sat unhealed. Two tells: an `ok` row with `rows_found = left` wrote nothing, whatever `ok` says. And a lane whose only rows are stops cannot tell a working job from a dead one, because both are silent. Fixed by `20261223020009` (the read) and `20261223022040` (log every finished run). An estate sweep found no other lane with ok runs, 0 written and work left over 3 days. **Reuse:** when a lane reports leftover work (`left`, `stopped_early`, `budget_hit`), compare it with what it found before reading `ok`, and make the completion path write a row.

## A deploy that changes what a nightly job writes changes nothing until that job's next window (2026-12-22)

The card scanner shipped at ~7 PM PT with code that made `ingest-tcgcsv-sealed` write set codes and three more games'
singles. The job runs 1–6 PM PT and had already finished the day's snapshot at 2:37 PM PT, so the scanner went live
with 3 of its 4 games EMPTY and no set codes on the fourth; nothing reported it, because the job was healthy and
`done`. **Before calling a feature live, read when its feeding job last ran against the deploy time, and read the
outcome table (`tcg_singles` counts), not the job's status.** A snapshot-keyed job can be re-run for the same day by
resetting its state row and invoking its OWN command through a temporary pg_cron job built with
`(select command from cron.job where jobid=N)` (the key never leaves the database) — recipe and the `?all_eras=1`
opt-in: docs/physical/scan-to-claim.md, 12-22 close-out.

## A fix that makes a lane do real work changes how long it runs: read the CALLER's history after it (2026-12-23)

`pinnacle-nft-resolver` (cron-job.org, every 5 min) took ~8 s a run while its queue re-offered the same 100 unresolvable
sales. The 12-22 queue fix (6 h back-off) was verified the way its ledger entry asked: `rows_written` went from 0 to ~84 a
run and `ok` stayed true. What nobody read was the duration: 100 lookups that resolve take 22-34 s, and cron-job.org cuts
a call at 30 s. **12 of the next 50 executions read "Failed (timeout)" on the console while `pipeline_runs` showed every
one of them finishing ok** (a run the caller abandoned still completes and logs). Enough of those in a row and
cron-job.org disables the entry.
- **After a change that makes an HTTP-triggered lane productive, read `duration_ms` against the caller's cap (30 s on
  cron-job.org) and open the job's `/history` on the console.** `pipeline_runs` cannot show a client-side timeout.
- **Sweep for near-misses from the jobs LIST page:** the last-run duration is in the row. On 12-23 three entries were
  within 4 s of the cut (the resolver, `RPC Compute Achievements` 29.27 s, `RPC Recalc Ultimate FMV` 28.53 s).
- **The fix was items per call, plus a budget:** batch 100 → 70 and a 20 s lookup budget that stops taking new work and
  still writes what was resolved (`extra.not_attempted`). A sequential loop with a fixed sleep has a cost per item; size
  the batch from the slowest measured item (0.34 s), not the mean.

## 2026-12-23 — "job startup timeout" for a whole minute: read the autovacuum pass's START, not only its end

- ⭐ **Instrument (was only in session memory until now).** `pg_stat_user_tables.last_autovacuum` gives the END of a pass. The Postgres log gives both ends for any pass of 600 s or more: Supabase `query_logs`, `source = 'postgres_logs'`, `event_message like '%automatic vacuum of table%'`; start = `log_attributes['parsed.session_start_time']`, end = `log_attributes['parsed.timestamp']`. Shorter passes are not logged, so the list is a floor, never a count. ⚠ The log SQL sandbox rejects any string literal containing a backslash: take the table name with `substring(event_message, 27, 60)`, not a regex.
- **Case, 12-23.** 33 pg_cron runs failed between 12:14 and 12:31 PM PT after six hours with none. 31 were `job startup timeout` at 12:27 and 12:31: every job of those minutes, the launcher starved of disk. The day's only logged pass on `wallet_moments_cache` (11 GB) ran 12:24:38 → 12:37:45 PM (787 s, `index scans: 1`). Reading only the end (12:37:45) would have put the pass after the failures.
- ⚠ **A pass is not sufficient, and it did not explain the whole spell.** 12-21 had five passes of 614–833 s on the same table and failures beside only the one that overlapped a `panini_card_serials` pass (1,612 s). And on 12-23 eight statements were killed 12:13–12:17, before the pass began. Say which failures a pass covers by their timestamps; do not hand it the rest.
- **A doubled run with no stuck step: read the gaps between its outputs.** The 12-21 weekly email took 289 s against ~150 s. Its per-member send times (`alert_deliveries.created_at`) show the median gap at 3.0 s against 1.2–1.5 s on four earlier Mondays and the 90th percentile at 13 s against 6 s: every member slower, on a database whose pg_cron busy time in those ten minutes was 1.7× the week before. A few long gaps would have meant one stuck read; a uniform stretch means the estate.
- ⭐ **The part the pass did not explain had a cause, found the same afternoon by asking WHAT RAN, not what failed.** Comparing each pipeline's total seconds in the window against the same window a day earlier put five wallet-backfill lanes at ~17,000 backend-seconds where the day before showed none: the forced backstop wave (`wallet-backfill-backstop.yml`) had started 22 minutes earlier than the day before and was walking 178 wallets in 24 minutes. ⚠ **A backstop that "dispatches about nothing when the primaries ran" was the largest wave of the day**, because a 12 h freshness window cannot cover wallets on a 24 h cadence: whichever wave first sees the low-priority herd old enough takes all of it, and then keeps it. Read a dispatcher's `processed` per wave against its design before trusting the design sentence in its header. (Ledger 12-23, the entry after 1:54 PM PT.)
- ✅ **The herd is split (12-23 2:44 PM PT, `lowPriorityHomeWaveDue` in `app/api/seed-wallet-refresh/route.ts`).** ⭐ **A gate that asks only "is this item old enough?" while several waves may take it gives the whole population to whichever wave arrives first, and the population then moves as one block from that day on.** The same 178–191 wallets produced the 5 PM spell on the PM primary (12-10) and the midday spell on the backstop (12-21 to 12-23); spreading a wave's dispatch changed its rate and not its size. The fix gives each item an OWNER (a home wave, by a stable hash of its address) and makes every other taker prove the owner missed it. **The tell is a redundancy path doing more work than the path it backs up:** read `low_priority_caught_up` on a forced wave's `complete` row; anything near the herd's size is this defect back. Expected sizes, the 6 h covered window and why it is neither 0 nor 12, and the off switch: the route's HOME WAVE comment.

## 2026-12-23 evening — four Sentinel coverage gaps, each a population the rule could not see

- ⛔ **A watcher that counts only `failure` reads every other bad ending as green.** Detector Health reported "All 3 watched detectors green" through twelve `timed_out` runs in a row. A GitHub run concludes `success`, `failure`, `cancelled`, `timed_out`, `action_required`, `stale`, `skipped`, `neutral` or `startup_failure`. The arm now sets aside the four that say nothing about the detector (`cancelled`, `skipped`, `neutral`, `stale`) and counts every remaining ending that is not `success` as red; a workflow with only set-aside runs is reported unreadable, never green. **Test for `!== "success"`, not for `=== "failure"`.**
- ⛔ **An arming rule keyed on "ran on 12 of 14 days" cannot see a weekly lane or a new one.** Six lanes were unwatched for that reason (four weekly, two under 12 days old). The rule now derives a weekly lane's limit from its own day gaps and arms a lane that has run hourly or faster on every day since it appeared. ⚠ **Today's partial rollup row must not stand in for a missed day**: count completed days only.
- ⚠ **A once-a-day job in a crowded minute loses its DAY to one scheduler stall.** At 12:27 PM PT one stall dropped 31 job starts; thirty of them ran again within the hour and `run_allday_pull_sales_naming` (job 964, daily at minute 27) did not run until someone ran it. Put daily jobs in a minute with few neighbours, and read Pipeline Silence for a daily lane as "missed its only slot".
- ⚠ **`pipeline_alert_suppression` acknowledges the Coverage arm only.** `detect_pipelines_without_success` reads no suppression table, so a lane blocked upstream keeps Pipeline Success on WARN whatever rows exist; its only off-switch is un-arming the lane. Say which arm a suppression row will quiet before promising it will quiet a warning.

### A failed latest run is a different finding at a different period (2026-12-24)

`pg_cron Job Failing Every Run` skipped a job with one failure in two runs, on the reasoning that one failure cannot be told from a one-off. That holds for a job on a five-minute schedule, where the next tick repairs it. For a daily job the one-off IS the finding: `rpc-allday-pull-sales-naming` got `job startup timeout` on 12-23 at 12:27 PM PT, pg_cron never started the body, the body's own `pipeline_runs` row was never written (so no pipeline arm could see it either), and the day's work did not happen until an audit re-ran it by hand eleven hours later. The arm now names a job with `SLOW_MAX_RUNS` (4) runs or fewer in 48 h whose latest run failed.

- ⚠ **A threshold on "how many failed" needs the job's PERIOD beside it.** The same 1-of-N reads as noise at N = 576 and as a missed day at N = 2.
- ⚠ **A manual re-run does not clear it.** `cron.job_run_details` records only what pg_cron dispatched. The warning stands until the next scheduled run succeeds; say that in the detail, or the next reader re-runs the job again.
- ⭐ **Sized over 30 days (read 12-24 12:31 AM PT):** 86 once-a-day jobs, 2,236 job-days. Days with NO run row: 0. Days where the day's only run failed: 7, across six jobs, none named by any arm at the time. The missed slot is the real failure mode; the silent skip was not observed.
- ⛔ **A gap-based "this job is late" check false-alarms on an hour-restricted schedule.** Tested the same night: of 367 jobs, the only one later than 1.25 times its usual gap was scheduled `0,1,21,22,23` hours only. A lateness check has to read the cron expression, not the history of gaps.

### A missed-slot check: what a replay names, and how to read the run log (2026-12-24)

Built for the Sentinel on 12-24 (`check_pgcron_missed_slots`; held at apply that night, applied 10:25 AM PT 12-24 as `supabase/migrations/20261224182523_audit_20261224_check_pgcron_missed_slots.sql`, test `supabase/tests/check_pgcron_missed_slots.sql`). Three things the build measured:

- **A replay of TODAY's schedules against history names every job that was created or re-scheduled inside the window.** The first replay over 30 days named 9 "missed" slots. Eight were jobs whose first run came days after the slot (they did not exist yet, or ran on another schedule then); the ninth was a job created that evening whose first slot had not arrived. No real missed slot in 30 days. A check built on `cron.job` alone cannot tell "missed" from "not yet watching", because `cron.job` has no created-at and no schedule history. Keep a per-job "watching since" and restart it when the schedule text changes.
- **`cron.job_run_details` has one index, the primary key on `runid`, and its rows are not in time order on disk** (1,197,381 rows, 47,433 pages, correlation 0.14 on 12-24). A week of it by `start_time` reads the table; a week by `runid` range still read 36,205 pages for 610 wanted rows. An hourly check that re-reads its window costs seconds cold. Keep a cursor (`last_runid`) and read forward from it, about 1,760 new rows an hour; re-read a small overlap so a run that was still in flight is seen finished; re-seed and say so when the gap since the last read is too long or the log restarted.
- **Scope to jobs that fire at most twice on a day they fire** (121 of 397 active). A job that runs every few minutes is already covered by its pipeline's silence arm, and its "latest due slot" is always minutes old.

pg_cron's day rule is Vixie's: when both day-of-month and day-of-week are restricted, either matches; 7 is Sunday; the schedule is read in `cron.timezone` (GMT here). One schedule in the estate is not five fields (`20 seconds`); a reader must report what it cannot parse by name and keep going.

## Which minute of the hour is quiet: a dated sample and the query that re-derives it (2026-12-25)

**Use this before choosing a slot for an hourly job, and before blaming a job for a timeout it took in a crowded minute.** Seconds of pg_cron job time that START in each minute of the hour, averaged over the 24 hours to 8:08 AM PT 12-25 (`cron.job_run_details`; 8,349 s an hour in all, median minute 120 s):

| busiest | s an hour | quietest | s an hour |
|---|---|---|---|
| :37 | 460 | :58 | 39 |
| :23 | 347 | :48 | 40 |
| :09 | 313 | :55 | 44 |
| :07 | 311 | :35 | 49 |
| :41 | 299 | :08 | 52 |
| :17 | 291 | :02 | 58 |
| :27 | 249 | :44 | 68 |
| :38 | 232 | :32 | 70 |

```sql
with r as (select extract(minute from start_time)::int m, extract(epoch from (end_time - start_time)) s
             from cron.job_run_details where start_time >= now() - interval '24 hours' and end_time is not null)
select m, round(sum(s) / 24.0) sec_per_hour, count(*) runs from r group by 1 order by 2 desc;
```

- ⚠ **It is a dated sample.** Every job that is moved changes it; re-run the query, do not quote the table.
- ⚠ **It counts pg_cron only.** A Vercel cron (`vercel.json`), a GitHub Actions schedule and a cron-job.org entry load the same database and appear nowhere in it. The All Day lock refresh (a Vercel cron at :23) lost 3 of 72 hourly runs to a 30 s timeout on its first read while four heavy pg_cron jobs started on the same second; its move to :55 was chosen from this table. That the crowd caused those timeouts is an inference from timing.
- ⚠ **A job that starts in a quiet minute still runs into the next one.** Check the minute after as well (a 51 s job started at :55 ends in :56).
- An hourly total says nothing about jobs that run every second or third hour: read the job list for the hours they share before placing something beside them.

## A cursor committed in steps and a clean-up done once at the end: the clean-up is OWED for every step committed (2026-12-25)

**Use this before shortening how far back a job's clean-up, purge or re-check looks.** The Pinnacle burns job writes each window of blocks together with its cursor, then purges burned pins from the wallet cache once, after the last window. While the purge looked back three days on every run it did not matter which run had written a burn. When the look was shortened to six hours "plus the oldest burn this run wrote", that second half lived in the run's memory: a run that committed two windows and then failed (a chain read, a later step, the purge itself, a kill at the route's limit) left burns no purge had seen, and the next run started past them. After an outage those burns are days old on the day they are written, so six hours never reaches them. Found by a second reader before it shipped (`lib/pinnacle/burns-ingest.ts`, `owedPurge`).

- **What is owed must be read from something that outlives the run.** Here it already existed: a run is `ok` only after its purge returned, and its `pipeline_runs` row carries the cursor it ended on. The cursor now minus the last clean run's cursor is what is owed, whoever moved it, including a killed invocation that wrote no row.
- **A kill writes no row, so "the previous run failed" cannot be the test.** Compare positions, not outcomes.
- **Say "cannot tell" and fall back to the wide look.** `pipeline_runs` keeps about 73 hours; with no clean run on record the job records why and looks back as far as it did before the change. Unknown is never read as "nothing owed".
- **A wide look is a floor, not a fixed width.** The first version returned the default three days in its nightly hour before it looked at the oldest burn it owed.
- The general shape: a job whose progress marker moves in more than one commit and whose side work runs once. Grep for a `while` that writes a cursor, followed by a step outside the loop.
- **Second read of the same change, same evening, three more rules.** (1) **What is owed has to be retried by a path that can succeed where the last one failed.** The first rework widened the purge function's window to the owed burns, which repeats the call that had just been cancelled; the run now also removes them by id. (2) **A run that could not READ what it owes must not become the marker the next run measures from.** It takes the widest look it has and then fails. Keep a failed read (passes, so failing is self-healing) apart from a missing record (never comes back, so failing on it fails every run from then on). (3) **Send the window; do not leave it to a default evaluated later.** A SQL default of `now() - interval '3 days'` is counted from the call, minutes after the run decided what it owed.
- **Third read: a retry list read from the same end every run is a walk that re-reads its own head.** The by-id pass removes cache rows, not the burn rows the list is read from, so the list never shrinks; with a cap, the same first 20,000 were handed over every run. Where a retry does not consume its source, take the next part each run (here by the clock, at the job's cadence) and say which part on the run's record.
- **Fourth read: "by the clock" was a second schedule written into the code.** A part chosen as `floor(now / 15 min) % parts` steps by the job's interval; at every 30 minutes with two parts it takes the same half forever, and nothing ties the constant to the cron entry. Where a rotation has no cursor to keep, pick the part at random: no interval can starve one, and the cost is only that coverage is likely, not exact (three parts, twelve runs: under 1 % a part is untaken). A stored cursor is the exact answer where a write is cheap.

⚠ **A GATE KEYED ON A "LAST LOOKED AT" STAMP NEVER CLOSES (2026-12-26).** `match_topshot_players_run()` skips its walk when "the inputs are unchanged", and tested that with the newest `nba_players.last_synced_at`. Another job stamps that column on every player it sees every hour, changed or not, so the gate has not closed once in the 45 days on record: two full walks a night, 1 alias written, and the second walk recorded failed at the gateway on six nights. Both jobs were right about their own column; the gate read a stamp for something the stamp does not say (database.md: `*_at` is its WRITER's contract). **A change gate compares WHAT THE WORK READS (a count is not enough either: one alias swapped for another leaves the count as it was), and the proof it works is one gated run on the record.** The tell was in `pipeline_runs_daily` the whole time: `gated` never true. Second lesson from the same job: a 7-day forced run between two ticks 88 minutes apart is decided by which pg_cron start was a few milliseconds later a week ago; put the threshold between the ticks (6 days 22 hours), never on one.

### Who is making the requests: four reads that need no paid plan (2026-12-26)

A crawler was 74 % of all requests for 36 hours before anyone looked, because nothing here watches request volume by sender and the database, which is watched, barely felt it. These four reads answer "who, since when, reading what, costing what", and none needs Observability Plus.

1. **Who, right now.** `query_observability_metrics`, metric `vercel.cdn_request.count`, aggregation `count`, grouped by `clientUserAgent`, by `asnName` (with `clientIpCountry`), by `route` or by `wafAction`, over a recent window of about ten minutes. Hourly buckets by `asnName` over the last 25 hours also answered. What is refused: grouping by `cacheResult`, `httpStatus` or `botName`, any `filter`, calendar buckets, and windows that start more than about a day back (402, Plus required); `clientIp` and a `unique` count over it (403).
2. **Since when, and for how much.** `list_billing_charges`, one UTC day per call (a longer range is over the tool's size limit; each answer is about 175,000 characters and is saved to a file, so parse it, do not read it). The window it returns is the PT day that ends on the `from` date. `byService` prices the day; the `sample` rows whose `ServiceName` is `CDN Requests` give requests per edge region, and a single sender shows as one region several times its usual size. That is how the start was dated when the request metric would not go back far enough.
3. **To the hour, and reading what.** `aggregate_pageviews` by `hour` dates the start; by `route`, and by `requestPath` filtered to a route, says what is read; visitors against page views says whether it is many people or a few clients. It only sees a visitor that runs the page's JavaScript.
4. **What the database pays.** Two readings of `pg_stat_statements` call counts some minutes apart, for the functions the page calls. Ten seconds apart is not a rate: it read 18 to 24 a minute for a read that was running 0.5 to 3.

Two things this case showed. **Request volume is not database load:** 2,100 requests a minute was about 2 seconds of database time a minute, because each page's reads are small and most requests were link prefetches. **A page view by a real browser is not one request:** a fresh load of an MFL player page with no hover made 29 prefetch requests to nine links (Next 16 fetches a link as a route tree plus one request per layout level), so the bill grows with page views times that number, and a per-address request cap is counting those too.

### Which job slows the others: use the frequent jobs as clocks, and the schedule's own gaps as the control (2026-12-26)

Read timeouts on many pages at once, three times in one night, with nothing in the logs. Checkpoint sync times ruled out the storage stalls (0.05 to 0.2 s; a stall reads 20 s or more). What found the cause needed no new instrument:

1. **Pick clocks.** Jobs in `cron.job_run_details` that run often and are normally quick (here: median 1 to 12 s; nine jobs, 11,586 runs in 72 h). Divide each run by that job's own median. A clock that takes four times its usual says the database was slow in that minute, whoever caused it.
2. **Group by the minute of the hour, starting with the minute of the spell.** 24 of the 144 clock runs that started in minute 14 were slow (16.7 %).
3. **Let the suspect's schedule be the control.** The heavy job in that minute ran only in even UTC hours; its neighbours ran every hour. Same minute, same neighbours, with and without it: 30.6 % slow against 2.8 % (72 runs each side), and no even/odd difference in the minutes around it. That is a with/without comparison nobody had to arrange. Any `*/2`, `*/3` or `*/6` job gives one.
4. **Then measure the suspect itself**, in blocks, from `pg_stat_statements` and an `EXPLAIN (ANALYZE, BUFFERS)` of each statement run by hand. Here: 688,211 blocks a run, two sequential reads of an 807 MB table, to return under 3,000 rows.

Three things the case showed. **A job can be the cause of failures while its own record reads clean:** job 850's lane showed 34 runs, 0 failed, in `pipeline_runs`, and no Sentinel sweep I read tonight named it. Its cost showed in other jobs' durations and in visitors' timeouts, and `cron.job_run_details` showed 2 of its own 36 runs stopped at the 120 s limit in the same 72 hours (12 of 192 in 16 days): a stopped run rolls back and writes no row. I wrote "all ok" from the lane's table before reading pg_cron's. Read both. **Ask what the cadence buys before tuning the read:** the lists it rebuilt changed by 5 to 50 rows a run and their reader re-checked every row, so the cheapest fix was to run it less, and two hand rewrites of the read were both worse (one read a third of the disk blocks and took 2.5 times as long, because scattered reads cost more than a sequential pass). **Check which monitors read the cadence before changing it:** here the watch row's thresholds did, the cadence-collapse arm did not (it scores only lanes at 24 runs a day or more), and the missed-slot check starts covering a job once it runs twice a day or less.

A hand `EXPLAIN (ANALYZE)` of a data-modifying statement's SELECT runs in parallel where the job's own statement cannot, so its buffer total can double-count the inner side of a join (577,909 blocks by hand against about 340,000 serial for one half here). Compare against the `pg_stat_statements` figure for the real statement before quoting a total.

### Disk, lock or CPU: watch the suspect once, at the right second (2026-12-26)

The clock method above names the job. It does not say how the job slows the others, and the fix depends on that (a lock wants a different statement; a full disk queue wants fewer blocks read). One row of `pg_stat_activity` taken while the suspect runs answers it: for each active backend, `wait_event_type` and `wait_event`, seconds running and the first words of the query (redact anything matching key, token, secret or bearer). Take the same row a little before and a little after as the controls. For job 208: 0 active before, 10 of 10 waiting on `IO:DataFileRead` or `IO:DataFilePrefetch` during, 0 waiting on IO after. That is three light reads, no `EXPLAIN ANALYZE` on production.

Four things the case showed.

- **The suspect's own duration says nothing.** Job 208 ran at its usual speed (33.4 s against a 35.4 s median) while its neighbours ran three to five times slower. My reading, not measured: with `effective_io_concurrency` 200 its bitmap heap scan asks for up to 200 blocks ahead, and a neighbour doing one read at a time waits behind them.
- **`pg_stat_io` is reported when a statement ends.** A delta taken while long statements run counts only the short ones. Read it again after they finish, or say which statements it covers.
- **An index-only fix rests on vacuum, and the planner goes by the stored figure.** The planner prices an index-only scan from `pg_class.relallvisible`, which only `VACUUM` and `ANALYZE` move. On a local copy the wider index was chosen at 91 % visible and dropped for a whole-table read at 73 %. Before proposing one, read how visible the table is a day after its vacuum, and name the vacuum the gain depends on.
- **Try the whole statement, not only its query.** `REFRESH MATERIALIZED VIEW CONCURRENTLY` also builds a temporary copy and diffs it against the old rows: the query alone went from 103,433 blocks read to 4,926, the whole refresh from 102,064 to 7,617.

⭐ **(2026-12-28) A saved wallet that traded is re-read within minutes; do not shorten the waves to get freshness.** The waves stay at 12 h (24 h low priority). `/api/cron/wallet-backfill-resume` (every 10 min) also asks `claim_saved_wallet_trade_walks(3)` for saved wallets with a recorded buy or sale their binder does not show, and sends that one collection's ordinary walk (`lib/chains/flow/saved-wallet-trade-walks.ts`; run field `extra.trade_walks`). Wait per wallet and collection: 30 min up to 5,000 held, 1 h up to 10,000, 4 h above. Seven days of trades: at most 154 walks a day over 44 wallets, beside about 380 already running. Not covered: gifts, pack pulls and burns (no sale), and unsaved wallets. **Measured, for whoever takes this further:** a recorded SALE is exact (5 days, 0 of 5,135 sold Top Shot, All Day and Pinnacle items were still held at the wallet's next clean walk), so `sync_wmc_sold_away()` (pg_cron `rpc-wmc-sold-away-sync`, every 5 min, live since 10:00 PM PT on Trevor's yes) removes sold rows for every wallet and keeps each one 14 days in `wmc_sold_away_log`. A BUY is not (453 of 506 still there), so never add a row from one.

⭐ **(2026-12-28) A pack opened a minute ago is found by the VISIT, not by a faster schedule.** Opening a binder while signed in calls `GET /api/wallet/arrivals` (`lib/wallet/arrivals.ts`, panel `components/collection/NewArrivals.tsx`): one public chain read of the wallet's ids, `binder_check()` against the binder, and only on a difference that collection's ordinary walk, waited for up to 25 s on `wmc_clean_walks`. Top Shot, All Day, Golazos, Pinnacle. What is new is written to `binder_arrivals` by whichever reader finds it first (the shared finish step of every walk, `recordArrivals` in `wmc-unseen-delete.ts`, or `/api/cache-refresh`), BEFORE the row exists, because no later read can tell a new row from an old one (`wallet_moments_cache` has no index on `created_at`: 31,801 blocks to find the newest rows of a 37,000-Moment wallet). Caps: one check per wallet and collection per 20 s, one walk per 45 s and 20 an hour. Over 8,000 ids the check compares the chain's count with `wmc_clean_walks.observed_count` instead of the lists (except All Day, where locked Moments are not in the wallet's own list). ⛔ An empty id list is `skipped`, never "nothing left": a bad read looks the same.

⭐ **(2026-12-29) And with nobody visiting, a saved wallet follows the chain once a minute** (`/api/cron/wallet-changes`, `lib/chains/flow/wallet-change-watch.ts`). Deposit and Withdraw are the only ways in and out of a Flow collection, so two events per contract cover pulls, sales, offers, gifts, trades and burns: 20 REST reads a minute at about 45 ms. The event names WHICH binder to look at; the ordinary walk decides what is in it. The cursor moves only when every read of the range landed and the wallets were queued. A walk settles a change only if it STARTED after the last event: one that ended after it may have read the chain before it. ⚠ `net.http_get` was not used for this on purpose: each answer is 42 KB even when empty, and pg_net writes every one to disk.

⭐ **(2026-12-29) Three rules from one night of re-pricing.** (1) A release that re-prices a collection multiplies the binder-price refresh (`wmc-fmv-changed`) for about ten hours, and most of the night's statement timeouts were that load landing on other jobs. Expect it, and hold other heavy work. (2) Such a release also needs an `fmv_restatements` record, or the movers panels publish RPC's own change as the market moving. (3) Before giving a new pg_cron job its minute, list what else starts in that minute: `rpc-analytics-answer-store` shared one with `rpc-sold-pack-pull-seed` and pushed it past its limit twice.

⭐ **(2026-12-29) A lane that was paused by its budget must widen its window when it resumes.** The Courtyard board read "the last day" after a three-week pause and left the weeks between empty. Start from the newest row it holds, not from now.

⭐ **(2026-12-29) "The key is absent" is not "there is no value".** The pack-slots filler looked for packs without the Moments-per-pack key, so the 425 whose key holds a JSON `null` were never filled. Test the value: `metadata ->> 'key' IS NULL`.

⭐ **(2026-12-30) Between a big wallet's walks, read the arrivals by id; do not shorten the spacing.** The minute watch spaces walks by size (6 min above 8,000 held, 20 min above 20,000) because a walk lists every Moment and loads every cached row: 29 s for 43,740. So the first pack of a session showed at once and the rest waited: five opened 8:48 to 8:53 PM PT on 12-30 reached the binder at 9:08. The Deposit events already name the ids, so `addNewTopShotMoments` (`lib/chains/flow/topshot-new-moments.ts`) asks the wallet's own collection for just those and writes only what it hands back ("panic: no nft" = it left again). Top Shot only: every watched wallet above 8,000 is there (15). It takes the walk's lock, because a walk lists the chain first and its cached rows second and deletes a cached row its list lacks. It never deletes and never stamps a walk; the spaced walk still follows. It waits up to 80 s for a running walk (one took 93 s). Run fields on `wallet-changes`: `added`, `addedWallets`, `waitedOut`.
