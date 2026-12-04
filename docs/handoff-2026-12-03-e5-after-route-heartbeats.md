# Claude Code handoff — E5: after-route invocation heartbeats (2026-12-03)

> ✅ **DISPOSITIONED 2026-12-03 11:40 PM PT (Claude Code cloud): done the same day it was written.** Two commits on 12-03 (ledger 4:18 PM PT and 5:05 PM PT) converted six routes — `wallet-backfill-{allday,pinnacle,ufc,candy}`, `admin/backfill-topshot-buyers`, `admin/backfill-allday-buyers` — so `BUDGET` is **8**, not the 14 this handoff quotes. The 8 left have no live `after()` caller (named in the ratchet comment); nothing further is owed from this file.

**HEAD at authoring:** `60c258aa8` (origin/main). No code shipped by this Cowork pass for E5 — this is a handoff only, because the change is Next.js route code and the gate is `npx vitest`, which does not run in the device-bridge VM (Windows `node_modules` can't load vitest's rolldown binding under the Linux bridge).

## Context

E5 (deep-audit register, OPEN, **P2 — "open, correctly instrumented, no action requested"**): an `after()` route that writes a terminal `pipeline_runs` row but never calls `writeInvocationHeartbeat()` first is invisible to a `maxDuration` kill — the lambda dies mid-`after()`, the terminal row is never written, and nothing records the attempt. The heartbeat row (written *before* the work) is what makes a killed tick visible as "started, never completed."

The ratchet `__tests__/after-route-heartbeat-ratchet.test.ts` enforces this. As of this handoff **`const BUDGET = 14`** (line ~508), and the test asserts `MISSING.length` **=== BUDGET exactly** (not just `<=`), so landing a conversion *requires* lowering BUDGET in the same commit or the test reds in the other direction. 14 routes remain unconverted; all remaining margins are low (≤ ~11 % of each route's wall per the register), so this is an opportunistic completeness tail, not urgent.

## The item — convert the highest-margin unconverted route(s)

**Why it's a handoff, not a Cowork ship:** route `.ts` + the only gate is vitest (local run).

### Step 1 — get the live MISSING list (Cowork cannot run it)

```
npx vitest run __tests__/after-route-heartbeat-ratchet.test.ts
```

The failure message prints `MISSING.length` and the routes; if you want the paths explicitly, add a temporary `console.log(MISSING.map(r => r.rel))` to the test and re-run (the walk is computed at runtime from `app/api`, following one level of `lib/` delegation, minus the documented exemptions — do not hand-maintain the list).

### Step 2 — pick by margin

For each MISSING route, read its `maxDuration` (the wall — in the route file or `vercel.json`) and its `max(duration_ms)` over the retained window:

```sql
SELECT pipeline, count(*) runs, max(duration_ms) maxdur, max(started_at) last
FROM pipeline_runs WHERE started_at >= now() - interval '7 days'
  AND pipeline = '<the route''s pipeline name>' GROUP BY pipeline;
```

Rank by `maxdur / wall`. ⚠ A route whose max is **censored at the wall** (ticks over the wall wrote nothing, so the recorded max can never exceed the ceiling) is the *most* urgent despite not topping the raw ranking — the register's E5 row documents this trap. Rank by margin, then confirm which code path (sync vs `after()`) produced the number; a sync-path max does not count (that path's kill surfaces to the caller).

### Step 3 — convert

Add `await writeInvocationHeartbeat(...)` (from `lib/pipeline/heartbeat.ts`) **before** the terminal `log_pipeline_run` / terminal write, matching a sibling already converted (e.g. the `*-listing-cache` routes, or `cron/weekly-digest`): the marker carries the pipeline name (and `collection_slug` where the route is per-collection). If the route builds its own Supabase client, pass that client explicitly — the marker must be written through the same client the route uses (mutation-verified in the register: dropping the `db` arg makes the marker vanish).

**Lower `BUDGET` by the number of routes you converted, in the same commit.**

Add/confirm an ordering pin in the spirit of `__tests__/heartbeat-marker-precedes-the-terminal-row.test.ts`, mutation-verified: moving the marker *after* the work must redden the ordering test while the ratchet stays green (a static ratchet sees the call but not that it comes first).

## Verification

- `npx tsc --noEmit --max-old-space-size=3072` clean (it OOMs at the default heap).
- `npx vitest run __tests__/after-route-heartbeat-ratchet.test.ts __tests__/heartbeat-marker-precedes-the-terminal-row.test.ts` — both green.
- Real-caller confirmation: the converted route's next live tick writes a `<pipeline>-heartbeat` row immediately before its terminal row:
  `SELECT pipeline, started_at FROM pipeline_runs WHERE pipeline IN ('<name>','<name>-heartbeat') ORDER BY started_at DESC LIMIT 6;`

## Revert

`git revert <conversion commit>` — restores the prior `BUDGET` and removes the marker. No DB/deploy state changes (instrumentation only).

## Coordination

The register's E5 row is actively worked by Claude Code sessions picking routes by margin (last conversion 2026-11-28, 16 → 14). **Follow the deep-audit "claim before you start" convention:** set the E5 row's status cell to `🔒 IN PROGRESS · Claude Code · <time PT>`, commit/push that one line, then begin — so a concurrent session doesn't pick the same route.

## Guardrails (standard)

- Direct to `main`, no branches/PRs (CLAUDE.md non-negotiable). If a `claude/*` branch is pre-checked-out, switch to `main` first.
- This no-vitest blocker is specific to the Cowork cloud/VM session. Your machine runs vitest and pushes normally via Git Credential Manager — ⛔ never re-embed a PAT in `remote.origin.pushurl` (that route is dead, PAT burned 2026-08-16). Commit as usual; re-verify the push with `git rev-list --count origin/main..HEAD` (expect 0).
- Commit via PowerShell `git` on Windows (Git Bash `git commit` can silently no-op).
- Ledger entry in the same turn (date · what shipped · revert path), spliced at the first line-start `### `.

Claude Code's direct file inspection wins over this doc and over `project_knowledge_search` on any disagreement — adapt to the actual file shape.

**Expected end state:** 1–2 fewer unconverted after-routes, `BUDGET` lowered to match, both ratchet tests green on `main`, the converted route emitting its heartbeat row on the next live tick.
