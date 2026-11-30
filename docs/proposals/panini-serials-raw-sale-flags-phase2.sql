-- PHASE 2 — thp-leg-panini reads an index instead of the 8.7 GB panini_card_serials heap
-- Staged 2026-11-30 ~6:12 AM PT (Claude Code, laptop). Phase 1 = migration 20261130140819
-- (columns raw_has_sale_price / raw_has_sale_time + trigger trg_panini_serial_raw_sale_flags, live since
-- 2026-11-30 14:08:19 UTC = 6:08 AM PT). Inbox 2026-11-29T0130Z. Run ATTENDED, steps in order, NOT as one migration.
--
-- WHY THIS ORDER
--   Every row written after 14:08:19Z is flagged by the trigger. The only unflagged in-window rows are therefore
--   captured_at in (now()-30d, '2026-11-30 14:08:19+00') AND never updated since — enumerable through
--   idx_panini_serials_captured_at_edition, no heap scan. Fill them FIRST, while the flags are unindexed, so those
--   updates stay HOT-eligible; THEN build the covering index; THEN switch the view.
--   Window turnover measured 11-30: ~0.7–1.0M recaptures/day of ~6.6M rows; pre-11-14 tail ~90k rows.
--   Earliest sensible date: ~Tue 12-08 (a week of recapture shrinks the residue to the tail).
--
-- ── STEP 0. Size the residue (cheap: index range + heap fetch of just those rows) ─────────────────────────────
select count(*) filter (where raw_has_sale_price is null) residue, count(*) candidates
from public.panini_card_serials
where captured_at > now() - interval '30 days' and captured_at < '2026-11-30 14:08:19+00';
--
-- ── STEP 1. Fill the residue in bounded batches (re-run until it returns 0). The trigger computes the flags;
--    the SET is a no-op on a real column. ~20k rows/batch; read the batch's duration before raising it.
with b as (
  select id from public.panini_card_serials
  where captured_at > now() - interval '30 days' and captured_at < '2026-11-30 14:08:19+00'
    and raw_has_sale_price is null
  limit 20000
)
update public.panini_card_serials s set raw_has_sale_price = null   -- trigger overwrites with the real value
from b where s.id = b.id;
--    Then re-run STEP 0: residue must be 0. (A row with captured_at >= the apply time is flagged by construction.)
--
-- ── STEP 2. Covering index, CONCURRENTLY. It reads the 8.7 GB heap twice, so it will NOT finish inside the
--    2-min statement_timeout execute_sql runs under: use the pg_cron one-statement recipe in
--    docs/reference/database.md ("CREATE INDEX CONCURRENTLY IS REACHABLE FROM HERE" — raise
--    `ALTER ROLE postgres IN DATABASE postgres SET statement_timeout='900s'` FIRST, read pg_db_role_setting before
--    and after, ⛔ never RESET ALL, only RESET statement_timeout). The ONE statement for the job:
CREATE INDEX CONCURRENTLY idx_panini_serials_captured_sale_supply
  ON public.panini_card_serials (captured_at)
  INCLUDE (raw_has_sale_price, raw_has_sale_time, last_sale_usd, last_sale_preserved_at);
--    Verify: indisvalid AND indisready; size (expect ~350–450 MB).
--
-- ── STEP 3. Migration (apply_migration; file first). View reads the flags, keeps every column in order, appends
--    flags_unknown. ⚠ CREATE OR REPLACE VIEW RESETS reloptions: re-assert security_invoker=on (live 11-30).
CREATE OR REPLACE VIEW public.v_panini_serial_sale_field_supply AS
 SELECT captured_at::date AS capture_day,
    count(*) AS serials_captured,
    count(*) FILTER (WHERE raw_has_sale_price) AS raw_supplied_sale_price,
    count(*) FILTER (WHERE raw_has_sale_time) AS raw_supplied_sale_time,
    count(*) FILTER (WHERE last_sale_usd IS NOT NULL) AS column_last_sale_usd,
    round(100.0 * count(*) FILTER (WHERE raw_has_sale_price)::numeric / NULLIF(count(*), 0)::numeric, 2) AS pct_upstream_supplied,
    count(*) FILTER (WHERE raw_has_sale_price) - count(*) FILTER (WHERE last_sale_usd IS NOT NULL AND last_sale_preserved_at IS NULL) AS mapping_shortfall,
    count(*) FILTER (WHERE last_sale_preserved_at IS NOT NULL) AS preserved_fossils,
    count(*) FILTER (WHERE raw_has_sale_price IS NULL OR raw_has_sale_time IS NULL) AS flags_unknown
   FROM panini_card_serials s
  WHERE captured_at > (now() - '30 days'::interval)
  GROUP BY (captured_at::date);
ALTER VIEW public.v_panini_serial_sale_field_supply SET (security_invoker = on);
--    + rpc_thp_leg_panini(): md5-asserted splice (live md5 f7338af95dca55e8877ebca75b5f6c19 on 11-30) so that
--    `sum(flags_unknown) > 0` writes 999 to BOTH metrics (unknown, never a fabricated count) — a writer that
--    bypassed the trigger (session_replication_role=replica, a COPY with triggers off) must surface, not undercount.
--
-- ── STEP 4. Verify on PRODUCTION cost, not the probe's output (CLAUDE.md: a correctness probe is silent about cost):
--    EXPLAIN (ANALYZE, BUFFERS) select * from v_panini_serial_sale_field_supply;  → Index Only Scan on
--    idx_panini_serials_captured_sale_supply, Heap Fetches small; then job 330's next pipeline_runs duration
--    (baseline avg ~103 s, peak 188 s) and both metric values unchanged vs the last pre-switch precompute row.
--
-- REVERT (step 3): the view as live on 11-30 (pg_get_viewdef), then security_invoker=on; restore the leg body by md5.
--   Dropping flags_unknown needs DROP VIEW + CREATE (CREATE OR REPLACE cannot remove a column — 42P16).
--   SELECT captured_at::date AS capture_day, count(*) AS serials_captured,
--     count(*) FILTER (WHERE NULLIF(NULLIF(raw ->> 'brought_at_price', ''), '0') IS NOT NULL) AS raw_supplied_sale_price,
--     count(*) FILTER (WHERE NULLIF(raw ->> 'brought_at_time', '') IS NOT NULL) AS raw_supplied_sale_time,
--     count(*) FILTER (WHERE last_sale_usd IS NOT NULL) AS column_last_sale_usd,
--     round(100.0 * count(*) FILTER (WHERE NULLIF(NULLIF(raw ->> 'brought_at_price', ''), '0') IS NOT NULL)::numeric
--           / NULLIF(count(*), 0)::numeric, 2) AS pct_upstream_supplied,
--     count(*) FILTER (WHERE NULLIF(NULLIF(raw ->> 'brought_at_price', ''), '0') IS NOT NULL)
--       - count(*) FILTER (WHERE last_sale_usd IS NOT NULL AND last_sale_preserved_at IS NULL) AS mapping_shortfall,
--     count(*) FILTER (WHERE last_sale_preserved_at IS NOT NULL) AS preserved_fossils
--   FROM panini_card_serials s WHERE captured_at > (now() - '30 days'::interval) GROUP BY (captured_at::date);
--   (step 2): DROP INDEX CONCURRENTLY idx_panini_serials_captured_sale_supply (one statement).
