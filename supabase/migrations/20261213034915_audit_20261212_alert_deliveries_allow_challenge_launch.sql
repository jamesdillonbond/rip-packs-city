-- audit_20261212_alert_deliveries_allow_challenge_launch
--
-- alert_deliveries.alert_kind is CHECK-whitelisted. The challenge launch email
-- (app/api/admin/email-blast/challenge, 2026-12-12, Trevor: "We also need to prep
-- an email blast") claims one row per recipient under 'challenge_launch' (subject
-- key = the challenge slug) BEFORE it sends, so a re-run or a double press never
-- mails anyone twice. Without this kind every claim fails closed and nothing sends.
-- Revert: re-add the six-value CHECK (only after deleting any 'challenge_launch' rows).

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.alert_deliveries DROP CONSTRAINT alert_deliveries_alert_kind_check;
ALTER TABLE public.alert_deliveries ADD CONSTRAINT alert_deliveries_alert_kind_check
  CHECK (alert_kind = ANY (ARRAY['deal'::text, 'fmv'::text, 'pack_digest'::text, 'weekly_digest'::text, 'day1_onboarding'::text, 'signup_reminder'::text, 'challenge_launch'::text]));
