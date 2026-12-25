import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { cache } from "react"
import { OG_INHERITED, TWITTER_INHERITED } from "@/lib/seo"
import { TCGPLAYER_CREDIT } from "@/lib/physical/price-credit"
import { PRODUCT_TYPE_LABEL, SEALED_DISCLOSURE } from "@/lib/sealed/public-board-shape"
import { fetchSealedLaunchStatusCached, isSealedBoardPublic } from "@/lib/sealed/public-board"
import { fetchSealedSetPageCached, isSealedSetId, type SealedSetPage } from "@/lib/sealed/set-page"
import { sealedBreadcrumbLd } from "@/lib/sealed/product-history"
import { fetchSetSinglesCached } from "@/lib/sealed/set-singles"
import SetSinglesPanel from "@/components/sealed/SetSinglesPanel"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { SEALED_GAME_LABEL, type SealedGame } from "@/lib/sealed/release-alert"

// /sealed/set/<TCGCSV group id> (2026-12-21, Trevor: "Keep going"): one set's sealed products — market price, MSRP where
// verified, % vs MSRP and moves — read through the board's own function (p_group_id), so it never disagrees with the
// board. Shown only when the board is on and the set's game is launched; a set with no priced products is 404. A failed
// read says so (200 with the message), never an empty list. People search by set name; this is the page that answers.

export const dynamic = "force-dynamic"

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const read = cache(async (id: string): Promise<{ page: SealedSetPage; game: SealedGame } | null> => {
  if (!isSealedBoardPublic() || !isSealedSetId(id)) return null
  const [status, page] = await Promise.all([fetchSealedLaunchStatusCached(), fetchSealedSetPageCached(id)])
  if (!status.ok) return null
  if (!page.ok) {
    if (page.reason === "not_found") return null
    return { page, game: status.launched[0] ?? "pokemon" }
  }
  if (!(status.launched as string[]).includes(page.game)) return null
  if (page.board.rows.length === 0) return null
  return { page, game: page.game }
})

function usd(v: number | null | undefined): string {
  if (v == null) return "—"
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function pct(v: number | null | undefined): string {
  if (v == null) return "—"
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`
}

export async function generateMetadata(props: { params: Promise<{ groupId: string }> }): Promise<Metadata> {
  const { groupId } = await props.params
  const r = await read(groupId)
  if (!r || !r.page.ok) return { robots: { index: false, follow: false } }
  const { set, board } = r.page
  const title = `${set} sealed prices vs MSRP`
  // A set with ONE priced product names it (2026-12-25): about a quarter of the set pages hold one product, and
  // their search description read "1 sealed products — booster boxes, Elite Trainer Boxes, bundles".
  const what = board.rows.length === 1 ? board.rows[0].name : `${board.rows.length} sealed products — booster boxes, Elite Trainer Boxes, bundles —`
  const description = `${SEALED_GAME_LABEL[r.game]} · ${set}: ${what} at TCGplayer market price, read nightly, against the launch price where one is sourced.`
  const url = `${SITE}/sealed/set/${r.page.groupId}`
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { ...OG_INHERITED, title, description, url, siteName: "Rip Packs City", type: "website", images: [{ url: `${SITE}/api/og/sealed`, width: 1200, height: 630, alt: "Sealed: market vs MSRP — Rip Packs City" }] },
    twitter: { ...TWITTER_INHERITED, title, description, images: [`${SITE}/api/og/sealed`] },
  }
}

const muted: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-muted)" }
const stat: React.CSSProperties = { background: "var(--rpc-surface)", border: "1px solid var(--rpc-border-subtle)", borderRadius: 8, padding: "10px 12px", minWidth: 0 }
const statLabel: React.CSSProperties = { ...muted, fontSize: 11, textTransform: "uppercase", letterSpacing: "0.08em" }
const statValue: React.CSSProperties = { fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 20, color: "var(--rpc-text-primary)", marginTop: 2 }

export default async function SealedSetRoute(props: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await props.params
  const r = await read(groupId)
  if (!r) notFound()
  const back = `/sealed?game=${r.game}`
  if (!r.page.ok) {
    return (
      <main style={{ maxWidth: 960, margin: "0 auto", padding: "32px 16px 80px" }}>
        <p data-testid="sealed-set-unavailable" style={muted}>Couldn&apos;t load this set&apos;s prices just now. That says nothing about its market — reload to try again.</p>
        <Link href="/sealed" style={{ ...muted, color: "var(--rpc-text-secondary)", display: "inline-flex", alignItems: "center", minHeight: 44 }}>← Sealed board</Link>
      </main>
    )
  }
  const { set, released_on, board } = r.page
  // Its own read with its own failure state: the sealed prices never fail with the singles.
  const singles = await fetchSetSinglesCached(r.page.groupId)
  const rows = board.rows
  const withMsrp = rows.filter((x) => x.spread_pct != null)
  const above = withMsrp.filter((x) => (x.spread_pct as number) > 0).length
  const preorder = rows.some((x) => x.preorder)
  return (
    <main style={{ maxWidth: 960, margin: "0 auto", padding: "32px 16px 80px" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(sealedBreadcrumbLd(SITE, { id: r.page.groupId, name: set })) }} />
      <Link href={back} style={{ ...muted, color: "var(--rpc-text-secondary)", textDecoration: "none", display: "inline-flex", alignItems: "center", minHeight: 44 }}>← {SEALED_GAME_LABEL[r.game]} sealed</Link>
      <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11, marginTop: 10 }}>{SEALED_GAME_LABEL[r.game].toUpperCase()} · SET</div>
      <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(24px, 4.5vw, 38px)", textTransform: "uppercase", margin: "4px 0 6px", lineHeight: 1.05 }}>{set} sealed prices</h1>
      <p style={{ ...muted, margin: "0 0 16px" }}>{released_on ? `${preorder ? "Releases" : "Released"} ${released_on} · ` : ""}TCGplayer market price, read nightly{board.pricedOn ? ` · latest ${board.pricedOn}` : ""}</p>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8, marginBottom: 18 }}>
        <div style={stat}>
          <div style={statLabel}>Sealed products</div>
          <div style={statValue}>{rows.length}</div>
          <div style={{ ...muted, fontSize: 11 }}>priced $5 or more</div>
        </div>
        <div style={stat}>
          <div style={statLabel}>With an MSRP</div>
          <div style={statValue}>{withMsrp.length}</div>
          <div style={{ ...muted, fontSize: 11 }}>{withMsrp.length ? `${above} above, ${withMsrp.length - above} at or below` : "none on file"}</div>
        </div>
        <div style={stat}>
          <div style={statLabel}>Most valuable</div>
          <div style={statValue}>{usd(rows[0]?.market_usd)}</div>
          <div style={{ ...muted, fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{rows[0]?.name ?? "—"}</div>
        </div>
      </div>

      <ul data-testid="sealed-set-rows" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {rows.map((o) => (
          <li key={o.product_id} style={{ borderTop: "1px solid var(--rpc-border-subtle)" }}>
            <Link href={`/sealed/${o.product_id}`} prefetch={false} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 2px", textDecoration: "none", color: "var(--rpc-text-secondary)", minHeight: 44 }}>
              <span style={{ width: 44, height: 44, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--rpc-black)", borderRadius: 6, overflow: "hidden" }}>
                {o.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={o.image_url} alt="" width={44} height={44} loading="lazy" style={{ objectFit: "contain" }} />
                ) : null}
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", color: "var(--rpc-text-primary)", fontSize: 13, lineHeight: 1.3 }}>{o.name}</span>
                <span style={{ ...muted, fontSize: 11 }}>{PRODUCT_TYPE_LABEL[o.product_type] ?? "Sealed"}{o.msrp_usd != null ? ` · MSRP ${usd(o.msrp_usd)}${o.msrp_standard ? " (store standard)" : ""}` : ""} · 7d {pct(o.change_7d_pct)} · 30d {pct(o.change_30d_pct)}</span>
              </span>
              <span style={{ textAlign: "right", fontFamily: "var(--font-mono)", fontSize: 13, flexShrink: 0 }}>
                <span style={{ display: "block", color: "var(--rpc-text-primary)" }}>{usd(o.market_usd)}</span>
                <span style={{ ...muted, fontSize: 11 }}>{o.preorder ? "pre-order" : o.spread_pct != null ? `${pct(o.spread_pct)} vs MSRP` : "no MSRP on file"}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <SetSinglesPanel read={singles} set={set} />
      <p style={{ ...muted, marginTop: 16, fontSize: 11 }}>
        Market price is TCGplayer&apos;s market price, via TCGCSV. MSRP is shown only where we hold a sourced launch price; a pre-order gets no % vs MSRP. Moves compare with our own read 7–10 and 30–37 days earlier. Not advice to buy or sell. {SEALED_DISCLOSURE} {TCGPLAYER_CREDIT}
      </p>
    </main>
  )
}
