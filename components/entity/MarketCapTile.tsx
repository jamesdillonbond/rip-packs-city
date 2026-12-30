// components/entity/MarketCapTile.tsx
//
// Market cap for ONE edition / player / team / set, on that entity's own page.
// Async SERVER component: render it inside <Suspense> so a slow read never holds
// the rest of the page. Reads market_cap_current (refreshed every 2 hours) through
// get_market_cap_entity (lib/entity/market-cap-fetchers.ts), keyed by the same slug
// the page resolves.
//
// Three states, never two:
//   · read failed           → "Couldn't load market cap" (never a number)
//   · read ok, no row       → renders NOTHING (e.g. a Pinnacle character page)
//   · read ok, cap unknown  → "Unknown" + the minted-supply upper bound, never $0
//
// RPC tokens only — no hardcoded hex.

import Link from "next/link"
import { fetchCollectionMarketCapTile, fetchIssuerSplitTileRow, fetchMarketCapTileRow } from "@/lib/entity/market-cap-fetchers"
// ⚠ Nothing here imports from market-cap-board.ts: that module holds the RPC
// reads, and a value import from it would put every page that mounts this tile
// on an unbounded path to them (check-unbounded-server-reads, 2026-10-03). The
// types come via the bounded fetcher module; the helpers from the pure one.
import type { IssuerSplitEditionRow, MarketCapEntityGroup, MarketCapEntityRow } from "@/lib/entity/market-cap-fetchers"
import { askShareNote, collectionDisplayName, fmtCount, fmtUsdCompact, sevenDayChange, unknownCapReason } from "@/lib/insights/market-cap-format"
import { isSplitKnown, splitStatusShort } from "@/lib/insights/topshot-issuer-split-format"
import { Section, SectionUnavailable, StatCell } from "@/components/entity/_shared"
import { closedMarket } from "@/lib/market-closed"
import { fromDbSlug } from "@/lib/collections"
import { getEntityLabels } from "@/lib/entity-labels"
import { ALLDAY_FINAL_SUPPLY_NOTE, isAllDaySlug } from "@/lib/allday-final-supply"

const GRAIN_NOUN: Record<MarketCapEntityGroup, string> = {
  collection: "collections",
  edition: "editions",
  player: "players",
  team: "teams",
  set: "sets",
  series: "series",
}
// Disney Pinnacle's "player" grain is a CHARACTER and its "team" grain a FRANCHISE
// (refresh_market_cap_current builds them from the pin's characters / franchises
// traits); "of 499 players in Disney Pinnacle" named people who are not there
// (2026-10-20 sweep, /disney-pinnacle/player/wicket-w-warrick).
const PINNACLE_GRAIN_NOUN: Partial<Record<MarketCapEntityGroup, string>> = {
  player: "characters",
  team: "franchises",
}
// UFC Strike's "player" grain is a FIGHTER (2026-12-06: the rank read "of 369 players in UFC Strike").
const UFC_GRAIN_NOUN: Partial<Record<MarketCapEntityGroup, string>> = { player: "fighters" }
function grainNoun(group: MarketCapEntityGroup, collectionDbSlug: string): string {
  const own = collectionDbSlug === "disney_pinnacle" ? PINNACLE_GRAIN_NOUN[group] : collectionDbSlug === "ufc_strike" ? UFC_GRAIN_NOUN[group] : undefined
  return own ?? GRAIN_NOUN[group]
}

function fmtPct(x: number | null, signed = false): string {
  if (x == null || !Number.isFinite(x)) return "—"
  const v = Math.round(x * 1000) / 10
  return `${signed && v > 0 ? "+" : ""}${v}%`
}

/**
 * A Top Shot edition's issuer-held split, read separately from the cap. `failed` =
 * that read died (the cap still renders); `row` = it worked. Absent = not a Top
 * Shot edition, or not a Top Shot edition the split knows — no cell at all.
 */
export type IssuerSplitState = { kind: "failed" } | { kind: "row"; row: IssuerSplitEditionRow }

function IssuerSplitCell({ split }: { split: IssuerSplitState }) {
  if (split.kind === "failed") {
    return <StatCell label="Issuer-Held" value="—" sub="couldn't load the pack / reserve split" />
  }
  const r = split.row
  const known = isSplitKnown(r)
  return (
    <StatCell
      label="Issuer-Held"
      value={fmtCount(r.hidden)}
      sub={
        known
          ? `${fmtCount(r.in_packs)} in sealed packs${r.drops_with_packs ? ` (${fmtCount(r.drops_with_packs)} drop${r.drops_with_packs === 1 ? "" : "s"})` : ""} · ${fmtCount(r.reserve)} reserve, never packed`
          : splitStatusShort(r.split_status)
      }
    />
  )
}

export function MarketCapTileBody({
  row,
  group,
  stale = null,
  split,
}: {
  row: MarketCapEntityRow
  group: MarketCapEntityGroup
  /** From staleSince(): null = fresh, "unknown" = no stamp, else the PT time the figures are from. */
  stale?: string | null
  split?: IssuerSplitState | null
}) {
  const known = row.mcap_usd != null
  const change = sevenDayChange(row.mcap_usd, row.mcap_usd_7d_ago)
  // 2026-10-20 live sweep: a UFC edition page read "Current FMV —" (the market
  // closed 13 May 2026) beside "≤ $1,875 on minted supply", a bound computed from
  // that same last price with nothing saying so. A closed market's figures are
  // closing values; say it on both branches.
  const closing = closedMarket(fromDbSlug(row.collection_slug) ?? null) ? ", at closing prices" : ""
  const partial = row.editions_supply_known < row.editions
  // 2026-12-29: 87 % of LaLiga Golazos's cap rested on asks and the tile read as if it were sales.
  const askNote = askShareNote(row.mcap_usd, row.mcap_ask_usd)
  // 2026-12-04: the footnote read "burned Moments" on Disney Pinnacle, Panini and Candy
  // (Pins / Cards — rule 2026-11-25). The unit follows the row's collection.
  const units = getEntityLabels(fromDbSlug(row.collection_slug) ?? "").units
  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
        <StatCell
          label="Market Cap"
          value={known ? fmtUsdCompact(row.mcap_usd) : "Unknown"}
          sub={
            known
              // 2026-10-20: was "N% priced from sales" = mcap_high_conf_usd / mcap_usd,
              // i.e. the HIGH/MEDIUM share under another name (FMV confidence is
              // internal, 10-18), and false as worded: it read "0% priced from
              // sales" on editions priced from their own recent sales (a LOW
              // sales-priced edition counts 0). The sub now says what the cap is.
              // 2026-12-06: UFC Strike's cap counts Moments on Aptos only (the Aptos holder census); say so.
              ? `${row.collection_slug === "ufc_strike" ? "collector-held on Aptos" : "collector-held"} × FMV${closing}${askNote ? ` · ${askNote}` : ""}`
              : row.mcap_minted_usd != null
                ? `≤ ${fmtUsdCompact(row.mcap_minted_usd)} on minted supply${closing}`
                : unknownCapReason(row, group === "edition")
          }
        />
        <StatCell
          label="Rank"
          value={row.mcap_rank != null ? `#${fmtCount(row.mcap_rank)}` : "—"}
          // groups_ranked counts only the entities WITH a known cap (count(s_mcap)),
          // so the line must say so: "of 0 players in UFC Strike" read as a
          // collection with no players (2026-10-04, mobile sweep).
          sub={
            group === "collection"
              ? `of ${fmtCount(row.groups_ranked)} collections with a known cap`
              : row.groups_ranked > 0
                ? `of ${fmtCount(row.groups_ranked)} ${grainNoun(group, row.collection_slug)} in ${collectionDisplayName(row.collection_slug)} with a known cap`
                : `none in ${collectionDisplayName(row.collection_slug)} has a known cap`
          }
        />
        <StatCell
          label="Collector-held"
          // No edition with a known split → no collector-held figure at all, not a 0.
          value={row.editions_supply_known === 0 ? "—" : fmtCount(row.collector_held)}
          // 2026-10-20 sweep: `minted` sums EVERY edition, collector-held only the ones
          // with a known holder split, so "297,296 of 534,172 minted" on the Chiefs page
          // set two populations side by side (94,525 unaccounted for). Name the coverage.
          sub={
            row.minted == null
              ? undefined
              // 2026-10-21 sweep: "on the 0 of 1 editions with a known split" (/nfl-all-day/edition/15).
              : row.editions_supply_known === 0
                ? "holder split not known yet"
              : partial
                ? `on the ${fmtCount(row.editions_supply_known)} of ${fmtCount(row.editions)} editions with a known split`
                : `of ${fmtCount(row.minted)} minted`
          }
        />
        <StatCell
          label="Burned"
          value={fmtCount(row.burned)}
          // 2026-12-11: on All Day the issuer-held figure IS badge_editions.hidden_in_packs (market_cap_edition_rows,
          // atlas_badge branch) — Moments already minted and still sealed in packs, not unreleased stock.
          sub={row.issuer_held != null ? (isAllDaySlug(row.collection_slug) ? `${fmtCount(row.issuer_held)} still sealed in packs` : `${fmtCount(row.issuer_held)} still with the issuer`) : undefined}
        />
        <StatCell
          label="7-Day Change"
          value={change != null ? fmtPct(change, true) : "—"}
          // 2026-10-21: a null baseline no longer only means "before Oct 3". The player grain was
          // regrouped by person on 10-20 (20261021041717), so a regrouped key's older rows were moved
          // aside (docs/audits/2026-10-21-market-cap-history-regroup-break.sql) rather than compared
          // across the definition change ("+1992.8%" on Patrick Mahomes). Say only what is true.
          sub={change != null ? `from ${fmtUsdCompact(row.mcap_usd_7d_ago)}` : "no comparable figure from 7 days ago"}
        />
        {split && <IssuerSplitCell split={split} />}
      </div>
      {stale && (
        <div className="rpc-mono" role="status" style={{ marginTop: 10, fontSize: 11, lineHeight: 1.5, color: "var(--rpc-red-text)" }}>
          {stale === "unknown"
            ? "When these figures were computed is not recorded — treat them as possibly out of date."
            : `These figures are from ${stale} — the market-cap refresh is behind, so they may be out of date.`}
        </div>
      )}
      <div className="rpc-mono" style={{ marginTop: 10, fontSize: 10, lineHeight: 1.6, color: "var(--rpc-text-muted)" }}>
        {row.collection_slug === "ufc_strike" && known
          // 2026-12-06: UFC Strike's supply is the Aptos holder census. No burn count is read, and a Moment
          // that never left Flow has no market, so neither is claimed.
          ? <>FMV × the {units} on Aptos in collectors&apos; wallets — UFC Strike&apos;s own stock and {units} never migrated from Flow are left out.</>
          : <>FMV × collector-held supply — burned {units} and the issuer&apos;s sealed / unreleased stock taken out.</>}
        {partial && group !== "edition" && (
          // 2026-12-04: ended "; the rest have no published burn count". The count is editions
          // with a known collector-held figure — Candy MLB read "125 of 21,550" (no holder census
          // for the rest) and UFC Strike "0 of 625" (no supply source), neither a burn-count gap.
          <> Covers {fmtCount(row.editions_supply_known)} of {fmtCount(row.editions)} editions; the holder split of the rest is not known yet.</>
        )}{" "}
        {isAllDaySlug(row.collection_slug) && <> {ALLDAY_FINAL_SUPPLY_NOTE}</>}{" "}
        <Link href="/insights/market-cap" style={{ color: "var(--rpc-text-secondary)", textDecoration: "underline", textUnderlineOffset: 3 }}>All market caps →</Link>
      </div>
    </>
  )
}

export default async function MarketCapTile({
  group,
  collectionDbSlug,
  match,
}: {
  group: MarketCapEntityGroup
  collectionDbSlug: string
  match: string | null | undefined
}) {
  if (!match) return null
  // The issuer-held split exists for Top Shot editions only; read it alongside the
  // cap so neither waits on the other, and so its failure cannot hide the cap.
  const wantSplit = group === "edition" && collectionDbSlug === "nba_top_shot"
  const [capRes, splitRes] = await Promise.allSettled([
    fetchMarketCapTileRow(group, collectionDbSlug, match),
    wantSplit ? fetchIssuerSplitTileRow(match) : Promise.resolve(null),
  ])
  if (capRes.status === "rejected") {
    const e = capRes.reason
    console.error(`[market-cap tile] ${group} ${collectionDbSlug}/${match}`, e instanceof Error ? e.message : e)
    return (
      <Section title="Market Cap">
        <SectionUnavailable noun="market cap" />
      </Section>
    )
  }
  const { row, stale } = capRes.value
  if (!row) return null
  let split: IssuerSplitState | null = null
  if (splitRes.status === "rejected") {
    const e = splitRes.reason
    console.error(`[market-cap tile] issuer split ${match}`, e instanceof Error ? e.message : e)
    split = { kind: "failed" }
  } else if (splitRes.value) {
    split = { kind: "row", row: splitRes.value }
  }
  return (
    <Section title="Market Cap">
      <MarketCapTileBody row={row} group={group} stale={stale} split={split} />
    </Section>
  )
}

/**
 * The collection overview's tile: the whole collection's cap, ranked against every
 * other collection whose cap is known. Same three states as the entity tile.
 */
export async function CollectionMarketCapTile({ collectionDbSlug }: { collectionDbSlug: string | null | undefined }) {
  if (!collectionDbSlug) return null
  let res: Awaited<ReturnType<typeof fetchCollectionMarketCapTile>>
  try {
    res = await fetchCollectionMarketCapTile(collectionDbSlug)
  } catch (e) {
    console.error(`[market-cap tile] collection ${collectionDbSlug}`, e instanceof Error ? e.message : e)
    return (
      <Section title="Market Cap">
        <SectionUnavailable noun="market cap" />
      </Section>
    )
  }
  if (!res.row) return null
  return (
    <Section title="Market Cap">
      <MarketCapTileBody row={res.row} group="collection" stale={res.stale} />
    </Section>
  )
}
