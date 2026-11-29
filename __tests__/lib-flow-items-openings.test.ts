import { beforeEach, describe, expect, it, vi } from "vitest"
import { cdc, cdcEvent } from "./helpers/flow-cdc-fixture"

// lib/flow-items/openings.ts (2026-11-28): MFL Pack openings and the Players MFL delivered for
// them. Pins the chain shape probed on 11-28 (opener = the MFLPack.Withdraw `from` of the open
// tx; Players arrive in a separate tx FROM the distribution wallet), and the honesty rules: a
// failed window or tx is REPORTED (so the cursor holds), a Player transfer that is not from MFL's
// distributor is never a delivery, and traits are read from the new holder or left unread.

const chain = vi.hoisted(() => ({ fetchEventRange: vi.fn(), fetchTxEvents: vi.fn(), readFromHolders: vi.fn() }))
vi.mock("@/lib/flow-items/chain", async (orig) => ({ ...(await orig<typeof import("@/lib/flow-items/chain")>()), ...chain }))

import { PACK_MINTED, PACK_OPENED, PACK_WITHDRAW, PLAYER_DEPOSIT, PLAYER_WITHDRAW, deliveriesFromTx, openerFromTx, scanOpenings, writeOpenings } from "@/lib/flow-items/openings"
import { MFL_DISTRIBUTOR_WALLETS } from "@/lib/flow-items/registry"

const DIST = [...MFL_DISTRIBUTOR_WALLETS][0]
const OPENER = "0xd6682dff4e423eac"
const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64")
const optAddr = (a: string | null) => (a === null ? { type: "Optional", value: null } : { type: "Optional", value: { type: "Address", value: a } })
const ev = (type: string, id: string, field: "from" | "to", a: string | null) => ({ type, event_index: 0, payload: enc(cdcEvent("E", { id: cdc.uint64(id), [field]: optAddr(a) })) })
const block = (h: number, events: Array<{ type: string; tx: string; payload: string }>) => ({
  block_id: "b", block_height: String(h), block_timestamp: "2026-11-29T03:36:54Z",
  events: events.map((e) => ({ type: e.type, transaction_id: e.tx, payload: e.payload, event_index: 0 })),
})

// The probed delivery: three Players withdrawn from the distributor, parked (deposit/withdraw via null), deposited to the opener.
const deliveryEvents = (to = OPENER) => [
  ...["255040", "297789", "336398"].flatMap((id) => [ev(PLAYER_WITHDRAW, id, "from", DIST), ev(PLAYER_DEPOSIT, id, "to", null), ev(PLAYER_WITHDRAW, id, "from", null), ev(PLAYER_DEPOSIT, id, "to", to)]),
]

beforeEach(() => {
  Object.values(chain).forEach((f) => f.mockReset())
  vi.stubGlobal("setTimeout", (fn: () => void) => {
    fn()
    return 0
  })
})

describe("pure decoders", () => {
  it("openerFromTx is the MFLPack.Withdraw `from` of the opened pack only", () => {
    expect(openerFromTx([ev(PACK_WITHDRAW, "9", "from", "0x1111111111111111"), ev(PACK_WITHDRAW, "254351", "from", OPENER)], "254351")).toBe(OPENER)
    expect(openerFromTx([ev(PACK_WITHDRAW, "9", "from", "0x1111111111111111")], "254351")).toBeNull()
  })

  it("deliveriesFromTx: the distributor's Players to their real recipient — intermediate null moves ignored", () => {
    const r = deliveriesFromTx(deliveryEvents())
    expect(r?.from).toBe(DIST)
    expect([...r!.byRecipient.entries()]).toEqual([[OPENER, [255040, 297789, 336398]]])
  })

  it("a Player transfer NOT from the distributor (an ordinary sale) is not a delivery", () => {
    expect(deliveriesFromTx([ev(PLAYER_WITHDRAW, "5", "from", "0x2222222222222222"), ev(PLAYER_DEPOSIT, "5", "to", OPENER)])).toBeNull()
  })

  it("a Player deposited that the distributor did not send in this tx is left out", () => {
    const r = deliveriesFromTx([ev(PLAYER_WITHDRAW, "1", "from", DIST), ev(PLAYER_DEPOSIT, "1", "to", OPENER), ev(PLAYER_DEPOSIT, "2", "to", OPENER)])
    expect(r!.byRecipient.get(OPENER)).toEqual([1])
  })
})

describe("scanOpenings", () => {
  it("pairs nothing itself; returns the opening, the delivery and the delivered Players' traits read from the opener", async () => {
    chain.fetchEventRange.mockImplementation(async (type: string) =>
      type === PACK_OPENED
        ? [block(172673183, [{ type, tx: "open1", payload: enc(cdcEvent("E", { id: cdc.uint64("254351"), from: optAddr(OPENER) })) }])]
        : [block(172673208, [{ type, tx: "deliv1", payload: ev(PLAYER_WITHDRAW, "255040", "from", DIST).payload }])],
    )
    chain.fetchTxEvents.mockImplementation(async (tx: string) => (tx === "open1" ? [ev(PACK_WITHDRAW, "254351", "from", OPENER)] : deliveryEvents()))
    chain.readFromHolders.mockImplementation(async (items: Array<{ id: string }>) =>
      items.map((x) => ({ id: x.id, found: true, name: `P${x.id}`, traits: { overall: "72", positions: "CB, LB" } })),
    )
    const r = await scanOpenings(172673100, 172673300)
    expect(r.firstFailed).toBeNull()
    expect(r.firstTxFailedHeight).toBeNull()
    expect(r.opens).toEqual([{ open_tx: "open1", pack_id: 254351, opener: OPENER, block_height: 172673183, opened_at: "2026-11-29T03:36:54.000Z" }])
    expect(r.deliveries).toEqual([{ delivery_tx: "deliv1", from_address: DIST, to_address: OPENER, player_ids: [255040, 297789, 336398], block_height: 172673208, delivered_at: "2026-11-29T03:36:54.000Z" }])
    expect(r.items.map((i) => [i.nft_id, i.overall, i.positions, i.holder_address])).toEqual([
      [255040, 72, ["CB", "LB"], OPENER],
      [297789, 72, ["CB", "LB"], OPENER],
      [336398, 72, ["CB", "LB"], OPENER],
    ])
  })

  it("a window that never reads is reported — not read as 'no openings'", async () => {
    chain.fetchEventRange.mockRejectedValue(new Error("HTTP 429"))
    const r = await scanOpenings(1000, 1100)
    expect(r.firstFailed).toBe(1000)
    expect(r.firstError).toContain("429")
    expect(r.opens).toEqual([])
  })

  it("an unreadable open / delivery tx reports its LOWEST block so the cursor holds below it", async () => {
    chain.fetchEventRange.mockImplementation(async (type: string) =>
      type === PACK_OPENED
        ? [block(500, [{ type, tx: "bad-open", payload: enc(cdcEvent("E", { id: cdc.uint64("7"), from: optAddr(OPENER) })) }])]
        : [block(450, [{ type, tx: "bad-deliv", payload: ev(PLAYER_WITHDRAW, "1", "from", DIST).payload }])],
    )
    chain.fetchTxEvents.mockResolvedValue(null)
    const r = await scanOpenings(400, 600)
    expect(r.counts.tx_read_failed).toBe(2)
    expect(r.firstTxFailedHeight).toBe(450)
    expect(chain.fetchTxEvents).toHaveBeenCalledTimes(8) // retried ×4 each
  })

  it("a failed holder read leaves the Players unread (counted) — the delivery is still recorded", async () => {
    chain.fetchEventRange.mockImplementation(async (type: string) =>
      type === PACK_OPENED ? [] : [block(10, [{ type, tx: "d", payload: ev(PLAYER_WITHDRAW, "1", "from", DIST).payload }])],
    )
    chain.fetchTxEvents.mockResolvedValue(deliveryEvents())
    chain.readFromHolders.mockRejectedValue(new Error("script failed"))
    const r = await scanOpenings(1, 100)
    expect(r.deliveries).toHaveLength(1)
    expect(r.items).toEqual([])
    expect(r.counts.holder_read_failed).toBe(3)
  })
})

describe("pack mints (20261129060500)", () => {
  it("MFLPack.Minted becomes a pack → template row; a malformed one is skipped", async () => {
    chain.fetchEventRange.mockImplementation(async (type: string) =>
      type === PACK_MINTED
        ? [block(172512950, [
            { type, tx: "m1", payload: enc(cdcEvent("E", { id: cdc.uint64("254636"), packTemplateID: cdc.uint64("98") })) },
            { type, tx: "m2", payload: enc(cdcEvent("E", { id: cdc.uint64("254637") })) },
          ])]
        : [],
    )
    const r = await scanOpenings(172512900, 172513000)
    expect(r.mints).toEqual([{ pack_id: 254636, template_id: 98, block_height: 172512950, minted_at: "2026-11-29T03:36:54.000Z" }])
    expect(r.counts.minted_events).toBe(1)
  })
})

describe("writeOpenings", () => {
  it("writes ignoring duplicates and THROWS on a write error", async () => {
    const calls: Array<[string, unknown]> = []
    const db = (err: string | null) => ({
      from: (t: string) => ({
        upsert: (_rows: unknown, opts: unknown) => {
          calls.push([t, opts])
          return { select: async () => (err && t === "mfl_player_deliveries" ? { data: null, error: { message: err } } : { data: [{}], error: null }) }
        },
      }),
    })
    const scan = { mints: [{} as never], opens: [{} as never], deliveries: [{} as never], items: [{} as never] }
    expect(await writeOpenings(db(null), scan)).toEqual({ mints: 1, opens: 1, deliveries: 1, items: 1 })
    expect(calls.find(([t]) => t === "mfl_pack_mints")?.[1]).toEqual({ onConflict: "pack_id", ignoreDuplicates: true })
    expect(calls.find(([t]) => t === "mfl_player_deliveries")?.[1]).toEqual({ onConflict: "delivery_tx,to_address", ignoreDuplicates: true })
    await expect(writeOpenings(db("boom"), scan)).rejects.toThrow("mfl_player_deliveries write: boom")
  })
})
