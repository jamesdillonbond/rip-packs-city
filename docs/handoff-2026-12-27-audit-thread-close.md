# Handoff: the 12-26 audit thread is closed (scheduled tasks, skills, artifacts, pipelines, what runs on the laptop)

**Status: thread closed 2026-12-27 about 10:00 AM PT (Trevor 9:41 AM PT: "Work through anything still unresolved from this thread, make sure any scheduled tasks live outside of this thread, then update any relevant documentation and memories before I archive this thread").** Cowork cloud chat, linked to Trevor's laptop from 12-26 6:24 PM PT. The full record, hour by hour, is the Project doc `claude/audit-2026-12-26-tasks-skills-artifacts-pipelines.md`. This file is what a later session needs: what changed, and what is still open.

## What changed (each has a ledger entry with its revert)

- **Scheduled tasks.** "Fast Break injury check before tip-off" is tied to Trevor's computer (he turned on "Require this computer", 12-26 6:14 PM PT). Seven dead one-time tasks deleted. "Sealed product profit restock check" moved to Opus 5.6. Two connector-less follow-ups recreated with database access: the 12-27 10:20 AM overnight read (`trig_017uyxd3bAvjXtuhs9mYs6tE`) and the 12-27 10:40 PM day read (`trig_01TrTupaSzYvu4HUUzondPg1`). Ledger: 12-26 6:16 PM, 12-26 10:43 PM, 12-27 9:44 AM PT.
- **Dashboards.** Twelve artifacts deleted on Trevor's word; `rpc-live-health` and `rpc-deploys-and-cost` remain. Eleven sources removed, two skills updated and saved again by Trevor. `docs/handoff-2026-12-26-dashboard-retirement.md`; ledger 12-26 6:20 and 6:29 PM PT.
- **Database (12-27, built by the evening-audit thread, applied here).** Queue items 56, 57, 52, 53, 54 of `docs/handoff-2026-12-23-evening-full-audit.md`: two one-row monitoring changes and three function changes. Sentinel had no warnings at 9:04 AM PT. Ledger: 12-27 6:21 AM and 8:25 AM PT.
- **Lessons promoted:** `docs/reference/autonomous-tasks.md` ("Computer-bound tasks from a cloud chat"), `docs/reference/tooling-gotchas.md` (a deleting migration waits for Trevor), `docs/reference/testing-and-ci.md` (a cancelled DB-invariants job that was the checkout).

## Open, with an owner

1. ~~Tonight's 10:40 PM PT day read exists twice.~~ **Settled 12-27 10:27 AM PT** (Trevor 10:16 AM PT: "Do it all"): the connector-less first copy `trig_0198qMCB6JCuncCBFmMKR16q` is switched off (not deleted). Only `trig_01TrTupaSzYvu4HUUzondPg1` runs tonight.
2. **RAN 12-31 1:30 PM PT; results in "Follow-up read, 2026-12-31 (PT)" at the end of this file. The faster reads and the injury check are settled; the dashboards part stays open.** Follow-up checks, scheduled 12-27 10:28 AM PT (same "Do it all"): one-time task "RPC follow-up: close-out checks for the Dec 26 audit thread (Dec 31)" `trig_01Hnuy5fJhAT13cGSDMvMhWp`, Thu 12-31 1:30 PM PT, cloud, standalone, with database and Vercel access, read-only apart from one docs commit that appends its results to this file. Its checks:
   - **The three faster reads.** Baseline and method are in the ledger entry "2026-12-27 · 8:25 AM PT" (blocks per call since the change from `pg_stat_statements`; failed-read lines in the Vercel log for `[flow-items/mfl-player-catalog]`, `[pack-dist/observed-as-of]`, `[flow-items/ballerz-team]`). One Ballerz read still passed 8 s at 8:35 AM PT 12-27, cause not established.
   - **The retired dashboards.** Did any unattended run since 12-26 6:30 PM PT name a deleted dashboard as missing, rebuild one, or file one? Read `docs/overnight/inbox/` from 12-27 on, the nightly handoffs, the ledger, and the 12-31 surface QA report. If none did: remove the steer at the top of `docs/overnight/focus.md` ("12 dashboard artifacts are DELETED on purpose") and mark `docs/handoff-2026-12-26-dashboard-retirement.md` DONE. If one did: change that one task's dashboard part, from a chat linked to Trevor's computer (method: `docs/reference/autonomous-tasks.md`, "Editing a computer-bound scheduled task's INSTRUCTIONS").
   - **The injury check.** `list_triggers`: enabled, bound, no hold, and a run of a minute or more (a run of about 10 s stopped at its no-games gate). The first run that could open Top Shot was 11:42 AM PT 12-27; no run that opened Top Shot had been read when the thread closed.
3. **Still owed on 12-31 (both models unchanged).** **Trevor, in the Claude desktop app (task, Edit, model):** "Rpc monthly deep audit" to Opus 5.6 and "RPC: MFL API read in Chrome" to Sonnet 5.6 (the 12-21 plan). A laptop-tied task's model cannot be changed from a chat, linked or not. Also on Opus 5.5 and laptop-tied, never part of that plan: Fast Break sync, MFL daily club and player management, VeVe Collect Chain watch.
4. **Trevor's decisions in the evening-audit thread:** queue item 55 (hourly pack value refresh over its 90 s budget; that thread recommends leaving it) and item 58 (MFL crawler; not running 9:06 to 9:31 AM PT 12-27).
5. ~~Switched-off leftover `trig_016DEUrdofMsixe4FTwTRf2u`.~~ **Deleted 12-27 10:29 AM PT** (same "Do it all"); it had never run. Its replacement `trig_017uyxd3bAvjXtuhs9mYs6tE` ran 10:20 to 10:23 AM PT 12-27 and ended SUCCEEDED; its report went to Trevor and was not read here.
6. **Dune.** `dune_budget_state.paused` is true until the cycle resets Jan 13 4 PM PT; the gacha board's bridge task runs once on 01-14 3:23 AM PT. Not read: whether anything sets `paused = false` after the reset. No dune-proxy redeploy is owed (the allowed-query list was updated 12-14).
7. **Edge functions:** 11 deployed with no source folder in the repo, none logged a run in 73 hours; three are recorded as retired 410 stubs, eight were not opened (list in the Project doc). Low priority; deleting a function is Trevor's, in the Supabase dashboard.

## Not checked by this thread

Windows Task Scheduler itself and `%USERPROFILE%\panini-run.log` (outside the connected folder; the 5:15 AM pull log inside it reads healthy through 12-26). The Vercel cron list. Deployed-versus-source content of edge functions (`scripts/check-edge-fn-drift.mjs`). Whether the 12-26 8:30 PM daytime monitor run was missed while the laptop was off.

## Follow-up read, 2026-12-31 (PT)

Read 1:32 to 1:36 PM PT by the scheduled task in item 2. Nothing was changed but this file and the session log.

**1. The three faster reads: two hold, one helps only some drops.** The counters were not reset (`stats_reset` is 08-11). Blocks a call since the 9:25 AM PT 12-27 baseline, all callers:

| function | calls since | blocks since | blocks a call | by hand 12-27 | before |
|---|---|---|---|---|---|
| `get_mfl_player_catalog` | 46,052 | 154,599,957 | 3,357 | 1,885 | 121,078 |
| `topshot_confirmed_opens_as_of` | 796 | 8,935,263 | 11,225 | 3,285 | 82,811 |
| `get_ballerz_team_summary` | 774 | 896,661 | 1,158 | 2,395 | 12,780 |

- The live bodies still equal the three committed files (md5). The MFL list also got a new index at about 10:30 AM PT today (`20261231183048`), so its average is nearly all from before that.
- **The Top Shot count is not back at its old cost, but the average hides a split.** The new body is cheap only where the chain's mints are recorded. Drop 8433 has 19,860 mints for 19,895 opens. Drop 6409 has 0 mints for 15,135 opens and still reads 62,330 blocks (0.33 s warm); 6414 has 0 for 2,184 and reads 9,695. The migration's header says such drops cost what they did. The 82,811 was one large drop: the average over all calls before the change was about 6,370, so 11,225 is not evidence of a saving either. The mix of drops asked for may have changed; not checked.
- **Vercel log, 22 hours to 1:32 PM PT.** A failed read logs two lines. `[flow-items/mfl-player-catalog]`: 12 lines, 6 failed reads, all on `/mfl/market`, the last at 9:34 AM PT, none since today's index (26 lines in the 6 hours before the 12-27 change). `[pack-dist/observed-as-of]`: 8 lines, 4 failed reads (0 before): drop 6409 three times on `/api/packs/chase` (10:47 and 10:59 AM PT), drop 6414 once on its pack page (8:37 AM PT). `[flow-items/ballerz-team]`: 57 lines, all the "kept answer is old, waiting for a fresh read" notice; no failed read, so nothing more like the 8:35 AM PT 12-27 one.
- **Sentinel:** no critical finding in the last six sweeps (8:04 AM to 1:04 PM PT). One warning, Cadence Collapse on `wmc-player-names-follow-catalog`: the 12-29 move from every 5 to every 15 minutes, expected to clear about 01-02 (overnight pass 12-31). Seen in passing, cause not looked for: that job's runs went from about 0.5 s to about 20 s from 1 PM PT 12-30, all ok.

**2. The retired dashboards: not clean enough to remove the steer, so both files are left as they are.** No run rebuilt one: the artifact list holds only Live Health and Deploys and Cost, neither republished since 12-26. No run filed one as a fault. But the daytime monitor of 11:33 AM PT today wrote, in `2026-12-31T1935Z`: "Only `rpc-live-health.html` and `rpc-deploys-and-cost.html` of the 13 listed sources remain. The other eleven were deleted on purpose in `39d79dd5` (12-26, ledger). [...] The roster in the monitor prompt is out of date. That is Trevor's prompt to edit; it is not a dashboard fault." The monitor's and the surface QA's stored prompts still list all thirteen, and four of the five nightly handoffs since cite the steer. Next step: correct the roster in those two prompts from a chat linked to Trevor's computer, then retire the steer.
- **Not read:** the nightly pass's stored prompt, and today's surface QA report. The run went 9:15 to 9:22 AM PT and ended SUCCEEDED, but it committed nothing to the repo.

**3. The injury check works.** Enabled, tied to Trevor's computer, no hold. Last run 11:42:32 to 11:43:56 AM PT today, 84 seconds, SUCCEEDED: by its length it passed the no-games gate and opened Top Shot (three games tipped at noon). Its report was not read.

**4. Models: neither changed.** "Rpc monthly deep audit" is on Opus 5.5 (planned Opus 5.6; next run 01-15). "RPC: MFL API read in Chrome" is on Fable 5.2 (planned Sonnet 5.6). Only the desktop app can change them.
