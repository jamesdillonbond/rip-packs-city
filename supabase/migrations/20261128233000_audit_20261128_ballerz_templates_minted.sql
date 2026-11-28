-- audit_20261128_ballerz_templates_minted
--
-- ballerz_templates held every TEMPLATE in Gaia sets 1-3 (10,024), and a template is not a
-- Baller: read 2026-11-28 with Gaia.getTotalMinted, 122 set-2 templates were never minted,
-- and sets 1 (#1-100) and 3 (#1001-1025) re-use numbers set 2 also minted. So a Baller is a
-- MINTED template, identified by (set, template) — 9,902 of them. `minted` is that count per
-- template, written by the catalog loader; NULL = not read yet (never assumed 1 or 0).
-- Revert: ALTER TABLE public.ballerz_templates DROP COLUMN minted;
-- No function is created in this file.

set local lock_timeout = '3s';

comment on table public.ballerz_templates is
  'Gaia sets 1-3 ("Ballerz") templates. A Baller is a template with minted > 0, identified by (set_id, template_id).';

alter table public.ballerz_templates add column if not exists minted integer;
comment on column public.ballerz_templates.minted is
  'NFTs minted from this template (Gaia.getTotalMinted). 0 = never minted (not a Baller anyone holds); NULL = not read.';
