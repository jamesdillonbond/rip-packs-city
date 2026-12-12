-- audit_20261211: ESPN-name aliases for three more UFC Strike fighters ESPN lists under another name, so the fighter
-- page "UFC Fights" (get_ufc_fighter_fights, 20261212024424) finds them and the ESPN-name slug resolves (308) to
-- the fighter. ESPN writes two names family-name first and one by ring name: Ming Shi = Shi Ming,
-- Mingyang Zhang = Zhang Mingyang, Maria Godinez Gonzalez = Loopy Godinez. Follows 20261212025728. Checked 12-11 ~7 PM PT: no UFC player or alias already holds any of these slugs; each maps to exactly
-- one ESPN athlete. Additive only (no rename: the RPC name stays the collection's own).
-- anon-exec: n/a (no function).
do $$
declare
  v_coll uuid := '9b4824a8-736d-4a96-b450-8dcc0c46b023';
  r record;
  v_pid uuid;
  v_n int;
begin
  for r in select * from (values
    ('Ming Shi', 'shi-ming'),
    ('Mingyang Zhang', 'zhang-mingyang'),
    ('Maria Godinez Gonzalez', 'loopy-godinez')) v(player_name, alias_slug)
  loop
    select count(*), min(p.id::text)::uuid into v_n, v_pid from public.players p where p.collection_id = v_coll and p.name = r.player_name;
    if v_n <> 1 then
      raise exception 'expected one UFC player named %, found %', r.player_name, v_n;
    end if;
    insert into public.player_name_aliases (collection_id, alias_slug, player_id, note)
    values (v_coll, r.alias_slug, v_pid, 'audit_20261211 ufc espn name');
  end loop;
end $$;
