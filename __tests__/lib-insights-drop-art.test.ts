// 2026-12-08 — /insights/drops card art through our optimizer (lib/insights/drop-art.ts).
import { describe, it, expect } from "vitest"
import { dropArtSources, pinArtPath, DROP_ART_WIDTHS } from "@/lib/insights/drop-art"
import { OG_OPTIMIZER_HOSTS } from "@/lib/og/img-data"

describe("dropArtSources", () => {
  it("routes an allowed host through the optimizer at card widths", () => {
    const raw = "https://assets.nbatopshot.com/misc/NBATS_2627_Origins_Case_front.png"
    const r = dropArtSources(raw)!
    expect(r.src).toBe(`/_next/image?url=${encodeURIComponent(raw)}&w=640&q=75`)
    expect(r.srcSet?.split(", ").map((s) => s.split(" ")[1])).toEqual(DROP_ART_WIDTHS.map((w) => `${w}w`))
  })
  it("keeps the original url for a host the optimizer does not allow — never a broken card", () => {
    expect(OG_OPTIMIZER_HOSTS).not.toContain("example.com")
    expect(dropArtSources("https://example.com/a.png")).toEqual({ src: "https://example.com/a.png" })
    expect(dropArtSources("http://assets.nbatopshot.com/a.png")).toEqual({ src: "http://assets.nbatopshot.com/a.png" })
  })
  it("optimizes our own resolver only in the bare form (a local url with a query 400s)", () => {
    expect(dropArtSources(pinArtPath("OEV1-WPGB-BALL-S5"))?.srcSet).toBeTruthy()
    expect(dropArtSources("/api/public/pinnacle-image/OEV1-WPGB-BALL-S5?v=thumb")).toEqual({ src: "/api/public/pinnacle-image/OEV1-WPGB-BALL-S5?v=thumb" })
  })
  it("nothing for nothing; a protocol-relative url is not treated as ours", () => {
    expect(dropArtSources(null)).toBeNull()
    expect(dropArtSources("not a url")).toBeNull()
    expect(dropArtSources("//evil.example/a.png")).toBeNull()
  })
})

describe("Panini art is optimized (verified on prod 2026-12-08: octet-stream PNG → 200 image/webp, 29,388 B)", () => {
  it("routes Panini's pack art through the optimizer", () => {
    expect(dropArtSources("https://assets.paniniamerica.net/catalog/product/pack/bcpackrsprizm63946.png")?.srcSet).toBeTruthy()
  })
})
