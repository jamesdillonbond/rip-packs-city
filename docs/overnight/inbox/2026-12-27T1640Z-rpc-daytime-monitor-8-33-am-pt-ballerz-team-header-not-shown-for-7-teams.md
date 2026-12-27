# Daytime monitor 12-27 8:33 AM PT — Ballerz team header still times out after the "keeps its last answer" push; 7 teams shown no header in 6 h

Run: scheduled daytime monitor, 8:33 AM PT 12-27 (first tick of the day). Not in a saturation spell at read time (1 of 2 active sessions in IO wait).

## Candidate

**Title:** The Ballerz team header's kept answer is cold for most teams, so the 8 s read still fails and the header is hidden.

- **Source:** Vercel runtime errors, 6 h to 8:35 AM PT 12-27, prod `f9c9b01` (`dpl_Hw5rcH7NY5qD89P46ofBcy9NiWYa`, which includes `935e6db` "The Ballerz team header keeps its last answer and says when it was read").
  - `[flow-items/ballerz-team] read exceeded 8000ms`: 9 occurrences, 9 visitors, `/[collection]/market` and `/[collection]/team/[slug]`, last 8:13 AM PT.
  - `header not shown for "<team>": no answer kept within 24 h`: 6 groups, one each for Dallas Pythons, Boston Rulers, Los Angeles Knives, Massachusetts Clovers, San Diego Keepers (+ revalidation failures for Houston Rogues, Michigan Colliders, Minneapolis Express, Salt Lake City Souls).
  - The overnight pass (1:05 AM PT) read `ballerz-team` 8 s at 3 in 3 h; this window reads 9 in 6 h, so it is not falling after the keep shipped.
- **What it means for a reader:** the panel is honest (it says the header is not shown; no fabricated value), but on most team pages the header is simply missing, because the keep only helps a team that was answered once in the last 24 h, and a team read this rarely is never warm.
- **Risk read:** low. Degraded-honest path, not a false claim. Blast radius: Ballerz team pages and the Market team filter header.
- **Suggested action (night pass / Claude Code):** confirm from `pg_stat_statements` blocks/call for `get_ballerz_team_summary` in a quiet window (the ship note gives 12,780 blocks for a 254 team); the options are a scheduled warm of every team's summary into a small table (there are a few dozen teams) so the page never reads it live, or an index for the read. Re-measure before choosing; do not derive a cost from this filing.

## Rest of the sweep (healthy, not filed)

- Security `[]` x4, stalled `[]`, trust 44/44 ok (no breach; `ts_uuid_dupes_created_24h` 0), pg_cron failures `[]`.
- Cross-collection refresh: step1 2:02 AM PT and step2 2:35 AM PT 12-27 succeeded; cohort 599 rows.
- CI on `77d5f19`: success. Prod READY on `f9c9b01`; the five later pushes are docs/migration-only and CANCELED by `ignoreCommand`, as expected.
- Dashboards: the two live sources (`rpc-live-health`, `rpc-deploys-and-cost`) reference 25 objects, all present. Three retired sources remain in `docs/cowork-skills/` by design (#114).
- Known, not re-filed: `candy-owner-cards-upstream-403` high (since 12-13), `ufc-aptos-census` and `match-topshot-players` failure_rate medium, MFL catalog / listing-board 8 s reads (handoff items 52, 55), `wallet_held_pack_value` 57014 (6 in 6 h), `topshot-store-sales` "every answer failed" 4 in 6 h on a minutely lane.
- Guards not run locally (no node_modules).
