SET LOCAL lock_timeout = '3s';

UPDATE public.pack_distributions
   SET metadata = metadata || jsonb_build_object('retail_price_usd', '10', 'ticket_count_source', v.src), updated_at = now()
  FROM (VALUES
    ('8973', 'Top Shot on X, 2026-12-09: "10 trade tickets, 3 Moments"'),
    ('9015', 'Top Shot on X, 2026-12-15 (status 2132603903891869983): "A 3-Moment pack is 10 tickets"')) AS v(dist_id, src)
 WHERE pack_distributions.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
   AND pack_distributions.dist_id = v.dist_id AND NOT pack_distributions.metadata ? 'retail_price_usd';

UPDATE public.pack_distributions
   SET metadata = metadata || jsonb_build_object('ticket_price', v.tickets,
                    'ticket_count_source', 'Trade-in Hub shelf, read 2026-12-18'), updated_at = now()
  FROM (VALUES ('9055', '15'), ('9049', '100')) AS v(dist_id, tickets)
 WHERE pack_distributions.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
   AND pack_distributions.dist_id = v.dist_id AND NOT pack_distributions.metadata ? 'ticket_price';

DO $do$
DECLARE v_def text; v_new text;
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_wallet_pack_history'::regproc) <> 'ae85e9d581433dd76d0bc75dc6828287' THEN
    RAISE EXCEPTION 'get_wallet_pack_history changed since this was prepared';
  END IF;
  v_def := pg_get_functiondef('public.get_wallet_pack_history'::regproc);
  v_new := replace(v_def, $splice$             CASE WHEN r.collection_id = v_ts AND pd.title ILIKE '%trade ticket%'
                  THEN round(public.pack_retail_usd(pd.metadata->>'retail_price_usd')
$splice$, $splice$             -- v51 (2026-12-31): Forge packs are sold only for tickets and their titles do not say so. A drop whose
             -- record carries ticket_price (a whole number of tickets) is priced the same way, at that count.
             CASE WHEN r.collection_id = v_ts AND (pd.title ILIKE '%trade ticket%' OR pd.metadata->>'ticket_price' ~ '^[0-9]{1,6}$')
                  THEN round(CASE WHEN pd.metadata->>'ticket_price' ~ '^[0-9]{1,6}$' THEN (pd.metadata->>'ticket_price')::numeric
                                  ELSE public.pack_retail_usd(pd.metadata->>'retail_price_usd') END
$splice$);
  IF v_new = v_def THEN RAISE EXCEPTION 'nothing to replace'; END IF;
  EXECUTE v_new;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_wallet_pack_history'::regproc) <> '64bc8d91f9e72989304cc749ffdf5c53' THEN
    RAISE EXCEPTION 'spliced body is not the committed one';
  END IF;
END $do$;
