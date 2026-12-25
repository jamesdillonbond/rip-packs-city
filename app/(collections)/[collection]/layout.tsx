import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { getCollection } from "@/lib/collections"
import { collectionLayoutMetadata } from "@/lib/seo"
import ActiveCollectionSync from "./ActiveCollectionSync"
import WalletHydrator from "@/components/WalletHydrator"
import FunnelTracker from "@/components/FunnelTracker"
import WalletSearchBand from "@/components/WalletSearchBand"
import { PageContentAnchor } from "@/components/SkipToContent"
import { CollectionTicker, CollectionBanner } from "@/components/collection-chrome"
import SectionJumpNav from "@/components/ui/SectionJumpNav"
import { Suspense } from "react"
import MflNavBar, { MflNavRow } from "@/components/item-collection/MflNavBar"
import PaniniBrowse from "@/components/panini/PaniniBrowse"

export async function generateMetadata(
  props: { params: Promise<{ collection: string }> }
): Promise<Metadata> {
  const params = await props.params
  return collectionLayoutMetadata(params.collection)
}

// ── Layout — renders ticker, breadcrumb, collection header, tabs ──────────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default async function CollectionSegmentLayout(props: any) {
  const params = await props.params
  const collectionId: string = params?.collection ?? ""
  const collection = getCollection(collectionId)

  // ⛔ Unknown collection → 404. Until 2026-09-25 this FELL BACK to the first
  // published collection, so a signed-in reader at /settings/overview,
  // /watchlist/overview or /foo/overview got NBA Top Shot's overview under a
  // foreign URL with a 200 and a self-canonical — the SUBSTITUTION face of the
  // honesty rule (a fallback swapping the SUBJECT), and a soft 404 the crawler
  // cannot tell from a page. Anonymous readers never saw it (the proxy gate
  // bounced the unknown path to /login first). The registry decides what a
  // collection is; a slug it does not know is not one.
  if (!collection) notFound()

  // Unpublished collection → show "Coming Soon" in the layout shell
  if (!collection.published) {
    return (
      <div data-collection={collection.id}>
        <ActiveCollectionSync collectionId={collection.id} />
        <CollectionTicker collection={collection} />
        <CollectionBanner collection={collection} />
        <main className="rpc-main" style={{ maxWidth: 1440, margin: "0 auto", padding: "24px 24px 60px" }}>
          <PageContentAnchor />
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", padding: "80px 24px" }}>
            <div style={{ fontSize: 56, marginBottom: 20 }}>{collection.icon}</div>
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 28, letterSpacing: "0.06em", color: "var(--rpc-text-primary)", textTransform: "uppercase", marginBottom: 12 }}>
              {collection.label}
            </div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 14, color: "var(--rpc-text-secondary)", lineHeight: 1.7, maxWidth: 480, marginBottom: 32 }}>
              {"We\u2019re building something great for " + collection.label + " \u2014 check back soon."}
            </div>
            {/* brand-exception: white label on the red button \u2014 theme-independent */}
            <Link href="/nba-top-shot/overview" style={{ display: "inline-block", padding: "10px 24px", background: "var(--rpc-red-fill)", borderRadius: 6, color: "#fff", fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 13, letterSpacing: "0.06em", textTransform: "uppercase", textDecoration: "none" }}>
              Back to NBA Top Shot
            </Link>
          </div>
        </main>
      </div>
    )
  }

  // 2026-10-21: the collection CollectionPage + BreadcrumbList JSON-LD moved to
  // overview/layout.tsx. Emitted here it sat on EVERY page under /[collection]/*,
  // so an edition page carried two BreadcrumbLists (this 2-rung Home → collection
  // one beside its own 4-rung trail) and a CollectionPage whose @id was /overview.
  // Pinned: __tests__/collection-json-ld-is-overview-only.test.ts.

  return (
    <div data-collection={collection.id}>
      <ActiveCollectionSync collectionId={collection.id} />
      <WalletHydrator />
      {/* Funnel: one collection_view per tab. perPath re-fires on pathname
          change, so a visitor moving overview -> market -> sniper logs each
          leg; `surface` defaults to the pathname, which carries both the
          collection and the tab. Closes the landing -> collection -> Market/
          Sniper drop-off blind spot. */}
      <FunnelTracker eventType="collection_view" perPath />
      <CollectionTicker collection={collection} />
      <CollectionBanner collection={collection} />
      <main className="rpc-main" style={{ maxWidth: 1440, margin: "0 auto", padding: "24px 24px 60px" }}>
          <PageContentAnchor />
        {/* 2026-12-24: a collection with product pages (Panini: 78 products under 16 leagues and brands) gets one
            browse bar on every page — where you are, and the way to anywhere else. A registry switch, not a slug. */}
        {collection.productPages ? <PaniniBrowse collection={collection.id} /> : null}
        {/* Wallet-lookup wedge, mounted ONCE for every tab under
            /[collection]/*. Deliberately here rather than on /overview:
            /overview is only 8.8% of collection_view, while edition/* (51%),
            pack/* (16%) and /collection (14%) carry the rest — a page-level
            block would miss ~91% of the traffic. This is CONTENT (first block
            inside the existing <main>), not chrome: no logo/nav/ticker, so §3's
            "layout owns the header" rule is not violated. See
            components/WalletSearchBand.tsx for the full rationale. */}
        <WalletSearchBand scope="collection" collectionId={collection.id} placement="top" />
        {/* 2026-12-24: MFL is three collections (Players, Clubs, Packs); one row moves between them on every
            MFL page. The fallback is the same row with nothing lit, so a cached page never lacks it. */}
        {collection.id === "mfl" ? (
          <Suspense fallback={<MflNavRow active={null} accent={collection.accent} />}>
            <MflNavBar accent={collection.accent} />
          </Suspense>
        ) : null}
        {/* 2026-11-28/29 (Trevor, on a phone): sticky jump links to the page's
            sections — renders only when a page has 3+ tagged sections. */}
        <SectionJumpNav />
        {props.children}
        {/* 2026-12-25: on an entity page (edition, player, set, pack) the look-up follows the page's own
            content; the mount above answers for the tab pages. One of the two renders, never both. */}
        <WalletSearchBand scope="collection" collectionId={collection.id} placement="bottom" />
      </main>
    </div>
  )
}
