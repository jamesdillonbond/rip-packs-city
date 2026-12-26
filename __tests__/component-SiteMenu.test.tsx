// @vitest-environment jsdom
//
// components/SiteMenu.tsx — the phone menu (2026-12-25, phone design pass).
//
// Under 768 px the header's job menus are not drawn and the phone bar has five tabs, so the
// Trade pages, Teams, Leagues, the Sniper hub, Alerts and Help were reachable on a phone only
// from the footer. What is pinned here is that the sheet is the REGISTRY (lib/ia.ts), for the
// visitor it is shown to: every public page for a signed-out visitor and no gated one; the
// gated ones too once signed in; collection-scoped pages resolved against the collection the
// visitor is on. And that it behaves as a dialog: it opens, closes on a choice, on Escape and
// on a route change, and holds the page behind it still.

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, fireEvent, act } from "@testing-library/react"

let mockPath = "/insights"
vi.mock("next/navigation", () => ({ usePathname: () => mockPath }))

const auth = vi.hoisted(() => ({
  user: null as { id: string } | null,
  rejects: false,
  throws: false,
}))
vi.mock("@/lib/auth/supabase-client", () => ({
  getSupabaseBrowser: () => {
    if (auth.throws) throw new Error("no browser client")
    return {
      auth: {
        getUser: async () => {
          if (auth.rejects) throw new Error("auth read failed")
          return { data: { user: auth.user } }
        },
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
    }
  },
}))

import SiteMenu, { MOBILE_NAV_HEIGHT, type SiteMenuTrigger } from "@/components/SiteMenu"

// The menu draws no button of its own since 12-25 7:19 PM PT (it opens from the phone bar's MENU
// tab). This is the smallest trigger a caller could pass.
const testTrigger = ({ open, toggle, controls }: SiteMenuTrigger) => (
  <button type="button" data-site-menu-button aria-haspopup="dialog" aria-expanded={open} aria-controls={controls} onClick={toggle}>
    Menu
  </button>
)
const Menu = () => <SiteMenu trigger={testTrigger} />
import { IA_GROUPS, resolveHref, visibleGroups, visibleItems, DEFAULT_COLLECTION } from "@/lib/ia"
import { listedCollections } from "@/lib/collections"

beforeEach(() => {
  mockPath = "/insights"
  auth.user = null
  auth.rejects = false
  auth.throws = false
  localStorage.clear()
  document.body.style.overflow = ""
})
afterEach(cleanup)

async function mount() {
  const utils = render(<Menu />)
  // Let the auth read settle.
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  return utils
}
const button = (c: HTMLElement) => c.querySelector("[data-site-menu-button]") as HTMLButtonElement
// The sheet is portaled to <body> (see the component header), so it is looked up in the document,
// not in the render container. The `c` argument is kept so call sites read the same.
const sheet = (_c?: HTMLElement) => document.querySelector("[data-site-menu]") as HTMLElement | null
const itemHrefs = (_c: HTMLElement, group: string) =>
  Array.from(document.querySelectorAll(`[data-site-menu-section="${group}"] [data-site-menu-item]`)).map((a) => a.getAttribute("href"))

describe("SiteMenu — closed", () => {
  it("renders the caller's trigger and no sheet, and says so to a screen reader", async () => {
    const { container } = await mount()
    expect(sheet(container)).toBeNull()
    expect(button(container).getAttribute("aria-expanded")).toBe("false")
    expect(button(container).getAttribute("aria-controls")).toBeNull()
    expect(container.querySelectorAll("a").length).toBe(0)
  })

  it("draws no button of its own: the only button outside the sheet is the caller's", async () => {
    const { container } = await mount()
    expect(container.querySelectorAll("button").length).toBe(1)
    expect(container.querySelector("button")).toBe(button(container))
    // Closed, it renders the trigger and nothing else: no stylesheet of its own in the caller's markup.
    expect(container.querySelector("style")).toBeNull()
  })

  it("the trigger is a toggle: a second press closes the sheet it opened", async () => {
    const { container } = await mount()
    fireEvent.click(button(container))
    expect(sheet()).toBeTruthy()
    expect(button(container).getAttribute("aria-controls")).toBe(sheet()!.id)
    fireEvent.click(button(container))
    expect(sheet()).toBeNull()
    expect(button(container).getAttribute("aria-expanded")).toBe("false")
  })

  // The bar is the only place the menu opens from, and its MENU tab is how a thumb closes it.
  it("the sheet ends where the phone bar begins, so the bar stays on screen under it", async () => {
    const { container } = await mount()
    fireEvent.click(button(container))
    const css = (sheet()!.querySelector("style")?.textContent ?? "").replace(/\s+/g, "")
    expect(MOBILE_NAV_HEIGHT).toBe(60)
    expect(css).toContain(`.rpc-site-menu{position:fixed;inset:00calc(${MOBILE_NAV_HEIGHT}px+env(safe-area-inset-bottom,0px))0;z-index:10000;`)
    expect(css).not.toMatch(/\.rpc-site-menu\{position:fixed;inset:0;/)
  })

  it("has a Home link, now that the bar has no HOME tab", async () => {
    const { container } = await mount()
    fireEvent.click(button(container))
    const home = sheet()!.querySelector("[data-site-menu-home]") as HTMLAnchorElement
    expect(home.getAttribute("href")).toBe("/")
    expect(home.textContent?.trim()).toBe("Home")
  })
})

describe("SiteMenu — open, signed out", () => {
  it("lists every public group with exactly the registry's public pages, in registry order", async () => {
    const { container } = await mount()
    fireEvent.click(button(container))
    const s = sheet(container)!
    expect(s.getAttribute("role")).toBe("dialog")
    expect(s.getAttribute("aria-modal")).toBe("true")
    expect(button(container).getAttribute("aria-expanded")).toBe("true")

    const groups = visibleGroups(false)
    const sections = Array.from(s.querySelectorAll("[data-site-menu-section]")).map((n) => n.getAttribute("data-site-menu-section"))
    expect(sections).toEqual(["collections", ...groups.map((g) => g.id)])
    for (const g of groups) {
      expect(itemHrefs(container, g.id), g.id).toEqual(visibleItems(g, false).map((i) => resolveHref(i.href, DEFAULT_COLLECTION, i.page)))
    }
    // The property the comparison above could not see if the registry itself were wrong:
    const all = Array.from(s.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? "")
    for (const gated of ["/trades", "/alerts", "/dashboard", "/dashboard/packs", "/my-teams", "/profile/edit"]) expect(all, gated).not.toContain(gated)
    // …and the pages a phone could not reach before this menu are in it.
    for (const reachable of ["/sniper", "/teams", "/leagues", "/trades/block", "/insights/trade-in", "/help", "/help/new-to-collecting"]) expect(all, reachable).toContain(reachable)
  })

  it("lists every listed collection's overview", async () => {
    const { container } = await mount()
    fireEvent.click(button(container))
    const hrefs = Array.from(document.querySelectorAll('[data-site-menu-section="collections"] a')).map((a) => a.getAttribute("href"))
    expect(hrefs).toEqual(listedCollections().map((c) => `/${c.id}/overview`))
  })

  it("offers the two account doors, carrying the page to come back to", async () => {
    mockPath = "/nba-top-shot/market"
    const { container } = await mount()
    fireEvent.click(button(container))
    const all = Array.from(sheet(container)!.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? "")
    expect(all).toContain("/login?intent=signup&next=%2Fnba-top-shot%2Fmarket")
    expect(all).toContain("/login?next=%2Fnba-top-shot%2Fmarket")
  })

  it("a collection-scoped page opens on the collection the visitor is on", async () => {
    mockPath = "/nfl-all-day/market"
    const { container } = await mount()
    fireEvent.click(button(container))
    expect(itemHrefs(container, "packs")[0]).toBe("/nfl-all-day/packs")
    const chip = document.querySelector('[data-site-menu-section="collections"] a[aria-current="true"]')
    expect(chip?.getAttribute("href")).toBe("/nfl-all-day/overview")
  })

  it("stays the signed-out menu when the auth read FAILS or there is no browser client", async () => {
    for (const mode of ["rejects", "throws"] as const) {
      auth[mode] = true
      const { container } = await mount()
      fireEvent.click(button(container))
      expect(document.querySelector('[data-site-menu-section="me"]'), mode).toBeNull()
      expect(document.querySelector('[data-site-menu-section="market"]'), mode).toBeTruthy()
      cleanup()
      auth[mode] = false
    }
  })
})

// The header that mounts the button is position: sticky with a z-index, which makes it a stacking
// context. Rendered inside it, the open sheet was ranked as the header (100) and the phone bar (200)
// and the concierge launcher (9000) were painted over it on the live site (first deploy, 12-25).
describe("SiteMenu — the sheet is outside whatever mounts the button", () => {
  it("renders the sheet as a child of <body>, not inside the mounting element", async () => {
    const { container } = await mount()
    fireEvent.click(button(container))
    const s = sheet()!
    expect(s).toBeTruthy()
    expect(container.contains(s)).toBe(false)
    expect(s.parentElement).toBe(document.body)
    // The button stays where it was mounted.
    expect(container.contains(button(container))).toBe(true)
  })

  it("leaves nothing behind in <body> once closed or unmounted", async () => {
    const { container, unmount } = await mount()
    fireEvent.click(button(container))
    fireEvent.click(document.querySelector('[aria-label="Close menu"]')!)
    expect(document.querySelector("[data-site-menu]")).toBeNull()
    fireEvent.click(button(container))
    unmount()
    expect(document.querySelector("[data-site-menu]")).toBeNull()
    expect(document.body.style.overflow).not.toBe("hidden")
  })
})

describe("SiteMenu — open, signed in", () => {
  it("adds the Me group and the gated pages, and drops the account doors", async () => {
    auth.user = { id: "u1" }
    const { container } = await mount()
    fireEvent.click(button(container))
    const me = IA_GROUPS.find((g) => g.id === "me")!
    expect(itemHrefs(container, "me")).toEqual(visibleItems(me, true).map((i) => resolveHref(i.href, DEFAULT_COLLECTION, i.page)))
    const all = Array.from(sheet(container)!.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? "")
    expect(all).toContain("/trades")
    expect(all).toContain("/alerts")
    expect(all.some((h) => h.startsWith("/login"))).toBe(false)
    // Help is a Me item when signed in: once, not twice.
    expect(all.filter((h) => h === "/help").length).toBe(1)
  })
})

describe("SiteMenu — closing", () => {
  it("closes on the close button, on Escape and on choosing a page", async () => {
    const { container } = await mount()
    fireEvent.click(button(container))
    fireEvent.click(document.querySelector('[aria-label="Close menu"]')!)
    expect(sheet(container)).toBeNull()

    fireEvent.click(button(container))
    expect(sheet(container)).toBeTruthy()
    fireEvent.keyDown(document, { key: "Escape" })
    expect(sheet(container)).toBeNull()

    fireEvent.click(button(container))
    // The link's own navigation is jsdom's problem; the click handler is what is under test.
    const link = document.querySelector('[data-site-menu-section="trade"] [data-site-menu-item]') as HTMLAnchorElement
    link.addEventListener("click", (e) => e.preventDefault())
    fireEvent.click(link)
    expect(sheet(container)).toBeNull()
    expect(button(container).getAttribute("aria-expanded")).toBe("false")
  })

  it("closes when the route changes under it", async () => {
    const { container, rerender } = await mount()
    fireEvent.click(button(container))
    expect(sheet(container)).toBeTruthy()
    mockPath = "/market"
    rerender(<Menu />)
    expect(sheet(container)).toBeNull()
    // …and does not spring back open on the way back.
    mockPath = "/insights"
    rerender(<Menu />)
    expect(sheet(container)).toBeNull()
  })

  it("holds the page behind it still while open, and gives the scroll back", async () => {
    document.body.style.overflow = "auto"
    const { container } = await mount()
    fireEvent.click(button(container))
    expect(document.body.style.overflow).toBe("hidden")
    fireEvent.click(document.querySelector('[aria-label="Close menu"]')!)
    expect(document.body.style.overflow).toBe("auto")
  })
})
