// components/collection-chrome.tsx
//
// Shared collection header chrome (ticker + breadcrumb/header/tabs banner) used by
// BOTH the generic /[collection]/layout.tsx and the bespoke Disney Pinnacle layout
// (which serves the Pinnacle collection + sniper tabs from their own page dirs).
// Extracted 2026-07-17 (H3) so the header/ticker is byte-identical across every
// tab — previously the Pinnacle layout hardcoded dark hex and omitted the
// CollectionSwitcher, so the header visibly re-skinned when switching tabs.

import Link from "next/link"
import { type Collection } from "@/lib/collections"
import { CollectionTabBar } from "@/components/collection-tab-bar"
import CollectionSwitcher from "@/components/CollectionSwitcher"
import CollectionHeading from "@/components/CollectionHeading"
import { tickerItems, tickerStatusLabel, TICKER_STATUS_LIVE } from "@/lib/collection/closed-market-chrome"
import { accentText } from "@/lib/accent-text"

// ── Ticker ────────────────────────────────────────────────────────────────────
//
// 2026-12-25 (Trevor: "Do it all", on "keep it on desktop or drop it everywhere"): the scrolling
// bar of feature blurbs is gone at every width. For a trading collection it repeated five lines
// about the site's own tools above every page; the tabs under it already name those tools. It was
// hidden at phone width earlier the same day. The per-collection blurb lists went with it.
//
// A CLOSED market's bar stays, because there it states a fact (the venue closed, on what date,
// and that every price below is a final one). Its copy comes from lib/collection/closed-market-chrome.ts.
export function CollectionTicker({ collection }: { collection: Collection }) {
  const statusLabel = tickerStatusLabel(collection.id)
  if (statusLabel === TICKER_STATUS_LIVE) return null
  const items = tickerItems(collection.id, [])
  const doubled = [...items, ...items]
  return (
    <div className="rpc-coll-ticker" data-ticker-status="notice" style={{ background: "var(--rpc-surface)", borderBottom: "1px solid rgba(224,58,47,0.2)", overflow: "hidden", height: 28, display: "flex", alignItems: "center" }}>
      {/* brand-exception: white pill text on the red pill — theme-independent.
          ⛔ The label is DERIVED, never the literal "LIVE": on a closed market
          this pill was asserting a trading venue in brand red at the top of
          every tab. */}
      <div style={{ background: "var(--rpc-red-fill)", padding: "0 12px", fontSize: 9, fontFamily: "var(--font-mono)", letterSpacing: "0.15em", color: "#fff", height: "100%", display: "flex", alignItems: "center", flexShrink: 0, fontWeight: 700 }}>{statusLabel}</div>
      {/* minWidth: 0 — a flex item never shrinks below its nowrap track's min-content width
          by default, so the whole ticker row widened a 320 px phone's layout viewport to
          335 px on /nba-top-shot/packs (measured 10-31). */}
      <div style={{ overflow: "hidden", flex: 1, minWidth: 0 }}>
        {/* 2026-10-24 (WCAG 2.2.2): pauses on hover / keyboard focus and stops
            under prefers-reduced-motion (.rpc-ticker-track in app/globals.css);
            the second copy exists only to make the loop seamless, so it is
            hidden from screen readers rather than read twice. */}
        <div className="rpc-ticker-track" style={{ display: "flex", gap: 64, animation: "ticker 38s linear infinite", whiteSpace: "nowrap", paddingLeft: 24 }}>
          {doubled.map((item, i) => (
            <span key={i} aria-hidden={i >= items.length ? true : undefined} style={{ fontSize: 10, fontFamily: "var(--font-mono)", color: "var(--rpc-text-muted)", letterSpacing: "0.07em" }}>{item}</span>
          ))}
        </div>
      </div>
    </div>
  )
}

// ── Collection banner (breadcrumb + header + tabs) ────────────────────────────
export function CollectionBanner({ collection }: { collection: Collection }) {
  // Keyed on the ROADMAP tag (`chain`) with `dbChain` winning when it names a
  // real network: "candy" once mapped to "Root Network", which the registry
  // records as dead — Candy is Solana (2026-09-06 go-live).
  const chainLabel: Record<string, string> = {
    flow: "Flow", evm: "EVM", panini: "Panini Chain",
    candy: "Solana", rwa: "Multi-Chain",
    solana: "Solana", ethereum: "Ethereum", polygon: "Polygon", flow_evm: "Flow EVM",
  }

  return (
    <div style={{ background: "var(--rpc-header-bg)", borderBottom: `1px solid ${collection.accent}33` }}>
      <div style={{ maxWidth: 1440, margin: "0 auto", padding: "0 24px" }}>
        {/* 2026-12-25: the breadcrumb and the title row repeat what the lit switcher pill below already
            says. At phone width the breadcrumb is not drawn and the title row is kept for screen readers
            and crawlers only (it carries the tab pages' <h1>), so the page's own content starts ~110 px
            higher. Rules: app/(collections)/layout.tsx. */}
        <div className="rpc-coll-crumb" style={{ padding: "10px 0 0", display: "flex", alignItems: "center", gap: 6 }}>
          <Link prefetch={false} href="/" className="rpc-tap44" style={{ fontSize: 10, fontFamily: "var(--font-mono)", color: "var(--rpc-text-muted)", letterSpacing: "0.1em", textDecoration: "none" }}>RPC</Link>
          <span style={{ color: "var(--rpc-text-muted)", fontSize: 10 }}>›</span>
          <span style={{ fontSize: 10, fontFamily: "var(--font-mono)", color: "var(--rpc-text-secondary)", letterSpacing: "0.1em" }}>{collection.label}</span>
        </div>

        <div className="rpc-coll-titlerow" style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0 0" }}>
          <span style={{ fontSize: 22 }}>{collection.icon}</span>
          {collection.badge && (
            <span
              style={{
                background: `${collection.badge === "ALPHA" ? "var(--rpc-red)" : collection.accent}33`,
                color: "var(--rpc-text-primary)",
                border: `1px solid ${collection.badge === "ALPHA" ? "var(--rpc-red)" : collection.accent}66`,
                borderRadius: 4,
                padding: "2px 6px",
                fontFamily: "var(--font-mono)",
                fontSize: 9,
                letterSpacing: "0.15em",
                textTransform: "uppercase",
              }}
            >
              {collection.badge}
            </span>
          )}
          <div>
            {/* Renders an <h1> on the tab routes (which shipped zero headings of any
                level) and a plain styled <div> on the entity routes beneath them, which
                already own a specific h1. Visible output is identical either way — see
                components/CollectionHeading.tsx for the full rationale. */}
            <CollectionHeading collection={collection} />
            <div style={{ fontSize: 9, fontFamily: "var(--font-mono)", color: "var(--rpc-text-muted)", letterSpacing: "0.15em", marginTop: 2 }}>
              {collection.partner} · {collection.sport}
            </div>
          </div>
          {/* The anon "Sign in" pill that sat here (07-17 un-gate) duplicated the
              global header's SIGN IN one row above it on every collection page;
              that button now carries the ?next= return path the pill existed for
              (components/auth/SignOutButton.tsx, 2026-11-06). */}
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
            <div style={{ background: `${collection.accent}18`, border: `1px solid ${collection.accent}44`, borderRadius: 4, padding: "2px 8px", fontSize: 9, fontFamily: "var(--font-mono)", color: accentText(collection.accent), letterSpacing: "0.12em", textTransform: "uppercase" }}>
              {collection.chainDisplay ?? (collection.dbChain && chainLabel[collection.dbChain]) ?? chainLabel[collection.chain] ?? collection.chain}
            </div>
          </div>
        </div>

        <CollectionSwitcher activeCollectionId={collection.id} />

        <CollectionTabBar collection={collection} />
      </div>
    </div>
  )
}
