# Daytime monitor 12-22 2:33 PM PT — new HIGH Dependabot alert #43 (es-toolkit, GHSA-mc5p-3gj7-h877); Dependabot cannot fix it on its own

Run: 2:33 PM PT 12-22 (cloud). No IO spell (0 active / 0 in IO wait at 2:34 PM PT). Everything else this tick was already filed at 8:33 AM PT today.

## Candidate (new)

### es-toolkit high advisory: transitive, needs an `overrides` pin
- **Source:** Dependabot alert #43, opened 2:08 PM PT 12-22, severity **high**, GHSA-mc5p-3gj7-h877 ("es-toolkit `compat` `template` compiles attacker-controlled options into executable source"). The Dependabot security-update job at 2:08 PM PT (run 51182595609) failed with `security_update_not_possible`: lowest fixed version **1.53.1**; the vulnerable copies come in through `@onflow/fcl`, `@onflow/react-sdk` and `recharts`. That failed job is the red "Dependabot" check on `4f115648`; it is not a CI job and CI on that sha is green.
- **Exposure read:** no file under app/, lib/, components/ or workers/ imports es-toolkit, so our own code does not call `compat.template`. Whether a dependency calls it with user input has not been checked.
- **Risk:** low. It is a lockfile-only change, but it needs a build check because a major consumer (recharts, fcl) gets a newer minor.
- **Suggested action (night pass):** add `"es-toolkit": "^1.53.1"` to `package.json` `overrides` (beside the existing `@onflow/sdk` → `uuid` pin), `npm install`, check that `npm ls es-toolkit` shows only ≥1.53.1, then run `npm run preflight` and a chart page plus wallet connect in a preview before pushing. Alert #43 should close itself on the next Dependabot scan.

## Re-observed, already filed (no action)
- `topshot-parallel-on-base-watch` ok=false again at 12:27 PM PT (3rd run in a row) on the same never-queued offer fill `53471933` (base 282:9702), filed at 8:33 AM PT. The ops snapshot now shows it as **high** `running_but_not_succeeding`. The `pending` figure in that run (12,755) is from before the 12:30 PM PT drain, which the 1:02 PM PT close-out reports went to 0. The unqueued sale is a separate question that the close-out does not answer.
- pg_cron `rpc-topshot-unsold-parallel-comps` 6:53 AM PT timeout (single; next run 6:53 PM PT) and `topshot-map-atlas-reconcile` 6:48 AM PT timeout were both filed at 8:33 AM PT.
- `candy_house_wallet_candidates` BREACH 2: reviews were shipped at 1:09 PM PT (migration `20261222210854`). They retire when job 1014 next runs, so the breach is expected to clear then.
- `apply-fmv-haircut` last ran at 2:35 PM PT 12-21 during that day's IO spell (5/9 legs). Today's run is due at about 2:35 PM PT; check it next tick.
- `ballerz-evm-read` flowscan 403: filed 12-21.

## Item "unqueued offer fill `53471933`": investigated 2026-12-22 ~4:05 PM PT (Claude Code cloud). Cause NOT found; four writers ruled out; nothing changed.

The sale: `sales.id 848562d8…`, `source=offer_fill`, $1, sold 4:50:54 PM PT 12-19, `ingested_at` 4:52 PM PT 12-19, now on base `282:9702`. `moments` holds the NFT on `282:9702::16` (serial 7; `::16` circulation 99, base 4000). Both editions exist since 12-04. No `topshot_moment_subeditions` row.

Ruled out:
1. **The follow-up job (884, `topshot_parallel_sales_followup(2,3)`, every 2 h at :41).** It queues any unmapped NFT sold *or* ingested in the last 2 days on a base with parallels. It ran ok ~20 times while this sale was in that window (12-19 6:41 PM → 12-21 4:41 PM PT; 2 of those runs timed out). So for every one of those runs, the sale was not on `282:9702`, or it had `nft_id` NULL, or it did not yet exist under that `ingested_at`.
2. **A deleter.** No public function `DELETE`s from `topshot_moment_subeditions`, and no app or edge code deletes from it.
3. **`remap_topshot_parallel_to_base_misattributed`** (called by `/api/cron/refresh-conflated-editions`). Its arms need a `subedition_id = 0` row (there is none) or serial > parallel circulation (7 ≤ 99).
4. **`_apply_topshot_reconcile_run`.** No `topshot_atlas_reconcile_log` row for this NFT. `topshot_misattrib_onchain_map` has none either (so job 926 did not move it). `topshot_misattrib_atlas_attempts` shows one attempt at 3:52 PM PT today, which is after the fact.

Most likely, still unproven: the sale was first filed on `::16` (the offer-fill writer's path 1 reads `moments.edition_id`), and a writer not listed above moved it to the base after 4:50 PM PT 12-21, when the follow-up's window had closed. `sales` has no `updated_at` and none of the remap functions log a move, so the history cannot be read back. **Suggested next step:** have the parallel→base remaps (and any other writer that sets a sale onto a base with parallels) enqueue the NFT in the same statement, the way the follow-up does. That is "enqueue at the move", which closes the gap whoever the writer is. Leave the one row unqueued until then: it is the only live reproduction.

## ✅ es-toolkit item actioned 2026-12-22 ~4:15 PM PT (Claude Code cloud)

- Shipped as suggested: `"es-toolkit": "1.53.1"` in `overrides` (commit 282a00e41; ledger entry). `npm ls` shows only 1.53.1. `tsc` 0, `next build` 0 locally with CI's placeholder env, and CI on 282a00e41 was 28 success / 3 skipped.
- ⚠ For the next session doing this: this sandbox's npm drops 10 `libc` fields from the lockfile on any `npm install`. They were restored from the previous lockfile, so the diff is the dependency only. Check `git diff package-lock.json | grep libc` before committing.
- The same push turned up Dependabot #45 (medium, `postcss-selector-parser` 6.1.5 under `@onflow/fcl-wc`'s own tailwind 3). Fixed the same way with a scoped override (commit 1ad6afb57).
