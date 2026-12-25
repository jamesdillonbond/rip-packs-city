-- DB invariant: the BALLERZ trait board is read from a stored row, and the row is only ever
-- replaced by a good board (public.get_ballerz_trait_board, public.refresh_ballerz_trait_board,
-- public.compute_ballerz_trait_board; since 2026-12-24). Claims it must keep:
--
--   1. With nothing stored, the reader computes the board live (what it did before).
--   2. Once stored, the reader returns the STORED board and does not compute: it answers when
--      the computation would raise, and it does not move when the catalog does until a refresh.
--   3. A refresh that computes a good board stores it and records ok = true, rows_written = 1.
--   4. A refresh whose computation raises, or computes an empty board, leaves the stored board
--      as it was and records ok = false, rows_written = 0 and the reason.
--   5. A statement-timeout kill (57014) inside the computation is recorded the same way: the
--      handler names query_canceled.
--   6. A stored board more than 26 hours old is ignored: the reader computes live.
--   7. A Baller held only by an excluded (marketplace) address counts as not located.
--
-- The function DDL below is VERBATIM from the committed migration
-- (__MIGRATION__).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.ballerz_templates (
  template_id bigint PRIMARY KEY, baller_number integer, team text, role text, body text, hair text, jersey text,
  accessories text, overall numeric, shooting integer, playmaking integer, defense integer, dunks integer, minted integer
);
CREATE TABLE public.flow_items (
  collection_id uuid NOT NULL, kind text NOT NULL, nft_id text NOT NULL, template_id bigint, holder_address text,
  PRIMARY KEY (collection_id, kind, nft_id)
);
CREATE TABLE public.flowty_excluded_addresses (address text PRIMARY KEY);
CREATE TABLE public.pipeline_runs (
  pipeline text, collection_slug text, started_at timestamptz, finished_at timestamptz,
  rows_found integer, rows_written integer, ok boolean, error text, extra jsonb
);
CREATE TABLE public.ballerz_trait_board_kept (
  id          boolean     PRIMARY KEY DEFAULT true CHECK (id),
  board       jsonb       NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.ballerz_templates VALUES
  (1, 101, 'Seattle Scream', 'Captain', 'Zombie', 'Mohawk', 'Home', 'Headband, Glasses', 91.0, 90, 92, 88, 94, 1),
  (2, 102, 'Seattle Scream', 'Player',  'Human',  'Fade',   'Away', NULL,                70.0, 70, 71, 69, 70, 1),
  (3, 103, 'Miami Mayhem',   'Player',  'Human',  'Fade',   'Home', 'Headband',          80.0, 81, 79, 80, 80, 1),
  (4, 104, 'Miami Mayhem',   'Player',  'Robot',  'Bald',   'Home', NULL,                60.0, 60, 60, 60, 60, 1),
  (5, 105, 'Miami Mayhem',   'Player',  'Human',  'Fade',   'Away', NULL,                99.0, 99, 99, 99, 99, 0);
INSERT INTO public.flowty_excluded_addresses VALUES ('0xMARKET');
INSERT INTO public.flow_items VALUES
  ('8ea6e910-7755-4130-8372-59693ee9b187', 'baller',  'n1', 1, '0xaaa'),
  ('8ea6e910-7755-4130-8372-59693ee9b187', 'baller',  'n2', 2, '0xaaa'),
  ('8ea6e910-7755-4130-8372-59693ee9b187', 'baller',  'n3', 3, '0xbbb'),
  ('8ea6e910-7755-4130-8372-59693ee9b187', 'baller',  'n4', 4, '0xmarket'),
  ('8ea6e910-7755-4130-8372-59693ee9b187', 'sneaker', 's1', 4, '0xccc'),
  ('00000000-0000-0000-0000-000000000001', 'baller',  'x1', 4, '0xddd');

-- >>> BEGIN verbatim compute_ballerz_trait_board (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.compute_ballerz_trait_board()
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with b as materialized (
    select template_id, baller_number, team, role, body, hair, jersey,
           string_to_array(coalesce(accessories, 'None'), ', ') as acc,
           overall, shooting, playmaking, defense, dunks
    from ballerz_templates where minted > 0
  ), h as materialized (
    select i.template_id, min(i.holder_address) as holder
    from flow_items i
    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller'
      and i.holder_address is not null and i.template_id is not null
      and not exists (select 1 from flowty_excluded_addresses x where lower(x.address) = i.holder_address)
    group by i.template_id
  ), t as (
    select v.trait, v.value, b.template_id, b.baller_number, b.role, b.overall, b.shooting, b.playmaking, b.defense, b.dunks, h.holder
    from b left join h on h.template_id = b.template_id
    cross join lateral (
      select 'team' as trait, b.team as value
      union all select 'role', b.role
      union all select 'body', b.body
      union all select 'hair', b.hair
      union all select 'jersey', b.jersey
      union all select 'accessory', a from unnest(b.acc) a
    ) v
    where v.value is not null and v.value <> ''
  ), g as (
    select trait, value, count(*) as n,
           round(avg(overall), 1) as overall, round(avg(shooting), 1) as shooting, round(avg(playmaking), 1) as playmaking,
           round(avg(defense), 1) as defense, round(avg(dunks), 1) as dunks,
           max(overall) as best, (array_agg(template_id order by overall desc nulls last, template_id))[1] as best_template,
           (array_agg(baller_number order by overall desc nulls last, template_id))[1] as best_number,
           count(*) filter (where role = 'Captain') as captains,
           count(holder) as located, count(distinct holder) as holders
    from t group by trait, value
  )
  select jsonb_build_object(
    'total', (select count(*) from b),
    'traits', (select coalesce(jsonb_agg(to_jsonb(g) order by trait, n, value), '[]'::jsonb) from g),
    'ratings', (select jsonb_object_agg(r.k, r.v) from (
      select s.k, jsonb_build_object('min', min(s.x), 'p10', percentile_disc(0.1) within group (order by s.x), 'p50', percentile_disc(0.5) within group (order by s.x),
               'p90', percentile_disc(0.9) within group (order by s.x), 'p99', percentile_disc(0.99) within group (order by s.x), 'max', max(s.x),
               'n90', count(*) filter (where s.x >= 90)) as v
      from b cross join lateral (values ('overall', b.overall), ('shooting', b.shooting::numeric), ('playmaking', b.playmaking::numeric), ('defense', b.defense::numeric), ('dunks', b.dunks::numeric)) s(k, x)
      where s.x is not null group by s.k) r)
  )
$$;
-- <<< END verbatim compute_ballerz_trait_board <<<

-- >>> BEGIN verbatim refresh_ballerz_trait_board (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.refresh_ballerz_trait_board()
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $fn$
declare
  v_start timestamptz := clock_timestamp();
  v_board jsonb;
  v_total integer;
  v_lines integer;
  v_err   text;
  v_out   jsonb;
begin
  begin
    v_board := compute_ballerz_trait_board();
    v_total := (v_board ->> 'total')::integer;
    v_lines := case when jsonb_typeof(v_board -> 'traits') = 'array' then jsonb_array_length(v_board -> 'traits') end;
    if coalesce(v_total, 0) > 0 and coalesce(v_lines, 0) > 0 and jsonb_typeof(v_board -> 'ratings') = 'object' then
      insert into ballerz_trait_board_kept as k (id, board, computed_at)
      values (true, v_board, clock_timestamp())
      on conflict (id) do update set board = excluded.board, computed_at = excluded.computed_at;
    else
      v_err := 'the computed board is empty or misshapen; the stored board is unchanged';
    end if;
  exception when query_canceled or others then
    -- Everything after this is one read of one row and one insert: bounded without the timer.
    v_err := sqlerrm;
  end;
  v_out := jsonb_build_object(
    'total', v_total, 'trait_lines', v_lines, 'stored', v_err is null,
    'stored_board_age_minutes', (select round(extract(epoch from clock_timestamp() - k.computed_at) / 60) from ballerz_trait_board_kept k where k.id));
  insert into pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written, ok, error, extra)
  values ('ballerz-trait-board-refresh', 'ballerz', v_start, clock_timestamp(), v_lines,
          case when v_err is null then 1 else 0 end, v_err is null, v_err, v_out);
  return v_out;
end
$fn$;
-- <<< END verbatim refresh_ballerz_trait_board <<<

-- >>> BEGIN verbatim get_ballerz_trait_board (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.get_ballerz_trait_board()
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  select coalesce(
    (select k.board from ballerz_trait_board_kept k where k.id and k.computed_at > now() - interval '26 hours'),
    compute_ballerz_trait_board())
$$;
-- <<< END verbatim get_ballerz_trait_board <<<


-- 1 + 7. Nothing stored: the reader computes live. Four minted Ballerz; the unminted one is out;
--        the Baller on the marketplace address is not located; other kinds and collections do not count.
DO $$
DECLARE b jsonb; t jsonb;
BEGIN
  b := public.get_ballerz_trait_board();
  IF (b ->> 'total')::int <> 4 THEN RAISE EXCEPTION 'claim 1: live board total % (want 4)', b ->> 'total'; END IF;
  SELECT x INTO t FROM jsonb_array_elements(b -> 'traits') x WHERE x ->> 'trait' = 'team' AND x ->> 'value' = 'Miami Mayhem';
  IF (t ->> 'n')::int <> 2 OR (t ->> 'located')::int <> 1 OR (t ->> 'holders')::int <> 1 THEN
    RAISE EXCEPTION 'claim 7: Miami Mayhem n/located/holders = %/%/% (want 2/1/1)', t ->> 'n', t ->> 'located', t ->> 'holders';
  END IF;
  SELECT x INTO t FROM jsonb_array_elements(b -> 'traits') x WHERE x ->> 'trait' = 'team' AND x ->> 'value' = 'Seattle Scream';
  IF (t ->> 'located')::int <> 2 OR (t ->> 'holders')::int <> 1 OR (t ->> 'captains')::int <> 1 OR (t ->> 'best_number')::int <> 101 THEN
    RAISE EXCEPTION 'claim 1: Seattle Scream line is %', t;
  END IF;
  IF (SELECT count(*) FROM public.pipeline_runs) <> 0 THEN RAISE EXCEPTION 'claim 1: a read recorded a run'; END IF;
END $$;

-- 3. A good refresh stores the board and records it.
DO $$
DECLARE o jsonb; r record;
BEGIN
  o := public.refresh_ballerz_trait_board();
  SELECT * INTO r FROM public.pipeline_runs WHERE pipeline = 'ballerz-trait-board-refresh';
  IF NOT r.ok OR r.rows_written <> 1 OR r.error IS NOT NULL OR r.rows_found IS NULL OR r.rows_found < 2 OR r.collection_slug <> 'ballerz' THEN
    RAISE EXCEPTION 'claim 3: good refresh recorded ok=% written=% found=% error=%', r.ok, r.rows_written, r.rows_found, r.error;
  END IF;
  IF (o ->> 'stored')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'claim 3: refresh said %', o; END IF;
  IF (SELECT (board ->> 'total')::int FROM public.ballerz_trait_board_kept) <> 4 THEN RAISE EXCEPTION 'claim 3: stored board is not the computed one'; END IF;
END $$;

-- 2a. The catalog moves; the reader keeps the stored board until a refresh.
UPDATE public.ballerz_templates SET minted = 1 WHERE template_id = 5;
DO $$
BEGIN
  IF (public.compute_ballerz_trait_board() ->> 'total')::int <> 5 THEN RAISE EXCEPTION 'claim 2: the computation did not see the catalog change'; END IF;
  IF (public.get_ballerz_trait_board() ->> 'total')::int <> 4 THEN RAISE EXCEPTION 'claim 2: the reader computed although a board is stored'; END IF;
  PERFORM public.refresh_ballerz_trait_board();
  IF (public.get_ballerz_trait_board() ->> 'total')::int <> 5 THEN RAISE EXCEPTION 'claim 2: a refresh did not move the stored board'; END IF;
END $$;

-- 4a. An empty computed board does not replace the stored one.
UPDATE public.ballerz_templates SET minted = 0;
DELETE FROM public.pipeline_runs;
DO $$
DECLARE r record;
BEGIN
  PERFORM public.refresh_ballerz_trait_board();
  SELECT * INTO r FROM public.pipeline_runs;
  IF r.ok OR r.rows_written <> 0 OR r.error IS NULL THEN RAISE EXCEPTION 'claim 4: empty board recorded ok=% written=% error=%', r.ok, r.rows_written, r.error; END IF;
  IF (SELECT (board ->> 'total')::int FROM public.ballerz_trait_board_kept) <> 5 THEN RAISE EXCEPTION 'claim 4: an empty board replaced the stored one'; END IF;
END $$;
UPDATE public.ballerz_templates SET minted = 1;

-- 2b + 4b. The computation raises: the reader still answers from the stored row (it is not
--          evaluated), and a refresh records the failure and leaves the row alone.
CREATE OR REPLACE FUNCTION public.compute_ballerz_trait_board() RETURNS jsonb LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION 'planted: the computation failed'; END $$;
DELETE FROM public.pipeline_runs;
DO $$
DECLARE r record; o jsonb;
BEGIN
  IF (public.get_ballerz_trait_board() ->> 'total')::int <> 5 THEN RAISE EXCEPTION 'claim 2: reader did not answer from the stored row'; END IF;
  o := public.refresh_ballerz_trait_board();
  SELECT * INTO r FROM public.pipeline_runs;
  IF r.ok OR r.rows_written <> 0 OR r.error NOT LIKE '%planted: the computation failed%' OR r.rows_found IS NOT NULL THEN
    RAISE EXCEPTION 'claim 4: failed refresh recorded ok=% written=% found=% error=%', r.ok, r.rows_written, r.rows_found, r.error;
  END IF;
  IF (o ->> 'stored')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'claim 4: failed refresh said %', o; END IF;
  IF (SELECT (board ->> 'total')::int FROM public.ballerz_trait_board_kept) <> 5 THEN RAISE EXCEPTION 'claim 4: a failed refresh touched the stored board'; END IF;
END $$;

-- 5. A statement-timeout kill inside the computation is recorded, not lost. The timer is armed as
--    its own statement; the refresh must RETURN.
CREATE OR REPLACE FUNCTION public.compute_ballerz_trait_board() RETURNS jsonb LANGUAGE plpgsql AS
$$ BEGIN PERFORM pg_sleep(10); RETURN '{}'::jsonb; END $$;
DELETE FROM public.pipeline_runs;
SET LOCAL statement_timeout = '300ms';
SELECT public.refresh_ballerz_trait_board();
SET LOCAL statement_timeout = 0;
DO $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM public.pipeline_runs;
  IF r IS NULL OR r.ok OR r.rows_written <> 0 OR r.error NOT ILIKE '%statement timeout%' THEN
    RAISE EXCEPTION 'claim 5: a timeout kill recorded ok=% written=% error=%', r.ok, r.rows_written, r.error;
  END IF;
  IF (SELECT (board ->> 'total')::int FROM public.ballerz_trait_board_kept) <> 5 THEN RAISE EXCEPTION 'claim 5: a killed refresh touched the stored board'; END IF;
END $$;

-- 6. A stored board more than 26 hours old is ignored: the reader computes live.
CREATE OR REPLACE FUNCTION public.compute_ballerz_trait_board() RETURNS jsonb LANGUAGE sql AS
$$ SELECT '{"total": 777}'::jsonb $$;
UPDATE public.ballerz_trait_board_kept SET computed_at = now() - interval '25 hours';
DO $$ BEGIN
  IF (public.get_ballerz_trait_board() ->> 'total')::int <> 5 THEN RAISE EXCEPTION 'claim 6: a 25-hour-old board was not used'; END IF;
END $$;
UPDATE public.ballerz_trait_board_kept SET computed_at = now() - interval '27 hours';
DO $$ BEGIN
  IF (public.get_ballerz_trait_board() ->> 'total')::int <> 777 THEN RAISE EXCEPTION 'claim 6: a 27-hour-old board was still served'; END IF;
END $$;

ROLLBACK;
