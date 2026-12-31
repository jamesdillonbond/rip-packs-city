'use client'

import Link from 'next/link'
import { oldSaleNote } from '@/lib/packs/old-sale-share'
import { useRouter } from 'next/navigation'
import React, { useEffect, useMemo, useState } from 'react'
import { derivePackAvailability } from '@/lib/pack-availability'
import { trackOutboundClick } from '@/lib/track-click'
import { track } from '@/lib/telemetry/track'
import { asOfLabel } from '@/lib/pack-dist/as-of'

// PackTable — unified pack listings/EV row renderer shared by Top Shot and
// NFL All Day packs pages.
//
// Columns: Pack (image + name), Tier, Slots, Price, Gross EV, EV Margin %,
// FMV Coverage, Depletion %, Action. Default sort is by valueRatio desc
// (the "EV margin %" column). All column headers are sortable.
//
// Below the 640px breakpoint, each row collapses to a card: thumbnail on
// the left, pack name + tier header, EV Margin % as the dominant right-
// aligned number, price + coverage + depletion on a secondary detail row.

// Whether anyone can actually buy this pack right now. Measured 2026-08-02:
// 3,394 of the 4,596 pack EVs we publish -- every All Day, Golazos and Pinnacle
// row -- describe a pack that is neither on sale nor listed on secondary. The EV
// is still worth showing (it is a real record of what the pack held), but without
// this marker a green EV margin on a retired pack reads as a buy signal.
function AvailabilityBadge({ row }: { row: PackRow }) {
  const info = derivePackAvailability({
    primary_available: row.primaryAvailable,
    secondary_available: row.secondaryAvailable,
  })
  if (info.status === 'primary') return null // the default, unremarkable state
  // Branch on `historical`, NOT on status === 'retired'. Availability is
  // unmeasured on 3,883 of 4,596 rows, and those now report status 'unknown';
  // keying the muted styling off the literal would have dropped the marker on
  // exactly the rows that most need it.
  return (
    <span
      title={info.note}
      className="inline-block flex-shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
      style={
        info.historical
          ? { border: '1px solid var(--rpc-border)', color: 'var(--rpc-text-secondary)', background: 'var(--rpc-surface)' }
          : { border: '1px solid var(--rpc-border)', color: 'var(--rpc-text-secondary)' }
      }
    >
      {info.label}
    </span>
  )
}

export interface PackRow {
  id: string
  title: string
  thumbnailUrl: string | null
  tier: string
  /** Slots is null/0 for some pack types (Bundle, Reward, Chance Hit) — render those as a label rather than a literal 0. */
  slots: number | null
  /** Source pack_type value (e.g. "pack", "box", "case") used as the slots fallback label. */
  packType?: string | null
  price: number
  grossEV: number | null
  /** Typical Pull EV = slots × weighted-MEDIAN moment value over the remaining
   *  pool — sits near the common floor. Actual EV (grossEV, the mean) overstates
   *  lottery-shaped packs where a rare grail is the jackpot. Null when the pool is
   *  incomplete (non-TS / not Atlas-harvested). */
  typicalEv?: number | null
  /** Grail premium = grossEV − typicalEv (only when positive). How lottery-shaped
   *  the pack is; drives the "Grail premium" sort. Null when either EV is missing. */
  grailPremium?: number | null
  /** EV margin as a fraction (0.12 for +12%). Null when EV data unavailable. */
  evMarginPct: number | null
  /** 0..1 share of the pull set that has FMV data. */
  fmvCoverage: number | null
  /** 0..1 share of the distribution opened so far. */
  depletionPct: number | null
  /** pack_table_rows.depletion_as_of — the age of the read behind depletionPct
   *  (branch-matched in SQL). NULL = the source carries no stamp (Pinnacle today);
   *  the cell then says the age is unknown rather than implying it is current. */
  depletionAsOf?: string | null
  /** 0..1 share of the drop pool's SUPPLY already opened (pack_table_rows.ev_depletion_pct
   *  — measured 11-27 to track copies pulled, NOT editions sold out). Distinct from
   *  depletionPct (sealed packs sold). ≥0.7 surfaces a "🔥 N% opened" chip on the EV cell. */
  poolDepletionPct?: number | null
  /** Total editions in the drop pool — a one-edition pool gets no depletion chip. */
  editionCount?: number | null
  /** Top Shot: what is left in the pool is MEASURED to match the launch mix (lib/packs/pool-skew.ts,
   *  2026-11-27) — no depletion chip, no muted margin. */
  poolMixFlat?: boolean
  /** True when the pack draws from a single ultra-rare edition rather than a probabilistic pool. */
  isRareSinglePack?: boolean
  /** Disney Pinnacle (#157): this row is ONE sub-pool of a drop that sells as
   *  a single pack. grossEV/packEvDollar/evMarginPct are the DROP's (what a
   *  buyer's pack is worth); the pool's own EV is only in the chip's title. */
  dropPool?: { dropTitle: string; pools: number; poolName: string | null; sharePct: number | null; poolEv: number | null } | null
  /** Pinnacle: the plain-words basis fact (share of EV resting on asking
   *  prices) shown as the "from asks" marker's title. Null = no marker. */
  lowConfidenceTitle?: string | null
  /** Cached `total_unopened` from pack_ev_latest — packs remaining in the
   *  distribution. Drives the "remaining" sort. Null when EV not yet computed. */
  totalUnopened?: number | null
  /** Cached `pack_ev` (gross_ev − pack_price) in absolute dollars from
   *  pack_ev_latest. Drives the "packEvDollar" sort. Null when EV not yet computed. */
  packEvDollar?: number | null
  /** Dual-price model (May 2026). priceSource = null means the EV cron hasn't
   *  yet populated the dual-price columns for this distribution; the row
   *  falls back to the single-price `price` field. */
  primaryPrice?: number | null
  secondaryAsk?: number | null
  /** The value actually rendered in the Price column — same fallback chain as
   *  DualPriceCell (primary if primaryAvailable && >0, else secondary if
   *  available, else `price`). Exposed so the Price column header sorts on
   *  the displayed value rather than the underlying retail. Computed in
   *  toPackRow (see PackPageClient.tsx) so the sort + display stay in sync. */
  displayPrice?: number | null
  /** Whether the secondaryAsk in this row came from live /api/pack-listings
   *  data (TS only) or from the cached pack_ev_latest snapshot. Drives the
   *  small "LIVE" pip rendered next to the secondary ask in DualPriceCell.
   *  'cached' when the value originated from pack_ev_latest.secondary_ask,
   *  'live' when overlaid from current Dapper Studio GraphQL listings,
   *  null when no secondary ask is known at all. */
  secondaryAskSource?: 'live' | 'cached' | null
  /** Number of currently-active listings backing the live secondaryAsk.
   *  Surfaced as a tooltip on the LIVE pip so the user can gauge market depth. */
  secondaryListingCount?: number | null
  priceSource?: 'primary' | 'secondary' | 'min' | 'none' | null
  primaryAvailable?: boolean | null
  secondaryAvailable?: boolean | null
  /** True when grossEV / packEvDollar / evMarginPct on this row are the
   *  reality-adjusted (calibrated) numbers — modeled EV blended toward the
   *  realized pull value of observed opens (≥10 opens). Drives the
   *  "reality-adjusted" badge. False/undefined = pure modeled EV. */
  calibrationApplied?: boolean
  /** NFL All Day only: the row's grossEV/packEvDollar/evMarginPct are the
   *  odds/median-corrected EV (from v_allday_pack_info), but ≥50% of pack value
   *  rests on stale/thin FMV. Internal only since 2026-10-18 — no visible
   *  caveat; it gates the Pinnacle "from asks" basis marker alongside
   *  `lowConfidenceTitle`. */
  lowConfidenceEv?: boolean
  /** Percent of an above-ask EV that rests on Moments with no recent sale; the margin then loses its green. */
  oldSalePct?: number | null
  /** Callback to pass through to the action column. */
  onAction?: () => void
  /** Button label; default 'Analyze'. */
  actionLabel?: string
  /** When set, the title cell links here (the pack detail page). */
  detailHref?: string
  /** External marketplace URL for this pack. Set only when an active live
   *  secondary listing exists AND the collection has a known marketplace
   *  URL pattern (Top Shot today via nbatopshot.com/listings/p2p). When
   *  present, the Action cell renders a "Buy" link instead of "Details". */
  buyUrl?: string | null
}

export type SortKey =
  | 'title'
  | 'tier'
  | 'slots'
  | 'price'
  | 'displayPrice'
  | 'grossEV'
  | 'typicalEv'
  | 'grailPremium'
  | 'evMarginPct'
  | 'fmvCoverage'
  | 'depletionPct'
  // Sort-only keys (no dedicated table column — the existing Depletion column
  // already shows pack-distributions depletion). Added for the listings page
  // sort dropdown that wants pool depletion / packs remaining / pack EV $.
  | 'poolDepletionPct'
  | 'totalUnopened'
  | 'packEvDollar'

export interface PackTableProps {
  rows: PackRow[]
  /** The collection every row belongs to (registry id). Carried on the
   *  outbound "Buy ↗" click so it can be matched to the pack sale that
   *  follows — required, never defaulted. */
  collection: string
  defaultSort?: SortKey
  defaultDir?: 'asc' | 'desc'
  emptyMessage?: string
  className?: string
}

// Tier chip styling moved to lib/tier-style.ts so server components can
// import it (calling client-module exports from a server component throws
// at runtime). Re-exporting tierChip here so existing client callers keep
// working unchanged.
import { tierChip as _tierChip, tierChipStyle, type ChipStyle } from '@/lib/tier-style'
export const tierChip = _tierChip
export type { ChipStyle }

// Pure formatting/threshold/sort helpers live in lib/pack-table-format.ts so
// they land under the vitest coverage `include` (lib/**), which does not
// measure components/**. Behavior is identical to the previous inline code.
import {
  coverageChipClass,
  fmtPrice,
  fmtPct,
  marginClass,
  fmtSlots,
  fmtSlotsLine,
  depletionChip,
  comparePackValues,
  defaultSortDir,
} from '@/lib/pack-table-format'
import { accentText } from "@/lib/accent-text"
import { textSafeChip } from '@/lib/accent-text'

// pack-ev.md Next 4 (2026-10-18): a depletion figure is a supply-counter read,
// and those counters differ in age by months (All Day's median stamp was 06-29
// on 10-18). State the age with the number; a missing stamp says so.
export function depletionAgeLabel(iso: string | null | undefined, now: number = Date.now()): string {
  return asOfLabel(iso, now) ?? 'age unknown'
}

const RARE_SINGLE_TITLE =
  'EV represents one specific ultra-rare moment rather than a probabilistic pull across a pool.'

const CALIBRATED_TITLE =
  'Reality-adjusted: the modeled EV has been blended toward what this pack actually pulled across observed opens (≥10 opens), so the headline reflects realized value, not just the forecast.'

// LOW_CONFIDENCE_TITLE + the generic "⚠ thin FMV" chip removed 2026-10-18
// (Trevor: no user-facing confidence on pricing — thin-data EV shows plain).
// What stays is a BASIS fact: a row whose EV rests mostly on asking prices
// (Pinnacle, `lowConfidenceTitle` set) carries a plain "from asks" marker.

/** Chip text + title for a Pinnacle sub-pool row (#157). */
export function dropPoolChip(d: NonNullable<PackRow['dropPool']>): { label: string; title: string } {
  const share = d.sharePct == null ? null : d.sharePct < 1 ? d.sharePct.toFixed(1) : String(Math.round(d.sharePct))
  const label = `${d.poolName ?? 'Pool'} · ${share != null ? `${share}% of packs` : `1 of ${d.pools} pools`}`
  const poolEv = d.poolEv == null ? '' : ` This pool alone would be worth $${d.poolEv.toLocaleString('en-US', { maximumFractionDigits: 2 })} a pack, but a buyer cannot choose it.`
  return {
    label,
    title: `One of ${d.pools} pools that make up ${d.dropTitle}, sold as one pack. A buyer draws from all ${d.pools}, so the EV shown is the pack's, weighted by each pool's number of packs.${poolEv}`,
  }
}

const GRAIL_PREMIUM_TITLE =
  'Grail premium = Actual EV − Typical Pull. Actual EV (the mean) is inflated by rare grails; a typical pull is worth ~the Typical Pull figure. A large gap means the pack is lottery-shaped.'

const POOL_DEPLETION_TITLE =
  'Most of this pack\'s supply has already been pulled. What is left can skew toward a few editions, so the average (EV) can sit far from a typical pull.'

function SortArrow({ active, dir }: { active: boolean; dir: 'asc' | 'desc' }) {
  if (!active) return <span className="text-[color:var(--rpc-text-muted)] ml-1">↕</span>
  return <span className="ml-1">{dir === 'desc' ? '↓' : '↑'}</span>
}

// PriceCell — renders a single price line. Strategy:
//   primary if it's still on sale (primaryAvailable && primaryPrice > 0),
//   otherwise the secondary low ask. Most packs have sold their primary
//   inventory out, so secondary is the dominant display. When the value
//   came from the live /api/pack-listings overlay (TS or AllDay), a small
//   green LIVE pip renders next to the number with a hover-title showing
//   active listing count.
//
// Renamed from DualPriceCell on 2026-05-19; the old Primary/Secondary
// stacked layout was noisy and didn't add information since primary is
// universally NULL in pack_ev_latest today and most TS rows display SOLD OUT
// on the primary line. Component is still exported as DualPriceCell for
// backward compat with existing imports.
export function DualPriceCell({
  row,
}: {
  row: Pick<PackRow, 'price' | 'primaryPrice' | 'secondaryAsk' | 'priceSource' | 'primaryAvailable' | 'secondaryAvailable' | 'secondaryAskSource' | 'secondaryListingCount'>
  // `layout` prop retained-but-ignored so callers don't break. Single-line
  // layout looks the same in both stacked and inline contexts now.
  layout?: 'inline' | 'stacked'
}) {
  const src = row.priceSource ?? null
  const primaryLive = row.primaryAvailable === true && row.primaryPrice != null && row.primaryPrice > 0
  const secondaryLive = row.secondaryAvailable === true && row.secondaryAsk != null && row.secondaryAsk > 0

  // Legacy fallback when no dual-price columns are populated yet (priceSource
  // null AND no primary/secondary numbers). Fall back to the single-price
  // string from the row.
  if (src === null && !primaryLive && !secondaryLive) {
    // A zero legacy price means "no price data" (e.g. Golazos primary ended,
    // no secondary indexed) — show an honest dash, not $0.00.
    return <span style={{ color: 'var(--rpc-text)', fontVariantNumeric: 'tabular-nums' }}>{row.price > 0 ? fmtPrice(row.price) : '\u2014'}</span>
  }

  // Pick the display price: primary takes precedence while inventory lasts,
  // then secondary takes over.
  const displayPrimary = primaryLive
  const displayValue = displayPrimary ? fmtPrice(row.primaryPrice) : (secondaryLive ? fmtPrice(row.secondaryAsk) : '—')

  // LIVE pip applies only when we're displaying a live secondary value.
  // No count: secondaryListingCount is structurally always 1 (the Dapper Studio
  // aggregation returns one node per dist — see lib/packs/live-pack-listings.ts),
  // so the pip asserts liveness only, not a listing tally. (Field kept on the
  // row shape for other consumers per the b8233f0 comment.)
  const isLive = !displayPrimary && row.secondaryAskSource === 'live' && secondaryLive
  const livePipTitle = 'Live secondary low ask'

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
      <span
        style={{
          fontVariantNumeric: 'tabular-nums',
          fontFamily: 'var(--font-mono)',
          fontSize: 13,
          color: 'var(--rpc-text, var(--rpc-text-primary))',
          fontWeight: 600,
        }}
      >
        {displayValue}
      </span>
      {isLive && (
        <span
          title={livePipTitle}
          style={{
            fontSize: 8,
            fontFamily: 'var(--font-mono)',
            letterSpacing: '0.12em',
            fontWeight: 700,
            color: accentText('#10B981'),
            border: '1px solid rgba(16,185,129,0.5)',
            padding: '1px 4px',
            borderRadius: 3,
            lineHeight: 1,
            textTransform: 'uppercase',
            flexShrink: 0,
          }}
        >
          LIVE
        </span>
      )}
    </div>
  )
}

// Tier-aware fallback when a pack thumbnail 404s or is null. Renders a
// solid square with the tier color and the pack title's first letter so
// the row stays visually anchored even without a real image.
//
// width/height set on BOTH inline style AND HTML attributes — iOS Safari
// skips img layout when only one is present, which broke pack thumbnails
// in the table on mobile.
export function PackThumb({ url, tier, title, size = 40 }: { url: string | null; tier: string; title: string; size?: number }) {
  const [errored, setErrored] = useState(false)
  const chip = tierChip(tier)
  if (!url || errored) {
    const initial = (title || '?').trim().charAt(0).toUpperCase() || '?'
    return (
      <div
        className="rounded flex items-center justify-center flex-shrink-0 font-semibold"
        style={{
          width: size,
          height: size,
          background: chip.background,
          border: chip.border,
          color: accentText(chip.color),
          fontSize: size >= 48 ? 16 : 13,
        }}
        aria-label={title}
      >
        {initial}
      </div>
    )
  }
  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={url}
      alt={title}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      className="rounded object-cover flex-shrink-0"
      style={{ width: size, height: size }}
      onError={() => setErrored(true)}
    />
  )
}

// Outbound "Buy ↗" click → outbound_clicks. A pack has no moment id, so the
// dist id (PackRow.id = dist_id) goes in editionKey.
function trackPackBuyClick(collection: string, r: PackRow, href: string, surface: string) {
  trackOutboundClick({
    surface,
    collection,
    linkKind: 'pack',
    destination: 'pack_listing',
    editionKey: r.id,
    setName: r.title,
    tier: r.tier,
    // buyUrl opens the SECONDARY listing, so its ask is secondaryAsk — not
    // `price`, which is the retail price (0 when unknown).
    askPrice: r.secondaryAsk ?? null,
    fmv: r.grossEV ?? null,
    buyUrl: href,
  })
}

// Rows render in pages of PACK_PAGE (2026-10-20). The board loads up to 500 packs
// and rendered every one TWICE — the desktop table and the mobile cards, one of
// them hidden by CSS — so the Top Shot board was ~30,600 elements and ~1,000
// images on first paint (measured against production data). Same pattern as the
// Sniper (SNIPER_PAGE): the count resets whenever the rows or the sort change
// (keyed, not reset in an effect).
export const PACK_PAGE = 100
// 2026-11-28 (Trevor, on a phone): 100 mobile cards ran ~17,500px — a phone
// pages by 20 instead (its own counter; the desktop table keeps PACK_PAGE).
export const MOBILE_PACK_PAGE = 20

export default function PackTable({
  rows,
  collection,
  defaultSort = 'evMarginPct',
  defaultDir = 'desc',
  emptyMessage = 'No packs to display.',
  className = '',
}: PackTableProps) {
  const [sortKey, setSortKey] = useState<SortKey>(defaultSort)
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(defaultDir)
  const router = useRouter()

  // Keep the client sort in sync with the parent's Sort dropdown. PackPageClient
  // recomputes defaultSort/defaultDir when the dropdown changes, but this state
  // was seeded only at mount — so picking a sort-only key (Pack EV, grail
  // premium, pool depletion, packs remaining — the keys with NO column header)
  // reordered nothing. A local column-header click still wins until the next
  // dropdown change, since header clicks don't touch these props.
  useEffect(() => {
    setSortKey(defaultSort)
    setSortDir(defaultDir)
  }, [defaultSort, defaultDir])

  const sorted = useMemo(() => {
    const arr = [...rows]
    arr.sort((a, b) => {
      const av = (a as unknown as Record<SortKey, unknown>)[sortKey]
      const bv = (b as unknown as Record<SortKey, unknown>)[sortKey]
      return comparePackValues(av, bv, sortKey === 'tier', sortDir)
    })
    return arr
  }, [rows, sortKey, sortDir])

  const [pageSel, setPageSel] = useState<{ rows: PackRow[]; sortKey: SortKey; sortDir: 'asc' | 'desc'; n: number }>(
    { rows, sortKey, sortDir, n: PACK_PAGE },
  )
  const shownCount = pageSel.rows === rows && pageSel.sortKey === sortKey && pageSel.sortDir === sortDir ? pageSel.n : PACK_PAGE
  const shown = sorted.slice(0, shownCount)
  const [mobileSel, setMobileSel] = useState<{ rows: PackRow[]; sortKey: SortKey; sortDir: 'asc' | 'desc'; n: number }>(
    { rows, sortKey, sortDir, n: MOBILE_PACK_PAGE },
  )
  const mobileCount = mobileSel.rows === rows && mobileSel.sortKey === sortKey && mobileSel.sortDir === sortDir ? mobileSel.n : MOBILE_PACK_PAGE
  const mobileShown = sorted.slice(0, mobileCount)

  // 2026-11-30 (activity review): members open the packs board as a start page (one member:
  // 16 of his visits) and it logged nothing but the page-view, so what they used it for was
  // unreadable. Three events: a pack opened, a sort picked, more rows asked for.
  const trackPackOpen = (r: PackRow) => {
    track('pack-detail-open', { collection, pack: r.id, sort: sortKey })
  }
  const setSort = (key: SortKey) => {
    track('pack-sort', { collection, key })
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortKey(key)
      setSortDir(defaultSortDir(key))
    }
  }

  if (!rows.length) {
    return (
      <div className={`rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-10 text-center text-sm text-[color:var(--rpc-text-muted)] ${className}`}>
        {emptyMessage}
      </div>
    )
  }

  const HeaderCell = ({ k, label, className: thClass = '' }: { k: SortKey; label: string; className?: string }) => (
    <th
      scope="col"
      onClick={() => setSort(k)}
      // Keyboard + screen-reader sortable (2026-10-11): was mouse-only.
      tabIndex={0}
      aria-sort={sortKey === k ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSort(k) } }}
      className={`rpc-label cursor-pointer select-none ${thClass}`}
      style={{ textAlign: 'left', padding: '10px 12px' }}
    >
      {label}
      <SortArrow active={sortKey === k} dir={sortDir} />
    </th>
  )

  return (
    <>
      {/* Desktop / tablet: full table */}
      <div
        className={`hidden md:block rpc-card ${className}`}
        style={{ overflow: 'auto', borderRadius: 'var(--radius-md)' }}
      >
        <table
          className="w-full min-w-[1000px] border-collapse"
          style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)' }}
        >
          <thead>
            <tr style={{ background: 'var(--rpc-surface)', borderBottom: '1px solid var(--rpc-border)' }}>
              <HeaderCell k="title" label="Pack" />
              <HeaderCell k="tier" label="Tier" />
              <HeaderCell k="slots" label="Slots" />
              <HeaderCell k="displayPrice" label="Price" />
              <HeaderCell k="grossEV" label="Actual EV" />
              <HeaderCell k="typicalEv" label="Typical Pull" />
              <HeaderCell k="evMarginPct" label="EV Margin %" />
              <HeaderCell k="fmvCoverage" label="FMV Coverage" />
              <HeaderCell k="depletionPct" label="Depletion %" />
              <th scope="col" className="rpc-label" style={{ textAlign: 'left', padding: '10px 12px' }}>
                Action
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr
                key={r.id}
                onClick={(e) => { const t = e.target as HTMLElement; if (t.closest('a,button')) return; if (r.detailHref) { trackPackOpen(r); router.push(r.detailHref) } }}
                style={{ borderBottom: '1px solid var(--rpc-border)', transition: 'background var(--transition-fast)', cursor: r.detailHref ? 'pointer' : 'default' }}
                onMouseEnter={(e) => {
                  ;(e.currentTarget as HTMLElement).style.background = 'var(--rpc-surface-hover)'
                }}
                onMouseLeave={(e) => {
                  ;(e.currentTarget as HTMLElement).style.background = 'transparent'
                }}
              >
                {/* 2026-10-03: the cell's p-3 only started rendering today (the
                    layout's universal reset was unlayered and zeroed every
                    Tailwind padding). With real padding the title + badge on
                    ONE line left the title ~50 px at tablet widths; the badge
                    now sits under the title, and the column keeps a floor. */}
                <td className="p-3 min-w-[240px]">
                  <div className="flex items-center gap-3">
                    {r.detailHref ? (
                      <Link href={r.detailHref} onClick={() => trackPackOpen(r)} prefetch={false} aria-label={r.title} className="flex-shrink-0">
                        <PackThumb url={r.thumbnailUrl} tier={r.tier} title={r.title} size={40} />
                      </Link>
                    ) : (
                      <PackThumb url={r.thumbnailUrl} tier={r.tier} title={r.title} size={40} />
                    )}
                    <div className="min-w-0">
                      {r.detailHref ? (
                        <Link href={r.detailHref} onClick={() => trackPackOpen(r)} prefetch={false} className="font-medium text-[color:var(--rpc-text-primary)] hover:underline">
                          {r.title}
                        </Link>
                      ) : (
                        <span className="font-medium text-[color:var(--rpc-text-primary)]">{r.title}</span>
                      )}
                      <div className="mt-1"><AvailabilityBadge row={r} /></div>
                    </div>
                  </div>
                </td>
                <td className="p-3">
                  <span
                    className="inline-block rounded px-2 py-0.5 text-[11px] font-semibold capitalize"
                    style={tierChipStyle(r.tier)}
                  >
                    {r.tier.replace('MOMENT_TIER_', '').replace(/_/g, ' ').toLowerCase()}
                  </span>
                </td>
                <td className="p-3 text-[color:var(--rpc-text-secondary)]">{fmtSlots(r.slots, r.packType)}</td>
                <td className="p-3">
                  <DualPriceCell row={r} layout="inline" />
                </td>
                <td className="p-3 text-[color:var(--rpc-text-secondary)] tabular-nums">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span>{fmtPrice(r.grossEV)}</span>
                    {r.calibrationApplied && (
                      <span
                        title={CALIBRATED_TITLE}
                        className="inline-block rounded border border-[color:var(--rpc-red-border)] bg-[color:var(--rpc-red-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[color:var(--rpc-red-text)]"
                      >
                        reality-adjusted
                      </span>
                    )}
                    {r.lowConfidenceEv && r.lowConfidenceTitle && (
                      <span
                        title={r.lowConfidenceTitle}
                        className="inline-block rounded border border-[color:var(--rpc-border)] bg-[var(--rpc-surface-raised)] px-1.5 py-0.5 text-[10px] font-semibold text-[color:var(--rpc-text-secondary)]"
                      >
                        from asks
                      </span>
                    )}
                    {r.oldSalePct != null && (
                      <span
                        title={`${oldSaleNote(r.oldSalePct)}.`}
                        className="inline-block rounded border border-[color:var(--rpc-border)] bg-[var(--rpc-surface-raised)] px-1.5 py-0.5 text-[10px] font-semibold text-[color:var(--rpc-text-secondary)]"
                      >
                        old sales
                      </span>
                    )}
                    {r.dropPool && (() => {
                      const chip = dropPoolChip(r.dropPool)
                      return (
                        <span
                          title={chip.title}
                          className="inline-block rounded border border-[color:var(--rpc-border)] bg-[var(--rpc-surface-raised)] px-1.5 py-0.5 text-[10px] font-semibold text-[color:var(--rpc-text-secondary)]"
                        >
                          {chip.label}
                        </span>
                      )
                    })()}
                    {r.isRareSinglePack && (
                      <span
                        title={RARE_SINGLE_TITLE}
                        className="inline-block rounded border border-amber-900 bg-amber-950/40 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300"
                      >
                        Single rare edition
                      </span>
                    )}
                    {(() => {
                      const chip = depletionChip(r.poolMixFlat ? null : r.poolDepletionPct, r.editionCount)
                      if (!chip) return null
                      return (
                        <span
                          title={POOL_DEPLETION_TITLE}
                          className="inline-block rounded border border-orange-900 bg-orange-950/40 px-1.5 py-0.5 text-[10px] font-semibold text-orange-300"
                        >
                          {chip.label}
                        </span>
                      )
                    })()}
                  </div>
                </td>
                <td className="p-3 text-[color:var(--rpc-text-secondary)] tabular-nums">
                  {r.typicalEv == null ? (
                    <span className="text-[color:var(--rpc-text-muted)]">—</span>
                  ) : (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span>{fmtPrice(r.typicalEv)}</span>
                      {(() => {
                        const gp = r.grailPremium
                        const lottery =
                          gp != null && r.grossEV != null && r.grossEV > 0 &&
                          gp >= 0.5 && gp >= 0.15 * r.grossEV
                        if (!lottery) return null
                        return (
                          <span
                            title={GRAIL_PREMIUM_TITLE}
                            className="inline-block rounded border border-fuchsia-900 bg-fuchsia-950/40 px-1.5 py-0.5 text-[10px] font-semibold text-fuchsia-300"
                          >
                            🎰 +{fmtPrice(gp)}
                          </span>
                        )
                      })()}
                    </div>
                  )}
                </td>
                <td className={`p-3 font-semibold tabular-nums ${r.oldSalePct != null ? 'text-[color:var(--rpc-text-secondary)]' : marginClass(r.evMarginPct, r.poolMixFlat ? null : r.poolDepletionPct, r.editionCount)}`}>{fmtPct(r.evMarginPct)}</td>
                <td className="p-3">
                  <span
                    className="inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold"
                    style={textSafeChip(coverageChipClass(r.fmvCoverage))}
                  >
                    {r.fmvCoverage == null ? '—' : fmtPct(r.fmvCoverage)}
                  </span>
                </td>
                <td className="p-3 text-[color:var(--rpc-text-secondary)] tabular-nums">
                  {fmtPct(r.depletionPct)}
                  {r.depletionPct != null && (
                    <div className="text-[10px] text-[color:var(--rpc-text-muted)]" data-testid="depletion-as-of">
                      {depletionAgeLabel(r.depletionAsOf)}
                    </div>
                  )}
                </td>
                <td className="p-3">
                  {r.onAction ? (
                    <button
                      onClick={r.onAction}
                      className="rounded border border-[color:var(--rpc-border)] bg-[color:var(--rpc-surface-raised)] px-3 py-1 text-xs font-semibold text-[color:var(--rpc-text-primary)] hover:bg-[color:var(--rpc-surface-hover)] transition"
                    >
                      {r.actionLabel ?? 'Analyze'}
                    </button>
                  ) : r.buyUrl ? (
                    <a
                      href={r.buyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => trackPackBuyClick(collection, r, r.buyUrl!, 'pack_table')}
                      className="rounded border border-emerald-700 bg-emerald-900/40 px-3 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-900/70 transition inline-block"
                      title="Open active listing on the marketplace"
                    >
                      Buy ↗
                    </a>
                  ) : r.detailHref ? (
                    // 2026-11-12 (Trevor): a pack click opens its detail page; the rip
                    // simulator is reached only from a link ON that page.
                    <Link
                      href={r.detailHref} onClick={() => trackPackOpen(r)}
                      prefetch={false}
                      className="rounded border border-[color:var(--rpc-border)] bg-[color:var(--rpc-surface-raised)] px-3 py-1 text-xs font-semibold text-[color:var(--rpc-text-primary)] hover:bg-[color:var(--rpc-surface-hover)] transition inline-block"
                    >
                      Details
                    </Link>
                  ) : (
                    <span className="text-xs text-[color:var(--rpc-text-muted)]">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile + small tablet: card layout */}
      <div className={`md:hidden space-y-2 ${className}`} data-testid="pack-cards-mobile">
        {mobileShown.map((r) => (
          <div key={r.id} role="presentation" onClick={(e) => { const t = e.target as HTMLElement; if (t.closest('a,button')) return; if (r.detailHref) { trackPackOpen(r); router.push(r.detailHref) } }} className={'rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-3' + (r.detailHref ? ' cursor-pointer' : '')}>
            <div className="flex items-start gap-3">
              {r.detailHref ? (
                <Link href={r.detailHref} onClick={() => trackPackOpen(r)} prefetch={false} aria-label={r.title} className="flex-shrink-0">
                  <PackThumb url={r.thumbnailUrl} tier={r.tier} title={r.title} size={48} />
                </Link>
              ) : (
                <PackThumb url={r.thumbnailUrl} tier={r.tier} title={r.title} size={48} />
              )}
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-[color:var(--rpc-text-primary)] truncate">
                  {r.detailHref ? (
                    <Link href={r.detailHref} onClick={() => trackPackOpen(r)} prefetch={false} className="hover:underline">
                      {r.title}
                    </Link>
                  ) : (
                    r.title
                  )}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 flex-wrap">
                  <span
                    className="inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold capitalize"
                    style={tierChipStyle(r.tier)}
                  >
                    {r.tier.replace('MOMENT_TIER_', '').replace(/_/g, ' ').toLowerCase()}
                  </span>
                  <AvailabilityBadge row={r} />
                </div>
              </div>
              {/* flex-col: the chips below are inline-blocks and used to FLOW on one
                  line, so a pack carrying "reality-adjusted" + "🔥 258/12" + "27 remain"
                  made this block 183 px (209 px with CI's emoji font) and widened a
                  320 px phone's layout viewport to 322 (E2E DOM Smoke, 2026-10-31).
                  Stacked, the widest line is one chip. */}
              <div className="text-right flex-shrink-0 flex flex-col items-end max-w-[55%]">
                <div className={`text-xl font-black tabular-nums ${r.oldSalePct != null ? 'text-[color:var(--rpc-text-secondary)]' : marginClass(r.evMarginPct, r.poolMixFlat ? null : r.poolDepletionPct, r.editionCount)}`}>{fmtPct(r.evMarginPct)}</div>
                <div className="text-[10px] uppercase tracking-wide text-[color:var(--rpc-text-muted)]">EV margin</div>
                {r.calibrationApplied && (
                  <div
                    title={CALIBRATED_TITLE}
                    className="mt-1 inline-block rounded border border-[color:var(--rpc-red-border)] bg-[color:var(--rpc-red-bg)] px-1.5 py-0.5 text-[9px] font-semibold text-[color:var(--rpc-red-text)]"
                  >
                    reality-adjusted
                  </div>
                )}
                {r.lowConfidenceEv && r.lowConfidenceTitle && (
                  <div
                    title={r.lowConfidenceTitle}
                    className="mt-1 inline-block rounded border border-[color:var(--rpc-border)] bg-[var(--rpc-surface-raised)] px-1.5 py-0.5 text-[9px] font-semibold text-[color:var(--rpc-text-secondary)]"
                  >
                    from asks
                  </div>
                )}
                {r.oldSalePct != null && (
                  <div
                    title={`${oldSaleNote(r.oldSalePct)}.`}
                    className="mt-1 inline-block rounded border border-[color:var(--rpc-border)] bg-[var(--rpc-surface-raised)] px-1.5 py-0.5 text-[9px] font-semibold text-[color:var(--rpc-text-secondary)]"
                  >
                    old sales
                  </div>
                )}
                {r.dropPool && (() => {
                  const chip = dropPoolChip(r.dropPool)
                  return (
                    <div
                      title={chip.title}
                      className="mt-1 inline-block rounded border border-[color:var(--rpc-border)] bg-[var(--rpc-surface-raised)] px-1.5 py-0.5 text-[9px] font-semibold text-[color:var(--rpc-text-secondary)]"
                    >
                      {chip.label}
                    </div>
                  )
                })()}
                {r.isRareSinglePack && (
                  <div
                    title={RARE_SINGLE_TITLE}
                    className="mt-1 inline-block rounded border border-amber-900 bg-amber-950/40 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300"
                  >
                    Single rare edition
                  </div>
                )}
                {(() => {
                  const chip = depletionChip(r.poolMixFlat ? null : r.poolDepletionPct, r.editionCount)
                  if (!chip) return null
                  return (
                    <div
                      title={POOL_DEPLETION_TITLE}
                      className="mt-1 inline-block rounded border border-orange-900 bg-orange-950/40 px-1.5 py-0.5 text-[9px] font-semibold text-orange-300"
                    >
                      {chip.label}
                    </div>
                  )
                })()}
              </div>
            </div>
            <div className="mt-2">
              <DualPriceCell row={r} layout="stacked" />
            </div>
            {(r.grossEV != null || r.typicalEv != null) && (
              <div className="mt-1.5 flex items-center gap-2 flex-wrap text-[11px] text-[color:var(--rpc-text-secondary)] tabular-nums">
                <span>Actual EV <span className="font-semibold text-[color:var(--rpc-text-primary)]">{fmtPrice(r.grossEV)}</span></span>
                {r.typicalEv != null && (
                  <>
                    <span className="text-[color:var(--rpc-text-muted)]">·</span>
                    <span>Typical <span className="font-semibold text-[color:var(--rpc-text-primary)]">{fmtPrice(r.typicalEv)}</span></span>
                  </>
                )}
                {(() => {
                  const gp = r.grailPremium
                  const lottery =
                    gp != null && r.grossEV != null && r.grossEV > 0 &&
                    gp >= 0.5 && gp >= 0.15 * r.grossEV
                  if (!lottery) return null
                  return (
                    <span
                      title={GRAIL_PREMIUM_TITLE}
                      className="inline-block rounded border border-fuchsia-900 bg-fuchsia-950/40 px-1.5 py-0.5 text-[9px] font-semibold text-fuchsia-300"
                    >
                      🎰 +{fmtPrice(gp)}
                    </span>
                  )
                })()}
              </div>
            )}
            <div className="mt-2 flex items-center gap-3 text-xs text-[color:var(--rpc-text-secondary)]">
              {fmtSlotsLine(r.slots, r.packType) && (
                <>
                  <span className="tabular-nums">{fmtSlotsLine(r.slots, r.packType)}</span>
                  <span>·</span>
                </>
              )}
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                style={textSafeChip(coverageChipClass(r.fmvCoverage))}
              >
                Cov {r.fmvCoverage == null ? '—' : fmtPct(r.fmvCoverage)}
              </span>
              {r.onAction ? (
                <button
                  onClick={r.onAction}
                  className="ml-auto rounded border border-[color:var(--rpc-border)] bg-[color:var(--rpc-surface-raised)] px-2.5 py-1 text-[11px] font-semibold text-[color:var(--rpc-text-primary)] hover:bg-[color:var(--rpc-surface-hover)] transition"
                >
                  {r.actionLabel ?? 'Analyze'}
                </button>
              ) : r.buyUrl ? (
                <a
                  href={r.buyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => trackPackBuyClick(collection, r, r.buyUrl!, 'pack_table_mobile')}
                  className="ml-auto rounded border border-emerald-700 bg-emerald-900/40 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-900/70 transition"
                >
                  Buy ↗
                </a>
              ) : r.detailHref ? (
                <Link
                  href={r.detailHref} onClick={() => trackPackOpen(r)}
                  prefetch={false}
                  className="ml-auto rounded border border-[color:var(--rpc-border)] bg-[color:var(--rpc-surface-raised)] px-2.5 py-1 text-[11px] font-semibold text-[color:var(--rpc-text-primary)] hover:bg-[color:var(--rpc-surface-hover)] transition"
                >
                  Details
                </Link>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      {sorted.length > mobileShown.length && (
        <div className="md:hidden flex items-center justify-center gap-3 flex-wrap" data-testid="pack-cards-mobile-pager" style={{ marginTop: 12, fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)', color: 'var(--rpc-text-muted)' }}>
          <span>{mobileShown.length} OF {sorted.length} PACKS</span>
          <button
            type="button"
            className="rpc-chip min-h-[44px]"
            onClick={() => { track('pack-show-more', { collection, surface: 'mobile' }); setMobileSel({ rows, sortKey, sortDir, n: mobileShown.length + MOBILE_PACK_PAGE }) }}
          >
            SHOW {Math.min(MOBILE_PACK_PAGE, sorted.length - mobileShown.length)} MORE PACKS
          </button>
        </div>
      )}
      {sorted.length > shown.length && (
        <div className="hidden md:flex items-center justify-center gap-3 flex-wrap" data-testid="pack-table-pager" style={{ marginTop: 12, fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)', color: 'var(--rpc-text-muted)' }}>
          <span>SHOWING {shown.length} OF {sorted.length}</span>
          <button
            type="button"
            className="rpc-chip min-h-[44px]"
            onClick={() => { track('pack-show-more', { collection, surface: 'desktop' }); setPageSel({ rows, sortKey, sortDir, n: shown.length + PACK_PAGE }) }}
          >
            SHOW {Math.min(PACK_PAGE, sorted.length - shown.length)} MORE
          </button>
        </div>
      )}
    </>
  )
}
