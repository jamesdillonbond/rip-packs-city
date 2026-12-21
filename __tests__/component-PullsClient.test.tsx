// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup, screen, fireEvent } from "@testing-library/react"

// /insights/pulls (2026-12-20) — PullsClient + components/pulls/RipCard. Honesty pinned:
//   · a failed read says so ("not a week without rips"), never an empty feed;
//   · an unranked rip shows no rank and no "Top 100%"; no drop price → no multiple;
//   · a market-price multiple says "pack price now";
//   · an unnamed rip says the pulls aren't named yet (never a blank or a $0 hit);
//   · Pinnacle counts Pins; a long list shows 24 and a "Show all" button.

import PullsClient from "@/app/insights/pulls/PullsClient"
import RipCard from "@/components/pulls/RipCard"
import { EMPTY_PULLS_BOARD, type PullRow, type PullsBoard } from "@/lib/insights/pulls-board"

afterEach(cleanup)

const row = (o: Partial<PullRow> = {}): PullRow => ({
  source: "onchain", collection: "nba_top_shot", pack_nft_id: "1", dist_id: "9059", pack: "Origins Chance Hit", pack_image: null,
  price_usd: 6.64, price_kind: "market", opened_at: "2026-12-19T21:25:00Z", username: "Rigged", wallet: null, value_usd: 240.4,
  pulls: 3, pct: 1, drop_opens: 1881, mult: 36.2,
  hit: { name: "Cade Cunningham", set: "Mythic Motion", tier: "LEGENDARY", serial: 23, circ: 25, thumb: null, link_key: "296:9556", fmv_usd: 200 },
  ...o,
})

const board = (o: Partial<PullsBoard["lists"]> = {}): PullsBoard => ({
  computed_at: "2026-12-20T19:20:00Z",
  stats: {
    nba_top_shot: { rips_24h: 3181, rips_7d: 14711, value_7d_usd: 111028.83, best_usd: 701.4 },
    disney_pinnacle: { rips_24h: 268, rips_7d: 1736, value_7d_usd: 12835.2, best_usd: 294.3 },
  },
  lists: { latest: [], biggest: [], best_24h: [], best_roi: [], ...o },
  panini: null,
})

describe("RipCard", () => {
  it("renders the hit, value, rank with its denominator, the market multiple and the opener", () => {
    render(<RipCard r={row()} />)
    expect(screen.getByText("Cade Cunningham").closest("a")?.getAttribute("href")).toBe("/nba-top-shot/edition/296%3A9556")
    expect(screen.getByText("$240.40")).toBeTruthy()
    expect(screen.getByText(/Top 1% of 1,881 rips/)).toBeTruthy()
    expect(screen.getByText(/36× the \$6.64 pack price now/)).toBeTruthy()
    expect(screen.getByText("Rigged")).toBeTruthy()
    expect(screen.getByText("See the rip ›").getAttribute("href")).toBe("/insights/pulls/nba-top-shot/1")
    expect(screen.getByText("Origins Chance Hit").getAttribute("href")).toBe("/nba-top-shot/pack/dist/9059")
  })
  it("an unranked, unpriced, unnamed Pinnacle rip claims nothing it doesn't know", () => {
    const { container } = render(
      <RipCard r={row({ collection: "disney_pinnacle", pct: null, drop_opens: 12, mult: null, price_usd: null, price_kind: null, hit: null, pulls: 1, username: null, wallet: null })} />,
    )
    const text = container.textContent ?? ""
    expect(text).not.toMatch(/Top \d+%/)
    expect(text).not.toMatch(/×/)
    expect(text).toContain("Pulls not named yet")
    expect(text).toContain("1 Pin")
    expect(text).toContain("A collector")
  })
})

describe("PullsClient · Panini section", () => {
  const hit = (i: number) => ({
    name: `Card ${i}`, set: "Base Mosaic Gold", product: "2022 Panini NFT Mosaic", tier: "LEGENDARY", circ: 10, pulled: 1,
    fmv_usd: 100 + i, since: "2026-12-09T12:19:51Z", seen: "2026-12-18T00:01:35Z", thumb: null, link_key: `packcard-${i}`,
  })
  it("absent block renders no Panini section (never a zero week)", () => {
    render(<PullsClient initialBoard={board()} initialFetchedAt={null} />)
    expect(screen.queryByTestId("panini-pulls")).toBeNull()
  })
  it("shows the window, links the edition, names no opener, and caps a long list at 12", () => {
    const b = { ...board(), panini: { cards_7d: 37004, editions_7d: 6525, value_7d_usd: 81063.42, hits: Array.from({ length: 15 }, (_, i) => hit(i)) } }
    render(<PullsClient initialBoard={b} initialFetchedAt={null} />)
    const sec = screen.getByTestId("panini-pulls")
    const text = sec.textContent ?? ""
    expect(text).toContain("37,004")
    expect(text).toContain("Pulled Dec 9 – Dec 17")
    expect(text).not.toMatch(/opened by|A collector/i)
    expect(sec.querySelectorAll("a[href^='/panini-blockchain/edition/']").length).toBe(12)
    fireEvent.click(screen.getByText("Show all 15"))
    expect(sec.querySelectorAll("a[href^='/panini-blockchain/edition/']").length).toBe(15)
  })
  it("an empty Panini week says so in words", () => {
    const b = { ...board(), panini: { cards_7d: 0, editions_7d: 0, value_7d_usd: 0, hits: [] } }
    render(<PullsClient initialBoard={b} initialFetchedAt={null} />)
    expect(screen.getByTestId("panini-pulls").textContent).toContain("No valued Panini cards were seen pulled")
  })
})

describe("PullsClient", () => {
  it("a failed read says so — never an empty feed", () => {
    render(<PullsClient initialBoard={EMPTY_PULLS_BOARD} initialFetchedAt={null} initialFailed />)
    expect(screen.getByRole("alert").textContent).toMatch(/loading problem, not a week without rips/)
    expect(screen.queryByText(/No rips on this list/)).toBeNull()
  })
  it("shows the totals, switches lists and collections locally, and says when a list is empty", () => {
    render(<PullsClient initialBoard={board({ latest: [row()], biggest: [row({ pack_nft_id: "2", collection: "disney_pinnacle", hit: null, pct: null })] })} initialFetchedAt="x" />)
    expect(screen.getByText("16,447")).toBeTruthy()
    expect(screen.getByText("$701.40")).toBeTruthy()
    expect(screen.getByText("Cade Cunningham")).toBeTruthy()
    fireEvent.click(screen.getByRole("tab", { name: "Biggest this week" }))
    expect(screen.getByText("Pulls not named yet")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Top Shot" }))
    expect(screen.getByText(/No rips on this list for Top Shot in the last 7 days/)).toBeTruthy()
    fireEvent.click(screen.getByRole("tab", { name: "Best today" }))
    expect(screen.getByText(/in the last 24 hours/)).toBeTruthy()
  })
  it("Best ROI sorts by multiple of the pack price, highest first", () => {
    render(<PullsClient initialBoard={board({ best_roi: [
      row({ pack_nft_id: "a", mult: 4, hit: { ...row().hit!, name: "Low Mult" } }),
      row({ pack_nft_id: "b", mult: 75.4, value_usd: 127.43, hit: { ...row().hit!, name: "High Mult" } }),
    ] })} initialFetchedAt="x" />)
    fireEvent.click(screen.getByRole("tab", { name: "Best ROI" }))
    const names = screen.getAllByText(/Mult$/).map((n) => n.textContent)
    expect(names).toEqual(["High Mult", "Low Mult"])
    expect(screen.getByText(/multiples of the pack price/)).toBeTruthy()
  })
  it("caps a long list at 24 with a Show all button", () => {
    const many = Array.from({ length: 30 }, (_, i) => row({ pack_nft_id: String(i), opened_at: `2026-12-19T${String(i % 24).padStart(2, "0")}:00:00Z` }))
    render(<PullsClient initialBoard={board({ latest: many })} initialFetchedAt="x" />)
    expect(screen.getAllByText("See the rip ›")).toHaveLength(24)
    fireEvent.click(screen.getByRole("button", { name: "Show all 30" }))
    expect(screen.getAllByText("See the rip ›")).toHaveLength(30)
    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }))
    expect(screen.getAllByText("See the rip ›")).toHaveLength(24)
  })
})
