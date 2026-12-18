#!/usr/bin/env node
/**
 * scripts/preflight.mjs — run the CI gates a change can red, BEFORE the push.
 *
 *   npm run preflight            changed paths vs origin/main (+ uncommitted)
 *   npm run preflight -- --full  also the primary coverage ratchet (~10 min)
 *   npm run preflight -- --dry   print the plan, run nothing
 *   npm run preflight -- --quick ci:guards + vitest related only (< ~1 min)
 *
 * `.githooks/pre-push` runs `--quick` (bypass once: `git push --no-verify`, or
 * RPC_SKIP_PREFLIGHT=1). ⚠ QUICK ON PUSH, ON PURPOSE: agent sessions run
 * `git push` under a ~2 min command timeout, and a 5-min coverage run inside the
 * hook would be killed mid-push for every concurrent writer. Quick mode NAMES
 * the slow gates the change selects instead of running them.
 *
 * ── WHY (2026-10-12) ────────────────────────────────────────────────────────
 * The longest red on `main` in the 10-10 → 10-12 window was 3 h 14 m (10-11,
 * 11:47 AM → 3:01 PM PT): component coverage 90.81 % against a 90.85 % gate.
 * Seven code pushes landed on it, each session seeing its own tsc / vitest /
 * lint green and reading the red X as somebody else's. The documented remedy —
 * "run `npm run test:coverage:components` before pushing a component change" —
 * was a sentence in testing-and-ci.md, i.e. a convention nothing ran. This runs
 * it, and the other gates, selected by what changed:
 *
 *   docs-only (every path under docs/ or *.md — CI's own `changes` rule)
 *                       → nothing heavy; CI runs only the docs guards either
 *   any code            → tsc (6 GB heap, = CI), `ci:guards`, `lint:ratchet`,
 *                         `vitest related` over the changed sources + changed tests
 *   components/**, a non-route .tsx, or a *.test.tsx
 *                       → `test:coverage:components` (the 10-11 gate, ~5 min)
 *   workers/** or a worker test → `test:coverage:workers`
 *   --full              → `test:coverage` (the primary ratchet)
 *
 * Plus two DERIVED test selections (2026-10-13 — both reds on `main` that
 * morning were tree-walking guards, `no-credential-literals-in-tracked-files`
 * and `insights-client-dates-are-hydration-safe-guard`, which `vitest related`
 * cannot see because they READ files instead of importing them):
 *   - tests whose source NAMES a changed path   → quick AND full (cheap)
 *   - every tree-walking guard (readdirSync / ls-files / walk(), ~140 files,
 *     ~90 s)                                    → full only; quick names it
 *
 * ⚠ It is a FIRST signal, not the gate. CI stays authoritative; `vitest related`
 * cannot see a test that reads a file through `readFileSync` rather than an
 * import (the guard tests do that a lot), which is why `--full` exists.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { startScratchPostgres } from "./lib/local-postgres.mjs"

/** PURE. CI's docs-only rule (`.github/workflows/ci.yml`, job `changes`). */
export function isDocsPath(p) {
  return /^docs\//.test(p) || /\.(md|mdx)$/.test(p)
}

/** PURE. Which gates a changed-path list selects. */
export function planFor(paths, { full = false, quick = false } = {}) {
  const code = paths.filter((p) => !isDocsPath(p))
  const isCode = code.length > 0
  const components = code.some(
    (p) =>
      p.startsWith("components/") ||
      /\.test\.tsx$/.test(p) ||
      (/\.tsx$/.test(p) && !/(^|\/)route\.tsx$/.test(p) && !p.startsWith("__tests__/")),
  )
  const workers = code.some((p) => p.startsWith("workers/") || /^__tests__\/worker-.*\.test\.ts$/.test(p))
  const related = code.filter((p) => /\.(ts|tsx|mjs|js)$/.test(p) && !p.startsWith("e2e/"))
  // SQL gates (2026-10-20). Until then only CI parsed SQL, and a migration with a
  // syntax error reached `main` on 10-19 and held it red across ~5 pushes.
  const sqlMigrations = code.filter((p) => /^supabase\/migrations\/[^/]+\.sql$/.test(p))
  const sqlTests = code.some((p) => /^supabase\/tests\/[^/]+\.sql$/.test(p) || p === "scripts/run-db-tests.sh")
  return {
    isCode,
    quick,
    tsc: isCode && !quick,
    guards: isCode,
    lint: isCode && !quick,
    related,
    components,
    workers,
    full: isCode && full && !quick,
    sqlMigrations,
    sqlTests,
  }
}

/**
 * PURE. The note for a run that has NOTHING to check, or null.
 *
 * ⚠ 2026-12-12: run after the push, preflight compares against an origin/main that already holds the change,
 * finds 0 paths, and used to print "docs-only change … Nothing heavy to run" — a run that inspected nothing,
 * worded as a pass (it read that way on the 3J wallet-first commit). Zero paths is not docs-only: say what was
 * checked (nothing) and where the real answer is.
 */
export function nothingToCheckNote(paths) {
  if (paths.length > 0) return null
  return "nothing differs from origin/main (no commits ahead, nothing uncommitted) — this run checked NOTHING. If you already pushed, the CI run on that commit is the check."
}

const WALKS = /readdirSync|ls-files|\bwalk\(/

/**
 * PURE. Does a test file's source walk the tree (and so see files it never imports)?
 *
 * ⚠ 2026-10-20: a test can walk THROUGH A HELPER — the migration guards call
 * `newestDefinitions(migrationFiles())` from `__tests__/helpers/migration-defs.ts`,
 * and their own source has no `readdirSync`. 33 such tests were invisible here, so a
 * migration whose replace() anchor read as a definition passed preflight and reddened
 * `main` (allday-golazos-readers-stay-on-the-onchain-book, 20261021024344). Pass the
 * basenames of the helpers that walk (`walkingHelpers()` derives them from source).
 */
export function isTreeWalkingTest(src, walkingHelperNames = []) {
  if (WALKS.test(src)) return true
  return walkingHelperNames.some((h) => new RegExp(`helpers/${escapeRe(h)}(?:\\.tsx?)?["']`).test(src))
}

/** PURE. Basenames (no extension) of helper files whose own source walks the tree. */
export function walkingHelpers(helpers) {
  return helpers.filter(({ src }) => WALKS.test(src)).map(({ file }) => file.replace(/^.*\//, "").replace(/\.tsx?$/, ""))
}

/**
 * PURE. Test files that read the migrations tree (directly or through the migration-defs helper).
 *
 * 2026-11-22: `--quick` (the pre-push hook) skipped every tree-walking guard, and the migration
 * guards are tree-walkers, so a push that changed a migration was checked locally by the parse step
 * only. `db-pin-points-at-the-newest-defining-migration` then reddened `main` on CI (`4582e1cfa`:
 * a function pinned in another test file was redefined). These ~50 guards run in ~12 s, so quick
 * mode runs them whenever a migration changed.
 */
export function migrationWalkers(tests) {
  return tests
    .filter(({ src }) => /supabase\/migrations|["'`]supabase["'`]\s*,\s*["'`]migrations["'`]|helpers\/migration-defs/.test(src))
    .map(({ file }) => file)
}

/** PURE. Test files whose source names one of the changed (non-test) paths. */
export function testsNamingPaths(tests, paths) {
  const subjects = paths.filter((p) => !p.startsWith("__tests__/") && !isDocsPath(p))
  if (!subjects.length) return []
  // A test may spell the path as segments — `join("app", "api", "support-chat", "route.ts")` —
  // which a literal `includes` never matches: on 2026-10-18 that skipped the concierge
  // cache-breakpoint guard and `main` went red for ~80 min across seven pushes.
  const segmented = (p) => new RegExp(p.split("/").map(escapeRe).map((seg) => `["'\`]${seg}["'\`]`).join("\\s*,\\s*"))
  return tests
    .filter(({ src }) => subjects.some((p) => src.includes(p) || (p.includes("/") && segmented(p).test(src))))
    .map(({ file }) => file)
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function readTests() {
  return readdirSync("__tests__")
    .filter((f) => /\.test\.tsx?$/.test(f))
    .map((f) => ({ file: `__tests__/${f}`, src: readFileSync(`__tests__/${f}`, "utf8") }))
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
}

/** Paths changed vs the merge-base with origin/main, plus uncommitted and untracked. */
export function changedPaths() {
  let base
  try {
    base = git(["merge-base", "HEAD", "origin/main"])
  } catch {
    base = "HEAD"
  }
  const lines = [
    ...git(["diff", "--name-only", base]).split("\n"),
    ...git(["ls-files", "--others", "--exclude-standard"]).split("\n"),
  ]
  return [...new Set(lines.filter(Boolean))]
}

/**
 * PURE. On Windows, the PATH every step runs with: Git's POSIX tools first.
 *
 * ⚠ 2026-11-10: from PowerShell, `bash` resolves to the WSL launcher stub
 * (`…\WindowsApps\bash.exe`) and `sh`/`awk` resolve to nothing, so every test that
 * shells out (sentinel/alarm workflow tests, the docs-only classifier, the pre-commit
 * end-to-end, the giveaways verify command — 88 tests in 12 files) failed locally while
 * CI was green. With Git's `usr/bin` + `bin` ahead of PATH the full suite passed
 * (2,160 files). Off Windows, or with no Git root, PATH is returned unchanged.
 *
 * @param {string} envPath
 * @param {{ platform?: string, gitRoot?: string | null, sep?: string }} [opts]
 * @returns {string}
 */
export function posixFirstPath(envPath, { platform = process.platform, gitRoot = null, sep = ";" } = {}) {
  if (platform !== "win32" || !gitRoot) return envPath
  const root = gitRoot.replace(/[\\/]+$/, "")
  const front = [`${root}\\usr\\bin`, `${root}\\bin`]
  const rest = envPath.split(sep).filter((p) => p && !front.some((f) => f.toLowerCase() === p.replace(/[\\/]+$/, "").toLowerCase()))
  return [...front, ...rest].join(sep)
}

/**
 * Git's install root, from `git --exec-path` (`<root>/<toolchain>/libexec/git-core`); null if not derivable.
 * The toolchain folder varies by install — `mingw64` on older ones, `ucrt64` on this laptop (11-10).
 */
function gitRootOnWindows() {
  if (process.platform !== "win32") return null
  try {
    const exec = git(["--exec-path"]).replace(/\//g, "\\")
    const m = exec.match(/^(.*)\\[^\\]+\\libexec\\git-core$/i)
    return m ? m[1] : null
  } catch {
    return null
  }
}

const GIT_ROOT = gitRootOnWindows()

function step(label, cmd, args, env = {}, opts = {}) {
  const t = Date.now()
  console.log(`\n▶ ${label}`)
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH"
  const r = spawnSync(cmd, args, {
    stdio: "inherit",
    env: { ...process.env, [pathKey]: posixFirstPath(process.env[pathKey] ?? "", { gitRoot: GIT_ROOT }), ...env },
    shell: process.platform === "win32" && !opts.noShell,
  })
  const s = ((Date.now() - t) / 1000).toFixed(0)
  const ok = r.status === 0
  console.log(`${ok ? "✓" : "✗"} ${label} (${s}s, exit ${r.status})`)
  return { label, ok, s }
}

function main() {
  const full = process.argv.includes("--full")
  const dry = process.argv.includes("--dry")
  const quick = process.argv.includes("--quick")
  const paths = changedPaths()
  const plan = planFor(paths, { full, quick })
  const nothing = nothingToCheckNote(paths)
  if (nothing) {
    console.log(`preflight: ${nothing}`)
    return
  }
  console.log(`preflight: ${paths.length} changed path(s); ${plan.isCode ? "CODE" : "docs-only"}`)
  if (!plan.isCode) {
    console.log("docs-only change — CI runs only the docs guards (the pre-commit hook covers the fast ones). Nothing heavy to run.")
    return
  }
  const npx = process.platform === "win32" ? "npx.cmd" : "npx"
  const npm = process.platform === "win32" ? "npm.cmd" : "npm"
  // vitest steps run through `node <vitest CLI>` with no shell. On Windows,
  // step()'s `shell: true` routes `npx.cmd` through cmd.exe, whose 8,191-char
  // line cap the ~145 tree-walking test paths exceed: it printed "The syntax of
  // the command is incorrect." and the step failed having run NOTHING
  // (2026-10-17). A process command line allows 32,767 chars.
  const vitest = (args) => [process.execPath, ["node_modules/vitest/vitest.mjs", ...args], {}, { noShell: true }]
  const steps = []
  if (plan.tsc) steps.push(["tsc --noEmit", npx, ["tsc", "--noEmit"], { NODE_OPTIONS: "--max-old-space-size=6144" }])
  steps.push(["ci:guards", npm, ["run", "-s", "ci:guards"]])
  if (plan.lint) steps.push(["lint:ratchet", npm, ["run", "-s", "lint:ratchet"]])
  if (plan.related.length) steps.push([`vitest related (${plan.related.length} path(s))`, ...vitest(["related", "--run", "--passWithNoTests", ...plan.related])])
  const tests = readTests()
  const named = testsNamingPaths(tests, paths)
  if (named.length) steps.push([`tests that name a changed path (${named.length})`, ...vitest(["run", "--passWithNoTests", ...named])])
  const helperNames = walkingHelpers(
    readdirSync("__tests__/helpers")
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .map((f) => ({ file: f, src: readFileSync(`__tests__/helpers/${f}`, "utf8") })),
  )
  const walkers = tests.filter((t) => isTreeWalkingTest(t.src, helperNames)).map((t) => t.file)
  const skippedSlow = []
  ;(quick ? skippedSlow : steps).push([`tree-walking guards (${walkers.length})`, ...vitest(["run", ...walkers])])
  if (quick && plan.sqlMigrations.length) {
    const mig = migrationWalkers(tests)
    if (mig.length) steps.push([`migration guards (${mig.length}; a migration changed)`, ...vitest(["run", ...mig])])
  }
  if (plan.components) (quick ? skippedSlow : steps).push(["component coverage gate", npm, ["run", "-s", "test:coverage:components"]])
  if (plan.workers) (quick ? skippedSlow : steps).push(["worker coverage gate", npm, ["run", "-s", "test:coverage:workers"]])
  if (plan.full) steps.push(["primary coverage gate", npm, ["run", "-s", "test:coverage"]])
  // SQL gates run against a throwaway local Postgres, the same instrument as CI's
  // `db-tests` job. Changed migrations are parsed even in quick mode (a few
  // seconds); the whole DB-invariant suite (~35 s, 270 files) only in full mode.
  const sqlSteps = []
  if (plan.sqlMigrations.length) sqlSteps.push([`migration parse (${plan.sqlMigrations.length} changed)`, "bash", ["scripts/check-migration-sql-parses.sh", ...plan.sqlMigrations]])
  if (plan.sqlTests) (quick ? skippedSlow : sqlSteps).push(["DB-invariant SQL tests", "bash", ["scripts/run-db-tests.sh"]])

  console.log("plan:\n" + [...steps, ...sqlSteps].map(([l]) => `  - ${l}`).join("\n"))
  if (quick) {
    console.log("  (quick: tsc + lint:ratchet skipped)")
    for (const [l] of skippedSlow) console.log(`  ⚠ NOT RUN, and this change selects it: ${l} — run \`npm run preflight\` before relying on CI`)
  } else if (!plan.full) console.log("  (primary coverage ratchet skipped — CI runs it; add --full to run it here)")
  if (dry) return

  // ⚠ Run EVERY step even after a failure: one red step hiding the next is how
  // the six guards behind `tsc` went unseen on CI (testing-and-ci.md).
  const results = steps.map(([l, c, a, e, o]) => step(l, c, a, e, o))
  if (sqlSteps.length) {
    const pg = startScratchPostgres()
    if (pg.error) {
      // Named, never silent: CI still runs these, but this push is not covered here.
      for (const [l] of sqlSteps) console.log(`\n⚠ NOT RUN (${pg.error}): ${l} — CI's db-tests job is the first place this change's SQL is parsed`)
    } else {
      try {
        for (const [l, c, a] of sqlSteps) results.push(step(l, c, a, { DATABASE_URL: pg.url }, { noShell: true }))
      } finally {
        pg.stop()
      }
    }
  }
  const bad = results.filter((r) => !r.ok)
  console.log(`\npreflight — ${results.length} step(s) ran, ${bad.length} failed`)
  for (const r of results) console.log(`  ${r.ok ? "✓" : "✗"} ${r.label} (${r.s}s)`)
  process.exit(bad.length ? 1 : 0)
}

if (process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href) main()
