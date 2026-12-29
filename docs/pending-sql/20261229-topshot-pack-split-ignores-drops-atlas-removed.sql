-- PREPARED, NOT APPLIED (written 2026-12-29 PT). Waiting for Trevor's yes to database changes.
--
-- Top Shot "in sealed packs / reserve" split: drops Atlas removed no longer hold it at "pending".
--
-- WHY. The Market Cap board's issuer-held split and every Top Shot edition's pack / reserve line have read
-- "not known yet" since about 12-16. Four small drops (dists 6426, 7608, 5385, 2179; 8 packs between them) are
-- still in Atlas's list, but their content summary now answers 404. The tick parks such a drop for 30 days,
-- and the readers stop trusting the split when any drop with packs left was last read over 48 hours ago.
--
-- WHAT. All three readers leave out a drop that the tick itself treats as gone: last answer 404, and disabled or
-- off the daily list. Atlas counts 0 hidden for the editions in all four, so leaving their packs out keeps
-- "in packs" inside "issuer-held". Any other stale, challenged or listed-and-enabled drop still holds the split.
--
-- READ ON PRODUCTION 2026-12-29 ~1:55 AM PT with this rule: every tier reconciles. In packs / reserve:
-- Common 1,589,730 / 1,883,579, Fandom 92,918 / 52,081, Rare 46,307 / 1,188, Legendary 3,231 / 29, Ultimate 41 / 7.
--
-- ALSO, FOR ONE EDITION. An edition's line waited until every open drop's edition pages added up exactly, so one drop
-- being opened around the clock (9055 Standard Forge Pack) held all 15,609 editions. It now waits only for drops that
-- hold that play, or whose contents are not read yet: 1,338 editions that night. The board's "editions split known"
-- count (topshot_issuer_held_split_editions) keeps the whole-list rule.
--
-- CHECKED (throwaway Postgres 16): both SQL test files pass with the new bodies plus new cases; the old body fails them.
--
-- HOW TO APPLY. The bodies below are the live ones (md5 matched to the committed migrations) plus the `live` step.
-- Re-read prosrc first and stop if one has moved: topshot_issuer_held_split_editions fe44f637..., get_topshot_issuer_held_split
-- ed820e15..., get_topshot_issuer_held_split_edition df712c64... (md5 of the whitespace-collapsed, trimmed body).
-- Commit it as a migration, update both SQL tests (the edition test's table needs last_error, is_enabled, listed_at)
-- and move the three pins in db-invariants-drift-guard.
-- REVERT: CREATE OR REPLACE from 20261015001336 (first two) and 20261015225311 (the edition one).
--
-- anon-exec: unchanged (topshot_issuer_held_split_editions): CREATE OR REPLACE keeps the ACL; read as anon=false.
-- anon-exec: unchanged (get_topshot_issuer_held_split): CREATE OR REPLACE keeps the ACL; read as anon=false.
-- anon-exec: unchanged (get_topshot_issuer_held_split_edition): CREATE OR REPLACE keeps the ACL; read as anon=false.

CREATE OR REPLACE FUNCTION public.topshot_issuer_held_split_editions()
 RETURNS TABLE(edition_external_id text, tier text, hidden bigint, in_packs bigint, reserve bigint,
               split_status text, pass_as_of timestamptz)
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH ts AS (SELECT id FROM public.collections WHERE slug = 'nba_top_shot'),
  -- A drop Atlas now answers 404 for, and that is disabled or off the daily list (the rule the tick
  -- parks it by), cannot be read again: it is left out, never held against every other drop.
  live AS (
    SELECT * FROM public.topshot_atlas_dists x
     WHERE NOT coalesce(x.last_error = '404'
                        AND (x.is_enabled IS NOT TRUE OR x.listed_at IS NULL OR x.listed_at < now() - interval '48 hours'), false)
  ),
  gate AS (
    SELECT
      (SELECT list_done_at > now() - interval '48 hours'
         FROM public.topshot_atlas_pack_state WHERE id = 1)                                   AS list_ok,
      count(*) FILTER (WHERE d.summary_fetched_at IS NULL)                                     AS never_read,
      count(*) FILTER (WHERE d.remaining_total > 0
                         AND (d.summary_fetched_at < now() - interval '48 hours'
                              OR d.editions_done_at IS NULL
                              OR d.edition_remaining_sum IS DISTINCT FROM d.remaining_total)) AS open_unsettled,
      min(d.summary_fetched_at) FILTER (WHERE d.remaining_total > 0)                           AS as_of
    FROM live d
  ),
  submap AS (
    SELECT DISTINCT ON (e.subedition_name) e.subedition_name AS name, e.subedition_id AS id
      FROM public.editions e, ts
     WHERE e.collection_id = ts.id AND e.subedition_id IS NOT NULL AND e.subedition_name IS NOT NULL
     ORDER BY e.subedition_name, e.subedition_id
  ),
  packed AS (
    SELECT x.set_id || ':' || x.play_id
             || CASE WHEN x.parallel = 'Standard' THEN '' ELSE '::' || sm.id::text END AS external_id,
           sum(x.remaining_count)::bigint AS in_packs,
           bool_or(x.parallel <> 'Standard' AND sm.id IS NULL) AS unmapped
      FROM public.topshot_atlas_dist_editions x
      JOIN live d ON d.dist_id = x.dist_id AND d.editions_pass = x.pass
      LEFT JOIN submap sm ON sm.name = x.parallel
     WHERE x.remaining_count > 0
     GROUP BY 1
  ),
  unmapped AS (SELECT count(*) AS n FROM packed WHERE unmapped OR external_id IS NULL)
  SELECT b.external_id, upper(regexp_replace(b.tier, '^MOMENT_TIER_', '')), b.hidden_in_packs::bigint,
         CASE WHEN s.ok THEN coalesce(p.in_packs, 0) END,
         CASE WHEN s.ok THEN b.hidden_in_packs - coalesce(p.in_packs, 0) END,
         s.status, g.as_of
    FROM public.badge_editions b
    CROSS JOIN ts
    CROSS JOIN gate g
    CROSS JOIN unmapped u
    LEFT JOIN packed p ON p.external_id = b.external_id
    CROSS JOIN LATERAL (
      SELECT CASE
               WHEN NOT coalesce(g.list_ok, false)        THEN 'pending: distribution list incomplete or stale'
               WHEN g.never_read > 0                      THEN 'pending: ' || g.never_read || ' distribution(s) never read'
               WHEN g.open_unsettled > 0                  THEN 'pending: ' || g.open_unsettled || ' distribution(s) with packs left not settled'
               WHEN u.n > 0                               THEN 'unknown: ' || u.n || ' packed edition(s) could not be keyed'
               WHEN b.hidden_in_packs IS NULL             THEN 'unknown: no issuer-held count'
               WHEN b.updated_at < now() - interval '36 hours' THEN 'unknown: issuer-held count is stale'
               WHEN coalesce(p.in_packs, 0) > b.hidden_in_packs THEN 'contradicted: more in packs than issuer-held'
               ELSE 'ok' END AS status
    ) st
    CROSS JOIN LATERAL (SELECT st.status AS status, st.status = 'ok' AS ok) s
   WHERE b.collection_id = ts.id;
$function$;

CREATE OR REPLACE FUNCTION public.get_topshot_issuer_held_split()
 RETURNS TABLE(tier text, editions integer, hidden bigint, in_packs bigint, reserve bigint,
               editions_split_known integer, editions_stale integer, hidden_stale bigint,
               packs_unopened bigint, packs_owned_by_collectors bigint,
               split_status text, as_of timestamptz)
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH ts AS (SELECT id FROM public.collections WHERE slug = 'nba_top_shot'),
  -- A drop Atlas now answers 404 for, and that is disabled or off the daily list (the rule the tick
  -- parks it by), cannot be read again: it is left out, never held against every other drop.
  live AS (
    SELECT * FROM public.topshot_atlas_dists x
     WHERE NOT coalesce(x.last_error = '404'
                        AND (x.is_enabled IS NOT TRUE OR x.listed_at IS NULL OR x.listed_at < now() - interval '48 hours'), false)
  ),
  gate AS (
    SELECT
      (SELECT list_done_at > now() - interval '48 hours'
         FROM public.topshot_atlas_pack_state WHERE id = 1)                                AS list_ok,
      count(*) FILTER (WHERE d.summary_fetched_at IS NULL)                                  AS never_read,
      count(*) FILTER (WHERE d.remaining_total > 0
                         AND d.summary_fetched_at < now() - interval '48 hours')            AS stale_open,
      min(d.summary_fetched_at) FILTER (WHERE d.remaining_total > 0)                        AS as_of,
      sum(d.unopened_count)::bigint                                                         AS packs_unopened,
      sum(d.owned_count)::bigint                                                            AS packs_owned
    FROM live d
  ),
  status AS (
    SELECT CASE
             WHEN NOT coalesce(g.list_ok, false) THEN 'pending: distribution list incomplete or stale'
             WHEN g.never_read > 0               THEN 'pending: ' || g.never_read || ' distribution(s) never read'
             WHEN g.stale_open > 0               THEN 'pending: ' || g.stale_open || ' distribution(s) with packs left read > 48 h ago'
             ELSE 'ok' END AS s, g.*
      FROM gate g
  ),
  packed AS (
    SELECT upper(v.key) AS tier, sum(nullif(v.value, '')::bigint)::bigint AS in_packs
      FROM live d, jsonb_each_text(d.remaining_by_tier) v
     GROUP BY 1
  ),
  -- Issuer-held from rows refreshed in the last 36 h. Older rows (a handful Atlas no
  -- longer returns) are EXCLUDED and disclosed in editions_stale / hidden_stale, not
  -- silently summed and not silently dropped.
  held AS (
    SELECT upper(regexp_replace(b.tier, '^MOMENT_TIER_', '')) AS tier,
           count(*) FILTER (WHERE b.hidden_in_packs IS NOT NULL AND b.updated_at >= now() - interval '36 hours')::integer AS editions,
           sum(b.hidden_in_packs) FILTER (WHERE b.updated_at >= now() - interval '36 hours')::bigint AS hidden,
           count(*) FILTER (WHERE b.hidden_in_packs IS NULL OR b.updated_at < now() - interval '36 hours')::integer AS editions_stale,
           coalesce(sum(b.hidden_in_packs) FILTER (WHERE b.updated_at < now() - interval '36 hours'), 0)::bigint AS hidden_stale
      FROM public.badge_editions b, ts
     WHERE b.collection_id = ts.id AND b.tier IS NOT NULL
     GROUP BY 1
  ),
  known AS (
    SELECT tier, count(*) FILTER (WHERE split_status = 'ok')::integer AS n
      FROM public.topshot_issuer_held_split_editions() GROUP BY 1
  ),
  tiers AS (
    SELECT coalesce(h.tier, p.tier) AS tier, coalesce(h.editions, 0) AS editions, h.hidden,
           p.in_packs, coalesce(h.editions_stale, 0) AS editions_stale, coalesce(h.hidden_stale, 0) AS hidden_stale
      FROM held h FULL JOIN packed p ON p.tier = h.tier
     WHERE coalesce(h.hidden, 0) > 0 OR coalesce(p.in_packs, 0) > 0
  ),
  rows_ AS (
    SELECT t.tier, t.editions, t.hidden, t.in_packs, t.editions_stale, t.hidden_stale FROM tiers t
    UNION ALL
    SELECT NULL, sum(t.editions)::integer, sum(t.hidden)::bigint, sum(t.in_packs)::bigint,
           sum(t.editions_stale)::integer, sum(t.hidden_stale)::bigint FROM tiers t
  )
  SELECT r.tier, r.editions, r.hidden,
         CASE WHEN s.s = 'ok' THEN coalesce(r.in_packs, 0) END,
         CASE WHEN s.s = 'ok' AND r.hidden IS NOT NULL AND coalesce(r.in_packs, 0) <= r.hidden
              THEN r.hidden - coalesce(r.in_packs, 0) END,
         coalesce(CASE WHEN r.tier IS NULL THEN (SELECT sum(n) FROM known)::integer
                       ELSE (SELECT n FROM known k WHERE k.tier = r.tier) END, 0),
         r.editions_stale, r.hidden_stale,
         CASE WHEN r.tier IS NULL AND s.s = 'ok' THEN s.packs_unopened END,
         CASE WHEN r.tier IS NULL AND s.s = 'ok' THEN s.packs_owned END,
         CASE WHEN s.s <> 'ok' THEN s.s
              WHEN r.hidden IS NULL THEN 'unknown: no fresh issuer-held count'
              WHEN coalesce(r.in_packs, 0) > r.hidden THEN 'contradicted: more in packs than issuer-held'
              ELSE 'ok' END,
         s.as_of
    FROM rows_ r CROSS JOIN status s
   ORDER BY r.tier IS NULL, r.hidden DESC NULLS LAST;
$function$;

CREATE OR REPLACE FUNCTION public.get_topshot_issuer_held_split_edition(p_external_id text)
 RETURNS TABLE(edition_external_id text, hidden bigint, in_packs bigint, reserve bigint, drops_with_packs integer, split_status text, as_of timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH ts AS (SELECT id FROM public.collections WHERE slug = 'nba_top_shot'),
  b AS (
    SELECT be.external_id, be.hidden_in_packs, be.updated_at,
           nullif(split_part(be.external_id, ':', 1), '')::integer AS set_id,
           nullif(split_part(be.external_id, ':', 2), '')::integer AS play_id,
           nullif(split_part(be.external_id, '::', 2), '')::integer AS sub_id
      FROM public.badge_editions be, ts
     WHERE be.collection_id = ts.id AND be.external_id = p_external_id
       AND be.external_id ~ '^[0-9]+:[0-9]+(::[0-9]+)?$'
  ),
  -- A drop Atlas now answers 404 for, and that is disabled or off the daily list (the rule the tick
  -- parks it by), cannot be read again: it is left out, never held against every other drop.
  live AS (
    SELECT * FROM public.topshot_atlas_dists x
     WHERE NOT coalesce(x.last_error = '404'
                        AND (x.is_enabled IS NOT TRUE OR x.listed_at IS NULL OR x.listed_at < now() - interval '48 hours'), false)
  ),
  gate AS (
    SELECT
      (SELECT list_done_at > now() - interval '48 hours'
         FROM public.topshot_atlas_pack_state WHERE id = 1)                                   AS list_ok,
      count(*) FILTER (WHERE d.summary_fetched_at IS NULL)                                     AS never_read,
      count(*) FILTER (WHERE d.remaining_total > 0
                         AND (d.summary_fetched_at < now() - interval '48 hours'
                              OR d.editions_done_at IS NULL
                              OR d.edition_remaining_sum IS DISTINCT FROM d.remaining_total)
                         -- Only a drop that holds this play, or whose contents are not read yet, can change
                         -- this answer. A drop collectors open around the clock never adds up exactly.
                         AND (EXISTS (SELECT 1 FROM b, public.topshot_atlas_dist_editions x
                                       WHERE x.dist_id = d.dist_id AND x.set_id = b.set_id AND x.play_id = b.play_id)
                              OR NOT EXISTS (SELECT 1 FROM public.topshot_atlas_dist_editions x
                                              WHERE x.dist_id = d.dist_id))) AS open_unsettled,
      min(d.summary_fetched_at) FILTER (WHERE d.remaining_total > 0)                           AS as_of
    FROM live d
  ),
  rows_ AS (
    SELECT x.dist_id, x.remaining_count, x.parallel, sm.id AS sub_id
      FROM b
      JOIN public.topshot_atlas_dist_editions x ON x.set_id = b.set_id AND x.play_id = b.play_id
      JOIN live d ON d.dist_id = x.dist_id AND d.editions_pass = x.pass
      -- 2026-10-15: the parallel name -> subedition_id map is looked up per row
      -- (lowest id for the name, which is what the old DISTINCT ON map held)
      -- instead of being built from every Top Shot edition on every call.
      LEFT JOIN LATERAL (
        SELECT e.subedition_id AS id
          FROM public.editions e, ts
         WHERE e.collection_id = ts.id AND e.subedition_name = x.parallel
           AND e.subedition_id IS NOT NULL
         ORDER BY e.subedition_id
         LIMIT 1
      ) sm ON true
     WHERE x.remaining_count > 0
  ),
  -- Only this printing's rows count; a packed parallel of the same play that cannot
  -- be keyed MIGHT be this printing, so it makes the split unknown rather than
  -- being silently dropped or added.
  packed AS (
    SELECT sum(r.remaining_count) FILTER (WHERE (b.sub_id IS NULL AND r.parallel = 'Standard')
                                             OR (b.sub_id IS NOT NULL AND r.sub_id = b.sub_id))::bigint AS in_packs,
           count(DISTINCT r.dist_id) FILTER (WHERE (b.sub_id IS NULL AND r.parallel = 'Standard')
                                                OR (b.sub_id IS NOT NULL AND r.sub_id = b.sub_id))::integer AS drops,
           bool_or(r.parallel <> 'Standard' AND r.sub_id IS NULL) AS unmapped
      FROM rows_ r, b
  )
  SELECT b.external_id, b.hidden_in_packs::bigint,
         CASE WHEN st.status = 'ok' THEN coalesce(p.in_packs, 0) END,
         CASE WHEN st.status = 'ok' THEN b.hidden_in_packs - coalesce(p.in_packs, 0) END,
         CASE WHEN st.status = 'ok' THEN coalesce(p.drops, 0) END,
         st.status, g.as_of
    FROM b CROSS JOIN gate g LEFT JOIN packed p ON true
    CROSS JOIN LATERAL (
      SELECT CASE
               WHEN NOT coalesce(g.list_ok, false)        THEN 'pending: distribution list incomplete or stale'
               WHEN g.never_read > 0                      THEN 'pending: ' || g.never_read || ' distribution(s) never read'
               WHEN g.open_unsettled > 0                  THEN 'pending: ' || g.open_unsettled || ' distribution(s) holding this Moment not settled'
               WHEN coalesce(p.unmapped, false)           THEN 'unknown: a packed parallel of this play could not be keyed'
               WHEN b.hidden_in_packs IS NULL             THEN 'unknown: no issuer-held count'
               WHEN b.updated_at < now() - interval '36 hours' THEN 'unknown: issuer-held count is stale'
               WHEN coalesce(p.in_packs, 0) > b.hidden_in_packs THEN 'contradicted: more in packs than issuer-held'
               ELSE 'ok' END AS status
    ) st;
$function$;
