-- audit_20261231_sold_pack_costs_read_only_the_packs_asked_for: APPLY. Builds the committed body from the live one and refuses if either is not the expected text.
SET LOCAL lock_timeout = '3s';
DO $do$
DECLARE p text[]; d text;
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_wallet_pack_history'::regproc) <> '64bc8d91f9e72989304cc749ffdf5c53' THEN
    RAISE EXCEPTION 'get_wallet_pack_history changed since this was prepared';
  END IF;
  d := pg_get_functiondef('public.get_wallet_pack_history'::regproc);
  FOREACH p SLICE 1 IN ARRAY ARRAY[
    ARRAY[$x$WHERE buyer_address = v_wallet$x$, $x$WHERE (p_pack_ids IS NULL OR pack_nft_id = ANY (p_pack_ids)) AND buyer_address = v_wallet$x$, '4'],
    ARRAY[$x$WHERE seller_address = v_wallet$x$, $x$WHERE (p_pack_ids IS NULL OR pack_nft_id = ANY (p_pack_ids)) AND seller_address = v_wallet$x$, '1'],
    ARRAY[$x$WHERE storefront_address = v_wallet$x$, $x$WHERE (p_pack_ids IS NULL OR pack_nft_id = ANY (p_pack_ids)) AND storefront_address = v_wallet$x$, '3'],
    ARRAY[$x$WHERE opener_address = v_wallet$x$, $x$WHERE (p_pack_ids IS NULL OR pack_nft_id = ANY (p_pack_ids)) AND opener_address = v_wallet$x$, '3'],
    ARRAY[$x$WHERE owner_address = v_wallet$x$, $x$WHERE (p_pack_ids IS NULL OR pack_nft_id = ANY (p_pack_ids)) AND owner_address = v_wallet$x$, '1'],
    ARRAY[$x$WHERE v.opener_address = v_wallet$x$, $x$WHERE (p_pack_ids IS NULL OR v.pack_nft_id = ANY (p_pack_ids)) AND v.opener_address = v_wallet$x$, '1'],
    ARRAY[$x$bx WHERE bx.opener_address = v_wallet$x$, $x$bx WHERE (p_pack_ids IS NULL OR bx.pack_nft_id = ANY (p_pack_ids)) AND bx.opener_address = v_wallet$x$, '1'],
    ARRAY[$x$WHERE rr.wallet = v_wallet
  ),
  events$x$, $x$WHERE (p_pack_ids IS NULL OR rr.burst_id = ANY (p_pack_ids)) AND rr.wallet = v_wallet
  ),
  events$x$, '1'],
    ARRAY[$x$  v_sync_floor timestamptz;
BEGIN
$x$, $x$  v_sync_floor timestamptz;
BEGIN
  -- v52 (2026-12-31): p_pack_ids reads only those packs of the wallet (a page of its sales asks what each one cost). Before,
  -- 50 rows ran the whole wallet: 13 to 21 s cold with 3,000+ packs sold, and past the 600 newest the caller gave up.
  -- A box's own P/L sums the packs that came out of it, so from such a read take a box's cost, never its P/L.
$x$, '1']] LOOP
    IF (length(d) - length(replace(d, p[1], ''))) / length(p[1]) <> p[3]::int THEN RAISE EXCEPTION 'expected % of: %', p[3], p[1]; END IF;
    d := replace(d, p[1], p[2]);
  END LOOP;
  d := replace(d, 'p_sort text DEFAULT NULL::text)', 'p_sort text DEFAULT NULL::text, p_pack_ids text[] DEFAULT NULL::text[])');
  DROP FUNCTION public.get_wallet_pack_history(text, text, text, integer, integer, text, text, text, text);
  EXECUTE d;
  REVOKE ALL ON FUNCTION public.get_wallet_pack_history(text, text, text, integer, integer, text, text, text, text, text[]) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.get_wallet_pack_history(text, text, text, integer, integer, text, text, text, text, text[]) TO service_role;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_wallet_pack_history'::regproc) <> 'de092ca6219474afbdb714f07d0ab282' THEN
    RAISE EXCEPTION 'spliced body is not the committed one';
  END IF;
END $do$;
