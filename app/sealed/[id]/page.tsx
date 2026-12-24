import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { cache } from "react"
import { OG_INHERITED, TWITTER_INHERITED } from "@/lib/seo"
import SealedPriceChart from "@/components/sealed/SealedPriceChart"
import { TCGPLAYER_CREDIT } from "@/lib/physical/price-credit"
import { PRODUCT_TYPE_LABEL, PUBLIC_PRODUCT_TYPES, SEALED_DISCLOSURE } from "@/lib/sealed/public-board-shape"
import { fetchSealedLaunchStatusCached, isSealedBoardPublic } from "@/lib/sealed/public-board"
import { fetchSealedProductPage, fetchSealedSetSiblings, isSealedProductId, largerImage, sealedBreadcrumbLd, type SealedProductPage } from "@/lib/sealed/product-history"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { SEALED_GAME_LABEL, type SealedGame } from "@/lib/sealed/release-alert"

// /sealed/<product id> — one sealed product: its TCGplayer market price history (our nightly reads), its launch
// price where a verified one is on file, and its moves (2026-12-21, Trevor: "Do it all"). Shown only for a game
// that is on /sealed (same switch and launch bar) and a product type the board shows; anything else is 404.
// A failed read says so (200 with the message) — never an empty chart.

export const dynamic = "force-dynamic"

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const read = cache(async (id: string): Promise<{ page: SealedProductPage; game: SealedGame } | null> => {
  if (!isSealedBoardPublic() || !isSealedProductId(id)) return null
  const [status, page] = await Promise.all([fetchSealedLaunchStatusCached(), fetchSealedProductPage(id)])
  if (!status.ok) return null
  if (!page.ok) {
    if (page.reason === "not_found") return null
    return { page, game: status.launched[0] ?? "pokemon" }
  }
  if (!(status.launched as string[]).includes(page.product.game)) return null
  if (!(PUBLIC_PRODUCT_TYPES as readonly string[]).includes(page.product.product_type)) return null
  return { page, game: page.product.game as SealedGame }
})

function usd(v: number | null | undefined): string {
  if (v == null) return "—"
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function pct(v: number | null): string {
  if (v == null) return "—"
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`
}

export async function generateMetadata(props: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await props.params
  const r = await read(id)
  if (!r || !r.page.ok) return { robots: { index: false, follow: false } }
  const { product } = r.page
  const title = `${product.name} price history vs MSRP`
  const description = `${SEALED_GAME_LABEL[r.game]} · ${product.set}: TCGplayer market price read nightly, against the launch price where one is sourced.`
  const url = `${SITE}/sealed/${product.id}`
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { ...OG_INHERITED, title, description, url, siteName: "Rip Packs City", type: "website", images: [{ url: `${SITE}/api/og/sealed?id=${product.id}`, width: 1200, height: 630, alt: `${product.name}: market price vs MSRP — Rip Packs City` }] },
    twitter: { ...TWITTER_INHERITED, title, description, images: [`${SITE}/api/og/sealed?id=${product.id}`] },
  }
}

const muted: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-muted)" }
const stat: React.CSSProperties = { background: "var(--rpc-surface)", border: "1px solid var(--rpc-border-subtle)", borderRadius: 8, padding: "10px 12px", minWidth: 0 }
const statLabel: React.CSSProperties = { ...muted, fontSize: 11, textTransform: "uppercase", letterSpacing: "0.08em" }
const statValue: React.CSSProperties = { fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 20, color: "var(--rpc-text-primary)", marginTop: 2 }

export default async function SealedProductRoute(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const r = await read(id)
  if (!r) notFound()
  const back = `/sealed?game=${r.game}`
  if (!r.page.ok) {
    return (
      <main style={{ maxWidth: 960, margin: "0 auto", padding: "32px 16px 80px" }}>
        <p data-testid="sealed-product-unavailable" style={muted}>Couldn&apos;t load this product&apos;s prices just now. That says nothing about its market — reload to try again.</p>
        <Link href="/sealed" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>← Sealed board</Link>
      </main>
    )
  }
  const { product, points, summary: s } = r.page
  const latest = s.latest
  const recent = points.slice(-10).reverse()
  const siblings = await fetchSealedSetSiblings(product.id)
  return (
    <main style={{ maxWidth: 960, margin: "0 auto", padding: "32px 16px 80px" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(sealedBreadcrumbLd(SITE, { id: product.set_id, name: product.set }, { id: product.id, name: product.name })) }} />
      <Link href={back} style={{ ...muted, color: "var(--rpc-text-secondary)", textDecoration: "none", display: "inline-flex", alignItems: "center", minHeight: 44 }}>← {SEALED_GAME_LABEL[r.game]} sealed</Link>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,120px) minmax(0,1fr)", gap: 16, alignItems: "center", margin: "14px 0 18px" }}>
        <div style={{ width: "100%", aspectRatio: "1", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--rpc-black)", borderRadius: 8, overflow: "hidden" }}>
          {product.image_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={largerImage(product.image_url) ?? undefined} alt="" style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
          ) : null}
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>
            {SEALED_GAME_LABEL[r.game].toUpperCase()} · {(PRODUCT_TYPE_LABEL[product.product_type] ?? product.product_type).toUpperCase()}
          </div>
          <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(22px, 4vw, 34px)", textTransform: "uppercase", margin: "4px 0 6px", lineHeight: 1.05 }}>{product.name}</h1>
          <div style={muted}>
            {product.set_id ? (
              <Link href={`/sealed/set/${product.set_id}`} prefetch={false} style={{ color: "var(--rpc-text-secondary)" }}>{product.set}</Link>
            ) : product.set}
            {product.released_on ? ` · ${s.preorder ? "releases" : "released"} ${product.released_on}` : ""}
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8, marginBottom: 14 }}>
        <div style={stat}>
          <div style={statLabel}>{s.preorder ? "Pre-order price" : latest && s.stale ? `Last read ${latest.d}` : "Market price"}</div>
          <div data-testid="sealed-product-market" style={statValue}>{usd(latest?.market)}</div>
        </div>
        <div style={stat}>
          <div style={statLabel}>MSRP</div>
          <div style={statValue}>{product.msrp_usd != null ? usd(product.msrp_usd) : "—"}</div>
          <div style={{ ...muted, fontSize: 11 }}>{product.msrp_usd == null ? "none on file" : product.msrp_standard ? `Pokémon Center standard price${s.vs_msrp_pct != null ? ` · ${pct(s.vs_msrp_pct)} vs MSRP` : ""}` : s.preorder ? "not out yet" : s.vs_msrp_pct != null ? `${pct(s.vs_msrp_pct)} vs MSRP` : "price too old to compare"}</div>
        </div>
        <div style={stat}>
          <div style={statLabel}>30 days</div>
          <div style={statValue}>{pct(s.change.d30)}</div>
          <div style={{ ...muted, fontSize: 11 }}>7d {pct(s.change.d7)} · 90d {pct(s.change.d90)}</div>
        </div>
        <div style={stat}>
          <div style={statLabel}>Range on record</div>
          <div style={{ ...statValue, fontSize: 16 }}>{usd(s.low?.market)} – {usd(s.high?.market)}</div>
          <div style={{ ...muted, fontSize: 11 }}>since {s.first ?? "—"}</div>
        </div>
      </div>

      {points.length >= 2 ? (
        <div style={{ ...stat, padding: 8, marginBottom: 10 }}>
          <SealedPriceChart
            points={points}
            msrp={s.preorder ? null : product.msrp_usd}
            label={`${product.name}: TCGplayer market price from ${points[0].d} to ${points[points.length - 1].d}, between ${usd(s.low?.market)} and ${usd(s.high?.market)}`}
          />
        </div>
      ) : (
        <p data-testid="sealed-product-short" style={muted}>{points.length === 1 ? "Only one price read so far — the chart starts with the next nightly read." : "No market price on record for this product yet."}</p>
      )}
      <p style={{ ...muted, fontSize: 11, marginBottom: 16 }}>
        {s.reads} price reads. The line joins our reads by date; a long straight stretch is a gap between reads (older history comes from an archive, newer from nightly reads), not a flat market.
      </p>

      {recent.length ? (
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12, marginBottom: 18 }}>
          <caption style={{ ...muted, textAlign: "left", marginBottom: 6 }}>Latest reads</caption>
          <thead>
            <tr style={{ color: "var(--rpc-text-muted)", textAlign: "left" }}>
              <th scope="col" style={{ padding: "4px 6px", fontWeight: 400 }}>Date</th>
              <th scope="col" style={{ padding: "4px 6px", fontWeight: 400, textAlign: "right" }}>Market</th>
              <th scope="col" style={{ padding: "4px 6px", fontWeight: 400, textAlign: "right" }}>Lowest listing</th>
            </tr>
          </thead>
          <tbody>
            {recent.map((p) => (
              <tr key={p.d} style={{ borderTop: "1px solid var(--rpc-border-subtle)", color: "var(--rpc-text-secondary)" }}>
                <td style={{ padding: "4px 6px" }}>{p.d}</td>
                <td style={{ padding: "4px 6px", textAlign: "right" }}>{usd(p.market)}</td>
                <td style={{ padding: "4px 6px", textAlign: "right" }}>{usd(p.low)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      {siblings.ok ? (
        siblings.rows.length ? (
          <section data-testid="sealed-set-siblings" aria-labelledby="sealed-set-siblings-h" style={{ marginBottom: 18 }}>
            <h2 id="sealed-set-siblings-h" style={{ fontFamily: "var(--font-display)", fontSize: 18, margin: "0 0 8px", color: "var(--rpc-text-primary)" }}>More from {product.set}</h2>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {siblings.rows.map((o) => (
                <li key={o.id} style={{ borderTop: "1px solid var(--rpc-border-subtle)" }}>
                  <Link href={`/sealed/${o.id}`} prefetch={false} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 2px", textDecoration: "none", color: "var(--rpc-text-secondary)", minHeight: 44 }}>
                    {o.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={o.image_url} alt="" width={36} height={36} loading="lazy" style={{ objectFit: "contain", flexShrink: 0 }} />
                    ) : null}
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: "block", color: "var(--rpc-text-primary)", fontSize: 13, lineHeight: 1.3 }}>{o.name}</span>
                      <span style={{ ...muted, fontSize: 11 }}>{PRODUCT_TYPE_LABEL[o.product_type] ?? "Sealed"}{o.msrp_usd != null ? ` · MSRP ${usd(o.msrp_usd)}` : ""}</span>
                    </span>
                    <span style={{ textAlign: "right", fontFamily: "var(--font-mono)", fontSize: 13, flexShrink: 0 }}>
                      <span style={{ display: "block", color: "var(--rpc-text-primary)" }}>{usd(o.market_usd)}</span>
                      {o.vs_msrp_pct != null ? <span style={{ ...muted, fontSize: 11 }}>{pct(o.vs_msrp_pct)} vs MSRP</span> : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {product.set_id ? (
              <Link href={`/sealed/set/${product.set_id}`} prefetch={false} style={{ ...muted, color: "var(--rpc-text-secondary)", display: "inline-flex", alignItems: "center", minHeight: 44 }}>Every sealed product in {product.set} →</Link>
            ) : null}
          </section>
        ) : null
      ) : (
        <p data-testid="sealed-set-siblings-unavailable" style={{ ...muted, marginBottom: 18 }}>The other products in {product.set} could not be loaded just now.</p>
      )}

      {product.tcgplayer_url ? (
        <a href={product.tcgplayer_url} target="_blank" rel="noopener noreferrer nofollow" style={{ display: "inline-flex", alignItems: "center", minHeight: 44, padding: "0 16px", borderRadius: 999, border: "1px solid var(--rpc-border)", color: "var(--rpc-text-primary)", fontFamily: "var(--font-mono)", fontSize: 13, textDecoration: "none" }}>
          See it on TCGplayer ↗
        </a>
      ) : null}
      <p style={{ ...muted, marginTop: 16, fontSize: 11 }}>
        Market price is TCGplayer&apos;s market price, via TCGCSV. MSRP is shown only where we hold a sourced launch price.
        {product.msrp_standard ? " This one is the $59.99 every Pokémon Center Elite Trainer Box we could read on the store carries; the store does not serve this product's own page to us, so it was not read for this product." : ""} Not advice to buy or sell. {SEALED_DISCLOSURE} {TCGPLAYER_CREDIT}
      </p>
    </main>
  )
}
