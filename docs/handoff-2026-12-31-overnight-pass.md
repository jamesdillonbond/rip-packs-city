# Overnight pass — 2026-12-31 (scheduled, fired 1:01 AM PT; cloud clone, push available)

**Verdict:** GREEN at 1:04 AM PT · 0 shipped · idle: no-work (every candidate was either already fixed by yesterday's ships or is a measured-and-closed symptom) · oldest routed: the evening-audit thread's queue (`docs/handoff-2026-12-23-evening-full-audit.md`, focus 12-27 item 6), not counted here.

Mode: normal overnight window (DB `now()` 1:03 AM PT; shell clock agrees). No FREEZE. Clone on `main` at `f4deb26`; `git push --dry-run` clean. Laptop folders not used. The clone started on a detached HEAD at the same commit; it was switched to `main` before any work.

## What was reviewed
- `rpc_ops_snapshot()` 1:03 AM PT: security invariants / secdef_anon / rls_off / anon_write_holes all `[]`; direct catalog checks 0 and 0; R118 blind handlers 0; stalled `[]`; trust 44 of 44 ok, 0 breaches (`trust_precompute_max_age_hours` 5.4, breach 13); sentinel TS UUID editions 48 h 0.
- Pipeline alerts: eight rows, seven info (Atlas 403 base rates, pack-pull "no nft" the designed outcome). One `high`: `candy-owner-cards-upstream-403`, candy.io challenging every read since 12-14 (last 200 12-13; 32 Solana big spenders unnamed). Known since the 12-15 ledger entry that built the alarm; nothing new.
- Pipeline failures 24 h: `topshot-store-sales` 84, `atlas-pack-market` 65 (Atlas challenge base rate on every-minute / 15-minute lanes), everything else 10 or fewer.
- Sentinel: WARN on Cadence Collapse only, `wmc-player-names-follow-catalog` at 96 runs a day against a 288 baseline. That is the deliberate change in the 10:21 AM PT 12-29 entry (pg_cron 834 every 5 → every 15 minutes). The 14-day baseline falls below the 0.4 ratio after about 3.5 days at the new rate, so the warning should clear by itself around 01-02. No exemption row added: it would be a data write for a two-day warning.
- Production deploy: `f4deb26` READY (`dpl_EyKtm4kPU2odAWMiL2pZFvgnDday`); CI, Smoke Tests and E2E DOM Smoke green on it.
- Vercel runtime errors, 6 h: 11 groups, 1 to 6 each, all read timeouts of known classes (pack lifecycle 5 s ×6, Candy collection index 8 s ×5, held-pack value ×4 all before its fix, MFL player catalogue ×2).
- Client-error beacon: 0 in 24 h, 4 in 7 days (last 12-28 10:05 PM PT), so the beacon is alive and the zero is a reading.
- Inbox: one new filing, `2026-12-31T0135Z` (MFL listing board past 8 s after the index fix). Disposition below. The inbox was not edited.
- Dashboards: none flagged; not checked further (two live by design, focus 12-26).

## Post-ship watch (yesterday's ships)
| Ship | What it should move | Reading now |
|---|---|---|
| `20261231060400` held-pack value v50 (10:04 PM PT) | no `wallet_held_pack_value` 57014 lines for the issuing account | 4 in 6 h, the last at 9:37 PM PT, all before the migration; none after. ✅ |
| `startDeadline` in the insights helpers (`f4deb26`, deployed ~10:24 PM PT) | `[candy/candy_collection_index] read exceeded` lines should be real slow reads only | One at 12:17 AM PT. The Supabase gateway has that call at **8,087 ms origin time**, so it was a real slow read, not the paused-server artifact; the helper reported it correctly. The other three calls since the deploy took 0.7, 1.8 and 3.7 s. ✅ for the fix; the slow read itself is queue item 1. |
| Big wallets' new Moments (`221f38c`, `3e070c7`) | `wallet-changes` `added`, `waitedOut` | 360 runs in 6 h, 0 failures, `added` 20, `waitedOut` 0. ✅ |
| Panini stored holdings (`20261231040535` / `040713`) | `panini-profile-holdings-stored` succeeds | 10 runs in 6 h, 0 failures. ✅ |
| Analytics answer store (focus 12-29 item 3) | `still_due` below ~20 after 12-31 | 3 at 12:54 AM PT (66 a day ago). ✅ |

Nothing regressed; no revert.

## Inbox `2026-12-31T0135Z` — MFL listing board after the index fix: closed by a quiet-window read
Supabase gateway, calls to `get_mfl_listing_board*`, by hour (PT): 2 PM max 4.9 s · 3 PM max 10.4 s (1 over 8 s) · 4 PM max 5.5 s · 5 PM (the IO spell the filing names; the fix landed 5:05) max 12.8 s, 2 over 8 s · **6 PM to 1 AM: 29 calls, none over 8 s, max 6.1 s, hourly median 1.9 to 3.0 s** (2 to 4 PM, before the fix: 4.8 to 5.7 s). The two hits the monitor saw sat inside the spell. No further lever needed now; re-open only on an over-8 s call outside a spell.

## Health deltas (vs 12-30 1:05 AM PT)
- FMV HIGH+MEDIUM: Top Shot 7,699 → 7,768; Panini 32,699 → 32,912; All Day 1,703 → 1,691; Pinnacle 1,318 → 1,346; Candy 139 → 138; Golazos 9 → 9; UFC 0 → 0.
- Editions: Panini 79,238 → 80,406 (+1,168); Candy 22,040 → 22,033 (−7); others unchanged.
- DB size 78,811 → 78,073 MB (−738 MB, the first fall in a week; not measured by table tonight).
- Open `unmapped_sales` 1,058 → 1,058.
- Accuracy (R125, 7-day backtest): Top Shot published median ratio 0.947, median error 12.3 % (naive last-3 median 1.000, 11.8 %); HIGH published 0.947 / 10.0 %. All Day published 0.917 / 20.0 % (naive 0.895 / 25.0 %). Both inside 0.90 to 1.10. Top Shot published sits 5 % under the naive estimate across every tier, as on 12-28 (0.967 then).

## Queued for Trevor / Claude Code
1. **[P3, Claude Code, 1 night] `get_candy_collection_index()` is a ~60,000-block read that sometimes takes 8 s.** pg_stat_statements: 9,422 calls, mean 2.5 s, max 19.9 s, about 60k buffers a call. Gateway origin times tonight 0.7 to 8.1 s. Visitors are answered from the saved copy, so nobody sees a wrong page; the cost is the read. The Panini stored-answer pattern (`20261231040535`) is the obvious lever; it is a new table + job + function rewrite, so not shipped unattended.
2. The evening-audit thread's queue stays in `docs/handoff-2026-12-23-evening-full-audit.md` (focus 12-27, item 6).

The four 12-30 items (Supabase Support fsync question, plan usage, DB growth by table, All Day copies-left SQL) are closed by the 12-30 10:07 AM PT focus steer and are not re-carried.

## Failed / reverted
None.
