// __tests__/e2e-smoke-covers-every-collection-tab.test.ts
//
// THE POST-DEPLOY PAGE CHECK LISTS EVERY SIGNED-OUT COLLECTION TAB (2026-12-25).
//
// e2e/smoke.spec.ts opens a hand-written list of pages after every production
// deploy. Its block of collection tabs was written for five collections and a
// few tabs each, and it never grew: on 12-25 Panini, Candy, MFL and Ballerz had
// no tab row at all, and 30 more tabs of the other collections had none either.
// That is why /candy-mlb/browse could ship with two <h1> a day after the check
// learned to count them. "109 of 109 pages pass" was true and said nothing
// about a page that was never on the list.
//
// So the list is DERIVED here, from the two things that already decide what a
// signed-out visitor can open:
//   • lib/collections.ts — each published collection's `pages` (the same array
//     the tab bar, the sitemap and the overview cards read), and
//   • proxy.ts `isPublicPath` — whether that tab is open without signing in.
// A new collection, or a new tab on an old one, fails this test until its row
// exists. A tab that becomes sign-in gated fails it until its row is removed,
// because signed out it would redirect to /login and the check would open the
// login page and pass.
//
// ⚠ Rows are read from the spec with comments stripped. A commented-out row
// opens no page, so it does not count as coverage.

import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { COLLECTIONS } from "@/lib/collections"
import { isPublicPath } from "@/proxy"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

const SMOKE_SPEC = join(process.cwd(), "e2e", "smoke.spec.ts")

/** Paths the spec really opens: `path: "…"` outside comments. */
export function listedPaths(src: string): Set<string> {
  const out = new Set<string>()
  for (const m of stripComments(src).matchAll(/path:\s*"([^"]+)"/g)) out.add(m[1])
  return out
}

/** Every tab of every published collection, with whether it opens signed out. */
export function collectionTabs(): { path: string; open: boolean }[] {
  return COLLECTIONS.filter((c) => c.published).flatMap((c) =>
    c.pages.map((p) => {
      const path = `/${c.id}/${p}`
      return { path, open: isPublicPath(path, "GET") }
    }),
  )
}

/** What the list gets wrong: open tabs with no row, and gated tabs with one. */
export function tabCoverage(tabs: { path: string; open: boolean }[], listed: Set<string>): { missing: string[]; gatedListed: string[] } {
  return {
    missing: tabs.filter((t) => t.open && !listed.has(t.path)).map((t) => t.path),
    gatedListed: tabs.filter((t) => !t.open && listed.has(t.path)).map((t) => t.path),
  }
}

describe("the post-deploy page check lists every signed-out collection tab", () => {
  const listed = listedPaths(readFileSync(SMOKE_SPEC, "utf8"))

  it("the registry and the spec are both being read (not vacuously passing)", () => {
    const tabs = collectionTabs()
    expect(new Set(tabs.map((t) => t.path.split("/")[1])).size).toBeGreaterThanOrEqual(5)
    expect(tabs.length).toBeGreaterThan(40)
    expect(tabs.filter((t) => t.open).length).toBeGreaterThan(40)
    expect(listed.size).toBeGreaterThan(100)
  })

  it("every signed-out tab of every published collection has a row", () => {
    const { missing } = tabCoverage(collectionTabs(), listed)
    expect(
      missing.join("\n"),
      "collection tabs a signed-out visitor can open that the post-deploy page check never opens. " +
        "Add a row for each to the collection-tab block of e2e/smoke.spec.ts:\n" +
        missing.join("\n"),
    ).toBe("")
  })

  it("no sign-in-gated tab has a row, since signed out it would open the login page and pass", () => {
    expect(tabCoverage(collectionTabs(), listed).gatedListed.join("\n")).toBe("")
  })

  it("both findings are reachable: an open tab with no row, a gated tab with one", () => {
    // Today no published collection has a gated tab, so the case above inspects an
    // empty set. This is what shows it would speak.
    const tabs = [
      { path: "/a/open-listed", open: true },
      { path: "/a/open-unlisted", open: true },
      { path: "/a/gated-listed", open: false },
      { path: "/a/gated-unlisted", open: false },
    ]
    const got = tabCoverage(tabs, new Set(["/a/open-listed", "/a/gated-listed"]))
    expect(got.missing).toEqual(["/a/open-unlisted"])
    expect(got.gatedListed).toEqual(["/a/gated-listed"])
  })

  it("rows use the collection's registry id, never an alias that redirects to it", () => {
    // /ufc-strike/* is a permanent redirect to /ufc/* (next.config.ts). A row on the
    // alias would satisfy nothing here and would open the page through a redirect.
    const ids = new Set(COLLECTIONS.map((c) => c.id))
    const tabNames = new Set(COLLECTIONS.flatMap((c) => c.pages as string[]))
    const aliased = [...listed].filter((p) => {
      const [, first, second, third] = p.split("/")
      return !!second && !third && tabNames.has(second.split("?")[0]) && !ids.has(first) && first !== "insights"
    })
    expect(aliased.join("\n")).toBe("")
  })

  it("an unpublished collection's tabs are not asked for", () => {
    const unpublished = COLLECTIONS.filter((c) => !c.published)
    const asked = new Set(collectionTabs().map((t) => t.path))
    for (const c of unpublished) for (const p of c.pages) expect(asked.has(`/${c.id}/${p}`)).toBe(false)
  })

  it("a commented-out row does not count as coverage", () => {
    const sample = [
      '  { path: "/nba-top-shot/overview", name: "top shot · overview" },',
      '  // { path: "/nba-top-shot/packs", name: "top shot · packs" },',
      '  /* { path: "/nba-top-shot/play", name: "x" }, */',
      '  { path: "/", name: "home", expectText: /a\\/\\/b|x/i },',
      '  { path: "/nba-top-shot/sets", name: "top shot · sets" },',
    ].join("\n")
    const got = listedPaths(sample)
    expect(got.has("/nba-top-shot/overview")).toBe(true)
    expect(got.has("/nba-top-shot/sets")).toBe(true)
    expect(got.has("/")).toBe(true)
    expect(got.has("/nba-top-shot/packs")).toBe(false)
    expect(got.has("/nba-top-shot/play")).toBe(false)
  })
})
