-- audit_20261211: ESPN-name aliases for seven UFC Strike fighters ESPN lists under another name, so the fighter
-- page "UFC Fights" (get_ufc_fighter_fights, 20261212024424) finds them and the ESPN-name slug resolves (308) to
-- the fighter. Each alias names the same person (married / full / ring names): Cheyanne Buys = Cheyanne Vlismas,
-- Mairon Santos Alves = Mairon Santos, Michelle Waterson = Michelle Waterson-Gomez, Waldo Cortes = Waldo Cortes
-- Acosta, Minotauro Nogueira = Antonio Rodrigo Nogueira, Mayra Bueno = Mayra Bueno Silva, Mirko Cro Cop = Mirko
-- Filipovic. Checked 12-11 ~7 PM PT: no UFC player or alias already holds any of these slugs; each maps to exactly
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
    ('Cheyanne Buys', 'cheyanne-vlismas'),
    ('Mairon Santos Alves', 'mairon-santos'),
    ('Michelle Waterson', 'michelle-waterson-gomez'),
    ('Waldo Cortes', 'waldo-cortes-acosta'),
    ('Minotauro Nogueira', 'antonio-rodrigo-nogueira'),
    ('Mayra Bueno', 'mayra-bueno-silva'),
    ('Mirko Cro Cop', 'mirko-filipovic')) v(player_name, alias_slug)
  loop
    select count(*), min(p.id::text)::uuid into v_n, v_pid from public.players p where p.collection_id = v_coll and p.name = r.player_name;
    if v_n <> 1 then
      raise exception 'expected one UFC player named %, found %', r.player_name, v_n;
    end if;
    insert into public.player_name_aliases (collection_id, alias_slug, player_id, note)
    values (v_coll, r.alias_slug, v_pid, 'audit_20261211 ufc espn name');
  end loop;
end $$;
