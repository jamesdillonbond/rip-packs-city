// 2026-12-03 — one standing WARN (Trust Health on two not-yet-minted Origins
// containers) emailed and Telegrammed every hour: 24 identical alerts a day. A
// WARN-only sweep now notifies only when its set of non-ok checks changed, on the
// 6-hourly scheduled report, or when the previous sweep cannot be read. CRITICAL
// always notifies. This pins each arm, including the fail-open one.
import { describe, it, expect } from "vitest"
import { sentinelShouldNotify, type SentinelPrevious } from "@/app/api/sentinel/route"

const warn = (name: string) => ({ name, status: "warn" })
const ok = (name: string) => ({ name, status: "ok" })
const crit = (name: string) => ({ name, status: "critical" })
const prev = (names: string[]): SentinelPrevious => ({ ok: true, names, at: "2026-12-03T23:04:00Z" })

describe("sentinelShouldNotify", () => {
  it("does NOT re-send a WARN whose set is unchanged since the last sweep", () => {
    const d = sentinelShouldNotify({
      checks: [warn("Trust Health"), ok("Pipeline Silence")],
      previous: prev(["Trust Health"]),
      isScheduledReport: false,
    })
    expect(d).toEqual({ notify: false, reason: "unchanged" })
  })

  it("sends when a NEW check starts warning", () => {
    const d = sentinelShouldNotify({
      checks: [warn("Trust Health"), warn("Pipeline Silence")],
      previous: prev(["Trust Health"]),
      isScheduledReport: false,
    })
    expect(d.notify).toBe(true)
  })

  it("sends when a warning CLEARS, including to all-clear", () => {
    expect(
      sentinelShouldNotify({ checks: [ok("Trust Health")], previous: prev(["Trust Health"]), isScheduledReport: false }).notify,
    ).toBe(true)
  })

  it("always sends a CRITICAL, even unchanged", () => {
    const d = sentinelShouldNotify({
      checks: [crit("Security Invariants")],
      previous: prev(["Security Invariants"]),
      isScheduledReport: false,
    })
    expect(d).toEqual({ notify: true, reason: "critical" })
  })

  it("restates an unchanged WARN on the 6-hourly scheduled report", () => {
    const d = sentinelShouldNotify({ checks: [warn("Trust Health")], previous: prev(["Trust Health"]), isScheduledReport: true })
    expect(d).toEqual({ notify: true, reason: "scheduled" })
  })

  it("fails OPEN: an unreadable previous sweep sends the WARN rather than calling it unchanged", () => {
    const d = sentinelShouldNotify({
      checks: [warn("Trust Health")],
      previous: { ok: false, reason: "read failed: timeout" },
      isScheduledReport: false,
    })
    expect(d).toEqual({ notify: true, reason: "previous-unavailable" })
  })

  it("stays quiet on an all-OK sweep after an all-OK sweep outside the scheduled hour", () => {
    expect(sentinelShouldNotify({ checks: [ok("Trust Health")], previous: prev([]), isScheduledReport: false }).notify).toBe(false)
  })
})
