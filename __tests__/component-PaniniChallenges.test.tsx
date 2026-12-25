// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { renderToString } from "react-dom/server"
import { render, cleanup, fireEvent, screen, waitFor } from "@testing-library/react"

/** The Panini Challenges page. Held: four different states are never collapsed into "none"; a failed username check
 *  says the costs are full costs; the steps of one series sit together. */

vi.mock("next/link", () => ({ default: ({ children, href }: { children?: React.ReactNode; href?: string }) => <a href={href}>{children}</a> }))
import type React from "react"
import PaniniChallenges, { groupSteps } from "@/components/panini/PaniniChallenges"
import type { PaniniChallenge, PaniniChallengesRead } from "@/lib/panini/challenges"

const card = (id: string, ask: number | null, owned: number | null = null) => ({ external_id: id, player_name: `Player ${id}`, set_name: "S", parallel: "Silver", mint_cap: 25, thumbnail_url: null, product_name: "X", fmv_usd: 9, low_ask_usd: ask, owned })
const ch = (id: number, title: string, step: number | null, cards: PaniniChallenge["cards"], required = cards.length): PaniniChallenge => ({ id, title, step, steps: step ? 2 : null, cards_required: required, ends_at: "2026-12-28T15:00:00Z", cards })
const read = (over: Partial<PaniniChallengesRead> = {}): PaniniChallengesRead => ({
  read_at: "2026-12-25T02:10:00Z", username: null, source: null, username_seen: null,
  challenges: [
    ch(2, "2026 Panini NFT Prizm WNBA - Rainbow - Red Power - Jaquez", 2, [card("a", 30), card("b", null)]),
    ch(1, "2026 Panini NFT Prizm WNBA - Rainbow - Lime Green - Jaquez", 1, [card("a", 30)]),
    ch(3, "2026 Panini NFT Mangaverse Football - Colorize - Sehorn", null, [], 4),
  ], ...over,
})
let answer: () => Response
beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => answer())) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear() })
const show = (initial: PaniniChallengesRead | null, stale = false) => render(<PaniniChallenges collection="panini-blockchain" initial={initial} stale={stale} />)

describe("Panini Challenges", () => {
  it("prices what is on sale, counts what is not, and shows no cost for an unread card list", () => {
    show(read())
    expect(screen.getByTestId("panini-challenge-2").textContent).toContain("$30.00")
    expect(screen.getByTestId("panini-challenge-2").textContent).toContain("1 not for sale right now")
    const unread = screen.getByTestId("panini-challenge-3").textContent!
    expect(unread).toContain("no cost to show")
    expect(unread).not.toContain("$")
    // Steps of one series share a card, in order.
    expect(groupSteps(read().challenges).map((g) => g.map((c) => c.id))).toEqual([[1, 2], [3]])
    expect(document.body.textContent).toContain("7:00 AM PT")
  })
  it("keeps a series together when Panini folds the parallel into the subject, and two series of one product apart", () => {
    // The Rolling Stones titles as read 2026-12-24: they showed as four boxes, in the order 1, 4, 2, 3.
    const stones = (id: number, step: number, p: string) => ({ ...ch(id, `2026 Panini NFT Prizm The Rolling Stones - Rainbow - Ronnie Wood #8 Vertical ${p}`, step, []), steps: 4 })
    const list = [stones(1, 1, "Disco"), stones(4, 4, "Orange Wave"), stones(2, 2, "Red Mojo"), stones(3, 3, "Yellow Scope")]
    expect(groupSteps(list).map((g) => g.map((c) => c.id))).toEqual([[1, 2, 3, 4]])
    const two = ["Jaquez", "Clark"].flatMap((who, i) => [1, 2].map((step) => ch(10 * (i + 1) + step, `2026 Panini NFT Prizm WNBA - Rainbow - P${step} - ${who}`, step, [])))
    expect(groupSteps(two).map((g) => g.map((c) => c.id))).toEqual([[11, 12], [21, 22]])
  })
  it("failed, never read, old and none are four different messages", async () => {
    answer = () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } })
    show(null)
    await waitFor(() => expect(screen.getByTestId("panini-challenges-failed").textContent).toMatch(/Couldn.t load/))
    cleanup()
    show(read({ read_at: null, challenges: [] }))
    expect(screen.getByTestId("panini-challenges-unread")).toBeTruthy()
    expect(screen.queryByTestId("panini-challenges-none")).toBeNull()
    cleanup()
    show(read({ challenges: [] }), true)
    expect(screen.getByTestId("panini-challenges-stale").textContent).toContain("may be missing")
    expect(screen.queryByTestId("panini-challenges-none")).toBeNull()
    cleanup()
    show(read({ challenges: [] }))
    expect(screen.getByTestId("panini-challenges-none")).toBeTruthy()
  })
  it("a username shows what is still needed; a failed check says these are full costs and can be retried", async () => {
    answer = () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } })
    show(read())
    fireEvent.change(screen.getByLabelText(/what you still need/), { target: { value: "Bob" } })
    fireEvent.click(screen.getByRole("button", { name: "Check" }))
    await waitFor(() => expect(screen.getByTestId("panini-challenges-status").textContent).toContain("full costs"))
    expect(document.body.textContent).not.toMatch(/You have \d/)
    answer = () => new Response(JSON.stringify(read({ username: "bob", source: "seen", username_seen: true, challenges: [ch(2, "2026 Panini NFT Prizm WNBA - Rainbow - Red Power - Jaquez", 2, [card("a", 30, 1), card("b", 4, 0)])] })), { status: 200, headers: { "content-type": "application/json" } })
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(screen.getByTestId("panini-challenge-2").textContent).toContain("You have 1 of 2. $4.00 for the 1 on sale."))
    expect(screen.getByTestId("panini-challenges-status").textContent).toContain("may hold more")
    expect(document.body.textContent).toContain("You have it")
  })
  it("a malformed username is refused without a read", () => {
    show(read())
    fireEvent.change(screen.getByLabelText(/what you still need/), { target: { value: "a b;" } })
    fireEvent.click(screen.getByRole("button", { name: "Check" }))
    expect(screen.getByRole("alert").textContent).toContain("doesn't look like")
    expect(fetch).not.toHaveBeenCalled()
  })
})

// The page is cached for five minutes with whatever its server read returned (2026-12-25, see PaniniCrafting).
describe("a page cached without a challenges read asks again from the browser", () => {
  const ok = (r: PaniniChallengesRead) => () => new Response(JSON.stringify(r), { status: 200, headers: { "content-type": "application/json" } })
  const asked = () => (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]))
  it("asks once with no username, says it is loading and never says it failed, then shows the challenges", async () => {
    answer = ok(read())
    show(null)
    expect(screen.getByTestId("panini-challenges-loading")).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/Couldn.t load/)
    await waitFor(() => expect(document.body.textContent).toContain("Jaquez"))
    expect(asked()).toEqual(["/api/panini-challenges"])
    expect(screen.queryByTestId("panini-challenges-loading")).toBeNull()
    expect(screen.queryByTestId("panini-challenges-failed")).toBeNull()
    expect(screen.getByTestId("panini-challenges-status").textContent).toBe("")
  })
  // Asserted on the SERVER's HTML too: a mount effect corrects the state before jsdom looks, and the cached page is
  // what a visitor is handed first. It must not carry the failure as its answer.
  it("the cached page itself says loading, never that the read failed", () => {
    const html = renderToString(<PaniniChallenges collection="panini-blockchain" initial={null} stale={false} />)
    expect(html).toContain('data-testid="panini-challenges-loading"')
    expect(html).not.toMatch(/Couldn(.|&#x27;|&rsquo;)t load/)
    expect(html).not.toContain('role="alert"')
  })
  it("a server read is not asked for again", async () => {
    answer = ok(read())
    show(read())
    await new Promise((r) => setTimeout(r, 0))
    expect(asked()).toEqual([])
  })
  it("when the browser's read fails too it says so, and Try again asks again", async () => {
    answer = () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } })
    show(null)
    await waitFor(() => expect(screen.getByTestId("panini-challenges-failed")).toBeTruthy())
    answer = ok(read())
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(document.body.textContent).toContain("Jaquez"))
    expect(asked()).toEqual(["/api/panini-challenges", "/api/panini-challenges"])
  })
  it("an old read fetched by the browser says it is old: the server's flag describes the server's read only", async () => {
    answer = ok(read({ read_at: "2026-11-01T02:10:00Z", challenges: [] }))
    show(null, false)
    await waitFor(() => expect(screen.getByTestId("panini-challenges-stale")).toBeTruthy())
    expect(screen.queryByTestId("panini-challenges-none")).toBeNull()
  })
})
