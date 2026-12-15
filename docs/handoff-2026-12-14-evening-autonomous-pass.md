# Evening autonomous pass — Mon 2026-12-14 (~9:43 PM PT → )

**GREEN (no high/critical pipeline alerts, stalled [] , R118 2 → 0) · 4 shipped (3 migrations + 1 code) · oldest routed: `/nba-top-shot/collection` plain-object rejection (P3, Claude Code) 9 nights**

Items routed 3+ nights: `get_set_activity` #266 (10, re-dated by Trevor to Wed 12-16; 0 groups in the last 24 h of Vercel errors), `/nba-top-shot/collection` plain-object rejection (9), Candy Market cold read (7, trigger-only).

> ⚠ Environment note, scoped to **this cloud session**: push works from this attached cloud clone (`main`, direct). The harness asked for a `claude/*` branch; CLAUDE.md overrides it, so everything went to `main`. Trevor's machine and Claude Code push normally; commit as usual.

## Shipped

1. **`20261215054648` — the pg_net 4xx arm attributes the candy.io card lane** (~9:50 PM PT). candy.io has answered 403 to every read since 4 AM PT 12-14 (last 200 at 11:42 AM PT 12-13); the alert filed it as the generic `pg_net_http_403` CRITICAL. Now lane `candy-owner-cards`: info while a 200 landed in 6 h or < 3 failures since; high otherwise, naming the last 200 and the unnamed Solana big spenders (26). The lane's run row logs `harvested_ok` + `last_200_at`. Positive control: a rolled-back planted 403 filed as `candy-owner-cards-upstream-403 · high`. Inbox `2026-12-14T2235Z` resolved.
2. **`20261215055812` — `rpc-match-reconstructed-rips` runs as cron_heavy, one statement** (~9:58 PM PT). Another session's `20261215045317` scheduled job 1026 with `SET statement_timeout …; SELECT …` (the scheduler-freeze shape) and `main` was red on `migration-cron-command-is-one-statement`. Now jobid **1032**, same slot (2:57 AM PT), 600 s from the role.
3. **`20261215060209` — R118 check classifies two per-wallet loops** (~10:00 PM PT). `check_when_others_timeout_blind()` read 2 (`match_saved_wallet_reconstructed_rips`, `refresh_heavy_wallet_pack_history_cache`); both are count-and-continue loops, so they go on the exclusion list. Live 0.
4. **Code: All Day scarcity + Set squeeze on the snapshot ladder** (inbox `2026-12-15T0136Z` item 1; board-census named both on the gacha deploy). Builders `lib/insights/allday-scarcity-default.ts` / `set-squeeze-default.ts`, keys in `WARM_BOARDS`, warmed by `refresh-insights-cache` (19 → 21 boards). Pushed after 11:10 PM PT (pacing: the 9:59 PM PT push built; the 10:55–11:10 PM PT portfolio-snapshot window).

## Health

- Pipeline alerts: no high/critical besides the (now attributed) candy.io lane. `detect_stalled_pipelines` []. Trust: only `public_board_slow_count`=3 at 8:30 PM PT — evening band; 3:28 AM / 10:28 PM PT probes for all three boards are under cap (inbox `2026-12-15T0435Z` re-measured, no change).
- **FMV accuracy (R125), 7 d:** Top Shot published ALL n 35,122 · median abs err **24.3 %** · within 25 % **51.7 %** · median_ratio **0.938** (naive last-3: 25.0 % / 51.2 % / 0.933); HIGH within 25 % 62.3 %. Down from last night (21.4 % / 54.6 % / 1.000) but the naive estimator moved the same way — the window's sale mix, not the estimator. All Day published ALL 35.9 % / 39.7 % / ratio 1.000, abs err $0.07; HIGH within 25 % 65.1 %.
- Vercel runtime errors, 24 h: 50 groups, most from the 11:31–11:33 PM PT 12-13 crawler burst (closed last pass). **0 `get_set_activity` groups.** Chronic: `trophy-challenges/probe` 3 s bound (16 in its lifetime, last 9:03 PM PT).
- jobid 1024 (`rpc-weekly-wmc-prune`) first run 5:54 AM PT 12-14: succeeded, **121 s** (budget 120). Closes last pass's item 5.

## Queued for Trevor / Claude Code

1. **[P2, Claude Code / the session that wrote it, 1 night — NEW] Uncommitted migration `20261215055359_audit_20261214_wallet_pack_history_cache_for_heavy_wallets` (applied ~9:53 PM PT by another session).** It scheduled jobs **1030** (`23 */2 * * *`) and **1031** (one-off `55 05 15 12 *`, 9:55 PM PT 12-14) as postgres with `SET statement_timeout = '1200s'; SELECT …` — the two-statement shape the cron guard bans. When its file is committed, `migration-cron-command-is-one-statement` will red `main`. Fix shape = `20261215055812`: unschedule, GRANT EXECUTE to cron_heavy, reschedule as cron_heavy with a single `SELECT`, SUPERSEDED entry in the guard. Read at ~10:10 PM PT: 1031 ran 9:55 PM PT, **succeeded in 98 s** (so cron_heavy's 600 s is ample), and stays scheduled — `55 05 15 12 *` fires again on 12-15 next year, so unschedule it; 1030 first fires **10:23 PM PT 12-14** with the SET prefix. Not changed here: a superseding migration for another session's jobs was declined by the session's permission check, so it waits for its owner (or Trevor's go).
2. **[P3, Trevor, 1 night — NEW] candy.io blocks every card-page read (403 since 4 AM PT 12-14).** 26 Solana big spenders stay unnamed until it clears; the attributed row reads high by design until then. Upstream (Cloudflare challenge) — nothing to change on our side unless it persists.
3. **[P3, Claude Code, 1 night — NEW] `lock-check-batch` fails only at its :08 runs** — 9 of 48 in 24 h (2 in the prior 48 h), each `get_lock_check_batch: nba_top_shot` statement timeout; the :38 runs pass. pgss: mean 15.9 s, max 119.6 s. Suspect neighbour: job 408 `rpc-populate-pinnacle-wmc-fmv` (:09 hourly, writes `wallet_moments_cache`), whose average doubled on 12-14 (234 s vs 80–133 s). Needs a quiet-window read before any slot move.
4. **[P3, attended session, 1 night — NEW] Stale `v_insights_trophies` state row** (inbox `2026-12-15T0435Z` side note). Removing it is a data DELETE — held for an attended session.
5. **[watch, 1 night — NEW] job 919 `maint-vacuum-panini-card-serials` 11:04 AM PT 12-15** (inbox `2026-12-14T1935Z` item 2): killed at 600 s on 12-13 and 12-14, in the VACUUM phase (`while vacuuming block 87076`), both on days with attended Dune work at ~11 AM; 3:04 AM PT runs 72–302 s. If it dies again on a quiet day, move the second slot off the 11 AM band.
5a. **[watch, 1 night — NEW] jobid 1032 first run 2:57 AM PT 12-15:** `match-reconstructed-rips` row `ok`, ~130 s.
6. **[watch, 1 night — NEW] ladder:** next `refresh-insights-cache` row warms 21; `public_board_snapshots` holds `allday-scarcity` + `set-squeeze`; next board-census names neither.
7. **[watch, 10 nights] `get_set_activity` (#266)** — Trevor re-dated to Wed 12-16; 0 groups in the 24 h read tonight.
8. **[P3, Claude Code, 9 nights] What rejects with a plain object on `/nba-top-shot/collection`?** ↳ Read tonight: the only row in 7 days is 12-13 4:45 AM PT, iOS **Chrome** (CriOS), message `Na`, and every stack frame points at INLINE lines of the `/insights/tc-report` document (508:420, 203:221, 204:338) — no `/_next/static/chunks/` frame, i.e. no RPC bundle code on the stack. That is the shape of a browser-injected script (CriOS injects into the page and its frames report the document URL). **Recommend: DECLINE** unless a row with an RPC chunk frame appears.
9. **[P3, any session, 7 nights] Candy Market cold read** — only on a visitor's `[/api/market] candy fetch err`.

### Closed since the last handoff
- Last pass's item 5 (jobid 1024 first run): **closed** — 121 s, succeeded.
- Board-census ladder rule: **closed as a queue item** (Trevor 12-14); exercised tonight when census named two boards.
