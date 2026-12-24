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
