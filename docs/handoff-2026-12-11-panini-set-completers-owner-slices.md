# Handoff — Panini Set Completers: apply the owner-sliced refresh (2026-12-11, Cowork cloud)

> ✅ **APPLIED 2026-12-11 ~5:50 PM PT** with Trevor present: `20261212014837` (functions + job 1003), `20261212014852` (one-pass function dropped). Nothing below is left to apply; the steps stay as the verify list.

**Why this is a handoff.** The board, its JSON twin, the set-page section and the concierge board are live on `main`, but `panini_set_completers` is still EMPTY. The one-pass refresh (`refresh_panini_set_completers()`) cannot finish in `cron_heavy`'s 600 s: the 4:33 PM PT run (heap scan) and the 4:52 PM PT run (index-only scan, migration `20261212003947`) both died reading `panini_card_serials` under the evening IO spell (~10 ms a random read; 300 owners = 754 block reads = 7.7 s). Its jobs are unscheduled (`20261212010648`).

The fix splits the work by OWNER: `refresh_panini_set_completers_step(90)` walks the owner index from a cursor in 200-owner slices for 90 s per call, writes players held per (owner, product, set) into `panini_set_owner_counts`, and at the end of a cycle rebuilds the public table (`rebuild_panini_set_completers()`). A finished cycle rests 20 h. Its tables are already applied (`20261212010543`). **The two functions and the schedule were held at the Supabase MCP's confirmation prompt** (the prompt was auto-cancelled with Trevor away; nothing ran), so they are below to apply.

## Apply (Claude Code, or Cowork with Trevor present to confirm)

1. `apply_migration` name `audit_20261211_panini_set_completers_owner_slices_functions` with the SQL block below, then rename this block into `supabase/migrations/<version>_audit_20261211_panini_set_completers_owner_slices_functions.sql` (the version `apply_migration` records) and commit it.
2. Verify: `select has_function_privilege('anon','public.refresh_panini_set_completers_step(integer)','EXECUTE')` → false; one cron job `rpc-panini-set-completers` as `cron_heavy`.
3. First cycle: ~25 calls at the evening IO rate, so ~4 h from the first tick; read `select * from panini_set_completers_state` (cursor advancing, `last_step.seconds` ≤ ~120) and then `select count(*), count(*) filter (where completers>0) from panini_set_completers`.
4. Load-test the page once filled: `/insights/panini-set-completers` and a Panini set page (e.g. `/panini-blockchain/set/base-prizms-gold`) show rows; set-page section "Closest to Completing".
5. Optional cleanup: `DROP FUNCTION public.refresh_panini_set_completers();` (no caller).

**Revert:** `SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-panini-set-completers'); RESET ROLE; DROP FUNCTION public.refresh_panini_set_completers_step(integer); DROP FUNCTION public.rebuild_panini_set_completers();`

```sql
-- audit_20261211_panini_set_completers_owner_slices_functions
-- 2026-12-11 (Cowork cloud). Owner-sliced Panini Set Completers refresh; tables in 20261212010543.
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-panini-set-completers'); RESET ROLE;
--   DROP FUNCTION public.refresh_panini_set_completers_step(integer); DROP FUNCTION public.rebuild_panini_set_completers();

-- Rebuilds the public table from the working counts. Called by the step function at the end of a cycle.
CREATE OR REPLACE FUNCTION public.rebuild_panini_set_completers()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_now  timestamptz := clock_timestamp();
  v_sets integer;
BEGIN
  SET LOCAL work_mem = '128MB';

  CREATE TEMP TABLE _psc_size ON COMMIT DROP AS
    SELECT e.product_set_id, e.set_name, count(DISTINCT e.player_name)::int AS cards, min(e.external_id) AS any_ext
      FROM panini_editions e
     WHERE e.product_set_id IS NOT NULL AND e.set_name IS NOT NULL AND e.player_name IS NOT NULL
     GROUP BY 1, 2
    HAVING count(DISTINCT e.player_name) >= 5;

  CREATE TEMP TABLE _psc_out ON COMMIT DROP AS
    WITH ranked AS (
      SELECT c.*, row_number() OVER (PARTITION BY c.product_set_id, c.set_name ORDER BY c.owned DESC, lower(c.owner)) AS rn
        FROM panini_set_owner_counts c
    )
    SELECT z.product_set_id, z.set_name, z.any_ext, z.cards,
           count(r.owner)::int                                              AS holders,
           (count(r.owner) FILTER (WHERE r.owned >= z.cards))::int          AS completers,
           (count(r.owner) FILTER (WHERE r.owned = z.cards - 1))::int       AS one_away,
           coalesce(jsonb_agg(jsonb_build_object('owner', r.owner, 'owned', r.owned) ORDER BY r.rn)
                      FILTER (WHERE r.rn <= 10), '[]'::jsonb)               AS leaders
      FROM _psc_size z
      JOIN ranked r ON r.product_set_id = z.product_set_id AND r.set_name = z.set_name
     GROUP BY z.product_set_id, z.set_name, z.any_ext, z.cards;

  DELETE FROM panini_set_completers;
  INSERT INTO panini_set_completers
    (product_set_id, set_name, set_slug, product_name, sport, cards, holders, completers, one_away, leaders, computed_at)
  SELECT o.product_set_id, o.set_name, panini_edition_set_slug(o.any_ext), p.name,
         coalesce(r.sport, initcap(p.last_grid_sport)), o.cards, o.holders, o.completers, o.one_away, o.leaders, v_now
    FROM _psc_out o
    LEFT JOIN panini_products p ON p.set_id = o.product_set_id
    LEFT JOIN LATERAL (
      SELECT pr.sport FROM panini_product_rollup pr WHERE o.product_set_id = ANY (pr.product_set_ids) LIMIT 1
    ) r ON true;
  GET DIAGNOSTICS v_sets = ROW_COUNT;
  RETURN v_sets;
END;
$function$;

-- One call = as many 200-owner slices as fit in p_budget_s seconds (default 90), then return.
CREATE OR REPLACE FUNCTION public.refresh_panini_set_completers_step(p_budget_s integer DEFAULT 90)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_start    timestamptz := clock_timestamp();
  v_deadline timestamptz := clock_timestamp() + make_interval(secs => greatest(10, least(p_budget_s, 400)));
  st         panini_set_completers_state%ROWTYPE;
  v_cur      text;
  v_hi       text;
  v_batches  integer := 0;
  v_rows     bigint  := 0;
  v_n        bigint;
  v_sets     integer;
  v_out      jsonb;
BEGIN
  SELECT * INTO st FROM panini_set_completers_state WHERE id = 1 FOR UPDATE;
  v_cur := st.owner_cursor;

  -- A finished cycle rests for 20 h.
  IF v_cur = '' AND st.last_cycle_completed_at IS NOT NULL AND st.last_cycle_completed_at > now() - interval '20 hours' THEN
    RETURN jsonb_build_object('skipped', 'cycle completed ' || st.last_cycle_completed_at::text);
  END IF;
  IF v_cur = '' THEN
    UPDATE panini_set_completers_state SET cycle_started_at = v_start WHERE id = 1;
  END IF;

  LOOP
    EXIT WHEN clock_timestamp() > v_deadline;

    SELECT max(x.lo) INTO v_hi
      FROM (SELECT DISTINCT lower(s.owner) AS lo
              FROM panini_card_serials s
             WHERE s.owner <> '' AND lower(s.owner) > v_cur
             ORDER BY 1
             LIMIT 200) x;

    IF v_hi IS NULL THEN
      -- Past the last owner: forget owners no longer seen, publish, and rest.
      DELETE FROM panini_set_owner_counts WHERE lower(owner) > v_cur;
      v_sets := rebuild_panini_set_completers();
      UPDATE panini_set_completers_state
         SET owner_cursor = '', last_cycle_completed_at = clock_timestamp()
       WHERE id = 1;
      v_cur := '';
      EXIT;
    END IF;

    DELETE FROM panini_set_owner_counts WHERE lower(owner) > v_cur AND lower(owner) <= v_hi;
    INSERT INTO panini_set_owner_counts (owner, product_set_id, set_name, owned)
    SELECT s.owner, e.product_set_id, e.set_name, count(DISTINCT e.player_name)::int
      FROM panini_card_serials s
      JOIN panini_editions e ON e.external_id = s.edition_external_id
     WHERE s.owner <> '' AND lower(s.owner) > v_cur AND lower(s.owner) <= v_hi
       AND s.serial_state IS DISTINCT FROM 'BURNT'
       AND e.product_set_id IS NOT NULL AND e.set_name IS NOT NULL AND e.player_name IS NOT NULL
     GROUP BY 1, 2, 3;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_rows := v_rows + v_n;
    v_batches := v_batches + 1;
    v_cur := v_hi;
    UPDATE panini_set_completers_state SET owner_cursor = v_cur WHERE id = 1;
  END LOOP;

  v_out := jsonb_build_object('batches', v_batches, 'count_rows', v_rows, 'cursor', v_cur,
                              'published_sets', v_sets,
                              'seconds', round(extract(epoch FROM clock_timestamp() - v_start)::numeric, 1));
  UPDATE panini_set_completers_state SET last_step_at = clock_timestamp(), last_step = v_out WHERE id = 1;
  RETURN v_out;
END;
$function$;

-- anon-exec: revoked (rebuild_panini_set_completers) — new SECURITY DEFINER writer; revoked from PUBLIC, anon, authenticated below.
-- anon-exec: revoked (refresh_panini_set_completers_step) — new SECURITY DEFINER writer; revoked from PUBLIC, anon, authenticated below.
REVOKE EXECUTE ON FUNCTION public.rebuild_panini_set_completers() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.refresh_panini_set_completers_step(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_panini_set_completers_step(integer) TO cron_heavy, service_role;
GRANT EXECUTE ON FUNCTION public.rebuild_panini_set_completers() TO service_role;

COMMENT ON FUNCTION public.refresh_panini_set_completers_step(integer) IS
  'Panini Set Completers (2026-12-11): advances the owner cursor over panini_card_serials in 200-owner slices for p_budget_s seconds; at the end of a cycle rebuilds panini_set_completers. pg_cron rpc-panini-set-completers (cron_heavy, every 10 min at :06; a finished cycle rests 20 h).';


SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-panini-set-completers', '6,16,26,36,46,56 * * * *', $$SELECT public.refresh_panini_set_completers_step(90)$$);
RESET ROLE;


DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname LIKE 'rpc-panini-set-completers%') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-set-completers' AND username = 'cron_heavy' AND active
           AND command = 'SELECT public.refresh_panini_set_completers_step(90)') <> 1 THEN
    RAISE EXCEPTION 'post-condition: exactly one cron_heavy rpc-panini-set-completers step job expected';
  END IF;
END
$mig$;
```
