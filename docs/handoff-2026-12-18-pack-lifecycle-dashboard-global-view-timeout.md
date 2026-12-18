# Handoff — Pack Lifecycle dashboard cannot load: `v_topshot_pack_lifecycle_global` runs past every timeout

> ✅ **RESOLVED 2026-12-18 7:38 AM PT** (Claude Code): the view body was rewritten in place to read `pack_rips` once (migration `20261218153845`; no cache table or cron job needed). Every column is unchanged and was checked equal against the original. The full dashboard payload completes in ~64 s. The per-dist `v_topshot_pack_lifecycle` `sealed` section (19 s) was not touched. See the ledger.

Filed 2026-12-18 ~6:30 AM PT by the weekly surface QA (Cowork scheduled task, cloud). Report only; nothing in the DB or the artifact was changed.

## What was measured

- `SELECT * FROM v_topshot_pack_lifecycle_global` through the Supabase MCP (the same `execute_sql` path the dashboard uses): **57014 statement timeout** at the default role timeout; with `SET statement_timeout='170s'` the gateway returned **Bad Gateway** and the backend was still running at **2 min 17 s** when it was cancelled (by pid, the QA's own query).
- The view reads `pack_rips` (3,820,505 live rows, 2.6 GB), `pack_purchases` (521,977, 488 MB), `topshot_pack_rip_attribution` (211,721), `topshot_pack_supply`, `pack_ev_latest`. It is a plain view (not in `supabase/migrations/`; created by MCP), so every open recomputes it.
- The same view answered within the MCP timeout on 2026-10-11 and 10-12 (daytime-monitor inbox entries list it as validated). So this is growth, not a new bug in the page.

## Who is hurt

- Artifact **Pack Lifecycle** (`rpc-pack-lifecycle`, https://claude.ai/artifact/A2gVXS8BgEkmwedjbazNvW, source `docs/cowork-skills/rpc-pack-lifecycle.html`). Its single payload query wraps the global view (line ~136: `'global',(SELECT … FROM v_topshot_pack_lifecycle_global)`), so the whole page fails. The page's helper throws, so it shows an error, not fake zeros — honest, but unusable.
- No route reads the global view (grep `app/ lib/` for `v_topshot_pack_lifecycle_global` before changing it; re-check pg_cron `command` text and edge functions too — CLAUDE.md "Name the caller").

## Suggested fix (Claude Code)

1. Materialize: `mv_topshot_pack_lifecycle_global` (one row) refreshed by a pg_cron job in a quiet slot (hourly is plenty for a dashboard), `REFRESH … CONCURRENTLY` needs a unique index — a one-row MV can use a constant key column. Keep `v_topshot_pack_lifecycle_global` as a thin `SELECT * FROM mv_…` plus a `computed_at` column so the dashboard can say how old it is.
2. Size the refresh first (blocks, not timings — database.md) and check it fits the cron role's timeout; `SET statement_timeout` on a function is inert under pg_cron.
3. Migration file first, then `apply_migration`; pin per the migration-parity guard.
4. Then the dashboard: no change needed if the view name is kept; optionally render `computed_at` in the stamp (artifact edit → republish → `cmp` → commit).

Also worth checking in the same pass: `v_topshot_pack_lifecycle` (per-dist) was already 48 s per lookup in July (ledger 2026-07-16, which added `get_pack_lifecycle_row`); the dashboard's per-dist section may be near the same edge.

## Revert

`SELECT cron.unschedule('<job name>'); DROP MATERIALIZED VIEW mv_topshot_pack_lifecycle_global;` and restore the prior view body from `pg_get_viewdef` captured in the migration header before the change.
