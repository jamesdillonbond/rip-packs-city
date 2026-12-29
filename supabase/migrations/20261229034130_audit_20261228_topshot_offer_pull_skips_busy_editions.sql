-- 2026-12-28 — a Top Shot price with 30+ sales in 30 days is no longer pulled toward a lower open offer.
--
-- Why (a collector's report): Herbert Jones Base Set (51:2006) sold 74 times in one hour and settled at $1.92. The
-- sales model priced it at $1.89 to $1.92; the offer pull (step 1) moved it to $1.18 because the row was graded LOW
-- and a $1 offer stood. The grade was LOW for price SPREAD (0.43 against the 0.35 ceiling), not for thin sales, which is
-- the case the pull was built and measured for.
--
-- Evidence, next sale (serial over 25 in the log) against the published price and against the pre-pull price:
--   fmv_offer_pull_log 11-26 -> 12-28, LOW, 30+ sales (n 651, 77 editions): within +/-25 % 58.5 -> 72.5 %, WAPE 0.184 ->
--     0.155, median sale / price 1.16 -> 1.00. Both halves: 66.4 -> 73.6 and 56.4 -> 72.2. Without the five busiest
--     editions (n 369): 52.8 -> 62.6, WAPE level. Resampled by edition: +13.6 points, 95 % interval +4.5 to +23.9.
--   audit_20261212_lowball_offer_study, spread over 0.35, 30+ sales (n 730, 324 editions, one per edition per week, next
--     sale in 7 days): 53.6 -> 66.4 %, WAPE 0.214 -> 0.200; Jun-Aug 51.2 -> 65.9, Sep-Nov 58.3 -> 67.5.
-- Why 30 and not lower: with 5-19 sales the log favours the pull (within +/-25 % 57 vs 42 %); 20-29 is level there and
-- better unpulled in the study. ASK_ONLY, All Day and Panini are unchanged (not tested here).
--
-- Recorded in fmv_offer_pull_log as 'skipped' (tier tells it from the Legendary / Ultimate skip). The (edition_id, sold_at)
-- read stops at 30 rows. No restamp: 20 editions ($46 in total) were in this state and each reprices within a sweep.
-- Revert: re-apply the function body from 20261212232011 (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION public.fmv_snapshots_pull_topshot_thin_to_best_offer()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $fn$
declare
  c_topshot constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_bid numeric;
  v_new numeric;
  v_est numeric;
  v_tier text;
  v_pre numeric;
  v_outcome text;
  v_n int;
  v_low numeric;
  v_last timestamptz;
begin
  if new.collection_id = c_topshot
     and new.confidence in ('ASK_ONLY', 'LOW')
     and new.fmv_usd is not null and new.fmv_usd > 0
     and new.edition_id is not null
  then
    select max(o.offer_amount_usd) into v_bid
      from public.offers o
     where o.collection_id = c_topshot
       and o.edition_id = new.edition_id
       and o.status = 'open'
       and o.offer_type in ('edition', 'subedition')
       and (o.expires_at is null or o.expires_at > now());
    -- (1) the offer pull. 2026-11-13 (night): a SALES-based (LOW) price is pulled only by an offer at
    -- least 25 % of it; an ask-only price keeps the 10 % floor. Backtest, 45 d of Top Shot sales, three
    -- 15-day windows: LOW with the bid under 25 % of the price, the pull scored within +/-25 % on 8.3 / 0.0 /
    -- 22.2 % of next sales vs 16.7 / 29.4 / 22.2 % unpulled, WAPE 71 / 75 / 61 vs 30 / 41 / 66 (n 38);
    -- ASK_ONLY in the same band the pull still cut WAPE in every window (81->67, 219->48, 181->60), so it stays.
    -- 2026-11-26: on a LOW price, (a) a Legendary / Ultimate edition ignores an offer under half the price
    -- (holders accepted 0.7 % of such offers), and (b) every other tier is never pulled below half the price
    -- (median sale with a 25-40 % bid = 0.51 of the price). ASK_ONLY unchanged.
    -- 2026-11-26 (afternoon, Trevor: "we need to fix that"): the Legendary / Ultimate skip also covers an
    -- ASK_ONLY price while the edition has a market sale inside 180 days. The engine re-labels a listed
    -- edition ASK_ONLY 30 days after its last sale, so the skip used to lapse on day 30 and the price fell
    -- back to the offer (Clingan Rookie Revelation: $96 -> $37 with no new sale and no new offer).
    -- The window is 180 days (first shipped as 365; narrowed the same afternoon, Trevor's choice): unpulled prices
    -- scored 3 % within +/-25 % of the next sale vs 45 % pulled when the last sale was 181-365 days old (n 33).
    if v_bid is not null and v_bid > 0 and v_bid < new.fmv_usd
       and v_bid >= (case when new.confidence = 'LOW' then 0.25 else 0.10 end) * new.fmv_usd then
      v_pre := new.fmv_usd;
      select e.tier::text into v_tier from public.editions e where e.id = new.edition_id;
      if v_tier in ('LEGENDARY', 'ULTIMATE') and v_bid < 0.5 * new.fmv_usd
         and (new.confidence = 'LOW'
              or exists (select 1 from public.sales_market s
                          where s.edition_id = new.edition_id
                            and s.sold_at > now() - interval '180 days'))
      then
        v_outcome := 'skipped';
      -- 2026-12-28 (a collector's report, Herbert Jones 51:2006: 115 sales, trading at $1.92, published $1.18 off a
      -- $1 offer): a LOW grade on a busy edition means the price is moving, not that sales are thin. With 30+ market
      -- sales in 30 days the sales set the price. Next sale within +/-25 %: pull log 11-26 -> 12-28 (n 651, 77
      -- editions) 58.5 -> 72.5 %, WAPE 0.184 -> 0.155; offers study 06 -> 11 (n 730, 324 editions) 53.6 -> 66.4 %,
      -- 0.214 -> 0.200. Under 20 sales the pull log favours the pull (5-19: 57 vs 42 %), so do not lower the 30.
      elsif new.confidence = 'LOW'
            and (select count(*) from (select 1 from public.sales_market s
                                        where s.edition_id = new.edition_id
                                          and s.price_usd > 0
                                          and s.sold_at > now() - interval '30 days'
                                        limit 30) q) >= 30
      then
        v_outcome := 'skipped';
      else
        v_new := greatest(round(power(new.fmv_usd, 0.25) * power(v_bid, 0.75), 2), round(v_bid, 2), 0.01);
        v_outcome := 'pulled';
        if new.confidence = 'LOW' and v_new < round(0.5 * new.fmv_usd, 2) then
          v_new := round(0.5 * new.fmv_usd, 2);
          v_outcome := 'floored';
        end if;
        -- 2026-12-12 (Trevor: Terry Porter The Tour, 140 sales never under $7, published $2.99 off a $2 offer):
        -- an edition with 5+ market sales, the newest within 90 days, is never pulled below the LOWEST of its
        -- last 10 sales (capped at the pre-pull price). Study: every 2026 Top Shot edition offer under half the
        -- recent median (06-04 -> 11-11, one case per edition per month, n 7,051): next sale within +/-25 %
        -- 26.6 -> 58.3 %, WAPE 0.481 -> 0.325, sale > 2x the price 32.3 -> 6.3 %, price > 2x the sale 0.3 -> 2.0 %;
        -- held in every month and tier, active and cold. Holdout 11-12 -> 11-25 (n 1,040): 26.8 -> 55.6 %, WAPE
        -- 0.531 -> 0.357. The edge fades with the age of the last sale (0-30 d 62 vs 25 %, 31-90 d 52 vs 34 %,
        -- 91-180 d a wash, 181+ d worse), hence 90 days. Research table audit_20261212_lowball_offer_study.
        select count(*), min(z.p), max(z.t) into v_n, v_low, v_last
          from (select s.price_usd as p, s.sold_at as t
                  from public.sales_market s
                 where s.edition_id = new.edition_id and s.price_usd > 0
                 order by s.sold_at desc
                 limit 10) z;
        if v_n >= 5 and v_last > now() - interval '90 days'
           and v_new < least(round(v_low, 2), v_pre) then
          v_new := least(round(v_low, 2), v_pre);
          v_outcome := 'floored';
        end if;
        if v_new < new.fmv_usd then
          new.fmv_usd := v_new;
          new.algo_version := coalesce(new.algo_version, '') || '_bidpull';
        else
          v_outcome := null;
        end if;
      end if;
      -- 2026-11-26: record the step (see public.fmv_offer_pull_log). A failed log write must never fail the price.
      if v_outcome is not null then
        begin
          insert into public.fmv_offer_pull_log (edition_id, snapshot_computed_at, confidence, tier, pre_fmv_usd, bid_usd, fmv_usd, outcome)
          values (new.edition_id, new.computed_at, new.confidence::text, v_tier, v_pre, v_bid, new.fmv_usd, v_outcome);
        -- when-others-timeout-blind: intentional — a per-row trigger must not swallow a statement_timeout and run on unbounded.
        exception when others then
          null;
        end;
      end if;
    end if;
    -- (2) an ask-only price on an edition that has NEVER sold is held to its comparable estimate, never below the bid
    if new.confidence = 'ASK_ONLY'
       and not exists (select 1 from public.sales_market s where s.edition_id = new.edition_id)
    then
      select e.est_usd into v_est
        from public.fmv_comparable_estimates e
       where e.edition_id = new.edition_id
         and e.baseline_kind = 'set' and e.n_set >= 3
         and e.est_usd > 0
         and e.computed_at > now() - interval '3 days';
      if v_est is not null then
        v_new := greatest(round(v_est, 2), round(coalesce(v_bid, 0), 2), 0.01);
        if v_new < new.fmv_usd then
          new.fmv_usd := v_new;
          -- the estimate set the number -> _compcap; the standing bid stopped it first -> the price is AT the offer:
          -- _compcap_bidfloor (2026-11-13; All Day's suffix for the same case), not _bidpull ("between the two").
          if v_new > round(coalesce(v_bid, 0), 2) then
            new.algo_version := coalesce(new.algo_version, '') || '_compcap';
          else
            new.algo_version := coalesce(new.algo_version, '') || '_compcap_bidfloor';
          end if;
        end if;
      end if;
    end if;
  end if;
  return new;
end $fn$;

REVOKE EXECUTE ON FUNCTION public.fmv_snapshots_pull_topshot_thin_to_best_offer() FROM PUBLIC, anon, authenticated;
