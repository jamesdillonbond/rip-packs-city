import { describe, it, expect, vi, beforeEach } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"

// 2026-12-24: /insights/pinnacle-set-locks — the sets Disney Pinnacle accepts for a locked-set draw entry, priced at live
// listings. What must never happen: a price for a set with an unlisted design (it cannot be completed by the deadline),
// FMV standing in for an ask, a wallet RPC has not indexed read as "holds none", or a failed read as "no set qualifies".

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("@/lib/hooks/useSessionOwner", () => ({ useSessionOwner: () => ({ loading: false, degraded: false, walletAddr: null }) }))

import { LOCK_EVENTS, liveEarns, lockEventState, lockEventsForSet, lockTimePT, shapeSetLocks, type LockCatalogPin, type LockEvent } from "@/lib/pinnacle/set-locks-view"
import { fetchSetLocks } from "@/lib/pinnacle/set-locks"
import { readPinnacleSetLocksForConcierge } from "@/lib/concierge/pinnacle-set-locks"
import PinnacleSetLocksBoard, { costLine, walletLine } from "@/components/pinnacle/PinnacleSetLocksBoard"
import PinnacleSetLockNotice from "@/components/pinnacle/PinnacleSetLockNotice"

const NOW = Date.parse("2026-12-24T18:00:00Z")
const ev = (id: string) => LOCK_EVENTS.find((e) => e.id === id)!
const pin = (render_id: string, floor_ask: number | null, variant = "Standard", set_name = "Studio • Set A Vol.1"): LockCatalogPin => ({ render_id, set_name, variant, floor_ask })
const EVENT: LockEvent = {
  id: "t", title: "T", opens: "2026-12-23T20:00:00Z", closes: "2026-12-29T17:00:00Z", source: "https://x", verified_at: "2026-12-24",
  rewards: { early_access: "ea", collector_box: "box" },
  sets: [
    { key: "AAA1-SETA", set: "Set A Vol.1", variant: "Standard", designs: 3, earns: ["early_access"] },
    { key: "AAA1-SETB", set: "Set B Vol.1", variant: "Standard", designs: 2, earns: ["early_access", "collector_box"], stacks: true },
  ],
}
const A = [pin("AAA1-SETA-X-S2", 2), pin("AAA1-SETA-Y-S2", 3), pin("AAA1-SETA-Z-S2", 4), pin("AAA1-SETA-X-S4", 99, "Golden")]
const B = [pin("AAA1-SETB-X-S2", 10, "Standard", "Studio • Set B Vol.1"), pin("AAA1-SETB-Y-S2", 20, "Standard", "Studio • Set B Vol.1")]
const rowsOf = (pins: LockCatalogPin[], copies?: Map<string, number>) =>
  Object.fromEntries(shapeSetLocks(pins, NOW, { events: [EVENT], ...(copies ? { wallet: "0x1", copies } : {}) }).events[0].rows.map((r) => [r.set, r]))

describe("the Holiday 2026 registry matches the official rules (Section 5a)", () => {
  it("counts: 13 Princess rows, 28 Pixar", () => {
    expect(["princess", "pixar"].map((k) => ev(`holiday-2026-${k}`).sets.length)).toEqual([13, 28])
  })
  // 2026-12-30: the rules dated The Muppets again (they had come down 12/26). A lock lasts a year and earns nothing
  // outside its window, so each reward is offered only while a lock still earns it.
  it("The Muppets: nothing open before its window, and the three windows are the rules' own", () => {
    const m = ev("holiday-2026-muppets")
    expect(lockEventState(m, Date.parse("2026-12-30T19:59:00Z"))).toBe("upcoming")
    expect([lockTimePT(m.opens), lockTimePT(m.closes)]).toEqual(["Wed, Dec 30, 12 PM PT", "Tue, Jan 5, 9 AM PT"])
    expect([lockTimePT(ev("holiday-2026-muppets-vol-2").opens), lockTimePT(ev("holiday-2026-muppets-vol-2").closes)]).toEqual(["Mon, Jan 4, 9 AM PT", "Tue, Jan 5, 9 AM PT"])
    expect(lockTimePT(ev("holiday-2026-muppets-background").closes)).toBe("Sun, Jan 17, 9 AM PT")
    expect(m.sets).toHaveLength(33)
  })
  it("The Muppets: what each set earns, as the rules' table has it", () => {
    const earns = (set: string, variant: string) => ev("holiday-2026-muppets").sets.find((s) => s.set === set && s.variant === variant)
    expect(earns("The Muppets Vol.1", "Standard")).toMatchObject({ earns: ["early_access", "collector_pack", "background"] })
    expect(earns("The Muppets Vol.1", "Standard")!.stacks).toBeUndefined()
    expect(earns("The Muppets Vol.1", "Digital Display")).toMatchObject({ earns: ["early_access", "collector_pack", "collector_box", "background"], stacks: true })
    expect(earns("Disney Holiday Vol.1", "Colored Enamel")!.earns).toEqual(["early_access", "collector_pack"])
    expect(earns("Disney Holiday Vol.1", "Color Splash")!.earns).toEqual(["early_access", "collector_pack", "collector_box"])
    expect(earns("Toy Story Vol.4", "Quinova")).toMatchObject({ designs: 4, stacks: true })
    expect(earns("Disney Princess Gingerbread Vol.1", "Standard")).toBeUndefined()
    expect(ev("holiday-2026-muppets-vol-2").sets.some((s) => s.earns.includes("early_access"))).toBe(false)
  })
  it("Early Access is no longer offered once its own deadline has passed, while the draws run on", () => {
    const m = ev("holiday-2026-muppets")
    const [before, after] = ["2027-01-04T16:59:00Z", "2027-01-04T17:00:00Z"].map((x) => Date.parse(x))
    expect(liveEarns(m, ["early_access", "collector_pack"], before)).toEqual(["early_access", "collector_pack"])
    expect(liveEarns(m, ["early_access", "collector_pack"], after)).toEqual(["collector_pack"])
    const view = shapeSetLocks([], after, { events: [m] }).events[0]
    expect(view.state).toBe("open")
    expect(view.rewards.early_access).toBeUndefined()
    expect(view.rows.some((r) => r.earns.includes("early_access"))).toBe(false)
    expect(view.rows.every((r) => r.earns.length > 0)).toBe(true)
    const name = "Disney • The Muppets Vol.1"
    expect(renderToStaticMarkup(<PinnacleSetLockNotice setName={name} now={before} />)).toContain("Early Access")
    expect(renderToStaticMarkup(<PinnacleSetLockNotice setName={name} now={after} />)).not.toContain("Early Access")
  })
  it("Gingerbread Digital Display earns its background in The Muppets' quests, not in the late-background window", () => {
    expect(ev("holiday-2026-late-backgrounds").sets.map((s) => s.variant)).not.toContain("Digital Display")
    expect(ev("holiday-2026-late-backgrounds").sets).toHaveLength(6)
  })
  it("no set-and-finish is listed twice in one event", () => {
    for (const e of LOCK_EVENTS) {
      const keys = e.sets.map((s) => `${s.key}|${s.variant}`)
      expect(new Set(keys).size, e.id).toBe(keys.length)
    }
  })
  it("box-only sets earn no Early Access, and the sets the rules exclude are absent", () => {
    const pixarHoliday = ev("holiday-2026-pixar").sets.filter((s) => s.set === "Pixar Holiday Vol.1")
    expect(pixarHoliday.map((s) => [s.variant, s.earns])).toEqual([["Color Splash", ["collector_box"]]])
    expect(ev("holiday-2026-pixar").sets.some((s) => s.set === "Toy Story Vol.1" && s.variant === "Brushed Silver")).toBe(false)
    expect(ev("holiday-2026-princess").sets.some((s) => s.set === "Disney Princess Vol.2")).toBe(false)
  })
  it("locks close Tue Dec 29, 9 AM PT", () => {
    for (const k of ["princess", "pixar"]) expect(lockTimePT(ev(`holiday-2026-${k}`).closes)).toBe("Tue, Dec 29, 9 AM PT")
    expect(lockEventState(ev("holiday-2026-pixar"), Date.parse("2026-12-23T19:59:00Z"))).toBe("upcoming")
    expect(lockEventState(ev("holiday-2026-pixar"), Date.parse("2026-12-29T17:00:00Z"))).toBe("closed")
  })
})

describe("shapeSetLocks", () => {
  it("prices one of every design in the named finish only", () => {
    expect(rowsOf([...A, ...B])["Set A Vol.1"]).toMatchObject({ checked: true, listed: 3, buy_usd: 9 })
  })
  it("one unlisted design means no price, and that set is never the cheapest route", () => {
    const pins = [A[0], A[1], pin("AAA1-SETA-Z-S2", null), ...B]
    const p = shapeSetLocks(pins, NOW, { events: [EVENT] }).events[0]
    const a = p.rows.find((r) => r.set === "Set A Vol.1")!
    expect(a).toMatchObject({ listed: 2, buy_usd: null })
    expect(costLine(a)).toBe("2 of 3 listed")
    expect(p.cheapest.early_access).toMatchObject({ set: "Set B Vol.1", buy_usd: 30 })
    expect(p.rows[p.rows.length - 1].set).toBe("Set A Vol.1")
  })
  it("a catalog that does not hold exactly the rules' designs is not priced", () => {
    const a = rowsOf([A[0], A[1], ...B])["Set A Vol.1"]
    expect(a).toMatchObject({ checked: false, buy_usd: null, listed: null })
    expect(costLine(a)).toBe("Not checked")
  })
  it("with a wallet: missing designs only, complete sets counted, and an unlisted missing pin gives no total", () => {
    const r = rowsOf([...A, ...B], new Map([["AAA1-SETA-X-S2", 1], ["AAA1-SETB-X-S2", 3], ["AAA1-SETB-Y-S2", 2]]))
    expect(r["Set A Vol.1"]).toMatchObject({ held: 1, sets_held: 0, finish_usd: 7 })
    expect(walletLine(r["Set B Vol.1"])).toBe("You hold 2 sets")
    const u = rowsOf([A[0], A[1], pin("AAA1-SETA-Z-S2", null), ...B], new Map([["AAA1-SETA-X-S2", 1]]))["Set A Vol.1"]
    expect(u.finish_usd).toBeNull()
    expect(walletLine(u)).toBe("1 of 3 held · 1 missing pin isn't listed")
  })
  it("a wallet with no indexed holdings is unknown, never 'holds none'", () => {
    const p = shapeSetLocks([...A, ...B], NOW, { events: [EVENT], wallet: "0x1", copies: null })
    expect(p.wallet_indexed).toBe(false)
    expect(p.events[0].rows.every((r) => r.held === null)).toBe(true)
  })
})

describe("sets locked — Disney Pinnacle's own per-pin count, said as a ceiling", () => {
  const withIds = [...A, ...B].map((p, i) => ({ ...p, edition_id: String(i) }))
  it("is the lowest count across the named finish's designs", () => {
    const locked = new Map([["0", 70], ["1", 62], ["2", 69], ["3", 1], ["4", 0], ["5", 9]])
    const r = shapeSetLocks(withIds, NOW, { events: [EVENT], locked }).events[0].rows
    expect(r.find((x) => x.set === "Set A Vol.1")!.locked_max).toBe(62)
    expect(r.find((x) => x.set === "Set B Vol.1")!.locked_max).toBe(0)
  })
  it("one uncounted design, or no read at all, is unknown and never 0", () => {
    expect(shapeSetLocks(withIds, NOW, { events: [EVENT], locked: new Map([["0", 70], ["1", 62]]) }).events[0].rows.every((r) => r.locked_max === null)).toBe(true)
    const none = shapeSetLocks(withIds, NOW, { events: [EVENT], locked: null, lockedAt: "2026-12-24T12:18:00Z" })
    expect(none.locked_seen_at).toBeNull()
    expect(renderToStaticMarkup(<PinnacleSetLocksBoard initial={none} />)).not.toContain("None yet")
  })
})

type Res = { data?: unknown; error?: { message: string } | null }
const db = (tables: Record<string, Res>) => ({
  from(t: string) {
    const b: Record<string, unknown> = {}
    for (const m of ["select", "or", "order", "limit", "eq", "in", "range"]) b[m] = () => b
    b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: tables[t]?.data ?? null, error: tables[t]?.error ?? null }).then(ok)
    return b
  },
})

describe("fetchSetLocks throws rather than publish a partial board", () => {
  it("catalog error, empty catalog, sweep error, wallet error", async () => {
    await expect(fetchSetLocks(db({ pinnacle_catalog: { error: { message: "timeout" } } }))).rejects.toThrow(/timeout/)
    await expect(fetchSetLocks(db({ pinnacle_catalog: { data: [] } }))).rejects.toThrow(/empty/)
    await expect(fetchSetLocks(db({ pinnacle_catalog: { data: A }, pinnacle_live_listings: { error: { message: "sweep" } } }))).rejects.toThrow(/sweep/)
    await expect(fetchSetLocks(db({ pinnacle_catalog: { data: A }, pinnacle_live_listings: { data: [] }, wallet_moments_cache: { error: { message: "wmc" } } }), { wallet: "0x1" })).rejects.toThrow(/wmc/)
  })
})

describe("surfaces", () => {
  beforeEach(() => vi.useRealTimers())
  it("the board shows the deadline, the price and the reward", () => {
    const html = renderToStaticMarkup(<PinnacleSetLocksBoard initial={shapeSetLocks([...A, ...B], NOW, { events: [EVENT], sweptAt: "2026-12-24T13:45:00Z" })} />)
    expect(html).toContain("Open now · locks close Tue, Dec 29, 9 AM PT")
    expect(html).toContain("$9.00")
    expect(html).toContain("Collector Box entry")
    expect(html).toContain("Listings as of Thu, Dec 24, 5:45 AM PT")
  })
  it("a set page names its finishes; a set that does not qualify shows nothing", () => {
    expect(renderToStaticMarkup(<PinnacleSetLockNotice setName="Pixar Animation Studios • Pixar Holiday Vol.1" now={NOW} />)).toContain("All 5 designs in Color Splash: Collector Box entry")
    expect(renderToStaticMarkup(<PinnacleSetLockNotice setName="Walt Disney Animation Studios • Disney Princess Vol.2" now={NOW} />)).toBe("")
    expect(lockEventsForSet("Pixar Animation Studios • Pixar Holiday Vol.1", Date.parse("2026-12-30T00:00:00Z"))).toEqual([])
  })
  it("the concierge says a failed read failed, and carries the one-year warning", async () => {
    const bad = JSON.parse(await readPinnacleSetLocksForConcierge(db({ pinnacle_catalog: { error: { message: "x" } } }), "https://b"))
    expect(bad).toMatchObject({ status: "error" })
    const ok = JSON.parse(await readPinnacleSetLocksForConcierge(db({ pinnacle_catalog: { data: A }, pinnacle_live_listings: { data: [] } }), "https://b", { now: NOW }))
    expect(ok.status).toBe("ok")
    expect(ok.how_to_read).toMatch(/for one year/)
    const src = readFileSync("app/api/support-chat/route.ts", "utf8")
    expect(src).toContain('if (toolInput.board === "pinnacle_set_locks") {')
    expect(src).toMatch(/"pinnacle_set_locks"(, "[a-z_]+")*\], description: "Which public insight board to read/)
  })
  it("the client component never imports the server read", () => {
    expect(readFileSync("components/pinnacle/PinnacleSetLocksBoard.tsx", "utf8")).not.toMatch(/pinnacle\/set-locks"/)
  })
})
