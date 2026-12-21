import { describe, it, expect, afterAll } from "vitest"
import { readFileSync } from "node:fs"
import * as fsSync from "node:fs"
import * as childProcess from "node:child_process"
import os from "node:os"
import { join } from "node:path"
import {
  countByRule,
  compareToBaseline,
  ratchetExitCode,
  findStaleness,
  BASELINE_PATH,
} from "@/scripts/check-eslint-ratchet.mjs"

// Guards the eslint ratchet. Raw eslint is not a CI gate here; measured
// 2026-08-29 that is a RULE-SET MISMATCH rather than neglect — 6,474 violations,
// 5,757 of them `no-explicit-any`, which is a documented convention here. The
// ratchet bounds the remaining 717 so they can only shrink.
//
// ⚠ The ratchet IS a blocking CI job ("ESLint ratchet"), and it runs eslint
// itself before comparing:
//     npx eslint . --format json -o /tmp/eslint-report.json || true
//     node scripts/check-eslint-ratchet.mjs --report /tmp/eslint-report.json
// The comparison script alone measures NOTHING — it reads whatever JSON is at
// that path. That is not a detail: `npm run lint:ratchet` used to be the second
// line only, so it happily read a report from hours earlier and printed
// "717 = baseline" across four consecutive pushes that CI failed.

const ROOT = join(__dirname, "..")
const baseline = JSON.parse(readFileSync(join(ROOT, BASELINE_PATH), "utf8"))

const report = (msgs: { ruleId: string | null }[][]) =>
  msgs.map((messages) => ({ filePath: "f", messages }))

describe("counting", () => {
  it("counts per rule and honours the exclusions", () => {
    const { counts } = countByRule(
      report([[{ ruleId: "a" }, { ruleId: "a" }, { ruleId: "skipme" }], [{ ruleId: "b" }]]),
      ["skipme"],
    )
    expect(counts).toEqual({ a: 2, b: 1 })
  })

  it("treats a null ruleId as an unused eslint-disable, NOT as a parse failure", () => {
    // My first reading of this report classified these as files eslint could not
    // parse, which would have been a much more alarming finding than it is.
    const { counts, suppressionsWithNothingToSuppress } = countByRule(
      report([[{ ruleId: null }, { ruleId: "a" }]]),
      [],
    )
    expect(counts).toEqual({ a: 1 })
    expect(suppressionsWithNothingToSuppress).toBe(1)
  })

  it("NAMES each unused directive, because a count with no location is not actionable", () => {
    // The note used to be a bare number. Finding the three it referred to meant
    // regenerating the eslint report by hand and walking it — and they turned
    // out to be vendored istanbul assets under coverage/, i.e. not ours at all.
    // ⚠ Pinned as a PROPERTY, not a format: every counted directive must appear
    // in `suppressionSites` with a file and a line, so the count and the list
    // can never disagree.
    const { suppressionsWithNothingToSuppress, suppressionSites } = countByRule(
      [
        { filePath: "/repo/a.js", messages: [{ ruleId: null, line: 1, column: 1 }] },
        { filePath: "/repo/b.js", messages: [{ ruleId: "x" }, { ruleId: null, line: 9, column: 3 }] },
      ],
      [],
    )
    expect(suppressionsWithNothingToSuppress).toBe(2)
    expect(suppressionSites).toHaveLength(suppressionsWithNothingToSuppress)
    expect(suppressionSites).toEqual([
      { filePath: "/repo/a.js", line: 1, column: 1 },
      { filePath: "/repo/b.js", line: 9, column: 3 },
    ])
  })

  it("reports NO sites when nothing is unused — the guard must be satisfiable at zero", () => {
    const { suppressionsWithNothingToSuppress, suppressionSites } = countByRule(
      report([[{ ruleId: "a" }]]),
      [],
    )
    expect(suppressionsWithNothingToSuppress).toBe(0)
    expect(suppressionSites).toEqual([])
  })
})

describe("the ratchet decision", () => {
  const base = { a: 5, b: 2 }

  it("passes when counts hold or shrink", () => {
    expect(compareToBaseline({ counts: { a: 5, b: 2 }, baseline: base }).ok).toBe(true)
    expect(compareToBaseline({ counts: { a: 1, b: 2 }, baseline: base }).ok).toBe(true)
  })

  it("fails when a known rule grows", () => {
    const r = compareToBaseline({ counts: { a: 6, b: 2 }, baseline: base })
    expect(r.ok).toBe(false)
    expect(r.grew).toEqual([{ rule: "a", was: 5, now: 6 }])
  })

  it("fails when a rule NOT in the baseline appears", () => {
    // The blindness mode that matters: an unmeasured rule is not a pass. Without
    // this, enabling a new rule — or a plugin upgrade adding one — lands
    // silently and the ratchet quietly stops covering it.
    const r = compareToBaseline({ counts: { a: 5, b: 2, c: 1 }, baseline: base })
    expect(r.ok).toBe(false)
    expect(r.appeared).toEqual([{ rule: "c", now: 1 }])
  })

  it("reports a rule that reached zero so the baseline cannot describe the past", () => {
    const r = compareToBaseline({ counts: { a: 5 }, baseline: base })
    expect(r.ok).toBe(true) // shrinking never fails the build...
    expect(r.emptied).toEqual([{ rule: "b", was: 2 }]) // ...but it is surfaced
  })
})

describe("the exit code", () => {
  it("distinguishes 'eslint found nothing' from 'eslint did not run'", () => {
    // The two produce the same zero, and only one of them is good news.
    expect(ratchetExitCode({ ok: true, ran: true })).toBe(0)
    expect(ratchetExitCode({ ok: false, ran: true })).toBe(1)
    expect(ratchetExitCode({ ok: true, ran: false })).toBe(2)
  })
})

describe("the committed baseline", () => {
  it("excludes no-explicit-any at the RULE's granularity, not the plugin's", () => {
    // Muting @typescript-eslint wholesale would also silence
    // no-unused-expressions, no-require-imports and no-empty-object-type, which
    // are not conventional here and are in the baseline precisely so they stay
    // bounded.
    expect(baseline.excludedRules).toEqual(["@typescript-eslint/no-explicit-any"])
    const ruleNames = Object.keys(baseline.counts)
    expect(ruleNames).not.toContain("@typescript-eslint/no-explicit-any")
    expect(ruleNames.filter((r) => r.startsWith("@typescript-eslint/")).length).toBeGreaterThan(1)
  })

  it("is not vacuous — it bounds real rules, including correctness ones", () => {
    // A baseline of only style rules would pass forever while the classes that
    // actually break a page went unbounded.
    const names = Object.keys(baseline.counts)
    expect(names.length).toBeGreaterThan(10)
    expect(names).toContain("react-hooks/set-state-in-effect")
    // 2026-10-25: @next/next/no-html-link-for-pages reached ZERO (its last 8 internal <a> became <Link>)
    // and left the baseline, so the correctness pin moved to another rule the ratchet still bounds.
    expect(names).toContain("react-hooks/exhaustive-deps")
    for (const n of Object.values(baseline.counts)) expect(n).toBeGreaterThan(0)
  })
})

describe("staleness — a complete, parseable report of the WRONG TREE", () => {
  // 🚨 THE REAL INCIDENT, 2026-09-02. The script already refuses a report that is
  // missing, unparseable or empty. None of those catches a report that is
  // complete and simply OLD. `npm run lint:ratchet` invoked the comparison alone
  // against a fixed /tmp path, so a report left by an earlier run was read as a
  // measurement of the current one: it printed "717 = baseline" four times while
  // CI, which regenerates the report first, saw 719 and failed every push.
  //
  // A green local instrument and a red CI job, out of the same script. The npm
  // script now generates the report itself, and this check makes the divergence
  // impossible to reproduce silently.

  const REPORT_AT = 1_000_000

  it("returns null when every linted file predates the report", () => {
    expect(
      findStaleness({
        reportMtimeMs: REPORT_AT,
        linted: [
          { path: "a.ts", mtimeMs: REPORT_AT - 5_000 },
          { path: "b.ts", mtimeMs: REPORT_AT - 1 },
        ],
      }),
    ).toBeNull()
  })

  it("flags a file modified after the report, and names it", () => {
    const stale = findStaleness({
      reportMtimeMs: REPORT_AT,
      linted: [
        { path: "old.ts", mtimeMs: REPORT_AT - 5_000 },
        { path: "edited.ts", mtimeMs: REPORT_AT + 30_000 },
      ],
    })
    expect(stale?.path).toBe("edited.ts")
    expect(stale?.laterByMs).toBe(30_000)
  })

  it("names the WORST offender when several files are newer", () => {
    // The one furthest ahead is the most convincing evidence the tree moved.
    const stale = findStaleness({
      reportMtimeMs: REPORT_AT,
      linted: [
        { path: "a.ts", mtimeMs: REPORT_AT + 2_000 },
        { path: "b.ts", mtimeMs: REPORT_AT + 90_000 },
        { path: "c.ts", mtimeMs: REPORT_AT + 5_000 },
      ],
    })
    expect(stale?.path).toBe("b.ts")
  })

  it("tolerates coarse mtimes inside the slack window", () => {
    // Checkout steps and some filesystems stamp whole seconds; a 1s tolerance
    // must not turn every CI run into a false stale.
    expect(
      findStaleness({ reportMtimeMs: REPORT_AT, linted: [{ path: "a.ts", mtimeMs: REPORT_AT + 900 }] }),
    ).toBeNull()
    expect(
      findStaleness({ reportMtimeMs: REPORT_AT, linted: [{ path: "a.ts", mtimeMs: REPORT_AT + 1_500 }] }),
    ).not.toBeNull()
  })

  it("NO-CHANGE CONTROL: an empty linted list is not stale", () => {
    // "Nothing was linted" is the EMPTY-report failure, which has its own check
    // and its own exit code. Reporting it as staleness would misname it.
    expect(findStaleness({ reportMtimeMs: REPORT_AT, linted: [] })).toBeNull()
    expect(findStaleness({ reportMtimeMs: REPORT_AT, linted: undefined })).toBeNull()
  })
})

describe("the npm script regenerates the report it compares", () => {
  // 🚨 2026-09-14: THIS BLOCK USED TO ASSERT THE SCRIPT'S TEXT, AND THE TEXT WAS
  // RIGHT WHILE THE COMMAND DID NOTHING. The script was a shell chain —
  //   npx eslint . --format json -o /tmp/… || true; node scripts/check-eslint-ratchet.mjs --report /tmp/…
  // — and npm runs scripts through cmd.exe on Windows, which does NOT treat `;`
  // as a command separator. eslint exits 1 whenever violations exist (715 do),
  // so the `|| true…` arm ran, `true` resolved to Git-for-Windows' true.exe, and
  // it swallowed `; node scripts/check-eslint-ratchet.mjs --report …` as ARGUMENTS.
  // Measured A/B on one tree with three violations injected: the old runner exited
  // **0 with no output**; the new one exits **1** naming the grown rule.
  // ⭐ The old assertions passed the whole time. Both required substrings were
  // present, in the required order, in a string that never ran the comparison.
  // **Pin the property, not the spelling.**
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"))

  it("sequences with no shell operator that a Windows shell silently drops", () => {
    // A ban at population zero: `;` is the operator that produced the no-op, and
    // there is no legitimate use of it in an npm script that must run on both
    // cmd.exe and sh. The population assertion keeps this from passing vacuously
    // if `scripts` is ever renamed or emptied.
    const scripts: Record<string, string> = pkg.scripts
    expect(Object.keys(scripts).length).toBeGreaterThan(20)
    const chained = Object.entries(scripts).filter(([, cmd]) => cmd.includes(";"))
    expect(
      chained.map(([name]) => name),
      `npm script(s) sequence with ';', which cmd.exe does not treat as a command separator — ` +
        `everything after it is silently dropped on Windows and the script exits 0 having done half its job. ` +
        `Use a node driver (see scripts/run-lint-ratchet.mjs) or '&&'.`,
    ).toEqual([])
  })

  it("lint:ratchet runs a driver that generates the report before comparing", () => {
    // The property is "generate, then compare, in one process no shell can split".
    // Asserted against whatever the npm script actually invokes, not against a
    // sentence that happens to mention eslint.
    const cmd: string = pkg.scripts["lint:ratchet"]
    const driverMatch = cmd.match(/node\s+(scripts\/[\w.-]+\.mjs)/)
    expect(driverMatch, `lint:ratchet must invoke a node driver, got: ${cmd}`).not.toBeNull()

    const driver = readFileSync(join(ROOT, driverMatch![1]), "utf8")
    // It must run eslint itself...
    expect(driver).toMatch(/eslint[\w/\.]*\.js|["']eslint["']/)
    expect(driver).toMatch(/--format["'\s,]+json/)
    // ...and then hand the report to the comparison...
    expect(driver).toContain("check-eslint-ratchet.mjs")
    // ...in that order, or it compares the previous run's report.
    expect(driver.indexOf("eslint")).toBeLessThan(driver.indexOf("check-eslint-ratchet.mjs"))
    // ...and it must propagate the comparison's exit code rather than its own.
    expect(driver).toMatch(/process\.exit\(/)
  })

  it("the driver refuses to compare a report eslint did not write", () => {
    // "The command ran" is not "the artifact exists" — the no-op above produced a
    // report and still measured nothing, so the inverse must fail loudly too.
    const cmd: string = pkg.scripts["lint:ratchet"]
    const driver = readFileSync(join(ROOT, cmd.match(/node\s+(scripts\/[\w.-]+\.mjs)/)![1]), "utf8")
    expect(driver).toMatch(/existsSync\(\s*REPORT\s*\)/)
  })

  // 2026-10-12: eslint CRASHED (a duplicate plugin registration, exit 2, no
  // report written) and the driver fell through to the previous run's report
  // at the shared tmp path — a complete, parseable report of a DIFFERENT tree.
  // The checker's own staleness refusal caught it that day; this pins that the
  // driver refuses first, by running the real driver against a stub eslint.
  describe("the driver refuses a LEFTOVER report (functional, stub eslint)", () => {
    const { mkdtempSync, writeFileSync, utimesSync, rmSync } = fsSync
    const { spawnSync } = childProcess
    const tmp = mkdtempSync(join(os.tmpdir(), "rpc-ratchet-driver-"))
    const report = join(tmp, "report.json")
    const stubCrash = join(tmp, "eslint-crash.mjs")
    const stubWrite = join(tmp, "eslint-write.mjs")
    writeFileSync(stubCrash, "process.exit(2)\n")
    // Writes a syntactically valid but EMPTY-OF-FILES report at the -o path.
    writeFileSync(
      stubWrite,
      'import { writeFileSync } from "node:fs"\nconst i = process.argv.indexOf("-o")\nwriteFileSync(process.argv[i + 1], "[]")\nprocess.exit(0)\n',
    )
    const driver = join(ROOT, "scripts", "run-lint-ratchet.mjs")
    const run = (bin: string) =>
      spawnSync(process.execPath, [driver], {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, ESLINT_BIN: bin, ESLINT_REPORT: report },
      })
    afterAll(() => rmSync(tmp, { recursive: true, force: true }))
    // ⚠ A FIXED PAST INSTANT, NOT `Date.now() - 1 h` (2026-12-21). The driver runs in a CHILD
    // process and compares the report's mtime with ITS OWN clock. The clock sweep shifts only
    // this process's Date (RPC_CLOCK_OFFSET_MS), so a stamp taken from it was "an hour old" here
    // and up to a day in the FUTURE to the child: this test failed at every sweep sample, every
    // day, while passing in CI. The driver's check is one-sided (older than its start), so any
    // instant years back is old under every clock the sweep can set.
    const OLD_REPORT_S = Date.UTC(2020, 0, 1) / 1000

    it("exits 2 naming the stale report when eslint crashes and an OLD report is present", () => {
      writeFileSync(report, "[]")
      const old = OLD_REPORT_S
      utimesSync(report, old, old)
      const r = run(stubCrash)
      expect(r.status).toBe(2)
      expect(r.stderr).toMatch(/predates this run/)
    })

    it("POSITIVE CONTROL: a report the stub eslint just wrote is accepted and handed to the checker", () => {
      writeFileSync(report, "[]")
      const old = OLD_REPORT_S
      utimesSync(report, old, old)
      const r = run(stubWrite)
      // The stub rewrote the file, so the freshness refusal must NOT fire; what
      // happens next is the checker's verdict (an empty report reads as every
      // rule reaching zero), which is not this test's subject.
      expect(r.stderr).not.toMatch(/predates this run/)
      expect(r.stderr + r.stdout).toMatch(/lists no files|eslint ratchet|baseline/)
    })
  })

  it("CI generates the report in the same step as the comparison", () => {
    // A guard's blast radius is fixed by what RUNS it. If CI ever drops the
    // generate line, its ratchet job starts reading a stale runner-local file
    // too — and this test is where that shows up.
    // ⓘ CI's job is bash on ubuntu, where `;` and the two-line form are correct;
    // it is deliberately NOT required to use the driver.
    const ci = readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8")
    const idx = ci.indexOf("check-eslint-ratchet.mjs")
    expect(idx).toBeGreaterThan(-1)
    const before = ci.slice(Math.max(0, idx - 400), idx)
    expect(before).toMatch(/eslint\s+\.[^\n]*--format json[^\n]*-o/)
  })
})
