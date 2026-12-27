import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import { createServerClient } from "@supabase/ssr"
import { NextResponse } from "next/server"
import { fetchProfileMe, namesSessionCookie, _resetProfileMeForTests } from "@/lib/auth/profile-me-client"

// 2026-12-27: a visitor whose cookie jar names no Supabase session cookie cannot be signed in, so
// lib/auth/profile-me-client.ts answers `{ user: null }` itself and makes no request (one function
// call saved on every signed-out page view: 613 in ten minutes on 12-26).
//
// The dangerous direction is the other one: a MEMBER shown as signed out. That happens only if the
// session cookie exists but page script cannot see it, so this file also runs the real cookie
// library and fails if the cookie it writes is ever HttpOnly.

vi.mock("@/lib/auth/supabase-server", () => ({ getCurrentUser: async () => null }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

function jsonRes(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
}
const signedIn = () => vi.fn(async () => jsonRes({ user: { id: "u1" } })) as unknown as typeof fetch
const calls = (f: typeof fetch) => (f as unknown as { mock: { calls: unknown[] } }).mock.calls.length

beforeEach(() => _resetProfileMeForTests())
afterEach(() => vi.unstubAllGlobals())

describe("namesSessionCookie reads cookie NAMES only", () => {
  it.each([
    ["", false],
    ["theme=dark; _ga=GA1.1.1; rpc_owner=abc", false],
    ["sb-bxcq-auth-token=base64-abc", true],
    ["theme=dark; sb-bxcq-auth-token.0=base64-abc; sb-bxcq-auth-token.1=def", true],
    ["  sb-127-auth-token=x", true],
    // conservative: the sign-in flow's own cookie also makes the request
    ["sb-bxcq-auth-token-code-verifier=x", true],
    // the name must START with sb-; a value that merely contains the text is not a name
    ["rpc_sb-bxcq-auth-token=x", false],
    ["note=sb-bxcq-auth-token", false],
    ["sb-=1; auth-token=2", false],
  ])("%j → %s", (jar, expected) => {
    expect(namesSessionCookie(jar)).toBe(expected)
  })
})

describe("fetchProfileMe makes no request when the jar names no session cookie", () => {
  it("empty jar: no request, and the route's own signed-out answer", async () => {
    vi.stubGlobal("document", { cookie: "theme=dark" })
    const f = signedIn()
    const a = await fetchProfileMe(f)
    const b = await fetchProfileMe(f)
    expect(calls(f)).toBe(0)
    expect(a.status).toBe(200)
    expect(a.ok).toBe(true)
    // each caller reads its own body
    expect(await a.json()).toEqual({ user: null })
    expect(await b.json()).toEqual({ user: null })
  })

  it("the answer made here is the answer the route gives a visitor with no session", async () => {
    const { GET } = await import("@/app/api/profile/me/route")
    const fromRoute = await GET()
    vi.stubGlobal("document", { cookie: "" })
    const made = await fetchProfileMe(signedIn())
    expect(await made.json()).toEqual(await fromRoute.json())
    expect(made.status).toBe(fromRoute.status)
  })

  it("a session cookie name in the jar: the server is asked, and its answer is the answer", async () => {
    vi.stubGlobal("document", { cookie: "theme=dark; sb-bxcq-auth-token.0=base64-abc" })
    const f = signedIn()
    expect(await (await fetchProfileMe(f)).json()).toEqual({ user: { id: "u1" } })
    expect(calls(f)).toBe(1)
  })

  it("nothing is remembered: signed out, then the cookie appears, and the very next call asks", async () => {
    const jar = { cookie: "" }
    vi.stubGlobal("document", jar)
    const f = signedIn()
    expect(await (await fetchProfileMe(f)).json()).toEqual({ user: null })
    jar.cookie = "sb-bxcq-auth-token=base64-abc"
    expect(await (await fetchProfileMe(f)).json()).toEqual({ user: { id: "u1" } })
    jar.cookie = ""
    expect(await (await fetchProfileMe(f)).json()).toEqual({ user: null })
    expect(calls(f)).toBe(1)
  })

  it("where the jar cannot be read, the server is asked: no document, a refused read, a jar that is not text", async () => {
    const f = signedIn()
    vi.stubGlobal("document", undefined)
    expect(await (await fetchProfileMe(f)).json()).toEqual({ user: { id: "u1" } })
    vi.stubGlobal("document", { get cookie(): string { throw new Error("SecurityError") } })
    expect(await (await fetchProfileMe(f)).json()).toEqual({ user: { id: "u1" } })
    vi.stubGlobal("document", { cookie: undefined })
    expect(await (await fetchProfileMe(f)).json()).toEqual({ user: { id: "u1" } })
    expect(calls(f)).toBe(3)
  })
})

describe("the premise: page script can see the session cookie", () => {
  it("the cookie library writes the session cookie WITHOUT HttpOnly, at path /", async () => {
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url")
    const now = Math.floor(Date.now() / 1000)
    const user = { id: "00000000-0000-4000-8000-000000000001", aud: "authenticated", role: "authenticated", email: "probe@example.invalid", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }
    const session = {
      access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: user.id, exp: now + 3600, iat: now, aud: "authenticated", role: "authenticated" })}.sig`,
      token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "r".repeat(24), user,
    }
    const asked: Array<{ name: string; value: string; options?: Record<string, unknown> }> = []
    const supabase = createServerClient("https://abcdefghijklmnopqrst.supabase.co", "anon-key-not-real", {
      cookies: { getAll: () => [], setAll: (list) => { for (const c of list) asked.push(c) } },
      global: { fetch: (async () => jsonRes(session)) as unknown as typeof fetch },
    })
    const r = await supabase.auth.verifyOtp({ email: user.email, token: "123456", type: "email" })
    expect(r.error).toBeNull()
    const sessionCookies = asked.filter((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token") && c.value)
    expect(sessionCookies.length).toBeGreaterThan(0)
    // what /api/auth/verify-code does with the list
    const res = NextResponse.json({ ok: true })
    for (const c of asked) res.cookies.set({ name: c.name, value: c.value, ...(c.options ?? {}) })
    const headers = res.headers.getSetCookie().filter((h) => /^sb-[^=]*-auth-token/.test(h))
    expect(headers.length).toBe(sessionCookies.length)
    for (const h of headers) {
      expect(h, "the session cookie became HttpOnly: page script cannot see it, and the skip in lib/auth/profile-me-client.ts would show every member as signed out. Remove the skip before shipping this.").not.toMatch(/;\s*HttpOnly/i)
      expect(h).toMatch(/;\s*Path=\/(;|$)/i)
    }
    // and the name it writes is one the skip recognises
    for (const c of sessionCookies) expect(namesSessionCookie(`${c.name}=x`)).toBe(true)
  })

  it("every writer of the session cookie passes the library's options through unchanged", () => {
    const WRITERS: Array<[string, string]> = [
      ["proxy.ts", "res.cookies.set({ name, value, ...options })"],
      ["lib/auth/supabase-server.ts", "cookieStore.set({ name, value, ...options })"],
      ["app/api/auth/callback/route.ts", "response.cookies.set({ name, value, ...options })"],
      ["app/api/auth/verify-code/route.ts", "res.cookies.set({ name: c.name, value: c.value, ...(c.options ?? {}) })"],
    ]
    for (const [file, write] of WRITERS) {
      const src = readFileSync(file, "utf8")
      expect(src.includes(write), `${file} no longer writes the session cookie with the library's own options: check it does not add httpOnly, then update this list`).toBe(true)
      expect(src, `${file} passes cookieOptions to the Supabase client: check httpOnly stays false`).not.toMatch(/cookieOptions\s*:/)
    }
    // the browser client is created with no options either (it reads the same cookie from document.cookie)
    expect(readFileSync("lib/auth/supabase-client.ts", "utf8")).not.toMatch(/cookieOptions\s*:/)
  })
})
