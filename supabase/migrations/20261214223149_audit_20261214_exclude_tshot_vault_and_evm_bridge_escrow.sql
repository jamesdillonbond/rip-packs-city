-- audit_20261214_exclude_tshot_vault_and_evm_bridge_escrow
--
-- After the contract-account fix (20261214203421) two more non-collectors stayed near the top of the census boards
-- (read from the Flow access node 2:35 PM PT 12-14, contracts deployed on each account):
--   0x05b67ba314000b2d — deploys TSHOT + TSHOTExchange: the TSHOT vault, Moments swapped for the TSHOT token
--                        (119k Top Shot Moments; #2 on the Blazers board, 655 Top Shot boards)
--   0x1e4aa0b87d10b141 — deploys FlowEVMBridge + FlowEVMBridgeNFTEscrow: the Flow↔EVM bridge escrow, Moments
--                        bridged to Flow EVM (60k; 530 Top Shot boards + 1 All Day)
-- Pooled / escrowed stock whose real owners are elsewhere, not collectors. Trevor approved (2:33 PM PT).
--
-- Same pattern as 20261214203421: add to flowty_excluded_addresses (later censuses + its other readers — edition
-- top owners, edition concentration — drop them), then remove their rows from this cycle's boards and take each
-- row out of that entity's totals (exact where the account ranked; small residue elsewhere until January).
--
-- Revert: DELETE FROM flowty_excluded_addresses WHERE address IN ('0x05b67ba314000b2d','0x1e4aa0b87d10b141');
--         board rows return with the next census.

INSERT INTO public.flowty_excluded_addresses (address, label, reason, added_at) VALUES
  ('0x05b67ba314000b2d', 'TSHOT vault',
   'Deploys TSHOT / TSHOTExchange: pooled Top Shot Moments swapped for the TSHOT token — not a collector', now()),
  ('0x1e4aa0b87d10b141', 'Flow EVM bridge escrow',
   'Deploys FlowEVMBridge / FlowEVMBridgeNFTEscrow: NFTs bridged to Flow EVM are held here — not a collector', now())
ON CONFLICT (address) DO NOTHING;

DO $$
DECLARE v_tot integer; v_del integer;
BEGIN
  -- Both accounts can sit on the SAME board, and UPDATE … FROM applies only one joined row per target row,
  -- so aggregate per entity first (the first draft of this migration under-subtracted: 742 of 1,186; its
  -- count guard caught it and rolled back).
  WITH sys AS (
    SELECT f.collection_id, f.entity_kind, f.entity_key, count(*)::int AS n,
           sum(f.items) AS items, sum(coalesce(f.special_items, 0)) AS special_items
      FROM public.entity_top_fans f
     WHERE f.owner IN ('0x05b67ba314000b2d', '0x1e4aa0b87d10b141')
     GROUP BY 1, 2, 3
  ), upd AS (
    UPDATE public.entity_top_fans_totals t
       SET holders = greatest(t.holders - s.n, 0),
           items = greatest(t.items - s.items, 0),
           special_items = greatest(t.special_items - s.special_items, 0)
      FROM sys s
     WHERE t.collection_id = s.collection_id AND t.entity_kind = s.entity_kind AND t.entity_key = s.entity_key
    RETURNING s.n
  )
  SELECT coalesce(sum(n), 0) INTO v_tot FROM upd;

  DELETE FROM public.entity_top_fans f WHERE f.owner IN ('0x05b67ba314000b2d', '0x1e4aa0b87d10b141');
  GET DIAGNOSTICS v_del = ROW_COUNT;

  -- measured 2:35 PM PT: 655 + 530 + 1 = 1,186 rows, each with a totals row (v_tot = account rows covered)
  IF v_del NOT BETWEEN 1150 AND 1250 OR v_tot <> v_del THEN
    RAISE EXCEPTION 'unexpected counts: deleted %, totals updated %', v_del, v_tot;
  END IF;
  RAISE NOTICE 'deleted % board rows, adjusted % totals', v_del, v_tot;
END $$;
