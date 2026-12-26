// @vitest-environment jsdom
//
// The phone design pass of 2026-12-25 (Trevor: "optimization for mobile, cleaning up clutter …
// how actual users have navigated the website over the past month").
//
// What was measured that day, at 390 px against production and in 30 days of usage_events:
//   · On every collection page the header chrome (site header, feature ticker, breadcrumb, title
//     row, switcher, tabs) ended at 250 px and the wallet band under it at ~360, so a page's own
//     content began on the lower half of the first screen. With these rules the chrome ends at 151.
//   · An edition page (the largest landing: 138 landings, 119 of them one-page visits) showed
//     nothing of its Moment on the first screen, its name at the bottom of the second and its
//     price on the fourth.
//   · The footer's ~60 links stacked into one column of 44 px rows: about 2,800 px under every page.
//
// jsdom has no layout, so none of that can be measured here. What CAN be pinned is the part a
// later edit would silently undo: which elements carry the hooks, that the rules sit inside the
// phone-width media block (and nowhere else), and that nothing a reader or crawler needs is
// removed from the page. The pixel checks live in scripts/qa and the e2e mobile specs.

import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, fireEvent } from "@testing-library/react"
import { readFileSync } from "node:fs"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

const ticker = vi.hoisted(() => ({ closed: false }))
vi.mock("@/lib/collection/closed-market-chrome", async (orig) => {
  const actual = await orig<typeof import("@/lib/collection/closed-market-chrome")>()
  return {
    ...actual,
    tickerStatusLabel: (slug: string) => (ticker.closed ? actual.TICKER_STATUS_CLOSED : actual.tickerStatusLabel(slug)),
  }
})
vi.mock("@/components/CollectionSwitcher", () => ({ default: () => <div data-testid="switcher" /> }))
vi.mock("@/components/collection-tab-bar", () => ({ CollectionTabBar: () => <div data-testid="tab-bar" /> }))
vi.mock("@/components/CollectionHeading", () => ({
  default: ({ collection }: { collection: { label: string } }) => <h1 data-testid="heading">{collection.label}</h1>,
}))

import { CollectionTicker, CollectionBanner } from "@/components/collection-chrome"
import FooterLinkGroup from "@/components/FooterLinkGroup"
import SiteFooter from "@/components/SiteFooter"
import { getCollection } from "@/lib/collections"

const TOPSHOT = getCollection("nba-top-shot")!

afterEach(() => {
  cleanup()
  ticker.closed = false
})

/** The body of the first `@media (max-width:640px)` block in a stylesheet string, braces balanced. */
function phoneBlock(css: string): string {
  const m = /@media\s*\(\s*max-width:\s*640px\s*\)\s*\{/.exec(css)
  if (!m) return ""
  let depth = 1
  let i = m.index + m[0].length
  const start = i
  for (; i < css.length && depth > 0; i++) {
    if (css[i] === "{") depth++
    else if (css[i] === "}") depth--
  }
  return css.slice(start, i - 1)
}

describe("collection header at phone width", () => {
  // RE-PINNED 12-25 evening: a trading collection's ticker was first hidden at phone width, then
  // removed at every width (Trevor's call). Nothing is rendered for it, so no rule has to hide it.
  it("a trading collection has no ticker at all; a closed market's is marked as a notice", () => {
    const live = render(<CollectionTicker collection={TOPSHOT} />)
    expect(live.container.innerHTML).toBe("")
    cleanup()
    ticker.closed = true
    const closed = render(<CollectionTicker collection={TOPSHOT} />)
    expect(closed.container.textContent).toContain("CLOSED")
    expect(closed.container.querySelector(".rpc-coll-ticker")?.getAttribute("data-ticker-status")).toBe("notice")
  })

  it("the banner tags its breadcrumb and its title row, and the heading lives in the title row", () => {
    const { container } = render(<CollectionBanner collection={TOPSHOT} />)
    expect(container.querySelectorAll(".rpc-coll-crumb").length).toBe(1)
    const title = container.querySelector(".rpc-coll-titlerow")
    expect(title).toBeTruthy()
    expect(title!.querySelector("[data-testid='heading']")).toBeTruthy()
    // The switcher and the tabs are what a phone keeps: they must not sit inside either hidden row.
    for (const kept of ["switcher", "tab-bar"]) {
      const el = container.querySelector(`[data-testid='${kept}']`)!
      expect(el.closest(".rpc-coll-crumb, .rpc-coll-titlerow"), kept).toBeNull()
    }
  })

  it("the phone rules hide the breadcrumb, never a ticker, and keep the title row readable by a screen reader", () => {
    const css = stripComments(readFileSync("app/(collections)/layout.tsx", "utf8")).replace(/\s+/g, "")
    const phone = phoneBlock(css)
    // The only ticker left is a closed market's, which states a fact: no rule hides a ticker.
    expect(css).not.toContain("rpc-coll-ticker")
    expect(phone).toContain(".rpc-coll-crumb{display:none!important;}")
    // The title row is the tab pages' <h1>. display:none would take it from screen readers.
    const titleRule = /\.rpc-coll-titlerow\{([^}]*)\}/.exec(phone)?.[1] ?? ""
    expect(titleRule).toContain("clip:rect(0,0,0,0)")
    expect(titleRule).not.toContain("display:none")
    // And none of it applies above phone width.
    const outside = css.replace(phone, "")
    expect(outside).not.toContain(".rpc-coll-crumb{")
    expect(outside).not.toContain(".rpc-coll-titlerow{")
  })
})

describe("footer link columns fold on a phone", () => {
  it("a column starts closed, keeps its links in the page, and its button opens and closes it", () => {
    const { container, getByRole } = render(
      <FooterLinkGroup label="Market" groupId="market">
        <a href="#market">Market</a>
        <a href="#sniper">Sniper</a>
      </FooterLinkGroup>,
    )
    const group = container.querySelector(".rpc-footer-group")!
    const button = getByRole("button", { name: /Market/ })
    expect(group.getAttribute("data-open")).toBe("false")
    expect(group.getAttribute("data-ia-footer-group")).toBe("market")
    expect(button.getAttribute("aria-expanded")).toBe("false")
    // Closed is a CSS state at phone width only: the links are always rendered.
    expect(container.querySelectorAll(".rpc-footer-group-links a").length).toBe(2)
    expect(button.getAttribute("aria-controls")).toBe(container.querySelector(".rpc-footer-group-links")!.id)

    fireEvent.click(button)
    expect(group.getAttribute("data-open")).toBe("true")
    expect(button.getAttribute("aria-expanded")).toBe("true")
    fireEvent.click(button)
    expect(group.getAttribute("data-open")).toBe("false")
  })

  it("every link column of the footer is one, and no explore link sits outside a column", () => {
    const { container } = render(<SiteFooter />)
    const nav = container.querySelector("nav.rpc-footer-nav")!
    const groups = nav.querySelectorAll(".rpc-footer-group")
    // Market, Packs, Collectors, Trade, Insights, Collections.
    expect(groups.length).toBe(6)
    const all = nav.querySelectorAll("a").length
    const inGroups = nav.querySelectorAll(".rpc-footer-group .rpc-footer-group-links a").length
    expect(all).toBeGreaterThan(30)
    expect(inGroups).toBe(all)
  })

  it("the closed state hides a list at phone width only", () => {
    const { container } = render(<SiteFooter />)
    const css = (container.querySelector("footer style")?.textContent ?? "").replace(/\s+/g, "")
    const phone = phoneBlock(css)
    const closedRule = '.rpc-footer-group[data-open="false"].rpc-footer-group-links{display:none;}'
    expect(phone).toContain(closedRule)
    expect(css.replace(phone, "")).not.toContain("rpc-footer-group-links{display:none")
    // Above phone width the button is not drawn and the list always is.
    expect(css.replace(phone, "")).toContain(".rpc-footer-group-toggle{display:none;}")
    // 44 px is the tap floor for navigation (RPC_DESIGN_SYSTEM §9).
    expect(phone).toMatch(/\.rpc-footer-group-toggle\{[^}]*min-height:44px/)
  })
})

describe("edition page hero: the name and the price come first on a phone", () => {
  const page = stripComments(readFileSync("app/(collections)/[collection]/edition/[slug]/page.tsx", "utf8"))
  const tokens = stripComments(readFileSync("app/rpc-tokens.css", "utf8")).replace(/\s+/g, "")

  it("the head block holds the h1 and the hero FMV, inside the info column, after the slab", () => {
    const slab = page.indexOf('className="rpc-edition-slab"')
    const info = page.indexOf('className="rpc-edition-info"')
    const head = page.indexOf('className="rpc-edition-head"')
    const h1 = page.indexOf("<h1", head)
    const price = page.indexOf('data-testid="edition-hero-fmv"')
    const block = page.indexOf("<OnTheBlockLink", head)
    for (const [name, at] of Object.entries({ slab, info, head, h1, price, block })) expect(at, name).toBeGreaterThan(-1)
    expect(slab).toBeLessThan(info)
    expect(info).toBeLessThan(head)
    expect(head).toBeLessThan(h1)
    expect(h1).toBeLessThan(price)
    // The head closes before the rest of the column: the look-up prompt and the chips stay under the slab.
    expect(price).toBeLessThan(block)
    expect((page.slice(head, price).match(/<h1/g) ?? []).length).toBe(1)
  })

  it("the hero FMV has the same gate as the FMV sentence: a real FMV, on an open market", () => {
    const price = page.indexOf('data-testid="edition-hero-fmv"')
    const before = page.slice(0, price)
    const gate = before.slice(before.lastIndexOf("{fmvAvailable"))
    expect(gate.replace(/\s+/g, " ")).toMatch(/^\{fmvAvailable && !marketClosed && \(\s*<div className="rpc-edition-price"/)
    // No confidence tier beside it (CLAUDE.md: FMV confidence is internal).
    const line = page.slice(price, page.indexOf("</div>", price))
    expect(line).not.toMatch(/confidence/i)
  })

  it("the reorder and the narrower slab are phone-width rules; desktop keeps the two columns", () => {
    const at = tokens.indexOf(".rpc-edition-slab{width:100%;max-width:320px;}")
    expect(at).toBeGreaterThan(-1)
    const m = /@media\(max-width:640px\)\{\.rpc-edition-info\{display:contents;\}\.rpc-edition-info>\*\{min-width:0;\}\.rpc-edition-head\{order:-1;gap:6px;\}\.rpc-edition-slab\{max-width:250px;margin-inline:auto;\}\.rpc-entity-hero\[data-rpc-anon-value-cta\]\{order:2;\}\.rpc-edition-stats\{grid-template-columns:minmax\(0,1fr\)minmax\(0,1fr\);gap:8px;\}\}/.exec(tokens)
    expect(m).toBeTruthy()
    // Outside that block neither rule exists, so a desktop hero is the slab beside the column.
    const outside = tokens.replace(m![0], "")
    expect(outside).not.toContain("display:contents;}.rpc-edition-head")
    expect(outside).not.toMatch(/\.rpc-edition-head\{[^}]*order:/)
    // The classes carry the layout: an inline display or max-width could not be overridden.
    expect(page).not.toMatch(/className="rpc-edition-(info|head|slab)"\s+style=/)
  })

  // 12-25, first deploy: `display: contents` on the info column made its children the hero
  // grid's own items. A grid item's min-width is auto, the look-up prompt holds a text input
  // (274px by default), and the hero's phone track was a bare 1fr, which grows to its widest
  // item: an edition page was 339px wide on a 320px screen. jsdom has no layout; these are the
  // two rules that hold the hero to the screen, and e2e/mobile-layout.spec.ts measures the page.
  it("the unwrapped column's children cannot widen the hero: min-width 0 and a minmax(0, 1fr) track", () => {
    expect(tokens).toContain(".rpc-edition-info{display:contents;}.rpc-edition-info>*{min-width:0;}")
    expect(tokens).toContain(
      "@media(max-width:640px){.rpc-entity-hero,.rpc-entity-hero--240,.rpc-entity-hero--260{grid-template-columns:minmax(0,1fr);gap:16px;}",
    )
    expect(tokens).not.toMatch(/\.rpc-entity-hero--260\{grid-template-columns:1fr;/)
    const e2e = readFileSync("e2e/mobile-layout.spec.ts", "utf8")
    const routes = e2e.slice(e2e.indexOf("const ROUTES = ["), e2e.indexOf("\n]\n", e2e.indexOf("const ROUTES = [")))
    expect(stripComments(routes)).toMatch(/"\/nba-top-shot\/edition\/[^"]+",/)
  })

  // 12-25 evening: a player page's portrait was a 240px square above the name on a phone.
  it("a player hero keeps two columns on a phone: a 96px portrait beside the name, in a track that cannot grow", () => {
    expect(tokens).toContain(
      "gap:16px;}.rpc-entity-hero.rpc-entity-hero--240{grid-template-columns:96pxminmax(0,1fr);gap:14px;}}",
    )
    // Only the two player pages use the --240 hero, so the rule cannot reach an edition or a pack page.
    const users = [
      "app/players/[slug]/page.tsx",
      "app/(collections)/[collection]/player/[slug]/page.tsx",
    ]
    for (const f of users) expect(readFileSync(f, "utf8"), f).toContain('className="rpc-entity-hero rpc-entity-hero--240"')
    expect(readFileSync("app/(collections)/[collection]/edition/[slug]/page.tsx", "utf8")).not.toContain("rpc-entity-hero--240")
    expect(readFileSync("app/(collections)/[collection]/pack/dist/[distId]/page.tsx", "utf8")).not.toContain("rpc-entity-hero--240")
  })

  it("the price tiles are a stylesheet grid, two across in the phone block", () => {
    expect(tokens).toContain(".rpc-edition-stats{margin-top:14px;display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;}")
    expect((page.match(/<section className="rpc-edition-stats">/g) ?? []).length).toBe(1)
    const at = page.indexOf('<section className="rpc-edition-stats">')
    expect(page.slice(at, at + 400)).toMatch(/label="Current FMV"/)
  })
})

// RE-PINNED 12-25 7:19 PM PT (Trevor: "Do it all", on "should the menu take that slot instead of
// sitting in the header"). For three deploys the menu was a button at the end of both headers.
// It opens from the phone bar's first tab now; what the headers keep is the room it took.
describe("site header at phone width: no menu button, and the theme switch stays in the menu", () => {
  const header = stripComments(readFileSync("components/GlobalSiteHeader.tsx", "utf8"))
  const home = stripComments(readFileSync("components/HomePageMarketing.tsx", "utf8"))

  it("neither header mounts the menu; the phone bar does, once", () => {
    expect(header).not.toContain("SiteMenu")
    expect(home).not.toContain("SiteMenu")
    const bar = stripComments(readFileSync("components/MobileNav.tsx", "utf8"))
    expect((bar.match(/<SiteMenu\b/g) ?? []).length).toBe(1)
    // …and the bar is mounted by the root layout, so every page has the menu.
    expect(stripComments(readFileSync("app/layout.tsx", "utf8"))).toContain("<MobileNav />")
  })

  it("the theme switch is out of the phone header (it is in the menu sheet and the footer), and nowhere wider", () => {
    const css = header.replace(/\s+/g, "")
    expect(css).toContain("@media(max-width:767.98px){.rpc-gsh-theme{display:none!important;}}")
    expect((css.match(/\.rpc-gsh-theme\{/g) ?? []).length).toBe(1)
    expect(header).toMatch(/<span className="rpc-gsh-theme"[^>]*><ThemeToggle \/><\/span>/)
    expect(stripComments(readFileSync("components/SiteMenu.tsx", "utf8"))).toContain("<ThemeToggle />")
    const homeCss = home.replace(/\s+/g, "")
    const block = /@media\(max-width:768px\)\{(.*?)\}@media/.exec(homeCss)?.[1] ?? ""
    expect(block).toContain(".rpc-home-nava{display:none;}")
    expect(homeCss).not.toContain("rpc-site-menu-btn")
  })

  // The first deploy of the menu button put the home header 30 px past a 320 px screen; these two
  // rules made room. The button has moved to the phone bar; the rules stay because the row is
  // cleaner for them (the site header on every other page drops its handle at phone width too).
  it("the home header drops its handle and its emptied nav at phone width", () => {
    const homeCss = home.replace(/\s+/g, "")
    expect(home).toContain('<div className="rpc-home-header-label">')
    expect(homeCss).toMatch(/@media\(max-width:480px\)\{\.rpc-home-header-label\{display:none;\}\.rpc-home-header-inner\{gap:8px!important;\}\}/)
    const block = /@media\(max-width:768px\)\{(.*?)\}@media/.exec(homeCss)?.[1] ?? ""
    expect(block).toContain(".rpc-home-nav{display:none!important;}")
    // Above phone width the handle and the nav are both drawn.
    const outside = homeCss.replace(block, "").replace(/@media\(max-width:480px\)\{[^@]*\}\}/, "")
    expect(outside).not.toContain(".rpc-home-header-label{display:none")
    expect(outside).not.toContain(".rpc-home-nav{display:none")
  })
})

describe("Insights hub: a board is a row at phone width", () => {
  const src = stripComments(readFileSync("app/insights/page.tsx", "utf8"))
  const css = src.slice(src.indexOf("const CSS = `")).replace(/\s+/g, "")
  const phone = phoneBlock(css)

  it("the row keeps the stat, the title and two lines of the description; the eyebrow and the call to action go", () => {
    expect(phone).toContain(".rpc-ins-card-eyebrow{display:none;}")
    expect(phone).toContain(".rpc-ins-card-cta{display:none;}")
    expect(phone).toMatch(/\.rpc-ins-card-blurb\{[^}]*-webkit-line-clamp:2;/)
    expect(phone).not.toMatch(/\.rpc-ins-card-(stat|title)\{[^}]*display:none/)
  })

  it("a board that is not live yet still says so, and draws no chevron", () => {
    expect(phone).toContain(".rpc-ins-card-soon.rpc-ins-card-cta{display:block;")
    expect(phone).toContain(".rpc-ins-card-soon::after{content:none;}")
    // Order matters: the exception must come after the rule it overrides.
    expect(phone.indexOf(".rpc-ins-card-soon.rpc-ins-card-cta{display:block;")).toBeGreaterThan(phone.indexOf(".rpc-ins-card-cta{display:none;}"))
  })

  it("none of it applies above phone width", () => {
    const outside = css.replace(phone, "")
    expect(outside).not.toMatch(/\.rpc-ins-card-(eyebrow|cta)\{display:none/)
    expect(outside).not.toContain("-webkit-line-clamp")
  })

  it("the hub's opening line is one sentence of what it is, not a pitch", () => {
    const lede = /<p className="rpc-ins-lede">([\s\S]*?)<\/p>/.exec(src)?.[1] ?? ""
    const words = lede.replace(/&apos;/g, "'").trim().split(/\s+/).length
    expect(words).toBeGreaterThan(5)
    expect(words).toBeLessThan(20)
  })
})

describe("collection overview: the three KPI tiles are one strip on a phone", () => {
  const tokens = stripComments(readFileSync("app/rpc-tokens.css", "utf8")).replace(/\s+/g, "")
  const overview = stripComments(readFileSync("app/(collections)/[collection]/overview/CollectionOverviewClient.tsx", "utf8"))

  it("the phone rule no longer stacks the KPI row, and still stacks the two-column panels", () => {
    expect(tokens).toContain(".rpc-ov-kpi3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;}")
    expect(tokens).toMatch(/@media\(max-width:640px\)\{\.rpc-ov-2col\{grid-template-columns:1fr;\}\.rpc-ov-kpi3\{gap:8px;\}/)
    expect(tokens).not.toMatch(/\.rpc-ov-kpi3,\.rpc-ov-2col\{grid-template-columns:1fr;\}/)
    expect(tokens).not.toMatch(/\.rpc-ov-kpi3\{[^}]*grid-template-columns:1fr;/)
  })

  it("the tile still carries the class names the strip's rules reach it through", () => {
    expect((overview.match(/<div className="rpc-ov-kpi3">/g) ?? []).length).toBe(1)
    const card = overview.slice(overview.indexOf("function KpiCard"))
    expect(card).toContain('<section className="rpc-card"')
    expect(card).toContain('className="rpc-label"')
    expect(card).toContain('className="rpc-heading"')
  })
})

// Read at 390 px on 12-25: six Tools tiles one per row were 671 px, and three paragraphs of
// "About the Community" stood between Recent Top Sales and News / Team checklists / Tools.
describe("collection overview: tools two across and About last on a phone", () => {
  const tokens = stripComments(readFileSync("app/rpc-tokens.css", "utf8")).replace(/\s+/g, "")
  const overview = stripComments(readFileSync("app/(collections)/[collection]/overview/CollectionOverviewClient.tsx", "utf8"))
  const phone = /@media\(max-width:640px\)\{\.rpc-ov-2col\{[\s\S]*?\.rpc-ov-about\{order:99;\}\}/.exec(tokens)?.[0] ?? ""

  it("the Tools grid is a stylesheet grid, two across in the phone block", () => {
    expect(tokens).toContain(".rpc-ov-tools{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;}")
    expect(phone).toContain(".rpc-ov-tools{grid-template-columns:minmax(0,1fr)minmax(0,1fr);gap:8px;}")
    expect((overview.match(/<div className="rpc-ov-tools">/g) ?? []).length).toBe(1)
    // an inline grid would beat the stylesheet and put the tiles back one per row
    const tools = overview.slice(overview.indexOf('<div className="rpc-ov-tools">'))
    expect(tools.slice(0, 200)).not.toMatch(/gridTemplateColumns/)
    expect(overview).not.toMatch(/gridTemplateColumns: "repeat\(auto-fit, minmax\(160px, 1fr\)\)"/)
  })

  it("About is unwrapped from its pair and ordered last, in the phone block only", () => {
    expect(phone).toContain(".rpc-ov-sales-about{display:contents;}")
    expect(phone).toContain(".rpc-ov-about{order:99;}")
    const outside = tokens.replace(phone, "")
    expect(outside).not.toContain(".rpc-ov-sales-about{")
    expect(outside).not.toContain(".rpc-ov-about{")
    expect((overview.match(/className="rpc-ov-2col rpc-ov-sales-about"/g) ?? []).length).toBe(1)
    expect((overview.match(/className="rpc-card rpc-ov-about"/g) ?? []).length).toBe(1)
    // the About card is still inside the pair, after Recent Top Sales, so desktop is unchanged
    const pair = overview.indexOf('className="rpc-ov-2col rpc-ov-sales-about"')
    expect(overview.indexOf("Recent Top Sales", pair)).toBeGreaterThan(pair)
    expect(overview.indexOf('className="rpc-card rpc-ov-about"')).toBeGreaterThan(overview.indexOf("Recent Top Sales", pair))
  })

  it("the page column is a flex column, which is what order and display: contents rely on", () => {
    const root = /return \(\s*<div[^>]*style=\{\{([^}]*)\}\}/.exec(overview.slice(overview.indexOf("export default function")))?.[1] ?? ""
    expect(root).toMatch(/display: "flex"/)
    expect(root).toMatch(/flexDirection: "column"/)
  })
})

// 12-25 evening ("Do it all"). The dashboard's quick links were 11px text under the value chart.
describe("dashboard quick links are chips under the totals, 44 px tall on a phone", () => {
  const tokens = stripComments(readFileSync("app/rpc-tokens.css", "utf8")).replace(/\s+/g, "")
  const dash = stripComments(readFileSync("app/dashboard/DashboardClient.tsx", "utf8"))

  it("each quick link carries the chip class, and the chip is a tap target at phone width", () => {
    const strip = dash.slice(dash.indexOf('className="rpc-dash-quick"'), dash.indexOf("<ValueHistoryCard"))
    expect(strip.length).toBeGreaterThan(200)
    for (const href of ['"/market"', '"/nba-top-shot/sniper"', '"/insights"', '"/alerts"', '"/trades"']) {
      expect(strip, href).toMatch(new RegExp(`<Link href=${href.replace(/\//g, "\\/")}[^>]*className="rpc-dash-quick-link"`))
    }
    expect(tokens).toMatch(/\.rpc-dash-quick-link\{display:inline-flex;align-items:center;min-height:34px;/)
    expect(tokens).toMatch(/@media\(max-width:640px\)\{\.rpc-dash-quick-link\{min-height:44px;padding:014px;\}\}/)
  })

  it("the strip comes before the value chart in the page", () => {
    expect(dash.indexOf('className="rpc-dash-quick"')).toBeGreaterThan(-1)
    expect(dash.indexOf('className="rpc-dash-quick"')).toBeLessThan(dash.indexOf("<ValueHistoryCard"))
  })
})

// Read signed in at phone width on 12-25 (a CSS emulation in Trevor's Chrome): eight summary tiles,
// one per row, were 940 px above the pack list.
describe("pack history: the summary tiles are two across on a phone", () => {
  it("the tiles are a stylesheet grid with a two-column phone rule, and no inline grid", () => {
    const tokens = stripComments(readFileSync("app/rpc-tokens.css", "utf8")).replace(/\s+/g, "")
    const page = stripComments(readFileSync("app/dashboard/packs/PackHistoryClient.tsx", "utf8"))
    expect(tokens).toContain(".rpc-packhist-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;}")
    expect(tokens).toContain("@media(max-width:640px){.rpc-packhist-stats{grid-template-columns:minmax(0,1fr)minmax(0,1fr);gap:8px;}}")
    expect((page.match(/<section className="rpc-packhist-stats">/g) ?? []).length).toBe(1)
    const at = page.indexOf('<section className="rpc-packhist-stats">')
    expect(page.slice(at, at + 1200)).toMatch(/label="Packs ripped"/)
    expect(page).not.toMatch(/<section style=\{\{ display: "grid", gridTemplateColumns: "repeat\(auto-fit, minmax\(180px, 1fr\)\)"/)
  })
})

// 12-25 evening: an edition page is a landing for its price, so the play's description follows the
// price tiles instead of standing between the Moment and them.
describe("edition page: the description comes after the price tiles", () => {
  it("the upstream prose is rendered once, below the stats section", () => {
    const page = stripComments(readFileSync("app/(collections)/[collection]/edition/[slug]/page.tsx", "utf8"))
    const stats = page.indexOf('<section className="rpc-edition-stats">')
    const prose = page.indexOf("{editionDescription && (")
    expect(stats).toBeGreaterThan(-1)
    expect((page.match(/\{editionDescription && \(/g) ?? []).length).toBe(1)
    expect(prose).toBeGreaterThan(page.indexOf("</section>", stats))
    // …and still before the sections that follow the tiles (the thin-parallel estimate is the next one).
    expect(page.slice(page.indexOf("</section>", stats), prose).length).toBeLessThan(400)
  })
})

// The open menu must sit above everything else on the page. jsdom has no stacking, so this reads
// the two numbers that decide it: on the second deploy of 12-25 the sheet was 9100 against the
// --z-chat token (9000), and the concierge launcher, which is 9999 in its own file, floated over it.
describe("site menu: the sheet outranks every layer of the concierge", () => {
  it("its z-index is above the largest zIndex in SupportChat.tsx and above the phone bar", () => {
    const menu = stripComments(readFileSync("components/SiteMenu.tsx", "utf8")).replace(/\s+/g, "")
    const sheetZ = Number(/\.rpc-site-menu\{position:fixed;inset:[^;]+;z-index:(\d+);/.exec(menu)?.[1])
    const chat = readFileSync("components/SupportChat.tsx", "utf8")
    const chatZ = [...chat.matchAll(/zIndex:\s*(\d+)/g)].map((m) => Number(m[1]))
    const bar = readFileSync("components/MobileNav.tsx", "utf8")
    const barZ = [...bar.matchAll(/zIndex:\s*(\d+)/g)].map((m) => Number(m[1]))
    // Not vacuous: both files must yield numbers, or the comparison below proves nothing.
    expect(chatZ.length).toBeGreaterThan(0)
    expect(barZ.length).toBeGreaterThan(0)
    expect(Number.isFinite(sheetZ)).toBe(true)
    expect(sheetZ).toBeGreaterThan(Math.max(...chatZ))
    expect(sheetZ).toBeGreaterThan(Math.max(...barZ))
  })
})
