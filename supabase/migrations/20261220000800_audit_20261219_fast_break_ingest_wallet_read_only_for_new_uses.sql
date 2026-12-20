-- audit_20261219_fast_break_ingest_wallet_read_only_for_new_uses
--
-- fast_break_ingest_topshot() still read the collector's WHOLE wallet (get_fb_eligible_players_v3:
-- 16,237 Top Shot Moments, ~49k buffers per call, 0.7 s warm / 29.7 s cold) on every sync in which
-- any of tonight's cards had been played — even when every such player already had a
-- fast_break_player_uses row, where the upsert's on-conflict branch writes only Top Shot's own
-- numbers (times_used, total_allowed, updated_at) and nothing from the wallet.
--
-- 2026-12-19: both Pro syncs (3:54 and 4:03 PM PT) failed "canceling statement due to statement
-- timeout" (service_role 30 s); tonight's 5 played Pro cards all had rows already at Top Shot's
-- count. The Pro page's lineup builder (/api/fast-break/tonight) timed out at the same instants on
-- the same cold wallet read, competing with it.
--
-- Change: (1) existing uses rows for tonight's played cards are UPDATED from the cards, no wallet
-- read; (2) the wallet read + upsert runs only when a played, resolved card has NO uses row yet,
-- and only inserts those. Body otherwise verbatim from 20261214203648 (live prosrc md5
-- 27a6b6c1d24162ab4b1a015defe57e3c verified equal to that file immediately before this migration).
-- v_uses still counts rows written (updated + inserted).
--
-- Revert: re-apply the fast_break_ingest_topshot body from
--   supabase/migrations/20261214203648_audit_20261214_fast_break_ingest_skip_wallet_read_when_unplayed.sql
set local lock_timeout = '3s';

create or replace function public.fast_break_ingest_topshot(p jsonb)
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_contest text := regexp_replace(coalesce(p->>'contest_id', ''),
                      '^(contest-run-nba-(classic|pro)-\d{4}-\d{2}-\d{2})-\d{4}-\d{2}-\d{2}$', '\1');
  v_m text[];
  v_mode text;
  v_start date;
  v_end date;
  v_today date := coalesce((p->>'today')::date, (now() at time zone 'America/New_York')::date);
  v_user uuid := (p->>'user_id')::uuid;
  v_run uuid;
  v_name text;
  v_nights int := 0;
  v_unparsed int := 0;
  v_cards int := 0;
  v_unresolved int := 0;
  v_uses int := 0;
  v_new_uses int := 0;
  v_results int := 0;
  v_next_cards int := 0;
begin
  v_m := regexp_match(v_contest, '^contest-run-nba-(classic|pro)-(\d{4}-\d{2}-\d{2})$');
  if v_m is null then
    raise exception 'fast_break_ingest_topshot: unrecognised contest id %', p->>'contest_id';
  end if;
  v_mode := v_m[1];
  v_start := v_m[2]::date;
  select max((x->>'date')::date) into v_end
    from jsonb_array_elements(coalesce(p->'nights', '[]'::jsonb)) x;
  if v_end is null or v_end < v_start then
    raise exception 'fast_break_ingest_topshot: no nights for %', v_contest;
  end if;

  insert into public.fast_break_runs as r
    (name, start_date, end_date, lineup_size, format, objective, has_captain, is_active, mode, contest_id)
  values ('', v_start, v_end, 5, v_mode, 'thresholds', false, false, v_mode, v_contest)
  on conflict (contest_id) where contest_id is not null
  do update set start_date = excluded.start_date,
                end_date = greatest(r.end_date, excluded.end_date),
                mode = excluded.mode
  returning id, end_date into v_run, v_end;

  v_name := initcap(v_mode) || ' Run — ' || to_char(v_start, 'Mon FMDD') || '–' ||
            case when date_trunc('month', v_start) = date_trunc('month', v_end)
                 then to_char(v_end, 'FMDD') else to_char(v_end, 'Mon FMDD') end;
  update public.fast_break_runs set name = v_name where id = v_run and name is distinct from v_name;

  if v_today between v_start and v_end then
    update public.fast_break_runs set is_active = (id = v_run)
     where mode = v_mode and is_active is distinct from (id = v_run);
  end if;

  insert into public.fast_break_nights as n (run_id, game_date, objective, targets, source)
  select v_run, (x->>'date')::date, x->>'objective',
         public.fast_break_parse_targets(x->>'objective'), 'topshot_page_sync'
    from jsonb_array_elements(coalesce(p->'nights', '[]'::jsonb)) x
   where x->>'date' is not null and coalesce(x->>'objective', '') <> ''
  on conflict (run_id, game_date) do update
     set objective = excluded.objective, targets = excluded.targets, source = excluded.source;
  get diagnostics v_nights = row_count;
  select count(*) into v_unparsed
    from public.fast_break_nights where run_id = v_run and targets = '{}'::jsonb;

  -- The collector's own result per night, read off Top Shot's date chips (won / lost / open …).
  if v_user is not null then
    insert into public.fast_break_user_nights as un (user_id, run_id, game_date, status, captured_at)
    select v_user, v_run, (x->>'date')::date, x->>'status', now()
      from jsonb_array_elements(coalesce(p->'nights', '[]'::jsonb)) x
     where x->>'date' is not null
       and x->>'status' in ('won', 'lost', 'live', 'open', 'upcoming', 'missed', 'no_entry')
    on conflict (user_id, run_id, game_date) do update
       set status = excluded.status, captured_at = excluded.captured_at;
    get diagnostics v_results = row_count;
  end if;

  if v_user is not null and jsonb_typeof(p->'players') = 'array' then
    insert into public.fast_break_topshot_cards as c
      (user_id, run_id, game_date, player_name, nba_player_id, plays_left, plays_total, captured_at)
    select v_user, v_run, v_today, x->>'name',
           (select coalesce(np.id, npa.nba_player_id)
              from (select public.normalize_player_name(x->>'name') as k) kk
              left join public.nba_players np on np.full_name_normalized = kk.k
              left join public.nba_player_aliases npa on npa.alias_normalized = kk.k
             limit 1),
           nullif(x->>'left', '')::smallint, nullif(x->>'total', '')::smallint, now()
      from jsonb_array_elements(p->'players') x
     where coalesce(x->>'name', '') <> ''
    on conflict (user_id, run_id, game_date, player_name) do update
       set nba_player_id = excluded.nba_player_id, plays_left = excluded.plays_left,
           plays_total = excluded.plays_total, captured_at = excluded.captured_at;
    get diagnostics v_cards = row_count;

    -- The next night's cards (2026-11-28): on Pro they are the only list of what that night allows.
    if jsonb_typeof(p->'next_night'->'players') = 'array' and (p->'next_night'->>'date') is not null
       and (p->'next_night'->>'date')::date between v_start and v_end then
      insert into public.fast_break_topshot_cards as c
        (user_id, run_id, game_date, player_name, nba_player_id, plays_left, plays_total, captured_at)
      select v_user, v_run, (p->'next_night'->>'date')::date,
             coalesce(x->>0, x->>'name'),
             (select coalesce(np.id, npa.nba_player_id)
                from (select public.normalize_player_name(coalesce(x->>0, x->>'name')) as k) kk
                left join public.nba_players np on np.full_name_normalized = kk.k
                left join public.nba_player_aliases npa on npa.alias_normalized = kk.k
               limit 1),
             nullif(coalesce(x->>1, x->>'left'), '')::smallint, nullif(coalesce(x->>2, x->>'total'), '')::smallint, now()
        from jsonb_array_elements(p->'next_night'->'players') x
       where coalesce(x->>0, x->>'name', '') <> ''
      on conflict (user_id, run_id, game_date, player_name) do update
         set nba_player_id = excluded.nba_player_id, plays_left = excluded.plays_left,
             plays_total = excluded.plays_total, captured_at = excluded.captured_at;
      get diagnostics v_next_cards = row_count;
    end if;
    select count(*) into v_unresolved
      from public.fast_break_topshot_cards
     where user_id = v_user and run_id = v_run and game_date = v_today and nba_player_id is null;

    -- Only reach for the wallet read when a card has actually been played (2026-12-14): the join
    -- below materialises get_fb_eligible_players_v3 (mean 3.7 s, peak 29.9 s) even when no card
    -- has a use, and on the first sync of a new run (every card unplayed) that alone timed out the
    -- whole ingest: Classic 1 of 2 and Pro 2 of 3 syncs on 12-14 failed with 57014.
    -- (2026-12-19) ...and only for a played card whose uses row does NOT exist yet. A row that
    -- exists takes Top Shot's own counts straight from the card — the on-conflict branch below only
    -- ever wrote times_used / total_allowed / updated_at, all three from the card, never from the
    -- wallet. On 12-19 both Pro syncs (3:54 and 4:03 PM PT) died with 57014 while every one of
    -- tonight's 5 played Pro cards already had its row at Top Shot's count: the ingest spent its
    -- whole 30 s re-reading the wallet (cold: 29.7 s, 8,453 blocks read, 28.4 s of it I/O wait) to
    -- write nothing new.
    -- One intended difference: an existing row is now updated even when the wallet cache no longer
    -- resolves that player (the old join dropped it). The card is Top Shot's own page for this
    -- collector, so its count is the authority, not our cache.
    if p->>'wallet' is not null then
      update public.fast_break_player_uses u
         set times_used = c.plays_total - c.plays_left,
             total_allowed = c.plays_total, updated_at = now()
        from public.fast_break_topshot_cards c
       where c.user_id = v_user and c.run_id = v_run and c.game_date = v_today
         and c.plays_total is not null and c.plays_left is not null
         and c.plays_total - c.plays_left > 0
         and u.user_id = v_user and u.run_id = v_run and u.nba_player_id = c.nba_player_id;
      get diagnostics v_uses = row_count;
    end if;
    if p->>'wallet' is not null and exists (
         select 1 from public.fast_break_topshot_cards c
          where c.user_id = v_user and c.run_id = v_run and c.game_date = v_today
            and c.plays_total is not null and c.plays_left is not null
            and c.plays_total - c.plays_left > 0
            and c.nba_player_id is not null
            and not exists (select 1 from public.fast_break_player_uses u0
                             where u0.user_id = v_user and u0.run_id = v_run
                               and u0.nba_player_id = c.nba_player_id)) then
      insert into public.fast_break_player_uses as u
        (user_id, run_id, nba_player_id, highest_tier_owned, total_allowed, times_used,
         dates_used, best_moment_id, best_serial, updated_at)
      select v_user, v_run, c.nba_player_id, e.highest_tier::tier_type, c.plays_total,
             c.plays_total - c.plays_left, '{}'::date[], e.best_moment_id, e.best_serial, now()
        from public.fast_break_topshot_cards c
        join public.get_fb_eligible_players_v3(p->>'wallet', v_run, v_user) e
          on e.nba_player_id = c.nba_player_id
       where c.user_id = v_user and c.run_id = v_run and c.game_date = v_today
         and c.plays_total is not null and c.plays_left is not null
         and c.plays_total - c.plays_left > 0
         and not exists (select 1 from public.fast_break_player_uses u0
                          where u0.user_id = v_user and u0.run_id = v_run
                            and u0.nba_player_id = c.nba_player_id)
      on conflict (user_id, run_id, nba_player_id) do update
         set times_used = excluded.times_used,
             total_allowed = excluded.total_allowed, updated_at = now();
      get diagnostics v_new_uses = row_count;
      v_uses := v_uses + v_new_uses;
    end if;
  end if;

  return jsonb_build_object('run_id', v_run, 'run', v_name, 'mode', v_mode,
                            'active', v_today between v_start and v_end,
                            'nights_upserted', v_nights, 'nights_unparsed', v_unparsed,
                            'cards', v_cards, 'cards_unresolved', v_unresolved, 'uses_synced', v_uses,
                            'night_results', v_results, 'next_night_cards', v_next_cards);
end
$function$;

-- anon-exec: unchanged (fast_break_ingest_topshot) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved (service_role only since 20261128161222).
