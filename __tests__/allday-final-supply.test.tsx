// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"
import { readFileSync } from "node:fs"

// 2026-12-11: NFL All Day is a closed catalogue (Dapper ended issuance 2026-05-13). The site never said so.
// The Market Cap tile (overview + every All Day entity page) now states it, and names All Day's issuer-held
// figure for what it is (badge_editions.hidden_in_packs = Moments still sealed in packs). The concierge
// carries the same sentence. Planted-defect checks: drop the tile branch → the "Supply is final" assertion
// reds; reword the Burned sub back to "still with the issuer" for All Day → the second test reds.

import { MarketCapTileBody } from "@/components/entity/MarketCapTile"
import { ALLDAY_FINAL_SUPPLY_NOTE, ALLDAY_ISSUANCE_ENDED_ISO, isAllDaySlug } from "@/lib/allday-final-supply"
import type { MarketCapEntityRow } from "@/lib/insights/market-cap-board"

afterEach(cleanup)

const ALLDAY: MarketCapEntityRow = {
  collection_slug: "nfl_all_day", group_label: "Aaron Rodgers",
  editions: 1, editions_supply_known: 1, editions_priced: 1,
  minted: 10000, burned: 1086, issuer_held: 482, collector_held: 8432,
  mcap_usd: 1200, mcap_high_conf_usd: 1200, mcap_minted_usd: 1500,
  mcap_rank: 3, groups_ranked: 5000, mcap_usd_7d_ago: null, refreshed_at: "2026-12-11T12:00:00Z",
}

describe("All Day final-supply framing", () => {
  it("states the closed catalogue on an All Day tile and nowhere else", () => {
    const a = render(<MarketCapTileBody row={ALLDAY} group="edition" />).container.textContent ?? ""
    expect(a).toContain("Supply is final")
    expect(a).toContain("May 13, 2026")
    cleanup()
    const ts = render(<MarketCapTileBody row={{ ...ALLDAY, collection_slug: "nba_top_shot" }} group="edition" />).container.textContent ?? ""
    expect(ts).not.toContain("Supply is final")
  })

  it("calls All Day's issuer-held figure sealed packs, not issuer stock", () => {
    const t = render(<MarketCapTileBody row={ALLDAY} group="edition" />).container.textContent ?? ""
    expect(t).toContain("482 still sealed in packs")
    expect(t).not.toContain("482 still with the issuer")
  })

  it("never claims collector-held supply can only fall (packs still open)", () => {
    expect(ALLDAY_FINAL_SUPPLY_NOTE).not.toMatch(/collector-held[^.]*only (fall|shrink)/i)
    expect(ALLDAY_FINAL_SUPPLY_NOTE).toMatch(/sealed in packs/)
  })

  it("matches both slug vocabularies and only All Day", () => {
    expect(isAllDaySlug("nfl_all_day")).toBe(true)
    expect(isAllDaySlug("nfl-all-day")).toBe(true)
    expect(isAllDaySlug("nba_top_shot")).toBe(false)
    expect(isAllDaySlug(null)).toBe(false)
    expect(ALLDAY_ISSUANCE_ENDED_ISO).toBe("2026-05-13")
  })

  it("the concierge prompt carries the closed-catalogue line", () => {
    const src = readFileSync("app/api/support-chat/route.ts", "utf8")
    expect(src).toContain("${ALLDAY_FINAL_SUPPLY_CONCIERGE}")
    // 2026-12-11 "Keep going": the allday_supply board is offered and routed.
    expect(src).toContain('if (toolInput.board === "allday_supply") {')
    expect(src).toMatch(/"allday_scarcity", "allday_supply", "topshot_pack_market"/)
    expect(src).toMatch(/import \{ ALLDAY_FINAL_SUPPLY_CONCIERGE[^}]*\} from "@\/lib\/allday-final-supply"/)
  })
})
