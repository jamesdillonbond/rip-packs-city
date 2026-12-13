# Daytime monitor — Sat 12-12, 5:30 PM PT tick

Filed by `rpc-daytime-monitor` (cloud clone, read-only sweep). Platform otherwise healthy: no stalled pipelines, all 44 trust-health metrics ok, security invariants clean, 13/13 live dashboards' referenced objects exist, latest production deploy for the newest code commit (`bc0e8ab`) READY, client-error beacon 1 in 24 h (7-day average 1/day).

## 1. HIGH — CI "Component coverage (vitest jsdom) — merge + coverage ratchet" is red on `main` (3 code commits in a row)

- **Source:** GitHub check runs. Failing on `574f1ba` (4:32 PM PT, "trophy challenges: board says when a switched-on challenge opens instead of 'closed'"), `392536e` (4:39 PM PT) and `bc0e8ab` (4:46 PM PT). The newest tip `b3c3fef` is docs-only, so its "Inherited main status (docs-only pushes)" check is also red. `8c12ade` showed no failed check (its coverage job may not have run the merge step; not re-checked).
- **Error string (job 150876626284, on `bc0e8ab`):** `ERROR: Coverage for statements (90.84%) does not meet global threshold (90.85%)`.
- **Likely source (not proven):** `574f1ba` added 31 lines to `app/.../trophy-challenges/[slug]/ChallengeBoardClient.tsx`; the commit's two tests are route / string tests, not a component render test, so the new client branch is uncovered by the component suite. The 0.01-point miss matches the same pattern as the 12-11 5:20 PM and 7:20–7:35 PM PT ledger entries.
- **Risk:** low to fix (tests only). While it stays red, every later push inherits a red `main` and a real regression in that job would be hidden.
- **Suggested action:** add a render test for the new "opens at …" state of `ChallengeBoardClient` (and run `npm run test:coverage:components` locally to confirm statements ≥ 90.85). Do not lower the threshold.

## 2. Info — one Smoke "board-census" failure today, did not repeat

- **Source:** Smoke Tests run 49046158216 (deployment of `ca29d9d`, 4:32 PM PT): one /insights board (the notice names the "Scarcity board") served the temporary database-load failure notice. The next three deploy smokes (`8c12ade`, `392536e`, `bc0e8ab`) passed; 17 of 18 Smoke runs since midnight PT passed.
- **Suggested action:** none unless it repeats. If it does, check whether `/insights/allday-scarcity` (the "Supply today" panel added 12-11) is on the snapshot ladder.

## 3. Info (SYMPTOM) — one-tick pg_cron "job startup timeout" cluster at 5:16 PM PT

- **Source:** `rpc_ops_snapshot().pipeline_alerts` (`pgcron-startup-timeout`, severity high) and `check_pgcron_recent_failures()`. 28 jobs failed with `job startup timeout` in the single minute 5:16 PM PT; no other startup timeouts in the last 3 h. This is minute :16, not the :07 slot watched to 12-24, and falls inside the 4:45–5:30 PM PT seeded-wallet pass.
- At 5:35 PM PT the database was not in a spell (4 active sessions, 3 in IO wait).
- **Suggested action:** symptom observed once; re-read in a quiet window. If a second :16 cluster appears, compare it against what job 913 (`refresh_wallet_pack_value_cache`, :16) was doing at that tick before concluding anything.

## Not filed (already known or by design)

- `daily-portfolio-snapshot` failure_rate 2/6 (statement timeout) over 3 days: medium pipeline alert, existing family.
- `wmc-fmv-stuck-resync` 600 s kill: already read in focus.md item 17 (Top Shot leg).
- `sold-pack-opener-names` 2 runs with zero rows: info-level alert only.
- Vercel runtime errors in the last 3 h: five singleton groups (ipfs gateway race, one franchise panel 10 s bound, one wallet-summary timeout, one edition-related statement timeout, one admin smoke). None new.
- Guards not run locally (no node_modules in the clone) — environment note.
