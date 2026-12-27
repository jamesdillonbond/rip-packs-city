// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, waitFor } from "@testing-library/react"

// 2026-12-26. A collection's tab pages (/<collection>/overview, /market, /collection, /packs, ...) are
// rendered per request and have no loading boundary. A next/link prefetch of one returns only the route
// tree: 730 to 741 bytes on eleven tab addresses probed on production, x-vercel-cache MISS on each, so
// every prefetch is a function call that makes the tap no faster. The site chrome carried such links on
// every page view: the tab bar (up to nine), the header's collection chip and its Packs hub, the phone
// bar's MY BINDER and PACKS, and the phone's collection pills. An outside crawler reading 59 MFL Player
// pages a minute paid three of those for each page (Vercel request counts by path, 6:50 to 7:05 PM PT).
//
// What this pins: a chrome link INTO a collection carries prefetch={false}; a chrome link to a site-wide
// hub that is served from the CDN (/market, /insights) keeps the default, because that prefetch carries
// the page and is the reason a tap on it feels instant.

let pathname = "/mfl/item/player/1"
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next/link", () => ({
  default: ({ href, prefetch, children, ...rest }: { href: string; prefetch?: boolean; children: React.ReactNode }) => (
    <a href={href} data-prefetch={prefetch === undefined ? "default" : String(prefetch)} {...rest}>{children}</a>
  ),
}))
vi.mock("@/lib/auth/supabase-client", () => ({
  getSupabaseBrowser: () => ({
    auth: {
      getUser: () => Promise.resolve({ data: { user: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  }),
}))

import { CollectionTabBar } from "@/components/collection-tab-bar"
import CollectionSwitcher from "@/components/CollectionSwitcher"
import MobileNav from "@/components/MobileNav"
import TopNav from "@/components/TopNav"
import { getCollection, listedCollections, tabBarPages } from "@/lib/collections"

afterEach(() => {
  cleanup()
  pathname = "/mfl/item/player/1"
})

const links = (root: ParentNode, selector = "a") => Array.from(root.querySelectorAll<HTMLAnchorElement>(selector))
const prefetchOf = (a: Element | null | undefined) => a?.getAttribute("data-prefetch")

describe("site chrome: links into a collection are not prefetched", () => {
  it("tab bar: every tab of every listed collection is off", () => {
    let tabs = 0
    for (const c of listedCollections()) {
      const { container, unmount } = render(<CollectionTabBar collection={c} />)
      const rendered = links(container, 'a[role="tab"]')
      expect(rendered.map((a) => a.getAttribute("href"))).toEqual(tabBarPages(c).map((p) => `/${c.id}/${p}`))
      expect(rendered.filter((a) => prefetchOf(a) !== "false").map((a) => a.getAttribute("href"))).toEqual([])
      tabs += rendered.length
      unmount()
    }
    // Not vacuous: the registry lists ten collections with two to nine tabs each.
    expect(tabs).toBeGreaterThan(30)
  })

  it("header: the collection chip and the Packs hub are off, the CDN-served hubs keep the default", async () => {
    const { container } = render(<TopNav />)
    await waitFor(() => {})
    const chip = container.querySelector('a[data-tour-anchor="collection-switcher"]')
    expect(chip?.getAttribute("href")).toBe("/mfl/overview")
    expect(prefetchOf(chip)).toBe("false")
    const packs = container.querySelector('a[data-ia-group="packs"]')
    expect(packs?.getAttribute("href")).toBe("/mfl/market?view=packs")
    expect(prefetchOf(packs)).toBe("false")
    expect(prefetchOf(container.querySelector('a[data-ia-group="market"]'))).toBe("default")
    expect(prefetchOf(container.querySelector('a[data-ia-group="insights"]'))).toBe("default")
  })

  it("header on a collection with its own Packs page: the hub is still off", async () => {
    pathname = "/nba-top-shot/overview"
    const { container } = render(<TopNav />)
    await waitFor(() => {})
    const packs = container.querySelector('a[data-ia-group="packs"]')
    expect(packs?.getAttribute("href")).toBe("/nba-top-shot/packs")
    expect(prefetchOf(packs)).toBe("false")
  })

  it("phone bar: MY BINDER and PACKS are off, MARKET and INSIGHTS keep the default", () => {
    pathname = "/mfl/item/player/1"
    const { container } = render(<MobileNav />)
    const byHref = Object.fromEntries(links(container, "nav.rpc-mobile-nav a").map((a) => [a.getAttribute("href"), prefetchOf(a)]))
    expect(byHref).toEqual({
      "/mfl/collection": "false",
      "/market": "default",
      "/mfl/market?view=packs": "false",
      "/insights": "default",
    })
  })

  it("phone collection pills: every pill to another collection is off", () => {
    pathname = "/nba-top-shot/overview"
    const { container } = render(<CollectionSwitcher activeCollectionId="nba-top-shot" />)
    const pills = links(container).filter((a) => /^\/[a-z0-9-]+\/overview$/.test(a.getAttribute("href") ?? ""))
    expect(pills.length).toBeGreaterThan(5)
    expect(pills.filter((a) => prefetchOf(a) !== "false").map((a) => a.getAttribute("href"))).toEqual([])
    expect(getCollection("mfl")).toBeTruthy()
  })
})
