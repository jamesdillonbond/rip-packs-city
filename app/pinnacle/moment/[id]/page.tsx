// app/pinnacle/moment/[id]/page.tsx
//
// Public per-PIN Pinnacle detail page. Server-rendered. Sister surface to
// /moment/[id] but scoped to Pinnacle (its own pinnacle_catalog, separate from
// the shared editions table the Top Shot / AllDay / Golazos / UFC route uses).
//
// Wave 1b (PIN-FMV-REKEY) re-keyed this onto the render spine:
//   [id] = render_id (e.g. OEV1-SWHM-KYLO-S5)  → the per-pin detail page,
//      reading pinnacle_catalog (identity + per-render fmv_* + floor_ask + art)
//      + pinnacle_sales (history, by render_id) + wmc (tracked holders).
//   [id] = legacy edition_key (e.g. STAR-OEV1-SWHM:Digital Display:1, contains
//      ':') → a DISAMBIGUATION page listing every render that shared that
//      set-level key (old links + any stray references stay honest instead of
//      silently showing one arbitrary character's price).
//
// Reached from /insights/pinnacle-scarcity row links (now render-keyed) and the
// sitemap. 404s gracefully when neither a render nor a legacy key matches.

import type { Metadata } from "next"
import { Fragment, Suspense } from "react"
import type { ReactNode } from "react"
import Link from "next/link"
import { notFound } from "next/navigation"
import { dedupeLabelParts, joinMetaParts, metaField } from "@/lib/format"
import { fmtList, scarcityVsVariant } from "@/lib/pinnacle/catalog-format"
import { WalletLink } from "@/components/entity/_shared"
import PinnacleFmvChart from "@/components/pinnacle/PinnacleFmvChart"
import MarketCapTile from "@/components/entity/MarketCapTile"
import GlobalSiteHeader from "@/components/GlobalSiteHeader"
import { PageContentAnchor } from "@/components/SkipToContent"
import SiteFooter from "@/components/SiteFooter"
import { CollectionTicker, CollectionBanner } from "@/components/collection-chrome"
import { getCollection, marketplaceMomentUrl } from "@/lib/collections"
import TrackedOutboundLink from "@/components/TrackedOutboundLink"
import WatchEditionButton from "@/components/alerts/WatchEditionButton"
import { pinPriceDrop } from "@/lib/pinnacle/price-drop"
import SupportChatConnected from "@/components/SupportChatConnected"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

import { load, decodeId, PIN_PAGE_SALES_LIMIT, PINNACLE_COLLECTION_ID, topOwnersState, topOwnersThinNote, type LegacyData, type TopOwnersData } from "@/lib/pinnacle/moment-detail"
import { OG_INHERITED, TWITTER_INHERITED, breadcrumbJsonLd, pinCardImage } from "@/lib/seo"
import { productOrCreativeWork } from "@/lib/jsonld-product"
import { usdSignFirst } from "@/lib/usd-format"
import { setEntityHref, pinnacleCharacterHref, pinnacleFranchiseHref, pinnacleSeriesHref } from "@/lib/entity-href"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { pinInsightChips } from "@/lib/pinnacle/pin-insight-chips"
import { pinnacleBadgesFor, PINNACLE_BADGE_LABELS } from "@/lib/pinnacle/pin-badges"
import InteractiveSlab from "@/components/InteractiveSlab"
import { tierColorVar } from "@/lib/moment-detail-format"
import PinnacleBadges from "@/components/pinnacle/PinnacleBadges"
import { readPinChipFacts } from "@/lib/pinnacle/pin-insight-reads"
import { fetchPinnacleCapsuleEv, oneIn, type PinnacleCapsuleRelease } from "@/lib/pinnacle/capsule-ev"
import { capsuleSaleLine } from "@/components/pinnacle/PinnacleCapsulePanel"
import { fmtUsdWhole1000 } from "@/lib/usd-format"

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  const { data, ok } = await load(id)
  // ⚠ A failed read must not let a transient blip de-index a real pin.
  if (!ok) {
    return {
      title: "Pinnacle edition",
      robots: { index: false, follow: true },
    }
  }
  if (!data) return { title: "Pinnacle edition" }

  if (data.kind === "legacy") {
    const title = `${data.renders.length} editions on ${data.key}`
    const canonical = `${SITE_URL}/pinnacle/moment/${encodeURIComponent(id)}`
    return {
      title,
      description: `${data.renders.length} distinct Disney Pinnacle renders share the legacy key ${data.key}. Pick the exact character.`,
      alternates: { canonical },
      robots: { index: false, follow: true },
    }
  }

  const { ed } = data
  // 2026-12-11: the drawn 1200×630 card, not the raw 2880×2880 art (which wide
  // cards crop top and bottom) — see pinCardImage in lib/seo.ts. The JSON-LD
  // `image` below keeps the raw art: that field describes the pin, not a card.
  const ogImage = pinCardImage(ed.render_id)
  // Read every catalog field through metaField (2026-07-25): pinnacle_catalog
  // carries stray trailing whitespace (`set_name` = "Walt Disney Animation
  // Studios • Disney Genesis "), which used to render as "…Disney Genesis ,
  // Genesis variant" in all three description tags. The hero row was trimmed via
  // dedupeLabelParts the same day; this template was missed.
  const charName = metaField(ed.character_name)
  const setName = metaField(ed.set_name)
  const variant = metaField(ed.variant)
  // joinMetaParts drops absent segments, so a null `variant` can't leave a
  // dangling " · " on the title.
  // 2026-10-14 (live SEO audit): the title named no collection — "Remember Me ·
  // Golden | Rip Packs City" — on 2,812 sitemap pin pages. Every other entity
  // title carries its collection; "Disney Pinnacle Pin" is also the query.
  const title = `${joinMetaParts([charName ?? "Pinnacle edition", variant], " · ")} — Disney Pinnacle Pin`
  // Absent facts are omitted rather than rendered as em-dashes: "— from —, —
  // variant" is noise in a search snippet. The subject keeps a real fallback so
  // the sentence always reads.
  const facts = joinMetaParts(
    [
      setName ? `from ${setName}` : null,
      variant ? `${variant} variant` : null,
      ed.total_minted != null ? `mint ${ed.total_minted}` : null,
    ],
    ", ",
  )
  const description = joinMetaParts(
    [joinMetaParts([charName ?? "Disney Pinnacle pin", facts], " "), "Disney Pinnacle scarcity, per-pin FMV + live floor."],
    ". ",
  )
  const canonical = `${SITE_URL}/pinnacle/moment/${encodeURIComponent(ed.render_id)}`
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      ...OG_INHERITED,
      title,
      description,
      url: canonical,
      siteName: "Rip Packs City",
      type: "website",
      images: [{ url: ogImage, width: 1200, height: 630, alt: charName ?? "Pinnacle pin" }],
    },
    twitter: {
    ...TWITTER_INHERITED, card: "summary_large_image", title, description, images: [ogImage] },
  }
}

function fmtUsd(n: number | null | undefined): string {
  const neg = usdSignFirst(n, fmtUsd); if (neg !== null) return neg
  if (n == null) return "—"
  const v = Number(n)
  if (v >= 1000) return `$${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k`
  if (v >= 100) return `$${v.toFixed(0)}`
  return `$${v.toFixed(2)}`
}

function fmtInt(n: number | null | undefined): string {
  if (n == null) return "—"
  return Number(n).toLocaleString("en-US")
}


function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—"
  try {
    // PT, the site's display zone. This renders on the SERVER (UTC), so a sale at
    // 6 PM PT printed as the next day (live sweep 2026-09-27: "Sep 28" on Sep 27).
    return new Date(iso).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "America/Los_Angeles" })
  } catch {
    return "—"
  }
}

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—"
  try {
    // PT, the site's display zone (server renders in UTC). A sweep runs ~5×/day, so the hour matters.
    return new Date(iso).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: "America/Los_Angeles",
      timeZoneName: "short",
    })
  } catch {
    return "—"
  }
}

export default async function PinnacleMomentPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const { data, ok } = await load(id)
  // ⚠ A FAILED read must never become a 404. This is the shareable Pinnacle pin
  // URL — the same surface class as /moment/[id], which got this fix while the
  // Pinnacle sibling did not. `ok && !data` is a real "no such pin" and still
  // 404s. See the PinLoad doc comment.
  if (!ok) return <PinnacleShell><PinUnavailableCard id={decodeId(id)} /></PinnacleShell>
  if (!data) notFound()

  if (data.kind === "legacy") return <PinnacleShell><LegacyDisambiguation data={data} /></PinnacleShell>

  const { ed, sales, holders, copies, variant_avg_mint, scarcity_pct, burned_count, copies_left, siblings, fmvHistory, askHistory, nameByAddr, serialLadder, listings, packPulls, topOwners } = data
  // The cheapest listing in the latest sweep, linked to Disney Pinnacle's own page for that pin.
  const cheapest = listings && listings.rows.length > 0 ? listings.rows[0] : null
  const pinBadges = pinnacleBadgesFor({
    edition_type: ed.edition_type ?? null,
    printing: ed.printing != null ? Number(ed.printing) : null,
    is_chaser: ed.is_chaser ?? null,
  })
  const cheapestUrl = cheapest ? marketplaceMomentUrl("disney-pinnacle", cheapest.nft_id) : null
  const pctListed =
    listings && ed.total_minted != null && ed.total_minted > 0 ? (100 * listings.total) / ed.total_minted : null
  const franchise = ed.franchises && ed.franchises.length > 0 ? ed.franchises[0] : null
  // set_name often already embeds the studio/franchise (e.g. "Walt Disney
  // Animation Studios • Disney Genesis"), so joining set · franchise · series
  // printed the studio twice. Dedupe the parts before rendering.
  const metaParts = dedupeLabelParts([ed.set_name, franchise, ed.series_name])
  // Each part links to its entity page, as every other collection's detail page
  // does (2026-09-27 live sweep: this line was plain text, and the pin page had
  // no link to its character, franchise, set or series at all).
  const metaHref = new Map<string, string | null>()
  if (ed.set_name) metaHref.set(ed.set_name.trim(), setEntityHref("disney-pinnacle", ed.set_name))
  if (franchise) metaHref.set(franchise.trim(), pinnacleFranchiseHref(franchise))
  if (ed.series_name) metaHref.set(ed.series_name.trim(), pinnacleSeriesHref(ed.series_name))
  const characterLinks = (ed.characters ?? []).map((c) => c.trim()).filter(Boolean)
  // Parallel ladder: every printing of THIS pin (same shape_render_id). Only
  // shown when there's more than one (the pin actually has parallels).
  const ladder = siblings.length >= 2 ? siblings : []
  // The Serial column only when some sale carries one: the forward on-chain
  // indexer records none (every Pinnacle sale since July 2026), so the column was
  // a wall of dashes on every recently traded pin (known-issues #156).
  const salesHaveSerials = sales.some((s) => s.serial_number != null && s.serial_number > 0)

  // FMV-vs-floor signal: when FMV runs well above the live floor (>1.3x) on a
  // thin pin, the floor is often the better "what it's worth right now" number.
  const fmv = ed.fmv_usd != null ? Number(ed.fmv_usd) : null
  const floor = ed.floor_ask != null ? Number(ed.floor_ask) : null
  // 2026-12-06: the Sniper's price-drop rule for this one pin (lib/pinnacle/price-drop.ts). Null = no claim.
  const priceDrop = pinPriceDrop({ sales, salesLimit: PIN_PAGE_SALES_LIMIT, floorAskUsd: floor, confidence: ed.fmv_confidence, nowMs: new Date().getTime() })
  const fmvOverFloor = fmv != null && floor != null && floor > 0 && fmv > 1.3 * floor

  // 2026-10-14 (live SEO audit): the only entity page with no BreadcrumbList and
  // no Product url. Now a @graph like editionJsonLd: Product + Home → Disney
  // Pinnacle → set → pin.
  const pinUrl = `${SITE_URL}/pinnacle/moment/${encodeURIComponent(ed.render_id)}`
  const pinName = joinMetaParts([metaField(ed.character_name) ?? "Pinnacle pin", metaField(ed.variant)], " · ")
  const setHref = setEntityHref("disney-pinnacle", ed.set_name)
  const crumbs = breadcrumbJsonLd([
    { name: "Home", url: SITE_URL },
    { name: "Disney Pinnacle", url: `${SITE_URL}/disney-pinnacle/overview` },
    ...(setHref && metaField(ed.set_name) ? [{ name: metaField(ed.set_name) as string, url: `${SITE_URL}${setHref}` }] : []),
    { name: pinName, url: pinUrl },
  ])
  const product = {
    "@type": "Product",
    "@id": pinUrl,
    url: pinUrl,
    // Same trim rule as generateMetadata — JSON-LD is a machine-read surface, so
    // a trailing space here ends up in rich-result output too.
    name: joinMetaParts([metaField(ed.character_name) ?? "Pinnacle pin", metaField(ed.set_name)], " — "),
    image: `${SITE_URL}/api/public/pinnacle-image/${ed.render_id}`,
    brand: { "@type": "Brand", name: "Disney Pinnacle" },
    ...(fmv != null
      ? {
          offers: {
            "@type": "Offer",
            price: (floor ?? fmv).toFixed(2),
            priceCurrency: "USD",
            availability: floor != null ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
          },
        }
      : {}),
  }
  const jsonLd = { "@context": "https://schema.org", "@graph": [productOrCreativeWork(product), crumbs] }

  return (
    <PinnacleShell>
    <main style={pageStyle}>
      <style>{CSS}</style>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />

      <section className="rpc-pm-hero rpc-pm-hero-flex">
        {/* 2026-11-26 (Trevor: "enable this for all collections"): the pin is an InteractiveSlab,
            the same one Moments and edition pages use — drag / flip / tilt, ?slab=0 opts out,
            NEXT_PUBLIC_MOMENT_SLAB_3D=0 is the kill switch. A pin has no stat line, so its back
            is the pin's label: set, franchise, variant, edition, mint, FMV. */}
        <div className="rpc-pm-art-slab">
          <InteractiveSlab
            frameColor={ed.is_chaser ? "var(--rpc-legendary, var(--rpc-red))" : tierColorVar(null)}
            title={ed.character_name ?? "Pinnacle pin"}
            eyebrow="Disney Pinnacle"
            subtitle={metaField(ed.series_name) ?? null}
            serialLine={null}
            finish={null}
            badges={pinBadges.map((b) => PINNACLE_BADGE_LABELS[b])}
            rows={[
              metaField(ed.set_name) ? { label: "Set", value: metaField(ed.set_name) as string } : null,
              franchise ? { label: "Franchise", value: franchise } : null,
              metaField(ed.variant) ? { label: "Variant", value: metaField(ed.variant) as string } : null,
              metaField(ed.edition_type) ? { label: "Edition", value: metaField(ed.edition_type) as string } : null,
              ed.total_minted != null ? { label: "Minted", value: fmtInt(ed.total_minted) } : null,
              fmv != null ? { label: "FMV", value: fmtUsd(fmv) } : null,
              // the live market, as the page's own cards read it (no row on a failed listings read)
              floor != null ? { label: "Floor ask", value: fmtUsd(floor) } : null,
              // none listed is "0%", never "<0.1%" (the page's own line only renders when some are)
              pctListed != null ? { label: "Listed", value: `${pctListed === 0 ? "0" : pctListed < 0.1 ? "<0.1" : pctListed.toFixed(pctListed < 10 ? 1 : 0)}%` } : null,
            ].filter((x): x is { label: string; value: string } => x != null && x.value !== "")}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="rpc-pm-art-face"
              src={`/api/public/pinnacle-image/${encodeURIComponent(ed.render_id)}`}
              alt={ed.character_name ?? "Pinnacle pin"}
              width={260}
              height={260}
              draggable={false}
            />
          </InteractiveSlab>
        </div>
        <div className="rpc-pm-hero-body">
          <div className="rpc-pm-eyebrow">DISNEY PINNACLE</div>
          <h1 className="rpc-pm-h1">{ed.character_name ?? "—"}</h1>
          <div className="rpc-pm-meta-row">
            {metaParts.length === 0 ? <span className="rpc-pm-meta">—</span> : null}
            {metaParts.map((part, i) => {
              const href = metaHref.get(part) ?? null
              return (
                <Fragment key={part}>
                  {i > 0 ? <span className="rpc-pm-meta-sep">·</span> : null}
                  {href ? (
                    <Link href={href} prefetch={false} className="rpc-pm-meta rpc-pm-meta-link">{part}</Link>
                  ) : (
                    <span className="rpc-pm-meta">{part}</span>
                  )}
                </Fragment>
              )
            })}
            {ed.is_chaser ? <span className="rpc-pm-chaser">CHASER</span> : null}
          </div>
          {/* Disney Pinnacle's own badges, with its own art (2026-11-23; lib/pinnacle/pin-badges.ts). */}
          {pinBadges.length > 0 ? (
            <div className="rpc-pm-meta-row" style={{ marginTop: 8 }}>
              <PinnacleBadges badges={pinBadges} size={26} showLabels />
            </div>
          ) : null}
          {characterLinks.length > 0 ? (
            <div className="rpc-pm-meta-row">
              <span className="rpc-pm-meta">{characterLinks.length > 1 ? "Characters:" : "Character:"}</span>
              {characterLinks.map((c, i) => (
                <Fragment key={c}>
                  {i > 0 ? <span className="rpc-pm-meta-sep">·</span> : null}
                  <Link href={pinnacleCharacterHref(c)} prefetch={false} className="rpc-pm-meta rpc-pm-meta-link">{c}</Link>
                </Fragment>
              ))}
            </div>
          ) : null}
        </div>
      </section>

      {fmvOverFloor ? (
        <section className="rpc-pm-callout">
          FMV ({fmtUsd(fmv)}) runs above the live floor ({fmtUsd(floor)}) on this thin pin —
          the floor is likely the better &ldquo;what it&rsquo;s worth right now&rdquo; signal.
        </section>
      ) : null}

      <section className="rpc-pm-grid">
        <div className="rpc-pm-card">
          <div className="rpc-pm-card-label">Variant</div>
          <div className="rpc-pm-card-val">{ed.variant ?? "—"}</div>
          {ed.edition_type ? <div className="rpc-pm-card-sub">{ed.edition_type}</div> : null}
        </div>
        <div className="rpc-pm-card">
          <div className="rpc-pm-card-label">Mint count</div>
          <div className="rpc-pm-card-val">{fmtInt(ed.total_minted)}</div>
          {burned_count != null && burned_count > 0 && copies_left != null ? (
            <div className="rpc-pm-card-sub" data-testid="pin-copies-left">
              <Link href="/insights/pinnacle-scarcity" prefetch={false} style={{ color: "inherit" }}>{fmtInt(copies_left)} left · {fmtInt(burned_count)} burned</Link>
            </div>
          ) : null}
          {variant_avg_mint != null ? (
            <div className="rpc-pm-card-sub">variant avg {fmtInt(Math.round(variant_avg_mint))}</div>
          ) : null}
        </div>
        <div className="rpc-pm-card">
          <div className="rpc-pm-card-label">Scarcity vs variant</div>
          {(() => {
            // 2026-12-20: the label rules live in scarcityVsVariant (tested); "0% rarer" now reads "Even".
            const sv = scarcityVsVariant(scarcity_pct, ed.total_minted, variant_avg_mint)
            return (
              <>
                <div className="rpc-pm-card-val">{sv.value}</div>
                {sv.sub ? <div className="rpc-pm-card-sub">{sv.sub}</div> : null}
              </>
            )
          })()}
        </div>
        <div className="rpc-pm-card">
          <div className="rpc-pm-card-label">Latest FMV</div>
          <div className="rpc-pm-card-val">{fmtUsd(fmv)}</div>
          {/* Confidence tier removed 2026-07-11 — keep the factual sales count. */}
          {ed.fmv_sales_count_30d != null ? (
            <div className="rpc-pm-card-sub">{ed.fmv_sales_count_30d} sales/30d</div>
          ) : null}
        </div>
        <div className="rpc-pm-card">
          <div className="rpc-pm-card-label">Floor ask</div>
          <div className="rpc-pm-card-val">{fmtUsd(floor)}</div>
          <div className="rpc-pm-card-sub">live lowest listing</div>
          {priceDrop ? (
            <div className="rpc-pm-card-sub" data-testid="pin-price-drop" style={{ color: "var(--rpc-success-text)" }}>
              {priceDrop.drop_pct.toFixed(0)}% below its recent sales (median {fmtUsd(priceDrop.median_usd)} over {priceDrop.sales_30d} sales in 30 days)
            </div>
          ) : null}
        </div>
        <div className="rpc-pm-card">
          <div className="rpc-pm-card-label">Tracked holders</div>
          <div className="rpc-pm-card-val">{fmtInt(holders)}</div>
          <div className="rpc-pm-card-sub">{copies != null && copies !== holders ? `of the wallets RPC indexes · ${fmtInt(copies)} copies — not every holder` : "of the wallets RPC indexes — not every holder"}</div>
        </div>
      </section>

      {/* Watch this pin (2026-10-26, Top Shot parity): the alert engine prices a Pinnacle alert from
          this pin's catalog row (dispatch_triggered_fmv_alerts' Pinnacle arm, 20261027013447). */}
      <section className="rpc-pm-detail" data-testid="pin-watch">
        <WatchEditionButton
          editionKey={ed.render_id}
          collectionId={PINNACLE_COLLECTION_ID}
          playerName={ed.character_name}
          setName={ed.set_name}
          label="Watch this pin"
        />
      </section>

      {serialLadder && serialLadder.length > 0 ? (
        <section className="rpc-pm-detail">
          <h2 className="rpc-pm-h2">Serial premium</h2>
          <div className="rpc-pm-ladder-note">
            The #1 and perfect (last) serials of a Disney Pinnacle pin command a premium; other serials trade
            at the pin&rsquo;s typical price. Estimated value from Rip Packs City&rsquo;s serial-FMV model (overlay on the {fmtUsd(ed.fmv_usd)} render FMV).
          </div>
          <div className="rpc-pm-disambig">
            {serialLadder.map((r) => (
              <div key={r.label} className="rpc-pm-disambig-card" style={{ cursor: "default" }}>
                <div className="rpc-pm-disambig-body">
                  <div className="rpc-pm-disambig-name">{r.label}</div>
                  <div className="rpc-pm-disambig-sub">{r.note}</div>
                  <div className="rpc-pm-disambig-stats">
                    <span className="rpc-pm-disambig-fmv">{fmtUsd(r.estimate)}</span>
                    {r.mult > 1 ? <span>{r.mult.toFixed(r.mult >= 10 ? 0 : 1)}× typical</span> : <span>base</span>}
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="rpc-pm-ladder-note" style={{ marginTop: 8, opacity: 0.7 }}>
            Estimate only — actual price depends on the specific serial, demand, and listings.
          </div>
        </section>
      ) : null}

      {sales.length > 0 ? (
        <section className="rpc-pm-detail">
          <h2 className="rpc-pm-h2">Recent sales</h2>
          <div className="rpc-pm-sales">
            <table className="rpc-pm-sales-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  {salesHaveSerials ? <th scope="col" className="rpc-pm-num">Serial</th> : null}
                  <th scope="col" className="rpc-pm-num">Price</th>
                  <th scope="col">Buyer</th>
                  <th scope="col">Seller</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((s, i) => (
                  <tr key={i}>
                    <td>{fmtDate(s.sold_at)}</td>
                    {salesHaveSerials ? (
                      <td className="rpc-pm-num">{s.serial_number != null && s.serial_number > 0 ? `#${s.serial_number}` : "—"}</td>
                    ) : null}
                    <td className="rpc-pm-num">{fmtUsd(s.sale_price_usd)}</td>
                    <td><WalletLink address={s.buyer_address} name={s.buyer_address ? nameByAddr[s.buyer_address.toLowerCase()] : null} collectionUrlSlug="disney-pinnacle" /></td>
                    <td><WalletLink address={s.seller_address} name={s.seller_address ? nameByAddr[s.seller_address.toLowerCase()] : null} collectionUrlSlug="disney-pinnacle" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}


      {/* ── Listed now (2026-10-26, Top Shot parity) ───────────────────────────
          The cheapest live listings of this pin from the latest COMPLETE catalog sweep
          (pinnacle_live_listings, ~5×/day), each linked to Disney Pinnacle's own page for
          that pin. ⚠ Three states: a failed read says so; a clean read with no rows says
          nobody is listing it as of the sweep; never "no listings" out of an error. */}
      <section className="rpc-pm-detail" data-testid="pin-listed-now">
        <h2 className="rpc-pm-h2">Listed now</h2>
        {listings == null ? (
          <div className="rpc-pm-ladder-note">Live listings could not be loaded right now.</div>
        ) : listings.rows.length === 0 ? (
          <div className="rpc-pm-ladder-note">
            No live listing of this pin in RPC&rsquo;s latest marketplace sweep{listings.seenAt ? ` (${fmtDateTime(listings.seenAt)})` : ""}.
          </div>
        ) : (
          <>
            <div className="rpc-pm-ladder-note">
              {fmtInt(listings.total)} listed
              {pctListed != null ? ` · ${pctListed < 0.1 ? "<0.1" : pctListed.toFixed(pctListed < 10 ? 1 : 0)}% of ${fmtInt(ed.total_minted)} minted` : ""}
              {listings.seenAt ? ` · as of RPC's marketplace sweep ${fmtDateTime(listings.seenAt)}` : ""}.
              {listings.total > listings.rows.length ? ` Cheapest ${listings.rows.length} shown.` : ""}
            </div>
            <div className="rpc-pm-sales">
              <table className="rpc-pm-sales-table">
                <thead>
                  <tr>
                    <th scope="col" className="rpc-pm-num">Price</th>
                    <th scope="col" className="rpc-pm-num">Serial</th>
                    <th scope="col">Listing</th>
                  </tr>
                </thead>
                <tbody>
                  {listings.rows.map((l) => {
                    const url = marketplaceMomentUrl("disney-pinnacle", l.nft_id)
                    return (
                      <tr key={l.nft_id}>
                        <td className="rpc-pm-num">{fmtUsd(l.price_usd)}</td>
                        <td className="rpc-pm-num">{l.serial_number != null && l.serial_number > 0 ? `#${l.serial_number}` : "—"}</td>
                        <td>
                          {url ? (
                            <TrackedOutboundLink
                              href={url}
                              className="rpc-pm-meta-link"
                              payload={{
                                surface: "pinnacle_pin",
                                collection: "disney_pinnacle",
                                linkKind: "listing",
                                destination: "disney_pinnacle_listing",
                                editionKey: ed.render_id,
                                momentId: l.nft_id,
                                playerName: ed.character_name,
                                setName: ed.set_name,
                                tier: ed.variant,
                                serial: l.serial_number,
                                askPrice: l.price_usd,
                                fmv: fmv,
                              }}
                            >
                              View on Disney Pinnacle ↗
                            </TrackedOutboundLink>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {cheapest && cheapestUrl ? (
              <div style={{ marginTop: 12 }}>
                <TrackedOutboundLink
                  href={cheapestUrl}
                  className="rpc-pm-cta"
                  payload={{
                    surface: "pinnacle_pin",
                    collection: "disney_pinnacle",
                    linkKind: "listing",
                    destination: "disney_pinnacle_floor_listing",
                    editionKey: ed.render_id,
                    momentId: cheapest.nft_id,
                    playerName: ed.character_name,
                    setName: ed.set_name,
                    tier: ed.variant,
                    serial: cheapest.serial_number,
                    askPrice: cheapest.price_usd,
                    fmv: fmv,
                  }}
                >
                  Cheapest listing on Disney Pinnacle · {fmtUsd(cheapest.price_usd)} ↗
                </TrackedOutboundLink>
                <div className="rpc-pm-ladder-note" style={{ marginTop: 6, opacity: 0.7 }}>
                  RPC is read-only. Prices are as of the sweep above — check the listing on Disney Pinnacle before buying.
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>

      <TopOwnersSection data={topOwners} />

      {/* Featured in Insights (2026-11-23): chips only for facts true of THIS pin; streamed, renders nothing
          when the pin earns none (lib/pinnacle/pin-insight-chips.ts). */}
      <Suspense fallback={null}>
        <PinInsightChips
          renderId={ed.render_id}
          editionId={ed.edition_id != null ? String(ed.edition_id) : null}
          totalMinted={ed.total_minted != null ? Number(ed.total_minted) : null}
          scarcityPct={scarcity_pct}
          listed={listings ? listings.total : null}
          packPulls={packPulls}
        />
      </Suspense>

      {/* Market cap (market_cap_current; streamed, renders nothing without a row). */}
      <Suspense fallback={null}>
        <MarketCapTile group="edition" collectionDbSlug="disney_pinnacle" match={ed.render_id} />
      </Suspense>

      {fmvHistory.length > 2 ? (
        <section className="rpc-pm-detail">
          <h2 className="rpc-pm-h2">FMV &amp; lowest-ask history</h2>
          <PinnacleFmvChart points={fmvHistory} asks={askHistory} />
        </section>
      ) : null}

      {ladder.length > 0 ? (
        <section className="rpc-pm-detail">
          <h2 className="rpc-pm-h2">Other printings of this pin</h2>
          <div className="rpc-pm-ladder-note">
            {ed.character_name ?? "This pin"} appears in {ladder.length} printings — each
            a distinct render with its own mint count and market. Per-render FMV below.
          </div>
          <div className="rpc-pm-disambig">
            {ladder.map((r) => (
              <Link
                key={r.render_id}
                href={`/pinnacle/moment/${encodeURIComponent(r.render_id)}`}
                className={`rpc-pm-disambig-card${r.is_self ? " rpc-pm-disambig-self" : ""}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className="rpc-pm-disambig-art"
                  src={`/api/public/pinnacle-image/${encodeURIComponent(r.render_id)}`}
                  alt={r.variant ?? r.render_id}
                  width={72}
                  height={72}
                  loading="lazy"
                />
                <div className="rpc-pm-disambig-body">
                  <div className="rpc-pm-disambig-name">
                    {r.variant ?? "Standard"}
                    {r.is_self ? <span className="rpc-pm-disambig-viewing"> · viewing</span> : null}
                  </div>
                  <div className="rpc-pm-disambig-sub">
                    {r.printing != null && r.printing > 1 ? `Printing ${r.printing} · ` : ""}
                    mint {fmtInt(r.total_minted)}
                  </div>
                  <div className="rpc-pm-disambig-stats">
                    <span className="rpc-pm-disambig-fmv">{fmtUsd(r.fmv_usd)}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      ) : null}


      {/* ── Found in these packs (2026-10-26, Top Shot parity) ─────────────────
          mv_pinnacle_render_pack_pulls (every 3 h). A LOWER BOUND: ~19 % of pulls
          cannot be named to a pin yet. A failed read says so; an empty clean read is
          "no named pull", never "never in a pack". */}
      {packPulls == null ? (
        <section className="rpc-pm-detail" data-testid="pin-found-in-packs">
          <h2 className="rpc-pm-h2">Found in these packs</h2>
          <div className="rpc-pm-ladder-note">Pack pulls could not be loaded right now.</div>
        </section>
      ) : packPulls.length > 0 ? (
        <section className="rpc-pm-detail" data-testid="pin-found-in-packs">
          <h2 className="rpc-pm-h2">Found in these packs</h2>
          <div className="rpc-pm-ladder-note">
            Pack openings where RPC saw this pin pulled. Counts are a floor: RPC names about four in five
            pulls to a pin, so the true numbers can be higher.
          </div>
          <div className="rpc-pm-disambig">
            {packPulls.map((p) => (
              <Link
                key={p.dist_id}
                href={`/disney-pinnacle/pack/dist/${encodeURIComponent(p.dist_id)}`}
                prefetch={false}
                className="rpc-pm-disambig-card"
              >
                <div className="rpc-pm-disambig-body">
                  <div className="rpc-pm-disambig-name">{p.title ?? `Pack drop ${p.dist_id}`}</div>
                  <div className="rpc-pm-disambig-sub">
                    {p.first_opened_at ? `opened ${fmtDate(p.first_opened_at)}` : ""}
                    {p.last_opened_at && p.first_opened_at && fmtDate(p.last_opened_at) !== fmtDate(p.first_opened_at) ? ` – ${fmtDate(p.last_opened_at)}` : ""}
                  </div>
                  <div className="rpc-pm-disambig-stats">
                    <span className="rpc-pm-disambig-fmv">{fmtInt(p.pulls)}</span>
                    <span>{p.pulls === 1 ? "pull seen" : "pulls seen"}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {/* Mystery-capsule odds (2026-12-06): Disney Pinnacle's own chance of this pin per capsule, for a pin a
          capsule release sells. Streamed; nothing for any other pin, and nothing on a failed read. */}
      {ed.set_name ? (
        <Suspense fallback={null}>
          <PinCapsuleOdds setName={ed.set_name} renderId={ed.render_id} />
        </Suspense>
      ) : null}

      <section className="rpc-pm-detail">
        <h2 className="rpc-pm-h2">Edition details</h2>
        <div className="rpc-pm-pairs">
          <Detail label="Series" value={ed.series_name ?? "—"} />
          <Detail label="Printing" value={ed.printing != null ? String(ed.printing) : "—"} />
          <Detail label="Materials" value={fmtList(ed.materials)} />
          <Detail label="Effects" value={fmtList(ed.effects)} />
          <Detail label="Size" value={ed.size ?? "—"} />
          <Detail label="Color" value={ed.color ?? "—"} />
          <Detail label="Thickness" value={ed.thickness ?? "—"} />
          <Detail label="FMV computed" value={fmtDate(ed.fmv_computed_at)} />
        </div>
      </section>

      <section className="rpc-pm-footer">
        <Link href="/disney-pinnacle/overview" className="rpc-pm-back">
          ← Disney Pinnacle overview
        </Link>
        <Link href="/insights/pinnacle-scarcity" className="rpc-pm-back">
          Pinnacle scarcity board →
        </Link>
      </section>
    </main>
    </PinnacleShell>
  )
}

/**
 * Top Owners (2026-10-26, Top Shot parity pass 2). Published as a list only when RPC can attribute
 * >= 95 % of the pin's minted copies (mints since the Dec 2025 spork floor — older pins read
 * "can't see"). Three states: failed read, not enough coverage, a list.
 */
function TopOwnersSection({ data }: { data: TopOwnersData | null }) {
  const state = topOwnersState(data)
  if (state === "failed" || data == null) {
    return (
      <section className="rpc-pm-detail" data-testid="pin-top-owners">
        <h2 className="rpc-pm-h2">Top owners</h2>
        <div className="rpc-pm-ladder-note">Owners could not be loaded right now.</div>
      </section>
    )
  }
  if (state !== "list") {
    return (
      <section className="rpc-pm-detail" data-testid="pin-top-owners">
        <h2 className="rpc-pm-h2">Top owners</h2>
        <div className="rpc-pm-ladder-note">
          {state === "system_only"
            ? "Every copy RPC can see is held by Disney Pinnacle's own accounts (unsold stock or locked pins)."
            : topOwnersThinNote(data, fmtInt)}
        </div>
      </section>
    )
  }
  return (
    <section className="rpc-pm-detail" data-testid="pin-top-owners">
      <h2 className="rpc-pm-h2">Top owners</h2>
      <div className="rpc-pm-ladder-note">
        {fmtInt(data.holders)} {data.holders === 1 ? "collector holds" : "collectors hold"} this pin.
        {data.systemCopies > 0 ? ` ${fmtInt(data.systemCopies)} copies sit with Disney Pinnacle's own accounts (unsold stock or locked pins) and are not ranked.` : ""}
        {" "}From RPC&rsquo;s on-chain owner map, refreshed every 3 hours.
      </div>
      <div className="rpc-pm-sales">
        <table className="rpc-pm-sales-table">
          <thead>
            <tr>
              <th scope="col" className="rpc-pm-num">#</th>
              <th scope="col">Collector</th>
              <th scope="col" className="rpc-pm-num">Copies</th>
            </tr>
          </thead>
          <tbody>
            {data.owners.map((o, i) => (
              <tr key={o.wallet}>
                <td className="rpc-pm-num">{i + 1}</td>
                <td><WalletLink address={o.wallet} name={o.username} collectionUrlSlug="disney-pinnacle" /></td>
                <td className="rpc-pm-num">{fmtInt(o.copies)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function LegacyDisambiguation({ data }: { data: LegacyData }) {
  return (
    <main style={pageStyle}>
      <style>{CSS}</style>
      <section className="rpc-pm-hero">
        <div className="rpc-pm-eyebrow">DISNEY PINNACLE</div>
        <h1 className="rpc-pm-h1">Pick a pin</h1>
        <div className="rpc-pm-meta-row">
          <span className="rpc-pm-meta">
            {data.renders.length} distinct renders share the set-level key{" "}
            <code className="rpc-pm-code">{data.key}</code>
          </span>
        </div>
      </section>

      <section className="rpc-pm-disambig">
        {data.renders.map((r) => (
          <Link
            key={r.render_id}
            href={`/pinnacle/moment/${encodeURIComponent(r.render_id)}`}
            className="rpc-pm-disambig-card"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="rpc-pm-disambig-art"
              src={`/api/public/pinnacle-image/${encodeURIComponent(r.render_id)}`}
              alt={r.character_name ?? "Pinnacle pin"}
              width={96}
              height={96}
            />
            <div className="rpc-pm-disambig-body">
              <div className="rpc-pm-disambig-name">{r.character_name ?? r.render_id}</div>
              <div className="rpc-pm-disambig-sub">
                {r.set_name ?? "—"}
                {r.variant ? ` · ${r.variant}` : ""}
              </div>
              <div className="rpc-pm-disambig-stats">
                <span>mint {fmtInt(r.total_minted)}</span>
                <span className="rpc-pm-disambig-fmv">{fmtUsd(r.fmv_usd)}</span>
              </div>
            </div>
          </Link>
        ))}
      </section>

      <section className="rpc-pm-footer">
        <Link href="/insights/pinnacle-scarcity" className="rpc-pm-back">
          ← Back to Pinnacle scarcity board
        </Link>
      </section>
    </main>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="rpc-pm-pair">
      <div className="rpc-pm-pair-label">{label}</div>
      <div className="rpc-pm-pair-val">{value}</div>
    </div>
  )
}

// Global site chrome so this route (outside the (collections) group layout) isn't
// orphaned — matches the sticky header + footer + mobile nav + concierge that
// every collection page gets.
function PinnacleShell({ children }: { children: ReactNode }) {
  // The same collection chrome every /<collection>/* page gets from
  // app/(collections)/[collection]/layout.tsx — ticker, breadcrumb, header,
  // collection switcher and tab strip — so a pin page reads as part of Disney
  // Pinnacle rather than a separate site (2026-09-27 live sweep: no header, no
  // tabs, no breadcrumb; its only way back was the scarcity board).
  const pinnacle = getCollection("disney-pinnacle")
  return (
    <div style={{ minHeight: "100vh", background: "var(--rpc-black)", color: "var(--rpc-text-primary)" }} data-collection="disney-pinnacle">
      <GlobalSiteHeader />
      <PageContentAnchor />
      {pinnacle ? (
        <>
          <CollectionTicker collection={pinnacle} />
          <CollectionBanner collection={pinnacle} />
        </>
      ) : null}
      {children}
      <SiteFooter />
      <SupportChatConnected />
    </div>
  )
}

const pageStyle = {
  minHeight: "100vh",
  background: "var(--rpc-black)",
  color: "var(--rpc-text-primary)",
  fontFamily: "var(--font-body)",
  padding: "32px 20px 80px",
} as const

const CSS = `
.rpc-pm-hero { max-width: 1180px; margin: 0 auto 28px; padding-bottom: 24px; border-bottom: 1px solid var(--rpc-border-subtle); }
.rpc-pm-hero-flex { display: flex; gap: 22px; align-items: center; }
.rpc-pm-art { width: 180px; height: 180px; object-fit: contain; border-radius: 6px; background: var(--rpc-surface-raised); border: 1px solid var(--rpc-border-subtle); flex-shrink: 0; }
.rpc-pm-art-slab { width: 260px; max-width: 100%; flex-shrink: 0; }
.rpc-pm-art-face { box-sizing: border-box; position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; padding: 10px; background: var(--rpc-surface-raised); }
.rpc-pm-hero-body { min-width: 0; }
.rpc-pm-eyebrow { font-family: var(--font-mono); font-size: 12px; letter-spacing: 4px; text-transform: uppercase; color: var(--rpc-red-text); margin-bottom: 12px; }
.rpc-pm-h1 { font-family: var(--font-display); font-weight: 800; font-size: clamp(34px, 5vw, 56px); letter-spacing: 0.5px; line-height: 1.02; margin: 0 0 14px; text-transform: uppercase; }
.rpc-pm-h2 { font-family: var(--font-display); font-weight: 800; font-size: 22px; letter-spacing: 1px; text-transform: uppercase; margin: 0 0 14px; }
.rpc-pm-meta-row { font-family: var(--font-mono); font-size: 12px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.rpc-pm-meta { color: var(--rpc-text-secondary); }
.rpc-pm-meta-sep { color: var(--rpc-text-muted); }
.rpc-pm-meta-link { text-decoration: none; border-bottom: 1px dotted var(--rpc-border); }
.rpc-pm-meta-link:hover { color: var(--rpc-red-text); border-bottom-color: var(--rpc-red); }
.rpc-pm-code { font-family: var(--font-mono); font-size: 11px; color: var(--rpc-text-primary); background: rgba(255,255,255,0.06); padding: 2px 6px; border-radius: 2px; text-transform: none; letter-spacing: 0; }
.rpc-pm-chaser { font-family: var(--font-mono); font-size: 10px; letter-spacing: 1.5px; padding: 3px 8px; background: var(--rpc-red-bg); color: var(--rpc-red-text); border: 1px solid var(--rpc-red-border); border-radius: 2px; margin-left: 4px; }

.rpc-pm-callout { max-width: 1180px; margin: 0 auto 18px; padding: 12px 14px; background: var(--rpc-red-bg); border-left: 3px solid var(--rpc-red); border-radius: 2px; font-size: 13px; line-height: 1.55; color: var(--rpc-text-secondary); }

.rpc-pm-grid { max-width: 1180px; margin: 0 auto 32px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
.rpc-pm-card { border: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface-raised); padding: 16px 18px; border-radius: 2px; }
.rpc-pm-card-label { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2.5px; text-transform: uppercase; color: var(--rpc-text-muted); margin-bottom: 6px; }
.rpc-pm-card-val { font-family: var(--font-display); font-weight: 800; font-size: 30px; color: var(--rpc-red-text); letter-spacing: 0.5px; }
.rpc-pm-card-sub { font-family: var(--font-mono); font-size: 11px; letter-spacing: 1px; color: var(--rpc-text-muted); margin-top: 4px; text-transform: uppercase; }

.rpc-pm-detail { max-width: 1180px; margin: 0 auto 28px; }
.rpc-pm-pairs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 24px; border: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface); padding: 18px 22px; border-radius: 2px; }
.rpc-pm-pair { display: flex; justify-content: space-between; gap: 16px; padding: 8px 0; border-bottom: 1px solid var(--rpc-border-subtle); }
.rpc-pm-pair:last-child, .rpc-pm-pair:nth-last-child(2) { border-bottom: none; }
.rpc-pm-pair-label { font-family: var(--font-mono); font-size: 11px; letter-spacing: 1.5px; text-transform: uppercase; color: var(--rpc-text-muted); }
.rpc-pm-pair-val { font-family: var(--font-mono); font-size: 13px; color: var(--rpc-text-primary); text-align: right; }

.rpc-pm-sales { border: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface); border-radius: 2px; overflow-x: auto; }
.rpc-pm-sales-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.rpc-pm-sales-table th { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); text-align: left; padding: 10px 14px; border-bottom: 1px solid var(--rpc-border-subtle); }
.rpc-pm-sales-table td { padding: 9px 14px; border-bottom: 1px solid var(--rpc-border-subtle); font-family: var(--font-mono); color: var(--rpc-text-primary); }
.rpc-pm-sales-table tr:last-child td { border-bottom: none; }
.rpc-pm-num { text-align: right; }

.rpc-pm-disambig { max-width: 1180px; margin: 0 auto 28px; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(260px, 100%), 1fr)); gap: 14px; }
.rpc-pm-disambig-card { display: flex; gap: 14px; align-items: center; border: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface-raised); padding: 12px 14px; border-radius: 2px; text-decoration: none; color: inherit; transition: border-color 100ms; }
.rpc-pm-disambig-card:hover { border-color: var(--rpc-red); }
.rpc-pm-disambig-self { border-color: var(--rpc-red); background: var(--rpc-red-bg); }
.rpc-pm-disambig-viewing { font-family: var(--font-mono); font-size: 10px; letter-spacing: 1px; color: var(--rpc-red-text); text-transform: uppercase; }
.rpc-pm-ladder-note { font-family: var(--font-mono); font-size: 12px; line-height: 1.55; color: var(--rpc-text-muted); margin-bottom: 14px; }
.rpc-pm-disambig-art { width: 72px; height: 72px; object-fit: contain; border-radius: 4px; background: var(--rpc-surface); flex-shrink: 0; }
.rpc-pm-disambig-body { min-width: 0; }
.rpc-pm-disambig-name { font-weight: 700; font-size: 15px; color: var(--rpc-text-primary); }
.rpc-pm-disambig-sub { font-family: var(--font-mono); font-size: 11px; color: var(--rpc-text-muted); letter-spacing: 1px; margin: 2px 0 6px; }
.rpc-pm-disambig-stats { display: flex; gap: 12px; font-family: var(--font-mono); font-size: 12px; color: var(--rpc-text-secondary); }
.rpc-pm-disambig-fmv { color: var(--rpc-red-text); font-weight: 700; }

.rpc-pm-cta { display: inline-block; font-family: var(--font-mono); font-size: 12px; letter-spacing: 1.5px; text-transform: uppercase; padding: 10px 14px; border: 1px solid var(--rpc-red-border); background: var(--rpc-red-bg); color: var(--rpc-red-text); border-radius: 2px; text-decoration: none; }
.rpc-pm-cta:hover { border-color: var(--rpc-red); }

.rpc-pm-footer { max-width: 1180px; margin: 0 auto; display: flex; flex-wrap: wrap; gap: 16px; justify-content: space-between; }
.rpc-pm-back { font-family: var(--font-mono); font-size: 12px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-secondary); text-decoration: none; }
.rpc-pm-back:hover { color: var(--rpc-red-text); }

@media (max-width: 760px) {
  .rpc-pm-hero-flex { flex-direction: column; align-items: flex-start; }
  .rpc-pm-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rpc-pm-pairs { grid-template-columns: 1fr; }
}
`

/**
 * Shown when the pin READ failed — never when the pin genuinely does not exist
 * (that is still `notFound()`).
 *
 * ⚠ Deliberately NOT a 404. This is the shareable Pinnacle pin URL, so a 404 for
 * a real pin is a hard "this does not exist" served to a collector who just
 * posted the link and to any crawler that follows it. The metadata branch
 * carries `robots: noindex, follow` for the same reason. Mirrors
 * MomentUnavailableCard in app/moment/[id]/page.tsx — the Top Shot sibling that
 * got this fix while this page was left out of the sweep.
 */
function PinUnavailableCard({ id }: { id: string }) {
  return (
    <main
      style={{
        maxWidth: 640,
        margin: "0 auto",
        padding: "64px 24px",
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      <h1
        style={{
          margin: 0,
          fontFamily: "var(--font-display)",
          fontWeight: 800,
          fontSize: 28,
          letterSpacing: "0.04em",
          textTransform: "uppercase",
          color: "var(--rpc-text-primary)",
        }}
      >
        This pin didn&apos;t load
      </h1>
      <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6, color: "var(--rpc-text-secondary)" }}>
        The catalog is under heavy load right now. This says nothing about whether the pin
        exists — only that we couldn&apos;t read it. Reload in a moment.
      </p>
      <p style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-muted)" }}>
        {id}
      </p>
    </main>
  )
}

/**
 * Mystery-capsule odds for this pin (2026-12-06). The chance is the issuer's own figure from its release page
 * (pinnacle_release_capsule_odds); nothing here is RPC's estimate except the prices on the set page it links to.
 */
async function PinCapsuleOdds({ setName, renderId }: { setName: string; renderId: string }) {
  // Never throws by contract; the catch keeps that true if the contract is ever broken.
  const res = await fetchPinnacleCapsuleEv(setName).catch(() => ({ ok: false, releases: [] as PinnacleCapsuleRelease[] }))
  if (!res.ok) return null
  const hits = res.releases.flatMap((r) => {
    const pin = r.pins.find((p) => p.render_id === renderId)
    return pin && pin.chance_pct > 0 ? [{ r, pin }] : []
  })
  if (hits.length === 0) return null
  const now = new Date().getTime()
  const setHref = setEntityHref("disney-pinnacle", setName)
  return (
    <section className="rpc-pm-detail" data-testid="pin-capsule-odds">
      <h2 className="rpc-pm-h2">Mystery capsule odds</h2>
      {hits.map(({ r, pin }) => {
        const finish = r.finishes.find((f) => f.variant === pin.variant)
        return (
          <div key={r.release_id} className="rpc-pm-ladder-note">
            <strong>{r.title}</strong> · {fmtUsdWhole1000(r.price_usd)} a capsule · {capsuleSaleLine(r, now)}.{" "}
            This pin comes out of {pin.chance_pct < 0.1 ? "<0.1" : pin.chance_pct.toFixed(pin.chance_pct < 1 ? 2 : 1)}% of capsules
            {oneIn(pin.chance_pct) ? ` (${oneIn(pin.chance_pct)})` : ""}
            {finish ? `; any ${finish.variant} pin, ${finish.chance_pct.toFixed(finish.chance_pct < 10 ? 1 : 0)}%` : ""}. Odds are Disney
            Pinnacle&apos;s own.{" "}
            {setHref ? (
              <Link href={setHref} prefetch={false} className="rpc-pm-meta-link">
                Every finish and the average capsule →
              </Link>
            ) : null}
          </div>
        )
      })}
    </section>
  )
}

/**
 * "Featured in Insights" (2026-11-23, Pinnacle parity pass 4): links to the boards this pin is notable on, each
 * stating the fact. The chip logic is pure (lib/pinnacle/pin-insight-chips.ts); the three extra reads fail to no
 * chip (lib/pinnacle/pin-insight-reads.ts). Renders nothing when the pin earns no chip.
 */
async function PinInsightChips(props: {
  renderId: string
  editionId: string | null
  totalMinted: number | null
  scarcityPct: number | null
  listed: number | null
  packPulls: { dist_id: string; title: string | null; first_opened_at: string | null }[] | null
}) {
  const facts = await readPinChipFacts(props.renderId, props.totalMinted, undefined, props.editionId).catch(() => null)
  const chips = pinInsightChips({
    scarcityPct: props.scarcityPct,
    listed: props.listed,
    collectorHeld: facts?.collectorHeld ?? null,
    burned: facts?.burned ?? null,
    totalMinted: props.totalMinted,
    sweepers: facts?.sweepers ?? null,
    specialSerial: facts?.specialSerial ?? null,
    packPulls: props.packPulls,
  })
  if (chips.length === 0) return null
  return (
    <section className="rpc-pm-detail" data-testid="pinnacle-pin-insight-chips">
      <h2 className="rpc-pm-h2">Featured in Insights</h2>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {chips.map((c) => (
          <Link
            key={c.key}
            href={c.href}
            prefetch={false}
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              padding: "6px 10px",
              borderRadius: 999,
              border: "1px solid var(--rpc-border)",
              color: "var(--rpc-text-primary)",
              textDecoration: "none",
              background: "var(--rpc-surface)",
            }}
          >
            {c.label}
          </Link>
        ))}
      </div>
    </section>
  )
}
