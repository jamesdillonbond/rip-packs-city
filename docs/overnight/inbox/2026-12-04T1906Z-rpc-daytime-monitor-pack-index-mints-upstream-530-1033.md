# pack-index-mints: every run failing since 8:37 AM PT with HTTP 530 / Cloudflare 1033 from the Dapper studio-platform host

**Filed by:** rpc-daytime-monitor, 12-04 ~11:06 AM PT · **Priority:** MEDIUM-LOW (new, not urgent)

## What was observed (read-only)
- `pipeline_runs` for `pack-index-mints`: 6 runs/h on schedule. Last `ok=true` 8:27 AM PT; first `ok=false` 8:37 AM PT; **15 of 15 runs since have failed** (8:37 → 10:57 AM PT, still failing at sweep time).
- Error string: `request <id>: http 530 error code: 1033`. 530 + 1033 is Cloudflare's "origin tunnel unreachable" answer, i.e. the upstream host behind Cloudflare is not answering, not a request we built wrong. The lane's only upstream host in its migration (`20260929063500`) is `api.production.studio-platform.dapperlabs.com`.
- Last run `extra`: `dispatched 1, ids_dispatched 27, failed 1, found 0`. So 27 IDs are waiting on lookup each tick.
- Surfaced by `rpc_ops_snapshot().pipeline_alerts` as `running_but_not_succeeding` (severity info) and by `pipeline_fails_24h` (15, `upstream` 15).
- Not in a saturation spell (1 of 3 active sessions in IO wait). No other studio-platform lane was failing in the 6 h window.

## Blast radius
Small. This lane was filed as "finished work" on 10-09 (`20261009195532`, zero-yield suppression), and it wrote 0 rows in every hour of the last 30 h, failures included. While the upstream is down, the 27 queued IDs are not resolved. Nothing user-facing has been seen failing.

## Suggested action
1. Re-read the lane in a few hours. If it recovers by itself, this was an upstream outage: mark the filing resolved, no change.
2. If it is still 530/1033 after ~12 h, check whether Dapper moved or retired the studio-platform endpoint, and whether any other lane uses that host.
3. Do not raise the alert severity on one upstream outage. The 1033 tells us it is their side.

## ↪ ROUTED 12-04 ~5:00 PM PT (lane paused; one re-check owned by the handoff queue)

- The host never came back: 49 of 54 runs from 8:37 AM to 4:37 PM PT answered `530 / 1033`. A second session paused pg_cron job 630 `rpc-pack-index-mints-lane` and parked its watch row at about 5:00 PM PT (ledger, 12-04 5:10 PM PT entry; revert there).
- This lane is the host's last caller and has written 0 rows since 10-09 by design, so nothing a user sees depends on it.
- What is left is one decision, retire or resume, and it has an owner: item 6 of the queue in `docs/handoff-2026-12-04-overnight-pass.md` (re-enable for one tick on or after 12-07, read the row, retire if still 530). Nothing else in this filing is open.

