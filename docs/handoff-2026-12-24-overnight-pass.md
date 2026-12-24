# Overnight pass — 2026-12-24 (~1:00–1:15 AM PT, scheduled, cloud)

**GREEN · 0 shipped · idle: collision (another session shipped three changes 11:31 PM–12:37 AM PT) + routed-to-trevor · oldest routed: `/nba-top-shot/collection` plain-object rejection watch, 18 nights.** Items routed 3+ nights: Supabase fsync-stall support question (7), plan usage (8), wmc prune backlog (8), Candy Market cold read (16).

> This run pushed from the cloud clone (`git push --dry-run` exit 0). No environment blocker.

## What was reviewed

- Gates: no `docs/FREEZE.md`; real time from DB `now()` 09:02Z = 1:02 AM PT, within the overnight window; clone was detached at origin/main and was reset onto `main`.
- Ledger top, the 12-23 overnight handoff, `metrics-latest.json`, `focus.md` (12-23 steer), inbox (newest filing `2026-12-23T0435Z`, already dispositioned by the 12-23 pass; nothing newer), `scripts/report-ready-queue.mjs`.
- Collision: commits `ceaa182` (11:34 PM), `a95101f` + `892c243` (12:15 AM), `3014019` (12:37 AM PT) from another session. Under the pacing rules a code push within an hour of theirs is out, and nothing tonight needed one.

## Health (Section 2)

- `rpc_ops_snapshot()`: security invariants / secdef_anon / rls_off / anon_write_holes all `[]`; `stalled_pipelines` `[]`; trust breaches `[]` (trust precompute 5.3 h old, under 13); `check_when_others_timeout_blind()` 0; TS UUID sentinel 0.
- Pipeline alerts: medium `pinnacle-wmc-render-id` (Atlas Cloudflare challenge, capped by design), medium `topshot-parallel-on-base-watch` failure_rate 4/9 — **pooled across the 12-22 v3/v4 fix**: the last two runs (6:27 PM, 12:27 AM PT) are ok, the only failure since is 12:27 PM PT 12-23. Medium `ballerz-evm-read` running-but-not-succeeding — the known flowscan-blocked read, owned by `trig_01TRLwXfZv4S4vz5TpHJEX2j` (12-28).
- `pipeline_fails_24h`: `atlas-pack-market` 162 (Cloudflare challenge base rate; ask book last 200 at 09:02Z), wallet-backfill lanes 21/19 — same shape as prior nights.
- Statement-timeout rows in `pipeline_runs`: 14 in 24 h vs 13 the 24 h before. No IO spell.
- Vercel prod: `a95101f` READY (`dpl_8S4hHj7K8SrbNCJkjSMY4rjpuYrJ`); `3014019` CANCELED by `ignoreCommand` (db-only commit, expected). 36 runtime error groups in 24 h, all low count; top is the known sealed board 10 s bound tail (9, inbox `2026-12-23T0435Z`), ipfs-media "another gateway answered first" (7, by design). One `/api/fmv-recalc` 300 s runtime timeout (count 1).
- Client-error beacon: 0 in 24 h.

### Deltas vs 12-23

| | 12-23 | 12-24 |
|---|---|---|
| Top Shot HIGH+MED | 7,634 | 7,682 |
| Panini HIGH+MED | 31,211 | 31,369 |
| All Day HIGH+MED | 1,716 | 1,727 |
| Pinnacle HIGH+MED | 977 | 990 |
| Candy HIGH+MED | 178 | 170 |
| Golazos HIGH+MED | 9 | 9 |
| Editions (Panini / Candy) | 75,919 / 21,862 | 76,261 / 21,880 |
| DB size | 76,499 MB | 77,073 MB |
| unmapped_sales open | 1,056 | 1,058 |

### Accuracy (R125, 7-day backtest)

- Top Shot: published ALL ratio 0.947, abs err 15.0 %; naive `last3_median_30d` 1.000, 13.3 %. HIGH published 0.900 vs naive 0.947 (fourth night at 0.900).
- All Day: published ALL ratio **0.867** (0.889 last night), abs err 21.7 %; naive 0.833, 25.0 %. Published is still ahead of naive on both, and naive is lower too, so this reads as the market moving above the trailing sales, not the estimator alone. Below the 0.90 line: watch it tomorrow before acting.

## Post-ship watch

- 12-23 11:31 PM PT `get_set_activity` (`20261224073133`): every Candy set-page timeout group in the Vercel 24 h list last fired before the apply (latest 5:29 PM PT 12-23). No group after it in this sample (about 1.5 h).
- 12-24 12:19 AM PT code push: deploy READY, no new error group naming the Sentinel or `lib/collections.ts`.
- 12-24 12:34 AM PT `rpc_search_catalog`: no `/api/search` error group.
- Daily wmc prune: not reached 277 (12-23 7:54 PM PT run), 271 the run before, 299 / 317 earlier. Moving down slowly and not every run.

## Shipped

Nothing. No candidate was in the SHIP set, and another session had shipped three changes in the previous 90 minutes.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 7 nights] Supabase Support question: the storage fsync stalls.** Text in inbox `2026-12-19T0305Z`; add the 12-21 6.5 h spell and the 12-22 ~4:50 PM PT spell.
2. **[P2, Trevor, 8 nights] Plan usage.** This run fired on time.
3. **[watch, 7 nights] Top Shot MEDIUM in the $2–10 band.**
4. **[watch, 7 nights] All Day paired vs naive** (~12-25). Published ALL ratio 0.867 tonight, below 0.90; naive is lower still (0.833).
5. **[watch, 8 nights] Daily wmc prune backlog** — 277 not reached. Close at 0.
6. **[watch, 4 nights] Top Shot published FMV HIGH ratio 0.900 vs naive 0.947.** Trigger not met.
7. **[watch, 18 nights] `/nba-top-shot/collection` plain-object rejection.** No error group in 24 h.
8. **[P3, any session, 16 nights] Candy Market cold read.** Trigger-only; no group in 24 h.
9. **[P3, Claude Code, 4 nights] `get_wallet_tc_report` cold cost.** Not in tonight's 24 h groups.

### Closed tonight

- 12-23 item 6 (wallet-intel per-wallet precompute): no wallet-intel 25 s timeout group in the 24 h Vercel list for a second night, outside any spell. Closed per its own rule.
- 12-23 item 11 (re-create two tasks with connectors): done 12-23 7:32 AM PT per `focus.md` (`trig_01HWXfFYMwjNZP43pxyo51RG`, `trig_01JKAM3DCcPsvCdeqwJX7zYf`).

## Failed / reverted

None.
