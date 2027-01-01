// app/(collections)/[collection]/pack/dist/[distId]/page.tsx
//
// Pack DISTRIBUTION (template) detail surface — server-rendered from cached
// EV snapshots (pack_table_rows ← pack_ev_latest ← pack_ev_history) plus
// the pack_drop_pool → editions → fmv join for the top-pulls table.
//
// This route describes a pack TEMPLATE (e.g. "Series 5 Common Pack"), not a
// specific minted pack instance. For an individual on-chain pack NFT (the
// lifecycle / rip view) see /[collection]/pack/[id]/page.tsx, which uses the
// get_pack_lifecycle RPC keyed on the pack NFT id.
//
// Top Shot and All Day reach this route today. PackTable routes its row
// click here via detailHref. Golazos packs surface was removed 2026-05-19
// — see lib/collections.ts pages array.

import { getEntityLabels } from "@/lib/entity-labels"
import { fmtChancePct } from "@/lib/pack-chance-pct"
import type { Metadata } from "next"
import { Suspense } from "react"
import { momentSubjectName } from "@/lib/entity-href"
import { topshotPackUrl, dapperMarketPackUrl } from "@/lib/pack-urls"
import Link from "next/link"
import PinnacleDropReality from "@/components/pinnacle/PinnacleDropReality"
import PinnacleCapsuleNotice from "@/components/pinnacle/PinnacleCapsuleNotice"
import { pinnacleCapsuleForDist } from "@/lib/pinnacle/capsule-drops"
import { notFound } from "next/navigation"
import { getCollectionByUrlSlug } from "@/lib/collection-slug"
import { resolveUsernames } from "@/lib/flowty-username"
import PackHeroArt from "@/components/packs/PackHeroArt"
// tierChip moved to lib/tier-style.ts so this server component can call it;
// the version exported from PackTable.tsx ('use client') would throw at
// runtime — that's the bug this page was hitting before 2026-05-26.
import { tierChip } from "@/lib/tier-style"
import PackShareButton from "@/components/packs/PackShareButton"
import ShowMoreRows from "@/components/ui/ShowMoreRows"
import TrackedOutboundLink from "@/components/TrackedOutboundLink"
import EditionsGridPaginated, { type EditionTile } from "@/components/entity/EditionsGridPaginated"
import Breadcrumbs from "@/components/entity/Breadcrumbs"
import { OG_INHERITED, TWITTER_INHERITED, packJsonLd } from "@/lib/seo"
import { SITEMAP_PACK_NON_PRODUCT_TITLE } from "@/lib/sitemap-data"
import { chanceHitExplainerHref } from "@/lib/blog/posts"
import { humanizeLabel, joinMetaParts, metaField } from "@/lib/format"
import {
  num,
  fmtUsd,
  fmtUsdEv,
  packOddsLabel,
  relTimeShort,
  fmtAgo,
  fmtSalePrice,
  fmtPct,
  fmtCount,
  tsTileImg,
} from "@/lib/pack-dist-format"
import { sumPoolRemaining, orderedTiersWithSupply, pctOfPoolLabel, deriveDualPrice, legacyPackPriceIsKnown } from "@/lib/pack-dist-odds"
import { packTicketCount, withoutTicketRetail } from "@/lib/packs/ticket-price"
import {
  detectHoldingPack,
  deriveSecondaryAskAnchor,
  deriveEvVerdict,
  isEvInflatedVsAsk,
  isSurvivorBiased,
  survivorBiasCaveat,
  isEvSnapshotStale,
  deriveRealizedVsModeledVerdict,
  deriveSealedResaleVerdict,
  showCalibrated as computeShowCalibrated,
  deriveGrailPremium,
} from "@/lib/pack-dist-verdict"
import { hasEnoughRecentSales } from "@/lib/insights/pack-market-board"
// The data-access layer moved to lib/ (2026-08-13) so it lands inside the primary
// coverage gate — `app/**/page.tsx` is measured by neither gate — and so each
// fetcher can report `ok: false` on a query failure instead of returning an empty
// value the page then renders as a fact about the catalogue. See the module header.
import {
  fetchPackRow,
  fetchDistFallback,
  fetchPackLifecycle,
  hasCompleteOpenHistory,
  fetchPackRealizedEv,
  fetchAllDayCorrectedEv, fetchPinnacleDropEv, fetchTopshotAtlasDistCounts, fetchTopshotOldSalePct, fetchTopshotPoolSkew,
  fetchPackMarket,
  fetchEvContributors,
  fetchTopPulls,
  fetchPackContents,
  fetchPinnacleDistPins,
  type PinnacleDistPin,
  fetchExhaustedCount,
  fetchPackSalesHistory,
  type PackTableRow,
  type DistFallbackRow,
  type PackSaleRow,
  type AllDayCorrectedEvRow,
  type HeroEdition,
  fetchPackDetailBundle,
  fetchContainerContents,
} from "@/lib/pack-dist/fetchers"
import type { ContainerContents } from "@/lib/pack-dist/container-contents"
import { asOfLabel, withAsOf, depletionTileAsOf, packsRemainingTileAsOf } from "@/lib/pack-dist/as-of"
import { unsoldAtCloseLabel } from "@/lib/pack-dist/unsold-at-close"
import { collectionHasDropPool } from "@/lib/packs/drop-pool"
import { pickTierCounts, observedOpensFloorLabel } from "@/lib/pack-dist/tier-counts"
import { fmtPer100, fmtVsLaunch, tierDensity } from "@/lib/packs/chase-odds"
import WatchChaseButton from "@/components/packs/WatchChaseButton"
import { summarizeDegraded, boardStatus } from "@/lib/insights/board-status"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import { getPackBookFreshness, type BookFreshness } from "@/lib/packs/pack-deals"
import PackPageSniper from "@/components/packs/PackPageSniper"
import { collectionHasPage } from "@/lib/collections"
import { isSupportedPackCollection } from "@/lib/packs/live-pack-listings"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { accentText } from "@/lib/accent-text"
import { marketWalletHref } from "@/lib/analytics/wallet-href"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { askHeavyPct, poolMixMeasuredFlat } from "@/lib/packs/pool-skew"
import { oldSaleHeavyPct, oldSaleNote } from "@/lib/packs/old-sale-share"
import { ogCardDayKey } from "@/lib/og/card-day-key"
import RealizedPulls from "@/components/packs/RealizedPulls"
import { fetchRealizedPulls } from "@/lib/packs/realized-pulls"
import { isWithheldEv } from "@/lib/packs/withheld-ev"

// 30 min (was 10 min, 2026-12-13, ISR-write cost).
export const revalidate = 1800
export const dynamicParams = true

const BASE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const CARD_STYLE: React.CSSProperties = {
  background: "var(--rpc-surface)",
  border: "1px solid var(--rpc-border-subtle)",
  borderRadius: 8,
  padding: 18,
}




const PACK_CONTENTS_PAGE_SIZE = 24


// PACKVIZ-GRID 2a — the top-5-by-FMV "hero strip". get_pack_contents orders by
// EV-per-slot (FMV × drop_weight), so a high-FMV / low-weight chase card sorts
// far down its list — the headline pulls need their own FMV-ordered fetch.
// Top Shot legacy thumbnail_url (assets.nbatopshot.com/editions/…) 404s for
// Series 1-4 editions; the per-moment media/<nft_id>/image form works for every
// TS moment, so prefer it when a representative nft_id is available (Item 1,
// 2026-06-22 audit). Server-rendered surfaces have no onError fallback, so this
// returns the single best URL.
// tsTileImg extracted to @/lib/pack-dist-format (imported above).


// Hero editions (top-5 by FMV) now come from get_pack_detail_bundle in the shell
// (P3) — the standalone fetch was retired to keep it on the single bundle RPC.


// editions.name is "Player Name — Set Name" (em-dash). Some rows are NULL.
// Fall back gracefully so the table doesn't render literal "null —" cells.
// splitEditionName / num / fmtUsd / fmtUsdEv extracted to @/lib/pack-dist-format
// (imported below) so the pack-EV display math is unit-tested.

// fmtPct / fmtCount extracted to @/lib/pack-dist-format (imported above).

// fmtAgo extracted to @/lib/pack-dist-format (imported below).

// ── Metadata ────────────────────────────────────────────────────────────────

export async function generateMetadata(
  props: { params: Promise<{ collection: string; distId: string }> },
): Promise<Metadata> {
  const { collection, distId } = await props.params
  const coll = getCollectionByUrlSlug(collection)
  if (!coll) return {}
  // ⚠ BOTH `ok` flags are load-bearing. The page body a few hundred lines below
  // already distinguishes "this dist does not exist" from "the read failed" —
  // that fix exists because timeouts were rendering real packs as 404s — but
  // this function used to drop both flags and treat a failed read as absence.
  // It is the same page, the same distinction, and it was fixed in one function
  // and not the other. This surface carries the platform's highest timeout count
  // (Sentry NEXTJS-1Z, 86 users), and metadata reads its OWN rows rather than the
  // body's bundle, so a metadata read can fail while the page renders perfectly:
  // a real, working pack page with no title, no description, no canonical and no
  // OG image, still indexable. Metadata output is invisible in the browser and
  // only ever seen in someone else's timeline, which is why nobody noticed.
  const { data: row, ok: rowOk } = await fetchPackRow(coll.id, distId)
  const fbRes = row ? null : await fetchDistFallback(coll.id, distId)
  const fb: DistFallbackRow | null = fbRes?.data ?? null
  const readOk = rowOk && (fbRes ? fbRes.ok : true)
  // metaField (2026-07-25): pack_distributions.title is raw catalog text and can
  // carry stray whitespace, which leaked ahead of the " — " / " | " separators in
  // the title and ahead of the "." in the description's first sentence.
  // 2026-09-24: 47 of the newest Top Shot dists (8735–8785, the most-traded
  // packs of the month — 7,740 sales on one) have no title, because Dapper's
  // searchPackNft returns no `distribution.title` for them yet. A bare "Pack"
  // produced the <title> "Pack — Pack · Odds, Pulls & EV" and an H1 of "PACK".
  // Name the pack by its collection + dist id instead, which is what every
  // buyer link and sale row already calls it.
  const title = metaField(row?.title) ?? metaField(fb?.title) ?? `${coll.displayName} Pack #${distId}`
  if (!row && !fb) {
    // Only an ANSWERED read may let this page fall back to the site's generic
    // metadata, which is what an empty object means. A FAILED read says so and
    // withholds indexing for this fetch — `follow: true` keeps the link equity,
    // and the next crawl of a recovered page indexes normally. Mirrors the
    // /moment/[id] branch, which is the canonical shape for this.
    return readOk
      ? {}
      : {
          title: { absolute: "Pack Unavailable — Rip Packs City" },
          description: "We couldn't load this pack right now. Try again in a moment.",
          robots: { index: false, follow: true },
        }
  }
  const tierLabel = row?.tier ? humanizeLabel(String(row.tier)) : ""
  // 2026-09-07 (Search Console): the queries that land here ("wnba gold slot",
  // "premiumchance") are asking what a pack CONTAINS and what it is worth; the
  // title now says so instead of ending on a bare tier word.
  const metaTitle = `${joinMetaParts([title, tierLabel ? `${tierLabel} Pack` : (title.endsWith(`Pack #${distId}`) ? "" : "Pack")], " — ")} · Odds, Pulls & EV | ${coll.displayName} | Rip Packs City`
  // AllDay: prefer the odds/median-corrected EV (matches the page headline) so
  // the SEO description never advertises the inflated canonical number.
  // ⚠ Honour `ok`: a FAILED corrected-EV read used to fall through to the raw
  // `row.gross_ev` — the exact inflated number the comment above says must not
  // be advertised — because only `data` was destructured (2026-09-04). A failed
  // read withholds the EV sentence; the page body reads its own bundle.
  // Disney Pinnacle (#157, 2026-11-14): the same rule for the DROP EV — a sub-pool's
  // own gross_ev is not a pack's, and the description advertised it ("Value still
  // sealed ≈ $X") while the page body showed the drop's EV. Both helpers no-op
  // (ok, null) for every other collection.
  const [correctedEvRes, pinDropMetaRes] = await Promise.all([
    fetchAllDayCorrectedEv(collection, distId),
    fetchPinnacleDropEv(collection, distId),
  ])
  const correctedEv = correctedEvRes.data
  const correctedEvReadFailed = !correctedEvRes.ok || !pinDropMetaRes.ok
  const useCorrectedEv = correctedEv != null && correctedEv.corrected_gross_ev != null
  const pinDropMetaEv = pinDropMetaRes.data?.gross_ev ?? null
  const grossEv = correctedEvReadFailed || isWithheldEv(correctedEv)
    ? null
    : pinDropMetaEv != null
      ? num(pinDropMetaEv)
      : useCorrectedEv ? num(correctedEv!.corrected_gross_ev) : num(row?.gross_ev ?? null)
  const price = num(row?.retail_price_usd ?? null)
  // Holding/escrow packs carry sentinel prices ($9,999/$99,999/$999,999) — keep
  // them out of the SEO description so it doesn't advertise a $900K "Gross EV".
  const isHoldingPack = detectHoldingPack({ title, prices: [price] })
  // Never advertise a survivor-biased pull-value EV in the SEO description. A
  // depleted TS pack's drop pool retains only its rare chases, inflating the raw
  // gross EV 40–86× (e.g. dist 5223: "Gross EV $801 · 80x" on a $10 pack). Drop
  // the EV + value-ratio sentences when the pool is ≥90% depleted or the gross EV
  // exceeds 3× a live secondary ask. AllDay already substitutes the odds-corrected
  // number above (useCorrectedEv), so this guards only the raw TS path. Mirrors
  // the page's evSurvivorBiased gate. See [[pack-ev-view-dataquality-footguns]].
  const evDepPct = num(row?.ev_depletion_pct ?? null)
  const secAsk = num(row?.secondary_ask ?? null)
  const seoSurvivorBiased = isSurvivorBiased({
    useCorrectedEv,
    depletionPct: evDepPct,
    secondaryAvailable: row?.secondary_available,
    secondaryAsk: secAsk,
    grossEv,
  })
  // ⚠ The unfurl must not publish a stale EV either. Same 72h bar as the page
  // body and the deals surface — a figure four days old is not a claim about the
  // market now, and metadata is the one surface where nobody can see the
  // methodology footnote that carries the timestamp.
  const seoEvStale = isEvSnapshotStale({ snapshottedAt: row?.ev_snapshotted_at ?? null })
  const descParts = [
    `${title} on ${coll.displayName}.`,
    // A $0 retail is "no retail price recorded" (case toppers, airdrops), not a
    // price — "Retail $0.00" published that null as a fact (2026-09-07).
    !isHoldingPack && price !== null && price > 0 ? `Retail ${fmtUsd(price)}.` : null,
    !isHoldingPack && !seoSurvivorBiased && !seoEvStale && grossEv !== null ? `Value still sealed ≈ ${fmtUsd(grossEv)}.` : null,
    "Pack EV vs live secondary ask, top pulls, and depletion based on Rip Packs City's cached snapshot.",
  ].filter(Boolean) as string[]
  const canonical = `${BASE_URL}/${collection}/pack/dist/${encodeURIComponent(distId)}`
  // &d= (PT day, lib/og/card-day-key.ts): X caches a card by its og:image URL and keeps a failed fetch
  // as a blank card; a new URL each day means a reminder post never inherits one.
  const ogImage = `${BASE_URL}/api/og/pack?distId=${encodeURIComponent(distId)}&collection=${encodeURIComponent(collection)}&d=${ogCardDayKey()}`
  return {
    // `absolute`: this title already carries the brand, and the collection
    // subtree now re-declares the `%s | Rip Packs City` template (R31).
    title: { absolute: metaTitle },
    description: descParts.join(" "),
    alternates: { canonical },
    // 2026-11-06: a distribution the ISSUER labels as not a product ("[OLD]
    // Summer Splash", "Internal Test", "Distribution Mock Test") stays live but
    // asks not to be indexed — the same test the sitemap applies (lib/sitemap-data).
    ...(SITEMAP_PACK_NON_PRODUCT_TITLE.test(title) ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      ...OG_INHERITED,
      title: metaTitle,
      description: descParts.join(" "),
      url: canonical,
      siteName: "Rip Packs City",
      type: "website",
      images: [{ url: ogImage, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      ...TWITTER_INHERITED,
      card: "summary_large_image",
      title: metaTitle,
      description: descParts.join(" "),
      images: [ogImage],
    },
  }
}

// ── Page ────────────────────────────────────────────────────────────────────

export default async function PackDetailPage(
  props: { params: Promise<{ collection: string; distId: string }> },
) {
  const { collection, distId } = await props.params
  const coll = getCollectionByUrlSlug(collection)
  if (!coll) notFound()

  // P3: one-RPC shell bundle (pack_row + dist_fallback + AllDay corrected_ev +
  // top-5 FMV hero editions + has_pool) on ONE connection, replacing the prior
  // 10-way per-request Promise.all fan-out that saturated the connection pool
  // (~58 statement-timeouts/24h). The heavy below-the-fold sections now
  // Suspense-stream on their own connections, off the critical path.
  // rpcWithRetry: the shell bundle is the throw-or-404 gate, so retry
  // connection-class errors (incl. "Timed out acquiring connection from
  // connection pool") in-process before surfacing — a transient pool blip no
  // longer flips a real dist to the retryable error boundary on the first miss.
  const { bundle, error: bundleErr } = await fetchPackDetailBundle(coll.id, distId, collection)
  // Disney Pinnacle: the pack's EV at DROP grain (#157). A no-op for every
  // other collection (returns ok:true, null without a read).
  const pinDropRes = await fetchPinnacleDropEv(collection, distId)
  // Top Shot only: Dapper's live per-dist tier counts (topshot_atlas_dists). A
  // failed read leaves the v20 payload and its own, older as-of stamp in place.
  // The all-time observed count rides along so the as-of count is read only where it can change the
  // verdict (lib/pack-dist/fetchers.ts, 2026-12-26). No pack row means the count is unknown: the read stays.
  const atlasCountsRes = await fetchTopshotAtlasDistCounts(collection, distId, undefined, bundle.pack_row ? bundle.pack_row.observed_packs_opened ?? null : null)
  // Top Shot only: is what is left in the pool measurably the launch mix? (2026-11-27)
  const poolSkewRes = await fetchTopshotPoolSkew(collection, distId)
  const poolMixFlat = poolMixMeasuredFlat(poolSkewRes.data)
  const askHeavy = askHeavyPct(poolSkewRes.data)
  const row = bundle.pack_row ?? null
  const fallback = bundle.dist_fallback ?? null
  if (!row && !fallback) {
    // Distinguish "this dist does not exist" from "the bundle RPC failed"
    // (statement timeout under contention). The latter was rendering real
    // packs as 404s intermittently, so the failure must not be a 404.
    //
    // ⚠ THIS USED TO `throw` "so the error boundary shows a retryable state".
    // MEASURED 2026-08-23: that intent does not hold. This route is ISR, so the
    // throw happens during page GENERATION, not while a mounted tree renders —
    // `error.tsx` never runs and Next serves its own UNBRANDED default 500.
    // 581 occurrences across 515 distinct users in 7 days did exactly that.
    // The sibling error.tsx is kept: it still covers client-side render errors.
    //
    // Rendering the retryable state directly achieves what the throw intended.
    if (bundleErr) return <PackUnavailable collection={collection} />
    notFound()
  }

  // When pack_table_rows misses (newly minted dist the cron hasn't picked up),
  // synthesize a minimal shape from pack_distributions. EV / depletion will
  // render as em-dash but the page still resolves with a hero + buy link.
  // ⛔ A Trade Ticket pack's retail is a ticket count: the page has no dollar retail for it (lib/packs/ticket-price.ts).
  const ticketCount = packTicketCount(row?.title ?? fallback?.title, row?.retail_price_usd ?? fallback?.metadata?.retail_price_usd, fallback?.metadata?.ticket_price)
  const merged: PackTableRow = withoutTicketRetail<PackTableRow>(row ?? {
    dist_id: distId,
    collection_id: coll.id,
    collection_name: coll.displayName,
    collection_slug: collection,
    title: fallback?.title ?? null,
    image_url: fallback?.image_url ?? null,
    nft_type: null,
    tier: typeof fallback?.metadata?.tier === "string" ? (fallback.metadata.tier as string) : null,
    pack_type: typeof fallback?.metadata?.pack_type === "string" ? (fallback.metadata.pack_type as string) : null,
    description: null,
    retail_price_usd:
      typeof fallback?.metadata?.retail_price_usd === "number"
        ? (fallback.metadata.retail_price_usd as number)
        : typeof fallback?.metadata?.retail_price_usd === "string"
          ? (fallback.metadata.retail_price_usd as string)
          : null,
    slots:
      typeof fallback?.metadata?.number_of_pack_slots === "number"
        ? (fallback.metadata.number_of_pack_slots as number)
        : typeof fallback?.metadata?.number_of_pack_slots === "string"
          ? Number(fallback.metadata.number_of_pack_slots)
          : null,
    total_minted: null,
    total_opened: null,
    total_sealed: null,
    depletion_pct: null,
    pack_ev: null,
    gross_ev: null,
    typical_ev: null,
    ev_pack_price: null,
    value_ratio: null,
    is_positive_ev: null,
    fmv_coverage_pct: null,
    edition_count: null,
    total_unopened: null,
    ev_depletion_pct: null,
    ev_snapshotted_at: null,
    ev_margin_pct: null,
    is_rare_single_pack: null,
    primary_price: null,
    secondary_ask: null,
    price_source: null,
    primary_available: null,
    secondary_available: null,
    // Every counter above is null in this branch, so there is nothing to date.
    // ⚠ null here must stay null: a stamp beside a missing number would read as
    // "we measured zero just now" rather than "we have no row yet".
    supply_as_of: null,
    depletion_as_of: null,
    tier_counts_contradicted: null,
    observed_packs_opened: null,
  })

  const distMetadata = fallback?.metadata ?? null

  // From the shell bundle: AllDay corrected EV (shell-critical — overrides the
  // headline EV), the top-5 FMV hero editions (montage fallback + hero strip),
  // and whether a real drop pool exists. Everything else streams below.
  const correctedEv: AllDayCorrectedEvRow | null = bundle.corrected_ev ?? null
  const heroEditions: HeroEdition[] = Array.isArray(bundle.hero_editions) ? bundle.hero_editions : []
  const hasPoolFromBundle = bundle.has_pool === true

  // Defensive: pack_table_rows.tier is typed string|null but coerce in case
  // the view ever returns a non-string. Same for title.
  const tier = String(merged.tier ?? "common").toLowerCase()
  const chip = tierChip(tier)
  const tierAccent = chip.color
  // Same fallback as generateMetadata — never a bare "Pack" heading.
  const title = String(merged.title ?? `${coll.displayName} Pack #${distId}`)
  // Canonical EV from pack_table_rows (← pack_ev_latest). For AllDay this is the
  // flat-trimmed-mean number that ignores pull odds; prefer the corrected EV below.
  const grossEvRaw = num(merged.gross_ev)
  const packEvRaw = num(merged.pack_ev)
  // AllDay: substitute the odds/median-robust corrected GROSS EV (v_allday_pack_info)
  // at the source so every downstream render site (KPI grid, pct-vs-ask callout,
  // verdict, SEO) uses the corrected sealed-value number. The net/ratio verdict
  // itself is then computed uniformly against the live secondary ask below.
  const useCorrectedEv =
    collection === "nfl-all-day" && correctedEv != null && correctedEv.corrected_gross_ev != null
  // Gross EV = value of the moments still sealed. AllDay substitutes the
  // odds/median-robust corrected gross so every downstream site uses it. The
  // NET/ratio/margin verdict is derived lower down against the live secondary
  // ask ONLY (never retail/primary) — see secondaryAskAnchor below.
  // Disney Pinnacle (#157): a sub-pool's own EV is not a pack's — a $4.99
  // Standard pack draws from every pool of its drop. Substitute the DROP EV.
  const pinDrop = pinDropRes.data
  const usePinDrop = pinDrop != null && pinDrop.gross_ev != null
  // ⚠ 2026-11-14: a FAILED drop-EV read withholds the EV (null → em-dash, and the
  // degraded notice below names "Pack EV"). It used to fall through to grossEvRaw —
  // the per-pool number #157 says is not the pack's — so the Actual EV tile showed
  // the inflated sub-pool EV right above a notice saying Pack EV was unavailable.
  // /api/packs already withholds it the same way. (Non-Pinnacle: ok is always true.)
  const evWithheld = collection === "nfl-all-day" && isWithheldEv(correctedEv)
  const grossEv = !pinDropRes.ok
    ? null
    : usePinDrop
      ? num(pinDrop!.gross_ev)
      : evWithheld ? null
      : useCorrectedEv ? num(correctedEv!.corrected_gross_ev) : grossEvRaw
  // Typical Pull EV (2026-07-16) — slots × weighted-MEDIAN moment value over the
  // remaining pool. Where Actual EV (grossEv, the weighted MEAN) swings as grails
  // deplete, Typical Pull sits near the common floor and barely moves; the gap is
  // the "grail premium" — how lottery-shaped the pack is.
  //
  // 2026-08-01 FIX: this used to be `useCorrectedEv ? null : num(...)`, which
  // blanked Typical Pull on 461 of the 470 priced NFL All Day pack pages that
  // HAVE the value (the AllDay corrected-EV override is in play on nearly all of
  // them). The public pack-EV block is required to LEAD with Typical Pull rather
  // than Actual EV, so AllDay was leading with exactly the number policy says to
  // de-emphasise. typical_ev is a STANDALONE statistic straight off
  // pack_ev_latest ("a typical pull is worth ~$X") — it does not depend on which
  // mean we display, so it is always safe to show. What is NOT safe under the
  // override is the DERIVED grail premium (Actual − Typical), because the AllDay
  // corrected gross comes from a different model than the median; that
  // comparison is gated on `grailPremiumComparable` below instead.
  const typicalEv = evWithheld ? null : num(merged.typical_ev)
  // Actual EV and Typical Pull are only differenceable when both come from the
  // SAME pack_ev_latest row. The AllDay corrected-EV substitution replaces Actual
  // from v_allday_pack_info, so the gap would be a model artefact, not a premium.
  const grailPremiumComparable = !useCorrectedEv && !usePinDrop
  const fmvCoverage = merged.fmv_coverage_pct
  const depletion = merged.depletion_pct
  const totalUnopened = num(merged.total_unopened)
  const editionCount = num(merged.edition_count)
  const retailPrice = num(merged.retail_price_usd)
  const evPackPrice = num(merged.ev_pack_price)
  const primaryPrice = num(merged.primary_price)
  const secondaryAsk = num(merged.secondary_ask)
  const priceSource = merged.price_source ?? null
  const primaryAvailable = merged.primary_available === true
  const secondaryAvailable = merged.secondary_available === true
  // ── Verdict anchor (2026-07-07 reframe) ─────────────────────────────────
  // Pack EV compares the value of the moments STILL SEALED (grossEv) ONLY to
  // the live secondary sealed-pack low ask — what the pack itself actually
  // resells for. Primary/retail price is irrelevant to that question. When
  // there's no live secondary ask we show Gross EV informationally but render
  // NO net/ratio/positive-EV verdict. secondaryAsk/secondaryAvailable derive
  // from the same Dapper Studio aggregation as pack_ask_state.lowest_ask.
  const secondaryAskAnchor = deriveSecondaryAskAnchor(secondaryAvailable, secondaryAsk)
  const { packEv, valueRatio, evMargin, isPositive } = deriveEvVerdict(grossEv, secondaryAskAnchor)
  // An EV above the ask that rests mostly on old sales keeps its number and loses its "+EV" (2026-12-30).
  const oldSalePct = !isPositive ? null
    : useCorrectedEv ? oldSaleHeavyPct(correctedEv?.stale_value_share_pct)
    : await fetchTopshotOldSalePct(collection, distId)
  // livePrice is retained ONLY as a display / sentinel-detection price (the KPI
  // price tile, holding-pack sentinel, buy payload) — never as a verdict anchor.
  const livePrice =
    priceSource === "primary" ? primaryPrice
    : priceSource === "secondary" ? secondaryAsk
    : priceSource === "min" ? primaryPrice
    : evPackPrice ?? retailPrice
  const snapshottedAt = merged.ev_snapshotted_at

  // "What's Inside" is read HERE, in the shell, rather than in the streamed
  // bottom group — see the PackContentsSection call below for why (the streamed
  // swap never lands on the client, and a Suspense fallback cannot self-rescue
  // because React does not hydrate a dehydrated boundary's fallback). Both reads
  // are cheap and were MOVED off the streamed group, not added, so total DB work
  // per request is unchanged.
  const [packContentsRes, exhaustedRes, pinnaclePinsRes, book, containerRes] = await Promise.all([
    fetchPackContents(coll.id, distId, PACK_CONTENTS_PAGE_SIZE, 0),
    fetchExhaustedCount(coll.id, distId),
    fetchPinnacleDistPins(collection, distId),
    // #218: the verdict's ask comes from Dapper's pack index via pack_ask_state.
    // When that index freezes, the ask is yesterday's and "+EV" is a claim about
    // a listing that may have sold. Never throws; unchecked ⇒ frozen=false.
    // Bounded: a slow read degrades to "unchecked" (no notice, badge kept as
    // before #218) rather than holding the shell.
    withBoardBudget(getPackBookFreshness(collection), "pack-book-freshness", 3000, "packs/").catch(
      (): BookFreshness => ({ lastChangedAt: null, chainSalesSince: null, frozen: false }),
    ),
    // 2026-11-12: a box / case holds PACKS — its recipe and each inner pack's EV + ask.
    fetchContainerContents(coll.id, collection, distId),
  ])
  const containerContents = containerRes.ok ? containerRes.data : null
  // `null` still means "the read failed" for PackContentsSection, which renders
  // its own explanatory copy; `[]` still means a genuinely unindexed pool.
  const packContents = packContentsRes.ok ? (packContentsRes.rows as EditionTile[]) : null
  const exhaustedCount = exhaustedRes.count
  // The exhausted count has no place of its own to say "unknown" — it renders as
  // a bare number in a section header — so a failed count is surfaced through the
  // shared degraded notice rather than published as a measured zero.
  const shellDegraded = summarizeDegraded([
    boardStatus("Exhausted pool count", exhaustedRes.ok),
    boardStatus("Pack EV", pinDropRes.ok),
    boardStatus("Pins in this pack", pinnaclePinsRes.ok),
    boardStatus("Packs inside this box / case", containerRes.ok),
  ])
  // A Pinnacle dist whose metadata lists its editions is titled "what's in the
  // drop"; one with no list only knows what has been pulled so far.
  const pinnacleDistListed = Array.isArray((distMetadata as Record<string, unknown> | null)?.edition_ids)
    && ((distMetadata as Record<string, unknown>).edition_ids as unknown[]).length > 0

  // Reward / quest packs ship with retail_price_usd = 0 (Pack D1). Value-ratio
  // and EV-margin verdicts divide by retail, so they produce garbage on free
  // packs — gate them off and surface a "Reward pack" badge instead.
  const isRewardPack = retailPrice === 0
  // Holding / Holder / Hold packs (chiefly NFL All Day) are escrow/placeholder
  // constructs, not consumer packs — they carry sentinel prices ($9,999 /
  // $99,999 / $999,999) that produce nonsense verdicts ($900K "Gross EV", 3%
  // coverage), OR a pack_ev clamped to the view's -10000 floor when pack_price
  // dwarfs gross_ev by >$10k (an escrow/whale signature even when the price
  // isn't a canonical sentinel). Detect and suppress the price + EV verdict,
  // mirroring the reward-pack handling. detectHoldingPack reads the CANONICAL
  // net (packEvRaw) so the AllDay corrected override can't mask a clamped
  // escrow sentinel. (Items 4/11, 2026-06-22/26 audits.)
  const isHoldingPack = detectHoldingPack({
    title,
    packEvNet: packEvRaw,
    prices: [retailPrice, livePrice],
  })
  // Verdict renders ONLY when there is a live secondary ask to compare against
  // (2026-07-07 reframe). No ask → Gross EV shows, but no net/ratio/positive-EV.
  // 2026-11-27: a reward pack WITH a live ask gets the verdict too. The reward gate above predates the
  // 07-07 reframe ("verdicts divide by retail"); since then the anchor is the secondary ask, never retail, so a
  // $0 retail no longer breaks it — and the packs board, its share card and the concierge already judged reward
  // packs against their ask (Fit Check (Diced), dist 2869: the board said −79.9 %, this page said "no verdict").
  const rewardNoAsk = isRewardPack && secondaryAskAnchor == null
  const showPriceVerdict = !isHoldingPack && secondaryAskAnchor != null
  // The ask anchoring that verdict is proven stale (#218) — keep the numbers,
  // say how old they are, and drop the "+EV" badge (a buy signal on a listing
  // that may be gone).
  const askBookFrozen = showPriceVerdict && book.frozen
  // Prices fed to the KPI block; suppressed for holding packs so the card shows
  // "—" instead of a $999,999 sentinel.
  const displayLivePrice = isHoldingPack ? null : livePrice
  const displayRetailPrice = isHoldingPack ? null : retailPrice

  // Does this distribution have a real, indexed drop pool? Gates the
  // pull-odds-by-tier panel (which otherwise renders pack-count-by-tier as if
  // it were pool entries on no-pool packs — Pack 1b) and the EV-sentinel
  // honesty path (Pack 1c).
  const hasDropPool = hasPoolFromBundle || (editionCount != null && editionCount > 0)
  // A box / case (it has a recipe): its EV is per BOX or CASE, never "/pack".
  const containerUnit: "box" | "case" | null = containerContents
    ? /\bcase\b/i.test(String(merged.title ?? "")) ? "case" : "box"
    : null

  // 1c — A no-pool pack's latest EV row is a sentinel (edition_count 0 /
  // fmv_coverage null|0). Rendering "$0.00 Gross EV / Net +$0.00" reads as
  // "this pack is worthless" and contradicts the empty state below; show an
  // em-dash + "awaiting pool data" and suppress the Net line instead.
  const isSentinelEv = !usePinDrop && !hasDropPool && ((editionCount ?? 0) === 0 || !fmvCoverage)

  // Typical Pull display: show whenever the complete-pool median EV is present and
  // the pack isn't a holding/sentinel construct. Unlike Actual EV, it stays honest
  // even on depleted pools (it IS the common-floor number), so it is NOT blanked by
  // the survivor-bias gate. Grail premium = Actual − Typical: only surfaced as a
  // "lottery" chip when the gap is a meaningful share of Actual EV (≥15% and ≥$0.50).
  const showTypicalPull = typicalEv != null && !isHoldingPack && !isSentinelEv
  const { grailPremium, isLotteryShaped } = deriveGrailPremium(
    grossEv,
    typicalEv,
    grailPremiumComparable,
    showTypicalPull,
  )

  // 1f — Hero montage fallback: top-4-by-FMV pool thumbnails, used by
  // PackHeroArt when the pack's own image_url is dead/missing. Prefer the
  // working media/<nft_id>/image form for Top Shot (legacy editions/ thumbnails
  // 404 — Item 1, 2026-06-22 audit).
  // Hero montage fallback: top-4 by FMV from the bundle's hero editions (already
  // FMV-desc). Prefer the working media/<nft_id>/image form for Top Shot.
  const montageThumbs = heroEditions
    .map((e) => tsTileImg(collection, e.rep_nft_id, e.thumbnail_url))
    .filter((u): u is string => !!u)
    .slice(0, 4)

  // ── Tier-count metadata (PACKVIZ) ──────────────────────────────────────────
  // Two sources, never mixed (lib/pack-dist/tier-counts.ts): Dapper's live
  // DistributionService counts from the Atlas lane (topshot_atlas_dists, Top
  // Shot, re-read every ~2 days) when valid and newer, else the frozen v20
  // payload compute-topshot-pack-ev wrote into pack_distributions.metadata
  // (newest 2026-08-28). Either is dropped whole when our observed on-chain
  // opens contradict it (v20: pack_table_rows.tier_counts_contradicted).
  const tierCountsContradicted = merged.tier_counts_contradicted === true
  // The Atlas floor is opens observed UP TO the payload's own stamp
  // (lib/pack-dist/observed-as-of.ts): an all-time count refuted every pack
  // still being opened (21 of 32 drops on 11-02 were that lag, not contradiction).
  const atlasFloor = atlasCountsRes.data?.observed_as_of ?? merged.observed_packs_opened
  const tierCounts = pickTierCounts(distMetadata, tierCountsContradicted, atlasCountsRes.data, atlasFloor)
  const tierCountsUpdatedAt = tierCounts.updatedAt
  const metaTotalUnopened = num((tierCounts.totalUnopened as string | number | null | undefined) ?? null)
  const metaTotalPackCount = num((tierCounts.totalPackCount as string | number | null | undefined) ?? null)
  const remainingByTier = tierCounts.remainingByTier
  const originalByTier = tierCounts.originalByTier
  // Freshest packs-remaining figure: prefer the tier-count payload, else the cached view.
  const liveUnopened = metaTotalUnopened ?? totalUnopened
  const oddsSlots = merged.slots && merged.slots > 0 ? merged.slots : null

  // AllDay: the v20 tier-count metadata (total_pack_count / total_unopened) is
  // dead-by-design — AllDay mints on demand and RPC never ran the historical
  // PackNFT.Mint walk, so those counters read 0 for every AllDay dist and the
  // pack-content counts render blank/hidden. The authoritative complete mint +
  // opened counts live in v_allday_pack_info (Dapper searchPackNft full-history)
  // — the SAME source the depletion % above already reads (opened_pct_of_minted,
  // passed to the observed-lifecycle strip) — and arrive on the shell bundle as
  // correctedEv. Reconciliation verified live: opened_count <= packnft_total for
  // all AllDay dists (0 violations). Source the counts from it so opened /
  // unopened / total render real numbers.
  const allDayTotalMinted = collection === "nfl-all-day" ? num(correctedEv?.packnft_total) : null
  const allDayOpened = collection === "nfl-all-day" ? num(correctedEv?.opened_count) : null
  const allDayUnopened =
    allDayTotalMinted != null && allDayOpened != null
      ? Math.max(0, allDayTotalMinted - allDayOpened)
      : null
  // Effective figures for the KPI grid + PacksContentRemaining ring: the AllDay
  // authoritative counts win, else the v20 metadata (Top Shot's working path).
  const effectiveTotalMinted = allDayTotalMinted ?? metaTotalPackCount
  const effectiveUnopened = allDayUnopened ?? liveUnopened

  // 2a — Depletion: prefer the v20 metadata-derived figure, fall back to the cached
  // depletion_pct, and HIDE the tile entirely when neither source exists (never 0%).
  const depletionPct: number | null = (() => {
    if (metaTotalPackCount && metaTotalPackCount > 0 && metaTotalUnopened != null) {
      return Math.max(0, Math.min(100, ((metaTotalPackCount - metaTotalUnopened) / metaTotalPackCount) * 100))
    }
    return depletion != null ? Number(depletion) : null
  })()

  // Display-only depletion for the top "Depletion" KPI. AllDay's packs-opened
  // metadata is dead (reads 0), so without this the tile shows a false "0.0%"
  // right beside the authoritative counts + the 89%-opened lifecycle strip.
  // Use the same v_allday_pack_info figure (opened_pct_of_minted, else
  // opened/total). Deliberately SEPARATE from depletionPct so it does NOT feed
  // poolDepletionPct below — that survivor-bias gate must stay pool-based, not
  // packs-opened-based.
  const displayDepletionPct: number | null =
    collection === "nfl-all-day"
      ? (num(correctedEv?.opened_pct_of_minted) != null
          ? Math.max(0, Math.min(100, num(correctedEv?.opened_pct_of_minted)!))
          : allDayTotalMinted != null && allDayTotalMinted > 0 && allDayOpened != null
            ? Math.max(0, Math.min(100, (allDayOpened / allDayTotalMinted) * 100))
            : null)
      : depletionPct

  // ── AS-OF, MATCHED PER NUMBER (2026-09-11, register #74) ───────────────────
  // Every depletion / packs-remaining figure this page renders comes from a
  // supply counter whose refresh lane is dead, and until now none of them said
  // how old it was: topshot_pack_supply's newest SUCCESSFUL fetch is 2026-08-26
  // (median 2026-06-28), allday_pack_supply holds exactly two distinct stamps
  // (3,020 rows at 2026-06-30, 175 at 2026-09-01), and the v20 tier counts below
  // are newest 2026-08-28 with ZERO of 823 fresher than a week.
  //
  // ⚠ THE SUB-LABEL "live pool" USED TO BE RENDERED HERE WHENEVER
  // tierCountsUpdatedAt EXISTED, WITH NO AGE CHECK IN THE BRANCH — a positive
  // freshness claim over data at least fifteen days old. It is gone: the age is
  // stated, exactly as the EV-staleness caveat above already does it ("a reader
  // can only judge a stale number if they are told how stale").
  //
  // ⚠ EACH STAMP MIRRORS THE BRANCH THAT PRODUCED ITS NUMBER. The three depletion
  // sources have three different ages, so a single page-level "data as of" would
  // attach one source's age to another's figure — the trap CLAUDE.md names under
  // measurement discipline, and worse than showing no age at all. Where a tile's
  // two numbers do not share a provenance, it gets NO age rather than a guess.
  // Both selectors are pure and live in lib/pack-dist/as-of.ts, where a coverage
  // gate watches them — `app/**/page.tsx` is measured by neither.
  const depletionAsOf = depletionTileAsOf({
    isAllDay: collection === "nfl-all-day",
    supplyAsOf: merged.supply_as_of,
    depletionAsOf: merged.depletion_as_of,
    tierCountsUpdatedAt,
    metaTotalPackCount,
    metaTotalUnopened,
  })
  const packsRemainingAsOf = packsRemainingTileAsOf({
    supplyAsOf: merged.supply_as_of,
    tierCountsUpdatedAt,
    allDayUnopened,
    allDayTotalMinted,
    metaTotalUnopened,
    metaTotalPackCount,
  })

  // Pool depletion (% of the drop pool's editions exhausted) is the figure the
  // pull-value EV is computed against, and the one that drives survivor bias.
  // It is distinct from depletionPct above (% of PACKS opened) — for dists with
  // no pack-open tracking (total_minted/opened = 0) depletionPct reads 0 while
  // the pool is in fact heavily drained, so the survivor-bias caveat must read
  // ev_depletion_pct (straight from pack_ev_latest) or it self-contradicts.
  const poolDepletionPct: number | null =
    merged.ev_depletion_pct != null ? Number(merged.ev_depletion_pct) : depletionPct

  // 2d — EV verdict coverage gate: below 80% FMV coverage the EV is a lower bound,
  // not an authoritative verdict — render it neutral (no red/green) with a caveat.
  const COVERAGE_FLOOR = 80
  const coverageOk = fmvCoverage != null && fmvCoverage >= COVERAGE_FLOOR

  // Item 4 (2026-06-09) — secondary-ask reality check. Pull-value EV is computed
  // over the REMAINING pool, so as a pack sells through (cheap commons exhaust)
  // the surviving chases inflate EV far above what the pack honestly contains. A
  // pack freely listed on secondary for $X can't contain 3×$X of pulls — when it
  // appears to, or the pool is mostly opened, the EV is survivor-biased: render it
  // neutral and surface the secondary ask as the honest value estimate.
  const evInflatedVsAsk = isEvInflatedVsAsk({ secondaryAvailable, secondaryAsk, grossEv })
  // A one-edition pool cannot be survivor-biased: every remaining pull is that edition (2026-11-27).
  // …nor one whose remaining mix is MEASURED to match launch (lib/packs/pool-skew.ts, 2026-11-27).
  // …nor an All Day EV that counts the copies left (2026-12-30): its list is checked to be the whole drop, sold-out editions
  // included, so what is left is measured, not what happens to survive. A withheld drop has no EV to call inflated.
  const evIsCopiesLeft = useCorrectedEv && correctedEv?.ev_method === "copies_left"
  const poolMostlyOpened = poolDepletionPct != null && poolDepletionPct >= 60 && editionCount !== 1 && !poolMixFlat && !evIsCopiesLeft && !evWithheld
  // ⚠ A stale snapshot is a THIRD reason the EV must not headline, added
  // 2026-08-15. `+EV` is an affirmative buy signal, and this page published it
  // from whatever `pack_ev_history` last held, however old — the age appeared
  // only as a raw timestamp in the methodology footnote. Measured that day:
  // `compute-pinnacle-pack-ev` had failed every tick since 08-11 (fix committed,
  // undeployed, blocked on an operator secret), leaving Disney Pinnacle's EV
  // 105.9h stale with 42 of 87 dists still flagged `is_positive_ev`. The DEALS
  // surface already excluded them on this same 72h bar; this page did not, so the
  // same stale number was suppressed in one place and headlined in another.
  const evSnapshotStale = isEvSnapshotStale({ snapshottedAt })
  const evUnreliable = showPriceVerdict && (evInflatedVsAsk || poolMostlyOpened || evSnapshotStale || oldSalePct != null)

  const showColoredVerdict = showPriceVerdict && coverageOk && !evUnreliable
  // Egregious survivor bias — the pull-value EV is not merely uncertain but
  // structurally impossible to headline. A depleted TS pack's drop pool retains
  // only the rare chases (packEditionsV3 drops the common tier once sold out —
  // e.g. dist 5223 pools 80 Legendary/Rare editions and ZERO of its 47,300
  // commons), so mean(pooled FMV) overstates a real pull 40–86×. Blank the
  // headline Gross EV / Value-ratio numbers (relegate to a muted "ceiling"
  // caveat) rather than lead with "$801 · 80x · +EV" on a $10 pack. Two triggers:
  // pool ≥90% depleted, or gross EV > 3× a live secondary ask (a number a freely
  // resellable sealed pack provably can't contain). Scoped to the raw TS
  // pull-value path — AllDay's odds-corrected EV carries its own low_confidence
  // caveat and must not be blanked here. See [[pack-ev-view-dataquality-footguns]].
  const evSurvivorBiased = isSurvivorBiased({
    // A withheld All Day drop has no EV to call inflated: its own note says why.
    useCorrectedEv: useCorrectedEv || evWithheld,
    hasDropPool,
    depletionPct: poolDepletionPct,
    editionCount,
    poolMixFlat,
    secondaryAvailable,
    secondaryAsk,
    grossEv,
  })
  const coverageCaveat: string | null = (() => {
    if (evWithheld) return null // its own note says why there is no EV
    // Staleness is checked FIRST: when the snapshot is days old, "survivor bias"
    // is the wrong explanation to give the reader even if that gate also trips.
    // The age is stated rather than implied — a reader can only judge a stale
    // number if they are told how stale.
    if (showPriceVerdict && evSnapshotStale && snapshottedAt) {
      const hours = Math.floor((Date.now() - Date.parse(snapshottedAt)) / 3_600_000)
      const age = hours >= 48 ? `${Math.floor(hours / 24)} days` : `${hours} hours`
      return `EV last computed ${age} ago — not a current read; treat it as historical`
    }
    if (showPriceVerdict && oldSalePct != null) return oldSaleNote(oldSalePct)
    if (evUnreliable) {
      return survivorBiasCaveat({ depletionPct: poolDepletionPct, secondaryAvailable, secondaryAsk, grossEv, fmtUsd })
    }
    if (showPriceVerdict && !coverageOk && fmvCoverage != null) {
      return `${fmvCoverage}% FMV cov — EV is a floor`
    }
    return null
  })()

  // One-line summary above the KPI grid. Names the EV anchor explicitly so
  // the user knows whether the verdict is computed against retail or P2P ask.
  // priceSource = 'none' suppresses the verdict entirely.
  const evAnchorSummary: string | null = (() => {
    // 2026-10-21 sweep: retail_price_usd = 0 is "no standalone retail", not "free" — of 1,337 such
    // packs, 433 are box/case toppers and Premium Packs that ship inside PAID boxes (dist 8545,
    // "2026 NBA Finals Premium Pack", trades ~$242), so "distributed for free" was false there.
    if (rewardNoAsk) return "No standalone retail price (a reward or box-content pack) and no live secondary ask — no price-based verdict."
    if (isHoldingPack) return null
    if (secondaryAskAnchor != null) {
      // #218: under a proven book freeze the ask is the last one Dapper's index
      // reported, not a live one — the notice above states its age.
      if (askBookFrozen) {
        return `Pack EV computed against the last secondary ask Dapper's feed reported [${fmtUsd(secondaryAskAnchor)}] — see the notice above; it may no longer be live.`
      }
      return `Pack EV computed against the live secondary ask [${fmtUsd(secondaryAskAnchor)}] — what a sealed pack actually resells for, the only honest anchor for its value.`
    }
    // 2026-10-25: said "showing Gross EV … only" on dist 7528 beside a Gross EV of "—".
    if (grossEv == null && !pinDropRes.ok) return "Couldn't load this pack's EV right now — no verdict."
    if (grossEv == null) return "No live secondary ask and no Gross EV for this pack yet — no verdict."
    return "No live secondary ask — showing Gross EV (value still sealed) only, with no net/ratio verdict."
  })()

  // Top Shot pack deep link — nbatopshot.com/?packDetail=<distId> opens the pack
  // detail modal (odds, contents, live "Buy from Market" button) for exactly this
  // dist, including sold-out / legacy drops (verified 2026-07-06). Pack audit S2:
  // suppress the buy CTA on reward packs and when the EV cron determined the pack
  // isn't currently for sale (price_source = "none").
  const buyUrl = collection === "nba-top-shot" && !isRewardPack && priceSource !== "none"
    ? topshotPackUrl({ distId })
    : null
  const buyCtaLabel = priceSource === "primary" || priceSource === "min"
    ? "Buy primary"
    : priceSource === "secondary"
      ? "Buy on secondary market"
      : "Buy on Top Shot"
  // dapper.market per-pack deep link (?packDetail=<distId>) — opens the exact
  // pack's detail modal with a live "Buy Pack" button (verified 2026-07-06). NBA
  // + NFL only; other collections have no packs on dapper.market. Suppressed on
  // reward packs.
  const dapperLeague: "nba" | "nfl" | null =
    collection === "nba-top-shot" ? "nba" : collection === "nfl-all-day" ? "nfl" : null
  const dapperPackUrl = !isRewardPack && dapperLeague
    ? dapperMarketPackUrl({ league: dapperLeague, distId })
    : null

  const tierLabel = humanizeLabel(tier)
  // 7 — the pack_type chip is suppressed when it's just the generic "pack"
  // (it's redundant on a pack page, and rendered tight beside the tier chip it
  // read as "Fandompack"). Only show a meaningful type (box / case / bundle …).
  const rawPackType = String(merged.pack_type ?? "").trim()
  // humanizeLabel, not CSS `capitalize`: underscores aren't word boundaries, so
  // a raw `in_season_premium` rendered as the literal "In_season_premium" on the
  // Golazos pack pages (fixed 2026-07-25).
  const packTypeLabel = rawPackType.toLowerCase() === "pack" ? "" : humanizeLabel(rawPackType)
  // 1d — when slots is unknown render nothing here. The old fallback to
  // packTypeLabel duplicated the pack-type chip beside it ("Pack pack").
  const slotsLabel = merged.slots && merged.slots > 0
    ? `${merged.slots} slot${merged.slots === 1 ? "" : "s"}`
    : null

  const cardStyle: React.CSSProperties = {
    background: "var(--rpc-surface)",
    border: "1px solid var(--rpc-border-subtle)",
    borderRadius: 8,
    padding: 18,
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(packJsonLd({ title, image: merged.image_url, collectionUrlSlug: collection, distId, retailPriceUsd: retailPrice })) }}
      />
      <Breadcrumbs
        items={[
          { name: "Home", href: "/" },
          { name: coll.displayName, href: `/${collection}/overview` },
          { name: title },
        ]}
      />
      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <section style={cardStyle}>
        <div className="rpc-entity-hero rpc-entity-hero--260">
          <div
            className="rpc-pack-art"
            style={{
              width: 260,
              height: 260,
              borderRadius: 6,
              overflow: "hidden",
              background: "rgba(0,0,0,0.4)",
              // tierAccent is an rgb() value, so a hex-alpha suffix (`${tierAccent}33`) was
              // invalid CSS and the border never rendered — color-mix keeps the 20 % alpha.
              border: `1px solid color-mix(in srgb, ${tierAccent} 20%, transparent)`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <PackHeroArt url={merged.image_url} tier={tier} title={title} montage={montageThumbs} size={260} />
          </div>

          {/* 2026-12-25: at phone width the 260px art stood above the pack's name, which began at
              642px. Same pattern as the edition page (app/rpc-tokens.css, .rpc-edition-info /
              .rpc-edition-head): the info column dissolves and the head block is ordered before
              the art. Desktop is unchanged. */}
          <div className="rpc-edition-info">
            <div className="rpc-edition-head">
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <span
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: 9,
                  letterSpacing: "0.2em",
                  color: "var(--rpc-text-muted)",
                  textTransform: "uppercase",
                }}
              >
                {coll.displayName} · Pack #{distId}
              </span>
            </div>
            <h1
              style={{
                margin: 0,
                fontFamily: "var(--font-display)",
                fontWeight: 900,
                fontSize: 32,
                letterSpacing: "0.04em",
                color: "var(--rpc-text-primary)",
                lineHeight: 1.05,
                textTransform: "uppercase",
              }}
            >
              {title}
            </h1>
            </div>
            {(() => {
              const explainer = chanceHitExplainerHref(collection, title)
              return explainer ? (
                <Link href={explainer} style={{ fontSize: 12, color: "var(--rpc-text-secondary)", textDecoration: "underline" }}>
                  Premium Chance Hit vs Chance Hit: what these packs contain →
                </Link>
              ) : null
            })()}

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <span
                style={{
                  display: "inline-block",
                  padding: "3px 10px",
                  borderRadius: 4,
                  fontSize: 11,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  fontWeight: 700,
                  color: accentText(chip.color),
                  background: chip.background,
                  border: chip.border,
                }}
              >
                {tierLabel}
              </span>
              {packTypeLabel && (
                <span
                  style={{
                    display: "inline-block",
                    padding: "3px 10px",
                    borderRadius: 4,
                    fontSize: 11,
                    color: "var(--rpc-text-secondary)",
                    background: "var(--rpc-surface-raised)",
                    border: "1px solid var(--rpc-border)",
                    textTransform: "capitalize",
                  }}
                >
                  {packTypeLabel}
                </span>
              )}
              {slotsLabel && (
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 11,
                    color: "var(--rpc-text-secondary)",
                  }}
                >
                  {slotsLabel}
                </span>
              )}
              {isPositive && grossEv !== null && showPriceVerdict && !evUnreliable && !askBookFrozen && (
                <span
                  style={{
                    display: "inline-block",
                    padding: "3px 10px",
                    borderRadius: 4,
                    fontSize: 11,
                    fontWeight: 700,
                    color: accentText("rgb(110,231,183)"),
                    background: "rgba(16,185,129,0.12)",
                    border: "1px solid rgba(16,185,129,0.4)",
                  }}
                >
                  +EV
                </span>
              )}
              {ticketCount !== null && (
                <span
                  style={{
                    display: "inline-block",
                    padding: "3px 10px",
                    borderRadius: 4,
                    fontSize: 11,
                    fontWeight: 700,
                    color: accentText("rgb(125,211,252)"),
                    background: "rgba(14,165,233,0.10)",
                    border: "1px solid rgba(14,165,233,0.40)",
                  }}
                  title="What this pack costs on Top Shot. Trade Tickets come from trading in Moments; they are not sold for dollars."
                >
                  {ticketCount.toLocaleString("en-US")} Trade Tickets
                </span>
              )}
              {isRewardPack && (
                <span
                  style={{
                    display: "inline-block",
                    padding: "3px 10px",
                    borderRadius: 4,
                    fontSize: 11,
                    fontWeight: 700,
                    color: accentText("rgb(125,211,252)"),
                    background: "rgba(14,165,233,0.10)",
                    border: "1px solid rgba(14,165,233,0.40)",
                  }}
                  title="No standalone retail price: a reward pack, or one that ships inside a box or case."
                >
                  No retail price
                </span>
              )}
              {merged.is_rare_single_pack && (
                <span
                  style={{
                    display: "inline-block",
                    padding: "3px 10px",
                    borderRadius: 4,
                    fontSize: 11,
                    color: accentText("rgb(252,211,77)"),
                    background: "rgba(234,179,8,0.10)",
                    border: "1px solid rgba(234,179,8,0.40)",
                  }}
                  title="EV represents one specific ultra-rare moment rather than a probabilistic pull."
                >
                  Single rare edition
                </span>
              )}
            </div>

            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 6 }}>
              {buyUrl ? (
                <TrackedOutboundLink
                  href={buyUrl}
                  payload={{
                    surface: "pack_dist",
                    collection,
                    linkKind: "pack",
                    destination: "topshot",
                    // A pack has no moment id — the dist id is the key the
                    // click-attribution job matches pack sales on.
                    editionKey: distId,
                    setName: title,
                    tier,
                    askPrice: Number.isFinite(livePrice as number) ? (livePrice as number) : null,
                    fmv: Number.isFinite(livePrice as number) ? (livePrice as number) : null,
                    buyUrl,
                  }}
                  style={{
                    display: "inline-block",
                    padding: "8px 16px",
                    background: "var(--rpc-red-fill)",
                    color: "#fff", // brand-exception: white text on the red fill (stays white in both themes)
                    fontFamily: "var(--font-display)",
                    fontWeight: 700,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    fontSize: 12,
                    borderRadius: 4,
                    textDecoration: "none",
                  }}
                >
                  {buyCtaLabel}
                </TrackedOutboundLink>
              ) : null}
              {dapperPackUrl ? (
                <TrackedOutboundLink
                  href={dapperPackUrl}
                  payload={{
                    surface: "pack_dist",
                    collection,
                    linkKind: "pack",
                    destination: "dapper_market_packs",
                    editionKey: distId,
                    setName: title,
                    tier,
                    fmv: null,
                    buyUrl: dapperPackUrl,
                  }}
                  style={{
                    display: "inline-block",
                    padding: "8px 16px",
                    background: "transparent",
                    color: "var(--rpc-text-primary)",
                    fontFamily: "var(--font-display)",
                    fontWeight: 700,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    fontSize: 12,
                    borderRadius: 4,
                    border: "1px solid var(--rpc-border-hover)",
                    textDecoration: "none",
                  }}
                >
                  Buy on Dapper →
                </TrackedOutboundLink>
              ) : null}
              <PackShareButton url={`${BASE_URL}/${collection}/pack/dist/${encodeURIComponent(distId)}`} />
              {/* 2026-11-12 (Trevor): the rip simulator is reached ONLY from here — every
                  pack click elsewhere opens this page. It samples the drop pool, so a
                  box / case (packs, not Moments) or a pool-less pack gets no link. */}
              {hasPoolFromBundle && collectionHasDropPool(collection) && !containerContents && (
                <Link
                  href={`/${collection}/packs/simulator/${encodeURIComponent(distId)}`}
                  prefetch={false}
                  data-testid="pack-simulator-link"
                  style={{
                    display: "inline-block",
                    padding: "8px 16px",
                    background: "transparent",
                    color: "var(--rpc-text-primary)",
                    fontFamily: "var(--font-display)",
                    fontWeight: 700,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    fontSize: 12,
                    borderRadius: 4,
                    border: "1px solid var(--rpc-border-hover)",
                    textDecoration: "none",
                  }}
                >
                  Simulate a rip
                </Link>
              )}
              <Link
                href={`/${collection}/packs`}
                style={{
                  display: "inline-block",
                  padding: "8px 16px",
                  background: "transparent",
                  color: "var(--rpc-text-secondary)",
                  fontFamily: "var(--font-display)",
                  fontWeight: 700,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                  fontSize: 12,
                  borderRadius: 4,
                  border: "1px solid var(--rpc-border-hover)",
                  textDecoration: "none",
                }}
              >
                ← All packs
              </Link>
            </div>
          </div>
        </div>
      </section>

      {askBookFrozen && (
        <p
          role="status"
          style={{
            margin: 0,
            padding: "10px 12px",
            border: "1px solid var(--rpc-red)",
            borderRadius: 6,
            fontSize: 13,
            lineHeight: 1.45,
            color: "var(--rpc-text-primary)",
          }}
        >
          <strong>The secondary ask below may be out of date.</strong> Dapper&apos;s pack listing feed
          hasn&apos;t changed{book.lastChangedAt ? <> since <FreshnessStamp iso={book.lastChangedAt} /></> : null}
          {book.chainSalesSince != null ? <>, while {book.chainSalesSince.toLocaleString("en-US")} packs have sold on chain</> : null}
          . This pack may no longer be listed at that price — check the listing before you buy.
        </p>
      )}
      {/* ── Value still sealed (headline: EV vs pack price) ──────────────── */}
      {/* Vaultopolis-style one-liner: the expected pull value still inside an
          unopened pack (Gross EV) framed against the live pack price. Reuses the
          same colored-verdict + survivor-bias gating as the KPI grid below, so a
          low-coverage / mostly-opened pack reads neutral with the caveat rather
          than over-claiming. Suppressed on reward/holding/no-anchor/no-pool packs. */}
      {showPriceVerdict && !evSurvivorBiased && grossEv !== null && secondaryAskAnchor !== null && secondaryAskAnchor > 0 && hasDropPool && (() => {
        const pctVsPrice = (grossEv / secondaryAskAnchor - 1) * 100
        const above = pctVsPrice >= 0
        const accent = showColoredVerdict
          ? (above ? "rgb(110,231,183)" : "rgb(248,113,113)")
          : "var(--rpc-text-primary)"
        const pctLabel = Math.abs(pctVsPrice) >= 1 ? `${Math.round(Math.abs(pctVsPrice))}` : Math.abs(pctVsPrice).toFixed(1)
        return (
          <section
            style={{
              background: "var(--rpc-surface)",
              border: "1px solid var(--rpc-border-subtle)",
              borderLeft: `3px solid ${accent}`,
              borderRadius: 6,
              padding: "12px 16px",
              display: "flex",
              flexWrap: "wrap",
              alignItems: "baseline",
              gap: "4px 12px",
            }}
          >
            <span
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: 10,
                letterSpacing: "0.18em",
                textTransform: "uppercase",
                color: "var(--rpc-text-muted)",
              }}
            >
              Value still sealed
            </span>
            <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, color: accentText(accent) }}>
              ≈ {fmtUsd(grossEv)}
              <span style={{ fontSize: 12, fontWeight: 600, color: "var(--rpc-text-muted)" }}>/{containerUnit ?? "pack"}</span>
            </span>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: accentText(accent) }}>
              {above ? "▲" : "▼"} {pctLabel}% {above ? "above" : "below"} the {fmtUsd(secondaryAskAnchor)} secondary ask
            </span>
            {coverageCaveat ? (
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
                · {coverageCaveat}
              </span>
            ) : null}
            {/* Typical Pull framing — a typical pull is worth ~the median moment,
                well below the grail-inflated mean on lottery-shaped packs. */}
            {showTypicalPull && (
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)", width: "100%" }}>
                Typical pull ≈ {fmtUsd(typicalEv)}
                {isLotteryShaped
                  ? ` · grail premium ${fmtUsd(grailPremium)} (lottery-shaped)`
                  : grailPremiumComparable
                    ? " · value evenly spread"
                    : ""}
              </span>
            )}
          </section>
        )
      })()}

      {/* ── EV anchor summary ────────────────────────────────────────────── */}
      {evAnchorSummary && (
        <section
          style={{
            background: "var(--rpc-surface)",
            border: "1px solid var(--rpc-border-subtle)",
            borderRadius: 6,
            padding: "10px 14px",
            fontFamily: "var(--font-mono)",
            fontSize: 11,
            color: isRewardPack || secondaryAskAnchor == null ? "var(--rpc-text-secondary)" : "var(--rpc-text-secondary)",
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          {showPriceVerdict && (
            <span
              aria-hidden="true"
              style={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                background: "var(--rpc-red)",
                flexShrink: 0,
                display: "inline-block",
              }}
            />
          )}
          <span>{evAnchorSummary}</span>
        </section>
      )}

      {/* ── Pack Sniper (2026-12-21): the standalone board folded into the pack
          page — this pack's live ask vs EV and the best-value listed packs now.
          Client-fetched so ISR never bakes a "live" ask or caches a failed read
          (components/packs/PackPageSniper.tsx). Only where the collection has a
          live sealed-pack book (the registry's "pack-sniper" page). ── */}
      {isSupportedPackCollection(collection) && collectionHasPage(collection, "pack-sniper") && <PackPageSniper collection={collection} distId={distId} />}

      {/* ── Streamed group (P3): observed lifecycle · EV reality check · what
          drives the remaining EV · sealed-pack resale. Fetched off the shell
          critical path so the connection burst staggers and a slow section
          degrades to nothing instead of timing out the whole page. ── */}
      <Suspense fallback={null}>
        <PackStreamedTop
          collection={collection}
          distId={distId}
          title={merged.title}
          authoritativeDepletionPct={collection === "nfl-all-day" ? num(correctedEv?.opened_pct_of_minted) : null}
        />
      </Suspense>

      {/* ── KPI grid ─────────────────────────────────────────────────────── */}
      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 }}>
        <DualPriceKpi
          primaryPrice={primaryPrice}
          secondaryAsk={secondaryAsk}
          priceSource={priceSource}
          primaryAvailable={primaryAvailable}
          secondaryAvailable={secondaryAvailable}
          fallbackPrice={displayLivePrice}
          retailPrice={displayRetailPrice}
        />
        <KpiCell
          label="Actual EV"
          value={isSentinelEv || isHoldingPack || evSurvivorBiased ? "—" : fmtUsd(grossEv)}
          sub={isHoldingPack ? "Holding pack — not a consumer pack" : isSentinelEv ? "awaiting pool data" : rewardNoAsk ? "No standalone retail — no secondary-ask verdict" : evSurvivorBiased ? `≈ ${fmtUsd(grossEv)} ceiling · ${coverageCaveat ?? `pool ${poolDepletionPct != null ? Math.round(poolDepletionPct) + "% depleted" : "heavily depleted"} — survivor-biased`}` : secondaryAskAnchor == null ? "Mean pull value · no live secondary ask" : coverageCaveat ? (packEv !== null ? `Net ${packEv >= 0 ? "+" : "−"}${fmtUsd(Math.abs(packEv))} vs ask · ${coverageCaveat}` : coverageCaveat) : packEv !== null ? `Mean pull · Net ${packEv >= 0 ? "+" : "−"}${fmtUsd(Math.abs(packEv))} vs ask${packEv > 0 && askHeavy != null ? ` · ${askHeavy}% from asks on never-sold Moments` : ""}` : undefined}
          color={isSentinelEv || isHoldingPack || evSurvivorBiased || !showColoredVerdict || packEv === null ? undefined : packEv >= 0 ? accentText("rgb(110,231,183)") : accentText("rgb(248,113,113)")}
        />
        {/* Typical Pull EV (2026-07-16) — the value of a typical pull (weighted
            MEDIAN moment × slots), sitting near the common floor. Actual EV (mean)
            overstates lottery-shaped packs where a rare grail is the jackpot; this
            is what most pulls are actually worth. Rendered wherever the pool gives
            us a real median (typical_ev NOT NULL) — including NFL All Day, where
            it used to be suppressed by the corrected-EV override. */}
        {showTypicalPull && (
          <KpiCell
            label="Typical Pull"
            value={fmtUsd(typicalEv)}
            sub={
              isLotteryShaped
                ? `Grail premium ${fmtUsd(grailPremium)} — lottery-shaped`
                : grailPremium != null && grailPremium > 0
                  ? `Grail premium ${fmtUsd(grailPremium)} — value evenly spread`
                  : grailPremiumComparable
                    ? "Median pull ≈ Actual EV — value evenly spread"
                    : "Weighted-median pull value"
            }
          />
        )}
        <KpiCell
          label="Value ratio"
          value={!showPriceVerdict || valueRatio === null || evSurvivorBiased ? "—" : `${valueRatio.toFixed(2)}x`}
          sub={isHoldingPack ? "Holding pack — n/a" : rewardNoAsk ? "No retail price — n/a" : evSurvivorBiased ? (coverageCaveat ?? "survivor-biased — not meaningful") : priceSource === "none" ? undefined : coverageCaveat ? (evMargin === null ? coverageCaveat : `${fmtPct(evMargin)} margin · ${coverageCaveat}`) : evMargin === null ? undefined : `${fmtPct(evMargin)} margin`}
          color={evSurvivorBiased || !showColoredVerdict || valueRatio === null ? undefined : valueRatio >= 1 ? accentText("rgb(110,231,183)") : accentText("rgb(248,113,113)")}
        />
        <KpiCell
          label="FMV coverage"
          value={fmvCoverage === null ? "—" : `${fmvCoverage}%`}
          sub={editionCount === null ? undefined : `${editionCount} ${editionCount === 1 ? "edition" : "editions"}`}
        />
        {/* F4 (2026-07-02): reward/quest packs (retail=0) mint-on-demand, so their
            total_minted / total_opened / total_pack_count counters are dead-by-design
            (packs_opened runs ~6× the "minted" figure — e.g. dist 7800: 21k opened vs
            3,240 "minted"). The packs-opened Depletion and "Packs remaining / of N
            minted" KPIs read those dead counters and contradict the honest Observed
            pack lifecycle strip right below. Suppress them for reward packs rather than
            surface a wrong denominator (see [[pack-ev-view-dataquality-footguns]]). */}
        {displayDepletionPct !== null && !isRewardPack && (
          <KpiCell
            label="Depletion"
            value={`${displayDepletionPct.toFixed(displayDepletionPct >= 10 ? 0 : 1)}%`}
            sub={withAsOf(collection === "nfl-all-day" ? "of all minted packs" : tierCountsUpdatedAt ? "pool" : merged.ev_depletion_pct === null ? null : `Pool ${merged.ev_depletion_pct}%`, depletionAsOf) ?? undefined}
          />
        )}
        {!isRewardPack && (
          <KpiCell
            label="Packs remaining"
            value={fmtCount(effectiveUnopened)}
            sub={
              unsoldAtCloseLabel(collection, distMetadata as Record<string, unknown> | null, effectiveUnopened) ??
              (effectiveUnopened === null ? observedOpensFloorLabel(tierCountsContradicted, merged.observed_packs_opened) : null) ??
              withAsOf(effectiveTotalMinted !== null ? `of ${fmtCount(effectiveTotalMinted)} minted` : null, packsRemainingAsOf) ??
              undefined
            }
          />
        )}
      </section>

      {/* ── AllDay corrected-EV provenance ─────────────────────────────────── */}
      {/* 2026-10-18 (Trevor): no user-facing pricing confidence. The
          low_confidence_ev "⚠ Rough estimate" badge and warning tint are gone;
          the FACT behind it (share of value resting on sparse/missing sales)
          stays as a plain basis disclosure. */}
      {evWithheld && (
        <div
          data-testid="ev-withheld-note"
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 11,
            lineHeight: 1.5,
            padding: "10px 12px",
            borderRadius: 8,
            border: "1px solid var(--rpc-border)",
            background: "var(--rpc-surface)",
            color: "var(--rpc-text-secondary)",
          }}
        >
          No EV for this drop: our estimate doesn&apos;t match what its opened packs have paid.
        </div>
      )}
      {useCorrectedEv && (
        <div
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 11,
            lineHeight: 1.5,
            padding: "10px 12px",
            borderRadius: 8,
            border: "1px solid var(--rpc-border)",
            background: "var(--rpc-surface)",
            color: "var(--rpc-text-secondary)",
          }}
        >
          {correctedEv!.ev_method === "copies_left" ? (
            <>EV counts the copies of each Moment still inside unopened packs, each at its own FMV.</>
          ) : (
            <>
              EV is odds-corrected — tiers valued by median FMV and weighted by{" "}
              {correctedEv!.ev_method === "published_odds" ? "published pack odds" : "circulation share"}
              {" "}(a robust cross-check of the headline supply-weighted EV, resistant to per-edition FMV outliers).
            </>
          )}
          {correctedEv!.low_confidence_ev && (() => {
            const stale = num(correctedEv!.stale_value_share_pct)
            return stale !== null && stale > 0
              ? ` ~${Math.round(stale)}% of pack value rests on sparse or missing sales data.`
              : null
          })()}
        </div>
      )}

      {/* ── Disney Pinnacle drop-grain EV provenance (#157) ─────────────────── */}
      {usePinDrop && (
        <div
          data-testid="pinnacle-drop-ev-note"
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 11,
            lineHeight: 1.5,
            padding: "10px 12px",
            borderRadius: 8,
            border: "1px solid var(--rpc-border)",
            background: "var(--rpc-surface)",
            color: "var(--rpc-text-muted)",
          }}
        >
          {pinDrop!.drop_title && (pinDrop!.drop_pools ?? 0) >= 2
            ? <>This is one of {pinDrop!.drop_pools} pools that make up {pinDrop!.drop_title}, sold as one pack — a buyer draws from all of them, so the EV shown is the pack&apos;s, weighted by each pool&apos;s number of packs{pinDrop!.pool_share_pct != null ? <> (this pool is {num(pinDrop!.pool_share_pct)}% of them{num(pinDrop!.pool_gross_ev) != null ? <>; on its own it would be {fmtUsd(num(pinDrop!.pool_gross_ev))}</> : null})</> : null}.</>
            : <>EV weights each pin by the odds Disney Pinnacle published for this pack, or by its supply where it published none, valued at its median FMV.</>}
          {num(pinDrop!.ask_value_share_pct) != null && num(pinDrop!.ask_value_share_pct)! >= 50 && (
            <> {Math.round(num(pinDrop!.ask_value_share_pct)!)}% of it rests on asking prices for pins that have barely traded{num(pinDrop!.sales_backed_ev) != null ? (num(pinDrop!.sales_backed_ev) === 0 ? <>; none of it is backed by sales</> : <>; {fmtUsd(num(pinDrop!.sales_backed_ev))} is backed by sales</>) : null}.</>
          )}
        </div>
      )}

      {/* ── Packs Content Remaining (Item 1 — TS-style donut + tier bars) ── */}
      {/* F4: null the packs-unopened ring inputs for reward packs — its
          unopened/minted denominator is the dead-by-design counter. The tier
          bars use live pool data (remaining/original by tier) and stay. */}
      <PacksContentRemaining
        unopened={isRewardPack ? null : effectiveUnopened}
        totalMinted={isRewardPack ? null : effectiveTotalMinted}
        remainingByTier={remainingByTier}
        originalByTier={originalByTier}
        updatedAt={tierCountsUpdatedAt}
        hasDropPool={hasDropPool}
        tierAccent={tierAccent}
        // The tier maps' OWN pack counts (same payload, same stamp) — never the
        // ring's effective* figures, which may come from another counter.
        tierUnopened={isRewardPack ? null : metaTotalUnopened}
        tierTotalPacks={isRewardPack ? null : metaTotalPackCount}
        // Pack-chase alerts exist only for Top Shot (Atlas per-tier counts); the
        // route refuses a dist with no live counts, so no other gate is needed.
        chaseWatchDistId={collection === "nba-top-shot" && !isRewardPack ? distId : null}
      />

      {/* ── Pull odds by tier (PACKVIZ 2b) ───────────────────────────────── */}
      <TierOddsPanel
        remainingByTier={remainingByTier}
        originalByTier={originalByTier}
        slots={oddsSlots}
        updatedAt={tierCountsUpdatedAt}
        hasDropPool={hasDropPool}
      />

      {/* ── Top pulls hero strip (PACKVIZ-GRID 2a) ───────────────────────── */}
      {heroEditions.length > 0 && <PackHeroStrip collection={collection} editions={heroEditions} />}

      {/* ── What's Inside (2026-07-25: MOVED OUT of the streamed group) ────
          This grid used to sit inside the bottom <Suspense>, and in production it
          never appeared: the server rendered it correctly and shipped it in the
          tail of the response (verified — the hidden `<div id="S:1">` payload and
          the trailing `$RC("B:1","S:1")` script are both present, in ~1.1 s), but
          the browser never performed the swap, so the page sat on
          the loading skeleton forever, with the real markup sitting inert inside
          `div[hidden]`. A watchdog inside the fallback cannot rescue it either:
          React does not hydrate the fallback of a dehydrated Suspense boundary
          (measured — the fallback <section> carries no React fiber keys while its
          siblings do), so no client code placed there ever runs.

          So the primary content no longer depends on that client-side completion
          step at all: it is read in the shell and ships visible in the initial
          HTML. This is affordable — `get_pack_contents` measured 67 ms for dist
          1599 and ≤731 ms across the 40 largest pools — and it does NOT re-create
          the pre-P3 pool fan-out, because the same read simply moved off the
          streamed group rather than being added (shell 1→2 reads, streamed
          group 4→3). ── */}
      <DegradedDataNotice summary={shellDegraded} />
      {containerContents && (
        <ContainerContentsSection
          collection={collection}
          contents={containerContents}
          unit={containerUnit ?? "box"}
          price={secondaryAskAnchor ?? retailPrice}
          priceLabel={secondaryAskAnchor != null ? "secondary ask" : "retail"}
        />
      )}
      <PackContentsSection
        collection={collection}
        distId={distId}
        contents={packContents}
        exhaustedTotal={exhaustedCount}
        fmvCoverage={fmvCoverage}
        editionCount={editionCount}
      />
      {collection === "disney-pinnacle" && pinnaclePinsRes.ok && pinnaclePinsRes.rows.length > 0 && (
        <PinnacleDistPinsSection pins={pinnaclePinsRes.rows} listed={pinnacleDistListed} />
      )}

      {/* ── Streamed group (P3): sales history · top pulls. Genuinely
          supplementary, so `fallback={null}` — same choice as PackStreamedTop.
          A skeleton here is what produced the permanent spinner above; absent is
          honest, an eternal "Loading…" is not. ── */}
      <Suspense fallback={null}>
        <PackStreamedBottom
          collectionId={coll.id}
          distId={distId}
          collection={collection}
          editionCount={editionCount}
          slots={merged.slots ?? null}
          snapshottedAt={snapshottedAt}
        />
      </Suspense>
    </div>
  )
}

// ── Tiny presentational helpers ────────────────────────────────────────────

function KpiCell({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div
      style={{
        background: "var(--rpc-surface)",
        border: "1px solid var(--rpc-border-subtle)",
        borderRadius: 6,
        padding: 12,
      }}
    >
      <div
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: 9,
          letterSpacing: "0.18em",
          textTransform: "uppercase",
          color: "var(--rpc-text-muted)",
        }}
      >
        {label}
      </div>
      <div
        style={{
          fontFamily: "var(--font-display)",
          fontWeight: 800,
          fontSize: 22,
          letterSpacing: "0.02em",
          color: color ?? "var(--rpc-text-primary)",
          marginTop: 4,
        }}
      >
        {value}
      </div>
      {sub ? (
        <div
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 10,
            color: "var(--rpc-text-muted)",
            marginTop: 2,
          }}
        >
          {sub}
        </div>
      ) : null}
    </div>
  )
}

function DualPriceKpi({
  primaryPrice,
  secondaryAsk,
  priceSource,
  primaryAvailable,
  secondaryAvailable,
  fallbackPrice,
  retailPrice,
}: {
  primaryPrice: number | null
  secondaryAsk: number | null
  priceSource: "primary" | "secondary" | "min" | "none" | null
  primaryAvailable: boolean
  secondaryAvailable: boolean
  fallbackPrice: number | null
  retailPrice: number | null
}) {
  // Derivation extracted to @/lib/pack-dist-odds (unit-tested there).
  const { legacy, primaryLive, secondaryLive, primaryAnchor, secondaryAnchor } = deriveDualPrice({
    primaryPrice,
    secondaryAsk,
    priceSource,
    primaryAvailable,
    secondaryAvailable,
  })

  // Legacy fallback: when the EV cron hasn't populated the new columns,
  // render the single-line "Pack price" KPI as before.
  if (legacy) {
    // 0 / null is "no price", not $0.00 (legacyPackPriceIsKnown, unit-tested in lib).
    if (!legacyPackPriceIsKnown(fallbackPrice)) {
      return <KpiCell label="Pack price" value="—" sub="No retail price" />
    }
    return (
      <KpiCell
        label="Pack price"
        value={fmtUsd(fallbackPrice)}
        sub={retailPrice !== null && fallbackPrice !== null && retailPrice !== fallbackPrice ? `Retail ${fmtUsd(retailPrice)}` : undefined}
      />
    )
  }

  const Row = ({
    label,
    value,
    anchor,
    muted,
  }: {
    label: string
    value: string
    anchor: boolean
    muted: boolean
  }) => (
    <div style={{ display: "flex", alignItems: "baseline", gap: 6, lineHeight: 1.25 }}>
      <span
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: 9,
          letterSpacing: "0.16em",
          textTransform: "uppercase",
          color: "var(--rpc-text-muted)",
          minWidth: 64,
          display: "inline-block",
        }}
      >
        {label}
      </span>
      <span
        style={{
          fontFamily: "var(--font-display)",
          fontWeight: anchor ? 800 : 600,
          fontSize: 18,
          letterSpacing: "0.02em",
          fontVariantNumeric: "tabular-nums",
          color: anchor ? "var(--rpc-red-text)" : muted ? "var(--rpc-text-muted)" : "var(--rpc-text-primary)",
        }}
      >
        {value}
      </span>
      {anchor && (
        <span
          aria-hidden="true"
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: "var(--rpc-red)",
            display: "inline-block",
            flexShrink: 0,
          }}
        />
      )}
    </div>
  )

  return (
    <div
      style={{
        background: "var(--rpc-surface)",
        border: "1px solid var(--rpc-border-subtle)",
        borderRadius: 6,
        padding: 12,
      }}
    >
      <div
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: 9,
          letterSpacing: "0.18em",
          textTransform: "uppercase",
          color: "var(--rpc-text-muted)",
          marginBottom: 6,
        }}
      >
        Pack price
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <Row
          label="Primary"
          value={primaryLive ? fmtUsd(primaryPrice) : "SOLD OUT"}
          anchor={primaryAnchor && primaryLive}
          muted={!primaryLive}
        />
        <Row
          label="Secondary"
          value={secondaryLive ? fmtUsd(secondaryAsk) : "—"}
          anchor={secondaryAnchor && secondaryLive}
          muted={!secondaryLive}
        />
      </div>
    </div>
  )
}

function Th({ children, align = "left" }: { children: React.ReactNode; align?: "left" | "right" }) {
  return (
    <th scope="col"
      style={{
        textAlign: align,
        padding: "8px 10px",
        fontSize: 9,
        letterSpacing: "0.15em",
        textTransform: "uppercase",
        color: "var(--rpc-text-muted)",
        fontWeight: 700,
      }}
    >
      {children}
    </th>
  )
}

function Td({ children, align = "left", color }: { children: React.ReactNode; align?: "left" | "right"; color?: string }) {
  return (
    <td
      style={{
        textAlign: align,
        padding: "8px 10px",
        color: color ?? "var(--rpc-text-primary)",
      }}
    >
      {children}
    </td>
  )
}

// ── Top pulls hero strip (PACKVIZ-GRID 2a) ──────────────────────────────────
// The "what am I chasing" view: the 5 highest-FMV pullable editions, bigger
// art + FMV + hit% chip, in a horizontally-scrolling strip above the grid.

function PackHeroStrip({ collection, editions }: { collection: string; editions: HeroEdition[] }) {
  return (
    <section id="top-chases" data-jump-section="Top chases"
      style={{
        background: "var(--rpc-surface)",
        border: "1px solid var(--rpc-border-subtle)",
        borderRadius: 8,
        padding: 18,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 12 }}>
        <h2
          style={{
            margin: 0,
            fontFamily: "var(--font-display)",
            fontWeight: 800,
            fontSize: 18,
            letterSpacing: "0.06em",
            color: "var(--rpc-text-primary)",
            textTransform: "uppercase",
          }}
        >
          Top chases
        </h2>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
          highest-FMV pulls in this pack
        </span>
      </div>
      <div style={{ display: "flex", gap: 10, overflowX: "auto", paddingBottom: 4 }}>
        {editions.map((e, i) => {
          const chip = tierChip(String(e.tier ?? "common"))
          const hitPct = e.hit_probability != null && Number.isFinite(e.hit_probability)
            ? fmtChancePct(e.hit_probability)
            : null
          const inner = (
            <>
              <div
                style={{
                  width: "100%",
                  aspectRatio: "1 / 1",
                  borderRadius: 4,
                  overflow: "hidden",
                  background: "rgba(0,0,0,0.4)",
                  marginBottom: 8,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {tsTileImg(collection, e.rep_nft_id, e.thumbnail_url) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={tsTileImg(collection, e.rep_nft_id, e.thumbnail_url) as string}
                    alt={momentSubjectName(e.player_name, e.team_name, e.set_name)}
                    loading={i < 5 ? "eager" : "lazy"}
                    decoding="async"
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                  />
                ) : (
                  <span style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--rpc-surface)", fontFamily: "var(--font-mono)", fontSize: 9, color: "var(--rpc-text-muted)" }}>No image</span>
                )}
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 4, flexWrap: "wrap" }}>
                <span
                  style={{
                    display: "inline-block",
                    padding: "1px 6px",
                    borderRadius: 3,
                    fontSize: 9,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    fontWeight: 700,
                    color: accentText(chip.color),
                    background: chip.background,
                    border: chip.border,
                  }}
                >
                  {String(e.tier ?? "—").charAt(0).toUpperCase() + String(e.tier ?? "").slice(1).toLowerCase()}
                </span>
                {hitPct && (
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: 9, color: "var(--rpc-text-muted)" }}>
                    Hit {hitPct}
                  </span>
                )}
              </div>
              <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 13, color: "var(--rpc-text-primary)", lineHeight: 1.15 }}>
                {momentSubjectName(e.player_name, e.team_name, e.set_name)}
              </div>
              {e.set_name && (
                <div style={{ fontFamily: "var(--font-mono)", fontSize: 9, color: "var(--rpc-text-muted)", marginTop: 1 }}>
                  {e.set_name}
                </div>
              )}
              <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 16, color: "var(--rpc-red-text)", marginTop: 4 }}>
                {fmtUsd(e.fmv_usd)}
              </div>
            </>
          )
          const cardStyleStrip: React.CSSProperties = {
            flex: "0 0 auto",
            width: 150,
            textDecoration: "none",
            color: "inherit",
            background: "var(--rpc-surface-raised)",
            border: "1px solid var(--rpc-border-subtle)",
            borderRadius: 6,
            padding: 10,
          }
          return e.route_slug ? (
            <Link key={e.route_slug + i} href={`/${collection}/edition/${encodeURIComponent(e.route_slug)}`} style={cardStyleStrip}>
              {inner}
            </Link>
          ) : (
            <div key={i} style={cardStyleStrip}>{inner}</div>
          )
        })}
      </div>
    </section>
  )
}

// ── Pull odds by tier (PACKVIZ 2b) ──────────────────────────────────────────
// Top Shot's own pack pages lead with per-tier hit chances; RPC now has the data
// (compute-topshot-pack-ev v20 persists remaining/original counts-by-tier into
// pack_distributions.metadata). Renders only when those counts are present, so it
// fills in per pack as the v20 EV sweep reaches it.

// TIER_RARITY_ORDER + pull-odds math extracted to @/lib/pack-dist-odds (unit-tested there).

// relTimeShort extracted to @/lib/pack-dist-format (imported below).

// `poolRemaining` is the total number of remaining POOL ENTRIES (Σ over tiers
// of remaining_by_tier), NOT packs-remaining. Dividing by packs-remaining was
// the Pack 1a bug (Common showed 596% = 328 entries / 55 packs).
// packOddsLabel extracted to @/lib/pack-dist-format (imported below).

function TierOddsPanel({
  remainingByTier,
  originalByTier,
  slots,
  updatedAt,
  hasDropPool,
}: {
  remainingByTier: Record<string, number> | null
  originalByTier: Record<string, number> | null
  slots: number | null
  updatedAt: string | null
  hasDropPool: boolean
}) {
  if (!remainingByTier || !originalByTier) return null
  // 1b — On no-pool packs the v20 metadata writes pack-count-by-tier here, not
  // pool entries, so the percentages and odds would be fabricated. Only render
  // when there's a real indexed drop pool; the Top-Pulls empty state covers
  // the rest.
  if (!hasDropPool) return null
  // 1a — denominator is the remaining POOL ENTRIES across all tiers.
  const poolRemaining = sumPoolRemaining(remainingByTier)
  const tiers = orderedTiersWithSupply(originalByTier)
  if (tiers.length === 0) return null

  return (
    <section id="odds" data-jump-section="Odds"
      style={{
        background: "var(--rpc-surface)",
        border: "1px solid var(--rpc-border-subtle)",
        borderRadius: 8,
        padding: 18,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 10 }}>
        <h2
          style={{
            margin: 0,
            fontFamily: "var(--font-display)",
            fontWeight: 800,
            fontSize: 18,
            letterSpacing: "0.06em",
            color: "var(--rpc-text-primary)",
            textTransform: "uppercase",
          }}
        >
          Pull odds by tier
        </h2>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
          {withAsOf(slots && slots > 0 ? `${slots} ${slots === 1 ? "slot" : "slots"}/pack` : "per pack", updatedAt)}
        </span>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
          <thead>
            <tr style={{ borderBottom: "1px solid var(--rpc-border-subtle)" }}>
              <Th>Tier</Th>
              <Th align="right">Remaining</Th>
              <Th align="right">% of pool</Th>
              <Th align="right">Odds / pack</Th>
            </tr>
          </thead>
          <tbody>
            {tiers.map((t) => {
              const remaining = Number(remainingByTier[t] ?? 0)
              const original = Number(originalByTier[t] ?? 0)
              const chip = tierChip(t)
              return (
                <tr key={t} style={{ borderBottom: "1px solid var(--rpc-border-subtle)" }}>
                  <Td>
                    <span
                      style={{
                        display: "inline-block",
                        padding: "2px 8px",
                        borderRadius: 4,
                        fontSize: 10,
                        letterSpacing: "0.06em",
                        textTransform: "uppercase",
                        fontWeight: 700,
                        color: accentText(chip.color),
                        background: chip.background,
                        border: chip.border,
                      }}
                    >
                      {t.charAt(0).toUpperCase() + t.slice(1)}
                    </span>
                  </Td>
                  <Td align="right" color="var(--rpc-text-primary)">
                    {remaining.toLocaleString("en-US")} <span style={{ color: "var(--rpc-text-muted)" }}>/ {original.toLocaleString("en-US")}</span>
                  </Td>
                  <Td align="right" color="var(--rpc-text-secondary)">
                    {pctOfPoolLabel(remaining, poolRemaining)}
                  </Td>
                  <Td align="right" color={remaining > 0 ? "var(--rpc-text-primary)" : "var(--rpc-text-muted)"}>
                    {packOddsLabel(remaining, poolRemaining, slots)}
                  </Td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div style={{ marginTop: 10, fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
        Odds/pack ≈ chance of at least one card of that tier across {slots === 1 ? "the 1 slot" : `${slots && slots > 0 ? slots : "the"} slots`}, from the remaining pool. Approximate (assumes independent slots).
      </div>
    </section>
  )
}

// ── Packs Content Remaining (Item 1) ────────────────────────────────────────
// Top Shot's drop pages lead with a "Packs Content Remaining" module: a ring of
// packs still sealed + per-tier remaining bars. RPC now has the same data
// (compute-topshot-pack-ev v20 persists remaining/original counts-by-tier +
// total_unopened/total_pack_count into pack_distributions.metadata). Renders
// only when there's a real indexed drop pool AND at least one of the two data
// sources (packs ring / tier bars) is present — never fabricates bars on a
// no-pool pack (same gate as TierOddsPanel, Pack 1b).

function PacksContentRemaining({
  unopened,
  totalMinted,
  remainingByTier,
  originalByTier,
  updatedAt,
  hasDropPool,
  tierAccent,
  tierUnopened = null,
  tierTotalPacks = null,
  chaseWatchDistId = null,
}: {
  unopened: number | null
  totalMinted: number | null
  remainingByTier: Record<string, number> | null
  originalByTier: Record<string, number> | null
  updatedAt: string | null
  hasDropPool: boolean
  tierAccent: string
  tierUnopened?: number | null
  tierTotalPacks?: number | null
  chaseWatchDistId?: string | null
}) {
  if (!hasDropPool) return null
  const hasRing = totalMinted != null && totalMinted > 0 && unopened != null
  const hasBars = !!remainingByTier && !!originalByTier
  if (!hasRing && !hasBars) return null

  // Donut: fraction of minted packs still sealed. conic-gradient ring with a
  // hollow center label, no chart lib (the artifact-brand-CSS pattern).
  const unopenedPct = hasRing ? Math.max(0, Math.min(100, (unopened! / totalMinted!) * 100)) : null
  const ring = unopenedPct != null
    ? `conic-gradient(${tierAccent} 0 ${unopenedPct}%, var(--rpc-surface-hover) ${unopenedPct}% 100%)`
    : undefined

  const tiers = hasBars ? orderedTiersWithSupply(originalByTier!) : []

  return (
    <section id="remaining" data-jump-section="Remaining"
      style={{
        background: "var(--rpc-surface)",
        border: "1px solid var(--rpc-border-subtle)",
        borderRadius: 8,
        padding: 18,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 14 }}>
        <h2
          style={{
            margin: 0,
            fontFamily: "var(--font-display)",
            fontWeight: 800,
            fontSize: 18,
            letterSpacing: "0.06em",
            color: "var(--rpc-text-primary)",
            textTransform: "uppercase",
          }}
        >
          Packs Content Remaining
        </h2>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
          {/* ⚠ "live pool" was an unverified freshness claim and this very span
              rendered it beside a 15-day age ("live pool · as of 15d ago") — the
              tier counts behind it are newest 2026-08-28, with zero of 823 Top
              Shot dists fresher than a week. The noun stays, the adjective goes. */}
          {withAsOf("pool", updatedAt)}
        </span>
      </div>

      <div style={{ display: "flex", gap: 24, flexWrap: "wrap", alignItems: "center" }}>
        {ring && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, flex: "0 0 auto" }}>
            <div
              style={{
                position: "relative",
                width: 132,
                height: 132,
                borderRadius: "50%",
                background: ring,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <div
                style={{
                  width: 92,
                  height: 92,
                  borderRadius: "50%",
                  background: "var(--rpc-surface)",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 2,
                }}
              >
                <span style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 24, color: "var(--rpc-text-primary)", lineHeight: 1 }}>
                  {unopenedPct!.toFixed(unopenedPct! >= 10 ? 0 : 1)}%
                </span>
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 8, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>
                  sealed
                </span>
              </div>
            </div>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)" }}>
              {fmtCount(unopened)} / {fmtCount(totalMinted)} packs
            </span>
          </div>
        )}

        {tiers.length > 0 && (
          <div style={{ flex: "1 1 280px", minWidth: 240, display: "flex", flexDirection: "column", gap: 10 }}>
            {tiers.map((t) => {
              const remaining = Number(remainingByTier![t] ?? 0)
              const original = Number(originalByTier![t] ?? 0)
              const pct = original > 0 ? Math.max(0, Math.min(100, (remaining / original) * 100)) : 0
              const chip = tierChip(t)
              return (
                <div key={t}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 3 }}>
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: accentText(chip.color), letterSpacing: "0.04em", textTransform: "uppercase", fontWeight: 700 }}>
                      {t.charAt(0).toUpperCase() + t.slice(1)}
                    </span>
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)" }}>
                      {remaining.toLocaleString("en-US")} <span style={{ color: "var(--rpc-text-muted)" }}>/ {original.toLocaleString("en-US")} ({pct.toFixed(pct >= 10 ? 0 : 1)}%)</span>
                    </span>
                  </div>
                  <div style={{ height: 8, borderRadius: 4, background: "var(--rpc-surface-hover)", overflow: "hidden" }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: chip.color, borderRadius: 4 }} />
                  </div>
                  {(() => {
                    // Density today vs launch (lib/packs/chase-odds.ts): an average
                    // per 100 sealed packs, never a per-pack chance. Only for the
                    // scarce tiers, where "is it richer than launch" is the question.
                    if (t !== "legendary" && t !== "ultimate" && t !== "rare") return null
                    const d = tierDensity(remaining, original, tierUnopened, tierTotalPacks)
                    if (!d) return null
                    return (
                      <div style={{ marginTop: 3, fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
                        {fmtPer100(d.per100Now)} per 100 sealed packs · launch {fmtPer100(d.per100Launch)}
                        {d.per100Now > 0 ? ` · ${fmtVsLaunch(d.vsLaunch)}` : ""}
                        {/* A sold-out tier never refills (remaining only falls), so a watch on it could never fire. */}
                        {chaseWatchDistId && remaining > 0 && (
                          <WatchChaseButton distId={chaseWatchDistId} tier={t} tierLabel={t.charAt(0).toUpperCase() + t.slice(1)} />
                        )}
                      </div>
                    )
                  })()}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}

// ── Pack Sales History (Item 2) ─────────────────────────────────────────────
// Top Purchases (highest price) + Recent Purchases (newest). Buyer renders as a
// short wallet linking to /share/<addr> via marketWalletHref() — the buyer's
// public Collection Card (holdings), the differentiator over Top Shot's own
// drop page where the buyer is a dead-end name. (/analytics/wallets/<addr> is a
// different surface — the Flowty loans view, loanWalletHref().) Coverage is
// partial (the dist bridge only links sales whose pack was later opened), so
// the module carries an explicit caption and an honest empty state.

// fmtSalePrice extracted to @/lib/pack-dist-format (imported below).

function ShortWallet({ address, name }: { address: string | null; name?: string | null }) {
  if (!address) return <span style={{ color: "var(--rpc-text-muted)" }}>—</span>
  const trunc = address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address
  return (
    <Link
      prefetch={false}
      // A pack buyer / seller is a MARKET context: the holdings card, not the
      // loan profile (lib/analytics/wallet-href.ts, 2026-10-25).
      href={marketWalletHref(address.toLowerCase())}
      title={name ? `${name} · ${address}` : address}
      style={{ color: "var(--rpc-text-primary)", textDecoration: "none", borderBottom: "1px dotted var(--rpc-border-hover)" }}
    >
      {name ? `@${name}` : trunc}
    </Link>
  )
}

function PackSalesTable({ title, rows, names }: { title: string; rows: PackSaleRow[]; names: Map<string, string> }) {
  return (
    <div style={{ flex: "1 1 320px", minWidth: 280 }}>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 9, letterSpacing: "0.18em", textTransform: "uppercase", color: "var(--rpc-text-muted)", marginBottom: 8 }}>
        {title}
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
          <thead>
            <tr style={{ borderBottom: "1px solid var(--rpc-border-subtle)" }}>
              <Th>Buyer</Th>
              <Th align="right">Sale price</Th>
              <Th align="right">When</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s, i) => (
              <tr key={`${s.tx_hash ?? i}-${title}`} style={{ borderBottom: "1px solid var(--rpc-border-subtle)" }}>
                <Td><ShortWallet address={s.buyer_address} name={s.buyer_address ? names.get(s.buyer_address.toLowerCase()) ?? null : null} /></Td>
                <Td align="right">{fmtSalePrice(s.sale_price)}</Td>
                <Td align="right" color="var(--rpc-text-secondary)">
                  <span title={s.sealed_at ? new Date(s.sealed_at).toLocaleString("en-US") : undefined}>{relTimeShort(s.sealed_at)}</span>
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function PackSalesHistory({ rows, names }: { rows: PackSaleRow[]; names: Map<string, string> }) {
  const top = rows.filter((r) => r.kind === "top")
  const recent = rows.filter((r) => r.kind === "recent")

  return (
    <section id="sales" data-jump-section="Sales"
      style={{
        background: "var(--rpc-surface)",
        border: "1px solid var(--rpc-border-subtle)",
        borderRadius: 8,
        padding: 18,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 4 }}>
        <h2
          style={{
            margin: 0,
            fontFamily: "var(--font-display)",
            fontWeight: 800,
            fontSize: 18,
            letterSpacing: "0.06em",
            color: "var(--rpc-text-primary)",
            textTransform: "uppercase",
          }}
        >
          Sales History
        </h2>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
          secondary pack sales
        </span>
      </div>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)", marginBottom: 14 }}>
        Traced via opened packs — partial coverage that grows over time. Buyer links open the wallet&apos;s full intelligence.
      </div>

      {rows.length === 0 ? (
        <div
          style={{
            padding: "12px 14px",
            border: "1px dashed var(--rpc-border)",
            borderRadius: 6,
            color: "var(--rpc-text-muted)",
            fontFamily: "var(--font-mono)",
            fontSize: 11,
          }}
        >
          No traced sales yet for this pack.
        </div>
      ) : (
        <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
          {top.length > 0 && <PackSalesTable title="Top purchases" rows={top} names={names} />}
          {recent.length > 0 && <PackSalesTable title="Recent purchases" rows={recent} names={names} />}
        </div>
      )}
    </section>
  )
}

// ── P3: streamed section groups ─────────────────────────────────────────────
// Fetched off the shell critical path (the shell renders from get_pack_detail_bundle
// alone). Grouped into two async components — one per DOM position — so the heavy
// queries never block first paint and a slow one degrades to nothing/skeleton
// instead of timing out the whole page under connection-pool pressure.

// The visual "What's Inside" grid, rendered in the SHELL (2026-07-25) so it is
// present and visible in the initial HTML instead of depending on a client-side
// Suspense completion that production demonstrably never performs.
//
// `contents === null` means the read FAILED and `[]` means the pool is genuinely
// unindexed — they get different copy. Collapsing both to "render nothing" is
// what previously deleted this whole panel silently whenever the RPC errored.
function PackContentsSection({
  collection,
  distId,
  contents,
  exhaustedTotal,
  fmvCoverage,
  editionCount,
}: {
  collection: string
  distId: string
  contents: EditionTile[] | null
  exhaustedTotal: number
  fmvCoverage: number | null
  editionCount: number | null
}) {
  if (contents === null) {
    return (
      <section style={{ ...CARD_STYLE, fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)" }}>
        Couldn&apos;t load this pack&apos;s contents. The rest of the page is accurate — only this
        panel is missing. Reload to try again.
      </section>
    )
  }
  if (contents.length === 0) return null

  // 2026-10-11: this section holds EditionsGridPaginated, whose tiles use the
  // theme tokens (dark text in light mode). On the always-dark CARD_STYLE they
  // rendered black on black, so this card is theme-aware like its contents.
  return (
    <section id="whats-inside" data-jump-section={"What's Inside"} style={{ ...CARD_STYLE, background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.06em", color: "var(--rpc-text-primary)", textTransform: "uppercase" }}>
          What&apos;s Inside
        </h2>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
          {fmvCoverage !== null && editionCount
            ? `FMV priced ${fmtCount(Math.round((fmvCoverage / 100) * editionCount))} of ${editionCount} (${fmvCoverage}%)`
            : editionCount ? `${editionCount} editions in pool` : "pullable editions"}
        </span>
      </div>
      <EditionsGridPaginated
        collectionUrlSlug={collection}
        fetchUrl={`/api/entity/pack?collection=${encodeURIComponent(collection)}&dist_id=${encodeURIComponent(distId)}`}
        initial={contents}
        pageSize={PACK_CONTENTS_PAGE_SIZE}
        showSetLink
        showSort
        packMode
        exhaustedTotal={exhaustedTotal}
      />
    </section>
  )
}

// A box / case: the packs inside it, what each is worth to open (its latest EV) and to
// sell sealed (its lowest live ask), and the two totals. Each total is shown only when
// EVERY line can answer — never a sum of the lines that happened to price (2026-11-12).
function ContainerContentsSection({
  collection,
  contents,
  unit,
  price,
  priceLabel,
}: {
  collection: string
  contents: ContainerContents
  unit: "box" | "case"
  price: number | null
  priceLabel: string
}) {
  const sourceNote =
    contents.source === "observed"
      ? `from opened ${unit}s`
      : contents.source === "description"
        ? `from the official ${unit} description — no ${unit} opened on record yet`
        : `from minted counts — no ${unit} opened on record yet`
  const vs = (v: number | null) =>
    v != null && price != null && price > 0
      ? `${v >= price ? "▲" : "▼"} ${Math.abs(Math.round((v / price - 1) * 100))}% ${v >= price ? "above" : "below"} the ${fmtUsd(price)} ${priceLabel}`
      : null
  const cell: React.CSSProperties = { padding: "8px 10px", borderBottom: "1px solid var(--rpc-border)", fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)" }
  const numCell: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" }
  return (
    <section id="box-contents" data-jump-section="In the box" data-testid="container-contents" style={{ ...CARD_STYLE, background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)" }}>
      <div style={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.06em", color: "var(--rpc-text-primary)", textTransform: "uppercase" }}>
          What&apos;s inside this {unit}
        </h2>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
          {contents.packCount} packs · {sourceNote}
        </span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10, marginBottom: 12 }}>
        <div style={{ border: "1px solid var(--rpc-border)", borderRadius: 6, padding: "10px 12px" }}>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>Rip EV — open everything</div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, color: "var(--rpc-text-primary)" }}>
            {contents.ripEv != null ? fmtUsd(contents.ripEv) : "—"}
          </div>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)" }}>
            {contents.ripEv != null
              ? vs(contents.ripEv) ?? "sum of each pack's expected pull value"
              : `${contents.unpricedLines} of ${contents.lines.length} pack types not priced yet — no total until all are`}
          </div>
        </div>
        <div style={{ border: "1px solid var(--rpc-border)", borderRadius: 6, padding: "10px 12px" }}>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>Sealed value — sell the packs inside</div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, color: "var(--rpc-text-primary)" }}>
            {contents.sealedValue != null ? fmtUsd(contents.sealedValue) : "—"}
          </div>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)" }}>
            {contents.sealedValue != null
              ? vs(contents.sealedValue) ?? "at today's lowest asks, before fees"
              : `${contents.unlistedLines} of ${contents.lines.length} pack types have no live ask`}
          </div>
        </div>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th scope="col" style={{ ...cell, textAlign: "left", fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>Pack</th>
              <th scope="col" style={{ ...numCell, fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>Qty</th>
              <th scope="col" style={{ ...numCell, fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>EV each</th>
              <th scope="col" style={{ ...numCell, fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>Lowest ask</th>
            </tr>
          </thead>
          <tbody>
            {contents.lines.map((l) => (
              <tr key={l.distId}>
                <td style={cell}>
                  <Link href={`/${collection}/pack/dist/${encodeURIComponent(l.distId)}`} prefetch={false} style={{ color: "var(--rpc-text-primary)", textDecoration: "none", fontWeight: 700 }}>
                    {l.title}
                  </Link>
                </td>
                <td style={numCell}>× {l.count}</td>
                <td style={numCell} title={l.evEach == null && l.coveragePct != null ? `Only ${l.coveragePct}% of this pack's pool has a price yet` : undefined}>
                  {l.evEach != null ? fmtUsd(l.evEach) : l.coveragePct != null ? `— (${l.coveragePct}% priced)` : "—"}
                </td>
                <td style={numCell}>{l.askEach != null ? fmtUsd(l.askEach) : "not listed"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

// Disney Pinnacle: the pins in the drop, each with how often it has been pulled
// (get_pinnacle_dist_contents, 2026-10-19). An OBSERVED share of the pulls on
// record — Pinnacle publishes no pack weights, so this is never called odds.
function PinnacleDistPinsSection({ pins, listed }: { pins: PinnacleDistPin[]; listed: boolean }) {
  const total = Number(pins[0]?.pulls_named_total ?? 0)
  return (
    <section id="pins" data-jump-section="Pins" style={{ ...CARD_STYLE, background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.06em", color: "var(--rpc-text-primary)", textTransform: "uppercase" }}>
          {listed ? "Pins in this drop" : "Pins pulled so far"}
        </h2>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
          {fmtCount(pins.length)} pins{total > 0 ? ` · ${fmtCount(total)} pulls on record` : ""}
        </span>
      </div>
      <p style={{ margin: "0 0 10px", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 11.5, lineHeight: 1.5 }}>
        {listed
          ? "Every pin this drop can contain. "
          : "This drop's full pin list isn't published; these are the pins pulled from it so far. "}
        &quot;Pulled&quot; is how often each pin has come out of the packs opened so far — a measured share, not the drop&apos;s odds.
      </p>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
          <thead>
            <tr style={{ borderBottom: "1px solid var(--rpc-border-subtle)" }}>
              <Th>Pin</Th>
              <Th>Edition</Th>
              <Th align="right">Minted</Th>
              <Th align="right">FMV</Th>
              <Th align="right">Pulled</Th>
            </tr>
          </thead>
          <ShowMoreRows colSpan={5}>
            {pins.map((p) => {
              const n = Number(p.pulls_observed)
              return (
                <tr key={p.render_id} style={{ borderBottom: "1px solid var(--rpc-border-subtle)" }}>
                  <Td>
                    <Link href={`/pinnacle/moment/${encodeURIComponent(p.render_id)}`} style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}>
                      {p.pin_name || p.render_id}
                    </Link>
                    {p.set_name ? <span style={{ color: "var(--rpc-text-muted)" }}> · {p.set_name}</span> : null}
                  </Td>
                  <Td>{p.edition_type || "—"}</Td>
                  <Td align="right">{p.total_minted == null ? "—" : fmtCount(p.total_minted)}</Td>
                  <Td align="right">{fmtUsd(num(p.fmv_usd))}</Td>
                  <Td align="right">
                    {total > 0 ? `${fmtCount(n)} (${((n / total) * 100).toFixed(n / total >= 0.1 ? 0 : 1)}%)` : fmtCount(n)}
                  </Td>
                </tr>
              )
            })}
          </ShowMoreRows>
        </table>
      </div>
    </section>
  )
}

// Top group: observed lifecycle · EV reality check · what drives the remaining EV
// · sealed-pack resale. (All conditional/supplementary — fallback={null}.)
async function PackStreamedTop({
  collection,
  distId,
  title,
  authoritativeDepletionPct,
}: {
  collection: string
  distId: string
  title: string | null
  authoritativeDepletionPct: number | null
}) {
  const [lifecycleRes, realizedEvRes, evContributorsRes, packMarketRes] = await Promise.all([
    fetchPackLifecycle(collection, distId),
    fetchPackRealizedEv(collection, distId),
    fetchEvContributors(collection, distId),
    fetchPackMarket(collection, distId),
  ])
  const lifecycle = lifecycleRes.data
  const realizedEv = realizedEvRes.data
  const evContributors = evContributorsRes.rows
  const packMarket = packMarketRes.data && withoutTicketRetail({ ...packMarketRes.data, title })
  // Every panel in this group SELF-HIDES when its data is absent, so a failed
  // read is indistinguishable from "this pack has no opens / no resale history"
  // — the reader sees a shorter page and no reason for it. The notice is the
  // only thing that separates those two. A section that does not apply to this
  // collection reports ok:true (see the fetchers' module header), so this never
  // fires merely because a Top-Shot-only panel is absent on an All Day pack.
  const streamedTopDegraded = summarizeDegraded([
    boardStatus("Observed lifecycle", lifecycleRes.ok),
    boardStatus("EV reality check", realizedEvRes.ok),
    boardStatus("What drives the remaining EV", evContributorsRes.ok),
    boardStatus("Sealed-pack resale", packMarketRes.ok),
  ])

  // Observed lifecycle
  const lcOpened = num(lifecycle?.packs_opened)
  const lcConfirmed = num(lifecycle?.packs_opened_confirmed)
  const lcInferred = num(lifecycle?.packs_opened_inferred)
  const lcSealed = num(lifecycle?.packs_sealed_observed)
  const lcMoments = num(lifecycle?.moments_pulled)
  const lcRealizedTotal = num(lifecycle?.realized_pull_value_usd)
  const lcAvgPerPack = num(lifecycle?.avg_realized_value_per_pack)
  const lcDepletion = authoritativeDepletionPct ?? num(lifecycle?.observed_depletion_pct)
  const lcDepletionAuthoritative = authoritativeDepletionPct !== null
  const showLifecycle = lcOpened !== null && lcOpened > 0
  const lcInferredOnly = (lcConfirmed ?? 0) === 0 && (lcInferred ?? 0) > 0
  // AllDay's v_allday_pack_lifecycle count is complete (on-chain open ingest), and
  // so are Pinnacle's v_pinnacle_pack_lifecycle (91,471 opens = Dapper's index, 10-10)
  // and Golazos' v_golazos_pack_lifecycle (78,830 = the index's total, 10-19).
  // Top Shot's get_pack_lifecycle_page counts only opens ATTRIBUTED to this dist via
  // the pack_rips bridge (partial: ~20% and growing) — NOT the complete open history,
  // which lives in the supply counters shown in the KPI row above (total_opened /
  // Depletion). Label the TS number as the sample it is so it never contradicts them.
  // A Pinnacle capsule sale's chaser dist (lib/pinnacle/capsule-drops.ts): its opens are only the hidden chasers —
  // the main capsules minted straight to buyers — so a per-pack average here would read as a guaranteed 4× pack.
  // Keep the counts, drop every per-pack value, and say why (PinnacleCapsuleNotice).
  const chaseOnlyCapsule = collection === "disney-pinnacle" ? pinnacleCapsuleForDist(distId) : null
  const lcSince = chaseOnlyCapsule
    ? "chaser capsules only"
    : hasCompleteOpenHistory(collection) ? "complete open history" : "attributed rips · sample"
  // A big Top Shot pack is answered from a copy counted earlier: say when.
  const lcCountedAt = asOfLabel(lifecycle?.stored_at)

  // Modeled-vs-realized reality check
  const reModeled = num(realizedEv?.modeled_gross_ev)
  const reOpens = num(realizedEv?.n_opens)
  const reMean = num(realizedEv?.realized_mean)
  const reMedian = num(realizedEv?.realized_median)
  const reP90 = num(realizedEv?.realized_p90)
  const reRatio = num(realizedEv?.realized_to_modeled_ratio)
  const reCalibrated = num(realizedEv?.calibrated_ev)
  // Modeled gross EV is NULL when the pool can't be honestly priced (sentinel row) —
  // still show the panel on the realized pull distribution alone (it's the more
  // trustworthy number anyway), just without the modeled-vs-actual comparison.
  const hasModeled = reModeled !== null && reModeled > 0
  const showRealizedEv =
    chaseOnlyCapsule === null && reMean !== null && reOpens !== null && reOpens >= 10
  const showCalibrated = computeShowCalibrated(hasModeled, reCalibrated, reModeled)
  const reVerdict = deriveRealizedVsModeledVerdict(reRatio)

  // EV contributors — every collection with a drop pool (hasEvContributors:
  // Top Shot, All Day, Golazos since 2026-10-19); the fetcher reads nothing for
  // the rest, so a non-empty list is the whole gate.
  const showEvContributors = evContributors.length > 0

  // Sealed-pack resale market
  const pmSales = num(packMarket?.n_sales)
  const pmSales90 = num(packMarket?.n_sales_90d)
  const pmMedian90 = num(packMarket?.median_price_90d)
  const pmLast = num(packMarket?.last_sale_price)
  const pmLastAt = packMarket?.last_sale_at ?? null
  const pmRetail = num(packMarket?.retail_price)
  const pmRatio = num(packMarket?.secondary_vs_retail_ratio)
  const showPackMarket = pmSales !== null && pmSales > 0 && (pmMedian90 !== null || pmLast !== null)
  const pmVerdict = deriveSealedResaleVerdict(hasEnoughRecentSales(pmSales90) ? pmRatio : null)

  return (
    <>
      <DegradedDataNotice summary={streamedTopDegraded} />
      {chaseOnlyCapsule && (
        <Suspense fallback={null}>
          <PinnacleCapsuleNotice capsule={chaseOnlyCapsule} />
        </Suspense>
      )}
      {showLifecycle && (
        <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.18em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>
            Observed pack lifecycle{lcCountedAt ? ` · ${lcCountedAt}` : ""}
          </span>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 }}>
            <KpiCell
              label="Packs opened"
              value={fmtCount(lcOpened)}
              sub={
                lcInferredOnly
                  ? `${lcSince} · inferred`
                  : lcInferred != null && lcInferred > 0 && lcConfirmed != null
                    ? `${lcSince} · ${fmtCount(lcConfirmed)} confirmed`
                    : lcSince
              }
            />
            <KpiCell label={`${getEntityLabels(collection).units} pulled`} value={fmtCount(lcMoments)} sub="from opened packs" />
            {/* Both are NULL (-> em dash) when no attributed rip carries a priced
                pull. They used to be COALESCE'd to 0 in the DB, so 534 of the
                1,612 Top Shot dists with observed opens printed a FABRICATED
                "$0.00 realized" beside a real pull count — the absent-rendered-as-
                zero class. Fixed in
                audit_20260801_pack_lifecycle_realized_value_never_fabricate_zero;
                a genuine measured 0.00 (269 dists) still shows as $0.00. */}
            <KpiCell label="Realized pull value" value={fmtUsd(lcRealizedTotal)} sub={chaseOnlyCapsule ? "total, chaser pulls only" : "total, priced pulls"} />
            {chaseOnlyCapsule === null && (
              <KpiCell label="Avg / pack" value={fmtUsd(lcAvgPerPack)} sub="per pack we could price" />
            )}
            {lcSealed != null && lcSealed > 0 && (
              <KpiCell label="Sealed (observed)" value={fmtCount(lcSealed)} sub="never opened" />
            )}
            {lcDepletion != null && lcDepletionAuthoritative && (
              <KpiCell
                label="Opened share"
                value={`${lcDepletion.toFixed(lcDepletion >= 10 ? 0 : 1)}%`}
                sub="of all minted packs"
              />
            )}
          </div>
        </section>
      )}

      {showRealizedEv && (
        <section style={{ background: "var(--rpc-surface)", border: "1px solid var(--rpc-border-subtle)", borderLeft: `3px solid ${reVerdict?.accent ?? "var(--rpc-border-hover)"}`, borderRadius: 6, padding: "12px 16px", display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.18em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>
            {hasModeled ? "EV reality check" : "Realized pull value"}
          </span>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 14px" }}>
            {hasModeled && (
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)" }}>
                Modeled <strong style={{ color: "var(--rpc-text-primary)" }}>{fmtUsd(reModeled)}</strong>/pack
              </span>
            )}
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: accentText(reVerdict?.accent) ?? "var(--rpc-text-primary)" }}>
              {hasModeled ? "vs realized " : "Realized "}<strong>{fmtUsd(reMean)}</strong> avg
              {reMedian != null ? ` · ${fmtUsd(reMedian)} median` : ""}
              {reP90 != null ? ` · ${fmtUsd(reP90)} p90` : ""}
            </span>
            {reRatio != null && (
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: accentText(reVerdict?.accent) ?? "var(--rpc-text-primary)" }}>
                ({reRatio.toFixed(2)}×)
              </span>
            )}
          </div>
          {showCalibrated && (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 10px" }}>
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-primary)" }}>
                Calibrated estimate <strong style={{ color: accentText("rgb(250,204,21)") }}>{fmtUsd(reCalibrated)}</strong>/pack
              </span>
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
                model blended toward observed pulls
              </span>
            </div>
          )}
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
            {reVerdict?.label ?? "Realized pull value"} · {fmtCount(reOpens)} attributed opens
          </span>
        </section>
      )}

      {/* Disney Pinnacle (2026-11-23): this drop's row on /insights/pinnacle-pack-reality — value TODAY beside
          the price (the lifecycle panel above is value at open). Renders nothing for a drop not on the board. */}
      {collection === "disney-pinnacle" && (
        <Suspense fallback={null}>
          <PinnacleDropReality distId={distId} />
        </Suspense>
      )}

      {showEvContributors && (
        <section id="ev-drivers" data-jump-section="EV drivers" style={CARD_STYLE}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 6 }}>
            <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.06em", color: "var(--rpc-text-primary)", textTransform: "uppercase" }}>
              What drives the remaining EV
            </h2>
          </div>
          <p style={{ margin: "0 0 10px", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 11.5, lineHeight: 1.5 }}>
            Each row is an edition still in the pool. EV share = pull odds × FMV as a fraction of the pack per-slot
            expected value — what the remaining contents are actually worth.
          </p>
          {/* "⚠ N% of the remaining EV leans on thinly-traded chase prices — treat
              it as soft" removed 2026-10-18: it was the LOW/ASK_ONLY/STALE/NO_DATA
              confidence share of EV, and pricing confidence is internal (Trevor). */}
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--rpc-border-subtle)" }}>
                  <Th>Edition</Th>
                  <Th>{getEntityLabels(collection).tier}</Th>
                  <Th align="right">Pull %</Th>
                  <Th align="right">FMV</Th>
                  <Th align="right">EV share</Th>
                </tr>
              </thead>
              <ShowMoreRows colSpan={5}>
                {evContributors.map((c) => {
                  const pull = num(c.pull_prob)
                  const evShare = num(c.pct_of_ev)
                  return (
                    <tr key={c.edition_id} style={{ borderBottom: "1px solid var(--rpc-border-subtle)" }}>
                      <Td>
                        {c.external_id ? (
                          <Link href={`/${collection}/edition/${encodeURIComponent(c.external_id)}`} style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}>
                            {c.player_name || "—"}
                          </Link>
                        ) : (
                          <span style={{ color: "var(--rpc-text-primary)" }}>{c.player_name || "—"}</span>
                        )}
                        <span style={{ color: "var(--rpc-text-muted)" }}> · {c.set_name || "—"}</span>
                      </Td>
                      <Td color={c.tier ? accentText(tierChip(String(c.tier)).color) : undefined}>
                        {c.tier ? String(c.tier).charAt(0).toUpperCase() + String(c.tier).slice(1) : "—"}
                      </Td>
                      <Td align="right">{pull === null ? "—" : fmtChancePct(pull)}</Td>
                      <Td align="right">{fmtUsd(num(c.fmv_usd))}</Td>
                      <Td align="right">{evShare === null ? "—" : `${evShare.toFixed(1)}%`}</Td>
                    </tr>
                  )
                })}
              </ShowMoreRows>
            </table>
          </div>
          <div style={{ marginTop: 10, fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
            EV share = pull odds × FMV ÷ per-slot EV, over the editions remaining in the pool.
          </div>
        </section>
      )}

      {showPackMarket && (
        <section style={{ background: "var(--rpc-surface)", border: "1px solid var(--rpc-border-subtle)", borderLeft: `3px solid ${pmVerdict?.accent ?? "var(--rpc-border-hover)"}`, borderRadius: 6, padding: "12px 16px", display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.18em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>
            Sealed pack resale
          </span>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 14px" }}>
            {pmMedian90 !== null && (
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)" }}>
                Median <strong style={{ color: "var(--rpc-text-primary)" }}>{fmtUsd(pmMedian90)}</strong>
                <span style={{ color: "var(--rpc-text-muted)" }}> (90d)</span>
              </span>
            )}
            {pmLast !== null && (
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)" }}>
                Last <strong style={{ color: "var(--rpc-text-primary)" }}>{fmtUsd(pmLast)}</strong>
                {fmtAgo(pmLastAt) ? <span style={{ color: "var(--rpc-text-muted)" }}> · {fmtAgo(pmLastAt)}</span> : null}
              </span>
            )}
            {pmRetail !== null && pmRetail > 0 && (
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-muted)" }}>
                Retail {fmtUsd(pmRetail)}
              </span>
            )}
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-muted)" }}>
              {fmtCount(pmSales)} sale{pmSales === 1 ? "" : "s"}
              {pmSales90 !== null && pmSales90 > 0 ? ` · ${fmtCount(pmSales90)} in 90d` : ""}
            </span>
          </div>
          {pmVerdict && (
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: accentText(pmVerdict.accent) }}>
              {pmVerdict.label}
            </span>
          )}
        </section>
      )}
    </>
  )
}

// Bottom group: sales history · what's inside grid · top pulls by EV.
async function PackStreamedBottom({
  collectionId,
  distId,
  collection,
  editionCount,
  slots,
  snapshottedAt,
}: {
  collectionId: string
  distId: string
  collection: string
  editionCount: number | null
  slots: number | null
  snapshottedAt: string | null
}) {
  // Top pulls are priced from pack_drop_pool; a collection with none (Pinnacle)
  // issues no read and shows no panel — its empty state said "re-pooled from
  // Dapper Atlas", Top Shot copy that is false there (2026-10-19).
  const hasDropPool = collectionHasDropPool(collection)
  const [salesRes, topPullsRes, realizedRes] = await Promise.all([
    fetchPackSalesHistory(collectionId, distId, 10),
    hasDropPool
      ? fetchTopPulls(collectionId, distId, slots)
      : Promise.resolve({ rows: [], ok: true, partial: false }),
    fetchRealizedPulls(collectionId, distId),
  ])
  const salesHistory = salesRes.rows
  const topPulls = topPullsRes.rows
  const bottomDegraded = summarizeDegraded([
    boardStatus("Sealed-pack sales history", salesRes.ok),
    { label: "Top pulls by EV", ok: topPullsRes.ok, partial: topPullsRes.partial },
  ])

  const packSaleNames = await resolveUsernames(
    salesHistory.flatMap((s) => [s.buyer_address, s.seller_address]).filter((a): a is string => !!a),
  )

  return (
    <>
      <DegradedDataNotice summary={bottomDegraded} />
      <RealizedPulls result={realizedRes} unit={getEntityLabels(collection).units} />
      <PackSalesHistory rows={salesHistory} names={packSaleNames} />

      {hasDropPool && <section id="top-pulls" data-jump-section="Top pulls" style={CARD_STYLE}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 10 }}>
          <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.06em", color: "var(--rpc-text-primary)", textTransform: "uppercase" }}>
            Top pulls by EV
          </h2>
          {/* ⚠ Both of these used to key on `topPulls.length === 0` alone, and
              fetchTopPulls returned [] on a query error — so a statement timeout
              rendered "aren't indexed for this distribution yet", a claim about
              OUR INDEX manufactured from OUR outage, on a pack whose pool is in
              fact fully indexed. Branch on `ok` first; an empty result is only
              "unindexed" when we actually managed to ask. */}
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
            {!topPullsRes.ok
              ? "unavailable"
              : topPulls.length === 0
                ? "no pool rows"
                : editionCount != null ? `top ${topPulls.length} of ${editionCount}` : `top ${topPulls.length}`}
          </span>
        </div>
        {!topPullsRes.ok ? (
          <div style={{ padding: "12px 14px", border: "1px dashed var(--rpc-border)", borderRadius: 6, color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 11 }}>
            Couldn&apos;t load this pack&apos;s drop pool. This says nothing about whether the pool is
            indexed — only that the read failed. Reload to try again.
          </div>
        ) : topPulls.length === 0 ? (
          <div style={{ padding: "12px 14px", border: "1px dashed var(--rpc-border)", borderRadius: 6, color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 11 }}>
            Drop-pool contents aren&apos;t indexed for this distribution yet. Older/depleted packs are re-pooled from Dapper Atlas remaining-count data as that harvest runs.
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--rpc-border-subtle)" }}>
                  <Th>{getEntityLabels(collection).player}</Th>
                  <Th>Set</Th>
                  <Th>{getEntityLabels(collection).tier}</Th>
                  <Th align="right">Drop %</Th>
                  <Th align="right">FMV</Th>
                  <Th align="right">Edition EV</Th>
                </tr>
              </thead>
              <ShowMoreRows colSpan={6}>
                {topPulls.map((p) => (
                  <tr key={p.editionId} style={{ borderBottom: "1px solid var(--rpc-border-subtle)" }}>
                    <Td>
                      {p.externalId ? (
                        <Link href={`/${collection}/edition/${encodeURIComponent(p.externalId)}`} style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}>
                          {p.player}
                        </Link>
                      ) : (
                        <span style={{ color: "var(--rpc-text-primary)" }}>{p.player}</span>
                      )}
                    </Td>
                    <Td color="var(--rpc-text-secondary)">{p.setName || "—"}</Td>
                    <Td color={p.tier ? accentText(tierChip(String(p.tier)).color) : undefined}>{p.tier ? String(p.tier).charAt(0).toUpperCase() + String(p.tier).slice(1) : "—"}</Td>
                    <Td align="right">{p.probabilityPct === null ? "—" : `${p.probabilityPct.toFixed(2)}%`}</Td>
                    <Td align="right">{fmtUsd(p.fmvUsd)}</Td>
                    <Td align="right" color={p.editionEv !== null && p.editionEv > 0 ? accentText("rgb(110,231,183)") : undefined}>
                      {fmtUsdEv(p.editionEv)}
                    </Td>
                  </tr>
                ))}
              </ShowMoreRows>
            </table>
          </div>
        )}
        <div style={{ marginTop: 10, fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
          {/* 2026-10-25: was "Snapshotted — . Methodology: cached pack_ev_history via the
              compute-pack-ev edge function" — an empty stamp, internal table and function
              names, and a server-zone (UTC) time with no zone. */}
          Edition EV = FMV × (its share of the pool&apos;s drop weight) × slots. Sums to Gross EV over the full pool.
          {snapshottedAt && Number.isFinite(Date.parse(snapshottedAt))
            ? ` Computed ${new Date(snapshottedAt).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })} PT.`
            : null}
        </div>
      </section>}
    </>
  )
}

// Rendered when get_pack_detail_bundle could not be READ — distinct from a dist
// that does not exist (that still 404s). Replaces a deliberate `throw` whose
// error boundary never ran on this ISR route.
function PackUnavailable({ collection }: { collection: string }) {
  return (
    <section style={{ minHeight: "60vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "48px 24px", gap: 16 }}>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: "0.3em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>
        Pack unavailable
      </div>
      <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: "clamp(26px, 5vw, 42px)", letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: 0, textAlign: "center" }}>
        Couldn&rsquo;t load this pack
      </h1>
      <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 520, textAlign: "center", margin: 0, lineHeight: 1.5 }}>
        The pack data didn&rsquo;t come back in time, so nothing is shown rather than a partial view.
        This is a problem on our side &mdash; it does not mean the pack is gone or sold out. Reloading often works.
      </p>
      <a href={`/${collection}/packs`} style={{ marginTop: 8, padding: "10px 18px", border: "1px solid var(--rpc-red-border)", color: "var(--rpc-red-text)", background: "transparent", fontFamily: "var(--font-mono)", letterSpacing: "0.2em", textTransform: "uppercase", fontSize: 12, textDecoration: "none" }}>
        All packs
      </a>
    </section>
  )
}
