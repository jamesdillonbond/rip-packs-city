// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent, waitFor } from "@testing-library/react"

// "Your spares" on /insights/pinnacle-burns (2026-12-24). A failed check says so; an unindexed wallet is unknown, never
// "no spares"; the pins with no price and the pins RPC cannot name are said, not dropped.
const session = { loading: false, degraded: false, walletAddr: null as string | null }
vi.mock("@/lib/hooks/useSessionOwner", () => ({ useSessionOwner: () => session }))
import PinnacleSpares, { burnedLine } from "@/components/pinnacle/PinnacleSpares"
import type { PinnacleSpares as Spares, SparePin } from "@/lib/pinnacle/spares"

const W = "0x0123456789abcdef"
const pin = (o: Partial<SparePin>): SparePin => ({ render_id: "A", character_name: "Goofy", set_name: "Set A", variant: "Standard", edition_type: "Open Edition", copies: 3, spares: 2, fmv_usd: 1.5, ask_usd: 1, ...o })
const goofy = pin({})
const stitch = pin({ render_id: "B", character_name: "Stitch", spares: 1, fmv_usd: 40, ask_usd: null })
const data = (o: Partial<Spares> = {}): Spares => ({
  wallet: W, wallet_indexed: true, pins_held: 1200, pins_unnamed: 1, pins_allowed: 900, spares: 3, spare_designs: 2, spares_fmv_usd: 43,
  spares_unpriced: 0, spares_at_2_or_less: 2, burned: null, cheapest: [goofy, stitch], most_valuable: [stitch, goofy], ...o,
})
let answer: () => Response
let urls: string[]
beforeEach(() => {
  window.localStorage.clear()
  session.walletAddr = null
  urls = []
  answer = () => Response.json(data())
  globalThis.fetch = vi.fn(async (u: RequestInfo | URL) => {
    // WalletReadNote asks the read record beside it: this wallet was read whole long ago.
    if (String(u).startsWith("/api/public/queue-wallet")) return { ok: true, json: async () => ({ now: "2027-01-02T00:00:00Z", reads: {}, unfinished: [] }) } as Response
    urls.push(String(u))
    return answer()
  }) as typeof fetch
})
afterEach(cleanup)
const check = (v: string) => {
  fireEvent.change(screen.getByLabelText(/Your Dapper wallet/), { target: { value: v } })
  fireEvent.click(screen.getByRole("button", { name: "Check" }))
}
const body = () => screen.getByTestId("pinnacle-spares").textContent ?? ""
const names = () => screen.getAllByRole("link").map((a) => a.textContent)

describe("PinnacleSpares", () => {
  it("asks for no read until there is a wallet, and refuses a bad address", () => {
    render(<PinnacleSpares />)
    check("trevor")
    expect(screen.getByRole("alert").textContent).toMatch(/0x followed by 16/)
    expect(urls).toEqual([])
  })
  it("a pasted wallet lists the cheapest spares, then the most valuable; clearing goes back", async () => {
    render(<PinnacleSpares />)
    check(W)
    await waitFor(() => expect(body()).toMatch(/3 spares across 2 designs, out of 1,200 pins/))
    expect(urls).toEqual([`/api/public/insights/pinnacle-spares?wallet=${W}`])
    expect(body()).toMatch(/2 of them are worth \$2 or less/)
    expect(body()).toMatch(/hasn’t identified 1 pin in this wallet yet, so it isn’t counted/)
    expect(body()).toMatch(/none listed/)
    expect(body()).toMatch(/can’t see which of your pins are locked/)
    expect(names()).toEqual(["Goofy", "Stitch"])
    fireEvent.click(screen.getByRole("button", { name: "Most valuable" }))
    expect(names()).toEqual(["Stitch", "Goofy"])
    fireEvent.click(screen.getByRole("button", { name: "Clear" }))
    expect(screen.queryByRole("table")).toBeNull()
  })
  it("a signed-in collector's own wallet is checked without typing", async () => {
    session.walletAddr = W
    render(<PinnacleSpares />)
    await waitFor(() => expect(names()).toEqual(["Goofy", "Stitch"]))
    expect(body()).toMatch(/Checking your wallet/)
  })
  it("an unindexed wallet is unknown, never no spares", async () => {
    answer = () => Response.json(data({ wallet_indexed: false, spares: 0, cheapest: [], most_valuable: [] }))
    render(<PinnacleSpares />)
    check(W)
    await waitFor(() => expect(body()).toMatch(/hasn’t indexed any Pinnacle pins/))
    expect(body()).not.toMatch(/No spares/)
  })
  it("an indexed wallet with one of each says so", async () => {
    answer = () => Response.json(data({ pins_held: 39, pins_unnamed: 0, pins_allowed: 9, spares: 0, spare_designs: 0, cheapest: [], most_valuable: [] }))
    render(<PinnacleSpares />)
    check(W)
    await waitFor(() => expect(body()).toMatch(/No spares: of the 39 pins RPC has indexed here, 9 can be recast/))
  })
  it("what the wallet burned is said even when RPC has not indexed it", async () => {
    const burned = { pins: 1014, designs: 52, first_at: "2026-12-18T22:06:16Z", last_at: "2026-12-25T05:09:37Z", fmv_usd: 1061, unpriced: 0, bought: 32, spent_usd: 32 }
    answer = () => Response.json(data({ wallet_indexed: false, spares: 0, cheapest: [], most_valuable: [], burned }))
    render(<PinnacleSpares />)
    check(W)
    await waitFor(() => expect(screen.getByTestId("wallet-burns").textContent).toBe("This wallet has burned 1,014 pins since Dec 18, worth about $1,061 at today’s FMV. RPC has a purchase by this wallet for 32 of them: $32.00 in all."))
    expect(burnedLine({ ...burned, pins: 1, unpriced: 1, fmv_usd: 0, bought: 0, spent_usd: 0 })).toBe("This wallet has burned 1 pin since Dec 18.")
    expect(burnedLine({ ...burned, pins: 1, bought: 1, spent_usd: 2 })).toMatch(/purchase by this wallet for it: \$2\.00 in all/)
  })
  it("a failed check says so and can be retried", async () => {
    answer = () => new Response("{}", { status: 503 })
    render(<PinnacleSpares />)
    check(W)
    await waitFor(() => expect(body()).toMatch(/couldn’t be checked right now/))
    answer = () => Response.json(data())
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(names()).toEqual(["Goofy", "Stitch"]))
  })
})
