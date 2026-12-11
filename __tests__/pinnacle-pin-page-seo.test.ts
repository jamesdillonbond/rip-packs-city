import { describe, it, expect, vi } from "vitest"

// 2026-10-14 live SEO audit: Pinnacle pin pages (2,812 sitemap URLs) had a
// title naming no collection ("Remember Me · Golden | Rip Packs City").
vi.mock("@/lib/pinnacle/moment-detail", () => ({
  decodeId: (s: string) => s,
  load: async () => ({
    ok: true,
    data: {
      kind: "pin",
      ed: { render_id: "OEV1-PPTB-REME-S4", character_name: "Remember Me ", set_name: "Pixar • Coco", variant: "Golden", total_minted: 50 },
    },
  }),
}))

import { generateMetadata } from "@/app/pinnacle/moment/[id]/page"

describe("Pinnacle pin page metadata", () => {
  it("the title names the collection, and keeps the pin and variant first", async () => {
    const m = await generateMetadata({ params: Promise.resolve({ id: "OEV1-PPTB-REME-S4" }) })
    expect(String(m.title)).toMatch(/^Remember Me · Golden/)
    expect(String(m.title)).toMatch(/Disney Pinnacle/)
  })

  // 2026-12-11: the card was the pin's raw art — 2880×2880, about 1.9 MB,
  // declared as 512×512 — which every wide link preview crops top and bottom.
  // It is now the drawn 1200×630 edition card, keyed by the same render id.
  it("the link preview is the drawn 1200x630 card, never the raw square art", async () => {
    const m = await generateMetadata({ params: Promise.resolve({ id: "OEV1-PPTB-REME-S4" }) })
    const og = (m.openGraph?.images as { url: string; width: number; height: number }[])[0]
    const expected = "https://www.rippackscity.com/api/og/edition?collection=disney-pinnacle&slug=OEV1-PPTB-REME-S4"
    expect(og.url).toBe(expected)
    expect([og.width, og.height]).toEqual([1200, 630])
    expect((m.twitter?.images as string[])[0]).toBe(expected)
    // the absence of the old claim, in both blocks
    expect(JSON.stringify([m.openGraph, m.twitter])).not.toContain("pinnacle-image")
  })
})
