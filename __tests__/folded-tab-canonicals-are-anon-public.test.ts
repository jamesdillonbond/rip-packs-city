import { describe, it, expect } from "vitest"
import {
  FOLDED_TAB_PARENT,
  foldedTabCanonical,
  isStandaloneFoldedTab,
  pageMetadata,
  PUBLIC_TAB_PAGES,
} from "@/lib/seo"
import { publishedCollections, collectionHasPage } from "@/lib/collections"
import { isPublicPath } from "@/proxy"
import { generateMetadata as challengesLayoutMetadata } from "@/app/(collections)/[collection]/challenges/layout"

// BAN: a folded tab must never canonicalise to a URL an anonymous crawler
// cannot fetch.
//
// ── THE BUG THIS PINS ──────────────────────────────────────────────────────
// `pack-sniper` / `challenges` / `hot-floors` had no layout, so they inherited
// `collectionLayoutMetadata()` and emitted `canonical=/<collection>`. The
// collection ROOT is auth-gated — verified live 2026-08-20, `GET /nba-top-shot`
// returns `x-matched-path: /login` — so four anon-public URLs were telling
// Google their canonical was a page it would be redirected away from.
//
// ⚠ THE ASSERTION IS ON THE PROPERTY, NOT THE MAPPING. Pinning
// "challenges -> play" would pass just as happily on the day `/play` gets
// gated, which is the whole failure mode. So the load-bearing case below
// re-derives every canonical and asks `isPublicPath` whether a crawler can
// actually fetch it. The mapping itself is pinned separately and loosely.

const FOLDED = Object.keys(FOLDED_TAB_PARENT)

function path(url: string): string {
  return new URL(url).pathname
}

describe("folded-tab canonicals point at something an anonymous crawler can fetch", () => {
  it("the folded set is real and still OUT of the self-canonical set (not vacuous)", () => {
    // If a folded tab ever gains a PAGE_META entry it self-canonicalises, joins
    // the sitemap, and this whole file stops applying to it — so that has to be
    // a visible decision, not a silent one.
    expect(FOLDED.length).toBeGreaterThan(0)
    for (const p of FOLDED) {
      expect(PUBLIC_TAB_PAGES, `${p} must NOT have a PAGE_META entry`).not.toContain(p)
    }
    expect(publishedCollections().length).toBeGreaterThan(3)
  })

  it("the instrument can still see a gated URL (control)", () => {
    // Without this the file passes trivially if `isPublicPath` starts returning
    // true for everything.
    //
    // ⚠ The control USED to be `/<collection>` itself, because that root was the
    // exact URL the bug canonicalised to. It stopped being a control on
    // 2026-09-04: the root is a server redirect to the public `/overview`, every
    // entity breadcrumb links it, and all five roots were 307-ing anonymous
    // readers (and crawlers) to /login — so the root was made public and the
    // hazard this file pins was removed at its source rather than routed around.
    // The control moved to a sibling that is gated BY DESIGN: `/<collection>/badges`
    // is a signed-in tool, deliberately absent from the public feature-tab list,
    // and `/dashboard` is the personalisation surface. If either of those ever
    // goes public this assertion should be re-pointed, not deleted — the file
    // needs *some* URL it can prove is gated.
    expect(isPublicPath("/dashboard", "GET"), "/dashboard is auth-gated").toBe(false)
    for (const c of publishedCollections()) {
      expect(
        isPublicPath(`/${c.id}/badges`, "GET"),
        `/${c.id}/badges is an auth-gated tab`
      ).toBe(false)
    }
  })

  it("every folded tab on every published collection canonicalises to an anon-public URL", () => {
    const bad: string[] = []
    let checked = 0
    for (const c of publishedCollections()) {
      for (const p of FOLDED) {
        checked++
        const target = path(foldedTabCanonical(p, c.id))
        if (!isPublicPath(target, "GET")) bad.push(`/${c.id}/${p} -> ${target}`)
      }
    }
    expect(checked).toBeGreaterThan(10)
    expect(bad, "these folded tabs canonicalise to a URL that 302s an anonymous crawler").toEqual([])
  })

  it("falls back to /overview when the collection does not ship the parent", () => {
    // The trap the fallback exists for: UFC ships no `play`, so a naive
    // challenges->play mapping would have moved the broken target rather than
    // fixed it. Derived from the registry so it keeps testing something real if
    // UFC's tab set changes.
    // 2026-12-25 re-pin: a tab the collection SHIPS without its parent is a page of its
    // own (pinned at the end of this file). The fallback is for the rest: the URL of a
    // tab the collection does not ship, which renders the gate's pointer shell.
    const noParent = publishedCollections().flatMap((c) =>
      FOLDED.filter((p) => !collectionHasPage(c.id, FOLDED_TAB_PARENT[p] as never))
        .filter((p) => !isStandaloneFoldedTab(p, c.id))
        .map((p) => [c.id, p] as const),
    )
    expect(noParent.length, "expected at least one collection missing a folded tab's parent").toBeGreaterThan(0)
    for (const [id, p] of noParent) {
      expect(path(foldedTabCanonical(p, id))).toBe(`/${id}/overview`)
    }
  })

  it("uses the parent tab when the collection does ship it", () => {
    const withParent = publishedCollections().flatMap((c) =>
      FOLDED.filter((p) => collectionHasPage(c.id, FOLDED_TAB_PARENT[p] as never)).map((p) => [c.id, p] as const),
    )
    expect(withParent.length).toBeGreaterThan(0)
    for (const [id, p] of withParent) {
      expect(path(foldedTabCanonical(p, id))).toBe(`/${id}/${FOLDED_TAB_PARENT[p]}`)
    }
  })

  it("never canonicalises a folded tab to itself while its parent exists to compete with", () => {
    // Self-canonical is the OTHER option that was considered and rejected
    // (it would put these in query competition with their own parents). If a
    // future edit flips them to self-canonical, that should be a deliberate
    // change to FOLDED_TAB_PARENT plus a PAGE_META entry, not a side effect.
    //
    // 2026-12-25: narrowed, not dropped. Where the collection ships no parent
    // there is nothing to compete with, and the deliberate change the paragraph
    // above asks for is isStandaloneFoldedTab + a PAGE_META_OVERRIDES entry.
    let checked = 0
    for (const c of publishedCollections()) {
      for (const p of FOLDED) {
        if (isStandaloneFoldedTab(p, c.id)) continue
        checked++
        expect(path(foldedTabCanonical(p, c.id))).not.toBe(`/${c.id}/${p}`)
      }
    }
    expect(checked).toBeGreaterThan(10)
  })
})

// 2026-12-25. /panini-blockchain/challenges shipped 12-24 as the only page RPC has on
// Panini's challenges and crafting. Folded, with no Play tab to fold into, it read
// "Panini Blockchain Analytics — Rip Packs City" in the browser tab and named the
// Overview as its canonical.
describe("a folded tab a collection ships without its parent is a page of its own", () => {
  const standalone = publishedCollections().flatMap((c) =>
    FOLDED.filter((p) => isStandaloneFoldedTab(p, c.id)).map((p) => `${c.id}/${p}`),
  )

  it("the set is exactly Panini's Challenges: adding one is a decision, with its own copy", () => {
    expect(standalone).toEqual(["panini-blockchain/challenges"])
  })

  it("it names itself, canonicalises to itself, and a crawler can fetch it", () => {
    const m = pageMetadata("challenges", "Panini Blockchain", "panini-blockchain")
    expect(String(m.title)).toMatch(/Challenges/)
    expect(String(m.title)).not.toMatch(/Analytics/)
    expect(String(m.description)).toMatch(/challenge/i)
    expect(m.alternates?.canonical).toBe("https://www.rippackscity.com/panini-blockchain/challenges")
    expect(path(foldedTabCanonical("challenges", "panini-blockchain"))).toBe("/panini-blockchain/challenges")
    expect(isPublicPath("/panini-blockchain/challenges", "GET")).toBe(true)
    expect(m.robots).toBeUndefined()
  })

  it("the Challenges layout serves it for Panini, and still serves the fold for Top Shot", async () => {
    const panini = await challengesLayoutMetadata({ params: Promise.resolve({ collection: "panini-blockchain" }) })
    expect(String(panini.title)).toMatch(/Challenges/)
    expect(panini.alternates?.canonical).toBe("https://www.rippackscity.com/panini-blockchain/challenges")
    expect((panini.openGraph as { url?: string }).url).toBe("https://www.rippackscity.com/panini-blockchain/challenges")
    // The fold returns no title of its own (the collection layout's is inherited) and names the parent.
    const topshot = await challengesLayoutMetadata({ params: Promise.resolve({ collection: "nba-top-shot" }) })
    expect(topshot.title).toBeUndefined()
    expect(topshot.alternates?.canonical).toBe("https://www.rippackscity.com/nba-top-shot/play")
  })

  it("needs all three: the tab shipped, the parent absent, and copy of its own", () => {
    // Top Shot ships challenges AND play: folded.
    expect(isStandaloneFoldedTab("challenges", "nba-top-shot")).toBe(false)
    expect(path(foldedTabCanonical("challenges", "nba-top-shot"))).toBe("/nba-top-shot/play")
    // UFC ships neither: the URL is the gate's shell, never a page of its own.
    expect(isStandaloneFoldedTab("challenges", "ufc")).toBe(false)
    expect(path(foldedTabCanonical("challenges", "ufc"))).toBe("/ufc/overview")
    // Panini ships hot-floors with its parent (market): folded.
    expect(isStandaloneFoldedTab("hot-floors", "panini-blockchain")).toBe(false)
    // Not a folded tab at all, an unknown collection, a prototype key.
    expect(isStandaloneFoldedTab("market", "panini-blockchain")).toBe(false)
    expect(isStandaloneFoldedTab("challenges", "totally-bogus-slug")).toBe(false)
    expect(isStandaloneFoldedTab("__proto__", "panini-blockchain")).toBe(false)
  })

  it("the folded tabs still have no base PAGE_META entry, so no other collection is promoted by accident", () => {
    for (const p of FOLDED) expect(PUBLIC_TAB_PAGES).not.toContain(p)
  })
})
