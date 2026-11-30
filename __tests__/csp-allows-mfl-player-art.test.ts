import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"

// 2026-11-29: MFL Player card art (read from the MFLPlayer contract) is served from this
// CloudFront host. Without it in img-src every Player card in the MFL binder rendered blank.
describe("CSP img-src carries MFL Player art", () => {
  it("names d13e14gtps4iwl.cloudfront.net in the page policy's img-src", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "proxy.ts"), "utf8")
    const pageImgSrc = [...src.matchAll(/"img-src ([^"]+)"/g)].map((m) => m[1]).find((d) => d.includes("assets.nbatopshot.com"))
    expect(pageImgSrc).toBeTruthy()
    expect(pageImgSrc).toContain("https://d13e14gtps4iwl.cloudfront.net")
  })
})
