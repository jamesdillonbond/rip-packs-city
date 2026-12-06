-- audit_20261206_panini_pack_ev_tier_model_published_for_backtested_packs
--
-- anon-exec: unchanged (refresh_panini_pack_ev_tier_shadow) — CREATE OR REPLACE of the existing fn (base prosrc md5 29ebbee6d26c9613c29e7277f66d82a4); ACL preserved, verified has_function_privilege('anon') = false.
-- anon-exec: revoked (panini_pack_ev_pull_backtest) — new read-only fn; REVOKE FROM PUBLIC, anon, authenticated below.
--
-- STATUS: APPLIED 2026-12-06 ~2:15 PM PT (Trevor: "Go" / "I approve"). Applied as guarded catalog splices of the
-- live function and view; the function's prosrc md5 was asserted equal to this file's body
-- (bb2bbe9c6d17076ef2a55632a13d5805). ev_remaining_usd is KEPT but no longer computed (comment + NULLed): the
-- column removal needed a confirmation prompt that never reached Trevor, and the column is harmless.
--
-- 2026-12-06 ~2:05 PM PT (Claude Code cloud, attended). Trevor, on the three decisions of the first pull-ledger
-- backtest (docs/strategy/panini-pack-ev-strategy-2026-11-22.md section 0, 12-06): "Do it all".
--
-- 1. PUBLISH from the tier model, per pack, by an explicit approval row. New table panini_pack_ev_tier_publish;
--    panini_pack_ev_board gains a tier branch that wins over the remaining-pool model (which the backtest showed is
--    biased low wherever the catalogue is incomplete) and never over the guaranteed-contents or WC / WNBA models.
--    The branch needs: an approval row, the shadow's own gate_ok, a design EV and a typical pull, a run under 6 h old.
--    Seeded with WC Stickers 1058 (the only pack that passed: $9.41 vs realized ~$9.0-10.0 over ~4,100 opened packs).
-- 2. RETIRE the "remaining" view: ev_remaining_usd is no longer computed (kept, NULL, commented as retired). Packs are uniform random draws,
--    so the remaining pool has Panini's design mix; the column read uncatalogued sealed cards as ~0.
--    New column typical_usd: one card slot at its median card (tier shares x mint cap) x cards per pack.
-- 3. The gate is counted from PULLS (packs_remaining counts sales, not opens), and slow products get a per-tier test:
--    panini_pack_ev_pull_backtest() — read-only, on demand. It never publishes anything; publication stays an
--    explicit insert into panini_pack_ev_tier_publish.
--
-- REVERT: delete from panini_pack_ev_tier_publish (un-publishes at once, nothing else needed). Full revert: re-apply
-- the board view from 20261122180516, the function body from 20261122201452 + the 20261123022412 splice; then
-- typical_usd, panini_pack_ev_tier_publish and panini_pack_ev_pull_backtest() can be removed.

set local lock_timeout = '3s';

create table if not exists public.panini_pack_ev_tier_publish (
  pack_id     text primary key,
  approved_at timestamptz not null default now(),
  approved_by text not null,
  evidence    text not null
);
alter table public.panini_pack_ev_tier_publish enable row level security;
revoke all on public.panini_pack_ev_tier_publish from public, anon, authenticated;
grant all on public.panini_pack_ev_tier_publish to service_role;
comment on table public.panini_pack_ev_tier_publish is
  'Packs whose published EV comes from the tier-composition model (panini_pack_ev_tier_shadow.ev_design_usd). A row is an explicit approval after a pull-ledger backtest; without its row a pack is not published from the tier model.';

alter table public.panini_pack_ev_tier_shadow add column if not exists typical_usd numeric;
comment on column public.panini_pack_ev_tier_shadow.ev_remaining_usd is
  'RETIRED 2026-12-06: no longer computed. Packs are uniform random draws, so the remaining pool has the design mix; this view read uncatalogued sealed cards as ~0 and was biased low.';
update public.panini_pack_ev_tier_shadow set ev_remaining_usd = null where ev_remaining_usd is not null;

-- when-others-timeout-blind: intentional (the per-product handler swallows-and-continues, so it must stay bare; the outer handler names query_canceled)
create or replace function public.refresh_panini_pack_ev_tier_shadow()
 returns jsonb
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_started timestamptz := clock_timestamp();
  v_ps      integer;
  f         integer;
  i         integer;
  v_done    integer := 0;
  v_packs   integer := 0;
  v_errors  jsonb := '[]'::jsonb;
  v_val     jsonb;
  v_gate    boolean;
  v_n       integer;
  v_live    integer;
  v_players integer;
  v_priced  integer;
begin
  for v_ps in
    select x.product_set_id
      from (select s.product_set_id, min(sh.computed_at) as last
              from panini_pack_state s
              left join panini_pack_ev_tier_shadow sh on sh.pack_id = s.id
             where coalesce(s.packs_remaining, 0) > 0 and s.product_set_id is not null
               and jsonb_typeof(s.raw->'pack_config_info'->'rarity_distribution') = 'array'
             group by s.product_set_id) x
     order by x.last nulls first, x.product_set_id
  loop
    exit when clock_timestamp() - v_started > interval '80 seconds';
    begin
      drop table if exists _tc; drop table if exists _tu; drop table if exists _ty0; drop table if exists _tres;
      create temp table _tc as
        select e.id, e.player_name as p, e.parallel as q, e.rarity_label as tier, coalesce(e.mint_cap, 0) as mc,
               coalesce(e.still_in_packs, 0) as still,
               case when e.serial_low_ask_usd > 0 and fs.fmv_usd > e.serial_low_ask_usd then e.serial_low_ask_usd else fs.fmv_usd end::float8 as price
          from panini_editions e
          left join lateral (select x.fmv_usd from panini_fmv_snapshots x where x.edition_id = e.id order by x.computed_at desc limit 1) fs on true
         where e.product_set_id = v_ps and e.player_name is not null and e.parallel is not null;
      create temp table _tu as select distinct p from _tc;
      create temp table _ty0 as select p, q, ln(price) as y, price, abs(hashtext(id)) % 5 as fold from _tc where price > 0;
      create temp table _tres (q text, fold int, pred float8, obs float8, n int);
      select count(*) into v_players from _tu;
      select count(*) into v_priced from _ty0;

      foreach f in array array[0, 1, 2, 3, 4, -1] loop
        drop table if exists _ty; drop table if exists _ta; drop table if exists _tb; drop table if exists _td; drop table if exists _tcell;
        create temp table _ty as select p, q, y, price, (fold = f) as hold from _ty0;
        create temp table _tb as select q, avg(y) as b from _ty where not hold group by q;
        create temp table _ta as select distinct p, 0::float8 as a from _ty;
        for i in 1..20 loop
          update _ta set a = s.v from (select y.p, avg(y.y - b.b) as v from _ty y join _tb b using (q) where not y.hold group by y.p) s where _ta.p = s.p;
          update _tb set b = s.v from (select y.q, avg(y.y - a.a) as v from _ty y join _ta a using (p) where not y.hold group by y.q) s where _tb.q = s.q;
        end loop;
        create temp table _td as
          select u.p, coalesce(x.dec, 1) as dec from _tu u
          left join (select a.p, ntile(10) over (order by a.a) as dec from _ta a
                      where exists (select 1 from _ty y where y.p = a.p and not y.hold)) x using (p);
        create temp table _tcell as
          select y.q, d.dec, avg(y.price) as m from _ty y join _td d using (p) where not y.hold group by y.q, d.dec;
        if f >= 0 then
          insert into _tres
          select y.q, f,
                 sum(coalesce(c.m, (select avg(c2.m) from _tcell c2 where c2.q = y.q and abs(c2.dec - d.dec) = 1),
                                   (select avg(c3.m) from _tcell c3 where c3.q = y.q))),
                 sum(y.price), count(*)
            from _ty y join _td d using (p) left join _tcell c on c.q = y.q and c.dec = d.dec
           where y.hold group by y.q;
        end if;
      end loop;

      -- validation: pooled holdout per parallel, with its tier's catalogue coverage
      with par as (
        select r.q, sum(r.n) as n, sum(r.pred) / nullif(sum(r.obs), 0) as ratio,
               (select min(c.tier) from _tc c where c.q = r.q) as tier
          from _tres r group by r.q
      ), cov as (
        select d->>'rarity' as tier, max((d->>'unique_pskus')::numeric) as pskus
          from panini_pack_state s, jsonb_array_elements(s.raw->'pack_config_info'->'rarity_distribution') d
         where s.product_set_id = v_ps and coalesce(s.packs_remaining, 0) > 0
           and jsonb_typeof(s.raw->'pack_config_info'->'rarity_distribution') = 'array'
         group by 1
      ), j as (
        select par.*, (select count(*) from _tc c where c.tier = par.tier)::numeric / nullif(cov.pskus, 0) as coverage
          from par left join cov on cov.tier = par.tier
      )
      select jsonb_agg(jsonb_build_object('parallel', j.q, 'tier', j.tier, 'holdout_n', j.n,
                         'pred_over_obs', round(j.ratio::numeric, 3), 'tier_coverage', round(j.coverage, 3)) order by j.tier, j.q),
             coalesce(bool_and(case when j.coverage >= 0.9 then j.ratio between 0.9 and 1.1
                                    when j.n >= 30 then j.ratio between 0.67 and 1.5
                                    else true end), false)
        into v_val, v_gate
        from j;

      select count(*) into v_live from panini_pack_state s
       where s.product_set_id = v_ps and coalesce(s.packs_remaining, 0) > 0;

      with pk as (
        select s.id, s.cards_per_pack as cpp, s.packs_remaining as rem, s.raw->'pack_config_info'->'rarity_distribution' as rd
          from panini_pack_state s
         where s.product_set_id = v_ps and coalesce(s.packs_remaining, 0) > 0
           and jsonb_typeof(s.raw->'pack_config_info'->'rarity_distribution') = 'array'
      ), tiers as (
        select pk.id, pk.cpp, pk.rem, d->>'rarity' as tier, nullif(d->>'percentage', '')::numeric as pct,
               nullif(d->>'unique_pskus', '')::int as pskus,
               coalesce(nullif(d->>'min_end_seq', '')::int, 0) as lo, coalesce(nullif(d->>'max_end_seq', '')::int, 2147483647) as hi
          from pk, jsonb_array_elements(pk.rd) d
      ), pred as (
        select u.p, tp.q,
               coalesce(c.m, (select avg(c2.m) from _tcell c2 where c2.q = tp.q and abs(c2.dec - d.dec) = 1),
                        (select avg(c3.m) from _tcell c3 where c3.q = tp.q)) as v
          from (select distinct q from _tc) tp cross join _tu u
          join _td d on d.p = u.p
          left join _tcell c on c.q = tp.q and c.dec = d.dec
      ), cat as (
        select t.id, t.tier, count(c.id) as ncat, count(c.price) as npriced,
               sum(c.mc) as cmc, sum(c.mc * coalesce(c.price, pr.v)) as cval,
               sum(c.still) as cstill, sum(c.still * coalesce(c.price, pr.v)) as sval
          from tiers t
          left join _tc c on c.tier = t.tier and (c.mc = 0 or c.mc between t.lo and t.hi)
          left join pred pr on pr.p = c.p and pr.q = c.q
         group by t.id, t.tier
      ), tpar as (
        select t.id, t.tier, c.q, avg(c.mc) as mc from tiers t join _tc c on c.tier = t.tier and (c.mc = 0 or c.mc between t.lo and t.hi) group by t.id, t.tier, c.q
      ), cand as (
        select tp.id, tp.tier, avg(pr.v) as ev_m, avg(tp.mc) as mc_m, count(*) as ncand
          from tpar tp join pred pr on pr.q = tp.q
         where not exists (select 1 from _tc c where c.q = tp.q and c.p = pr.p)
         group by tp.id, tp.tier
      ), tt as (
        select t.*, ca.ncat, ca.npriced, ca.cmc, ca.cval, ca.cstill, ca.sval,
               greatest(coalesce(t.pskus, 0) - ca.ncat, 0) as m, cd.ev_m, cd.mc_m, cd.ncand,
               (ca.cval + greatest(coalesce(t.pskus, 0) - ca.ncat, 0) * coalesce(cd.mc_m, 0) * coalesce(cd.ev_m, 0))
                 / nullif(ca.cmc + greatest(coalesce(t.pskus, 0) - ca.ncat, 0) * coalesce(cd.mc_m, 0), 0) as e,
               ca.cval / nullif(ca.cmc, 0) as e_cat
          from tiers t join cat ca using (id, tier) left join cand cd using (id, tier)
      ), agg as (
        select tt.id, max(tt.cpp) as cpp, max(tt.rem) as rem,
               max(tt.cpp) * sum(tt.pct * tt.e) / nullif(sum(tt.pct) filter (where tt.e is not null), 0) as ev_design,
               max(tt.cpp) * sum(tt.pct * tt.e_cat) / nullif(sum(tt.pct) filter (where tt.e_cat is not null), 0) as ev_cat,
               bool_or(tt.e is null and coalesce(tt.pct, 0) >= 0.1) as tier_unpriced,
               bool_or(tt.ncat > coalesce(tt.pskus, 0) * 1.05) as overmatched,
               jsonb_agg(jsonb_build_object('tier', tt.tier, 'pct', tt.pct, 'distinct_cards', tt.pskus, 'catalogued', tt.ncat,
                           'priced', tt.npriced, 'missing', tt.m, 'candidates', tt.ncand,
                           'e_usd', round(tt.e::numeric, 2), 'e_catalogued_usd', round(tt.e_cat::numeric, 2),
                           'missing_e_usd', round(tt.ev_m::numeric, 2), 'still', tt.cstill) order by tt.pct desc nulls last) as tiers
          from tt group by tt.id
      ), typ as (
        -- typical pull: the median card of one slot, drawn by Panini's tier shares and, inside a tier, by mint cap
        select x.id, min(x.v) filter (where x.cum >= 0.5 * x.tot) as med
          from (select tt.id, coalesce(c.price, pr.v) as v,
                       sum(tt.pct * c.mc / tt.cmc) over (partition by tt.id order by coalesce(c.price, pr.v), c.id) as cum,
                       sum(tt.pct * c.mc / tt.cmc) over (partition by tt.id) as tot
                  from tt
                  join _tc c on c.tier = tt.tier and c.mc between tt.lo and tt.hi
                  left join pred pr on pr.p = c.p and pr.q = c.q
                 where tt.cmc > 0 and c.mc > 0 and tt.pct > 0 and coalesce(c.price, pr.v) is not null) x
         group by x.id
      )
      insert into panini_pack_ev_tier_shadow as t (pack_id, product_set_id, cards_per_pack, packs_remaining, ev_design_usd,
             ev_catalogued_usd, typical_usd, published_ev_usd, published_is_floor, tiers, validation, gate_ok,
             players, priced_editions, model_note, computed_at)
      select a.id, v_ps, a.cpp, a.rem,
             case when a.tier_unpriced then null else round(a.ev_design::numeric, 2) end,
             round(a.ev_cat::numeric, 2),
             case when a.tier_unpriced then null else round((a.cpp * ty.med)::numeric, 2) end,
             b.actual_ev_usd, b.ev_is_floor, a.tiers, v_val, v_gate and not a.overmatched and not a.tier_unpriced, v_players, v_priced,
             'tier-composition model · design mix (Panini rarity_distribution) · published only for packs in panini_pack_ev_tier_publish' ||
               case when a.tier_unpriced then ' · a tier with >= 0.1 % of cards has no priced or predictable card' else '' end ||
               case when a.overmatched then ' · a tier matches more catalogued cards than Panini lists (its serial range cannot separate this pack''s parallels)' else '' end ||
               case when v_live > 1 then ' · ' || v_live || ' live packs share this product' else '' end,
             now()
        from agg a left join typ ty using (id)
        left join panini_pack_ev_board b on b.id = a.id
      on conflict (pack_id) do update set product_set_id = excluded.product_set_id, cards_per_pack = excluded.cards_per_pack,
             packs_remaining = excluded.packs_remaining, ev_design_usd = excluded.ev_design_usd,
             ev_catalogued_usd = excluded.ev_catalogued_usd, typical_usd = excluded.typical_usd,
             published_ev_usd = excluded.published_ev_usd, published_is_floor = excluded.published_is_floor,
             tiers = excluded.tiers, validation = excluded.validation, gate_ok = excluded.gate_ok,
             players = excluded.players, priced_editions = excluded.priced_editions,
             model_note = excluded.model_note, computed_at = excluded.computed_at;
      get diagnostics v_n = row_count;
      v_packs := v_packs + v_n;
      v_done := v_done + 1;
    exception when others then
      v_errors := v_errors || jsonb_build_object('product_set_id', v_ps, 'error', sqlerrm);
    end;
  end loop;

  perform public.log_pipeline_run('panini-pack-ev-tier-shadow', jsonb_array_length(v_errors) = 0,
    jsonb_build_object('products', v_done, 'packs_written', v_packs, 'upserted', v_packs, 'errors', jsonb_array_length(v_errors),
                       'error_sample', v_errors -> 0, 'ms', round(extract(epoch from clock_timestamp() - v_started) * 1000)));
  return jsonb_build_object('ok', jsonb_array_length(v_errors) = 0, 'products', v_done, 'packs', v_packs, 'errors', v_errors);
exception when query_canceled or others then
  perform public.log_pipeline_run('panini-pack-ev-tier-shadow', false, jsonb_build_object('error', sqlerrm, 'products', v_done));
  return jsonb_build_object('ok', false, 'error', sqlerrm);
end;
$function$;

create or replace view public.panini_pack_ev_board with (security_invoker = on) as
 SELECT p.id,
    p.collection_id,
    p.pack_type,
    COALESCE(p.floor_usd, p.avg_sale_usd) AS pack_cost_usd,
    p.floor_usd,
    p.avg_sale_usd,
    p.recent_sale_usd,
    p.cards_per_pack,
    p.packs_total,
    p.packs_remaining,
        CASE
            WHEN COALESCE(p.packs_total, 0) > 0 THEN round((p.packs_total - COALESCE(p.packs_remaining, p.packs_total))::numeric / p.packs_total::numeric * 100::numeric, 1)
            ELSE NULL::numeric
        END AS packs_ripped_pct,
        CASE
            WHEN fw.withheld THEN NULL::numeric
            WHEN p.model_set_id = 2332 THEN
            CASE
                WHEN p.pack_type = 'fotl'::text THEN m.fotl_actual_ev
                ELSE m.hobby_actual_ev
            END
            WHEN p.model_set_id = 2420 AND p.pack_type = 'fotl'::text AND s.fotl_modeled THEN s.fotl_actual_ev
            WHEN p.model_set_id = 2420 AND p.pack_type IS DISTINCT FROM 'fotl'::text AND s.hobby_modeled THEN s.hobby_actual_ev
            WHEN p.model_set_id IS NULL AND g.ev_modeled IS TRUE AND g.computed_at > (now() - '06:00:00'::interval) THEN g.actual_ev_usd
            WHEN ut.use_tier THEN sh.ev_design_usd
            WHEN up.use_pool THEN pl.actual_ev_usd
            ELSE NULL::numeric
        END AS actual_ev_usd,
        CASE
            WHEN fw.withheld THEN NULL::double precision
            WHEN p.model_set_id = 2332 THEN
            CASE
                WHEN p.pack_type = 'fotl'::text THEN m.fotl_typical_ev
                ELSE m.hobby_typical_ev
            END
            WHEN p.model_set_id = 2420 AND p.pack_type = 'fotl'::text AND s.fotl_modeled THEN s.fotl_typical_ev::double precision
            WHEN p.model_set_id = 2420 AND p.pack_type IS DISTINCT FROM 'fotl'::text AND s.hobby_modeled THEN s.hobby_typical_ev::double precision
            WHEN p.model_set_id IS NULL AND g.ev_modeled IS TRUE AND g.computed_at > (now() - '06:00:00'::interval) THEN g.typical_ev_usd::double precision
            WHEN ut.use_tier THEN sh.typical_usd::double precision
            WHEN up.use_pool THEN pl.typical_ev_usd::double precision
            ELSE NULL::double precision
        END AS typical_ev_usd,
        CASE
            WHEN fw.withheld THEN NULL::numeric
            WHEN p.model_set_id = 2332 THEN m.silver_ev
            WHEN p.model_set_id = 2420 AND
            CASE
                WHEN p.pack_type = 'fotl'::text THEN s.fotl_modeled
                ELSE s.hobby_modeled
            END THEN s.silver_ev
            ELSE NULL::numeric
        END AS silver_ev,
        CASE
            WHEN fw.withheld THEN NULL::numeric
            WHEN p.model_set_id = 2332 THEN m.base_parallel_ev
            WHEN p.model_set_id = 2420 AND
            CASE
                WHEN p.pack_type = 'fotl'::text THEN s.fotl_modeled
                ELSE s.hobby_modeled
            END THEN s.base_parallel_ev
            ELSE NULL::numeric
        END AS base_parallel_ev,
        CASE
            WHEN fw.withheld THEN NULL::numeric
            WHEN p.model_set_id = 2332 THEN m.insert_ev
            WHEN p.model_set_id = 2420 AND
            CASE
                WHEN p.pack_type = 'fotl'::text THEN s.fotl_modeled
                ELSE s.hobby_modeled
            END THEN s.insert_ev
            ELSE NULL::numeric
        END AS insert_ev,
        CASE
            WHEN fw.withheld THEN NULL::numeric
            WHEN p.model_set_id = 2332 AND p.pack_type = 'fotl'::text THEN m.fotl_exclusive_ev
            WHEN p.model_set_id = 2420 AND p.pack_type = 'fotl'::text AND s.fotl_modeled THEN s.fotl_exclusive_ev
            ELSE NULL::numeric
        END AS fotl_exclusive_ev,
        CASE
            WHEN fw.withheld THEN ((('not modeled · only '::text || COALESCE(round(fi.fotl_indexed), 0::numeric)) || ' of the '::text) || p.packs_remaining) || ' FOTL-exclusive cards still in these packs are indexed — Panini shows a card only once it has been listed for sale, so the exclusive slot would be priced from an unrepresentative part of its supply; EV is withheld, not zero'::text
            WHEN p.model_set_id = 2332 THEN m.model_note
            WHEN p.model_set_id = 2420 AND
            CASE
                WHEN p.pack_type = 'fotl'::text THEN s.fotl_modeled
                ELSE s.hobby_modeled
            END THEN s.model_note
            WHEN p.model_set_id = 2420 THEN 'not modeled yet · the sales model for this product needs >=10 sales in every card family of this pack and a fit under 6 hours old; EV is withheld, not zero'::text
            WHEN ut.use_tier THEN 'panini-pack-ev-tier-1.0 · Panini''s published rarity mix x the mean card price of each rarity tier · each card at its current price capped at its lowest live ask · includes an estimate for cards nobody has listed yet (priced from the same player''s other cards and the same parallel''s listed cards) · typical = one card slot at its median card x cards per pack · '::text || tp.evidence
            WHEN up.use_pool THEN pl.model_note
            WHEN g.model_note IS NOT NULL AND g.computed_at <= (now() - '06:00:00'::interval) THEN 'not modeled · the guaranteed-contents model has not refreshed in 6 hours; EV is withheld, not zero'::text
            WHEN g.model_note IS NOT NULL THEN g.model_note
            WHEN p.product_set_id = ANY (ARRAY[2332, 2420]) THEN 'not modeled · the EV model covers this product''s standard Hobby and FOTL packs only; this pack''s contents and odds differ; EV is withheld, not zero'::text
            ELSE 'not modeled · no pack-EV model exists for this product yet (card prices for it are not collected); EV is withheld, not zero'::text
        END AS model_note,
        CASE
            WHEN fw.withheld THEN NULL::numeric
            WHEN p.model_set_id = 2332 AND COALESCE(p.floor_usd, p.avg_sale_usd) > 0::numeric THEN round(
            CASE
                WHEN p.pack_type = 'fotl'::text THEN m.fotl_actual_ev
                ELSE m.hobby_actual_ev
            END - COALESCE(p.floor_usd, p.avg_sale_usd))
            WHEN p.model_set_id = 2420 AND COALESCE(p.floor_usd, p.avg_sale_usd, p.price_usd) > 0::numeric AND
            CASE
                WHEN p.pack_type = 'fotl'::text THEN s.fotl_modeled
                ELSE s.hobby_modeled
            END THEN round(
            CASE
                WHEN p.pack_type = 'fotl'::text THEN s.fotl_actual_ev
                ELSE s.hobby_actual_ev
            END - COALESCE(p.floor_usd, p.avg_sale_usd, p.price_usd))
            WHEN p.model_set_id IS NULL AND g.ev_modeled IS TRUE AND g.computed_at > (now() - '06:00:00'::interval) AND COALESCE(p.floor_usd, p.avg_sale_usd) > 0::numeric THEN round(g.actual_ev_usd - COALESCE(p.floor_usd, p.avg_sale_usd))
            WHEN ut.use_tier AND COALESCE(p.floor_usd, p.avg_sale_usd) > 0::numeric THEN round(sh.ev_design_usd - COALESCE(p.floor_usd, p.avg_sale_usd))
            WHEN up.use_pool AND COALESCE(p.floor_usd, p.avg_sale_usd) > 0::numeric THEN round(pl.actual_ev_usd - COALESCE(p.floor_usd, p.avg_sale_usd))
            ELSE NULL::numeric
        END AS net_rip_edge_usd,
    p.updated_at,
    p.product_name,
    p.sport,
    p.product_set_id,
    NOT fw.withheld AND ((p.model_set_id = 2332) IS TRUE OR p.model_set_id = 2420 AND
        CASE
            WHEN p.pack_type = 'fotl'::text THEN s.fotl_modeled
            ELSE s.hobby_modeled
        END IS TRUE OR p.model_set_id IS NULL AND g.ev_modeled IS TRUE AND g.computed_at > (now() - '06:00:00'::interval) OR up.use_pool OR ut.use_tier) AS ev_modeled,
        CASE
            WHEN NOT fw.withheld AND ps.ok AND ps.computed_at > (now() - '03:00:00'::interval) AND (p.model_set_id IS NOT NULL OR up.use_pool) THEN ps.median_pull_usd
            ELSE NULL::numeric
        END AS sim_median_pull_usd,
        CASE
            WHEN NOT fw.withheld AND ps.ok AND ps.computed_at > (now() - '03:00:00'::interval) AND (p.model_set_id IS NOT NULL OR up.use_pool) THEN ps.p_beat_cost
            ELSE NULL::numeric
        END AS sim_p_beat_cost,
        CASE
            WHEN NOT fw.withheld AND ps.ok AND ps.computed_at > (now() - '03:00:00'::interval) AND (p.model_set_id IS NOT NULL OR up.use_pool) THEN ps.cost_usd
            ELSE NULL::numeric
        END AS sim_cost_usd,
        CASE
            WHEN NOT fw.withheld AND ps.ok AND ps.computed_at > (now() - '03:00:00'::interval) AND (p.model_set_id IS NOT NULL OR up.use_pool) THEN ps.computed_at
            ELSE NULL::timestamp with time zone
        END AS sim_computed_at,
    up.use_pool AND COALESCE(pl.ev_is_floor, true) AS ev_is_floor
   FROM ( SELECT ps_1.id,
            ps_1.collection_id,
            ps_1.pack_type,
            ps_1.price_usd,
            ps_1.cards_per_pack,
            ps_1.packs_total,
            ps_1.packs_remaining,
            ps_1.gross_ev_usd,
            ps_1.net_ev_usd,
            ps_1.updated_at,
            ps_1.floor_usd,
            ps_1.avg_sale_usd,
            ps_1.recent_sale_usd,
            ps_1.top_sale_usd,
            ps_1.raw,
            ps_1.product_name,
            ps_1.sport,
            ps_1.product_set_id,
            ps_1.page_url,
                CASE
                    WHEN ps_1.product_set_id = 2332 AND (ps_1.id = ANY (ARRAY['1038'::text, '1039'::text])) THEN 2332
                    WHEN ps_1.product_set_id = 2420 AND (ps_1.id = ANY (ARRAY['1055'::text, '1056'::text])) THEN 2420
                    ELSE NULL::integer
                END AS model_set_id
           FROM panini_pack_state ps_1) p
     CROSS JOIN panini_pack_ev_model m
     CROSS JOIN LATERAL ( SELECT CASE WHEN p.model_set_id = 2332 THEN m.fotl_remain_indexed::numeric
                                      WHEN p.model_set_id = 2420 THEN (SELECT f.remain::numeric FROM panini_pack_ev_sales_families f WHERE f.product_set_id = 2420 AND f.fam = 'fotl')
                                 END AS fotl_indexed) fi
     CROSS JOIN LATERAL ( SELECT p.model_set_id IS NOT NULL AND p.pack_type = 'fotl'::text AND NOT COALESCE(fi.fotl_indexed >= (0.9 * p.packs_remaining::numeric), false) AS withheld) fw
     LEFT JOIN panini_pack_ev_model_wnba_2026_sales s ON s.product_set_id = p.model_set_id
     LEFT JOIN mv_panini_pack_ev_guaranteed g ON g.pack_id = p.id AND p.model_set_id IS NULL
     LEFT JOIN panini_pack_ev_pool pl ON pl.pack_id = p.id AND p.model_set_id IS NULL
     LEFT JOIN panini_pack_ev_tier_publish tp ON tp.pack_id = p.id
     LEFT JOIN panini_pack_ev_tier_shadow sh ON sh.pack_id = p.id AND p.model_set_id IS NULL
     CROSS JOIN LATERAL ( SELECT p.model_set_id IS NULL
                AND NOT (g.ev_modeled IS TRUE AND g.computed_at > (now() - '06:00:00'::interval))
                AND tp.pack_id IS NOT NULL
                AND sh.gate_ok IS TRUE
                AND sh.ev_design_usd IS NOT NULL
                AND sh.typical_usd IS NOT NULL
                AND sh.computed_at > (now() - '06:00:00'::interval) AS use_tier) ut
     CROSS JOIN LATERAL ( SELECT p.model_set_id IS NULL
                AND NOT (g.ev_modeled IS TRUE AND g.computed_at > (now() - '06:00:00'::interval))
                AND NOT ut.use_tier
                AND COALESCE(pl.modeled, false)
                AND pl.computed_at > (now() - '06:00:00'::interval) AS use_pool) up
     LEFT JOIN panini_pack_ev_sim ps ON ps.pack_id = p.id;
alter view public.panini_pack_ev_board set (security_invoker = on);

insert into public.panini_pack_ev_tier_publish (pack_id, approved_by, evidence)
values ('1058', 'Trevor 2026-12-06 ("Do it all")', 'backtested 2026-12-06 against ~4,100 opened packs (within 15 %)')
on conflict (pack_id) do nothing;

-- Pull-ledger backtest, per live pack with a rarity_distribution. Read-only.
--   pulls            = drop in still_in_packs between a card's first and last ledger reading (increases ignored)
--   realized / expected per pulled card, per tier = the pulled cards' mean price vs the mean price of the same
--     catalogued cards weighted by what was still in packs at the first reading (a uniform draw's expectation);
--     prices as the models price: latest FMV capped at the lowest live ask
--   per pack = cards_per_pack x sum over tiers of (Panini share x catalogued coverage) x that tier's mean
--   opened_packs_est = pulls / (cards_per_pack x sum(Panini share x coverage)) — from pulls, never packs_remaining
--   passes = at least 500 pulled cards, at least 30 in every tier that is >= 1 % of expected catalogued pulls,
--     and realized within 15 % of expected. It tests the CATALOGUED part of the tier model only.
--   live_packs_on_product > 1 means the cards are shared across packs, so the row is a pooled read.
create or replace function public.panini_pack_ev_pull_backtest()
 returns table (pack_id text, product_set_id integer, live_packs_on_product integer, cards_per_pack integer,
                pulls bigint, opened_packs_est numeric, realized_usd_per_pack numeric, expected_usd_per_pack numeric,
                realized_over_expected numeric, min_tier_pulls bigint, passes boolean, tiers jsonb)
 language sql
 stable
 set search_path to 'public', 'pg_temp'
as $function$
  with pk as materialized (
    select s.id, s.product_set_id as ps, s.cards_per_pack as cpp, s.raw->'pack_config_info'->'rarity_distribution' as rd,
           count(*) over (partition by s.product_set_id)::int as live
      from panini_pack_state s
     where coalesce(s.packs_remaining, 0) > 0 and s.product_set_id is not null and s.cards_per_pack > 0
       and jsonb_typeof(s.raw->'pack_config_info'->'rarity_distribution') = 'array'
  ), tiers as materialized (
    select pk.id, pk.ps, pk.cpp, pk.live, d->>'rarity' as tier, nullif(d->>'percentage', '')::numeric / 100 as share,
           nullif(d->>'unique_pskus', '')::numeric as pskus,
           coalesce(nullif(d->>'min_end_seq', '')::int, 0) as lo, coalesce(nullif(d->>'max_end_seq', '')::int, 2147483647) as hi
      from pk, jsonb_array_elements(pk.rd) d
  ), ob as materialized (
    select e.id as edition_id, e.product_set_id as ps, e.rarity_label as tier, e.mint_cap as mc, e.serial_low_ask_usd as ask,
           x.s1, greatest(x.s1 - x.s2, 0) as dropped
      from panini_editions e
      join (select o.external_id,
                   (array_agg(o.still_in_packs order by o.observed_at))[1] as s1,
                   (array_agg(o.still_in_packs order by o.observed_at desc))[1] as s2
              from panini_edition_supply_obs o group by o.external_id having count(*) >= 2) x on x.external_id = e.external_id
     where e.product_set_id in (select ps from pk) and e.mint_cap > 0
  ), pr as materialized (
    select ob.*, (select case when ob.ask > 0 and fs.fmv_usd > ob.ask then ob.ask else fs.fmv_usd end
                    from panini_fmv_snapshots fs where fs.edition_id = ob.edition_id order by fs.computed_at desc limit 1)::numeric as price
      from ob where ob.s1 > 0
  ), cat as materialized (
    select e.product_set_id as ps, e.rarity_label as tier, e.mint_cap as mc, count(*) as n
      from panini_editions e
     where e.product_set_id in (select ps from pk) and e.mint_cap > 0
     group by 1, 2, 3
  ), cov as (
    select t.id, t.tier, least(coalesce(sum(c.n), 0) / nullif(t.pskus, 0), 1) as coverage
      from tiers t left join cat c on c.ps = t.ps and c.tier = t.tier and c.mc between t.lo and t.hi
     group by t.id, t.tier, t.pskus
  ), pt as (
    select t.id, t.ps, t.cpp, t.live, t.tier, t.share,
           (select cv.coverage from cov cv where cv.id = t.id and cv.tier = t.tier) as coverage,
           coalesce(sum(p.dropped), 0)::bigint as pulls,
           sum(p.dropped * p.price) / nullif(sum(p.dropped) filter (where p.price is not null), 0) as realized,
           sum(p.s1 * p.price) / nullif(sum(p.s1) filter (where p.price is not null), 0) as expected
      from tiers t
      left join pr p on p.ps = t.ps and p.tier = t.tier and p.mc between t.lo and t.hi
     group by t.id, t.ps, t.cpp, t.live, t.tier, t.share, t.pskus
  ), agg as (
    select pt.id, pt.ps, pt.live, pt.cpp, sum(pt.pulls)::bigint as pulls,
           sum(pt.share * pt.coverage) filter (where pt.expected is not null) as w,
           sum(pt.share * pt.coverage * pt.realized) filter (where pt.realized is not null and pt.expected is not null) as r,
           sum(pt.share * pt.coverage * pt.expected) filter (where pt.realized is not null and pt.expected is not null) as x,
           jsonb_agg(jsonb_build_object('tier', pt.tier, 'share', pt.share, 'coverage', round(pt.coverage, 3), 'pulls', pt.pulls,
                       'realized_usd_per_pull', round(pt.realized, 2), 'expected_usd_per_pull', round(pt.expected, 2))
                     order by pt.share desc nulls last) as tiers
      from pt group by pt.id, pt.ps, pt.live, pt.cpp
  ), mn as (
    select pt.id, min(pt.pulls) as min_pulls
      from pt join agg a using (id)
     where pt.expected is not null and pt.share * pt.coverage >= 0.01 * a.w
     group by pt.id
  )
  select a.id, a.ps, a.live, a.cpp, a.pulls,
         round(a.pulls / nullif(a.cpp * a.w, 0)) as opened_packs_est,
         round(a.cpp * a.r, 2), round(a.cpp * a.x, 2), round(a.r / nullif(a.x, 0), 3),
         mn.min_pulls,
         coalesce(a.pulls >= 500 and mn.min_pulls >= 30 and a.r / nullif(a.x, 0) between 0.85 and 1.15, false),
         a.tiers
    from agg a left join mn using (id)
   order by a.pulls desc, a.id
$function$;
revoke execute on function public.panini_pack_ev_pull_backtest() from public, anon, authenticated;
grant execute on function public.panini_pack_ev_pull_backtest() to postgres, service_role;
