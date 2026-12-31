// An item-grain page renders 200 for any well-formed id. An id RPC holds no record of must be
// noindex (else every number is an indexable self-canonical duplicate), while a FAILED read
// must keep the default — a database blip must not de-index a real item. 2026-11-28.
import { describe, it, expect, vi, beforeEach } from "vitest"

// 2026-12-31: no item kind is listed today (lib/seo-index-policy.ts), so every page here is noindex.
// These tests hold the rules for a kind that IS listed; the policy itself is tested below and in
// seo-index-policy.test.ts.
const policy = vi.hoisted(() => ({ listed: true }))
vi.mock("@/lib/seo-index-policy", async (orig) => {
  const actual = await orig<typeof import("@/lib/seo-index-policy")>()
  return { ...actual, isItemKindSearchable: (k: never) => policy.listed || actual.isItemKindSearchable(k) }
})

const readItem = vi.fn()
const readBallerTemplateForNft = vi.fn()
const readBallerProfile = vi.fn()
const readBallerz = vi.fn()
vi.mock("@/lib/flow-items/read", () => ({
  readItem: (...a: unknown[]) => readItem(...a),
  readBallerTemplateForNft: (...a: unknown[]) => readBallerTemplateForNft(...a),
  readBallerProfile: (...a: unknown[]) => readBallerProfile(...a),
  readBallerz: (...a: unknown[]) => readBallerz(...a),
}))
const readSneakerProfile = vi.fn()
vi.mock("@/lib/flow-items/sneakerz-read", async (orig) => {
  const actual = await orig<typeof import("@/lib/flow-items/sneakerz-read")>()
  return { ...actual, readSneakerProfile: (...a: unknown[]) => readSneakerProfile(...a), readSneakerTemplateForNft: vi.fn() }
})
vi.mock("@/components/item-collection/SneakerViews", () => ({ SneakerDetail: () => null }))
vi.mock("@/components/item-collection/ItemViews", () => ({ ItemDetail: () => null }))
vi.mock("@/components/item-collection/BallerViews", () => ({ BallerDetail: () => null, ballerTitle: (b: { baller_number: number }) => `Baller #${b.baller_number}` }))

const params = (collection: string, kind: string, id: string) => ({ params: Promise.resolve({ collection, kind, id }) })

describe("item page metadata", () => {
  beforeEach(() => {
    policy.listed = true
    readItem.mockReset()
    readBallerTemplateForNft.mockReset()
    readBallerProfile.mockReset()
    readBallerz.mockReset()
    readBallerz.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
  })

  it("noindexes an id with no record, keeping links followable", async () => {
    readItem.mockResolvedValue({ ok: true, value: null })
    const { generateMetadata } = await import("@/app/(collections)/[collection]/item/[kind]/[id]/page")
    const m = await generateMetadata(params("mfl", "player", "999999999999"))
    expect(m.robots).toEqual({ index: false, follow: true })
  })

  it("leaves a known item indexable", async () => {
    readItem.mockResolvedValue({ ok: true, value: { kind: "player", nft_id: 288284 } })
    const { generateMetadata } = await import("@/app/(collections)/[collection]/item/[kind]/[id]/page")
    const m = await generateMetadata(params("mfl", "player", "288284"))
    expect(m.robots).toBeUndefined()
    expect(m.alternates?.canonical).toBe("/mfl/item/player/288284")
  })

  it("names the item and carries its own card image in openGraph and twitter (shallow merge; MFL item card since 2026-12-11)", async () => {
    readItem.mockResolvedValue({ ok: true, value: { kind: "player", nft_id: 288284, name: "Rudi Böhme" } })
    const { generateMetadata } = await import("@/app/(collections)/[collection]/item/[kind]/[id]/page")
    const m = await generateMetadata(params("mfl", "player", "288284"))
    expect(m.title).toBe("Rudi Böhme — MFL Player #288284")
    expect(m.openGraph).toMatchObject({ title: "Rudi Böhme — MFL Player #288284", url: "/mfl/item/player/288284", images: ["/api/og/item?collection=mfl&kind=player&id=288284"] })
    expect(m.twitter).toMatchObject({ images: ["/api/og/item?collection=mfl&kind=player&id=288284"] })
  })

  it("does NOT noindex when the read failed", async () => {
    readItem.mockResolvedValue({ ok: false, error: "timeout" })
    const { generateMetadata } = await import("@/app/(collections)/[collection]/item/[kind]/[id]/page")
    const m = await generateMetadata(params("mfl", "player", "5402"))
    expect(m.robots).toBeUndefined()
    readBallerTemplateForNft.mockResolvedValue({ ok: false, error: "timeout" })
    const b = await generateMetadata(params("ballerz", "baller", "5402"))
    expect(b.robots).toBeUndefined()
    readBallerProfile.mockResolvedValue({ ok: false, error: "timeout" })
    const t = await generateMetadata(params("ballerz", "baller", "t1741"))
    expect(t.robots).toBeUndefined()
  })

  // 2026-12-06: a Baller's page is keyed by Gaia template ("t<id>"); the NFT-id URL resolves to it.
  const profile = { baller: { template_id: 1741, set_id: 2, baller_number: 1769, team: "Seattle Scream", overall: 84.8, shooting: 84, playmaking: 85, defense: 82, dunks: 88 }, total: 9902, ranks: { overall: 1047 } }

  it("a Baller page is canonical on its template URL, from either URL form", async () => {
    readBallerProfile.mockResolvedValue({ ok: true, value: profile })
    const { generateMetadata } = await import("@/app/(collections)/[collection]/item/[kind]/[id]/page")
    const t = await generateMetadata(params("ballerz", "baller", "t1741"))
    expect(t.alternates?.canonical).toBe("/ballerz/item/baller/t1741")
    expect(t.title).toBe("Baller #1769 · Seattle Scream — BALLERZ")
    expect(t.robots).toBeUndefined()
    // 2026-12-11: a known Baller shares its own card (art, team, overall), not the generic collection card.
    expect(t.openGraph).toMatchObject({ url: "/ballerz/item/baller/t1741", images: ["/api/og/baller?t=1741"] })
    // Gaia sets 1 and 3 re-use main-set numbers: their titles name the set, so no two pages share one.
    readBallerProfile.mockResolvedValue({ ok: true, value: { ...profile, baller: { ...profile.baller, template_id: 1, set_id: 1 } } })
    expect((await generateMetadata(params("ballerz", "baller", "t1"))).title).toBe("Baller #1769 · Seattle Scream (Gaia set 1) — BALLERZ")
    readBallerProfile.mockResolvedValue({ ok: true, value: profile })
    // A number minted twice in one set with one team: the template id tells the two titles apart.
    readBallerz.mockResolvedValue({ ok: true, value: { rows: [profile.baller, { ...profile.baller, template_id: 1791 }], total: 2 } })
    expect((await generateMetadata(params("ballerz", "baller", "t1741"))).title).toBe("Baller #1769 · Seattle Scream (Gaia template 1741) — BALLERZ")
    readBallerz.mockResolvedValue({ ok: false, error: "timeout" })
    expect((await generateMetadata(params("ballerz", "baller", "t1741"))).title).toBe("Baller #1769 · Seattle Scream — BALLERZ")
    readBallerTemplateForNft.mockResolvedValue({ ok: true, value: 1741 })
    const n = await generateMetadata(params("ballerz", "baller", "5402"))
    expect(n.alternates?.canonical).toBe("/ballerz/item/baller/t1741")
  })

  it("noindexes a template no Baller was minted from, and an NFT id RPC has never read", async () => {
    readBallerProfile.mockResolvedValue({ ok: true, value: null })
    const { generateMetadata } = await import("@/app/(collections)/[collection]/item/[kind]/[id]/page")
    expect((await generateMetadata(params("ballerz", "baller", "t999999"))).robots).toEqual({ index: false, follow: true })
    readBallerTemplateForNft.mockResolvedValue({ ok: true, value: null })
    expect((await generateMetadata(params("ballerz", "baller", "999999"))).robots).toEqual({ index: false, follow: true })
  })

  it("under the real policy every single-NFT page is noindex, read or not, and keeps its card and canonical", async () => {
    policy.listed = false
    const { generateMetadata } = await import("@/app/(collections)/[collection]/item/[kind]/[id]/page")
    readItem.mockResolvedValue({ ok: true, value: { kind: "player", nft_id: 7, name: "Rudi Böhme" } })
    for (const kind of ["player", "club", "pack"]) {
      const m = await generateMetadata(params("mfl", kind, "7"))
      expect(m.robots, kind).toEqual({ index: false, follow: true })
      expect(m.alternates?.canonical).toBe(`/mfl/item/${kind}/7`)
      expect(m.openGraph).toBeTruthy()
    }
    readItem.mockResolvedValue({ ok: false, error: "timeout" })
    expect((await generateMetadata(params("mfl", "player", "7"))).robots).toEqual({ index: false, follow: true })
    readBallerProfile.mockResolvedValue({ ok: true, value: profile })
    expect((await generateMetadata(params("ballerz", "baller", "t1741"))).robots).toEqual({ index: false, follow: true })
    readSneakerProfile.mockResolvedValue({ ok: false, error: "timeout" })
    expect((await generateMetadata(params("ballerz", "sneaker", "t30709"))).robots).toEqual({ index: false, follow: true })
  })

  it("the template form exists only for Ballerz", async () => {
    const { generateMetadata } = await import("@/app/(collections)/[collection]/item/[kind]/[id]/page")
    expect((await generateMetadata(params("mfl", "player", "t5"))).robots).toEqual({ index: false, follow: false })
  })

  it("noindexes a malformed route without reading", async () => {
    const { generateMetadata } = await import("@/app/(collections)/[collection]/item/[kind]/[id]/page")
    const m = await generateMetadata(params("mfl", "baller", "1"))
    expect(m.robots).toEqual({ index: false, follow: false })
    expect(readItem).not.toHaveBeenCalled()
  })

  // 2026-12-11: a Sneaker shares its own card (art, rarity, design, jump), not the generic collection card.
  it("a Sneaker page carries the per-Sneaker card", async () => {
    readSneakerProfile.mockResolvedValue({ ok: true, value: { sneaker: { template_id: 30709, sneaker_number: 20678, title: "Sneakerz #20678", rarity: "Custom", design: "Lowtop", team: null, jump: 73, dripfactor: 4, enhancement: "None" }, total: 20735, jump_rank: 15831, counts: {}, nft: null } })
    const { generateMetadata } = await import("@/app/(collections)/[collection]/item/[kind]/[id]/page")
    const m = await generateMetadata(params("ballerz", "sneaker", "t30709"))
    expect(m.openGraph).toMatchObject({ url: "/ballerz/item/sneaker/t30709", images: ["/api/og/sneaker?t=30709"] })
    expect(m.twitter).toMatchObject({ images: ["/api/og/sneaker?t=30709"] })
  })
})
