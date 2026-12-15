# Daytime monitor — Mon 12-14, 11:30 AM PT tick

Filed by `rpc-daytime-monitor` (cloud clone, read-only). Everything else healthy: security invariants all `[]`, `detect_stalled_pipelines` `[]`, trust health 44/44 ok (0 breaches; `ts_uuid_dupes_created_24h` 0), 13/13 live dashboards' referenced tables, views and functions exist (no new `docs/cowork-skills/*.html`), CI green on `9340b57` (every check run success, DOM smoke + smoke green), production deploy READY on `9340b57`. DB 67,119 MB.

Spell control at 11:34 AM PT: 1 of 2 active sessions in IO wait (quiet now). Item 2 is read from records of a window that had already passed, so it is still a SYMPTOM.

## 1. Top Fans census, All Day run refused: 97 result rows could not be keyed (recent ship, 10:58 AM PT)

- **Source:** `pipeline_runs` `top-collector-census-dune`, 11:06 AM PT: `ok=false`, `rows_written=0`, `error = "97 result rows could not be keyed — query and map disagree"`; `extra`: collection `nfl-all-day`, query 9205183, execution `01M9TZ6FEAFS26TVY0W3XWBFEW`, `total_row_count` 34,954, `rows_unkeyed` 97, `map_bytes` 773,742.
- Same lane, same hour: Golazos (11:00 AM, 6,760 rows, 0 unkeyed) and Pinnacle (11:03 AM, 13,771 rows, 0 unkeyed) wrote cleanly.
- The route did what it says (`app/api/cron/top-collector-census-dune/route.ts:229` throws on any unkeyed row, writes nothing), so no data is wrong; All Day simply has no census until the key mismatch is fixed. 97 of 34,954 is 0.28 %.
- **Risk:** low (fails closed). **Suggested action:** read the 97 unkeyed rows from that execution (`getExecutionResults` on the id above) against the uploaded All Day map: likely editions the map does not carry (new sets since the map was built, or a key spelled differently). Fix the map or the query, then re-dispatch `nfl-all-day`. Top Shot has not run yet; check its first run for the same.

## 2. SYMPTOM, second day running — job 919 `maint-vacuum-panini-card-serials` killed at 11:04 AM PT, and a statement-timeout cluster 11:03–11:26 AM PT

- Yesterday's filing `2026-12-13T1935Z-…-vacuum-919-killed.md` asked whether this repeats. It did:
  - Job 919 (`4 11,19 * * *` UTC): 11:04 AM PT 12-14 failed at 618 s with `canceling statement due to statement timeout`; 12-13 11:04 AM failed at 600 s; every 3:04 AM PT run fine (115–222 s), and 11:04 AM runs before 12-13 took 116–148 s.
  - `pg_stat_user_tables` read at 11:35 AM PT: `last_vacuum` = 11:13:56 AM PT 12-14 (the VACUUM pass finished about 10 minutes in, then the job was cancelled, likely in the ANALYZE step — unverified); `n_dead_tup` 13,641 of 7.23 M live; `relallvisible` 1,228,495 of 1,245,770 pages (98.6 %). So there is no dead-row backlog building.
  - Same window: `lock-check-batch` (11:08), `refresh-insights-cache` market caps (11:22), `price-recent-topshot-rips` (11:26), `sold-container-open-search` (11:03), `sold-pack-pull-seed` refresh (11:09), `classify-acquisitions-multicollection` Golazos read past 57 s (11:06), `analytics-smoke` "inconclusive (db saturated)" (11:13), `ts-listings-atlas-sync` deadlock (11:06). Vercel runtime errors 11:02–11:24 AM PT: `fast-break-topshot-sync` ingest timeouts ×2, `get_fb_eligible_players_v3`, `get_team_activity`, `get_candy_edition_top_owners`, `get_wallet_summary` past 20 s, pack-detail reads past 5 s, `get_editions_for_sniper` past 8 s, and one 300 s task timeout on `/api/fmv-recalc`. Each degraded honestly per its message.
  - Also in the window, from attended sessions (ledger): Dune census runs 10:58–11:06 AM PT and the #263 reveal loader around 11:05 AM PT. Not separated from the vacuum here.
- **Suggested action:** quiet-window RE-MEASURE, and do not name the vacuum as the cause from two overlaps alone. Two cheap reads: (a) whether `pg_stat_statements` / IO in 11:04–11:15 AM PT 12-15 moves with the vacuum on a day without attended Dune work; (b) the job's own `return_message` phase (vacuum vs analyze). If the 11:04 AM slot keeps dying while 3:04 AM passes, the options are a later slot or `VACUUM` without `ANALYZE` in that slot — for the night pass to decide after (a).

## Not filed (known or by design)

- `stage-topshot-acquisitions-dune-reveals` ok=false `query_id_not_allowed` (11:17 AM PT): the ledger's 11:05 AM PT entry already names the Cloudflare allowlist step for Trevor.
- `rpc-candy-wmc-ghost-purge` 1:10 AM PT failure: filed at 8:30 AM PT (`2026-12-14T1640Z`).
- Pipeline alerts: Atlas/Cloudflare 403 and 404 info rows, Flow `no nft` 400s (designed); nothing lost per their own text.
- `pinnacle-image` `MODULE_NOT_FOUND` (one, 10:47 AM PT) is on an older deployment and has recurred since 10-19.
- Guards not run locally (no node_modules in the clone) — environment note.

## Update — 12-14 11:55 AM PT (census half resolved)
The All Day census rows that could not be keyed were Flow addresses with their leading zeros stripped by Dune. The census SQL and the normalizer now pad owners and exclude keys to the full 0x + 16 hex (commit 025ecba; the four saved Dune queries were updated too). The All Day re-run at 11:38 AM PT was ok, with 0 unkeyed rows. Top Shot ran at 11:43 AM PT and was also ok. The 11:04 AM cluster part of this filing was not touched.

## ↪ ITEM 2 READ 12-14 ~10:10 PM PT (Claude Code cloud, autonomous pass) — the kill is in the VACUUM phase; no change yet

- Job 919 is a plain `VACUUM` (return message `VACUUM` on success), and the 12-13 11:04 AM PT kill reads `while vacuuming block 87076` — so the filing's "likely in the ANALYZE step" does not hold for 12-13 (12-14's message carries no CONTEXT).
- 8-day history: every 3:04 AM PT run 72–302 s; 11:04 AM PT runs 12–246 s through 12-12, then 600 s / 618 s kills on 12-13 and 12-14 — both days with attended Dune/ingest work at ~11 AM PT. Two overlaps, no separation, so no slot move tonight.
- Falsifier: the 11:04 AM PT 12-15 run. If it dies again on a day without attended work near 11 AM, move the second slot off the 11 AM band (the 3:04 AM run alone has kept `relallvisible` at 98.6 %).
