-- audit_20261212_email_subscribers_per_type_optouts
--
-- Per-type email opt-outs (2026-12-12, Trevor: "Do we have the unsubscribe options broken down by
-- the types of emails sent out?" → "Yes"). Until now an email's unsubscribe link set
-- unsubscribed_at, which stops EVERY RPC email; the only per-type switch was digest_weekly.
-- Two new types, both ON by default (no one's current state changes):
--   challenge_emails  — trophy challenge launches and drops (app/api/admin/email-blast/challenge)
--   onboarding_emails — tips for new accounts (day-1 onboarding, sign-up reminders)
-- unsubscribed_at still means "stop all"; the unsubscribe page now offers both choices.
-- Revert: ALTER TABLE public.email_subscribers DROP COLUMN challenge_emails, DROP COLUMN onboarding_emails;

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.email_subscribers
  ADD COLUMN IF NOT EXISTS challenge_emails boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS onboarding_emails boolean NOT NULL DEFAULT true;
