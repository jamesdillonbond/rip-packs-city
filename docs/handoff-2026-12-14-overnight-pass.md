# Overnight pass — Mon 2026-12-14 (~1:02–1:25 AM PT)

**GREEN (0 trust breaches) · 0 shipped · idle: no-work (nothing new is SHIP-eligible; the one new monitor candidate re-measured as a one-off) · oldest routed: Move a direct-read board to the snapshot ladder when board-census names it (P3, Claude Code) 11 nights**

Items routed 3+ nights (P3 or watches, none broken): board-census ladder rule (11), `get_set_activity` timeouts #266 (9; the 12-13 8:20 PM PT fix reads clean so far, close after a full 24 h), `/nba-top-shot/collection` plain-object rejection (8), Candy Market cold read (6, trigger-only).

> ⚠ Environment note, scoped to **this cloud session**: push worked from the attached cloud clone (`git push --dry-run origin HEAD:refs/heads/main` → "Everything up-to-date"). The clone's local `main` was stale/divergent from a prior run (shallow history); it was reset to `origin/main` before any work — nothing of this run was on it. No laptop folders used. `docs/FREEZE.md` absent. Trevor's machine and Claude Code push normally; commit as usual.

## Mode and clock

- DB `now()` 09:02 UTC = **1:02 AM PT**; shell clock agrees (PST). Genuine overnight run, not frozen.
- Production `97a1373` (`dpl_5RMySdeZ8XQ7gqe2u66Gk9JnnDYy`, READY, ~10:26 PM PT 12-13). Later tips `3a28c25` (handoff) and `af72037` (inbox) CANCELED by `ignoreCommand`, as designed. The 5:30 PM PT filing's red `main` (gacha route test + coverage) is green again per the 11:30 PM PT monitor tick.

## Health (Section 2)

- `rpc_ops_snapshot()`: security invariants / secdef-anon / RLS-off / anon write holes all `[]`; `stalled_pipelines` `[]`; `when_others_timeout_blind` 0; trust 44 arms, **0 breaches** (`trust_precompute_max_age_hours` 5.3, so the arms are fresh). Pipeline alerts: Atlas/Cloudflare 403 and `panic: no nft` info rows only, each attributed, nothing lost.
- `pipeline_runs` failures 24 h: `panini-collector-walk` 8, `atlas-pack-market` 7, `atlas-pack-sales-ingest` 7, `refresh_wmc_fmv_changed` 5, `pinnacle-wmc-render-id` 5, `candy-wallet-refresh` 4, rest ≤ 2. Same families as the last three nights; no new one.
- Statement-timeout kills 10:05 PM → 1:05 AM PT: **0** (prior nights 0 / 0 / 3).
- Vercel runtime errors, 6 h: 50 groups, almost all inside one 90-second window (11:31–11:33 PM PT, see below); otherwise the ipfs gateway race (×13) and chronic singletons.
- Client-error beacon (`usage_events.feature_name='client_error'`): 1 row in 24 h.
- **FMV accuracy (R125), 7 d:** Top Shot published ALL n 28,837, median_ratio **1.000**, median abs err **21.4 %**, within 25 % **54.6 %** (naive last-3 21.4 % / 54.4 %); HIGH within 25 % 64.3 %. Worse than last night (16.7 % / 63.4 %) but the naive estimator moved identically, so this is the sale mix in the window (n +4,418, median abs err $0.10), not the estimator. All Day published ALL median_ratio **1.190**, abs err **$0.07** (naive 1.127) — the documented sub-dollar high bias, not a pipeline fault; FMV is 0.2 h fresh.
- DB 67,283 → 69,324 MB (+2,041): `wallet_moments_cache` 7,842 → 9,123 MB as it refills after the 12-12 reindex, `net._http_response` 5,352 → 5,552 MB (its usual overnight peak).

### Deltas vs `metrics-latest.json` (12-13 1:05 AM PT)

| metric | 12-13 | 12-14 | Δ |
|---|---|---|---|
| Top Shot HIGH+MED | 7,211 | 7,231 | +20 |
| Panini HIGH+MED | 28,089 | 28,504 | +415 |
| All Day HIGH+MED | 1,583 | 1,566 | −17 |
| Pinnacle HIGH+MED | 664 | 646 | −18 |
| Candy HIGH+MED | 166 | 132 | −34 |
| Golazos HIGH+MED | 3 | 6 | +3 |
| Panini editions | 68,019 | 68,883 | +864 |
| Candy editions | 21,593 | 21,595 | +2 |
| `unmapped_sales` open | 1,058 | 1,148 | +90 |
| DB MB | 67,283 | 69,324 | +2,041 |

Candy −34 and Pinnacle −18 are small for one day; not traced tonight. Candy `candy_fmv_pct_stale_30d` is 0 and its FMV is 0.2 h old, so it is not a stalled recompute. Worth one look if it falls again tomorrow.

## Post-ship watch (ships of the last 24–48 h)

- **`get_set_activity` per-edition read (`20261214042127`, 8:20 PM PT 12-13).** Falsifier: set-activity timeout groups. Vercel errors on the set routes since 8:25 PM PT: **0 `get_set_activity` groups** (was 24 groups / 24 h), including through the 11:31 PM burst that timed out five other set-page tiles. Holding; close after a full 24 h.
- **Trophy picker (`20261214051221` + code, 9:12 PM PT).** `/api/profile/top-moments`: 0 errors since. Holding (no big-holder load yet to prove it).
- **wmc prune daily slices (jobid 1024).** First run 5:54 AM PT 12-14, after this pass; the 7:40 AM PT one-off falsifier and the next pass read it.
- **Fast Break ended-run reader, offer-fill Vercel cron, Challenge copy, login `challengeFromNext`:** no errors in the window.
- Nothing regressed; no revert.

## Inbox drained

- `2026-12-14T0735Z` (11:30 PM PT tick) — **Candidate 1, the 11:31–11:33 PM PT page-read burst:** re-measured as asked. `/players/[slug]` had **0** runtime errors in the 7 days before 11 PM PT 12-13, so the player-hub timeouts do not recur on the :32 band or anywhere else; it was a one-off crawler fan-out across player and set pages coinciding with the band. Nothing to change. Disposition: closed, no action.
- `2026-12-14T0135Z` (5:30 PM PT) — red `main` from the gacha board: already fixed (route test `946b7bc`, page since taken down); CI green. Closed.
- `2026-12-13T1635Z` (`rpc-ccm-step2` / `topshot-moment-id-editions` timeouts) — owned by the 7:40 AM PT 12-14 falsifier task (`trig_01EdPaDuCCDjUV6iguQHTNvC`). No action here.

## Shipped

Nothing. Nothing open is SHIP-eligible: every remaining item is route code (Claude Code) or a watch with its own scheduled read.

## Queued for Trevor / Claude Code

1. **[P3, Claude Code, 11 nights] Move a direct-read board to the snapshot ladder when board-census names it.** Standing rule; no board named on recent smokes. ↳ **Trevor 12-14 1:51 PM PT (health-check verdict): DECLINE as a queue item.** Drop it from the queue; it re-enters only when board-census names a board.
2. **[watch, 9 nights] `get_set_activity` / entity-section timeouts (#266).** Fix `20261214042127` live since 8:20 PM PT 12-13; 0 groups in the first 4.6 h. Close on the next pass if the full 24 h is clean. ↳ **Trevor 12-14 1:51 PM PT (health-check verdict): RE-DATE to Wed 12-16; do not close yet.** The 24 h was not clean: 2 revalidation timeouts after the fix (`metallic-gold-le` 3:27 AM, `holo-icon` 5:23 AM PT), both wide sets on the wide-set path (known-issues #266, 12-14 ~9:30 AM PT note). Close on 12-16 only if Vercel shows 0 `get_set_activity` groups over the 48 h after the fix.
3. **[P3, Claude Code, 8 nights] What rejects with a plain object on `/nba-top-shot/collection`?** Beacon 1 row in 24 h.
4. **[P3, any session, 6 nights] Candy Market cold read** — only on a visitor's `[/api/market] candy fetch err`.
5. **[watch, 1 night — NEW] jobid 1024 (`weekly-wmc-prune`, daily 5:54 AM PT) first run:** `budget_s` 120, `ok` true + `stopped_early`, < ~150 s, neighbours at 5:54–5:57 AM PT not slower.

### Health-check verdicts (Trevor, 12-14 1:51 PM PT)
The 12-14 weekly health check's four asks are answered; do not re-ask them next week.
- **Autonomous change `1f9f8b2` (12-08, client-error beacon describes a non-Error rejection): CONFIRMED, keep.** 0 `[object Object]` rows since it shipped (5 on 12-07); post-change rows carry readable text (e.g. Postgres `57014`).
- **Stale queue 1 (board-census ladder rule): DECLINE as a queue item** (item 1 above).
- **Stale queue 2 (#266 `get_set_activity`): RE-DATE to Wed 12-16** (item 2 above).
- **Stale queue 3 (first Sunday prune under the Candy proof rule): DECLINE / drop** — already closed below; the daily `weekly-wmc-prune` row is the read.

### Closed since the last handoff
- Item 3 (Sunday prune): **closed** — superseded by the daily 120 s slices (jobid 1024, 10:22 PM PT 12-13); the new first-run read is item 5.
- Item 6 (`candy_offer_spread_board` quiet sweep): **closed** 12-13 (1,988 ms at 3:28 AM PT).
