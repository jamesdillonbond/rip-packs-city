-- audit_20261128_sold_pack_open_tx_reads_cap_overflow_stays_due
-- dispatch_sold_pack_open_tx_reads examined up to 2500 due packs, dispatched p_max (60) of the
-- readable unsettled ones, then pushed EVERY examined pack one hour on - including the readable
-- ones the cap left out. Most due packs arrive on one tick per hour, so the drain ran at ~60-100
-- reads an hour, not 60 a tick: 11-28 10:40 AM PT, 824 readable Top Shot sold packs had never
-- been read (plus 98 waiting on a 429 retry) while the job dispatched 0 on 2 of its last 4 ticks.
-- Fix: a pack the cap left out keeps its read_next_at (still due, read next tick). Every other
-- line of the body is the live prosrc (md5 485f2811a091fcfa4f633c0f40cea5f8, = 20261127233707).
-- Revert: re-apply the dispatch_sold_pack_open_tx_reads block of 20261127233707.
CREATE OR REPLACE FUNCTION public.dispatch_sold_pack_open_tx_reads(p_max integer DEFAULT 30)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  x record;
  v_n integer := 0;
BEGIN
  DROP TABLE IF EXISTS pg_temp._sold_read_due;
  CREATE TEMP TABLE _sold_read_due ON COMMIT DROP AS
  SELECT w.collection_id, w.pack_nft_id, r.tx_hash, r.opener_address, r.block_height,
         (r.pack_nft_id IS NULL) AS no_rip,
         (r.pack_nft_id IS NOT NULL AND (
              r.tx_hash !~ '^[0-9a-f]{64}$'
              -- mainnet27 root: older blocks have no live Flow node (#181)
              OR r.block_height < 130290659
              OR r.opener_address !~ '^0x[0-9a-f]{16}$'
              OR EXISTS (SELECT 1 FROM public.moment_acquisitions ma
                          WHERE ma.source_pack_rip_id = r.id AND ma.collection_id = w.collection_id
                            AND ma.acquisition_method = 'pack_pull')
              OR EXISTS (SELECT 1 FROM public.pack_open_pulls o
                          WHERE o.collection_id = w.collection_id AND o.pack_nft_id = w.pack_nft_id)
              OR EXISTS (SELECT 1 FROM public.pack_box_contents b
                          WHERE b.collection_id = w.collection_id AND b.box_pack_nft_id = w.pack_nft_id)
              OR EXISTS (SELECT 1 FROM public.allday_pack_pull a
                          WHERE w.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
                            AND a.pack_nft_id = w.pack_nft_id)
              OR EXISTS (SELECT 1 FROM public.sold_pack_open_tx_reads q
                          WHERE q.collection_id = w.collection_id AND q.pack_nft_id = w.pack_nft_id
                            AND q.outcome IN ('pulls', 'contents', 'nothing_to_opener', 'bad_json')))) AS settled,
         EXISTS (SELECT 1 FROM public.sold_pack_open_tx_reads q
                  WHERE q.collection_id = w.collection_id AND q.pack_nft_id = w.pack_nft_id
                    AND (q.outcome IS NULL OR q.collected_at > now() - interval '1 hour')) AS waiting,
         false AS dispatched
    FROM (SELECT * FROM public.sold_pack_work
           WHERE read_next_at <= now()
           ORDER BY read_next_at
           LIMIT 2500) w
    -- per-id probe of pack_rips' (collection, pack) index; a plain join hashes every rip
    LEFT JOIN LATERAL (SELECT r0.* FROM public.pack_rips r0
                        WHERE r0.collection_id = w.collection_id AND r0.pack_nft_id = w.pack_nft_id
                        LIMIT 1) r ON true;

  FOR x IN
    SELECT * FROM _sold_read_due
     WHERE NOT no_rip AND NOT settled AND NOT waiting
     ORDER BY block_height DESC
     LIMIT GREATEST(p_max, 0)
  LOOP
    INSERT INTO public.sold_pack_open_tx_reads (collection_id, pack_nft_id, tx_hash, opener_address, request_id, dispatched_at)
    VALUES (x.collection_id, x.pack_nft_id, x.tx_hash, x.opener_address,
            net.http_get(CASE WHEN x.block_height <= 137390145
                              THEN 'http://access-001.mainnet27.nodes.onflow.org:8070'
                              ELSE 'https://rest-mainnet.onflow.org' END
                         || '/v1/transaction_results/' || x.tx_hash,
                         timeout_milliseconds := 20000),
            now())
    ON CONFLICT (collection_id, pack_nft_id) DO UPDATE
      SET request_id = EXCLUDED.request_id, dispatched_at = now(), collected_at = NULL, outcome = NULL, n_written = NULL;
    UPDATE _sold_read_due SET dispatched = true
     WHERE collection_id = x.collection_id AND pack_nft_id = x.pack_nft_id;
    v_n := v_n + 1;
  END LOOP;

  UPDATE public.sold_pack_work w
     SET read_next_at = now() + CASE WHEN d.no_rip THEN interval '6 hours'
                                     WHEN d.settled THEN interval '30 days'
                                     ELSE interval '1 hour' END
    FROM _sold_read_due d
   WHERE w.collection_id = d.collection_id AND w.pack_nft_id = d.pack_nft_id
     -- a readable pack the p_max cap left out stays DUE: pushing it an hour on held the drain
     -- to ~one cap per hour instead of one per tick (11-28: 824 never-read packs, 60-100/h)
     AND (d.no_rip OR d.settled OR d.waiting OR d.dispatched);

  RETURN v_n;
END
$fn$;
REVOKE ALL ON FUNCTION public.dispatch_sold_pack_open_tx_reads(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_sold_pack_open_tx_reads(integer) TO service_role;
