import { describe, it, expect, vi, beforeEach } from "vitest"

// ensureUnsubToken honours the per-type opt-out (2026-12-12): a reader who turned a kind of email off
// is skipped like an unsubscribe; other kinds still reach them.
const state: any = {}
vi.mock("@/lib/supabase", () => {
  const b: any = {}
  b.from = () => b
  b.select = (cols: string) => { state.cols = cols; return b }
  b.eq = () => b
  b.maybeSingle = async () => ({ data: state.row, error: null })
  return { supabaseAdmin: b, supabase: b }
})
import { ensureUnsubToken } from "@/lib/email/recipient-guards"
import { isEmailType, unsubscribeUrl } from "@/lib/email/email-types"

beforeEach(() => { state.row = { verification_token: "t1", unsubscribed_at: null, challenge_emails: false, digest_weekly: true } })

describe("email types", () => {
  it("skips a reader who turned the send's type off, and reads that column", async () => {
    expect(await ensureUnsubToken("a@x.com", { type: "challenges" })).toEqual({ skip: true, reason: "unsubscribed" })
    expect(state.cols).toContain("challenge_emails")
  })
  it("other types and untyped sends still go", async () => {
    expect(await ensureUnsubToken("a@x.com", { type: "digest" })).toEqual({ token: "t1" })
    expect(await ensureUnsubToken("a@x.com")).toEqual({ token: "t1" })
    expect(await ensureUnsubToken("a@x.com", { respectDigestOff: true })).toEqual({ token: "t1" })
  })
  it("stop-all still wins over every type", async () => {
    state.row = { verification_token: "t1", unsubscribed_at: "2026-01-01", challenge_emails: true }
    expect(await ensureUnsubToken("a@x.com", { type: "challenges" })).toEqual({ skip: true, reason: "unsubscribed" })
  })
  it("helpers", () => {
    expect(isEmailType("onboarding")).toBe(true)
    expect(isEmailType("toString")).toBe(false)
    expect(unsubscribeUrl("https://o", "a b", "digest")).toBe("https://o/api/subscribe/unsubscribe?token=a%20b&type=digest")
    expect(unsubscribeUrl("https://o", "t")).toBe("https://o/api/subscribe/unsubscribe?token=t")
  })
})
