import { describe, expect, it } from "vitest"
import { flowItemImageUrl } from "@/lib/flow-items/media"

describe("flowItemImageUrl", () => {
  it("rewrites a Gaia ipfs:// thumbnail to a URL a browser can load", () => {
    expect(flowItemImageUrl("ipfs://QmaUh/5460.png")).toBe("https://ipfs.io/ipfs/QmaUh/5460.png")
  })
  it("never hands back an ipfs:// URI", () => {
    expect(flowItemImageUrl("ipfs://Qm1")?.startsWith("ipfs://")).toBe(false)
  })
  it("passes an https URL through and maps absence to null", () => {
    expect(flowItemImageUrl("https://x/p.png")).toBe("https://x/p.png")
    expect(flowItemImageUrl(null)).toBeNull()
    expect(flowItemImageUrl(undefined)).toBeNull()
    expect(flowItemImageUrl("")).toBeNull()
  })
})
