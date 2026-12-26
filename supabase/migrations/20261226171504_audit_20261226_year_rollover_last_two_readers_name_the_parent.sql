-- audit_20261226_year_rollover_last_two_readers_name_the_parent
--
-- Applied 2026-12-26 9:15 AM PT (Claude Code, Trevor's box), version 20261226171504.
--
-- WHY. `sales` is partitioned by year in UTC. From Thu Dec 31 2026, 4:00 PM PT every new sale lands in the
-- 2027 partition. The 12-23 census moved eleven functions to the parent table and left four objects. This
-- file moves the two that have a reader:
--   * auto_approve_eligible (/api/early-access/submit): +15 for a wallet with any sale in the 2026 partition.
--     From Jan 1 a wallet that trades only in 2027 would lose that signal.
--   * mv_topshot_first_mint_trophies (/insights/first-mint): 90- and 180-day windows read from the 2026
--     partition only. New first mints sold in 2027 would never appear.
-- It was left on 12-23 as an access decision, because the bare parent also counts sales before 2026. The
-- fixed floor `sold_at >= 2026-01-01` removes that question: it is the 2026 partition's own lower bound, so
-- who is approved does not change today, and 2027 sales count from Jan 1. The view needs no floor: its
-- windows are rolling.
--
-- PROVEN THE SAME TODAY, on production before the apply:
--   * function: 4,000 real 2026 buyers + 500 addresses that never traded, old test against new: 0 differ.
--   * view: old and new sale sets on one snapshot, 601 rows each, EXCEPT ALL both ways 0 and 0.
-- Plans: the buyer lookup is an index scan on the 2026 partition plus the empty 2027 one; the view's read
-- drops the other six partitions when it starts ("Subplans Removed: 6").
--
-- HOW IT WAS APPLIED. The function was edited in place (pg_get_functiondef -> replace -> EXECUTE), refusing
-- unless md5(prosrc) was 2218cdca480528b9bb3ba0f4af861588 before and 28b32cf0c6105722e4e284dc956541e3 after, with
-- grants and settings unchanged. The literal text below hashes to the second value. The materialized view was
-- built beside the old one and swapped in, so the board was readable throughout.
--
-- NOT TOUCHED. get_edition_page_data and discover_and_seed_active_wallets still name a 2026 partition. Neither
-- has a caller in the repo, pg_cron or pg_stat_statements; dropping them is Trevor's word.
--
-- REVERT. Re-create the function with `FROM sales_2026 WHERE buyer_address = v_wallet LIMIT 1` (and seller) in
-- place of the two reads below; rebuild the view the same way with FROM sales_2026. Neither is needed before
-- Jan 1: the answers are identical until then.
--
-- anon-exec: unchanged (auto_approve_eligible) — CREATE OR REPLACE of an existing fn; ACL preserved, read back: postgres and service_role only.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.auto_approve_eligible(p_email text, p_wallet_addr text DEFAULT NULL::text, p_username text DEFAULT NULL::text, p_ip_hash text DEFAULT NULL::text, p_onchain_moments integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_email text := lower(trim(p_email));
  v_wallet text := lower(trim(p_wallet_addr));
  v_username text := lower(trim(p_username));
  v_email_domain text;
  v_score int := 0;
  v_reasons jsonb := '[]'::jsonb;
  v_blocked_by jsonb := '[]'::jsonb;
BEGIN
  IF v_email IS NULL OR v_email = '' OR v_email NOT LIKE '%@%' THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'score', 0,
      'reasons', '[]'::jsonb,
      'blocked_by', jsonb_build_array('invalid_email')
    );
  END IF;

  v_email_domain := split_part(v_email, '@', 2);

  -- Step 1: deny_list checks (any hit = hard reject)
  IF EXISTS (SELECT 1 FROM deny_list
             WHERE pattern_type = 'email' AND pattern = v_email
             AND active = true AND (expires_at IS NULL OR expires_at > NOW())) THEN
    v_blocked_by := v_blocked_by || jsonb_build_array('email_in_deny_list');
  END IF;

  IF EXISTS (SELECT 1 FROM deny_list
             WHERE pattern_type = 'email_domain' AND pattern = v_email_domain
             AND active = true AND (expires_at IS NULL OR expires_at > NOW())) THEN
    v_blocked_by := v_blocked_by || jsonb_build_array('domain_in_deny_list');
  END IF;

  IF v_wallet IS NOT NULL AND v_wallet != '' AND
     EXISTS (SELECT 1 FROM deny_list
             WHERE pattern_type = 'wallet' AND pattern = v_wallet
             AND active = true AND (expires_at IS NULL OR expires_at > NOW())) THEN
    v_blocked_by := v_blocked_by || jsonb_build_array('wallet_in_deny_list');
  END IF;

  IF v_username IS NOT NULL AND v_username != '' AND
     EXISTS (SELECT 1 FROM deny_list
             WHERE pattern_type = 'username' AND pattern = v_username
             AND active = true AND (expires_at IS NULL OR expires_at > NOW())) THEN
    v_blocked_by := v_blocked_by || jsonb_build_array('username_in_deny_list');
  END IF;

  IF p_ip_hash IS NOT NULL AND p_ip_hash != '' AND
     EXISTS (SELECT 1 FROM deny_list
             WHERE pattern_type = 'ip_hash' AND pattern = p_ip_hash
             AND active = true AND (expires_at IS NULL OR expires_at > NOW())) THEN
    v_blocked_by := v_blocked_by || jsonb_build_array('ip_in_deny_list');
  END IF;

  IF jsonb_array_length(v_blocked_by) > 0 THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'score', 0,
      'reasons', v_reasons,
      'blocked_by', v_blocked_by
    );
  END IF;

  -- Step 2: positive signals (additive scoring)

  IF v_wallet IS NOT NULL AND v_wallet != '' AND
     EXISTS (SELECT 1 FROM seeded_wallets WHERE lower(wallet_address) = v_wallet) THEN
    v_score := v_score + 40;
    v_reasons := v_reasons || jsonb_build_array('wallet_already_seeded');
  END IF;

  IF v_username IS NOT NULL AND v_username != '' AND
     EXISTS (SELECT 1 FROM wallet_usernames WHERE lower(username) = v_username) THEN
    v_score := v_score + 30;
    v_reasons := v_reasons || jsonb_build_array('username_in_cache');
  END IF;

  IF v_wallet IS NOT NULL AND v_wallet != '' AND
     EXISTS (SELECT 1 FROM wallet_moments_cache WHERE lower(wallet_address) = v_wallet LIMIT 1) THEN
    v_score := v_score + 20;
    v_reasons := v_reasons || jsonb_build_array('wallet_has_topshot_history');
  END IF;

  IF v_wallet IS NOT NULL AND v_wallet != '' AND
     (EXISTS (SELECT 1 FROM sales WHERE buyer_address = v_wallet AND sold_at >= '2026-01-01 00:00:00+00' LIMIT 1)
      OR EXISTS (SELECT 1 FROM sales WHERE seller_address = v_wallet AND sold_at >= '2026-01-01 00:00:00+00' LIMIT 1)) THEN
    v_score := v_score + 15;
    v_reasons := v_reasons || jsonb_build_array('wallet_has_sales_activity');
  END IF;

  -- NEW: live on-chain moment count supplied by the caller (submit route
  -- measures via wallet-search/Cadence). Strongest possible "real collector"
  -- signal for wallets RPC has never indexed.
  IF p_onchain_moments IS NOT NULL AND p_onchain_moments > 0 THEN
    v_score := v_score + 40;
    v_reasons := v_reasons || jsonb_build_array('wallet_has_onchain_moments');
    IF p_onchain_moments >= 100 THEN
      v_score := v_score + 20;
      v_reasons := v_reasons || jsonb_build_array('wallet_has_substantial_collection');
    END IF;
  END IF;

  IF v_email_domain IN ('gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com', 'protonmail.com', 'pm.me') THEN
    v_score := v_score + 10;
    v_reasons := v_reasons || jsonb_build_array('reputable_email_domain');
  END IF;

  IF v_score > 100 THEN v_score := 100; END IF;

  RETURN jsonb_build_object(
    'eligible', v_score >= 60,
    'score', v_score,
    'reasons', v_reasons,
    'blocked_by', v_blocked_by,
    'thresholds', jsonb_build_object(
      'auto_approve_strict', 90,
      'auto_approve_lenient', 60,
      'human_review_below', 60
    )
  );
END;
$function$;

DO $guard$
BEGIN
  IF md5(pg_get_viewdef('public.mv_topshot_first_mint_trophies'::regclass)) <> '9194d49d477e7e2896f6515257bec867'
     OR md5(pg_get_viewdef('public.topshot_first_mint_trophies'::regclass)) <> 'fc04d991b8635ccb9d106d8a7aefd707' THEN
    RAISE EXCEPTION 'a first-mint object changed since it was read; re-read it';
  END IF;
END
$guard$;

CREATE MATERIALIZED VIEW public.mv_topshot_first_mint_trophies_next AS
WITH mint_one_sales AS (
  SELECT s.edition_id, s.price_usd, s.sold_at, s.transaction_hash
    FROM public.sales s
   WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
     AND s.serial_number = 1
     AND s.price_usd > 0::numeric
     AND s.sold_at >= now() - '90 days'::interval
), other_serial_avg AS (
  SELECT s.edition_id, avg(s.price_usd) AS avg_other_price, count(*)::integer AS sample_n
    FROM public.sales s
   WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
     AND s.serial_number > 1
     AND s.price_usd > 0::numeric
     AND s.sold_at >= now() - '180 days'::interval
   GROUP BY s.edition_id
  HAVING count(*) >= 3
)
SELECT e.id AS edition_id,
       e.external_id,
       e.player_name,
       e.set_name,
       e.tier::text AS tier,
       e.circulation_count,
       m.sold_at AS mint_one_sold_at,
       round(m.price_usd, 2) AS mint_one_price_usd,
       round(o.avg_other_price, 2) AS avg_other_serial_price_usd,
       o.sample_n AS other_serial_sample_n,
       round(m.price_usd / NULLIF(o.avg_other_price, 0::numeric), 1) AS multiplier,
       m.transaction_hash
  FROM mint_one_sales m
  JOIN other_serial_avg o ON o.edition_id = m.edition_id
  JOIN public.editions e ON e.id = m.edition_id
 ORDER BY (m.price_usd / NULLIF(o.avg_other_price, 0::numeric)) DESC NULLS LAST;

CREATE UNIQUE INDEX mv_topshot_first_mint_trophies_next_key
  ON public.mv_topshot_first_mint_trophies_next (edition_id, mint_one_sold_at, transaction_hash);
REVOKE ALL ON public.mv_topshot_first_mint_trophies_next FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mv_topshot_first_mint_trophies_next TO service_role;
ANALYZE public.mv_topshot_first_mint_trophies_next;

CREATE OR REPLACE VIEW public.topshot_first_mint_trophies WITH (security_invoker = on) AS
 SELECT edition_id, external_id, player_name, set_name, tier, circulation_count,
        mint_one_sold_at, mint_one_price_usd, avg_other_serial_price_usd,
        other_serial_sample_n, multiplier, transaction_hash,
        (SELECT e.subedition_name FROM editions e WHERE e.id = m.edition_id) AS subedition_name
   FROM mv_topshot_first_mint_trophies_next m
  WHERE (EXISTS ( SELECT 1 FROM collections c
          WHERE c.slug::text = 'nba_top_shot'::text AND c.is_active IS TRUE));

DROP MATERIALIZED VIEW public.mv_topshot_first_mint_trophies;
ALTER MATERIALIZED VIEW public.mv_topshot_first_mint_trophies_next RENAME TO mv_topshot_first_mint_trophies;
ALTER INDEX public.mv_topshot_first_mint_trophies_next_key RENAME TO mv_topshot_first_mint_trophies_key;

DO $post$
BEGIN
  IF pg_get_viewdef('public.mv_topshot_first_mint_trophies'::regclass) ~ 'sales_20[0-9][0-9]' THEN
    RAISE EXCEPTION 'the materialized view still names a year partition';
  END IF;
  IF md5(pg_get_viewdef('public.topshot_first_mint_trophies'::regclass)) <> 'fc04d991b8635ccb9d106d8a7aefd707' THEN
    RAISE EXCEPTION 'the board view is not the definition it was';
  END IF;
  IF (SELECT count(*) FROM public.mv_topshot_first_mint_trophies) < 400 THEN
    RAISE EXCEPTION 'the rebuilt board holds too few rows';
  END IF;
END
$post$;
