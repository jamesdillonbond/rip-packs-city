import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest } from "next/server"

// /api/og/share/top9 (2026-12-20). A FAILED read must render a degraded (short-cache) card, never
// an empty grid cached for an hour; a good read with art is cached normally.

const fetchTopNine = vi.fn()
vi.mock("@/lib/share/top-nine", async (orig) => {
  const real = await orig<typeof import("@/lib/share/top-nine")>()
  return { ...real, fetchTopNine: (...a: unknown[]) => fetchTopNine(...a) }
})
vi.mock("@/lib/flowty-username", () => ({ resolveUsernames: async () => new Map([["0xbd94cade097e50ac", "Rigged"]]), nameKey: (a: string) => a }))
vi.mock("@/lib/og/img-data", () => ({ ogImageDataUriSlots: async (urls: unknown[]) => urls.map(() => null) }))

const req = (q: string) => new NextRequest(`https://www.rippackscity.com/api/og/share/top9${q}`)

describe("Top 9 card", () => {
  beforeEach(() => { fetchTopNine.mockReset() })

  it("a failed read renders PNG bytes with the short degraded cache", async () => {
    fetchTopNine.mockResolvedValue({ ok: false })
    const { GET } = await import("@/app/api/og/share/top9/route")
    const res = await GET(req("?wallet=0xbd94cade097e50ac"))
    const buf = Buffer.from(await res.arrayBuffer())
    expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a")
    expect(res.headers.get("Cache-Control")).toMatch(/s-maxage=60\b/)
    expect(fetchTopNine).toHaveBeenCalledWith("0xbd94cade097e50ac")
  })

  it("an unsupported wallet is never read", async () => {
    const { GET } = await import("@/app/api/og/share/top9/route")
    const res = await GET(req("?wallet=not-a-wallet"))
    expect(res.status).toBe(200)
    expect(fetchTopNine).not.toHaveBeenCalled()
  })

  it("an empty wallet with no art to fetch is a full card", async () => {
    fetchTopNine.mockResolvedValue({ ok: true, items: [], unread: [] })
    const { GET } = await import("@/app/api/og/share/top9/route")
    const res = await GET(req("?wallet=0xbd94cade097e50ac"))
    expect(res.headers.get("Cache-Control")).toMatch(/s-maxage=3600/)
  })

  // 2027-01-01: nine Top Shot Moments were drawn as "most valuable" for a wallet whose $34,521 of Pins were never read.
  it("nine chosen before every collection was read are not cached as the answer", async () => {
    fetchTopNine.mockResolvedValue({ ok: true, items: [], unread: ["Disney Pinnacle"] })
    const { GET } = await import("@/app/api/og/share/top9/route")
    expect((await GET(req("?wallet=0xbd94cade097e50ac"))).headers.get("Cache-Control")).toMatch(/s-maxage=60\b/)
  })
})
