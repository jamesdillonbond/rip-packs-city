-- audit_20261202_pinnacle_owner_discovery_on_pg_cron
--
-- 2026-12-02 (Claude Code cloud; Trevor: "Clean them up as much as you can" — the lanes whose only caller is a
-- GitHub schedule).
--
-- WHY. pinnacle-owner-discovery (backward scan of A.edf9df96c92f4595.Pinnacle.Deposit, nft_id -> owner into
-- pinnacle_ownership_snapshots) had ONE caller: .github/workflows/pinnacle-owner-discovery.yml at 6,26,46 * * * *.
-- GitHub now delivers each scheduled workflow ~1-3x/day (cron-and-schedulers.md, 2026-12-02 RE-DERIVED): 4 runs in
-- the 72 h to 12-02 5 PM PT. At 2,000 blocks a run the walk from ~144.17M back to the access-node floor
-- (~137.39M, block 137,390,342) is ~3,400 runs — years at that rate — and pinnacle-nft-resolver's unresolved head
-- (85 'trade' rows) waits on its owner rows.
--
-- WHAT. (1) Vault gate key `cron_gate_key__pinnacle-owner-discovery`, generated in SQL, never selected (the
-- 20261014155620 recipe; shape + no-collision asserted). The function accepts it since v57 (1e3664cd0, deployed
-- 12-02 via edge-fn-deploy.yml, drift census clean). (2) pg_cron `rpc-pinnacle-owner-discovery`, 9,29,49 * * * *
-- (off the workflow's 6/26/46 and off :00), blocks=6000 = 24 Flow REST requests per run paced by the function's
-- INTER_CHUNK_DELAY_MS — ~18k blocks/h, ~16 days to the floor. One statement (the scheduler-freeze guard); runs
-- as postgres like the other 20 Vault-gated edge lanes. The GitHub workflow stays as a backstop (idempotent upsert,
-- cursor-held on partial scans).
--
-- ⚠ AT THE FLOOR (~mid-Dec): no floor stop exists in the function; reads below the access node's oldest block fail
-- and the cursor holds by design, so runs go ok=false. That is the cue to unschedule this job, not a defect.
--
-- anon-exec: n/a (no function created or replaced).
-- REVERT: SELECT cron.unschedule('rpc-pinnacle-owner-discovery'); the Vault secret is harmless if left
-- (delete with DELETE FROM vault.secrets WHERE name = 'cron_gate_key__pinnacle-owner-discovery').
DO $mig$
DECLARE v_md5 text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'cron_gate_key__pinnacle-owner-discovery') THEN
    PERFORM vault.create_secret(
      'rpc_pls_' || encode(extensions.gen_random_bytes(16), 'hex'),
      'cron_gate_key__pinnacle-owner-discovery',
      'Gate key for the pinnacle-owner-discovery edge function (pg_cron rpc-pinnacle-owner-discovery). 2026-12-02.'
    );
  END IF;

  IF public.cron_gate_key('pinnacle-owner-discovery') !~ '^rpc_pls_[0-9a-f]{32}$' THEN
    RAISE EXCEPTION 'pinnacle-owner-discovery gate key has the wrong shape';
  END IF;
  SELECT md5(d.decrypted_secret) INTO v_md5 FROM vault.decrypted_secrets d
  WHERE d.name = 'cron_gate_key__pinnacle-owner-discovery';
  IF (SELECT count(*) FROM vault.decrypted_secrets d
      WHERE d.name LIKE 'cron\_gate\_key\_\_%' AND md5(d.decrypted_secret) = v_md5) <> 1 THEN
    RAISE EXCEPTION 'pinnacle-owner-discovery gate key collides with another gate key';
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'rpc-pinnacle-owner-discovery') THEN
    RAISE EXCEPTION 'rpc-pinnacle-owner-discovery already scheduled';
  END IF;
END
$mig$;

SELECT cron.schedule(
  'rpc-pinnacle-owner-discovery',
  '9,29,49 * * * *',
  $cmd$SELECT net.http_get(url := 'https://bxcqstmqfzmuolpuynti.supabase.co/functions/v1/pinnacle-owner-discovery?blocks=6000', headers := jsonb_build_object('x-rpc-gate-key', public.cron_gate_key('pinnacle-owner-discovery')), timeout_milliseconds := 150000)$cmd$
);
