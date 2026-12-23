-- Re-issue of 20261223052142 with the lock_timeout the lock-taking-DDL rule requires (idempotent; same value).
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.sealed_price_snapshots SET (autovacuum_vacuum_insert_scale_factor = 0.02);
