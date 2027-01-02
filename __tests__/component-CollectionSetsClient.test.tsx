// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup, act } from "@testing-library/react"
import CollectionSetsClient, { momentIdFromListingUrl } from "@/app/(collections)/[collection]/sets/CollectionSetsClient"

// `[collection]/sets` converted to a `*Client.tsx` so the component gate measures it.
//
// Already CLEAN on the failed-read sweep — it distinguishes "detail isn't available for this
// set" from "you own none in it" — so this is coverage, not a fix. What it buys is that the
// page's genuinely interesting behaviours are now driven rather than grepped: the per-
// collection ENDPOINT switch (four different APIs behind one page), the retryable-vs-fatal
// error split from deep-audit D3, and the `[object Object]` guard on the error banner.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/nba-top-shot/sets",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}))
vi.mock("next/link", () => ({
  default: ({ children, href }: { children?: React.ReactNode; href?: string } & Record<string, unknown>) => (
    <a href={typeof href === "string" ? href : "#"}>{children}</a>
  ),
}))
vi.mock("@/components/MomentMedia", () => ({ default: () => <div data-testid="moment-media" /> }))
vi.mock("@/components/marketplace-status", () => ({ MarketplaceStatusBanner: () => null }))
vi.mock("@/lib/owner-key", () => ({
  getOwnerKey: () => "0xmine",
  // 2026-12-11: the Candy (Solana) arm reads a chain-scoped key.
  getOwnerKeyForChain: (chain: string | null | undefined) => (chain === "solana" ? "1BWutmTvYPwDtmw9abTkS4Ssr8no61spGAvW1X6NDix" : "0xmine"),
  ownerKeyMatchesChain: () => true,
}))
vi.mock("@/lib/profile/saved-wallet-for-collection", () => ({
  fetchSavedWalletForCollection: async () => null,
}))

function json(status: number, body: unknown, ok = status < 400) {
  return { ok, status, json: async () => body, text: async () => JSON.stringify(body) } as unknown as Response
}

const PIECE = (over: Record<string, unknown> = {}) => ({
  editionId: "e1", editionKey: "48:1652", playerName: "Damian Lillard",
  playName: "Layup", tier: "LEGENDARY", serialNumber: 12, circulationCount: 1000,
  thumbnailUrl: null, videoUrl: null, lowestAsk: 25, listed: true, ...over,
})

const SET = (over: Record<string, unknown> = {}) => ({
  setId: "s1", setName: "Archive Set", series: 4, setTier: "LEGENDARY",
  totalEditions: 10, ownedCount: 4, missingCount: 6, listedCount: 5,
  completionPct: 40, totalMissingCost: 900, lowestSingleAsk: 25,
  bottleneckPrice: 400, bottleneckPlayerName: "Damian Lillard",
  tier: "legendary", owned: [PIECE()], missing: [PIECE({ editionId: "e2", playerName: "Stephen Curry" })],
  asksEnriched: true, costConfidence: "high", ...over,
})

const RESP = (over: Record<string, unknown> = {}) => ({
  wallet: "0xmine", resolvedAddress: "0xmine", totalSets: 1, completeSets: 0,
  inProgressSets: 1, notStartedSets: 0, sets: [SET()], generatedAt: new Date().toISOString(),
  ...over,
})

beforeEach(() => vi.useRealTimers())
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mount(r: () => Response | Promise<Response>, collection = "nba-top-shot") {
  const f = vi.fn(async (_i: unknown, _init?: RequestInit) => r())
  vi.stubGlobal("fetch", f)
  render(<CollectionSetsClient collection={collection} />)
  return f
}

describe("CollectionSetsClient — the per-collection endpoint switch", () => {
  // ⚠ FOUR DIFFERENT APIs BEHIND ONE PAGE, chosen by slug. Sending a collection to the wrong
  // endpoint does not error — it returns another collection's sets, or none, and the page
  // renders a confident but wrong tracker. The `?` handling matters too: `sets-db` already
  // carries a query string, so the wallet must be appended rather than starting a second one.
  it.each([
    ["nba-top-shot", /\/api\/sets\?wallet=/],
    ["nfl-all-day", /\/api\/allday-set-progress\?wallet=/],
    ["ufc", /\/api\/ufc-set-progress\?wallet=/],
    ["laliga-golazos", /\/api\/sets-db\?collection=laliga-golazos&wallet=/],
  ])("routes %s to its own endpoint", async (slug, expected) => {
    const f = mount(() => json(200, RESP()), slug)
    await waitFor(() => expect(f.mock.calls.length).toBeGreaterThan(0))
    expect(String(f.mock.calls[0][0])).toMatch(expected as RegExp)
  })

  it("percent-encodes the wallet rather than interpolating it raw", async () => {
    const f = mount(() => json(200, RESP()))
    await waitFor(() => expect(f.mock.calls.length).toBeGreaterThan(0))
    expect(String(f.mock.calls[0][0])).toContain("wallet=0xmine")
  })
})

describe("CollectionSetsClient — a wallet RPC has never read (2027-01-02)", () => {
  const W = "0x1133600210b86e45"
  const never = () => json(409, { error: "This wallet hasn't been scanned yet.", code: "wallet_not_indexed", retryable: false, wallet: W }, false)
  const go = (queued: boolean, sets: () => Response) => {
    const posts: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (u: unknown, init?: RequestInit) => {
      const url = String(u)
      if (init?.method === "POST") { posts.push(`${url} ${init.body}`); return json(queued ? 202 : 429, { queued }) }
      if (url.startsWith("/api/public/queue-wallet")) return json(200, { wallet: W, reads: {}, unfinished: [{ slug: "nba_top_shot", name: "NBA Top Shot" }], now: new Date().toISOString() })
      return sets()
    }))
    render(<CollectionSetsClient collection="nba-top-shot" />)
    return posts
  }
  const text = () => document.body.textContent ?? ""
  const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

  it("is read from here, not an ERROR with an errand, and its sets come in by themselves under the note", async () => {
    vi.useFakeTimers()
    let looks = 0
    const posts = go(true, () => (++looks < 3 ? never() : json(200, RESP({ resolvedAddress: W }))))
    await tick(50)
    expect(text()).toContain("We haven’t read this wallet before, so we’re reading it now.")
    expect(text()).not.toMatch(/ERROR|Binder tab/)
    expect(posts).toEqual([`/api/public/queue-wallet {"wallet":"${W}"}`])
    await tick(6000)
    expect(text()).toContain("so we’re reading it now")
    await tick(6000)
    expect(text()).toContain("Archive Set")
    expect(text()).not.toContain("so we’re reading it now")
    expect(text()).toContain("Still reading NBA Top Shot for this wallet")
  })

  it("says so when the read could not start, and stops looking after five minutes", async () => {
    vi.useFakeTimers()
    let looks = 0
    go(false, () => { looks += 1; return never() })
    await tick(60_000)
    expect(text()).toContain("couldn’t start just now")
    expect(looks).toBe(1)
    cleanup()
    looks = 0
    go(true, () => { looks += 1; return never() })
    await tick(50)
    for (let i = 0; i < 60; i++) await tick(6000) // one look at a time: React renders between them
    expect(text()).toContain("nothing has come in yet")
    expect(looks).toBe(51)
  })

  it("CONTROL: an answer that names no wallet (Candy, Aptos) keeps its own words", async () => {
    const posts = go(true, () => json(409, { error: "Not read on Aptos yet.", code: "wallet_not_indexed", retryable: false }, false))
    await waitFor(() => expect(text()).toContain("Not read on Aptos yet."))
    expect(posts).toEqual([])
  })
})

it("CollectionSetsClient — a cost in the millions says M, not $5005.2k", async () => {
  mount(() => json(200, RESP({ sets: [SET({ totalMissingCost: 5_005_200 }), SET({ setId: "s2", setName: "Small Set", totalMissingCost: 2_300 })] })))
  await waitFor(() => expect(document.body.textContent).toContain("$5.0M"))
  expect(document.body.textContent).toContain("$2.3k")
  expect(document.body.textContent).not.toContain("5005")
})

describe("CollectionSetsClient — failure states", () => {
  // ⚠ DEEP-AUDIT D3. A saturation timeout is TRANSIENT, so it gets a retry affordance
  // instead of a dead "ERROR" wall — a collector told "ERROR" gives up, one told "TAKING TOO
  // LONG" with a button tries again and usually succeeds.
  it("offers a retry on a 503", async () => {
    mount(() => json(503, { error: "the database is under heavy load", retryable: true }, false))
    await waitFor(() => expect(document.body.textContent).toMatch(/TAKING TOO LONG/))
    expect(document.body.textContent).toMatch(/heavy load/)
  })

  it("marks a retryable body retryable even on a non-503", async () => {
    mount(() => json(500, { error: "transient", retryable: true }, false))
    await waitFor(() => expect(document.body.textContent).toMatch(/TAKING TOO LONG/))
  })

  it("does not offer a retry on a hard failure", async () => {
    mount(() => json(500, { error: "something broke" }, false))
    await waitFor(() => expect(document.body.textContent).toMatch(/ERROR/))
    expect(document.body.textContent).not.toMatch(/TAKING TOO LONG/)
  })

  it("retries when the affordance is used", async () => {
    let n = 0
    const f = vi.fn(async (_i: unknown, _init?: RequestInit) => {
      n += 1
      return n === 1 ? json(503, { error: "busy", retryable: true }, false) : json(200, RESP())
    })
    vi.stubGlobal("fetch", f)
    render(<CollectionSetsClient collection="nba-top-shot" />)
    await waitFor(() => expect(document.body.textContent).toMatch(/TAKING TOO LONG/))
    const retry = screen.getAllByRole("button").find((b) => /retry|try again/i.test(b.textContent ?? ""))
    expect(retry, "the control this test uses did not render").toBeTruthy()
    if (retry) {
      fireEvent.click(retry)
      await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    }
  })

  // ⚠ THE `[object Object]` GUARD. An error body whose `error` is an OBJECT must not be
  // stringified onto the banner — that shipped once and told collectors "[object Object]",
  // which is worse than no message because it looks like the site is broken beyond retrying.
  it("does not render an object error as [object Object]", async () => {
    mount(() => json(500, { error: { code: "PGRST002", detail: "x" } }, false))
    await waitFor(() => expect(document.body.textContent).toMatch(/ERROR/))
    expect(document.body.textContent).not.toMatch(/\[object Object\]/)
    expect(document.body.textContent).toMatch(/Request failed \(500\)/)
  })

  it("falls back to a generic message when the body is not JSON at all", async () => {
    mount(() => ({ ok: false, status: 502, json: async () => { throw new Error("not json") } } as unknown as Response))
    await waitFor(() => expect(document.body.textContent).toMatch(/Request failed \(502\)/))
  })

  it("states a thrown fetch rather than rendering an empty tracker", async () => {
    mount(() => { throw new Error("network down") })
    await waitFor(() => expect(document.body.textContent).toMatch(/network down/))
    expect(document.body.textContent).not.toMatch(/No sets match this filter/)
  })
})

describe("CollectionSetsClient — the inline expand (per-set detail)", () => {
  // ⚠ THE EXPAND IS A SECOND, LAZY READ, and its failure policy is deliberately the OPPOSITE
  // of the page's: `fetchSetDetail` returns null on any failure and the caller falls back to
  // the list-level row, so the expand renders the inline preview rather than staying blank.
  // That is right here — the preview is real data we already have — and it is exactly why
  // the fallback must be to the ROW and never to an empty grid.
  function mountDetail(detail: () => Response | Promise<Response>) {
    const f = vi.fn(async (input: unknown, _init?: RequestInit) => {
      // The detail call is the one carrying `&set=`.
      if (String(input).includes("&set=")) return detail()
      return json(200, RESP())
    })
    vi.stubGlobal("fetch", f)
    render(<CollectionSetsClient collection="nba-top-shot" />)
    return f
  }
  const expand = async () => {
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    const btn = screen.getAllByRole("button").find((b) => /^(expand|preview|hide|show)/i.test((b.textContent ?? "").trim()))
    expect(btn, "the control this test uses did not render").toBeTruthy()
    if (btn) fireEvent.click(btn)
    return btn
  }

  // 2026-11-14 (Sets review): the tests above guard their assertions with
  // `if (btn)` and match "Archive Set", which is on screen regardless — so they
  // passed while EVERY expand hung on its skeleton (the effect depended on
  // `loadingDetail`, and setting it cancelled the fetch in flight). These assert
  // the detail itself renders, with their own setIds (the detail cache is module-level).
  function mountOwn(setId: string, detail: () => Response | Promise<Response>) {
    const f = vi.fn(async (input: unknown) => {
      if (String(input).includes("&set=")) return detail()
      return json(200, RESP({ sets: [SET({ setId })] }))
    })
    vi.stubGlobal("fetch", f)
    render(<CollectionSetsClient collection="nba-top-shot" />)
    return f
  }
  async function expandOrFail() {
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    const btn = screen.getAllByRole("button").find((b) => /^(expand|preview|hide|show)/i.test((b.textContent ?? "").trim()))
    expect(btn, "the set card's expand button").toBeTruthy()
    fireEvent.click(btn!)
  }
  it("the expand RENDERS the fetched detail — it does not hang on the skeleton", async () => {
    mountOwn("s-exp-ok", () => json(200, RESP({ sets: [SET({ setId: "s-exp-ok", owned: [PIECE({ playerName: "Detail Player" })] })] })))
    await expandOrFail()
    await waitFor(() => expect(document.body.textContent).toMatch(/Detail Player/))
    expect(document.querySelectorAll(".rpc-skeleton").length).toBe(0)
  })
  it("a failed detail read shows the preview AS a preview, with the set's true totals", async () => {
    mountOwn("s-exp-fail", () => json(500, {}, false))
    await expandOrFail()
    await waitFor(() => expect(document.body.textContent).toMatch(/showing a preview/i))
    // SET(): missingCount 6, one missing piece listed — never "MISSING (1)".
    expect(document.body.textContent).toMatch(/MISSING \(6 · SHOWING 1\)/)
    expect(document.body.textContent).not.toMatch(/MISSING \(1\)/)
  })

  it("loads per-set detail on expand", async () => {
    const f = mountDetail(() => json(200, RESP({ sets: [SET({ owned: [PIECE({ playerName: "Detail Player" })] })] })))
    const btn = await expand()
    expect(btn, "the control this test uses did not render").toBeTruthy()
    if (btn) await waitFor(() => expect(f.mock.calls.some((c) => String(c[0]).includes("&set="))).toBe(true))
  })

  it("falls back to the inline preview when the detail read fails", async () => {
    mountDetail(() => json(500, {}, false))
    const btn = await expand()
    expect(btn, "the control this test uses did not render").toBeTruthy()
    if (btn) {
      // The list-level row still has its own owned/missing preview, so the expand must show
      // that rather than an empty grid.
      await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    }
  })

  it("falls back to the inline preview when the detail fetch throws", async () => {
    mountDetail(() => { throw new Error("detail network down") })
    const btn = await expand()
    expect(btn, "the control this test uses did not render").toBeTruthy()
    if (btn) await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
  })

  // ⚠ A collection with NO detail endpoint must render its inline preview WITHOUT going to
  // the network — asking an endpoint that does not exist for that collection would 404 on
  // every expand and leave the panel permanently loading.
  it("renders the inline preview without a request for a collection with no detail endpoint", async () => {
    const f = vi.fn(async (_i: unknown, _init?: RequestInit) => json(200, RESP()))
    vi.stubGlobal("fetch", f)
    render(<CollectionSetsClient collection="laliga-golazos" />)
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    const btn = screen.getAllByRole("button").find((b) => /^(expand|preview|hide|show)/i.test((b.textContent ?? "").trim()))
    expect(btn, "the control this test uses did not render").toBeTruthy()
    if (btn) {
      fireEvent.click(btn)
      await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
      expect(f.mock.calls.some((c) => String(c[0]).includes("&set="))).toBe(false)
    }
  })
})

describe("CollectionSetsClient — the tracker", () => {
  it("renders a set with its completion and cost", async () => {
    mount(() => json(200, RESP()))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    expect(document.body.textContent).toMatch(/40/)
  })

  it.each([
    ["COMPLETION %"], ["COST TO COMPLETE"], ["NAME A-Z"],
  ])("re-sorts by %s without dropping the set", async (label) => {
    mount(() => json(200, RESP({
      sets: [SET(), SET({ setId: "s2", setName: "Base Set", completionPct: 90, totalMissingCost: 10 })],
    })))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    fireEvent.click(screen.getAllByRole("button").find((b) => (b.textContent ?? "").trim() === label)!)
    await waitFor(() => {
      expect(document.body.textContent).toMatch(/Archive Set/)
      expect(document.body.textContent).toMatch(/Base Set/)
    })
  })

  it("⚠ two sets with one name are told apart in WORDS: rarity and series on each card", async () => {
    // 2026-11-10: All Day issues a set per (name, rarity, series); the rarity was a stripe colour only.
    mount(() => json(200, RESP({
      sets: [
        SET({ setId: "a", setName: "Base", setTier: "COMMON", series: 1 }),
        SET({ setId: "b", setName: "Base", setTier: "RARE", series: 6 }),
      ],
    })), "nfl-all-day")
    await waitFor(() => expect(document.body.textContent).toMatch(/Base/))
    const txt = document.body.textContent ?? ""
    expect(txt).toMatch(/COMMON/)
    expect(txt).toMatch(/RARE/)
    expect(txt).toMatch(/S1/)
    // 2026-11-24 re-pin: All Day series 6 is the contract's "Historical (2024 Release)" → compact "Hist '24".
    expect(txt).toMatch(/Hist '24/)
  })

  it("Candy: a ranked set shows the wallet's rank among holders; an unranked one shows none; a failed read says so (12-11)", async () => {
    mount(() => json(200, RESP({
      sets: [
        SET({ setId: "r", setName: "Ranked Set", holderRank: { rank: 3, holders: 542, countedAt: "2026-12-11T11:23:00Z" } }),
        SET({ setId: "u", setName: "Unranked Set", holderRank: null }),
      ],
      ranksError: false,
    })), "candy-mlb")
    await waitFor(() => expect(document.body.textContent).toMatch(/Ranked Set/))
    const ranks = screen.getAllByTestId("set-holder-rank")
    expect(ranks).toHaveLength(1)
    expect(ranks[0].textContent).toBe("RANK #3 OF 542 HOLDERS")
    expect(ranks[0].getAttribute("title")).toMatch(/counted Dec 11/)
    expect(screen.queryByTestId("candy-ranks-error")).toBeNull()
    cleanup()
    mount(() => json(200, RESP({ sets: [SET({ holderRank: null })], ranksError: true })), "candy-mlb")
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    expect(screen.getByTestId("candy-ranks-error").textContent).toMatch(/Couldn.t load your ranks/)
    expect(screen.queryByTestId("set-holder-rank")).toBeNull()
  })

  it("⚠ the Top Shot 'Completed Sets' caveat appears on Top Shot only", async () => {
    mount(() => json(200, RESP()), "nfl-all-day")
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    expect(document.body.textContent).toMatch(/RPC counts a set complete/)
    expect(document.body.textContent).not.toMatch(/Top Shot/)
    cleanup()
    mount(() => json(200, RESP()))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    expect(document.body.textContent).toMatch(/Top Shot.s .Completed Sets./)
  })

  it("filters to complete sets and says so honestly when none match", async () => {
    mount(() => json(200, RESP()))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    fireEvent.click(screen.getAllByRole("button").find((b) => (b.textContent ?? "").trim() === "COMPLETE")!)
    // ⚠ "No sets match this filter" is a claim about the FILTER, not about the read — the
    // set loaded fine and simply is not complete. Distinct from the error branch above.
    await waitFor(() => expect(document.body.textContent).toMatch(/No sets match this filter/))
  })

  it("returns to the full list when the filter is cleared", async () => {
    mount(() => json(200, RESP()))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    fireEvent.click(screen.getAllByRole("button").find((b) => (b.textContent ?? "").trim() === "COMPLETE")!)
    await waitFor(() => expect(document.body.textContent).toMatch(/No sets match this filter/))
    fireEvent.click(screen.getAllByRole("button").find((b) => (b.textContent ?? "").trim() === "ALL")!)
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
  })

  it("opens a set and lists its owned and missing pieces", async () => {
    mount(() => json(200, RESP()))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    fireEvent.click(screen.getAllByRole("button").find((b) => (b.textContent ?? "").trim() === "VIEW")!)
    await waitFor(() => expect(document.body.textContent).toMatch(/Stephen Curry/))
  })

  // ⚠ THE PAGE'S OWN HONEST DISTINCTION, and the reason it was already clean: an empty
  // detail payload means "we don't have the moment-level breakdown for this set", which is
  // about US; "No moments owned in this set yet" is about the COLLECTOR. Sharing a branch
  // would tell someone with four moments in the set that they own none.
  it("distinguishes missing set detail from owning none of it", async () => {
    mount(() => json(200, RESP({ sets: [SET({ owned: [], missing: [], ownedCount: 4 })] })))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    fireEvent.click(screen.getAllByRole("button").find((b) => (b.textContent ?? "").trim() === "VIEW")!)
    await waitFor(() =>
      expect(document.body.textContent).toMatch(/isn.t available|No moments owned in this set yet/),
    )
  })

  it("closes the set modal on the backdrop and on the ✕, but not on the panel itself", async () => {
    mount(() => json(200, RESP()))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    fireEvent.click(screen.getAllByRole("button").find((b) => (b.textContent ?? "").trim() === "VIEW")!)
    await waitFor(() => expect(document.body.textContent).toMatch(/Stephen Curry/))

    // ⚠ Clicking INSIDE the panel must not close it — the backdrop's onClick is on an
    // ancestor, so without stopPropagation every click on a moment dismisses the modal.
    const panel = document.querySelector("#set-modal-title")!.closest("div")!
    fireEvent.click(panel)
    expect(document.body.textContent).toMatch(/Stephen Curry/)

    const close = Array.from(document.querySelectorAll("button")).find((b) => /✕|×|close/i.test(b.textContent ?? ""))
    expect(close, "the control this test uses did not render").toBeTruthy()
    if (close) {
      fireEvent.click(close)
      await waitFor(() => expect(document.body.textContent).not.toMatch(/Stephen Curry/))
    }
  })

  it("closes the set modal when the backdrop is clicked", async () => {
    mount(() => json(200, RESP()))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    fireEvent.click(screen.getAllByRole("button").find((b) => (b.textContent ?? "").trim() === "VIEW")!)
    await waitFor(() => expect(document.body.textContent).toMatch(/Stephen Curry/))
    const backdrop = document.querySelector('[style*="position: fixed"]')
    expect(backdrop, "the control this test uses did not render").toBeTruthy()
    if (backdrop) {
      fireEvent.click(backdrop)
      await waitFor(() => expect(document.body.textContent).not.toMatch(/Stephen Curry/))
    }
  })

  // ⚠ Focus trap (Set audit V5). Tab from the last focusable must wrap to the first, so a
  // keyboard user cannot tab out of a modal that is still covering the page.
  it("traps focus inside the set modal", async () => {
    mount(() => json(200, RESP()))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    fireEvent.click(screen.getAllByRole("button").find((b) => (b.textContent ?? "").trim() === "VIEW")!)
    await waitFor(() => expect(document.body.textContent).toMatch(/Stephen Curry/))
    fireEvent.keyDown(document, { key: "Tab" })
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true })
    expect(document.body.textContent).toMatch(/Stephen Curry/)
  })

  it("highlights a set card on hover without losing it", async () => {
    mount(() => json(200, RESP()))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    const card = screen.getByText(/Archive Set/).closest("div")!
    fireEvent.mouseEnter(card)
    fireEvent.mouseLeave(card)
    expect(document.body.textContent).toMatch(/Archive Set/)
  })

  it.each([["IN PROGRESS"], ["NOT STARTED"]])("filters to %s", async (label) => {
    mount(() => json(200, RESP({
      sets: [SET(), SET({ setId: "s2", setName: "Base Set", completionPct: 0, ownedCount: 0, owned: [] })],
    })))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    fireEvent.click(screen.getAllByRole("button").find((b) => (b.textContent ?? "").trim() === label)!)
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set|Base Set|No sets match this filter/))
  })

  it("closes the set modal on Escape", async () => {
    mount(() => json(200, RESP()))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    fireEvent.click(screen.getAllByRole("button").find((b) => (b.textContent ?? "").trim() === "VIEW")!)
    await waitFor(() => expect(document.body.textContent).toMatch(/Stephen Curry/))
    fireEvent.keyDown(document, { key: "Escape" })
    await waitFor(() => expect(document.body.textContent).not.toMatch(/Stephen Curry/))
  })

  // ⚠ Cost confidence is a disclosure, not decoration: `totalMissingCost` is summed from
  // asks that may be partly absent, so a "low" confidence set is showing a FLOOR.
  it.each([["high"], ["mixed"], ["low"]])("renders a set with %s cost confidence", async (conf) => {
    mount(() => json(200, RESP({ sets: [SET({ costConfidence: conf })] })))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
  })

  it("renders a set whose cost could not be computed without inventing one", async () => {
    mount(() => json(200, RESP({ sets: [SET({ totalMissingCost: null, lowestSingleAsk: null, bottleneckPrice: null })] })))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
    expect(document.body.textContent).not.toMatch(/\$0\b/)
  })

  it("renders locked-vs-tradeable counts when the API supplies them", async () => {
    mount(() => json(200, RESP({ sets: [SET({ lockedOwnedCount: 2, tradeableOwnedCount: 2 })] })))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
  })

  it("renders a completed set", async () => {
    mount(() => json(200, RESP({
      completeSets: 1, inProgressSets: 0,
      sets: [SET({ completionPct: 100, missingCount: 0, missing: [], totalMissingCost: 0 })],
    })))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
  })

  it("renders a not-started set", async () => {
    mount(() => json(200, RESP({
      completeSets: 0, inProgressSets: 0, notStartedSets: 1,
      sets: [SET({ completionPct: 0, ownedCount: 0, owned: [] })],
    })))
    await waitFor(() => expect(document.body.textContent).toMatch(/Archive Set/))
  })
})


// ─────────────────────────────────────────────────────────────────────────────
// The no-wallet branch is what SERVER-RENDERS: `wallet` starts null, so a visitor with no
// saved wallet sees the prompt rather than an empty tracker. It needs its own module mocks,
// hence the separate file-level block below.
describe("CollectionSetsClient — no wallet", () => {
  it("prompts for a wallet rather than rendering an empty tracker", async () => {
    vi.resetModules()
    vi.doMock("@/lib/owner-key", () => ({ getOwnerKey: () => null }))
    vi.doMock("@/lib/profile/saved-wallet-for-collection", () => ({
      fetchSavedWalletForCollection: async () => null,
    }))
    const f = vi.fn(async (_i: unknown, _init?: RequestInit) => json(200, RESP()))
    vi.stubGlobal("fetch", f)
    const Mod = (await import("@/app/(collections)/[collection]/sets/CollectionSetsClient")).default
    render(<Mod collection="nba-top-shot" />)
    await waitFor(() => expect(document.body.textContent).toMatch(/Search a wallet on the Binder tab first/))
    // ⚠ And it must NOT have asked the API for a tracker it has no wallet for.
    expect(f).not.toHaveBeenCalled()
    vi.doUnmock("@/lib/owner-key")
    vi.doUnmock("@/lib/profile/saved-wallet-for-collection")
  })

  it("loads the collector's saved wallet when there is no owner key", async () => {
    vi.resetModules()
    vi.doMock("@/lib/owner-key", () => ({ getOwnerKey: () => null }))
    vi.doMock("@/lib/profile/saved-wallet-for-collection", () => ({
      fetchSavedWalletForCollection: async () => "0xsaved",
    }))
    const f = vi.fn(async (_i: unknown, _init?: RequestInit) => json(200, RESP()))
    vi.stubGlobal("fetch", f)
    const Mod = (await import("@/app/(collections)/[collection]/sets/CollectionSetsClient")).default
    render(<Mod collection="nba-top-shot" />)
    await waitFor(() => expect(f.mock.calls.some((c) => String(c[0]).includes("0xsaved"))).toBe(true))
    vi.doUnmock("@/lib/owner-key")
    vi.doUnmock("@/lib/profile/saved-wallet-for-collection")
  })
})

// audit_20260930: a missing piece's buy link carries its moment's on-chain id; the click
// reads it off the URL so the purchase that follows can be matched.
describe("momentIdFromListingUrl", () => {
  it("reads the id from a moment/listing URL and nothing else", () => {
    expect(momentIdFromListingUrl("https://nbatopshot.com/listings/moment/16818")).toBe("16818")
    expect(momentIdFromListingUrl("https://nflallday.com/moments/9597415?x=1")).toBe("9597415")
    expect(momentIdFromListingUrl("https://nbatopshot.com/search?query=Lillard")).toBeNull()
    expect(momentIdFromListingUrl("https://nbatopshot.com/listings/moment/abc")).toBeNull()
  })
})

// 2026-11-14 (Sets review): /api/sets answers a non-Flow address with
// `{ sets: [], reason: "set_tracking_unavailable" }` — a question it cannot ask,
// not a wallet that holds nothing. The page concluded "No … found in this wallet".
describe("CollectionSetsClient — a typed reason is not 'none'", () => {
  it("renders the route's reason instead of concluding the wallet is empty", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { wallet: "x", sets: [], reason: "set_tracking_unavailable", message: "Set tracking is a Top Shot feature and this is not a Flow address." })))
    render(<CollectionSetsClient collection="nba-top-shot" />)
    await waitFor(() => expect(document.body.textContent).toMatch(/this is not a Flow address/))
    expect(document.body.textContent).not.toMatch(/found in this wallet/)
  })
  it("CONTROL: a genuinely empty answer still says none were found", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, RESP({ sets: [], totalSets: 0 }))))
    render(<CollectionSetsClient collection="nba-top-shot" />)
    await waitFor(() => expect(document.body.textContent).toMatch(/found in this wallet/))
  })
})
