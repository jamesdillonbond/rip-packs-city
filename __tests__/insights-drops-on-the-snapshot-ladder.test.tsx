// @vitest-environment jsdom
// 2026-12-06 — /insights/drops ("Pack drops this week") moved onto the board-cache ladder after two
// consecutive production builds baked its failed read (board-census, 5:04 and 5:16 PM PT). Pinned:
// the builder's ok/stamp contract, and what the page renders for each ladder source — a live or
// stale board with its own age, a failed board as the notice with no list and no "no drops" line.

import { describe, it, expect, vi, beforeEach } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

const st = vi.hoisted(() => ({ impl: async (): Promise<unknown> => ({}), args: [] as unknown[][] }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("@/lib/insights/drops-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/insights/drops-board")>()),
  fetchDropsBoard: (...a: unknown[]) => {
    st.args.push(a)
    return st.impl()
  },
}))

const ladder = vi.hoisted(() => ({ keys: [] as string[], result: null as null | { payload: Record<string, unknown>; source: string } }))
vi.mock("@/lib/insights/board-cache", async (orig) => ({
  ...(await orig<typeof import("@/lib/insights/board-cache")>()),
  readBoardOrLive: async (key: string) => {
    ladder.keys.push(key)
    return ladder.result
  },
}))

import { fetchDropsDefault } from "@/lib/insights/drops-default"
import { WARM_BOARDS } from "@/lib/insights/board-cache"
import DropsPage from "@/app/insights/drops/page"
import { dropSizeLabel, dropTags, type DropsBoardItem } from "@/lib/insights/drops-board"

const drop = {
  collection: "nba_top_shot",
  dist_id: "9001",
  title: "Rookie Revelation",
  tier: "RARE",
  pack_type: null,
  kind: "sale",
  slots: 3,
  retail_usd: 99,
  start_time: "2026-12-08T18:00:00Z",
  end_time: null,
  status: "upcoming",
  detail_href: "/nba-top-shot/packs/9001",
  page_live: true,
}
const board = (over: Record<string, unknown> = {}) => ({ complete: true, complete_at: { nba: "2026-12-06T23:00:00Z" }, drops: [drop], announcements: [], ...over })

async function page(): Promise<string> {
  return renderToStaticMarkup(await DropsPage())
}

beforeEach(() => {
  st.impl = async () => board()
  st.args = []
  ladder.keys = []
  ladder.result = null
})

describe("fetchDropsDefault", () => {
  it("a read that returned is ok, stamped when asked, and counted", async () => {
    const r = await fetchDropsDefault()
    expect(r.ok).toBe(true)
    expect(r.rowCount).toBe(1)
    expect(r.payload.board?.drops).toHaveLength(1)
    expect(r.payload.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  // 2026-12-26: the refresh job passes a longer wait for one slow read; a page's live read passes none.
  it("passes its options to the board builder as the LAST argument and changes nothing else", async () => {
    await fetchDropsDefault()
    await fetchDropsDefault({ asOfTimeoutMs: 20_000 })
    expect(st.args).toHaveLength(2)
    // the five arguments before it stay at their defaults (undefined), so `now`, the fetch, the manual drops
    // and the corrections are the builder's own
    expect(st.args[0].slice(1)).toEqual([undefined, undefined, undefined, undefined, {}])
    expect(st.args[1].slice(1)).toEqual([undefined, undefined, undefined, undefined, { asOfTimeoutMs: 20_000 }])
  })

  it("a calendar with an unread source is still ok — its disclosure travels in the payload", async () => {
    st.impl = async () => board({ complete: false, complete_at: { nba: "2026-12-06T23:00:00Z", candy: null } })
    const r = await fetchDropsDefault()
    expect(r.ok).toBe(true)
    expect(r.payload.board?.complete_at).toEqual({ nba: "2026-12-06T23:00:00Z", candy: null })
  })

  it("a read that THREW is not ok: never cached, no board, no stamp, reason kept", async () => {
    st.impl = async () => {
      throw new Error("pack_distributions: canceling statement due to statement timeout")
    }
    const r = await fetchDropsDefault()
    expect(r.ok).toBe(false)
    expect(r.payload.board).toBeNull()
    expect(r.payload.fetchedAt).toBeNull()
    expect(r.rowCount).toBeNull()
    expect(r.error).toContain("statement timeout")
  })

  it("is warmed by the cron on every tick", () => {
    const b = WARM_BOARDS.find((w) => w.key === "drops")
    expect(b).toBeTruthy()
    expect(b?.warmEveryMs).toBeUndefined()
  })
})

describe("/insights/drops renders each ladder source honestly", () => {
  it("reads through the ladder under the `drops` key", async () => {
    ladder.result = { payload: { board: board(), fetchedAt: "2026-12-06T23:00:00Z" }, source: "live" }
    await page()
    expect(ladder.keys).toEqual(["drops"])
  })

  it("live: the drop, its age, and no notice", async () => {
    ladder.result = { payload: { board: board(), fetchedAt: "2026-12-06T23:00:00Z" }, source: "live" }
    const html = await page()
    expect(html).toContain("Rookie Revelation")
    expect(html).toContain('dateTime="2026-12-06T23:00:00.000Z"')
    expect(html).not.toContain("rpc-ins-degraded")
  })

  it("stale-cache: the snapshot is served under its OWN age, never the render clock", async () => {
    ladder.result = { payload: { board: board(), fetchedAt: "2026-12-06T17:05:00Z" }, source: "stale-cache" }
    const html = await page()
    expect(html).toContain("Rookie Revelation")
    expect(html).toContain('dateTime="2026-12-06T17:05:00.000Z"')
  })

  it("a snapshot with no stamp renders no time — a missing age is never the render clock", async () => {
    ladder.result = { payload: { board: board() }, source: "stale-cache" }
    const html = await page()
    expect(html).toContain("Rookie Revelation")
    expect(html).not.toContain("dateTime=")
    expect(html).not.toContain("Updated")
  })

  it("live-degraded: the notice, no list, no stamp, and never the 'no drops' sentence", async () => {
    // Whatever rode along with the failed read is dropped.
    ladder.result = { payload: { board: board(), fetchedAt: "2026-12-06T23:00:00Z" }, source: "live-degraded" }
    const html = await page()
    expect(html).toContain("rpc-ins-degraded")
    expect(html).not.toContain("Rookie Revelation")
    expect(html).not.toContain("dateTime=")
    expect(html).not.toContain("No drop is open")
  })

  it("an unread source in a served board is still named", async () => {
    ladder.result = { payload: { board: board({ complete: false, complete_at: { nba: "2026-12-06T23:00:00Z", candy: null } }), fetchedAt: "2026-12-06T23:00:00Z" }, source: "fresh-cache" }
    const html = await page()
    expect(html).toContain("Not read this time")
    expect(html).toContain("Candy")
  })

  it("a genuinely empty week (read ok, zero drops) says so", async () => {
    ladder.result = { payload: { board: board({ drops: [] }), fetchedAt: "2026-12-06T23:00:00Z" }, source: "live" }
    const html = await page()
    expect(html).toContain("No drop is open or scheduled")
    expect(html).not.toContain("rpc-ins-degraded")
  })
})

// 2026-12-07 — Trevor: "We need the pack images and any other data points we know of". The card
// shows the calendar's own pack facts; a field the source lacks is left off (no stand-in art).
describe("/insights/drops cards carry the pack's art and facts", () => {
  const art = "https://assets.nbatopshot.com/misc/NBATS_2627_Origins_Box_front.png"
  it("renders the pack art, its size, tier and the publisher's contents line", async () => {
    const d = { ...drop, image_url: art, description: "6 packs and 26 Moments: a Box Topper", pack_type: "box", tier: "legendary", slots: 6 }
    ladder.result = { payload: { board: board({ drops: [d] }), fetchedAt: "2026-12-06T23:00:00Z" }, source: "live" }
    const html = await page()
    // Card-sized through our optimizer, never the 3–4 MB original.
    expect(html).toContain(`src="/_next/image?url=${encodeURIComponent(art)}&amp;w=640&amp;q=75"`)
    expect(html).not.toContain(`src="${art}"`)
    expect(html).toContain('alt="Rookie Revelation pack art"')
    expect(html).toContain(">6 packs<")
    expect(html).toContain(">Box<")
    expect(html).toContain(">Legendary<")
    expect(html).toContain("a Box Topper")
  })

  it("a drop with no art renders no image and no stand-in", async () => {
    ladder.result = { payload: { board: board({ drops: [{ ...drop, image_url: null }] }), fetchedAt: "2026-12-06T23:00:00Z" }, source: "live" }
    const html = await page()
    expect(html).not.toContain("<img")
    expect(html).not.toContain(`class="dr-art"`)
  })
})

describe("dropSizeLabel / dropTags", () => {
  const base = drop as unknown as DropsBoardItem
  it("names each collection's own unit and never invents a count", () => {
    expect(dropSizeLabel({ ...base, slots: 3 })).toBe("3 Moments")
    expect(dropSizeLabel({ ...base, slots: 19, pack_type: "case" })).toBe("19 packs")
    expect(dropSizeLabel({ ...base, collection: "panini_blockchain", slots: 1 })).toBe("1 Card")
    expect(dropSizeLabel({ ...base, slots: null })).toBeNull()
    expect(dropSizeLabel({ ...base, slots: 0 })).toBeNull()
  })
  it("tags Box/Case, the Dapper tier and Panini's sport; skips Pinnacle's edition-kind tier", () => {
    expect(dropTags({ ...base, pack_type: "case", tier: "ultimate" })).toEqual(["Case", "Ultimate"])
    expect(dropTags({ ...base, collection: "panini_blockchain", tier: null, sport: "ENTERTAINMENT" })).toEqual(["Entertainment"])
    expect(dropTags({ ...base, collection: "disney_pinnacle", tier: "open_edition" })).toEqual([])
  })
})

// 2026-12-07 second pass — pin art (captioned as pins, not pack art), Panini supply, Top Shot values,
// and a failed value read said out loud.
describe("/insights/drops second-pass card facts", () => {
  const live = (drops: unknown[], over: Record<string, unknown> = {}) => {
    ladder.result = { payload: { board: board({ drops, ...over }), fetchedAt: "2026-12-06T23:00:00Z" }, source: "live" }
  }
  it("a Pinnacle drop with no pack art shows its own set's pins, captioned, and the set size", async () => {
    live([{ ...drop, collection: "disney_pinnacle", title: "Gingerbread Vol.1", image_url: null, set_pins: 60, pin_art: [{ render_id: "OEV1-WPGB-BALL-S2", src: "/api/public/pinnacle-image/OEV1-WPGB-BALL-S2?v=thumb", chaser: true }] }])
    const html = await page()
    // The pin in the optimizer-friendly bare form, card-sized.
    expect(html).toContain(`src="/_next/image?url=${encodeURIComponent("/api/public/pinnacle-image/OEV1-WPGB-BALL-S2")}&amp;w=640&amp;q=75"`)
    expect(html).toContain("Pins from this set")
    expect(html).toContain("60 Pins in set")
    expect(html).not.toContain("pack art")
  })
  it("Panini supply reads as packs left of the total", async () => {
    live([{ ...drop, collection: "panini_blockchain", supply_left: 11550, supply_total: 21826 }])
    expect(await page()).toContain("11,550 of 21,826 left")
  })
  it("Top Shot values render as stated, with no verdict against retail", async () => {
    live([{ ...drop, ev: { sealed_value: 2.28, typical_pull: 0.51, as_of: "2026-12-06T22:00:00Z" } }])
    const html = await page()
    expect(html).toContain("Value still sealed")
    expect(html).toContain("≈ $2.28")
    expect(html).toContain("Typical pull")
    expect(html).toContain("≈ $0.51")
    expect(html).not.toMatch(/[+−]EV\b|\bpositive EV|\bworth buying|\bvs retail/i)
  })
  it("a failed value read is said; a successful one says nothing", async () => {
    live([drop], { ev_read_ok: false })
    expect(await page()).toContain("Some pack figures (values, supply or resale) were not loaded this time")
    live([drop], { ev_read_ok: true })
    expect(await page()).not.toContain("were not loaded this time")
  })
})

describe("/insights/drops box/case totals", () => {
  it("renders the pack page's two totals, and only the ones present", async () => {
    ladder.result = { payload: { board: board({ drops: [{ ...drop, pack_type: "box", container: { rip_ev: 312.4, sealed_value: null, packs: 6 } }] }), fetchedAt: "2026-12-06T23:00:00Z" }, source: "live" }
    const html = await page()
    expect(html).toContain("Rip EV · open all")
    expect(html).toContain("≈ $312")
    expect(html).not.toContain("Packs inside sell for")
  })
})

describe("/insights/drops Panini store link", () => {
  it("a Panini drop with no RPC page links Panini's own store page in a new tab", async () => {
    ladder.result = { payload: { board: board({ drops: [{ ...drop, collection: "panini_blockchain", page_live: false, store_url: "https://nft.paniniamerica.net/pack-2026_Panini_NFT_Prizm_The_Rolling_Stones_Packs" }] }), fetchedAt: "2026-12-06T23:00:00Z" }, source: "live" }
    const html = await page()
    expect(html).toContain('href="https://nft.paniniamerica.net/pack-2026_Panini_NFT_Prizm_The_Rolling_Stones_Packs"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).toContain("View on Panini")
  })
  it("a drop with neither a page nor a store link is not a link", async () => {
    ladder.result = { payload: { board: board({ drops: [{ ...drop, collection: "panini_blockchain", page_live: false }] }), fetchedAt: "2026-12-06T23:00:00Z" }, source: "live" }
    const html = await page()
    expect(html).not.toContain("View on Panini")
    expect(html).not.toMatch(/<a[^>]*class="dr-card/)
  })
})
