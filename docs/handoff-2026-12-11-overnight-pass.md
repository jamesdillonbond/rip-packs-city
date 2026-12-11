# Overnight pass — Fri 2026-12-11 (~1:02–1:15 AM PT)

**GREEN (1 known trust breach) · 0 shipped · idle: blocked (a concurrent autonomous Cowork session holds tonight's shipping — last push 12:21 AM PT) · oldest routed: Move a direct-read board to the snapshot ladder when board-census names it (Claude Code, standing rule) 8 nights.**

Items routed 3+ nights (all P3 or watches, none broken): board-census ladder rule (8), UFC price-withdrawal rule from Fri 12-11 (8, now due — see item 2), `get_set_activity` timeouts #266 (6), unsold-tier-comps (6), Candy Sunday prune 12-13 (6), `candy-tier-median-fmv` (6), `/nba-top-shot/collection` plain-object rejection (5), Candy census REUSE port (3), Candy Market cold read (3), job 886 / 990 (4), UFC "Hype" series (3).

> ⚠ Environment note, scoped to **this cloud session**: push worked from the cloud clone (`git push --dry-run` exit 0). The scheduler listed two laptop folders, but `device_bash` answered "No folders are connected to this device for the current session" and `get_device_info` reported `connectedFolders: []`, so the mount lock (`docs/overnight/.lock`), the mount FREEZE check and the stranded-output sweep were **skipped** (`docs/FREEZE.md` is absent on origin). Trevor's machine and Claude Code push normally. **Commit these files as usual.**

## Mode and clock

- DB `now()` 09:02 UTC = **1:02 AM PT**; newest `sales.ingested_at` 4 min earlier; shell clock agrees. Genuine overnight run.
- Production `7e05c8b` (`dpl_8LR2KcRHCeJkAucMNCgJuNk3XM1u`, READY, 10:59 PM PT 12-10). The four docs commits after it were correctly CANCELED by `ignoreCommand`.
- **A concurrent autonomous session is live:** the Cowork night audit pass (Trevor, 12-10 ~8:20 PM PT: "work autonomously for the next 10ish hours") pushed its last commit at 12:21 AM PT (`faaa5a0`). It owns its five ships and their watches (focus steer 12-10 ~11:00 PM PT). This pass read them and did not act on them, and shipped nothing to production so that two unattended sessions are not changing the estate at once.

## Health (Section 2)

- `rpc_ops_snapshot()` 1:02 AM PT: security invariants / secdef-anon / RLS-off / anon write holes all `[]`. Search-path drift, procedure pins, suppression drift, backward cursor rewinds all `[]`. `trust_precompute_max_age_hours` 5.34 (breach 13). `sentinel_ts_uuid_editions_48h` 0.
- **Trust breach: `public_board_slow_count` = 1** (was 3 last night). Same known class (liveness sweep `count(*)` timings in a busy stretch); filed at inbox `2026-12-11T0106Z` item 2; no user effect on its own.
- `stalled_pipelines`: `espn-athlete-bio` (info, auto-armed; the ESPN lanes log one idle row a day since 12-10) and **`topshot-active-listings-ingest` silent 1,189 min (threshold 900)** — the residential Windows Task Scheduler feeder on Trevor's desktop. Already filed by the monitor at `2026-12-11T0706Z` item 2 with the right ask (check the task's last run result in Task Scheduler). Routed to Trevor below.
- **Statement-timeout kills, 10:05 PM → 1:05 AM PT: 8** (prior three nights: 7 / 0 / 0). Pacing rule 5 (3+ above the highest) is **not** tripped (8 vs 7), but the level has now held two nights running.
- `pipeline_fails_24h`: `atlas-pack-market` 14 (each `1 page(s) failed`, 1–3 per hour across the day — Cloudflare's base challenge rate on ~60 runs/h; a pass publishes only when every page lands) and `refresh_wmc_fmv_changed` 14 (30 s statement timeouts spread across the day, not one window; its 30-minute lookback re-covers each miss). Every other lane ≤ 6, and each has an ok run after its last failure.
- `pipeline_alerts`: `candy-editions-ingest` failure_rate (2/6, Helius 429s, known; the 4:25 PM PT retry ship owns it), `panini-team-walk` failure_rate (4/8, capped at medium by its own rule), and the usual info rows (Atlas 403s at base rate, Flow `no nft` 400s by design).
- **Vercel runtime errors (12 h): 40 groups, all count ≤ 6.** Same classes as last night: `get_set_activity` / `get_series_editions` / `get_player_top_sales` background revalidation timeouts (#266), franchise-panel 10 s bounds, `/api/collection-snapshot` and `/api/wallet-summary` 20 s reads, one `apply-fmv-haircut` 3/9-legs row (2:35 PM PT 12-10 — the ordering fix shipped at 10:59 PM PT; the first run on it is 2:35 PM PT today). One new-looking group: `Cannot find module './.next/server/pages/_next/image.js'` on `/api/public/pinnacle-image/[renderId]` ×1 (first seen 10-19, last 8:46 PM PT 12-10) — a single hit, nothing to do.
- **Client-error beacon (24 h): 0 rows.**
- **FMV accuracy (R125), Top Shot 7 d:** published ALL n 23,791, median abs err **15.8 %**, within ±25 % **64.8 %**, median_ratio **1.000** (naive last-3: 16.7 % / 64.4 %). HIGH within ±25 % 78.1 %. Flat against last night (15.3 % / 65.0 %).
- **Deltas vs the 12-10 metrics:** HIGH+MED Top Shot 7,427 → **7,360** (−67), Panini 26,135 → **26,250** (+115), All Day 1,703 → **1,583** (−120), Pinnacle 685 → **681**, Candy 150 → **167**, Golazos 4 → 4, UFC 0. Editions Panini 63,005 → 63,363 (+358), **Candy 21,606 → 21,588 (−18)**. **DB 67,313 → 69,079 MB (+1,766 MB in 24 h; the day before was +309).** `unmapped_sales` open 1,063 → 1,062.

### Two moves worth a look (not filed as faults)

1. **DB size +1.77 GB in a day.** The largest single candidate is `net._http_response` at **5,445 MB** (13,676 live rows, 877 MB of live body content, `pg_net.ttl` 6 h) — the night audit measured it at 4,803 MB around 9 PM PT and attributed the bulk to Atlas `SearchNftsByOwner` (465 kB per page) and `SearchMarketplaceTransactions` bodies stored for 6 h (inbox `2026-12-11T0600Z`, "Left alone"). `atlas_await_owner_page` trims what is *sent to Vercel*, not what pg_net *writes*, so it does not shrink this table. Not established that this table is the whole +1.77 GB (no per-table history to diff). Suggested: the next attended session records per-table sizes once (`pg_total_relation_size` top 15) so tomorrow's pass can diff; the `pg_net.ttl` question is already queued by the night audit for an attended session.
2. **Candy editions −18 and All Day HIGH+MED −120 in a day.** Counts that go down. The Candy drop is small and may be the census dedupe; the All Day drop is mostly MEDIUM (1,593 → 1,477) after the 9:35 PM PT recompute. Neither has a user-visible symptom tonight. Re-read both on 12-12 before filing; a second day of decline is the trigger.

## Post-ship watch (the 12-10 night audit's five ships)

| change | read | verdict |
|---|---|---|
| jobs 982 / 960 / 235 off :07 (`20261211042953`) | falsifier runs to 12-24 | not due |
| job 633 at :04 | first run 4:04 AM PT | not due |
| `atlas_await_owner_page` + walk (`7e05c8b`) | `wallet-backfill-allday` since 11 PM PT: 21 rows, 0 failed (the night audit read 20/20 `studio_ok` at 12:21 AM PT) | ✅ no regression; the day-level `studio_ok` read is the night audit's |
| haircut Top Shot before Panini | first run 2:35 PM PT 12-11 | not due |
| `sign-out-click` event | next activity review | not due |

No ship from the last 48 h correlates with a regression; nothing reverted.

## Inbox

- `2026-12-11T0706Z` (monitor 11:04 PM PT: late-evening IO spell; active-listings feeder dark 18 h): item 1 is a re-measure owned by the Fri 12-11 5:01 PM PT task (`trig_016YJ8pFzfrdR8ELL9SM863v`), which the filing already addresses; item 2 routed to Trevor (queue item 12). Disposition: **open, routed** — no ✅.
- `2026-12-11T0600Z` (night audit: All Day owner walk moved 1.3 GB): a falsifier for the 5:01 PM PT read. Nothing for this pass.
- `2026-12-11T0106Z`: owned by the same 5:01 PM PT read.
- Inbox untouched (append-only).

## Shipped

Nothing. A concurrent autonomous session with Trevor's explicit 10-hour mandate shipped five changes this evening and was still pushing at 12:21 AM PT; a second unattended session shipping into the same estate would muddy both sessions' falsifiers. Nothing open is both broken and in the SHIP set.

## Queued for Trevor / Claude Code

1. **[P3, Claude Code, 8 nights] Move a direct-read board to the snapshot ladder when board-census names it.** Standing rule; none named.
2. **[watch, 8 nights] From Fri 12-11: the UFC price-withdrawal rule after a full weekly re-price.** Criteria in focus steer 12-04 ~11:00 AM PT. **Due from today** — read after this week's UFC re-price lands.
3. **[watch, 6 nights] `get_set_activity` / entity-section timeouts (#266).** 12 h: ~12 background revalidation timeouts + 1 "degrading to empty". The 72 h read is PART 2 of the 12-12 1:17 PM PT scheduled task.
4. **[watch, 6 nights] `rpc-topshot-unsold-tier-comps`.** Act only on 3+ failures in 7 evenings.
5. **[watch, Cowork, 6 nights] First Sunday prune under the Candy proof rule: Sun 12-13 2:20 AM PT.**
6. **[watch, Cowork, 6 nights] `candy-tier-median-fmv` (job 977).** A filing only after two failures in a row.
7. **[P3, Claude Code, 5 nights] What rejects with a plain object on `/nba-top-shot/collection`?** Beacon 0 rows in 24 h.
8. **[P3, Claude Code, 3 nights] Port the census REUSE path to `candy-editions-ingest`.**
9. **[P3, any session, 3 nights] Candy Market cold read** — only on a visitor's `[/api/market] candy fetch err`.
10. **[watch, 4 nights] Job 886 close condition (72 clean runs to 8:41 PM PT 12-11)** and job 990 parallel-on-base.
11. **[P3, Claude Code + Trevor's call, 3 nights] UFC "Hype" editions have no series the site can show** (the 3:43 PM PT 12-10 ship covered analytics; the rest stays open per the evening handoff).
12. **[P2, Trevor, 1 night] The Top Shot active-listings feeder (Windows Task Scheduler on the desktop) has not run since 5:13 AM PT 12-10.** Open Task Scheduler and read the task's *Last Run Result*. If it fails while the box is up, that is a different fault from "box asleep" (inbox `2026-12-11T0706Z` item 2). The Top Shot active-listings board ages until it runs.
13. **[watch, any session, 1 night] DB +1.77 GB/day and two counts that went down** (Candy editions −18, All Day HIGH+MED −120). Re-read on 12-12; see "Two moves worth a look".
14. **[watch, 1 night] Statement-timeout kills 10:05 PM → 1:05 AM PT at 8 and 7 two nights running** (0 / 0 before). The 12-11 5:01 PM PT read covers the evening spell; this window is later. If 12-12 is also ≥ 7, it is a level, not a spike.

## Closed / dropped from last night's queue

- Last night's item 13-style breach watch (`public_board_slow_count` 3) — **closed** into item 3 / inbox `0106Z` (now 1, same class).
