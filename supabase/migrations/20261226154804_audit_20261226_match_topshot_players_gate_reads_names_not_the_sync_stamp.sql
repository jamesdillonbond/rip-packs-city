-- audit_20261226_match_topshot_players_gate_reads_names_not_the_sync_stamp
--
-- APPLIED 2026-12-26 7:48 AM PT (Claude Code cloud, evening-audit thread) on Trevor's "Fix it all" of ~7:43 AM PT;
-- production recorded it as version 20261226154804. The "Written" and "When applied" lines below are as queued.
-- Read back 7:48 AM PT: md5(prosrc) of both functions equals the bodies in this file.
-- Written 2026-12-26 ~1:20 AM PT (Claude Code cloud, evening-audit thread). Tried only on a throwaway local
-- Postgres 16 (the .test.sql beside this file); production was read, not written.
-- When applied: name the migration audit_20261226_match_topshot_players_gate_reads_names_not_the_sync_stamp
-- and copy this file to supabase/migrations/<recorded version>_<that name>.sql.
--
-- WHY. match_topshot_players_run() was given a gate on 09-04 (20260904043939): "inputs unchanged and the
-- last full run younger than 7 days: return at once, gated". The gate has not closed once in the 45 days
-- pipeline_runs_daily holds (11-11 to 12-25): 2 runs a day, every one full, 1 alias written in all.
--   * The gate compares max(greatest(created_at, last_synced_at)) over nba_players. nba_espn_drain()
--     (pg_cron rpc-nba-espn-drain, minutes 21 and 26 of every hour) sets last_synced_at = now() on every
--     player in each game summary it drains, changed or not (20261128050912, the update "where id = v_pid"
--     with no change test; still in the live body, read 1:15 AM PT 12-26). 502 of 577 players carried a
--     stamp from the last 24 h: 485 at 12:21 AM PT 12-26 and 17 at 11:21 PM PT 12-25. So "inputs changed"
--     is true on every game day. The stamp says when a row was last LOOKED AT; the walk reads names.
--   * The full run has grown from 20 to 30 s (mid-November) to 85 to 179 s (12-21 onward). It runs twice a
--     night: 11:32 PM PT from pg_cron (jobid 543, 300 s budget) and 1:00 AM PT from the edge function
--     through PostgREST, where the gateway gives up at about 120 s. That second run was recorded failed
--     ("rpc_failed: upstream request timeout", 126 s) on 12-07, 12-21, 12-22, 12-23, 12-25 and 12-26.
--   * The failure row is not what happened: on 12-26 the state row shows the 1:00 AM run finished in the
--     database (last_full_run_at 1:00:08 AM) after the gateway had answered for it.
--   * 20260920022633 put the pg_cron run 28 minutes ahead of the edge tick so that the tick "finds
--     last_full_run_at 28 minutes old and gates". It does not: the drain runs between the two (12:21 AM PT
--     on 12-26, 485 players) and moves the stamp. The job has since been moved to 11:32 PM PT, 88 minutes
--     ahead; the drain still falls between.
--
-- WHY NOT FIX THE DRAIN INSTEAD. last_synced_at on nba_players is the drain's own "seen" stamp and other
-- readers may use it as that; making it mean "changed" would alter a second contract to repair this one.
-- The gate is the thing reading a stamp for something the stamp does not say.
--
-- WHAT. The gate compares a fingerprint of what the walk reads: each player's id, full_name and
-- full_name_normalized, and each alias with the player it points at. A sync that changes no name leaves it
-- as it was. A renamed, added or removed player, or any change to the alias set (one alias swapped for
-- another included, which the old count comparison could not see), opens the gate.
--   * New column match_topshot_players_state.inputs_fingerprint (one-row table). NULL until the first run
--     after this is applied, and a NULL never gates, so that first run is full.
--   * New function match_topshot_players_inputs_fingerprint(): one definition, used at the gate and again
--     at the end of a full run (the aliases a run inserts are part of what it records).
--   * The forced full run moves from 7 days to 6 days 22 hours. With exactly 7 days, whether the weekly run
--     falls to the 11:32 PM pg_cron tick (300 s) or to the 1:00 AM edge tick (about 120 s) was decided by
--     which of two pg_cron start times, a week apart, was a few milliseconds later. Now the pg_cron tick
--     always takes it, and the edge tick 88 minutes later finds a fresh run.
--   * The matching itself is unchanged, verbatim from the live body (md5(prosrc)
--     fe79a59ea53a457e14d54ffd0f11fa3d, equal to 20260904043939's, read 1:12 AM PT 12-26).
--
-- WHAT TO EXPECT. One full run at the first tick after the apply, then gated runs (milliseconds) until a
-- name or alias changes or 6 days 22 hours pass: about 13 of every 14 full runs go, each 1.5 to 3 minutes
-- of database time in the midnight hour, and the 1:00 AM failure with them.
--
-- WHAT THIS DOES NOT FIX.
--   * On a day the 12:21 AM drain adds or renames a player (155 players were created in the last 30 days,
--     in bursts; the newest on 12-20), the 1:00 AM edge tick is the first caller to see it and runs in full
--     under the gateway's limit. It can still be recorded failed while finishing in the database. Moving
--     the pg_cron tick to after the sync would give that run the 300 s budget; that is a schedule change
--     and is not made here.
--   * Why the full run takes 85 to 179 s now. Not measured.
--   * New player names arriving in wallet_moments_cache do not open the gate. They did not before either;
--     the weekly forced run is what picks them up, as 20260904043939 decided.
--
-- CHECK AFTER APPLYING (read-only):
--   select inputs_fingerprint is not null, last_full_run_at from public.match_topshot_players_state;
--   select started_at, ok, extra->>'gated', extra->>'via' from pipeline_runs
--     where pipeline = 'match-topshot-players' order by started_at desc limit 4;
--   Expect: the first run after the apply gated=false, each later one gated=true with ok=true.
--
-- REVERT: re-apply the function body from 20260904043939 (it does not read the new column), then
--   DROP FUNCTION public.match_topshot_players_inputs_fingerprint();
--   ALTER TABLE public.match_topshot_players_state DROP COLUMN inputs_fingerprint;
--
-- anon-exec: unchanged (match_topshot_players_run) — CREATE OR REPLACE of an existing fn; ACL preserved, has_function_privilege anon=false authenticated=false service_role=true read 1:12 AM PT 12-26.
-- anon-exec: intentional (match_topshot_players_inputs_fingerprint) — new fn; REVOKEd from PUBLIC, anon, authenticated below; service_role and postgres only.

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.match_topshot_players_state ADD COLUMN IF NOT EXISTS inputs_fingerprint text;

CREATE OR REPLACE FUNCTION public.match_topshot_players_inputs_fingerprint()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT md5(
    coalesce((
      SELECT string_agg(
               p.id::text || '|' || coalesce(p.full_name, '') || '|' || coalesce(p.full_name_normalized, ''),
               E'\n' ORDER BY p.id)
      FROM public.nba_players p), '')
    || E'\n--aliases--\n' ||
    coalesce((
      SELECT string_agg(
               coalesce(a.alias_normalized, '') || '|' || coalesce(a.nba_player_id::text, ''),
               E'\n' ORDER BY a.alias_normalized, a.nba_player_id)
      FROM public.nba_player_aliases a), '')
  );
$$;

REVOKE EXECUTE ON FUNCTION public.match_topshot_players_inputs_fingerprint() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_topshot_players_inputs_fingerprint() TO service_role;

CREATE OR REPLACE FUNCTION public.match_topshot_players_run()
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, extensions, pg_temp
SET statement_timeout = '300s'
AS $$
DECLARE
  v_topshot_collection_id uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_skipped int;
  v_auto_aliased int := 0;
  v_total_unresolved int;
  v_needs_review jsonb;
  v_players int;
  v_players_newest timestamptz;
  v_aliases int;
  v_fingerprint text;
  v_state public.match_topshot_players_state%ROWTYPE;
BEGIN
  -- ── The gate: inputs unchanged and the last full run is recent → no walk ──
  -- "Inputs" are what the walk READS (player ids and names, the alias set), as one fingerprint.
  -- The count and the newest stamp are still read and recorded, for the reason text only.
  SELECT count(*), max(greatest(created_at, last_synced_at)) INTO v_players, v_players_newest FROM public.nba_players;
  SELECT count(*) INTO v_aliases FROM public.nba_player_aliases;
  v_fingerprint := public.match_topshot_players_inputs_fingerprint();
  SELECT * INTO v_state FROM public.match_topshot_players_state WHERE id = true;

  IF FOUND
     AND v_state.last_full_run_at > now() - interval '6 days 22 hours'
     AND v_state.inputs_fingerprint IS NOT NULL
     AND v_state.inputs_fingerprint = v_fingerprint THEN
    RETURN jsonb_build_object(
      'skipped', 0,
      'auto_aliased', 0,
      'needs_review', '[]'::jsonb,
      'total_unresolved', 0,
      'gated', true,
      'gate_reason', format('inputs unchanged since the last full run at %s (players %s, aliases %s); next full run after %s',
                            to_char(v_state.last_full_run_at, 'YYYY-MM-DD HH24:MI:SS TZ'), v_players, v_aliases,
                            to_char(v_state.last_full_run_at + interval '6 days 22 hours', 'YYYY-MM-DD HH24:MI:SS TZ')),
      'last_full_run_at', v_state.last_full_run_at
    );
  END IF;

  -- ── Full run (verbatim from the previous body) ──
  CREATE TEMP TABLE _cache_names ON COMMIT DROP AS
  SELECT player_name, COUNT(DISTINCT wallet_address)::int AS owners
  FROM wallet_moments_cache
  WHERE collection_id = v_topshot_collection_id
    AND player_name IS NOT NULL
    AND length(trim(player_name)) > 0
  GROUP BY player_name;

  CREATE TEMP TABLE _resolved ON COMMIT DROP AS
  SELECT cn.player_name
  FROM _cache_names cn
  WHERE EXISTS (
    SELECT 1 FROM nba_players p
    WHERE p.full_name_normalized = normalize_player_name(cn.player_name)
  ) OR EXISTS (
    SELECT 1 FROM nba_player_aliases a
    WHERE a.alias_normalized = normalize_player_name(cn.player_name)
  );

  SELECT COUNT(*) INTO v_skipped FROM _resolved;

  CREATE TEMP TABLE _per_name ON COMMIT DROP AS
  SELECT
    u.player_name,
    u.owners,
    (
      SELECT COUNT(*) FROM nba_players p
      WHERE similarity(p.full_name, u.player_name) >= 0.85
    )::int AS candidate_count,
    (
      SELECT p.id FROM nba_players p
      WHERE similarity(p.full_name, u.player_name) >= 0.85
      ORDER BY similarity(p.full_name, u.player_name) DESC, p.id
      LIMIT 1
    ) AS best_id,
    (
      SELECT MAX(similarity(p.full_name, u.player_name))
      FROM nba_players p
    ) AS best_sim
  FROM _cache_names u
  LEFT JOIN _resolved r ON r.player_name = u.player_name
  WHERE r.player_name IS NULL;

  SELECT COUNT(*) INTO v_total_unresolved FROM _per_name;

  WITH inserts AS (
    INSERT INTO nba_player_aliases (nba_player_id, alias_normalized, source)
    SELECT pn.best_id, normalize_player_name(pn.player_name), 'auto'
    FROM _per_name pn
    WHERE pn.candidate_count = 1 AND pn.best_id IS NOT NULL
    ON CONFLICT (alias_normalized) DO NOTHING
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_auto_aliased FROM inserts;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'name', t.player_name,
        'owners', t.owners,
        'best_sim', t.best_sim,
        'candidate_count', t.candidate_count
      )
      ORDER BY t.owners DESC
    ),
    '[]'::jsonb
  )
  INTO v_needs_review
  FROM (
    SELECT pn.player_name, pn.owners, pn.best_sim, pn.candidate_count
    FROM _per_name pn
    WHERE pn.candidate_count <> 1 AND pn.owners >= 5
  ) t;

  -- Record the inputs AS OF THE END of this run (aliases includes what this run inserted).
  SELECT count(*) INTO v_aliases FROM public.nba_player_aliases;
  v_fingerprint := public.match_topshot_players_inputs_fingerprint();
  INSERT INTO public.match_topshot_players_state AS s (id, last_full_run_at, players, players_newest, aliases, inputs_fingerprint, updated_at)
  VALUES (true, now(), v_players, v_players_newest, v_aliases, v_fingerprint, now())
  ON CONFLICT (id) DO UPDATE SET
    last_full_run_at = EXCLUDED.last_full_run_at,
    players = EXCLUDED.players,
    players_newest = EXCLUDED.players_newest,
    aliases = EXCLUDED.aliases,
    inputs_fingerprint = EXCLUDED.inputs_fingerprint,
    updated_at = now();

  RETURN jsonb_build_object(
    'skipped', v_skipped,
    'auto_aliased', v_auto_aliased,
    'needs_review', v_needs_review,
    'total_unresolved', v_total_unresolved,
    'gated', false,
    'last_full_run_at', now()
  );
END;
$$;
