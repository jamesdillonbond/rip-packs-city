import { describe, it, expect, vi, beforeEach } from "vitest"
import { fetchProfileMe, _resetProfileMeForTests } from "@/lib/auth/profile-me-client"

// 2026-12-05: one page view fired /api/profile/me three times at mount
// (useSessionOwner, SupportChatConnected, SignOutButton). Callers that ask
// while a request is open now share it — and ONLY while it is open: a settled
// answer is never reused, so a pre-sign-in `{ user: null }` cannot outlive the
// sign-in. See lib/auth/profile-me-client.ts.

function jsonRes(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
}

function deferred() {
  let resolve!: (r: Response) => void
  const p = new Promise<Response>((r) => { resolve = r })
  return { p, resolve }
}

beforeEach(() => _resetProfileMeForTests())

describe("fetchProfileMe", () => {
  it("callers that ask while a request is open share ONE request, and each reads its own body", async () => {
    const d = deferred()
    const f = vi.fn(() => d.p) as unknown as typeof fetch
    const a = fetchProfileMe(f)
    const b = fetchProfileMe(f)
    const c = fetchProfileMe(f)
    d.resolve(jsonRes({ user: { id: "u1" } }))
    const bodies = await Promise.all([a, b, c].map(async (p) => (await p).json()))
    expect((f as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(1)
    expect(bodies).toEqual([{ user: { id: "u1" } }, { user: { id: "u1" } }, { user: { id: "u1" } }])
  })

  it("a SETTLED answer is never reused: the next caller gets a fresh read (signed out, then signed in)", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(jsonRes({ user: null }))
      .mockResolvedValueOnce(jsonRes({ user: { id: "u1" } })) as unknown as typeof fetch
    expect(await (await fetchProfileMe(f)).json()).toEqual({ user: null })
    expect(await (await fetchProfileMe(f)).json()).toEqual({ user: { id: "u1" } })
    expect((f as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(2)
  })

  it("a failed request clears the slot too, so the next caller retries", async () => {
    const f = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(jsonRes({ user: null })) as unknown as typeof fetch
    await expect(fetchProfileMe(f)).rejects.toThrow("offline")
    expect(await (await fetchProfileMe(f)).json()).toEqual({ user: null })
  })

  it("a caller with a different fetch function never shares another caller's request", async () => {
    const d = deferred()
    const f1 = vi.fn(() => d.p) as unknown as typeof fetch
    const f2 = vi.fn(async () => jsonRes({ user: null })) as unknown as typeof fetch
    const a = fetchProfileMe(f1)
    expect(await (await fetchProfileMe(f2)).json()).toEqual({ user: null })
    d.resolve(jsonRes({ user: { id: "u1" } }))
    expect(await (await a).json()).toEqual({ user: { id: "u1" } })
  })

  it("asks with the cookie session and no cache", async () => {
    const f = vi.fn(async () => jsonRes({ user: null })) as unknown as typeof fetch
    await fetchProfileMe(f)
    expect(f).toHaveBeenCalledWith("/api/profile/me", { cache: "no-store", credentials: "include" })
  })
})
