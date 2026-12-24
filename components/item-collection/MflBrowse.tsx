// components/item-collection/MflBrowse.tsx
//
// MFL's Clubs and Pack types, browsable (2026-12-24). The Market tab's Clubs and Packs sections, and a
// Pack type's own page (/mfl/item/pack-type/<id>): the page a Pack opens to, as a pack does on every
// other collection. Every panel keeps the three states of ItemViews: failed, empty, rows.

import Link from "next/link"
import { notFound } from "next/navigation"
import { formatCount, formatCurrency } from "@/lib/format"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import ShowMoreItems from "@/components/ui/ShowMoreItems"
import { card, field, grid, h2, muted, SalesTable, Stat, Unavailable } from "@/components/item-collection/ItemParts"
import { itemHref, shortDatePt, timeAgo } from "@/lib/flow-items/format"
import {
  browseClubs, cleanClubCountry, clubsHref, packTypeHref, packTypeOf, readDivisionMoves, readLastClubSales, readMflClubs, readMflPackTypes, readPackTypePulls, readRecentPackSales,
  CLUB_SORTS, MOVES_DAYS, type ClubMove, type DivisionMoves, type MflClub, type MflPackType, type PackSlot, type PackTypePulls,
} from "@/lib/flow-items/mfl-browse"
import {
  readClubLadder, readMflPackDrops, readPackResale, readPackReturns,
  CLUB_TYPICAL_MIN_SALES, PACK_RESALE_MIN_SALES, PACK_RETURNS_MIN_VALUED, PACK_RETURNS_PUBLISHED,
  type ClubRow, type MflPackDropRow, type PackResaleRow, type PackReturnRow, type Read, type SaleView,
} from "@/lib/flow-items/read"

type SP = Record<string, string | string[] | undefined>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null
const intOrNull = (v: string | null) => (v !== null && /^\d+$/.test(v) ? Number(v) : null)

const chip = (on: boolean): React.CSSProperties => ({ minHeight: 36, display: "inline-flex", alignItems: "center", textDecoration: "none", fontSize: 12, ...(on ? { color: "var(--rpc-text-primary)", borderColor: "var(--rpc-text-secondary)" } : {}) })

/** A two-line division cell: name over count. */
const cell = (on: boolean): React.CSSProperties => ({ ...chip(on), minHeight: 44, flexDirection: "column", justifyContent: "center", padding: "4px 6px", letterSpacing: "0.04em" })

// ── Clubs ───────────────────────────────────────────────────────────────────────────────────

function ClubCard({ c, sale, salesRead }: { c: MflClub; sale: { priceUsd: number; soldAt: string } | undefined; salesRead: boolean }) {
  return (
    <Link href={itemHref("mfl", "club", c.id)} prefetch={false} className="rpc-card" style={{ padding: 8, display: "block", color: "inherit", textDecoration: "none" }}>
      {c.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={proxyIpfsImageUrl(c.imageUrl, 320) ?? undefined} alt="" width={140} height={140} style={{ width: "100%", aspectRatio: "1 / 1", height: "auto", objectFit: "contain", borderRadius: 6 }} loading="lazy" />
      ) : null}
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, marginTop: 6, overflowWrap: "anywhere" }}>{c.name}</div>
      <div style={{ ...muted, fontSize: 12 }}>{c.division !== null ? `Division ${c.division}` : "Division not read"}</div>
      {c.city || c.country ? <div style={{ ...muted, fontSize: 12 }}>{[c.city, c.country ? countryName(c) : null].filter(Boolean).join(", ")}</div> : null}
      {salesRead ? <div style={{ ...muted, fontSize: 12 }}>{sale ? `Sold ${formatCurrency(sale.priceUsd)} · ${timeAgo(sale.soldAt)}` : "No sale on record"}</div> : null}
    </Link>
  )
}

function countryName(c: MflClub): string {
  return cleanClubCountry(c.country) ?? ""
}

/** The Clubs section of the Market tab. */
export async function MflClubsSection({ searchParams, ladderPanel }: { searchParams: SP; ladderPanel: (rows: ClubRow[]) => React.ReactNode }) {
  const qRaw = (one(searchParams.q) ?? "").trim().slice(0, 40)
  const q = qRaw.length >= 2 ? qRaw : null
  const division = intOrNull(one(searchParams.division))
  const country = /^[A-Z_]{2,40}$/.test(one(searchParams.country) ?? "") ? one(searchParams.country) : null
  const sort = CLUB_SORTS.find((s) => s === one(searchParams.sort)) ?? "division"
  const page = Math.max(1, intOrNull(one(searchParams.page)) ?? 1)
  const [clubs, ladder, moves] = await Promise.all([readMflClubs(), readClubLadder(30), readDivisionMoves()])
  const b = clubs.ok ? browseClubs(clubs.value, { q, division, country, sort, page }) : null
  const sales = b ? await readLastClubSales(b.rows.map((c) => c.id)) : null
  const href = (p: Partial<Record<"q" | "division" | "country" | "sort" | "page", string | number | null>>) =>
    clubsHref({ q, division, country, sort: sort === "division" ? null : sort, page: null, ...p })
  const typical = ladder.ok && division !== null ? ladder.value.find((r) => r.division === division) ?? null : null

  return (
    <>
      <section className="rpc-card" style={card} aria-label="MFL Clubs" id="clubs">
        <h2 style={h2}>Clubs</h2>
        <form method="get" action="/mfl/market" role="search" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 12 }}>
          <input type="hidden" name="view" value="clubs" />
          {division !== null ? <input type="hidden" name="division" value={division} /> : null}
          <input name="q" defaultValue={qRaw} placeholder="Club or city" aria-label="Club or city name" maxLength={40} style={{ ...field, flex: "1 1 100%", maxWidth: 420 }} />
          <select name="country" defaultValue={country ?? ""} aria-label="Country" style={{ ...field, flex: "1 1 130px", minWidth: 0, maxWidth: 220 }}>
            <option value="">Every country</option>
            {b ? b.countries.map((c) => <option key={c.code} value={c.code}>{`${c.label} (${formatCount(c.clubs)})`}</option>) : null}
          </select>
          <select name="sort" defaultValue={sort} aria-label="Sort" style={{ ...field, flex: "1 1 130px", minWidth: 0, maxWidth: 220 }}>
            <option value="division">Top division first</option>
            <option value="name">Name</option>
          </select>
          <button type="submit" className="rpc-chip" style={chip(false)}>Apply</button>
          {q || country ? <Link href={clubsHref({ division })} style={muted}>Clear</Link> : null}
        </form>
        {!clubs.ok || !b ? <Unavailable what="MFL's Clubs" /> : (
          <>
            <div role="group" aria-label="Division" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(72px, 1fr))", gap: 6, marginBottom: 12 }}>
              <Link href={href({ division: null })} aria-current={division === null ? "true" : undefined} className="rpc-chip" style={cell(division === null)}><b>All</b><span>{formatCount(b.divisions.reduce((a, d) => a + d.clubs, 0))}</span></Link>
              {b.divisions.map((d) => (
                <Link key={d.division} href={href({ division: d.division })} aria-current={division === d.division ? "true" : undefined} aria-label={`Division ${d.division}, ${formatCount(d.clubs)} Clubs`} className="rpc-chip" style={cell(division === d.division)}><b>{`Div ${d.division}`}</b><span>{formatCount(d.clubs)}</span></Link>
              ))}
            </div>
            {typical ? (
              <p style={{ ...muted, marginBottom: 12 }} data-fact="division-price">
                {typical.sales >= CLUB_TYPICAL_MIN_SALES
                  ? `Division ${typical.division} Clubs typically sell for ${formatCurrency(typical.median_usd)} (${formatCount(typical.sales)} sales, last 30 days).`
                  : typical.sales >= 3
                    ? `The middle half of ${formatCount(typical.sales)} Division ${typical.division} Club sales in the last 30 days: ${formatCurrency(typical.p25_usd)}–${formatCurrency(typical.p75_usd)}.`
                    : `Fewer than 3 Division ${typical.division} Clubs sold in the last 30 days.`}
              </p>
            ) : null}
            {b.rows.length === 0 ? <p style={muted} data-state="empty">No Club RPC has read matches these filters.</p> : (
              <>
                <ShowMoreItems key={`${q}|${division}|${country}|${sort}|${b.page}`} style={grid(150)} initial={24} mobileOnly noun="Clubs">
                  {b.rows.map((c) => <ClubCard key={c.id} c={c} sale={sales?.ok ? sales.value.get(c.id) : undefined} salesRead={sales?.ok === true} />)}
                </ShowMoreItems>
                <nav aria-label="Pages" style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 12, ...muted }}>
                  {b.page > 1 ? <Link href={href({ page: b.page - 1 })}>← Previous</Link> : null}
                  <span>{`Page ${b.page} · ${formatCount(b.matched)} ${b.matched === 1 ? "Club" : "Clubs"}`}</span>
                  {b.hasMore ? <Link href={href({ page: b.page + 1 })}>Next →</Link> : null}
                </nav>
              </>
            )}
            {sales && !sales.ok ? <p style={{ ...muted, fontSize: 12, marginTop: 8 }} data-state="read-failed">{"Couldn't read these Clubs' last sales right now, so none are shown."}</p> : null}
            <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{`${formatCount(b.founded)} founded Clubs RPC has read from MFL's contract.${clubs.value.length > b.founded ? ` ${formatCount(clubs.value.length - b.founded)} more ${clubs.value.length - b.founded === 1 ? "is a licence" : "are licences"} nobody has founded a Club on yet.` : ""}`}</p>
          </>
        )}
      </section>
      <DivisionMovesPanel moves={moves} />
      <section className="rpc-card" style={card} aria-label="Club prices by division" id="club-prices">
        <h2 style={h2}>Club prices by division</h2>
        <p style={{ ...muted, marginBottom: 12 }}>{`Club sales over the last 30 days by division at the time of sale; sales under $1 (transfers) are left out. A typical price is shown only for a division with at least ${CLUB_TYPICAL_MIN_SALES} sales — below that a single price is too often wrong, so only the middle half is shown.`}</p>
        {ladder.ok ? ladderPanel(ladder.value) : <Unavailable what="Club prices" />}
        <p style={{ ...muted, marginTop: 8 }}><Link href="/mfl/market?view=sales&kind=club">Every Club sale →</Link></p>
      </section>
    </>
  )
}

/** "Promoted from Division 9 to Division 8 between Nov 28, 2026 and Dec 24, 2026." */
export function clubMoveText(m: ClubMove): string {
  const when = m.oldReadAt ? `between ${shortDatePt(m.oldReadAt)} and ${shortDatePt(m.seenAt)}` : `by ${shortDatePt(m.seenAt)}`
  return `${m.to < m.from ? "Promoted" : "Relegated"} from Division ${m.from} to Division ${m.to} ${when}.`
}

/** Promotions and relegations. Absent when RPC has seen none lately: MFL moves Clubs at a season turn. */
export function DivisionMovesPanel({ moves }: { moves: Read<DivisionMoves> }) {
  if (moves.ok && moves.value.promoted + moves.value.relegated === 0) return null
  return (
    <section className="rpc-card" style={card} aria-label="Promoted and relegated" id="moves">
      <h2 style={h2}>Promoted and relegated</h2>
      {!moves.ok ? <Unavailable what="promotions and relegations" /> : (
        <>
          <p style={{ ...muted, marginBottom: 8 }}>{`${formatCount(moves.value.promoted)} promoted and ${formatCount(moves.value.relegated)} relegated, seen in the last ${MOVES_DAYS} days among the Clubs RPC had read before and after the move.`}</p>
          <ShowMoreItems as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }} initial={8} noun="Clubs">
            {moves.value.rows.map((r) => (
              <li key={r.id} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                <Link href={itemHref("mfl", "club", r.id)} prefetch={false} style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", minHeight: 44, padding: "6px 0", color: "inherit", textDecoration: "none" }}>
                  <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{r.name}</span>
                  <span style={{ ...muted, whiteSpace: "nowrap" }}>{`${r.to < r.from ? "Up" : "Down"}: Div ${r.from} → ${r.to}`}</span>
                </Link>
              </li>
            ))}
          </ShowMoreItems>
          {moves.value.promoted + moves.value.relegated > moves.value.rows.length ? <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{`The ${formatCount(moves.value.rows.length)} in the highest divisions are listed.`}</p> : null}
        </>
      )}
    </section>
  )
}

// ── Packs ───────────────────────────────────────────────────────────────────────────────────

/** "STANDARD" → "Standard"; MFL's non-tier labels read as what they are. */
export function tierLabel(tier: string | null): string | null {
  // MFL calls its entry tier BASE; its slots say what is inside, so the word adds nothing here.
  if (!tier || tier === "BASE") return null
  if (tier === "SHARES") return "Nations Cup shares"
  return tier.split("_").map((w) => w.charAt(0) + w.slice(1).toLowerCase()).join(" ")
}

const slotNoun = (s: PackSlot) => (s.type.toUpperCase() === "CLUB" ? "Club" : "Player")

/** "3 Players", "1 Club", or null for a type with no slots (a pass, a bundle). */
export function contentsLabel(slots: PackSlot[]): string | null {
  const n = (noun: string) => slots.filter((s) => slotNoun(s) === noun).reduce((a, s) => a + s.count, 0)
  const parts = [["Player", n("Player")], ["Club", n("Club")]].filter(([, c]) => (c as number) > 0).map(([noun, c]) => `${c} ${noun}${c === 1 ? "" : "s"}`)
  return parts.length ? parts.join(" and ") : null
}

export interface PackTypeMarket {
  /** What MFL last charged (90 days). Null = MFL has not sold it in that time, or that could not be read. */
  mflPriceUsd: number | null
  mflSold30d: number
  mflLastSoldAt: string | null
  resaleUsd: number | null
  resales30d: number
  returnUsd: number | null
  returnLow: number | null
  returnHigh: number | null
  valued: number
  openings30d: number
}

/** Pure: one type's numbers from the three pack reads. A failed read leaves its own fields empty, never zero-priced. */
export function packTypeMarket(t: MflPackType, drops: Read<MflPackDropRow[]>, resale: Read<PackResaleRow[]>, returns: Read<PackReturnRow[]>): PackTypeMarket {
  const mine = drops.ok ? drops.value.filter((d) => d.templateId !== null && t.templateIds.includes(d.templateId)) : []
  const latest = [...mine].sort((a, b) => b.lastSoldAt.localeCompare(a.lastSoldAt))[0]
  const rs = resale.ok ? resale.value.find((r) => t.templateIds.includes(r.template_id)) : undefined
  const rt = returns.ok ? returns.value.find((r) => t.templateIds.includes(r.template_id)) : undefined
  const shown = rt && !rt.stale && rt.valued >= PACK_RETURNS_MIN_VALUED ? rt : undefined
  return {
    mflPriceUsd: rt?.pack_price_usd ?? latest?.medianUsd ?? null,
    mflSold30d: mine.reduce((a, d) => a + d.sold, 0),
    mflLastSoldAt: latest?.lastSoldAt ?? null,
    resaleUsd: rs && rs.resales >= PACK_RESALE_MIN_SALES ? rs.median_usd : null,
    resales30d: rs?.resales ?? 0,
    returnUsd: shown?.median_usd ?? null,
    returnLow: shown?.p25_usd ?? null,
    returnHigh: shown?.p75_usd ?? null,
    valued: shown?.valued ?? 0,
    openings30d: rt?.openings ?? 0,
  }
}

/** PACK_RETURNS_PUBLISHED is the switch for every surface that states what a Pack returned. */
const publishedReturns = (): Promise<Read<PackReturnRow[]>> => (PACK_RETURNS_PUBLISHED ? readPackReturns() : Promise.resolve({ ok: true, value: [] }))

function PackTypeCard({ t, m }: { t: MflPackType; m: PackTypeMarket }) {
  const contents = contentsLabel(t.slots)
  const lines = [
    m.mflPriceUsd !== null ? `MFL price ${formatCurrency(m.mflPriceUsd)}` : null,
    m.resaleUsd !== null ? `Sealed resells for ${formatCurrency(m.resaleUsd)}` : null,
    m.returnUsd !== null ? `Typical return ${formatCurrency(m.returnUsd)}` : null,
  ].filter(Boolean)
  return (
    <Link href={packTypeHref(t.id)} prefetch={false} className="rpc-card" style={{ padding: 8, display: "block", color: "inherit", textDecoration: "none" }}>
      {t.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={proxyIpfsImageUrl(t.imageUrl, 320) ?? undefined} alt="" width={140} height={140} style={{ width: "100%", aspectRatio: "1 / 1", height: "auto", objectFit: "contain", borderRadius: 6 }} loading="lazy" />
      ) : null}
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, marginTop: 6, overflowWrap: "anywhere" }}>{t.name}</div>
      <div style={{ ...muted, fontSize: 12 }}>{[contents, `${formatCount(t.minted)} minted`].filter(Boolean).join(" · ")}</div>
      {lines.map((l) => <div key={l} style={{ ...muted, fontSize: 12 }}>{l}</div>)}
    </Link>
  )
}

/** The Pack types of the Market tab's Packs section, busiest first. */
export async function MflPackTypes() {
  const [types, drops, resale, returns] = await Promise.all([readMflPackTypes(), readMflPackDrops(30), readPackResale(30), publishedReturns()])
  const partial = [!drops.ok ? "MFL's own sales" : null, !resale.ok ? "sealed resale prices" : null, !returns.ok ? "returns" : null].filter(Boolean)
  if (!types.ok) {
    return <section className="rpc-card" style={card} aria-label="MFL Pack types" id="pack-types"><h2 style={h2}>Pack types</h2><Unavailable what="MFL's Pack types" /></section>
  }
  const rows = types.value.map((t) => ({ t, m: packTypeMarket(t, drops, resale, returns) }))
  const sold = rows.filter((r) => r.m.mflSold30d > 0).sort((a, b) => (b.m.mflPriceUsd ?? 0) - (a.m.mflPriceUsd ?? 0) || a.t.id - b.t.id)
  const active = rows.filter((r) => r.m.mflSold30d === 0 && (r.m.resales30d > 0 || r.m.openings30d > 0)).sort((a, b) => b.m.openings30d - a.m.openings30d || b.m.resales30d - a.m.resales30d || a.t.id - b.t.id)
  const quiet = rows.filter((r) => r.m.mflSold30d === 0 && r.m.resales30d === 0 && r.m.openings30d === 0).sort((a, b) => b.t.id - a.t.id)
  const group = (title: string, list: typeof rows, testId: string) =>
    list.length > 0 ? (
      <div style={{ marginBottom: 20 }} data-pack-group={testId}>
        <h3 style={{ ...h2, fontSize: 15, margin: "0 0 8px" }}>{title}</h3>
        <ShowMoreItems style={grid(150)} initial={6} mobileOnly noun="Pack types" testId={testId}>
          {list.map(({ t, m }) => <PackTypeCard key={t.id} t={t} m={m} />)}
        </ShowMoreItems>
      </div>
    ) : null
  return (
    <section className="rpc-card" style={card} aria-label="MFL Pack types" id="pack-types">
      <h2 style={h2}>Pack types</h2>
      {partial.length > 0 ? <p style={{ ...muted, marginBottom: 12 }} data-state="read-failed">{`Couldn't read ${partial.join(" or ")} right now, so the prices and groups below are incomplete.`}</p> : null}
      {rows.length === 0 ? <p style={muted} data-state="empty">RPC has not read any MFL Pack type yet.</p> : (
        <>
          {group("Sold by MFL · 30 days", sold, "sold-by-mfl")}
          {group("Rewards and earlier Packs still opening or trading", active, "still-active")}
          {quiet.length > 0 ? (
            <details>
              <summary style={{ ...muted, cursor: "pointer", minHeight: 36 }}>{`${formatCount(quiet.length)} more types with no sale or opening in the last 30 days`}</summary>
              <div style={{ ...grid(150), marginTop: 12 }}>{quiet.map(({ t, m }) => <PackTypeCard key={t.id} t={t} m={m} />)}</div>
            </details>
          ) : null}
        </>
      )}
    </section>
  )
}

const rarityName = (r: string) => r.replace(/^CLUB_DIV_(\d+)$/i, "Division $1 Club").replace(/^[a-z]/, (c) => c.toUpperCase())
const pct = (n: number) => `${n >= 1 || n === 0 ? Number(n.toFixed(1)) : Number(n.toFixed(2))}%`

/** Pulls shown as shares only from this many Players: below it one lucky Pack moves a group by a point or more. */
export const PULL_SHARE_MIN = 50

export const bandLabel = (from: number): string => (from >= 85 ? "85 and up" : from === 0 ? "Under 55" : `${from}–${from + 9}`)

/** What came out of this type's openings: the ratings, and the best Players. */
export function PackPulls({ pulls }: { pulls: Read<PackTypePulls | null> }) {
  const p = pulls.ok ? pulls.value : null
  const top = p ? Math.max(...p.bands.map((b) => b.players), 1) : 1
  return (
    <section className="rpc-card" style={card} aria-label="What came out" id="pulls">
      <h2 style={h2}>What came out</h2>
      {!pulls.ok ? <Unavailable what="what came out of this Pack type" /> : !p || p.opened === 0 ? (
        <p style={muted} data-state="empty">{p ? "None opened in the last 90 days." : "RPC has not counted this Pack type's openings yet."}</p>
      ) : (
        <>
          <p style={{ ...muted, marginBottom: 12 }}>{`${formatCount(p.opened)} opened in the last 90 days by ${formatCount(p.openers)} ${p.openers === 1 ? "collector" : "collectors"}.${p.rated > 0 ? ` Ratings of the ${formatCount(p.rated)} Players RPC matched to an opening:` : ""}`}</p>
          {p.bands.length > 0 ? (
            <ul style={{ listStyle: "none", margin: "0 0 16px", padding: 0, display: "grid", gap: 8 }}>
              {p.bands.map((b) => (
                <li key={b.from} style={{ display: "grid", gridTemplateColumns: "84px minmax(0, 1fr) 96px", gap: 8, alignItems: "center" }}>
                  <span style={{ fontWeight: 600 }}>{bandLabel(b.from)}</span>
                  <span aria-hidden="true" style={{ height: 8, borderRadius: 4, background: "var(--rpc-surface-hover)" }}><span style={{ display: "block", height: 8, borderRadius: 4, minWidth: 2, width: `${(100 * b.players) / top}%`, background: "var(--rpc-text-secondary)" }} /></span>
                  <span style={{ ...muted, textAlign: "right" }}>{p.rated >= PULL_SHARE_MIN ? `${formatCount(b.players)} · ${pct((100 * b.players) / p.rated)}` : formatCount(b.players)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {p.best.length > 0 ? (
            <>
              <h3 style={{ ...h2, fontSize: 15, margin: "0 0 4px" }}>Best pulls</h3>
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {p.best.map((b) => (
                  <li key={b.id} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                    <Link href={itemHref("mfl", "player", b.id)} prefetch={false} style={{ display: "flex", gap: 12, alignItems: "center", minHeight: 44, padding: "6px 0", color: "inherit", textDecoration: "none" }}>
                      <b style={{ fontFamily: "var(--font-display)", fontSize: 18, width: 28 }}>{b.overall}</b>
                      <span style={{ flex: 1, minWidth: 0 }}>{b.name ?? `Player #${b.id}`}<span style={{ ...muted, display: "block", fontSize: 12 }}>{[b.positions.join("/"), b.deliveredAt ? timeAgo(b.deliveredAt) : null].filter(Boolean).join(" · ")}</span></span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{`Past openings, not a forecast. Ratings are as RPC last read them. Counted ${timeAgo(p.computedAt)}.`}</p>
        </>
      )}
    </section>
  )
}

/** A Pack type's page. `id` may be any release's template id; the page is the same and its canonical address is the first. */
export async function MflPackTypeDetail({ id }: { id: number }) {
  const [types, drops, resale, returns, sales] = await Promise.all([readMflPackTypes(), readMflPackDrops(30), readPackResale(30), publishedReturns(), readRecentPackSales()])
  if (!types.ok) return <div data-item-grain="mfl" data-item-kind="pack-type"><section className="rpc-card" style={card}><Unavailable what="this Pack type" /></section></div>
  const t = packTypeOf(types.value, id)
  if (!t) notFound()
  const m = packTypeMarket(t, drops, resale, returns)
  const pulls = await readPackTypePulls(t.id)
  const contents = contentsLabel(t.slots)
  const club = t.slots.length > 0 && t.slots.every((s) => slotNoun(s) === "Club")
  const mine: SaleView[] = sales.ok
    ? sales.value.filter((s) => s.templateId !== null && t.templateIds.includes(s.templateId)).slice(0, 30).map((s) => ({
        kind: "pack", nft_id: s.nftId, price_usd: s.priceUsd, venue: s.venue, is_primary: s.isPrimary, sold_at: s.soldAt, overall_at_sale: null, positions_at_sale: null, division_at_sale: null,
        buyer_address: null, seller_address: null, transaction_hash: s.tx, name: `${t.name} #${s.nftId}`, image_url: null, transfer: false, team: null,
      } as SaleView))
    : []
  const oldest = sales.ok && sales.value.length > 0 ? sales.value[sales.value.length - 1].soldAt : null
  return (
    <div data-item-grain="mfl" data-item-kind="pack-type">
      <section className="rpc-card" style={{ ...card, display: "flex", gap: 16, flexWrap: "wrap" }}>
        {t.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={proxyIpfsImageUrl(t.imageUrl, 640) ?? undefined} alt={t.name} width={180} height={180} style={{ borderRadius: 8, objectFit: "contain" }} />
        ) : null}
        <div style={{ flex: "1 1 260px" }}>
          <div className="rpc-label">MFL Pack type</div>
          <h1 style={{ ...h2, fontSize: 26, margin: "6px 0 8px" }}>{t.name}</h1>
          <p style={muted}>{[contents ? `Holds ${contents}` : null, tierLabel(t.tier), t.openable ? null : "Not opened like a Pack"].filter(Boolean).join(" · ")}</p>
          <p style={muted}>{`${formatCount(t.minted)} minted${t.templateIds.length > 1 ? ` across ${t.templateIds.length} releases` : ""}${t.readAt ? `, as of ${shortDatePt(t.readAt)}` : ""}.`}</p>
          <div style={{ ...grid(150), marginTop: 12 }}>
            {!drops.ok && m.mflPriceUsd === null ? <Unavailable what="MFL's price" /> : (
              <Stat label="MFL price" value={m.mflPriceUsd !== null ? formatCurrency(m.mflPriceUsd) : "—"} caption={m.mflSold30d > 0 ? `${formatCount(m.mflSold30d)} sold in 30 days${m.mflLastSoldAt ? `, last ${timeAgo(m.mflLastSoldAt)}` : ""}` : m.mflPriceUsd !== null ? "Last price in the past 90 days; none sold in 30" : "MFL has not sold it lately"} />
            )}
            {!resale.ok ? <Unavailable what="resale prices" /> : (
              <Stat label="Sealed resells for" value={m.resaleUsd !== null ? formatCurrency(m.resaleUsd) : "—"} caption={m.resaleUsd !== null ? `Middle of ${formatCount(m.resales30d)} sales, 30 days` : `${m.resales30d === 0 ? "No resale" : `Only ${m.resales30d} ${m.resales30d === 1 ? "resale" : "resales"}`} in 30 days`} />
            )}
            {club ? null : !returns.ok ? <Unavailable what="returns" /> : (
              <Stat label="Typical return" value={m.returnUsd !== null ? formatCurrency(m.returnUsd) : "—"} caption={m.returnUsd !== null ? `${m.returnLow !== null && m.returnHigh !== null ? `Middle half ${formatCurrency(m.returnLow)}–${formatCurrency(m.returnHigh)}; ` : ""}${formatCount(m.valued)} openings, 30 days` : `Shown once ${PACK_RETURNS_MIN_VALUED} openings in 30 days are valued`} />
            )}
          </div>
          {club ? <p style={{ ...muted, marginTop: 12 }}>{"What the Club inside is worth: "}<Link href="/mfl/market?view=clubs#club-prices">Club prices by division</Link>{"."}</p> : null}
          {m.returnUsd !== null ? <p style={{ ...muted, fontSize: 12, marginTop: 12 }}>{"Typical return is what the Players from past openings compare with in recent sales. Past openings, not a forecast."}</p> : null}
        </div>
      </section>
      {t.slots.length > 0 ? (
        <section className="rpc-card" style={card} aria-label="What is inside" id="inside">
          <h2 style={h2}>{"What's inside"}</h2>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
            {t.slots.map((s, i) => (
              <li key={i} style={{ borderTop: "1px solid var(--rpc-border)", paddingTop: 8 }}>
                <div style={{ fontFamily: "var(--font-display)", fontWeight: 700 }}>{`${s.count} ${slotNoun(s)}${s.count === 1 ? "" : "s"}`}</div>
                <div style={muted}>{s.chances.length > 0 ? s.chances.map((c) => `${rarityName(c.rarity)} ${pct(c.pct)}`).join(" · ") : "Chances not stated"}</div>
              </li>
            ))}
          </ul>
          <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{"MFL's own chances, read from its pack contract. The chances are by rarity; MFL's contract does not say which ratings each rarity covers."}</p>
        </section>
      ) : null}
      {club || !t.openable ? null : <PackPulls pulls={pulls} />}
      <section className="rpc-card" style={card} aria-label="Latest sales" id="sales">
        <h2 style={h2}>Latest sales</h2>
        {!sales.ok ? <Unavailable what="this Pack type's sales" /> : mine.length === 0 ? (
          <p style={muted} data-state="empty">{`None of the last ${formatCount(sales.value.length)} MFL Pack sales${oldest ? ` (since ${shortDatePt(oldest)})` : ""} was this type.`}</p>
        ) : <SalesTable rows={mine} urlSlug="mfl" initial={10} />}
        <p style={{ ...muted, marginTop: 8 }}><Link href="/mfl/market?view=sales&kind=pack">Every Pack sale →</Link></p>
      </section>
      <p style={muted}><Link href="/mfl/market?view=packs">← Every Pack type</Link></p>
    </div>
  )
}
