SET LOCAL lock_timeout = '3s';
-- fmv_snapshots.id is uuid; the empty backup table was created with bigint.
ALTER TABLE public.audit_20261212_topshot_recent_sale_floor_restamp ALTER COLUMN snapshot_id TYPE uuid USING NULL;
