# Cowork evening pass — 2026-12-02 (from ~5:22 PM PT)

**Verdict: GREEN · 4 shipped · 0 reverted.** Trevor: "work autonomously for the next 12 hours … fix any issues you encounter." Cowork cloud with the repo attached (`add_repo`, push direct). A Claude Code session was committing concurrently until ~5:30 PM PT; every push was rebased onto its tip.

## Health at start (5:23 PM PT)
Security arms all `[]`, 0 trust-health breaches, `topshot_sold_floor_asks_found` 3. Pipeline alerts are the known classes (Panini per-walk cap, Atlas/Flow 403 base rates, candy-wallet-refresh budget). Vercel 24 h errors: the 1:20 AM PT Supabase API blip plus single section timeouts.

## Shipped
1. **Traction snapshot counted signups from the waitlist** (`20261203012715`, ledger 5:35 PM PT). `get_rpc_traction_snapshot()` read `allow_list`, which has had no row since 2026-09-08, so it reported 0 signups for three months. Real accounts (auth.users minus internal): 65, 27 in the last 30 days, all email-confirmed and signed in. Now reads accounts; waitlist kept as `waitlist_*`; adds `funnel_*_nonbot`, `engaged_sessions_7d/_30d` (97 / 458 of 4,062 non-bot sessions) and a `basis` string. The 12-01 funnel diagnosis's "0 signups" premise is corrected in its Project doc.
2. **Our own QA sweeps counted as human traffic** (same commit): `lib/bot-ua.ts` flags `rpc-qa`, `rpc-built-render`, `claude-code` (69 one-event sessions in 30 days).
3. **Pinnacle HIGH / MEDIUM / LOW held to the pin's live ask** (`20261203013410`, `_askcap`, ledger 5:45 PM PT). The 11-24 read had measured the win and left it "gated on #193", which shipped 10-23. Out-of-sample on sales since 11-24: HIGH 80.6 → 82.3 % within ±25 % (WAPE 24.3 → 22.3), MEDIUM 81.7 → 84.8 (35.9 → 29.2), LOW 71.1 → 71.1 (25.5 → 22.9). Only an ask updated within 7 days counts. The real writer applied it within the hour: 79 pins capped, 0 left above a fresh ask; the live pin page shows FMV = floor ask. Pin + drift-guard registration; 326/326 DB pins green locally.
4. **Panini Collection tab: 25 s read budget** (`bba17e5`, ledger 5:50 PM PT). Three 8 s `RPC_READ_TIMEOUT`s today. The largest walked collector (29,422 cards) reads in 24 s cold / 2.5 s warm; the cost is per-card serial lookups on the 15 GB serials table, so the lever is the wait (same as `/api/wallet-summary`). Tests + planted defect.

## Measured, nothing to change
- **Sign-in is not leaking.** 56 magic-link requests from 40 browsers in 30 days; every account created in 45 days confirmed. The one leak after sign-up (accounts with no saved wallet) was already addressed 11-30 (inline add-wallet form on `/dashboard/packs`); its most persistent case last visited before that fix.
- **Golazos 0 sales since 11-24 10:27 AM PT is a real lull, not a blind lane.** 0 `A.87ca73a41bb50ad5.Golazos.Withdraw` events over ~894k blocks, 0 failed pages; positive control (the 11-23 00:00 UTC hour) 82 Withdraws = 82 recorded sales.
- **`ownership-onchain-walk`** walked 3,200 wallets/day through 11-30 and 1,600/day on 12-01 and 12-02 (4 → 2 runs/day), because its only trigger is a GitHub schedule. It hits its budget every run. Moving it to cron-job.org needs the ingest token — yours (already listed in focus.md's 12-02 5:28 PM steer).
- **Entity-page section timeouts** are rare tails (means 50–300 ms over 4 months) and degrade one section, not the page.
- **Register / feedback / inbox:** 6 open + 2 partial known-issues, all blocked (Dune credits until 12-13, your decisions, or the 12-07 gate read). Feedback queue and beta inbox fully drained. Inbox dispositioned.
- **Panini parity matrix** is complete for every row RPC has data for. All Day and Candy already apply the ask ceiling in fmv-recalc.

## Queued for Trevor / Claude Code
1. **[P3, Trevor, 0 nights] Re-sign the monthly strategy review prompt before 01-01.** The repo copy now reads the right traction fields; the live task `trig_01J7M3Qv6XoiB3u8kvQWhdJB` is laptop-bound, so only a laptop-linked Cowork session can update it (`update_trigger` + your approval).
2. **[P3, Trevor, carried] cron-job.org entry for `ownership-onchain-walk`** if you want it back at 4 runs/day (needs the ingest token typed into the console — not something I do).

## Falsifier owed (from Wed 12-09) — Pinnacle `_askcap`
Read-only. Holds if HIGH ≥ ~80 and MEDIUM ≥ ~81 within ±25 %; clearly worse → `DROP TRIGGER pinnacle_catalog_cap_priced_at_live_ask_trg ON public.pinnacle_catalog; DROP FUNCTION public.pinnacle_catalog_cap_priced_at_live_ask();`

```sql
with s as (
  select ps.render_id, ps.sale_price_usd p, ps.sold_at from pinnacle_sales ps
  where ps.sold_at >= '2026-12-03 01:35+00' and ps.render_id is not null and ps.sale_price_usd > 0
), j as (
  select s.p, f.fmv_usd fmv, f.fmv_confidence c
  from s cross join lateral (select fmv_usd, fmv_confidence from pinnacle_fmv_history h
    where h.render_id = s.render_id and h.computed_at <= s.sold_at - interval '1 day'
    order by computed_at desc limit 1) f
  where f.fmv_usd > 0
)
select c, count(*) n, round(100.0*avg((abs(fmv/p-1)<=0.25)::int),1) w25, round(100*sum(abs(fmv-p))/sum(p),1) wape
from j group by 1 order by 1;
```

## Revert paths
All in the ledger entries above (5:35, 5:45, 5:50 PM PT 12-02).
