# Panini "Combat sports" league row — SQL waiting for Trevor's OK (2026-12-24)

**Why it is here.** The Cowork cloud session's permission check refused this migration on 12-24 ~8:10 AM PT (nothing ran).
It is not blocking: the product itself arrives without it (below). Until it is applied, Combat Anthology is listed under
**Other** on the products page and in the browse sheet, and has no league page.

**What it does.** Adds a "Combat sports" row under Leagues and two lines to `panini_property_slug` so Combat products sit
there. The function body is the live one (md5 of `prosrc` read 12-24: `f8143b14c1109cc201c71f16320aa561`; re-read before
applying) plus the two `combat` lines.

**What it does not do.** It does not admit the product. The scan now visits Panini's "Combat" grid
(`lib/chains/panini/discovery-sports.ts`), and the 12-11 auto-admit rule (50+ listings, first seen within 14 days) does
that part.

**Apply:** `apply_migration` named `audit_20261224_panini_combat_sports_league`, then commit the file under the version it
records. **Check:** `/panini-blockchain/property/combat` renders once the product has cards (rollup is hourly).

**Revert:** `UPDATE public.panini_products SET property_slug = NULL WHERE property_slug = 'combat'; DELETE FROM public.publisher_properties WHERE publisher = 'panini' AND slug = 'combat';` and re-apply `panini_property_slug` from `20261126185023`.

```sql
-- audit_20261224_panini_combat_sports_league
-- anon-exec: unchanged (panini_property_slug) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved (postgres + service_role only, read 12-24).
INSERT INTO public.publisher_properties (publisher, slug, name, heading, category, subject_word, group_word, team_league, sort_order)
VALUES ('panini', 'combat', 'Combat sports', 'leagues', 'Boxing, wrestling, MMA', 'fighter', NULL, NULL, 115)
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.panini_property_slug(p_name text, p_grid_sport text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN p_name ILIKE '%World Cup%'                           THEN 'fifa-world-cup'
    WHEN p_name ILIKE '%NWSL%'                                THEN 'nwsl'
    WHEN p_name ILIKE '%LaLiga%' OR p_name ILIKE '%La Liga%'  THEN 'laliga'
    WHEN p_name ILIKE '%Serie A%'                             THEN 'serie-a'
    WHEN p_name ILIKE '%Ligue 1%' OR p_name ILIKE '%Foot FR%' THEN 'french-football'
    WHEN p_name ILIKE '%WNBA%'                                THEN 'wnba'
    WHEN p_name ILIKE '%Bad Eggs%'                            THEN 'bad-eggs'
    WHEN p_name ILIKE '%Moonbirds%'                           THEN 'moonbirds'
    WHEN p_name ILIKE '%Rolling Stones%'                      THEN 'rolling-stones'
    WHEN p_name ILIKE '%WWE%'                                 THEN 'wwe'
    WHEN p_name ILIKE '%Combat Anthology%'                    THEN 'combat'
    WHEN lower(p_grid_sport) = 'womens basketball'            THEN 'wnba'
    WHEN lower(p_grid_sport) = 'womens soccer'                THEN 'nwsl'
    WHEN lower(p_grid_sport) = 'basketball'                   THEN 'nba'
    WHEN lower(p_grid_sport) = 'football'                     THEN 'nfl'
    WHEN lower(p_grid_sport) = 'baseball'                     THEN 'baseball'
    WHEN lower(p_grid_sport) = 'soccer'                       THEN 'soccer-other'
    WHEN lower(p_grid_sport) = 'racing'                       THEN 'racing'
    WHEN lower(p_grid_sport) = 'wwe'                          THEN 'wwe'
    WHEN lower(p_grid_sport) = 'collegiate'                   THEN 'collegiate'
    WHEN lower(p_grid_sport) = 'combat'                       THEN 'combat'
    ELSE NULL
  END
$function$;

UPDATE public.panini_products
   SET property_slug = 'combat'
 WHERE property_slug IS NULL
   AND public.panini_property_slug(name, last_grid_sport) = 'combat';
```
