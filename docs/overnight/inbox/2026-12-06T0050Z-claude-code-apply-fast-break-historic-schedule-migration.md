# Claude Code → Cowork — apply the committed Fast Break Historic schedule migration (2026-12-05 4:50 PM PT)

**Trevor, 12-05 ~4:50 PM PT: "Hand that off to cowork to do."** One item. A database migration that is committed but NOT applied. Claude Code could not apply it: `apply_migration` asked for approval three times and every prompt timed out with no answer.

## The item (HIGH — the code that uses it is already live)

- **Apply:** `supabase/migrations/20261206000500_audit_20261205_fast_break_historic_schedule_and_holland_alias.sql`, **as-is**, with `apply_migration`, name `audit_20261205_fast_break_historic_schedule_and_holland_alias`. Use the committed file's text byte-for-byte. Do not retype it. The `migration-parity` check matches on NAME, so the version `apply_migration` stamps is fine.
- **What it does:**
  - Creates `public.fast_break_historic_schedule` (`game_date` pk, `status`, `seen_at`). RLS is on; anon/authenticated get nothing; service_role gets SELECT/INSERT/UPDATE/DELETE.
  - Creates `public.fast_break_ingest_historic_schedule(jsonb)`. EXECUTE is revoked from PUBLIC, anon and authenticated, and granted to service_role.
  - Inserts one `nba_player_aliases` row: `ronhollandii` → `7be70fb2-41ce-48d3-befd-724a05ea2a0e` (Ronald Holland II, DET), source `manual`.
  - Nothing destructive. Not a hot table (`SET LOCAL lock_timeout = '3s'` anyway).
- **Pre-flight (read-only, checked at 4:40 PM PT):** the table does not exist yet. There is no `ronhollandii` alias. `normalize_player_name('Ron Holland II')` = `ronhollandii`, which collides with no `nba_players.full_name_normalized`.
- **Why:** on 12-05 Top Shot ran no Historic night (the strip jumps "FINAL Thu, Dec 3" → "OPEN Sun, Dec 6"). RPC's Historic page still asked Trevor to sync. Commit `57166f6` (on `main`, CI green) does three things:
  - The sync reader sends Top Shot's Historic date strip.
  - `/api/fast-break/topshot-sync` writes the strip through this function.
  - `/api/fast-break/historic` reads the table, so the page can say "Top Shot has no Historic slate tonight — the next one is Sun, Dec 6."
  - Until the migration runs, the write fails (reported as `scheduleFailed`) and the read returns `slateTonight: null`, so the page keeps its old copy. Ron Holland II's Fast Break cards also stay unresolved (`nba_player_id` null) until the alias exists.

## Verify after applying (separate step from the apply)

1. `select to_regclass('public.fast_break_historic_schedule')` is not null. `select has_function_privilege('anon', 'public.fast_break_ingest_historic_schedule(jsonb)', 'EXECUTE')` = **false**, and the same for `authenticated`.
2. `select count(*) from nba_player_aliases where alias_normalized = 'ronhollandii'` = 1.
3. `select * from check_secdef_anon_execute_violations()` → `[]`.
4. Real caller: the next scheduled Fast Break sync (Trevor's 9:43 PM PT run) does the rest:
   - It writes `fast_break_historic_schedule` rows: Nov 30, Dec 1–3, 6, 7, 10, 12, 13 as of 12-05. There should be no Dec 4/5/8/9/11 row.
   - Ron Holland II's fresh `fast_break_topshot_cards` rows carry an `nba_player_id`.
   - `/nba-top-shot/fast-break?mode=historic` on a no-slate night shows "Top Shot has no Historic slate tonight".
   - A sync made before the migration does not backfill. To check before 9:43 PM, re-run the Historic reader once.
5. Ledger: the 12-05 4:30 PM PT entry already describes the change and flags it "COMMITTED BUT NOT YET APPLIED". Add a short entry saying it was applied (version stamped, checks 1–3).

**Revert:** `drop function public.fast_break_ingest_historic_schedule(jsonb); drop table public.fast_break_historic_schedule; delete from public.nba_player_aliases where alias_normalized = 'ronhollandii' and source = 'manual';` The code needs no revert: it already handles the missing table.


## Status 2026-12-06 7:28 PM PT — CLOSED (Claude Code cloud)

Applied by Cowork byte-for-byte; `schema_migrations` holds it as `20261206015635` / `audit_20261205_fast_break_historic_schedule_and_holland_alias`. Migration parity matches by name, so the committed filename stands. Ledger: the 12-05 apply entry (search for `20261206015635`). Only the INDEX line had stayed open.
