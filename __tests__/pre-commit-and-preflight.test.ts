import { describe, it, expect } from "vitest"
import { execFileSync, spawnSync } from "node:child_process"
import { readdirSync, mkdtempSync, mkdirSync, writeFileSync, copyFileSync, readFileSync, statSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import {
  findConflictMarkers,
  droppedLedgerHeadings,
  selectChecks,
} from "@/scripts/pre-commit-check.mjs"
import { isDocsPath, planFor, isTreeWalkingTest, testsNamingPaths, walkingHelpers, migrationWalkers, nothingToCheckNote } from "@/scripts/preflight.mjs"

// 2026-10-12. The local hooks exist because CI found these minutes AFTER the
// push, on a branch other sessions were pushing to (pre-commit-check.mjs and
// preflight.mjs headers carry the measured cases).

const ROOT = resolve(__dirname, "..")
const MARK = "<".repeat(7)
const END = ">".repeat(7)

describe("pre-commit: the pure detectors", () => {
  it("finds a real conflict and not prose that quotes one", () => {
    expect(findConflictMarkers(["a", `${MARK} HEAD`, "x", "=======", "y", `${END} abc123`].join("\n"))).toEqual([2, 6])
    expect(findConflictMarkers(`prose quoting \`${MARK} HEAD\` mid-line`)).toEqual([])
  })

  it("an in-place heading edit reads as a DROP, exactly as CI's ledger-guard reads it", () => {
    const before = "### 2026-10-11 · A\n\nbody\n### 2026-10-10 · B\n"
    const editedInPlace = "### 2026-10-11 · A (amended)\n\nbody\n### 2026-10-10 · B\n"
    expect(droppedLedgerHeadings(before, editedInPlace)).toEqual(["### 2026-10-11 · A"])
    // Adding an entry at the top drops nothing.
    expect(droppedLedgerHeadings(before, "### 2026-10-12 · C\n\n" + before)).toEqual([])
  })

  it("keys each slow check on the path that can break it", () => {
    expect(selectChecks(["app/page.tsx"])).toEqual({ ledger: false, knownIssues: false, inbox: false, register: false })
    expect(selectChecks(["docs/overnight/ledger.md", "docs/overnight/inbox/x.md"])).toMatchObject({ ledger: true, inbox: true })
    expect(selectChecks(["docs/reference/known-issues.md", "docs/audits/deep-audit-register.md"])).toMatchObject({
      knownIssues: true,
      register: true,
    })
  })
})

describe("pre-commit: end to end in a throwaway repo", () => {
  function repo() {
    const dir = mkdtempSync(join(tmpdir(), "rpc-hooktest-"))
    const g = (...a: string[]) => execFileSync("git", a, { cwd: dir, stdio: "pipe" })
    g("init", "-q")
    g("config", "user.email", "t@t")
    g("config", "user.name", "t")
    mkdirSync(join(dir, "scripts"), { recursive: true })
    mkdirSync(join(dir, "docs/overnight"), { recursive: true })
    for (const f of ["pre-commit-check.mjs", "find-swallowed-ledger-headings.awk", "find-future-dated-ledger-headings.mjs"]) {
      copyFileSync(join(ROOT, "scripts", f), join(dir, "scripts", f))
    }
    writeFileSync(join(dir, "docs/overnight/ledger.md"), "# Ledger\n\n### 2026-10-10 · first\n\nbody\n")
    g("add", "-A")
    g("commit", "-qm", "init", "--no-verify")
    const check = () => spawnSync(process.execPath, ["scripts/pre-commit-check.mjs"], { cwd: dir, encoding: "utf8" })
    return { dir, g, check, done: () => rmSync(dir, { recursive: true, force: true }) }
  }

  it("blocks a staged conflict marker and passes once it is resolved", () => {
    const r = repo()
    try {
      writeFileSync(join(r.dir, "a.ts"), `const x = 1\n${MARK} HEAD\nconst y = 2\n=======\nconst y = 3\n${END} feature\n`)
      r.g("add", "a.ts")
      const bad = r.check()
      expect(bad.status).toBe(1)
      expect(bad.stderr).toContain("a.ts: unresolved conflict marker(s) at line 2, 6")
      writeFileSync(join(r.dir, "a.ts"), "const x = 1\nconst y = 2\n")
      r.g("add", "a.ts")
      const good = r.check()
      expect(good.status, good.stderr).toBe(0)
      expect(good.stdout).toContain("conflict markers (1 staged file(s))")
    } finally {
      r.done()
    }
  })

  it("blocks a ledger heading edited in place, and lets a new top entry through", () => {
    const r = repo()
    const L = join(r.dir, "docs/overnight/ledger.md")
    try {
      writeFileSync(L, "# Ledger\n\n### 2026-10-10 · first (edited)\n\nbody\n")
      r.g("add", "-A")
      const bad = r.check()
      expect(bad.status).toBe(1)
      expect(bad.stderr).toContain("heading gone vs HEAD")
      writeFileSync(L, "# Ledger\n\n### 2026-10-11 · second\n\nnew\n\n### 2026-10-10 · first\n\nbody\n")
      r.g("add", "-A")
      const good = r.check()
      expect(good.status, good.stderr).toBe(0)
      expect(good.stdout).toContain("ledger (dropped / swallowed / future-dated)")
    } finally {
      r.done()
    }
  })
})

describe("preflight: the plan follows CI's own docs-only rule", () => {
  it("classifies exactly like the `changes` job (docs/ or *.md / *.mdx)", () => {
    const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8")
    // If CI's rule changes, this mirror must change with it.
    expect(ci).toContain(`grep -vE '^docs/|\\.md$|\\.mdx$'`)
    expect(["docs/x.ts", "README.md", "a/b.mdx"].every(isDocsPath)).toBe(true)
    expect(["app/page.tsx", ".github/workflows/ci.yml", "docs.ts"].some(isDocsPath)).toBe(false)
  })

  it("a docs-only change runs nothing heavy", () => {
    const p = planFor(["docs/overnight/ledger.md", "CLAUDE.md"])
    expect(p.isCode).toBe(false)
    expect([p.tsc, p.lint, p.components, p.workers]).toEqual([false, false, false, false])
  })

  // 2026-12-12: run AFTER the push, preflight found 0 paths and printed "docs-only change … Nothing heavy to
  // run" — a run that inspected nothing, worded as a pass. Zero paths must say it checked NOTHING.
  it("says a zero-path run checked NOTHING — never that it was a docs-only change", () => {
    const note = nothingToCheckNote([])
    expect(note).toMatch(/checked NOTHING/)
    expect(note).not.toMatch(/docs-only/i)
    expect(nothingToCheckNote(["docs/overnight/ledger.md"])).toBeNull()
    expect(nothingToCheckNote(["app/page.tsx"])).toBeNull()
  })

  it("selects the component gate — the 10-11 red — for a component or client change", () => {
    expect(planFor(["components/alerts/AlertsClient.tsx"]).components).toBe(true)
    expect(planFor(["app/(collections)/[collection]/profile/CollectionProfileClient.tsx"]).components).toBe(true)
    expect(planFor(["__tests__/component-Foo.test.tsx"]).components).toBe(true)
    // An OG route.tsx is measured by the PRIMARY gate, not the component one.
    expect(planFor(["app/api/og/x/route.tsx"]).components).toBe(false)
    expect(planFor(["lib/fmv.ts"]).components).toBe(false)
  })

  it("quick mode (the pre-push hook) never runs tsc, lint or a coverage gate", () => {
    const p = planFor(["components/a.tsx", "workers/w/index.ts"], { quick: true, full: true })
    expect([p.tsc, p.lint, p.full]).toEqual([false, false, false])
    expect(p.guards).toBe(true)
    // …but it still KNOWS they were selected, so it can name them.
    expect([p.components, p.workers]).toEqual([true, true])
  })
})

describe("the hooks are wired", () => {
  it("both hooks exist, are executable, and call the scripts", () => {
    for (const [hook, script] of [
      ["pre-commit", "scripts/pre-commit-check.mjs"],
      ["pre-push", "scripts/preflight.mjs --quick"],
    ]) {
      const f = join(ROOT, ".githooks", hook)
      // The COMMITTED mode is what every clone gets, so read it from git's index —
      // on Windows the working-tree stat has no exec bit at all, and this arm
      // failed every local preflight there while proving nothing (11-03).
      const staged = execFileSync("git", ["ls-files", "-s", "--", `.githooks/${hook}`], { cwd: ROOT, encoding: "utf8" })
      expect(staged.split(/\s+/)[0], `${hook} must be committed executable (100755)`).toBe("100755")
      // On a POSIX checkout the working copy must ALSO carry the bit (a chmod
      // after checkout would otherwise go unseen).
      if (process.platform !== "win32") expect(statSync(f).mode & 0o111, `${hook} must be executable`).not.toBe(0)
      expect(readFileSync(f, "utf8")).toContain(script)
    }
  })

  // 2026-12-29: pushed from a linked worktree, the hook inherited GIT_DIR, and the throwaway-repo tests above
  // ran `git init` / `git config` / `git commit` against the real repository. Run the real hook with a stub
  // `node` and read the environment it hands on.
  it.skipIf(process.platform === "win32")("pre-push drops git's own variables before it runs the tests", () => {
    const dir = mkdtempSync(join(tmpdir(), "rpc-prepush-"))
    try {
      mkdirSync(join(dir, "node_modules/vitest"), { recursive: true })
      mkdirSync(join(dir, "bin"))
      writeFileSync(join(dir, "bin/node"), '#!/bin/sh\necho "args=$* dir=[$GIT_DIR] tree=[$GIT_WORK_TREE] index=[$GIT_INDEX_FILE]"\n', { mode: 0o755 })
      const r = spawnSync("sh", [join(ROOT, ".githooks/pre-push")], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, RPC_SKIP_PREFLIGHT: "", PATH: `${join(dir, "bin")}:${process.env.PATH}`, GIT_DIR: "/elsewhere/.git", GIT_WORK_TREE: "/elsewhere", GIT_INDEX_FILE: "/elsewhere/.git/index" },
      })
      expect(r.stdout.trim(), r.stderr).toBe("args=scripts/preflight.mjs --quick dir=[] tree=[] index=[]")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("the web SessionStart hook activates them", () => {
    expect(readFileSync(join(ROOT, ".claude/hooks/session-start.sh"), "utf8")).toContain("git config core.hooksPath .githooks")
  })
})

// 2026-10-20: a migration with a syntax error reached `main` on 10-19
// (20261020044118, line 66) because no pre-push step parsed SQL; CI's db-tests
// job was the first to see it, ~5 red pushes later.
describe("preflight: SQL changes select the SQL gates", () => {
  it("parses exactly the changed migrations, not the whole directory", () => {
    const p = planFor(["supabase/migrations/20261020000000_a.sql", "lib/x.ts", "supabase/migrations/20261020000001_b.sql"])
    expect(p.sqlMigrations).toEqual(["supabase/migrations/20261020000000_a.sql", "supabase/migrations/20261020000001_b.sql"])
    expect(p.sqlTests).toBe(false)
  })

  it("a changed SQL test, or the runner itself, selects the DB-invariant suite", () => {
    expect(planFor(["supabase/tests/foo.sql"]).sqlTests).toBe(true)
    expect(planFor(["supabase/tests/_helpers.sql"]).sqlTests).toBe(true)
    expect(planFor(["scripts/run-db-tests.sh"]).sqlTests).toBe(true)
  })

  it("selects nothing SQL for a change with no SQL in it", () => {
    const p = planFor(["lib/x.ts", "components/a.tsx"])
    expect([p.sqlMigrations, p.sqlTests]).toEqual([[], false])
  })

  it("the parse script accepts a file list, so preflight's subset is the same instrument as CI's sweep", () => {
    const sh = readFileSync(join(ROOT, "scripts/check-migration-sql-parses.sh"), "utf8")
    expect(sh).toMatch(/if \[ "\$#" -gt 0 \]; then FILES=\("\$@"\)/)
  })
})

describe("preflight: the derived selections see what `vitest related` cannot", () => {
  // 2026-10-13: both reds on main that morning were TREE-WALKING guards
  // (no-credential-literals-in-tracked-files, insights-client-dates-are-
  // hydration-safe-guard). They read files; they import nothing changed.
  it("classifies both of those guards as tree-walking, from their real source", () => {
    for (const f of ["no-credential-literals-in-tracked-files", "insights-client-dates-are-hydration-safe-guard"]) {
      expect(isTreeWalkingTest(readFileSync(join(ROOT, "__tests__", `${f}.test.ts`), "utf8")), f).toBe(true)
    }
    expect(isTreeWalkingTest('import { x } from "@/lib/x"\nexpect(x(1)).toBe(2)')).toBe(false)
  })

  // 2026-10-20: the migration guards walk the tree THROUGH __tests__/helpers/migration-defs.ts,
  // so their own source has no readdirSync. Preflight skipped all 33 such tests; a migration
  // whose replace() anchor read as a function definition passed it and reddened main.
  it("classifies a test that walks through a helper as tree-walking, from the real files", () => {
    const helpers = readdirSync(join(ROOT, "__tests__", "helpers"))
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .map((f) => ({ file: f, src: readFileSync(join(ROOT, "__tests__", "helpers", f), "utf8") }))
    const names = walkingHelpers(helpers)
    expect(names).toContain("migration-defs")
    const src = readFileSync(join(ROOT, "__tests__", "allday-golazos-readers-stay-on-the-onchain-book.test.ts"), "utf8")
    expect(isTreeWalkingTest(src), "own source alone does not walk").toBe(false)
    expect(isTreeWalkingTest(src, names)).toBe(true)
    expect(isTreeWalkingTest('import { x } from "./helpers/route-harness"', names)).toBe(false)
  })

  it("selects a test that NAMES a changed file even though it imports nothing", () => {
    const tests = [
      { file: "__tests__/a.test.ts", src: 'readFileSync("docs/audits/deep-audit-register.md")' },
      { file: "__tests__/b.test.ts", src: 'import { y } from "@/lib/y"' },
    ]
    expect(testsNamingPaths(tests, ["docs/audits/deep-audit-register.md"])).toEqual([])
    expect(testsNamingPaths(tests, ["lib/y.ts"])).toEqual([])
    const withCode = [...tests, { file: "__tests__/c.test.ts", src: 'readFileSync("app/(collections)/layout.tsx")' }]
    expect(testsNamingPaths(withCode, ["app/(collections)/layout.tsx"])).toEqual(["__tests__/c.test.ts"])
  })

  // 2026-10-18: the concierge cache-breakpoint guard reads its subject as
  // join("app", "api", "support-chat", "route.ts"), so a literal match skipped it.
  it("finds a test that spells the path as join() segments", () => {
    const tests = [
      { file: "__tests__/j.test.ts", src: 'src(join("app", "api", "support-chat", "route.ts"))' },
      { file: "__tests__/k.test.ts", src: "join('app', 'api', 'other', 'route.ts')" },
    ]
    expect(testsNamingPaths(tests, ["app/api/support-chat/route.ts"])).toEqual(["__tests__/j.test.ts"])
    expect(testsNamingPaths(tests, ["app/api/other/route.ts"])).toEqual(["__tests__/k.test.ts"])
    // A single segment alone is not a path claim.
    expect(testsNamingPaths([{ file: "__tests__/l.test.ts", src: '"route.ts"' }], ["app/api/x/route.ts"])).toEqual([])
  })
})

// 2026-11-22: quick mode (pre-push) skipped the migration guards, so a migration push was only parsed
// locally and `db-pin-points-at-the-newest-defining-migration` reddened main on CI (4582e1cfa).
describe("preflight: a migration change selects the migration guards even in quick mode", () => {
  it("migrationWalkers finds the tests that read the migrations tree, and only those", () => {
    const tests = [
      { file: "a.test.ts", src: 'const MIGRATIONS = join(process.cwd(), "supabase", "migrations")' },
      { file: "b.test.ts", src: 'readdirSync("supabase/migrations")' },
      { file: "c.test.ts", src: 'import { newestDefinitions } from "./helpers/migration-defs"' },
      { file: "d.test.ts", src: 'import { x } from "@/lib/x"' },
    ]
    expect(migrationWalkers(tests)).toEqual(["a.test.ts", "b.test.ts", "c.test.ts"])
  })
  it("the real pin-pointer and drift guards are selected", () => {
    const tests = readdirSync(join(ROOT, "__tests__"))
      .filter((f) => /\.test\.tsx?$/.test(f))
      .map((f) => ({ file: f, src: readFileSync(join(ROOT, "__tests__", f), "utf8") }))
    const picked = migrationWalkers(tests)
    expect(picked).toContain("db-pin-points-at-the-newest-defining-migration.test.ts")
    expect(picked).toContain("db-invariants-drift-guard.test.ts")
  })
})
