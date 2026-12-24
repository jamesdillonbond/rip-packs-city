// lib/collection/filter-sort.ts
//
// Pure filter + sort for the collection page's moment table — "which rows show,
// in what order". Extracted verbatim from the `filteredRows` useMemo in
// app/(collections)/[collection]/collection/page.tsx (monolith Phase-2 slice)
// so the filter branches and the client-sort comparator ladder are a
// standalone, unit-tested surface. Deterministic given (rows, view, ctx); the
// server-sortable columns (fmv/serial/acquired/paid) are already ordered by the
// API and are intentionally left untouched here, unless UFC Strike Aptos rows
// (which the API never sees) are among them.

import { normalizeSetName, buildEditionScopeKey } from "@/lib/wallet-normalize"
import { playerNameKey } from "@/lib/filter-match"
import {
  seriesFilterLabel,
  getLocked,
  isLockKnown,
  duplicateGroupKey,
  getParallel,
  parallelLabel,
  getTraits,
  compareText,
  compareNumber,
} from "@/lib/collection/helpers"
import type { MomentRow, SortKey, CollectionSeriesEntry } from "@/lib/collection/types"
import type { CollectionViewState } from "@/lib/collection/view-reducer"
import { AUTOGRAPH_BADGE_TITLE } from "@/lib/autographs"
import { textIncludes } from "@/lib/filter-match"

export interface FilterSortContext {
  collectionSeriesMap?: Map<number, CollectionSeriesEntry>
  duplicateEditions: Set<string>
  batchEditionStats: Map<string, { owned: number; locked: number }>
}

// Columns the API already sorted — skip the client re-sort for these. ALSO the
// list CollectionTabClient.toggleSort re-fetches for: a key here that the click
// handler does NOT re-fetch is sorted by NOBODY (Paid was, until 2026-10-31).
export const SERVER_SORTABLE_KEYS: SortKey[] = ["fmv", "serial", "acquired", "paid"]

// The value a server-sorted column orders by, null when the row has none.
function serverSortValue(r: MomentRow, key: SortKey): number | null {
  const v =
    key === "fmv" ? r.fmv
    : key === "serial" ? r.serialNumber ?? r.serial
    : key === "paid" ? (r.costBasis != null && r.costBasis > 0 ? r.costBasis : r.lastPurchasePrice)
    : r.acquiredAt ? Date.parse(r.acquiredAt)
    : null
  return typeof v === "number" && Number.isFinite(v) ? v : null
}

export function computeFilteredSortedRows(
  rows: MomentRow[],
  view: CollectionViewState,
  ctx: FilterSortContext,
): MomentRow[] {
  const { collectionSeriesMap, duplicateEditions, batchEditionStats } = ctx
  const q = view.searchWithin.trim().toLowerCase()
  const filtered = rows.filter(function (r) {
    // One player across spellings (#221) — the same key the dropdown collapses on and
    // the server filter matches with (_norm_player).
    if (view.playerFilter !== "all" && (playerNameKey(r.playerName) || r.playerName) !== (playerNameKey(view.playerFilter) || view.playerFilter)) return false
    if (view.setFilter !== "all" && normalizeSetName(r.setName) !== view.setFilter) return false
    if (view.seriesFilter !== "all" && seriesFilterLabel(r.series, collectionSeriesMap) !== view.seriesFilter) return false
    if (view.rarityFilter !== "all" && r.tier !== view.rarityFilter) return false
    // ⛔ Both arms require a lock that was READ. `getLocked` is false for an
    // unchecked row (null → false), so "unlocked" used to list every moment
    // nobody had checked as sellable (2026-10-10). An unknown matches neither.
    if (view.lockedFilter === "locked" && !(isLockKnown(r) && getLocked(r))) return false
    if (view.lockedFilter === "unlocked" && !(isLockKnown(r) && !getLocked(r))) return false
    if (view.badgeFilter && !r.badgeInfo?.badge_score) return false
    if (view.filterBadges && !(r.officialBadges?.length || (r as any).badgeScore > 0)) return false
    if (view.filterAutographs && !(r.badgeInfo?.badge_titles ?? []).includes(AUTOGRAPH_BADGE_TITLE)) return false
    if (view.filterHasOffer && !(typeof r.bestOffer === "number" && r.bestOffer > 0)) return false
    if (view.filterListed && r.lowAsk == null) return false
    if (view.filterLoanDefaultsOnly && r.acquisitionMethod !== "loan_default") return false
    if (view.filterDupsOnly) {
      const key = duplicateGroupKey(r)
      if (!duplicateEditions.has(key)) return false
    }
    if (q) {
      const haystack = [r.playerName, r.team ?? "", r.league ?? "", r.series ?? "", r.setName, getParallel(r), parallelLabel(r), r.tier ?? "", ...(r.officialBadges ?? []), ...(r.badgeInfo?.badge_titles ?? []), ...getTraits(r)].join(" ")
      if (!textIncludes(haystack, q)) return false
    }
    return true
  })

  // 2026-12-24: UFC Strike's Aptos rows never pass through the API's sort, so FMV, Serial, Acquired and Paid did
  // nothing to them and an all-Aptos binder could not be sorted by any of the four. With one on screen the loaded
  // rows are ordered here, both chains together; a row with no value goes last either way.
  if (SERVER_SORTABLE_KEYS.includes(view.sortKey) && filtered.some((r) => r.chain === "aptos")) {
    const dir = view.sortDirection === "asc" ? 1 : -1
    const keyed = filtered.map((r) => ({ r, v: serverSortValue(r, view.sortKey) }))
    keyed.sort((a, b) => (a.v == null ? (b.v == null ? 0 : 1) : b.v == null ? -1 : (a.v - b.v) * dir))
    return keyed.map((k) => k.r)
  }

  // Only apply client-side sort for non-server-sortable columns.
  if (!SERVER_SORTABLE_KEYS.includes(view.sortKey)) {
    filtered.sort(function (a, b) {
      let result = 0
      switch (view.sortKey) {
        case "player":    result = compareText(a.playerName, b.playerName); break
        case "series":    result = compareText(a.series, b.series); break
        case "set":       result = compareText(a.setName, b.setName); break
        case "parallel":  result = compareText(parallelLabel(a), parallelLabel(b)); break
        case "rarity":    result = compareText(a.tier, b.tier); break
        case "bestOffer": result = compareNumber(a.bestOffer, b.bestOffer); break
        case "badge":     result = compareNumber(a.badgeInfo?.badge_score, b.badgeInfo?.badge_score); break
        case "held":
          result = compareNumber(
            a.editionsOwned ?? batchEditionStats.get(buildEditionScopeKey(a))?.owned,
            b.editionsOwned ?? batchEditionStats.get(buildEditionScopeKey(b))?.owned
          ); break
      }
      return view.sortDirection === "asc" ? result : -result
    })
  }
  return filtered
}
