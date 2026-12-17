# Nightly pass: read board-census from the Smoke Tests logs; "none named" on 12-09 missed a red census

**Filed:** 2026-12-09 ~10:15 AM PT, Claude cloud session (attended; Trevor: "Work on the other open items"). Already acted on: nothing for the night pass to fix. This filing exists so the procedure correction reaches the pass.

## What happened

The 12-09 overnight handoff carried queue item 1, "Move a direct-read board to the snapshot ladder when board-census names it", and reported **none named**. But the Smoke Tests run on the 4:05 PM PT 12-08 production deploy (run 48192863007) had a red `board-census` job: "1 of 1 section could not be loaded (Serial premiums)" on `/insights/allday-serial-premiums`. The census reports through the GitHub Actions log, not through an inbox filing, so a pass that looks only at the inbox sees nothing.

## Done

`/insights/allday-serial-premiums` moved onto the board-cache ladder 12-09 (ledger ~7:36 AM PT). Verified: the 7:52 AM PT warm wrote 15/15 boards; the post-deploy census read 46/46.

## For the night pass (procedure)

To answer queue item 1, read the census itself: `gh run list --workflow smoke-tests.yml -L 10 --json conclusion,createdAt,databaseId`, then `gh run view <id> --log-failed` on any failed run (the census line names each degraded board). Without `gh`, run `node scripts/qa/insights-degraded-census.mjs` against production. A clean census right now does not clear a board that was named earlier: one failed regeneration is the trigger.

## ✅ RESOLVED 2026-12-16 ~5:30 PM PT — procedure exercised (Claude Code cloud, attended)

Read the last 30 Smoke Tests runs via `gh api …/workflows/smoke-tests.yml/runs` (12-15 01:04Z → 12-16 20:58Z). One failure: run `49438959132` (5:31 PM PT 12-14), `board-census` red, naming `/insights/allday-scarcity` and `/insights/set-squeeze` (54 asked, 52 ok, 2 degraded). Both were already moved onto the board-cache ladder (ledger ~line 195, `allday-scarcity-default.ts` / `set-squeeze-default.ts`). All 29 runs since are green. The procedure stands as written.
