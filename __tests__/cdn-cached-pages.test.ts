import { describe, it, expect } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { NextRequest } from "next/server"
import { HTML_LIMITED_BOT_UA_RE } from "next/dist/shared/lib/router/utils/html-bots"
import { stripComments } from "../scripts/lib/strip-comments.mjs"
// @ts-expect-error Next ships its own copy without types; it is the matcher next.config `source` goes through
import { pathToRegexp } from "next/dist/compiled/path-to-regexp"
import nextConfig from "../next.config"
import { COLLECTIONS } from "../lib/collections"
import { getCollectionByUrlSlug } from "../lib/collection-slug"
import { proxy } from "../proxy"
import {
  CDN_CACHED_PAGES,
  CDN_STALE_WHILE_REVALIDATE,
  cdnCachedPageUserAgent,
  isCdnCachedPage,
} from "../lib/routing/cdn-cached-pages"

// 2026-12-26: the catalogue pages are kept by Vercel's CDN (free to write) instead of ISR
// storage ($4 per million 8 KB units; these routes were 85% of it). What must hold:
//   - each page renders per request: a `revalidate` or a static list would put ISR back, and its bill
//   - each page's render is the same for everyone, because one copy answers everyone
//   - the header is on exactly these URLs, and never on a client navigation's payload
//   - a kept copy carries its link-preview tags in <head> whoever asked first

const SAMPLES: Record<string, string> = {
  "app/(collections)/[collection]/edition/[slug]/page.tsx": "/nba-top-shot/edition/149%3A5432",
  "app/(collections)/[collection]/player/[slug]/page.tsx": "/nba-top-shot/player/damian-lillard",
  "app/(collections)/[collection]/character/[slug]/page.tsx": "/disney-pinnacle/character/grogu",
  "app/(collections)/[collection]/set/[slug]/page.tsx": "/nfl-all-day/set/base",
  "app/(collections)/[collection]/series/[slug]/page.tsx": "/nba-top-shot/series/series-7",
  "app/(collections)/[collection]/team/[slug]/page.tsx": "/nba-top-shot/team/portland-trail-blazers",
  "app/players/[slug]/page.tsx": "/players/damian-lillard",
  "app/teams/[league]/[slug]/page.tsx": "/teams/nba/blazers",
}
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36"

/** Reads that make a render differ between two visitors. */
const PER_VISITOR = /\b(?:cookies|headers|draftMode|connection)\s*\(\s*\)|\bsearchParams\b|\buseSearchParams\b|from\s+["']next\/headers["']/

describe("each CDN-kept page", () => {
  for (const { source, file, maxAge } of CDN_CACHED_PAGES) {
    describe(source, () => {
      const src = stripComments(readFileSync(file, "utf8"))

      it("renders per request, with nothing that would put ISR back", () => {
        expect(src).toMatch(/^export const dynamic = "force-dynamic"$/m)
        expect(src).not.toMatch(/export const revalidate|generateStaticParams|dynamicParams/)
      })

      it("renders the same for every visitor, its layout included", () => {
        const layout = file.replace(/page\.tsx$/, "layout.tsx")
        const all = src + (existsSync(layout) ? stripComments(readFileSync(layout, "utf8")) : "")
        expect(all).not.toMatch(PER_VISITOR)
      })

      it("keeps a copy as long as the ISR window did, and no longer than an hour", () => {
        expect(maxAge).toBeGreaterThanOrEqual(1800)
        expect(maxAge).toBeLessThanOrEqual(3600)
      })

      it("a segment with a skeleton settles 404s and redirects in its layout, before the first byte", () => {
        const dir = file.replace(/page\.tsx$/, "")
        if (!existsSync(`${dir}loading.tsx`)) return
        expect(existsSync(`${dir}layout.tsx`), `${dir} has loading.tsx, so it needs a layout gate`).toBe(true)
      })
    })
  }

  it("the per-visitor detector fires on each shape it names", () => {
    for (const bad of ["await cookies()", "(await headers()).get('x')", "const { q } = await props.searchParams", `import { headers } from "next/headers"`]) {
      expect(bad).toMatch(PER_VISITOR)
    }
    expect("new Headers(init)").not.toMatch(PER_VISITOR)
  })
})

describe("the header rules in next.config", () => {
  it("cover exactly the listed pages, and skip client navigations", async () => {
    const rules = await nextConfig.headers!()
    expect(rules.map((r) => r.source)).toEqual(CDN_CACHED_PAGES.map((p) => p.source))
    for (const [i, r] of rules.entries()) {
      expect(r.missing).toEqual([{ type: "header", key: "rsc" }])
      expect(r.headers).toEqual([
        {
          key: "Vercel-CDN-Cache-Control",
          value: `s-maxage=${CDN_CACHED_PAGES[i].maxAge}, stale-while-revalidate=${CDN_STALE_WHILE_REVALIDATE}`,
        },
      ])
    }
  })
})

describe("isCdnCachedPage", () => {
  it("matches a real URL of each listed page", () => {
    expect(Object.keys(SAMPLES).sort()).toEqual(CDN_CACHED_PAGES.map((p) => p.file).sort())
    for (const url of Object.values(SAMPLES)) expect(isCdnCachedPage(url), url).toBe(true)
  })

  it("names every collection with catalogue pages, so none is quietly left uncached", () => {
    const missing = COLLECTIONS.filter((c) => getCollectionByUrlSlug(c.id) && !isCdnCachedPage(`/${c.id}/edition/x`)).map((c) => c.id)
    expect(missing).toEqual([])
    expect(isCdnCachedPage("/ballerz/team/x")).toBe(true) // item grain, but it has team pages
  })

  it("next.config's own matcher agrees with isCdnCachedPage on the URLs that matter", async () => {
    const rules = (await nextConfig.headers!()).map((r) => pathToRegexp(r.source, [], { strict: true, sensitive: false }))
    for (const url of [...Object.values(SAMPLES), "/cards/set/1", "/sealed/set/1", "/api/entity/set/1", "/api/og/edition/1", "/dashboard"]) {
      expect(rules.some((rx: RegExp) => rx.test(url)), url).toBe(isCdnCachedPage(url))
    }
  })

  it("leaves every other page alone, above all the signed-in ones", () => {
    for (const url of ["/", "/dashboard", "/teams", "/players", "/teams/nba", "/nba-top-shot/overview", "/nba-top-shot/collection", "/nba-top-shot/moment/1", "/nba-top-shot/edition", "/nba-top-shot/edition/1/more", "/profile/someone", "/cards/set/1", "/sealed/set/1", "/api/entity/set/1", "/api/og/edition/1", "/api/edition/x"]) {
      expect(isCdnCachedPage(url), url).toBe(false)
    }
  })
})

describe("the kept copy's link-preview tags", () => {
  const h = (init: Record<string, string>) => new Headers(init)

  it("a browser's request renders with a user agent Next writes complete tags for", () => {
    // The premise, against Next's own list: a browser gets late tags, the substitute does not.
    expect(CHROME).not.toMatch(HTML_LIMITED_BOT_UA_RE)
    const ua = cdnCachedPageUserAgent("/nba-top-shot/edition/149%3A5432", h({ "user-agent": CHROME }))
    expect(ua).toMatch(HTML_LIMITED_BOT_UA_RE)
    expect(ua).toContain(CHROME)
    expect(cdnCachedPageUserAgent("/players/damian-lillard", h({}))).toMatch(HTML_LIMITED_BOT_UA_RE)
  })

  it("a client navigation and every other page keep the real user agent", () => {
    expect(cdnCachedPageUserAgent("/players/damian-lillard", h({ "user-agent": CHROME, rsc: "1" }))).toBeNull()
    expect(cdnCachedPageUserAgent("/nba-top-shot/overview", h({ "user-agent": CHROME }))).toBeNull()
  })

  it("the proxy passes it to the render, and only there", async () => {
    const run = (path: string, extra: Record<string, string> = {}) =>
      proxy(new NextRequest(`https://www.rippackscity.com${path}`, { headers: { "user-agent": CHROME, ...extra } }))
    const page = await run("/nba-top-shot/player/damian-lillard")
    expect(page.headers.get("x-middleware-request-user-agent")).toBe(`${CHROME} Chrome-Lighthouse`)
    expect(page.headers.get("set-cookie")).toBeNull()
    const nav = await run("/nba-top-shot/player/damian-lillard", { rsc: "1" })
    expect(nav.headers.get("x-middleware-request-user-agent")).toBeNull()
  })
})
