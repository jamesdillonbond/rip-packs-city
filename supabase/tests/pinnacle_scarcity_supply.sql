-- DB invariant: pinnacle_scarcity_supply (2026-12-24), body VERBATIM from its migration.
-- THE PROPERTIES: copies burned = the issuer's all-time count plus only the chain burns SINCE that read (never twice);
-- a chain count above the issuer's wins; a pin the issuer's list does not hold is unknown, never 0 burned; copies left
-- never goes below 0; the studio reads clean of the stray spaces some set names carry.
-- Runs inside a rolled-back transaction.
BEGIN;
CREATE TABLE public.pinnacle_scarcity_board (render_id text, edition_id text, set_name text, mint_count int);
CREATE TABLE public.atlas_edition_supply (product text, edition_id text, burned bigint, fetched_at timestamptz);
CREATE TABLE public.pinnacle_burn_events (nft_id text, edition_id text, burned_at timestamptz);

CREATE OR REPLACE VIEW public.pinnacle_scarcity_supply WITH (security_invoker = on) AS
SELECT b.*, x.studio, x.burned_count, x.copies_left,
       CASE WHEN b.mint_count > 0 AND x.burned_count IS NOT NULL THEN round(100.0 * least(x.burned_count, b.mint_count) / b.mint_count, 1) END AS pct_burned
  FROM public.pinnacle_scarcity_board b
  LEFT JOIN public.atlas_edition_supply s ON s.product = 'disney' AND s.edition_id = b.edition_id
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE e.burned_at <= s.fetched_at) AS before_read, count(*) FILTER (WHERE e.burned_at > s.fetched_at) AS after_read
      FROM public.pinnacle_burn_events e WHERE e.edition_id = b.edition_id) c ON true
  CROSS JOIN LATERAL (
    -- Disney Pinnacle's own all-time count (read daily) plus what the chain shows since that read. No issuer row = unknown.
    SELECT btrim(split_part(b.set_name, '•', 1)) AS studio,
           CASE WHEN s.edition_id IS NOT NULL THEN greatest(s.burned, c.before_read) + c.after_read END AS burned_count,
           CASE WHEN s.edition_id IS NOT NULL THEN greatest(b.mint_count - (greatest(s.burned, c.before_read) + c.after_read), 0) END AS copies_left) x;

INSERT INTO public.pinnacle_scarcity_board VALUES ('A','1',' Lucasfilm Ltd. • Star Wars',100), ('B','2','Disney • X',10), ('C','3','Disney • X',50), ('D','4','Disney • X',3);
INSERT INTO public.atlas_edition_supply VALUES ('disney','1',10,'2026-12-24 12:00+00'), ('disney','2',0,'2026-12-24 12:00+00'), ('disney','4',2,'2026-12-24 12:00+00'), ('laliga','3',40,'2026-12-24 12:00+00');
INSERT INTO public.pinnacle_burn_events VALUES ('a1','1','2026-12-20'), ('a2','1','2026-12-25'), ('a3','1','2026-12-25'), ('b1','2','2026-12-20'), ('c1','3','2026-12-20'), ('d1','4','2026-12-25'), ('d2','4','2026-12-25');
SELECT _assert_eq((SELECT string_agg(render_id || ':' || studio || ':' || COALESCE(burned_count::text,'?') || ':' || COALESCE(copies_left::text,'?') || ':' || COALESCE(pct_burned::text,'?'), ' ' ORDER BY render_id) FROM public.pinnacle_scarcity_supply),
  'A:Lucasfilm Ltd.:12:88:12.0 B:Disney:1:9:10.0 C:Disney:?:?:? D:Disney:4:0:100.0', 'issuer count plus burns since; unknown stays unknown; never below 0');
SELECT _assert_eq((SELECT reloptions::text FROM pg_class WHERE relname = 'pinnacle_scarcity_supply'), '{security_invoker=on}', 'reads with the caller''s rights');
ROLLBACK;
