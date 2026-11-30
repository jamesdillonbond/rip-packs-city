import { describe, expect, it } from "vitest"
import { cdc, cdcEvent } from "./helpers/flow-cdc-fixture"
import { paidVaultFromTx, partiesFromTx } from "@/lib/flow-items/ingest"
import { flowItemTypeFor, intTrait, parsePositions, FLOW_ITEM_UNITS } from "@/lib/flow-items/registry"
import { ballerzRow, ipfsToHttp } from "@/lib/flow-items/catalog"
import { typeIdOf, decodePayload } from "@/lib/flow-items/chain"

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64")
const addr = (v: string) => ({ type: "Optional", value: { type: "Address", value: v } })
const PLAYER = "A.8ebcbfd516b1da27.MFLPlayer.NFT"
const DUC = "A.ead892083b3e2c6c.DapperUtilityCoin.Vault"
const FUT = "A.ead892083b3e2c6c.FlowUtilityToken.Vault"

function ev(type: string, fields: Record<string, unknown>, i = 0) {
  return { type, payload: b64(cdcEvent(type, fields)), event_index: i }
}

describe("flow-items registry", () => {
  it("maps the three MFL NFT types and Gaia, and nothing else", () => {
    expect(flowItemTypeFor(PLAYER)?.kind).toBe("player")
    expect(flowItemTypeFor("A.8ebcbfd516b1da27.MFLClub.NFT")?.kind).toBe("club")
    expect(flowItemTypeFor("A.8ebcbfd516b1da27.MFLPack.NFT")?.kind).toBe("pack")
    expect(flowItemTypeFor("A.8b148183c28ff88f.Gaia.NFT")?.collectionSlug).toBe("ballerz")
    expect(flowItemTypeFor("A.0b2a3299cc857e29.TopShot.NFT")).toBeNull()
    expect(flowItemTypeFor(null)).toBeNull()
  })

  it("never labels an item a Moment", () => {
    for (const u of Object.values(FLOW_ITEM_UNITS)) expect(`${u.one} ${u.many}`).not.toMatch(/moment/i)
  })

  it("parses positions and refuses to invent a number", () => {
    expect(parsePositions("CB")).toEqual(["CB"])
    expect(parsePositions("LM, RM")).toEqual(["LM", "RM"])
    expect(parsePositions("")).toBeNull()
    expect(parsePositions(undefined)).toBeNull()
    expect(intTrait("81")).toBe(81)
    expect(intTrait("")).toBeNull()
    expect(intTrait(undefined)).toBeNull()
    expect(intTrait("8.5")).toBeNull()
  })
})

describe("partiesFromTx", () => {
  it("reads seller and buyer of the matching NFT only", () => {
    const events = [
      ev("A.1d7e57aa55817448.NonFungibleToken.Withdrawn", { type: cdc.string(PLAYER), id: cdc.uint64(7), from: addr("0x4376f6144e68801") }, 0),
      ev("A.1d7e57aa55817448.NonFungibleToken.Deposited", { type: cdc.string(PLAYER), id: cdc.uint64(7), to: addr("0x016d63f926372090") }, 1),
      ev("A.1d7e57aa55817448.NonFungibleToken.Deposited", { type: cdc.string(PLAYER), id: cdc.uint64(8), to: addr("0x00000000000000aa") }, 2),
    ]
    // The event dropped a leading zero; the address is padded back to 16 hex digits.
    expect(partiesFromTx(events, PLAYER, "7")).toEqual({ seller: "0x04376f6144e68801", buyer: "0x016d63f926372090" })
  })

  it("returns nulls, not someone else's address, when the NFT is absent", () => {
    const events = [ev("A.1d7e57aa55817448.NonFungibleToken.Deposited", { type: cdc.string(PLAYER), id: cdc.uint64(8), to: addr("0x00000000000000aa") })]
    expect(partiesFromTx(events, PLAYER, "7")).toEqual({ seller: null, buyer: null })
  })
})

describe("paidVaultFromTx (OffersV2 records a capability type, not the currency)", () => {
  const withdrawn = (type: string, amount: string) =>
    ev("A.f233dcee88fe0abe.FungibleToken.Withdrawn", { type: cdc.string(type), amount: cdc.ufix64(amount), from: addr("0xead892083b3e2c6c") })

  it("finds the DUC withdrawal of exactly the offer amount", () => {
    expect(paidVaultFromTx([withdrawn(DUC, "0.01000000"), withdrawn(DUC, "4.00000000")], 4)).toBe(DUC)
  })

  it("reports FUT (FLOW), so the caller can refuse to price it in dollars", () => {
    expect(paidVaultFromTx([withdrawn(FUT, "12.50000000")], 12.5)).toBe(FUT)
  })

  it("is null when no withdrawal matches — never a guessed currency", () => {
    expect(paidVaultFromTx([withdrawn(DUC, "3.99000000")], 4)).toBeNull()
    expect(paidVaultFromTx([withdrawn(DUC, "4.00000000")], null)).toBeNull()
  })

  it("the event's own paymentVaultType is a capability, not a vault (the 2026-11-28 bug)", () => {
    const capType = { type: "Type", value: { staticType: { kind: "Capability", type: { kind: "Reference", type: { kind: "Intersection", typeID: "{A.f233dcee88fe0abe.FungibleToken.Vault}" } } } } }
    const p = decodePayload(b64(cdcEvent("A.b8ea91944fd51c43.OffersV2.OfferCompleted", { paymentVaultType: capType })))
    expect(typeIdOf(p?.paymentVaultType)).toBeNull()
  })
})

describe("ballerz catalog rows", () => {
  it("maps Gaia template metadata and converts the IPFS image", () => {
    const row = ballerzRow(1, 1, { id: "1", title: "BALLER #1", team: "Anaheim Yachts", body: "Human III", shooting: "91", dunks: "73", number: "57", img: "ipfs://Qmc7/1.png" }, "2026-11-28T00:00:00Z")
    expect(row).toMatchObject({ baller_number: 1, team: "Anaheim Yachts", shooting: 91, dunks: 73, jersey_number: "57", image_url: "https://ipfs.filebase.io/ipfs/Qmc7/1.png" })
    expect(row.defense).toBeNull()
    // Minted is read separately; a row starts UNREAD, never assumed minted or unminted.
    expect(row.minted).toBeNull()
    expect(row.hair).toBeNull()
  })

  it("leaves a non-IPFS, non-http image unset", () => {
    expect(ipfsToHttp("ar://x")).toBeNull()
    expect(ipfsToHttp("https://x/y.png")).toBe("https://x/y.png")
  })
})

import { compValueFor, positionGroup } from "@/lib/flow-items/read"

describe("compValueFor (MFL comparable-sales value)", () => {
  const row = (overall: number, group: string | null, sales: number, median: number) => ({ overall, position_group: group, sales, median_usd: median, p25_usd: median - 1, p75_usd: median + 1, last_sale_at: "2026-11-28", mean_usd: median + 2, p10_usd: median - 3, p90_usd: median + 5 })

  it("uses the same rating AND position group when it has ≥ 3 sales", () => {
    expect(compValueFor([row(81, "DEF", 4, 29), row(81, "FWD", 9, 60)], 81, "DEF")).toMatchObject({ median_usd: 29, basis: "rating_and_position", sales: 4 })
  })

  it("falls back to the same rating across groups only when the exact bucket is thin", () => {
    expect(compValueFor([row(81, "DEF", 1, 29), row(81, "FWD", 5, 60)], 81, "DEF")).toMatchObject({ median_usd: 60, basis: "rating", sales: 6 })
  })

  it("is null with fewer than 3 comparable sales or no rating — never a guessed price", () => {
    expect(compValueFor([row(81, "DEF", 1, 29), row(81, "MID", 1, 30)], 81, "DEF")).toBeNull()
    expect(compValueFor([row(81, "DEF", 9, 29)], 82, "DEF")).toBeNull()
    expect(compValueFor([row(81, "DEF", 9, 29)], null, "DEF")).toBeNull()
  })

  it("groups positions the way the SQL helper does", () => {
    expect(positionGroup(["GK"])).toBe("GK")
    expect(positionGroup(["RB", "CB"])).toBe("DEF")
    expect(positionGroup(["CAM"])).toBe("MID")
    expect(positionGroup(["ST"])).toBe("FWD")
    expect(positionGroup(null)).toBeNull()
    expect(positionGroup(["XX"])).toBeNull()
  })
})

import { COLLECTIONS, listedCollections, publishedCollections } from "@/lib/collections"

describe("publishedCollections vs listedCollections (item grain, 2026-11-28)", () => {
  it("data consumers never receive an item-grain collection; navigation lists it when published", () => {
    const items = COLLECTIONS.filter((c) => c.grain === "item")
    expect(items.map((c) => c.id).sort()).toEqual(["ballerz", "mfl"])
    for (const c of publishedCollections()) expect(c.grain).not.toBe("item")
    for (const c of items.filter((x) => x.published)) expect(listedCollections()).toContain(c)
    // Every edition-grain published collection is in both.
    for (const c of publishedCollections()) expect(listedCollections()).toContain(c)
  })
})
