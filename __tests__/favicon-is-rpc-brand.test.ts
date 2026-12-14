import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import path from "node:path"

// ─────────────────────────────────────────────────────────────────────────────
// app/favicon.ico — the icon Google, Safari and every browser tab show for RPC.
//
// Until 2026-12-14 this was the create-next-app starter file (25,931 bytes, the
// black circle + white triangle), so Google search and Safari's top hit showed
// Vercel's mark next to rippackscity.com. Next.js emits a `<link rel="icon"
// href="/favicon.ico" sizes="256x256">` for this file ahead of the layout's own
// `<link rel="icon" href="/rip-packs-city-logo.png">`, and crawlers also fetch
// `/favicon.ico` directly, so this file decides what the site looks like in
// search results.
//
// Google wants a square icon of at least 48×48 (a multiple of 48 is best).
// ─────────────────────────────────────────────────────────────────────────────

const ICO = readFileSync(path.join(process.cwd(), "app", "favicon.ico"))

// The create-next-app default favicon.ico (Vercel triangle).
const NEXT_STARTER_SHA256 = "2b8ad2d33455a8f736fc3a8ebf8f0bdea8848ad4c0db48a2833bd0f9cd775932"

function icoSizes(buf: Buffer): Array<[number, number]> {
  // ICONDIR: reserved u16 = 0, type u16 = 1 (icon), count u16
  expect(buf.readUInt16LE(0)).toBe(0)
  expect(buf.readUInt16LE(2)).toBe(1)
  const count = buf.readUInt16LE(4)
  const sizes: Array<[number, number]> = []
  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16
    // width/height bytes: 0 means 256
    const w = buf[off] === 0 ? 256 : buf[off]
    const h = buf[off + 1] === 0 ? 256 : buf[off + 1]
    sizes.push([w, h])
  }
  return sizes
}

describe("app/favicon.ico is the RPC logo, not the Next.js starter", () => {
  it("is not the create-next-app default file", () => {
    const sha = createHash("sha256").update(ICO).digest("hex")
    expect(sha).not.toBe(NEXT_STARTER_SHA256)
  })

  it("is a valid ICO with square 16, 32 and 48 px images (Google's minimum is 48)", () => {
    const sizes = icoSizes(ICO)
    expect(sizes.length).toBeGreaterThan(0)
    for (const [w, h] of sizes) expect(w).toBe(h)
    const widths = sizes.map(([w]) => w)
    for (const need of [16, 32, 48]) expect(widths).toContain(need)
  })
})
