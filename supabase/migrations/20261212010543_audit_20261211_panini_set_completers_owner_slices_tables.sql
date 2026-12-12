-- audit_20261211_panini_set_completers_owner_slices_tables
-- 2026-12-11 ~5:15 PM PT (Cowork cloud). Part 1 of the owner-sliced Panini Set Completers refresh (see the next
-- migration, audit_20261211_panini_set_completers_owner_slices_functions, for why). Working tables only.
-- Revert: DROP TABLE public.panini_set_owner_counts; DROP TABLE public.panini_set_completers_state;

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.panini_set_owner_counts (
  owner          text    NOT NULL,
  product_set_id integer NOT NULL,
  set_name       text    NOT NULL,
  owned          integer NOT NULL,
  PRIMARY KEY (owner, product_set_id, set_name)
);
CREATE INDEX IF NOT EXISTS panini_set_owner_counts_lower_owner_idx ON public.panini_set_owner_counts (lower(owner));
CREATE INDEX IF NOT EXISTS panini_set_owner_counts_set_idx ON public.panini_set_owner_counts (product_set_id, set_name);
ALTER TABLE public.panini_set_owner_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.panini_set_owner_counts FROM anon, authenticated;
COMMENT ON TABLE public.panini_set_owner_counts IS
  'Panini Set Completers working table (2026-12-11): players held per (Panini username, product, set name), from panini_card_serials. Written only by refresh_panini_set_completers_step(); no anon / authenticated access.';

CREATE TABLE IF NOT EXISTS public.panini_set_completers_state (
  id                      integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  owner_cursor            text        NOT NULL DEFAULT '',
  cycle_started_at        timestamptz,
  last_cycle_completed_at timestamptz,
  last_step_at            timestamptz,
  last_step               jsonb
);
INSERT INTO public.panini_set_completers_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.panini_set_completers_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.panini_set_completers_state FROM anon, authenticated;

