-- audit_20261206_mfl_api_sync
--
-- MFL's own API (api.playmfl.com) answers only a real browser (Cloudflare 403 from the sandbox and
-- from pg_net), so RPC reads it in Trevor's Chrome on a schedule (Trevor 2026-12-06: "Scheduled
-- read in chrome will suffice"; API use approved 2026-11-29). The reader runs on app.playmfl.com
-- and POSTs what it read to /api/public/mfl/api-sync with a single-run token minted here.
--
-- Two things come back:
--   * open Player LISTINGS (every page of /listings?type=PLAYER) - a census per walk: a listing is
--     "open" only if the latest COMPLETE walk saw it (get_mfl_open_listings). A walk that stopped
--     early (rate limit, closed tab) is recorded incomplete and never retires or publishes anything.
--   * each Player's CURRENT AGE (not on chain; it explains most of the fresh-pull premium, mfl.md).
--
--  mfl_api_sync_runs      one row per reader run; the token is stored as a sha256 hash only.
--  mfl_player_api         a Player's API facts (age) and when they were read.
--  mfl_listings           one row per marketplace listing, stamped with the walk that last saw it and the
--                         last COMPLETE walk that did.
--  mfl_api_sync_begin()   mints a run + token (30 min).           service_role only
--  mfl_api_sync_targets() Players whose age is worth reading next. service_role only
--  mfl_api_sync_ingest()  the reader's rows, token-checked.        service_role only
--  get_mfl_open_listings() listings from the latest complete walk. service_role only
--
-- The three tables have RLS on and NO anon policy: pages read them through the server.
-- anon-exec: revoked for all four functions (service_role only) — see the REVOKE block at the end.
-- Revert: drop function public.get_mfl_open_listings(integer); drop function public.mfl_api_sync_ingest(text, jsonb);
--         drop function public.mfl_api_sync_targets(integer); drop function public.mfl_api_sync_begin();
--         drop table public.mfl_listings; drop table public.mfl_player_api; drop table public.mfl_api_sync_runs;

set local lock_timeout = '3s';

create table if not exists public.mfl_api_sync_runs (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  finished_at timestamptz,
  listings_complete boolean not null default false,
  listings_seen integer not null default 0,
  players_seen integer not null default 0,
  note text
);
create index if not exists mfl_api_sync_runs_finished on public.mfl_api_sync_runs (finished_at desc) where listings_complete;

create table if not exists public.mfl_player_api (
  player_id bigint primary key,
  age integer,
  overall integer,
  positions text[],
  name text,
  owner_address text,
  source text not null,
  read_at timestamptz not null default now()
);

create table if not exists public.mfl_listings (
  listing_id bigint primary key,
  player_id bigint not null,
  price_usd numeric not null,
  seller_address text,
  listed_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_run_id uuid not null references public.mfl_api_sync_runs (id),
  -- The latest COMPLETE walk that saw this listing. Set only when a walk finishes complete, so a
  -- walk that stopped early re-stamps last_run_id without pulling the listing out of the census.
  complete_run_id uuid references public.mfl_api_sync_runs (id)
);
create index if not exists mfl_listings_run on public.mfl_listings (last_run_id);
create index if not exists mfl_listings_complete_run on public.mfl_listings (complete_run_id);
create index if not exists mfl_listings_player on public.mfl_listings (player_id);

alter table public.mfl_api_sync_runs enable row level security;
alter table public.mfl_player_api enable row level security;
alter table public.mfl_listings enable row level security;
revoke all on public.mfl_api_sync_runs, public.mfl_player_api, public.mfl_listings from anon, authenticated;

create or replace function public.mfl_api_sync_begin()
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_id uuid;
begin
  insert into mfl_api_sync_runs (token_hash, expires_at)
  values (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), now() + interval '30 minutes')
  returning id into v_id;
  return jsonb_build_object('run_id', v_id, 'token', v_token, 'expires_in_minutes', 30);
end;
$$;

comment on function public.mfl_api_sync_begin() is
  'Mints one MFL API reader run and its single-run token (valid 30 minutes; only its sha256 is stored). Called by the scheduled Chrome reader task.';

create or replace function public.mfl_api_sync_targets(p_limit integer default 300)
returns table(player_id bigint)
language sql
stable
security invoker
set search_path = public
as $$
  -- Players whose current age RPC lacks (or read over 60 days ago), most recently sold first.
  -- Sales under $1 are left out: they are transfers and penny Players, where age moves nothing.
  select s.nft_id
  from flow_item_sales s
  left join mfl_player_api a on a.player_id = s.nft_id
  where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4'
    and s.kind = 'player'
    and s.price_usd >= 1
    and s.sold_at >= now() - interval '45 days'
    and (a.player_id is null or a.read_at < now() - interval '60 days')
  group by s.nft_id
  order by max(s.sold_at) desc
  limit greatest(1, least(p_limit, 2000))
$$;

create or replace function public.mfl_api_sync_ingest(p_token text, p_payload jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_run mfl_api_sync_runs%rowtype;
  v_listings integer := 0;
  v_players integer := 0;
begin
  select * into v_run from mfl_api_sync_runs
  where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  if not found then return jsonb_build_object('ok', false, 'error', 'unknown_token'); end if;
  if v_run.finished_at is not null then return jsonb_build_object('ok', false, 'error', 'run_finished'); end if;
  if v_run.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'token_expired'); end if;

  -- Players: [{id, age, overall, positions[], name, owner, source}]
  with rows as (
    select distinct on ((p->>'id')::bigint)
           (p->>'id')::bigint as player_id,
           nullif(p->>'age', '')::integer as age,
           nullif(p->>'overall', '')::integer as overall,
           case when jsonb_typeof(p->'positions') = 'array' then array(select jsonb_array_elements_text(p->'positions')) end as positions,
           nullif(p->>'name', '') as name,
           lower(nullif(p->>'owner', '')) as owner_address,
           coalesce(nullif(p->>'source', ''), 'player') as source
    from jsonb_array_elements(coalesce(p_payload->'players', '[]'::jsonb)) p
    where (p->>'id') ~ '^[0-9]{1,15}$'
      and coalesce(p->>'age', '') ~ '^[0-9]{1,2}$'
  ), up as (
    insert into mfl_player_api as t (player_id, age, overall, positions, name, owner_address, source, read_at)
    select player_id, age, overall, positions, name, owner_address, source, now() from rows
    on conflict (player_id) do update
      set age = excluded.age, overall = excluded.overall, positions = excluded.positions, name = excluded.name,
          owner_address = excluded.owner_address, source = excluded.source, read_at = excluded.read_at
    returning 1
  )
  select count(*) into v_players from up;

  -- Listings: [{id, player_id, price, seller, listed_at_ms}]
  with rows as (
    select distinct on ((l->>'id')::bigint)
           (l->>'id')::bigint as listing_id,
           (l->>'player_id')::bigint as player_id,
           (l->>'price')::numeric as price_usd,
           lower(nullif(l->>'seller', '')) as seller_address,
           case when (l->>'listed_at_ms') ~ '^[0-9]{12,14}$' then to_timestamp((l->>'listed_at_ms')::bigint / 1000.0) end as listed_at
    from jsonb_array_elements(coalesce(p_payload->'listings', '[]'::jsonb)) l
    where (l->>'id') ~ '^[0-9]{1,18}$'
      and (l->>'player_id') ~ '^[0-9]{1,15}$'
      and (l->>'price') ~ '^[0-9]+(\.[0-9]+)?$'
  ), up as (
    insert into mfl_listings as t (listing_id, player_id, price_usd, seller_address, listed_at, last_run_id)
    select listing_id, player_id, price_usd, seller_address, listed_at, v_run.id from rows
    on conflict (listing_id) do update
      set price_usd = excluded.price_usd, seller_address = excluded.seller_address,
          listed_at = coalesce(excluded.listed_at, t.listed_at), last_seen_at = now(), last_run_id = excluded.last_run_id
    returning 1
  )
  select count(*) into v_listings from up;

  update mfl_api_sync_runs
  set listings_seen = listings_seen + v_listings,
      players_seen = players_seen + v_players,
      -- A walk is complete only when the READER says it reached the last page, on its final call.
      listings_complete = case when (p_payload->>'finish')::boolean is true then coalesce((p_payload->>'listings_complete')::boolean, false) else listings_complete end,
      finished_at = case when (p_payload->>'finish')::boolean is true then now() else finished_at end,
      note = coalesce(left(nullif(p_payload->>'note', ''), 300), note)
  where id = v_run.id;

  if (p_payload->>'finish')::boolean is true and coalesce((p_payload->>'listings_complete')::boolean, false) then
    update mfl_listings set complete_run_id = v_run.id where last_run_id = v_run.id;
  end if;

  return jsonb_build_object('ok', true, 'listings', v_listings, 'players', v_players);
end;
$$;

create or replace function public.get_mfl_open_listings(p_max_age_hours integer default 30)
returns table(listing_id bigint, player_id bigint, price_usd numeric, seller_address text, listed_at timestamptz,
              seen_at timestamptz, walk_finished_at timestamptz, walk_listings integer,
              age integer, name text, overall integer, positions text[], image_url text)
language sql
stable
security invoker
set search_path = public
as $$
  with walk as (
    -- The latest COMPLETE walk, and only while it is recent: an older walk is not "now".
    select r.id, r.finished_at, r.listings_seen
    from mfl_api_sync_runs r
    where r.listings_complete and r.finished_at is not null
    order by r.finished_at desc
    limit 1
  )
  select l.listing_id, l.player_id, l.price_usd, l.seller_address, l.listed_at,
         l.last_seen_at, w.finished_at, w.listings_seen,
         a.age, coalesce(i.name, a.name), coalesce(i.overall, a.overall), coalesce(i.positions, a.positions), i.image_url
  from walk w
  join mfl_listings l on l.complete_run_id = w.id
  left join mfl_player_api a on a.player_id = l.player_id
  left join flow_items i on i.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and i.kind = 'player' and i.nft_id = l.player_id
  where w.finished_at >= now() - make_interval(hours => greatest(1, least(p_max_age_hours, 168)))
    -- Sold since the walk saw it (the sales lane runs every 10 minutes): no longer listed.
    and not exists (
      select 1 from flow_item_sales s
      where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and s.kind = 'player'
        and s.nft_id = l.player_id and s.sold_at > l.last_seen_at
    )
$$;

comment on function public.get_mfl_open_listings(integer) is
  'MFL Player listings seen by the latest COMPLETE marketplace walk, if it finished within p_max_age_hours, minus Players sold since. No complete recent walk -> no rows (the page says listings are unavailable, never "nothing listed").';

revoke execute on function public.mfl_api_sync_begin() from public, anon, authenticated;
revoke execute on function public.mfl_api_sync_targets(integer) from public, anon, authenticated;
revoke execute on function public.mfl_api_sync_ingest(text, jsonb) from public, anon, authenticated;
revoke execute on function public.get_mfl_open_listings(integer) from public, anon, authenticated;
grant execute on function public.mfl_api_sync_begin() to service_role;
grant execute on function public.mfl_api_sync_targets(integer) to service_role;
grant execute on function public.mfl_api_sync_ingest(text, jsonb) to service_role;
grant execute on function public.get_mfl_open_listings(integer) to service_role;
