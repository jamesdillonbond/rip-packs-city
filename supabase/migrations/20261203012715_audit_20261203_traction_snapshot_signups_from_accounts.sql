-- audit_20261203_traction_snapshot_signups_from_accounts
--
-- WHY (2026-12-02 PT, Cowork cloud autonomous pass):
-- get_rpc_traction_snapshot() counted "signups" from public.allow_list, the
-- early-access waitlist, which has not received a row since 2026-09-08 8:23 AM PT
-- (27 rows). Sign-up moved to Supabase auth long ago, so the snapshot has read
-- "0 signups" for ~3 months while auth.users gained 27 external accounts in the
-- last 30 days (every one email-confirmed and signed in). The 12-01 monthly
-- strategy review and the 12-01 funnel diagnosis both repeated that false zero
-- ("39 sign-in clicks -> 0 completed signups"). A dead counter read as a fact.
--
-- WHAT:
--  * users_total / signups_7d / signups_30d / last_signup_at / trend_14d.signups
--    now read ACCOUNTS = auth.users minus internal_accounts (the same definition
--    get_rpc_traction_activity() has used since 2026-10-11).
--  * the waitlist numbers stay, under waitlist_* keys, so nothing is lost.
--  * users_active (waitlist status='active') is REMOVED rather than re-meant;
--    WAU/MAU live in get_rpc_traction_activity().
--  * funnel_*_nonbot: event counts excluding bot_ua rows and our own probes
--    (rpc-qa / rpc-built-render / claude-code UAs, flagged in lib/bot-ua.ts from
--    this date; older rows are matched here by UA text).
--  * engaged_sessions_7d/_30d: non-bot sessions with >1 event, OR a referrer, OR
--    a signed-in user, OR an action (wallet_paste/signin_click/trophy_*).
--    A HEURISTIC, named as one: 30 d to 12-02 it keeps 458 of 4,062 non-bot
--    sessions; the 3,600 it drops are one-event, no-referrer landings, ~3,100 of
--    them from three pinned desktop Chrome builds (154/152/151). Every session
--    that took an action is kept by construction.
--  * funnel_sessions_7d keeps its old meaning (all sessions) for comparability.
--
-- anon-exec: unchanged (get_rpc_traction_snapshot) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false, authenticated=false.
--
-- REVERT: re-apply the pre-change body, preserved verbatim at the end of this
-- file (md5(prosrc) before = 4289f9aee71792312dd6dfe1d7532923).

CREATE OR REPLACE FUNCTION public.get_rpc_traction_snapshot()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '8s'
AS $function$
  WITH days AS (
    SELECT generate_series((current_date - interval '13 days')::date, current_date, interval '1 day')::date AS d
  ),
  accounts AS (
    SELECT u.id, u.created_at
    FROM auth.users u
    WHERE NOT EXISTS (SELECT 1 FROM public.internal_accounts ia WHERE ia.user_id = u.id)
  ),
  sign AS (SELECT created_at::date AS d, count(*) AS n FROM accounts GROUP BY 1),
  clk  AS (SELECT created_at::date AS d, count(*) AS n, count(DISTINCT session_id) AS s FROM outbound_clicks GROUP BY 1),
  conv AS (SELECT created_at::date AS d, count(*) AS n FROM support_conversations WHERE is_smoke_test IS NOT TRUE GROUP BY 1),
  fe AS (
    SELECT f.session_id, f.event_type, f.created_at, f.referrer, f.user_id
    FROM funnel_events f
    WHERE f.created_at > now() - interval '30 days'
      AND f.bot_ua IS NOT TRUE
      AND coalesce(f.user_agent, '') !~* '(rpc-qa|rpc-built-render|claude-code)'
  ),
  sess AS (
    SELECT session_id,
           min(created_at) AS first_at,
           (count(*) > 1
            OR bool_or(nullif(referrer, '') IS NOT NULL)
            OR bool_or(user_id IS NOT NULL)
            OR bool_or(event_type IN ('wallet_paste','signin_click','trophy_pinned','trophy_removed'))) AS engaged
    FROM fe WHERE session_id IS NOT NULL GROUP BY 1
  )
  SELECT jsonb_build_object(
    'generated_at',          now(),
    'basis',                 'users_total/signups_*/last_signup_at/trend signups = auth.users minus internal_accounts (allow_list froze 2026-09-08; its numbers are waitlist_*). funnel_*_nonbot excludes bot_ua and our own probe UAs. engaged_sessions = non-bot sessions with >1 event, a referrer, a signed-in user, or an action — a heuristic. WAU/MAU: get_rpc_traction_activity().',
    'users_total',           (SELECT count(*) FROM accounts),
    'signups_7d',            (SELECT count(*) FROM accounts WHERE created_at > now()-interval '7 days'),
    'signups_30d',           (SELECT count(*) FROM accounts WHERE created_at > now()-interval '30 days'),
    'last_signup_at',        (SELECT max(created_at) FROM accounts),
    'waitlist_total',        (SELECT count(*) FROM allow_list),
    'waitlist_active',       (SELECT count(*) FROM allow_list WHERE status='active'),
    'waitlist_last_at',      (SELECT max(created_at) FROM allow_list),
    'users_by_source',       (SELECT jsonb_object_agg(COALESCE(source,'unknown'), n) FROM (SELECT source, count(*) AS n FROM allow_list GROUP BY 1) x),
    'clicks_7d',             (SELECT count(*) FROM outbound_clicks WHERE created_at > now()-interval '7 days'),
    'clicks_30d',            (SELECT count(*) FROM outbound_clicks WHERE created_at > now()-interval '30 days'),
    'sessions_7d',           (SELECT count(DISTINCT session_id) FROM outbound_clicks WHERE created_at > now()-interval '7 days'),
    'last_click_at',         (SELECT max(created_at) FROM outbound_clicks),
    'concierge_7d',          (SELECT count(*) FROM support_conversations WHERE is_smoke_test IS NOT TRUE AND created_at > now()-interval '7 days'),
    'concierge_30d',         (SELECT count(*) FROM support_conversations WHERE is_smoke_test IS NOT TRUE AND created_at > now()-interval '30 days'),
    'last_concierge_at',     (SELECT max(created_at) FROM support_conversations WHERE is_smoke_test IS NOT TRUE),
    'email_subs_verified',   (SELECT count(*) FROM email_subscribers WHERE verified IS TRUE),
    'email_subs_total',      (SELECT count(*) FROM email_subscribers),
    'profiles_with_username',(SELECT count(*) FROM profile_bio WHERE username IS NOT NULL),
    'users_who_saved',       (SELECT count(DISTINCT user_id) FROM saved_wallets WHERE user_id IS NOT NULL),
    'funnel_7d',             COALESCE((SELECT jsonb_object_agg(event_type, n) FROM (SELECT event_type, count(*) AS n FROM funnel_events WHERE created_at > now()-interval '7 days' GROUP BY 1) z), '{}'::jsonb),
    'funnel_30d',            COALESCE((SELECT jsonb_object_agg(event_type, n) FROM (SELECT event_type, count(*) AS n FROM funnel_events WHERE created_at > now()-interval '30 days' GROUP BY 1) z), '{}'::jsonb),
    'funnel_7d_nonbot',      COALESCE((SELECT jsonb_object_agg(event_type, n) FROM (SELECT event_type, count(*) AS n FROM fe WHERE created_at > now()-interval '7 days' GROUP BY 1) z), '{}'::jsonb),
    'funnel_30d_nonbot',     COALESCE((SELECT jsonb_object_agg(event_type, n) FROM (SELECT event_type, count(*) AS n FROM fe GROUP BY 1) z), '{}'::jsonb),
    'funnel_sessions_7d',    (SELECT count(DISTINCT session_id) FROM funnel_events WHERE created_at > now()-interval '7 days'),
    'engaged_sessions_7d',   (SELECT count(*) FROM sess WHERE engaged AND first_at > now()-interval '7 days'),
    'engaged_sessions_30d',  (SELECT count(*) FROM sess WHERE engaged),
    'nonbot_sessions_30d',   (SELECT count(*) FROM sess),
    'funnel_last_event_at',  (SELECT max(created_at) FROM funnel_events),
    'trend_14d',             (SELECT jsonb_agg(jsonb_build_object('day', d, 'signups', COALESCE(sign.n,0), 'clicks', COALESCE(clk.n,0), 'sessions', COALESCE(clk.s,0), 'concierge', COALESCE(conv.n,0)) ORDER BY d)
                              FROM days LEFT JOIN sign USING(d) LEFT JOIN clk USING(d) LEFT JOIN conv USING(d))
  );
$function$;

/* ---- PRE-CHANGE BODY (for revert; the header/SET lines are as above) ----

  WITH days AS (
    SELECT generate_series((current_date - interval '13 days')::date, current_date, interval '1 day')::date AS d
  ),
  sign AS (SELECT created_at::date AS d, count(*) AS n FROM allow_list GROUP BY 1),
  clk  AS (SELECT created_at::date AS d, count(*) AS n, count(DISTINCT session_id) AS s FROM outbound_clicks GROUP BY 1),
  conv AS (SELECT created_at::date AS d, count(*) AS n FROM support_conversations WHERE is_smoke_test IS NOT TRUE GROUP BY 1)
  SELECT jsonb_build_object(
    'generated_at',          now(),
    'users_total',           (SELECT count(*) FROM allow_list),
    'users_active',          (SELECT count(*) FROM allow_list WHERE status='active'),
    'signups_7d',            (SELECT count(*) FROM allow_list WHERE created_at > now()-interval '7 days'),
    'signups_30d',           (SELECT count(*) FROM allow_list WHERE created_at > now()-interval '30 days'),
    'last_signup_at',        (SELECT max(created_at) FROM allow_list),
    'users_by_source',       (SELECT jsonb_object_agg(COALESCE(source,'unknown'), n) FROM (SELECT source, count(*) AS n FROM allow_list GROUP BY 1) x),
    'clicks_7d',             (SELECT count(*) FROM outbound_clicks WHERE created_at > now()-interval '7 days'),
    'clicks_30d',            (SELECT count(*) FROM outbound_clicks WHERE created_at > now()-interval '30 days'),
    'sessions_7d',           (SELECT count(DISTINCT session_id) FROM outbound_clicks WHERE created_at > now()-interval '7 days'),
    'last_click_at',         (SELECT max(created_at) FROM outbound_clicks),
    'concierge_7d',          (SELECT count(*) FROM support_conversations WHERE is_smoke_test IS NOT TRUE AND created_at > now()-interval '7 days'),
    'concierge_30d',         (SELECT count(*) FROM support_conversations WHERE is_smoke_test IS NOT TRUE AND created_at > now()-interval '30 days'),
    'last_concierge_at',     (SELECT max(created_at) FROM support_conversations WHERE is_smoke_test IS NOT TRUE),
    'email_subs_verified',   (SELECT count(*) FROM email_subscribers WHERE verified IS TRUE),
    'email_subs_total',      (SELECT count(*) FROM email_subscribers),
    'profiles_with_username',(SELECT count(*) FROM profile_bio WHERE username IS NOT NULL),
    'users_who_saved',       (SELECT count(DISTINCT user_id) FROM saved_wallets WHERE user_id IS NOT NULL),
    'funnel_7d',             COALESCE((SELECT jsonb_object_agg(event_type, n) FROM (SELECT event_type, count(*) AS n FROM funnel_events WHERE created_at > now()-interval '7 days' GROUP BY 1) z), '{}'::jsonb),
    'funnel_30d',            COALESCE((SELECT jsonb_object_agg(event_type, n) FROM (SELECT event_type, count(*) AS n FROM funnel_events WHERE created_at > now()-interval '30 days' GROUP BY 1) z), '{}'::jsonb),
    'funnel_sessions_7d',    (SELECT count(DISTINCT session_id) FROM funnel_events WHERE created_at > now()-interval '7 days'),
    'funnel_last_event_at',  (SELECT max(created_at) FROM funnel_events),
    'trend_14d',             (SELECT jsonb_agg(jsonb_build_object('day', d, 'signups', COALESCE(sign.n,0), 'clicks', COALESCE(clk.n,0), 'sessions', COALESCE(clk.s,0), 'concierge', COALESCE(conv.n,0)) ORDER BY d)
                              FROM days LEFT JOIN sign USING(d) LEFT JOIN clk USING(d) LEFT JOIN conv USING(d))
  );
---- */
