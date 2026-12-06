import { describe, it, expect, beforeEach, vi } from "vitest"
import { NextRequest } from "next/server"

// Route integration test for GET /api/auth/callback (magic-link callback).
// Redirect guards (missing_code, error_description→auth_failed) PLUS the two
// session flows: the ?code= PKCE exchange (success + error) and the
// ?token_hash=&type= OTP verify (valid type success, invalid type, verify error).
// Success touches user_profiles (upsert error tolerated) and honors a same-site
// ?redirect=, falling back to "/" for an off-site value.

const st = vi.hoisted(() => ({
  exchange: { data: { user: { id: "u1", email: "u1@example.com" } } as { user: { id: string; email?: string } } | null, error: null as any },
  verify: { data: { user: { id: "u1", email: "u1@example.com" } } as { user: { id: string; email?: string } } | null, error: null as any },
  upsertErr: null as any,
}))

// 2026-10-11 — the one-time welcome (platform review M2) is scheduled from both
// session flows. The helper is mocked: this test pins WHEN it is invoked (every
// landed session, never a failed one), the DB claim inside it pins ONCE-ONLY.
const welcome = vi.hoisted(() => ({ calls: [] as Array<{ userId: unknown; email: unknown }> }))
vi.mock("@/lib/welcome/send-account-welcome", () => ({
  sendAccountWelcomeOnce: async (input: { userId: unknown; email: unknown }) => {
    welcome.calls.push(input)
    return { status: "sent" }
  },
}))

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    from: () => ({ upsert: async () => ({ error: st.upsertErr }) }),
  },
}))
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      exchangeCodeForSession: async () => st.exchange,
      verifyOtp: async () => st.verify,
    },
  }),
}))

import { GET } from "@/app/api/auth/callback/route"

const req = (qs = "") => new NextRequest("https://t/api/auth/callback" + qs)

beforeEach(() => {
  st.exchange = { data: { user: { id: "u1", email: "u1@example.com" } }, error: null }
  st.verify = { data: { user: { id: "u1", email: "u1@example.com" } }, error: null }
  st.upsertErr = null
  welcome.calls = []
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://x"
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon"
})

describe("GET /api/auth/callback — guards", () => {
  it("redirects to /login?error=missing_code with no actionable params", async () => {
    const res = await GET(req())
    expect(res.status).toBe(307)
    expect(res.headers.get("location")).toContain("/login?error=missing_code")
  })
  it("redirects to /login?error=auth_failed on an error_description (no code)", async () => {
    const loc = (await GET(req("?error_description=expired"))).headers.get("location") ?? ""
    expect(loc).toContain("error=auth_failed")
  })
})

describe("GET /api/auth/callback — code (PKCE) flow", () => {
  it("exchanges the code and redirects to a same-site ?redirect=", async () => {
    const res = await GET(req("?code=abc&redirect=/dashboard"))
    expect(res.status).toBe(307)
    expect(res.headers.get("location")).toContain("/dashboard")
  })
  it("falls back to / for an off-site redirect target", async () => {
    const res = await GET(req("?code=abc&redirect=https://evil.example/steal"))
    const loc = new URL(res.headers.get("location")!)
    expect(loc.pathname).toBe("/")
  })
  // ⛔ 2026-10-11 — the route used `startsWith("/")`, which admits a
  // protocol-relative URL: `//evil.example` resolves against req.url to
  // https://evil.example/ — an open redirect fired right after sign-in. The
  // assertion is on the HOST the browser would land on, not on the pathname
  // (the old check "passed" a pathname test while sending the user off-site).
  it.each([
    ["//evil.example/steal"],
    ["/\\evil.example/steal"],
    ["//evil.example"],
  ])("never leaves the origin for a protocol-relative redirect (%s)", async (target) => {
    const res = await GET(req("?code=abc&redirect=" + encodeURIComponent(target)))
    expect(res.status).toBe(307)
    const loc = new URL(res.headers.get("location")!)
    expect(loc.host).toBe("t")
    expect(loc.pathname).toBe("/")
  })
  it("no-change control: a rooted same-origin path with a hash still lands", async () => {
    const res = await GET(req("?code=abc&redirect=" + encodeURIComponent("/dashboard#trophy")))
    const loc = new URL(res.headers.get("location")!)
    expect(loc.host).toBe("t")
    expect(loc.pathname).toBe("/dashboard")
    expect(loc.hash).toBe("#trophy")
  })
  it("tolerates a user_profiles upsert error and still lands the session", async () => {
    st.upsertErr = { message: "profiles down" }
    expect((await GET(req("?code=abc"))).status).toBe(307)
  })
  it("redirects to auth_failed when the exchange errors", async () => {
    st.exchange = { data: null, error: { message: "bad code" } }
    const loc = (await GET(req("?code=abc"))).headers.get("location") ?? ""
    expect(loc).toContain("error=auth_failed")
    expect(loc).toContain("bad+code")
  })
})

describe("GET /api/auth/callback — token_hash / OTP flow", () => {
  it("verifies a magiclink OTP and lands the session", async () => {
    const res = await GET(req("?token_hash=th&type=magiclink"))
    expect(res.status).toBe(307)
    const loc = new URL(res.headers.get("location")!)
    expect(loc.pathname).toBe("/")
  })
  it("rejects an unsupported OTP type", async () => {
    const loc = (await GET(req("?token_hash=th&type=bogus"))).headers.get("location") ?? ""
    expect(loc).toContain("error=auth_failed")
    expect(loc).toContain("Unsupported+OTP+type")
  })
  it("redirects to auth_failed when verifyOtp errors", async () => {
    st.verify = { data: null, error: { message: "otp expired" } }
    const loc = (await GET(req("?token_hash=th&type=recovery"))).headers.get("location") ?? ""
    expect(loc).toContain("error=auth_failed")
  })
})

describe("GET /api/auth/callback — the one-time welcome (review M2)", () => {
  it("schedules the welcome after a landed PKCE session, with the user's id and email", async () => {
    await GET(req("?code=abc&redirect=/dashboard"))
    expect(welcome.calls).toEqual([{ userId: "u1", email: "u1@example.com" }])
  })
  it("schedules it after a landed OTP session too (both creation paths may call; the DB claim decides)", async () => {
    await GET(req("?token_hash=th&type=magiclink"))
    expect(welcome.calls).toEqual([{ userId: "u1", email: "u1@example.com" }])
  })
  it("never schedules it when the exchange or verify FAILS — no session, no welcome", async () => {
    st.exchange = { data: null, error: { message: "bad code" } }
    await GET(req("?code=abc"))
    st.verify = { data: null, error: { message: "otp expired" } }
    await GET(req("?token_hash=th&type=recovery"))
    expect(welcome.calls).toEqual([])
  })
  it("a failed user_profiles upsert does not block the welcome (the claim is the only gate)", async () => {
    st.upsertErr = { message: "profiles down" }
    await GET(req("?code=abc"))
    expect(welcome.calls.length).toBe(1)
  })
})

// 2026-12-06 — the return path. The emailed link never carried one, so every
// sign-in landed on "/" (→ /dashboard). Two sources now: the template's
// {{ .RedirectTo }} (our own absolute /auth/confirm?redirect=<path>) and the
// cookie request-magic-link set in the same browser.
describe("GET /api/auth/callback — where a sign-in lands (2026-12-06)", () => {
  const wrapped = (path: string) => encodeURIComponent(`https://t/auth/confirm?redirect=${encodeURIComponent(path)}`)
  const withCookie = (qs: string, cookie: string) =>
    new NextRequest("https://t/api/auth/callback" + qs, { headers: { cookie } })

  it("unwraps the template's absolute RedirectTo to the page the person asked from", async () => {
    const res = await GET(req(`?token_hash=h&type=magiclink&redirect=${wrapped("/share/0xabc")}`))
    expect(res.headers.get("location")).toBe("https://t/share/0xabc")
  })

  it("an absolute RedirectTo on ANOTHER origin still lands on / — never off-site", async () => {
    const evil = encodeURIComponent("https://evil.example/auth/confirm?redirect=%2Fshare%2F0xabc")
    const res = await GET(req(`?token_hash=h&type=magiclink&redirect=${evil}`))
    expect(res.headers.get("location")).toBe("https://t/")
  })

  it("falls back to the same-browser cookie when the link carries no return path", async () => {
    const res = await GET(withCookie("?token_hash=h&type=signup", "rpc_post_auth=%2Fgiveaways%2Fdame-time-challenge-reward-pack"))
    expect(res.headers.get("location")).toBe("https://t/giveaways/dame-time-challenge-reward-pack")
  })

  it("the link's own return path beats the cookie", async () => {
    const res = await GET(withCookie(`?token_hash=h&type=magiclink&redirect=${wrapped("/share/0xabc")}`, "rpc_post_auth=%2Fdashboard"))
    expect(res.headers.get("location")).toBe("https://t/share/0xabc")
  })

  it("a cookie naming another site is ignored", async () => {
    const res = await GET(withCookie("?token_hash=h&type=magiclink", "rpc_post_auth=%2F%2Fevil.example"))
    expect(res.headers.get("location")).toBe("https://t/")
  })

  it("spends the cookie on a landed sign-in, so the next one does not inherit it", async () => {
    const res = await GET(withCookie("?token_hash=h&type=magiclink", "rpc_post_auth=%2Fshare%2F0xabc"))
    const set = res.headers.get("set-cookie") ?? ""
    expect(set).toMatch(/rpc_post_auth=;/)
    expect(set).toMatch(/Max-Age=0/i)
  })

  it("no return path anywhere still lands on / (no-change control)", async () => {
    const res = await GET(req("?token_hash=h&type=magiclink"))
    expect(res.headers.get("location")).toBe("https://t/")
    expect(res.headers.get("set-cookie")).toBeNull()
  })
})
