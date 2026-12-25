# NFL season feed (needs Trevor's yes)

`20261224-nfl-season-feed.sql`: three new service-role tables (`nfl_team_standings`, `nfl_postseason_games`, `nfl_season_feed_requests`) and one function, `sync_nfl_season_feed(integer[])`, that reads ESPN's public standings and playoff scoreboard. It touches no existing table. `apply_migration` asked for approval on 12-24 at 6:19 PM PT and timed out; **nothing was applied**.

It feeds a "Road to the Super Bowl" board on NFL All Day (roadmap: `docs/strategy/collections/nfl-all-day.md`, 12-24 evening section).

To apply:

1. `apply_migration` with name `audit_20261224_nfl_season_feed` and the file's body; save it under `supabase/migrations/<version>_audit_20261224_nfl_season_feed.sql`.
2. Move the test to `supabase/tests/sync_nfl_season_feed.sql`, put the migration's path where it says `@@MIG@@`, and add its line to `__tests__/db-invariants-drift-guard.test.ts` in the same commit. It passes on a scratch Postgres (6:18 PM PT).
3. `SELECT sync_nfl_season_feed(ARRAY[2022,2023,2024,2025]);`, wait a minute, run it again with no argument. Expect 52 history games (13 a season) and 32 standings rows.
4. Schedule `41,44 */2 * * *`: the first tick asks, the second reads.
5. Delete these three files.
