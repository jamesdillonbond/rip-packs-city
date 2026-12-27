import Link from "next/link"
import SignOutButton from "@/components/auth/SignOutButton"
import RpcLogo from "@/components/RpcLogo"
import TopNav from "@/components/TopNav"
import ThemeToggle from "@/components/ThemeToggle"
import GlobalSearch from "@/components/search/GlobalSearch"

// Site-wide sticky header (no collection dependency). Extracted from the
// (collections) group layout so top-level routes OUTSIDE that group — e.g.
// /pinnacle/moment/[id] — can render the same global nav instead of being
// orphaned with no way back into the site.
export default function GlobalSiteHeader() {
  return (
    <header style={{ background: "var(--rpc-header-bg)", borderBottom: "1px solid var(--rpc-border-subtle)", position: "sticky", top: 0, zIndex: 100 }}>
      <div className="rpc-gsh-row" style={{ maxWidth: 1440, margin: "0 auto", padding: "0 20px", height: 56, display: "flex", alignItems: "center", gap: 16, overflowX: "clip", overflowY: "visible" }}>
        {/* Not prefetched (2026-12-26): / checks for a session on every request, so its prefetch is a
            function call that returns 158 bytes and none of the page. */}
        <Link prefetch={false} href="/" className="rpc-tap44" style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0, textDecoration: "none" }}>
          <RpcLogo size={36} />
          <div className="rpc-gsh-label">
            <div style={{ fontSize: 9, fontFamily: "var(--font-mono)", letterSpacing: "0.2em", color: "var(--rpc-red-text)" }}>@RIPPACKSCITY</div>
          </div>
        </Link>
        <TopNav />
        <div style={{ flex: 1 }} />
        <GlobalSearch />
        {/* 2026-12-25: under 768 px the theme switch is in the menu sheet (and the footer), not in
            this row. The menu itself opens from the phone bar's first tab (components/MobileNav.tsx);
            it sat here as a button for three deploys that day, until Trevor's call moved it. */}
        <span className="rpc-gsh-theme" style={{ display: "inline-flex" }}><ThemeToggle /></span>
        <SignOutButton />
      </div>
      {/* 2026-11-09: the row was overflow:hidden (07-05), and the TopNav hover
          menus are absolutely positioned BELOW it (top:100%), so every menu
          was cut at the 56 px row edge on every page: only the first item or
          two showed and the rest could not be clicked (signup-wave nav clip).
          overflow-x:clip keeps the phone-width horizontal clip the 09-25 note
          below relies on; unlike hidden, clip does not force the other axis to
          auto, so overflow-y:visible lets the menus drop. Reproduced and fixed
          in a Chromium harness of this structure before shipping; pinned in
          __tests__/component-GlobalSiteHeader.test.tsx. */}
      {/* 2026-09-25: at a phone width the row (logo + handle + search ≥ 110 px +
          theme + SIGN IN, 16 px gaps, 20 px gutters) overflowed its
          overflow:hidden box, so the SIGN IN button was cut to "SIGN" at 390 px
          (true-mobile sweep screenshot). The handle is decorative beside the
          logo; drop it and tighten the gaps under 480 px so every control fits
          at 320 px (36 + 110 + 32 + ~70 + 3 × 8 + 24 ≈ 296). */}
      {/* 2026-10-03: the same squeeze one breakpoint up. Between 768 and
          1023 px the desktop nav is shown and its two-word labels wrapped
          inside their links; with the nav now unshrinkable (TopNav.tsx) the
          handle and the 16 px gaps are what give the search box its room —
          hide the one and tighten the other at md only. Simulated live before
          shipping: search ≥ 179 px and SIGN IN fully visible at 768 px. */}
      {/* 2026-12-20 (visitor check): from 481 to ~600 px the full row (handle + 16 px gaps + SIGN IN
          + CREATE FREE ACCOUNT) still ran past the clip, so a phone in landscape or a small tablet read
          "CREATE FREE ACC" on every page with this header (seen at 500 px in a real Chromium). The
          compact row now holds to 640 px: 12 px gutters + logo 36 + search ≥ 110 + theme 30 + both
          account controls (~194) + 4 × 8 ≈ 436, inside 481. AccountCta drops "Sign in" up to 480. */}
      <style>{`
        @media (max-width: 767.98px) {
          .rpc-gsh-theme { display: none !important; }
        }
        @media (max-width: 640px) {
          .rpc-gsh-row { gap: 8px !important; padding: 0 12px !important; }
          .rpc-gsh-label { display: none !important; }
        }
        @media (min-width: 768px) and (max-width: 1023.98px) {
          .rpc-gsh-row { gap: 8px !important; } /* 10 → 8 on 2026-10-03 PM: see TopNav.tsx */
          .rpc-gsh-label { display: none !important; }
        }
      `}</style>
    </header>
  )
}
