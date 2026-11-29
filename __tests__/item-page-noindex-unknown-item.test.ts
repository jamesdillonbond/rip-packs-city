// An item-grain page renders 200 for any well-formed id. An id RPC holds no record of must be
// noindex (else every number is an indexable self-canonical duplicate), while a FAILED read
// must keep the default — a database blip must not de-index a real item. 2026-11-28.
import { describe, it, expect, vi, beforeEach } from "vitest"

const readItem = vi.fn()
vi.mock("@/lib/flow-items/read", () => ({ readItem: (...a: unknown[]) => readItem(...a) }))
vi.mock("@/components/item-collection/ItemViews", () => ({ ItemDetail: () => null }))

const params = (collection: string, kind: string, id: string) => ({ params: Promise.resolve({ collection, kind, id }) })

describe("item page metadata", () => {
  beforeEach(() => {
    readItem.mockReset()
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

  it("names the item and carries the collection card image in openGraph and twitter (shallow merge)", async () => {
    readItem.mockResolvedValue({ ok: true, value: { kind: "player", nft_id: 288284, name: "Rudi Böhme" } })
    const { generateMetadata } = await import("@/app/(collections)/[collection]/item/[kind]/[id]/page")
    const m = await generateMetadata(params("mfl", "player", "288284"))
    expect(m.title).toBe("Rudi Böhme — MFL Player #288284")
    expect(m.openGraph).toMatchObject({ title: "Rudi Böhme — MFL Player #288284", url: "/mfl/item/player/288284", images: ["/api/og/collection?id=mfl"] })
    expect(m.twitter).toMatchObject({ images: ["/api/og/collection?id=mfl"] })
  })

  it("does NOT noindex when the read failed", async () => {
    readItem.mockResolvedValue({ ok: false, error: "timeout" })
    const { generateMetadata } = await import("@/app/(collections)/[collection]/item/[kind]/[id]/page")
    const m = await generateMetadata(params("ballerz", "baller", "5402"))
    expect(m.robots).toBeUndefined()
  })

  it("noindexes a malformed route without reading", async () => {
    const { generateMetadata } = await import("@/app/(collections)/[collection]/item/[kind]/[id]/page")
    const m = await generateMetadata(params("mfl", "baller", "1"))
    expect(m.robots).toEqual({ index: false, follow: false })
    expect(readItem).not.toHaveBeenCalled()
  })
})
