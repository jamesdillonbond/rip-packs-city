# Handoff — the Top Shot builder-page thread is closed (2026-12-18)

Written 2026-12-18 ~5:59 PM PT by the claude.ai cloud chat that Trevor opened on 12-16 with "Are we using this?" about `https://nbatopshot.com/build/context.md`. He is archiving that chat. This file is the one place that says what it left, what is still being watched, and what only Trevor can do. Nothing here needs a code change.

Every number is a dated sample. Re-derive before quoting.

## What the thread shipped (all on `main`, all in the ledger)

| When (PT, 12-18 unless said) | What | Where the record is |
|---|---|---|
| 12-16 to 12-18 morning | Fast Break contests, trade-in auction values and open auctions from the public Atlas methods | Project doc `claude/handoff-2026-12-16-atlas-public-methods.md` |
| 10:03–10:15 AM | All 24 older Top Shot Atlas lanes moved to the documented address, sent under RPC's own named User-Agent; a 25th lane (player names) created there at 11:18 AM | `public.atlas_host_routing`; ledger 10:17 AM; `docs/strategy/topshot-builder-rules-2026-12-18.md` |
| 1:44 PM | Top Shot edition pages take "% Listed" from Top Shot's own listed count | ledger 1:50 PM; `docs/reference/apis-and-cadence.md` |
| 2:56 PM (`873b2e7`) | Market tab "# Listed" for Top Shot; a real "copies listed" total on `/analytics/listings` in place of a false "feed is retired" notice | ledger 2:35 PM and 3:18 PM |
| 3:51 PM migration, 3:56 PM (`c5f1b0b`) | `analytics_listings_summary` reads FMV from `edition_fmv_current`; the listings page loads its two sections separately; the trade-in rule sentence now says what Top Shot's support article says | ledger 3:53 PM and 4:04 PM |

Decided and written down, not built: All Day, Golazos and Pinnacle stay on the older Atlas address (their own sites do not serve the documented mount; probes recorded); the Sniper special-serial filter stays removed (measured: 8 of 734 headline listings under RPC's estimate, all under $30).

## Still being watched (one scheduled task, in its own session)

**"RPC: 24-hour read of the Top Shot lanes on the documented Atlas mount"** runs once, **Sat 12-19 at 10:37 AM PT**, in a fresh session (not bound to the archived chat), with automatic approval and a push notification to Trevor. It is read-only. It judges three watches and writes the result into the Project doc `claude/topshot-build-context-probe-2026-12-16.md`, above "## Open":

1. **Moved lanes.** Exit: 24 h with the `nba` lanes' 403 share under 1 % and no lane alert. Falsifier: 404s or 429s on the mount passing 2 % on any lane. Revert: ledger 12-18 10:17 AM PT.
2. **Top Shot's listed count.** Exit: the walk reads at least 98 % of known editions and agrees with the verification lane within one copy on at least 95 % of pairs. Falsifier: any edition with more copies listed than minted. Revert: ledger 12-18 1:50 PM and 2:35 PM PT.
3. **Listings summary cost.** Exit: mean blocks touched per call clearly below the 17,480 lifetime mean, measured from the 3:56 PM PT `pg_stat_statements` baseline. Revert: ledger 12-18 3:53 PM PT.

If the task does not run (no section dated 12-19 in that Project doc by Saturday afternoon), its eight read-only steps are in the task's own prompt and can be run by hand.

⚠ **If nearly every `nba` request turns 401 or 403 while the other three products are fine, Top Shot is refusing the named User-Agent.** That is their answer, not an outage. Do not switch back to browser headers. Tell Trevor. (`docs/strategy/topshot-builder-rules-2026-12-18.md`, "What would change the answer".)

## The 4 PM PT statement-timeout window (checked at close, not caused by this thread)

The daytime monitor filed `docs/overnight/inbox/2026-12-19T0135Z-rpc-daytime-monitor-4pm-pt-statement-timeout-window-two-days-running-reaches-user-pages.md` at 5:33 PM PT and named this thread's 3:51 PM migration and ~4:00 PM deploy as context. Read at 5:56 PM PT:

- **The same lanes died at the same minutes on 12-17, a day with neither change.** `sold-container-open-search` 4:03 PM both days (17 s on 12-16), `sold-pack-pull-seed` 4:09 PM both days (52 s on 12-16), `refresh_wmc_fmv_changed` 4:14 PM / 4:13 PM. `ts-sold-floor-clear` ran 81 s and 101 s at 4:00 and 4:10 PM on 12-17 and was killed at 120 s at 4:00 PM on 12-18.
- **12-18 was the milder day.** Statement-timeout kills in `pipeline_runs` in the 4 PM hour: 9 on 12-17, 4 on 12-18. Failed pg_cron runs 3:45–4:30 PM: 26 on 12-17, 5 on 12-18.
- **The slowdown starts before the deploy.** `rpc-refresh-wmc-fmv-changed` started 3:57 PM ran 50 s on 12-16, 465 s on 12-17, 189 s on 12-18. The 3:56 PM push was READY by 4:00 PM.
- **4:00 PM PT is 00:00 UTC**, the one hour where the every-2-hour, every-3-hour and every-6-hour jobs all fire together (`rpc-refresh-perfect-mint-premiums` `0 */2`, `rpc-pack-pulls-id-neighbours` `4 */3`, `rpc-pgss-snapshot` `5 */2`, `rpc-refresh-topshot-pack-rip-values` `5 */6`), next to `rpc-panini-sales-analytics-refresh` (`2,32`), which hit its 600 s limit at 4:02 PM on both days. That is the pile-up CLAUDE.md's pg_cron slot rule describes. It is a hypothesis with two days behind it, not a measurement of cause.
- Kills since 4:30 PM PT on 12-18: 0 (read 5:56 PM PT).

What this thread cannot rule out: a deploy landing at 4:00 PM adds cold page renders to the same minutes. It did not start the spell and the day was milder than the day before, but the two cannot be separated from one sample.

**Correction of this thread's own record.** The ledger entries of 12-18 2:35 PM and 3:53 PM PT say "statement-timeout kills since 6 AM PT: 0". That was true when read (last at ~4:01 PM PT, before the 4:00 PM run had finished and logged). Four kills followed between 4:00 and 4:13 PM PT.

**For the night pass (it owns the filing):** nothing was changed on this evidence. The cheap next read is the 4:00 PM hour on 12-19, a day with no deploy and no migration near it. If it recurs a third day, the lever is the 00:00 UTC hour's job set (see `docs/reference/cron-and-schedulers.md`, hour before minute), starting with whichever of the five jobs above reads the most blocks.

## Seen, not this thread's, not changed

- `edition_fmv_current` drift: 170 rows (161 Panini, 9 Top Shot) at 3:25 PM PT. The known once-a-day catch-up (2:36 AM PT reconcile).
- All Day wallet backfill failures 4–5 PM PT, tied to the older Atlas address' 403 spell (All Day 14 of 132 market-feed requests refused in the 6 h to 4:01 PM PT). The older address stays for All Day until Dapper documents another; that question is in Trevor's note below.
- Two scheduled tasks with the same name, "RPC: read the daily wmc prune's first week (Sun 12-20)", both set for Sun 12-20 7:45 AM PT (one standalone, one in Trevor's assistant channel). Both would append the same section to the same handoff file. Left alone: neither was made by this thread. Trevor can turn one off.

## Only Trevor can do these

Both drafts are in `docs/strategy/topshot-builder-rules-2026-12-18.md` (Project copy: `claude/topshot-builder-rules-decision-2026-12-18.md`).

1. **The note to Top Shot.** Says who RPC is, which methods it reads and how often, and asks two things: whether the named User-Agent and current pace are fine, and whether All Day, Golazos and Pinnacle have a documented read address.
2. **The Supabase Support request** for the `pg_net.batch_size` setting (the role RPC has cannot change it).

## One thing this session was stopped from doing

An edit to `CLAUDE.md` (the census rule under "Honesty": add that the venue's own count, `numListed`, also answers, and refresh the sample to 12-18's 45k of 2.02M) was blocked by the session's permission check, so it was not made. The rule's full text is already in `docs/reference/apis-and-cadence.md` and `docs/reference/key-files-and-honesty.md`. It was refused a second time at 6:02 PM PT after Trevor said yes. **Handed to Claude Code at his instruction (6:04 PM PT):** `docs/overnight/inbox/2026-12-19T0204Z-claude-ai-cloud-chat-claude-md-census-rule-one-line-for-claude-code.md` has the exact old and new text, the checks, and what to do if the answer is no.
