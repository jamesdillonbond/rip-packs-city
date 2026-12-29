// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import type React from "react"
import { render, cleanup, fireEvent } from "@testing-library/react"
vi.mock("next/link", () => ({ default: ({ children, href, ...rest }: any) => <a href={href} {...rest}>{children}</a> }))

import PaniniBoardsTabs, { type PaniniBoardsPayload } from "@/app/insights/panini-squeeze/PaniniBoardsTabs"

afterEach(cleanup)

const base: PaniniBoardsPayload = {
  deals: [
    { sku: "fmv-only", player_name: "Lamine Yamal", parallel: "Zebra", tier: "LEGENDARY", serial_number: 4, mint_cap: 5, ask_usd: 12000, best_offer_usd: null, last_sale_usd: null, fmv_usd: 17500, discount_pct: 31, est_profit_usd: 5500, special_flag: null, ask_confirmed_at: "2026-09-25T13:24:00Z", recent_sales_median_usd: null, recent_sales_n: 0, deal_basis: "fmv_only_no_recent_sales" },
    { sku: "backed", player_name: "Pedri", parallel: "Silver", tier: "RARE", serial_number: 9, mint_cap: 99, ask_usd: 40, best_offer_usd: null, last_sale_usd: 60, fmv_usd: 70, discount_pct: 43, est_profit_usd: 30, special_flag: null, ask_confirmed_at: "2026-09-25T13:24:00Z", recent_sales_median_usd: 62, recent_sales_n: 3, deal_basis: "fmv_and_recent_sales" },
  ],
  deals_error: false,
  packs: [],
  packs_error: false,
  specials: [],
  specials_error: false,
  players: [],
  players_error: false,
  coverage: { total_editions: 5094, pct_trustworthy: 35.1 },
}

describe("PaniniBoardsTabs", () => {
  it("discloses the coverage gap above the boards", () => {
    const { container } = render(<PaniniBoardsTabs data={base} degraded={null} />)
    expect(container.textContent).toContain("A floor, not a census")
    expect(container.textContent).toContain("35.1%")
  })

  it("leads with SALE-backed deals; an FMV-only deal follows and says no sale backs it", () => {
    const { container } = render(<PaniniBoardsTabs data={base} degraded={null} />)
    const rows = Array.from(container.querySelectorAll("tbody tr")).map((r) => r.textContent ?? "")
    expect(rows[0]).toContain("Pedri")
    expect(rows[1]).toContain("Lamine Yamal")
    expect(rows[1]).toContain("none in 30 days")
  })

  it("a failed board says it failed, never 'none'", () => {
    const { container } = render(<PaniniBoardsTabs data={{ ...base, deals: null, deals_error: true }} degraded={null} />)
    expect(container.textContent).toContain("couldn't load")
    expect(container.textContent).not.toContain("No listed card is priced")
  })

  it("no payload at all renders a failure, not four empty boards", () => {
    const { container } = render(<PaniniBoardsTabs data={null} degraded={null} />)
    expect(container.textContent).toContain("couldn't load")
  })

  it("the player tab warns that its value columns can rest on asks", () => {
    const { container, getByText } = render(
      <PaniniBoardsTabs data={{ ...base, players: [{ player_name: "A", editions: 3, chases: 1, rookie_editions: 0, sealed_in_packs: 5, top_fmv_usd: 500000, catalog_fmv_usd: 502873, sealed_fmv_exposure_usd: 10, avg_rip_pct: 89 }] }} degraded={null} />,
    )
    fireEvent.click(getByText("Players"))
    expect(container.textContent).toMatch(/comes from asks/)
  })

  it("the holders tab counts collectors, never names them, and labels the grip", () => {
    const holder = { external_id: "packcard-x", product_set_id: 2332, player_name: "Pedri", set_name: "Base Prizms", parallel: "Gold", tier: "LEGENDARY", mint_cap: 10, owned_copies: 10, unopened_copies: 0, burnt_copies: 0, holders: 3, top1_copies: 6, top3_copies: 10, top1_share: 0.6, top3_share: 1, computed_at: "2026-10-21T12:29:00Z" };
    const { container, getByText } = render(
      <PaniniBoardsTabs data={{ ...base, holders: [holder], holders_error: false, holders_eligible: 100, holders_stacked: 12, holders_cornered: 9 }} degraded={null} />,
    );
    fireEvent.click(getByText("Holders"));
    expect(container.textContent).toContain("Stacked · Cornered");
    expect(container.textContent).toContain("60%");
    expect(container.textContent).toContain("Of 100 such editions, 12 are stacked and 9 are cornered.");
    expect(container.textContent).toContain("never named");
  });

  it("names a set once when its parallel is the same string (live data: 'Kaboom' / 'Kaboom')", () => {
    const holder = { external_id: "packcard-k", product_set_id: 1574, player_name: "LeBron James", set_name: "Kaboom", parallel: "Kaboom", tier: null, mint_cap: 25, owned_copies: 15, unopened_copies: 0, burnt_copies: 10, holders: 1, top1_copies: 15, top3_copies: 15, top1_share: 1, top3_share: 1, computed_at: "2026-10-21T15:14:00Z" };
    const { container, getByText } = render(<PaniniBoardsTabs data={{ ...base, holders: [holder], holders_error: false }} degraded={null} />);
    fireEvent.click(getByText("Holders"));
    expect(container.textContent).toContain("Kaboom /25");
    expect(container.textContent).not.toContain("Kaboom · Kaboom");
  });

  it("a failed holders read says it failed, not 'none'", () => {
    const { container, getByText } = render(<PaniniBoardsTabs data={{ ...base, holders: null, holders_error: true }} degraded={null} />);
    fireEvent.click(getByText("Holders"));
    expect(container.textContent).toContain("couldn't load");
    expect(container.textContent).not.toContain("No edition with a complete serial read");
  });
});

describe("PaniniBoardsTabs — Bid vs Floor (2026-10-25)", () => {
  const row = { external_id: "packcard-1_2_3_4", player_name: "Cade Cunningham", set_name: "Base Prizms Dragon Year", parallel: "Base Prizms Dragon Year", mint_cap: 25, product_name: "2024-25 Panini NFT Prizm Basketball", sport: "Basketball", floor_serial: 5, ask_usd: 21, best_offer_usd: 19, offers_on_copy: 2, offer_pct_of_ask: 90.5, spread_usd: 2, seen_at: "2026-10-25T20:00:00Z", fmv_usd: 22, computed_at: "2026-10-26T05:12:00Z" };
  it("says the offer is on the same copy, links the edition, and states N of M", () => {
    const { container, getByText } = render(<PaniniBoardsTabs data={{ ...base, offer_spread: [row], offer_spread_error: false, offer_spread_total: 4575, offer_spread_tight: 64 }} degraded={null} />);
    fireEvent.click(getByText("Bid vs Floor"));
    expect(container.textContent).toContain("that same copy");
    expect(container.textContent).toContain("4,575 floors carry an offer; on 64");
    expect(container.querySelector('a[href="/panini-blockchain/edition/packcard-1_2_3_4"]')).not.toBeNull();
    expect(container.textContent).toContain("#5/25");
    expect(container.textContent).toContain("90.5%");
    expect(container.textContent).toContain("2 offers");
  });
  it("a failed read says it failed — never 'no offer'", () => {
    const { container, getByText } = render(<PaniniBoardsTabs data={{ ...base, offer_spread: null, offer_spread_error: true }} degraded={null} />);
    fireEvent.click(getByText("Bid vs Floor"));
    expect(container.textContent).toContain("couldn't load");
    expect(container.textContent).not.toMatch(/carries an offer right now/);
  });
  it("an ok empty read says none carries an offer, and shows no FMV tier", () => {
    const { container, getByText } = render(<PaniniBoardsTabs data={{ ...base, offer_spread: [], offer_spread_error: false }} degraded={null} />);
    fireEvent.click(getByText("Bid vs Floor"));
    expect(container.textContent).toContain("carries an offer right now");
    expect(container.textContent).not.toMatch(/\b(HIGH|MEDIUM|LOW|ASK_ONLY)\b/);
  });
});

describe("PaniniBoardsTabs — Floor movers · 7 days (2026-11-04)", () => {
  const mk = (id: string, dir: "rise" | "fall", then: number, now: number, pct: number, complete = true) => ({
    external_id: id, player_name: `P ${id}`, set_name: "Base Prizms", parallel: "Gold", mint_cap: 10, product_name: "2024-25 Panini NFT Prizm Basketball", sport: "Basketball",
    ask_then_usd: then, ask_now_usd: now, listed_now: 3, change_usd: now - then, change_pct: pct, direction: dir,
    day_then: "2026-10-28", day_now: "2026-11-04", window_complete: complete, computed_at: "2026-11-04T12:11:00Z",
  })
  const open = (data: PaniniBoardsPayload) => {
    const r = render(<PaniniBoardsTabs data={data} degraded={null} />)
    fireEvent.click(r.getByText("Floor movers · 7 days"))
    return r.container
  }
  it("shows rises and falls with ask then vs now, links the edition, and says what is left out", () => {
    const c = open({ ...base, floor_rises: [mk("packcard-r", "rise", 10, 15, 50)], floor_falls: [mk("packcard-f", "fall", 20, 16, -20)], floor_movers_error: false, floor_rises_total: 382, floor_falls_total: 1006 })
    const t = c.textContent!
    expect(t).toContain("Ask Oct 28")
    expect(t).toContain("Ask Nov 4")
    expect(t).toContain("+50.0%")
    expect(t).toContain("-20.0%")
    expect(t).toContain("1 shown · 382 floors rose in all")
    expect(t).toContain("more than 5 times RPC")
    expect(t).toContain("left the board")
    expect(t).toContain("Asks under $5")
    expect(t).toContain("one high ask is all that is left")
    expect(c.querySelector('a[href="/panini-blockchain/edition/packcard-r"]')).not.toBeNull()
    expect(t).not.toMatch(/missed a day/)
    expect(t).not.toMatch(/\b(HIGH|MEDIUM|LOW|ASK_ONLY)\b/)
  })
  it("a failed read says it failed — never 'no edition moved'", () => {
    const t = open({ ...base, floor_rises: null, floor_falls: null, floor_movers_error: true }).textContent!
    expect(t).toContain("couldn't load")
    expect(t).not.toMatch(/has moved over the last 7 days/)
    expect(t).not.toMatch(/Rises/)
  })
  it("a payload predating the lane (no movers fields) reads as a failed read, not as no moves", () => {
    const t = open(base).textContent!
    expect(t).toContain("couldn't load")
    expect(t).not.toMatch(/has moved over the last 7 days/)
  })
  it("an ok empty read says nothing moved", () => {
    const t = open({ ...base, floor_rises: [], floor_falls: [], floor_movers_error: false }).textContent!
    expect(t).toContain("has moved over the last 7 days")
    expect(t).not.toContain("couldn't load")
  })
  it("floors moved but none passed the price cut: says that, never 'nothing moved'", () => {
    const t = open({ ...base, floor_rises: [], floor_falls: [], floor_movers_error: false, floor_rises_total: 730, floor_falls_total: 0 }).textContent!
    expect(t).toContain("730 floors rose, none with both asks near RPC's price")
    expect(t).toContain("No floor fell")
    expect(t).not.toContain("has moved over the last 7 days")
  })
  it("a window with a missed lane day says so", () => {
    const t = open({ ...base, floor_rises: [mk("packcard-r", "rise", 10, 15, 50, false)], floor_falls: [], floor_movers_error: false }).textContent!
    expect(t).toMatch(/missed a day of ask readings/)
    expect(t).toContain("No floor fell")
  })

  it("Rookie cards tab (2026-11-23): links player + edition pages, never sums an unpriced player as $0, says the lag", () => {
    const data: PaniniBoardsPayload = {
      ...base,
      rookies_total: 1917,
      rookies: [
        { player_name: "Victor Wembanyama", sport: "Basketball", rc_editions: 112, rc_products: 6, priced_editions: 100, fmv_total_usd: 91937.53, cheapest_ask_usd: 78, cheapest_ask_external_id: "packcard-9_1_1_1", sales_30d: 49, volume_30d_usd: 21934, newest_sale_at: null, top_external_id: "packcard-9_2_2_1", top_set_name: "Kaboom", top_fmv_usd: 9000, computed_at: "2026-11-24T03:42:00Z" },
        { player_name: "Unpriced Rookie", sport: null, rc_editions: 2, rc_products: 1, priced_editions: 0, fmv_total_usd: null, cheapest_ask_usd: null, cheapest_ask_external_id: null, sales_30d: 0, volume_30d_usd: 0, newest_sale_at: null, top_external_id: null, top_set_name: null, top_fmv_usd: null, computed_at: "2026-11-24T03:42:00Z" },
      ],
    }
    const { container, getByText } = render(<PaniniBoardsTabs data={data} degraded={null} />)
    fireEvent.click(getByText("Rookie cards"))
    expect(container.querySelector('a[href="/panini-blockchain/player/victor-wembanyama"]')).not.toBeNull()
    expect(container.querySelector('a[href="/panini-blockchain/edition/packcard-9_1_1_1"]')).not.toBeNull()
    expect(container.textContent).toContain("Top 2 of 1,917 players")
    expect(container.textContent).toContain("(100 priced)")
    const unpriced = Array.from(container.querySelectorAll("tbody tr")).find((r) => r.textContent?.includes("Unpriced Rookie"))?.textContent ?? ""
    expect(unpriced).toContain("no FMV yet")
    expect(unpriced).toContain("none listed")
    expect(container.textContent).toContain("a few days late")
  })
  it("Rookie cards tab: a failed read is a failed read, not an empty board", () => {
    const { container, getByText } = render(<PaniniBoardsTabs data={{ ...base, rookies: null, rookies_error: true }} degraded={null} />)
    fireEvent.click(getByText("Rookie cards"))
    expect(container.textContent).toContain("Rookie cards couldn't load right now")
  })

  it("Scarcer for less tab (2026-11-23): links both printings, shows the scarcer one's own sales, never a verdict", () => {
    const data: PaniniBoardsPayload = {
      ...base,
      scarcer_total: 1292,
      scarcer: [
        { external_id: "packcard-1_2_3_9", player_name: "Victor Wembanyama", set_name: "Base Prizms Pulsar", mint_cap: 235, product_name: "2023-24 Panini NFT Prizm Basketball", sport: "Basketball", low_ask_usd: 275, own_sales_90d: 8, own_median_90d_usd: 280, common_external_id: "packcard-1_2_4_9", common_set_name: "Base", common_mint_cap: 424, common_sales_90d: 23, common_median_90d_usd: 515, gap_usd: 240, gap_pct: 46.6, computed_at: "2026-11-24T06:46:00Z" },
        { external_id: "packcard-1_5_6_7", player_name: "No Sales", set_name: "Gold", mint_cap: 10, product_name: null, sport: null, low_ask_usd: 5, own_sales_90d: 0, own_median_90d_usd: null, common_external_id: "packcard-1_5_7_7", common_set_name: "Silver", common_mint_cap: 49, common_sales_90d: 3, common_median_90d_usd: 9, gap_usd: 4, gap_pct: 44.4, computed_at: "2026-11-24T06:46:00Z" },
      ],
    }
    const { container, getByText } = render(<PaniniBoardsTabs data={data} degraded={null} />)
    fireEvent.click(getByText("Scarcer for less"))
    expect(container.querySelector('a[href="/panini-blockchain/edition/packcard-1_2_3_9"]')).not.toBeNull()
    expect(container.querySelector('a[href="/panini-blockchain/edition/packcard-1_2_4_9"]')).not.toBeNull()
    expect(container.textContent).toContain("Base Prizms Pulsar /235")
    expect(container.textContent).toContain("Biggest 2 of 1,292 gaps")
    expect(container.textContent).toContain("8 · median $280")
    expect(container.textContent).toContain("$240 (47%)")
    const noSales = Array.from(container.querySelectorAll("tbody tr")).find((r) => r.textContent?.includes("No Sales"))?.textContent ?? ""
    expect(noSales).toContain("no sales")
    expect(noSales).not.toContain("$0")
    // a list to look at, never a buy call or FMV/confidence vocabulary
    expect(container.textContent ?? "").not.toMatch(/\bbuy\b|underpriced|\bFMV\b|confidence/i)
  })
  it("Scarcer for less tab: a failed read is a failed read; a pre-board snapshot is 'next refresh'", () => {
    const failed = render(<PaniniBoardsTabs data={{ ...base, scarcer: null, scarcer_error: true }} degraded={null} />)
    fireEvent.click(failed.getByText("Scarcer for less"))
    expect(failed.container.textContent).toContain("Scarcer for less couldn't load right now")
    cleanup()
    const stale = render(<PaniniBoardsTabs data={base} degraded={null} />)
    fireEvent.click(stale.getByText("Scarcer for less"))
    expect(stale.container.textContent).toContain("next hourly refresh")
    expect(stale.container.textContent).not.toContain("couldn't load")
  })

  it("Rookie cards tab: a snapshot cached before the board existed is 'next refresh', not a failed read", () => {
    const { container, getByText } = render(<PaniniBoardsTabs data={base} degraded={null} />)
    fireEvent.click(getByText("Rookie cards"))
    expect(container.textContent).toContain("next hourly refresh")
    expect(container.textContent).not.toContain("Rookie cards couldn't load")
  })
})
