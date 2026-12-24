import { describe, it, expect } from "vitest"
import { summariseCronMissedSlots } from "@/lib/sentinel/cron-missed-slot"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// 2026-12-24: a slot pg_cron never dispatched writes no run row, so the arm that
// reads failed rows has nothing to read. This arm names that job. The database
// half is pinned in supabase/tests/check_pgcron_missed_slots.sql; these pin what
// the Sentinel SAYS about the payload, and above all what it must never say.

const NOW = Date.parse("2026-12-24T12:00:00Z")

const payload = (over: Record<string, unknown> = {}) => ({
  as_of: "2026-12-24T12:00:00+00:00",
  window_hours: 192.0,
  active_jobs: 397,
  unreadable: 1,
  unreadable_names: ["rpc-golazos-chain-opens-lane"],
  watched_jobs: 121,
  unseen: 0,
  due: 120,
  missed_count: 0,
  missed: [],
  runs_read: 1840,
  reseeded: false,
  minutes_since_last_read: 60.1,
  ...over,
})

const missedRow = (over: Record<string, unknown> = {}) => ({
  jobname: "rpc-allday-pull-sales-naming",
  schedule: "27 20 * * *",
  slot: "2026-12-23T20:27:00+00:00",
  last_run_at: "2026-12-22T20:27:00.4+00:00",
  ...over,
})

describe("summariseCronMissedSlots", () => {
  it("names a job whose slot passed with no run row, with its schedule and both ages", () => {
    const v = summariseCronMissedSlots(payload({ missed_count: 1, missed: [missedRow()] }), NOW)
    expect(v.status).toBe("warn")
    expect(v.value).toBe(1)
    expect(v.detail).toContain("rpc-allday-pull-sales-naming (27 20 * * *; slot 15.6h ago; newest run 39.5h ago)")
    expect(v.detail).toMatch(/1 of 120 due slot\(s\) passed with NO pg_cron run row/)
    expect(v.detail).toMatch(/by hand writes no pg_cron row and does not clear it/)
  })

  it("a job never seen to run says so instead of printing an age from the epoch", () => {
    const v = summariseCronMissedSlots(payload({ missed_count: 1, missed: [missedRow({ last_run_at: null })] }), NOW)
    expect(v.detail).toContain("no run seen since watching began")
    expect(v.detail).not.toMatch(/newest run \d/)
  })

  it("an unreadable slot time states no age", () => {
    const v = summariseCronMissedSlots(payload({ missed_count: 1, missed: [missedRow({ slot: "not a time" })] }), NOW)
    expect(v.detail).toContain("slot time unreadable")
    expect(v.detail).not.toMatch(/slot [\d.]+h ago/)
  })

  it("nothing missed is ok, and states what it checked rather than claiming every job", () => {
    const v = summariseCronMissedSlots(payload(), NOW)
    expect(v.status).toBe("ok")
    expect(v.value).toBe(0)
    expect(v.detail).toContain("0 of 120 due slot(s) missed")
    expect(v.detail).toContain("121 once-or-twice-a-day job(s) watched of 397 active")
    expect(v.detail).toContain("1 have had no slot since they were first seen")
    expect(v.detail).toContain("1840 run row(s) read since the last sweep 60 min ago")
  })

  it("⭐ a schedule the database could not read is NAMED as not watched, at ok and at warn", () => {
    const ok = summariseCronMissedSlots(payload(), NOW)
    expect(ok.detail).toContain("1 schedule(s) could not be read and are NOT watched here: rpc-golazos-chain-opens-lane")
    const warn = summariseCronMissedSlots(payload({ missed_count: 1, missed: [missedRow()] }), NOW)
    expect(warn.detail).toContain("NOT watched here: rpc-golazos-chain-opens-lane")
  })

  it("CONTROL: with every schedule read, nothing is said about unread ones", () => {
    const v = summariseCronMissedSlots(payload({ unreadable: 0, unreadable_names: [] }), NOW)
    expect(v.detail).not.toMatch(/could not be read/)
  })

  it("an unread schedule whose name did not come back is still counted, never dropped", () => {
    const v = summariseCronMissedSlots(payload({ unreadable: 2, unreadable_names: null }), NOW)
    expect(v.detail).toContain("2 schedule(s) could not be read and are NOT watched here: names not returned")
  })

  it.each([
    ["null", null],
    ["an array", []],
    ["a string", "ok"],
    ["an object with no counts", {}],
    ["a missing missed list", payload({ missed: undefined })],
    ["a non-numeric count", payload({ missed_count: "many" })],
    ["a null due count", payload({ due: null })],
  ])("an unreadable payload (%s) is UNMEASURED, never clean", (_label, p) => {
    const v = summariseCronMissedSlots(p, NOW)
    expect(v.status).toBe("warn")
    expect(v.detail).toMatch(/UNMEASURED/)
    expect(v.detail).not.toMatch(/0 of \d+ due slot/)
    expect(v.value).toBeUndefined()
  })

  it("⭐ zero active jobs, or none recognised as slow, is the reader not working, not zero missed", () => {
    for (const p of [payload({ active_jobs: 0, watched_jobs: 0, due: 0 }), payload({ watched_jobs: 0, due: 0 })]) {
      const v = summariseCronMissedSlots(p, NOW)
      expect(v.status).toBe("warn")
      expect(v.detail).toMatch(/UNMEASURED/)
      expect(v.detail).not.toMatch(/0 of 0 due slot/)
    }
  })

  it("the first sweep is ok and says nothing before now is judged", () => {
    const v = summariseCronMissedSlots(payload({ reseeded: true, minutes_since_last_read: null, due: 0, runs_read: 0 }), NOW)
    expect(v.status).toBe("ok")
    expect(v.detail).toMatch(/Watching started this sweep/)
    expect(v.detail).toMatch(/No slot before now is judged/)
    expect(v.detail).not.toMatch(/0 of 0 due slot/)
  })

  it("⭐ a restart that is NOT the first sweep is a warning: the stretch was not judged", () => {
    const v = summariseCronMissedSlots(payload({ reseeded: true, minutes_since_last_read: 3480, due: 0, runs_read: 0 }), NOW)
    expect(v.status).toBe("warn")
    expect(v.detail).toMatch(/UNMEASURED for the stretch since the last read 3480 min ago/)
    expect(v.detail).toMatch(/were NOT judged/)
    expect(v.detail).not.toMatch(/0 of 0 due slot/)
  })

  it("a watched job with no first-seen record is said to be unjudged", () => {
    const v = summariseCronMissedSlots(payload({ unseen: 3 }), NOW)
    expect(v.detail).toContain("3 watched job(s) have no first-seen record and were not judged")
  })

  it("lists at most five and says how many more, counting from the database's total", () => {
    const rows = Array.from({ length: 20 }, (_, i) => missedRow({ jobname: `job-${String(i).padStart(2, "0")}` }))
    const v = summariseCronMissedSlots(payload({ missed_count: 31, missed: rows }), NOW)
    expect(v.value).toBe(31)
    expect(v.detail).toContain("job-04")
    expect(v.detail).not.toContain("job-05")
    expect(v.detail).toContain("…and 26 more")
  })

  it("counts as strings (PostgREST may send numerics that way) are read", () => {
    const v = summariseCronMissedSlots(payload({ active_jobs: "397", watched_jobs: "121", due: "120", missed_count: "0" }), NOW)
    expect(v.status).toBe("ok")
    expect(v.detail).toContain("0 of 120 due slot(s) missed")
  })

  it("never pages — warn is the ceiling", () => {
    const rows = Array.from({ length: 20 }, () => missedRow())
    expect(summariseCronMissedSlots(payload({ missed_count: 120, missed: rows }), NOW).status).toBe("warn")
  })
})

// The function being right is not the route using it. Pin the wiring.

describe("the sentinel route wires the arm", () => {
  const src = stripComments(readFileSync(join(process.cwd(), "app/api/sentinel/route.ts"), "utf8")) as string

  it("calls check_pgcron_missed_slots with no arguments and pushes its verdict under the arm's name", () => {
    expect(src).toMatch(/rpc\("check_pgcron_missed_slots"\)/)
    expect(src).toMatch(/summariseCronMissedSlots\(msData\)/)
    expect(src).toContain('const CRON_MISSED_SLOT_CHECK_NAME = "pg_cron Missed Slot"')
    // The query-error branch, the verdict and the exception branch each push a row:
    // a failed read must still appear in the report under this arm's name.
    expect([...src.matchAll(/name: CRON_MISSED_SLOT_CHECK_NAME/g)].length).toBeGreaterThanOrEqual(3)
  })

  it("a query error is a warning with the error text, never a pushed ok", () => {
    const arm = src.slice(src.indexOf('rpc("check_pgcron_missed_slots")'), src.indexOf('rpc("check_topshot_ask_only_at_sale"'))
    expect(arm.length).toBeGreaterThan(200)
    expect(arm).toMatch(/if \(msErr\)[\s\S]*status: "warn"[\s\S]*Query error/)
    expect(arm).not.toMatch(/status: "ok"/)
  })
})
