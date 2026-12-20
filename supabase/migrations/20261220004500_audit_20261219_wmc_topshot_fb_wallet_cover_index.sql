-- audit_20261219_wmc_topshot_fb_wallet_cover_index
--
-- RECORD of an index BUILT CONCURRENTLY on 2026-12-19 (4:32 PM PT) by a one-statement pg_cron job
-- (jobid 1048, temporary `ALTER ROLE postgres IN DATABASE postgres SET statement_timeout='30min'`,
-- reset afterwards) — the recipe in docs/reference/database.md. This file is a no-op against
-- production, where the index already exists; it exists so the index is not fileless and a fresh
-- database gets it. ⚠ It checks the CATALOG first rather than using `CREATE INDEX IF NOT EXISTS`:
-- that form takes a SHARE lock on wallet_moments_cache BEFORE it checks, and on 12-19 it 55P03'd
-- under the 3 s lock_timeout behind the table's constant writers (harmless, but unrecordable).
--
-- WHY: the Fast Break lineup builder (/api/fast-break/tonight) reads the collector's whole Top Shot
-- wallet twice — get_fb_eligible_players_v3 and get_fb_player_moment_traits, both
--   wallet_moments_cache WHERE wallet_address = $1 AND collection_id = <Top Shot> AND player_name IS NOT NULL
-- For a 16,237-Moment wallet that was an index scan visiting ~15k scattered heap pages of a 2.3 GB
-- table: 0.7–1 s warm, 29.7 s cold (8,453 blocks read, 28.4 s I/O wait). On 12-19 during a heavy
-- estate I/O spell the route timed out at 30 s ("Couldn't build tonight's lineup") at 3:54, 4:03 and
-- 4:14 PM PT. This partial covering index lets both reads run as index-only scans over the
-- wallet's few hundred index pages; `collection_id` is INCLUDEd because both functions join
-- badge_editions on it.
--
-- Size: ~4.5M Top Shot rows; see the ledger entry for the measured size and before/after buffers.
--
-- Revert: DROP INDEX CONCURRENTLY IF EXISTS public.idx_wmc_topshot_fb_wallet_cover;
--   (one statement, no prefix — see database.md; nothing references the index by name)
set local lock_timeout = '3s';

do $$
begin
  if to_regclass('public.idx_wmc_topshot_fb_wallet_cover') is null then
    create index idx_wmc_topshot_fb_wallet_cover
      on public.wallet_moments_cache using btree (wallet_address)
      include (player_name, tier, serial_number, moment_id, edition_key, is_locked, set_name, collection_id)
      where ((collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid) and (player_name is not null));
  end if;
end
$$;
