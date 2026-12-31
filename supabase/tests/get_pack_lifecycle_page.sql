-- DB invariant: the pack page's "Observed pack lifecycle" answer for a Top Shot pack (2026-12-31).
--   public.get_pack_lifecycle_row(text)                              computed from the opens and purchases (unchanged)
--   public.refresh_topshot_pack_lifecycle_stored(integer, integer)   stores it for packs with 2,000 observed opens or more
--   public.get_pack_lifecycle_page(text)                             the stored answer when it may stand in, otherwise the live one
-- Claims:
--   1. THE CORE ONE. What the page gets from a stored answer equals the live answer, column by column, nulls included.
--   2. The page always gets exactly one row, and a stored answer is not used once it is 12 hours old.
--   3. The refresh takes what is due and only that, oldest first; a small pack or another collection is never stored; a
--      spent budget starts no pack; a killed run changes nothing and says ok = false.
--
-- The functions below are VERBATIM from their newest migrations (__tests__/db-invariants-drift-guard.test.ts fails CI on drift).

BEGIN;

create table public.pack_rips (id uuid primary key default gen_random_uuid(), collection_id uuid, dist_id text, pack_nft_id text, moments_pulled int, pull_value_usd numeric);
create table public.topshot_pack_rip_attribution (rip_id uuid primary key, dist_id text, method text);
create table public.pack_purchases (id uuid primary key default gen_random_uuid(), collection_id uuid, pack_dist_id text, pack_nft_id text);
create table public.pack_observed_values (collection_id uuid, dist_id text, n_opened int, primary key (collection_id, dist_id));
CREATE TABLE public.topshot_pack_lifecycle_stored (
  dist_id                     text PRIMARY KEY,
  packs_opened                bigint,
  packs_opened_confirmed      bigint,
  packs_opened_inferred       bigint,
  packs_sealed_observed       bigint,
  moments_pulled              numeric,
  realized_pull_value_usd     numeric,
  avg_realized_value_per_pack numeric,
  observed_depletion_pct      numeric,
  computed_at                 timestamptz NOT NULL
);

CREATE OR REPLACE FUNCTION public.get_pack_lifecycle_row(p_dist_id text)
 RETURNS TABLE(packs_opened bigint, packs_opened_confirmed bigint, packs_opened_inferred bigint, packs_sealed_observed bigint, moments_pulled numeric, realized_pull_value_usd numeric, avg_realized_value_per_pack numeric, observed_depletion_pct numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH att AS (
    SELECT 'rip_dist'::text AS method, r.moments_pulled, r.pull_value_usd
    FROM pack_rips r
    WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND r.dist_id = p_dist_id
    UNION ALL
    SELECT a.method, r2.moments_pulled, r2.pull_value_usd
    FROM topshot_pack_rip_attribution a
    JOIN pack_rips r2 ON r2.id = a.rip_id
    WHERE a.dist_id = p_dist_id
      AND r2.dist_id IS NULL
      AND r2.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
  ),
  o AS (
    SELECT count(*) AS packs_opened,
           count(*) FILTER (WHERE method = 'rip_dist') AS packs_opened_confirmed,
           count(*) FILTER (WHERE method <> 'rip_dist') AS packs_opened_inferred,
           COALESCE(sum(moments_pulled), 0) AS moments_pulled,
           -- NO COALESCE: NULL means "none of these rips has a priced pull",
           -- which is not the same claim as "the pulls were worth $0".
           sum(pull_value_usd) AS realized_pull_value_usd,
           -- Denominator = packs we could actually price, not every opened pack.
           count(pull_value_usd) AS priced_packs
    FROM att
  ),
  -- 2026-10-02: two steps, one predicate. Step 1 drops every pack with a rip
  -- attributed to THIS dist (one hash anti-join over the dist's rips); step 2
  -- applies the original "no rip of this pack in the collection, any dist"
  -- test to the survivors only. Identical result; 3.8x fewer buffers on the
  -- biggest dists (97k -> 24k on dist 8552). MATERIALIZED pins the order.
  cand AS MATERIALIZED (
    SELECT DISTINCT p.pack_nft_id
    FROM pack_purchases p
    WHERE p.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
      AND p.pack_dist_id = p_dist_id
      AND NOT EXISTS (SELECT 1 FROM pack_rips r
                       WHERE r.collection_id = p.collection_id AND r.dist_id = p_dist_id AND r.pack_nft_id = p.pack_nft_id)
  ),
  s AS (
    SELECT count(*) AS packs_sealed_observed
    FROM cand c
    WHERE NOT EXISTS (SELECT 1 FROM pack_rips r
                       WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND r.pack_nft_id = c.pack_nft_id)
  )
  SELECT o.packs_opened, o.packs_opened_confirmed, o.packs_opened_inferred,
         s.packs_sealed_observed,
         o.moments_pulled::numeric,
         round(o.realized_pull_value_usd, 2),
         round(o.realized_pull_value_usd / NULLIF(o.priced_packs, 0)::numeric, 2),
         CASE WHEN (o.packs_opened + s.packs_sealed_observed) > 0
              THEN round(100.0 * o.packs_opened::numeric / (o.packs_opened + s.packs_sealed_observed)::numeric)
         END
  FROM o, s;
$function$;

CREATE OR REPLACE FUNCTION public.refresh_topshot_pack_lifecycle_stored(p_max integer DEFAULT 15, p_budget_seconds integer DEFAULT 45)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_dist    text;
  v_written integer := 0;
  v_due     integer;
BEGIN
  -- Due: a pack with 2,000 observed opens or more, never stored or stored over 5 h 40 min ago (so that with runs 24 and
  -- 36 minutes apart its turn comes within about six hours).
  SELECT count(*)::int INTO v_due
    FROM pack_observed_values o LEFT JOIN topshot_pack_lifecycle_stored s ON s.dist_id = o.dist_id
   WHERE o.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND o.n_opened >= 2000
     AND (s.dist_id IS NULL OR s.computed_at < now() - interval '340 minutes');

  FOR v_dist IN
    SELECT o.dist_id
      FROM pack_observed_values o LEFT JOIN topshot_pack_lifecycle_stored s ON s.dist_id = o.dist_id
     WHERE o.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND o.n_opened >= 2000
       AND (s.dist_id IS NULL OR s.computed_at < now() - interval '340 minutes')
     ORDER BY s.computed_at NULLS FIRST, o.dist_id
     LIMIT greatest(1, least(coalesce(p_max, 15), 200))
  LOOP
    -- A kill undoes the whole run, so no new pack is started once the budget is spent.
    EXIT WHEN clock_timestamp() - v_started >= make_interval(secs => coalesce(p_budget_seconds, 45));
    INSERT INTO topshot_pack_lifecycle_stored AS t
      (dist_id, packs_opened, packs_opened_confirmed, packs_opened_inferred, packs_sealed_observed, moments_pulled,
       realized_pull_value_usd, avg_realized_value_per_pack, observed_depletion_pct, computed_at)
    SELECT v_dist, l.packs_opened, l.packs_opened_confirmed, l.packs_opened_inferred, l.packs_sealed_observed, l.moments_pulled,
           l.realized_pull_value_usd, l.avg_realized_value_per_pack, l.observed_depletion_pct, clock_timestamp()
      FROM get_pack_lifecycle_row(v_dist) l
    ON CONFLICT (dist_id) DO UPDATE SET
      packs_opened = excluded.packs_opened, packs_opened_confirmed = excluded.packs_opened_confirmed,
      packs_opened_inferred = excluded.packs_opened_inferred, packs_sealed_observed = excluded.packs_sealed_observed,
      moments_pulled = excluded.moments_pulled, realized_pull_value_usd = excluded.realized_pull_value_usd,
      avg_realized_value_per_pack = excluded.avg_realized_value_per_pack,
      observed_depletion_pct = excluded.observed_depletion_pct, computed_at = excluded.computed_at;
    v_written := v_written + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'written', v_written, 'due', v_due,
    'compute_ms', (extract(epoch FROM clock_timestamp() - v_started) * 1000)::integer);
EXCEPTION WHEN query_canceled OR OTHERS THEN
  -- query_canceled is named: OTHERS alone does not catch a statement-timeout kill (57014). Everything above is undone.
  RETURN jsonb_build_object('ok', false, 'written', 0, 'error', SQLERRM, 'sqlstate', SQLSTATE);
END
$function$;

CREATE OR REPLACE FUNCTION public.get_pack_lifecycle_page(p_dist_id text)
RETURNS TABLE(packs_opened bigint, packs_opened_confirmed bigint, packs_opened_inferred bigint, packs_sealed_observed bigint, moments_pulled numeric, realized_pull_value_usd numeric, avg_realized_value_per_pack numeric, observed_depletion_pct numeric, stored_at timestamptz)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH st AS MATERIALIZED (
    SELECT s.* FROM topshot_pack_lifecycle_stored s
     WHERE s.dist_id = p_dist_id AND s.computed_at >= now() - interval '12 hours'
  )
  SELECT st.packs_opened, st.packs_opened_confirmed, st.packs_opened_inferred, st.packs_sealed_observed, st.moments_pulled,
         st.realized_pull_value_usd, st.avg_realized_value_per_pack, st.observed_depletion_pct, st.computed_at
    FROM st
  UNION ALL
  -- stored_at null = computed for this request. Not run at all when a stored answer stands in.
  SELECT l.packs_opened, l.packs_opened_confirmed, l.packs_opened_inferred, l.packs_sealed_observed, l.moments_pulled,
         l.realized_pull_value_usd, l.avg_realized_value_per_pack, l.observed_depletion_pct, NULL::timestamptz
    FROM get_pack_lifecycle_row(p_dist_id) l
   WHERE NOT EXISTS (SELECT 1 FROM st)
$function$;

\set TS '\'95f28a17-224a-4025-96ad-adf8a4c63bfd\''
\set AD '\'dee28451-5d62-409e-a1ad-a83f763ac070\''

-- big: 3 opens (one unpriced, one inferred), 1 sealed, 1 bought pack opened under another dist. unpriced: no value at all.
insert into pack_rips (collection_id, dist_id, pack_nft_id, moments_pulled, pull_value_usd) values
  (:TS, 'big', 'b1', 3, 10.50), (:TS, 'big', 'b2', 3, null), (:TS, 'other', 'b5', 3, 1),
  (:TS, 'unpriced', 'u1', 3, null), (:TS, 'small', 's1', 3, 2);
insert into pack_rips (id, collection_id, dist_id, pack_nft_id, moments_pulled, pull_value_usd)
  values ('00000000-0000-0000-0000-000000000001', :TS, null, 'b3', 3, 4.50);
insert into topshot_pack_rip_attribution values ('00000000-0000-0000-0000-000000000001', 'big', 'pool');
insert into pack_purchases (collection_id, pack_dist_id, pack_nft_id) values (:TS, 'big', 'b1'), (:TS, 'big', 'b4'), (:TS, 'big', 'b4'), (:TS, 'big', 'b5');
insert into pack_observed_values values (:TS, 'big', 2000), (:TS, 'unpriced', 5000), (:TS, 'small', 1999), (:AD, 'allday', 9000);

-- Before anything is stored: one row, live.
SELECT _assert_eq((select count(*) || ' ' || count(stored_at) from get_pack_lifecycle_page('big')), '1 0', 'nothing stored: one row, computed for the request');
SELECT _assert_eq((select concat_ws('|', packs_opened, packs_opened_confirmed, packs_opened_inferred, packs_sealed_observed, moments_pulled, realized_pull_value_usd, avg_realized_value_per_pack, observed_depletion_pct) from get_pack_lifecycle_page('big')),
  '3|2|1|1|9|15.00|7.50|75', 'the live answer is the one worked out by hand');

-- 3. A spent budget starts no pack; the limit is kept; a small pack and another collection are never stored.
SELECT _assert_eq((select (r->>'written') || ' of ' || (r->>'due') || ' ' || (r->>'ok') from refresh_topshot_pack_lifecycle_stored(15, 0) r), '0 of 2 true', 'a spent budget starts no pack');
SELECT _assert_eq((select r->>'written' from refresh_topshot_pack_lifecycle_stored(1) r), '1', 'no more packs than asked');
SELECT _assert_eq((select (r->>'written') || ' of ' || (r->>'due') from refresh_topshot_pack_lifecycle_stored() r), '1 of 1', 'the other one next, never the same twice');
SELECT _assert_eq((select string_agg(dist_id, ',' order by dist_id) from topshot_pack_lifecycle_stored), 'big,unpriced', 'only Top Shot packs with 2,000 opens or more');
SELECT _assert_eq((select r->>'due' from refresh_topshot_pack_lifecycle_stored() r), '0', 'nothing due right after');

-- 1 and 2. A stored answer is the live one, nulls included, in one row that says when it was counted.
SELECT _assert_eq((select count(*)::text from (select * from get_pack_lifecycle_page('big') union all select * from get_pack_lifecycle_page('unpriced')) x where stored_at is not null), '2', 'both are answered from the stored copy, one row each');
SELECT _assert_eq((select (to_jsonb(p) - 'stored_at')::text from get_pack_lifecycle_page(d) p), (select to_jsonb(l)::text from get_pack_lifecycle_row(d) l), 'stored equals live: ' || d)
  FROM unnest(array['big', 'unpriced']) d;
SELECT _assert((select realized_pull_value_usd is null and avg_realized_value_per_pack is null from get_pack_lifecycle_page('unpriced')), 'no priced open stays unknown, never $0');
SELECT _assert_eq((select count(*) || ' ' || count(stored_at) from get_pack_lifecycle_page('small')), '1 0', 'a small pack is computed for the request');

-- The stored copy is really what is read: a new open shows only once the copy is refreshed or too old.
insert into pack_rips (collection_id, dist_id, pack_nft_id, moments_pulled, pull_value_usd) values (:TS, 'big', 'b6', 3, 1);
SELECT _assert_eq((select packs_opened::text from get_pack_lifecycle_page('big')), '3', 'under twelve hours old: the stored copy');
update topshot_pack_lifecycle_stored set computed_at = now() - interval '12 hours 1 second' where dist_id = 'big';
SELECT _assert_eq((select packs_opened || ' ' || coalesce(stored_at::text, 'live') from get_pack_lifecycle_page('big')), '4 live', 'over twelve hours old: computed for the request, one row');
update topshot_pack_lifecycle_stored set computed_at = now() - interval '6 hours' where dist_id = 'unpriced';
SELECT _assert_eq((select r->>'written' from refresh_topshot_pack_lifecycle_stored(1) r), '1', 'one of the two due');
SELECT _assert_eq((select string_agg(dist_id, ',') from topshot_pack_lifecycle_stored where computed_at > now() - interval '1 hour'), 'big', 'the oldest goes first');

-- 3. A killed run changes nothing and says so.
update topshot_pack_lifecycle_stored set computed_at = now() - interval '7 hours';
create function public.slow_store() returns trigger language plpgsql as $$ begin perform pg_sleep(2); return new; end $$;
create trigger slow before insert on topshot_pack_lifecycle_stored for each row execute function public.slow_store();
create temp table killed (r jsonb);
SET LOCAL statement_timeout = '300ms';
insert into killed select refresh_topshot_pack_lifecycle_stored();
SET LOCAL statement_timeout = 0;
SELECT _assert_eq((select (r->>'ok') || ' ' || (r->>'written') || ' ' || (r->>'sqlstate') from killed), 'false 0 57014', 'a killed run is reported as failed');
SELECT _assert_eq((select count(*)::text from topshot_pack_lifecycle_stored where computed_at < now() - interval '6 hours'), '2', 'and stored nothing');

ROLLBACK;
