// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, act, fireEvent } from "@testing-library/react"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"

// MobileNav is the bottom mobile tab bar. Drives its OWN code: the
// pathname->active-tab derivation, the collection resolution behind the Market
// and Sniper hrefs, and the inert-tab rule for a collection lacking a page.

const nav = { pathname: "/nba-top-shot/collection" }
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}))

import { MOBILE_GROUP_IDS } from "@/lib/ia"
import MobileNav, { activeTabFor } from "@/components/MobileNav"
import { getCollection } from "@/lib/collections"
import { setLastCollection } from "@/lib/active-collection"

afterEach(() => {
  cleanup()
  nav.pathname = "/nba-top-shot/collection"
})

const bar = (c: HTMLElement) => c.querySelector("nav.rpc-mobile-nav") as HTMLElement
const hrefs = (c: HTMLElement) => Array.from(bar(c).querySelectorAll("a")).map((a) => a.getAttribute("href"))
const tab = (c: HTMLElement, label: string) =>
  Array.from(bar(c).querySelectorAll("a, span[aria-disabled]")).find(
    (e) => (e.textContent ?? "").trim() === label,
  ) as HTMLElement

describe("MobileNav", () => {
  // 2026-12-24: MFL keeps its Packs as a section of its Market, so the bar read "MFL does not have a packs page yet".
  it("inside MFL, PACKS opens MFL's own Packs and nothing is inert", () => {
    nav.pathname = "/mfl/market"
    const { container } = render(<MobileNav />)
    expect(tab(container, "PACKS").getAttribute("href")).toBe("/mfl/market?view=packs")
    expect(bar(container).querySelector("[aria-disabled='true']")).toBeNull()
  })

  // ⭐ RE-SLOTTED 2026-12-25 (Trevor, 7:19 PM PT): MENU · MY BINDER · MARKET · PACKS · INSIGHTS.
  // MENU is a button that opens the site menu sheet; HOME, which duplicated the logo, gave it the slot.
  // Before that, 2026-11-07 (Trevor): HOME · MY BINDER · MARKET · PACKS · INSIGHTS.
  // Before that, 2026-11-06 (IA Phase 2, Trevor): HOME · MARKET · PACKS ·
  // INSIGHTS · MY BINDER — the header's groups in the header's order (lib/ia.ts
  // MOBILE_GROUP_IDS — Trade is not in it: no public hub a phone visitor needs
  // in the bar), plus the one personal page. Was HOME · MY BINDER · MARKET ·
  // SNIPER (2026-09-28); Sniper is the Market group's second item.
  it("renders the five tabs, in order", () => {
    const { container } = render(<MobileNav />)
    const labels = Array.from(bar(container).children)
      .filter((c) => c.tagName === "A" || c.tagName === "SPAN" || c.tagName === "BUTTON")
      .map((c) => (c.textContent ?? "").trim())
    // 2026-11-07 (Trevor, 8:01 AM PT): MY BINDER second, before MARKET.
    expect(labels).toEqual(["MENU", "MY BINDER", "MARKET", "PACKS", "INSIGHTS"])
    // and that literal is exactly the registry: the bar must never drift from MOBILE_GROUP_IDS
    expect(labels).toEqual(["MENU", "MY BINDER", ...MOBILE_GROUP_IDS.map((id) => id.toUpperCase())])
  })

  // 2026-11-07 (handoff 11-06 item 27 residue): the group tabs are MAPPED from
  // the registry, not hand-built beside it. A different registry must give a
  // different bar — the literal-equality pin above cannot tell a mapping from a
  // hand-built copy that happens to agree today.
  it("the group tabs are built FROM the registry — a different MOBILE_GROUP_IDS gives a different bar", async () => {
    vi.resetModules()
    vi.doMock("@/lib/ia", async () => {
      const real = await vi.importActual<typeof import("@/lib/ia")>("@/lib/ia")
      return {
        ...real,
        MOBILE_GROUP_IDS: ["insights", "market"],
        IA_GROUPS: real.IA_GROUPS.map((g) => (g.id === "insights" ? { ...g, label: "Boards", href: "/insights/deals" } : g)),
      }
    })
    try {
      const { default: Mapped } = await import("@/components/MobileNav")
      const { container } = render(<Mapped />)
      const labels = Array.from(bar(container).children)
        .filter((c) => c.tagName === "A" || c.tagName === "SPAN" || c.tagName === "BUTTON")
        .map((c) => (c.textContent ?? "").trim())
      expect(labels).toEqual(["MENU", "MY BINDER", "BOARDS", "MARKET"])
      expect(tab(container, "BOARDS").getAttribute("href")).toBe("/insights/deals")
    } finally {
      vi.doUnmock("@/lib/ia")
      vi.resetModules()
    }
  })

  // 2026-11-07 review: one memory, two renderers — the bar follows the store
  // TopNav writes, not a copy read once at mount.
  it("off a collection route, MY BINDER and PACKS follow a collection recorded AFTER mount", () => {
    try { localStorage.removeItem("rpc_last_collection") } catch {}
    nav.pathname = "/insights"
    const { container } = render(<MobileNav />)
    expect(tab(container, "MY BINDER").getAttribute("href")).toBe("/nba-top-shot/collection")
    act(() => setLastCollection("nfl-all-day"))
    expect(tab(container, "MY BINDER").getAttribute("href")).toBe("/nfl-all-day/collection")
    expect(tab(container, "PACKS").getAttribute("href")).toBe("/nfl-all-day/packs")
    try { localStorage.removeItem("rpc_last_collection") } catch {}
  })

  // ⚠ INVERTED 2026-12-25 (Trevor's call). Since 09-28 this read "renders no sheet or dialog —
  // every tab is a destination": the two sheets the bar had then (SEARCH, COLLECTIONS) duplicated
  // chrome already on the page. The MENU tab is the one button, and what it opens is not a copy of
  // anything a phone shows: under 768 px the header's menus are not drawn.
  it("has exactly one button, MENU, first in the bar; at rest it renders no sheet", () => {
    const { container } = render(<MobileNav />)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    const buttons = Array.from(bar(container).querySelectorAll("button"))
    expect(buttons.length).toBe(1)
    const menu = buttons[0]
    expect(bar(container).firstElementChild).toBe(menu)
    expect((menu.textContent ?? "").trim()).toBe("MENU")
    expect(menu.getAttribute("aria-haspopup")).toBe("dialog")
    expect(menu.getAttribute("aria-expanded")).toBe("false")
    // Named by its visible text: no aria-label to drift from it.
    expect(menu.getAttribute("aria-label")).toBeNull()
    // It is never "the current page": no route makes a button the place you are.
    expect(menu.getAttribute("aria-current")).toBeNull()
    expect(menu.style.color).toBe("var(--rpc-text-secondary)")
  })

  it("MENU opens the site menu sheet outside the bar, turns red while it is open, and closes it on a second tap", () => {
    const { container } = render(<MobileNav />)
    const menu = bar(container).querySelector("button") as HTMLButtonElement
    fireEvent.click(menu)
    const sheet = document.querySelector('[data-site-menu][role="dialog"]') as HTMLElement
    expect(sheet).toBeTruthy()
    expect(bar(container).contains(sheet)).toBe(false)
    expect(menu.getAttribute("aria-expanded")).toBe("true")
    expect(menu.getAttribute("aria-controls")).toBe(sheet.id)
    expect(menu.style.color).toBe("var(--rpc-red-text)")
    // The way home the HOME tab used to be.
    expect(sheet.querySelector('a[data-site-menu-home][href="/"]')).toBeTruthy()
    fireEvent.click(menu)
    expect(document.querySelector("[data-site-menu]")).toBeNull()
    expect(menu.getAttribute("aria-expanded")).toBe("false")
  })

  // ⭐ RE-PINNED 2026-09-28 (Trevor): My Binder is the WALLET page — one
  // wallet's holdings — not the account dashboard. It carries no `?wallet=`: the
  // page re-opens this device's last lookup itself. ⛔ Never auth-gated
  // /dashboard: a login wall from the first tap (register R36).
  it("⛔ MY BINDER opens the collection's binder page, never auth-gated /dashboard", () => {
    const { container } = render(<MobileNav />)
    expect(tab(container, "MY BINDER").getAttribute("href")).toBe("/nba-top-shot/collection")
    expect(hrefs(container)).not.toContain("/dashboard")
    expect(hrefs(container).some((h) => h?.includes("wallet="))).toBe(false)
  })

  it("scopes My Binder to the collection in the URL", () => {
    nav.pathname = "/nfl-all-day/overview"
    const { container } = render(<MobileNav />)
    expect(tab(container, "MY BINDER").getAttribute("href")).toBe("/nfl-all-day/collection")
  })

  // ⭐ 2026-09-28 / 11-06: MARKET and INSIGHTS open the cross-collection HUBS,
  // the same place from every page — not a collection the visitor never chose.
  it("MARKET and INSIGHTS open their hubs from every page", () => {
    for (const p of ["/", "/nfl-all-day/overview", "/ufc/overview", "/insights/deals"]) {
      nav.pathname = p
      const { container } = render(<MobileNav />)
      expect(tab(container, "MARKET").getAttribute("href"), p).toBe("/market")
      expect(tab(container, "INSIGHTS").getAttribute("href"), p).toBe("/insights")
      cleanup()
    }
  })

  it("PACKS is scoped to the collection in the URL (pack EV has no cross-collection hub)", () => {
    nav.pathname = "/nfl-all-day/overview"
    const { container } = render(<MobileNav />)
    expect(tab(container, "PACKS").getAttribute("href")).toBe("/nfl-all-day/packs")
  })

  it("on a Disney Pinnacle pin page (/pinnacle/moment/<id>) My Binder goes to Pinnacle's binder", () => {
    nav.pathname = "/pinnacle/moment/OEEV1-EXPD-MINN-E2"
    const { container } = render(<MobileNav />)
    expect(hrefs(container)).toContain("/disney-pinnacle/collection")
    expect(hrefs(container)).not.toContain("/nba-top-shot/collection")
  })

  // ⚠ INVERTED 2026-12-25: "gives the bar a way home". HOME duplicated the logo at the top of
  // every page; home is the logo and the menu sheet's Home link (pinned above).
  it("has no HOME tab: no tab of the bar links to the home page", () => {
    const { container } = render(<MobileNav />)
    expect(hrefs(container)).not.toContain("/")
    expect(tab(container, "HOME")).toBeUndefined()
  })

  // An emoji ignores `color`, so with the old 🏠 🔍 ⚡ 👤 🗂 set the active
  // state reached only the caption. The glyph must follow currentColor.
  it("draws every icon as a currentColor SVG, never an emoji", () => {
    const { container } = render(<MobileNav />)
    const tabs = Array.from(bar(container).children).filter((c) => c.tagName !== "STYLE")
    expect(tabs.length).toBe(5)
    for (const t of tabs) {
      const svg = t.querySelector("svg")
      expect(svg, t.textContent ?? "").not.toBeNull()
      expect(svg!.getAttribute("stroke")).toBe("currentColor")
      expect(t.textContent ?? "").not.toMatch(/\p{Extended_Pictographic}/u)
    }
  })

  // ⚠ MEASURED 2026-08-22 at 390x844: tabs as small as 26x32, under the 44px
  // floor in BOTH axes. jsdom cannot measure a box, so what is pinned is the
  // three style facts that PRODUCE the 44px.
  it("gives every bottom tab a >=44px tap target in both axes", () => {
    const { container } = render(<MobileNav />)
    expect(parseInt(bar(container).style.height, 10)).toBeGreaterThanOrEqual(44)
    const tabs = Array.from(bar(container).children).filter((c) => c.tagName !== "STYLE") as HTMLElement[]
    expect(tabs.length).toBe(5)
    for (const t of tabs) {
      const label = (t.textContent ?? "").trim()
      expect(`${label}:${t.style.alignSelf}`).toBe(`${label}:stretch`)
      expect(`${label}:${parseInt(t.style.minWidth, 10) >= 44}`).toBe(`${label}:true`)
      expect(`${label}:${t.style.padding}`).not.toBe(`${label}:0px`)
    }
  })
})

describe("MobileNav — thin collections", () => {
  it("a collection with no market of its own (UFC) gets the hubs, and its missing PACKS page is INERT, never Top Shot's", () => {
    // Before the 2026-09-28 hubs, UFC's MARKET and SNIPER were inert. PACKS is
    // collection-scoped and UFC has no packs page: the tab is disabled (the
    // header's menu, which has no inert state, falls back to the default
    // collection instead — lib/ia.ts resolveHref).
    nav.pathname = "/ufc/overview"
    const { container } = render(<MobileNav />)
    expect(hrefs(container)).not.toContain("/ufc/market")
    expect(hrefs(container)).not.toContain("/ufc/packs")
    expect(hrefs(container)).not.toContain("/nba-top-shot/packs")
    expect(hrefs(container)).toEqual(expect.arrayContaining(["/ufc/collection", "/market", "/insights"]))
    const inert = Array.from(bar(container).querySelectorAll("[aria-disabled='true']"))
    expect(inert.map((e) => (e.textContent ?? "").trim())).toEqual(["PACKS — not available for Strike"])
    // the reason is spoken, not only hovered: sr-only text, not just `title`
    expect(inert[0].querySelector(".sr-only")?.textContent).toContain("not available for Strike")
  })

  it("renders a collection-scoped tab INERT when the collection lacks the page, never a substitute", () => {
    // Every collection has a binder today, so this drives the rule through a
    // registry entry stripped of its `collection` page.
    const col = getCollection("candy-mlb")!
    const saved = col.pages
    col.pages = saved.filter((p) => p !== "collection") as typeof saved
    try {
      nav.pathname = "/candy-mlb/overview"
      const { container } = render(<MobileNav />)
      expect(hrefs(container).filter((h) => h?.endsWith("/collection"))).toEqual([])
      const inert = Array.from(bar(container).querySelectorAll("[aria-disabled='true']"))
      expect(inert.map((e) => (e.textContent ?? "").trim())).toEqual(["MY BINDER — not available for Candy"])
    } finally {
      col.pages = saved
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// The active-tab map
//
// ⚠ Pre-2026-09-12 "active" was derived by string coincidence (`segments[1] ===
// key`): no tab lit on most of the app, and on /dashboard/packs a Packs tab lit
// whose href was the MARKET page — tapping the active tab left. The map is by
// DESTINATION: a route lights the tab whose href lands there, or none.
describe("MobileNav — which tab owns the route", () => {
  // 2026-12-25: was "lights Home on the homepage". No tab leads home any more, so none is lit there.
  it("lights nothing on the homepage", () => {
    expect(activeTabFor("/", "", false)).toBeNull()
  })

  it("lights Market on both hubs (Sniper is the Market group's page) and Insights on its hub", () => {
    expect(activeTabFor("/sniper", "", false)).toBe("market")
    expect(activeTabFor("/market", "", false)).toBe("market")
    expect(activeTabFor("/insights", "", false)).toBe("insights")
    expect(activeTabFor("/insights/deals", "deals", false)).toBe("insights")
  })

  it("lights Market on the pages the Market group owns (market, sniper, hot floors)", () => {
    for (const p of ["market", "sniper", "hot-floors"]) {
      expect(activeTabFor(`/nba-top-shot/${p}`, p, true), p).toBe("market")
    }
  })

  it("lights Packs on pack EV and Pack Sniper — the Packs group's pages", () => {
    expect(activeTabFor("/nba-top-shot/packs", "packs", true)).toBe("packs")
    expect(activeTabFor("/nba-top-shot/pack-sniper", "pack-sniper", true)).toBe("packs")
  })

  it("lights My Binder on a collection's binder page", () => {
    expect(activeTabFor("/nba-top-shot/collection", "collection", true)).toBe("binder")
    expect(activeTabFor("/candy-mlb/collection", "collection", true)).toBe("binder")
  })

  it("lights nothing on a collection page no tab leads to", () => {
    // Overview, Sets, Analytics are reached through the collection's own
    // switcher + tab bar. No bottom tab goes there, so none may claim to.
    for (const p of ["overview", "sets", "analytics"]) {
      expect(activeTabFor(`/nba-top-shot/${p}`, p, true), p).toBeNull()
    }
  })

  it("⚠ does NOT light a collection tab on /dashboard/packs — that tab links elsewhere", () => {
    // `segments[1]` is "packs" here; Market's href is /{collection}/market.
    expect(activeTabFor("/dashboard/packs", "packs", false)).toBeNull()
  })

  it("lights no tab on the account surfaces — no tab leads to them any more", () => {
    // My Binder is the wallet page (2026-09-28). The dashboard is reached through
    // the header's sign-in pill, so lighting My Binder there would point away.
    for (const p of ["/profile", "/profile/someone", "/dashboard", "/dashboard/history", "/alerts", "/my-teams"]) {
      expect(activeTabFor(p, "", false), p).toBeNull()
    }
  })

  it("does not claim a tab for a route none of them own", () => {
    expect(activeTabFor("/blog", "", false)).toBeNull()
    expect(activeTabFor("/trades/block", "block", false)).toBeNull()
  })

  it("⚠ a prefix match must not swallow an unrelated route", () => {
    expect(activeTabFor("/profiles-of-note", "", false)).toBeNull()
    expect(activeTabFor("/insightsville", "", false)).toBeNull()
  })

  it("renders the active tab in the brand red and the rest at the readable token", () => {
    // ⚠ `--rpc-text-ghost` measures 1.80 : 1 on the nav's own #0d0d0d.
    // ⚠ RE-PINNED 2026-10-18: the active tab is TEXT, and the fill red (#E03A2F)
    // reads 4.45:1 on #0d0d0d — the brand red for text is --rpc-red-text.
    nav.pathname = "/nba-top-shot/market"
    const { container } = render(<MobileNav />)
    const html = bar(container).innerHTML
    expect(html).not.toContain("--rpc-text-ghost")
    expect(tab(container, "MARKET").style.color).toBe("var(--rpc-red-text)")
    expect(tab(container, "PACKS").style.color).toBe("var(--rpc-text-secondary)")
  })

  it("pads the BAR itself for the home indicator, not just the body", () => {
    const { container } = render(<MobileNav />)
    // Asserted on the stylesheet: jsdom DROPS an inline `env(...)` value.
    const css = container.querySelector("nav.rpc-mobile-nav style")?.textContent ?? ""
    expect(css).toContain("padding-bottom: env(safe-area-inset-bottom")
    expect(css).toContain("box-sizing: content-box")
  })
})

describe("MobileNav — the active tab is announced, not just coloured", () => {
  it("marks the active tab with aria-current=page", () => {
    nav.pathname = "/nba-top-shot/collection"
    const { container } = render(<MobileNav />)
    expect(tab(container, "MY BINDER").getAttribute("aria-current")).toBe("page")
    expect(tab(container, "MARKET").getAttribute("aria-current")).toBeNull()
    expect(tab(container, "PACKS").getAttribute("aria-current")).toBeNull()
  })

  it("marks nothing on the homepage: no tab leads there", () => {
    nav.pathname = "/"
    const { container } = render(<MobileNav />)
    expect(bar(container).querySelectorAll('[aria-current="page"]').length).toBe(0)
  })

  it("marks nothing on a page no tab leads to", () => {
    nav.pathname = "/nba-top-shot/overview"
    const { container } = render(<MobileNav />)
    expect(bar(container).querySelectorAll('[aria-current="page"]').length).toBe(0)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// WHERE the bar is mounted — ONE PLACE, as of 2026-09-12
//
// It used to be mounted AD HOC in ELEVEN files, and two whole route families
// fell through the gaps. Measured that day:
//   * /dashboard/packs (the surface Trevor screenshotted), /dashboard/history,
//     /dashboard/alerts and /dashboard/notifications: `app/dashboard/layout.tsx`
//     was `return children`, and only two of the six routes under it carried the
//     bar themselves.
//   * every one of the ~30 boards under /insights, including /insights/candy-mlb
//     — the ONLY Candy surface that exists, since the collection is pinned to
//     pages:["overview"]. On a phone the largest anonymous surface in the product
//     was a dead end.
//
// ⭐ The fix is not "mount it in two more layouts" — that is what the previous
// pass did, and it leaves the same shape that produced the gap. The bar now
// mounts ONCE, in `app/layout.tsx`, and the eleven ad-hoc sites are gone.
//
// Pinned as a SOURCE fact because there is no route-level render harness here
// and the failure is silent BOTH WAYS: a layout that stops mounting the bar
// looks fine in every component test, and so does a file that mounts a SECOND
// one — two `position: fixed; bottom: 0` bars stack exactly on top of each other
// and read as one bar with doubled tap targets. So this counts the whole tree
// rather than naming the eleven files it replaced: naming them would pass
// happily the day someone adds a twelfth.
describe("MobileNav — the single mount", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8")

  const walk = (dir: string, out: string[] = []): string[] => {
    for (const name of readdirSync(join(process.cwd(), dir))) {
      if (name === "node_modules" || name.startsWith(".")) continue
      const rel = `${dir}/${name}`
      if (statSync(join(process.cwd(), rel)).isDirectory()) walk(rel, out)
      else if (/\.(tsx|jsx)$/.test(name)) out.push(rel)
    }
    return out
  }

  it("is mounted by the ROOT layout", () => {
    expect(read("app/layout.tsx")).toContain("<MobileNav />")
  })

  it("⚠ is mounted in EXACTLY ONE file across app/ and components/", () => {
    const mounts = [...walk("app"), ...walk("components")].filter((p) => /<MobileNav\b/.test(read(p)))
    expect(mounts).toEqual(["app/layout.tsx"])
  })

  it("⚠ none of the eleven former ad-hoc sites mounts it any more", () => {
    const FORMER = [
      "app/(analytics)/analytics/layout.tsx",
      "app/(collections)/layout.tsx",
      "app/alerts/AlertsClient.tsx",
      "app/dashboard/layout.tsx",
      "app/dashboard/DashboardClient.tsx",
      "app/dashboard/api-keys/ApiKeysClient.tsx",
      "app/insights/layout.tsx",
      "app/my-teams/layout.tsx",
      "app/pinnacle/moment/[id]/page.tsx",
      "app/rewards/page.tsx",
      "app/special-serial-owners/SpecialSerialOwnersClient.tsx",
      "components/HomePageMarketing.tsx",
    ]
    for (const p of FORMER) expect(read(p), p).not.toContain("<MobileNav")
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Search left the bar on 2026-09-28 BECAUSE the header carries it. That is only
// true where the header is mounted — so pin the mounts on the surfaces that had
// NONE before that day (Trevor's screenshot: /dashboard with no top bar), plus
// the home header's own search box. Drop any of these and search silently
// vanishes from that surface on a phone.
describe("MobileNav — search lives in the header now", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8")

  it("the site header mounts on the account surfaces and /insights", () => {
    for (const p of [
      "app/dashboard/layout.tsx",
      "app/alerts/layout.tsx",
      "app/profile/page.tsx",
      "app/profile/edit/page.tsx",
      "app/insights/layout.tsx",
    ]) {
      expect(read(p), p).toContain("<GlobalSiteHeader />")
    }
  })

  it("the site header and the home header both carry the search box", () => {
    expect(read("components/GlobalSiteHeader.tsx")).toContain("<GlobalSearch />")
    expect(read("components/HomePageMarketing.tsx")).toContain("<GlobalSearch />")
  })
})
