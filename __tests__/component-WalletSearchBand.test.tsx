// @vitest-environment jsdom
//
// The wallet-lookup wedge's layout-level placement. What is pinned here is the
// stuff that silently breaks the MEASUREMENT rather than the render:
//   - a DISTINCT surface per placement (collection_layout / insights_layout) —
//     without this the next funnel read can't attribute which placement worked
//   - wallet_paste actually FIRES on submit (the three pre-2026-07-25 forks of
//     this input did not, which is why wallet_paste read 24 lifetime)
//   - anon visitors land on a PUBLIC route, never the auth-gated /dashboard
//   - the band is in the FIRST render pass (so it ships in the SSR HTML) and
//     suppresses itself on the routes that already are the wallet tool
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, act, fireEvent, waitFor, screen } from "@testing-library/react"

const pushMock = vi.fn()
// 2026-12-25: a TAB page. This was an edition path until the band moved below the content on
// entity pages (the last describe block pins that); the properties pinned here are the band's own.
let mockPath = "/nba-top-shot/market"

vi.mock("next/navigation", () => ({
  usePathname: () => mockPath,
  useRouter: () => ({ push: pushMock }),
}))

const trackMock = vi.fn()
vi.mock("@/lib/track-funnel", () => ({
  trackFunnelEvent: (...a: unknown[]) => trackMock(...a),
}))

// Auth. The band is an ANON acquisition affordance: a signed-in collector
// already has a wallet on their account, so the band must not render for them.
// `throws` reproduces a browser client that cannot be constructed (missing env)
// and `rejects` a failed getUser() — in BOTH the band must stay up, because
// hiding an entry point on a FAILED read would publish "we know who you are"
// out of an error.
const auth = vi.hoisted(() => ({
  user: null as { id: string } | null,
  rejects: false,
  throws: false,
  onChange: null as ((e: string, s: { user?: unknown } | null) => void) | null,
}))

vi.mock("@/lib/auth/supabase-client", () => ({
  getSupabaseBrowser: () => {
    if (auth.throws) throw new Error("no browser client")
    return {
      auth: {
        getUser: async () => {
          if (auth.rejects) throw new Error("auth read failed")
          return { data: { user: auth.user } }
        },
        onAuthStateChange: (cb: (e: string, s: { user?: unknown } | null) => void) => {
          auth.onChange = cb
          return { data: { subscription: { unsubscribe: () => {} } } }
        },
      },
    }
  },
}))

import WalletSearchBand from "@/components/WalletSearchBand"

function typeAndSubmit(container: HTMLElement, value: string) {
  const input = container.querySelector("input") as HTMLInputElement
  const form = container.querySelector("form") as HTMLFormElement
  // fireEvent.change goes through React's synthetic value tracker; assigning
  // .value and dispatching a raw event is de-duped by React and never lands.
  fireEvent.change(input, { target: { value } })
  fireEvent.submit(form)
}

beforeEach(() => {
  pushMock.mockReset()
  trackMock.mockReset()
  localStorage.clear()
  mockPath = "/nba-top-shot/market"
  auth.user = null
  auth.rejects = false
  auth.throws = false
  auth.onChange = null
})
afterEach(cleanup)

describe("WalletSearchBand — the rookie board's top slot is the weekly digest (2026-12-06)", () => {
  it("renders the digest signup, not a wallet box, and counts a signup as rookie_board", async () => {
    mockPath = "/insights/rookie-board"
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    render(<WalletSearchBand scope="insights" />)
    expect(screen.getByRole("complementary", { name: /weekly digest signup/i })).toBeTruthy()
    expect(screen.queryByPlaceholderText(/wallet/i)).toBeNull()
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "a@b.co" } })
    fireEvent.click(screen.getByRole("button", { name: /Subscribe/i }))
    await waitFor(() => expect(trackMock).toHaveBeenCalledWith({ eventType: "email_capture_submitted", surface: "rookie_board" }))
    vi.unstubAllGlobals()
  })

  it("the footer copy does not repeat on that board, and still renders everywhere else", async () => {
    const { default: InsightsEmailCapture } = await import("@/components/insights/InsightsEmailCapture")
    mockPath = "/insights/rookie-board"
    const { container, unmount } = render(<InsightsEmailCapture />)
    expect(container.innerHTML).toBe("")
    unmount()
    mockPath = "/insights/first-mint"
    render(<InsightsEmailCapture />)
    expect(screen.getByRole("complementary", { name: /weekly digest signup/i })).toBeTruthy()
  })
})

describe("WalletSearchBand", () => {
  it("renders the lookup input on a collection tab that is not /overview", () => {
    const { container } = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    // The default path of this file is /nba-top-shot/market.
    expect(container.querySelector("input")).toBeTruthy()
    expect(container.querySelector("[data-rpc-wallet-band='collection']")).toBeTruthy()
  })

  // 2026-09-27: "top moments" was the one sports word left on every Pinnacle tab.
  it("Disney Pinnacle's hint says pins, not moments; Top Shot keeps moments", () => {
    const pin = render(<WalletSearchBand scope="collection" collectionId="disney-pinnacle" />)
    expect(pin.container.textContent).toMatch(/top pins/)
    expect(pin.container.textContent).not.toMatch(/moments/i)
    const ts = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    expect(ts.container.textContent).toMatch(/top moments/)
  })

  it("renders NOTHING on a non-Flow collection — /share is a Flow wallet card (Candy MLB, 2026-09-06)", () => {
    const { container } = render(<WalletSearchBand scope="collection" collectionId="candy-mlb" />)
    expect(container.querySelector("input")).toBeNull()
    expect(container.querySelector("[data-rpc-wallet-band]")).toBeNull()
    // …and the Flow placement is untouched by the same guard.
    const flow = render(<WalletSearchBand scope="collection" collectionId="nfl-all-day" />)
    expect(flow.container.querySelector("input")).toBeTruthy()
  })

  // 2026-09-25: Panini published with dbChain NULL (no chain, no wallets). The
  // old guard (`chain && chain !== "flow"`) let null through and would have put
  // a Flow wallet box on /panini-blockchain/*.
  // 2026-10-14: re-pinned, not inverted. The property — no FLOW wallet box on
  // Panini — still holds; Panini now gets a USERNAME band routed to its own
  // public collection tab, because its edition pages were half of Google's
  // landings and had no next step at all.
  it("renders NOTHING on MFL / BALLERZ — /share has no item-grain rows; their Binder has its own box (2026-11-28)", () => {
    for (const id of ["mfl", "ballerz"]) {
      const { container } = render(<WalletSearchBand scope="collection" collectionId={id} />)
      expect(container.querySelector("[data-rpc-wallet-band]")).toBeNull()
      cleanup()
    }
  })

  it("puts NO Flow wallet box on Panini (owners are usernames) — a username band instead", () => {
    const { container } = render(<WalletSearchBand scope="collection" collectionId="panini-blockchain" />)
    expect(container.querySelector("[data-rpc-wallet-band]")).toBeNull()
    expect(container.textContent).not.toMatch(/0x|wallet address/i)
    const input = container.querySelector("[data-rpc-panini-band] input") as HTMLInputElement
    expect(input.getAttribute("placeholder")).toBe("Panini username")
  })

  it("stays out of the way where the Panini page has its own username box", () => {
    for (const path of ["/panini-blockchain/challenges", "/panini-blockchain/collection"]) {
      mockPath = path
      const { container } = render(<WalletSearchBand scope="collection" collectionId="panini-blockchain" />)
      expect(container.querySelector("[data-rpc-panini-band]"), path).toBeNull()
    }
  })

  it("routes a Panini username to the PUBLIC Panini collection tab and logs the lookup", () => {
    mockPath = "/panini-blockchain/market"
    const { container } = render(<WalletSearchBand scope="collection" collectionId="panini-blockchain" />)
    const input = container.querySelector("[data-rpc-panini-band] input") as HTMLInputElement
    fireEvent.change(input, { target: { value: " Pallo " } })
    fireEvent.submit(container.querySelector("[data-rpc-panini-band] form") as HTMLFormElement)
    expect(pushMock).toHaveBeenCalledWith("/panini-blockchain/collection?username=Pallo")
    expect(trackMock).toHaveBeenCalledWith(expect.objectContaining({ eventType: "wallet_paste", surface: "panini_band" }))
  })

  it("renders no Panini band on the Panini collection tab — that page IS the lookup", () => {
    mockPath = "/panini-blockchain/collection"
    const { container } = render(<WalletSearchBand scope="collection" collectionId="panini-blockchain" />)
    expect(container.querySelector("[data-rpc-panini-band]")).toBeNull()
  })

  it("is present on the FIRST render pass so it ships in the server HTML", () => {
    // A wallet in localStorage must NOT remove the band before hydration —
    // the deferred check is what keeps the entry point in the delivered HTML.
    localStorage.setItem("rpc_last_wallet", "0xbd94cade097e50ac")
    const { container } = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    expect(container.querySelector("input")).toBeTruthy()
  })

  it("emits wallet_paste with surface=collection_layout and routes anon to PUBLIC /share", () => {
    const { container } = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    typeAndSubmit(container, "0xbd94cade097e50ac")

    expect(trackMock).toHaveBeenCalledWith({
      eventType: "wallet_paste",
      walletAddress: "0xbd94cade097e50ac",
      surface: "collection_layout",
    })
    expect(pushMock).toHaveBeenCalledWith("/share/0xbd94cade097e50ac")
    // Regression guard: the block this replaced pushed anon visitors at the
    // auth-gated /dashboard, bouncing the #1 CTA to /login.
    expect(pushMock.mock.calls.flat().join(" ")).not.toContain("/dashboard")
  })

  it("uses a DISTINCT surface for the insights placement and the deep public report", () => {
    mockPath = "/insights/first-mint"
    const { container } = render(<WalletSearchBand scope="insights" />)
    typeAndSubmit(container, "0xbd94cade097e50ac")

    expect(trackMock).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "wallet_paste", surface: "insights_layout" })
    )
    expect(pushMock).toHaveBeenCalledWith("/insights/tc-report?wallet=0xbd94cade097e50ac")
  })

  // 2026-10-20 live sweep: the Panini boards offered "Top Shot username or 0x wallet…".
  it("a Panini insights board gets the Panini username band, never the Flow wallet box", () => {
    mockPath = "/insights/panini-squeeze"
    const { container } = render(<WalletSearchBand scope="insights" />)
    expect(container.querySelector("[data-rpc-panini-band]")).not.toBeNull()
    expect(container.textContent).not.toMatch(/Top Shot username|0x wallet/)
  })

  it("the Candy MLB (Solana) board shows no wallet box at all", () => {
    mockPath = "/insights/candy-mlb"
    const { container } = render(<WalletSearchBand scope="insights" />)
    expect(container.innerHTML).toBe("")
  })

  it("keeps the two placements' surfaces attributable (they must not collide)", () => {
    const a = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    typeAndSubmit(a.container, "0x1111111111111111")
    cleanup()
    mockPath = "/insights/squeeze"
    const b = render(<WalletSearchBand scope="insights" />)
    typeAndSubmit(b.container, "0x2222222222222222")

    const surfaces = trackMock.mock.calls.map((c) => (c[0] as { surface: string }).surface)
    expect(new Set(surfaces).size).toBe(surfaces.length)
    expect(surfaces).toEqual(["collection_layout", "insights_layout"])
  })

  it("stashes the wallet so the in-app tabs hydrate it", () => {
    const { container } = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    typeAndSubmit(container, "0xbd94cade097e50ac")
    expect(localStorage.getItem("rpc_last_wallet")).toBe("0xbd94cade097e50ac")
    expect(localStorage.getItem("rpc_collection_last_wallet")).toBe("0xbd94cade097e50ac")
  })

  it.each([
    "/insights",
    "/insights/account-value",
    "/insights/tc-report",
    "/insights/squeeze-check",
    "/nba-top-shot/challenges",
  ])("suppresses itself on %s, which already is the wallet tool", (p) => {
    mockPath = p
    const { container } = render(<WalletSearchBand scope="insights" />)
    // No second box on a surface whose own hero/page IS the lookup.
    expect(container.querySelector("input")).toBeNull()
  })

  it.each(["/nba-top-shot/collection", "/candy-mlb/collection", "/panini-blockchain/collection"])(
    "suppresses itself on the Binder tab %s, whose page renders its own wallet input (2026-11-06)",
    (p) => {
      mockPath = p
      const { container } = render(<WalletSearchBand scope="collection" collectionId={p.split("/")[1]} />)
      expect(container.querySelector("input")).toBeNull()
    },
  )

  it("still renders on the other tabs of the same collection", () => {
    mockPath = "/nba-top-shot/market"
    const { container } = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    expect(container.querySelector("input")).toBeTruthy()
  })

  it("hides itself after hydration once a wallet is already known", async () => {
    vi.useFakeTimers()
    localStorage.setItem("rpc_collection_last_wallet", "0xbd94cade097e50ac")
    const { container } = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    expect(container.querySelector("input")).toBeTruthy()
    await act(async () => {
      vi.runAllTimers()
    })
    expect(container.querySelector("input")).toBeNull()
    vi.useRealTimers()
  })

  it("renders NOTHING for a signed-in visitor — we already know their wallet", async () => {
    auth.user = { id: "u1" }
    const { container } = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    await new Promise((r) => setTimeout(r, 20)) // let every answer land: absence is also true before the first one
    expect(container.querySelector("input")).toBeNull()
    // Assert the ABSENCE of the whole section, not just of the input: the copy
    // ("What's your collection worth?") is the half the user asked to remove.
    expect(container.querySelector("[data-rpc-wallet-band]")).toBeNull()
    expect(container.textContent ?? "").not.toContain("collection worth")
  })

  it("renders nothing for a signed-in visitor on the insights placement too", async () => {
    auth.user = { id: "u1" }
    mockPath = "/insights/first-mint"
    const { container } = render(<WalletSearchBand scope="insights" />)
    await waitFor(() => expect(container.querySelector("input")).toBeNull())
  })

  it("re-appears when that session ends", async () => {
    auth.user = { id: "u1" }
    const { container } = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    await waitFor(() => expect(container.querySelector("input")).toBeNull())
    act(() => {
      auth.onChange?.("SIGNED_OUT", null)
    })
    await waitFor(() => expect(container.querySelector("input")).toBeTruthy())
  })

  it("KEEPS the band when the auth read FAILS (a failed read is not a session)", async () => {
    auth.rejects = true
    const { container } = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    await waitFor(() => expect(container.querySelector("input")).toBeTruthy())
    // and again when the browser client itself cannot be constructed
    cleanup()
    auth.rejects = false
    auth.throws = true
    const b = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    await waitFor(() => expect(b.container.querySelector("input")).toBeTruthy())
  })

  it("keeps the touch target at or above the 44px mobile minimum (§9)", () => {
    const { container } = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    const form = container.querySelector("form") as HTMLFormElement
    expect(parseInt(form.style.height, 10)).toBeGreaterThanOrEqual(44)
  })

  it("keeps the input's flex in CSS, not inline — inline, a 300px BASIS becomes a 300px HEIGHT", () => {
    // MEASURED 2026-08-22, Chromium at 390x844: the band rendered 350px tall
    // because the input wrapper carried style={{flex:"1 1 300px"}}. flex-basis
    // sizes the MAIN axis, the <=640px rule below flips that axis from width to
    // height, and a media query cannot override an inline style. 102px after.
    const { container } = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    const wrapper = container.querySelector(".rpc-wsb-input") as HTMLElement
    expect(wrapper).toBeTruthy()
    // Assert the ABSENCE of the unoverridable declaration, in either spelling.
    expect(wrapper.style.flex).toBe("")
    expect(wrapper.style.flexBasis).toBe("")
    // maxWidth is breakpoint-INDEPENDENT, so it legitimately stays inline.
    expect(wrapper.style.maxWidth).toBe("420px")
  })

  it("ships the mobile override that the CSS move exists for", () => {
    const { container } = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    const css = (container.querySelector("style")?.textContent ?? "").replace(/\s+/g, "")
    // Row layout keeps the grow/shrink/basis it always had…
    expect(css).toContain(".rpc-wsb-input{flex:11300px;}")
    // …and the column layout must neutralise the basis. Pinned INSIDE the
    // media block, not anywhere in the sheet: outside it the rule is inert.
    const mobile = css.slice(css.indexOf("@media(max-width:640px){"))
    expect(mobile).toContain(".rpc-wsb-input{flex:00auto;}")
  })

  it("uses no literal hex and no literal font-family strings (§0)", () => {
    const { container } = render(<WalletSearchBand scope="collection" collectionId="nba-top-shot" />)
    const html = container.innerHTML
    // #fff on the red CTA is the documented brand-exception in WalletSearch.
    const hexes = (html.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).filter(
      (h) => h.toLowerCase() !== "#fff"
    )
    expect(hexes).toEqual([])
    expect(html).not.toContain("Barlow Condensed")
    expect(html).not.toContain("Share Tech Mono")
  })
})

// 2026-12-25 (phone design pass). The collection layout mounts the band twice, "top" before the
// page and "bottom" after it, and each mount answers for its own place. Read at 390 px that day the
// band and the header filled the first screen of an edition page; the Moment's name and price
// began on the second.
describe("WalletSearchBand — where it sits on a collection page (2026-12-25)", () => {
  const BAND = "[data-rpc-wallet-band], [data-rpc-panini-band]"
  function mounts(path: string, id: string) {
    mockPath = path
    const top = render(<WalletSearchBand scope="collection" collectionId={id} placement="top" />)
    const topCount = top.container.querySelectorAll(BAND).length
    cleanup()
    const bottom = render(<WalletSearchBand scope="collection" collectionId={id} placement="bottom" />)
    const bottomCount = bottom.container.querySelectorAll(BAND).length
    const placement = bottom.container.querySelector(BAND)?.getAttribute("data-placement") ?? null
    cleanup()
    return { topCount, bottomCount, placement }
  }

  it.each([
    ["/nba-top-shot/overview", "nba-top-shot"],
    ["/nba-top-shot/packs", "nba-top-shot"],
    ["/nfl-all-day/market", "nfl-all-day"],
    ["/panini-blockchain/market", "panini-blockchain"],
  ])("a tab page %s carries it above the page and not below", (path, id) => {
    expect(mounts(path, id)).toMatchObject({ topCount: 1, bottomCount: 0 })
  })

  it.each([
    ["/nba-top-shot/player/lebron-james", "nba-top-shot"],
    ["/nba-top-shot/set/base-set", "nba-top-shot"],
    ["/nba-top-shot/pack/dist/1234", "nba-top-shot"],
    ["/nfl-all-day/team/steelers", "nfl-all-day"],
    ["/panini-blockchain/product/prizm-world-cup", "panini-blockchain"],
  ])("an entity page %s carries it below the page's content and not above", (path, id) => {
    expect(mounts(path, id)).toEqual({ topCount: 0, bottomCount: 1, placement: "bottom" })
  })

  it.each([
    ["/nba-top-shot/edition/223:7506::19", "nba-top-shot"],
    ["/nfl-all-day/edition/1234", "nfl-all-day"],
    ["/panini-blockchain/edition/packcard-2420_538246_12857312_29", "panini-blockchain"],
  ])("an edition page with its own look-up prompt %s carries no band at all", (path, id) => {
    expect(mounts(path, id)).toMatchObject({ topCount: 0, bottomCount: 0 })
  })

  it("an edition page of a collection with NO prompt of its own keeps the band, below the content", () => {
    // UFC Strike has no entry in lib/auth/anon-value-cta-copy.ts, so its edition page asks nothing itself.
    expect(mounts("/ufc/edition/SOME-KEY", "ufc")).toEqual({ topCount: 0, bottomCount: 1, placement: "bottom" })
  })

  it("the two mounts never both render, on any of these paths", () => {
    for (const [path, id] of [
      ["/nba-top-shot/overview", "nba-top-shot"], ["/nba-top-shot/sniper", "nba-top-shot"], ["/nba-top-shot/player/x", "nba-top-shot"],
      ["/nba-top-shot/edition/1:2", "nba-top-shot"], ["/ufc/edition/K", "ufc"], ["/panini-blockchain/line/prizm", "panini-blockchain"],
      ["/nba-top-shot/collection", "nba-top-shot"], ["/disney-pinnacle/character/stitch", "disney-pinnacle"],
    ] as const) {
      const m = mounts(path, id)
      expect(m.topCount + m.bottomCount, path).toBeLessThanOrEqual(1)
    }
  })
})
