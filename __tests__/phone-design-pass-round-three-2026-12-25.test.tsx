// @vitest-environment jsdom
//
// Phone design pass, third round (2026-12-25, Trevor: "Leave nothing left unresolved").
//
// What this file holds: the items the evening report listed as still open, and what a second
// phone audit of nineteen more pages found.
//   · breadcrumb: one line on a phone, and the current page (the heading beneath it) not drawn
//   · pack page: the name before the 260px art (it began at 642px)
//   · "Explore the <collection> catalog": two links per row (16 links were ~960px)
//   · challenge board: a phone lists three entries and a "Show all" (20 entries were 24,664px)
//   · four descriptive board intros: three lines and "More" on a phone (ClampOnPhone)
//   · Fast Break recap: the cleared count under the percentage; Sets with no wallet: no blank screen
// The Market fold and grid default, the Squeeze fold and the Panini explanation are pinned in
// their own component test files. jsdom has no layout: the rules are read from the stylesheet,
// the structure from the source or a render, and the pixels were measured on the live site.
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, fireEvent } from "@testing-library/react"
import { readFileSync, readdirSync } from "node:fs"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children?: React.ReactNode; href?: string } & Record<string, unknown>) => (
    <a href={typeof href === "string" ? href : "#"} {...props}>{children}</a>
  ),
}))

import Breadcrumbs from "@/components/entity/Breadcrumbs"
import ClampOnPhone from "@/components/ui/ClampOnPhone"

afterEach(cleanup)

const tokens = stripComments(readFileSync("app/rpc-tokens.css", "utf8")).replace(/\s+/g, "")
/** Every `@media (max-width:640px)` block, concatenated, and the stylesheet without them. */
function split(css: string) {
  let phone = ""
  let rest = ""
  let i = 0
  const open = "@media(max-width:640px){"
  for (;;) {
    const at = css.indexOf(open, i)
    if (at < 0) { rest += css.slice(i); break }
    rest += css.slice(i, at)
    let depth = 1
    let j = at + open.length
    while (depth > 0 && j < css.length) { if (css[j] === "{") depth++; else if (css[j] === "}") depth--; j++ }
    phone += css.slice(at + open.length, j - 1)
    i = j
  }
  return { phone, rest }
}
const { phone, rest } = split(tokens)

describe("the stylesheet split used below is not vacuous", () => {
  it("finds phone blocks, and they hold rules this file did not add", () => {
    expect(phone.length).toBeGreaterThan(2000)
    expect(phone).toContain(".rpc-edition-info{display:contents;}")
    expect(rest).not.toContain(".rpc-edition-info{display:contents;}")
  })
})

describe("breadcrumb: one line on a phone, without the page's own name", () => {
  const trail = [
    { name: "Home", href: "/" },
    { name: "NBA Top Shot", href: "/nba-top-shot/overview" },
    { name: "Archive Set", href: "/nba-top-shot/set/archive-set" },
    { name: "Damian Lillard" },
  ]

  it("the current page keeps aria-current and is marked; so is the separator before it, and only that one", () => {
    const { container } = render(<Breadcrumbs items={trail} />)
    const nav = container.querySelector('nav[aria-label="Breadcrumb"]')!
    expect(nav.classList.contains("rpc-crumbs")).toBe(true)
    const items = [...nav.children]
    expect(items).toHaveLength(4)
    expect(items.filter((s) => s.classList.contains("rpc-crumbs-current"))).toEqual([items[3]])
    expect(items[3].querySelector('[aria-current="page"]')?.textContent).toBe("Damian Lillard")
    const seps = [...nav.querySelectorAll('[aria-hidden="true"]')]
    expect(seps).toHaveLength(3)
    expect(seps.filter((s) => s.classList.contains("rpc-crumbs-last-sep"))).toEqual([seps[2]])
    // The links a phone still shows are all there.
    expect([...nav.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Home", "NBA Top Shot", "Archive Set"])
  })

  it("a one-item trail is not hidden (there would be nothing left of it)", () => {
    const { container } = render(<Breadcrumbs items={[{ name: "Glossary" }]} />)
    expect(container.querySelector(".rpc-crumbs-current")).toBeNull()
    expect(container.textContent).toBe("Glossary")
  })

  it("phone: no wrap, the current item clipped for sight only; desktop: it wraps and shows every item", () => {
    expect(phone).toContain(".rpc-crumbs{flex-wrap:nowrap;overflow:hidden;}")
    expect(phone).toMatch(/\.rpc-crumbs-current\{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset\(50%\);/)
    expect(phone).toContain(".rpc-crumbs-last-sep{display:none;}")
    // Clipped, not display:none: a screen reader on a phone still reads where it is.
    expect(tokens).not.toMatch(/\.rpc-crumbs-current\{[^}]*display:none/)
    expect(rest).toContain(".rpc-crumbs{display:flex;flex-wrap:wrap;}")
    expect(rest).not.toContain("rpc-crumbs-current")
    expect(rest).not.toContain("rpc-crumbs-last-sep")
    // The wrap is the class's: an inline flexWrap could not be turned off at phone width.
    const src = stripComments(readFileSync("components/entity/Breadcrumbs.tsx", "utf8"))
    expect(src).not.toMatch(/flexWrap/)
    expect(src).not.toMatch(/display: "flex",\s*alignItems: "center",\s*gap: 6,\s*marginBottom/)
  })
})

describe("pack page hero: the name comes before the art on a phone", () => {
  const page = stripComments(readFileSync("app/(collections)/[collection]/pack/dist/[distId]/page.tsx", "utf8"))

  it("the head block holds the label and the only hero h1, inside the info column, after the art", () => {
    const hero = page.indexOf('className="rpc-entity-hero rpc-entity-hero--260"')
    const art = page.indexOf('className="rpc-pack-art"', hero)
    const info = page.indexOf('className="rpc-edition-info"', hero)
    const head = page.indexOf('className="rpc-edition-head"', hero)
    const h1 = page.indexOf("<h1", head)
    const afterHead = page.indexOf("chanceHitExplainerHref(collection, title)", head)
    for (const [name, at] of Object.entries({ hero, art, info, head, h1, afterHead })) expect(at, name).toBeGreaterThan(-1)
    expect(art).toBeLessThan(info)
    expect(info).toBeLessThan(head)
    expect(head).toBeLessThan(h1)
    expect(h1).toBeLessThan(afterHead)
    // The head closes straight after the h1, so the chips and the buy buttons stay under the art.
    expect(page.slice(page.indexOf("</h1>", h1), afterHead).replace(/\s+/g, "")).toBe("</h1></div>{(()=>{constexplainer=")
    expect(page.slice(head, afterHead)).toMatch(/Pack #\{distId\}/)
    expect((page.slice(hero, afterHead).match(/<h1/g) ?? []).length).toBe(1)
  })

  it("it reuses the edition page's phone rules, and the art is centred there", () => {
    expect(phone).toContain(".rpc-edition-info{display:contents;}.rpc-edition-info>*{min-width:0;}.rpc-edition-head{order:-1;")
    expect(phone).toContain(".rpc-pack-art{margin-inline:auto;max-width:100%;}")
    expect(rest).not.toContain("rpc-pack-art")
    // The info column's layout is the class's; the old inline flex column is gone from the hero.
    const hero = page.indexOf('className="rpc-entity-hero rpc-entity-hero--260"')
    const col = page.slice(hero, page.indexOf("<h1", hero))
    expect(col).not.toMatch(/<div style=\{\{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 \}\}>/)
    expect(col).not.toMatch(/className="rpc-edition-(info|head)"\s+style=/)
  })

  it("the 320px e2e list measures a pack page", () => {
    const e2e = readFileSync("e2e/mobile-layout.spec.ts", "utf8")
    const routes = e2e.slice(e2e.indexOf("const ROUTES = ["), e2e.indexOf("\n]\n", e2e.indexOf("const ROUTES = [")))
    expect(stripComments(routes)).toMatch(/"\/nba-top-shot\/pack\/dist\/\d+",/)
  })
})

describe("Explore the catalog: two links per row on a phone", () => {
  it("the grid is a class, two equal shrinkable columns at phone width", () => {
    const src = stripComments(readFileSync("components/entity/PopularOnCollection.tsx", "utf8"))
    expect(src).toContain('<div className="rpc-popular-grid">')
    const at = src.indexOf('<div className="rpc-popular-grid">')
    expect(src.slice(at, at + 200)).toMatch(/\{links\.map\(/)
    expect(src).not.toMatch(/gridTemplateColumns: "repeat\(auto-fill, minmax\(200px, 1fr\)\)", gap: 8/)
    expect(rest).toContain(".rpc-popular-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;}")
    expect(phone).toContain(".rpc-popular-grid{grid-template-columns:minmax(0,1fr)minmax(0,1fr);}")
  })
})

describe("phone filter fold: the rules behind the Market tab and the Squeeze board", () => {
  it("desktop: the wrapper is display: contents and the button is not drawn", () => {
    expect(rest).toContain(".rpc-phone-fold{display:contents;}")
    expect(rest).toContain(".rpc-phone-fold-toggle{display:none;}")
    expect(rest).not.toMatch(/\.rpc-phone-fold\[data-open/)
  })
  it("phone: a closed fold is hidden, an open one is not, and the button is a 44px target", () => {
    expect(phone).toContain('.rpc-phone-fold[data-open="false"]{display:none;}')
    expect(phone).not.toMatch(/\.rpc-phone-fold\[data-open="true"\]\{[^}]*display:none/)
    expect(phone).toMatch(/\.rpc-phone-fold-toggle\{display:inline-flex;align-items:center;min-height:44px;text-transform:uppercase;\}/)
    // The binder's bar: search first, the button beside the league chips. Phone-only orders.
    expect(phone).toContain(".rpc-binder-filter-search{order:-2;}")
    expect(phone).toMatch(/\.rpc-binder-filters-toggle\{order:-1;/)
    expect(rest).not.toContain("rpc-binder-filter-search")
    expect(rest).not.toContain("rpc-binder-filters-toggle")
  })
})

describe("challenge board: a phone lists three entries, then Show all", () => {
  it("the entry list is the shared show-more list, phone only", () => {
    const src = stripComments(readFileSync("app/trophy-challenges/[slug]/ChallengeBoardClient.tsx", "utf8"))
    const at = src.indexOf("<ShowMoreItems")
    expect(at).toBeGreaterThan(-1)
    const tag = src.slice(at, src.indexOf(">", at))
    expect(tag).toMatch(/initial=\{3\}/)
    // mobileOnly: the server render and a desktop list every entry (the board IS the page).
    expect(tag).toMatch(/\bmobileOnly\b/)
    expect(tag).toMatch(/noun="entries"/)
    const body = src.slice(at, src.indexOf("</ShowMoreItems>", at))
    expect(body).toMatch(/\{entries\.map\(\(e\) => \(\s*<section key=\{e\.case_id\}/)
    // The entry count line is outside the list: folding never changes how many entries it says.
    expect(src.slice(0, at)).toMatch(/\{entry_count\} \{entry_count === 1 \? "entry" : "entries"\}/)
  })
})

// ── Later the same night: what a third audit (28 more pages) found ─────────────────────────

describe("ClampOnPhone: a long intro is three lines and a More button on a phone", () => {
  it("renders its children whole, and the button flips the state it names", () => {
    const { getByTestId, container } = render(
      <ClampOnPhone testId="intro">
        <p>What the board is, at length.</p>
      </ClampOnPhone>,
    )
    const box = getByTestId("intro")
    expect(box.classList.contains("rpc-clamp")).toBe(true)
    expect(box.getAttribute("data-open")).toBe("false")
    // The paragraph is the wrapper's FIRST child: the phone rule clamps `> p:first-child`.
    expect(box.firstElementChild?.tagName).toBe("P")
    expect(container.textContent).toContain("What the board is, at length.")
    const btn = getByTestId("intro-toggle")
    expect(btn.getAttribute("aria-expanded")).toBe("false")
    expect(btn.textContent).toMatch(/^More/)
    fireEvent.click(btn)
    expect(box.getAttribute("data-open")).toBe("true")
    expect(btn.getAttribute("aria-expanded")).toBe("true")
    expect(btn.textContent).toMatch(/^Less/)
    fireEvent.click(btn)
    expect(box.getAttribute("data-open")).toBe("false")
  })

  it("the clamp is a phone rule on the closed state only; a desktop has no clamp and no button", () => {
    expect(phone).toContain('.rpc-clamp[data-open="false"]>p:first-child{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;}')
    expect(phone).not.toMatch(/\.rpc-clamp\[data-open="true"\]/)
    expect(phone).toMatch(/\.rpc-clamp-toggle\{display:inline-flex;/)
    expect(rest).toContain(".rpc-clamp-toggle{display:none;}")
    expect(rest).not.toContain("-webkit-line-clamp:3;overflow:hidden;}.rpc-clamp-toggle")
    expect(rest).not.toMatch(/\.rpc-clamp\[data-open/)
    // Clamped, never display:none: a crawler and a screen reader read the whole paragraph.
    expect(tokens).not.toMatch(/\.rpc-clamp(\[|>)[^{]*\{[^}]*display:none/)
  })

  it("the descriptive intros use it, and each wraps exactly its paragraph", () => {
    const read = (f: string) => stripComments(readFileSync(f, "utf8"))
    for (const [file, firstWords] of [
      ["app/insights/autographs/AutographsBoardClient.tsx", "Every signed NBA Top Shot and NFL All Day edition"],
      ["app/insights/market/MarketIndexClient.tsx", "is a sub-$1 number because"],
      ["app/insights/trade-in-or-sell/page.tsx", "Some NBA Top Shot Moments count for more"],
      ["app/insights/trade-in-auctions/TradeInAuctionsClient.tsx", "In a Top Shot trade-in auction your bid"],
      ["app/insights/trade-in/TradeInBoardClient.tsx", "program counts every"],
    ] as const) {
      const src = read(file)
      const open = src.indexOf("<ClampOnPhone")
      const close = src.indexOf("</ClampOnPhone>")
      expect(open, file).toBeGreaterThan(-1)
      expect(close, file).toBeGreaterThan(open)
      expect((src.match(/<ClampOnPhone/g) ?? []).length, file).toBe(1)
      expect(src.slice(open, close), file).toContain(firstWords)
      // Nothing but the paragraph(s) of the intro: no heading, no figure, no link row inside.
      expect(src.slice(open, close), file).not.toMatch(/<h1|<h2|<table|<section|<a |<Link/)
    }
  })

  it("a disclosure or a caution is never inside the clamp", () => {
    const read = (f: string) => stripComments(readFileSync(f, "utf8"))
    // Courtyard: its description is short enough on a phone (a clamp saved 25px), and its
    // past-results line (not odds, not advice) is a disclosure: neither is behind a button.
    expect(read("app/insights/gacha/GachaClient.tsx")).not.toContain("ClampOnPhone")
    // The two trade-in boards (2026-12-26): the description is clamped, and the caution is its
    // own paragraph AFTER the clamp closes. The caution's words are nowhere inside the clamp.
    for (const [file, cautionId, words] of [
      ["app/insights/trade-in-auctions/TradeInAuctionsClient.tsx", "trade-in-auctions-caution", /Check it in the Top Shot app before you commit/],
      ["app/insights/trade-in/TradeInBoardClient.tsx", "trade-in-caution", /Confirm eligibility in the Top Shot app before you trade in/],
    ] as const) {
      const src = read(file)
      const open = src.indexOf("<ClampOnPhone")
      const shut = src.indexOf("</ClampOnPhone>")
      const caution = src.indexOf(`data-testid="${cautionId}"`)
      expect(open, file).toBeGreaterThan(-1)
      expect((src.match(/<ClampOnPhone/g) ?? []).length, file).toBe(1)
      expect(caution, file).toBeGreaterThan(shut)
      expect(src.slice(open, shut), file).not.toMatch(/Top Shot app|before you|eligib/i)
      expect(src.slice(caution, caution + 400), file).toMatch(words)
      // The caution is drawn like the intro, not as fine print.
      expect(src.slice(caution, caution + 200), file).toMatch(/color: "var\(--rpc-text-secondary\)"[^}]*fontSize: 15/)
    }
    // Below FMV says what it leaves out and what a big gap can mean in one short paragraph;
    // there is no description apart from the caution, so it is not clamped at all.
    for (const f of readdirSync("app/insights/deals").filter((n) => /\.tsx$/.test(n))) {
      expect(read(`app/insights/deals/${f}`), f).not.toContain("ClampOnPhone")
    }
    const deals = read("app/insights/deals/DealsBoardClient.tsx")
    const lede = deals.slice(deals.indexOf('<p className="rpc-dl-lede">'), deals.indexOf("</p>", deals.indexOf('<p className="rpc-dl-lede">')))
    expect(lede).toMatch(/thin\s+or stale evidence is left out/)
    expect(lede).toMatch(/low-serial or stale listing/)
    expect(lede.replace(/<[^>]+>|\{" "\}/g, " ").trim().split(/\s+/).length).toBeLessThanOrEqual(60)
  })
})

describe("Fast Break recap: a phone stacks each night (night, lineups, cleared; target under)", () => {
  const src = stripComments(readFileSync("components/fast-break/FieldRecap.tsx", "utf8"))

  it("every cell says which column it is and keeps its table role", () => {
    for (const col of ["night", "target", "lineups", "cleared"]) {
      expect((src.match(new RegExp(`data-col="${col}"`, "g")) ?? []).length, col).toBe(2)
    }
    // The table and its rows become grids on a phone; explicit roles on exactly those keep the
    // table a table for a screen reader.
    expect(src).toMatch(/<table role="table" className="rpc-fb-recap-table"/)
    expect((src.match(/<tr role="row"/g) ?? []).length).toBe(2)
    expect((src.match(/role="columnheader" scope="col"/g) ?? []).length).toBe(4)
    expect(src).toMatch(/<th role="rowheader" scope="row" data-col="night"/)
    // A td is not regridded (only the table and its rows are), so it keeps its implicit role;
    // the lint ratchet refuses an explicit one. Three data cells a night, each a real td.
    expect((src.match(/<td data-col="(target|lineups|cleared)"/g) ?? []).length).toBe(3)
    expect(src).not.toMatch(/role="(cell|rowgroup)"/)
    expect(src).toMatch(/<span className="rpc-fb-cleared-count"/)
  })

  it("padding and the row line are the stylesheet's, so the phone rules can restack them", () => {
    const cells = src.slice(src.indexOf("const TH"), src.indexOf("export function nightLabel"))
    expect(cells).not.toMatch(/padding|borderBottom/)
    expect(src).not.toMatch(/paddingRight: 0/)
    expect(rest).toContain(".rpc-fb-recap-tabletr{border-bottom:1pxsolidvar(--rpc-border);}")
    expect(rest).toContain(".rpc-fb-recap-tableth,.rpc-fb-recap-tabletd{padding:8px10px8px0;}")
    expect(rest).toContain('.rpc-fb-recap-table[data-col="cleared"]{padding-right:0;}')
    expect(rest).toContain(".rpc-fb-cleared-count{display:inline;}")
  })

  it("phone: one grid for the table, rows on its columns, the target on a second line", () => {
    expect(phone).toContain(".rpc-fb-recap-table{display:grid;grid-template-columns:minmax(0,1fr)autoauto;}")
    expect(phone).toContain(".rpc-fb-recap-tablethead,.rpc-fb-recap-tabletbody{display:contents;}")
    expect(phone).toContain(".rpc-fb-recap-tabletr{display:grid;grid-template-columns:subgrid;grid-column:1/-1;}")
    expect(phone).toMatch(/\.rpc-fb-recap-tabletbody\[data-col="target"\]\{grid-column:1\/-1;grid-row:2;/)
    for (const [col, n] of [["night", 1], ["lineups", 2], ["cleared", 3]] as const) {
      expect(phone).toContain(`.rpc-fb-recap-table[data-col="${col}"]{grid-column:${n};grid-row:1;}`)
    }
    expect(phone).toContain(".rpc-fb-cleared-count{display:block;}")
    // The Target heading is clipped for sight only; no sideways-scroll minimum is left behind.
    expect(phone).toMatch(/\.rpc-fb-recap-tablethead\[data-col="target"\]\{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset\(50%\);\}/)
    expect(tokens).not.toMatch(/\.rpc-fb-recap-table[^{]*\{[^}]*display:none/)
    expect(tokens).not.toMatch(/\.rpc-fb-recap-table\{min-width/)
    // No grid rule leaks to a desktop, where it is an ordinary table.
    expect(rest).not.toMatch(/\.rpc-fb-recap-table[^{]*\{[^}]*(display:grid|subgrid|display:contents)/)
  })

  it("the 320px e2e list measures the Fast Break page", () => {
    const e2e = readFileSync("e2e/mobile-layout.spec.ts", "utf8")
    const routes = e2e.slice(e2e.indexOf("const ROUTES = ["), e2e.indexOf("\n]\n", e2e.indexOf("const ROUTES = [")))
    expect(stripComments(routes)).toMatch(/"\/nba-top-shot\/fast-break",/)
  })
})

describe("Sniper tab: the four actions fit one phone line, and nothing loses its name", () => {
  const src = stripComments(readFileSync("app/(collections)/[collection]/sniper/SniperClient.tsx", "utf8"))

  it("the words a phone does not draw are clipped, not removed", () => {
    expect(src).toContain('<span className="rpc-sr-on-phone">Listing</span>{" "}Suggestions')
    expect(src).toContain('<>↻{" "}<span className="rpc-sr-on-phone">REFRESH</span></>')
    // 2027-01-02: the serial search's helper sentence is for screen readers at every width.
    expect(src).toContain('<span className="sr-only">Every listed Moment with that serial, across all editions.</span>')
    expect(src).toContain('<span className="rpc-sr-on-phone">ALERT ME</span>')
    expect(phone).toMatch(/\.rpc-sr-on-phone\{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset\(50%\);white-space:nowrap;\}/)
    expect(tokens).not.toMatch(/\.rpc-sr-on-phone\{[^}]*display:none/)
    expect(rest).not.toContain("rpc-sr-on-phone")
  })

  it("the action row is tighter on a phone only (333px of chips in a 326px row at 390px)", () => {
    expect(src).toContain('<div className="rpc-sn-actions flex flex-wrap items-center gap-3">')
    expect(phone).toContain(".rpc-sn-actions{gap:8px;}.rpc-sn-actions.rpc-chip{padding-left:8px;padding-right:8px;}.rpc-sn-actions.rpc-btn-ghost{padding-left:10px;padding-right:10px;min-width:40px;text-align:center;}")
    expect(rest).not.toContain("rpc-sn-actions")
  })
})

// 12-26 9:47 AM, "Keep going". The first deal on a phone was at 751px on Top Shot (824 on
// Pinnacle): two rows of tier tabs (92px; Pinnacle's variants 284px) and a stats strip whose 24px
// gap between figures also sat between its wrapped lines (115px). Measured with these rules on
// the live page: 659px on Top Shot, 729 at 320px (was 869).
describe("Sniper tab: tier tabs are one phone row and the stats strip closes up", () => {
  const bar = stripComments(readFileSync("components/sniper/SniperFilterBar.tsx", "utf8"))
  const stats = stripComments(readFileSync("components/sniper/SniperStatsBar.tsx", "utf8"))

  it("the tabs scroll sideways inside their own box on a phone, and have no box on a desktop", () => {
    expect(bar).toContain('<div className="rpc-sn-tier-row flex items-center gap-1 mb-4 flex-wrap">')
    expect(phone).toContain(".rpc-sn-tier-row{flex-wrap:nowrap;}")
    expect(phone).toMatch(/\.rpc-sn-tiers\{display:flex;gap:4px;flex:110;min-width:0;overflow-x:auto;scrollbar-width:none;[^}]*\}/)
    expect(phone).toContain(".rpc-sn-tiers.rpc-chip,.rpc-sn-filters-toggle{flex:00auto;white-space:nowrap;}")
    expect(rest).toContain(".rpc-sn-tiers{display:contents;}")
    expect(rest).not.toContain("rpc-sn-tier-row")
    expect(rest).not.toContain("rpc-sn-filters-toggle")
  })

  it("a tier picked from a link is brought into the row by moving the row, never the page", () => {
    expect(bar).toMatch(/box\.scrollLeft [-+]= /)
    expect(bar).not.toContain("scrollIntoView")
  })

  it("the stats strip keeps its 24px between figures on a desktop and closes its lines on a phone", () => {
    expect(stats).toContain('className="rpc-sn-stats rpc-mono flex items-center gap-6 flex-wrap"')
    expect(phone).toContain(".rpc-sn-stats{gap:2px14px;}")
    expect(rest).not.toContain("rpc-sn-stats")
  })
})

describe("Sets tab with no wallet: no blank screen above the catalog links", () => {
  it("the no-wallet branch has no full-screen minimum; the loaded branch keeps it", () => {
    const src = stripComments(readFileSync("app/(collections)/[collection]/sets/CollectionSetsClient.tsx", "utf8"))
    const at = src.indexOf('data-testid="sets-no-wallet"')
    expect(at).toBeGreaterThan(-1)
    const tag = src.slice(src.lastIndexOf("<div", at), src.indexOf(">", at))
    expect(tag).not.toMatch(/minHeight/)
    expect(src.slice(src.indexOf("NO WALLET LOADED"))).toMatch(/minHeight: "100vh"/)
  })
})

// 11:27 PM read: with a wallet loaded, the Sets tab was 50,972px on a phone (291 set cards, one
// a row), the one tab of Top Shot's eight that was over 10,000px.
describe("Sets tab with a wallet: a phone lists 24 sets, then Show all", () => {
  it("the set cards are the shared show-more list, phone only, and still the page's grid", () => {
    const src = stripComments(readFileSync("app/(collections)/[collection]/sets/CollectionSetsClient.tsx", "utf8"))
    const at = src.indexOf("<ShowMoreItems")
    expect(at).toBeGreaterThan(-1)
    expect((src.match(/<ShowMoreItems/g) ?? []).length).toBe(1)
    const tag = src.slice(at, src.indexOf(">\n", at))
    expect(tag).toMatch(/initial=\{24\}/)
    expect(tag).toMatch(/\bmobileOnly\b/)
    expect(tag).toMatch(/noun="sets"/)
    // The list takes the grid's place, so the grid's own style still lays the cards out.
    expect(tag).toMatch(/gridTemplateColumns: "repeat\(auto-fill, minmax\(min\(320px, 100%\), 1fr\)\)"/)
    const body = src.slice(at, src.indexOf("</ShowMoreItems>", at))
    expect(body).toMatch(/\{displaySets\.map\(\(set\) => \(\s*<SetCard/)
    // The "no sets match" line is outside the list, so an empty filter still says so.
    expect(src.indexOf("No sets match this filter")).toBeGreaterThan(src.indexOf("</ShowMoreItems>", at))
  })
})

// The 11:22 PM deploy folded the binder's selects on a phone, and the e2e that waits for a
// visible `select` on that page timed out: E2E DOM Smoke was red on main from 11:24 PM until the
// other session's fix at 12:02 AM (98c848618; the daytime monitor filed it at 11:33 PM).
// `npm run preflight` does not run e2e, so nothing local saw it. This pins the pair: while the
// binder folds its selects, the e2e that measures them has to open the fold first.
describe("a folded control and the e2e that waits for it stay in step", () => {
  it("the iOS zoom-floor e2e opens the binder's fold before it waits for a select", () => {
    const bar = stripComments(readFileSync("components/collection/CollectionFilterBar.tsx", "utf8"))
    // Premise: the selects are inside the fold, which has the id and the button the e2e uses.
    // If the fold goes, this pin goes with it.
    const fold = bar.indexOf('className="rpc-phone-fold" id="binder-more-filters"')
    expect(fold).toBeGreaterThan(-1)
    expect(bar.indexOf("<select", fold)).toBeGreaterThan(fold)
    expect(bar).toContain('data-testid="binder-filters-toggle"')
    const e2e = stripComments(readFileSync("e2e/mobile-layout.spec.ts", "utf8"))
    const start = e2e.indexOf("no form control sits under the 16px iOS zoom floor")
    expect(start).toBeGreaterThan(-1)
    const test = e2e.slice(start, e2e.indexOf("\n})", start))
    const toggle = test.indexOf('[data-testid="binder-filters-toggle"]')
    const click = test.indexOf(".click()", toggle)
    const select = test.search(/select"?\)?[^\n]*\.waitFor\(|waitForSelector\("[^"]*select/)
    expect(toggle).toBeGreaterThan(-1)
    expect(click).toBeGreaterThan(toggle)
    expect(select).toBeGreaterThan(click)
    // …and it still measures: the count floor and the empty "under 16px" list are both asserted.
    expect(test).toMatch(/expect\(result\.checked[^)]*\)\.toBeGreaterThanOrEqual\(5\)/)
    expect(test).toMatch(/expect\(result\.under[^)]*\)\.toEqual\(\[\]\)/)
  })
})

describe("league chips stay inside their column on a 320px phone", () => {
  it("the group wraps and cannot be wider than its container", () => {
    const src = stripComments(readFileSync("components/filters/LeagueFilter.tsx", "utf8"))
    const wrap = src.slice(src.indexOf("const wrapStyle"), src.indexOf("};", src.indexOf("const wrapStyle")))
    expect(wrap).toMatch(/flexWrap: "wrap"/)
    expect(wrap).toMatch(/maxWidth: "100%"/)
    expect(wrap).toMatch(/boxSizing: "border-box"/)
  })
})

