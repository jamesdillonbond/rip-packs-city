import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { installOgCapture, resetOgCapture, ogImageSrcs, type OgCapture } from "./helpers/og-capture"

// 2026-12-07 — /api/og/insights/drops shows each drop's OWN art (Trevor 11-29: "can we include pack
// art on these graphics?"). Pinned: pack art, or for Pinnacle a pin from its own set; art is kept BY
// POSITION, so a failed fetch leaves that card bare and never shifts another drop's art onto it; a
// drop with no art source asks for nothing.

const slots = vi.hoisted(() => ({ asked: [] as Array<string | null>, fail: new Set<string>() }))
vi.mock("@/lib/og/img-data", () => ({
  ogImageDataUriSlots: async (urls: Array<string | null>) => {
    slots.asked = urls
    return urls.map((u) => (u && !slots.fail.has(u) ? `data:image/png;base64,${Buffer.from(u).toString("base64")}` : null))
  },
}))

const capture: { c: OgCapture | null } = { c: null }
const D = (title: string, retail: number, over: Record<string, unknown> = {}) => ({
  collection: "nba_top_shot", dist_id: title, title, kind: "sale", retail_usd: retail,
  start_time: "2026-12-05T20:00:00Z", end_time: null, status: "open", ...over,
})
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })

async function render(drops: unknown[]) {
  globalThis.fetch = vi.fn(async () => json({ meta: { complete: true }, drops })) as unknown as typeof globalThis.fetch
  const mod = await import("@/app/api/og/insights/drops/route")
  await mod.GET(new NextRequest("https://www.rippackscity.com/api/og/insights/drops"))
  return ogImageSrcs(capture.c!.element())
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function imgsByAlt(el: any, out: Record<string, string> = {}): Record<string, string> {
  if (!el || typeof el !== "object") return out
  if (Array.isArray(el)) {
    for (const c of el) imgsByAlt(c, out)
    return out
  }
  if (el.type === "img" && typeof el.props?.src === "string" && el.props.src.startsWith("data:")) {
    out[String(el.props.alt)] = Buffer.from(el.props.src.split(",")[1], "base64").toString()
  }
  imgsByAlt(el.props?.children, out)
  return out
}

beforeEach(() => {
  resetOgCapture()
  capture.c = installOgCapture()
  slots.asked = []
  slots.fail = new Set()
})
afterEach(() => {
  vi.resetModules()
  vi.restoreAllMocks()
  resetOgCapture()
})

describe("drops share card art", () => {
  it("asks for each drop's own art in card order — pack art, else a pin from its own set, else nothing", async () => {
    await render([
      D("Case", 2500, { image_url: "https://assets.nbatopshot.com/case.png" }),
      D("Gingerbread", 4.99, { collection: "disney_pinnacle", image_url: null, pin_art: [{ render_id: "OEV1-WPGB-BALL-S5", src: "/api/public/pinnacle-image/OEV1-WPGB-BALL-S5?v=thumb", chaser: true }] }),
      D("Golazos", 1, { collection: "laliga_golazos", image_url: null }),
    ])
    // The pin in the catalog's own form — no ?v=thumb, which the image optimizer rejects.
    expect(slots.asked).toEqual(["https://assets.nbatopshot.com/case.png", "/api/public/pinnacle-image/OEV1-WPGB-BALL-S5", null])
  })

  it("a failed fetch leaves THAT card bare — the next drop's art never shifts onto it", async () => {
    slots.fail.add("https://x/a.png")
    await render([D("A", 30, { image_url: "https://x/a.png" }), D("B", 20, { image_url: "https://x/b.png" }), D("C", 10, { image_url: "https://x/c.png" })])
    // Pair each image with the card it sits on (its alt names the drop), not just the set of images.
    expect(imgsByAlt(capture.c!.element())).toEqual({ "B art": "https://x/b.png", "C art": "https://x/c.png" })
  })
})
