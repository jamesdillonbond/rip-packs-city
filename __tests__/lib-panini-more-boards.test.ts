import { describe, it, expect } from "vitest"
import {
  fetchPaniniMoreBoards,
  PANINI_BOARD_LIMIT,
  OFFER_SPREAD_MIN_ASK,
  HOLDER_MIN_COPIES,
  HOLDER_STACKED_SHARE,
  HOLDER_CORNERED_SHARE,
  readDealsAll,
  DEALS_ALL_MV_MAX_AGE_MS,
} from "@/lib/insights/panini-more-boards"

/**
 * The Panini more-boards snapshot. Stated as absences: a failed board read is
 * flagged (never an empty list), a payload missing any board is never cached
 * (`ok:false`), no Panini username leaves the fetcher, and a full page says it
 * is capped.
 */

type Res = { data?: unknown; error?: unknown; count?: number | null }
function db(over: Record<string, Res> = {}) {
  const selects: Record<string, string[]> = {}
  const orders: Record<string, string[]> = {}
  const eqs: Record<string, string[]> = {}
  const base: Record<string, Res> = {
    panini_deal_board: { data: [{ sku: "a", deal_basis: "fmv_and_recent_sales" }] },
    panini_deal_board_all: { data: [{ sku: "a", deal_basis: "fmv_and_recent_sales", sport: "Soccer" }, { sku: "b", deal_basis: "fmv_and_recent_sales", sport: "Football" }] },
    panini_pack_ev_board: { data: [{ pack_type: "hobby" }] },
    panini_special_serials_board: { data: [{ sku: "s" }], count: 10 },
    panini_player_board: { data: [{ player_name: "P" }] },
    panini_coverage_summary: { data: [{ total_editions: 5094, pct_trustworthy: 35.1 }] },
    mv_panini_holder_concentration: { data: [{ external_id: "packcard-1", top1_share: 0.4, top3_share: 0.6 }], count: 7 },
    mv_panini_offer_spread: { data: [{ external_id: "packcard-2", ask_usd: 21, best_offer_usd: 19, offer_pct_of_ask: 90.5 }], count: 4575 },
    mv_panini_floor_movers: { data: [{ external_id: "packcard-3", direction: "rise", change_pct: 12.5, ask_then_usd: 8, ask_now_usd: 9 }], count: 382 },
    editions: { data: [{ id: "e3", external_id: "packcard-3" }, { id: "e9", external_id: "packcard-9" }] },
    edition_fmv_current: { data: [{ edition_id: "e3", fmv_usd: 10 }, { edition_id: "e9", fmv_usd: 10 }] },
    mv_panini_rookie_board: { data: [{ player_name: "Victor Wembanyama", volume_30d_usd: 21934 }], count: 1917 },
    mv_panini_scarcer_for_less: { data: [{ external_id: "packcard-1_2_3_4", gap_usd: 240 }], count: 1292 },
    ...over,
  }
  return {
    selects,
    eqs,
    orders,
    from(table: string) {
      const b: any = {
        select: (cols: string, opts?: { head?: boolean }) => {
          ;(selects[table] ??= []).push(cols)
          if (opts?.head && base[`${table}:head`]) b.key = `${table}:head`
          return b
        },
        eq: (col: string, v: unknown) => {
          ;(eqs[table] ??= []).push(`${col}=${String(v)}`)
          return b
        },
        in: (col: string, v: unknown[]) => {
          ;(eqs[table] ??= []).push(`${col} in ${v.join("|")}`)
          return b
        },
        gte: (col: string, v: unknown) => {
          ;(eqs[table] ??= []).push(`${col}>=${String(v)}`)
          return b
        },
        order: (col: string) => {
          ;(orders[table] ??= []).push(col)
          return b
        },
        limit: () => b,
        then: (resolve: any) => resolve({ data: null, error: null, count: null, ...base[b.key ?? table] }),
      }
      return b
    },
  }
}

describe("fetchPaniniMoreBoards", () => {
  it("orders sale-backed deals FIRST so the cap can only cut FMV-only rows (2026-09-25)", async () => {
    const d = db() as any
    await fetchPaniniMoreBoards(d)
    expect(d.orders.panini_deal_board?.[0]).toBe("deal_basis")
    // ...and the enum's string order puts the sale-backed basis first.
    expect(["fmv_only_no_recent_sales", "fmv_and_recent_sales"].sort()[0]).toBe("fmv_and_recent_sales")
  })


  // 2026-10-26: both deal boards are the same view body; fired together they raced for the same cold
  // pages and BOTH hit the 30 s statement timeout. The WC read must not START until the all-product
  // read has finished.
  it("starts the WC deal read only after the all-product deal read has finished", async () => {
    const d = db() as any
    const started: string[] = []
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const from0 = d.from.bind(d)
    d.from = (table: string) => {
      started.push(table)
      const b = from0(table)
      if (table === "panini_deal_board_all") {
        const then0 = b.then
        b.then = (resolve: any, reject: any) => gate.then(() => then0(resolve, reject))
      }
      return b
    }
    const p = fetchPaniniMoreBoards(d)
    await new Promise((r) => setTimeout(r, 0))
    expect(started).toContain("panini_deal_board_all")
    expect(started).not.toContain("panini_deal_board")
    release()
    const r = await p
    expect(started.indexOf("panini_deal_board")).toBeGreaterThan(started.indexOf("panini_deal_board_all"))
    expect(r.ok).toBe(true)
  })

  it("assembles all four boards + coverage and is cacheable when every read succeeds", async () => {
    const r = await fetchPaniniMoreBoards(db())
    expect(r.ok).toBe(true)
    expect(r.payload.deals).toHaveLength(1)
    expect(r.payload.packs).toHaveLength(1)
    expect(r.payload.specials).toHaveLength(1)
    expect(r.payload.players).toHaveLength(1)
    expect(r.payload.coverage).toMatchObject({ pct_trustworthy: 35.1 })
    expect(r.payload.deals_error).toBe(false)
  })

  it("a FAILED board is flagged, not an empty list — and the payload is NOT cached", async () => {
    const r = await fetchPaniniMoreBoards(db({ panini_deal_board: { data: null, error: { message: "57014" } } }))
    expect(r.payload.deals).toBeNull()
    expect(r.payload.deals_error).toBe(true)
    expect(r.ok).toBe(false)
    expect(r.error).toContain("panini_deal_board")
    // The other boards still arrive for the live render.
    expect(r.payload.packs).toHaveLength(1)
  })

  it("never selects a Panini username", async () => {
    const d = db()
    await fetchPaniniMoreBoards(d)
    for (const cols of Object.values(d.selects).flat()) expect(cols).not.toMatch(/\bowner\b/)
  })

  it("a full page says it is capped", async () => {
    const full = Array.from({ length: PANINI_BOARD_LIMIT }, (_, i) => ({ sku: String(i) }))
    const r = await fetchPaniniMoreBoards(db({ panini_deal_board: { data: full } }))
    expect(r.payload.deals_capped).toBe(true)
  })
})

// Multi-product (2026-09-28): panini_pack_ev_board now also carries packs the model does not price.
// This snapshot feeds the WC Pack EV board, so it must read only modeled rows — by the view's own
// discriminator — AND on the WC product since 2026-09-30, when a second product (2420, 2026 Prizm
// WNBA) got a model: ev_modeled=true alone would put a WNBA pack on this WC board.
describe("fetchPaniniMoreBoards — pack EV rows are the modeled product's only", () => {
  it("carries the all-product deal board (with product + sport) beside the WC one, sale-backed first", async () => {
    const d = db() as any
    const r = await fetchPaniniMoreBoards(d)
    const p = r.payload as any
    expect(p.deals).toHaveLength(1)
    expect(p.deals_all.map((x: any) => x.sport)).toEqual(["Soccer", "Football"])
    expect(p.deals_all_error).toBe(false)
    expect(d.selects.panini_deal_board_all[0]).toContain("product_name")
    expect(d.selects.panini_deal_board_all[0]).toContain("sport")
    expect(d.orders.panini_deal_board_all?.[0]).toBe("deal_basis")
  })

  it("a failed all-product deal read is flagged (not 'no deals') and the payload is not cached", async () => {
    const d = db({ panini_deal_board_all: { data: null, error: { message: "timeout" } } }) as any
    const r = await fetchPaniniMoreBoards(d)
    expect((r.payload as any).deals_all).toBeNull()
    expect((r.payload as any).deals_all_error).toBe(true)
    expect(r.ok).toBe(false)
  })

  it("filters the pack board on ev_modeled=true AND the WC product AND the Hobby/FOTL types", async () => {
    const d = db()
    await fetchPaniniMoreBoards(d as any)
    // 2026-10-10: a WC secondary pack priced from its guaranteed contents (1043) is ev_modeled too;
    // the type keeps it off this Hobby/FOTL-legs tab.
    expect(d.eqs.panini_pack_ev_board).toEqual(["ev_modeled=true", "product_set_id=2332", "pack_type in hobby|fotl"])
  })
})


// Holders (2026-10-21, ripz.one "Chokehold" parity): the MV holds counts only, so no handle can leave;
// shares are shown only over a complete census with enough owned copies; a failed read is flagged.
describe("fetchPaniniMoreBoards — holders", () => {
  it("reads only complete-census editions with >= HOLDER_MIN_COPIES owned, biggest single holder first", async () => {
    const d = db() as any
    const r = await fetchPaniniMoreBoards(d)
    const p = r.payload as any
    expect(p.holders).toHaveLength(1)
    expect(p.holders_error).toBe(false)
    expect(d.eqs.mv_panini_holder_concentration).toEqual(
      expect.arrayContaining(["census_complete=true", `owned_copies>=${HOLDER_MIN_COPIES}`]),
    )
    expect(d.orders.mv_panini_holder_concentration?.[0]).toBe("top1_share")
    expect(p.holders_eligible).toBe(7)
    expect(p.holders_stacked).toBe(7)
    expect(p.holders_cornered).toBe(7)
  })

  it("the stacked / cornered counts use the exported thresholds", async () => {
    const d = db() as any
    await fetchPaniniMoreBoards(d)
    expect(d.eqs.mv_panini_holder_concentration).toEqual(
      expect.arrayContaining([`top1_share>=${HOLDER_STACKED_SHARE}`, `top3_share>=${HOLDER_CORNERED_SHARE}`]),
    )
  })

  it("never selects a holder handle from the concentration view", async () => {
    const d = db() as any
    await fetchPaniniMoreBoards(d)
    for (const cols of d.selects.mv_panini_holder_concentration ?? []) expect(cols).not.toMatch(/\bowner\b/)
  })

  it("a failed holders read is flagged, not 'none', and the payload is not cached", async () => {
    const r = await fetchPaniniMoreBoards(db({ mv_panini_holder_concentration: { data: null, error: { message: "has not been populated" } } }))
    expect((r.payload as any).holders).toBeNull()
    expect((r.payload as any).holders_error).toBe(true)
    expect(r.ok).toBe(false)
  })
})

describe("fetchPaniniMoreBoards — Bid vs Floor (2026-10-25)", () => {
  it("reads the floor-copy view, tightest first, asks under the minimum left out", async () => {
    const d = db() as any
    const r = await fetchPaniniMoreBoards(d)
    expect(r.ok).toBe(true)
    expect(d.orders.mv_panini_offer_spread?.[0]).toBe("offer_pct_of_ask")
    expect(d.eqs.mv_panini_offer_spread).toContain(`ask_usd>=${OFFER_SPREAD_MIN_ASK}`)
    expect(r.payload.offer_spread).toHaveLength(1)
    expect(r.payload.offer_spread_error).toBe(false)
    expect(r.payload.offer_spread_total).toBe(4575)
  })
  it("a failed spread read is flagged, never an empty board, and the payload is not cached", async () => {
    const r = await fetchPaniniMoreBoards(db({ mv_panini_offer_spread: { data: null, error: { message: "boom" } } }))
    expect(r.payload.offer_spread).toBeNull()
    expect(r.payload.offer_spread_error).toBe(true)
    expect(r.ok).toBe(false)
  })
  it("selects no owner column", async () => {
    const d = db() as any
    await fetchPaniniMoreBoards(d)
    expect((d.selects.mv_panini_offer_spread ?? []).join(",")).not.toMatch(/owner/)
  })
})

describe("fetchPaniniMoreBoards — Bid vs Floor 'more floors' claim follows the exact count (2026-10-27)", () => {
  const full = Array.from({ length: PANINI_BOARD_LIMIT }, (_, i) => ({ external_id: `packcard-${i}`, ask_usd: 21, best_offer_usd: 19, offer_pct_of_ask: 90 }))
  it("exactly PANINI_BOARD_LIMIT qualifying floors is NOT 'more'", async () => {
    const r = await fetchPaniniMoreBoards(db({ mv_panini_offer_spread: { data: full, count: PANINI_BOARD_LIMIT } }))
    expect(r.payload.offer_spread_capped).toBe(false)
  })
  it("CONTROL: a count above the page says 'more'", async () => {
    const r = await fetchPaniniMoreBoards(db({ mv_panini_offer_spread: { data: full, count: PANINI_BOARD_LIMIT + 1 } }))
    expect(r.payload.offer_spread_capped).toBe(true)
  })
})

describe("fetchPaniniMoreBoards — Floor movers · 7 days (2026-11-04)", () => {
  const rows = [{ external_id: "packcard-9", direction: "rise", ask_then_usd: 10, ask_now_usd: 15, change_pct: 50, window_complete: true }]
  it("reads rises biggest-first and falls biggest-first from the daily MV, each capped, with exact totals", async () => {
    const d = db({ mv_panini_floor_movers: { data: rows, count: 382 } }) as any
    const r = await fetchPaniniMoreBoards(d)
    expect(r.ok).toBe(true)
    expect(d.eqs.mv_panini_floor_movers).toEqual(expect.arrayContaining(["direction=rise", "direction=fall"]))
    expect(d.orders.mv_panini_floor_movers?.[0]).toBe("change_pct")
    expect(r.payload.floor_rises).toHaveLength(1)
    expect(r.payload.floor_falls).toHaveLength(1)
    expect(r.payload.floor_movers_error).toBe(false)
    expect(r.payload.floor_rises_total).toBe(382)
    expect(r.payload.floor_falls_total).toBe(382)
  })
  it("lists only moves whose two asks are both within 5x the edition's price (2026-12-29)", async () => {
    const mk = (id: string, then: number, now: number) => ({ external_id: id, direction: "rise", ask_then_usd: then, ask_now_usd: now })
    const r = await fetchPaniniMoreBoards(db({
      mv_panini_floor_movers: { data: [mk("joke-now", 100, 61000), mk("joke-then", 12000, 5), mk("no-price", 5, 10), mk("zero", 5, 10), mk("edge", 10, 50), mk("real", 10, 15)], count: 730 },
      editions: { data: ["joke-now", "joke-then", "no-price", "zero", "edge", "real"].map((x) => ({ id: `e-${x}`, external_id: x })) },
      edition_fmv_current: { data: [["joke-now", "30"], ["joke-then", 3], ["no-price", null], ["zero", 0], ["edge", 10], ["real", 10]].map(([x, f]) => ({ edition_id: `e-${x}`, fmv_usd: f })) },
    }))
    expect((r.payload.floor_rises as { external_id: string }[]).map((x) => x.external_id)).toEqual(["edge", "real"])
    expect(r.payload.floor_rises_total).toBe(730)
  })
  it.each(["editions", "edition_fmv_current"])("a failed %s read fails the movers list, never shows it unfiltered", async (table) => {
    const r = await fetchPaniniMoreBoards(db({ mv_panini_floor_movers: { data: rows, count: 382 }, [table]: { data: null, error: { message: "boom" } } }))
    expect(r.payload.floor_rises).toBeNull()
    expect(r.payload.floor_movers_error).toBe(true)
    expect(r.ok).toBe(false)
  })
  it("a failed movers read is flagged — both lists null, never an empty board — and the payload is not cached", async () => {
    const r = await fetchPaniniMoreBoards(db({ mv_panini_floor_movers: { data: null, error: { message: "has not been populated" } } }))
    expect(r.payload.floor_rises).toBeNull()
    expect(r.payload.floor_falls).toBeNull()
    expect(r.payload.floor_movers_error).toBe(true)
    expect(r.ok).toBe(false)
  })
  it("a failed LIST read alone (counts fine) still keeps the payload out of the cache", async () => {
    const r = await fetchPaniniMoreBoards(db({
      mv_panini_floor_movers: { data: null, error: { message: "boom" } },
      "mv_panini_floor_movers:head": { data: null, error: null, count: 382 },
    }))
    expect(r.payload.floor_movers_error).toBe(true)
    expect(r.ok).toBe(false)
  })
  it("an ok empty read is two empty lists, not a failure", async () => {
    const r = await fetchPaniniMoreBoards(db({ mv_panini_floor_movers: { data: [], count: 0 } }))
    expect(r.payload.floor_rises).toEqual([])
    expect(r.payload.floor_movers_error).toBe(false)
    expect(r.ok).toBe(true)
  })
  it("selects no owner column", async () => {
    const d = db({ mv_panini_floor_movers: { data: rows, count: 1 } }) as any
    await fetchPaniniMoreBoards(d)
    expect((d.selects.mv_panini_floor_movers ?? []).join(",")).not.toMatch(/owner/)
  })

  it("reads the rookie board busiest first, capped, with the exact player count (2026-11-23)", async () => {
    const d = db()
    const r = await fetchPaniniMoreBoards(d as any)
    const p = r.payload as any
    expect(p.rookies).toHaveLength(1)
    expect(p.rookies_error).toBe(false)
    expect(p.rookies_total).toBe(1917)
    expect(d.orders["mv_panini_rookie_board"]?.slice(0, 3)).toEqual(["volume_30d_usd", "fmv_total_usd", "player_name"])
    expect(r.ok).toBe(true)
  })
  it("a failed rookie read is flagged — never an empty board — and the payload is not cached", async () => {
    const r = await fetchPaniniMoreBoards(db({ mv_panini_rookie_board: { data: null, error: { message: "timeout" } } }) as any)
    const p = r.payload as any
    expect(p.rookies).toBeNull()
    expect(p.rookies_error).toBe(true)
    expect(r.ok).toBe(false)
  })

  it("reads Scarcer for less biggest gap first, capped, with the exact row count (2026-11-23)", async () => {
    const d = db()
    const r = await fetchPaniniMoreBoards(d as any)
    const p = r.payload as any
    expect(p.scarcer).toHaveLength(1)
    expect(p.scarcer_error).toBe(false)
    expect(p.scarcer_total).toBe(1292)
    expect(d.orders["mv_panini_scarcer_for_less"]?.slice(0, 2)).toEqual(["gap_usd", "external_id"])
    expect(r.ok).toBe(true)
  })
  it("a failed Scarcer for less read is flagged — never an empty board — and the payload is not cached", async () => {
    const r = await fetchPaniniMoreBoards(db({ mv_panini_scarcer_for_less: { data: null, error: { message: "timeout" } } }) as any)
    const p = r.payload as any
    expect(p.scarcer).toBeNull()
    expect(p.scarcer_error).toBe(true)
    expect(r.ok).toBe(false)
  })
})

// 2026-12-18 (20261219031651): the all-product deals come from mv_panini_deal_board_all only
// while it is fresh. Stated as absences: a stale, empty or failing copy is never served (the
// live view is read instead), and the copy's refreshed_at never leaks into a row.
describe("readDealsAll — materialized copy, live fallback", () => {
  const NOW = Date.parse("2026-12-19T03:30:00Z")
  const fresh = new Date(NOW - 5 * 60 * 1000).toISOString()
  const stale = new Date(NOW - DEALS_ALL_MV_MAX_AGE_MS - 60 * 1000).toISOString()
  const mvRow = (at: string) => ({ sku: "mv1", deal_basis: "fmv_and_recent_sales", sport: "Soccer", refreshed_at: at })

  it("serves a fresh copy and does not read the live view", async () => {
    const d = db({ mv_panini_deal_board_all: { data: [mvRow(fresh)] } }) as any
    const r = await readDealsAll(d, NOW)
    expect(r.error).toBeNull()
    expect(r.rows?.map((x) => x.sku)).toEqual(["mv1"])
    expect(r.rows?.[0]).not.toHaveProperty("refreshed_at")
    expect(d.selects.panini_deal_board_all).toBeUndefined()
    expect(d.orders.mv_panini_deal_board_all?.[0]).toBe("deal_basis")
  })

  for (const [label, res] of [
    ["is older than the ceiling", { data: [mvRow(stale)] }],
    ["has a row with no refreshed_at", { data: [mvRow(fresh), { sku: "x" }] }],
    ["is empty (cannot date itself)", { data: [] }],
    ["errors", { data: null, error: { message: "has not been populated" } }],
  ] as const) {
    it(`reads the live view, never the copy, when the copy ${label}`, async () => {
      const d = db({ mv_panini_deal_board_all: res as any }) as any
      const r = await readDealsAll(d, NOW)
      expect(r.rows?.map((x) => x.sku)).toEqual(["a", "b"])
      expect(r.rows?.some((x) => x.sku === "mv1")).toBe(false)
      expect(d.selects.panini_deal_board_all?.[0]).toContain("sport")
    })
  }

  it("a live-view failure after a stale copy is still a failed read, not the stale rows", async () => {
    const d = db({
      mv_panini_deal_board_all: { data: [mvRow(stale)] },
      panini_deal_board_all: { data: null, error: { message: "timeout" } },
    }) as any
    const r = await readDealsAll(d, NOW)
    expect(r.rows).toBeNull()
    expect(r.error).toContain("timeout")
  })
})
