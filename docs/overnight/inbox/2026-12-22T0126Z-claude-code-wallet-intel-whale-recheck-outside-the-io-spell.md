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
