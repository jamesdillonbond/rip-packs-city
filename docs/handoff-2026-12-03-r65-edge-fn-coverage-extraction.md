# Claude Code handoff — R65: edge-function logic into `_shared/` for coverage (2026-12-03)

> ✅ **DISPOSITIONED 2026-12-03 ~4:45 PM PT (Claude Code, laptop): premise stale — nothing to extract.** Every target in the table below already has its pure logic mirrored in `_shared/` under vitest with a source-drift guard (topshot-pack-ev{,-pricing,-row}, cdc-reduced, nba-odds-parse, nba-projections-parse, institutional-snapshot, hybrid-custody-parse, sales-serial-parse, topshot-stub-parse, pack-distribution-parse; fleet guard `edge-inline-copy-drift-guard.test.ts`). What is left is rewiring each `index.ts` to import its mirror: a prod redeploy per function with no collector-visible change, deliberately avoided for `compute-topshot-pack-ev`. Not done; see the 12-03 📌 note on R65 in `docs/audits/deep-audit-register.md`.

**HEAD at authoring:** `60c258aa8` (origin/main). No code shipped by this Cowork pass for R65 — handoff only. The work is edge-function refactoring + `npx vitest` coverage, neither runnable from the device-bridge VM, and it is a multi-session refactor better done attended on your box.

## Context

R65 (deep-audit register, OPEN, **P2**): the Supabase edge functions cannot enter the JS coverage gates. Re-derived live this pass from the clone:

- **61** functions under `supabase/functions/*/index.ts` (register's "38" and "47" are stale; the fleet grew).
- Every `index.ts` uses `Deno.*` globals / `serve()`, so none is importable by vitest — a coverage `include` over `supabase/functions/*/index.ts` is unachievable without a second (Deno) coverage toolchain.
- **22 of 61** already import from `supabase/functions/_shared/` (**36** shared modules), and `_shared/` IS in the primary vitest gate. So the lever exists and a third of the fleet already takes it: extract pure logic out of each `index.ts` into a `_shared/` module, leave `index.ts` a thin Deno/HTTP shell, and the logic becomes coverable.

This is the only lever (a Deno coverage toolchain was considered and not pursued). It is incremental: each function converted adds its logic to the covered surface and shrinks the uncoverable line count.

## Targets, by code lines (re-derived this pass; `grep -cvE '^\s*(//|$)'`)

| lines | function | note |
|---|---|---|
| 1291 | `compute-topshot-pack-ev` | **highest value** — the pack-EV math; pure and heavily branched |
| 766 | `sync-nba-projections` | projection math + mapping |
| 445 | `snapshot-institutional-wallets` | |
| 422 | `hybrid-custody-backfill` | |
| 409 | `sales-serial-backfill` | |
| 381 | `sync-nba-odds` | |
| 348 | `compute-golazos-pack-ev` | shares EV core with the other two `compute-*-pack-ev` |
| 347 | `compute-allday-pack-ev` | shares EV core |

⭐ **The three `compute-*-pack-ev` functions are the best first cut:** extract one shared pack-EV core (`_shared/pack-ev-core.ts`) with the odds→EV arithmetic, parallel/serial-tier weighting and the dust-floor logic as pure functions, import it in all three `index.ts`, and write the vitest table against the core. One extraction covers ~2,000 lines of the three and the single most complex body (`compute-topshot-pack-ev`).

## How

1. Move **pure** logic (no `Deno.env`, no `fetch`, no `serve`, no top-level `Deno.*`) into `supabase/functions/_shared/<domain>.ts`, matching the import style the existing 22 consumers use (so it stays Deno-runnable *and* vitest-importable — the 36 current `_shared/` modules are the template; do not introduce a Deno-only construct at module top level).
2. `index.ts` keeps only the HTTP shell + I/O (env read, fetch, DB client, `serve`) and calls the extracted functions.
3. Add `__tests__/…` vitest specs against the new `_shared/` module. Mutation-check (break one arithmetic branch → test reds) so coverage isn't vacuous.
4. **One function per commit.** After each: `npx tsc --noEmit`, vitest green, then deploy the function (`rpc-edge-fn-deploy` skill — pass `deno.json` + `import_map_path` if it uses bare specifiers, keep `verify_jwt` as-is, round-trip md5 the deployed `index.ts` against the repo file), and confirm the next cron tick's `pipeline_runs` row (some functions log under two pipeline names — check both).

## Scope / do-not

- ⛔ Do **not** bulk-commit the clean deployed sources into `supabase/functions/` to "get coverage" — that reds the fleet guards (drift-checker pin, `*KEY*`-literal ban, reachable-tests ratchet, inline-copy pins). They demand per-function integration. If you want to park verbatim copies durably, `docs/audits/<staging>/index.ts.txt` is skipped by the tsc/.ts-walking guards.
- Behaviour must not change: an extraction is a pure move. If the function has a behavioural pin, audit the pin's own tests (an error-injection test that drops a table the new shell no longer reads silently stops proving anything).

## Verification

- Per function: `npx tsc --noEmit --max-old-space-size=3072` clean; the new `_shared/` module covered by vitest; edge deploy reaches READY; round-trip md5 matches; next cron tick writes an ok `pipeline_runs` row.
- Fleet: `npm run skills:bundles:check` / the edge-fn guards stay green.

## Revert

Per commit: `git revert <commit>` and redeploy the prior function build (keep the pre-change `index.ts` staged as the rollback, per `rpc-edge-fn-deploy`).

## Guardrails (standard)

- Direct to `main`, no branches/PRs. Commit via PowerShell `git` on Windows; re-verify push with `git rev-list --count origin/main..HEAD` (expect 0).
- Never fetch a deployed edge-fn source into your main transcript if there's any chance it predates env-gate hardening (pre-hardening keys) — the `rpc-audit-drain` / `rpc-edge-fn-deploy` skills carry the redacted-subagent pattern.
- Vercel is unrelated here; this is Supabase functions. Ledger entry per shipped function.

Claude Code's direct file inspection wins over this doc and over `project_knowledge_search` on any disagreement — adapt to the actual file shape (line counts above are a 2026-12-03 snapshot and drift).

**Expected end state (per increment):** one `index.ts` reduced to a shell, its logic in a covered `_shared/` module with vitest specs, deployed and verified on its next tick, the uncoverable edge-fn line count down by that function's body. Start with the shared `compute-*-pack-ev` core.
