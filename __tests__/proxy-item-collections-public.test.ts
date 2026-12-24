import { describe, it, expect } from "vitest"
import { isPublicPath } from "@/proxy"

// 2026-11-28: MFL + BALLERZ (item grain) — exactly their real tabs, the per-item page and the
// binder's holdings read are anon-public; nothing else under their slugs opens.

describe("isPublicPath — MFL / BALLERZ", () => {
  it.each([
    "/mfl/overview",
    "/mfl/market",
    "/mfl/collection",
    "/ballerz/market",
    "/ballerz/collection",
    "/mfl/item/player/93952",
    "/mfl/item/club/3108",
    "/mfl/item/pack/254001",
    "/mfl/item/pack-type/51",
    "/ballerz/item/baller/12",
    // 2026-12-06: the template-keyed Baller page every catalog card links to.
    "/ballerz/item/baller/t1741",
    "/api/flow-items/holdings",
  ])("GET %s is public", (p) => {
    expect(isPublicPath(p, "GET")).toBe(true)
  })

  it.each([
    "/mfl/sniper",
    "/mfl/packs",
    "/ballerz/sets",
    "/mfl/item/baller/1",
    "/mfl/item/player/t5",
    "/ballerz/item/baller/t",
    "/ballerz/item/baller/t12abc",
    "/ballerz/item/baller/x12",
    "/ballerz/item/player/1",
    "/mfl/item/player/abc",
    "/mfl/item/player/1/extra",
    "/mfl/item/pack-type/t51",
    "/mfl/item/pack-type/51/extra",
    "/ballerz/item/pack-type/51",
  ])("GET %s stays gated", (p) => {
    expect(isPublicPath(p, "GET")).toBe(false)
  })

  it("a POST to the holdings read stays gated", () => {
    expect(isPublicPath("/api/flow-items/holdings", "POST")).toBe(false)
    expect(isPublicPath("/mfl/market", "POST")).toBe(false)
  })
})
