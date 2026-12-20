# Thread close — Claude Code local session, 12-19 ~3 PM PT → 12-20 ~8:30 AM PT

Trevor asked that nothing be left unresolved, that every scheduled task live outside the thread, and that the docs be current before he archives it.

## Scheduled work: none bound to this thread

- No session crons (`CronList` empty). No leftover one-off pg_cron jobs: the test job 1049 was unscheduled 12-19, and no `zz-*` job exists.
- Every pending read below is owned by the scheduled Cowork passes. They read `docs/overnight/ledger.md` and the newest `handoff-*-overnight-pass.md`, and the items are in one or the other.

## What this thread shipped (each has a ledger entry with its revert)

| When (PT) | Change | Status 12-20 8 AM PT |
|---|---|---|
| 12-19 3:21 PM, 3:56 PM | `fmv-recalc` keeps the previous snapshot on a failed widening slice; `fmv_apply_thin_sale_haircut` skip scan; `fmv_clamp_disconnected_ask` gated LATERAL | `apply-fmv-haircut` 2:35 PM PT run is the read (overnight handoff item 7) |
| 12-19 6:46 PM | `idx_tame_open_offers_by_edition_cover_rid` (job 942) | **Closed:** 26 runs, avg 6 s, max 14 s, 0 failures (was 35 s avg, 5/48 failing) |
| 12-19 7:28 PM | Job 303 → `CALL refresh_wmc_fmv_changed_sliced(30, 200000)`, a commit per ~45 s slice | **Closed:** 77/77 runs ok, max 403 s; cursor current; Candy wmc lock timeouts 15 → 0 (over 52 runs, the Candy wallet wave ended 8:30 PM PT 12-19) |
| 12-19 7:32 PM | `idx_sales_2026/2027_edition_sold_cover` (`get_team_detail` 30-day sales leg) | **Closed:** 0 franchise-panel bound lines in 12.5 h (19 in the 23 h before) |
| 12-20 8:09 AM | Job 1051 `rpc-wmc-prune-evening`, a second daily 120 s `prune_stale_wmc()` slot at 7:54 PM PT | **Watch:** first run tonight; `candidate_wallets` should fall run over run |

Also read 12-20: the checkpoint change held through the morning window (3–5 AM PT kills 10/12/11 on 12-19, 0/4/0 on 12-20). Overnight handoff item 6 can close.

## Still open, owned elsewhere

- Job 70 at 3:35 PM PT today (overnight handoff item 3).
- `apply-fmv-haircut` at 2:35 PM PT today (item 7).
- wmc prune backlog after two slots (item 4; this thread's 8:12 AM PT ledger entry).
- Trevor-only: the Supabase Support storage-fsync question and plan usage (items 1–2).
- ⚠ A `sales_2028` partition will need its own `edition_sold_cover` index (database.md, end).

## Docs updated

- `docs/reference/database.md`: prune schedule line; new section on per-key probes that fetch the heap (INCLUDE the columns read; a standalone index on the hot partition).
- `docs/reference/cron-and-schedulers.md`: new sections on commit-per-slice procedures (job 303, with the base-rate attribution method) and the second wmc prune slot.
- `docs/sessions/2026-12.md`: session entry.
