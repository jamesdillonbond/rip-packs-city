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
  readBallerzFacets,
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
  readSales,
  positionGroup,
  type CompRow,
  type ClubRow,
  type PackReturnRow,
  type SaleView,
} from "@/lib/flow-items/read"
import { FLOW_ITEM_UNITS, type FlowItemKind } from "@/lib/flow-items/registry"
import { VENUE_LABEL, flowscanTxHref, itemHref, itemSubtitle, shortDatePt, timeAgo } from "@/lib/flow-items/format"

const card: React.CSSProperties = { padding: 16, marginBottom: 16 }
const h2: React.CSSProperties = { fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "0 0 12px" }
const muted: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }
const grid = (min: number): React.CSSProperties => ({ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))`, gap: 12 })

function Unavailable({ what }: { what: string }) {
  return (
    <p style={muted} role="status" data-state="read-failed">
      {`Couldn't load ${what} right now. Try again in a minute.`}
    </p>
  )
}

function Stat({ label, value, caption }: { label: string; value: string; caption?: string }) {
  return (
    <div className="rpc-stat-tile" style={{ padding: 12 }}>
      <div className="rpc-stat-eyebrow">{label}</div>
      <div className="rpc-stat-value">{value}</div>
      {caption ? <div className="rpc-stat-caption">{caption}</div> : null}
    </div>
  )
}

function SalesTable({ rows, urlSlug, showItem = true }: { rows: SaleView[]; urlSlug: string; showItem?: boolean }) {
  return (
    <div className="rpc-table-wrapper">
      <table className="rpc-table">
        <thead>
          <tr>
            {showItem ? <th scope="col">Item</th> : null}
            <th scope="col">Details at sale</th>
            <th scope="col" style={{ textAlign: "right" }}>Price</th>
            <th scope="col">Type</th>
            <th scope="col">When</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.transaction_hash}:${r.kind}:${r.nft_id}`}>
              {showItem ? (
                <td className="rpc-table-cell--player">
                  <Link href={itemHref(urlSlug, r.kind, r.nft_id)} style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "inherit" }}>
                    {r.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={proxyIpfsImageUrl(r.image_url, 160) ?? undefined} alt="" width={32} height={32} style={{ borderRadius: 4, objectFit: "cover" }} loading="lazy" />
                    ) : null}
                    <span>{r.name ?? `${FLOW_ITEM_UNITS[r.kind].one} #${r.nft_id}`}</span>
                  </Link>
                </td>
              ) : null}
              <td className="rpc-table-cell--muted">{itemSubtitle(r.kind, r.overall_at_sale, r.positions_at_sale, r.division_at_sale)}</td>
              <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCurrency(r.price_usd)}</td>
              <td className="rpc-table-cell--muted">
                {r.transfer ? <span title="Sold for a cent or two: a collector moving it between wallets. Left out of every price on RPC.">Transfer</span> : r.is_primary ? "Primary" : (VENUE_LABEL[r.venue] ?? r.venue)}
              </td>
              <td className="rpc-table-cell--muted">
                <a href={flowscanTxHref(r.transaction_hash)} target="_blank" rel="noopener noreferrer" title={shortDatePt(r.sold_at)}>
                  {timeAgo(r.sold_at)}
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Median sale by rating × position group — the comparable-sales ladder Players are priced from. */
function CompLadder({ rows }: { rows: CompRow[] }) {
  const groups = ["GK", "DEF", "MID", "FWD"]
  const ratings = [...new Set(rows.filter((r) => r.sales >= 3).map((r) => r.overall))].sort((a, b) => b - a)
  if (ratings.length === 0) return <p style={muted}>Not enough Player sales in the last 30 days to compare by rating yet.</p>
  return (
    <div className="rpc-table-wrapper">
      <table className="rpc-table">
        <thead>
          <tr>
            <th scope="col">Rating</th>
            {groups.map((g) => <th key={g} scope="col" style={{ textAlign: "right" }}>{g}</th>)}
          </tr>
        </thead>
        <tbody>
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
        </tbody>
      </table>
    </div>
  )
}

function ClubLadder({ rows }: { rows: ClubRow[] }) {
  const shown = rows.filter((r) => r.sales >= 3).sort((a, b) => a.division - b.division)
  if (shown.length === 0) return <p style={muted}>Not enough Club sales in the last 30 days to compare by division yet.</p>
  return (
    <div className="rpc-table-wrapper">
      <table className="rpc-table">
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
        <table className="rpc-table">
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
      <div style={grid(150)}>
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
      </div>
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

export async function ItemOverview({ collection }: { collection: Collection }) {
  const cid = collectionIdForSlug(collection.id)
  if (!cid) return null
  const isMfl = collection.id === "mfl"
  const [overview, recent, top, ladder, clubs, packReturns, packResale, pulls] = await Promise.all([
    readItemOverview(cid, 30),
    readSales(cid, { limit: 15 }),
    readSales(cid, { sort: "price", days: 30, limit: 10 }),
    isMfl ? readCompLadder(30) : Promise.resolve(null),
    isMfl ? readClubLadder(30) : Promise.resolve(null),
    isMfl && PACK_RETURNS_PUBLISHED ? readPackReturns() : Promise.resolve(null),
    isMfl && PACK_RETURNS_PUBLISHED ? readPackResale(30) : Promise.resolve(null),
    isMfl ? readRecentPulls(PULLS_DAYS, 12) : Promise.resolve(null),
  ])
  const transfers = overview.ok ? kinds0(isMfl).reduce((a, k) => a + (overview.value.byKind[k]?.transfers ?? 0), 0) : 0
  const ballerFacets = isMfl ? null : await readBallerzFacets()
  const kinds = kinds0(isMfl)

  return (
    <div data-item-grain={collection.id}>
      <section className="rpc-card" style={card}>
        <h2 style={h2}>{isMfl ? "MFL on RPC" : "BALLERZ on RPC"}</h2>
        <p style={muted}>
          {isMfl
            ? "Every MFL Player, Club and Pack is one of a kind, so there is no edition price. RPC tracks every sale on Dapper's marketplace, prices a Player by recent sales of Players with the same rating and position, and a Club by recent sales of Clubs in its division."
            : "Every Baller is one of a kind: a basketball avatar with its own team, look and ratings. RPC carries every Baller ever minted and every on-chain sale."}
        </p>
      </section>

      <section className="rpc-card" style={card} aria-label="Last 30 days">
        <h2 style={h2}>Last 30 days</h2>
        {!overview.ok ? (
          <Unavailable what="sales totals" />
        ) : (
          <>
            <div style={grid(170)}>
              {kinds.map((k) => {
                const s = overview.value.byKind[k]
                return (
                  <Stat
                    key={k}
                    label={`${FLOW_ITEM_UNITS[k].many} sold`}
                    value={formatCount(s?.sales ?? 0)}
                    caption={s ? `${formatCurrency(s.volume_usd)} · ${formatCount(s.buyers)} buyers` : "No sales in 30 days"}
                  />
                )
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

      {isMfl && ladder ? (
        <section className="rpc-card" style={card} aria-label="Player prices by rating">
          <h2 style={h2}>Player prices by rating</h2>
          <p style={{ ...muted, marginBottom: 12 }}>Median sale over the last 30 days, by rating at the time of sale and position group. Sales count in brackets; cells with fewer than 3 sales are left blank. One-cent transfers between wallets are not counted.</p>
          {ladder.ok ? <CompLadder rows={ladder.value} /> : <Unavailable what="Player prices" />}
        </section>
      ) : null}

      {isMfl && PACK_RETURNS_PUBLISHED && packReturns ? (
        <section className="rpc-card" style={card} aria-label="What MFL Packs returned">
          <h2 style={h2}>What MFL Packs returned</h2>
          <p style={{ ...muted, marginBottom: 12 }}>
            {"Openings in the last 30 days, each valued at what recently pulled Players with the same rating and position sold for — the Players MFL delivered for that opening. Openings RPC couldn't match to their Players are left out. A Club Pack always holds one Division 10 Club — see Club prices by division below. Past openings, not odds."}
          </p>
          {packReturns.ok ? <PackReturns rows={packReturns.value} resale={packResale} /> : <Unavailable what="Pack returns" />}
        </section>
      ) : null}

      {isMfl && pulls ? (
        <section className="rpc-card" style={card} aria-label="Best pulls">
          <h2 style={h2}>{`Best pulls · ${PULLS_DAYS} days`}</h2>
          <p style={{ ...muted, marginBottom: 12 }}>The highest-rated Players collectors pulled from MFL Packs this week.</p>
          {pulls.ok ? <RecentPulls pulls={pulls.value.pulls} openings={pulls.value.openings} days={PULLS_DAYS} /> : <Unavailable what="recent pulls" />}
        </section>
      ) : null}

      {isMfl && clubs ? (
        <section className="rpc-card" style={card} aria-label="Club prices by division">
          <h2 style={h2}>Club prices by division</h2>
          <p style={{ ...muted, marginBottom: 12 }}>{`Club sales over the last 30 days by division at the time of sale; sales under $1 (transfers) are left out. A typical price is shown only for a division with at least ${CLUB_TYPICAL_MIN_SALES} sales — below that a single price is too often wrong, so only the middle half is shown.`}</p>
          {clubs.ok ? <ClubLadder rows={clubs.value} /> : <Unavailable what="Club prices" />}
        </section>
      ) : null}

      <section className="rpc-card" style={card} aria-label="Recent sales">
        <h2 style={h2}>Recent sales</h2>
        {!recent.ok ? <Unavailable what="recent sales" /> : recent.value.rows.length === 0 ? (
          <p style={muted} data-state="empty">No sales recorded yet.</p>
        ) : (
          <SalesTable rows={recent.value.rows} urlSlug={collection.id} />
        )}
        <p style={{ ...muted, marginTop: 8 }}><Link href={`/${collection.id}/market`}>{isMfl ? "All sales →" : "Browse the catalog →"}</Link></p>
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

function kinds0(isMfl: boolean): FlowItemKind[] {
  return isMfl ? ["player", "club", "pack"] : ["baller"]
}

type SP = Record<string, string | string[] | undefined>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null
const intOrNull = (v: string | null) => (v !== null && /^\d+$/.test(v) ? Number(v) : null)

export async function ItemMarket({ collection, searchParams }: { collection: Collection; searchParams: SP }) {
  const cid = collectionIdForSlug(collection.id)
  if (!cid) return null
  const page = Math.max(1, intOrNull(one(searchParams.page)) ?? 1)

  if (collection.id === "ballerz") {
    const team = one(searchParams.team)
    const sortRaw = one(searchParams.sort)
    const sort = (["shooting", "playmaking", "defense", "dunks"] as const).find((s) => s === sortRaw) ?? "number"
    const per = 48
    const [list, facets] = await Promise.all([
      readBallerz({ team, sort, limit: per, offset: (page - 1) * per }),
      readBallerzFacets(),
    ])
    const q = (p: Record<string, string | number | null>) => {
      const u = new URLSearchParams()
      const merged = { team, sort: sort === "number" ? null : sort, page: null, ...p }
      for (const [k, v] of Object.entries(merged)) if (v !== null && v !== undefined && v !== "") u.set(k, String(v))
      const s = u.toString()
      return `/ballerz/market${s ? `?${s}` : ""}`
    }
    return (
      <section className="rpc-card" style={card} aria-label="BALLERZ catalog">
        <h2 style={h2}>BALLERZ catalog</h2>
        <form method="get" action="/ballerz/market" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          <label style={muted}>
            {"Team "}
            <select name="team" defaultValue={team ?? ""} aria-label="Team">
              <option value="">All teams</option>
              {facets.ok ? facets.value.teams.map((t) => <option key={t.team} value={t.team}>{`${t.team} (${t.n})`}</option>) : null}
            </select>
          </label>
          <label style={muted}>
            {"Sort "}
            <select name="sort" defaultValue={sort} aria-label="Sort">
              <option value="number">Baller #</option>
              <option value="shooting">Shooting</option>
              <option value="playmaking">Playmaking</option>
              <option value="defense">Defense</option>
              <option value="dunks">Dunks</option>
            </select>
          </label>
          <button type="submit" className="rpc-chip">Apply</button>
        </form>
        {!list.ok ? <Unavailable what="the catalog" /> : list.value.rows.length === 0 ? (
          <p style={muted} data-state="empty">No Ballerz match these filters.</p>
        ) : (
          <>
            <div style={grid(150)}>
              {list.value.rows.map((b) => {
                const inner = (
                <>
                  {b.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={proxyIpfsImageUrl(b.image_url, 320) ?? undefined} alt={b.title ?? `Baller #${b.baller_number}`} width={140} height={140} style={{ width: "100%", height: "auto", borderRadius: 6 }} loading="lazy" />
                  ) : null}
                  <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, marginTop: 6 }}>{b.title ?? `Baller #${b.baller_number ?? "?"}`}</div>
                  {b.set_id !== 2 ? <div className="rpc-label">{`Gaia set ${b.set_id}`}</div> : null}
                  <div style={{ ...muted, fontSize: 12 }}>{b.team ?? "—"}</div>
                  <div style={{ ...muted, fontSize: 12 }}>{`SHT ${b.shooting ?? "—"} · PLY ${b.playmaking ?? "—"} · DEF ${b.defense ?? "—"} · DNK ${b.dunks ?? "—"}`}</div>
                </>
                )
                return b.nft_id != null ? (
                  <Link key={`${b.set_id}:${b.template_id}`} href={itemHref("ballerz", "baller", b.nft_id)} prefetch={false} className="rpc-card" style={{ padding: 8, display: "block", color: "inherit", textDecoration: "none" }}>
                    {inner}
                  </Link>
                ) : (
                  <div key={`${b.set_id}:${b.template_id}`} className="rpc-card" style={{ padding: 8 }}>
                    {inner}
                  </div>
                )
              })}
            </div>
            <Pager page={page} hasMore={list.value.total !== null ? page * per < list.value.total : list.value.rows.length === per} total={list.value.total} hrefFor={(p) => q({ page: p })} />
          </>
        )}
      </section>
    )
  }

  const kindRaw = one(searchParams.kind)
  const kind = (["player", "club", "pack"] as const).find((k) => k === kindRaw) ?? null
  const min = intOrNull(one(searchParams.min))
  const max = intOrNull(one(searchParams.max))
  const sort = one(searchParams.sort) === "price" ? "price" : "recent"
  const per = 50
  const qRaw = one(searchParams.q)
  const q = cleanItemSearch(qRaw)
  const [res, found] = await Promise.all([
    readSales(cid, { kind, minOverall: min, maxOverall: max, sort, limit: per, offset: (page - 1) * per, days: sort === "price" ? 30 : undefined }),
    q ? searchItems(cid, q, 30) : Promise.resolve(null),
  ])
  const href = (p: Record<string, string | number | null>) => {
    const u = new URLSearchParams()
    const merged = { kind, min, max, sort: sort === "recent" ? null : sort, page: null, ...p }
    for (const [k, v] of Object.entries(merged)) if (v !== null && v !== undefined && v !== "") u.set(k, String(v))
    const s = u.toString()
    return `/mfl/market${s ? `?${s}` : ""}`
  }
  return (
    <>
    <section className="rpc-card" style={card} aria-label="Find a Player or Club">
      <h2 style={h2}>Find a Player or Club</h2>
      <form method="get" action="/mfl/market" role="search" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <input name="q" defaultValue={qRaw ?? ""} placeholder="Name, e.g. Hoffmann" aria-label="Player or Club name" minLength={2} maxLength={40} required style={{ flex: "1 1 220px", maxWidth: 360, padding: "8px 10px" }} />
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
    <section className="rpc-card" style={card} aria-label="MFL sales">
      <h2 style={h2}>MFL sales</h2>
      <form method="get" action="/mfl/market" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12, alignItems: "center" }}>
        <label style={muted}>
          {"Type "}
          <select name="kind" defaultValue={kind ?? ""} aria-label="Type">
            <option value="">All</option>
            <option value="player">Players</option>
            <option value="club">Clubs</option>
            <option value="pack">Packs</option>
          </select>
        </label>
        <label style={muted}>{"Rating "}<input name="min" inputMode="numeric" defaultValue={min ?? ""} placeholder="min" size={4} aria-label="Minimum rating" /></label>
        <label style={muted}><input name="max" inputMode="numeric" defaultValue={max ?? ""} placeholder="max" size={4} aria-label="Maximum rating" /></label>
        <label style={muted}>
          {"Sort "}
          <select name="sort" defaultValue={sort} aria-label="Sort">
            <option value="recent">Most recent</option>
            <option value="price">Highest price (30 days)</option>
          </select>
        </label>
        <button type="submit" className="rpc-chip">Apply</button>
      </form>
      {!res.ok ? <Unavailable what="sales" /> : res.value.rows.length === 0 ? (
        <p style={muted} data-state="empty">No sales match these filters.</p>
      ) : (
        <>
          <SalesTable rows={res.value.rows} urlSlug="mfl" />
          <Pager page={page} hasMore={res.value.total !== null ? page * per < res.value.total : res.value.rows.length === per} total={res.value.total} hrefFor={(p) => href({ page: p })} />
        </>
      )}
    </section>
    </>
  )
}

function Pager({ page, hasMore, total, hrefFor }: { page: number; hasMore: boolean; total: number | null; hrefFor: (p: number) => string }) {
  return (
    <nav aria-label="Pages" style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 12, ...muted }}>
      {page > 1 ? <Link href={hrefFor(page - 1)}>← Newer</Link> : null}
      <span>{`Page ${page}${total !== null ? ` · ${formatCount(total)} total` : ""}`}</span>
      {hasMore ? <Link href={hrefFor(page + 1)}>Older →</Link> : null}
    </nav>
  )
}

export async function ItemDetail({ collection, kind, nftId }: { collection: Collection; kind: FlowItemKind; nftId: number }) {
  const cid = collectionIdForSlug(collection.id)
  if (!cid) return null
  const [item, sales, ladder, clubLadder, opening, freshRead] = await Promise.all([
    readItem(cid, kind, nftId),
    readSales(cid, { kind, nftId, limit: 50 }),
    kind === "player" ? readPlayerComps(30) : Promise.resolve(null),
    kind === "club" ? readClubLadder(30) : Promise.resolve(null),
    kind === "pack" ? readPackOpening(nftId) : Promise.resolve(null),
    kind === "player" ? readFreshPlayers([nftId]) : Promise.resolve(null),
  ])
  // Fresh pulls have their own comparables (2026-11-29). A failed freshness read leaves the
  // Player unpriced ("unavailable") rather than pricing it as an old Player.
  const compsFailed = kind === "player" && (!ladder?.ok || !freshRead?.ok)
  const isFresh = freshRead?.ok === true && freshRead.value.has(nftId)
  const opened = opening?.ok ? opening.value : null
  const unit = FLOW_ITEM_UNITS[kind].one
  const it = item.ok ? item.value : null
  const lastSale = sales.ok ? sales.value.rows[0] : undefined
  const title = it?.name ?? lastSale?.name ?? `${unit} #${nftId}`
  const comp = kind === "player" && !compsFailed && ladder?.ok && it ? compValueForPlayer(ladder.value, it.overall, positionGroup(it.positions), isFresh) : null
  const club = kind === "club" && clubLadder?.ok && it ? clubValueFor(clubLadder.value, it.division) : null
  const traits = it?.traits ? Object.entries(it.traits).filter(([k]) => k !== "name") : []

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
          {it ? <p style={muted}>{itemSubtitle(kind, it.overall, it.positions, it.division)}</p> : null}
          {!item.ok ? <Unavailable what="this item" /> : null}
          {item.ok && !it && !opened ? <p style={muted}>{"RPC has not read this item's details yet; it appears here once it trades."}</p> : null}
          {opened ? <p style={muted} data-state="opened">{`${opened.template_name ? `This ${opened.template_name}` : "This Pack"} was opened ${timeAgo(opened.opened_at)} (${shortDatePt(opened.opened_at)}) and no longer exists on chain.`}</p> : null}
          {kind === "player" ? (
            <div style={{ marginTop: 12 }}>
              {compsFailed ? <Unavailable what="comparable sales" /> : comp ? (
                <Stat
                  label={comp.fresh ? "Recently pulled Players like this sold for" : "Similar Players sold for"}
                  value={`${formatCurrency(comp.p25_usd)}–${formatCurrency(comp.p75_usd)}`}
                  caption={`Middle half of ${comp.sales} sales of ${comp.fresh ? "recently pulled " : ""}${comp.basis === "rating_and_position" ? `${positionGroup(it?.positions)} Players` : "Players"} rated ${it?.overall}, last 30 days. ${comp.sales >= COMP_CLAIM_MIN_SALES ? `8 in 10 sold between ${formatCurrency(comp.p10_usd)} and ${formatCurrency(comp.p90_usd)}.` : `With fewer than ${COMP_CLAIM_MIN_SALES} sales this is what those sold for, not a forecast.`}${comp.fresh ? ` This Player came out of a Pack in the last ${FRESH_DAYS} days; recently pulled Players sell for more than older ones at the same rating.` : ""}`}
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

      {traits.length > 0 ? (
        <section className="rpc-card" style={card} aria-label="Traits">
          <h2 style={h2}>Traits</h2>
          <div style={grid(140)}>
            {traits.map(([k, v]) => <Stat key={k} label={k.replace(/([A-Z])/g, " $1")} value={String(v ?? "—")} />)}
          </div>
          {it?.traits_read_at ? <p style={{ ...muted, marginTop: 8 }}>{`Read from the holder's collection ${timeAgo(it.traits_read_at)}.`}</p> : null}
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
