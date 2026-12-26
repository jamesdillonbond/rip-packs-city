"use client"

// Presentational filter-select grid for the wallet-collection viewer
// (app/(collections)/[collection]/collection/page.tsx). Behavior-preserving
// extraction — reads/writes the view reducer via {view, dispatchView} and the
// option arrays the page already derives. No data-fetch logic here.
import { useState } from "react"
import LeagueFilter from "@/components/filters/LeagueFilter"
import FilterSelect from "@/components/filters/FilterSelect"
import { collectionHasLocking } from "@/lib/collections"
import { getEntityLabels } from "@/lib/entity-labels"
import { isPinnacleUrlSlug } from "@/lib/collection-slug"
import type {
  CollectionViewState,
  CollectionViewAction,
} from "@/lib/collection/view-reducer"

// The option arrays arrive with the "all" sentinel first; FilterSelect adds its own.
function withoutAll(opts: string[]): string[] {
  return opts.filter(function(o) { return o !== "all" })
}

export default function CollectionFilterBar(props: {
  view: CollectionViewState
  dispatchView: React.Dispatch<CollectionViewAction>
  availablePlayers: string[]
  availableSets: string[]
  availableSeries: string[]
  availableRarities: string[]
  collectionSlug: string
}) {
  const { view, dispatchView, availablePlayers, availableSets, availableSeries, availableRarities, collectionSlug } = props
  // Pinnacle holds Pins, Panini and Candy hold Cards, the rest hold Moments (Trevor, 11-25). Until 11-26 the
  // box said "Filter moments…" on a Candy or Panini Binder.
  const searchUnit = isPinnacleUrlSlug(collectionSlug) ? "pins" : collectionSlug === "candy-mlb" || collectionSlug === "panini-blockchain" ? "cards" : "moments"
  // 2026-12-25 (phone design pass, third round): on a phone the five selects sat between the
  // collection's value and its first card (the filter block was 211px at 390px). They fold
  // behind one button there (app/rpc-tokens.css, .rpc-phone-fold); the search box and the
  // league chips stay. A desktop shows every select and no button. The button counts the
  // selects that are set, so a folded filter that is narrowing the list is never invisible.
  const [filtersOpen, setFiltersOpen] = useState(false)
  const foldedSet = [view.playerFilter, view.setFilter, view.seriesFilter, view.rarityFilter, view.lockedFilter]
    .filter(function(v) { return !!v && v !== "all" }).length
  return (
    <div className="mb-5 grid gap-2 grid-cols-2 sm:grid-cols-3 xl:grid-cols-7">
      <button
        type="button"
        className="rpc-chip rpc-phone-fold-toggle rpc-binder-filters-toggle"
        data-testid="binder-filters-toggle"
        aria-expanded={filtersOpen}
        aria-controls="binder-more-filters"
        onClick={function() { setFiltersOpen(function(o) { return !o }) }}
      >
        Filters{foldedSet > 0 ? ` · ${foldedSet}` : ""} {filtersOpen ? "\u25B4" : "\u25BE"}
      </button>
      <div className="rpc-phone-fold" id="binder-more-filters" data-open={filtersOpen ? "true" : "false"}>
      {/* Player / Set / Series lists run to hundreds on a big wallet: past
          SEARCHABLE_SELECT_MIN they get a type-to-filter box (FilterSelect). */}
      <FilterSelect fill label={"Filter by " + getEntityLabels(collectionSlug).players.toLowerCase()} value={view.playerFilter} allLabel={"All " + getEntityLabels(collectionSlug).players} options={withoutAll(availablePlayers)} onChange={function(v) { dispatchView({ type: "SET", field: "playerFilter", value: v }) }} />
      <FilterSelect fill label="Filter by set" value={view.setFilter} allLabel="All Sets" options={withoutAll(availableSets)} onChange={function(v) { dispatchView({ type: "SET", field: "setFilter", value: v }) }} />
      <FilterSelect fill label="Filter by series" value={view.seriesFilter} allLabel="All Series" options={withoutAll(availableSeries)} onChange={function(v) { dispatchView({ type: "SET", field: "seriesFilter", value: v }) }} />
      <select aria-label={isPinnacleUrlSlug(collectionSlug) ? "Filter by variant" : "Filter by rarity"} value={view.rarityFilter} onChange={function(e) { dispatchView({ type: "SET", field: "rarityFilter", value: e.target.value }) }} className="rpc-filter-select">
        {availableRarities.map(function(tier) { return <option key={tier} value={tier}>{tier === "all" ? (isPinnacleUrlSlug(collectionSlug) ? "All Variants" : "All Rarities") : tier}</option> })}
      </select>
      {/* No lock filter where the collection has no locking (Disney Pinnacle). */}
      {collectionHasLocking(collectionSlug) && (
      <select aria-label="Filter by lock state" value={view.lockedFilter} onChange={function(e) { dispatchView({ type: "SET", field: "lockedFilter", value: e.target.value }) }} className="rpc-filter-select">
        <option value="all">All Lock States</option>
        <option value="locked">Locked</option>
        <option value="unlocked">Unlocked</option>
      </select>
      )}
      </div>
      <input aria-label={`Filter ${searchUnit}`} value={view.searchWithin} onChange={function(e) { dispatchView({ type: "SET", field: "searchWithin", value: e.target.value }) }} placeholder={`Filter ${searchUnit}…`} className="rpc-filter-input rpc-binder-filter-search col-span-2 sm:col-span-1" />
      <LeagueFilter value={view.leagueFilter} onChange={function(v) { dispatchView({ type: "SET", field: "leagueFilter", value: v }) }} visible={collectionSlug === "nba-top-shot"} />
    </div>
  )
}
