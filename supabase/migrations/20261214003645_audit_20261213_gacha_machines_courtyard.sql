-- audit_20261213_gacha_machines_courtyard
--
-- 2026-12-13 (Cowork cloud; Trevor: "Keep going. Public is fine" — Phase 1 of the vaulted-card gacha scoping doc,
-- claude.ai/artifact/JqdHXqpAe8c7fgVT6sq18L). A public, honest board of vaulted-card gacha machines, Courtyard first.
--
-- SOURCE: Courtyard's own public API, https://api.courtyard.io/vending-machines (no auth; the list returns every
-- machine with price, Courtyard's stated expected value, its buyback ratio, its odds bands, pull counts and up to 50
-- "heavy hitter" cards with cert ids and Courtyard's FMV). Read through pg_net, like the ESPN lanes: one cron tick
-- reads the response the previous tick requested, then requests the next. Measured 12-13: 120 machines, 117 with odds,
-- buybackRatio 0.846 on all (90 % offer less the 6 % Courtyard fee in its NFT terms).
--
-- EVERY number on the board is either Courtyard's own figure, labelled as Courtyard's, or arithmetic on those figures:
--   stated EV ÷ price; sell-back return = buyback ratio × stated EV ÷ price (the average a ripper gets back by selling
--   every pull back); the EV range the odds bands allow (Σ p·band min .. Σ p·band max), and whether the stated EV sits
--   inside it; the chance a pull is worth the price (bands wholly at/above price .. bands reaching above it); spend =
--   pulls × price. No RPC FMV yet (Phase 2: cert-matched comps). No confidence. Platform FMV is stored as Courtyard's.
-- Snapshots are kept when a machine's price / EV / ratio / odds change (or daily), so odds changes are countable.
-- The 50 heavy hitters are Courtyard's showcase, not the whole pool: a card leaving the list means pulled or removed.
--
-- Revert: SELECT cron.unschedule('rpc-gacha-courtyard-refresh');
--   DROP VIEW public.v_insights_gacha_machines; DROP FUNCTION public.refresh_gacha_courtyard();
--   DROP FUNCTION public.gacha_odds_stats(jsonb, numeric);
--   DROP TABLE public.gacha_machine_cards, public.gacha_machine_snapshots, public.gacha_machines, public.gacha_fetches;
SET LOCAL lock_timeout = '3s';

CREATE TABLE public.gacha_fetches (
  platform     text PRIMARY KEY,
  request_id   bigint,
  requested_at timestamptz,
  status       text NOT NULL DEFAULT 'idle',     -- idle | requested | ok | error
  last_ok_at   timestamptz,
  last_error   text,
  updated_at   timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMENT ON TABLE public.gacha_fetches IS 'pg_net request state per gacha platform (one row each). Writer: refresh_gacha_courtyard(). audit_20261213.';
ALTER TABLE public.gacha_fetches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gacha_fetches FROM PUBLIC, anon, authenticated;

CREATE TABLE public.gacha_machines (
  platform          text NOT NULL,              -- 'courtyard' (collector_crypt, beezie, phygitals later)
  machine_id        text NOT NULL,
  title             text NOT NULL,
  category          text,
  category_title    text,
  tier              text,
  price_usd         numeric(12,2),
  stated_ev_usd     numeric(12,2),              -- the PLATFORM's expected value, never RPC's
  buyback_ratio     numeric(6,4),               -- share of the platform's card FMV paid on an instant sell-back
  odds              jsonb,                      -- platform odds bands as published; NULL = none published
  pulls_24h         integer,
  pulls_7d          integer,
  pulls_30d         integer,
  pulls_computed_at timestamptz,
  out_of_stock      boolean,
  low_stock         boolean,
  sale_closed       boolean,
  status            text,
  source_url        text NOT NULL,
  first_seen_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_seen_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  active            boolean NOT NULL DEFAULT true,  -- false once the platform stops listing it
  PRIMARY KEY (platform, machine_id)
);
COMMENT ON TABLE public.gacha_machines IS 'Vaulted-card gacha machines as their platform publishes them (price, stated EV, buyback ratio, odds, pulls). Platform figures only; RPC arithmetic lives in v_insights_gacha_machines. audit_20261213.';
ALTER TABLE public.gacha_machines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gacha_machines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gacha_machines TO anon, authenticated;
CREATE POLICY gacha_machines_read ON public.gacha_machines FOR SELECT TO anon, authenticated USING (true);

CREATE TABLE public.gacha_machine_snapshots (
  platform      text NOT NULL,
  machine_id    text NOT NULL,
  captured_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  price_usd     numeric(12,2),
  stated_ev_usd numeric(12,2),
  buyback_ratio numeric(6,4),
  odds          jsonb,
  pulls_24h     integer,
  terms_md5     text NOT NULL,                  -- md5 of price | EV | ratio | odds: a change = a new snapshot
  PRIMARY KEY (platform, machine_id, captured_at)
);
COMMENT ON TABLE public.gacha_machine_snapshots IS 'A row whenever a machine''s price, stated EV, buyback ratio or odds change (and at least daily). audit_20261213.';
ALTER TABLE public.gacha_machine_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gacha_machine_snapshots FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gacha_machine_snapshots TO anon, authenticated;
CREATE POLICY gacha_machine_snapshots_read ON public.gacha_machine_snapshots FOR SELECT TO anon, authenticated USING (true);

CREATE TABLE public.gacha_machine_cards (
  platform        text NOT NULL,
  machine_id      text NOT NULL,
  collectible_id  text NOT NULL,                -- e.g. CY_PSA_15234315
  grader          text,                         -- parsed from the id: PSA | CGC | BGS | SGC …
  cert            text,                         -- the grader's cert number (the cross-platform identity)
  title           text,
  tier            text,                         -- the platform's band for this card
  platform_fmv_usd numeric(12,2),               -- the PLATFORM's value, never RPC's
  first_seen_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_seen_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  listed          boolean NOT NULL DEFAULT true,  -- false = left the showcase (pulled or removed)
  PRIMARY KEY (platform, machine_id, collectible_id)
);
COMMENT ON TABLE public.gacha_machine_cards IS 'The heavy-hitter cards a platform shows for each machine (Courtyard: up to 50). Not the whole pool. listed=false = no longer shown. audit_20261213.';
CREATE INDEX gacha_machine_cards_cert_idx ON public.gacha_machine_cards (grader, cert);
ALTER TABLE public.gacha_machine_cards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gacha_machine_cards FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gacha_machine_cards TO anon, authenticated;
CREATE POLICY gacha_machine_cards_read ON public.gacha_machine_cards FOR SELECT TO anon, authenticated USING (true);

-- Arithmetic on a platform's odds bands. p = oddsPercent / Σ oddsPercent (published percents round, so they are
-- normalised and the raw sum is returned for honesty). A band straddling the price makes the chance a range.
CREATE FUNCTION public.gacha_odds_stats(p_odds jsonb, p_price numeric)
RETURNS TABLE (odds_sum numeric, ev_low numeric, ev_high numeric, chance_at_price_low numeric, chance_at_price_high numeric,
               typical_min numeric, typical_max numeric)
LANGUAGE sql IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  WITH b AS (
    SELECT (x->>'minValueUsd')::numeric AS lo, (x->>'maxValueUsd')::numeric AS hi, (x->>'oddsPercent')::numeric AS pct
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_odds->'buckets') = 'array' THEN p_odds->'buckets' ELSE '[]'::jsonb END) x
  ), t AS (SELECT sum(pct) AS s FROM b), c AS (
    SELECT b.*, sum(b.pct) OVER (ORDER BY b.lo, b.hi ROWS UNBOUNDED PRECEDING) AS cum FROM b WHERE b.pct > 0
  )
  SELECT t.s,
         round(sum(b.pct * b.lo) / nullif(t.s, 0), 2),
         round(sum(b.pct * b.hi) / nullif(t.s, 0), 2),
         round(100 * coalesce(sum(b.pct) FILTER (WHERE b.lo >= p_price), 0) / nullif(t.s, 0), 1),
         round(100 * coalesce(sum(b.pct) FILTER (WHERE b.hi >  p_price), 0) / nullif(t.s, 0), 1),
         (SELECT c.lo FROM c WHERE c.cum >= t.s / 2 ORDER BY c.lo, c.hi LIMIT 1),
         (SELECT c.hi FROM c WHERE c.cum >= t.s / 2 ORDER BY c.lo, c.hi LIMIT 1)
    FROM b, t
   GROUP BY t.s;
$$;
REVOKE EXECUTE ON FUNCTION public.gacha_odds_stats(jsonb, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gacha_odds_stats(jsonb, numeric) TO anon, authenticated, postgres, service_role;
-- anon-exec: granted (gacha_odds_stats) — pure IMMUTABLE arithmetic on its arguments, read by the anon view v_insights_gacha_machines.

-- One tick: read the response the previous tick requested (if it arrived), write it, then request the next one.
-- A missing / failed / unparsable response writes nothing and is reported (ok=false), never treated as "no machines".
CREATE FUNCTION public.refresh_gacha_courtyard()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_url   constant text := 'https://api.courtyard.io/vending-machines';
  v_f     public.gacha_fetches%ROWTYPE;
  v_resp  record;
  v_doc   jsonb;
  v_now   timestamptz := clock_timestamp();
  v_machines int := 0; v_snaps int := 0; v_cards int := 0; v_unlisted int := 0; v_retired int := 0;
  v_ok    boolean := false;
  v_err   text;
  v_req   bigint;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('refresh_gacha_courtyard')::bigint) THEN
    RETURN jsonb_build_object('ok', true, 'skipped', 'locked');
  END IF;
  INSERT INTO public.gacha_fetches (platform) VALUES ('courtyard') ON CONFLICT (platform) DO NOTHING;
  SELECT * INTO v_f FROM public.gacha_fetches WHERE platform = 'courtyard' FOR UPDATE;

  IF v_f.status = 'requested' AND v_f.request_id IS NOT NULL THEN
    SELECT r.status_code, r.error_msg, r.timed_out, r.content INTO v_resp
      FROM net._http_response r WHERE r.id = v_f.request_id;
    IF NOT FOUND THEN
      v_err := 'response not arrived';
    ELSIF v_resp.status_code IS DISTINCT FROM 200 THEN
      v_err := 'http ' || coalesce(v_resp.status_code::text, 'none') || coalesce(' ' || left(v_resp.error_msg, 200), '')
               || CASE WHEN v_resp.timed_out THEN ' (timed out)' ELSE '' END;
    ELSE
      BEGIN
        v_doc := v_resp.content::jsonb;
      EXCEPTION WHEN query_canceled OR OTHERS THEN
        v_err := 'unparsable json: ' || left(SQLERRM, 200);   -- bounded: only a variable is set after the catch
      END;
      IF v_err IS NULL AND jsonb_typeof(v_doc->'vendingMachines') IS DISTINCT FROM 'array' THEN
        v_err := 'no vendingMachines array';
      END IF;
      IF v_err IS NULL AND jsonb_array_length(v_doc->'vendingMachines') = 0 THEN
        v_err := 'empty vendingMachines array';   -- never retire the whole board on an empty answer
      END IF;
    END IF;

    IF v_err IS NULL THEN
      WITH m AS (
        SELECT e FROM jsonb_array_elements(v_doc->'vendingMachines') e WHERE coalesce(e->>'id', '') <> ''
      ), up AS (
        INSERT INTO public.gacha_machines AS g
          (platform, machine_id, title, category, category_title, tier, price_usd, stated_ev_usd, buyback_ratio, odds,
           pulls_24h, pulls_7d, pulls_30d, pulls_computed_at, out_of_stock, low_stock, sale_closed, status, source_url,
           first_seen_at, last_seen_at, active)
        SELECT 'courtyard', e->>'id', coalesce(e->>'title', e->>'id'), e->'category'->>'id', e->'category'->>'title',
               e->'tier'->>'title',
               nullif(e->'saleDetails'->>'salePriceUsd', '')::numeric, nullif(e->'saleDetails'->>'expectedValueUsd', '')::numeric,
               nullif(e->>'buybackRatio', '')::numeric,
               CASE WHEN jsonb_typeof(e->'odds') = 'object' THEN e->'odds' END,
               nullif(e->'pullCounts'->>'pulls24h', '')::int, nullif(e->'pullCounts'->>'pulls7d', '')::int,
               nullif(e->'pullCounts'->>'pulls30d', '')::int, nullif(e->'pullCounts'->>'computedAt', '')::timestamptz,
               (e->>'outOfStock')::boolean, (e->>'lowStock')::boolean, (e->'saleDetails'->>'closed')::boolean, e->>'status',
               'https://courtyard.io/vending-machine/' || (e->>'id'), v_now, v_now, true
          FROM m
        ON CONFLICT (platform, machine_id) DO UPDATE SET
          title = excluded.title, category = excluded.category, category_title = excluded.category_title, tier = excluded.tier,
          price_usd = excluded.price_usd, stated_ev_usd = excluded.stated_ev_usd, buyback_ratio = excluded.buyback_ratio,
          odds = excluded.odds, pulls_24h = excluded.pulls_24h, pulls_7d = excluded.pulls_7d, pulls_30d = excluded.pulls_30d,
          pulls_computed_at = excluded.pulls_computed_at, out_of_stock = excluded.out_of_stock, low_stock = excluded.low_stock,
          sale_closed = excluded.sale_closed, status = excluded.status, source_url = excluded.source_url,
          last_seen_at = v_now, active = true
        RETURNING 1
      ) SELECT count(*) INTO v_machines FROM up;

      UPDATE public.gacha_machines SET active = false
       WHERE platform = 'courtyard' AND active AND last_seen_at < v_now;
      GET DIAGNOSTICS v_retired = ROW_COUNT;

      -- a snapshot when terms changed since the latest one, or the latest is a day old
      WITH cur AS (
        SELECT g.machine_id, g.price_usd, g.stated_ev_usd, g.buyback_ratio, g.odds, g.pulls_24h,
               md5(concat_ws('|', g.price_usd, g.stated_ev_usd, g.buyback_ratio, g.odds::text)) AS h
          FROM public.gacha_machines g WHERE g.platform = 'courtyard' AND g.last_seen_at = v_now
      ), ins AS (
        INSERT INTO public.gacha_machine_snapshots (platform, machine_id, captured_at, price_usd, stated_ev_usd, buyback_ratio, odds, pulls_24h, terms_md5)
        SELECT 'courtyard', c.machine_id, v_now, c.price_usd, c.stated_ev_usd, c.buyback_ratio, c.odds, c.pulls_24h, c.h
          FROM cur c
          LEFT JOIN LATERAL (
            SELECT s.terms_md5, s.captured_at FROM public.gacha_machine_snapshots s
             WHERE s.platform = 'courtyard' AND s.machine_id = c.machine_id
             ORDER BY s.captured_at DESC LIMIT 1
          ) l ON true
         WHERE l.terms_md5 IS DISTINCT FROM c.h OR l.captured_at < v_now - interval '1 day'
        RETURNING 1
      ) SELECT count(*) INTO v_snaps FROM ins;

      WITH k AS (
        SELECT e->>'id' AS machine_id, i
          FROM jsonb_array_elements(v_doc->'vendingMachines') e,
               jsonb_array_elements(CASE WHEN jsonb_typeof(e->'inventory') = 'array' THEN e->'inventory' ELSE '[]'::jsonb END) i
         WHERE coalesce(i->>'collectibleId', '') <> '' AND coalesce(e->>'id', '') <> ''
      ), up AS (
        INSERT INTO public.gacha_machine_cards AS c
          (platform, machine_id, collectible_id, grader, cert, title, tier, platform_fmv_usd, first_seen_at, last_seen_at, listed)
        SELECT DISTINCT ON (k.machine_id, k.i->>'collectibleId')
               'courtyard', k.machine_id, k.i->>'collectibleId',
               CASE WHEN k.i->>'collectibleId' ~ '^CY_[A-Z]+_' THEN split_part(k.i->>'collectibleId', '_', 2) END,
               CASE WHEN k.i->>'collectibleId' ~ '^CY_[A-Z]+_' THEN substr(k.i->>'collectibleId', length(split_part(k.i->>'collectibleId', '_', 2)) + 5) END,
               k.i->>'title', k.i->>'tier', nullif(k.i->>'fmvEstimateUsd', '')::numeric, v_now, v_now, true
          FROM k
         ORDER BY k.machine_id, k.i->>'collectibleId'
        ON CONFLICT (platform, machine_id, collectible_id) DO UPDATE SET
          title = excluded.title, tier = excluded.tier, platform_fmv_usd = excluded.platform_fmv_usd,
          last_seen_at = v_now, listed = true
        RETURNING 1
      ) SELECT count(*) INTO v_cards FROM up;

      -- only for machines this answer carried: a card it no longer shows has left the showcase
      UPDATE public.gacha_machine_cards c SET listed = false
       WHERE c.platform = 'courtyard' AND c.listed AND c.last_seen_at < v_now
         AND EXISTS (SELECT 1 FROM public.gacha_machines g
                      WHERE g.platform = 'courtyard' AND g.machine_id = c.machine_id AND g.last_seen_at = v_now);
      GET DIAGNOSTICS v_unlisted = ROW_COUNT;

      v_ok := v_machines > 0;
      IF NOT v_ok THEN v_err := 'no machine rows written'; END IF;
    END IF;

    UPDATE public.gacha_fetches
       SET status = CASE WHEN v_ok THEN 'ok' WHEN v_err = 'response not arrived' AND v_f.requested_at > v_now - interval '10 minutes' THEN 'requested' ELSE 'error' END,
           last_ok_at = CASE WHEN v_ok THEN v_now ELSE last_ok_at END,
           last_error = CASE WHEN v_ok THEN NULL ELSE v_err END,
           updated_at = v_now
     WHERE platform = 'courtyard';
  ELSE
    v_err := 'nothing requested yet';
  END IF;

  -- request the next answer unless the last request is still in flight (under 10 minutes old)
  SELECT * INTO v_f FROM public.gacha_fetches WHERE platform = 'courtyard';
  IF v_f.status IS DISTINCT FROM 'requested' THEN
    v_req := net.http_get(v_url, timeout_milliseconds => 60000);
    UPDATE public.gacha_fetches SET request_id = v_req, requested_at = v_now, status = 'requested', updated_at = v_now
     WHERE platform = 'courtyard';
  END IF;

  RETURN jsonb_build_object('ok', v_ok, 'error', v_err, 'machines', v_machines, 'retired', v_retired,
                            'snapshots', v_snaps, 'cards', v_cards, 'cards_unlisted', v_unlisted,
                            'next_request_id', v_req);
END
$$;
REVOKE EXECUTE ON FUNCTION public.refresh_gacha_courtyard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_gacha_courtyard() TO postgres, service_role;
-- anon-exec: revoked (refresh_gacha_courtyard) — SECURITY DEFINER writer; revoked from PUBLIC, anon, authenticated above.

CREATE VIEW public.v_insights_gacha_machines WITH (security_invoker = on) AS
SELECT g.platform, g.machine_id, g.title, g.category, g.category_title, g.tier,
       g.price_usd, g.stated_ev_usd, g.buyback_ratio,
       round(g.stated_ev_usd / nullif(g.price_usd, 0), 4)                    AS stated_ev_pct,
       round(g.buyback_ratio * g.stated_ev_usd / nullif(g.price_usd, 0), 4)  AS sellback_return_pct,
       round(g.price_usd - g.buyback_ratio * g.stated_ev_usd, 2)             AS sellback_cost_per_pull,
       s.odds_sum, s.ev_low, s.ev_high,
       CASE WHEN g.odds IS NULL OR s.ev_low IS NULL OR g.stated_ev_usd IS NULL THEN NULL
            ELSE g.stated_ev_usd BETWEEN s.ev_low * 0.98 AND s.ev_high * 1.02 END AS stated_ev_within_bands,
       s.chance_at_price_low, s.chance_at_price_high, s.typical_min, s.typical_max,
       g.odds,
       g.pulls_24h, g.pulls_7d, g.pulls_30d, g.pulls_computed_at,
       round(g.pulls_24h * g.price_usd, 2) AS spend_24h_usd,
       round(g.pulls_30d * g.price_usd, 2) AS spend_30d_usd,
       g.out_of_stock, g.low_stock, g.source_url,
       (SELECT max(c.platform_fmv_usd) FROM public.gacha_machine_cards c
         WHERE c.platform = g.platform AND c.machine_id = g.machine_id AND c.listed)          AS top_card_fmv_usd,
       (SELECT count(*) FROM public.gacha_machine_cards c
         WHERE c.platform = g.platform AND c.machine_id = g.machine_id AND c.listed)::int     AS cards_shown,
       (SELECT count(*) FROM public.gacha_machine_cards c
         WHERE c.platform = g.platform AND c.machine_id = g.machine_id AND NOT c.listed
           AND c.last_seen_at > now() - interval '7 days')::int                               AS cards_gone_7d,
       (SELECT greatest(count(*) - 1, 0) FROM public.gacha_machine_snapshots x
         WHERE x.platform = g.platform AND x.machine_id = g.machine_id
           AND x.captured_at > now() - interval '7 days')::int                                AS terms_changes_7d,
       g.first_seen_at, g.last_seen_at
  FROM public.gacha_machines g
  LEFT JOIN LATERAL public.gacha_odds_stats(g.odds, g.price_usd) s ON true
 WHERE g.active;
COMMENT ON VIEW public.v_insights_gacha_machines IS 'Public gacha EV board: platform figures + RPC arithmetic on them (sell-back return, EV range the odds allow, chance a pull is worth the price). No RPC FMV, no confidence. audit_20261213.';
GRANT SELECT ON public.v_insights_gacha_machines TO anon, authenticated;

-- One-statement command (database.md 11-30). Every 15 minutes: read the last answer, request the next.
SELECT cron.schedule('rpc-gacha-courtyard-refresh', '4-59/15 * * * *',
  $c$SELECT public.log_pipeline_run('gacha-courtyard-refresh', now(), coalesce((x.r->>'machines')::int, 0), coalesce((x.r->>'machines')::int, 0) + coalesce((x.r->>'snapshots')::int, 0), 0, (x.r->>'ok')::boolean OR (x.r->>'error') IN ('response not arrived', 'nothing requested yet'), x.r->>'error', NULL, NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_gacha_courtyard() AS r) x;$c$);
