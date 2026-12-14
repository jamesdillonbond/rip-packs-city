-- audit_20261214_hero_moment_whale_budget
--
-- /api/profile/hero-moment timed out (57014) three times for one signed-in viewer at 1:20–1:23 PM PT 12-14. The
-- auto-pick reads every holding's (fmv) from the covering index: for the largest saved wallet (240,485 Moments)
-- that is 31.8k buffers — 147 ms warm, but 8.8 s COLD (6.1k disk reads, measured 2:40 PM PT), past the function's
-- 5 s statement_timeout. Same shape and same fix as the whale Trophy picker (20261214045835): a slow first open
-- beats one that can never load; warm opens are unchanged. The route's read budget rises to 30 s with it.
-- (An index on (wallet_address, fmv_usd DESC) would make it O(1) but adds a write to every wmc write — not
-- worth it for one card.)
--
-- REVERT: ALTER FUNCTION public.get_user_hero_moment(uuid) SET statement_timeout = '5s';

ALTER FUNCTION public.get_user_hero_moment(uuid) SET statement_timeout = '30s';
