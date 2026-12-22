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
