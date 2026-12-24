// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, fireEvent, waitFor } from "@testing-library/react"

// GlobalSearch — the site's first catalog search bar.
//
// The assertions that matter are the honesty ones: a failed search must render
// DIFFERENTLY from an empty one (otherwise a database blink tells the user
// their moment doesn't exist), and the empty state must state what is
// searchable rather than implying the catalog is complete.

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))

import GlobalSearch from "@/components/search/GlobalSearch"

let response: { ok: boolean; body: any }
let urls: string[]

beforeEach(() => {
  push.mockReset()
  urls = []
  response = { ok: true, body: { results: [], meta: {} } }
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      urls.push(url)
      return Promise.resolve({ ok: response.ok, status: response.ok ? 200 : 503, json: async () => response.body } as Response)
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const hit = (over: Partial<any> = {}) => ({
  kind: "player",
  label: "Damian Lillard",
  sublabel: null,
  href: "/nba-top-shot/player/damian-lillard",
  collection: "nba-top-shot",
  collectionName: "NBA Top Shot",
  thumbnailUrl: null,
  editionCount: 65,
  ...over,
})

function type(input: HTMLElement, value: string) {
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value } })
}

describe("GlobalSearch", () => {
  it("one character opens a hint, not a dead box: search starts at 2 characters and the panel says so (2026-12-23)", async () => {
    const { container } = render(<GlobalSearch />)
    const input = container.querySelector("input")!
    type(input, "a")
    expect(container.textContent).toContain("Type one more character to search.")
    // The hint is not a result list, and it goes as soon as there is something to search.
    expect(container.querySelector('[role="listbox"]')).toBeNull()
    type(input, "")
    expect(container.textContent).not.toContain("Type one more character")
    type(input, "ab")
    expect(container.textContent).not.toContain("Type one more character")
  })

  it("does not query the API for a query under 2 characters", async () => {
    const { container } = render(<GlobalSearch />)
    type(container.querySelector("input")!, "a")
    await new Promise((r) => setTimeout(r, 260))
    expect(urls).toHaveLength(0)
  })

  it("renders results and navigates on click", async () => {
    response = { ok: true, body: { results: [hit()], meta: {} } }
    const { container, findByText } = render(<GlobalSearch />)
    type(container.querySelector("input")!, "lillard")
    expect(await findByText("Damian Lillard")).toBeTruthy()
    fireEvent.click(container.querySelector('[role="option"]')!)
    await waitFor(() => expect(push).toHaveBeenCalledWith("/nba-top-shot/player/damian-lillard"))
  })

  it("labels a closest-matches answer (meta.fuzzy) so a typo is never presented as an exact hit", async () => {
    response = { ok: true, body: { results: [hit()], meta: { fuzzy: { from: "lilard", matched: ["Damian Lillard"] } } } }
    const { container, findByText, queryByTestId } = render(<GlobalSearch />)
    type(container.querySelector("input")!, "lilard")
    expect(await findByText("Damian Lillard")).toBeTruthy()
    expect(queryByTestId("search-fuzzy-note")?.textContent).toContain("No exact match for “lilard”")
    // 2026-11-07 review: the disclosure must REACH a screen reader — announced,
    // never aria-hidden, and outside the listbox (which may own only options).
    const note = queryByTestId("search-fuzzy-note")!
    expect(note.closest("[aria-hidden='true']")).toBeNull()
    expect(note.closest("[role='listbox']")).toBeNull()
    expect(note.getAttribute("role")).toBe("status")
    // and an ordinary answer carries no such note
    response = { ok: true, body: { results: [hit()], meta: {} } }
    type(container.querySelector("input")!, "lillard")
    await findByText("Damian Lillard")
    await waitFor(() => expect(queryByTestId("search-fuzzy-note")).toBeNull())
  })

  it("shows an UNAVAILABLE message on failure — never 'no matches'", async () => {
    // The whole point: a 503 must not be indistinguishable from an empty result.
    response = { ok: false, body: {} }
    const { container, findByText } = render(<GlobalSearch />)
    type(container.querySelector("input")!, "lillard")
    expect(await findByText(/Search is unavailable right now/)).toBeTruthy()
    expect(container.textContent).not.toMatch(/No matches/)
  })

  it("renders the API's LIVE coverage note when nothing matches", async () => {
    // Descriptions ARE searched now, so the old hardcoded "descriptions aren't
    // in the catalog" copy would be a FALSE statement. The disclosure has to
    // come from the API's measured note, not a fixed string that goes stale on
    // the next backfill.
    response = {
      ok: true,
      body: {
        results: [],
        meta: { note: "Descriptions cover only part of the catalog — nba_top_shot 44.6% (5885/13197)" },
      },
    }
    const { container, findByText } = render(<GlobalSearch />)
    type(container.querySelector("input")!, "buzzer beater")
    expect(await findByText(/No matches for/)).toBeTruthy()
    await waitFor(() => expect(container.textContent).toMatch(/44\.6%/))
    expect(container.textContent).toMatch(/only part of the catalog/)
  })

  it("falls back to a generic capability line when the API sends no note", async () => {
    response = { ok: true, body: { results: [], meta: {} } }
    const { container, findByText } = render(<GlobalSearch />)
    type(container.querySelector("input")!, "zzzz")
    expect(await findByText(/No matches for/)).toBeTruthy()
    expect(container.textContent).toMatch(/moment descriptions/i)
  })

  it("navigates with arrow keys and Enter", async () => {
    response = {
      ok: true,
      body: { results: [hit(), hit({ label: "Lillard Set", href: "/nba-top-shot/set/lillard-set", kind: "set" })], meta: {} },
    }
    const { container, findByText } = render(<GlobalSearch />)
    const input = container.querySelector("input")!
    type(input, "lillard")
    await findByText("Damian Lillard")
    fireEvent.keyDown(input, { key: "ArrowDown" })
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(push).toHaveBeenCalledWith("/nba-top-shot/set/lillard-set"))
  })

  it("is a combobox: expanded with results, aria-activedescendant follows the arrow keys (2026-11-07)", async () => {
    response = {
      ok: true,
      body: { results: [hit(), hit({ label: "Lillard Set", href: "/nba-top-shot/set/lillard-set", kind: "set" })], meta: {} },
    }
    const { container, findByText } = render(<GlobalSearch />)
    const input = container.querySelector("input")!
    expect(input.getAttribute("role")).toBe("combobox")
    expect(input.getAttribute("aria-expanded")).toBe("false")
    type(input, "lillard")
    await findByText("Damian Lillard")
    expect(input.getAttribute("aria-expanded")).toBe("true")
    const listbox = container.querySelector('[role="listbox"]')!
    expect(input.getAttribute("aria-controls")).toBe(listbox.id)
    const first = input.getAttribute("aria-activedescendant")!
    expect(document.getElementById(first)?.textContent).toContain("Damian Lillard")
    fireEvent.keyDown(input, { key: "ArrowDown" })
    const second = input.getAttribute("aria-activedescendant")!
    expect(second).not.toBe(first)
    expect(document.getElementById(second)?.textContent).toContain("Lillard Set")
    expect(document.getElementById(second)?.getAttribute("aria-selected")).toBe("true")
  })

  it("clamps arrow navigation at both ends of the list", async () => {
    response = { ok: true, body: { results: [hit()], meta: {} } }
    const { container, findByText } = render(<GlobalSearch />)
    const input = container.querySelector("input")!
    type(input, "lillard")
    await findByText("Damian Lillard")
    fireEvent.keyDown(input, { key: "ArrowUp" })
    fireEvent.keyDown(input, { key: "ArrowDown" })
    fireEvent.keyDown(input, { key: "ArrowDown" })
    fireEvent.keyDown(input, { key: "Enter" })
    // Only one result exists, so every clamp lands on it.
    await waitFor(() => expect(push).toHaveBeenCalledWith("/nba-top-shot/player/damian-lillard"))
  })

  it("closes the panel on Escape", async () => {
    response = { ok: true, body: { results: [hit()], meta: {} } }
    const { container, findByText } = render(<GlobalSearch />)
    const input = container.querySelector("input")!
    type(input, "lillard")
    await findByText("Damian Lillard")
    fireEvent.keyDown(input, { key: "Escape" })
    await waitFor(() => expect(container.querySelector('[role="option"]')).toBeNull())
  })

  it("debounces — one request per settled query, not one per keystroke", async () => {
    const { container } = render(<GlobalSearch />)
    const input = container.querySelector("input")!
    type(input, "li")
    type(input, "lil")
    type(input, "lill")
    await new Promise((r) => setTimeout(r, 300))
    expect(urls).toHaveLength(1)
    expect(urls[0]).toContain("q=lill")
  })

  it("url-encodes the query", async () => {
    const { container } = render(<GlobalSearch />)
    type(container.querySelector("input")!, "trail blazers")
    await waitFor(() => expect(urls[0]).toContain("q=trail%20blazers"))
  })

  it("renders a thumbnail when the hit has one", async () => {
    response = { ok: true, body: { results: [hit({ thumbnailUrl: "https://example.test/a.png" })], meta: {} } }
    const { container, findByText } = render(<GlobalSearch />)
    type(container.querySelector("input")!, "lillard")
    await findByText("Damian Lillard")
    expect(container.querySelector("img")?.getAttribute("src")).toBe("https://example.test/a.png")
  })

  it("labels a Pinnacle player as CHARACTER", async () => {
    response = {
      ok: true,
      body: { results: [hit({ label: "Mickey Mouse", collection: "disney-pinnacle", collectionName: "Disney Pinnacle" })], meta: {} },
    }
    const { container, findByText } = render(<GlobalSearch />)
    type(container.querySelector("input")!, "mickey")
    await findByText("Mickey Mouse")
    expect(container.textContent).toContain("CHARACTER")
  })
})

// 2026-12-15 deep audit F-1: a wallet pasted into the header box dead-ended at
// "No matches for 0x…" — the catalog holds no wallet rows. A supported address
// must offer the wallet page first, never conclude there is nothing.
describe("GlobalSearch — the result panel stays on a phone's screen (2026-12-24)", () => {
  // jsdom has no layout, so the box's position and the screen width are supplied; the
  // real-browser check is e2e/mobile-layout.spec.ts ("header search results").
  function withLayout(boxRight: number, viewportWidth: number) {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, top: 0, left: boxRight - 143, right: boxRight, bottom: 32, width: 143, height: 32, toJSON: () => ({}),
    } as DOMRect)
    const width = vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(viewportWidth)
    return () => { rect.mockRestore(); width.mockRestore() }
  }

  it("slides the panel right when the search box ends mid-screen, for results and for the one-character hint", async () => {
    const restore = withLayout(208, 390)
    try {
      response = { ok: true, body: { results: [hit()], meta: {} } }
      const { getByLabelText, getByTestId, findByText } = render(<GlobalSearch />)
      const input = getByLabelText("Search the catalog")
      type(input, "d")
      expect(getByTestId("rpc-gs-panel").style.right).toBe("-166px")
      type(input, "dame")
      await findByText("Damian Lillard")
      expect(getByTestId("rpc-gs-panel").style.right).toBe("-166px")
      expect(getByTestId("rpc-gs-panel").style.left).toBe("auto")
    } finally {
      restore()
    }
  })

  it("leaves the panel where it was on a desktop header (no-change control)", async () => {
    const restore = withLayout(900, 1280)
    try {
      const { getByLabelText, getByTestId } = render(<GlobalSearch />)
      type(getByLabelText("Search the catalog"), "d")
      expect(getByTestId("rpc-gs-panel").style.right).toBe("0px")
    } finally {
      restore()
    }
  })

  it("re-measures when the window is resized under an open panel", async () => {
    let restore = withLayout(900, 1280)
    try {
      const { getByLabelText, getByTestId } = render(<GlobalSearch />)
      type(getByLabelText("Search the catalog"), "d")
      expect(getByTestId("rpc-gs-panel").style.right).toBe("0px")
      restore()
      restore = withLayout(208, 390)
      fireEvent(window, new Event("resize"))
      await waitFor(() => expect(getByTestId("rpc-gs-panel").style.right).toBe("-166px"))
    } finally {
      restore()
    }
  })
})

describe("GlobalSearch — the header settles under an open panel (2026-12-24)", () => {
  // On a collection page a header button mounts about 0.7s after first paint and the
  // search box shrinks from 223px to 145px (its right edge moves 287 → 209). No window
  // resize fires; the box's own size change is the only signal.
  it("re-measures when the search box itself is resized, and stops watching when the panel closes", async () => {
    const observed: Element[] = []
    let fire: (() => void) | null = null
    let disconnected = 0
    class FakeResizeObserver {
      constructor(cb: () => void) { fire = cb }
      observe(el: Element) { observed.push(el) }
      unobserve() {}
      disconnect() { disconnected++ }
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver)
    const layout = (boxRight: number, viewportWidth: number) => {
      const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
        x: 0, y: 0, top: 0, left: boxRight - 143, right: boxRight, bottom: 32, width: 143, height: 32, toJSON: () => ({}),
      } as DOMRect)
      const width = vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(viewportWidth)
      return () => { rect.mockRestore(); width.mockRestore() }
    }
    let restore = layout(287, 390)
    try {
      const { getByLabelText, getByTestId, queryByTestId } = render(<GlobalSearch />)
      const input = getByLabelText("Search the catalog")
      type(input, "d")
      expect(getByTestId("rpc-gs-panel").style.right).toBe("-87px")
      expect(observed.length).toBe(1)
      expect(observed[0].contains(input)).toBe(true)

      // The header settles: the box now ends at 209px. Nothing else changes.
      restore()
      restore = layout(209, 390)
      expect(fire).not.toBeNull()
      fire!()
      await waitFor(() => expect(getByTestId("rpc-gs-panel").style.right).toBe("-165px"))

      fireEvent.keyDown(input, { key: "Escape" })
      await waitFor(() => expect(queryByTestId("rpc-gs-panel")).toBeNull())
      expect(disconnected).toBeGreaterThanOrEqual(1)
    } finally {
      restore()
    }
  })
})

describe("GlobalSearch — a pasted wallet", () => {
  it("offers 'Look up this wallet' to /share/<wallet> instead of 'No matches'", async () => {
    const { container, findByText, queryByText } = render(<GlobalSearch />)
    type(container.querySelector("input")!, "0xd5fbc5cf7d1e7dd2")
    expect(await findByText(/Look up this wallet/)).toBeTruthy()
    expect(queryByText(/No matches for/)).toBeNull()
    fireEvent.click(container.querySelector('[role="option"]')!)
    await waitFor(() => expect(push).toHaveBeenCalledWith("/share/0xd5fbc5cf7d1e7dd2"))
  })

  it("keeps a case-sensitive Solana key exactly as typed", async () => {
    const key = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU"
    const { container, findByText } = render(<GlobalSearch />)
    type(container.querySelector("input")!, key)
    expect(await findByText(/Look up this wallet/)).toBeTruthy()
    fireEvent.click(container.querySelector('[role="option"]')!)
    await waitFor(() => expect(push).toHaveBeenCalledWith("/share/" + key))
  })

  it("a plain word gets no wallet row (no-change control)", async () => {
    const { container, findByText, queryByText } = render(<GlobalSearch />)
    type(container.querySelector("input")!, "lillard")
    expect(await findByText(/No matches for/)).toBeTruthy()
    expect(queryByText(/Look up this wallet/)).toBeNull()
  })
})
