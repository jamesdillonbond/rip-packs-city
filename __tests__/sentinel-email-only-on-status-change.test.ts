// 2026-12-13 — the sentinel emailed 34 times in 48 h (0 CRITICAL), and Resend's
// free tier (100/day) is shared with user sign-in mail. Email now sends only on
// an overall status change (ALL CLEAR <-> WARN <-> CRITICAL) or a check newly
// going critical. Telegram keeps sentinelShouldNotify, unchanged.
import { describe, it, expect } from "vitest"
import { sentinelShouldEmail, type SentinelPrevious } from "@/app/api/sentinel/route"

const warn = (name: string) => ({ name, status: "warn" })
const ok = (name: string) => ({ name, status: "ok" })
const crit = (name: string) => ({ name, status: "critical" })
const prev = (status: "ALL CLEAR" | "WARN" | "CRITICAL", names: string[], critical: string[] = []): SentinelPrevious => ({
  ok: true,
  names,
  critical,
  status,
  at: "2026-12-13T20:04:00Z",
})

describe("sentinelShouldEmail", () => {
  it("does NOT email a WARN whose set changed but whose status did not", () => {
    const d = sentinelShouldEmail({ checks: [warn("A"), warn("B")], previous: prev("WARN", ["A"]) })
    expect(d).toEqual({ email: false, reason: "status-unchanged" })
  })

  it("emails WARN -> ALL CLEAR and ALL CLEAR -> WARN", () => {
    expect(sentinelShouldEmail({ checks: [ok("A")], previous: prev("WARN", ["A"]) }).email).toBe(true)
    expect(sentinelShouldEmail({ checks: [warn("A")], previous: prev("ALL CLEAR", []) }).email).toBe(true)
  })

  it("emails WARN -> CRITICAL and CRITICAL -> WARN", () => {
    expect(sentinelShouldEmail({ checks: [crit("A")], previous: prev("WARN", ["A"]) }).email).toBe(true)
    expect(sentinelShouldEmail({ checks: [warn("A")], previous: prev("CRITICAL", ["A"], ["A"]) }).email).toBe(true)
  })

  it("does NOT re-email an unchanged CRITICAL", () => {
    const d = sentinelShouldEmail({ checks: [crit("A"), warn("B")], previous: prev("CRITICAL", ["A", "B"], ["A"]) })
    expect(d).toEqual({ email: false, reason: "status-unchanged" })
  })

  it("emails when a SECOND check goes critical while already CRITICAL", () => {
    const d = sentinelShouldEmail({ checks: [crit("A"), crit("B")], previous: prev("CRITICAL", ["A", "B"], ["A"]) })
    expect(d).toEqual({ email: true, reason: "newly-critical" })
  })

  it("does NOT email ALL CLEAR after ALL CLEAR", () => {
    expect(sentinelShouldEmail({ checks: [ok("A")], previous: prev("ALL CLEAR", []) }).email).toBe(false)
  })

  it("unreadable previous: emails a CRITICAL, stays quiet on a WARN", () => {
    const unavailable: SentinelPrevious = { ok: false, reason: "read failed: timeout" }
    expect(sentinelShouldEmail({ checks: [crit("A")], previous: unavailable }).email).toBe(true)
    expect(sentinelShouldEmail({ checks: [warn("A")], previous: unavailable }).email).toBe(false)
  })
})
