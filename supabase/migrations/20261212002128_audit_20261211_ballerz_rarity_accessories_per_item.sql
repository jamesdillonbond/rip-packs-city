-- audit_20261211_ballerz_rarity_accessories_per_item
--
-- Follow-up to audit_20261211_ballerz_trait_rarity, same session. Gaia stores a Baller's
-- accessories as ONE comma-joined string ("Armband, Headband, 3D Glasses"): 74 distinct strings,
-- one of them held by a single Baller. Scored as one trait, that string decided the top of the
-- ranking on its own (ranks 1-3 scored ~10,000, rank 4 ~3,400 — every one a one-off combination).
-- A collector reads accessories one by one, so each accessory now scores on its own
-- (N / Ballerz wearing it, "None" included), plus how many accessories a Baller wears as one more
-- trait. Split on commas only: 58 Ballerz carry "Armband Headband" with no comma — that is the
-- string on chain and it is scored as written.
--
-- anon-exec: unchanged (refresh_ballerz_rarity) — CREATE OR REPLACE of the fn created minutes earlier in 20261212002100; ACL preserved, verified has_function_privilege('anon', oid, 'EXECUTE') = false on 2026-12-11.
-- Revert: re-apply refresh_ballerz_rarity from 20261212002100_audit_20261211_ballerz_trait_rarity.sql, then select public.refresh_ballerz_rarity();

create or replace function public.refresh_ballerz_rarity()
returns integer
language sql
volatile
set search_path = public, pg_temp
as $$
  with b as (
    select template_id, team, role, body, hair, jersey, accessories,
           array(select trim(a) from unnest(string_to_array(coalesce(accessories, 'None'), ',')) a where trim(a) <> '') as acc
    from ballerz_templates where minted > 0
  ), n as (select count(*)::numeric as n from b),
  b2 as (
    select b.*, case when b.acc = array['None'] then 0 else cardinality(b.acc) end as acc_n from b
  ),
  item as (
    select trim(a) as item, count(*)::numeric as c
    from b, unnest(b.acc) a group by 1
  ),
  acc_score as (
    select b.template_id, sum((select n from n) / i.c) as s
    from b, unnest(b.acc) a join item i on i.item = trim(a)
    group by b.template_id
  ),
  s as (
    select b2.template_id,
           round(
             (select n from n) / count(*) over (partition by b2.team)
           + (select n from n) / count(*) over (partition by b2.role)
           + (select n from n) / count(*) over (partition by b2.body)
           + (select n from n) / count(*) over (partition by b2.hair)
           + (select n from n) / count(*) over (partition by b2.jersey)
           + (select n from n) / count(*) over (partition by b2.acc_n)
           + coalesce((select a.s from acc_score a where a.template_id = b2.template_id), 0), 2) as score
    from b2
  ), r as (
    select template_id, score, rank() over (order by score desc) as rnk from s
  ), upd as (
    update ballerz_templates t
       set rarity_score = r.score, rarity_rank = r.rnk
      from r
     where t.template_id = r.template_id
       and (t.rarity_score is distinct from r.score or t.rarity_rank is distinct from r.rnk)
    returning 1
  ), clr as (
    update ballerz_templates t
       set rarity_score = null, rarity_rank = null
     where t.minted is distinct from null and t.minted <= 0
       and (t.rarity_score is not null or t.rarity_rank is not null)
    returning 1
  )
  select ((select count(*) from upd) + (select count(*) from clr))::integer
$$;

select public.refresh_ballerz_rarity();
