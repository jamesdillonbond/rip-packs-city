// components/item-collection/ItemViews.tsx
//
// Server views for the ITEM-grain collections (MFL, BALLERZ — lib/collections.ts `grain:
// "item"`). Every panel renders one of three states: the read failed (says so), the read
// succeeded and is empty (says what that means), or rows. No panel fabricates a number.

import Link from "next/link"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import { formatCount, formatCurrency } from "@/lib/format"
import type { Collection } from "@/lib/collections"
import {
  collectionIdForSlug,
  readBallerz,
  readBallerAsks,
  readBallerzFacets,
  readBallerzHolderBoard,
  readBallerzSummary,
  readBallerzTeam,
  readHeldBallerTemplates,
  readCompLadder,
  readClubLadder,
  clubValueFor,
  CLUB_TYPICAL_MIN_SALES,
  readItem,
  readItemOverview,
  readPackOpening,
  readPackReturns,
  readPackResale,
  type PackResaleRow,
  type Read,
  PACK_RESALE_MIN_SALES,
  readPlayerComps,
  readFreshPlayers,
  compValueForPlayer,
  FRESH_DAYS,
  PACK_RETURNS_PUBLISHED,
  PACK_RETURNS_MIN_VALUED,
  COMP_CLAIM_MIN_SALES,
  readRecentPulls,
  searchItems,
  cleanItemSearch,
  type RecentPull,
  type ItemSearchRow,
  readMflSquadBoard,
  type SquadBoard,
  type UnpulledPool,
  readListingsStatus,
  readListingBoard,
  readPlayerAge,
  readMflPlayerHolder,
  readMflPlayerCatalog,
  readMflPlayerRatingChange,
  readMflSimilarListings,
  readMflClubOwner,
  readMflTopBuyers,
  readMflLastAgeTurn,
  readMflRatingRisers,
  readMflAgeMultipliers,
  ageAdjusted,
  CATALOG_PAGE_SIZE,
  type CatalogPlayer,
  type PlayerComps,
  type RatingRisers,
  readMflUnpulledPool,
  readMflDailyActivity,
  type MflDailyRow,
  readMflPackDrops,
  type MflPackDropRow,
  type MflTopBuyers,
  readMflRatingRarity,
  LISTING_BOARD_MIN_COMPS,
  LISTING_BOARD_DEFAULT_MAX_AGE,
  LISTINGS_HORIZON_DAYS,
  type ListingBoardRow,
  type ListingsStatus,
  readSales,
  positionGroup,
  type CompRow,
  type ClubRow,
  type PackReturnRow,
  BALLERZ_SORTS,
} from "@/lib/flow-items/read"
import { FLOW_ITEM_UNITS, type FlowItemKind } from "@/lib/flow-items/registry"
import { itemHref, itemSubtitle, shortAddress, shortDatePt, timeAgo } from "@/lib/flow-items/format"
import { card, field, grid, h2, muted, SalesTable, Stat, Unavailable } from "@/components/item-collection/ItemParts"
import { BallerCard, BallerzOverviewPanels, BallerzTeamHeader, readBallerzOverviewExtras } from "@/components/item-collection/BallerViews"
import { SneakerzMarket, SneakerzOverviewPanel } from "@/components/item-collection/SneakerViews"
import { MflSeasonStrip, mflViewFrom, mflViewHref } from "@/components/item-collection/MflNav"
import { MflClubsSection, MflPackTypes, clubMoveText } from "@/components/item-collection/MflBrowse"
import { clubsHref, packTypeHref, readMflPackTypeForPack, readClubMove } from "@/lib/flow-items/mfl-browse"
import { lastSeasonTurn } from "@/lib/flow-items/mfl-season"
import ShowMoreRows from "@/components/ui/ShowMoreRows"
import ShowMoreItems from "@/components/ui/ShowMoreItems"
import { readSneakerz, readSneakerzSummary } from "@/lib/flow-items/sneakerz-read"
import { sneakerTeamFor } from "@/lib/flow-items/streetball-gear"

/** Median sale by rating × position group — the comparable-sales ladder Players are priced from. */
function CompLadder({ rows }: { rows: CompRow[] }) {
  const groups = ["GK", "DEF", "MID", "FWD"]
  const ratings = [...new Set(rows.filter((r) => r.sales >= 3).map((r) => r.overall))].sort((a, b) => b - a)
  if (ratings.length === 0) return <p style={muted}>Not enough Player sales in the last 30 days to compare by rating yet.</p>
  return (
    <div className="rpc-table-wrapper">
      <table className="rpc-table rpc-table--fit">
        <thead>
          <tr>
            <th scope="col">Rating</th>
            {groups.map((g) => <th key={g} scope="col" style={{ textAlign: "right" }}>{g}</th>)}
          </tr>
        </thead>
        <ShowMoreRows initial={10}>
          {ratings.map((o) => (
            <tr key={o}>
              <td className="rpc-table-cell--mono">{o}</td>
              {groups.map((g) => {
                const c = rows.find((r) => r.overall === o && r.position_group === g)
                return (
                  <td key={g} className="rpc-table-cell--mono" style={{ textAlign: "right" }}>
                    {c && c.sales >= 3 ? <span title={`${c.sales} sales · middle half ${formatCurrency(c.p25_usd)}–${formatCurrency(c.p75_usd)}`}>{formatCurrency(c.median_usd)} <span style={{ opacity: 0.6 }}>({c.sales})</span></span> : "—"}
                  </td>
                )
              })}
            </tr>
          ))}
        </ShowMoreRows>
      </table>
    </div>
  )
}

function ClubLadder({ rows }: { rows: ClubRow[] }) {
  const shown = rows.filter((r) => r.sales >= 3).sort((a, b) => a.division - b.division)
  if (shown.length === 0) return <p style={muted}>Not enough Club sales in the last 30 days to compare by division yet.</p>
  return (
    <div className="rpc-table-wrapper">
      <table className="rpc-table rpc-table--fit">
        <thead>
          <tr>
            <th scope="col">Division</th>
            <th scope="col" style={{ textAlign: "right" }}>Typical price</th>
            <th scope="col" style={{ textAlign: "right" }}>Middle half</th>
            <th scope="col" style={{ textAlign: "right" }}>Sales</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.division}>
              <td className="rpc-table-cell--mono">{r.division}</td>
              <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{r.sales >= CLUB_TYPICAL_MIN_SALES ? formatCurrency(r.median_usd) : "—"}</td>
              <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{`${formatCurrency(r.p25_usd)}–${formatCurrency(r.p75_usd)}`}</td>
              <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(r.sales)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function PackReturns({ rows, resale }: { rows: PackReturnRow[]; resale: Read<PackResaleRow[]> | null }) {
  const resaleBy = resale?.ok ? new Map(resale.value.map((r) => [r.template_id, r])) : null
  const shown = rows.filter((r) => r.valued >= PACK_RETURNS_MIN_VALUED && r.median_usd !== null)
  if (shown.length === 0) {
    return <p style={muted}>{`Not enough openings matched to the Players they produced yet — a pack type shows here once ${PACK_RETURNS_MIN_VALUED} of its openings in 30 days are.`}</p>
  }
  const asOf = rows.reduce((m, r) => (r.computed_at > m ? r.computed_at : m), "")
  // A refresh that stopped (11-29: all 8 failed silently) must not pass as current.
  if (!asOf || rows.some((r) => r.stale)) {
    return <p style={muted} data-state="stale">{`Pack returns are out of date${asOf ? ` (last updated ${timeAgo(asOf)})` : ""} — RPC refreshes them hourly and will show them again once it has.`}</p>
  }
  return (
    <>
      <div className="rpc-table-wrapper">
        <table className="rpc-table rpc-table--fit">
          <thead>
            <tr>
              <th scope="col">Pack</th>
              <th scope="col" style={{ textAlign: "right" }}>MFL price</th>
              {resaleBy ? <th scope="col" style={{ textAlign: "right" }}>Sealed resells for</th> : null}
              <th scope="col" style={{ textAlign: "right" }}>Typical return</th>
              <th scope="col" style={{ textAlign: "right" }}>Middle half</th>
              <th scope="col" style={{ textAlign: "right" }}>Openings</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.template_id}>
                <td>{r.template_name ?? `Pack type ${r.template_id}`}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{r.pack_price_usd !== null ? formatCurrency(r.pack_price_usd) : "—"}</td>
                {resaleBy ? (
                  <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>
                    {(() => {
                      const rs = resaleBy.get(r.template_id)
                      return rs && rs.resales >= PACK_RESALE_MIN_SALES ? formatCurrency(rs.median_usd) : "—"
                    })()}
                  </td>
                ) : null}
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCurrency(r.median_usd as number)}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{r.p25_usd !== null && r.p75_usd !== null ? `${formatCurrency(r.p25_usd)}–${formatCurrency(r.p75_usd)}` : "—"}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{`${formatCount(r.valued)} of ${formatCount(r.openings)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>
        {resaleBy
          ? `MFL price: what MFL sells the pack for ("—" = MFL doesn't sell it; those come as rewards). Sealed resells for: the middle sale of unopened packs in the last 30 days, with at least ${PACK_RESALE_MIN_SALES} sales.`
          : "Sealed-pack resale prices are unavailable right now."}
        {asOf ? ` Updated ${timeAgo(asOf)}.` : ""}
      </p>
    </>
  )
}

/** The highest-rated Players MFL delivered from Packs lately. */
function RecentPulls({ pulls, openings, days }: { pulls: RecentPull[]; openings: number | null; days: number }) {
  if (pulls.length === 0) return <p style={muted} data-state="empty">{`RPC recorded no Player coming out of a Pack in the last ${days} days.`}</p>
  return (
    <>
      <ShowMoreItems style={grid(150)} initial={6} mobileOnly noun="pulls">
        {pulls.map((p) => (
          <Link key={p.player_id} href={itemHref("mfl", "player", p.player_id)} prefetch={false} className="rpc-card" style={{ padding: 8, display: "block", color: "inherit", textDecoration: "none" }}>
            {p.image_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={proxyIpfsImageUrl(p.image_url, 320) ?? undefined} alt="" width={140} height={140} style={{ width: "100%", height: "auto", borderRadius: 6 }} loading="lazy" />
            ) : null}
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, marginTop: 6 }}>{p.name ?? `Player #${p.player_id}`}</div>
            <div style={{ ...muted, fontSize: 12 }}>{itemSubtitle("player", p.overall, p.positions, null)}</div>
            <div style={{ ...muted, fontSize: 12 }}>{`Pulled ${timeAgo(p.delivered_at)}`}</div>
          </Link>
        ))}
      </ShowMoreItems>
      {openings !== null ? <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{`${formatCount(openings)} Packs opened in the last ${days} days.`}</p> : null}
    </>
  )
}

function SearchResults({ rows, q }: { rows: ItemSearchRow[]; q: string }) {
  if (rows.length === 0) return <p style={muted} data-state="empty">{`No MFL Player or Club RPC has seen is named like "${q}". RPC knows a Player once it has traded or come out of a Pack since December 29, 2025.`}</p>
  return (
    <div style={grid(150)}>
      {rows.map((r) => (
        <Link key={`${r.kind}:${r.nft_id}`} href={itemHref("mfl", r.kind, r.nft_id)} prefetch={false} className="rpc-card" style={{ padding: 8, display: "block", color: "inherit", textDecoration: "none" }}>
          {r.image_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={proxyIpfsImageUrl(r.image_url, 320) ?? undefined} alt="" width={140} height={140} style={{ width: "100%", height: "auto", borderRadius: 6 }} loading="lazy" />
          ) : null}
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, marginTop: 6 }}>{r.name ?? `${FLOW_ITEM_UNITS[r.kind].one} #${r.nft_id}`}</div>
          <div style={{ ...muted, fontSize: 12 }}>{itemSubtitle(r.kind, r.overall, r.positions, r.division)}</div>
        </Link>
      ))}
    </div>
  )
}

const PULLS_DAYS = 7

/**
 * The biggest MFL squads RPC FOUND in the wallets it knows. Never "all holders": a wallet RPC has
 * never seen is not scanned. Before the first census there is no check time — that is "not
 * counted yet", not "nobody holds MFL".
 */
/**
 * Players still in MFL's distribution account, by rating. Three states: not computed yet · the
 * account read as empty is never shown as "nothing left" (the reader returns null for it) · rows.
 * ⚠ What the account holds — RPC does not know which Pack type draws which Player.
 */
function UnpulledPoolPanel({ pool }: { pool: UnpulledPool | null }) {
  if (!pool) return <p style={muted} data-state="no-pool">{"RPC has not counted the Players MFL has not handed out yet. It counts once a day."}</p>
  const read = pool.players - pool.unread
  return (
    <>
      <p style={{ ...muted, marginBottom: 12 }}>
        {`${formatCount(pool.players)} Players sit in MFL's own distribution account, the account every Pack's Players come from (checked ${timeAgo(pool.checkedAt)}). By rating:`}
      </p>
      <div className="rpc-table-wrapper">
        <table className="rpc-table rpc-table--fit">
          <thead>
            <tr>
              <th scope="col">Rating</th>
              <th scope="col" style={{ textAlign: "right" }}>Players</th>
              <th scope="col" style={{ textAlign: "right" }}>Share</th>
            </tr>
          </thead>
          <tbody>
            {pool.bands.map((b) => (
              <tr key={b.label}>
                <td>{b.label}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(b.players)}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{read > 0 ? `${((b.players / read) * 100).toFixed(b.players / read < 0.01 ? 2 : 1)}%` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pool.best.length > 0 ? (
        <p style={{ ...muted, marginTop: 8 }}>
          {"Highest rated there: "}
          {pool.best.slice(0, 5).map((b, i) => (
            <span key={b.nft_id}>
              {i > 0 ? ", " : ""}
              <Link href={itemHref("mfl", "player", b.nft_id)} prefetch={false}>{b.name ?? `Player #${b.nft_id}`}</Link>
              {` (${b.overall}${b.positions?.length ? ` ${b.positions[0]}` : ""})`}
            </span>
          ))}
          {"."}
        </p>
      ) : null}
      <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>
        {`This is what the account holds, not what any one Pack contains: RPC does not know which Pack type draws which Player, or whether every Player there will be put in a Pack.${pool.unread > 0 ? ` ${formatCount(pool.unread)} Players there have a rating RPC has not read; they are in no row and the shares leave them out.` : ""}`}
      </p>
    </>
  )
}

/**
 * Ratings that rose, from the catalog walk. Every row's old value was read within 10 days of the
 * change, so the dates bound it. Three states: nothing recorded in the window · unavailable · rows.
 */
function RatingRisersPanel({ risers }: { risers: RatingRisers }) {
  if (!risers.windowFrom || !risers.windowTo || risers.rows.length === 0) {
    return <p style={muted} data-state="no-risers">{"RPC has not recorded a rating change in the last week. It re-reads every Player's rating over seven days."}</p>
  }
  return (
    <>
      <p style={{ ...muted, marginBottom: 12 }}>
        {`${formatCount(risers.playersRisen)} Players' ratings rose between ${shortDatePt(risers.windowFrom)} and ${shortDatePt(risers.windowTo)}${risers.playersFallen > 0 ? `; ${formatCount(risers.playersFallen)} fell` : ""}. The biggest rises:`}
      </p>
      <div className="rpc-table-wrapper">
        <table className="rpc-table rpc-table--fit">
          <thead>
            <tr>
              <th scope="col">Player</th>
              <th scope="col">Position</th>
              <th scope="col" style={{ textAlign: "right" }}>Was</th>
              <th scope="col" style={{ textAlign: "right" }}>Now</th>
            </tr>
          </thead>
          <tbody>
            {risers.rows.map((r) => (
              <tr key={r.player_id}>
                <td><Link href={itemHref("mfl", "player", r.player_id)} prefetch={false}>{r.name ?? `Player #${r.player_id}`}</Link></td>
                <td className="rpc-table-cell--muted">{r.positions?.join(", ") ?? "—"}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{r.oldOverall}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{r.newOverall}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{"Ratings are MFL's, read from the chain. RPC re-reads every Player over seven days, so a rise shows here within a week of happening."}</p>
    </>
  )
}

/** "Held by" cell for a catalog row. */
function catalogHolder(h: CatalogPlayer["holder"]) {
  if (!h) return "—"
  if (h.kind === "mfl") return "Not pulled yet"
  if (h.kind !== "collector") return shortAddress(h.address)
  return <Link href={`/mfl/collection?wallet=${encodeURIComponent(h.address)}`} prefetch={false}>{h.username ? `@${h.username}` : shortAddress(h.address)}</Link>
}

const MFL_POSITIONS = ["GK", "CB", "LB", "RB", "LWB", "RWB", "CDM", "CM", "CAM", "LM", "RM", "LW", "RW", "CF", "ST"] as const

/** Every Player, highest rated first. `comps` null = comparable sales unavailable: the column says so, never "$0". */
function PlayerCatalog({ rows, comps, fresh }: { rows: CatalogPlayer[]; comps: PlayerComps | null; fresh: Set<number> | null }) {
  return (
    <div className="rpc-table-wrapper">
      <table className="rpc-table rpc-table--fit">
        <thead>
          <tr>
            <th scope="col">Player</th>
            <th scope="col" style={{ textAlign: "right" }}>Rating</th>
            <th scope="col" style={{ textAlign: "right" }}>Similar sold for</th>
            <th scope="col">Held by</th>
          </tr>
        </thead>
        <ShowMoreRows initial={20} mobileOnly>
          {rows.map((r) => {
            const v = comps && fresh ? compValueForPlayer(comps, r.overall, positionGroup(r.positions), fresh.has(r.nft_id), r.age_at_mint) : null
            return (
              <tr key={r.nft_id}>
                <td>
                  <Link href={itemHref("mfl", "player", r.nft_id)} prefetch={false}>{r.name ?? `Player #${r.nft_id}`}</Link>
                  <div style={{ ...muted, fontSize: 12 }}>{[r.positions?.join(", ") ?? "Position not read", r.age_at_mint !== null ? `${r.age_at_mint} at mint` : null].filter(Boolean).join(" · ")}</div>
                </td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{r.overall}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{!comps || !fresh ? "Unavailable" : v ? `${formatCurrency(v.p25_usd)}–${formatCurrency(v.p75_usd)}` : <span title="No comparable sales">—</span>}</td>
                <td className="rpc-table-cell--muted">{catalogHolder(r.holder)}</td>
              </tr>
            )
          })}
        </ShowMoreRows>
      </table>
    </div>
  )
}

function SquadBoardPanel({ board }: { board: SquadBoard }) {
  if (!board.newestCheck) return <p style={muted} data-state="no-census">{"RPC has not counted MFL squads yet. It counts them once a day."}</p>
  if (board.top.length === 0) return <p style={muted} data-state="empty">{"RPC found no MFL Players in the wallets it knows."}</p>
  return (
    <>
      <div className="rpc-table-wrapper">
        <table className="rpc-table rpc-table--fit">
          <thead>
            <tr>
              <th scope="col">Collector</th>
              <th scope="col" style={{ textAlign: "right" }}>Players</th>
              <th scope="col" style={{ textAlign: "right" }}>Clubs</th>
              <th scope="col" style={{ textAlign: "right" }}>Packs</th>
              <th scope="col" style={{ textAlign: "right" }}>Best</th>
              <th scope="col" style={{ textAlign: "right" }}>Best 11</th>
            </tr>
          </thead>
          <ShowMoreRows initial={10}>
            {board.top.map((h) => (
              <tr key={h.address}>
                <td><Link href={`/mfl/collection?wallet=${encodeURIComponent(h.address)}`} prefetch={false}>{h.username ? `@${h.username}` : shortAddress(h.address)}</Link></td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(h.players)}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(h.clubs)}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(h.packs)}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{h.bestOverall ?? "—"}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{h.top11Avg !== null ? h.top11Avg.toFixed(1) : "—"}</td>
              </tr>
            ))}
          </ShowMoreRows>
        </table>
      </div>
      {board.strongest.length > 0 ? (
        <div data-squads="strongest" style={{ marginTop: 16 }}>
          <h3 style={{ ...h2, fontSize: 16, margin: "0 0 4px" }}>Strongest squads RPC found</h3>
          <p style={{ ...muted, fontSize: 12, marginBottom: 8 }}>{"Ranked by the average rating of a squad's best eleven. Ratings are MFL's, read from the chain."}</p>
          <div className="rpc-table-wrapper">
            <table className="rpc-table rpc-table--fit">
              <thead>
                <tr>
                  <th scope="col">Collector</th>
                  <th scope="col" style={{ textAlign: "right" }}>Best 11</th>
                  <th scope="col" style={{ textAlign: "right" }}>Best</th>
                  <th scope="col" style={{ textAlign: "right" }}>Rated 85+</th>
                  <th scope="col" style={{ textAlign: "right" }}>Players</th>
                </tr>
              </thead>
              <tbody>
                {board.strongest.slice(0, 10).map((h) => (
                  <tr key={h.address}>
                    <td><Link href={`/mfl/collection?wallet=${encodeURIComponent(h.address)}`} prefetch={false}>{h.username ? `@${h.username}` : shortAddress(h.address)}</Link></td>
                    <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{h.top11Avg.toFixed(1)}</td>
                    <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{h.bestOverall ?? "—"}</td>
                    <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{h.rated85Plus !== null ? formatCount(h.rated85Plus) : "—"}</td>
                    <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(h.players)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>
        {`Counted ${timeAgo(board.newestCheck)} across the Flow wallets RPC knows: ${formatCount(board.players)} Players, ${formatCount(board.clubs)} Clubs and ${formatCount(board.packs)} Packs in ${formatCount(board.holders)} wallets. A wallet RPC has never seen is not counted, so this is not every holder.${board.systemPlayers > 0 ? ` MFL's own accounts hold ${formatCount(board.systemPlayers)} more Players waiting to be pulled; they are left off.` : ""}${board.unrankedPlayers > 0 ? ` ${formatCount(board.unrankedPlayers)} more sit in ${board.unrankedAccounts === 1 ? "an account" : `${board.unrankedAccounts} accounts`} that ${board.unrankedAccounts === 1 ? "has" : "have"} never bought or sold on the market and ${board.unrankedAccounts === 1 ? "is" : "are"} set up like a service account; RPC cannot tell whether a collector is behind ${board.unrankedAccounts === 1 ? "it" : "them"}, so ${board.unrankedAccounts === 1 ? "it is" : "they are"} not ranked.` : ""}`}
      </p>
    </>
  )
}

/** MFL's own page for a Player (where a listing is bought). */
function mflPlayerHref(playerId: number): string {
  return `https://app.playmfl.com/players/${playerId}`
}

/**
 * Open MFL listings priced under the middle half of what similar Players sold for. Four answers,
 * never conflated: RPC has not read the marketplace · its last read is too old · the read is
 * current and nothing matches · rows.
 */
function ListingBoard({ status, board, maxAge, hrefFor }: {
  status: Read<ListingsStatus>
  board: Read<{ rows: ListingBoardRow[]; matched: number }> | null
  maxAge: number | null
  hrefFor: (p: Record<string, string | number | null>) => string
}) {
  if (!status.ok) return <Unavailable what="MFL listings" />
  const st = status.value
  if (!st.walkFinishedAt) {
    return <p style={muted} data-state="no-walk">{`RPC reads the last ${LISTINGS_HORIZON_DAYS} days of MFL's marketplace listings twice a day. It has not finished a read yet, so it can't say what is listed.`}</p>
  }
  if (!st.walkIsRecent) {
    return <p style={muted} data-state="stale">{`RPC last finished reading MFL's listings ${timeAgo(st.walkFinishedAt)}. That is too old to show as what is listed now.`}</p>
  }
  if (!board || !board.ok) return <Unavailable what="MFL listings" />
  const ageNote = maxAge === null ? "every age" : `age ${maxAge} and under`
  const ageToggle = maxAge === null
    ? <Link href={hrefFor({ lage: null })}>{`Show age ${LISTING_BOARD_DEFAULT_MAX_AGE} and under`}</Link>
    : <Link href={hrefFor({ lage: "all" })}>Show every age</Link>
  const foot = (
    <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>
      {`Read from MFL's marketplace ${timeAgo(st.walkFinishedAt)}${st.open !== null ? `: ${formatCount(st.open)} Players listed in the last ${LISTINGS_HORIZON_DAYS} days` : ""}. Older listings are not read. A listing can sell or be taken down before RPC's next read. Each is compared with the middle half of what Players with the same rating and position sold for in the last 30 days (recently pulled Players with other recent pulls), with at least ${LISTING_BOARD_MIN_COMPS} sales. Where there are enough sales, a recently pulled Player is compared with recent pulls of the same rating and age at mint instead. Older Players sell for less at the same rating, so a range marked "for age" has been lowered by what Players of that age sold for; no range is raised for a young Player; showing ${ageNote}. `}
      {ageToggle}
    </p>
  )
  if (board.value.rows.length === 0) {
    return (
      <>
        <p style={muted} data-state="empty">{`None of the listings RPC read is priced under what similar Players sold for with these filters (${ageNote}).`}</p>
        {foot}
      </>
    )
  }
  return (
    <>
      <div className="rpc-table-wrapper">
        <table className="rpc-table rpc-table--fit">
          <thead>
            <tr>
              <th scope="col">Player</th>
              <th scope="col">Rating</th>
              <th scope="col" style={{ textAlign: "right" }}>Age</th>
              <th scope="col" style={{ textAlign: "right" }}>Listed for</th>
              <th scope="col" style={{ textAlign: "right" }}>Similar sold for</th>
              <th scope="col">Buy</th>
            </tr>
          </thead>
          <ShowMoreRows initial={10}>
            {board.value.rows.map((r) => (
              <tr key={r.listing_id}>
                <td className="rpc-table-cell--player">
                  <Link href={itemHref("mfl", "player", r.player_id)} prefetch={false} style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "inherit" }}>
                    {r.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={proxyIpfsImageUrl(r.image_url, 160) ?? undefined} alt="" width={32} height={32} style={{ borderRadius: 4, objectFit: "cover" }} loading="lazy" />
                    ) : null}
                    <span>{r.name ?? `Player #${r.player_id}`}</span>
                  </Link>
                </td>
                <td className="rpc-table-cell--muted">{`${itemSubtitle("player", r.overall, r.positions, null)}${r.fresh ? " · recent pull" : ""}`}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{r.age ?? "—"}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCurrency(r.price_usd)}</td>
                <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>
                  <span title={r.comp_basis === "fresh_rating_and_age" ? `Middle half of ${r.comp_sales} sales of recently pulled Players rated ${r.overall} of about the same age when minted, last 30 days` : `Middle half of ${r.comp_sales} sales of ${r.fresh ? "recently pulled " : ""}${r.position_group ?? ""} Players rated ${r.overall}, last 30 days${r.age_multiplier ? `, multiplied by ${r.age_multiplier.toFixed(2)} for age ${r.age}` : ""}`}>{`${formatCurrency(r.comp_p25_usd)}–${formatCurrency(r.comp_p75_usd)}`}{r.comp_basis === "rating_and_position_age_adjusted" ? " for age" : ""} <span style={{ opacity: 0.6 }}>({r.comp_sales})</span></span>
                </td>
                <td className="rpc-table-cell--muted"><a href={mflPlayerHref(r.player_id)} target="_blank" rel="noopener noreferrer">On MFL</a></td>
              </tr>
            ))}
          </ShowMoreRows>
        </table>
      </div>
      {board.value.matched > board.value.rows.length ? <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{`Showing the ${formatCount(board.value.rows.length)} furthest under, of ${formatCount(board.value.matched)}. Narrow the rating to see others.`}</p> : null}
      {foot}
    </>
  )
}

/**
 * Club page "Owner" (2026-12-11): who holds the Club and what that wallet holds. MFL puts Players in
 * Clubs inside the game, so the copy says "this wallet", never "this Club's squad".
 */
function ClubOwnerPanel({ read }: { read: Awaited<ReturnType<typeof readMflClubOwner>> }) {
  if (!read.ok) {
    return <section className="rpc-card" style={card} aria-label="Owner" data-owner="unavailable"><h2 style={h2}>Owner</h2><Unavailable what="this Club's owner" /></section>
  }
  if (read.value === null) {
    return (
      <section className="rpc-card" style={card} aria-label="Owner" data-owner="not-found">
        <h2 style={h2}>Owner</h2>
        <p style={muted}>{"RPC has not found this Club in a wallet it knows."}</p>
      </section>
    )
  }
  const o = read.value
  const who = o.username ? `@${o.username}` : shortAddress(o.address)
  const when = o.checkedAt ? (o.source === "sale" ? ` (bought ${timeAgo(o.checkedAt)})` : ` (checked ${timeAgo(o.checkedAt)})`) : ""
  return (
    <section className="rpc-card" style={card} aria-label="Owner" data-owner={o.kind}>
      <h2 style={h2}>Owner</h2>
      <p style={muted}>
        {o.kind === "collector" ? (
          <>{"Held by "}<Link href={`/mfl/collection?wallet=${encodeURIComponent(o.address)}`} prefetch={false}>{who}</Link>{when}{"."}</>
        ) : o.kind === "mfl" ? `In MFL's own account${when}.` : `In an account RPC cannot identify as a collector's, ${shortAddress(o.address)}${when}.`}
      </p>
      {o.kind === "collector" && o.counted && o.players !== null ? (
        <>
          <p style={muted}>
            {`When RPC last counted this wallet${o.statsAt ? ` (${timeAgo(o.statsAt)})` : ""} it held ${formatCount(o.players)} Players${o.clubs !== null ? ` and ${formatCount(o.clubs)} ${o.clubs === 1 ? "Club" : "Clubs"}` : ""}${o.top11Avg !== null && o.best.length >= 11 ? `; its best 11 average ${o.top11Avg.toFixed(1)}` : ""}${o.rated85Plus ? `, ${formatCount(o.rated85Plus)} rated 85+` : ""}. MFL puts Players in Clubs inside the game, so these are the wallet's Players, not this Club's lineup.`}
          </p>
          {o.best.length > 0 ? (
            <ul style={{ ...muted, margin: "8px 0 0", paddingLeft: 18 }}>
              {o.best.map((b) => (
                <li key={b.nft_id}><Link href={itemHref("mfl", "player", b.nft_id)} prefetch={false}>{b.name ?? `Player #${b.nft_id}`}</Link>{` · ${itemSubtitle("player", b.overall, b.positions, null)}`}</li>
              ))}
            </ul>
          ) : null}
        </>
      ) : o.kind === "collector" && !o.counted ? (
        <p style={muted}>{"RPC hasn't counted what else this wallet holds yet."}</p>
      ) : null}
    </section>
  )
}

/**
 * "Listed now" on an MFL Player page (2026-12-11): open listings of Players with the same rating and
 * position group from the latest complete listings census, this Player first when it is listed.
 * Three states — read failed / census stale (nothing said) / fresh census with no listing in the group.
 * The census only covers listings created in the 3 days before it ran, so the copy never says "every".
 */
function SimilarListingsPanel({ read, overall, group }: { read: Awaited<ReturnType<typeof readMflSimilarListings>>; overall: number; group: string | null }) {
  const label = `${group ?? ""} Players rated ${overall}`.trim()
  const labelOne = `${group ?? ""} Player rated ${overall}`.trim()
  if (!read.ok) {
    return <section className="rpc-card" style={card} aria-label="Listed now" data-similar="unavailable"><h2 style={h2}>Listed now</h2><Unavailable what="open listings" /></section>
  }
  if (read.value === null) {
    return (
      <section className="rpc-card" style={card} aria-label="Listed now" data-similar="stale">
        <h2 style={h2}>Listed now</h2>
        <p style={muted}>{"RPC hasn't read MFL's open listings in the last 30 hours, so it can't say what is listed right now."}</p>
      </section>
    )
  }
  const v = read.value
  const self = v.rows.find((r) => r.isThisPlayer)
  const others = v.rows.filter((r) => !r.isThisPlayer)
  const otherCount = Math.max(0, v.openInGroup - (self ? 1 : 0))
  const foot = <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{`From MFL listings created in the 3 days before RPC's last read, ${timeAgo(v.walkFinishedAt)}. Players that sold since are left out. Age moves price a lot — compare like with like.`}</p>
  return (
    <section className="rpc-card" style={card} aria-label="Listed now" data-similar={v.rows.length ? "ok" : "none"}>
      <h2 style={h2}>Listed now</h2>
      <p style={muted}>
        {self ? `This Player is listed for ${formatCurrency(self.priceUsd)}. ` : ""}
        {otherCount > 0
          ? `${formatCount(otherCount)} other ${otherCount === 1 ? `${labelOne} is` : `${label} are`} listed${others.length < otherCount ? `; the ${others.length} cheapest:` : ":"}`
          : self ? `No other ${labelOne} is listed.` : `No ${labelOne} is listed.`}
      </p>
      {others.length > 0 ? (
        <div className="rpc-table-wrapper">
          <table className="rpc-table rpc-table--fit">
            <thead>
              <tr>
                <th scope="col">Player</th>
                <th scope="col" style={{ textAlign: "right" }}>Age</th>
                <th scope="col" style={{ textAlign: "right" }}>Listed for</th>
                <th scope="col">Buy</th>
              </tr>
            </thead>
            <tbody>
              {others.map((r) => (
                <tr key={r.listingId}>
                  <td className="rpc-table-cell--player"><Link href={itemHref("mfl", "player", r.playerId)} prefetch={false}>{r.name ?? `Player #${r.playerId}`}</Link></td>
                  <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{r.age ?? "—"}</td>
                  <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCurrency(r.priceUsd)}</td>
                  <td className="rpc-table-cell--muted"><a href={mflPlayerHref(r.playerId)} target="_blank" rel="noopener noreferrer">On MFL</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {foot}
    </section>
  )
}

/** A season turn still worth mentioning: started within the last 45 days. */
function recentSeasonTurn(iso: string | null, now: number = Date.now()): string | null {
  return iso && now - new Date(iso).getTime() < 45 * 86_400_000 ? iso : null
}

export async function ItemOverview({ collection }: { collection: Collection }) {
  const cid = collectionIdForSlug(collection.id)
  if (!cid) return null
  const isMfl = collection.id === "mfl"
  const dailyP = isMfl ? readMflDailyActivity(DAILY_DAYS) : null
  const buyersP = isMfl ? readMflTopBuyers(7, 10) : null
  const turnP = isMfl ? readMflLastAgeTurn() : null
  const [overview, recent, top, ladder, pulls, squads, risers] = await Promise.all([
    readItemOverview(cid, 30),
    readSales(cid, { limit: 15, count: false }),
    readSales(cid, { sort: "price", days: 30, limit: 10, count: false }),
    isMfl ? readCompLadder(30) : Promise.resolve(null),
    isMfl ? readRecentPulls(PULLS_DAYS, 12) : Promise.resolve(null),
    isMfl ? readMflSquadBoard(25) : Promise.resolve(null),
    isMfl ? readMflRatingRisers(8, 12) : Promise.resolve(null),
  ])
  const daily = dailyP ? await dailyP : null
  const buyers = buyersP ? await buyersP : null
  // MFL's season turn: shown for 45 days after it starts. The recorded turns (lib/flow-items/mfl-season.ts) stand
  // whether or not the detector's read worked; a later turn it has seen is used when it did.
  const turnRead = turnP ? await turnP : null
  const turnAt = isMfl ? recentSeasonTurn(lastSeasonTurn(turnRead?.ok ? turnRead.value : null)) : null
  const transfers = overview.ok ? kinds0(isMfl).reduce((a, k) => a + (overview.value.byKind[k]?.transfers ?? 0), 0) : 0
  const [ballerFacets, ballerSummary, ballerBoard, ballerAsks, ballerExtras, sneakerSummary, sneakerAsks] = isMfl
    ? [null, null, null, null, null, null, null]
    : await Promise.all([readBallerzFacets(), readBallerzSummary(), readBallerzHolderBoard(25), readBallerAsks(), readBallerzOverviewExtras(), readSneakerzSummary(15), readBallerAsks(undefined, undefined, "sneaker")])
  const kinds = kinds0(isMfl)

  return (
    <div data-item-grain={collection.id}>
      <section className="rpc-card" style={card}>
        <h2 style={h2}>{isMfl ? "MFL on RPC" : "BALLERZ on RPC"}</h2>
        <p style={muted}>
          {isMfl
            ? "Every MFL Player, Club and Pack is one of a kind, so there is no edition price. RPC tracks every sale on Dapper's marketplace, prices a Player by recent sales of Players with the same rating and position, and a Club by recent sales of Clubs in its division."
            : "Every Baller is one of a kind: a basketball avatar with its own team, look and four ratings. RPC carries every minted Baller, finds the wallets that hold them, and records every sale on Dapper's marketplace since December 29, 2025, and on OpenSea for Ballerz bridged to Flow EVM. Ballerz are not priced: there are too few recent sales to price one fairly."}
        </p>
        {turnAt ? (
          <p style={{ ...muted, marginTop: 8 }} data-fact="season-turn">
            {`MFL's season turned on ${shortDatePt(turnAt)}: every Player aged a year. Ages on Player pages count that year.`}
          </p>
        ) : null}
      </section>

      <section className="rpc-card" style={card} aria-label="Last 30 days">
        <h2 style={h2}>Last 30 days</h2>
        {!overview.ok ? (
          <Unavailable what="sales totals" />
        ) : (
          <>
            <div style={grid(isMfl ? 140 : 170)}>
              {kinds.map((k) => {
                const s = overview.value.byKind[k]
                const door = isMfl ? MFL_DOORS[k as "player" | "club" | "pack"] : null
                const stat = (
                  <Stat
                    key={k}
                    label={`${FLOW_ITEM_UNITS[k].many} sold`}
                    value={formatCount(s?.sales ?? 0)}
                    caption={<>{s ? `${formatCurrency(s.volume_usd)} · ${formatCount(s.buyers)} buyers` : "No sales in 30 days"}{door ? <span style={{ display: "block", marginTop: 6, color: "var(--rpc-text-primary)" }}>{door.cta}</span> : null}</>}
                  />
                )
                return door ? (
                  <Link key={k} href={mflViewHref(door.view)} data-mfl-door={door.view} style={{ display: "block", color: "inherit", textDecoration: "none" }}>{stat}</Link>
                ) : stat
              })}
              {!isMfl && ballerFacets?.ok ? <Stat label="Ballerz minted" value={formatCount(ballerFacets.value.total)} caption={`${formatCount(ballerFacets.value.teams.length)} teams`} /> : null}
            </div>
            {isMfl && overview.value.byKind.pack && overview.value.byKind.pack.primary_sales > 0 ? (
              <p style={{ ...muted, marginTop: 12 }}>
                {`${formatCount(overview.value.byKind.pack.primary_sales)} of the Pack sales (${formatCurrency(overview.value.byKind.pack.primary_volume_usd)}) were sold by MFL itself.`}
              </p>
            ) : null}
            {transfers > 0 ? (
              <p style={{ ...muted, marginTop: 12 }} data-note="transfers">
                {`${formatCount(transfers)} more changed wallets for a cent or two. Those are collectors moving items between their own wallets, so they are left out of the totals and of every price here.`}
              </p>
            ) : null}
            {overview.value.lastSaleAt === null ? (
              <p style={{ ...muted, marginTop: 12 }} data-state="no-sales">
                {`No ${collection.label} sale on chain since December 29, 2025, the earliest block RPC reads. Older history is being added.`}
              </p>
            ) : null}
          </>
        )}
      </section>

      {isMfl ? <MflSeasonStrip accent={collection.accent} daily={daily?.ok ? daily.value : null} /> : null}

      {isMfl && daily ? (
        <section className="rpc-card" style={card} aria-label="Day by day" id="daily" data-jump-section="Day by day">
          <h2 style={h2}>{`Day by day · ${DAILY_DAYS} days`}</h2>
          {daily.ok ? <DailyActivityPanel rows={daily.value} accent={collection.accent} /> : <Unavailable what="the day-by-day sales" />}
        </section>
      ) : null}

      {isMfl && ladder ? (
        <section className="rpc-card" style={card} aria-label="Player prices by rating" id="player-prices" data-jump-section="Player prices">
          <h2 style={h2}>Player prices by rating</h2>
          <p style={{ ...muted, marginBottom: 12 }}>Median sale over the last 30 days, by rating at the time of sale and position group. Sales count in brackets; cells with fewer than 3 sales are left blank. One-cent transfers between wallets are not counted.</p>
          {ladder.ok ? <CompLadder rows={ladder.value} /> : <Unavailable what="Player prices" />}
          <p style={{ ...muted, marginTop: 8 }}><Link href="/insights/mfl-player-prices">What age and a fresh pull do to a price →</Link></p>
        </section>
      ) : null}

      {isMfl && buyers ? (
        <section className="rpc-card" style={card} aria-label="Biggest buyers" id="buyers" data-jump-section="Biggest buyers">
          <h2 style={h2}>Biggest buyers · 7 days</h2>
          {buyers.ok ? <TopBuyersPanel board={buyers.value} /> : <Unavailable what="MFL's biggest buyers" />}
        </section>
      ) : null}

      {isMfl && pulls ? (
        <section className="rpc-card" style={card} aria-label="Best pulls" id="pulls" data-jump-section="Best pulls">
          <h2 style={h2}>{`Best pulls · ${PULLS_DAYS} days`}</h2>
          <p style={{ ...muted, marginBottom: 12 }}>The highest-rated Players collectors pulled from MFL Packs this week.</p>
          {pulls.ok ? <RecentPulls pulls={pulls.value.pulls} openings={pulls.value.openings} days={PULLS_DAYS} /> : <Unavailable what="recent pulls" />}
        </section>
      ) : null}

      {isMfl && risers ? (
        <section className="rpc-card" style={card} aria-label="Ratings on the rise" id="risers" data-jump-section="Risers">
          <h2 style={h2}>Ratings on the rise</h2>
          {risers.ok ? <RatingRisersPanel risers={risers.value} /> : <Unavailable what="rating changes" />}
        </section>
      ) : null}

      {isMfl && squads ? (
        <section className="rpc-card" style={card} aria-label="Biggest squads" id="squads" data-jump-section="Squads">
          <h2 style={h2}>Biggest squads RPC found</h2>
          {squads.ok ? <SquadBoardPanel board={squads.value} /> : <Unavailable what="MFL squads" />}
        </section>
      ) : null}

      {!isMfl && ballerSummary && ballerBoard ? <BallerzOverviewPanels facets={ballerFacets} summary={ballerSummary} board={ballerBoard} asks={ballerAsks ?? undefined} rarest={ballerExtras?.rarest} streetball={ballerExtras?.streetball} /> : null}
      {!isMfl && sneakerSummary ? <SneakerzOverviewPanel summary={sneakerSummary} asks={sneakerAsks} /> : null}

      <section className="rpc-card" style={card} aria-label="Recent sales" id="recent-sales" {...(isMfl ? { "data-jump-section": "Recent sales" } : {})}>
        <h2 style={h2}>Recent sales</h2>
        {!recent.ok ? <Unavailable what="recent sales" /> : recent.value.rows.length === 0 ? (
          <p style={muted} data-state="empty">No sales recorded yet.</p>
        ) : (
          <SalesTable rows={recent.value.rows} urlSlug={collection.id} initial={isMfl ? 8 : undefined} />
        )}
        <p style={{ ...muted, marginTop: 8 }}><Link href={isMfl ? mflViewHref("sales") : `/${collection.id}/market`}>{isMfl ? "All sales →" : "Browse the catalog →"}</Link></p>
      </section>

      {top.ok && top.value.rows.length > 0 ? (
        <section className="rpc-card" style={card} aria-label="Top sales, 30 days">
          <h2 style={h2}>Top sales · 30 days</h2>
          <SalesTable rows={top.value.rows} urlSlug={collection.id} />
        </section>
      ) : null}
    </div>
  )
}

const DAILY_DAYS = 30

/**
 * Sales by Pacific day, stacked by what sold, with Pack openings underneath (2026-12-11). Every
 * day in the window is drawn: a zero bar is a day with no sale, because the reader refuses a
 * window with a missing day. Transfers are out, so the bars add up to the "Last 30 days" totals.
 */
function DailyActivityPanel({ rows, accent }: { rows: MflDailyRow[]; accent: string }) {
  const series: Array<{ key: keyof MflDailyRow; label: string; color: string }> = [
    { key: "player_usd", label: "Players", color: accent },
    { key: "club_usd", label: "Clubs", color: "var(--rpc-info-text)" },
    { key: "pack_resale_usd", label: "Packs, resold", color: "var(--rpc-warning)" },
    { key: "pack_primary_usd", label: "Packs sold by MFL", color: "var(--rpc-text-muted)" },
  ]
  const total = (r: MflDailyRow) => r.player_usd + r.club_usd + r.pack_resale_usd + r.pack_primary_usd
  const maxUsd = Math.max(1, ...rows.map(total))
  const maxOpen = Math.max(1, ...rows.map((r) => r.openings))
  const W = 300, H = 110, OH = 34, gap = 1
  const bw = W / rows.length
  const sum = (from: number, to: number) => rows.slice(from, to).reduce((a, r) => a + total(r), 0)
  const n = rows.length
  const last7 = n >= 14 ? sum(n - 7, n) : null
  const prev7 = n >= 14 ? sum(n - 14, n - 7) : null
  const busiest = rows.reduce((a, r) => (total(r) > total(a) ? r : a), rows[0])
  const mostOpened = rows.reduce((a, r) => (r.openings > a.openings ? r : a), rows[0])
  const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
  return (
    <div data-panel="mfl-daily">
      <p style={{ ...muted, marginBottom: 12 }}>
        {last7 !== null && prev7 !== null
          ? `${formatCurrency(last7)} sold in the last 7 days${prev7 > 0 ? `, against ${formatCurrency(prev7)} the 7 days before` : ""}. Busiest day: ${dayLabel(busiest.day)} (${formatCurrency(total(busiest))}). Most Packs opened: ${dayLabel(mostOpened.day)} (${formatCount(mostOpened.openings)}).`
          : `Busiest day: ${dayLabel(busiest.day)} (${formatCurrency(total(busiest))}).`}
        {" Days are Pacific time; today is still going. One-cent transfers between wallets are left out."}
      </p>
      <svg viewBox={`0 0 ${W} ${H + OH + 14}`} width="100%" role="img" aria-label={`MFL sales and Pack openings per day, ${dayLabel(rows[0].day)} to ${dayLabel(rows[n - 1].day)}`} style={{ display: "block", maxWidth: 760 }}>
        {rows.map((r, i) => {
          let y = H
          return (
            <g key={r.day}>
              <title>{`${dayLabel(r.day)}: ${formatCurrency(total(r))} (${series.map((s) => `${s.label} ${formatCurrency(r[s.key] as number)}`).join(", ")}) · ${formatCount(r.sales)} sales · ${formatCount(r.openings)} Packs opened`}</title>
              {series.map((s) => {
                const v = r[s.key] as number
                const h = (v / maxUsd) * (H - 4)
                y -= h
                return v > 0 ? <rect key={s.key} x={i * bw + gap / 2} y={y} width={bw - gap} height={h} fill={s.color} /> : null
              })}
              <rect x={i * bw + gap / 2} y={H + 6 + OH - (r.openings / maxOpen) * OH} width={bw - gap} height={(r.openings / maxOpen) * OH} fill="var(--rpc-text-secondary)" opacity={0.55} />
            </g>
          )
        })}
        <line x1={0} x2={W} y1={H} y2={H} stroke="var(--rpc-border)" strokeWidth={0.5} />
        <text x={0} y={H + OH + 14} fontSize={7} fill="var(--rpc-text-secondary)" fontFamily="var(--font-mono)">{dayLabel(rows[0].day)}</text>
        <text x={W} y={H + OH + 14} fontSize={7} fill="var(--rpc-text-secondary)" fontFamily="var(--font-mono)" textAnchor="end">{dayLabel(rows[n - 1].day)}</text>
        <text x={0} y={8} fontSize={7} fill="var(--rpc-text-secondary)" fontFamily="var(--font-mono)">{formatCurrency(maxUsd)}</text>
        <text x={0} y={H + 14} fontSize={7} fill="var(--rpc-text-secondary)" fontFamily="var(--font-mono)">{`Packs opened · up to ${formatCount(maxOpen)}`}</text>
      </svg>
      <p style={{ ...muted, marginTop: 8, display: "flex", flexWrap: "wrap", gap: "4px 14px" }}>
        {series.map((s) => (
          <span key={s.key}><span aria-hidden style={{ display: "inline-block", width: 10, height: 10, background: s.color, marginRight: 6, verticalAlign: "middle" }} />{s.label}</span>
        ))}
      </p>
      <details style={{ marginTop: 8 }}>
        <summary style={{ ...muted, cursor: "pointer" }}>Every day as a table</summary>
        <div style={{ overflowX: "auto" }}>
          <table style={{ ...muted, width: "100%", borderCollapse: "collapse", marginTop: 8 }}>
            <thead>
              <tr>{["Day", "Players", "Clubs", "Packs resold", "Packs from MFL", "Sales", "Buyers", "Packs opened"].map((h) => <th key={h} scope="col" style={{ textAlign: h === "Day" ? "left" : "right", padding: "4px 6px", fontWeight: 600 }}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {[...rows].reverse().map((r) => (
                <tr key={r.day} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                  <td style={{ padding: "4px 6px" }}>{dayLabel(r.day)}</td>
                  {[r.player_usd, r.club_usd, r.pack_resale_usd, r.pack_primary_usd].map((v, i) => <td key={i} style={{ padding: "4px 6px", textAlign: "right" }}>{formatCurrency(v)}</td>)}
                  {[r.sales, r.buyers, r.openings].map((v, i) => <td key={`c${i}`} style={{ padding: "4px 6px", textAlign: "right" }}>{formatCount(v)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

/** MFL's own Pack sales by type (2026-12-11). Biggest by dollars first. */
/** The biggest MFL buyers of the last 7 days (2026-12-11). Usernames where RPC knows one; system accounts left out. */
function TopBuyersPanel({ board }: { board: MflTopBuyers }) {
  if (board.top.length === 0) return <p style={muted} data-state="empty">{`No MFL purchase recorded in the last ${board.days} days.`}</p>
  const cell: React.CSSProperties = { padding: "6px 8px", textAlign: "right", whiteSpace: "nowrap" }
  return (
    <div data-panel="mfl-top-buyers">
      <p style={{ ...muted, marginBottom: 12 }}>
        {`${formatCount(board.buyers)} wallets bought MFL items for ${formatCurrency(board.usd)} in the last ${board.days} days, Packs bought from MFL included. One-cent transfers between a collector's own wallets and MFL's own accounts are left out.`}
      </p>
      <div style={{ overflowX: "auto" }}>
        <table style={{ ...muted, width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th scope="col" style={{ ...cell, textAlign: "left" }}>Buyer</th>
              <th scope="col" style={cell}>Spent</th>
              <th scope="col" style={cell}>Buys</th>
              <th scope="col" style={{ ...cell, textAlign: "left" }}>Biggest buy</th>
            </tr>
          </thead>
          <tbody>
            {board.top.map((r) => (
              <tr key={r.address} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                <td style={{ ...cell, textAlign: "left" }}><Link href={`/mfl/collection?wallet=${encodeURIComponent(r.address)}`} prefetch={false}>{r.username ? `@${r.username}` : shortAddress(r.address)}</Link></td>
                <td style={cell}>{formatCurrency(r.usd)}</td>
                <td style={cell} title={`${r.players} Players, ${r.clubs} Clubs, ${r.packsResale} Packs resold${r.packsFromMflUsd > 0 ? `, ${formatCurrency(r.packsFromMflUsd)} of Packs from MFL` : ""}`}>{formatCount(r.purchases)}</td>
                <td style={{ ...cell, textAlign: "left", whiteSpace: "normal" }}>
                  {r.biggest && r.biggestUsd !== null ? (
                    <>
                      {r.biggest.kind === "player" || r.biggest.kind === "club" || r.biggest.kind === "pack"
                        ? <Link href={itemHref("mfl", r.biggest.kind as FlowItemKind, r.biggest.nft_id)} prefetch={false}>{r.biggest.name ?? `#${r.biggest.nft_id}`}</Link>
                        : (r.biggest.name ?? `#${r.biggest.nft_id}`)}
                      {` · ${formatCurrency(r.biggestUsd)}`}
                    </>
                  ) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function PackDropsPanel({ rows }: { rows: MflPackDropRow[] }) {
  if (rows.length === 0) return <p style={muted} data-state="empty">MFL sold no Packs itself in the last 30 days.</p>
  const sorted = [...rows].sort((a, b) => b.usd - a.usd)
  const total = rows.reduce((a, r) => a + r.usd, 0)
  const sold = rows.reduce((a, r) => a + r.sold, 0)
  const opened = rows.reduce((a, r) => a + r.opened, 0)
  const cell: React.CSSProperties = { padding: "6px 8px", textAlign: "right", whiteSpace: "nowrap" }
  return (
    <div data-panel="mfl-pack-drops">
      <p style={{ ...muted, marginBottom: 12 }}>
        {`${formatCount(sold)} Packs sold by MFL itself for ${formatCurrency(total)}; ${formatCount(opened)} of them are already opened. The price is the middle sale — MFL has changed some prices during the month. A Pack's type is read from its mint, so Packs opened right after the sale are counted too.`}
      </p>
      <div style={{ overflowX: "auto" }}>
        <table style={{ ...muted, width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th scope="col" style={{ ...cell, textAlign: "left" }}>Pack</th>
              <th scope="col" style={cell}>Price</th>
              <th scope="col" style={cell}>Sold</th>
              <th scope="col" style={cell}>Buyers</th>
              <th scope="col" style={cell}>Opened</th>
              <th scope="col" style={cell}>Last sold</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.templateId ?? "unknown"} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                <td style={{ ...cell, textAlign: "left", whiteSpace: "normal" }}>{r.name ?? (r.templateId !== null ? `Pack type ${r.templateId}` : "Type not read")}</td>
                <td style={cell}>{formatCurrency(r.medianUsd)}</td>
                <td style={cell}>{formatCount(r.sold)}</td>
                <td style={cell}>{formatCount(r.buyers)}</td>
                <td style={cell}>{r.sold > 0 ? `${Math.round((r.opened / r.sold) * 100)}%` : "—"}</td>
                <td style={cell}>{timeAgo(r.lastSoldAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** Where each of MFL's three collections is browsed, from the overview's totals (2026-12-24). */
const MFL_DOORS = {
  player: { view: "players", cta: "Browse every Player →" },
  club: { view: "clubs", cta: "Browse the Clubs →" },
  pack: { view: "packs", cta: "See every Pack type →" },
} as const

function kinds0(isMfl: boolean): FlowItemKind[] {
  return isMfl ? ["player", "club", "pack"] : ["baller", "sneaker"]
}

type SP = Record<string, string | string[] | undefined>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null
const intOrNull = (v: string | null) => (v !== null && /^\d+$/.test(v) ? Number(v) : null)

/** The Packs section of the Market tab (2026-12-24): what MFL sold, what Packs returned and what is left to pull moved here from the overview. */
async function MflPacksView() {
  const [types, drops, packReturns, packResale, pool] = await Promise.all([
    MflPackTypes(),
    readMflPackDrops(30),
    PACK_RETURNS_PUBLISHED ? readPackReturns() : Promise.resolve(null),
    PACK_RETURNS_PUBLISHED ? readPackResale(30) : Promise.resolve(null),
    readMflUnpulledPool(),
  ])
  return (
    <>
      {types}
      <section className="rpc-card" style={card} aria-label="Packs MFL sold" id="pack-drops" data-jump-section="Sold by MFL">
        <h2 style={h2}>Packs MFL sold · 30 days</h2>
        {drops.ok ? <PackDropsPanel rows={drops.value} /> : <Unavailable what="MFL's own Pack sales" />}
      </section>
      {packReturns ? (
        <section className="rpc-card" style={card} aria-label="What MFL Packs returned" id="pack-returns" data-jump-section="Returns">
          <h2 style={h2}>What MFL Packs returned</h2>
          <p style={{ ...muted, marginBottom: 12 }}>
            {"Openings in the last 30 days, each valued at what recently pulled Players with the same rating and position sold for — the Players MFL delivered for that opening. Openings RPC couldn't match to their Players are left out. A Club Pack always holds one Division 10 Club — see "}
            <Link href="/mfl/market?view=clubs#club-prices">Club prices by division</Link>
            {". Past openings, not odds."}
          </p>
          {packReturns.ok ? <PackReturns rows={packReturns.value} resale={packResale} /> : <Unavailable what="Pack returns" />}
        </section>
      ) : null}
      <section className="rpc-card" style={card} aria-label="Not pulled yet" id="unpulled" data-jump-section="Not pulled yet">
        <h2 style={h2}>Not pulled yet</h2>
        {pool.ok ? <UnpulledPoolPanel pool={pool.value} /> : <Unavailable what="the Players not pulled yet" />}
      </section>
      <p style={muted}><Link href="/mfl/market?view=sales&kind=pack">Every Pack sale →</Link></p>
    </>
  )
}

const RATING_BANDS: Array<{ label: string; min: number | null; max: number | null }> = [
  { label: "85+", min: 85, max: null },
  { label: "75–84", min: 75, max: 84 },
  { label: "65–74", min: 65, max: 74 },
  { label: "55–64", min: 55, max: 64 },
  { label: "Under 55", min: null, max: 54 },
]

export async function ItemMarket({ collection, searchParams }: { collection: Collection; searchParams: SP }) {
  const cid = collectionIdForSlug(collection.id)
  if (!cid) return null
  const page = Math.max(1, intOrNull(one(searchParams.page)) ?? 1)

  // Sneakerz (2026-12-11): the same Market tab, ?kind=sneaker.
  if (collection.id === "ballerz" && one(searchParams.kind) === "sneaker") return <SneakerzMarket searchParams={searchParams} />

  if (collection.id === "ballerz") {
    const team = one(searchParams.team)
    const body = one(searchParams.body)
    const role = one(searchParams.role)
    const number = intOrNull(one(searchParams.number))
    const sortRaw = one(searchParams.sort)
    const sort = BALLERZ_SORTS.find((s) => s === sortRaw) ?? "number"
    const per = 48
    // ?wallet=0x… marks the Ballerz that wallet held at the census's last check (binder → team links carry it).
    const walletRaw = (one(searchParams.wallet) ?? "").trim().toLowerCase()
    const wallet = /^0x[0-9a-f]{16}$/.test(walletRaw) ? walletRaw : null
    const [list, facets, teamHead, teamSneakerz] = await Promise.all([
      readBallerz({ team, body, role, number, sort, limit: per, offset: (page - 1) * per }),
      readBallerzFacets(),
      team ? readBallerzTeam(team) : Promise.resolve(null),
      // 2026-12-11: Sneakerz in this team's colors (a Streetball team match for its Ballerz).
      team ? readSneakerz({ team: sneakerTeamFor(team), limit: 1 }) : Promise.resolve(null),
    ])
    const q = (p: Record<string, string | number | null>) => {
      const u = new URLSearchParams()
      const merged = { number, team, body, role, sort: sort === "number" ? null : sort, wallet, page: null, ...p }
      for (const [k, v] of Object.entries(merged)) if (v !== null && v !== undefined && v !== "") u.set(k, String(v))
      const s = u.toString()
      return `/ballerz/market${s ? `?${s}` : ""}`
    }
    const filtered = !!(team || body || role || number !== null)
    const held = wallet && list.ok ? await readHeldBallerTemplates(wallet, list.value.rows.map((b) => b.template_id)) : null
    return (
      <section className="rpc-card" style={card} aria-label="BALLERZ catalog">
        <h2 style={h2}>BALLERZ catalog</h2>
        <p style={{ ...muted, marginBottom: 8 }}><Link href="/ballerz/market?kind=sneaker">Sneakerz catalog →</Link></p>
        <form method="get" action="/ballerz/market" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12, alignItems: "center" }}>
          <label style={muted}>
            {"Baller # "}
            <input name="number" inputMode="numeric" pattern="[0-9]*" defaultValue={number ?? ""} placeholder="e.g. 1769" size={7} aria-label="Baller number" />
          </label>
          <label style={muted}>
            {"Team "}
            <select name="team" defaultValue={team ?? ""} aria-label="Team" style={{ maxWidth: 220 }}>
              <option value="">All teams</option>
              {facets.ok ? facets.value.teams.map((t) => <option key={t.team} value={t.team}>{`${t.team} (${t.n})`}</option>) : null}
            </select>
          </label>
          <label style={muted}>
            {"Body "}
            <select name="body" defaultValue={body ?? ""} aria-label="Body">
              <option value="">Any</option>
              {facets.ok ? facets.value.bodies.map((t) => <option key={t.v} value={t.v}>{`${t.v} (${formatCount(t.n)})`}</option>) : null}
            </select>
          </label>
          <label style={muted}>
            {"Role "}
            <select name="role" defaultValue={role ?? ""} aria-label="Role">
              <option value="">Any</option>
              {facets.ok ? facets.value.roles.map((t) => <option key={t.v} value={t.v}>{`${t.v} (${formatCount(t.n)})`}</option>) : null}
            </select>
          </label>
          <label style={muted}>
            {"Sort "}
            <select name="sort" defaultValue={sort} aria-label="Sort">
              <option value="number">Baller #</option>
              <option value="overall">Overall</option>
              <option value="rarity">Rarity</option>
              <option value="shootout">Shootout (expected rack)</option>
              <option value="shooting">Shooting</option>
              <option value="playmaking">Playmaking</option>
              <option value="defense">Defense</option>
              <option value="dunks">Dunks</option>
            </select>
          </label>
          {wallet ? <input type="hidden" name="wallet" value={wallet} /> : null}
          <button type="submit" className="rpc-chip">Apply</button>
          {filtered ? <Link href={wallet ? `/ballerz/market?wallet=${wallet}` : "/ballerz/market"} style={muted}>Clear</Link> : null}
        </form>
        {!facets.ok ? <p style={{ ...muted, marginBottom: 8 }} data-state="read-failed">{"Team, body and role filters couldn't load right now; the catalog below is complete."}</p> : null}
        {teamHead ? <BallerzTeamHeader team={teamHead} sneakerz={teamSneakerz} /> : null}
        {wallet && held ? (
          held.ok ? (
            <p style={{ ...muted, marginBottom: 12 }} data-ballerz-held-for={wallet}>
              {`Outlined: the Ballerz on this page that `}
              <Link href={`/ballerz/collection?wallet=${wallet}`} prefetch={false}>{shortAddress(wallet)}</Link>
              {` held at RPC's last daily check (${formatCount(held.value.size)} of ${formatCount(list.ok ? list.value.rows.length : 0)} shown). `}
              <Link href={q({ wallet: null })}>Stop marking</Link>
            </p>
          ) : (
            <p style={{ ...muted, marginBottom: 12 }} data-state="read-failed">{"Couldn't read which of these Ballerz that wallet holds right now, so none are marked."}</p>
          )
        ) : null}
        {!list.ok ? <Unavailable what="the catalog" /> : list.value.rows.length === 0 ? (
          <p style={muted} data-state="empty">{number !== null && !team && !body && !role ? `No minted Baller has the number ${number}.` : "No Ballerz match these filters."}</p>
        ) : (
          <>
            <div style={grid(150)}>
              {list.value.rows.map((b) => <BallerCard key={b.template_id} b={b} held={held?.ok === true && held.value.has(b.template_id)} />)}
            </div>
            <Pager page={page} hasMore={list.value.total !== null ? page * per < list.value.total : list.value.rows.length === per} total={list.value.total} hrefFor={(p) => q({ page: p })} prev="← Previous" next="Next →" />
          </>
        )}
      </section>
    )
  }

  const view = mflViewFrom(searchParams)
  return view === "clubs"
    ? await MflClubsSection({ searchParams, ladderPanel: (rows) => <ClubLadder rows={rows} /> })
    : view === "packs" ? await MflPacksView() : view === "sales" ? await MflSales({ cid, searchParams }) : await MflPlayers({ cid, searchParams })
}

/** The Players section of the Market tab: find one, browse all, and what was listed lately. */
async function MflPlayers({ cid, searchParams }: { cid: string; searchParams: SP }) {
  const qRaw = one(searchParams.q)
  const q = cleanItemSearch(qRaw)
  const lmin = intOrNull(one(searchParams.lmin))
  const lmax = intOrNull(one(searchParams.lmax))
  const lageRaw = one(searchParams.lage)
  const lage = lageRaw === "all" ? null : (intOrNull(lageRaw) ?? LISTING_BOARD_DEFAULT_MAX_AGE)
  // Every Player (2026-12-06): c* params so the three forms on this page do not clear each other.
  const cmin = intOrNull(one(searchParams.cmin))
  const cmax = intOrNull(one(searchParams.cmax))
  const cposRaw = (one(searchParams.cpos) ?? "").toUpperCase()
  const cpos = MFL_POSITIONS.find((x) => x === cposRaw) ?? null
  const cage = intOrNull(one(searchParams.cage))
  const cpage = Math.max(1, intOrNull(one(searchParams.cpage)) ?? 1)
  const [found, listStatus, catalog, catComps] = await Promise.all([
    q ? searchItems(cid, q, 30) : Promise.resolve(null),
    readListingsStatus(),
    readMflPlayerCatalog({ minOverall: cmin, maxOverall: cmax, position: cpos, maxAgeAtMint: cage, page: cpage }),
    readPlayerComps(30),
  ])
  // Both must be read to price a row: a failed freshness read would price a fresh pull as an old Player.
  const catFresh = catalog.ok && catComps.ok ? await readFreshPlayers(catalog.value.rows.map((r) => r.nft_id)) : null
  // The board is read only when there is a current census to read it from.
  const board = listStatus.ok && listStatus.value.walkIsRecent ? await readListingBoard({ minOverall: lmin, maxOverall: lmax, maxAge: lage, limit: 50 }) : null
  const href = (p: Record<string, string | number | null>) => {
    const u = new URLSearchParams()
    const merged = { lmin, lmax, lage: lageRaw === "all" ? "all" : (intOrNull(lageRaw) ?? null), cmin, cmax, cpos, cage, cpage: null, ...p }
    for (const [k, v] of Object.entries(merged)) if (v !== null && v !== undefined && v !== "") u.set(k, String(v))
    const s = u.toString()
    return `/mfl/market${s ? `?${s}` : ""}`
  }
  return (
    <>
    <section className="rpc-card" style={card} aria-label="Find a Player or Club" id="find" data-jump-section="Find">
      <h2 style={h2}>Find a Player or Club</h2>
      <form method="get" action="/mfl/market" role="search" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <input name="q" defaultValue={qRaw ?? ""} placeholder="Name, e.g. Hoffmann" aria-label="Player or Club name" minLength={2} maxLength={40} required style={{ ...field, flex: "1 1 220px", maxWidth: 360 }} />
        <button type="submit" className="rpc-chip">Search</button>
      </form>
      {qRaw !== null && !q ? <p style={{ ...muted, marginTop: 12 }}>Type at least 2 letters of a name.</p> : null}
      {found ? (
        <div style={{ marginTop: 12 }}>
          {found.ok ? <SearchResults rows={found.value} q={q ?? ""} /> : <Unavailable what="the search" />}
          {found.ok && found.value.length === 30 ? <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>Showing the 30 highest-rated matches. Add more of the name to narrow it.</p> : null}
        </div>
      ) : null}
    </section>
    <section className="rpc-card" style={card} aria-label="Every MFL Player" id="catalog" data-jump-section="Every Player">
      <h2 style={h2}>Every Player</h2>
      <p style={{ ...muted, marginBottom: 12 }}><Link href="/insights/mfl-player-prices">What age and a fresh pull do to a price →</Link></p>
      <form method="get" action="/mfl/market#catalog" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12, alignItems: "center" }}>
        <label style={muted}>{"Rating "}<input name="cmin" inputMode="numeric" defaultValue={cmin ?? ""} placeholder="min" size={4} style={field} aria-label="Minimum rating" /></label>
        <label style={muted}><input name="cmax" inputMode="numeric" defaultValue={cmax ?? ""} placeholder="max" size={4} style={field} aria-label="Maximum rating" /></label>
        <label style={muted}>
          {"Position "}
          <select name="cpos" defaultValue={cpos ?? ""} aria-label="Position" style={field}>
            <option value="">Any</option>
            {MFL_POSITIONS.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <label style={muted}>{"Age at mint up to "}<input name="cage" inputMode="numeric" defaultValue={cage ?? ""} placeholder="any" size={4} style={field} aria-label="Maximum age when minted" /></label>
        <button type="submit" className="rpc-chip">Apply</button>
      </form>
      <div role="group" aria-label="Rating band" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
        {RATING_BANDS.map((b) => {
          const on = cmin === b.min && cmax === b.max
          return <Link key={b.label} href={`${href({ cmin: on ? null : b.min, cmax: on ? null : b.max })}#catalog`} aria-current={on ? "true" : undefined} className="rpc-chip" style={{ minHeight: 36, display: "inline-flex", alignItems: "center", textDecoration: "none", fontSize: 12, ...(on ? { color: "var(--rpc-text-primary)", borderColor: "var(--rpc-text-secondary)" } : {}) }}>{b.label}</Link>
        })}
      </div>
      {!catalog.ok ? <Unavailable what="the Player catalog" /> : catalog.value.rows.length === 0 ? (
        <p style={muted} data-state="empty">No Player matches these filters.</p>
      ) : (
        <>
          <PlayerCatalog rows={catalog.value.rows} comps={catComps.ok ? catComps.value : null} fresh={catFresh?.ok ? catFresh.value : null} />
          <Pager page={catalog.value.page} hasMore={catalog.value.hasMore} total={null} hrefFor={(p) => `${href({ cpage: p })}#catalog`} prev="← Higher rated" next="Lower rated →" />
          <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>
            {`Every Player RPC has read from MFL's contract, highest rated first, ${CATALOG_PAGE_SIZE} a page. "At mint" is the age the Player was minted with; a Player ages once it is in the game, so its age today can be higher. A dash under price means no comparable sales. "Held by" is the wallet RPC last found it in, among the wallets it knows.`}
          </p>
        </>
      )}
    </section>
    <section className="rpc-card" style={card} aria-label="Listed under what similar Players sold for" id="listings" data-jump-section="New listings">
      <h2 style={h2}>Newly listed under what similar Players sold for</h2>
      <form method="get" action="/mfl/market#listings" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12, alignItems: "center" }}>
        <label style={muted}>{"Rating "}<input name="lmin" inputMode="numeric" defaultValue={lmin ?? ""} placeholder="min" size={4} style={field} aria-label="Minimum rating of listed Players" /></label>
        <label style={muted}><input name="lmax" inputMode="numeric" defaultValue={lmax ?? ""} placeholder="max" size={4} style={field} aria-label="Maximum rating of listed Players" /></label>
        {lageRaw ? <input type="hidden" name="lage" value={lageRaw} /> : null}
        <button type="submit" className="rpc-chip">Apply</button>
      </form>
      <ListingBoard status={listStatus} board={board} maxAge={lage} hrefFor={(p) => `${href(p)}#listings`} />
    </section>
    </>
  )
}

/** Every recorded MFL sale, filtered by type and rating. */
async function MflSales({ cid, searchParams }: { cid: string; searchParams: SP }) {
  const page = Math.max(1, intOrNull(one(searchParams.page)) ?? 1)
  const kindRaw = one(searchParams.kind)
  const kind = (["player", "club", "pack"] as const).find((k) => k === kindRaw) ?? null
  const min = intOrNull(one(searchParams.min))
  const max = intOrNull(one(searchParams.max))
  const sort = one(searchParams.sort) === "price" ? "price" : "recent"
  const per = 50
  const res = await readSales(cid, { kind, minOverall: min, maxOverall: max, sort, limit: per, offset: (page - 1) * per, days: sort === "price" ? 30 : undefined })
  const href = (p: Record<string, string | number | null>) => {
    const u = new URLSearchParams({ view: "sales" })
    for (const [k, v] of Object.entries({ kind, min, max, sort: sort === "recent" ? null : sort, page: null, ...p })) if (v !== null && v !== undefined && v !== "") u.set(k, String(v))
    return `/mfl/market?${u.toString()}`
  }
  return (
    <section className="rpc-card" style={card} aria-label="MFL sales">
      <h2 style={h2}>MFL sales</h2>
      <form method="get" action="/mfl/market" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12, alignItems: "center" }}>
        <input type="hidden" name="view" value="sales" />
        <label style={muted}>
          {"Type "}
          <select name="kind" defaultValue={kind ?? ""} aria-label="Type" style={field}>
            <option value="">All</option>
            <option value="player">Players</option>
            <option value="club">Clubs</option>
            <option value="pack">Packs</option>
          </select>
        </label>
        <label style={muted}>{"Rating "}<input name="min" inputMode="numeric" defaultValue={min ?? ""} placeholder="min" size={4} style={field} aria-label="Minimum rating" /></label>
        <label style={muted}><input name="max" inputMode="numeric" defaultValue={max ?? ""} placeholder="max" size={4} style={field} aria-label="Maximum rating" /></label>
        <label style={muted}>
          {"Sort "}
          <select name="sort" defaultValue={sort} aria-label="Sort" style={field}>
            <option value="recent">Most recent</option>
            <option value="price">Highest price (30 days)</option>
          </select>
        </label>
        <button type="submit" className="rpc-chip">Apply</button>
      </form>
      {/* 2026-12-18: a rating filter can only match sales whose rating AT SALE was recorded — every sale
          since late November, but 30–60 % of each earlier month were read without one (the backfill read
          traits only where the buyer still held the Player). A filtered list must not pass for complete. */}
      {(min != null || max != null) && res.ok ? (
        <p style={{ ...muted, fontSize: 12, marginBottom: 8 }} data-fact="rating-filter-coverage">
          {"A rating filter counts only sales whose rating at the time of sale RPC recorded. That is nearly every sale since late November 2026, but many earlier sales have none, so older sales are under-listed here."}
        </p>
      ) : null}
      {!res.ok ? <Unavailable what="sales" /> : res.value.rows.length === 0 ? (
        <p style={muted} data-state="empty">No sales match these filters.</p>
      ) : (
        <>
          <SalesTable rows={res.value.rows} urlSlug="mfl" initial={20} mobileOnly />
          <Pager page={page} hasMore={res.value.total !== null ? page * per < res.value.total : res.value.rows.length === per} total={res.value.total} hrefFor={(p) => href({ page: p })} />
        </>
      )}
    </section>
  )
}

function Pager({ page, hasMore, total, hrefFor, prev = "← Newer", next = "Older →" }: { page: number; hasMore: boolean; total: number | null; hrefFor: (p: number) => string; prev?: string; next?: string }) {
  return (
    <nav aria-label="Pages" style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 12, ...muted }}>
      {page > 1 ? <Link href={hrefFor(page - 1)}>{prev}</Link> : null}
      <span>{`Page ${page}${total !== null ? ` · ${formatCount(total)} total` : ""}`}</span>
      {hasMore ? <Link href={hrefFor(page + 1)}>{next}</Link> : null}
    </nav>
  )
}

export async function ItemDetail({ collection, kind, nftId }: { collection: Collection; kind: FlowItemKind; nftId: number }) {
  const cid = collectionIdForSlug(collection.id)
  if (!cid) return null
  const [item, sales, ladder, clubLadder, opening, freshRead, ageRead, holderRead, changeRead, similarRead, ownerRead, packTypeRead, clubMoveRead] = await Promise.all([
    readItem(cid, kind, nftId),
    readSales(cid, { kind, nftId, limit: 50 }),
    kind === "player" ? readPlayerComps(30) : Promise.resolve(null),
    kind === "club" ? readClubLadder(30) : Promise.resolve(null),
    kind === "pack" ? readPackOpening(nftId) : Promise.resolve(null),
    kind === "player" ? readFreshPlayers([nftId]) : Promise.resolve(null),
    kind === "player" && collection.id === "mfl" ? readPlayerAge(nftId) : Promise.resolve(null),
    kind === "player" && collection.id === "mfl" ? readMflPlayerHolder(nftId) : Promise.resolve(null),
    kind === "player" && collection.id === "mfl" ? readMflPlayerRatingChange(nftId) : Promise.resolve(null),
    kind === "player" && collection.id === "mfl" ? readMflSimilarListings(nftId, 8) : Promise.resolve(null),
    kind === "club" && collection.id === "mfl" ? readMflClubOwner(nftId) : Promise.resolve(null),
    kind === "pack" && collection.id === "mfl" ? readMflPackTypeForPack(nftId) : Promise.resolve(null),
    kind === "club" && collection.id === "mfl" ? readClubMove(nftId) : Promise.resolve(null),
  ])
  // A bounded rating change only (old value read within 10 days of the change). Failed or none: no line.
  const change = changeRead?.ok ? changeRead.value : null
  // Current age comes from MFL's own API (not on chain). Unread or failed: the line is simply absent.
  // `age.age` counts every season turn since the read; null = MFL's calendar says a season turned but RPC has
  // not seen it, so the age is given as read and the price range is not lowered for it (2026-12-24).
  const ageRead_ = ageRead?.ok ? ageRead.value : null
  const age = ageRead_ && ageRead_.age !== null ? { ...ageRead_, age: ageRead_.age } : null
  const packType = packTypeRead?.ok ? packTypeRead.value : null
  // Fresh pulls have their own comparables (2026-11-29). A failed freshness read leaves the
  // Player unpriced ("unavailable") rather than pricing it as an old Player.
  const compsFailed = kind === "player" && (!ladder?.ok || !freshRead?.ok)
  const isFresh = freshRead?.ok === true && freshRead.value.has(nftId)
  const opened = opening?.ok ? opening.value : null
  const unit = FLOW_ITEM_UNITS[kind].one
  const it = item.ok ? item.value : null
  const lastSale = sales.ok ? sales.value.rows[0] : undefined
  const title = it?.name ?? lastSale?.name ?? `${unit} #${nftId}`
  // Age (2026-12-06): a fresh pull is compared by rating + age at mint; another Player whose current
  // age RPC has read has its range LOWERED for that age when a stored multiplier below 1 applies.
  // A failed multiplier read leaves the range as it was — the unadjusted range is what the page said before.
  const ageAtMintRaw = it?.traits ? Number((it.traits as Record<string, unknown>).ageAtMint) : NaN
  const ageAtMint = Number.isInteger(ageAtMintRaw) ? ageAtMintRaw : null
  const comp0 = kind === "player" && !compsFailed && ladder?.ok && it ? compValueForPlayer(ladder.value, it.overall, positionGroup(it.positions), isFresh, ageAtMint) : null
  const multRead = comp0 && !comp0.fresh && age ? await readMflAgeMultipliers() : null
  const comp = multRead?.ok && age ? ageAdjusted(comp0, age.age, multRead.value) : comp0
  const club = kind === "club" && clubLadder?.ok && it ? clubValueFor(clubLadder.value, it.division) : null
  const traits = it?.traits ? Object.entries(it.traits).filter(([k]) => k !== "name") : []
  // Scarcity by rating (2026-12-06): asked only once the Player's own rating is known. A failed
  // read leaves the line out — it never says "1 of 0".
  const rarityRead = kind === "player" && collection.id === "mfl" && it?.overall != null ? await readMflRatingRarity(it.overall) : null
  const rarity = rarityRead?.ok && rarityRead.value.atOrAbove > 0 ? rarityRead.value : null
  const holder = holderRead?.ok ? holderRead.value : undefined

  const isMfl = collection.id === "mfl"
  return (
    <div data-item-grain={collection.id} data-item-kind={kind}>
      <section className="rpc-card" style={{ ...card, display: "flex", gap: 16, flexWrap: "wrap" }}>
        {it?.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={proxyIpfsImageUrl(it.image_url, 640) ?? undefined} alt={title} width={180} height={180} style={{ borderRadius: 8, objectFit: "contain" }} />
        ) : null}
        <div style={{ flex: "1 1 260px" }}>
          <div className="rpc-label">{`${collection.label} ${unit} · #${nftId}`}</div>
          <h1 style={{ ...h2, fontSize: 26, margin: "6px 0 8px" }}>{title}</h1>
          {it ? <p style={muted}>{itemSubtitle(kind, it.overall, it.positions, it.division)}{age ? <span data-fact="age" title={`MFL's own figure, read ${timeAgo(age.readAt)}${age.turnsSince > 0 ? ", plus a year for each season turn since" : ""}.`}>{` · Age ${age.age}`}</span> : ageRead_ ? <span data-fact="age" data-age-stale="true">{` · Age ${ageRead_.readAge} when read ${shortDatePt(ageRead_.readAt)}`}</span> : null}</p> : null}
          {packType ? <p style={muted} data-fact="pack-type">{"Pack type: "}<Link href={packTypeHref(packType.id)}>{packType.name}</Link></p> : null}
          {rarity && it?.overall != null ? (
            <p style={muted} data-fact="rating-rarity">{`${formatCount(rarity.atOrAbove)} of the ${formatCount(rarity.playersRead)} Players RPC has read on chain are rated ${it.overall} or higher; ${formatCount(rarity.same)} are rated exactly ${it.overall}.`}</p>
          ) : null}
          {change && change.newOverall !== change.oldOverall ? (
            <p style={muted} data-fact="rating-change">{`Rating ${change.newOverall > change.oldOverall ? "rose" : "fell"} from ${change.oldOverall} to ${change.newOverall} between ${shortDatePt(change.oldReadAt)} and ${shortDatePt(change.seenAt)}.`}</p>
          ) : null}
          {holder ? (
            <p style={muted} data-fact="holder" data-holder-kind={holder.kind}>
              {holder.kind === "mfl"
                ? `Still in MFL's own distribution account: not pulled from a Pack yet (checked ${timeAgo(holder.checkedAt)}).`
                : holder.kind === "collector"
                  ? <>{"Held by "}<Link href={`/mfl/collection?wallet=${encodeURIComponent(holder.address)}`} prefetch={false}>{holder.username ? `@${holder.username}` : shortAddress(holder.address)}</Link>{` (checked ${timeAgo(holder.checkedAt)}).`}</>
                  : `In an account RPC cannot identify as a collector's, ${shortAddress(holder.address)} (checked ${timeAgo(holder.checkedAt)}).`}
            </p>
          ) : holder === null && it ? (
            <p style={muted} data-fact="holder" data-holder-kind="not-found">{"RPC has not found this Player in a wallet it knows."}</p>
          ) : null}
          {!item.ok ? <Unavailable what="this item" /> : null}
          {item.ok && !it && !opened ? <p style={muted}>{kind === "player" ? "RPC has not read this Player from the chain yet." : "RPC has not read this item's details yet; it appears here once it trades."}</p> : null}
          {opened ? <p style={muted} data-state="opened">{`${opened.template_name ? `This ${opened.template_name}` : "This Pack"} was opened ${timeAgo(opened.opened_at)} (${shortDatePt(opened.opened_at)}) and no longer exists on chain.`}</p> : null}
          {clubMoveRead?.ok && clubMoveRead.value ? <p style={muted} data-fact="division-move">{clubMoveText(clubMoveRead.value)}</p> : null}
          {isMfl && kind === "club" && it?.division != null ? <p style={muted}><Link href={clubsHref({ division: it.division })}>{`More Division ${it.division} Clubs`}</Link></p> : null}
          {isMfl && kind === "player" && it?.overall != null ? <p style={muted}><Link href={`/mfl/market?cmin=${it.overall}&cmax=${it.overall}${it.positions?.[0] ? `&cpos=${encodeURIComponent(it.positions[0])}` : ""}#catalog`}>{`Other ${it.positions?.[0] ? `${it.positions[0]} ` : ""}Players rated ${it.overall}`}</Link></p> : null}
          {kind === "player" ? (
            <div style={{ marginTop: 12 }}>
              {compsFailed ? <Unavailable what="comparable sales" /> : comp ? (
                <Stat
                  label={comp.basis === "rating_and_age" ? "Recently pulled Players of this rating and age sold for" : comp.fresh ? "Recently pulled Players like this sold for" : comp.ageMultiplier && age ? `Similar Players, lowered for age ${age.age}, sold for` : "Similar Players sold for"}
                  value={`${formatCurrency(comp.p25_usd)}–${formatCurrency(comp.p75_usd)}`}
                  caption={`Middle half of ${comp.sales} sales of ${comp.fresh ? "recently pulled " : ""}${comp.basis === "rating_and_position" ? `${positionGroup(it?.positions)} Players` : "Players"} rated ${it?.overall}${comp.basis === "rating_and_age" && ageAtMint !== null ? ` and about the same age when minted (${ageAtMint})` : ""}, last 30 days${comp.ageMultiplier ? `, then multiplied by ${comp.ageMultiplier.toFixed(2)}: what Players of this age sold for against others at their rating` : ""}. ${comp.sales >= COMP_CLAIM_MIN_SALES ? `8 in 10 sold between ${formatCurrency(comp.p10_usd)} and ${formatCurrency(comp.p90_usd)}.` : `With fewer than ${COMP_CLAIM_MIN_SALES} sales this is what those sold for, not a forecast.`}${comp.fresh ? ` This Player came out of a Pack in the last ${FRESH_DAYS} days; recently pulled Players sell for more than older ones at the same rating.` : ""}`}
                />
              ) : (
                <p style={muted}>{it?.overall != null ? `Fewer than 3 sales of ${isFresh ? "recently pulled " : ""}Players rated ${it.overall} in the last 30 days, so no comparable price.` : "No rating read yet, so no comparable price."}</p>
              )}
            </div>
          ) : null}
          {kind === "club" ? (
            <div style={{ marginTop: 12 }}>
              {clubLadder && !clubLadder.ok ? <Unavailable what="Club prices" /> : club ? (
                club.kind === "typical" ? (
                  <Stat
                    label={`Division ${club.division} Clubs typically sell for`}
                    value={formatCurrency(club.median_usd)}
                    caption={`Median of ${club.sales} Division ${club.division} Club sales in the last 30 days (middle half ${formatCurrency(club.p25_usd)}–${formatCurrency(club.p75_usd)}). This Club can sell above or below it.`}
                  />
                ) : (
                  <Stat
                    label={`Division ${club.division} Clubs sold for`}
                    value={`${formatCurrency(club.p25_usd)}–${formatCurrency(club.p75_usd)}`}
                    caption={`Middle half of ${club.sales} Division ${club.division} Club sales in the last 30 days — too few for a typical price.`}
                  />
                )
              ) : (
                <p style={muted}>{it?.division != null ? `Fewer than 3 Division ${it.division} Club sales in the last 30 days, so no comparable price.` : "No division read yet, so no comparable price."}</p>
              )}
            </div>
          ) : null}
        </div>
      </section>

      {kind === "pack" && opened ? (
        <section className="rpc-card" style={card} aria-label="What this Pack produced">
          <h2 style={h2}>What this Pack produced</h2>
          {opened.attribution === "club_only" ? (
            <p style={muted}>{"This Pack type yields a Club. RPC does not record Club deliveries yet, so the Club it produced isn't shown."}</p>
          ) : opened.attribution === "none_yet" ? (
            <p style={muted}>{"RPC recorded the opening but not yet MFL's delivery of the Players."}</p>
          ) : opened.attribution === "unattributable" || opened.players === null ? (
            <p style={muted}>
              {opened.expected_players === null
                ? "RPC recorded MFL delivering Players to this collector after the opening, but doesn't know this Pack's type, so it can't tell which Players came from it."
                : `This Pack type yields ${opened.expected_players} Players, and the deliveries RPC recorded after the opening don't match that, so it can't tell which Players came from it.`}
            </p>
          ) : (
            <ul style={{ ...muted, margin: 0, paddingLeft: 18 }}>
              {opened.players.map((pl) => (
                <li key={pl.nft_id}>
                  <Link href={itemHref("mfl", "player", pl.nft_id)}>{pl.name ?? `Player #${pl.nft_id}`}</Link>
                  {pl.overall !== null ? ` · ${itemSubtitle("player", pl.overall, pl.positions, null)}` : " · rating not read"}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : opening && !opening.ok ? (
        <section className="rpc-card" style={card} aria-label="What this Pack produced"><Unavailable what="this Pack's opening" /></section>
      ) : null}

      {ownerRead ? <ClubOwnerPanel read={ownerRead} /> : null}

      {similarRead && it?.overall != null ? <SimilarListingsPanel read={similarRead} overall={it.overall} group={positionGroup(it.positions)} /> : null}

      {traits.length > 0 ? (
        <section className="rpc-card" style={card} aria-label="Traits">
          <h2 style={h2}>Traits</h2>
          <div style={grid(140)}>
            {traits.map(([k, v]) => <Stat key={k} label={k.replace(/([A-Z])/g, " $1")} value={String(v ?? "—")} />)}
          </div>
          {it?.traits_read_at ? <p style={{ ...muted, marginTop: 8 }}>{`Read from the chain ${timeAgo(it.traits_read_at)}.`}</p> : null}
        </section>
      ) : null}

      <section className="rpc-card" style={card} aria-label="Sales history">
        <h2 style={h2}>Sales history</h2>
        {!sales.ok ? <Unavailable what="sales history" /> : sales.value.rows.length === 0 ? (
          <p style={muted} data-state="empty">No sale of this item since December 29, 2025.</p>
        ) : (
          <SalesTable rows={sales.value.rows} urlSlug={collection.id} showItem={false} />
        )}
      </section>
    </div>
  )
}
