import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"

// 2026-12-04: four Candy MLB editions (2022 Vaulted Leadoff Icons — Josh Hader and Juan Soto,
// Rare + Epic; 271 holdings) keep their card art on assets.candy.io rather than Arweave. The host
// was not in img-src, so the browser blocked the image on /players/josh-hader and every other page
// that showed one (console: "Loading the image … violates the following Content Security Policy
// directive"). All four URLs answer 200 image/png.
describe("CSP img-src carries Candy's own CDN", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "proxy.ts"), "utf8")
  const directives = (name: string) => [...src.matchAll(new RegExp(`"${name} ([^"]+)"`, "g"))].map((m) => m[1])
  const pageImgSrc = directives("img-src").find((d) => d.includes("assets.nbatopshot.com"))

  it("names assets.candy.io in the page policy's img-src", () => {
    expect(pageImgSrc).toBeTruthy()
    expect(pageImgSrc!.split(/\s+/)).toContain("https://assets.candy.io")
  })

  // 2026-12-24: the 2026 MLB Postseason ICONs art and clips answer 404 on arweave.net and 200 on Candy's own gateway,
  // which redirects each file to its own subdomain, so the wildcard is needed. Images and clips only.
  it("names Candy's Arweave gateway for images and clips, and for nothing that can run code or call out", () => {
    const pageMediaSrc = directives("media-src").find((d) => d.includes("assets.nbatopshot.com"))
    for (const d of [pageImgSrc, pageMediaSrc]) {
      expect(d!.split(/\s+/)).toContain("https://candy.permaweb.services")
      expect(d!.split(/\s+/)).toContain("https://*.candy.permaweb.services")
    }
    for (const name of ["connect-src", "script-src", "frame-src"]) for (const d of directives(name)) expect(d).not.toContain("permaweb")
  })

  it("adds the exact host only — no wildcard over candy.io, and nothing beyond images", () => {
    expect(pageImgSrc).not.toMatch(/\*\.candy\.io/)
    for (const name of ["media-src", "connect-src", "script-src", "frame-src"]) {
      for (const d of directives(name)) expect(d).not.toContain("candy.io")
    }
  })
})
