# Overnight pass — Wed 2026-12-16 (~1:02–1:20 AM PT)

**AMBER (1 trust breach: `public_board_slow_count` = 1, already filed 12-15) · 0 shipped · idle: no-work (nothing new is SHIP-eligible; one new P3 routed to Claude Code) · oldest routed: `/nba-top-shot/collection` plain-object rejection, 10 nights (a watch since 12-15, no row in 8 days)**

Items routed 3+ nights (none broken): `/nba-top-shot/collection` plain-object rejection (10, watch only), Candy Market cold read (8, trigger-only). **#266 `get_set_activity` CLOSED tonight** on Trevor's 12-16 criterion (below).

> ⚠ Environment note, scoped to **this cloud session**: push worked from the attached cloud clone (`git push --dry-run origin HEAD:refs/heads/main` → "Everything up-to-date"). No laptop folders used. `docs/FREEZE.md` absent. Trevor's machine and Claude Code push normally; commit as usual.

## Mode and clock

- DB `now()` 09:02 UTC = **1:02 AM PT**; the shell clock agrees (PST). Genuine overnight run, not frozen.
- Production `b8e2269` (`dpl_DaiEJmBoHa6VsSDzQZix5GFmVWm8`, READY, 4:50 PM PT 12-15). Newer tips are docs-only (CANCELED by `ignoreCommand`, as designed).
- ⏱ Pacing rule 5: statement-timeout kills in the 3 h before 1:02 AM PT = **1** (prior three nights 1 / 1 / 12 by the same query; the 12 was the 12-15 evening migration window). Nothing tripped.

## Health (Section 2)

- `rpc_ops_snapshot()`: security invariants / secdef-anon / RLS-off / anon write holes all `[]`; `stalled_pipelines` `[]`; `when_others_timeout_blind` 0; `sentinel_ts_uuid_editions_48h` 0; `trust_precompute_max_age_hours` 5.35 (arms fresh); **1 breach** (`public_board_slow_count` 1 — filed 12-15T0435Z / 1640Z, not re-raised).
- Pipeline alerts: the Dune 402 `failure_rate` rows on the three `stage-topshot-acquisitions-dune-*` lanes and `gacha-onchain-cohorts-dune` (out of credits until 2027-01-14, ledger #264). Known.
- `pipeline_runs` failures 24 h (with denominators): `atlas-pack-market` 9/1,410 ("1 page(s) failed", partial-page honest), `panini-collector-walk` 3/230 (per-walk 4-min cap, honest `short in 1 collection`), `lock-check-batch` 3/48 (nba_top_shot statement timeout, last 5:08 PM PT 12-15 — evening window), `sold-pack-pull-seed` 2/24 (3:09 AM PT 12-15), UFC Aptos 2 (below). None new as a class.
- Vercel runtime errors 24 h: 32 groups. Largest: ipfs-media "another gateway answered first" 16 (by design — the losing gateway race), `/api/collection-snapshot` 20 s read 9 (edge-cached since 12-12; stale copy served), trophy-challenges probe 3 s 9, **`panini_deal_board_all` statement timeout 7 (see queue #3)**, `pinnacle-image` `MODULE_NOT_FOUND` 4 (known since 10-19, inbox 10-22T0313Z), the rest 1–3 hits of honest degrades (franchise panels, pack lifecycle, top-movers).
- Client-error beacon (`usage_events.feature_name='client_error'`): 0 rows in 24 h.
- Sentry is dark (no spend, #34) — not a reporter.

### Accuracy (R125, 7-day backtest)

- **Top Shot:** published ALL n 34,645, median_ratio **0.917**, abs err 24.0 %, within 25 % 51.9 % (naive last3: 0.929 / 25.0 % / 51.5 %). HIGH 0.941 / 15.8 % / 62.4 %. The ratio slid 0.938 → 0.917 in a day, with the naive estimator moving the same way (0.933 → 0.929), so the sale mix still carries the 12-14 sub-dollar burst. Still inside 0.90; if it crosses 0.90 while naive stays above it, that is the estimator, not the mix.
- **All Day:** published ALL n 2,827, median_ratio 1.050, abs err $0.07 (naive 1.000).

### Deltas vs `metrics-latest.json` (12-15 1:05 AM PT)

- FMV HIGH+MED: nba 6,691 → **7,386** (MEDIUM 4,590 → 5,305, HIGH 2,101 → 2,081) — the −540 recovered at the 12-15 9:35 PM PT recompute; **closes queue #4 of 12-15**. panini 28,693 → 28,917; nfl 1,401 → 1,672; pinnacle 630 → 599; candy 113 → 174; golazos 9 → 9; ufc 0.
- Editions: panini 69,655 → 70,184 (+529), candy 21,593 → 21,743 (+150), others flat.
- DB 71,514 → 72,105 MB. `unmapped_sales` open 1,058 (flat).

## Post-ship watch (last 24–48 h)

- **C-3 (NO_DATA for withheld over-cap FMV), C-5 (Candy spelling-variant links), A-2 (pack_pull_log revoke + keyed IP hash), E-1/B-3 (candy-editions-ingest :22 slot):** no regression signal tonight — no Vercel group names `/api/pack-pulls`, `fmv_sanity_flags` 0, `edition_integrity_flags` 9 (ok). Nothing to revert.
- **Job 920** (`rpc-refresh-candy-edition-holders`): 8 / 8 runs clean since 1:33 AM PT 12-15 (13–156 s). **Watch retired** (closes 12-15 queue #6 and `2026-12-15T0735Z` item 2).
- **Job 1033:** 11 clean runs since the 2:23 AM PT 12-15 kill, but the 8:23 PM PT run took **561 s** of its 600 s. The 2:23 AM PT 12-16 run has not fired yet at this pass; carried (queue #2).

## Inbox drained

- `2026-12-16T0440Z` UFC Aptos evening pass failed ("indexer gave up"): one run, every failing lane honest `ok=false`; the morning run was clean. Next run ~6:47 AM PT 12-16 is the read — **left for the daytime monitor**; not closable at 1 AM.
- `2026-12-16T0740Z` Top Shot sold-floor 131 BREACH: **closed as the sawtooth.** Ticks after the 11:30 PM PT peak: 17, 13, 20, 11, 5, 4, 25, 7, 3 (found = cleared each tick); the trust arm reads 3 now.

## Shipped

Nothing. Docs only (this handoff, ledger, metrics, session entry).

## Queued for Trevor / Claude Code

1. **[P3, any session, 8 nights] Candy Market cold read** — only on a visitor's `[/api/market] candy fetch err`. 0 in the 24 h window.
2. **[watch, daytime monitor, 2 nights] Job 1033 at 2:23 AM PT 12-16.** Clean retires `2026-12-15T0735Z` item 1. The 561 s run at 8:23 PM PT says the margin is thin even off-window; a kill in a quiet window → one wallet per tick, not a higher timeout (12-15 rule).
3. **[P3, Claude Code, 1 night — NEW] `panini_deal_board_all` is back at the 30 s cap on the hourly `panini-boards` warm.** Vercel: 7 groups/24 h, 14 since 12-14 (last 5:37 PM PT 12-15). pgss: 1,612 calls, mean 10.2 s, **max 29.9 s**, ~271k buffers/call (~16.8k read). The 11-30 rewrite (`20261201030021`) measured 292k buffers / 1.07 s warm, so buffers are flat and the tail is cold reads. The snapshot readers serve the previous copy (honest), so users see an older board, not an error. Lever is the warm's budget or the `ef` CTE (242k, untouched by the 11-30 rewrite by design) — a pricing-board view change, so not autonomous.
4. **[watch, 10 nights] `/nba-top-shot/collection` plain-object rejection** — no `[object Object]` row since 12-07; stays a watch until a described row arrives.

### Closed since the last handoff

- **#266 `get_set_activity` / entity-section timeouts — CLOSED (RESOLVED).** Trevor's criterion: 0 `get_set_activity` Vercel groups over the 48 h after `20261214042127` (live 8:20 PM PT 12-13). Read tonight over the whole window since then (8:20 PM PT 12-13 → 1:05 AM PT 12-16, ~53 h, 50 groups): **0** groups naming `get_set_activity`.
- Top Shot HIGH+MED −540 watch: recovered (above).
- Job 920 watch: retired (above).
- Sold-floor 131 breach: sawtooth, self-drained.
