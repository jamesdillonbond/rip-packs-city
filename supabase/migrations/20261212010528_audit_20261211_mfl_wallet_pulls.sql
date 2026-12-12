-- audit_20261211_mfl_wallet_pulls
--
-- MFL binder: "Packs this wallet opened" (2026-12-11). Top Shot's binder has a Packs tab
-- (Sealed / Opened / Sold); MFL's had none. One call per binder view returns, for one wallet over
-- p_days (1–365):
--   opened             Packs this wallet opened (mfl_pack_opens.opener)
--   by_pack            those openings by Pack type (template from mfl_pack_mints — the Pack is burned
--                      at opening, so its own row is often never read)
--   players_delivered  Players MFL's distribution account (0xff8d2bbed8164db0) sent this wallet in
--                      the window — Pack openings AND any other delivery from that account (rewards),
--                      so the page says "delivered", not "pulled from these Packs"
--   rated              how many of those RPC has read a rating for
--   best               the 10 highest-rated of them (name, rating, positions)
-- Measured 12-11 on the busiest opener in 90 days (768 openings, 781 Players): 6,235 buffers,
-- 1.4 s cold (IO-bound; index paths on opener, to_address, mint and flow_items keys).
-- The caller passes a lowercase 0x + 16 hex address; anything else returns zeros.
--
-- anon-exec: revoked (get_mfl_wallet_pulls) — service_role only, like every other flow_items reader.
-- Revert: drop function public.get_mfl_wallet_pulls(text, integer);

create or replace function public.get_mfl_wallet_pulls(p_address text, p_days integer default 90)
returns jsonb
language sql
stable
set search_path = public
as $$
  with w as (
    select now() - make_interval(days => greatest(1, least(coalesce(p_days, 90), 365))) as since,
           greatest(1, least(coalesce(p_days, 90), 365)) as days
  ), o as (
    select p.pack_id, m.template_id
    from mfl_pack_opens p
    cross join w
    left join mfl_pack_mints m on m.pack_id = p.pack_id
    where p.opener = p_address and p.opened_at >= w.since
  ), d as (
    select unnest(x.player_ids) as pid
    from mfl_player_deliveries x
    cross join w
    where x.to_address = p_address and x.from_address = '0xff8d2bbed8164db0' and x.delivered_at >= w.since
  ), rated as (
    select f.nft_id, f.name, f.overall, f.positions
    from d
    join flow_items f on f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.nft_id = d.pid
    where f.overall is not null
  )
  select jsonb_build_object(
    'days', (select days from w),
    'opened', (select count(*) from o),
    'by_pack', coalesce((select jsonb_agg(jsonb_build_object('template_id', x.template_id, 'name', x.name, 'opened', x.n) order by x.n desc, x.template_id)
                         from (select o.template_id, t.name, count(*) as n from o left join mfl_pack_templates t on t.id = o.template_id group by 1, 2) x), '[]'::jsonb),
    'players_delivered', (select count(*) from d),
    'rated', (select count(*) from rated),
    'best', coalesce((select jsonb_agg(jsonb_build_object('nft_id', b.nft_id, 'name', b.name, 'overall', b.overall, 'positions', b.positions) order by b.overall desc, b.nft_id)
                      from (select * from rated order by overall desc, nft_id limit 10) b), '[]'::jsonb)
  )
$$;

comment on function public.get_mfl_wallet_pulls(text, integer) is
  'One wallet''s MFL Pack openings (by Pack type, via mfl_pack_mints) and the Players MFL''s distribution account delivered to it over p_days, with the 10 highest-rated. Delivered includes non-Pack deliveries from that account.';

revoke execute on function public.get_mfl_wallet_pulls(text, integer) from public, anon, authenticated;
grant execute on function public.get_mfl_wallet_pulls(text, integer) to service_role;
