# Overnight pass — Wed 2026-12-09 (~1:00–1:10 AM PT)

**GREEN · 0 shipped · idle: no-work (the inbox and last night's queue were drained by attended sessions on 12-08; nothing broken was found) · oldest routed: Move a direct-read board to the snapshot ladder when board-census names it (Claude Code, standing rule) 5 nights.**

No item is routed to Trevor any more: the Helius dashboard (#267) was read on 12-08 (ledger 10:31 AM and 7:12 PM PT). What is left of it is a credit-rate check after 4 PM PT today, which a session can do.

> ⚠ Environment note, scoped to **this cloud session**: no laptop folders were connected (`get_device_info.connectedFolders` = []), so the mount lock (`docs/overnight/.lock`), the mount FREEZE check and the stranded-output sweep were **skipped**. `docs/FREEZE.md` is absent on origin. Push worked from the cloud clone (dry-run exit 0). Trevor's machine and Claude Code push normally. Nothing here is a fact about the repo.

## Mode and clock

- Real time from the DB: `now()` 09:02 UTC = **1:02 AM PT**; newest `sales.ingested_at` 4 min earlier. Shell clock agrees (no skew). Genuine overnight run.
- Pacing: production is `6ce6299` (`dpl_FM4gAw1i7zFr41XBVFk8EPgQDgyp`, READY, ~6:51 PM PT 12-08). The four later commits are docs/DB-only and were correctly CANCELED by `ignoreCommand`. Statement-timeout kills in `pipeline_runs`, 11 PM → 1:10 AM PT: **0** tonight, against 0 / 5 / 0 on the three nights before.

## Health (Section 2)

- `rpc_ops_snapshot()` (1:02 AM PT): security invariants / secdef-anon / RLS-off base tables / anon write holes all `[]`. `stalled_pipelines` `[]`. **Trust breaches 0.** `trust_precompute_max_age_hours` 5.35 (breach 13). `check_when_others_timeout_blind()` 0. `check_zero_yield_lanes()` 0 offenders of 501 inspected.
- `pipeline_alerts`: only three `info` rows: Atlas editions 403 (1 of 480), Flow `no nft` 400s (the designed outcome), Atlas pack-book 403 (2 of 694). **The `candy-editions-ingest` failure-rate alarm is gone**: the Helius cycle reset at 4 PM PT 12-08.
- `pipeline_fails_24h`: `panini-collector-walk` 8/83, `refresh_wmc_fmv_changed` 7/291 (last 5:13 PM PT), `atlas-pack-sales-ingest` 4/1,440, `pack-nft-identity` 4/287, the rest 1 each. Every lane has an ok run after its last failure.
  - `candy-editions-ingest` 5:10 PM PT 12-08 `ok=false`: `metadata fetch failed for 79 of 266 unhydrated cards (skipped, not written)`. This was the first run after the reset. The 8:10 PM run was ok (61,126 rows).
  - `ts-sold-floor-clear` 5:00 PM PT 12-08 killed at 120 s. That was before job 330 moved (5:59 PM). Since then the full ticks are 25.8 s (6 PM), 37.8 s (8 PM), 20.7 s (11 PM) and 15.5 s (midnight).
- **Vercel runtime errors (12 h): 12 groups, all low count.** Six are Next `revalidating cache with key … statement timeout` lines from one burst at 12:14 AM PT (`/[collection]/series|set|player/*.rsc`, 1 user each): failed **background** refreshes of the #266 last-good cache, so readers got the cached copy. Real "degrading to empty": `get_set_activity` ×1 (5:20 PM), `get_candy_edition_top_owners` ×1 (6:02 PM), `get_edition_related` ×1 (11:05 PM). The rest are chronic singles: the `ipfs-media` "another gateway answered first" abort (×9, known since 09-05), the All Day pack lifecycle 5 s bound (×2), the Bucks franchise panel (×1) and the Panini Luka Sučić market-cap tile (×1).
- **Client-error beacon (24 h): 0 visitor rows.** The only 2 rows are last night's headless smoke (`{"code":"57014","details":null}`, 1:37 AM PT 12-08). `[object Object]` after the beacon fix: **0**.
- **FMV accuracy (R125), 7 d:** Top Shot published ALL n 22,646, median abs err **15.0 %**, within ±25 % **65.8 %**, median_ratio **1.000** (naive last-3: 16.7 % / 63.9 %). HIGH within ±25 % 74.9 %. All Day published ALL median_ratio **1.250**, median abs err **$0.06** (n 2,991). That is the documented sub-dollar high bias (sessions 12-0x: ~2,400 commons sold at $0.03–0.09 to one flipper since 11-22). It is not an estimator fault. Not re-traced tonight.
- **Deltas vs 12-08 metrics:** HIGH+MED Top Shot 7,228 → **7,327** (+99), Panini 25,945 → **26,026** (+81), All Day 1,711 → 1,696 (−15), Pinnacle 681 → 688, Candy 148 → 148, Golazos 2 → 5. Editions Panini 62,576 → 62,787, Candy 21,552 → 21,594, Top Shot 15,655 → 15,659. DB 66,147 → 67,004 MB (+857). `unmapped_sales` open 1,060 → 1,061. Sentinel TS-UUID 48 h 0.

## Post-ship watch (12-08 changes)

| change | read now | verdict |
|---|---|---|
| beacon names non-Error rejections (`1f9f8b2`, overnight 12-08) | 0 `[object Object]` rows since the deploy; 0 visitor client errors in 24 h | healthy; close |
| job 330 `rpc-thp-leg-panini` → `42 3,15` UTC | 7:42 PM PT tick 87.5 s ok (was 178.7 s at 4:58 PM). Job 825 full ticks since: 25.8 / 37.8 / 20.7 / 15.5 s, 0 kills | healthy; 7:42 AM PT tick still due |
| job 984 Panini analytics in-memory sorts | 21.8–28.9 s per tick after midnight, succeeded | healthy |
| job 73 pack EV refresh, seq scan | 6.0–8.5 s per tick, succeeded | healthy |
| job 886 saved-wallet fill hourly / 45 s | 46–51 s per tick (budget + one pair, as designed), 0 fails | healthy; close condition 8:41 PM PT 12-11 |
| job 990 parallel-on-base at `27 2,8,14,20` | 6:27 PM 19.0 s, 12:27 AM 37.4 s, ok | healthy; watch ends 12-10 |
| concierge `explain_fmv` held_to_sale (`a67123f`, `6ce6299`) | deployed READY; no runtime errors on the concierge route in 12 h | no auto-revert signal |

No auto-revert needed.

## Inbox drained

The three filings dated after the last pass were already acted on by attended sessions on 12-08:
- `2026-12-08T1730Z` (Atlas supply refutation floor): corrected by its author (ledger 10:00 AM PT).
- `2026-12-08T1910Z` (saved-wallet fill nearing the 120 s cap): fixed by job 886 hourly / 45 s (ledger 7:29 PM PT). Its close condition is pending to 12-11.
- `2026-12-09T0106Z` (`ts-sold-floor-clear` full tick killed at 120 s): fixed by moving job 330 (ledger 5:59 PM PT). Read tonight: 4 of 4 full ticks after the move are ok, 15–38 s.

No filing was archived or edited (the inbox is append-only).

## Shipped

Nothing. No candidate was both broken and clearly safe to change.

## Queued for Trevor / Claude Code

1. **[P3, Claude Code, 5 nights] Move a direct-read board to the snapshot ladder when board-census names it.** Standing rule; none named. ↳ **12-09 ~10:00 AM PT read:** census 46 asked, 46 ok, 0 degraded. Still none named.
2. **[watch, 5 nights] From Fri 12-11: the UFC price-withdrawal rule after a full weekly re-price.** Criteria in focus steer 12-04 ~11:00 AM PT. Not due.
3. **[watch, any session, 1 night] Helius credit rate after the reset (#267 follow-up; no longer Trevor's).** Census + editions + wallet refresh made **1,054 DAS calls ≈ 10.5K credits** between 4 PM PT 12-08 and 1 AM PT 12-09 (census 919 in six runs, editions 120, wallet 15). Over 9 h that is a ~28K/day rate, close to the ~32K/day line from the 7:12 PM PT entry. But the first lap after a refusal retries every collection, so it should fall. **After 4 PM PT 12-09**, sum `extra->'das_source'->>'das_calls'` × 10 for the full day. Over ~32K means the cycle runs out before Jan 9. Do not add retries or raise budgets.
4. **[watch, 3 nights] `get_set_activity` / entity-section timeouts** (#266): 1 real "degrading to empty" in 12 h (5:20 PM PT). Separately, one 12:14 AM PT burst produced 6 failed background revalidations across series/set/player pages for one visitor, which is a crawler pattern served from cache. Count both again next pass. Act only if "degrading to empty" climbs back above ~5/day. ↳ **12-09 ~10:00 AM PT read (24 h):** 6 "degrading to empty", all `statement timeout`, across FIVE functions (Candy top owners ×2 incl. 9:41 AM PT today, set activity ×1, team activity ×1, edition related ×1, player top sales ×1). Spread, not one function trending; not acted on. Measured `get_candy_edition_top_owners` on `c:2022-leadoff-icons:sealed-item` (60,622 cards, ALL in one excluded treasury wallet, so 0 rows is correct): cold 16.6 s, 37k buffers (22k read). The wallet-only count from `idx_wmc_candy_ek_wallet` is 12k buffers vs 35k for the current read. A lead for a rewrite (serial only for the top wallets), not shipped: wmc is 69 % all-visible, and ties at the cut can force many probes. ↳ **12-09 ~4:30 PM PT (Claude Code cloud):** the Candy top-owners lead SHIPPED 10:41 AM PT (`20261209191414`, index-only counts; 592 calls 11:33 AM → 2:34 PM PT at ~220 blocks/call, max 7.9 s, 0 "degrading to empty" since). Since 11:30 AM PT: 2 set-activity revalidation timeouts (All Day `genesis` 12:09 PM, Top Shot `fresh-gems` 1:38 PM PT); `genesis` re-measured 672 ms / 12.7k buffers warm, so both are IO moments, not slow plans. Still under the ~5/day line; a 72 h re-read is PART 2 of the 12-12 1:17 PM PT scheduled task.
5. **[watch, 3 nights] `rpc-topshot-unsold-tier-comps` 5:41 PM PT tick:** ok 12-08. Act only on 3+ failures in 7 evenings.
6. **[watch, Cowork, 3 nights] First Sunday prune under the Candy proof rule: Sun 12-13 2:20 AM PT.** Not due.
7. **[watch, Cowork, 3 nights] `candy-tier-median-fmv` (job 977).** Last 3 ticks ok, under 1 s. A filing is worth it only after two failures in a row.
8. **[P3, Claude Code, 2 nights] What rejects with a plain object on `/nba-top-shot/collection`?** No visitor row in 24 h. Still waiting on a real row now that the beacon names the object. ↳ **12-09 ~10:00 AM PT read:** still no new `/collection` row. The named beacon caught the same shape on `/nba-top-shot/packs` (12-08 1:37 AM PT, 2 headless/automated rows): `{"code":"57014","details":null}`, a PostgREST statement-timeout object with no `message`, rejected unhandled. No client module queries Supabase directly and grep found no client `throw <json>`, so the source is likely a server read surfacing through RSC or a route body. Next: find which packs-page read yields `{code, details}`. ↳ **12-09 ~4:30 PM PT (Claude Code cloud):** still no `/collection` beacon row (newest `client_error` row is 12-08 1:37 AM PT). The `{code:57014,details:null}` packs rows were traced this morning to our own headless smoke runs (`automated: true`), so they are not visitors; the 12-08 Web Locks `Lock broken … steal` row stays "no action". Keep waiting for a real `/collection` row.
9. **[watch, 2 nights] `topshot-parallel-on-base-watch` (job 990) through 12-10:** 2 of 2 evening/night ticks ok (19.0 s, 37.4 s). ↳ **12-09 ~10:00 AM PT:** 6 of 6 ok (avg 23.3 s).
10. **[P3, fmv-recalc owner, 3 nights] Candy published price held below the edition's own recent sales** (inbox `2026-12-06T1845Z`). Pricing route logic, so not for an unattended pass. ↳ **Stale:** fixed 12-06 (Candy band = serials 1..15; see the inbox file). Only the 12-13 backtest falsifier remains.
11. **[watch, 1 night] Job 330's 7:42 AM PT 12-09 tick, and job 886's close condition (72 clean runs to 8:41 PM PT 12-11).** ↳ **12-09 ~10:00 AM PT:** job 330's 7:42 AM PT tick succeeded (0 failures in 7 d). Job 886: 15/15 clean since the 12-08 7:29 PM PT fix (to 9:41 AM PT); both earlier failures predate it. Job 943: 2 failures in 7 evenings (12-03, 12-05 statement timeouts), under the 3+ bar.

**Closed since the 12-08 handoff (not carried):** Helius dashboard read (#267, ledger 12-08 10:31 AM / 7:12 PM PT; only item 3's rate check remains). Job 834 close condition (288/288, ledger 6:31 PM PT). Night-time IO-spell `cron_heavy` measurement (job 984 temp spill removed 4:38 PM PT; job 73 631k → 40k buffers 7:15 AM PT). Beacon post-ship watch (0 `[object Object]`).

## Failed / blocked / reverted

None.
