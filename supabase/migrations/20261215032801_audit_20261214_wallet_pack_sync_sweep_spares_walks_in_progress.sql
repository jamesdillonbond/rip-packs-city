-- audit_20261214_wallet_pack_sync_sweep_spares_walks_in_progress — 2026-12-14 ~7:30 PM PT (Cowork cloud;
-- follow-up to 20261215014921, Trevor: "Yes", "Keep going").
--
-- THE DEFECT: sweep_saved_wallet_pack_syncs re-requested any sync still open after 2 hours, and
-- request_wallet_pack_sync resets pages/packs to 0 and starts again at page 1. The identity walk takes one
-- 200-pack page per collector tick (~5 min), so a wallet with more than ~24 pages can never finish: rigged's
-- forced walk (dispatched 5:49 PM PT) was healthy at page 20, 3,800 packs, 0 errors at 7:25 PM PT, and would
-- have been restarted from page 1 by the 8:17 PM PT sweep.
--
-- THE FIX: an open sync counts as lost only when it has been open 2 hours AND its wallet has no page request
-- in flight (an uncollected pack_nft_identity_requests row, kind 'wallet', dispatched in the last 30 minutes;
-- a moving walk always has one, since each tick collects a page and dispatches the next). Both the hourly
-- sweep and request_wallet_pack_sync (which the binder's pack-history route calls on view) apply it.
-- Ordering (stalest first), limit and cadence are unchanged. The pending partial index
-- (idx_pack_nft_identity_requests_pending) serves the probe.
--
-- Revert: re-apply the function blocks of 20261215014921 (sweep) and 20261119050000 (request).
-- anon-exec: unchanged (sweep_saved_wallet_pack_syncs) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false, authenticated=false.
-- anon-exec: unchanged (request_wallet_pack_sync) — CREATE OR REPLACE of an existing fn; ACL preserved, verified with has_function_privilege before apply.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.sweep_saved_wallet_pack_syncs(p_limit integer DEFAULT 10)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public', 'net', 'pg_temp'
AS $function$
DECLARE
  r record;
  v_requested int := 0;
  v_candidates int := 0;
BEGIN
  FOR r IN
    SELECT lower(sw.wallet_addr) AS wallet,
           min(coalesce(s.completed_at, s.requested_at)) AS last_touch
    FROM public.saved_wallets sw
    LEFT JOIN public.pack_wallet_sync s ON s.wallet = lower(sw.wallet_addr)
    WHERE sw.wallet_addr ~ '^0x[0-9a-f]{16}$'
      AND (s.wallet IS NULL
           OR (s.completed_at IS NOT NULL AND s.completed_at < now() - interval '3 hours')
           OR (s.completed_at IS NULL AND s.requested_at < now() - interval '2 hours'
               -- 2026-12-14: a walk with a page in flight is in progress, not lost
               AND NOT EXISTS (SELECT 1 FROM public.pack_nft_identity_requests q
                                WHERE q.collected_at IS NULL AND q.kind = 'wallet' AND q.wallet = s.wallet
                                  AND q.dispatched_at > now() - interval '30 minutes')))
    GROUP BY 1
    ORDER BY 2 ASC NULLS FIRST, 1
    LIMIT greatest(1, least(coalesce(p_limit, 10), 50))
  LOOP
    v_candidates := v_candidates + 1;
    IF (public.request_wallet_pack_sync(r.wallet, false)->>'reason') = 'dispatched' THEN
      v_requested := v_requested + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'candidates', v_candidates, 'requested', v_requested,
                            'saved_wallets', (SELECT count(DISTINCT lower(wallet_addr)) FROM public.saved_wallets WHERE wallet_addr ~ '^0x[0-9a-f]{16}$'));
END;
$function$;

CREATE OR REPLACE FUNCTION public.request_wallet_pack_sync(p_wallet text, p_force boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public', 'net', 'pg_temp'
AS $function$
DECLARE
  v_wallet text := lower(coalesce(p_wallet, ''));
  v_sync public.pack_wallet_sync%ROWTYPE;
  v_req bigint;
BEGIN
  IF v_wallet !~ '^0x[0-9a-f]{16}$' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not a Flow address');
  END IF;

  SELECT * INTO v_sync FROM public.pack_wallet_sync WHERE wallet = v_wallet;
  IF FOUND AND NOT p_force THEN
    -- in flight: requested, not completed, and not stale enough to be a lost request.
    -- 2026-12-14: a walk older than 2 hours with a page still in flight is in progress too (a large wallet
    -- takes one page per ~5-minute tick; restarting it at page 1 meant it could never finish).
    IF v_sync.completed_at IS NULL AND (
         v_sync.requested_at > now() - interval '2 hours'
         OR EXISTS (SELECT 1 FROM public.pack_nft_identity_requests q
                     WHERE q.collected_at IS NULL AND q.kind = 'wallet' AND q.wallet = v_wallet
                       AND q.dispatched_at > now() - interval '30 minutes')) THEN
      RETURN jsonb_build_object('ok', true, 'reason', 'in_progress', 'requested_at', v_sync.requested_at);
    END IF;
    IF v_sync.completed_at IS NOT NULL AND v_sync.completed_at > now() - interval '1 hour' THEN
      RETURN jsonb_build_object('ok', true, 'reason', 'fresh', 'completed_at', v_sync.completed_at);
    END IF;
  END IF;

  INSERT INTO public.pack_wallet_sync (wallet, requested_at, completed_at, pages, packs, last_error)
  VALUES (v_wallet, now(), NULL, 0, 0, NULL)
  ON CONFLICT (wallet) DO UPDATE
    SET requested_at = now(), completed_at = NULL, pages = 0, packs = 0, last_error = NULL;

  -- 2026-11-18 (#218): Atlas PackService/GetPacksByOwner, one product at a time (nba, then
  -- nfl, then laliga -- collect_pack_nft_identity chains them). Studio is HTTP 530.
  v_req := public.atlas_pack_dispatch('owner', 'nba', v_wallet, 0, NULL);

  INSERT INTO public.pack_nft_identity_requests (request_id, pack_nft_ids, n_ids, kind, wallet, after_cursor, page, product)
  VALUES (v_req, '{}', 0, 'wallet', v_wallet, NULL, 1, 'nba');

  RETURN jsonb_build_object('ok', true, 'reason', 'dispatched', 'request_id', v_req);
END;
$function$;
