"use client"

// components/collection/CollectionMomentTable.tsx
// Step 3c of the wallet-collection monolith extraction (follows the view
// reducer, CollectionFilterBar and CollectionSortBar): the entire moment
// display region — mobile expandable cards AND the desktop table, including
// the per-row expanded panel (edition stats, cost basis, badges, recent sales,
// FMV-alert form) and the debug columns. JSX moved VERBATIM from
// app/(collections)/[collection]/collection/page.tsx; the page keeps all
// data-fetch/filter/sort state and passes it down. The FMV-alert form state
// (five useState pairs, used nowhere else) moved INTO this component.
import CandyWalletMovedNote from "@/components/collection/CandyWalletMovedNote"
import { isUfcAptosBinder, ufcBinderEmptyCopy, type UfcAptosState } from "@/lib/ufc-aptos"
import ChainTag from "@/components/collection/ChainTag"
import { Fragment, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { getEntityLabels } from "@/lib/entity-labels"
import { momentSubjectHref, setEntityHref, pinnacleRenderHref } from "@/lib/entity-href"
import { getCollection, marketplaceMomentUrl, collectionHasLocking, getCollectionUuid } from "@/lib/collections"
import { normalizeSetName, buildEditionScopeKey } from "@/lib/wallet-normalize"
import ExplainButton from "@/components/ExplainButton"
import { BADGE_TYPE_TO_TITLE } from "@/lib/topshot-badges"
import BadgeIcon from "@/components/BadgeIcon"
import SerialFmvBadge from "@/components/SerialFmvBadge"
import PriceBand30dBadge from "@/components/PriceBand30dBadge"
import { formatCurrency } from "@/lib/format"
import ThumbnailPreview from "@/components/collection/ThumbnailPreview"
import SerialBadge from "@/components/collection/SerialBadge"
import EditionRecentSales from "@/components/collection/EditionRecentSales"
import {
  type MomentRow,
  type WalletSearchResponse,
  type CollectionSeriesEntry,
} from "@/lib/collection/types"
import type { CollectionViewState } from "@/lib/collection/view-reducer"
import {
  ROOKIE_BADGES_HIDDEN_WHEN_THREE_STAR,
  BADGE_PILL_TITLES,
  seriesDisplayLabel,
  seriesIntToSeason,
  formatAcquiredAt,
  parallelLabel,
  isParallelRow,
  getSerial,
  getMint,
  getTraits,
  getLocked,
  isLockKnown,
  getThumbnailUrl,
  getBestAsk,
  getPrimarySerialBadge,
  debugReasonLabel,
  fmvDisplay,
} from "@/lib/collection/helpers"
import {
  momentTierColor,
  momentTierBgClass,
  momentHoloClass,
  computeMomentPnl,
  pnlColorClass,
  resolveMomentPnlBasis,
  resolveMomentBestOffer,
  computeAskFmvDelta,
  shouldShowAskBadge,
  fmtSignedFixed,
  fmtSignedUsd,
} from "@/lib/collection-moment-cells"
import { fmvBasis } from "@/lib/fmv-basis"
import { trackOutboundClick } from "@/lib/track-click"
// 2026-11-08 activity review: one collector clicked out to the marketplace from
// this table 134 times in two weeks; the in-app "View on RPC" link beside it logged
// nothing, so the two choices could not be compared.
import { track } from "@/lib/telemetry/track"
import { accentFill, accentText, labelOn } from "@/lib/accent-text"

// The one sanctioned per-value FMV honesty marker: plain-words "from asks" for
// an ASK_ONLY FMV (0.9x a single seller's ask, never traded). Never the
// confidence enum. `fmvDisplay(row).askDerived` gates it.
// 2026-10-18 (Trevor): confidence is internal only. A STALE price renders
// PLAIN — not greyed (`fmv.muted` is honoured only for the unpriced "—"), not
// dotted-underlined, no "may be inaccurate" — and keeps only the factual
// "No sales in 30+ days" tooltip.
// #215: a row capped at its edition's sales reads "capped at sales" instead.
function AskDerivedMark({ show, capped }: { show: boolean; capped?: boolean | "comparables" | "offers" }) {
  if (!show) return null
  const basis = fmvBasis("ASK_ONLY", capped)!
  return (
    <div title={basis.title} className="text-[10px] text-[color:var(--rpc-text-muted)] font-mono">
      {basis.label}
    </div>
  )
}

// ⚠ 2026-09-27 — THIS TABLE IS EVERY COLLECTION'S, not Top Shot's. Disney
// Pinnacle moved off its bespoke wallet page onto this one, which surfaced the
// Top Shot constants that had been rendering on every collection: a "View on
// Top Shot" link on an All Day / Golazos / UFC row, a `/moment/<id>` detail
// link (a moment_id is unique only WITHIN a collection — CLAUDE.md), and set
// links that 404 on Pinnacle. Each now comes from the collection.

/** Where a row opens on RPC. Pinnacle has a page per catalog render. */
export function momentRowHref(collectionSlug: string, row: Pick<MomentRow, "momentId" | "renderId" | "editionKey" | "chain">): string {
  // 2026-11-26: an Aptos-held UFC Moment has no Flow moment page; its edition page carries its
  // sales on both chains and the live Aptos ask.
  if (row.chain === "aptos") {
    return row.editionKey ? "/" + collectionSlug + "/edition/" + encodeURIComponent(row.editionKey) : "/" + collectionSlug + "/collection"
  }
  if (collectionSlug === "disney-pinnacle") {
    if (row.renderId) return pinnacleRenderHref(row.renderId)
    if (row.editionKey) return "/pinnacle/moment/" + encodeURIComponent(row.editionKey)
  }
  return "/moment/" + row.momentId
}

// The marketplace a collection's own moment link opens, by NAME. Candy's
// secondary market is Magic Eden; every other collection is its own site.
const MARKETPLACE_NAME: Record<string, string> = { "candy-mlb": "Magic Eden" }

/** "View on <marketplace>" for this row, or null where the collection has no per-moment URL. */
export function momentMarketplaceLink(collectionSlug: string, momentId: string, row?: Pick<MomentRow, "chain" | "raribleUrl">): { href: string; label: string } | null {
  if (row?.chain === "aptos") return row.raribleUrl ? { href: row.raribleUrl, label: "View on Rarible" } : null
  const href = marketplaceMomentUrl(collectionSlug, momentId)
  if (!href) return null
  const name = MARKETPLACE_NAME[collectionSlug] ?? getCollection(collectionSlug)?.label ?? collectionSlug
  return { href, label: "View on " + name }
}

// Outbound "View on <marketplace>" click → outbound_clicks. collectionSlug is
// the table's own collection (the match key with momentId — a moment id is
// unique only within a collection). No askPrice: these are HELD moments, and
// the row carries no listing price for them.
function trackMomentRowClick(collectionSlug: string, row: MomentRow, href: string, surface: string) {
  trackOutboundClick({
    surface,
    collection: collectionSlug,
    linkKind: "moment",
    destination: "native_moment_page",
    momentId: row.momentId,
    editionKey: row.editionKey ?? null,
    playerName: row.playerName,
    setName: row.setName,
    tier: row.tier ?? null,
    serial: row.serialNumber ?? row.serial ?? null,
    fmv: row.fmv ?? null,
    buyUrl: href,
  })
}

// Disney Pinnacle: Open / Open Event / Starter editions carry no serial numbers
// at all (~72% of holdings). "#-" there reads as data we failed to index.
function NotSerialised() {
  return (
    <span
      title="This Pinnacle edition type is not serialised — its mints carry no serial numbers. This is not missing data."
      className="text-[11px] italic text-[color:var(--rpc-text-muted)]"
    >
      not serialised
    </span>
  )
}

// One labelled number on the mobile card's stat grid (Team / FMV / Low Ask / …).
function MobileStat({ label, testId, children }: { label: string; testId: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0" data-rpc-card-stat={testId}>
      <dt className="text-[9px] font-mono uppercase tracking-wider text-[color:var(--rpc-text-muted)]">{label}</dt>
      <dd className="m-0 min-w-0">{children}</dd>
    </div>
  )
}

// Lock state pill (mobile cards + desktop rows) — THREE states, never two.
// `getLocked` alone collapses an unread lock into `false`, which would print
// "Unlocked" about a moment we never checked (a false claim about whether the
// user can sell it). Unknown gets its own muted pill. Callers render this only
// where the collection has locking at all (collectionHasLocking).
function LockPill({ row }: { row: MomentRow }) {
  const known = isLockKnown(row)
  const locked = known && getLocked(row)
  const label = !known ? "Lock ?" : locked ? "Locked" : "Unlocked"
  const title = !known ? "Lock state not checked yet" : locked ? "This moment is locked — it can't be listed or sold until it unlocks" : "This moment is unlocked"
  const style = locked
    ? { color: "var(--rpc-warning-text)", borderColor: "var(--rpc-warning)", background: "color-mix(in srgb, var(--rpc-warning) 12%, transparent)" }
    : { color: "var(--rpc-text-muted)", borderColor: "var(--rpc-border-hover)", background: "transparent" }
  return (
    <span
      className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide shrink-0"
      style={style}
      title={title}
      data-rpc-lock-state={!known ? "unknown" : locked ? "locked" : "unlocked"}
    >
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="4" y="11" width="16" height="10" rx="2" />
        {locked || !known ? <path d="M8 11V7a4 4 0 0 1 8 0v4" /> : <path d="M8 11V7a4 4 0 0 1 7.5-1.9" />}
      </svg>
      {label}
    </span>
  )
}

// Rows render in pages of COLLECTION_PAGE (2026-10-20). On desktop the tab
// auto-fetches EVERY page of the wallet (maxRows = Infinity in
// CollectionTabClient) and rendered every row: the test wallet's tab was ~21,000
// elements for 365 moments, and a 15K-moment wallet renders 15K rows. Only the
// RENDER is paged — every loaded row still feeds the filters, search and sort.
// The count resets when a filter or the sort changes, NOT when background pages
// append (the row array changes on every append, so keying on it would snap a
// reader's SHOW MORE back to the first page mid-load).
export const COLLECTION_PAGE = 100
// 2026-12-25 (phone design pass): a phone card is ~265px tall, so a page of 100 was ~27,000px of
// cards before the pager and everything under it (measured on the live binder at 390px:
// 32,000px in all). A phone pages by 25 (~6,600px); the pager says how many are shown of how
// many, and adds 25 at a time. A desktop row is ~40px and keeps 100.
export const COLLECTION_PAGE_PHONE = 25

export default function CollectionMomentTable(props: {
  isMobile: boolean
  filteredRows: MomentRow[]
  rowsCount: number
  summary: WalletSearchResponse["summary"]
  view: CollectionViewState
  toggleExpanded: (momentId: string) => void
  batchEditionStats: Map<string, { owned: number; locked: number }>
  costBasis: Map<string, { buyPrice: number; acquiredDate: string; fmvAtAcquisition: number | null; acquisitionMethod: string | null; costBasisLabel: string | null }>
  collectionSeriesMap: Map<number, CollectionSeriesEntry>
  collectionSlug: string
  badgeCollectionId: string
  connectedWallet: string | null
  ownerKey: string
  input: string
  hasSearched: boolean
  /** The wallet's first read is still open: an empty list is "not read yet", never "holds nothing" (2026-12-31). */
  stillReading?: "reading" | "checking" | "unread" | null
  loading: boolean
  showDebug: boolean
  // Returns null when the sealed-pack read FAILED, a number when it answered.
  // ⚠ Not `number` with 0 for both — an em-dash for a failed read is a measured
  // zero the reader cannot tell from the real one. See CollectionTabClient.
  // NULL when this collection has no sealed-pack source: the column is absent,
  // not a column of "?" (a read that never happens has not failed) and never a
  // column of another collection's packs (2026-10-19).
  getPackCount: ((setName: string) => number | null) | null
  // Collection brand accent (collectionObj?.accent ?? var(--rpc-red)) — used by
  // the mobile thumbnail fallback + the primary-badge stat chip.
  accent: string
  /** UFC Strike: the Aptos half's state, so an empty table never claims "none" while Aptos loads or failed. */
  ufcAptosStatus?: UfcAptosState["status"]
  /** UFC Strike: the searched wallet is an Aptos account (read live), so the empty copy names only Aptos. */
  ufcAptosDirect?: boolean
}) {
  const {
    isMobile, filteredRows, rowsCount, summary, view, toggleExpanded,
    batchEditionStats, costBasis, collectionSeriesMap, collectionSlug,
    badgeCollectionId, connectedWallet, ownerKey, input, hasSearched, stillReading,
    loading, showDebug, getPackCount, accent, ufcAptosStatus, ufcAptosDirect,
  } = props
  const router = useRouter()
  // ⛔ 2026-09-28: the All Day lock suppression (lockUntracked = the slug is
  // "nfl-all-day" → render lock figures as "—") is gone. It said to re-enable
  // "when a scheduled refresh lands"; one had, and since 2026-09-28 it checks every
  // row of every All Day wallet each cycle — the freshest lock data of any
  // collection. lib/portfolio-summary-compute.ts removed the same suppression on
  // 2026-09-13 as the mirror defect (an "unknown" that is actually KNOWN). Lock
  // state is decided per row (isLockKnown), never by collection slug.
  // Disney Pinnacle pins cannot be locked: no lock column, count, flag or
  // filter at all — "Held" alone (lib/collections.ts collectionHasLocking).
  const hasLocking = collectionHasLocking(collectionSlug)
  const heldLabel = hasLocking ? "Held / Locked" : "Held"
  const heldValue = function(c: { owned: number; locked: number }) {
    if (!hasLocking) return String(c.owned)
    return c.owned + " / " + c.locked
  }
  const labels = getEntityLabels(collectionSlug)
  const isPinnacle = collectionSlug === "disney-pinnacle"
  // ⚠ Pinnacle: the row's name is the PIN's name ("Welcome to Endor"), not the
  // character-page key (the Characters trait: "Ewok", "Wicket W. Warrick") —
  // 266 of 683 catalog names have no character page (measured 2026-09-27). The
  // name opens the pin itself, as it does on the Market tab.
  const subjectHref = (row: MomentRow): string =>
    isPinnacle ? momentRowHref(collectionSlug, row) : (momentSubjectHref(collectionSlug, row.playerName, row.team) ?? "#")
  // 2026-11-10: Candy holds CARDS on Solana and is looked up by wallet address only — its
  // binder said "Enter a username or wallet … to load its moments".
  const isCandy = collectionSlug === "candy-mlb"
  const unitNoun = isPinnacle ? "pins" : isCandy ? "cards" : "moments"
  // 2026-11-06 (390 px + desktop QA): before any wallet is loaded the table was
  // a header row over NOTHING — fifteen column labels and a blank. A first-time
  // visitor (the Binder tab is anonymous-public) got no sentence saying what to
  // do. Not an error state and not the post-search "nothing here" claim above;
  // a third, honest state: nothing has been asked for yet.
  const notSearchedCopy = "Enter " + (isCandy ? "a Solana wallet address" : "a username or wallet") + " above to load its " + unitNoun + " here \u2014 free, no sign-in."

  // "checking": the wallet may hold none, so nothing is promised.
  const stillReadingCopy = stillReading === "unread"
    ? "We haven't read this wallet's " + unitNoun + " yet. Search it again in about 15 minutes."
    : stillReading === "checking"
    ? "Checking this wallet for " + unitNoun + "\u2026"
    : "Reading this wallet\u2026 its " + unitNoun + " will appear here."

  // Task 2: FMV Alert UI state
  const [alertOpenMomentId, setAlertOpenMomentId] = useState<string | null>(null)
  const [alertTargetPrice, setAlertTargetPrice] = useState("")
  const [alertNotifType, setAlertNotifType] = useState<"email" | "telegram">("email")
  const [alertStatus, setAlertStatus] = useState<"idle" | "saving" | "success" | "error">("idle")
  const [alertError, setAlertError] = useState("")

  const rows = { length: rowsCount }

  const v = view
  const pageKey = JSON.stringify([
    collectionSlug, ownerKey, v.playerFilter, v.setFilter, v.seriesFilter, v.rarityFilter, v.lockedFilter, v.leagueFilter,
    v.searchWithin, v.sortKey, v.sortDirection, v.filterBadges, v.filterAutographs, v.badgeFilter, v.filterHasOffer,
    v.filterListed, v.filterLoanDefaultsOnly, v.filterDupsOnly,
  ])
  // `n` is null until SHOW MORE is pressed: the first page is then whatever the width's page
  // is, so a phone that hydrates after the server render lands on 25 without a stored 100.
  const pageStep = isMobile ? COLLECTION_PAGE_PHONE : COLLECTION_PAGE
  const [pageSel, setPageSel] = useState<{ key: string; n: number | null }>({ key: pageKey, n: null })
  const shownCount = pageSel.key === pageKey && pageSel.n != null ? pageSel.n : pageStep
  const shownRows = filteredRows.slice(0, shownCount)
  const pager = filteredRows.length > shownRows.length ? (
    <div className="flex items-center justify-center gap-3 flex-wrap" style={{ marginTop: 12, fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)", color: "var(--rpc-text-muted)" }}>
      <span>SHOWING {shownRows.length} OF {filteredRows.length}</span>
      <button
        type="button"
        className="rpc-chip min-h-[44px]"
        onClick={() => setPageSel({ key: pageKey, n: shownRows.length + pageStep })}
      >
        SHOW {Math.min(pageStep, filteredRows.length - shownRows.length)} MORE
      </button>
    </div>
  ) : null

  return (
    <>
        {/* Main table / mobile cards */}
        {isMobile ? (
          // rpc-binder-cards (2026-11-24): two sleeves per row once they fit (≥600px), art on top.
          <div className="rpc-binder-cards flex flex-col gap-2">
            {!hasSearched && !loading && rows.length === 0 ? (
              <div className="rpc-table-empty" data-testid="binder-not-searched">{notSearchedCopy}</div>
            ) : filteredRows.length === 0 && hasSearched && !loading ? (
              // The desktop table carries these two messages; the mobile branch
              // was a bare .map(), so an empty result rendered a BLANK area with
              // no explanation — on the primary phone surface. The two strings
              // are deliberately different claims: "you own nothing here" vs
              // "your filters are too tight". Collapsing them would tell a
              // collector holding 500 moments that they hold none.
              <div className="rpc-table-empty">
                {rows.length === 0
                  ? stillReading ? stillReadingCopy : (isUfcAptosBinder(collectionSlug) ? ufcBinderEmptyCopy(ufcAptosStatus ?? "none", ufcAptosDirect === true) : "No " + unitNoun + " found for this wallet on this collection.")
                  : "No " + unitNoun + " match your current filters. Try adjusting the filters above."}
                {rows.length === 0 && collectionSlug === "candy-mlb" ? <CandyWalletMovedNote /> : null}
              </div>
            ) : shownRows.map(function(row) {
              const expanded = !!view.expandedRows[row.momentId]
              const fmv = fmvDisplay(row)
              const mIsThreeStar = !!row.badgeInfo?.is_three_star_rookie
              const supaBadgesMraw = (row.badgeInfo?.badge_titles ?? []).filter(function(t) { return BADGE_PILL_TITLES.has(t) })
              const supaBadges = mIsThreeStar ? supaBadgesMraw.filter(function(t) { return !ROOKIE_BADGES_HIDDEN_WHEN_THREE_STAR.has(t) }) : supaBadgesMraw
              // Official on-chain badge types, same derivation as the desktop row.
              const mOfficialBadges = (row.officialBadges ?? [])
                .map(function(b) { return BADGE_TYPE_TO_TITLE[b] ?? null })
                .filter(function(t: string | null): t is string { return t !== null && BADGE_PILL_TITLES.has(t) })
                .filter(function(t: string) { return !mIsThreeStar || !ROOKIE_BADGES_HIDDEN_WHEN_THREE_STAR.has(t) })
              const scopeKey = buildEditionScopeKey({ editionKey: row.editionKey, setName: row.setName, playerName: row.playerName, parallel: row.parallel, subedition: row.subedition })
              const editionCounts = { owned: row.editionsOwned ?? batchEditionStats.get(scopeKey)?.owned ?? 0, locked: row.editionsLocked ?? batchEditionStats.get(scopeKey)?.locked ?? 0 }
              const cbMap = costBasis.get(row.flowId ?? "")
              const cb = cbMap ?? (row.costBasis != null || row.costBasisLabel ? { buyPrice: row.costBasis ?? 0, acquiredDate: row.acquiredAt ?? "", fmvAtAcquisition: null, acquisitionMethod: row.acquisitionMethod ?? null, costBasisLabel: row.costBasisLabel ?? null } : undefined)
              return (
                // Whole-card tap is a touch convenience; the keyboard/SR path is the
                // disclosure <button> beside the player name (#196), so this div
                // deliberately carries no role or key handler.
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                <div key={row.momentId} className="rpc-binder-card rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] overflow-hidden flex flex-col cursor-pointer" style={row.tier ? ({ "--rpc-binder-tier": momentTierColor(row.tier) } as React.CSSProperties) : undefined} onClick={function() { toggleExpanded(row.momentId) }} data-rpc-mobile-card="">
                  <div className="rpc-binder-card-body flex items-stretch" data-rpc-mobile-card-body="">
                  {/* Left column: the art alone, full card height. The fallback
                      (initials on the collection accent) holds the column when a
                      row has no art or the image fails, so the text column never
                      jumps left on one card and not the next. */}
                  {(function() {
                    const mThumb = getThumbnailUrl(row, collectionSlug)
                    const initials = (row.playerName ?? "")
                      .split(/\s+/)
                      .filter(Boolean)
                      .slice(0, 2)
                      .map(function(s) { return s[0]?.toUpperCase() ?? "" })
                      .join("")
                    return (
                      <Link
                        href={momentRowHref(collectionSlug, row)}
                        prefetch={false}
                        aria-label={row.playerName ?? "Open moment"}
                        className="rpc-binder-card-art relative shrink-0 self-stretch flex items-center justify-center border-r border-[color:var(--rpc-border)]"
                        // Art sits on a soft glow in its tier colour (2026-11-24) instead of a flat grey box.
                        style={{ /* labelOn/accentFill: initials that read on every collection accent */ background: mThumb ? (row.tier ? "radial-gradient(circle at 50% 45%, color-mix(in srgb, " + momentTierColor(row.tier) + " 26%, transparent) 0%, var(--rpc-surface-raised) 72%)" : "var(--rpc-surface-raised)") : accentFill(accent), color: labelOn(accent), fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 22, letterSpacing: "0.04em" }}
                        onClick={function(e) { e.stopPropagation() }}
                        data-rpc-mobile-thumb=""
                      >
                        {mThumb ? (
                          // object-contain (2026-11-17, Trevor): the art is wider than this 104px
                          // column, and object-cover cut both edges off the Moment.
                          <img
                            src={mThumb}
                            alt={row.playerName ?? ""}
                            loading="lazy"
                            className="absolute inset-0 h-full w-full object-contain text-transparent"
                            onError={function(e) {
                              const img = e.target as HTMLImageElement
                              img.style.display = "none"
                              if (img.parentElement) img.parentElement.style.background = accentFill(accent)
                            }}
                          />
                        ) : null}
                        <span aria-hidden="true">{initials || "—"}</span>
                      </Link>
                    )
                  })()}
                  <div className="flex-1 min-w-0 p-3 flex flex-col justify-center gap-1.5">
                  {/* Row 1: Player + Chevron */}
                  <div className="flex items-start justify-between gap-2">
                    {row.playerName ? (
                      <Link
                        href={subjectHref(row)}
                        prefetch={false}
                        onClick={function(e) { e.stopPropagation() }}
                        className="font-semibold text-[color:var(--rpc-text-primary)] text-sm leading-snug min-w-0 line-clamp-2"
                        style={{ textDecoration: "none" }}
                      >
                        {row.playerName}
                      </Link>
                    ) : (
                      <span className="font-semibold text-[color:var(--rpc-text-primary)] text-sm leading-snug min-w-0 line-clamp-2">—</span>
                    )}
                    {/* The disclosure control (#196): the card click stays as a mouse
                        convenience, but a role="button" card containing links is axe
                        nested-interactive, so keyboard/SR users get this button. */}
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-label={(expanded ? "Hide details for " : "Show details for ") + (row.playerName ?? (isPinnacle ? "this pin" : "this moment"))}
                      onClick={function(e) { e.stopPropagation(); toggleExpanded(row.momentId) }}
                      className="text-[color:var(--rpc-text-muted)] text-xs shrink-0 pt-0.5 px-1 bg-transparent border-0 cursor-pointer"
                    >
                      <span aria-hidden="true">{expanded ? "▾" : "›"}</span>
                    </button>
                  </div>
                  {/* Row 2: Tier + Lock state */}
                  {(row.tier || hasLocking || row.chain) && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <ChainTag chain={row.chain} />
                      {row.tier && (
                        <span className={"rounded px-1.5 py-0.5 text-[10px] font-bold shrink-0 " + momentTierBgClass(row.tier)} style={{ color: accentText(momentTierColor(row.tier)) }}>
                          {row.tier}
                        </span>
                      )}
                      {hasLocking && row.chain !== "aptos" && <LockPill row={row} />}
                    </div>
                  )}
                  {/* Row 2: Set + Series */}
                  <div className="text-xs text-[color:var(--rpc-text-secondary)]">
                    {setEntityHref(collectionSlug, row.setName, row.editionKey) ? (
                      <Link
                        href={setEntityHref(collectionSlug, row.setName, row.editionKey)!}
                        prefetch={false}
                        onClick={function(e) { e.stopPropagation() }}
                        style={{ color: "inherit", textDecoration: "none" }}
                      >
                        {normalizeSetName(row.setName)}
                      </Link>
                    ) : (
                      normalizeSetName(row.setName)
                    )}
                    &nbsp;&middot;&nbsp;{seriesIntToSeason(row.series, collectionSeriesMap) || "—"}
                  </div>
                  {/* Row 3: Serial, Badges */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {row.isSerialised === false && getSerial(row) == null ? <NotSerialised /> : <span className="text-xs font-mono text-[color:var(--rpc-text-primary)]">#{getSerial(row) ?? "-"}<span className="text-[color:var(--rpc-text-muted)]">/{getMint(row) ?? "-"}</span></span>}
                      <SerialBadge serial={row.serial} mintSize={row.mintSize} jerseyNumber={row.jerseyNumber} collection={collectionSlug} />
                      {editionCounts.owned > 1 && (
                        <span
                          className="text-[10px] font-mono text-[color:var(--rpc-text-secondary)]"
                          title={!hasLocking ? `You hold ${editionCounts.owned} of this edition` : `You hold ${editionCounts.owned} of this edition · ${editionCounts.locked} locked`}
                        >
                          ×{editionCounts.owned}{hasLocking && editionCounts.locked > 0 ? ` (${editionCounts.locked}🔒)` : ""}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 flex-wrap justify-center">
                      {mOfficialBadges.map(function(title) { return <BadgeIcon key={"m-official-" + title} title={title} collectionId={badgeCollectionId} /> })}
                      {supaBadges.filter(function(t) { return !mOfficialBadges.includes(t) }).map(function(title) { return <BadgeIcon key={"m-" + title} title={title} collectionId={badgeCollectionId} /> })}
                      {/* 2026-11-16 (Trevor, "badges look incorrect"): the card HID Rookie Year /
                          Premiere / Mint on a three-star rookie but never drew the Three-Star badge
                          that replaces them, so a 3★ rookie read as a bare Top Shot Debut. The
                          desktop row always drew it; the card now matches. */}
                      {mIsThreeStar && row.badgeInfo?.has_rookie_mint && (
                        <BadgeIcon key="m-three-star" title="Three-Star Rookie" collectionId={badgeCollectionId} />
                      )}
                    </div>
                  </div>
                  {/* Row 4 (2026-11-16, Trevor): the six numbers a collector checks, on the card itself
                      — Team · FMV · Low Ask · High Offer · Paid · Acquired — so nothing needs a tap.
                      Every cell has THREE states: a value, a plain-words chip (Pack / Gift / …), or "—".
                      "—" means we hold no reading; it never stands in for a zero. */}
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 m-0" data-rpc-mobile-card-stats="">
                    {!isPinnacle && (
                      <MobileStat label="Team" testId="team">
                        <span className="text-xs text-[color:var(--rpc-text-primary)] truncate block">{row.team ?? "—"}</span>
                      </MobileStat>
                    )}
                    <MobileStat label="FMV" testId="fmv">
                      <span
                        className={"text-sm font-mono " + (fmv.muted && !fmv.stale ? "text-[color:var(--rpc-text-muted)]" : "text-green-400")}
                        title={fmv.stale ? "No sales in 30+ days" : undefined}
                      >
                        {fmv.text}
                      </span>
                      <AskDerivedMark show={fmv.askDerived} capped={fmv.askCapped} />
                      {row.serialFmv ? <SerialFmvBadge data={row.serialFmv} /> : null}
                      {row.priceBand30d ? <PriceBand30dBadge data={row.priceBand30d} /> : null}
                    </MobileStat>
                    <MobileStat label="Low Ask" testId="low-ask">
                      {(function() {
                        const own = row.lowAsk ?? getBestAsk(row)
                        if (own != null) return <span className="text-xs font-mono text-[color:var(--rpc-text-primary)]">{formatCurrency(own)}</span>
                        if (row.editionLowAsk != null) {
                          return <span className="text-xs font-mono text-[color:var(--rpc-text-primary)]" title="The edition's lowest live listing">{formatCurrency(row.editionLowAsk)} <span className="text-[10px] text-[color:var(--rpc-text-muted)]">floor</span></span>
                        }
                        // A past SALE is not a listing — it never fills the Low Ask cell. Shown
                        // beside the dash, labelled, so the number is not lost.
                        return (
                          <span className="text-xs font-mono text-[color:var(--rpc-text-muted)]">
                            —{row.recentLow30d != null ? <span className="block text-[10px]" title="Lowest sale in the FMV window (30 days, widened to 90 for thin editions; older for a stale one) — not a listing">recent low {formatCurrency(row.recentLow30d)}</span> : null}
                          </span>
                        )
                      })()}
                    </MobileStat>
                    <MobileStat label="High Offer" testId="high-offer">
                      {(function() {
                        const best = resolveMomentBestOffer({ bestOffer: row.bestOffer, editionOffer: row.editionOffer, editionBestOffer: row.editionBestOffer, bestOfferType: row.bestOfferType })
                        if (!best) return <span className="text-xs font-mono text-[color:var(--rpc-text-muted)]">—</span>
                        return <span className="text-xs font-mono text-[color:var(--rpc-text-primary)]">{formatCurrency(best.val)} <span className="text-[10px] text-[color:var(--rpc-text-muted)]">{best.label}</span></span>
                      })()}
                    </MobileStat>
                    <MobileStat label="Paid" testId="paid">
                      {(function() {
                        const label = cb?.costBasisLabel ?? null
                        if (label === "Pack") return <span className="inline-block rounded border border-[color:var(--rpc-border-hover)] bg-[var(--rpc-surface-raised)] px-1.5 py-0.5 font-mono text-[10px] text-[color:var(--rpc-text-muted)]">PACK</span>
                        if (label === "Gift") return <span className="inline-block rounded border border-blue-900 bg-blue-900 px-1.5 py-0.5 font-mono text-[10px] text-blue-300">GIFT</span>
                        if (label === "Reward") return <span className="inline-block rounded border border-purple-900 bg-purple-900 px-1.5 py-0.5 font-mono text-[10px] text-purple-300">REWARD</span>
                        if (label === "Airdrop") return <span className="inline-block rounded border border-green-900 bg-green-900 px-1.5 py-0.5 font-mono text-[10px] text-green-400">AIRDROP</span>
                        // Desktop splits these across TWO columns: a Cost cell that shows any
                        // positive buyPrice, and a P&L cell whose basis comes from
                        // resolveMomentPnlBasis ("Bought"/"Loan"/"Tickets" are trusted as a purchase
                        // price, else lastPurchasePrice). The card renders both in one cell, so it
                        // derives each the same way — deriving one from the other is what once made
                        // the two layouts disagree (component-CollectionMomentTable-pnl-parity).
                        const shown = cb && cb.buyPrice > 0 ? cb.buyPrice : (row.lastPurchasePrice != null && row.lastPurchasePrice > 0 ? row.lastPurchasePrice : null)
                        if (shown == null) return <span className="text-xs font-mono text-[color:var(--rpc-text-muted)]">—</span>
                        const pnlBasis = resolveMomentPnlBasis(label, cb?.buyPrice, row.lastPurchasePrice)
                        const pnl = pnlBasis > 0 && row.fmv ? computeMomentPnl(row.fmv, pnlBasis) : null
                        return (
                          <span className="block" title={label === "Loan" ? "Acquired via loan default. The displayed price is the principal that was lent against this moment in USDCF (1:1 USD)." : undefined}>
                            <span className="text-xs font-mono text-[color:var(--rpc-text-primary)]">{label === "Loan" ? <span className="text-red-400">Loan Default </span> : null}{formatCurrency(pnl ? pnlBasis : shown)}</span>
                            {pnl ? <span className={"block text-[10px] font-mono " + pnlColorClass(pnl.positive)}>{fmtSignedUsd(pnl.pl)} ({fmtSignedFixed(pnl.plPct, 0)}%)</span> : null}
                          </span>
                        )
                      })()}
                    </MobileStat>
                    <MobileStat label="Acquired" testId="acquired">
                      <span className="text-xs font-mono text-[color:var(--rpc-text-primary)]">{row.acquiredAt ? formatAcquiredAt(row.acquiredAt, row.acquisitionMethod) : formatAcquiredAt(cb?.acquiredDate || null, cb?.acquisitionMethod)}</span>
                    </MobileStat>
                  </dl>
                  </div>
                  </div>
                  {/* Expanded content */}
                  {expanded && (
                    <div className="rpc-expand-panel mx-3 mb-3">
                      <div className="rpc-expand-section">
                        <div className="rpc-expand-section-eyebrow">Details</div>
                        <div className="rpc-expand-grid">
                          <div className="rpc-expand-field">
                            <div className="rpc-expand-field-label">Low Ask</div>
                            {/* 2026-11-14: fall back to the EDITION's live floor (editionLowAsk, #182) like the
                                card row and the desktop column do — the card read "Floor $1999.00" while this
                                panel read "—" for the same moment, because only THIS moment's own listing was read. */}
                            <div className="rpc-expand-field-value rpc-table-cell--mono">
                              {(row.lowAsk ?? getBestAsk(row)) != null
                                ? formatCurrency(row.lowAsk ?? getBestAsk(row))
                                : row.editionLowAsk != null
                                  ? <>{formatCurrency(row.editionLowAsk)} <span className="text-[10px] text-[color:var(--rpc-text-muted)]">floor</span></>
                                  : formatCurrency(null)}
                            </div>
                          </div>
                          <div className="rpc-expand-field">
                            <div className="rpc-expand-field-label">Best Offer</div>
                            <div className="rpc-expand-field-value rpc-table-cell--mono">{formatCurrency(row.bestOffer ?? row.editionBestOffer)}</div>
                          </div>
                          <div className="rpc-expand-field">
                            <div className="rpc-expand-field-label">FMV</div>
                            <div className="rpc-expand-field-value rpc-table-cell--mono">
                              {fmv.text} <ExplainButton context={`${row.playerName ?? ""} — ${row.setName ?? ""} (${row.editionKey ?? ""}) FMV ${fmv.text}`} question="How is this FMV calculated?" />
                              <AskDerivedMark show={fmv.askDerived} capped={fmv.askCapped} />
                            </div>
                          </div>
                          {/* Confidence field removed 2026-07-11 — build-time signal only. */}
                          <div className="rpc-expand-field">
                            <div className="rpc-expand-field-label">{heldLabel}</div>
                            <div className="rpc-expand-field-value rpc-table-cell--mono">{heldValue(editionCounts)}</div>
                          </div>
                        </div>
                      </div>
                      <div className="rpc-expand-section">
                        <div className="rpc-expand-section-eyebrow">Links</div>
                        <div className="flex flex-wrap gap-2">
                          <Link href={momentRowHref(collectionSlug, row)} prefetch={false} onClick={function(e) { e.stopPropagation(); track("moment-row-view-rpc", { collection: collectionSlug }) }} className="rpc-expand-link">View on RPC</Link>
                          {(function() { const m = momentMarketplaceLink(collectionSlug, row.momentId, row); return m ? <a href={m.href} target="_blank" rel="noopener noreferrer" onClick={function() { trackMomentRowClick(collectionSlug, row, m.href, "collection_table_mobile") }} className="rpc-expand-link">{m.label}</a> : null })()}
                        </div>
                      </div>
                      <div className="rpc-expand-section">
                        <div className="rpc-expand-section-eyebrow">Recent sales for this edition</div>
                        <EditionRecentSales editionKey={row.editionKey ?? null} mintCount={getMint(row)} collectionSlug={collectionSlug} />
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
            {summary && summary.remainingMoments > 0 && isMobile && (
              <div className="mt-3 rounded-lg border border-[color:var(--rpc-border-hover)] bg-[var(--rpc-surface)] px-3 py-2 text-center text-xs text-[color:var(--rpc-text-muted)]">
                Showing {rows.length} of {summary.totalMoments} {unitNoun} — open on desktop for full collection
              </div>
            )}
          </div>
        ) : (
        <div className="rpc-table-wrapper">
          <table className="rpc-table rpc-table--binder">
            <thead>
              <tr>
                <th scope="col">{labels.player}</th>
                <th scope="col" className="hidden sm:table-cell">Set</th>
                <th scope="col" className="hidden sm:table-cell">Series</th>
                <th scope="col" className="hidden md:table-cell">{isPinnacle ? labels.tier : "Rarity"}</th>
                <th scope="col" className="hidden sm:table-cell">Serial / Mint</th>
                <th scope="col" className="hidden lg:table-cell">{heldLabel}</th>
                {getPackCount && <th scope="col" className="hidden xl:table-cell">Packs</th>}
                <th scope="col" className="whitespace-nowrap">FMV</th>
                <th scope="col" className="hidden xl:table-cell">Paid</th>
                <th scope="col" className="hidden xl:table-cell">P&amp;L</th>
                <th scope="col" className="hidden lg:table-cell">Low Ask</th>
                <th scope="col" className="hidden lg:table-cell">Best Offer</th>
                <th scope="col" className="hidden xl:table-cell">Acquired</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {!hasSearched && !loading && rows.length === 0 ? (
                <tr>
                  <td colSpan={15} className="rpc-table-empty" data-testid="binder-not-searched">{notSearchedCopy}</td>
                </tr>
              ) : filteredRows.length === 0 && hasSearched && !loading ? (
                <tr>
                  <td colSpan={15} className="rpc-table-empty">
                    {rows.length === 0
                      ? stillReading ? stillReadingCopy : (isUfcAptosBinder(collectionSlug) ? ufcBinderEmptyCopy(ufcAptosStatus ?? "none", ufcAptosDirect === true) : "No " + unitNoun + " found for this wallet on this collection.")
                      : "No " + unitNoun + " match your current filters. Try adjusting the filters above."}
                    {rows.length === 0 && collectionSlug === "candy-mlb" ? <CandyWalletMovedNote /> : null}
                  </td>
                </tr>
              ) : shownRows.map(function(row) {
                const scopeKey = buildEditionScopeKey({ editionKey: row.editionKey, setName: row.setName, playerName: row.playerName, parallel: row.parallel, subedition: row.subedition })
                const editionCounts = { owned: row.editionsOwned ?? batchEditionStats.get(scopeKey)?.owned ?? 0, locked: row.editionsLocked ?? batchEditionStats.get(scopeKey)?.locked ?? 0 }
                const expanded = !!view.expandedRows[row.momentId]
                const primaryBadge = getPrimarySerialBadge(row)
                const isThreeStar = !!row.badgeInfo?.is_three_star_rookie
                const supaBadgesRaw = (row.badgeInfo?.badge_titles ?? []).filter(function(t) { return BADGE_PILL_TITLES.has(t) })
                const supaBadges = isThreeStar ? supaBadgesRaw.filter(function(t) { return !ROOKIE_BADGES_HIDDEN_WHEN_THREE_STAR.has(t) }) : supaBadgesRaw
                const officialBadgesRaw = row.officialBadges ?? []
                const officialBadges = officialBadgesRaw
                  .map(function(b) { return BADGE_TYPE_TO_TITLE[b] ?? null })
                  .filter(function(t: string | null): t is string { return t !== null && BADGE_PILL_TITLES.has(t) })
                  .filter(function(t: string) { return !isThreeStar || !ROOKIE_BADGES_HIDDEN_WHEN_THREE_STAR.has(t) })
                const fmv = fmvDisplay(row)
                const isLocked = getLocked(row)

                return (
                  <Fragment key={row.momentId}>
                    <tr
                      // Row click is a mouse convenience only. The keyboard path is the
                      // thumbnail <Link> to the same href (#196): a role="button" row
                      // that contains links is axe nested-interactive.
                      onClick={function(e) { const t = e.target as HTMLElement; if (t.closest("a,button,input,svg,video")) return; router.push(momentRowHref(collectionSlug, row)) }}
                      className={"group align-top cursor-pointer " + (expanded ? "rpc-table-row--expanded " : "")}
                    >
                      <td className="rpc-table-cell--player min-w-[160px]">
                        <div className="flex items-center gap-2">
                          {(() => {
                            const thumbUrl = getThumbnailUrl(row, collectionSlug)
                            const tierColorForPrev = momentTierColor(row.tier)
                            const holo = momentHoloClass(row.tier)
                            return (
                              <div className={"relative shrink-0" + (holo ? " " + holo : "")} style={{ width: 48, height: 64 }}>
                                {(function() {
                                  const initials = (row.playerName ?? "")
                                    .split(/\s+/)
                                    .filter(Boolean)
                                    .slice(0, 2)
                                    .map(function(s) { return s[0]?.toUpperCase() ?? "" })
                                    .join("")
                                  const fallback = (
                                    <Link
                                      href={momentRowHref(collectionSlug, row)}
                                      prefetch={false}
                                      aria-label={"Open " + (row.playerName ? row.playerName + " " : "") + (isPinnacle ? "pin" : "moment")}
                                      className="rounded flex items-center justify-center cursor-pointer"
                                      style={{ /* labelOn/accentFill: white on the brand red reads 4.36:1, on the other accents 2.2–4.0:1 */ width: 48, height: 64, background: accentFill(accent), color: labelOn(accent), fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 16, letterSpacing: "0.04em" }}
                                      onClick={function(e) { e.stopPropagation() }}
                                      title={row.playerName}
                                    >
                                      {initials || "—"}
                                    </Link>
                                  )
                                  if (!thumbUrl) return fallback
                                  return (
                                    <ThumbnailPreview thumbUrl={thumbUrl} playerName={row.playerName} tierColor={tierColorForPrev}>
                                      <Link href={momentRowHref(collectionSlug, row)} prefetch={false} aria-label={"Open " + (row.playerName ? row.playerName + " " : "") + (isPinnacle ? "pin" : "moment")} onClick={function(e) { e.stopPropagation() }} style={{ display: "inline-block", lineHeight: 0 }}>
                                      <img
                                        src={thumbUrl}
                                        alt={row.playerName}
                                        width={48}
                                        height={64}
                                        loading="lazy"
                                        className="rounded object-contain cursor-pointer"
                                        style={{ width: 48, height: 64, background: "var(--rpc-surface)" }}
                                        onError={function(e) {
                                          const img = e.target as HTMLImageElement
                                          img.style.display = "none"
                                          const parent = img.parentElement
                                          if (parent && !parent.querySelector("[data-rpc-fallback]")) {
                                            const div = document.createElement("div")
                                            div.setAttribute("data-rpc-fallback", "1")
                                            // img onError fallback: the label/fill pair that reads on every accent (lib/accent-text.ts)
                                            div.style.cssText = "width:48px;height:64px;border-radius:4px;display:flex;align-items:center;justify-content:center;color:" + labelOn(accent) + ";font-family:var(--font-display);font-weight:900;font-size:16px;letter-spacing:0.04em;background:" + accentFill(accent)
                                            div.textContent = initials || "—"
                                            parent.appendChild(div)
                                          }
                                        }}
                                      />
                                      </Link>
                                    </ThumbnailPreview>
                                  )
                                })()}
                              </div>
                            )
                          })()}
                          <div>
                            <div className="font-semibold text-[color:var(--rpc-text-primary)] text-sm">
                              {row.playerName ? (
                                <Link
                                  href={subjectHref(row)}
                                  prefetch={false}
                                  style={{ color: "inherit", textDecoration: "none" }}
                                >
                                  {row.playerName}
                                </Link>
                              ) : (
                                <span>—</span>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap gap-1 items-center">
                              <ChainTag chain={row.chain} />
                              {hasLocking && row.chain !== "aptos" && <LockPill row={row} />}
                              {officialBadges.map(function(title) { return <BadgeIcon key={"official-" + title} title={title} collectionId={badgeCollectionId} /> })}
                              {supaBadges.map(function(title) { return <BadgeIcon key={"supa-" + title} title={title} collectionId={badgeCollectionId} /> })}
                              {row.badgeInfo?.is_three_star_rookie && row.badgeInfo?.has_rookie_mint && (
                                <BadgeIcon title="Three-Star Rookie" collectionId={badgeCollectionId} />
                              )}
                            </div>
                            {row.acquisitionMethod && (() => {
                                const acqConfig: Record<string, { label: string; icon: string; prefix?: string; color: string; title?: string }> = {
                                  pack_pull: { label: "PACK", icon: "M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4", color: "20,184,166" },
                                  marketplace: { label: "MKT", icon: "", color: "161,161,170" },
                                  challenge_reward: { label: "REWARD", icon: "M12 15l-2 5h4l-2-5zm-4-3a4 4 0 0 1 8 0H8zm-2-2h12l1-2H5l1 2zm3-4h6V3H9v3z", color: "245,158,11" },
                                  gift: { label: "GIFT", icon: "", prefix: "🎁 ", color: "168,85,247" },
                                  loan_default: { label: "LOAN DEFAULT", icon: "M14 11l7-7M9 7l7 7M3 21l4-4M9 11l4 4M14 4l6 6M3 13l8 8", color: "239,68,68", title: "Acquired via loan default. The displayed price is the principal that was lent against this moment in USDCF (1:1 USD)." },
                                  store_purchase: { label: "STORE", icon: "", color: "245,158,11", title: "Bought in Top Shot's rewards store with Trade Tickets, or with points before December 2026. The cost counts each ticket at the lowest price any Top Shot Moment is listed at; points have no dollar cost." },
                                  airdrop: { label: "AIRDROP", icon: "", color: "52,211,153" },
                                  unknown: { label: "? UNVERIFIED", icon: "", color: "113,113,122" },
                                }
                                const cfg = acqConfig[row.acquisitionMethod!]
                                if (!cfg) return null
                                return (
                                  <div className="mt-1">
                                    <span title={cfg.title} className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium" style={{ background: "rgba(" + cfg.color + ",0.12)", color: accentText("rgb(" + cfg.color + ")"), border: "1px solid rgba(" + cfg.color + ",0.3)" }}>
                                      {cfg.icon && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={cfg.icon}/></svg>}
                                      {cfg.prefix ?? ""}{cfg.label}
                                    </span>
                                  </div>
                                )
                              })()}
                          </div>
                        </div>
                      </td>
                      <td className="text-sm hidden sm:table-cell">
                        {setEntityHref(collectionSlug, row.setName, row.editionKey) ? (
                          <Link
                            href={setEntityHref(collectionSlug, row.setName, row.editionKey)!}
                            prefetch={false}
                            style={{ color: "inherit", textDecoration: "none" }}
                          >
                            {normalizeSetName(row.setName)}
                          </Link>
                        ) : (
                          normalizeSetName(row.setName)
                        )}
                        {/* 2026-11-24: the Parallel column read "Base" on nearly every row and pushed the
                            table past 1280 px. A parallel now shows here, only on the rows that are one. */}
                        {isParallelRow(row) ? (
                          <div className="mt-1">
                            <span data-testid="set-parallel" className="inline-block whitespace-nowrap rounded border border-[color:var(--rpc-border-hover)] px-1.5 py-0.5 text-[10px] font-medium text-[color:var(--rpc-text-secondary)]">
                              {parallelLabel(row)}
                            </span>
                          </div>
                        ) : null}
                      </td>
                      {/* 2026-11-24: "Series 2024-25" wrapped over three lines in a narrow column. Each part of the
                          label stays whole; the only break allowed is before the season ("Series 1 / 2019-20").
                          A fully nowrap cell pushed the table 52 px wider at 1280. */}
                      <td className="text-sm hidden sm:table-cell">
                        {seriesDisplayLabel(row.series, collectionSeriesMap).split(" · ").map(function(part, i) {
                          return <span key={i} className="whitespace-nowrap">{i > 0 ? " · " : ""}{part}{i === 0 ? " " : ""}</span>
                        })}
                      </td>
                      <td className="text-sm hidden md:table-cell">{row.tier ?? "—"}</td>
                      <td className="rpc-table-cell--mono hidden sm:table-cell">
                        <div className={"inline-flex min-w-[80px] flex-col rounded-lg border px-2 py-1 " + (primaryBadge ? "" : "border-[color:var(--rpc-border)] bg-[var(--rpc-black)]")} style={primaryBadge ? { borderColor: accent, backgroundColor: accent + "1A" } : undefined}>
                          <SerialBadge serial={row.serial} mintSize={row.mintSize} jerseyNumber={row.jerseyNumber} collection={collectionSlug} />
                          <div className={"text-sm font-black flex items-center gap-1 " + (primaryBadge ? "" : "text-[color:var(--rpc-text-primary)]")} style={primaryBadge ? { color: accentText(accent) } : undefined}>
                            {row.isSerialised === false && getSerial(row) == null ? <NotSerialised /> : <span>{"#" + (getSerial(row) ?? "-")}</span>}
                          </div>
                          <div className="text-xs text-[color:var(--rpc-text-secondary)]">{"/ " + (getMint(row) ?? "-")}</div>
                          {primaryBadge ? <div className="mt-1 rounded bg-[var(--rpc-surface-raised)] px-1 py-0.5 text-[9px] font-bold text-[color:var(--rpc-text-primary)]">{primaryBadge}</div> : null}
                        </div>
                      </td>
                      <td className="text-sm hidden lg:table-cell">
                        <div>{heldValue(editionCounts)}</div>
                        {row.badgeInfo && row.badgeInfo.circulation_count != null && row.badgeInfo.circulation_count > 0 && !(row.badgeInfo.circulation_count === 1 || row.tier?.toUpperCase() === "ULTIMATE") && (
                          <div className="mt-1 text-[10px] text-[color:var(--rpc-text-muted)] font-mono leading-tight" title={"Minted: " + row.badgeInfo.circulation_count + " · Owned: " + row.badgeInfo.owned + " · For Sale: " + (row.badgeInfo.for_sale_by_collectors ?? "?") + " · In Packs: " + row.badgeInfo.hidden_in_packs + " · Burned: " + row.badgeInfo.burned}>
                            <span>{row.badgeInfo.circulation_count.toLocaleString("en-US")} minted</span>
                            {row.badgeInfo.burned > 0 && <span className="text-red-400"> · {row.badgeInfo.burned} burned</span>}
                            {row.badgeInfo.hidden_in_packs > 0 && <span> · {row.badgeInfo.hidden_in_packs} in packs</span>}
                          </div>
                        )}
                        {(row.badgeInfo?.circulation_count === 1 || row.tier?.toUpperCase() === "ULTIMATE") && (
                          <div className="mt-1 text-[10px] text-purple-400 font-mono">1/1</div>
                        )}
                      </td>
                      {getPackCount && <td className="text-sm hidden xl:table-cell">
                        {(function() {
                          const count = getPackCount(row.setName)
                          if (count === null) {
                            return (
                              <span
                                className="text-[color:var(--rpc-text-muted)]"
                                title="Sealed pack data is unavailable right now — this is not a count of zero."
                              >
                                ?
                              </span>
                            )
                          }
                          if (!count) return <span className="text-[color:var(--rpc-text-muted)]">—</span>
                          return (
                            <a href={"/" + collectionSlug + "/packs?wallet=" + encodeURIComponent(input.trim())} className="hover:opacity-80" style={{ color: accentText(accent) }}>
                              {count + (count === 1 ? " pack" : " packs")}
                            </a>
                          )
                        })()}
                      </td>}
                      <td className="rpc-table-cell--mono min-w-[90px] whitespace-nowrap">
                        <div
                          className={"font-semibold text-sm " + (fmv.muted && !fmv.stale ? "text-[color:var(--rpc-text-muted)]" : "text-[color:var(--rpc-text-primary)]")}
                          title={fmv.stale ? "No sales in 30+ days" : undefined}
                        >
                          {fmv.text}
                        </div>
                        <AskDerivedMark show={fmv.askDerived} capped={fmv.askCapped} />
                        {row.serialFmv ? <div className="mt-0.5"><SerialFmvBadge data={row.serialFmv} /></div> : null}
                        {row.priceBand30d ? <div className="mt-0.5"><PriceBand30dBadge data={row.priceBand30d} /></div> : null}
                        {(function() {
                          const d = computeAskFmvDelta(row.marketConfidence, row.fmv, row.lowAsk)
                          if (!d) return null
                          return (
                            <div className={"text-[10px] font-mono " + d.colorClass}>
                              {d.label}
                            </div>
                          )
                        })()}
                        {(function() {
                          const ask = getBestAsk(row)
                          if (!shouldShowAskBadge(ask, row.fmv)) return null
                          return <div className="text-[10px] text-[color:var(--rpc-text-muted)] font-mono">Ask {formatCurrency(ask as number)}</div>
                        })()}
                        {row.lastPurchasePrice != null && row.lastPurchasePrice > 0 && (
                          <div className="text-[9px] text-[color:var(--rpc-text-muted)] font-mono">Paid {formatCurrency(row.lastPurchasePrice)}</div>
                        )}
                      </td>
                      <td className="text-sm hidden xl:table-cell" title={row.acquisitionMethod === "loan_default" ? "Acquired via loan default. The displayed price is the principal that was lent against this moment in USDCF (1:1 USD)." : undefined}>
                        {(function() {
                          const cbMap = costBasis.get(row.flowId ?? "")
                          const cb = cbMap ?? (row.costBasis != null || row.costBasisLabel ? { buyPrice: row.costBasis ?? 0, acquiredDate: row.acquiredAt ?? "", fmvAtAcquisition: null, acquisitionMethod: row.acquisitionMethod ?? null, costBasisLabel: row.costBasisLabel ?? null } : undefined)
                          const src = (row.acquisitionSource ?? "").toLowerCase()
                          const TS_SOURCES = new Set(["browser_backfill", "smm_final", "wallet_search", "progressive_classify", "sales_backfill"])
                          let sourcePill: React.ReactNode = null
                          if (src && TS_SOURCES.has(src)) {
                            sourcePill = <span className="ml-1 inline-flex items-center rounded px-1 py-0 font-mono text-[9px] font-semibold text-[color:var(--rpc-red-text)]" style={{ border: "1px solid rgba(239,68,68,0.35)", background: "rgba(239,68,68,0.10)" }}>TS</span>
                          }
                          if (cb) {
                            const label = cb.costBasisLabel
                            if (label === "Bought" && cb.buyPrice > 0) return <span className="font-mono text-[color:var(--rpc-text-primary)]">{formatCurrency(cb.buyPrice)}{sourcePill}</span>
                            if (label === "Pack") return <span className="inline-block rounded border border-[color:var(--rpc-border-hover)] bg-[var(--rpc-surface-raised)] px-1.5 py-0.5 font-mono text-[10px] text-[color:var(--rpc-text-muted)]">PACK</span>
                            if (label === "Loan" && cb.buyPrice > 0) return <span className="font-mono"><span className="text-red-400">Loan Default</span> <span className="text-[color:var(--rpc-text-primary)]">{formatCurrency(cb.buyPrice)}</span>{sourcePill}</span>
                            if (label === "Gift") return <span className="inline-block rounded border border-blue-900 bg-blue-900 px-1.5 py-0.5 font-mono text-[10px] text-blue-300">GIFT</span>
                            if (label === "Reward") return <span className="inline-block rounded border border-purple-900 bg-purple-900 px-1.5 py-0.5 font-mono text-[10px] text-purple-300">REWARD</span>
                            if (label === "Airdrop") return <span className="inline-block rounded border border-green-900 bg-green-900 px-1.5 py-0.5 font-mono text-[10px] text-green-400">AIRDROP</span>
                            if (cb.buyPrice > 0) return <span className="font-mono text-[color:var(--rpc-text-primary)]">{formatCurrency(cb.buyPrice)}{sourcePill}</span>
                          }
                          if (row.lastPurchasePrice != null && row.lastPurchasePrice > 0) return <span className="font-mono text-[color:var(--rpc-text-secondary)]">{formatCurrency(row.lastPurchasePrice)}{sourcePill}</span>
                          return <span className="text-[color:var(--rpc-text-muted)]">—</span>
                        })()}
                      </td>
                      <td className="text-sm hidden xl:table-cell">
                        {(function() {
                          const currentFmv = row.fmv
                          if (!currentFmv) return <span className="text-[color:var(--rpc-text-muted)]">—</span>
                          const cbMap = costBasis.get(row.flowId ?? "")
                          const cbObj = cbMap ?? (row.costBasis != null || row.costBasisLabel ? { buyPrice: row.costBasis ?? 0, costBasisLabel: row.costBasisLabel ?? null } : undefined)
                          const basis = resolveMomentPnlBasis(cbObj?.costBasisLabel, cbObj?.buyPrice, row.lastPurchasePrice)
                          if (!basis || basis <= 0) return <span className="text-[color:var(--rpc-text-muted)]">—</span>
                          const { pl, plPct, positive } = computeMomentPnl(currentFmv, basis)
                          const color = pnlColorClass(positive)
                          return (
                            <div className={"font-mono " + color}>
                              <div>{fmtSignedUsd(pl)}</div>
                              <div className="text-[10px]">{fmtSignedFixed(plPct, 0)}%</div>
                            </div>
                          )
                        })()}
                      </td>
                      <td className="rpc-table-cell--mono text-sm hidden lg:table-cell">
                        {row.lowAsk != null ? (
                          <span style={{ color: row.fmv && row.lowAsk < row.fmv ? accentText("#22c55e") : accentText("#9ca3af") }}>
                            {formatCurrency(row.lowAsk)}
                          </span>
                        ) : row.editionLowAsk != null ? (
                          <span style={{ color: row.fmv && row.editionLowAsk < row.fmv ? accentText("#22c55e") : accentText("#9ca3af") }}>
                            {formatCurrency(row.editionLowAsk)}
                            <span className="ml-1 text-[10px] text-[color:var(--rpc-text-muted)]">floor</span>
                          </span>
                        ) : row.recentLow30d != null ? (
                          <span className="text-[color:var(--rpc-text-muted)]" title="Lowest sale in the FMV window (30 days, widened to 90 for thin editions; older for a stale one) — not a listing">
                            {formatCurrency(row.recentLow30d)}
                            <span className="ml-1 text-[10px] text-[color:var(--rpc-text-muted)]">recent low</span>
                          </span>
                        ) : (
                          <span className="text-[color:var(--rpc-text-muted)]">—</span>
                        )}
                      </td>
                      <td className="rpc-table-cell--mono text-sm hidden lg:table-cell">
                        {(function() {
                          // Show the higher of edition vs serial offer
                          const best = resolveMomentBestOffer({ bestOffer: row.bestOffer, editionOffer: row.editionOffer, editionBestOffer: row.editionBestOffer, bestOfferType: row.bestOfferType })
                          if (!best) return <span className="text-[color:var(--rpc-text-muted)]">—</span>
                          return (
                            <div>
                              <div className="text-[color:var(--rpc-text-secondary)] font-semibold">{formatCurrency(best.val)}</div>
                              <div className="text-[10px] font-mono text-[color:var(--rpc-text-muted)]">{best.label} offer</div>
                              {best.val > (getBestAsk(row) ?? Infinity) && (
                                <span className="inline-block mt-0.5 rounded bg-emerald-950 px-1.5 py-0.5 text-[10px] font-bold text-emerald-400 border border-emerald-800">Flip</span>
                              )}
                            </div>
                          )
                        })()}
                      </td>
                      <td className="rpc-table-cell--muted text-xs hidden xl:table-cell">
                        <div>{formatAcquiredAt(row.acquiredAt, row.acquisitionMethod)}</div>
                        {(() => {
                          const acqPillMap: Record<string, { label: string; cls: string; title?: string }> = {
                            pack_pull:        { label: "PACK",         cls: "bg-green-950 text-green-300 border border-green-800" },
                            marketplace:      { label: "MKT",          cls: "bg-[var(--rpc-surface-raised)] text-[color:var(--rpc-text-secondary)] border border-[color:var(--rpc-border-hover)]" },
                            challenge_reward: { label: "REWARD",       cls: "bg-amber-950 text-amber-300 border border-amber-800" },
                            gift:             { label: "🎁 GIFT",      cls: "bg-purple-950 text-purple-300 border border-purple-700" },
                            loan_default:     { label: "LOAN DEFAULT", cls: "bg-red-950 text-red-300 border border-red-800", title: "Acquired via loan default. The displayed price is the principal that was lent against this moment in USDCF (1:1 USD)." },
                            store_purchase:   { label: "STORE",        cls: "bg-amber-950 text-amber-300 border border-amber-800", title: "Bought in Top Shot's rewards store with Trade Tickets, or with points before December 2026. The cost counts each ticket at the lowest price any Top Shot Moment is listed at; points have no dollar cost." },
                            airdrop:          { label: "AIRDROP",      cls: "bg-emerald-950 text-emerald-300 border border-emerald-800" },
                          }
                          const cfg = row.acquisitionMethod ? acqPillMap[row.acquisitionMethod] : null
                          if (!cfg) return null
                          return <span title={cfg.title} className={"mt-0.5 inline-block text-[9px] font-bold px-1 py-0.5 rounded " + cfg.cls}>{cfg.label}</span>
                        })()}
                      </td>
                      <td>
                        <div className="flex items-center gap-1.5 relative">
                          <button onClick={function() { toggleExpanded(row.momentId) }} className="rounded-lg border border-[color:var(--rpc-border-hover)] px-2 py-1 text-xs text-[color:var(--rpc-text-primary)] hover:bg-[var(--rpc-surface)]">
                            {expanded ? "Hide" : "Show"}
                          </button>
                          {/* Task 2: FMV Alert bell */}
                          <button
                            onClick={function(e) { e.stopPropagation(); if (alertOpenMomentId === row.momentId) { setAlertOpenMomentId(null) } else { setAlertOpenMomentId(row.momentId); setAlertTargetPrice(row.fmv ? (Math.round(row.fmv * 0.85 * 100) / 100).toString() : ""); setAlertNotifType("email"); setAlertStatus("idle"); setAlertError("") } }}
                            className="rounded-lg border border-[color:var(--rpc-border-hover)] px-2 py-1 text-xs hover:bg-[var(--rpc-surface)]"
                            title="Set FMV alert"
                            aria-label="Set FMV alert"
                            aria-expanded={alertOpenMomentId === row.momentId}
                            style={{ color: alertOpenMomentId === row.momentId ? accentText(accent) : accentText("#a1a1aa") }}
                          >
                            <span aria-hidden="true">{"\uD83D\uDD14"}</span>
                          </button>
                          {alertOpenMomentId === row.momentId && (
                            <div role="presentation" onClick={function(e) { e.stopPropagation() }} style={{ position: "absolute", top: "100%", right: 0, zIndex: 50, background: "var(--rpc-surface)", border: "1px solid #3f3f46", borderRadius: 8, padding: 12, width: 240, marginTop: 4 }}>
                              <div style={{ fontFamily: "var(--font-mono)", fontSize: 9, color: "var(--rpc-text-muted)", letterSpacing: "0.1em", marginBottom: 8 }}>SET FMV ALERT</div>
                              <div style={{ marginBottom: 8 }}>
                                <label htmlFor="rpc-alert-target-price" style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: accentText("#a1a1aa"), display: "block", marginBottom: 4 }}>Target Price ($)</label>
                                <input id="rpc-alert-target-price" type="number" min="0" step="0.01" value={alertTargetPrice} onChange={function(e) { setAlertTargetPrice(e.target.value) }} style={{ width: "100%", background: "var(--rpc-surface)", border: "1px solid #3f3f46", borderRadius: 6, padding: "6px 8px", color: "var(--rpc-text-primary)", fontFamily: "var(--font-mono)", fontSize: 12, outline: "none" }} />
                              </div>
                              <div style={{ marginBottom: 10 }}>
                                <span id="rpc-alert-notify-label" style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: accentText("#a1a1aa"), display: "block", marginBottom: 4 }}>Notify via</span>
                                <div role="radiogroup" aria-labelledby="rpc-alert-notify-label" style={{ display: "flex", gap: 8 }}>
                                  {(["email", "telegram"] as const).map(function(t) {
                                    return <label key={t} style={{ display: "flex", alignItems: "center", gap: 4, fontFamily: "var(--font-mono)", fontSize: 11, color: alertNotifType === t ? "var(--rpc-text-primary)" : "var(--rpc-text-muted)", cursor: "pointer" }}><input type="radio" name="alert-notif" checked={alertNotifType === t} onChange={function() { setAlertNotifType(t) }} style={{ accentColor: accent }} />{t === "email" ? "Email" : "Telegram"}</label>
                                  })}
                                </div>
                              </div>
                              {alertStatus === "success" && <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: accentText("#4ade80"), marginBottom: 6 }}>Alert set!</div>}
                              {alertStatus === "error" && (
                                <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-danger-text)", marginBottom: 6 }}>
                                  {alertError === "signed_out" ? (
                                    <>
                                      <a href={"/login?redirect=" + encodeURIComponent(typeof window !== "undefined" ? window.location.pathname + window.location.search : "/nba-top-shot/collection")} style={{ color: accentText(accent), textDecoration: "underline" }}>Sign in</a> to save price alerts
                                    </>
                                  ) : (
                                    "Failed to set alert"
                                  )}
                                </div>
                              )}
                              <button
                                disabled={alertStatus === "saving"}
                                onClick={function() {
                                  const ownerWallet = connectedWallet || ownerKey || input.trim()
                                  if (!ownerWallet) {
                                    setAlertStatus("error")
                                    setAlertError("signed_out")
                                    return
                                  }
                                  setAlertStatus("saving")
                                  fetch("/api/alerts", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({
                                      owner_key: ownerWallet,
                                      edition_key: row.editionKey || "",
                                      player_name: row.playerName,
                                      set_name: row.setName,
                                      // "price_below" is /api/alerts' spelling; the legacy
                                      // "below_price" 400'd every save until 2026-10-09.
                                      alert_type: "price_below",
                                      threshold: parseFloat(alertTargetPrice) || 0,
                                      channel: alertNotifType,
                                      // Without it the route defaults to Top Shot, putting an All
                                      // Day (or Golazos, UFC) alert on the Top Shot edition that
                                      // shares the key.
                                      collection_id: getCollectionUuid(collectionSlug),
                                    }),
                                  })
                                    .then(function(r) {
                                      if (!r.ok) throw new Error("save_failed")
                                      return r.json()
                                    })
                                    .then(function() { setAlertStatus("success"); setTimeout(function() { setAlertOpenMomentId(null) }, 1500) })
                                    .catch(function(err) {
                                      setAlertStatus("error")
                                      setAlertError(err.message)
                                    })
                                }}
                                style={{ /* brand-exception: white on tier-accent fill */ width: "100%", background: accent, color: "#fff", border: "none", borderRadius: 6, padding: "7px 0", fontFamily: "var(--font-mono)", fontSize: 11, fontWeight: 700, letterSpacing: "0.06em", cursor: "pointer", opacity: alertStatus === "saving" ? 0.5 : 1 }}
                              >
                                {alertStatus === "saving" ? "Setting..." : "Set Alert"}
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>

                    {expanded ? (
                      <tr>
                        <td colSpan={16}>
                          <div className="rpc-expand-panel">
                            <div className="rpc-expand-section">
                              <div className="rpc-expand-section-eyebrow">Details</div>
                              <div className="rpc-expand-grid">
                                <div className="rpc-expand-field">
                                  <div className="rpc-expand-field-label">{(getCollection(collectionSlug)?.shortLabel ?? "Marketplace") + " Ask"}</div>
                                  <div className="rpc-expand-field-value rpc-table-cell--mono">{formatCurrency(row.topshotAsk ?? row.editionLowAsk)}</div>
                                </div>
                                <div className="rpc-expand-field">
                                  <div className="rpc-expand-field-label">Best Ask</div>
                                  <div className="rpc-expand-field-value rpc-table-cell--mono">{formatCurrency(getBestAsk(row) ?? row.editionLowAsk)}</div>
                                </div>
                                <div className="rpc-expand-field">
                                  <div className="rpc-expand-field-label">Best Market</div>
                                  <div className="rpc-expand-field-value rpc-table-cell--mono">{row.bestMarket ?? row.editionMarketSource ?? "—"}</div>
                                </div>
                                <div className="rpc-expand-field">
                                  <div className="rpc-expand-field-label">Best Offer</div>
                                  <div className="rpc-expand-field-value rpc-table-cell--mono">{formatCurrency(row.bestOffer ?? row.editionBestOffer)}</div>
                                </div>
                                <div className="rpc-expand-field">
                                  <div className="rpc-expand-field-label">FMV</div>
                                  <div className="rpc-expand-field-value rpc-table-cell--mono">{fmv.text}<AskDerivedMark show={fmv.askDerived} capped={fmv.askCapped} /></div>
                                </div>
                                <div className="rpc-expand-field">
                                  <div className="rpc-expand-field-label">FMV Method</div>
                                  <div className="rpc-expand-field-value rpc-table-cell--mono">{row.fmvMethod === "band" || row.fmvMethod === "low-ask-only" ? "Recent sales" : row.fmvMethod === "best-offer-only" ? "Floor/Ask price" : row.fmvMethod === "none" ? "—" : (row.fmvMethod ?? "—")}</div>
                                </div>
                                {/* Confidence field removed 2026-07-11 — build-time signal only. */}
                                {/* Team is sourced from wallet_moments_cache.team_name (denormalized at backfill time), preferred over the live editions.team_name join in get_wallet_moments_with_fmv so it survives editions re-keying/churn. See migration audit_20260713_wmc_team_name_denorm. */}
                                <div className="rpc-expand-field">
                                  <div className="rpc-expand-field-label">Team</div>
                                  <div className="rpc-expand-field-value">{row.team ?? "—"}</div>
                                </div>
                                <div className="rpc-expand-field">
                                  <div className="rpc-expand-field-label">League</div>
                                  <div className="rpc-expand-field-value">{row.league ?? "—"}</div>
                                </div>
                                <div className="rpc-expand-field">
                                  <div className="rpc-expand-field-label">Parallel</div>
                                  <div className="rpc-expand-field-value">{parallelLabel(row)}</div>
                                </div>
                                <div className="rpc-expand-field">
                                  <div className="rpc-expand-field-label">Series</div>
                                  <div className="rpc-expand-field-value rpc-table-cell--mono">{seriesDisplayLabel(row.series, collectionSeriesMap)}</div>
                                </div>
                                <div className="rpc-expand-field">
                                  <div className="rpc-expand-field-label">Acquired</div>
                                  <div className="rpc-expand-field-value rpc-table-cell--mono">{formatAcquiredAt(row.acquiredAt, row.acquisitionMethod)}</div>
                                </div>
                                {hasLocking && (
                                <div className="rpc-expand-field">
                                  <div className="rpc-expand-field-label">Locked</div>
                                  <div className="rpc-expand-field-value">{!isLockKnown(row) ? "—" : (isLocked ? "Yes" : "No")}</div>
                                </div>
                                )}
                                <div className="rpc-expand-field">
                                  <div className="rpc-expand-field-label">Edition Key</div>
                                  <div className="rpc-expand-field-value rpc-table-cell--mono">{row.editionKey ?? "—"}</div>
                                </div>
                                {showDebug ? (
                                  <>
                                    <div className="rpc-expand-field">
                                      <div className="rpc-expand-field-label">Scope Key</div>
                                      <div className="rpc-expand-field-value rpc-expand-field-value--debug rpc-table-cell--mono">{scopeKey}</div>
                                    </div>
                                    <div className="rpc-expand-field">
                                      <div className="rpc-expand-field-label">Valuation</div>
                                      <div className="rpc-expand-field-value rpc-expand-field-value--debug rpc-table-cell--mono">{row.valuationScope ?? "—"}</div>
                                    </div>
                                    <div className="rpc-expand-field">
                                      <div className="rpc-expand-field-label">Market Source</div>
                                      <div className="rpc-expand-field-value rpc-expand-field-value--debug rpc-table-cell--mono">{row.marketSource ?? "—"}</div>
                                    </div>
                                    <div className="rpc-expand-field">
                                      <div className="rpc-expand-field-label">Reason</div>
                                      <div className="rpc-expand-field-value rpc-expand-field-value--debug rpc-table-cell--mono">{debugReasonLabel(row.marketDebugReason)}</div>
                                    </div>
                                    <div className="rpc-expand-field">
                                      <div className="rpc-expand-field-label">Edition Source</div>
                                      <div className="rpc-expand-field-value rpc-expand-field-value--debug rpc-table-cell--mono">{row.editionMarketSource ?? "—"}</div>
                                    </div>
                                  </>
                                ) : null}
                              </div>
                              {getTraits(row).length > 0 && (
                                <div className="mt-3 flex flex-wrap gap-1">
                                  {getTraits(row).map(function(trait) { return <span key={trait} className="rounded px-2 py-0.5 text-[10px]" style={{ backgroundColor: accent + "1A", color: accentText(accent) }}>{trait}</span> })}
                                </div>
                              )}
                            </div>
                            <div className="rpc-expand-section">
                              <div className="rpc-expand-section-eyebrow">Links</div>
                              <div className="flex flex-wrap gap-2">
                                <Link href={momentRowHref(collectionSlug, row)} prefetch={false} onClick={function() { track("moment-row-view-rpc", { collection: collectionSlug }) }} className="rpc-expand-link">View on RPC</Link>
                                {(function() { const m = momentMarketplaceLink(collectionSlug, row.momentId, row); return m ? <a href={m.href} target="_blank" rel="noopener noreferrer" onClick={function() { trackMomentRowClick(collectionSlug, row, m.href, "collection_table") }} className="rpc-expand-link">{m.label}</a> : null })()}
                                {summary && collectionSlug === "nba-top-shot" && (
                                  <a href={"/nba-top-shot/sets?wallet=" + encodeURIComponent(input.trim())} className="rpc-expand-link rpc-expand-link--muted">View Set Progress →</a>
                                )}
                              </div>
                            </div>
                            {row.badgeInfo?.badge_score ? (
                              <div className="rpc-expand-section">
                                <div className="rpc-expand-section-eyebrow">Badges</div>
                                <div className="space-y-2">
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs" style={{ color: "var(--rpc-text-secondary)" }}>Score</span>
                                    <span className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-black text-[color:var(--rpc-text-primary)]" style={{ backgroundColor: accent }}>{row.badgeInfo.badge_score}</span>
                                  </div>
                                  <div className="flex flex-wrap gap-1">
                                    {(row.badgeInfo.badge_titles ?? [])
                                      .filter(function(t) { return BADGE_PILL_TITLES.has(t) })
                                      .filter(function(t) { return !row.badgeInfo?.is_three_star_rookie || !ROOKIE_BADGES_HIDDEN_WHEN_THREE_STAR.has(t) })
                                      .map(function(title) { return <BadgeIcon key={title} title={title} collectionId={badgeCollectionId} /> })}
                                  </div>
                                  <div className="text-[11px] font-mono space-y-0.5" style={{ color: "var(--rpc-text-muted)" }}>
                                    {/* burn_rate_pct/lock_rate_pct/circulation_count are nullable in badge_editions
                                        (e.g. ~16 rendered editions incl. Wembanyama S6), so guard before formatting —
                                        an unguarded .toFixed()/.toLocaleString("en-US") on null white-screens the whole table. */}
                                    <div>Burn rate: {row.badgeInfo.burn_rate_pct != null ? `${row.badgeInfo.burn_rate_pct.toFixed(1)}%` : "—"}</div>
                                    <div>Lock rate: {row.badgeInfo.lock_rate_pct != null ? `${row.badgeInfo.lock_rate_pct.toFixed(1)}%` : "—"}</div>
                                    {(row.badgeInfo.circulation_count === 1 || row.tier?.toUpperCase() === "ULTIMATE") ? (
                                      <div className="text-purple-400">1/1 Ultimate</div>
                                    ) : (
                                      <>
                                        {/* ⚠ `> 0`, NOT `!= null` (deep-audit R34). A 0 here is NOT a supply
                                            of zero — it is a row whose supply was never populated, and
                                            "Circ: 0" reads as a measured fact about the market. Measured
                                            2026-08-23: ALL 218 LaLiga Golazos badge rows carry
                                            circulation_count = 0 AND effective_supply = 0 (zero nulls), and
                                            all 218 are keyable by (player_name, series_number), so both
                                            lines rendered a fabricated supply on every Golazos row.
                                            ⚠ The correct guard already existed 350 lines up in THIS FILE —
                                            the "N minted" line at the row level tests
                                            `!= null && > 0`. One branch was guarded and its neighbour was
                                            not, which is why a per-PANEL fix is the rule and a per-page one
                                            is not. An edition that genuinely has zero circulation renders
                                            nothing here, which is the honest output: we have no supply. */}
                                        {row.badgeInfo.circulation_count != null && row.badgeInfo.circulation_count > 0 && <div>Circ: {row.badgeInfo.circulation_count.toLocaleString("en-US")}</div>}
                                        {row.badgeInfo.effective_supply != null && row.badgeInfo.effective_supply > 0 && <div>Effective supply: {row.badgeInfo.effective_supply.toLocaleString("en-US")}</div>}
                                        {row.badgeInfo.owned > 0 && <div>Owned: {row.badgeInfo.owned.toLocaleString("en-US")}</div>}
                                        {row.badgeInfo.for_sale_by_collectors != null && <div>For sale: {row.badgeInfo.for_sale_by_collectors.toLocaleString("en-US")}</div>}
                                        {row.badgeInfo.hidden_in_packs > 0 && <div>In packs: {row.badgeInfo.hidden_in_packs.toLocaleString("en-US")}</div>}
                                        {row.badgeInfo.burned > 0 && <div>Burned: {row.badgeInfo.burned.toLocaleString("en-US")}</div>}
                                      </>
                                    )}
                                    {/* The live ask first (/api/best-asks): badge_editions.low_ask is an hourly copy and read $0.48
                                        under a live $0.96 on 2026-12-28. */}
                                    {(row.editionLowAsk ?? row.badgeInfo.low_ask) != null && <div>Edition ask: {formatCurrency(row.editionLowAsk ?? row.badgeInfo.low_ask)}</div>}
                                  </div>
                                </div>
                              </div>
                            ) : null}
                            <div className="rpc-expand-section">
                              <div className="rpc-expand-section-eyebrow">Recent sales for this edition</div>
                              <EditionRecentSales editionKey={row.editionKey ?? null} mintCount={getMint(row)} collectionSlug={collectionSlug} />
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
        )}
        {pager}
    </>
  )
}
