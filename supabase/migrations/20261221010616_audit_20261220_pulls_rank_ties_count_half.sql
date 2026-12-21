-- Pulls rank (2026-12-20, Trevor: "Keep going"): ties no longer read as losses.
-- _pulls_pct counted the drop's 99 percentile points STRICTLY below a rip's value. In a drop where
-- most openings pull the same value, a rip that TIED them read "Better than 0%". Measured 12-20:
-- 222 of the 1,069 ranked drops (n >= 20) have q[1] = q[99] — every opening at one value — e.g. the
-- Golazos "Joaquin Farewell" pack (3,041 opens, every one a $0.15 common), whose newest rip ranked 0.
-- Now: (1) a drop whose percentile points are all equal has no ranking (NULL → the rip shows no rank);
-- (2) otherwise ties count half (midrank: points below + half the points equal, out of 99).
-- A value above every point still ranks 1.0; the board and rip page pick this up on their next run.
-- Revert: re-apply _pulls_pct from 20261220191914 (strict count below / 99).

-- anon-exec: unchanged (_pulls_pct) — CREATE OR REPLACE of an existing fn; ACL preserved (anon EXECUTE false, verified 2026-12-20).
CREATE OR REPLACE FUNCTION public._pulls_pct(p_value numeric, p_q numeric[], p_n integer)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE WHEN p_value IS NULL OR p_q IS NULL OR coalesce(p_n, 0) < 20 THEN NULL
              WHEN (SELECT min(x) = max(x) FROM unnest(p_q) x) THEN NULL
              ELSE round(((SELECT count(*) FROM unnest(p_q) x WHERE x < p_value)
                          + (SELECT count(*) FROM unnest(p_q) x WHERE x = p_value) / 2.0)::numeric / 99, 3) END
$function$;
