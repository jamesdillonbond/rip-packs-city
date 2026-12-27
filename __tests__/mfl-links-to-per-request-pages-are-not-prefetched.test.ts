import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// 2026-12-26. A <Link> with Next's default prefetch is requested as soon as it scrolls into view.
// For a page rendered per request with no loading boundary (every /mfl/market view, every item page)
// that request returns the route tree and nothing of the page: 739 bytes, read on production for
// /mfl/market?view=sales. It saves a click nothing and costs a request for every such link on every
// page view. Measured on the MFL Player page after the footer stopped prefetching: 4.8 of the 12.4
// requests a page view were these.
//
// So in the two files that draw the MFL views, a link is prefetched only if it is on the short list
// below, each a page served from the CDN whose prefetch does carry the page.
const PREFETCH_ALLOWED = [/^href="\/insights\//]

const FILES = [
  { path: "components/item-collection/ItemViews.tsx", atLeast: 28 },
  { path: "components/item-collection/MflNavBar.tsx", atLeast: 1 },
]

describe("MFL views — a link to a page rendered per request is not prefetched", () => {
  for (const f of FILES) {
    const src = stripComments(readFileSync(f.path, "utf8"))
    const tags = src.match(/<Link\b[^>]*>/g) ?? []

    it(`${f.path}: finds its link tags (so the next assertion inspects something)`, () => {
      expect(tags.length).toBeGreaterThanOrEqual(f.atLeast)
    })

    it(`${f.path}: every link that still prefetches is on the allowed list`, () => {
      const prefetching = tags.filter((t) => !/\bprefetch=\{false\}/.test(t))
      const notAllowed = prefetching.filter((t) => {
        const href = t.match(/href=(?:"[^"]*"|\{[^}]*\})/)?.[0] ?? ""
        return !PREFETCH_ALLOWED.some((re) => re.test(href))
      })
      expect(notAllowed).toEqual([])
    })
  }
})
