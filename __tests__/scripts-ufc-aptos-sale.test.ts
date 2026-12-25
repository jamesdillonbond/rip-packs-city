// __tests__/scripts-ufc-aptos-sale.test.ts
//
// scripts/lib/ufc-aptos-sale.mjs (2026-12-24): who bought a UFC Strike Moment on Aptos, for how much, and where the
// sales cursor may rest. Fixtures are real transactions, reduced to the events the reader uses.
import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { RARIBLE, addr, holdCursorAt, indexedHead, priceFromEvents } from "../scripts/lib/ufc-aptos-sale.mjs"

const DEALER = "0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f"
const COLLECTOR = "0x4c120374118b040be0920f095f3d94beb3c613958aee087b59778d50bca7d0fb"
const LISTING = "0x9ae9e9170f86169b1babf994d26e12e980702022c0e2adef280c62213bad3e30"
const TOKEN = "0x26ae97853ed92a4c061270cc10d5374505d558c14c8e0da6fd85c14b9c1b65b4"
const move = (from: string, to: string, object = TOKEN) => ({ type: "0x1::object::Transfer", data: { from, object, to } })
const offer = (data: Record<string, unknown>) => ({ type: `${RARIBLE}::offers::OfferAccepted`, data: { give_apt: "0", want_apt: "0", give_tokens: [], want_tokens: [], ...data } })

describe("priceFromEvents", () => {
  it("v8517863340: a collector's 50 APT offer accepted by the store — the collector is the buyer", () => {
    const tx = { events: [move(LISTING, DEALER), move(DEALER, COLLECTOR), offer({ give_apt: "5000000000", want_tokens: [TOKEN], proposer: COLLECTOR, counterparty: DEALER })] }
    expect(priceFromEvents(tx, TOKEN)).toEqual({ octas: 5_000_000_000, buyer: COLLECTOR, seller: DEALER })
  })
  it("the other direction: a Moment offered for APT — the party paying the APT is the buyer", () => {
    const tx = { events: [move(LISTING, DEALER), offer({ want_apt: "20000000", give_tokens: [TOKEN], proposer: COLLECTOR, counterparty: DEALER })] }
    expect(priceFromEvents(tx, TOKEN)).toEqual({ octas: 20_000_000, buyer: DEALER, seller: COLLECTOR })
  })
  it("when the event's parties disagree with the token's last transfer, the transfer wins", () => {
    const tx = { events: [move(DEALER, COLLECTOR), { type: `${RARIBLE}::marketplace::Sold`, data: { token: TOKEN, price: "90000000", buyer: DEALER, seller: COLLECTOR } }] }
    expect(priceFromEvents(tx, TOKEN)).toEqual({ octas: 90_000_000, buyer: COLLECTOR, seller: DEALER })
  })
  it("a listing purchase keeps the event's seller, not the listing object the Moment left", () => {
    const tx = { events: [move(LISTING, COLLECTOR), { type: `${RARIBLE}::marketplace::Sold`, data: { token: TOKEN, price: "20000000000", buyer: COLLECTOR, seller: DEALER } }] }
    expect(priceFromEvents(tx, TOKEN)).toEqual({ octas: 20_000_000_000, buyer: COLLECTOR, seller: DEALER })
  })
  it("a Moment address with a dropped leading zero is the same Moment", () => {
    const padded = "0x0" + "a".repeat(63)
    const tx = { events: [move(LISTING, COLLECTOR, "0x" + "a".repeat(63)), { type: `${RARIBLE}::marketplace::Sold`, data: { token: { inner: "0x" + "a".repeat(63) }, price: "1", buyer: COLLECTOR, seller: DEALER } }] }
    expect(priceFromEvents(tx, padded)).toMatchObject({ octas: 1, buyer: COLLECTOR })
    expect(addr(null)).toBe("")
  })
  it("a swap, a bundle and a transaction with no price are skipped, each with its reason", () => {
    expect(priceFromEvents({ events: [offer({ give_apt: "1", give_tokens: ["0x1"], want_tokens: [TOKEN] })] }, TOKEN).skip).toMatch(/swap/)
    expect(priceFromEvents({ events: [{ type: `${RARIBLE}::bundles::BundleSold`, data: { tokens: [TOKEN], price: "7" } }] }, TOKEN).skip).toMatch(/bundle/)
    expect(priceFromEvents({ events: [move(DEALER, COLLECTOR)] }, TOKEN).skip).toMatch(/no marketplace event/)
  })
})

describe("the cursor", () => {
  it("rests at the first sale that cannot be priced yet, so the next run reads it again", () => {
    expect(holdCursorAt(8_640_000_000, [8_636_289_831, 8_630_000_000])).toBe(8_630_000_000)
    expect(holdCursorAt(8_640_000_000, [])).toBe(8_640_000_000)
  })
  it("never passes what the indexer has processed, and refuses a missing head", () => {
    expect(indexedHead(100, 90)).toBe(90)
    expect(indexedHead(90, 100)).toBe(90)
    expect(() => indexedHead(100, undefined)).toThrow(/no usable chain head/)
    expect(() => indexedHead(0, 100)).toThrow()
  })
  it("both lanes with a cursor take their head from indexedHead", () => {
    for (const f of ["ufc-aptos-sales-ingest.mjs", "ufc-aptos-listings.mjs"]) {
      const src = readFileSync(join(process.cwd(), "scripts", f), "utf8")
      expect(src, f).toMatch(/const head = indexedHead\(/)
    }
  })
})
