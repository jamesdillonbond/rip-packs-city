# Handoff 2026-11-28: Panini FULL runs every 8 h instead of every 4 h

Written by the 11-28 Panini freshness check (Cowork, ~11:15 AM PT) after Trevor picked **"FULL every 8h"**. HEAD when written: `91a0a471a` (09:35 PT, Fast Break track record). Nothing has shipped live; this whole handoff is the change. Claude Code's direct file inspection wins over this doc and over `project_knowledge_search` on any disagreement — adapt to the actual file shape.

## Why
- The catalogue is 58,340 editions. Walk-order growth is ~280–400 editions a day.
- One stalest-first pass now takes **8.7 days by yesterday's count** (6,681 editions on 11-27) and **8.0 days by the trailing-7 average** (7,324/day).
- The oldest price is **194.0 h** old, up from 188.3 h on 11-26. At ~3 h a day it crosses the check's 9-day alarm (`old_max_age_h` > 216) in about a week.
- 11-26 decision: revisit at a pass of ~8.5 days. That point has been reached. The lever is #1 in Project doc `claude/panini-freshness-check-recalibration-proposal-2026-11-26.md`.
- A FULL run spends ~45–50 min on grids, pack drops and pack pages before cards start. Converting the 06/14/22 PT FULL slots to WALK gains ~45 min of card time each, ~2.25 h a day. That is roughly +1,000 editions a day (+14%) and brings a pass to ~7 days.
- Accepted cost: discovery of new cards and products, the pack grid and pack pages refresh every 8 h instead of 4 h.

## Item 1 — `lib/chains/panini/run-mode.ts` (verified to exist; sole caller `app/api/cron/panini-ingest/route.ts:1055`)
The mode is decided **server-side** in the walk-order GET (`run_mode` field). The laptop runner only reads it (`scripts/ingest-panini-runner.mjs:210`), so the laptop needs **no change**. A Vercel deploy is required. Bootstrap runs stay forced FULL in the route, and that line is unchanged.

New rule: FULL at 02/10/18 PT (`h % 8 === 2`), WALK at all other even hours, and FULL at any odd hour (a late catch-up start, as before).

Full file replacement:

```ts
// Which kind of run the residential Panini runner should do (2026-10-03, Trevor chose "more runs";
// 2026-11-28, Trevor chose "FULL every 8h").
//
// Every run starts on the 2-hour task. A FULL run re-enumerates the sport grids, the secondary pack grid
// and pack pages first (~45-50 min, measured 11-26), then walks cards; a WALK run walks cards for the
// whole run.
//   "full" — grids (discovery of new cards/products), the secondary pack grid and pack pages, then cards.
//   "walk" — cards only: priority (aged + held) and the stalest known editions, for the whole run.
// 2026-10-03 -> 11-28: FULL at 2/6/10 AM-PM PT, WALK at 12/4/8 AM-PM PT.
// From 2026-11-28: FULL only at 2 AM, 10 AM, 6 PM PT (every 8 h); every other even hour is WALK. The
// catalogue (~58k editions) had outgrown the walk (a stalest-first pass ~8-8.7 days against the
// freshness check's 9-day alarm); 3 converted slots buy ~2.25 h of card walking a day. Cost: discovery
// and pack pages refresh every 8 h instead of 4. A late start (a missed run caught up) at an odd hour
// is FULL, so discovery is never silently skipped twice. Revert: `ptHour(at) % 4 === 0 ? "walk" : "full"`.
// `PANINI_RUN_MODE` = "full" | "walk" pins it (unset/"auto" = by the clock).

export type PaniniRunMode = "full" | "walk"

/** The America/Los_Angeles hour (0-23) of `at`. */
export function ptHour(at: Date): number {
  const h = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }).format(at)
  return Number(h) % 24
}

export function paniniRunMode(at: Date, override: string | undefined = process.env.PANINI_RUN_MODE): PaniniRunMode {
  if (override === "full" || override === "walk") return override
  const h = ptHour(at)
  if (h % 2 !== 0) return "full" // late catch-up start
  return h % 8 === 2 ? "full" : "walk"
}
```

## Item 2 — `__tests__/panini-run-mode.test.ts` (verified to exist)
Full file replacement:

```ts
import { describe, it, expect } from "vitest"
import { paniniRunMode, ptHour } from "@/lib/chains/panini/run-mode"

// 2026-11-28: the residential task runs every 2 h; FULL runs (grids + packs + cards) only at 2 AM,
// 10 AM and 6 PM PT, every other even hour is a WALK-only run. Odd-hour catch-up starts are FULL.

describe("panini run mode", () => {
  it("reads the PT hour across daylight and standard time", () => {
    expect(ptHour(new Date("2026-10-04T07:00:00Z"))).toBe(0) // PDT, UTC-7
    expect(ptHour(new Date("2026-12-01T08:00:00Z"))).toBe(0) // PST, UTC-8
    expect(ptHour(new Date("2026-10-03T21:01:47Z"))).toBe(14) // the 2:00 PM PT run's GET
  })

  it("FULL every 8 h at 2 AM / 10 AM / 6 PM PT, WALK at every other even hour", () => {
    const at = (iso: string) => paniniRunMode(new Date(iso), undefined)
    // PST (UTC-8)
    expect(at("2026-12-01T10:00:10Z")).toBe("full") // 2 AM PT
    expect(at("2026-12-01T18:00:10Z")).toBe("full") // 10 AM PT
    expect(at("2026-12-02T02:00:10Z")).toBe("full") // 6 PM PT
    expect(at("2026-12-01T08:00:10Z")).toBe("walk") // midnight PT
    expect(at("2026-12-01T12:00:10Z")).toBe("walk") // 4 AM PT
    expect(at("2026-12-01T14:00:10Z")).toBe("walk") // 6 AM PT (was FULL before 11-28)
    expect(at("2026-12-01T16:00:10Z")).toBe("walk") // 8 AM PT
    expect(at("2026-12-01T20:00:10Z")).toBe("walk") // noon PT
    expect(at("2026-12-01T22:00:10Z")).toBe("walk") // 2 PM PT (was FULL before 11-28)
    expect(at("2026-12-02T00:00:10Z")).toBe("walk") // 4 PM PT
    expect(at("2026-12-02T04:00:10Z")).toBe("walk") // 8 PM PT
    expect(at("2026-12-02T06:00:10Z")).toBe("walk") // 10 PM PT (was FULL before 11-28)
    // PDT (UTC-7)
    expect(at("2026-10-04T09:00:10Z")).toBe("full") // 2 AM PT
    expect(at("2026-10-04T13:00:10Z")).toBe("walk") // 6 AM PT
  })

  it("a late catch-up start at an odd hour is FULL (discovery is never silently skipped twice)", () => {
    expect(paniniRunMode(new Date("2026-10-04T08:30:00Z"), undefined)).toBe("full") // 1:30 AM PT
    expect(paniniRunMode(new Date("2026-12-01T15:05:00Z"), undefined)).toBe("full") // 7:05 AM PT
  })

  it("PANINI_RUN_MODE pins it; anything else is the clock", () => {
    expect(paniniRunMode(new Date("2026-10-04T09:00:00Z"), "walk")).toBe("walk")
    expect(paniniRunMode(new Date("2026-10-04T07:00:00Z"), "full")).toBe("full")
    expect(paniniRunMode(new Date("2026-10-04T07:00:00Z"), "auto")).toBe("walk")
  })
})
```

Also grep for other tests that pin the old 6/14/22 PT = FULL assumption: `grep -rn "run_mode\|paniniRunMode" __tests__`. The route's walk-order tests (`__tests__/api-cron-panini-ingest-walk-order.test.ts`) may mock the clock; fix any that break.

## Verification
- `npx vitest run __tests__/panini-run-mode.test.ts __tests__/api-cron-panini-ingest-walk-order.test.ts` is green.
- `npx tsc --noEmit` is clean.
- The Vercel deploy reaches READY.
- After the next 06/14/22 PT slot, the `panini-ingest-enum` row for that slot reads `run_mode: "walk"`, `enum_stop: "none"`, `wc_pskus: 0`. The 02/10/18 rows read `run_mode: "full"`, `enum_stop: "budget"`. Query:
  `select to_char(started_at at time zone 'America/Los_Angeles','MM-DD HH24:MI') pt, extra->'enum'->>'run_mode' m, extra->'enum'->>'enum_stop' s from pipeline_runs where pipeline='panini-ingest-enum' and extra ? 'enum' order by started_at desc limit 8;`
- Metric to watch from day 2: Query 4 daily editions should rise from ~7,000–7,700 to ~8,000–8,700, and `old_max_age_h` should start falling.

## Revert
`git revert <this commit>`, or set the rule back to `return ptHour(at) % 4 === 0 ? "walk" : "full"`. An immediate stop-gap without a deploy: Vercel env `PANINI_RUN_MODE=full` pins every run FULL, and that is not the old schedule. Prefer the revert.

## After it ships (Cowork)
The freshness check's prompt describes FULL at 02/06/10/14/18/22 PT and says to gate on the ~06:50 walk. Once walk-only runs replace the 06/14/22 FULLs, Query 2's walk boundaries move: cards start at ~06:00 instead of ~06:50, and back-to-back runs may merge into longer rows. Ask Cowork to add a SEVENTH REGIME note to the "Panini freshness check" scheduled task (`trig_01K68ddYeWqUumNN2RavC4ht`) after a day of new-shape data.

## Guardrails
- Commit direct to `main`: no branches, no PRs. If a `claude/*` branch is checked out, switch to `main` first.
- Commit via PowerShell `git` (Git Bash `git commit` can silently no-op). Confirm with `git rev-list --count origin/main..HEAD` (expect 0).
- `curl` fails silently in Git Bash for Vercel REST; use PowerShell `Invoke-WebRequest`.
- Vercel Pro `maxDuration` cap is 800 s (untouched here).
- CRLF: use full-file writes, not string-replace patches.
- No-push note scope: this handoff exists because the change needs a test run and a deploy. Trevor's machine and Claude Code push normally via Git Credential Manager / `gh auth setup-git`.

**End state:** one commit on `main`, deploy READY, 06/14/22 PT enum rows read `run_mode=walk`, and daily Panini editions priced up ~14% within two days.

## Shipped (Claude Code, 11-28)
- `f316c2d974` (11:37 AM PT; ledger `287b37aaf1`): rule `(h + 6) % 8 === 0` on even hours, which picks the same hours as `h % 8 === 2` (2, 10, 18). The test pins all 12 even PT hours in PST and PDT plus every odd hour. Putting the old rule back makes it fail 2 tests. Deploy `dpl_3d8pG2HxdpToWApBckwcELqL9hYU` READY and aliased to www at ~11:39 AM PT. `run-mode.test` + `api-cron-panini-ingest-walk-order.test`: 38/38 pass.
- The first slot that changes is **2 PM PT 11-28** (FULL before, WALK now); 12:00 PM was WALK under both rules.

## Baseline before the change (measured 11-28 ~1:00 PM PT, before any changed slot ran)
- `pipeline_runs` `panini-ingest` `sum(rows_written)` per PT day (writes, not distinct editions; ~73 h retention): **11-26 7,092 · 11-27 6,681**. 11-28 is mixed: old rule until 2 PM.
- `panini_editions`: 58,341 total; `last_seen_at` within 24 h **7,940**; oldest **194.3 h**; older than 7 d **7,715**; older than 8 d **511**.
- Re-read the same two queries on 11-30 (the first full PT day on the new rule is 11-29). Expect ~8,000–8,700 writes/day and the oldest age falling.

## Freshness-check note (for Trevor to paste; added 2026-11-28 5:01 PM PT by Claude Code)

`trig_01K68ddYeWqUumNN2RavC4ht` is device-bound, so no session can edit it (403 `routine_bind_update_proof_required`). Open it in Claude Desktop on LAPTOP-E3BDP9VS and add this paragraph after its last REGIME CHANGE block:

> ⚠ **REGIME CHANGE 2026-11-28 — FULL runs every 8 h, not every 4 h.** From the 2 PM PT run on 11-28 (`f316c2d97`, `lib/chains/panini/run-mode.ts`): FULL (grids + pack pages, then cards) only at **02 / 10 / 18 PT**; every other even hour (00/04/06/08/12/14/16/20/22) is a WALK-only run that walks cards for the whole run. So walk-only rows (`run_mode = 'walk'`, `enum_stop = 'none'`, `wc_pskus` 0) now also appear at 06/14/22 PT, and are NORMAL. Cards start at ~:00 on those slots, not ~:50, so walk boundaries move and back-to-back walks may merge into longer rows. Do not read the changed walk-start times or the missing 06/14/22 grid enumeration as a fault. Expected effect from day 2: daily edition-writes rise from ~7,000–7,700 to ~8,000–8,700 and `old_max_age_h` starts falling. Report the first two days against that, as a forecast to confirm or refute.

Nothing false fires without it (the prompt already treats walk-only rows as normal). Only its description of walk timing is stale.

## First readings (11-28 evening, Claude Code)
- Run rows: 2 PM PT = `walk / none / 0` (FULL before), 6 PM PT = `full / budget / 13,796` (discovery still runs every 8 h).
- Per-slot gain, `panini-ingest` `sum(rows_written)` in the 2 PM PT run: **401 (11-26 FULL) · 329 (11-27 FULL) → 783 (11-28 WALK)**, about +420. The unchanged walk runs on either side are the comparison: 12 PM 796 / 689 / 573, 4 PM 829 / 723 / 941 (±~15 % day to day). One sample. ×3 converted runs ≈ +1,250/day against the ~+1,000 forecast. The 11-30 daily total settles it.

## Open items when the cloud session that shipped this was archived (11-28 ~7:30 PM PT)
All live outside that thread:
1. **Freshness-check regime note**: inbox `2026-11-29T0125Z-claude-code-for-cowork-paste-panini-regime-note-into-freshness-check.md` (Cowork, Claude Desktop editor). Not pasted at 7:20 PM PT 11-28. The 11-29 11 AM PT run may misread Query 2's walk timing until it is.
2. **24 h read**: scheduled task `trig_019D5x4jPo98sKZcXb1nPLkM`, 11-29 6:10 PM PT, Supabase attached (part B = this change).
3. **Day-2 read (11-30)**: inbox `2026-11-29T0320Z-claude-code-panini-full-every-8h-day-2-read-11-30.md`. The session's own thread-bound reminder was deleted, and a fresh-session replacement would have had no DB connector (tooling-gotchas.md, 2026-11-23).
4. **Trevor's laptop clone**: delete the untracked copy of this file, then `git pull` (it comes back from `0b7fdc9`). Nothing to change in the runner itself.

## Day-2 read (11-30 ~5:05 PM PT, Claude Code, scheduled `trig_018k63k1brao16CdDUpqHZP8`) — PASS

1. **Writes per PT day** (`panini-ingest` `rows_written`): 11-28 **9,152** · 11-29 **10,022** · 11-30 7,174 so far (11-27 shows 2,295 only because its early rows aged out of the ~73 h retention). Baseline 11-26 7,092 / 11-27 6,681; forecast for 11-29 was 8,000–8,700. **11-29 came in above the forecast (+45 % on the baseline mean).**
2. **`panini_editions` freshness** (59,467 rows): seen in 24 h **10,190** (baseline 7,940) · oldest age **180.1 h** (194.3, falling) · older than 7 d **3,257** (7,715) · older than 8 d **0** (511).
3. **Per run, 11-28 → 11-29** (2-h PT buckets): 06 548 → 970 · 14 783 → 718 · 22 961 → 1,028; comparison 12 573 → 910 · 16 941 → 1,029; FULL slots 02 472 → 530 · 10 612 → 554 · 18 530 → 544. ⚠ Caveat: 11-28's 14 and 22 slots already ran under the new rule (shipped ~1 PM PT 11-28), so only 06 is a clean before/after; and the 12/16 comparison runs ALSO rose, so not all of the daily rise is attributable to the change. The freshness numbers (oldest age, >8 d → 0) are the cleaner pass signal.
4. **`panini-ingest-enum` 11-29:** FULL (`enum_stop=budget`, `wc_pskus` 14,191 / 13,428 / 13,574) only at **2:42 AM, 10:40 AM and 6:42 PM PT** (the 02/10/18 slots, recorded ~42 min after start); every other even hour `walk/none/0`. ✅
