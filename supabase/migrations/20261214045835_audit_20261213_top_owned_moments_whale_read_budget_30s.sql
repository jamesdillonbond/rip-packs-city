-- audit_20261213_top_owned_moments_whale_read_budget_30s — 2026-12-13 ~8:58 PM PT (Cowork cloud, autonomous pass).
--
-- First step of the whale Trophy-picker fix: raised get_user_top_owned_moments' statement_timeout 8s -> 30s, body
-- untouched. Superseded twelve minutes later by 20261214051221_audit_20261213_top_owned_moments_page_before_joins,
-- which carries the full definition (same 30s, plus the page-before-joins cut). Recorded here as applied.
--
-- REVERT: ALTER FUNCTION public.get_user_top_owned_moments(uuid,integer,text,uuid,text,integer) SET statement_timeout = '8s';

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_user_top_owned_moments(uuid,integer,text,uuid,text,integer)'::regprocedure)
     IS DISTINCT FROM 'e8dc08b9fbee894274996adbd7dc9a01' THEN
    RAISE EXCEPTION 'base drifted: get_user_top_owned_moments is not the 20261110221809 body';
  END IF;
END
$guard$;

SET LOCAL lock_timeout = '3s';

ALTER FUNCTION public.get_user_top_owned_moments(uuid,integer,text,uuid,text,integer) SET statement_timeout = '30s';

DO $post$
DECLARE v_cfg text[];
BEGIN
  SELECT proconfig INTO v_cfg FROM pg_proc WHERE oid = 'public.get_user_top_owned_moments(uuid,integer,text,uuid,text,integer)'::regprocedure;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_user_top_owned_moments(uuid,integer,text,uuid,text,integer)'::regprocedure)
     IS DISTINCT FROM 'e8dc08b9fbee894274996adbd7dc9a01' THEN
    RAISE EXCEPTION 'post: body changed — this migration only changes statement_timeout';
  END IF;
  IF NOT ('statement_timeout=30s' = ANY (v_cfg)) OR NOT ('plan_cache_mode=force_custom_plan' = ANY (v_cfg)) OR NOT ('search_path=public' = ANY (v_cfg)) THEN
    RAISE EXCEPTION 'post: proconfig is %', v_cfg;
  END IF;
  IF has_function_privilege('anon', 'public.get_user_top_owned_moments(uuid,integer,text,uuid,text,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_user_top_owned_moments(uuid,integer,text,uuid,text,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'post: get_user_top_owned_moments is executable by anon/authenticated';
  END IF;
END
$post$;
