import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for /api/subscribe/unsubscribe.
// Re-pinned 2026-10-27: a GET changes NOTHING (mail scanners and link previews fetch every link, so a GET that
// unsubscribed opted readers out who never clicked) — it renders a confirm button. POST (the button, and RFC 8058
// one-click) unsubscribes, and says so only when the token matched a subscriber.

const state: { error: any; rows: unknown[] | null; updates: number; patch: any } = { error: null, rows: [{ id: 1 }], updates: 0, patch: null }

vi.mock("@/lib/supabase", () => {
  const b: any = {
    update: (p: any) => { state.updates++; state.patch = p; return b },
    eq: () => b,
    select: async () => ({ data: state.error ? null : state.rows, error: state.error }),
  }
  return { supabaseAdmin: { from: () => b }, supabase: { from: () => b } }
})

import { GET, POST } from "@/app/api/subscribe/unsubscribe/route"

const req = (u: string) => ({ nextUrl: new URL(u), url: u }) as any

beforeEach(() => { state.error = null; state.rows = [{ id: 1 }]; state.updates = 0; state.patch = null })

describe("GET /api/subscribe/unsubscribe", () => {
  it("400s without a token", async () => {
    const res = await GET(req("https://t/api/subscribe/unsubscribe"))
    expect(res.status).toBe(400)
    expect(res.headers.get("Content-Type")).toContain("text/html")
  })

  it("renders a confirm button and changes nothing (a link scanner's fetch must not unsubscribe)", async () => {
    const res = await GET(req("https://t/api/subscribe/unsubscribe?token=abc"))
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('method="post"')
    expect(html).not.toContain("You've been unsubscribed")
    expect(state.updates).toBe(0)
  })
})

describe("POST /api/subscribe/unsubscribe (button + RFC 8058 one-click)", () => {
  it("200s on a successful unsubscribe", async () => {
    const res = await POST(req("https://t/api/subscribe/unsubscribe?token=abc"))
    expect(res.status).toBe(200)
    expect(await res.text()).toContain("unsubscribed")
    expect(state.updates).toBe(1)
  })

  it("a token matching no subscriber never says 'unsubscribed'", async () => {
    state.rows = []
    const res = await POST(req("https://t/api/subscribe/unsubscribe?token=nope"))
    expect(res.status).toBe(404)
    expect(await res.text()).not.toContain("You've been unsubscribed")
  })

  it("500s when the update errors", async () => {
    state.error = { message: "db down" }
    const res = await POST(req("https://t/api/subscribe/unsubscribe?token=abc"))
    expect(res.status).toBe(500)
  })
})

describe("the unsubscribe page never claims an unsubscribe in its title it has not made (2026-11-02)", () => {
  it("the GET confirm page's <title> is its question, not 'Unsubscribed'", async () => {
    const res = await GET(req("https://t/api/subscribe/unsubscribe?token=abc"))
    const body = await res.text()
    const title = (body.match(/<title>([^<]*)<\/title>/) ?? [])[1] ?? ""
    expect(title).toContain("Unsubscribe from RPC emails?")
    expect(title).not.toMatch(/^Unsubscribed/)
  })
})

// 2026-12-12: per-type opt-outs. A typed link offers "stop this kind" and "stop all".
describe("per-type unsubscribe", () => {
  it("a typed link's page offers both choices and changes nothing", async () => {
    const html = await (await GET(req("https://t/api/subscribe/unsubscribe?token=abc&type=challenges"))).text()
    expect(html).toContain("Stop challenges and drops emails")
    expect(html).toContain("Stop all RPC emails")
    expect(html).toContain("type=challenges")
    expect(html).toContain("all=1")
    expect(state.updates).toBe(0)
  })
  it("POST with a type turns off only that type; all=1 or no type stops everything", async () => {
    const r1 = await POST(req("https://t/api/subscribe/unsubscribe?token=abc&type=challenges"))
    expect(await r1.text()).toContain("Challenges and drops emails stopped")
    expect(state.patch.challenge_emails).toBe(false)
    expect(state.patch.unsubscribed_at).toBeUndefined()
    await POST(req("https://t/api/subscribe/unsubscribe?token=abc&type=challenges&all=1"))
    expect(state.patch.unsubscribed_at).toBeTruthy()
    await POST(req("https://t/api/subscribe/unsubscribe?token=abc&type=bogus"))
    expect(state.patch.unsubscribed_at).toBeTruthy()
    await POST(req("https://t/api/subscribe/unsubscribe?token=abc&type=onboarding"))
    expect(state.patch.onboarding_emails).toBe(false)
  })
})
