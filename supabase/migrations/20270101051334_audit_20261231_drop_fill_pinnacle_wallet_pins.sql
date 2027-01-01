-- 2026-12-31 (Cowork cloud). fill_pinnacle_wallet_pins (20270101041602, the same evening) has no caller since a81d5a6 went live: write_pinnacle_first_read (20270101044720) replaced it.
-- REVERT: re-run the CREATE, REVOKE and GRANT in 20270101041602.
DROP FUNCTION public.fill_pinnacle_wallet_pins(text, jsonb);
