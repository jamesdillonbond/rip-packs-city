// @vitest-environment jsdom
//
// Phone design pass, 2026-12-26 (Trevor, 9:47 AM PT: "Keep going").
//
// A sweep of every public route at 390px looked for long runs of prose. What it found that is
// pinned here:
//   · collection overview, News & Updates: Pinnacle's eleven items were 1,382px on a phone and
//     All Day's six 768px, above Team checklists and Tools. A phone lists the newest three,
//     then "Show all N updates". A list of four or fewer is shown whole. A desktop lists all.
//   · three explanations at the top of a page fold on a phone: Compare collections (75 words,
//     189px), the MFL and Ballerz overview intro (63 words, 187px on Ballerz), and the one
//     METHOD sentence of the Panini pack note (the note was 160 words, 307px). What a reader
//     must not miss (Ballerz carry no price; a pack's mean is not a sale price) stays drawn.
// jsdom has no layout: the pixels were measured on the live site.
import React from "react"
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, cleanup, fireEvent, waitFor } from "@testing-library/react"
import { readFileSync } from "node:fs"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

vi.mock("@/components/InsiderSignalsPanel", () => ({ default: () => null }))
vi.mock("@/components/marketplace-status", () => ({ MarketplaceStatusBanner: () => null }))
vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children?: React.ReactNode; href?: string } & Record<string, unknown>) => (
    <a href={typeof href === "string" ? href : "#"} {...props}>{children}</a>
  ),
}))

import OverviewPage from "@/app/(collections)/[collection]/overview/CollectionOverviewClient"
import PaniniScopeBar, { SCOPE_CHIPS_AS_SELECT_OVER, type PaniniScope } from "@/components/collection/PaniniScopeBar"
import { COLLECTIONS } from "@/lib/collections"

function setViewport(phone: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: phone && /max-width:\s*640px/.test(q),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  }))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const withNews = COLLECTIONS.filter((c) => (c.news?.length ?? 0) > 0)
const long = withNews.find((c) => (c.news?.length ?? 0) > 4)
const short = withNews.find((c) => (c.news?.length ?? 0) <= 4)

describe("collection overview, News & Updates: a phone lists three, then Show all", () => {
  // Not vacuous: the registry must hold one list of each kind, or these cases measure nothing.
  it("the registry has a long news list and a short one to test against", () => {
    expect(long, "a collection with more than four news items").toBeTruthy()
    expect(short, "a collection with one to four news items").toBeTruthy()
  })

  it("a long list shows its newest three on a phone, and the button opens all of them", async () => {
    setViewport(true)
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({}) } as Response)))
    const total = long!.news!.length
    const r = render(<OverviewPage collection={long!.id} />)
    const list = await waitFor(() => r.getByTestId("overview-news"))
    await waitFor(() => expect(list.querySelectorAll("a").length).toBe(3))
    // The newest three, in the registry's order.
    expect(Array.from(list.querySelectorAll("a")).map((a) => a.getAttribute("href"))).toEqual(long!.news!.slice(0, 3).map((n) => n.url))
    const toggle = r.getByTestId("overview-news-toggle")
    expect(toggle.textContent).toContain(`Show all ${total} updates`)
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(toggle)
    expect(r.getByTestId("overview-news").querySelectorAll("a").length).toBe(total)
    expect(r.getByTestId("overview-news-toggle").getAttribute("aria-expanded")).toBe("true")
  })

  it("a desktop lists every item and draws no button", async () => {
    setViewport(false)
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({}) } as Response)))
    const r = render(<OverviewPage collection={long!.id} />)
    const list = await waitFor(() => r.getByTestId("overview-news"))
    expect(list.querySelectorAll("a").length).toBe(long!.news!.length)
    expect(r.queryByTestId("overview-news-toggle")).toBeNull()
  })

  it("a list of four or fewer is shown whole on a phone: no button to reveal one more item", async () => {
    setViewport(true)
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({}) } as Response)))
    const r = render(<OverviewPage collection={short!.id} />)
    const list = await waitFor(() => r.getByTestId("overview-news"))
    expect(list.querySelectorAll("a").length).toBe(short!.news!.length)
    expect(r.queryByTestId("overview-news-toggle")).toBeNull()
  })
})

describe("explanations at the top of a page fold on a phone; what must not be missed stays drawn", () => {
  it("Compare collections: the how-it-works paragraph is inside the clamp", () => {
    const src = stripComments(readFileSync("app/trades/compare/CompareClient.tsx", "utf8"))
    const open = src.indexOf('<ClampOnPhone testId="compare-intro">')
    const close = src.indexOf("</ClampOnPhone>", open)
    expect(open).toBeGreaterThan(-1)
    expect(close).toBeGreaterThan(open)
    const inside = src.slice(open, close)
    expect(inside).toContain("Enter two NBA Top Shot usernames")
    expect(inside).toContain("One copy of every edition always stays with its owner.")
    expect((inside.match(/<p\b/g) ?? []).length).toBe(1)
  })

  it("MFL and Ballerz overview: the description is clamped, and 'Ballerz are not priced' is its own line after it", () => {
    const src = stripComments(readFileSync("components/item-collection/ItemViews.tsx", "utf8"))
    const open = src.indexOf('<ClampOnPhone testId="item-overview-intro">')
    const close = src.indexOf("</ClampOnPhone>", open)
    expect(open).toBeGreaterThan(-1)
    const inside = src.slice(open, close)
    expect(inside).toContain("Every MFL Player, Club and Pack is one of a kind")
    expect(inside).toContain("Every Baller is one of a kind")
    expect(inside).not.toContain("not priced")
    const after = src.slice(close, close + 400)
    expect(after).toMatch(/data-fact="ballerz-not-priced">\s*Ballerz are not priced: there are too few recent sales to price one fairly\.\s*<\/p>/)
    // Said once, and only where Ballerz is the collection.
    expect((src.match(/Ballerz are not priced/g) ?? []).length).toBe(1)
    expect(after).toMatch(/\{isMfl \? null : \(/)
  })

  it("Panini pack note: only the method sentence folds; how to read the figures does not", () => {
    const src = stripComments(readFileSync("components/packs/PaniniPackMarket.tsx", "utf8"))
    const open = src.indexOf('<span className="rpc-phone-fold" id="pack-ev-method-note"')
    const close = src.indexOf("</span>", open)
    expect(open).toBeGreaterThan(-1)
    const folded = src.slice(open, close)
    expect(folded).toContain("Pack EV is modeled for the standard Hobby and FOTL packs")
    expect(folded).toContain("show\n          market stats and say so.")
    for (const kept of [
      "Sealed Panini NFT packs",
      "as of RPC&apos;s last walk.",
      "Read the typical pull first",
      "not a simulated median pack",
      "it is indicative pull value, not what the cards would sell for.",
    ]) {
      expect(src, kept).toContain(kept)
      expect(folded, kept).not.toContain(kept)
    }
    // The button names what it opens, says whether it is open, and points at the folded text.
    expect(src).toMatch(/className="rpc-clamp-toggle"\s+data-testid="pack-ev-method-toggle"\s+aria-expanded=\{methodOpen\}\s+aria-controls="pack-ev-method-note"/)
    expect(src).toContain("How pack EV is modeled")
  })
})

// The Panini Packs tab drew one chip per sport: 17 of them wrapped to seven rows on a phone.
describe("Panini packs: a long list of sports is one select on a phone", () => {
  const src = stripComments(readFileSync("components/packs/PaniniPackMarket.tsx", "utf8"))
  const css = stripComments(readFileSync("app/rpc-tokens.css", "utf8")).replace(/\s+/g, "")
  const phoneAt = css.indexOf("@media(max-width:640px){.rpc-phone-fold[data-open")

  it("the select and the chips set the same state, and only a long list gets the select", () => {
    expect(src).toMatch(/sports\.length \+ 1 > SPORT_CHIPS_AS_SELECT_OVER \? \(\s*<select\s+aria-label="Filter packs by sport"\s+className="rpc-filter-select rpc-on-phone"/)
    expect(src).toMatch(/value=\{sport\}\s+onChange=\{\(e\) => setSport\(e\.target\.value\)\}/)
    expect(src).toContain('className={sports.length + 1 > SPORT_CHIPS_AS_SELECT_OVER ? "rpc-off-phone" : undefined}')
    expect(src).toMatch(/const SPORT_CHIPS_AS_SELECT_OVER = 8\b/)
    // The select lists what the chips list: the same array, "All" first.
    expect((src.match(/\[\["", data\.products\.length\] as \[string, number\], \.\.\.sports\]\.map/g) ?? []).length).toBe(2)
  })

  it("the stylesheet draws exactly one of the two at each width", () => {
    expect(phoneAt).toBeGreaterThan(-1)
    const before = css.slice(0, phoneAt)
    expect(before).toContain(".rpc-on-phone{display:none;}")
    expect(before).not.toContain(".rpc-off-phone")
    expect(css.slice(phoneAt)).toContain(".rpc-on-phone{display:block;}.rpc-off-phone{display:none!important;}")
  })
})

// The chips the live Panini (and Candy) tabs draw are the "League or brand" bar, on every tab.
// On the Packs tab there were 19 of them: eight wrapped rows on a phone, about 340px.
describe("League or brand bar: a long list is one select on a phone", () => {
  const props = (n: number) => Array.from({ length: n }, (_, i) => ({ slug: `league-${i}`, name: `League ${i}`, sort_order: i }))
  const scopeOf = (n: number, slug = ""): { scope: PaniniScope; setSlug: ReturnType<typeof vi.fn> } => {
    const setSlug = vi.fn()
    const index = { properties: props(n) } as unknown as NonNullable<PaniniScope["index"]>
    return { setSlug, scope: { index, failed: false, slug, name: slug ? "League 2" : null, pending: false, setSlug } }
  }

  it("more than eight choices: a select with every choice, in the chips' order, that sets the same scope", () => {
    const n = SCOPE_CHIPS_AS_SELECT_OVER // + "All" = one over the limit
    const { scope, setSlug } = scopeOf(n, "league-2")
    const counts = new Map(props(n).map((p, i) => [p.slug, 100 - i]))
    const c = render(<PaniniScopeBar scope={scope} counts={counts} total={395} />).container
    const select = c.querySelector('[data-testid="panini-scope-select"]') as HTMLSelectElement
    expect(select).toBeTruthy()
    expect(select.className).toBe("rpc-filter-select rpc-on-phone")
    expect(select.getAttribute("aria-label")).toBe("League or brand")
    expect(select.value).toBe("league-2")
    const chips = Array.from(c.querySelectorAll('[data-testid="panini-scope-bar"] button'))
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(chips.map((b) => b.textContent))
    expect(select.options[0].textContent).toBe("All · 395")
    expect(select.options[1].textContent).toBe("League 0 · 100")
    expect(c.querySelector('[data-testid="panini-scope-bar"]')!.className).toBe("rpc-off-phone")
    fireEvent.change(select, { target: { value: "league-5" } })
    expect(setSlug).toHaveBeenCalledWith("league-5")
    fireEvent.change(select, { target: { value: "" } })
    expect(setSlug).toHaveBeenLastCalledWith("")
  })

  it("eight choices or fewer: chips at every width, no select", () => {
    const { scope } = scopeOf(SCOPE_CHIPS_AS_SELECT_OVER - 1)
    const c = render(<PaniniScopeBar scope={scope} />).container
    expect(c.querySelector('[data-testid="panini-scope-select"]')).toBeNull()
    const bar = c.querySelector('[data-testid="panini-scope-bar"]')!
    expect(bar.className).toBe("")
    expect(bar.querySelectorAll("button").length).toBe(SCOPE_CHIPS_AS_SELECT_OVER)
  })
})
