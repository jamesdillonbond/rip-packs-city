// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent, waitFor } from "@testing-library/react"

vi.mock("next/image", () => ({ default: () => null }))
vi.mock("@/lib/ipfs-media", () => ({ proxyIpfsUrl: (u: string) => u, proxyIpfsImageUrl: (u: string) => u, thumbWidthFor: () => 640 }))

import EditionsGridPaginated, { type EditionTile } from "@/components/entity/EditionsGridPaginated"

// Pins the reusable paginated edition grid's interactive logic — the "Load more"
// pager (append page → advance offset → mark exhausted when a short page returns,
// and — deliberately NOT exhausted on a fetch error, because a failed page is not
// the end of the list), the empty state, and the sort toggle. The row comparison + URL building already
// live (tested) in lib/entity-editions-grid-format; this covers the component's
// own fetch/state machine.

const tile = (slug: string, over: Partial<EditionTile> = {}): EditionTile => ({
  route_slug: slug,
  player_name: "Player " + slug,
  name: "Moment " + slug,
  tier: "Common",
  series_label: "Series 4",
  circulation_count: 1000,
  thumbnail_url: null,
  fmv_usd: 10,
  ...over,
})

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("EditionsGridPaginated", () => {
  it("names a parallel printing on its tile and prints nothing for a Standard edition (2026-09-25)", () => {
    // /nba-top-shot/player/courtney-lee showed seven identical tiles — the
    // Standard and six parallels of one play — distinguishable only by "Mint N".
    render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        initial={[tile("273:9048"), tile("273:9048::19", { subedition_name: "Hexwave", circulation_count: 25 }), tile("273:9048::17", { subedition_name: "  " })]}
        pageSize={10}
      />,
    )
    const chips = screen.getAllByTestId("tile-parallel")
    expect(chips.map((c) => c.textContent)).toEqual(["Hexwave"])
  })

  it("names each tile's play and date, so one player's plays in one set are not identical tiles (2026-10-21)", () => {
    // /nba-top-shot/player/kon-knueppel listed Signature Series 1/1s that all read
    // "Signature Series · ULTIMATE · Series 2025-26". Real editions rows (20261021145002).
    const k = (slug: string, play_category: string, game_date: string) =>
      tile(slug, { player_name: "Kon Knueppel", set_name: "Signature Series", play_category, game_date })
    render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        initial={[k("260:8820", "Assist", "2025-12-31"), k("241:8246", "Assist", "2026-02-20"), k("241:8054", "3 Pointer", "2026-02-27"), tile("90:3571")]}
        pageSize={10}
      />,
    )
    const lines = screen.getAllByTestId("tile-play").map((c) => c.textContent)
    expect(lines).toEqual(["Assist · Dec 31, 2025", "Assist · Feb 20, 2026", "3 Pointer · Feb 27, 2026"])
    expect(new Set(lines).size).toBe(3)
  })

  it("prints no play line outside the play collections, or with nothing known (2026-10-21)", () => {
    render(
      <EditionsGridPaginated
        collectionUrlSlug="panini-blockchain"
        fetchUrl="/api/x"
        initial={[tile("packcard-1", { play_category: "Dunk", game_date: "2026-01-01" })]}
        pageSize={10}
      />,
    )
    expect(screen.queryAllByTestId("tile-play")).toHaveLength(0)
  })

  it("names a Candy MLB parallel from the edition name's suffix, and only on Candy (2026-09-25)", () => {
    // /candy-mlb/team/tampa-bay-rays: five "Junior Caminero · LEGENDARY · Mint 15"
    // tiles — BLUE / GREEN / ORANGE / PINK / YELLOW live only in the edition name.
    render(
      <EditionsGridPaginated
        collectionUrlSlug="candy-mlb"
        fetchUrl="/api/x"
        initial={[
          tile("junior-caminero-blue", { player_name: "Junior Caminero", name: "Junior Caminero - BLUE" }),
          tile("junior-caminero", { player_name: "Junior Caminero", name: "Junior Caminero" }),
        ]}
        pageSize={10}
      />,
    )
    expect(screen.getAllByTestId("tile-parallel").map((c) => c.textContent)).toEqual(["Blue"])
    cleanup()
    // no-change control: the same name shape on Top Shot derives nothing.
    render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        initial={[tile("x", { player_name: "Junior Caminero", name: "Junior Caminero - BLUE" })]}
        pageSize={10}
      />,
    )
    expect(screen.queryAllByTestId("tile-parallel")).toHaveLength(0)
  })

  it("renders the empty state when there are no rows", () => {
    render(<EditionsGridPaginated collectionUrlSlug="nba-top-shot" fetchUrl="/api/x" initial={[]} pageSize={2} />)
    expect(screen.getByText(/No editions yet/i)).toBeTruthy()
    // no Load-more button when there's nothing (exhausted: 0 < 2 = true)
    expect(screen.queryByRole("button", { name: /Load 2 more/ })).toBeNull()
  })

  it("shows 'Load N more' when the initial page is full, and appends the next page", async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => [tile("c"), tile("d")] } as any)
    render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        initial={[tile("a"), tile("b")]}
        pageSize={2}
      />,
    )
    const btn = screen.getByRole("button", { name: /Load 2 more/ })
    fireEvent.click(btn)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    // the load-more URL carries the offset (=2, the initial length)
    expect(String(fetchMock.mock.calls[0][0])).toContain("offset=2")
    // a full next page keeps the button available for another load
    await waitFor(() => expect(screen.getByRole("button", { name: /Load 2 more/ })).toBeTruthy())
  })

  it("marks exhausted (hides the button) when a short page returns", async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => [tile("c")] } as any) // 1 < pageSize 2
    render(
      <EditionsGridPaginated collectionUrlSlug="nba-top-shot" fetchUrl="/api/x" initial={[tile("a"), tile("b")]} pageSize={2} />,
    )
    fireEvent.click(screen.getByRole("button", { name: /Load 2 more/ }))
    await waitFor(() => expect(screen.queryByRole("button", { name: /Load 2 more/ })).toBeNull())
  })

  // ⚠⚠ THIS TEST WAS STALE AND PROVABLY BLIND (rewritten 2026-08-26). Its title
  // said "marks exhausted on a fetch error" — which is the OPPOSITE of what this
  // component does: the `catch` was deliberately changed to `setLoadFailed(true)`
  // so a failed page cannot masquerade as the end of the list, and the source
  // carries a comment saying so.
  //
  // It kept passing only because the button's LABEL changes to "Retry" on
  // failure, so `queryByRole("button", { name: /Load 2 more/ })` is null under
  // BOTH the fix and the defect. Demonstrated, not assumed: re-introducing
  // `setExhausted(true)` in the catch left this file at 11/11 green.
  //
  // ⭐ Asserting that an affordance DISAPPEARED is almost always the wrong
  // assertion. Assert what the reader can now see and do.
  it("does NOT present a truncated list as complete when Load more errors", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 } as any)
    render(
      <EditionsGridPaginated collectionUrlSlug="nba-top-shot" fetchUrl="/api/x" initial={[tile("a"), tile("b")]} pageSize={2} />,
    )
    fireEvent.click(screen.getByRole("button", { name: /Load 2 more/ }))
    // The incompleteness is disclosed, and the way forward survives.
    await waitFor(() => expect(screen.getByText(/isn.t the end of the list/i)).toBeTruthy())
    expect(screen.getByRole("button", { name: /Retry/ })).toBeTruthy()
  })

  it("NO-CHANGE CONTROL — a genuinely short page still exhausts and offers nothing more", async () => {
    // Guards the opposite failure: never exhausting would satisfy the test above
    // while leaving a pager on a list that has really ended.
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => [tile("c")] } as any)
    render(
      <EditionsGridPaginated collectionUrlSlug="nba-top-shot" fetchUrl="/api/x" initial={[tile("a"), tile("b")]} pageSize={2} />,
    )
    fireEvent.click(screen.getByRole("button", { name: /Load 2 more/ }))
    await waitFor(() => expect(screen.queryByRole("button", { name: /Load 2 more/ })).toBeNull())
    expect(screen.queryByRole("button", { name: /Retry/ })).toBeNull()
    expect(screen.queryByText(/isn.t the end of the list/i)).toBeNull()
  })

  it("renders the sort toggle when showSort is set", () => {
    render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        initial={[tile("a"), tile("b")]}
        pageSize={2}
        showSort
      />,
    )
    expect(screen.getByRole("button", { name: "FMV ↓" })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "A → Z" }))
    // no crash; the alpha sort applied
    expect(screen.getByRole("button", { name: "A → Z" })).toBeTruthy()
  })

  it("A → Z re-orders a list whose tiles all share one subject (a player page), by set then name", () => {
    // Read live 2026-12-24 on /nba-top-shot/player/tyler-kolek: every tile's subject is the
    // player, the comparator saw equal strings, and the list under A → Z was the FMV order
    // it started in. The test above clicked the button and asserted only that it exists.
    const one = { player_name: "Tyler Kolek" }
    const { container } = render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        initial={[
          tile("e-breakout", { ...one, set_name: "Breakout", name: "3 Pointer", fmv_usd: 30 }),
          tile("e-clamps", { ...one, set_name: "Clamps", name: "Block", fmv_usd: 20 }),
          tile("e-base-jump", { ...one, set_name: "Base Set", name: "Jump Shot", fmv_usd: 10 }),
          tile("e-base-assist", { ...one, set_name: "Base Set", name: "Assist", fmv_usd: 5 }),
        ]}
        pageSize={10}
        showSort
      />,
    )
    const order = () =>
      Array.from(container.querySelectorAll('a[href*="/edition/"]'))
        .map((a) => (a.getAttribute("href") ?? "").split("/edition/")[1])
        .filter((v, i, all) => all.indexOf(v) === i)
    expect(order()).toEqual(["e-breakout", "e-clamps", "e-base-jump", "e-base-assist"])
    fireEvent.click(screen.getByRole("button", { name: "A → Z" }))
    expect(order()).toEqual(["e-base-assist", "e-base-jump", "e-breakout", "e-clamps"])
  })

  // Set B7 (2026-10-10): the sort runs over LOADED rows. With pages left, any order
  // other than the endpoint's own page order is a partial order and must say so.
  it("says a sort covers only the loaded editions while more pages remain (Set B7)", () => {
    render(
      <EditionsGridPaginated collectionUrlSlug="nba-top-shot" fetchUrl="/api/x"
        initial={[tile("a"), tile("b")]} pageSize={2} showSort pageOrder="fmv_desc" />,
    )
    // the endpoint pages by FMV, so its default order is the true head: no note
    expect(screen.queryByTestId("edition-sort-partial")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "A → Z" }))
    expect(screen.getByTestId("edition-sort-partial").textContent).toMatch(/among the 2 loaded editions/)
    fireEvent.click(screen.getByRole("button", { name: "FMV ↓" }))
    expect(screen.queryByTestId("edition-sort-partial")).toBeNull()
  })

  it("an endpoint with no declared page order gets the note even on the default sort (set / pack grids)", () => {
    render(
      <EditionsGridPaginated collectionUrlSlug="nba-top-shot" fetchUrl="/api/x"
        initial={[tile("a"), tile("b")]} pageSize={2} showSort />,
    )
    expect(screen.getByTestId("edition-sort-partial")).toBeTruthy()
  })

  it("no note once the list is complete: a short first page is the whole list", () => {
    render(
      <EditionsGridPaginated collectionUrlSlug="nba-top-shot" fetchUrl="/api/x"
        initial={[tile("a")]} pageSize={2} showSort />,
    )
    fireEvent.click(screen.getByRole("button", { name: "A → Z" }))
    expect(screen.queryByTestId("edition-sort-partial")).toBeNull()
  })

  it("renders a rich tile's footer branches (set link, series label, Mint count, Hit%/Wt) and a video on hover", () => {
    // matchMedia present + not reduced -> usePrefersReducedMotion returns false,
    // so a videoUrl-bearing Top Shot tile can hover-mount its clip.
    const mq = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }
    ;(window as unknown as { matchMedia: (q: string) => unknown }).matchMedia = () => mq

    const { container } = render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        initial={[
          tile("rich", {
            set_name: "Base Set",
            series_label: "Series 4",
            circulation_count: 2500,
            thumbnail_url: "https://assets.nbatopshot.com/editions/xyz/",
            rep_nft_id: "9001",
            video_url: "https://clip/x.mp4",
            hit_probability: 0.0125,
            drop_weight: 40,
          }),
        ]}
        pageSize={5}
      />,
    )
    expect(container.textContent).toContain("Base Set")   // showSetLink && set_name
    expect(container.textContent).toContain("Series 4")   // series_label
    expect(container.textContent).toContain("Mint")       // circulation present
    expect(container.textContent).toContain("Hit 1.25%")  // hit_probability branch
    expect(container.textContent).toContain("Wt")         // drop_weight branch

    const media = container.querySelector("img")?.parentElement as HTMLElement
    fireEvent.mouseEnter(media)
    expect(container.querySelector("video")).toBeTruthy() // canVideo && hover -> video mounts
    fireEvent.mouseLeave(media)

    delete (window as unknown as { matchMedia?: unknown }).matchMedia
  })

  it("renders the 'Mint —' fallback for a null circulation and no set/series labels", () => {
    const { container } = render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        initial={[
          tile("bare", { circulation_count: null, set_name: null, series_label: null }),
        ]}
        pageSize={5}
      />,
    )
    expect(container.textContent).toContain("Mint —") // circulation null branch
  })

  it("advances the image candidate on load error, then shows 'No image' when candidates run out", () => {
    const { container } = render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        // TS tile with rep_nft_id + thumbnail -> two image candidates.
        initial={[
          tile("img", { rep_nft_id: "12345", thumbnail_url: "https://ipfs.io/ipfs/QmABC" }),
        ]}
        pageSize={5}
      />,
    )
    let img = container.querySelector("img")!
    const first = img.getAttribute("src")
    fireEvent.error(img) // onError -> imgIdx++ -> second candidate
    img = container.querySelector("img")!
    expect(img.getAttribute("src")).not.toBe(first)
    fireEvent.error(img) // exhaust candidates
    expect(container.querySelector("img")).toBeNull()
    expect(container.textContent).toContain("No image")
    // 10-28 axe: over the tile's fixed rgba(0,0,0,0.35) the muted label read 3.63:1 in light mode; the
    // placeholder carries its own opaque, theme-aware surface.
    const ph = [...container.querySelectorAll("div")].filter((d) => d.textContent === "No image").at(-1) as HTMLElement
    expect(ph.style.background).toBe("var(--rpc-surface)")
  })

  it("does not arm hover-video for reduced-motion users", () => {
    const mq = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }
    ;(window as unknown as { matchMedia: (q: string) => unknown }).matchMedia = () => mq
    const { container } = render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        initial={[tile("rm", { thumbnail_url: "https://cdn/x.png", video_url: "https://clip/x.mp4" })]}
        pageSize={5}
      />,
    )
    const media = container.querySelector("img")?.parentElement as HTMLElement
    fireEvent.mouseEnter(media)
    expect(container.querySelector("video")).toBeNull() // reduced -> canVideo false
    delete (window as unknown as { matchMedia?: unknown }).matchMedia
  })

  it("packMode: pulls drop_weight=0 rows into a collapsible 'exhausted' section that toggles open", () => {
    const { container, getByText, queryByText } = render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        initial={[
          tile("live", { drop_weight: 10 }),
          tile("dead1", { drop_weight: 0 }),
          tile("dead2", { drop_weight: 0 }),
        ]}
        pageSize={5}
        packMode
      />,
    )
    // Header shows the exhausted count (2 pulled out).
    const toggle = getByText(/Exhausted \/ pulled out \(2\)/)
    expect(toggle).toBeTruthy()
    // Collapsed by default -> the exhausted grid isn't shown yet.
    expect(container.querySelectorAll("a").length).toBe(1) // only the live grid row
    fireEvent.click(toggle)
    // Expanded -> the two exhausted tiles render.
    expect(container.querySelectorAll("a").length).toBe(3)
    expect(queryByText(/Load more above/)).toBeNull()
  })

  it("packMode: shows the 'Load more above' placeholder when the exhausted total isn't loaded yet", () => {
    const { getByText } = render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        // No drop_weight=0 rows loaded, but the server says 4 exist.
        initial={[tile("live1", { drop_weight: 5 }), tile("live2", { drop_weight: 5 })]}
        pageSize={2}
        packMode
        exhaustedTotal={4}
      />,
    )
    fireEvent.click(getByText(/Exhausted \/ pulled out \(4\)/))
    expect(getByText(/Load more above to reveal the exhausted editions/)).toBeTruthy()
  })
})

// #143 option (b) (2026-10-10): the tile's price cell says "Floor" ONLY when
// /api/best-asks returns a live ask for that edition; otherwise it stays
// "Recent Low" (fmv_snapshots.floor_price_usd — a past sale on a sales-priced
// edition). A failed read fills nothing: no tile claims a floor it cannot show.
describe("EditionsGridPaginated — live ask vs recent low (#143)", () => {
  const liveAskReply = (results: Array<{ editionKey: string; ask: number }>) =>
    Promise.resolve({ ok: true, json: async () => ({ results, partial: false }) })

  it("a tile with a live ask reads 'Floor $ask'; a tile without one keeps 'Recent Low $floor_usd'", async () => {
    fetchMock.mockImplementation((url: string) => (String(url) === "/api/best-asks" ? liveAskReply([{ editionKey: "273:9048", ask: 4.84 }]) : Promise.resolve({ ok: false })))
    render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        initial={[tile("273:9048", { floor_usd: 2.5 }), tile("273:9049", { floor_usd: 3 })]}
        pageSize={10}
      />,
    )
    await waitFor(() => expect(screen.getAllByTestId("tile-live-ask")).toHaveLength(1))
    expect(screen.getByTestId("tile-live-ask").textContent).toContain("4.84")
    expect(screen.getByTestId("tile-live-ask-label").textContent).toBe("Floor")
    // the other tile still shows the recent low, labelled as such
    expect(screen.getAllByText("Recent Low")).toHaveLength(1)
    expect(screen.getByText("$3.00")).toBeTruthy()
    // the request carried the collection UUID and the tiles' keys
    const call = fetchMock.mock.calls.find((c) => String(c[0]) === "/api/best-asks")
    expect(call).toBeTruthy()
    const body = JSON.parse((call![1] as RequestInit).body as string)
    expect(body.collectionId).toBe("95f28a17-224a-4025-96ad-adf8a4c63bfd")
    expect(body.editionKeys).toEqual(["273:9048", "273:9049"])
  })

  it("a failed best-asks read claims nothing: every tile keeps 'Recent Low' and no 'Floor' label renders", async () => {
    fetchMock.mockImplementation(() => Promise.resolve({ ok: false, status: 503 }))
    render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        initial={[tile("273:9048", { floor_usd: 2.5 })]}
        pageSize={10}
      />,
    )
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByTestId("tile-live-ask")).toBeNull()
    expect(screen.queryByText("Floor")).toBeNull()
    expect(screen.getAllByText("Recent Low")).toHaveLength(1)
  })

  // 2026-10-25 production sweep: a Top Shot /1 tile read "Recent Low $57,000" over a $1,700 FMV
  // (an old ask carried forward). Above 3x FMV it is not a recent low (lib/entity/recent-low.ts).
  it("a floor above 3x FMV renders as no recent low; an in-bound one and Pinnacle's live ask render as is", async () => {
    fetchMock.mockImplementation(() => Promise.resolve({ ok: false, status: 503 }))
    const { unmount } = render(
      <EditionsGridPaginated
        collectionUrlSlug="nba-top-shot"
        fetchUrl="/api/x"
        initial={[tile("220:7651", { fmv_usd: 1700, floor_usd: 57000 }), tile("220:7652", { fmv_usd: 10, floor_usd: 25 })]}
        pageSize={10}
      />,
    )
    const cells = screen.getAllByTestId("tile-recent-low").map((c) => c.textContent)
    expect(cells[0]).not.toContain("57,000")
    expect(cells[0]).toBe("—")
    expect(cells[1]).toBe("$25.00")
    unmount()
    render(
      <EditionsGridPaginated collectionUrlSlug="disney-pinnacle" fetchUrl="/api/x" initial={[tile("pin-9", { fmv_usd: 10, floor_usd: 500 })]} pageSize={10} />,
    )
    expect(screen.getByTestId("tile-recent-low").textContent).toBe("$500")
  })

  it("Pinnacle never asks: its route_slug is not an editions key", async () => {
    fetchMock.mockImplementation(() => Promise.resolve({ ok: true, json: async () => ({ results: [], partial: false }) }))
    render(
      <EditionsGridPaginated
        collectionUrlSlug="disney-pinnacle"
        fetchUrl="/api/x"
        initial={[tile("pin-1", { floor_usd: 2.5 })]}
        pageSize={10}
      />,
    )
    await new Promise((r) => setTimeout(r, 20))
    expect(fetchMock.mock.calls.filter((c) => String(c[0]) === "/api/best-asks")).toHaveLength(0)
  })
})
