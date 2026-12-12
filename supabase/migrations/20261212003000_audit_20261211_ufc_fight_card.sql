-- audit_20261211_ufc_fight_card
--
-- UFC Strike "Fight Card" (Trevor 2026-12-11, "keep pushing the UFC Strike roadmap … features specific to this
-- collection"). UFC Strike's own activity now runs on the UFC calendar (a free pick'em, "Strike Now", every
-- event: UFC Saudi Arabia 12-05, UFC 335 12-12), so the question a UFC collector brings in fight week is
-- "who on this card do I own, and what does a Moment of them cost?". RPC already holds both halves:
--   · the card — espn_mma_fight_sides (ESPN scoreboard lane, 20261126191332; the current year re-read daily)
--   · the Moments — editions (fighter = player_name), v_ufc_aptos_edition_floor (live single Rarible asks
--     in USD), edition_fmv_current.
--
-- get_ufc_fight_card() → jsonb for the NEXT card, or the one that started in the last 30 hours (so results
-- show the morning after), or NULL when ESPN lists none.
--
-- ⚠ THE SCOREBOARD LANE IS ADD-ONLY (measured 12-11): a bout ESPN dropped keeps its rows, so a stale card
-- shows ghosts — UFC 335 still held "Damian Pinas vs Baisangur Susurkaev" and a 4-sided "TBA" bout beside
-- the live "Chris Ewert vs Damian Pinas"; UFC Fight Night 12-05 kept its pre-rename "Adesanya vs Magomedov"
-- rows. Only rows written by the event's LATEST drain pass are read (refreshed_at within an hour of the
-- event's newest), and ESPN's placeholder names ("TBA", "Opponent TBA") are never a fighter.
--
-- Matching a fighter to RPC is by ufc_name_key only (the same key get_ufc_moment_fight uses). No surname
-- fallback here: on the card side that would be a guess across the whole catalogue, and a wrong match would
-- tell a collector they own a fighter they do not. An unmatched fighter reads "no UFC Strike Moments".
--
-- Bout order: 5-round bouts first (main and co-main events), then ESPN's competition id (booking order).
--
-- Revert: drop function public.get_ufc_fight_card();

CREATE OR REPLACE FUNCTION public.get_ufc_fight_card()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event_id  text;
  v_refreshed timestamptz;
  v_out       jsonb;
begin
  select s.event_id, max(s.refreshed_at)
    into v_event_id, v_refreshed
    from public.espn_mma_fight_sides s
   where s.event_at >= now() - interval '30 hours'
   group by s.event_id
   order by min(s.event_at), s.event_id
   limit 1;
  if v_event_id is null then
    return null;
  end if;

  with fresh as (
    select s.*
      from public.espn_mma_fight_sides s
     where s.event_id = v_event_id
       and s.refreshed_at >= v_refreshed - interval '1 hour'
       and public.ufc_name_key(s.athlete_name) is not null
       and public.ufc_name_key(s.athlete_name) !~ '^(opponent )?tba$'
  ),
  ed as (
    select e.id, e.external_id, e.set_name, e.player_name, public.ufc_name_key(e.player_name) as k
      from public.editions e
      join public.collections c on c.id = e.collection_id and c.slug = 'ufc_strike'
     where public.ufc_name_key(e.player_name) in (select public.ufc_name_key(f.athlete_name) from fresh f)
  ),
  per_fighter as (
    select ed.k,
           min(ed.player_name)                         as rpc_name,
           count(*)::int                               as editions,
           count(fl.edition_id)::int                   as editions_listed,
           min(fl.floor_usd)                           as min_ask_usd
      from ed
      left join public.v_ufc_aptos_edition_floor fl on fl.edition_id = ed.id
     group by ed.k
  ),
  cheapest as (
    select distinct on (ed.k) ed.k, ed.external_id, ed.set_name, fl.floor_usd
      from ed
      join public.v_ufc_aptos_edition_floor fl on fl.edition_id = ed.id
     where fl.floor_usd is not null
     order by ed.k, fl.floor_usd, ed.external_id
  ),
  top_fmv as (
    select distinct on (ed.k) ed.k, ed.external_id, ed.set_name, fm.fmv_usd
      from ed
      join public.edition_fmv_current fm on fm.edition_id = ed.id
     where fm.fmv_usd is not null and fm.fmv_usd > 0
     order by ed.k, fm.fmv_usd desc, ed.external_id
  ),
  sides as (
    select f.competition_id, f.rounds, f.weight_class, f.completed, f.end_period, f.end_clock,
           jsonb_build_object(
             'name', f.athlete_name,
             'winner', f.winner,
             'rpc_name', pf.rpc_name,
             'editions', coalesce(pf.editions, 0),
             'editions_listed', coalesce(pf.editions_listed, 0),
             'min_ask_usd', round(pf.min_ask_usd, 2),
             'cheapest_edition_key', ch.external_id,
             'cheapest_set_name', ch.set_name,
             'top_fmv_usd', round(tf.fmv_usd, 2),
             'top_fmv_edition_key', tf.external_id,
             'top_fmv_set_name', tf.set_name
           ) as side,
           public.ufc_name_key(f.athlete_name) as k
      from fresh f
      left join per_fighter pf on pf.k = public.ufc_name_key(f.athlete_name)
      left join cheapest ch on ch.k = pf.k
      left join top_fmv tf on tf.k = pf.k
  ),
  bouts as (
    select competition_id,
           max(rounds) as rounds,
           max(weight_class) as weight_class,
           bool_or(coalesce(completed, false)) as completed,
           max(end_period) as end_period,
           max(end_clock) as end_clock,
           jsonb_agg(side order by k) as fighters,
           count(*) as n
      from sides
     group by competition_id
  )
  select jsonb_build_object(
           'event_id', v_event_id,
           'event_name', (select f.event_name from fresh f order by f.refreshed_at desc limit 1),
           'event_at', (select min(f.event_at) from fresh f),
           'card_read_at', v_refreshed,
           'bouts', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'competition_id', b.competition_id,
                      'rounds', b.rounds,
                      'weight_class', b.weight_class,
                      'completed', b.completed,
                      'end_period', b.end_period,
                      'end_clock', b.end_clock,
                      'fighters', b.fighters
                    ) order by b.rounds desc nulls last, b.competition_id)
               from bouts b
              where b.n = 2
           ), '[]'::jsonb)
         )
    into v_out;

  return v_out;
end
$$;
-- anon-exec: revoked (get_ufc_fight_card) — new function; read by /api/ufc/fight-card with the service role.
revoke execute on function public.get_ufc_fight_card() from public, anon, authenticated;
grant execute on function public.get_ufc_fight_card() to postgres, service_role;
comment on function public.get_ufc_fight_card() is
  'UFC Strike fight card (2026-12-11): the next ESPN UFC card (or one that started < 30 h ago), latest drain pass only, each fighter joined to UFC Strike editions by ufc_name_key with Moment counts, cheapest live Aptos ask and top FMV. NULL when ESPN lists no card. Reader: /api/ufc/fight-card.';
