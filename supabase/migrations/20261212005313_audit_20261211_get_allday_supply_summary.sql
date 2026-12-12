-- 2026-12-11 PT (Cowork cloud; Trevor: "Keep going") — the reader for the All Day supply ledger
-- (audit_20261211_allday_supply_ledger), for a "Supply today" panel on /insights/allday-scarcity.
--
-- One row per tier ('ALL' first): the newest ledger day's counts, and the same counts on the OLDEST ledger day
-- inside the window (p_days, default 30) so the page can say "−N burned since <base_day>". When the ledger has
-- only one day, base_day = day and the deltas are 0 — the page must then say there is no earlier day yet, never
-- show "0 burned". collector_held = minted − burned − in_packs, the market-cap definition for All Day
-- (market_cap_edition_rows, atlas_badge branch).
--
-- Read by the server page through the service-role client only.
-- Revert: DROP FUNCTION public.get_allday_supply_summary(integer);

CREATE OR REPLACE FUNCTION public.get_allday_supply_summary(p_days integer DEFAULT 30)
RETURNS TABLE (
  tier text, day date, editions integer, minted bigint, burned bigint, locked bigint, in_packs bigint,
  collector_held bigint, read_at timestamptz,
  base_day date, base_burned bigint, base_in_packs bigint, base_collector_held bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH latest AS (SELECT max(d.day) AS day FROM allday_supply_daily d),
  base AS (
    SELECT min(d.day) AS day FROM allday_supply_daily d, latest l
     WHERE d.day >= l.day - greatest(coalesce(p_days, 30), 1)
  )
  SELECT n.tier, n.day, n.editions, n.minted, n.burned, n.locked, n.in_packs,
         n.minted - n.burned - n.in_packs, n.read_at,
         b.day, b.burned, b.in_packs, b.minted - b.burned - b.in_packs
    FROM latest l
    JOIN allday_supply_daily n ON n.day = l.day
    JOIN base bd ON true
    LEFT JOIN allday_supply_daily b ON b.day = bd.day AND b.tier = n.tier
   ORDER BY (n.tier = 'ALL') DESC, n.minted DESC;
$$;

COMMENT ON FUNCTION public.get_allday_supply_summary(integer) IS
  'NFL All Day supply per tier from the newest allday_supply_daily day, with the oldest day within p_days as the comparison base. Reader for /insights/allday-scarcity. Migration audit_20261211_get_allday_supply_summary.';

-- anon-exec: revoked (get_allday_supply_summary) — read server-side with the service role.
REVOKE EXECUTE ON FUNCTION public.get_allday_supply_summary(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_allday_supply_summary(integer) TO service_role;
