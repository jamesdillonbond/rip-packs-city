import { afterEach, describe, expect, it, vi } from "vitest"
import { proxyIpfsImageUrl, proxyIpfsUrl, proxyIpfsUrlAbsolute } from "@/lib/ipfs-media"
import { GET } from "@/app/api/public/ipfs-media/[cid]/route"

// BALLERZ art (2026-11-29) is a FILE INSIDE A FOLDER CID: `<gateway>/ipfs/<dir-cid>/<n>.png`.
// The proxy helpers used to keep only the CID, so the proxy fetched the FOLDER, not the picture.
const DIR = "QmaUhmEgy5Znagz2ayY2uyn5Xdbsvzm8PkBM1GghtsXihv"

describe("helpers keep the file inside a folder CID", () => {
  it("carries the file as ?f= for every gateway form, Filebase included", () => {
    for (const host of ["ipfs.io", "ipfs.filebase.io", "ipfs.dapperlabs.com"]) {
      expect(proxyIpfsUrl(`https://${host}/ipfs/${DIR}/8333.png`)).toBe(`/api/public/ipfs-media/${DIR}?f=8333.png`)
    }
    expect(proxyIpfsUrlAbsolute(`https://ipfs.filebase.io/ipfs/${DIR}/1.png`, "https://x.com")).toBe(
      `https://x.com/api/public/ipfs-media/${DIR}?f=1.png`,
    )
  })
  it("never sends a folder file to the CID-only resizer", () => {
    expect(proxyIpfsImageUrl(`https://ipfs.filebase.io/ipfs/${DIR}/1.png`, 320)).toBe(`/api/public/ipfs-media/${DIR}?f=1.png`)
  })
  it("a bare Filebase CID still proxies by CID; a non-IPFS URL passes through", () => {
    expect(proxyIpfsUrl(`https://ipfs.filebase.io/ipfs/${DIR}`)).toBe(`/api/public/ipfs-media/${DIR}`)
    expect(proxyIpfsUrl("https://cdn.example/a.png")).toBe("https://cdn.example/a.png")
  })
})

const ctx = (cid: string) => ({ params: Promise.resolve({ cid }) })
const reqWith = (f: string | null) =>
  ({ nextUrl: { searchParams: new URLSearchParams(f === null ? "" : `f=${encodeURIComponent(f)}`) } }) as any
function streamOf(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new TextEncoder().encode(text)); c.close() } })
}
afterEach(() => vi.unstubAllGlobals())

describe("route: ?f= is held to the SSRF standard of the CID", () => {
  it.each(["../x.png", "a/b.png", "x.png?y=1", "%2e%2e", "", "a".repeat(65) + ".png", "x.toolongext"])(
    "400s and never fetches for %j",
    async (bad) => {
      const spy = vi.fn()
      vi.stubGlobal("fetch", spy)
      const res = await GET(reqWith(bad), ctx(DIR))
      expect(res.status).toBe(400)
      expect(spy).not.toHaveBeenCalled()
    },
  )
  it("fetches <gateway>/<cid>/<file> on every gateway, Filebase included", async () => {
    const urls: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      urls.push(u)
      return { ok: true, status: 200, body: streamOf("png"), headers: { get: () => "image/png" } }
    }))
    const res = await GET(reqWith("8333.png"), ctx(DIR))
    expect(res.status).toBe(200)
    expect(urls.length).toBeGreaterThan(0)
    for (const u of urls) expect(u.endsWith(`/ipfs/${DIR}/8333.png`)).toBe(true)
    expect(urls.some((u) => u.startsWith("https://ipfs.filebase.io/"))).toBe(true)
  })
  it("with no ?f= fetches the bare CID, as before", async () => {
    const urls: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      urls.push(u)
      return { ok: true, status: 200, body: streamOf("png"), headers: { get: () => "image/png" } }
    }))
    await GET(reqWith(null), ctx(DIR))
    for (const u of urls) expect(u.endsWith(`/ipfs/${DIR}`)).toBe(true)
  })
})
