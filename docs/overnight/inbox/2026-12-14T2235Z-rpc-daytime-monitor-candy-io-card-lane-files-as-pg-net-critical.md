# Daytime monitor 12-14 2:30 PM PT

Read-only pass. Sweep at 2:33 PM PT: `rpc_ops_snapshot()` security all `[]`, `stalled_pipelines` `[]`, trust health 0 breaches, sentinel 0. CI on `a6c63e088` green. Production is READY on `f6236bc3e`; the four later commits were all docs or migrations, so Vercel cancelled them as designed (no code change since). Every table, view and function the 13 live dashboards reference exists; today's gacha drop (`20261214215607`) is referenced by none of them. Positive control: 3 of 4 active sessions in IO wait, so the Vercel timeouts below are symptoms, not causes.

## Candidate 1 — Candy card-page lane (candy.io) lands in the generic pg_net 4xx arms at CRITICAL/HIGH

- **Source:** `get_pipeline_alerts()` / `rpc_ops_snapshot().pipeline_alerts`, row `pg_net_http_403`, severity **critical**: "1 pg_net-dispatched call(s) returned HTTP 403 in the last 02:00:00 … ENDPOINT per public.pg_net_request_log (#241): GET candy.io/collectibles/:token". The body is a Cloudflare "Just a moment..." challenge.
- **What the lane is:** `run_big_spender_candy_usernames()` (every 10 min, ledger 2026-11-27). In the last 24 h it logged 144 runs, 0 `ok=false`, newest at 2:32 PM PT. So one challenged card read costs nothing; the next run re-reads.
- **Second time:** inbox `2026-12-12T1640Z` recorded the same endpoint as `pg_net_http_429` **HIGH** (2 calls in 2 h). This lane is the one pg_net dispatcher still landing in the unattributed arms. Every Atlas lane has its own attributed `info` row that escalates only on lost freshness.
- **Risk read:** low, and the cost is alarm credibility. A CRITICAL that is a single routine challenge teaches readers to skip the CRITICAL row. The arm's own text already names the endpoint, so the attribution data exists.
- **Suggested action:** give the candy.io card lane an attributed row, the same way the Atlas lanes have one. Join `net._http_response.id` to the request ids the lane records (or to `pg_net_request_log` where `host='candy.io'`). Report it as `info`, and escalate it only when `big_spender_candy_usernames` has no `ok` run in N hours or every response in the window failed. Then exclude those ids from `pg_net_http_403` / `pg_net_http_429`. Prove it with a planted 403 row before and after. Pin the new arm in the alert test.

## Not new (already filed today; not re-filed)

- `maint-vacuum-panini-card-serials` failed at 11:04 AM PT (1 of 2 runs): `2026-12-14T1935Z`.
- `rpc-candy-wmc-ghost-purge` 1:10 AM PT 120 s kill: `2026-12-14T1640Z` (watch at 3 of 10).
- Vercel runtime errors in the last 3 h are all read timeouts in existing groups (`/api/profile/hero-moment` 57014 ×3 for 1 user, franchise-hub panels at 1:59 PM PT, pack-detail 5 s bounds, trophy-challenges probe). They match the IO-wait reading above. SYMPTOM: re-measure in a quiet window before acting.

## ✅ RESOLVED 12-14 10:05 PM PT (Claude Code cloud, autonomous pass) — `20261215054648`

- Done as suggested: the arm joins `big_spender_candy_owner_checks.request_id` (the lane already kept its ids) as `candy-owner-cards`, info by default, high when no 200 in 6 h and 3+ failures since. Guard widened to candy.io; planted 403 → `candy-owner-cards-upstream-403`, no generic row.
- ⚠ **The re-measure changed the risk read:** this was not one challenge. Every candy.io read since 4 AM PT 12-14 answered 403 (12 of 12; last 200 11:42 AM PT 12-13), so the attributed row reads **high** today, by its own rule. The lane's run row now carries `harvested_ok` and `last_200_at`, so `ok=true` no longer hides it. 26 Solana big spenders stay unnamed while candy.io blocks this egress; nothing is written wrong.
