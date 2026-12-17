# Daytime monitor — 12-13 11:30 PM PT tick

**Filed by:** rpc-daytime-monitor (cloud), 2026-12-13 ~11:36 PM PT. Read-only sweep.

## Health at a glance
- `rpc_ops_snapshot()`: security all `[]`; `stalled_pipelines` `[]`; trust 44/44 ok, 0 breaches; `ts_uuid_dupes_created_24h` 0; sentinel 0; DB 68,926 MB. Pipeline alerts are all `info` (Atlas/Cloudflare 403 base rate, `panic: no nft` designed outcome).
- CI on `main` (`3a28c25ac`): CI ✓; `97a1373fb` CI/Smoke/E2E DOM Smoke/Cadence ✓ — the 5:30 PM filing's red `main` (gacha coverage ratchet) is green again.
- Vercel prod: `97a1373fb` READY; `3a28c25ac` (docs-only handoff) CANCELED by `ignoreCommand` — expected.
- pg_cron failures: `rpc-ccm-step2` / `rpc-topshot-moment-id-editions` (12-13 2:23/2:35 AM PT — owned by the Mon 12-14 7:40 AM falsifier, focus item 2) and `maint-vacuum-panini-card-serials` (11:04 AM PT — already filed in `2026-12-13T1935Z-…`). Nothing new.
- Dashboards: 13 live sources + 3 retired on disk, no unlisted file; all 67 referenced relations and 7 functions exist.
- Guards not run locally (no node_modules) — environment note.

## Candidate 1 — SYMPTOM: ~2-minute user-facing page-read timeout burst, 11:31–11:33 PM PT, on the :30–:33 heavy-cron band
- **Source:** Vercel `get_runtime_errors` (3 h window), deployment `dpl_5RMySdeZ8XQ7gqe2u66Gk9JnnDYy`.
- **What:** between 07:31:26Z and 07:32:55Z (11:31–11:33 PM PT): `[insights/panini-set-completion] read exceeded 8000ms` ×17, `[set/tier-mix] read exceeded 6000ms` ×14, `get_player_hub bound … exceeded 4000ms` on 40+ distinct player slugs (1–3 users each — looks like a crawler fan-out across `/players/[slug]` and `/[collection]/player/[slug]`), `pack-detail` reads (5 bounds) ×3–4 each, `rookie-cut-lines` ×3, and `/api/cron/panini-ingest` 60 s Lambda timeout at 07:31:48Z. Every bounded read published its degraded state (these are the bound errors, not unhandled 500s).
- **Concurrent:** pg_cron jobs starting 11:30–11:33 PM PT that ran >20 s: `rpc-match-topshot-players-full` 106 s, `rpc-panini-sales-analytics-refresh` 83 s, `panini-edition-team-keys` 53 s, `rpc-pinnacle-opener-lane` 45 s, `rpc-topshot-pull-chain-lane` 33 s, `rpc-chain-arrival-flips` 27 s, `rpc-refresh-mv-pack-ev-latest` 23 s. Also the 11:30 PM tick of this monitor itself (`rpc_ops_snapshot()` at 07:33:59Z — AFTER the burst, so not the trigger).
- **Positive control at 07:35Z:** 0 IO-wait, 0 active, 0 lock-wait — the burst had already cleared. No spell in progress at read time.
- **Risk read:** low-medium. Self-clearing, ~90 s; honest degraded copy rendered. But `player-hub` timeouts did not appear anywhere else in the 3 h window, so this is a fresh coincidence of a crawler fan-out with the :32 band.
- **Suggested action (quiet-window RE-MEASURE, not a fix):** symptom observed at a band edge; re-measure before acting. (a) Check whether `:31–:33` page-read bound errors recur on other hours (Vercel runtime errors filtered to `/players/[slug]` over 7 d, bucketed by minute-of-hour); (b) if they cluster on `:32`, read pgss blocks/call for `rpc-match-topshot-players-full` and `rpc-panini-sales-analytics-refresh` (both 80–106 s) before proposing any reschedule. Do NOT assert that either job caused it.

## Not filed (base rate / owned elsewhere)
- `panini-collector-walk` 8/205 fails in 24 h: Cloudflare challenge + intermittent `short in N collection(s)` on varying collections, last ok 11:33 PM PT.
- `refresh_wmc_fmv_changed` 5/296, `pinnacle-wmc-render-id` 5/24 (lock timeout, last ok 10:37 PM PT), `candy-wallet-refresh` 4/24 (budget; last fail 2:49 AM PT), `atlas-pack-market` 8/1415 — all recovering.

## 🟢 Re-measure — 2026-12-16 4:13 PM PT (Claude Code): not recurring

Vercel runtime errors over 24 h (44 groups): no cluster in the :30–:33 band. The read timeouts are spread out, 1–2 per group. The one tight cluster in the window (12:41–12:53 PM PT 12-16: pack-detail 5 s bounds ×6, market-cap / issuer-split 8 s tiles ×4) ran at the same time as this session's EXPLAIN-BUFFERS measurements and two `apply_migration` calls on the Candy board (ledger 12-16). pg_cron had **0** failures in that half hour. That is a correlation, not an attribution. Retired as a symptom that did not repeat.
