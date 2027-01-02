// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent, waitFor } from "@testing-library/react"

// /insights/pinnacle-set-locks (2026-12-24), the wallet overlay. The priced board renders without a wallet; a wallet
// re-reads it. A failed check keeps the prices and says so; an unindexed wallet is unknown, never "holds none".
const session = { loading: false, degraded: false, walletAddr: null as string | null }
vi.mock("@/lib/hooks/useSessionOwner", () => ({ useSessionOwner: () => session }))
import PinnacleSetLocksBoard from "@/components/pinnacle/PinnacleSetLocksBoard"
import { shapeSetLocks, type LockCatalogPin, type LockEvent } from "@/lib/pinnacle/set-locks-view"

const NOW = Date.parse("2026-12-24T18:00:00Z")
const W = "0x0123456789abcdef"
const EVENT: LockEvent = {
  id: "t", title: "Holiday test", opens: "2026-12-23T20:00:00Z", closes: "2026-12-29T17:00:00Z", source: "https://x", verified_at: "2026-12-24",
  rewards: { early_access: "ea", collector_box: "box" },
  sets: [{ key: "A-B", set: "Set A Vol.1", variant: "Standard", designs: 2, earns: ["early_access"] }],
}
const pins: LockCatalogPin[] = [
  { render_id: "A-B-X-S2", set_name: "Studio • Set A Vol.1", variant: "Standard", floor_ask: 4 },
  { render_id: "A-B-Y-S2", set_name: "Studio • Set A Vol.1", variant: "Standard", floor_ask: 6 },
]
const shape = (o: Parameters<typeof shapeSetLocks>[2] = {}) => shapeSetLocks(pins, NOW, { events: [EVENT], ...o })
let answer: () => Response
let urls: string[]
beforeEach(() => {
  window.localStorage.clear()
  session.walletAddr = null
  urls = []
  globalThis.fetch = vi.fn(async (u: RequestInfo | URL) => { 
    // WalletReadNote asks the read record beside it: this wallet was read whole long ago.
    if (String(u).startsWith("/api/public/queue-wallet")) return { ok: true, json: async () => ({ now: "2027-01-02T00:00:00Z", reads: {}, unfinished: [] }) } as Response
    urls.push(String(u)); return answer() }) as typeof fetch
})
afterEach(cleanup)
const check = (v: string) => {
  fireEvent.change(screen.getByLabelText(/See which sets you hold/), { target: { value: v } })
  fireEvent.click(screen.getByRole("button", { name: "Check" }))
}

describe("PinnacleSetLocksBoard", () => {
  it("prices the set without a wallet and asks for no read", () => {
    render(<PinnacleSetLocksBoard initial={shape()} />)
    expect(screen.getAllByText("$10.00").length).toBeGreaterThan(0)
    expect(screen.queryByText("Your wallet")).toBeNull()
    expect(screen.getByText("No qualifying set is fully listed right now")).toBeTruthy() // no set earns the box
    expect(urls).toEqual([])
  })
  it("a pasted wallet shows what is held and what the rest costs; clearing it goes back", async () => {
    answer = () => Response.json(shape({ wallet: W, copies: new Map([["A-B-X-S2", 1]]) }))
    render(<PinnacleSetLocksBoard initial={shape()} />)
    check(W)
    await waitFor(() => expect(screen.getByText("1 of 2 held · $6.00 to finish")).toBeTruthy())
    expect(urls).toEqual([`/api/public/insights/pinnacle-set-locks?wallet=${W}`])
    fireEvent.click(screen.getByRole("button", { name: "Clear" }))
    expect(screen.queryByText("Your wallet")).toBeNull()
  })
  it("a bad address is refused before any read", () => {
    render(<PinnacleSetLocksBoard initial={shape()} />)
    check("trevor")
    expect(screen.getByRole("alert").textContent).toMatch(/0x followed by 16/)
    expect(urls).toEqual([])
  })
  it("a failed check keeps the prices, says so, and can be retried", async () => {
    answer = () => new Response("x", { status: 503 })
    render(<PinnacleSetLocksBoard initial={shape()} />)
    check(W)
    await waitFor(() => expect(screen.getByText(/couldn.t be checked right now/)).toBeTruthy())
    expect(screen.getAllByText("$10.00").length).toBeGreaterThan(0)
    answer = () => Response.json(shape({ wallet: W, copies: new Map([["A-B-X-S2", 1], ["A-B-Y-S2", 1]]) }))
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(screen.getByText("You hold this set")).toBeTruthy())
  })
  it("an unindexed wallet is said to be unindexed, with no wallet column", async () => {
    session.walletAddr = W
    answer = () => Response.json(shape({ wallet: W, copies: null }))
    render(<PinnacleSetLocksBoard initial={shape()} />)
    await waitFor(() => expect(screen.getByText(/hasn.t indexed any Pinnacle pins/)).toBeTruthy())
    expect(screen.getByText("Checking your wallet")).toBeTruthy()
    expect(screen.queryByText("Your wallet")).toBeNull()
  })
})
