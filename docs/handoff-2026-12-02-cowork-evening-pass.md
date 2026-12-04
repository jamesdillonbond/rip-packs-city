# Cowork evening pass — 2026-12-02 (from ~5:22 PM PT)

**Verdict: GREEN · 14 shipped · 0 reverted** (12 on 12-02, 2 on 12-03 afternoon). Trevor: "work autonomously for the next 12 hours … fix any issues you encounter." Cowork cloud with the repo attached (`add_repo`, push direct). A Claude Code session was committing concurrently until ~5:30 PM PT; every push was rebased onto its tip.

## Health at start (5:23 PM PT)
Security arms all `[]`, 0 trust-health breaches, `topshot_sold_floor_asks_found` 3. Pipeline alerts are the known classes (Panini per-walk cap, Atlas/Flow 403 base rates, candy-wallet-refresh budget). Vercel 24 h errors: the 1:20 AM PT Supabase API blip plus single section timeouts.

## Shipped
1. **Traction snapshot counted signups from the waitlist** (`20261203012715`, ledger 5:35 PM PT). `get_rpc_traction_snapshot()` read `allow_list`, which has had no row since 2026-09-08, so it reported 0 signups for three months. Real accounts (auth.users minus internal): 65, 27 in the last 30 days, all email-confirmed and signed in. Now reads accounts; waitlist kept as `waitlist_*`; adds `funnel_*_nonbot`, `engaged_sessions_7d/_30d` (97 / 458 of 4,062 non-bot sessions) and a `basis` string. The 12-01 funnel diagnosis's "0 signups" premise is corrected in its Project doc.
2. **Our own QA sweeps counted as human traffic** (same commit): `lib/bot-ua.ts` flags `rpc-qa`, `rpc-built-render`, `claude-code` (69 one-event sessions in 30 days).
3. **Pinnacle HIGH / MEDIUM / LOW held to the pin's live ask** (`20261203013410`, `_askcap`, ledger 5:45 PM PT). The 11-24 read had measured the win and left it "gated on #193", which shipped 10-23. Out-of-sample on sales since 11-24: HIGH 80.6 → 82.3 % within ±25 % (WAPE 24.3 → 22.3), MEDIUM 81.7 → 84.8 (35.9 → 29.2), LOW 71.1 → 71.1 (25.5 → 22.9). Only an ask updated within 7 days counts. The real writer applied it within the hour: 79 pins capped, 0 left above a fresh ask; the live pin page shows FMV = floor ask. Pin + drift-guard registration; 326/326 DB pins green locally.
4. **Panini Collection tab: 25 s read budget** (`bba17e5`, ledger 5:50 PM PT). Three 8 s `RPC_READ_TIMEOUT`s today. The largest walked collector (29,422 cards) reads in 24 s cold / 2.5 s warm; the cost is per-card serial lookups on the 15 GB serials table, so the lever is the wait (same as `/api/wallet-summary`). Tests + planted defect.
5. **Panini binder opens on the reader's linked Panini username** (ledger 6:05 PM PT). With no URL / device wallet, `PaniniCollection` asks `/api/profile/me` then `/api/profile/collector-identities?summary=0` (new flag skips the expensive summary) and loads the first `panini-blockchain` username, unless the reader already typed one.
6. **Email-settings copy stopped promising what nothing does** (ledger 6:10 PM PT). `/dashboard/notifications`: the address is the sign-in one; the weekly digest goes out every week; saving does not wait on the confirmation link. Concierge field dictionary corrected to match.
7. **Analytics portfolio reads a whale wallet in one call; hold-time counts in SQL** (`fbe409f`, `20261203022119`, ledger 6:30 PM PT). `/api/analytics` read `get_wallet_moments_with_fmv` as 10 offset pages that each re-ranked the wallet; now one 10k-row read on a 25 s budget (`maxDuration` 30). `/api/wallet-hold-time` paged `moment_acquisitions` and 500'd on its own 8 s timeout; now `get_wallet_hold_time_buckets()` (identical counts on the 6 largest wallets) and timeouts answer 503.
8. **Three more routes answered their own read timeout as 500** (`bbbc3a2`, ledger 6:40 PM PT). `wallet-cost-basis`, `wallet-sales-history` and `topshot-serial-search` rethrew read errors as `new Error(message)`, dropping `RPC_READ_TIMEOUT`. Fixed + a tree-walk guard over every `boundedRead` route (139) banning the expression at zero.
9. **Analytics page retries a retryable wallet timeout once** (`54a137d`, ledger 6:45 PM PT). Live check of item 7 on the 15.9k-Moment wallet behind your dashboard's "My offers" link: cold 503 at 26.8 s (honest, retryable), then 200 at 17.5 s, then 2 s warm; the function is ~1 s warm, so only a cold cache misses. The page now asks once more on a `retryable: true` 503 instead of showing "try again in a minute".
10. **`/api/wallet-backfill` stops its walk at 220 s, not 260 s** (`dadd4d1`, ledger 7:12 PM PT). Two first-time whale walks today were killed at the 300 s wall with no run row and no continuation: the loop honoured its deadline, but the post-loop steps ran ~50 s at p99 (142 deadline-cut runs logged elapsed p99 311 s). A cut walk re-dispatches itself, so this costs a hop, not coverage. `__tests__/wallet-backfill-deadline-margin.test.ts` pins wall − deadline ≥ 60 s. **Falsifier:** heartbeat rows with no matching `wallet-backfill` row should fall from ~2/day toward 0. First read (9:20 PM PT): 19 of 19 walks since the deploy wrote their row; slowest deadline-cut run 250 s (was up to 313 s).
11. **Cost basis counted a Moment twice when one purchase sat in `moment_acquisitions` twice** (`ef4c5a6`, ledger 8:47 PM PT). Two April browser backfills wrote the same buys under synthetic tx ids `smm:<id>` / `ws:<id>` (20 extra rows over 3 wallets, $4,009 of cost and its FMV counted twice; an earlier "33" was a join fan-out). `/api/wallet-cost-basis` now keeps one row per held Moment, the latest purchase, as `get_wallet_summary` already did. Live on the dashboard wallet: tracked 8,788 → 8,770. **12. Trevor approved the delete (9:20 PM PT):** migration `20261203052358` backed up and deleted the 20 rows and added a guard that skips a new `ws:`/`smm:` placeholder whose purchase is already recorded (ledger 9:26 PM PT, `383e585`). 0 repeat groups left; pin + 328/328 DB invariants green locally.

13. **12-03 afternoon — sentinel stopped re-emailing an unchanged warning** (`9597466`, ledger 12-03 4:10 PM PT). `sentinelShouldNotify()` sends on a critical, a scheduled report, a first non-ok after ok, or a changed set; an unchanged warn set is recorded as `suppressed:unchanged`. 7 tests. Falsifier: the 5:04 PM PT sweep should log `suppressed:unchanged` and send nothing.
14. **12-03 afternoon — Portfolio counts are held Moments** (`a8a996f`, `20261204002539`, ledger 12-03 4:31 PM PT). Held Time Distribution and the cost-basis "of N moments" counted every acquisition row (sold Moments, re-buys): one wallet holding 17 read "21,803 moments tracked". Now only held Moments, once each at their latest purchase. Dashboard wallet: 16,199 → 15,935 (held 15,940; the header's 15,929 comes from another source, 6–11 apart, not traced). MATERIALIZED hash-join shape: 0.36 s on the 55k-row wallet where the EXISTS form took 8.1 s cold. Pin R6 + planted defect.

## Measured, nothing to change
- **All Day backtest drift (7 d median ratio 1.27, HIGH 32 % within ±25 %) is a clearance sweep, not mispricing.** One buyer (`0x76e47ffc`) bought 2,086 listings from 30 sellers across 682 editions since 11-18 at ~13¢, clearing the 5–8¢ asks; the backtest scores each sale against a price ≥ 1 day old. Today's FMV on the 197 editions that sold under 8¢ in 2 days: median 9¢, under the current floor ask 12¢, 5 h old; 15 above their ask. Top Shot: published ratio 1.00, HIGH 81 % within ±25.
- **Section-timeout tails re-checked:** `get_set_activity` 47 timeouts in 76,602 calls (295 ms mean); rookies cohort stats 33 ms warm (the cost is cold I/O); Panini deal boards are an hourly snapshot (deriving WC from the all-product read is not equivalent: 1,954 deals vs a 600 cap).
- **Sign-in is not leaking.** 56 magic-link requests from 40 browsers in 30 days; every account created in 45 days confirmed. The one leak after sign-up (accounts with no saved wallet) was already addressed 11-30 (inline add-wallet form on `/dashboard/packs`); its most persistent case last visited before that fix.
- **Golazos 0 sales since 11-24 10:27 AM PT is a real lull, not a blind lane.** 0 `A.87ca73a41bb50ad5.Golazos.Withdraw` events over ~894k blocks, 0 failed pages; positive control (the 11-23 00:00 UTC hour) 82 Withdraws = 82 recorded sales.
- **`ownership-onchain-walk`** walked 3,200 wallets/day through 11-30 and 1,600/day on 12-01 and 12-02 (4 → 2 runs/day), because its only trigger is a GitHub schedule. It hits its budget every run. Moving it to cron-job.org needs the ingest token — yours (already listed in focus.md's 12-02 5:28 PM steer).
- **Entity-page section timeouts** are rare tails (means 50–300 ms over 4 months) and degrade one section, not the page.
- **Register / feedback / inbox:** 6 open + 2 partial known-issues, all blocked (Dune credits until 12-13, your decisions, or the 12-07 gate read). Feedback queue and beta inbox fully drained. Inbox dispositioned.
- **Dependabot #34 (cross-spawn, critical)** is deliberate: `f22eb5b` pinned 7.0.6 back because 7.1.2 is inside the 7-day `min-release-age` gate; the 12-05 scheduled task bumps it. Dev-only, Windows-only exploit path.
- **Panini parity matrix** is complete for every row RPC has data for. All Day and Candy already apply the ask ceiling in fmv-recalc.

## Queued for Trevor / Claude Code
1. ✅ **RESOLVED 10:26 PM PT** — monthly strategy review prompt pushed live with `update_trigger` ("prompt re-signed by LAPTOP-E3BDP9VS"), read back identical: signups from accounts, non-bot funnel, the 11-17 product-rules line kept. Repo copy updated to match.
2. ✅ **RESOLVED 12-03 ~8:20 AM PT** — second daily ownership-walk run added: cron-job.org job 9002262, a clone of 8021675 (auth header carried, never read), `30 1 * * *` UTC = 5:30 PM PT; read back from a fresh load (same route, no query, Authorization key present). First tick 12-03 5:30 PM PT — expect an `ownership-onchain-walk` run row then. Same session audited all 78 console jobs: see the 12-03 9:1x AM PT ledger entry.

3. ✅ **12-03 evening — owed checks moved out of the thread.** Sentinel suppression verified (5:04 PM PT sweep: `suppressed:unchanged`, nothing sent; 3:04 and 4:04 had sent). Evening ownership walk verified (5:30 PM PT: heartbeat + ok run, 37,746 rows, 800 wallets; with the morning runs today walked ~2,400 wallets). The Pinnacle `_askcap` and wallet-backfill deadline falsifiers below are now scheduled task `trig_01UyZT8LAjn4aDfKFCvj3Jn6` (Tue 12-09 2:13 PM PT, fresh session, writes "↳ Read 12-09" lines under items 3 and 10). The R125 paired read + GHA watchdog check stay on `trig_01DzxkaZxPVF1kfRTZ3yAXDL` (12-09 1:37 PM PT). Portfolio header vs held count (15,929 vs 15,940): not a defect — the wallet is still buying (cache 15,954 at 11:10 PM PT); each figure is a snapshot of a live list.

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
All in the ledger entries above (5:35, 5:45, 5:50, 6:05, 6:10, 6:30, 6:40, 6:45, 7:12, 8:47, 9:26 PM PT 12-02).
