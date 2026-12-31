import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import type { ReactElement } from "react"

// MFL's Clubs and Packs sections and the Pack type page (2026-12-24). Pinned: a failed read says so and
// states no number; what MFL's contract states (chances) is attributed to it; an old release's address
// shows the same type under one canonical address.

const r = vi.hoisted(() => ({ clubs: vi.fn(), clubSales: vi.fn(), types: vi.fn(), sales: vi.fn(), ladder: vi.fn(), drops: vi.fn(), resale: vi.fn(), returns: vi.fn(), pulls: vi.fn(), moves: vi.fn(), published: true }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
const loc = vi.hoisted(() => ({ path: "/", q: "" }))
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND") }, usePathname: () => loc.path, useRouter: () => ({}), useSearchParams: () => new URLSearchParams(loc.q) }))
vi.mock("@/lib/flow-items/mfl-browse", async (orig) => ({
  ...(await orig<typeof import("@/lib/flow-items/mfl-browse")>()),
  readMflClubs: () => r.clubs(), readLastClubSales: (...a: unknown[]) => r.clubSales(...a), readMflPackTypes: () => r.types(), readRecentPackSales: () => r.sales(), readPackTypePulls: (...a: unknown[]) => r.pulls(...a), readDivisionMoves: () => r.moves(),
}))
vi.mock("@/lib/flow-items/read", async (orig) => ({
  ...(await orig<typeof import("@/lib/flow-items/read")>()),
  readClubLadder: () => r.ladder(), readMflPackDrops: () => r.drops(), readPackResale: () => r.resale(), readPackReturns: () => r.returns(),
  get PACK_RETURNS_PUBLISHED() { return r.published },
}))

import { MflClubsSection, MflPackTypeDetail, MflPackTypes, clubMoveText, contentsLabel, packTypeMarket, tierLabel } from "@/components/item-collection/MflBrowse"
import { MflSeasonStrip, mflViewFrom, mflViewHref } from "@/components/item-collection/MflNav"
import MflNavBar, { MflNavRow } from "@/components/item-collection/MflNavBar"
import { packTypesFrom } from "@/lib/flow-items/mfl-browse"
import { generateMetadata as marketMetadata } from "@/app/(collections)/[collection]/market/page"
import { generateMetadata as itemMetadata } from "@/app/(collections)/[collection]/item/[kind]/[id]/page"

const html = async (el: Promise<ReactElement>) => renderToStaticMarkup(await el)
const now = new Date().toISOString()
const slots = [{ type: "COMMON", count: "1", chances: { common: "90", limited: "9", rare: "0.09" } }, { type: "UNCOMMON", count: "2", chances: { uncommon: "95", rare: "5" } }]
const T = (id: number, o: Record<string, unknown> = {}) => ({ id, name: "Standard Pack", type: "STANDARD", image_url: null, is_openable: true, slots, current_supply: 100, read_at: "2026-11-29T01:18:26Z", ...o })
const TYPES = packTypesFrom([T(51), T(99, { current_supply: 50 }), T(68, { name: "Club Pack", type: "BASE", slots: [{ type: "CLUB", count: "1", chances: { CLUB_DIV_10: "100" } }] }), T(83, { name: "NC26 - 1 Share", type: "SHARES", slots: [], is_openable: false }), T(30, { name: "Legendary Player", type: "LEGENDARY" })])
const drop = (o: Record<string, unknown> = {}) => ({ templateId: 99, name: "Standard Pack", packType: "STANDARD", sold: 211, usd: 1, medianUsd: 49.99, buyers: 3, opened: 200, firstSoldAt: now, lastSoldAt: now, ...o })
const ret = (o: Record<string, unknown> = {}) => ({ template_id: 51, template_name: "Standard Pack", players_per_pack: 3, openings: 213, attributed: 211, valued: 211, median_usd: 27.41, p25_usd: 18, p75_usd: 44, mean_usd: 30, pack_price_usd: 49.99, computed_at: now, stale: false, ...o })
const PULLS = { opened: 213, openers: 40, rated: 633, bands: [{ from: 85, players: 1 }, { from: 65, players: 32 }, { from: 0, players: 600 }], best: [{ id: 5, name: "Enzo Guignard", overall: 85, positions: ["CB"], deliveredAt: now }], computedAt: now }
const ok = <X,>(value: X) => ({ ok: true as const, value })
const bad = { ok: false as const, error: "timeout" }

beforeEach(() => {
  r.published = true
  r.pulls.mockReset().mockResolvedValue(ok(PULLS))
  r.moves.mockReset().mockResolvedValue(ok({ promoted: 0, relegated: 0, rows: [] }))
  r.clubs.mockReset().mockResolvedValue(ok([
    { id: 7, name: "Meta Mercenaries", imageUrl: "https://d13e14gtps4iwl.cloudfront.net/u/clubs/7/logo.webp", division: 1, country: "SAUDI_ARABIA", city: "Riyadh", founded: true },
    { id: 8, name: "Tartan Turgutlu", imageUrl: null, division: 10, country: "TURKEY", city: null, founded: true },
  ]))
  r.clubSales.mockReset().mockResolvedValue(ok(new Map([[7, { priceUsd: 1200, soldAt: now }]])))
  r.ladder.mockReset().mockResolvedValue(ok([{ division: 10, sales: 56, median_usd: 35, p25_usd: 34, p75_usd: 37, mean_usd: 37, last_sale_at: now }, { division: 1, sales: 1, median_usd: 900, p25_usd: 900, p75_usd: 900, mean_usd: 900, last_sale_at: now }]))
  r.types.mockReset().mockResolvedValue(ok(TYPES))
  r.drops.mockReset().mockResolvedValue(ok([drop()]))
  r.resale.mockReset().mockResolvedValue(ok([{ template_id: 51, resales: 6, median_usd: 63, last_sale_at: now }]))
  r.returns.mockReset().mockResolvedValue(ok([ret()]))
  r.sales.mockReset().mockResolvedValue(ok([{ nftId: 900, templateId: 99, priceUsd: 49.99, soldAt: now, isPrimary: true, venue: "x", tx: "aa" }, { nftId: 901, templateId: 68, priceUsd: 79.99, soldAt: now, isPrimary: true, venue: "x", tx: "bb" }]))
})

describe("Clubs section", () => {
  const clubs = (sp: Record<string, string> = {}) => html(MflClubsSection({ searchParams: { view: "clubs", ...sp }, ladderPanel: (rows) => <i>{`ladder ${rows.length}`}</i> }) as Promise<ReactElement>)
  it("cards: name, division, place, last sale; a Club with no recorded sale says so; each opens its own page", async () => {
    const out = await clubs()
    expect(out).toContain('href="/mfl/item/club/7"')
    expect(out).toContain("Riyadh, Saudi Arabia")
    expect(out).toContain("Sold $1,200.00")
    expect(out).toContain("No sale on record")
    expect(out).toContain('aria-label="Division 10, 1 Clubs"')
    expect(out).toContain("2 founded Clubs RPC has read from MFL&#x27;s contract.")
    expect(out).not.toContain("licence")
    expect(out).toContain("ladder 2")
  })
  it("a division shows what its Clubs sell for, by the 20-sale rule; under 3 sales it gives no price", async () => {
    expect(await clubs({ division: "10" })).toContain("Division 10 Clubs typically sell for $35.00 (56 sales, last 30 days)")
    const one = await clubs({ division: "1" })
    expect(one).toContain("Fewer than 3 Division 1 Clubs sold")
    expect(one).not.toContain("$900.00")
    r.ladder.mockResolvedValue(ok([{ division: 10, sales: 11, median_usd: 49, p25_usd: 42, p75_usd: 53, mean_usd: 48, last_sale_at: now }]))
    expect(await clubs({ division: "10" })).toContain("The middle half of 11 Division 10 Club sales in the last 30 days: $42.00–$53.00")
  })
  it("filters stay on while you change another, and bad values are ignored", async () => {
    const out = await clubs({ q: "ar", country: "TURKEY", sort: "name" })
    expect(out).toContain("Tartan Turgutlu")
    expect(out).not.toContain("Meta Mercenaries")
    expect(out).toContain("division=10&amp;country=TURKEY&amp;sort=name".replace("division=10&amp;", "q=ar&amp;division=10&amp;"))
    expect(await clubs({ country: "<script>", sort: "zzz", division: "x" })).toContain("Meta Mercenaries")
    expect(await clubs({ q: "nobody" })).toContain('data-state="empty"')
  })
  it("promoted and relegated: shown when RPC saw moves, absent when it saw none, and a failed read says so", async () => {
    expect(await clubs()).not.toContain('id="moves"')
    const m = { oldReadAt: "2026-11-29T20:00:00Z", seenAt: "2026-12-24T18:57:00Z" }
    r.moves.mockResolvedValue(ok({ promoted: 6, relegated: 1300, rows: [{ ...m, id: 7, name: "Meta Mercenaries", from: 2, to: 1 }, { ...m, id: 8, name: "Tartan Turgutlu", from: 9, to: 10 }] }))
    const out = await clubs()
    expect(out).toContain("6 promoted and 1,300 relegated, seen in the last 45 days among the Clubs RPC had read before and after the move.")
    expect(out).toContain("Up: Div 2 → 1"); expect(out).toContain("Down: Div 9 → 10")
    expect(out).toContain("The 2 in the highest divisions are listed.")
    r.moves.mockResolvedValue(bad)
    expect(await clubs()).toContain("Couldn&#x27;t load promotions and relegations")
    expect(clubMoveText({ ...m, from: 9, to: 8 })).toBe("Promoted from Division 9 to Division 8 between Nov 29, 2026 and Dec 24, 2026.")
    expect(clubMoveText({ from: 8, to: 9, oldReadAt: null, seenAt: m.seenAt })).toBe("Relegated from Division 8 to Division 9 by Dec 24, 2026.")
  })
  it("licences nobody has founded are counted apart, never listed as Clubs", async () => {
    r.clubs.mockResolvedValue(ok([{ id: 7, name: "Meta Mercenaries", imageUrl: null, division: 1, country: null, city: null, founded: true }, { id: 1, name: "Club License #1", imageUrl: null, division: 10, country: null, city: null, founded: false }]))
    const out = await clubs()
    expect(out).toContain("1 founded Clubs RPC has read from MFL&#x27;s contract. 1 more is a licence nobody has founded a Club on yet.")
    expect(out).not.toContain("Club License #1")
  })
  it("failed reads: no list is not an empty league; unread sales are not 'no sale on record'", async () => {
    r.clubSales.mockResolvedValue(bad)
    const noSales = await clubs()
    expect(noSales).not.toContain("No sale on record")
    expect(noSales).toContain("Couldn&#x27;t read these Clubs&#x27; last sales")
    r.clubs.mockResolvedValue(bad); r.ladder.mockResolvedValue(bad)
    const out = await clubs()
    expect(out).toContain("Couldn&#x27;t load MFL&#x27;s Clubs")
    expect(out).toContain("Couldn&#x27;t load Club prices")
    expect(out).not.toContain("0 founded")
  })
})

describe("Pack types", () => {
  it("groups by what is happening: sold by MFL, still opening or trading, then the quiet ones folded away", async () => {
    r.returns.mockResolvedValue(ok([ret(), ret({ template_id: 30, openings: 39, valued: 0, median_usd: null, pack_price_usd: null })]))
    const out = await html(MflPackTypes())
    const [sold, active] = [out.indexOf('data-pack-group="sold-by-mfl"'), out.indexOf('data-pack-group="still-active"')]
    expect(sold).toBeGreaterThan(0); expect(active).toBeGreaterThan(sold)
    expect(out.slice(sold, active)).toContain('href="/mfl/item/pack-type/51"')
    expect(out.slice(sold, active)).toContain("MFL price $49.99")
    expect(out.slice(sold, active)).toContain("Sealed resells for $63.00")
    expect(out.slice(sold, active)).toContain("3 Players · 150 minted")
    expect(out.slice(active, out.indexOf("<details"))).toContain("Legendary Player")
    expect(out).toContain("2 more types with no sale or opening")
  })
  it("a failed price read says the page is incomplete; a failed catalog read shows no types", async () => {
    r.drops.mockResolvedValue(bad); r.resale.mockResolvedValue(bad)
    const out = await html(MflPackTypes())
    // The quote in "MFL's" is escaped in the markup.
    expect(out).toContain("Couldn&#x27;t read MFL&#x27;s own sales or sealed resale prices right now")
    expect(out).not.toContain("Sealed resells for")
    r.types.mockResolvedValue(bad)
    expect(await html(MflPackTypes())).toContain("Couldn&#x27;t load MFL&#x27;s Pack types")
    r.types.mockResolvedValue(ok([]))
    expect(await html(MflPackTypes())).toContain('data-state="empty"')
  })
  it("numbers: too few resales or valued openings, or an out-of-date returns table, give no number", () => {
    const t = TYPES.find((x) => x.id === 51)!
    expect(packTypeMarket(t, ok([drop()]), ok([{ template_id: 51, resales: 4, median_usd: 63, last_sale_at: now }]), ok([ret({ valued: 49 })]))).toMatchObject({ resaleUsd: null, resales30d: 4, returnUsd: null, mflPriceUsd: 49.99, mflSold30d: 211 })
    expect(packTypeMarket(t, ok([]), ok([]), ok([ret({ stale: true, pack_price_usd: null })]))).toMatchObject({ returnUsd: null, mflPriceUsd: null, mflSold30d: 0 })
    expect(packTypeMarket(t, bad, bad, bad)).toMatchObject({ mflPriceUsd: null, resaleUsd: null, returnUsd: null })
  })
  it("labels", () => {
    expect(contentsLabel(TYPES.find((x) => x.id === 51)!.slots)).toBe("3 Players")
    expect(contentsLabel(TYPES.find((x) => x.id === 68)!.slots)).toBe("1 Club")
    expect(contentsLabel([])).toBeNull()
    expect([tierLabel("CLUB_UPGRADE"), tierLabel("BASE"), tierLabel("SHARES"), tierLabel(null)]).toEqual(["Club Upgrade", null, "Nations Cup shares", null])
  })
})

describe("a Pack type's page", () => {
  const page = (id: number) => html(MflPackTypeDetail({ id }))
  it("what came out: ratings with their share, best pulls linked, and it says they are past openings", async () => {
    const out = await page(99)
    expect(r.pulls).toHaveBeenCalledWith(51) // the type's own id, whichever release was opened
    expect(out).toContain("213 opened in the last 90 days by 40 collectors. Ratings of the 633 Players RPC matched to an opening:")
    expect(out).toContain("85 and up"); expect(out).toContain("65–74"); expect(out).toContain("Under 55")
    expect(out).toContain("32 · 5.1%"); expect(out).toContain("1 · 0.16%")
    expect(out).toContain('href="/mfl/item/player/5"'); expect(out).toContain("Enzo Guignard")
    expect(out).toContain("Past openings, not a forecast")
  })
  it("what came out: a failed read, a type not counted yet and a type nobody opened are three answers; under 50 Players gives no share", async () => {
    r.pulls.mockResolvedValue(bad)
    expect(await page(51)).toContain("Couldn&#x27;t load what came out of this Pack type")
    r.pulls.mockResolvedValue(ok(null))
    expect(await page(51)).toContain("has not counted this Pack type&#x27;s openings yet")
    r.pulls.mockResolvedValue(ok({ ...PULLS, opened: 0, openers: 0, rated: 0, bands: [], best: [] }))
    expect(await page(51)).toContain("None opened in the last 90 days.")
    r.pulls.mockResolvedValue(ok({ ...PULLS, rated: 49, bands: [{ from: 55, players: 49 }], openers: 1 }))
    const few = await page(51)
    expect(few).toContain("by 1 collector.")
    expect(few.slice(few.indexOf('id="pulls"'), few.indexOf('id="sales"'))).not.toContain("%<")
  })
  it("a Club Pack and a Pack that is not opened have no Player pulls section", async () => {
    for (const id of [68, 83]) expect(await page(id)).not.toContain('id="pulls"')
  })
  it("price, resale, return, contents with MFL's own chances, and only this type's sales; an old release's id opens the same page", async () => {
    for (const id of [51, 99]) {
      const out = await page(id)
      expect(out).toContain("<h1")
      expect(out).toContain("Standard Pack")
      expect(out).toContain("150 minted across 2 releases, as of Nov 28, 2026")
      expect(out).toContain("$49.99"); expect(out).toContain("$63.00"); expect(out).toContain("$27.41")
      expect(out).toContain("Common 90% · Limited 9% · Rare 0.09%")
      expect(out).toContain("MFL&#x27;s own chances, read from its pack contract")
      expect(out).toContain("Past openings, not a forecast")
      expect(out).toContain('href="/mfl/item/pack/900"')
      expect(out).not.toContain('href="/mfl/item/pack/901"')
    }
  })
  it("a Club Pack points to Club prices and claims no return", async () => {
    const out = await page(68)
    expect(out).toContain('href="/mfl/market?view=clubs#club-prices"')
    expect(out).not.toContain("Typical return")
    expect(out).toContain("Division 10 Club 100%")
  })
  it("a type with no slots shows no contents table; no sale among the last ones says how far back that looks", async () => {
    const out = await page(83)
    expect(out).toContain("Not opened like a Pack")
    expect(out).not.toContain("What&#x27;s inside")
    expect(out).toMatch(/None of the last 2 MFL Pack sales \(since [^)]+\) was this type/)
  })
  it("failed reads say so and never show a dash as a price; an unknown type is not found", async () => {
    r.drops.mockResolvedValue(bad); r.resale.mockResolvedValue(bad); r.returns.mockResolvedValue(bad); r.sales.mockResolvedValue(bad)
    const out = await page(51)
    expect(out.match(/data-state="read-failed"/g)).toHaveLength(4)
    expect(out).not.toContain(">—<")
    await expect(page(999)).rejects.toThrow("NOT_FOUND")
    r.types.mockResolvedValue(bad)
    expect(await page(999)).toContain("Couldn&#x27;t load this Pack type")
  })
  it("the published switch hides returns here too", async () => {
    r.published = false
    const out = await page(51)
    expect(out).not.toContain("$27.41")
    expect(r.returns).not.toHaveBeenCalled()
  })
})

describe("addresses and metadata", () => {
  it("old sales links still open the sales list; everything else opens Players", () => {
    expect([{}, { q: "x" }, { cmin: "80" }, { view: "zzz" }].map(mflViewFrom)).toEqual(["players", "players", "players", "players"])
    expect([{ kind: "club" }, { min: "85" }, { page: "2" }, { sort: "price" }].map(mflViewFrom)).toEqual(["sales", "sales", "sales", "sales"])
    expect(mflViewFrom({ view: "clubs", page: "2", sort: "name" })).toBe("clubs")
    expect(mflViewFrom({ view: ["packs", "x"] })).toBe("packs")
    expect(mflViewHref("players")).toBe("/mfl/market")
  })
  it("Clubs, Packs and Sales have their own title and canonical; Players and every other collection keep the tab's", async () => {
    const meta = (collection: string, sp: Record<string, string>) => marketMetadata({ params: Promise.resolve({ collection }), searchParams: Promise.resolve(sp) })
    expect(await meta("mfl", { view: "clubs", division: "3" })).toMatchObject({ alternates: { canonical: "/mfl/market?view=clubs" }, openGraph: { images: ["/api/og/collection?id=mfl"] } })
    expect((await meta("mfl", { view: "packs" })).title).toContain("Packs")
    expect(await meta("mfl", {})).toEqual({})
    expect(await meta("nba-top-shot", { view: "clubs" })).toEqual({})
  })
  it("a Pack type: one canonical for every release; unknown is noindex; a failed read is not", async () => {
    const meta = (kind: string, id: string, collection = "mfl") => itemMetadata({ params: Promise.resolve({ collection, kind, id }) })
    const m = await meta("pack-type", "99")
    expect(m.alternates?.canonical).toBe("/mfl/item/pack-type/51")
    expect(m.robots).toBeUndefined()
    expect((await meta("pack-type", "4242")).robots).toEqual({ index: false, follow: true })
    r.types.mockResolvedValue(bad)
    expect((await meta("pack-type", "99")).robots).toBeUndefined()
    // Not a page on any other collection, nor for a malformed id.
    expect((await meta("pack-type", "99", "ballerz")).robots).toEqual({ index: false, follow: false })
    expect((await meta("pack-type", "9x")).robots).toEqual({ index: false, follow: false })
  })
})

describe("season strip", () => {
  it("the last thing that happened and what is next, with MFL's page as the source; gone once the season is over", () => {
    const out = renderToStaticMarkup(<MflSeasonStrip accent="#000" daily={null} now={Date.parse("2026-12-24T18:00:00Z")} />)
    expect(out).toContain("Season 19")
    expect(out).toContain("Transfer window closed")
    expect(out).not.toContain("Matchday 1")
    expect(out).toMatch(/data-state="next"[^>]*>.*?Dec 30.*?Transfer window reopens/)
    expect(out).toContain("every Player turns a year older")
    expect(out).toContain('href="https://app.playmfl.com/competitions"')
    expect(out).not.toContain('data-fact="window-pace"')
    expect(renderToStaticMarkup(<MflSeasonStrip accent="#000" daily={null} now={Date.parse("2027-01-20T18:00:00Z")} />)).toBe("")
  })
  it("a date that has passed reads as past: from Dec 30 the window has reopened, from Jan 15 the playoffs have started", () => {
    const strip = (iso: string) => renderToStaticMarkup(<MflSeasonStrip accent="#000" daily={null} now={Date.parse(iso)} />)
    const open = strip("2026-12-31T18:00:00Z")
    expect(open).toMatch(/data-state="past"[^>]*>.*?Dec 30.*?Transfer window reopened/)
    expect(open).not.toContain("Transfer window reopens")
    expect(open).toMatch(/data-state="next"[^>]*>.*?Jan 15.*?Playoffs start</)
    const playoffs = strip("2027-01-16T18:00:00Z")
    expect(playoffs).toMatch(/data-state="past"[^>]*>.*?Jan 15.*?Playoffs started/)
    expect(playoffs).not.toContain("Playoffs start<")
  })
})

describe("the row between MFL's collections", () => {
  const lit = (out: string) => out.match(/<a[^>]*aria-current="page"[^>]*>([^<]+)</)?.[1] ?? null
  const at = (path: string, q = "") => { loc.path = path; loc.q = q; return renderToStaticMarkup(<MflNavBar accent="#14B8A6" />) }
  it("is on every MFL page with the right section lit, and always has all four", () => {
    const cases: Array<[string, string, string | null]> = [
      ["/mfl/overview", "", null], ["/mfl/market", "", "Players"], ["/mfl/market", "cmin=80", "Players"], ["/mfl/market", "view=clubs&division=3", "Clubs"], ["/mfl/market", "view=packs", "Packs"],
      ["/mfl/market", "kind=club", "Sales"], ["/mfl/item/player/5", "", "Players"], ["/mfl/item/club/7", "", "Clubs"], ["/mfl/item/pack/9", "", "Packs"], ["/mfl/item/pack-type/51", "", "Packs"],
    ]
    for (const [path, q, want] of cases) {
      const out = at(path, q)
      expect([path, q, lit(out)]).toEqual([path, q, want])
      for (const h of ["/mfl/market", "/mfl/market?view=clubs", "/mfl/market?view=packs", "/mfl/market?view=sales"]) expect(out).toContain(`href="${h}"`)
    }
  })
  it("stays off the binder, which filters by the same three words", () => {
    expect(at("/mfl/collection", "wallet=0x1")).toBe("")
  })
  it("the server's first frame has the same four links, none lit", () => {
    const out = renderToStaticMarkup(<MflNavRow active={null} accent="#14B8A6" />)
    expect(out.match(/<a /g)).toHaveLength(4)
    expect(lit(out)).toBeNull()
  })
})
