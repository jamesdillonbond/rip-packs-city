import { describe, it, expect } from "vitest"
import { alertHash, splitDueAlerts, REPEAT_HOURS, type LastTold, type PipelineAlert } from "@/lib/alerts/pipeline-alert-repeat"

// When a pipeline problem is told again (lib/alerts/pipeline-alert-repeat.ts, 2026-12-26).

const NOW = Date.parse("2026-12-28T18:00:00Z")
const a = (over: Partial<PipelineAlert> = {}): PipelineAlert => ({ type: "failure_rate", detail: "d", pipeline: "p1", severity: "high", ...over })
const told = (x: PipelineAlert, hoursAgo: number, severity = x.severity): LastTold => ({ alert_hash: alertHash(x), sent_at: new Date(NOW - hoursAgo * 3_600_000).toISOString(), severity })
const reasons = (hot: PipelineAlert[], rows: LastTold[] | null) => splitDueAlerts(hot, rows, NOW).due.map((d) => `${d.reason}:${d.alert.pipeline}`)

describe("splitDueAlerts", () => {
  it("never told, an unreadable time, and an unread memory are all sent", () => {
    expect(reasons([a()], [])).toEqual(["new:p1"])
    expect(reasons([a()], [{ ...told(a(), 1), sent_at: "not a time" }])).toEqual(["new:p1"])
    expect(reasons([a()], null)).toEqual(["new:p1"])
  })

  it("high waits 24 h and critical 6 h, on both sides of the line", () => {
    const crit = a({ severity: "critical" })
    expect(REPEAT_HOURS).toEqual({ high: 24, critical: 6 }) // the hours Trevor was told
    expect(reasons([a()], [told(a(), REPEAT_HOURS.high - 0.1)])).toEqual([])
    expect(reasons([a()], [told(a(), REPEAT_HOURS.high)])).toEqual(["reminder:p1"])
    expect(reasons([crit], [told(crit, REPEAT_HOURS.critical - 0.1)])).toEqual([])
    expect(reasons([crit], [told(crit, REPEAT_HOURS.critical)])).toEqual(["reminder:p1"])
  })

  it("high turning critical is sent at once; critical easing to high is not", () => {
    expect(reasons([a({ severity: "critical" })], [told(a(), 0.1, "high")])).toEqual(["worse:p1"])
    expect(reasons([a()], [told(a(), 7, "critical")])).toEqual([])
  })

  it("a problem that flickers every tick for a day is sent once", () => {
    let row: LastTold | null = null
    let sent = 0
    for (let tick = 0; tick < 24 * 3; tick++) {
      if (tick % 2 === 1) continue // cleared on every other 20-minute check
      const now = NOW + tick * 20 * 60_000
      const { due } = splitDueAlerts([a({ detail: `tick ${tick}` })], row ? [row] : [], now)
      if (due.length > 0) { sent++; row = { alert_hash: due[0].hash, sent_at: new Date(now).toISOString(), severity: "high" } }
    }
    expect(sent).toBe(1)
  })

  it("when something is sent, a problem past half its window rides along; an earlier one does not", () => {
    const older = a({ pipeline: "older" }), recent = a({ pipeline: "recent" })
    const rows = [told(older, 12), told(recent, 11.9)]
    const out = splitDueAlerts([a(), older, recent], rows, NOW)
    expect(out.due.map((d) => `${d.reason}:${d.alert.pipeline}`)).toEqual(["new:p1", "reminder:older"])
    expect(out.held.map((h) => h.pipeline)).toEqual(["recent"])
    // Nothing else due: half a window alone sends nothing.
    expect(reasons([older, recent], rows)).toEqual([])
  })
})

describe("alertHash — what counts as the same problem", () => {
  it("ignores severity and changing figures", () => {
    expect(alertHash(a({ detail: "5/9 failed", severity: "critical" }))).toBe(alertHash(a({ detail: "6/9 failed" })))
  })
  it("separates pipelines and types", () => {
    expect(alertHash(a({ pipeline: "p2" }))).not.toBe(alertHash(a()))
    expect(alertHash(a({ type: "cron_silent" }))).not.toBe(alertHash(a()))
  })
  // Both details are copied from the live get_pipeline_alerts_core() text.
  it("a second browser error is a new problem; the same one with new counts is not", () => {
    const ce = (n: number, msg: string, z: string) => a({ type: "client_error_burst", pipeline: "client-errors", detail: `${n} client error(s) on 16 path(s) in 24h: ${msg} — first /mfl; newest ${z}Z` })
    expect(alertHash(ce(120, "x is undefined", "10:02"))).toBe(alertHash(ce(180, "x is undefined", "11:40")))
    expect(alertHash(ce(120, "x is undefined", "10:02"))).not.toBe(alertHash(ce(120, "y is null", "10:02")))
  })
  it("a second exposed database function is a new problem", () => {
    const fn = (names: string) => a({ type: "secdef_anon_exec_drift", pipeline: "secdef-anon-exec-drift", detail: `1 SECDEF function(s) anon/authenticated-EXECUTABLE and not in secdef_anon_exec_allowlist: ${names}` })
    expect(alertHash(fn("f1()"))).not.toBe(alertHash(fn("f1(), f2()")))
  })
})
