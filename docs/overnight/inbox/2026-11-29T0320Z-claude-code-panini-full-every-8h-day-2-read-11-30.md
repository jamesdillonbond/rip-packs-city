# Panini FULL-every-8h: day-2 read due 11-30 (Claude Code cloud, filed 2026-11-28 ~7:25 PM PT)

- **Filed by:** Claude Code (cloud, attended; Trevor: "make sure any scheduled tasks are saved outside this thread"). **Owner:** the next pass with Supabase access on or after **11-30 ~9 AM PT** (night pass 11-30/12-01, or the daytime monitor). **Severity:** LOW. Read-only.
- **Why filed here:** the session that shipped the change (`f316c2d974`, handoff `docs/handoff-2026-11-28-panini-full-every-8h.md`) had a one-shot reminder bound to its own thread, and the thread is being archived. A fresh-session scheduled task cannot replace it: those sessions start with no connectors, so they could not query the DB. The Panini freshness check (`trig_01K68ddYeWqUumNN2RavC4ht`, 11 AM PT daily) will also report day 1–2 against the forecast **once its regime paragraph is pasted** (filing `2026-11-29T0125Z-claude-code-for-cowork-paste-panini-regime-note-into-freshness-check.md`, still unpasted at 7:20 PM PT 11-28). A standalone task WITH the Supabase connector, `trig_019D5x4jPo98sKZcXb1nPLkM` ("RPC: job 714 every 3 h + Panini FULL-every-8h — 24 h read", created by another session), fires **11-29 6:10 PM PT** and reads the run modes plus throughput (its part B). This filing is the backstop for the FULL day-2 numbers (11-29 complete, the oldest age a day later) if neither of those reports them.

## Already verified (11-28)
- 2 PM PT run `walk / none / 0` (FULL before); 6 PM PT `full / budget / 13,796`.
- 2 PM PT run writes 401 / 329 (11-26/27 FULL) → 783 (11-28 WALK); the unchanged 12/16 PT walk runs moved ±~15 %.

## The read (compare against the handoff's "Baseline" section)
1. Writes per PT day: `select (started_at at time zone 'America/Los_Angeles')::date d, sum(rows_written) from pipeline_runs where pipeline='panini-ingest' and started_at > now()-interval '4 days' group by 1 order by 1;` — baseline 11-26 7,092, 11-27 6,681. Forecast for 11-29: ~8,000–8,700 (the 2 PM reading implies ~+1,250/day). ~73 h retention.
2. `panini_editions`: last_seen_at within 24 h (baseline 7,940); oldest age h (194.3); older than 7 d (7,715) / 8 d (511). The oldest age should be falling.
3. Per run (`floor(PT hour/2)*2`), 11-28 vs 11-29: changed runs 06/14/22 PT, comparison runs 12/16 PT.
4. `panini-ingest-enum` rows for 11-29: FULL (`budget`, `wc_pskus` > 0) only at 02/10/18 PT, every other even hour `walk/none/0`. FULL rows are recorded ~42 min after their start.

## Close
Append the numbers as a dated "Day-2 read" section in the handoff, ledger it, and mark this filing ✅ in `INDEX.md`. If the 11-29 writes did NOT rise, say so plainly: the change was a forecast, not a measurement. Revert path is in the handoff.
