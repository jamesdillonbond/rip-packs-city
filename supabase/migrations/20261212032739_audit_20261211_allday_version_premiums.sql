-- 2026-12-11 PT (Cowork cloud; Trevor: "Keep going") — All Day Version Premiums, the realized-sales reader
-- behind /insights/allday-version-premiums (Top Shot's Parallel Premiums, brought to All Day).
--
-- All Day's versions of a play (Rare /300 beside Legendary /30; parallels /299 · /50 · /25) are separate
-- numeric editions sharing play_id_onchain inside one ON-CHAIN set (set_id_onchain — RPC's set_id splits one
-- set by tier). For every scarcer version, the median of its own sales over p_days (default 180) against the
-- median of the WIDEST version's (largest mint) sales over the same window. Both sides need p_min_sales
-- (default 3) sales; a version that does not qualify is left out, never shown as 1×. Prices are what sold,
-- not FMV, so no confidence tier is involved. Measured 12-11: 910 scarcer versions, 55 qualify at 3/3 over
-- 180 days, median multiple 2.5×; ~143 ms, ~7k buffers.
--
-- Read by the server page / public route through the service-role client only.
-- Revert: DROP FUNCTION public.get_allday_version_premiums(integer, integer);

CREATE OR REPLACE FUNCTION public.get_allday_version_premiums(p_days integer DEFAULT 180, p_min_sales integer DEFAULT 3)
RETURNS TABLE (
  edition_id uuid, external_id text, player_name text, team_name text, set_name text, tier text,
  circulation integer, thumbnail_url text, version_sales integer, version_median_usd numeric,
  widest_edition_id uuid, widest_external_id text, widest_tier text, widest_circulation integer,
  widest_sales integer, widest_median_usd numeric, premium_mult numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH e AS (
    SELECT ed.id, ed.external_id::text AS external_id, ed.player_name::text AS player_name,
           ed.team_name::text AS team_name, ed.set_name::text AS set_name, ed.tier::text AS tier,
           ed.circulation_count AS circulation, ed.thumbnail_url::text AS thumbnail_url,
           ed.play_id_onchain AS p, ed.set_id_onchain AS s
      FROM editions ed
     WHERE ed.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid
       AND ed.play_id_onchain IS NOT NULL AND ed.set_id_onchain IS NOT NULL
       AND ed.circulation_count IS NOT NULL
  ),
  g AS (SELECT p, s FROM e GROUP BY p, s HAVING count(*) > 1),
  ge AS (SELECT e.* FROM e JOIN g USING (p, s)),
  sl AS (
    SELECT sa.edition_id, count(*)::int AS n,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY sa.price_usd)::numeric AS med
      FROM sales sa JOIN ge ON ge.id = sa.edition_id
     WHERE sa.sold_at > now() - make_interval(days => greatest(coalesce(p_days, 180), 1))
       AND sa.price_usd > 0
     GROUP BY sa.edition_id
  ),
  ranked AS (
    SELECT ge.*, sl.n, sl.med,
           first_value(ge.id) OVER w AS w_id,
           first_value(ge.external_id) OVER w AS w_ext,
           first_value(ge.tier) OVER w AS w_tier,
           first_value(ge.circulation) OVER w AS w_circ,
           first_value(sl.n) OVER w AS w_n,
           first_value(sl.med) OVER w AS w_med
      FROM ge LEFT JOIN sl ON sl.edition_id = ge.id
    WINDOW w AS (PARTITION BY ge.p, ge.s ORDER BY ge.circulation DESC, ge.external_id)
  )
  SELECT r.id, r.external_id, r.player_name, r.team_name, r.set_name, r.tier, r.circulation, r.thumbnail_url,
         r.n, round(r.med, 2), r.w_id, r.w_ext, r.w_tier, r.w_circ, r.w_n, round(r.w_med, 2),
         round(r.med / r.w_med, 2)
    FROM ranked r
   WHERE r.circulation < r.w_circ
     AND r.n >= greatest(coalesce(p_min_sales, 3), 1)
     AND r.w_n >= greatest(coalesce(p_min_sales, 3), 1)
     AND r.w_med > 0
   ORDER BY r.med / r.w_med DESC, r.external_id;
$$;

COMMENT ON FUNCTION public.get_allday_version_premiums(integer, integer) IS
  'NFL All Day: each scarcer version of a play (same play_id_onchain + set_id_onchain) priced by its median sale over p_days against the widest-mint version''s median; both sides need p_min_sales sales. Reader for /insights/allday-version-premiums. Migration audit_20261211_allday_version_premiums.';

-- anon-exec: revoked (get_allday_version_premiums) — read server-side with the service role.
REVOKE EXECUTE ON FUNCTION public.get_allday_version_premiums(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_allday_version_premiums(integer, integer) TO service_role;
