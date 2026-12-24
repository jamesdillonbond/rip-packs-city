// Every tab a collection lists in `pages` must have a page behind it.
//
// WHY (2026-12-23): the RWA entry listed "vault" and "sniper". No `vault` route
// ever existed under app/(collections)/[collection]/, and a sniper is a
// deal-finder on a venue RPC does not index. The entry is unpublished, so the
// only reader was the Coming Soon shell, but a registry tab with nothing behind
// it is a claim, and the day the entry is published it becomes a dead link.
//
// HOW: a walk of the registry against the route folders, not a list of known
// offenders. The page value is read as a plain string on purpose: the
// CollectionPage union keeps a typo out, it does not keep a page file in.

import { describe, expect, it } from "vitest"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { COLLECTIONS, PAGE_LABELS, PAGE_PITCHES } from "@/lib/collections"

const ROUTES = join(process.cwd(), "app", "(collections)", "[collection]")

function hasPage(page: string): boolean {
  return existsSync(join(ROUTES, page, "page.tsx"))
}

describe("collection registry pages", () => {
  it("every page a collection lists has a page file under [collection]/", () => {
    const missing: string[] = []
    let inspected = 0
    for (const c of COLLECTIONS) {
      for (const page of c.pages as readonly string[]) {
        inspected++
        if (!hasPage(page)) missing.push(`${c.id}: ${page}`)
      }
    }
    // Ten entries today, three to eleven tabs each. A walk that inspected
    // nothing would pass, so say how much it read.
    expect(inspected).toBeGreaterThanOrEqual(40)
    expect(missing).toEqual([])
  })

  it("every page that has a label or a pitch has a page file (no label for a tab that cannot exist)", () => {
    const labelled = [...new Set([...Object.keys(PAGE_LABELS), ...Object.keys(PAGE_PITCHES)])]
    expect(labelled.length).toBeGreaterThanOrEqual(10)
    expect(labelled.filter((p) => !hasPage(p))).toEqual([])
  })

  it("the unpublished RWA slot lists only the shell's own tabs", () => {
    const rwa = COLLECTIONS.find((c) => c.id === "rwa")
    expect(rwa).toBeDefined()
    expect(rwa!.published).toBe(false)
    expect([...rwa!.pages]).toEqual(["overview", "collection"])
  })

  it("the check can fail: a page with no folder is reported", () => {
    expect(hasPage("vault")).toBe(false)
    expect(hasPage("sniper")).toBe(true)
  })
})
