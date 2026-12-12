-- audit_20261211_drop_one_pass_panini_set_completers
-- 2026-12-11 ~5:50 PM PT (Cowork cloud). The one-pass refresh_panini_set_completers() (20261212002349 / 20261212003947)
-- has no caller since 20261212010648 and is replaced by refresh_panini_set_completers_step (20261212014837).
-- Revert: re-apply the function body from 20261212003947 (no schedule).

DROP FUNCTION IF EXISTS public.refresh_panini_set_completers();
