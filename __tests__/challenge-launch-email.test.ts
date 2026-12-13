import { describe, it, expect, vi } from "vitest"

// The 3J launch email (2026-12-12, Trevor: "We also need to prep an email blast"). The copy is the
// approved copy; repeat sets carry their series; commercial footer + unsubscribe always present.
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
import { buildChallengeLaunchEmail, CHALLENGE_LAUNCH_CONTENT, challengeUrl } from "@/lib/emails/challenge-launch-email"

describe("challenge launch email", () => {
  const c = CHALLENGE_LAUNCH_CONTENT["blazers-legends-3j"]
  const e = buildChallengeLaunchEmail(c, { unsubscribeUrl: "https://u/x?token=t1", footerLine: "Rip Packs City LLC · ADDR · mail", heroImageUrl: "https://www.rippackscity.com/api/og/trophy-challenge/blazers-legends-3j?s=abc" })

  it("names every repeat set with its series", () => {
    for (const s of ["S2 Holo Icon", "S2 Throwdowns", "2024-25 Fresh Threads", "S4 The Tour", "S3 Metallic Gold LE"]) {
      expect(e.html).toContain(s)
      expect(e.text).toContain(s)
    }
  })
  it("carries the brand header, the footer line, a working unsubscribe and the entry link", () => {
    expect(e.html).toContain("data-rpc-email-brand")
    expect(e.html).toContain("Rip Packs City LLC · ADDR · mail")
    expect(e.html).toContain("https://u/x?token=t1")
    expect(e.text).toContain("Unsubscribe: https://u/x?token=t1")
    expect(e.html).toContain(challengeUrl("blazers-legends-3j").replace(/&/g, "&amp;"))
    expect(e.subject).toMatch(/Blazers Legends: 3J/)
  })
  it("names no rarity tier in the chase list (Trevor 12-12)", () => {
    expect(e.text).not.toMatch(/Legendary|Rare|Fandom|Common|Ultimate/)
  })
  it("never states how many have entered", () => {
    expect(e.html).not.toMatch(/\d+ (collectors|entries|finishers) /i)
  })
  it("leaves the hero out when there is no card URL", () => {
    const n = buildChallengeLaunchEmail(c, { unsubscribeUrl: "https://u", footerLine: "f", heroImageUrl: null })
    expect(n.html).not.toContain("/api/og/trophy-challenge/")
  })
})

describe("the send route", () => {
  it("refuses without the admin token, and an unknown slug sends nothing", async () => {
    const { POST } = await import("@/app/api/admin/email-blast/challenge/route")
    const r1 = await POST(new Request("https://x/api", { method: "POST", body: "{}" }) as any)
    expect(r1.status).toBe(401)
    process.env.RPC_ADMIN_TOKEN = "t".repeat(40)
    const r2 = await POST(new Request("https://x/api", { method: "POST", headers: { authorization: `Bearer ${"t".repeat(40)}` }, body: JSON.stringify({ slug: "nope", mode: "send" }) }) as any)
    expect(r2.status).toBe(400)
    const r3 = await POST(new Request("https://x/api", { method: "POST", headers: { authorization: `Bearer ${"t".repeat(40)}` }, body: JSON.stringify({ slug: "blazers-legends-3j", mode: "blast" }) }) as any)
    expect(r3.status).toBe(400)
  })
})
