-- resolve_topshot_username reads, and no longer tries to write (2027-01-01).
--
-- The function is STABLE, and its fallback layers (seeded_wallets, saved_wallets, user_profiles) each INSERTed the hit into
-- wallet_usernames before returning it. Postgres refuses that (0A000 "INSERT is not allowed in a non-volatile function"),
-- so a name those layers hold and the cache does not came back as an ERROR, never as the wallet they had just found.
-- Nobody was affected on the day: 0 of 152 saved and seeded usernames were missing from the cache, and callers fall
-- through to the live look-up.
--
-- NOT made VOLATILE: layer 2's write was ON CONFLICT (wallet_addr) DO UPDATE SET username = <what was typed>, so once it
-- could run, looking up a renamed collector's OLD name would have put that name back over the current one. Writing the cache
-- belongs to cache_topshot_username(), which the live look-up already calls. The answers are otherwise unchanged.
--
-- anon-exec: unchanged (resolve_topshot_username) — CREATE OR REPLACE of an existing fn; ACL preserved, service_role only, verified anon=false.
--
-- Revert: put back, before the RETURN of layers 2, 3 and 4 (each of which then errors again):
--   INSERT INTO wallet_usernames (wallet_addr, username, source, resolved_at, updated_at)
--   VALUES (v_wallet, p_username, '<seeded_wallets|saved_wallets|user_profiles>_lookup', NOW(), NOW())
--   ON CONFLICT (wallet_addr) DO UPDATE SET username = EXCLUDED.username, updated_at = NOW();  -- layer 2
--   ON CONFLICT (wallet_addr) DO NOTHING;                                                      -- layers 3 and 4
-- No data change to undo.

CREATE OR REPLACE FUNCTION public.resolve_topshot_username(p_username text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_clean text := lower(trim(p_username));
  v_wallet text;
  v_source text;
  v_resolved_at timestamptz;
BEGIN
  IF v_clean IS NULL OR v_clean = '' THEN
    RETURN jsonb_build_object('found', false, 'reason', 'empty_username');
  END IF;

  -- Layer 1: dedicated cache (fastest)
  SELECT wallet_addr, source, resolved_at INTO v_wallet, v_source, v_resolved_at
  FROM wallet_usernames
  WHERE lower(username) = v_clean
  LIMIT 1;

  IF v_wallet IS NOT NULL THEN
    RETURN jsonb_build_object(
      'found', true, 'wallet_address', v_wallet,
      'username', p_username, 'source', v_source, 'resolved_at', v_resolved_at,
      'cache_layer', 'wallet_usernames'
    );
  END IF;

  -- Layer 2: seeded_wallets
  SELECT lower(wallet_address) INTO v_wallet
  FROM seeded_wallets
  WHERE lower(username) = v_clean AND wallet_address IS NOT NULL
  LIMIT 1;

  IF v_wallet IS NOT NULL THEN
    RETURN jsonb_build_object(
      'found', true, 'wallet_address', v_wallet,
      'username', p_username, 'source', 'seeded_wallets',
      'cache_layer', 'seeded_wallets'
    );
  END IF;

  -- Layer 3: saved_wallets (user-initiated saves)
  SELECT lower(wallet_addr) INTO v_wallet
  FROM saved_wallets
  WHERE lower(username) = v_clean AND wallet_addr IS NOT NULL
  LIMIT 1;

  IF v_wallet IS NOT NULL THEN
    RETURN jsonb_build_object(
      'found', true, 'wallet_address', v_wallet,
      'username', p_username, 'source', 'saved_wallets',
      'cache_layer', 'saved_wallets'
    );
  END IF;

  -- Layer 4: user_profiles
  SELECT lower(wallet_address) INTO v_wallet
  FROM user_profiles
  WHERE lower(topshot_username) = v_clean AND wallet_address IS NOT NULL
  LIMIT 1;

  IF v_wallet IS NOT NULL THEN
    RETURN jsonb_build_object(
      'found', true, 'wallet_address', v_wallet,
      'username', p_username, 'source', 'user_profiles',
      'cache_layer', 'user_profiles'
    );
  END IF;

  -- Cache miss across all layers
  RETURN jsonb_build_object(
    'found', false,
    'username', p_username,
    'reason', 'not_in_any_cache',
    'next_step', 'call_topshot_gql_and_cache_via_cache_topshot_username'
  );
END;
$function$;
