import { describe, it, expect } from "vitest"
import { summariseCronJobsFailing } from "@/lib/sentinel/cron-job-failing"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// 2026-11-22: `rpc-portfolio-snapshot-packs` failed EVERY run for two nights while
// the fleet-rate arm (>= 10 / 6h) stayed green. This arm names such a job.

const row = (over: Record<string, unknown> = {}) => ({
  jobname: "rpc-portfolio-snapshot-packs",
  latest_status: "failed",
  last_run: "2026-11-22T11:56:00Z",
  fails_in_window: 2,
  runs_in_window: 2,
  last_fail_message: "ERROR:  invalid transaction termination\nCONTEXT:  PL/pgSQL function fill_portfolio_snapshot_pack_values(integer) line 32 at COMMIT",
  ...over,
})

describe("summariseCronJobsFailing", () => {
  it("names a job whose every run in the window failed (the 11-22 case)", () => {
    const v = summariseCronJobsFailing([row()])
    expect(v.status).toBe("warn")
    expect(v.value).toBe(1)
    expect(v.detail).toContain("rpc-portfolio-snapshot-packs (2/2 failed: invalid transaction termination")
  })

  it("an unreadable payload is UNMEASURED, never clean", () => {
    for (const bad of [null, undefined, {}, "x" as unknown]) {
      const v = summariseCronJobsFailing(bad)
      expect(v.status).toBe("warn")
      expect(v.detail).toMatch(/UNMEASURED/)
    }
  })

  it("an empty list is ok and says so with its count", () => {
    const v = summariseCronJobsFailing([])
    expect(v.status).toBe("ok")
    expect(v.value).toBe(0)
    expect(v.detail).toContain("0 pg_cron jobs failed every run in 48h")
  })

  it("CONTROL: an intermittent job (latest failed, some succeeded) is not flagged", () => {
    const v = summariseCronJobsFailing([row({ jobname: "rpc-panini-sale-feed-status-refresh", fails_in_window: 1, runs_in_window: 48 })])
    expect(v.status).toBe("ok")
    expect(v.detail).toContain("(1 with a failed latest run)")
  })

  // RE-PINNED 2026-12-24. This case read `ok` ("a single failed run cannot be told
  // from a one-off"). For a job that runs once in 48 h the one-off IS the finding:
  // its only slot did not run. It is reported as a missed slot, and never as
  // "failed EVERY run", which one run cannot support.
  it("a job whose ONLY run in the window failed is a missed slot, not a lane that never succeeds", () => {
    const v = summariseCronJobsFailing([row({ fails_in_window: 1, runs_in_window: 1 })])
    expect(v.status).toBe("warn")
    expect(v.detail).toContain("had the LATEST run fail")
    expect(v.detail).not.toContain("failed EVERY run")
  })

  // The 12-23 case, with its real numbers: a daily job, 2 runs in 48 h, the later
  // one `job startup timeout`. The arm read ok for eleven hours.
  it("a daily job whose latest run failed is named with its counts and its age", () => {
    const now = Date.parse("2026-12-24T08:02:00Z")
    const v = summariseCronJobsFailing(
      [row({ jobname: "rpc-allday-pull-sales-naming", fails_in_window: 1, runs_in_window: 2, last_run: "2026-12-23T20:27:00.000107+00:00", last_fail_message: "job startup timeout" })],
      "48h",
      2,
      now,
    )
    expect(v.status).toBe("warn")
    expect(v.value).toBe(1)
    expect(v.detail).toContain("rpc-allday-pull-sales-naming (1 of 2 run(s) failed, 11.6h ago: job startup timeout)")
    expect(v.detail).toContain("a manual re-run does not clear it")
  })

  it("the slow-job boundary: 4 runs in the window is slow, 5 is not", () => {
    expect(summariseCronJobsFailing([row({ fails_in_window: 1, runs_in_window: 4 })]).status).toBe("warn")
    const v = summariseCronJobsFailing([row({ fails_in_window: 1, runs_in_window: 5 })])
    expect(v.status).toBe("ok")
    expect(v.detail).toContain("(1 with a failed latest run)")
  })

  it("a slow job whose latest run SUCCEEDED is not a missed slot", () => {
    expect(summariseCronJobsFailing([row({ latest_status: "succeeded", fails_in_window: 1, runs_in_window: 2 })]).status).toBe("ok")
  })

  it("an unreadable last_run states no age (new Date(null) is the epoch)", () => {
    for (const bad of [null, undefined, "not a time", 0]) {
      const v = summariseCronJobsFailing([row({ fails_in_window: 1, runs_in_window: 2, last_run: bad })])
      expect(v.status).toBe("warn")
      expect(v.detail).not.toMatch(/h ago/)
      expect(v.detail).not.toContain("NaN")
    }
  })

  it("both classes are reported together and counted once each", () => {
    const v = summariseCronJobsFailing([
      row({ jobname: "never-works", fails_in_window: 3, runs_in_window: 3 }),
      row({ jobname: "missed-today", fails_in_window: 1, runs_in_window: 2 }),
    ])
    expect(v.value).toBe(2)
    expect(v.detail).toContain("never-works (3/3 failed")
    expect(v.detail).toContain("missed-today (1 of 2 run(s) failed")
    expect(v.detail.match(/never-works/g)?.length).toBe(1)
  })

  it("a row with zero runs has no latest run and is not called a missed slot", () => {
    expect(summariseCronJobsFailing([row({ fails_in_window: 0, runs_in_window: 0 })]).status).toBe("ok")
  })

  it("a job whose latest run succeeded is not flagged even if the counts look all-failed", () => {
    expect(summariseCronJobsFailing([row({ latest_status: "succeeded" })]).status).toBe("ok")
  })

  it("missing counts are skipped, not read as zero", () => {
    const v = summariseCronJobsFailing([row({ runs_in_window: null }), row({ jobname: "b", fails_in_window: "3", runs_in_window: "3" })])
    expect(v.status).toBe("warn")
    expect(v.detail).toContain("b (3/3 failed")
    expect(v.detail).not.toContain("rpc-portfolio-snapshot-packs")
  })

  it("lists at most five and says how many more", () => {
    const many = Array.from({ length: 7 }, (_, i) => row({ jobname: `job-${i}`, fails_in_window: 2 + i, runs_in_window: 2 + i }))
    const v = summariseCronJobsFailing(many)
    expect(v.value).toBe(7)
    expect(v.detail).toContain("…and 2 more")
    expect(v.detail.startsWith("7 pg_cron job(s)")).toBe(true)
  })

  it("never pages — warn is the ceiling", () => {
    const many = Array.from({ length: 50 }, (_, i) => row({ jobname: `job-${i}`, fails_in_window: 99, runs_in_window: 99 }))
    expect(summariseCronJobsFailing(many).status).toBe("warn")
  })
})

// The function being right is not the route using it. Pin the wiring.

describe("the sentinel route wires the arm", () => {
  const src = stripComments(readFileSync(join(process.cwd(), "app/api/sentinel/route.ts"), "utf8")) as string

  it("calls check_pgcron_recent_failures over 48 hours and pushes its verdict under the arm's name", () => {
    expect(src).toMatch(/rpc\("check_pgcron_recent_failures",\s*\{\s*p_window:\s*"48 hours",?\s*\}\)/)
    expect(src).toMatch(/summariseCronJobsFailing\(cjData, "48h"\)/)
    expect(src).toContain('const CRON_JOB_FAILING_CHECK_NAME = "pg_cron Job Failing Every Run"')
    expect([...src.matchAll(/name: CRON_JOB_FAILING_CHECK_NAME/g)].length).toBeGreaterThanOrEqual(3)
  })
})
