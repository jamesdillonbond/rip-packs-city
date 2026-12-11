-- scripts/demand-read.sql — the weekly DEMAND READ, codified 2026-10-22 (Claude Code cloud) from the
-- 10-15 baseline block in docs/reference/roadmap-status.md ("DEMAND READ, WEEK OF 10-08..10-14 PT").
-- Before this file the method was prose only, so a re-read could not be told apart from a re-definition.
--
-- RUN: edit the two timestamps in `params` (a PT week = 07:00 UTC Thursday → 07:00 UTC next Thursday
-- while PDT holds; 08:00 UTC after the November switch) and run read-only (MCP execute_sql / psql).
-- One row per metric. Re-run on the baseline week (10-08..10-14) it matches the hand-counted 10-15 block
-- on browsers 61, signed-in 6, direct 60, ChatGPT 4, email prompt 16 (7 browsers); it differs on visits
-- 88 (block ~94), Google 24 / 18 one-page (block 26 / 19) and wallet pastes 27 events (block "10" — its
-- counting rule was never written down). COMPARE SCRIPT AGAINST SCRIPT: re-run the prior week with this
-- file, never quote the prose block as the baseline.
--
-- DEFINITIONS (each one is a choice; change it here, never in a one-off query):
--   human event  = usage_events minus metadata.automated = 'true'.
--   HUMAN VISIT  = a metadata.sid that has a `vid` AND at least one page-view. This is the discount for
--                  the UNFLAGGED headless fingerprint (schema-truth.md: no vid, a fresh sid per page, no
--                  page-view beside its client_error) — it passes the client `automated` check.
--   browser      = distinct metadata.vid among human visits.
--   source       = the `ref` of the visit's FIRST page-view: email (utm_source=email, every email's links from
--                  2026-11-17) / google / chatgpt (utm_source or ref) / bing /
--                  x (t.co or utm_medium=x) / other ref / direct (no ref).
--   one-page     = a visit with exactly one page-view.
--   signed-in    = distinct user_id on human events, minus user_activity.is_internal (internal_accounts
--                  by user id AND the founder's wallet-keyed rows — matching user_id alone misses them).
--   funnel       = wallet paste (search-executed with metadata.input_kind address|username) → share view
--                  (DISTINCT browser × /share/% page — raw page-view events were inflated by the share
--                  empty-state reload loop fixed 2026-10-22: one browser logged 36 in 6 min) → sign-in click.
--   ⚠ SIGN-IN CLICKS LIVE IN funnel_events (lib/track-funnel.ts → /api/track-funnel), NOT usage_events:
--                  the 10-15 block and the 10-22 night pass both read usage_events and reported 0. Counted
--                  where bot_ua is false, by surface.
--   email prompt = deal-watch-shown (10-14 and before) + first-alert-prompt-shown (dashboard card, 10-14+).
--   challenge    = (2026-11-08) magic links whose return path named a challenge (metadata.challenge, logged
--                  from 11-08 on — earlier links logged a query-stripped `next` and cannot be told apart),
--                  and trophy_cases with a challenge_id created in the window (internal excluded).
--   crawler burst = (2026-11-10) a JS-running crawler passes the HUMAN VISIT rule: on 11-09 4–7 AM PT one
--                  walked ~590 /panini-blockchain/edition pages, a fresh vid per page, no ref, nothing but the
--                  page-view — 772 "browsers" for 11-03..11-10, 184 with this rule (580 visits). Excluded: visits with exactly
--                  one page-view, no other event, no ref, a vid seen in no other visit, in an hour × first-two-
--                  path-segments bucket holding ≥ 8 such visits. Over 10-13..11-10 only the 11-09 crawler hit it;
--                  a burst of real visitors (a post going viral) would carry refs or a second event. Reported as
--                  its own row so a change in the rule is visible.
--                  (2026-11-15) The crawler came back as a DRIP: 50–850 lone /panini-blockchain visits a
--                  DAY, spread so thinly that ~400 of 2,325 in 11-09..11-15 never reached 8 in one hour
--                  (592 "browsers" against ~100 engaged). A second bucket now also excludes a
--                  day × first-two-path-segments bucket holding ≥ 20 such visits. 20, not 8: the 11-10
--                  giveaway claim day put 14 lone no-ref visits on /giveaways (links opened from Discord
--                  and X apps carry no ref) and those are people. "engaged browsers" (below) is the
--                  rule-independent cross-check: browsers with a 2nd page, a 2nd visit, a ref or any
--                  non-page-view event.
--                  (2026-11-17) The signed-out edition prompt (`anon-value-cta-shown`, every collection from
--                  11-16) fires on the crawler's page loads too, so its lone visits stopped being "no other
--                  event" and passed the rule: 482 browsers / 332 engaged for 11-10..11-17 against 82 real.
--                  That event is now ignored when deciding whether a visit did anything (it is a render, not
--                  an action), and a signed-in visit always counts as engaged and is never a crawler.
--   concierge    = (2026-11-08) support_conversations not flagged smoke, WITH a visit_session_id (the site
--                  widget always sends one; direct-API probes do not — 11-07's unflagged probes had none),
--                  minus the log_* rows (feedback_type set) that the bot writes beside an answer.
--   shares       = (2026-11-15) usage_events `share-click` (medium x|copy, surface, challenge). NOT
--                  `trophy-share-cta-click` — that is the VISITOR's Enter/Build button on a shared case. Before
--                  11-15 owner shares went only to /api/rewards/track, which has written nothing since ~10-04,
--                  so no earlier week has a share count.
--   alerts       = TWO tables: alert_subscriptions (/alerts, the Sniper's "Alert me") AND fmv_alerts (the
--                  edition page's "Watch this edition"; events watch-edition-open/-saved/-signin-needed from
--                  11-15). The 11-15 review counted only the first; fmv_alerts had 0 rows ever.
--   dead alerts  = (2026-11-30) active alert_subscriptions none of whose channels has a VERIFIED
--                  notification_channels row — dispatch_due_deal_alerts() skips those silently. Current
--                  state, not windowed. /api/alerts/subscriptions refuses new ones from 11-30.
--   page-load events = (2026-12-06) a binder URL that carries a wallet runs the search as the page loads,
--                  so `search-executed` / `search-result` / `anon-save-cta-shown` / `binder-first-read-*`
--                  fire with nobody at the keyboard. On 12-04 7:51-8:18 PM PT Meta's JS-running agent
--                  (`meta-externalagent`, tagged automated at the source from 12-06) opened 78 binder links,
--                  a fresh vid each: 156 "engaged browsers" and 112 "wallet pastes" for 11-29..12-05 against
--                  78 and 34 real. `search-executed` carries `trigger` from 12-06 (typed | url | saved |
--                  device); a search counts as an ACTION only when typed (or untagged, i.e. before 12-06),
--                  and the other three events above never do. "wallet pastes" keeps its old rule for rows
--                  with no trigger and counts typed + url after it, since a pasted link is still a look-up.
--   link-opened look-ups = (2026-12-10) a JS-running crawler opens binder links that carry a wallet
--                  (`/<collection>/collection?wallet=…`), one page and a fresh vid each, under desktop-Chrome
--                  user agents several versions old (Chrome/149–154 while 158 was current): 33 of the 70
--                  "wallet pastes" for 12-06..12-10 (46 "browsers" against 13 real). It passes the client
--                  `automated` check, so the tag from 12-06 does not catch it. A `trigger = url` look-up now
--                  counts only when its visit is not `lone` (one page, no action, no ref, signed out, a vid
--                  seen in no other visit); a typed look-up always counts. The excluded ones are their own
--                  row. A person who opens a shared binder link and does nothing else is excluded with them:
--                  that is a view of someone's binder, counted under page-views, not a look-up.
WITH params AS (
  SELECT timestamptz '2026-11-03 08:00+00' AS s, timestamptz '2026-11-10 08:00+00' AS e
), ev AS (
  SELECT u.* FROM usage_events u, params p
  WHERE u.occurred_at >= p.s AND u.occurred_at < p.e
    AND coalesce(u.metadata->>'automated', 'false') <> 'true'
), visits_all AS (
  SELECT metadata->>'sid' AS sid, min(metadata->>'vid') AS vid, min(occurred_at) AS t0,
         count(*) FILTER (WHERE feature_name NOT IN ('page-view', 'anon-value-cta-shown', 'anon-save-cta-shown', 'search-result',
                                                     'binder-first-read-pending', 'binder-first-read-filled')
                            AND NOT (feature_name = 'search-executed' AND coalesce(metadata->>'trigger', 'typed') <> 'typed')) AS other_ev,
         bool_or(user_id IS NOT NULL) AS signed,
         count(*) FILTER (WHERE feature_name = 'page-view') AS pv,
         (array_agg(metadata->>'ref' ORDER BY occurred_at) FILTER (WHERE feature_name = 'page-view'))[1] AS ref,
         (array_agg(metadata->>'path' ORDER BY occurred_at) FILTER (WHERE feature_name = 'page-view'))[1] AS landing
  FROM ev WHERE metadata ? 'sid'
  GROUP BY 1
  HAVING min(metadata->>'vid') IS NOT NULL AND count(*) FILTER (WHERE feature_name = 'page-view') > 0
), lone AS (
  SELECT va.sid, date_trunc('hour', va.t0) AS hr, split_part(va.landing, '/', 2) || '/' || split_part(va.landing, '/', 3) AS pfx
  FROM visits_all va
  WHERE va.pv = 1 AND va.other_ev = 0 AND va.ref IS NULL AND NOT va.signed
    AND NOT EXISTS (SELECT 1 FROM visits_all o WHERE o.vid = va.vid AND o.sid <> va.sid)
), crawler AS (
  SELECT l.sid FROM lone l JOIN (SELECT hr, pfx FROM lone GROUP BY 1, 2 HAVING count(*) >= 8) b USING (hr, pfx)
  UNION
  SELECT l.sid FROM lone l JOIN (SELECT date_trunc('day', hr) AS dy, pfx FROM lone GROUP BY 1, 2 HAVING count(*) >= 20) b
    ON date_trunc('day', l.hr) = b.dy AND l.pfx = b.pfx
), visits AS (
  SELECT * FROM visits_all WHERE sid NOT IN (SELECT sid FROM crawler)
), src AS (
  SELECT v.*, CASE
      WHEN ref IS NULL THEN 'direct'
      WHEN ref ILIKE '%utm_source=email%' THEN 'email'
      WHEN ref ILIKE '%google.%' THEN 'google'
      WHEN ref ILIKE '%chatgpt%' THEN 'chatgpt'
      WHEN ref ILIKE '%bing.com%' THEN 'bing'
      WHEN ref ILIKE '%t.co/%' OR ref ILIKE '%utm_medium=x%' THEN 'x'
      ELSE 'other' END AS source
  FROM visits v
), signed AS (
  SELECT DISTINCT ua.user_id FROM user_activity ua JOIN ev ON ev.id = ua.id
  WHERE ua.user_id IS NOT NULL AND NOT coalesce(ua.is_internal, false)
)
SELECT 'human events' AS metric, count(*)::text AS value FROM ev
UNION ALL SELECT 'browsers', count(DISTINCT vid)::text FROM visits
UNION ALL SELECT 'visits', count(*)::text FROM visits
UNION ALL SELECT 'engaged browsers (2+ pages, 2+ visits, a ref, or an event)', count(DISTINCT v.vid)::text
  FROM visits_all v WHERE v.pv > 1 OR v.other_ev > 0 OR v.ref IS NOT NULL OR v.signed
    OR EXISTS (SELECT 1 FROM visits_all o WHERE o.vid = v.vid AND o.sid <> v.sid)
UNION ALL SELECT 'excluded: crawler-burst visits', count(*)::text FROM crawler
UNION ALL SELECT 'external signed-in users', count(*)::text FROM signed
UNION ALL SELECT 'source: ' || source, count(*)::text || ' visits (' || count(*) FILTER (WHERE pv = 1) || ' one-page)' FROM src GROUP BY source
UNION ALL SELECT 'funnel: wallet pastes', count(*)::text || ' (' || count(DISTINCT metadata->>'vid') || ' browsers)' FROM ev WHERE feature_name = 'search-executed' AND metadata->>'input_kind' IN ('address', 'username')
    AND coalesce(metadata->>'trigger', 'typed') IN ('typed', 'url')
    AND NOT (metadata->>'trigger' = 'url' AND metadata->>'sid' IN (SELECT sid FROM lone))
UNION ALL SELECT 'excluded: link-opened look-ups by a browser that did nothing else', count(*)::text || ' (' || count(DISTINCT metadata->>'vid') || ' browsers)' FROM ev WHERE feature_name = 'search-executed' AND metadata->>'input_kind' IN ('address', 'username')
    AND metadata->>'trigger' = 'url' AND metadata->>'sid' IN (SELECT sid FROM lone)
UNION ALL SELECT 'funnel: share views (browser × page)', count(DISTINCT (metadata->>'vid') || '|' || (metadata->>'path'))::text || ' (' || count(*) || ' raw page-view events)' FROM ev WHERE feature_name = 'page-view' AND metadata->>'path' LIKE '/share/%'
UNION ALL SELECT 'funnel: sign-in clicks · ' || coalesce(f.surface, '?'), count(*)::text
  FROM funnel_events f, params p
  WHERE f.event_type = 'signin_click' AND f.created_at >= p.s AND f.created_at < p.e AND NOT coalesce(f.bot_ua, false)
  GROUP BY f.surface
UNION ALL SELECT 'email prompt shown', count(*)::text || ' (' || count(DISTINCT metadata->>'vid') || ' browsers)' FROM ev WHERE feature_name IN ('deal-watch-shown', 'first-alert-prompt-shown')
UNION ALL SELECT 'magic-link-requested', count(*)::text FROM ev WHERE feature_name = 'magic-link-requested'
UNION ALL SELECT 'signups (auth.users created, minus internal)', count(*)::text
  FROM auth.users au, params p
  WHERE au.created_at >= p.s AND au.created_at < p.e
    AND NOT EXISTS (SELECT 1 FROM internal_accounts ia WHERE ia.user_id = au.id)
UNION ALL SELECT 'challenge: magic links carrying a challenge', count(*)::text FROM ev WHERE feature_name = 'magic-link-requested' AND metadata ? 'challenge'
UNION ALL SELECT 'challenge: cases created / completed (minus internal)', count(*)::text || ' / ' || count(*) FILTER (WHERE tc.completed_at IS NOT NULL)
  FROM trophy_cases tc, params p
  WHERE tc.challenge_id IS NOT NULL AND tc.created_at >= p.s AND tc.created_at < p.e
    AND NOT EXISTS (SELECT 1 FROM internal_accounts ia WHERE ia.user_id = tc.user_id)
UNION ALL SELECT 'concierge: human messages (sessions)', count(*)::text || ' (' || count(DISTINCT sc.session_id) || ')'
  FROM support_conversations sc, params p
  WHERE sc.created_at >= p.s AND sc.created_at < p.e AND sc.is_smoke_test IS NOT TRUE
    AND sc.visit_session_id IS NOT NULL AND sc.feedback_type IS NULL
UNION ALL SELECT 'alerts: active with NO linked channel (cannot send; 2026-11-30)', count(*)::text || ' (' || count(DISTINCT a.owner_key) || ' members)'
  FROM alert_subscriptions a
  WHERE a.active
    AND NOT EXISTS (SELECT 1 FROM notification_channels n
                    WHERE n.owner_key = a.owner_key AND n.verified AND n.channel = ANY (a.channels))
UNION ALL SELECT 'event: ' || feature_name, count(*)::text FROM ev GROUP BY feature_name
ORDER BY 1;
