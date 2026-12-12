-- audit_20261212_drop_get_panini_product_first_sale
-- 2026-12-12 (Trevor: "I don't think we need to differentiate what's licensed or not"). The product-page licence line
-- (12-11) is removed, and this function was its only reader's source. No cron or function references it.
-- Revert: re-apply 20261212015636_audit_20261211_get_panini_product_first_sale.sql.
drop function if exists public.get_panini_product_first_sale(integer[]);
