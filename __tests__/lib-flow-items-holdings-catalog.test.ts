import { beforeEach, describe, expect, it, vi } from "vitest"

// Holdings and catalog reads for MFL / BALLERZ (2026-11-28), with the chain mocked. The
// contracts under test are the ones the file headers state: a capped wallet says so with
// its full count; a batch that failed to read leaves its items `read: false` (kept, not
// dropped, not shown as empty); a failed ID read throws so the caller never answers
// "holds nothing"; BALLERZ lists only sets 1-3.

const chain = vi.hoisted(() => ({ runScript: vi.fn(), readFromHolders: vi.fn() }))
vi.mock("@/lib/flow-items/chain", async (orig) => ({
  ...(await orig<typeof import("@/lib/flow-items/chain")>()),
  runScript: chain.runScript,
  readFromHolders: chain.readFromHolders,
}))

import { MAX_ITEMS, readHoldings } from "@/lib/flow-items/holdings"
import { readBallerzTemplates, readPackTemplates } from "@/lib/flow-items/catalog"

type Req = { holder: string; kind: string; id: string }
const found = (extra: Record<string, number> = {}) => (items: Req[]) =>
  Promise.resolve(items.map((x) => ({ id: x.id, found: true, name: `#${x.id}`, img: `img${x.id}`, traits: { overall: "81", positions: "CB, LB", division: "3" }, extra })))

beforeEach(() => {
  chain.runScript.mockReset()
  chain.readFromHolders.mockReset()
})

describe("readHoldings", () => {
  it("reads every kind, newest first, with traits parsed (never a default 0)", async () => {
    chain.runScript.mockResolvedValueOnce({ player: ["5", "12"], club: ["3"], pack: [] })
    chain.readFromHolders.mockImplementation(found({ packTemplateID: 9 }))
    const h = await readHoldings("0xabc", "mfl")
    expect(h.counts).toEqual({ player: 2, club: 1, pack: 0 })
    expect(h.capped).toBe(false)
    expect(h.unread).toBe(0)
    expect(h.items.map((i) => `${i.kind}:${i.nft_id}`)).toEqual(["player:12", "player:5", "club:3"])
    expect(h.items[0]).toMatchObject({ read: true, overall: 81, positions: ["CB", "LB"], division: 3, pack_template_id: 9, name: "#12" })
  })

  it("a failed ID read THROWS — never an empty wallet", async () => {
    chain.runScript.mockRejectedValueOnce(new Error("script: HTTP 500"))
    await expect(readHoldings("0xabc", "mfl")).rejects.toThrow(/HTTP 500/)
  })

  it("a batch that failed to read keeps its items, flagged unread — not dropped, not empty", async () => {
    chain.runScript.mockResolvedValueOnce({ player: Array.from({ length: 160 }, (_, i) => String(i + 1)) })
    let call = 0
    chain.readFromHolders.mockImplementation((items: Req[]) => (call++ === 0 ? Promise.reject(new Error("429")) : found()(items)))
    const h = await readHoldings("0xabc", "mfl")
    expect(h.items).toHaveLength(160)
    expect(h.unread).toBe(150)
    const unread = h.items.filter((i) => !i.read)
    expect(unread).toHaveLength(150)
    expect(unread.every((i) => i.overall === null && i.name === null)).toBe(true)
  })

  it("an item the holder no longer has reads as unread, not as a zero-rated item", async () => {
    chain.runScript.mockResolvedValueOnce({ club: ["1"] })
    chain.readFromHolders.mockResolvedValueOnce([{ id: "1", found: false }])
    const h = await readHoldings("0xabc", "mfl")
    expect(h.items[0]).toMatchObject({ read: false, overall: null })
    expect(h.unread).toBe(1)
  })

  it("a wallet past MAX_ITEMS is reported capped with its FULL count", async () => {
    chain.runScript.mockResolvedValueOnce({ player: Array.from({ length: MAX_ITEMS + 5 }, (_, i) => String(i)) })
    chain.readFromHolders.mockImplementation(found())
    const h = await readHoldings("0xabc", "mfl")
    expect(h.capped).toBe(true)
    expect(h.counts.player).toBe(MAX_ITEMS + 5)
    expect(h.items).toHaveLength(MAX_ITEMS)
  })

  // Re-pinned 2026-12-11: set 7 (Sneakerz) is no longer dropped — it is kept as kind "sneaker"
  // with its own count. Another Gaia set (5, Shareef O'Neal) is still dropped.
  it("BALLERZ keeps sets 1-3 and unread items, keeps set 7 as Sneakerz, drops other Gaia sets, and recounts", async () => {
    chain.runScript.mockResolvedValueOnce({ baller: ["1", "2", "3", "4"] })
    chain.readFromHolders.mockResolvedValueOnce([
      { id: "4", found: true, traits: {}, extra: { setID: 5, templateID: 40 } },
      { id: "3", found: true, traits: {}, extra: { setID: 2, templateID: 30 } },
      { id: "2", found: true, traits: { rarity: "Custom" }, extra: { setID: 7, templateID: 20 } },
      { id: "1", found: false },
    ])
    const h = await readHoldings("0xabc", "ballerz")
    expect(h.items.map((i) => i.nft_id)).toEqual(["3", "2", "1"])
    expect(h.counts.baller).toBe(2)
    expect(h.counts.sneaker).toBe(1)
    expect(h.items[0]).toMatchObject({ kind: "baller", set_id: 2, template_id: 30 })
    expect(h.items[1]).toMatchObject({ kind: "sneaker", set_id: 7, template_id: 20 })
  })

  it("a BALLERZ wallet with no Sneakerz reports no sneaker count (never 0 as a claim)", async () => {
    chain.runScript.mockResolvedValueOnce({ baller: ["3"] })
    chain.readFromHolders.mockResolvedValueOnce([{ id: "3", found: true, traits: {}, extra: { setID: 2, templateID: 30 } }])
    const h = await readHoldings("0xabc", "ballerz")
    expect(h.counts.sneaker).toBeUndefined()
  })
})

describe("catalog reads", () => {
  it("readPackTemplates maps fields and keeps unknowns null", async () => {
    chain.runScript.mockResolvedValueOnce([
      { id: "4", name: "Base", maxSupply: "1000", currentSupply: "12", isOpenable: true, imageUrl: "https://x/p.png", type: "BASE", slots: [1] },
      { id: "5", name: null },
    ])
    const rows = await readPackTemplates("2026-11-28T00:00:00Z")
    expect(rows[0]).toMatchObject({ id: 4, name: "Base", max_supply: 1000, current_supply: 12, is_openable: true, image_url: "https://x/p.png", slots: [1] })
    expect(rows[1]).toMatchObject({ id: 5, name: "", max_supply: null, is_openable: null, image_url: null, slots: null })
  })

  it("readPackTemplates throws on a non-array result", async () => {
    chain.runScript.mockResolvedValueOnce({})
    await expect(readPackTemplates("t")).rejects.toThrow(/not an array/)
  })

  it("readBallerzTemplates reads each set's templates and skips templates with no metadata", async () => {
    chain.runScript
      .mockResolvedValueOnce({ "1": ["10", "11"], "2": ["20"] })
      .mockResolvedValueOnce({ "10": { id: "1", team: "Hawks", img: "ipfs://Qm1", shooting: "88" }, "20": { id: "2" } })
    const rows = await readBallerzTemplates("t")
    expect(rows.map((r) => [r.template_id, r.set_id])).toEqual([[10, 1], [20, 2]])
    expect(rows[0]).toMatchObject({ baller_number: 1, team: "Hawks", shooting: 88, image_url: "https://ipfs.filebase.io/ipfs/Qm1" })
    expect(rows[1]).toMatchObject({ team: null, shooting: null })
  })
})
