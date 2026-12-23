# Claude Code 12-21 5:26 PM PT — wallet-intel whale wallet: re-check outside the IO spell

**Status: OPEN — one measurement, then a decision.**

## What shipped (12-21 ~5:19 PM PT, ledger)
`/api/public/wallet-intel` (the `/share/<wallet>` intel overlay) read budget 8 s → 25 s, `maxDuration` 60. There were ~40 `get_wallet_intel_summary read exceeded 8000ms` in 23 h, spread through the day.

## What is not yet proven
The largest wallet in `wallet_holdings_snapshot` (52,120 Top Shot Moments):
- 1.06 s warm (482k buffer hits, plan fine) and 16 s / 30 s+ cold, ~5:05–5:10 PM PT.
- Live on the new deploy at ~5:24 PM PT: **500 at 25.5 s**. SQL right after: **> 45 s**, with 9 of 11 active backends in IO wait (the afternoon spell).
- A 15,882-Moment wallet: 200 in 0.5 s.

## The re-check (any session, after ~8 PM PT or in the overnight pass)
1. `curl -s -w '%{http_code} %{time_total}\n' "https://www.rippackscity.com/api/public/wallet-intel?wallet=0x4d2c9216f1dca098&_cb=$RANDOM"`, twice.
2. If the first is 200 under 25 s: close this. The budget is enough outside spells, and spell-time failures are the estate's, already tracked.
3. If it 500s at 25 s on a quiet minute: the lever is a per-wallet precompute of this RPC's jsonb (the snapshot-ladder pattern: serve last-good, refresh in the background), not a larger budget. The 30 s service_role ceiling is the hard limit.

Also counted that afternoon: `/api/wallet-summary` has the same warm/cold shape (0.95 s / 17.9 s). It already has a 20 s bound and a 6 h stale window by design, so it was left alone.

## Re-check, 6:30 PM PT (spell easing: 1 of 4 active backends in IO wait)

| request | result |
|---|---|
| 1 (cold) | **200 in 19.9 s**, full intel (the old 8 s bound would have failed it) |
| 2 (seconds later) | **500 at 25.5 s** (`read exceeded 25000ms`, region `cle1`) |
| SQL `EXPLAIN` straight after | 3.06 s (478k hit, 3.7k read) |
| 3–5 | **200 in 2.1 / 2.0 / 1.6 s** |

- **Partly resolved:** outside the spell the bound now answers this wallet, cold and warm, in 4 of 5 requests.
- ⚠ **Unexplained:** request 2 ran with the cache warm from request 1 and still exceeded 25 s. Nothing was still running afterwards (`pg_stat_activity` empty for the function); pgss for the PostgREST form reads mean 640 ms, max 29.9 s over 16,957 calls. Untested candidates: a PostgREST pool wait, or the 5.6k-block temp spill under the API role's `work_mem`.
- **Next:** watch the `read exceeded 25000ms` count for this route over 24 h (Vercel runtime errors). If it repeats outside the spells, the precompute in "The re-check" step 3 is the lever.

## 12-22 ~6:39 AM PT: the warm half fixed in SQL; the cold half still open

- 1:05 AM PT (overnight pass): **500 at 25.57 s on a quiet minute.** That is the step-3 branch.
- Root of the WARM cost: 52,120 per-row `edition_fmv_current` lookups for 1,444 editions (208k of 232k buffers). Fixed by `20261222143625`: at ≥ 3,000 Moments, nested loops are off for the statement. Full-function buffers: 52k ~480k → 58k, 21k 175k → 34k, 390 +2.6 %. Output identical (4 wallets).
- Live right after: 52k wallet **200 in 13.2 s** cold, 1.6 s / 1.3 s warm.
- Still open: the COLD cost is the wallet's own `wallet_moments_cache` rows (≈12k heap fetches, 11k reads; 5.9 s of IO on a quiet minute). In an IO spell that alone can pass 25 s. If 24 h of Vercel logs show a `read exceeded 25000ms` outside a spell, build the step-3 precompute. Otherwise close this.

## ✅ CLOSED 2026-12-22 ~5:20 PM PT (Claude Code cloud): the precompute is not needed

- **Vercel production runtime logs**, query `get_wallet_intel_summary`, full 23 h Pro retention (12-21 6:18 PM → 12-22 5:18 PM PT): **3** `read exceeded 25000ms`, at 6:30 PM PT 12-21 (this filing's own re-check request 2), 8:59 PM PT 12-21 (in the 12-21 spell), and 1:05 AM PT 12-22 (the quiet-minute probe that led to the fix). There are **0 since the 6:39 AM PT warm fix** (`20261222143625`), ~10.5 h that include the spell running now.
- **Live probe, inside an IO spell** (9 of 10 active backends in IO wait at 5:19 PM PT), on the same 52k-Moment wallet: **200 in 13.4 s** cold, then **200 in 2.5 s**. Before the warm fix it 500'd at 25.5 s on a quiet minute.
- So step 3's condition ("a `read exceeded 25000ms` outside a spell") is not met, and the step-3 precompute is not built. **Reopen** if a `read exceeded 25000ms` for this route appears outside a spell, or a cold read inside one passes ~20 s.
