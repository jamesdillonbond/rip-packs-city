import { describe, expect, it, vi } from "vitest"

// 2026-12-30: an MFL club name with a star sent /api/og/item to Google Fonts mid-render, and it failed. The shared
// entity card drops decorative symbols from the title and subtitle; letters of any script are kept.

const seen = vi.hoisted(() => ({ element: null as unknown }))
vi.mock("next/og", () => ({
  ImageResponse: class {
    constructor(el: unknown) {
      seen.element = el
    }
  },
}))
vi.mock("@/lib/og/img-data", () => ({ ogImageDataUris: async () => [] }))
vi.mock("@/lib/og/brand-fonts", () => ({ brandFonts: async () => null, brandFamilies: () => ({ display: "a", mono: "b" }), ogCacheHeaders: () => ({}) }))

import { ogDrawableText, renderEntityOg } from "@/lib/og/entity-card"

function text(node: unknown): string {
  if (typeof node === "string") return `${node}\n`
  if (Array.isArray(node)) return node.map(text).join("")
  const children = (node as { props?: { children?: unknown } } | null)?.props?.children
  return children === undefined ? "" : text(children)
}

describe("the entity card's text", () => {
  it("drops stars and emoji, and tidies the space they leave", () => {
    expect(ogDrawableText("☆ Star FC ☆")).toBe("Star FC")
    expect(ogDrawableText("Rip 🏆🏽 City ⚡️")).toBe("Rip City")
  })
  it("keeps accents, other scripts, marks and digits", () => {
    for (const s of ["Nikola Jokić", "Alicia Flórez", "大谷 翔平", "NBA Top Shot™", "CB / RB", "#11", "2 × 3 − 1 · 90°"]) expect(ogDrawableText(s)).toBe(s)
  })
  it("keeps a name that is only symbols, so the card is never untitled", () => {
    expect(ogDrawableText("☆☆")).toBe("☆☆")
  })
  it("the drawn title and subtitle carry no star", async () => {
    await renderEntityOg({ eyebrow: "MFL · CLUB", title: "☆ Star FC", subtitle: "★ #11", images: [] })
    const drawn = text(seen.element)
    expect(drawn).toContain("Star FC\n")
    expect(drawn).toContain("#11\n")
    expect(drawn).not.toMatch(/[☆★]/)
  })
})
