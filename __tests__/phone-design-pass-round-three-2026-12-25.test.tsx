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
// The Market fold and grid default, the Squeeze fold and the Panini explanation are pinned in
// their own component test files. jsdom has no layout: the rules are read from the stylesheet,
// the structure from the source or a render, and the pixels were measured on the live site.
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup } from "@testing-library/react"
import { readFileSync } from "node:fs"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children?: React.ReactNode; href?: string } & Record<string, unknown>) => (
    <a href={typeof href === "string" ? href : "#"} {...props}>{children}</a>
  ),
}))

import Breadcrumbs from "@/components/entity/Breadcrumbs"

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
    expect(phone).toMatch(/\.rpc-phone-fold-toggle\{display:inline-flex;align-items:center;min-height:44px;\}/)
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
