"use client"

// components/SiteMenu.tsx
//
// The whole site, one tap away on a phone (2026-12-25, phone design pass).
//
// WHY. Under 768 px the header's job menus (TopNav) are not drawn, and the phone bar has five
// tabs: Home, My Binder, Market, Packs, Insights. Everything else — Sniper, Teams, Leagues and
// brands, the challenge, the Trade Block and the trade-in tools, Alerts, Help — was reachable on
// a phone only from the footer at the bottom of a page or from the home page's cards. Phones carry
// much of the real traffic (Vercel Web Analytics, 30 days to 12-25: 421 phone visitors, beside 458
// engaged browsers on every device by the demand read), and over the same 30 days the trade room,
// the Trade Block and Compare had no engaged visitor on any device, Alerts 2 and Help 1.
//
// WHAT. A full-screen sheet: the collections, then every job group from lib/ia.ts with its pages,
// then Home, Help, the theme switch and the account doors. It renders FROM the registry, like the
// header, the phone bar and the footer, so a page added to a group is in this menu with no edit here.
//
// WHERE IT OPENS FROM. The phone bar's first tab, MENU (components/MobileNav.tsx), since Trevor's
// call of 12-25 7:19 PM PT ("the menu take that slot instead of sitting in the header"; the slot
// was HOME, which duplicated the logo). This component draws no button of its own: the caller
// passes `trigger`, and gets the open state and a toggle. For its first three deploys it was a
// button in the site header.
//
// The sheet stops above the phone bar, so the bar stays on screen: MENU shows as the open tab and
// a second tap closes the sheet. It is a dialog (useModalA11y: focus moves in, Tab stays in,
// Escape closes, focus returns to the trigger). Choosing a link closes it; so does a route change.
//
// ⚠ THE SHEET IS PORTALED TO <body>, and that is load-bearing. Its trigger lives inside chrome
// that is its own stacking context (the phone bar is position: fixed with z-index 200; the site
// header it first lived in is sticky with z-index 100), and a sheet rendered inside such an
// element is ranked against the rest of the page as that element, whatever z-index it carries
// itself. On the first deploy (12-25, read on the live site at 390 px) the phone bar and the
// concierge launcher were painted over the open menu. jsdom has no stacking, so no unit test can
// see this; the test pins that the sheet is not a descendant of the element the menu is mounted in.

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useCallback, useEffect, useId, useState, useSyncExternalStore, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { getSupabaseBrowser } from "@/lib/auth/supabase-client"
import { getCollection, listedCollections } from "@/lib/collections"
import { groupForPath, resolveHref, visibleGroups, visibleItems, DEFAULT_COLLECTION } from "@/lib/ia"
import { accentText } from "@/lib/accent-text"
import { readRecordedLastCollection, subscribeLastCollection } from "@/lib/active-collection"
import { useModalA11y } from "@/lib/hooks/useModalA11y"
import { signinHref, signupHref } from "@/components/auth/AccountCta"
import ThemeToggle from "@/components/ThemeToggle"

/** The phone bar's height. components/MobileNav.tsx draws the bar at this height; the sheet ends above it. */
export const MOBILE_NAV_HEIGHT = 60

export type SiteMenuTrigger = {
  /** True while the sheet is open on this page. */
  open: boolean
  /** Opens the sheet, or closes it when it is open. */
  toggle: () => void
  /** The sheet's id while it is open, for aria-controls. */
  controls: string | undefined
}

const noRecord = () => null

const CSS = `
/* The sheet ends where the phone bar begins (the bar is the only place it opens from), so the
   bar's MENU tab stays in reach to close it. */
/* Above everything else on the page, the concierge launcher included. The launcher is zIndex 9999
   in components/SupportChat.tsx, not the --z-chat token (9000) this number was first set against:
   on the second deploy it still floated over the open menu. Pinned against that file by test. */
.rpc-site-menu{position:fixed;inset:0 0 calc(${MOBILE_NAV_HEIGHT}px + env(safe-area-inset-bottom, 0px)) 0;z-index:10000;background:var(--rpc-black);color:var(--rpc-text-primary);
  overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;
  padding:0 16px 24px;}
.rpc-site-menu-top{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;height:56px;
  background:var(--rpc-black);border-bottom:1px solid var(--rpc-border);margin:0 -16px;padding:0 16px;}
.rpc-site-menu-title{font-family:var(--font-display);font-weight:900;font-size:20px;letter-spacing:0.06em;text-transform:uppercase;}
.rpc-site-menu-close{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;margin-right:-10px;
  background:none;border:none;color:var(--rpc-text-primary);font-size:22px;cursor:pointer;}
.rpc-site-menu-section{padding:16px 0;border-bottom:1px solid var(--rpc-border);}
.rpc-site-menu-label{font-family:var(--font-mono);font-size:10px;letter-spacing:0.16em;text-transform:uppercase;color:var(--rpc-text-muted);margin-bottom:8px;}
.rpc-site-menu-chips{display:flex;flex-wrap:wrap;gap:8px;}
.rpc-site-menu-chip{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 14px;border-radius:999px;
  border:1px solid var(--rpc-border);font-family:var(--font-display);font-weight:700;font-size:14px;letter-spacing:0.04em;
  text-transform:uppercase;text-decoration:none;color:var(--rpc-text-secondary);}
.rpc-site-menu-hub{display:flex;align-items:baseline;justify-content:space-between;gap:12px;min-height:44px;text-decoration:none;color:var(--rpc-text-primary);}
.rpc-site-menu-hub-name{font-family:var(--font-display);font-weight:900;font-size:22px;letter-spacing:0.04em;text-transform:uppercase;}
.rpc-site-menu-hub[aria-current="page"] .rpc-site-menu-hub-name{color:var(--rpc-red-text);}
.rpc-site-menu-job{font-family:var(--font-mono);font-size:11px;letter-spacing:0.04em;color:var(--rpc-text-muted);text-align:right;}
.rpc-site-menu-items{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:16px;list-style:none;margin:0;padding:0;}
.rpc-site-menu-items a{display:flex;align-items:center;min-height:44px;font-family:var(--font-body);font-size:15px;line-height:1.25;
  text-decoration:none;color:var(--rpc-text-secondary);}
.rpc-site-menu-foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px 18px;padding:16px 0 0;}
.rpc-site-menu-foot a{display:inline-flex;align-items:center;min-height:44px;font-family:var(--font-mono);font-size:12px;letter-spacing:0.08em;
  text-transform:uppercase;text-decoration:none;color:var(--rpc-text-secondary);}
.rpc-site-menu-foot a.rpc-site-menu-primary{padding:0 16px;border-radius:6px;background:var(--rpc-red-fill);font-weight:700;}
`

export default function SiteMenu({ trigger }: { trigger: (t: SiteMenuTrigger) => ReactNode }) {
  const pathname = usePathname() ?? "/"
  // The sheet is open ON a page: the path it was opened on. A route change (a link inside it, the
  // back button, a redirect) closes it, and it stays closed on the way back: the stored path is
  // cleared during the render that sees the new one (React's "adjust state while rendering").
  const [openOn, setOpenOn] = useState<string | null>(null)
  if (openOn !== null && openOn !== pathname) setOpenOn(null)
  const open = openOn !== null && openOn === pathname
  const [signedIn, setSignedIn] = useState(false)
  const sheetId = useId()
  const close = useCallback(() => setOpenOn(null), [])
  const sheetRef = useModalA11y<HTMLDivElement>(open, close)

  // The same scope rule as the header chip (TopNav): the collection in the URL, else the one last
  // visited, else Top Shot. A Pinnacle pin page lives outside the [collection] group.
  const [firstSegment = "", secondSegment = ""] = pathname.split("/").filter(Boolean)
  const urlCollection = getCollection(firstSegment === "pinnacle" && secondSegment === "moment" ? "disney-pinnacle" : firstSegment)?.id ?? null
  const recorded = useSyncExternalStore(subscribeLastCollection, readRecordedLastCollection, noRecord)
  const remembered = recorded && getCollection(recorded) ? recorded : null
  const collectionId = urlCollection ?? remembered ?? DEFAULT_COLLECTION

  useEffect(() => {
    let active = true
    let unsubscribe: (() => void) | undefined
    try {
      const supabase = getSupabaseBrowser()
      supabase.auth
        .getUser()
        .then(({ data }: { data: { user: unknown } | null }) => {
          if (active) setSignedIn(!!data?.user)
        })
        // A rejected read is not "signed out": leave the state alone (the anon menu is the default).
        .catch(() => {})
      const { data: sub } = supabase.auth.onAuthStateChange((_event: string, session: { user?: unknown } | null) => {
        if (active) setSignedIn(!!session?.user)
      })
      unsubscribe = () => sub?.subscription?.unsubscribe()
    } catch {
      /* no browser client: the anon menu */
    }
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [])

  // The page behind the sheet must not scroll while it is open.
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = previous
    }
  }, [open])

  const activeGroup = groupForPath(pathname)
  const groups = visibleGroups(signedIn)

  return (
    <>
      {trigger({ open, toggle: () => setOpenOn(open ? null : pathname), controls: open ? sheetId : undefined })}
      {open ? createPortal(
        <div id={sheetId} ref={sheetRef} role="dialog" aria-modal="true" aria-label="Site menu" className="rpc-site-menu" tabIndex={-1} data-site-menu>
          {/* The sheet's own rules travel with the sheet: closed, the menu renders its trigger and nothing else. */}
          <style>{CSS}</style>
          <div className="rpc-site-menu-top">
            <span className="rpc-site-menu-title">Menu</span>
            <button type="button" className="rpc-site-menu-close" aria-label="Close menu" onClick={close}>
              <span aria-hidden="true">✕</span>
            </button>
          </div>

          <nav aria-label="Site menu">
            <div className="rpc-site-menu-section" data-site-menu-section="collections">
              <div className="rpc-site-menu-label">Collections</div>
              <div className="rpc-site-menu-chips">
                {listedCollections().map((c) => (
                  <Link
                    key={c.id}
                    href={`/${c.id}/overview`}
                    prefetch={false}
                    onClick={close}
                    className="rpc-site-menu-chip"
                    aria-current={c.id === urlCollection ? "true" : undefined}
                    style={c.id === urlCollection ? { borderColor: c.accent, color: accentText(c.accent) } : undefined}
                  >
                    <span aria-hidden="true">{c.icon}</span> {c.shortLabel}
                  </Link>
                ))}
              </div>
            </div>

            {groups.map((g) => (
              <div key={g.id} className="rpc-site-menu-section" data-site-menu-section={g.id}>
                <Link
                  href={resolveHref(g.href, collectionId, g.page)}
                  prefetch={false}
                  onClick={close}
                  className="rpc-site-menu-hub"
                  aria-current={activeGroup === g.id ? "page" : undefined}
                >
                  <span className="rpc-site-menu-hub-name">{g.label}</span>
                  <span className="rpc-site-menu-job">{g.job}</span>
                </Link>
                <ul className="rpc-site-menu-items">
                  {visibleItems(g, signedIn).map((i) => (
                    <li key={i.href}>
                      <Link href={resolveHref(i.href, collectionId, i.page)} prefetch={false} onClick={close} data-site-menu-item>
                        {i.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>

          <div className="rpc-site-menu-foot">
            {signedIn ? null : (
              <>
                {/* brand-exception: white label on the red button, both themes */}
                <Link href={signupHref(pathname)} prefetch={false} onClick={close} className="rpc-site-menu-primary" style={{ color: "#fff" }}>
                  Create free account
                </Link>
                <Link href={signinHref(pathname)} prefetch={false} onClick={close}>
                  Sign in
                </Link>
              </>
            )}
            {/* The phone bar's HOME tab gave its slot to this menu; the logo and this link go home. */}
            <Link href="/" prefetch={false} onClick={close} data-site-menu-home>
              Home
            </Link>
            <Link href="/help/new-to-collecting" prefetch={false} onClick={close}>
              New to collecting
            </Link>
            {/* Help is an item of the signed-in Me group; a signed-out visitor gets it here. */}
            {signedIn ? null : (
              <Link href="/help" prefetch={false} onClick={close}>
                Help
              </Link>
            )}
            <ThemeToggle />
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  )
}
