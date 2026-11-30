import { describe, expect, it } from "vitest"
import { flowItemImageUrl } from "@/lib/flow-items/media"
import { ipfsToHttp } from "@/lib/flow-items/catalog"

// Baller art must never reach a browser as ipfs:// (unloadable) or on ipfs.io, which
// answers a hotlinked image with a Cloudflare bot challenge (measured 2026-11-29).
describe("flowItemImageUrl", () => {
  it("rewrites a Gaia ipfs:// thumbnail onto the Filebase gateway", () => {
    expect(flowItemImageUrl("ipfs://QmaUh/5460.png")).toBe("https://ipfs.filebase.io/ipfs/QmaUh/5460.png")
  })
  it("moves an already-converted ipfs.io URL off ipfs.io, keeping the path", () => {
    expect(flowItemImageUrl("https://ipfs.io/ipfs/QmaUh/5460.png")).toBe("https://ipfs.filebase.io/ipfs/QmaUh/5460.png")
  })
  it("never hands back an ipfs:// or ipfs.io URL", () => {
    for (const u of ["ipfs://Qm1", "https://ipfs.io/ipfs/Qm1/2.png"]) {
      const out = flowItemImageUrl(u) ?? ""
      expect(out.startsWith("ipfs://")).toBe(false)
      expect(out.includes("//ipfs.io/")).toBe(false)
    }
  })
  it("passes another https URL through and maps absence to null", () => {
    expect(flowItemImageUrl("https://x/p.png")).toBe("https://x/p.png")
    expect(flowItemImageUrl(null)).toBeNull()
    expect(flowItemImageUrl(undefined)).toBeNull()
    expect(flowItemImageUrl("")).toBeNull()
  })
  it("the Ballerz catalog converter uses the same gateway", () => {
    expect(ipfsToHttp("ipfs://Qm1/3.png")).toBe("https://ipfs.filebase.io/ipfs/Qm1/3.png")
  })
})
