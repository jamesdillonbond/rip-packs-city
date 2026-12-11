# Scheduled-task audit, part 2 — the recurring tasks the night audit did not reach

**Filed 2026-12-11 10:25 AM PT by a one-time scheduled task** (Trevor, 12-10: full audit including "scheduled tasks"; 12-11: "Keep going and do it all"). Read-only: no task was created, changed, paused, fired or deleted, and the database was only read. Nothing here is fixed.

**Read:** 19 recurring tasks — 14 enabled, 5 disabled. The four already read by the night audit (MFL API read, lineups, daytime monitor, monthly deep audit) were skipped, apart from two things seen in passing (items 5 and 9). **10 findings**; none is a failing task.

## How to read `last_run` on this account

Every task reads `SUCCEEDED`. The duration is **not** usable as evidence: nine tasks show 2–12 seconds between `fired_at` and `finished_at`, and at least two of those runs demonstrably did their work afterwards (context hygiene "finished" in 12 s at 10:40 AM PT 12-08 and pushed its `[ledger-roll]` commit at 10:42 AM under the same session id; the 12-07 weekly health report "finished" in 3 s and its report is on `main`). So "finished in under a minute" was not counted as a finding. What was checked instead is whether each run's output exists.

## Findings — need Trevor's decision first

### 1. The nightly pass cannot see the laptop, so three of its steps have been skipped for eight nights
- **Task:** `Rpc nightly autonomous pass` (`trig_01LVyAsFmq1rfhx7JGBhCM39`). Shared by `Rpc context hygiene` and `Rpc daytime monitor`, whose prompts use the same mount.
- **Evidence:** every overnight handoff 12-04 → 12-11 carries the same note: the task lists two laptop folders, but in the run `device_bash` answers "No folders are connected to this device for the current session", so **the mount lock, the mount FREEZE check and the stranded-output sweep are skipped**. Push works from the cloud clone, so the handoffs themselves land.
- **What it costs:** the lock no longer guards anything; and the tasks that write to the laptop tree with no git step depend on that sweep (item 2 is the first visible loss). `docs/FREEZE.md` still works, because the pass reads it from origin.
- **Cause not established** (the task is device-bound with `folders_state: PRESENT`).
- **Single change:** in the nightly, hygiene and monitor prompts, replace the push-route block (which still says "LAPTOP VM, the route that works" first) with cloud-first, and drop the mount lock and sweep; then give the no-git tasks their own push (item 2). The other way round — make the laptop folders connect in these runs — is Trevor's to try in the desktop app.

### 2. `Rpc flow ecosystem watch` — its log has not reached `main` by itself since 11-25
- `trig_01P84wXaJFYgheJ6W8A8TyvS`, Wednesdays 9:00 AM PT, model `claude-opus-4-8`.
- The newest entry in `docs/overnight/flow-ecosystem-watch.md` on `main` is **12-02**, and that one was committed by hand in a catch-up (12-02 8:34 PM PT). The 12-09 9:08 AM PT run left no entry on `main`. The prompt says "no commits" and relies on the nightly sweep (item 1). The next run reads the log as its baseline, so it will re-report from 12-02.
- Stale text in the prompt: it says ingesting the Atlas API "is deliberately deferred" (Atlas is ingested now); it says Candy "has its OWN dedicated audit tasks" (none exists; left as found on 11-17); it names `docs/handoff-2026-06-09-onchain-intelligence-and-fixes.md`, which now lives in `docs/archive/handoffs/`.
- **Single change:** add the cloud push of that one file to the prompt (and correct the three lines in the same edit).

### 3. Five disabled copies are still on the account
- `Rpc monthly deep audit` (`trig_01DB3MXrE3YZMtN4YpxpoKxN`), `Rpc context hygiene` (`trig_01Y5BeP9NXCwDhoUezH6MdX3`), `Rpc daytime monitor` (`trig_01H9peMNj7LWJndZRrrbuAFA`), `Rpc surface qa` (`trig_01EJxZDcuDpWcerHpKrYKgt8`), `Rpc nightly autonomous pass` (`trig_01ANm9nPL2WqknwMaJedfaAA`).
- Disabled on purpose 12-03 when each was recreated with the repo attached; `ended_reason` and `suspension_reason` are empty (paused by hand). The 12-04 check said they can be deleted, Trevor's call. Each carries the same prompt and schedule as its live copy, so re-enabling one would run the job twice.
- **Single change:** delete the five.

### 4. `Rpc dependency advisory digest` is the one unattended task allowed to drop an index
- `trig_01Ma1GnLwMMEH9k7YZMHHn9a`, 2nd and 16th at 10:00 AM PT.
- The prompt permits `DROP INDEX` under a narrow rule and says to record the recreate statement in `docs/overnight/ledger.md`, but it has no push route, so that record would sit on the laptop (item 1). The nightly pass's own off-limits list treats any `DROP` as never autonomous. On 12-02 it dropped nothing (7 candidates left for a human).
- **Single change:** make it report-only (list the candidates with their recreate statements).

### 5. Three tasks drive Trevor's one Chrome within minutes of each other
- `RPC: Fast Break sync` starts 11:43 AM, 3:43 PM and 9:43 PM PT and ran 14 minutes on 12-10; its prompt says the reader's tab must stay in front and no other tab may open while it runs. `RPC: MFL API read in Chrome` starts **3:47 PM and 9:47 PM PT** and opens a new tab about a minute later. The lineups task starts 11:13 AM PT, ran 23 minutes on 12-10, and gained Today's Picks today, leaving under 7 minutes before the 11:43 AM sync.
- No failure observed: all ten MFL reads 12-06 → 12-10 completed their listings walk, and Fast Break card rows landed in the 9 PM hour on each of the last four nights. This is a schedule overlap, not a measured fault.
- **Single change:** move the MFL read to 4:17 PM and 10:17 PM PT.

### 6. `Rpc weekly health check` — the database ceiling it flags against was passed this week
- `trig_016Ki6RBQSPPY6f4FMHoRSSz`, Mondays 12:30 AM PT.
- The prompt's baseline is "~54.9 GB as of 2026-11-20 … flag if it exceeds ~64 GB". The database is **64.7 GB** (read 12-11 10:20 AM PT), so from Monday the flag fires every week. Step 10 still carries the 06-12 dashboard note, and step 4's pack-EV query names only Top Shot and All Day.
- **Single change:** re-base the size line (Trevor picks the new ceiling; the growth itself is already a watch item in the 12-11 overnight handoff).

## Findings — small, no decision needed beyond "yes"

### 7. `Rpc data quality sweep` — two instructions no longer match the repo or database
- Check 4 groups `unmapped_sales` by a `collection` column that does not exist. Check 9(b) says to verify "every table CLAUDE.md names in its schema block"; CLAUDE.md has had no schema block since 08-17 (it is `docs/reference/schema-truth.md`). The prompt lets the run adapt, and the 12-08 run produced its digest.
- **Single change:** correct the two lines.

### 8. Eight recurring tasks are still pinned to `claude-opus-4-8`
- Monthly strategy review, monthly memory consolidation, flow ecosystem watch, pending signups watch, dependency advisory digest, data quality sweep, weekly health report, weekly health check. (`Panini freshness check` has no model set.) A device-bound task's model cannot be changed from a chat, so this means recreating them, as was done for the five on 12-03.
- **Single change:** recreate them from a chat with the repo attached (this would also give the ledger-writing ones a push route).

### 9. `Rpc daytime monitor` (already read; seen in passing)
- Its first-tick check names the cross-collection jobs at "04:10 UTC" and "04:25 UTC"; live they run at 2:02 AM and 2:35 AM PT (`2 10 * * *`, `35 10 * * *`). The check keys on job name and freshness, so it still works.
- Its 5:00 PM and 11:00 PM PT ticks start inside the seed-wallet window and the portfolio-snapshot window. It pushes one docs file and sweeps no pages, so it does not break the collision rule, but it reads the database in the two busiest windows and then files the spell it sat in.
- **Single change:** move the schedule to :30 past (8:30, 11:30, 2:30, 5:30, 8:30, 11:30) and correct the two times.

### 10. `Panini freshness check` — wording left behind by the 12-09 recalibration
- Case D still says "only N of 6 scheduled walks", and Query 1's note says "a healthy day is ~6 walks", while the SEVENTH regime block says 3–4 walks is a healthy day. The gates themselves (Case A at 3 or more, Case D at 1–2) agree with the new regime.
- **Single change:** fix the two phrases at the next recalibration.

## Checked and sound

- **Connectors:** every task has the Supabase and Vercel connectors its prompt needs; none is in the 12-10 "no connectors at all" state. The Chrome tasks reach Chrome through Trevor's computer, and their last runs landed data.
- **Paths and scripts named in the prompts:** all exist on `main` except the one archived handoff in item 2 (every file path the prompts name was tested, plus `ci:guards` and `preflight` in `package.json`).
- **Database objects named in the prompts:** 26 tables and views and 17 functions checked in one read; all exist. `rpc-reconcile-saved-wallet-stats` is hourly at :44, as the signups watch says.
- **Forbidden content:** no prompt shows FMV confidence to users, proposes a paid tier, or drafts outreach. The X draft's house rules name all three as off-limits, and it exists on Trevor's own instruction. Every prompt reports in Pacific Time.
- **Pacing rules:** no recurring task pushes code more than once an hour or sweeps more than about 50 pages. The nightly pass applied rule 5 on 12-10.
- **Collisions with seed-wallet hours and the 11 PM snapshot:** none pushes code or sweeps pages in those windows (item 9 is the only task that starts inside them).
- **Overlap, noted but cheap:** the RLS-off and anon-write checks run in four tasks (monitor, nightly, weekly health check, dependency digest), and `v_fmv_sanity_flags` and pack-EV staleness run in two (weekly health check, data quality sweep). All are single reads; no task has been replaced by another.

Sound by name: Rpc context hygiene, Rpc surface qa, RPC: Fast Break sync from Top Shot, RPC daily X draft, Rpc monthly strategy review, Rpc monthly memory consolidation, Rpc pending signups watch, Rpc weekly health report, Panini freshness check (wording only, item 10).

No task could not be read.
