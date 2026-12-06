import { describe, it, expect, beforeEach, vi } from "vitest"
import { NextRequest } from "next/server"

// POST /api/auth/verify-code — sign in with the 6-digit code from the sign-in
// email (2026-12-06). The emailed link opens wherever the mail app opens links;
// 10 of 26 new members since 11-06 were first seen signed in on a browser that
// was not the one they asked from. The code signs in the tab that asked.
//
// What is pinned: nothing reaches Supabase without a well-formed email + code and
// a spare try; a wrong code and a cap refusal set NO session cookie; a right code
// sets the session, lands the profile + welcome, and answers a same-origin path.

const st = vi.hoisted(() => ({
  verify: { data: { user: { id: "u1", email: "u1@example.com" } } as { user: { id: string; email?: string } | null } | null, error: null as { message?: string; status?: number } | null },
  verifyArgs: [] as unknown[],
  throwOnVerify: false,
  rate: { data: { allowed: true } as unknown, error: null as unknown },
  rateCalls: [] as Array<Record<string, unknown>>,
  upsertErr: null as unknown,
}))
const welcome = vi.hoisted(() => ({ calls: [] as Array<{ userId: unknown; email: unknown }> }))

vi.mock("@/lib/welcome/send-account-welcome", () => ({
  sendAccountWelcomeOnce: async (input: { userId: unknown; email: unknown }) => {
    welcome.calls.push(input)
    return { status: "sent" }
  },
}))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async (_fn: string, args: Record<string, unknown>) => {
      st.rateCalls.push(args)
      return st.rate
    },
    from: () => ({ upsert: async () => ({ error: st.upsertErr }) }),
  },
}))
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_u: string, _k: string, opts: { cookies: { setAll: (l: Array<{ name: string; value: string; options?: Record<string, unknown> }>) => void } }) => ({
    auth: {
      verifyOtp: async (args: unknown) => {
        st.verifyArgs.push(args)
        if (st.throwOnVerify) throw new Error("network down")
        // A real client writes the session cookies as it lands the session.
        if (!st.verify.error && st.verify.data?.user) opts.cookies.setAll([{ name: "sb-x-auth-token", value: "session", options: { path: "/", httpOnly: true } }])
        return st.verify
      },
    },
  }),
}))

import { POST, normalizeSignInCode } from "@/app/api/auth/verify-code/route"

function req(body: unknown, cookie?: string): NextRequest {
  return new NextRequest("https://t/api/auth/verify-code", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9", ...(cookie ? { cookie } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

beforeEach(() => {
  st.verify = { data: { user: { id: "u1", email: "u1@example.com" } }, error: null }
  st.verifyArgs = []
  st.throwOnVerify = false
  st.rate = { data: { allowed: true }, error: null }
  st.rateCalls = []
  st.upsertErr = null
  welcome.calls = []
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://x"
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon"
})

describe("normalizeSignInCode", () => {
  it("keeps digits, dropping the spaces and dashes people paste", () => {
    expect(normalizeSignInCode("123456")).toBe("123456")
    expect(normalizeSignInCode(" 123 456 ")).toBe("123456")
    expect(normalizeSignInCode("123-456")).toBe("123456")
    expect(normalizeSignInCode("12345678")).toBe("12345678")
  })
  it("refuses anything that is not 6-10 digits", () => {
    for (const bad of ["12345", "12345678901", "12a456", "", "１２３４５６", null, undefined, 123456]) {
      expect(normalizeSignInCode(bad), String(bad)).toBeNull()
    }
  })
})

describe("POST /api/auth/verify-code — refused before Supabase is asked", () => {
  it("400s on invalid JSON, a bad email and a malformed code", async () => {
    expect((await POST(req("not-json"))).status).toBe(400)
    expect((await POST(req({ email: "nope", code: "123456" }))).status).toBe(400)
    expect((await POST(req({ email: "a@b.com", code: "12ab56" }))).status).toBe(400)
    expect(st.verifyArgs).toHaveLength(0)
    // A malformed request spends none of the address's tries either.
    expect(st.rateCalls).toHaveLength(0)
  })

  it("a spent cap answers 429 and never reaches Supabase", async () => {
    st.rate = { data: { allowed: false }, error: null }
    const res = await POST(req({ email: "a@b.com", code: "123456" }))
    expect(res.status).toBe(429)
    expect(st.verifyArgs).toHaveLength(0)
    expect(res.headers.get("set-cookie")).toBeNull()
  })

  it("an unreadable cap FAILS CLOSED (503)", async () => {
    st.rate = { data: null, error: { message: "timeout" } }
    const res = await POST(req({ email: "a@b.com", code: "123456" }))
    expect(res.status).toBe(503)
    expect(st.verifyArgs).toHaveLength(0)
  })

  it("caps per address first (6 per 15 min), then per IP (20 per hour)", async () => {
    await POST(req({ email: "A@B.com ", code: "123456" }))
    expect(st.rateCalls.map((c) => [c.p_bucket, c.p_limit, c.p_window_secs])).toEqual([
      ["sign_in_code:email", 6, 900],
      ["sign_in_code:ip", 20, 3600],
    ])
  })
})

describe("POST /api/auth/verify-code — the code", () => {
  it("a right code lands the session: cookies set, profile touched, welcome scheduled", async () => {
    const res = await POST(req({ email: " A@B.com", code: "123 456", redirect: "/share/0xabc" }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, redirect: "/share/0xabc" })
    // normalised email + digits, as an EMAIL otp (covers first and returning sign-ins)
    expect(st.verifyArgs[0]).toEqual({ email: "a@b.com", token: "123456", type: "email" })
    expect(res.headers.get("set-cookie") ?? "").toMatch(/sb-x-auth-token=session/)
    expect(welcome.calls).toEqual([{ userId: "u1", email: "u1@example.com" }])
  })

  it("a wrong or expired code sets NO session and says what to do — never Supabase's wording", async () => {
    st.verify = { data: { user: null }, error: { message: "Token has expired or is invalid", status: 403 } }
    const res = await POST(req({ email: "a@b.com", code: "000000" }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.ok).toBe(false)
    expect(body.error).toMatch(/didn.t work/i)
    expect(JSON.stringify(body)).not.toMatch(/Token has expired/)
    expect(res.headers.get("set-cookie")).toBeNull()
    expect(welcome.calls).toHaveLength(0)
  })

  it("a Supabase outage is a 503, not a wrong code", async () => {
    st.verify = { data: null, error: { message: "upstream", status: 502 } }
    expect((await POST(req({ email: "a@b.com", code: "123456" }))).status).toBe(503)
    st.throwOnVerify = true
    expect((await POST(req({ email: "a@b.com", code: "123456" }))).status).toBe(503)
    expect(welcome.calls).toHaveLength(0)
  })

  it("a failed profile upsert does not undo a landed sign-in", async () => {
    st.upsertErr = { message: "db" }
    const res = await POST(req({ email: "a@b.com", code: "123456" }))
    expect(res.status).toBe(200)
    expect(welcome.calls).toHaveLength(1)
  })
})

describe("POST /api/auth/verify-code — where it sends the person", () => {
  it("never off-site: a hostile redirect falls through to the cookie, then the dashboard", async () => {
    const a = await POST(req({ email: "a@b.com", code: "123456", redirect: "//evil.example" }, "rpc_post_auth=%2Fshare%2F0xabc"))
    expect((await a.json()).redirect).toBe("/share/0xabc")
    const b = await POST(req({ email: "a@b.com", code: "123456", redirect: "https://evil.example" }))
    expect((await b.json()).redirect).toBe("/dashboard")
    const c = await POST(req({ email: "a@b.com", code: "123456" }, "rpc_post_auth=%2F%2Fevil.example"))
    expect((await c.json()).redirect).toBe("/dashboard")
  })

  it("spends the return-path cookie on success", async () => {
    const res = await POST(req({ email: "a@b.com", code: "123456" }, "rpc_post_auth=%2Fshare%2F0xabc"))
    expect(res.headers.get("set-cookie") ?? "").toMatch(/rpc_post_auth=;/)
  })
})
