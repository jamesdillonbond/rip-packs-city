-- audit_20261211_ufc_fight_card_records
--
-- get_ufc_fight_card() v2: every fighter on the card carries their UFC record coming into it (ufc_fights /
-- ufc_wins / ufc_losses, ESPN, latest pass per event, Contender Series excluded) — the same rules as
-- get_ufc_fighter_fights (20261212024424). Everything else is 20261212003000 verbatim (live prosrc md5
-- a3e5ed0324dd519a7273f16acc361bcc re-read immediately before this replace). A debut reads 0 fights.
--
-- anon-exec: unchanged (get_ufc_fight_card) — CREATE OR REPLACE of an existing fn; ACL preserved (service_role only).
-- Revert: re-apply 20261212003000's body.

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
  -- 2026-12-11 (v2): each fighter's UFC record COMING INTO this card — completed bouts before it, ESPN's
  -- latest pass per event only (the lane is add-only), Contender Series excluded (a tryout, not a UFC bout).
  -- Keyed by ESPN athlete id, so it never depends on an RPC name match.
  prior as (
    select distinct on (s.athlete_id, s.competition_id) s.athlete_id, s.competition_id, s.opponent_id, s.winner, s.event_id, s.refreshed_at
      from public.espn_mma_fight_sides s
     where s.athlete_id in (select f.athlete_id from fresh f)
       and s.completed
       and s.event_at < (select min(f.event_at) from fresh f)
       and s.event_name !~* 'contender series'
     order by s.athlete_id, s.competition_id, s.refreshed_at desc
  ),
  prior_fresh as (
    select p.*
      from prior p
      join (select x.event_id, max(x.refreshed_at) mx from public.espn_mma_fight_sides x
             where x.event_id in (select event_id from prior) group by x.event_id) ev
        on ev.event_id = p.event_id and p.refreshed_at >= ev.mx - interval '1 hour'
  ),
  rec as (
    select p.athlete_id,
           count(*)::int as fights,
           count(*) filter (where p.winner is true)::int as wins,
           count(*) filter (where p.winner is false and exists (
             select 1 from public.espn_mma_fight_sides o
              where o.competition_id = p.competition_id and o.athlete_id = p.opponent_id and o.winner is true))::int as losses
      from prior_fresh p
     group by p.athlete_id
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
             'top_fmv_set_name', tf.set_name,
             'ufc_fights', coalesce(rc.fights, 0),
             'ufc_wins', coalesce(rc.wins, 0),
             'ufc_losses', coalesce(rc.losses, 0)
           ) as side,
           public.ufc_name_key(f.athlete_name) as k
      from fresh f
      left join per_fighter pf on pf.k = public.ufc_name_key(f.athlete_name)
      left join cheapest ch on ch.k = pf.k
      left join top_fmv tf on tf.k = pf.k
      left join rec rc on rc.athlete_id = f.athlete_id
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
