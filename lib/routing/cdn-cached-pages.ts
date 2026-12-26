// lib/routing/cdn-cached-pages.ts
//
// The catalogue pages, cached in Vercel's CDN instead of ISR storage (2026-12-26;
// Trevor: "Ship all three" to the page-cost plan).
//
// WHY. ISR bills every 8 KB it WRITES ($4 per million units). Measured 12-23 over
// 24 h: 643K units, 85% of them on these routes, because crawlers walk ~22,000
// different edition URLs a day and ask for most of them once per window (13.4% of
// requests found a kept copy). A page written and never read again is pure cost.
// The CDN cache holds the same finished document for the same time, and writing to
// it is free.
//
// HOW. The pages render per request (`dynamic = "force-dynamic"`, so no ISR), and
// next.config.ts puts `Vercel-CDN-Cache-Control` on their URLs. That header outranks
// the `private, no-store` Next sends for a dynamic page, and Vercel strips it before
// the browser sees it. One list, read by next.config.ts and proxy.ts, so the header
// and the proxy cannot disagree about which pages these are.
//
// ⚠ A page may be on this list ONLY if its server render is the same for every
// visitor: no cookies(), headers(), draftMode() or searchParams. Anything per-person
// is read in the browser. Pinned by __tests__/cdn-cached-pages.test.ts.
//
// This file must stay dependency-free: next.config.ts imports it.

const HALF_HOUR = 1800
const HOUR = 3600

// ⛔ NAMED, never `/:collection/`: /cards/set/<id> and /sealed/set/<id> are per-person pages and
// /api/entity/set/<id> is a route, all of the same shape. A collection missing here is served
// uncached, which is safe; the test holds the list to the registry.
const COLLECTIONS = "nba-top-shot|nfl-all-day|laliga-golazos|disney-pinnacle|ufc|candy-mlb|panini-blockchain|ballerz"

export interface CdnCachedPage {
  /** next.config `source` pattern, one path segment per param; `:name(a|b)` names the allowed values. */
  source: string
  /** The route's page file, for the test that checks the page's own config. */
  file: string
  /** Seconds a copy is served before the next request renders a new one (= the old ISR window). */
  maxAge: number
}

export const CDN_CACHED_PAGES: readonly CdnCachedPage[] = [
  { source: `/:collection(${COLLECTIONS})/edition/:slug`, file: "app/(collections)/[collection]/edition/[slug]/page.tsx", maxAge: HALF_HOUR },
  { source: `/:collection(${COLLECTIONS})/player/:slug`, file: "app/(collections)/[collection]/player/[slug]/page.tsx", maxAge: HALF_HOUR },
  { source: `/:collection(${COLLECTIONS})/character/:slug`, file: "app/(collections)/[collection]/character/[slug]/page.tsx", maxAge: HALF_HOUR },
  { source: `/:collection(${COLLECTIONS})/set/:slug`, file: "app/(collections)/[collection]/set/[slug]/page.tsx", maxAge: HALF_HOUR },
  { source: `/:collection(${COLLECTIONS})/series/:slug`, file: "app/(collections)/[collection]/series/[slug]/page.tsx", maxAge: HALF_HOUR },
  { source: `/:collection(${COLLECTIONS})/team/:slug`, file: "app/(collections)/[collection]/team/[slug]/page.tsx", maxAge: HOUR },
  { source: "/players/:slug", file: "app/players/[slug]/page.tsx", maxAge: HALF_HOUR },
  { source: "/teams/:league/:slug", file: "app/teams/[league]/[slug]/page.tsx", maxAge: HOUR },
]

/** Past `maxAge`, the CDN may answer with the old copy for this long while it fetches a new one. */
export const CDN_STALE_WHILE_REVALIDATE = HOUR

export function cdnCacheControl(maxAge: number): string {
  return `s-maxage=${maxAge}, stale-while-revalidate=${CDN_STALE_WHILE_REVALIDATE}`
}

/**
 * next.config `headers()` rules. Documents only: a client navigation (`rsc` header)
 * gets a payload that depends on the page it came from, so it is never stored.
 */
export function cdnCacheHeaderRules() {
  return CDN_CACHED_PAGES.map(({ source, maxAge }) => ({
    source,
    missing: [{ type: "header" as const, key: "rsc" }],
    headers: [{ key: "Vercel-CDN-Cache-Control", value: cdnCacheControl(maxAge) }],
  }))
}

const MATCHERS = CDN_CACHED_PAGES.map(
  ({ source }) => new RegExp(`^${source.replace(/:[a-z]+(\([^)]*\))?/g, (_, values?: string) => values ?? "[^/]+")}/?$`),
)

export function isCdnCachedPage(pathname: string): boolean {
  return MATCHERS.some((rx) => rx.test(pathname))
}

/**
 * The user agent the page render should see, or null to leave it alone.
 *
 * Next sends `<title>`, the link-preview tags and the canonical URL LATE, in the body,
 * to a user agent it takes for a browser, and in `<head>` only to the crawlers on its
 * own list (Slackbot, Twitterbot, Bingbot …). One kept copy answers everyone, so a copy
 * a browser caused would hand a link preview an empty `<head>`. Naming a listed agent
 * makes every kept copy carry complete tags, whoever asked first. Only the render sees
 * it: the rate limiter, the firewall and the logs read the real one.
 */
export function cdnCachedPageUserAgent(pathname: string, headers: Pick<Headers, "get">): string | null {
  if (headers.get("rsc") || !isCdnCachedPage(pathname)) return null
  return `${headers.get("user-agent") ?? ""} Chrome-Lighthouse`.trim()
}
