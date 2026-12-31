# Daytime monitor — 12-30 5:33 PM PT — MFL listing board still passed 8 s twice after the 5:05 PM index fix (SYMPTOM, observed under IO saturation)

**Run state:** healthy otherwise. `rpc_ops_snapshot()` clean (security 0/0/0/0, stalled `[]`, trust 44/44 ok, sentinel 0), `check_pgcron_recent_failures()` empty, CI + E2E DOM Smoke + Smoke green on `5cdaf89`/`6224fc8`, latest code deploy `6224fc8` READY (tip `5cdaf89` docs-only, CANCELED by ignoreCommand as expected), both live dashboards' objects all exist. ⚠ Positive control at 5:35 PM PT: **8 of 11 active sessions in IO wait — in a spell.** Probing stopped there.

## Candidate 1 — `[flow-items/listing-board] read exceeded 8000ms` after migration `20261231010246`

- **Source:** Vercel runtime errors, route `/[collection]/market` — `revalidating cache with key: rpc-kept-read-mfl-listings-v1-["every-age"]` last at 5:08 PM PT, `["default-age"]` + `read failed (RPC_READ_TIMEOUT)` last at 5:32 PM PT. Both after the 5:05 PM PT ledger entry (ladder index + vacuum threshold, "board, cold: 9,691 → 3,686 pages").
- **Read:** the ledger entry itself says "under a storage stall it can still pass 8 s", and both hits are background revalidations (visitors keep the saved copy). pgss for `get_mfl_listing_board_v2`: 22,886 calls, mean 915 ms, max 20.4 s, 154 blocks read/call (pooled across the fix — do not read it as the fix's effect).
- **Risk:** low; no user-visible empty state observed.
- **Suggested action:** symptom observed under saturation — re-measure in a quiet window before acting. Split the 24 h error count on 5:05 PM PT; only a hit in a quiet window (IO wait not the majority) says the remaining catalogue/age reads need another lever.

## Noted, not filed (known / base rate)
- `topshot-store-sales` 27/360 and `atlas-pack-market` 14/350 fails in 6 h — Atlas challenge base rate (ledger, line ~413); last ok after last fail on both.
- Other runtime timeouts (panini-collection 25 s, panini product-top-players, panini set-slug, franchise panel, wallet-packs held value) — one or two each, consistent with the spell.
