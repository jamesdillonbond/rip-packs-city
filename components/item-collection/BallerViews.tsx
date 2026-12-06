// components/item-collection/BallerViews.tsx
//
// BALLERZ server views (2026-12-06): the catalog card, a page for EVERY minted Baller (keyed by
// Gaia template, so it needs no NFT id), and the overview panels (top-rated, holders, recorded
// sales, teams). Same three-state rule as ItemViews: a failed read says so, an empty read says
// what that means, and nothing here is a price — Ballerz are not priced.
//
// ⚠ "Located" is not "all": the holder census scans the Flow wallets RPC knows. Every holder
// number on these views is worded as what RPC has found.

import Link from "next/link"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import { formatCount, formatCurrency } from "@/lib/format"
import {
  readBallerAsks,
  readBallerProfile,
  readBallerTemplateForNft,
  readBallerz,
  readSales,
  type BallerAsk,
  type BallerRow,
  type BallerzFacets,
  type BallerzSummary,
  type BallerzTeam,
  type HolderBoard,
  type Read,
} from "@/lib/flow-items/read"
import { BALLERZ_COLLECTION_ID } from "@/lib/flow-items/registry"
import { openSeaFlowItemUrl } from "@/lib/flow-items/evm"
import { ballerHref, gaiaEvmTokenHref, isEvmAddress, shortAddress, shortDatePt, timeAgo, topPercent } from "@/lib/flow-items/format"
import { card, grid, h2, muted, SalesTable, Stat, Unavailable } from "@/components/item-collection/ItemParts"

/** Ballerz art is 24×24-style pixel art: scale it with hard edges, never smoothed. */
const pixel: React.CSSProperties = { imageRendering: "pixelated" }

const NOT_PRICED = "Ballerz are not priced: there are too few recent sales to price one fairly."

export function ballerTitle(b: Pick<BallerRow, "title" | "baller_number">): string {
  return b.baller_number != null ? `Baller #${b.baller_number}` : (b.title ?? "Baller")
}

const marketHref = (p: Record<string, string>) => `/ballerz/market?${new URLSearchParams(p).toString()}`
const binderHref = (wallet: string) => `/ballerz/collection?wallet=${encodeURIComponent(wallet)}`
const fmtOverall = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toFixed(1))

export function BallerCard({ b, held = false }: { b: BallerRow; held?: boolean }) {
  const title = ballerTitle(b)
  return (
    <Link href={ballerHref(b.template_id)} prefetch={false} className="rpc-card" data-held={held ? "true" : undefined} style={{ padding: 8, display: "block", color: "inherit", textDecoration: "none", ...(held ? { outline: "2px solid var(--rpc-accent, currentColor)", outlineOffset: -2 } : {}) }}>
      {b.image_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={proxyIpfsImageUrl(b.image_url, 320) ?? undefined} alt={title} width={140} height={140} style={{ width: "100%", height: "auto", borderRadius: 6, ...pixel }} loading="lazy" />
      ) : null}
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, marginTop: 6, textTransform: "uppercase" }}>{title}</div>
      {held ? <div className="rpc-label">In this wallet</div> : null}
      {b.set_id !== 2 ? <div className="rpc-label">{`Gaia set ${b.set_id}`}</div> : null}
      <div style={{ ...muted, fontSize: 12 }}>{b.team ?? "—"}</div>
      <div style={{ ...muted, fontSize: 12 }}>{`${fmtOverall(b.overall)} OVR · SHT ${b.shooting ?? "—"} · PLY ${b.playmaking ?? "—"} · DEF ${b.defense ?? "—"} · DNK ${b.dunks ?? "—"}`}</div>
    </Link>
  )
}

function rankCaption(rank: number, total: number): string {
  const pct = topPercent(rank, total)
  return `Rank ${formatCount(rank)} of ${formatCount(total)}${pct !== null ? ` · top ${pct}%` : ""}`
}

/**
 * One Baller. `templateId` is the page's own key; `nftId` is the older NFT-id URL, resolved to
 * its template first. Renders the same page either way.
 */
export async function BallerDetail({ templateId, nftId }: { templateId: number | null; nftId: number | null }) {
  let tpl = templateId
  if (tpl === null && nftId !== null) {
    const r = await readBallerTemplateForNft(nftId)
    if (!r.ok) return <section className="rpc-card" style={card}><Unavailable what="this Baller" /></section>
    tpl = r.value
  }
  if (tpl === null) {
    return (
      <section className="rpc-card" style={card} data-state="unknown-nft">
        <h1 style={{ ...h2, fontSize: 26 }}>{`BALLERZ NFT #${nftId}`}</h1>
        <p style={muted}>{"RPC has not located this NFT in a wallet it knows, so it can't tell which Baller it is yet."}</p>
        <p style={{ ...muted, marginTop: 8 }}><Link href="/ballerz/market">Find a Baller by number in the catalog →</Link></p>
      </section>
    )
  }
  const profile = await readBallerProfile(tpl)
  if (!profile.ok) return <section className="rpc-card" style={card}><Unavailable what="this Baller" /></section>
  if (profile.value === null) {
    return (
      <section className="rpc-card" style={card} data-state="no-such-baller">
        <h1 style={{ ...h2, fontSize: 26 }}>No such Baller</h1>
        <p style={muted}>No minted Baller has this id.</p>
        <p style={{ ...muted, marginTop: 8 }}><Link href="/ballerz/market">Browse the catalog →</Link></p>
      </section>
    )
  }
  const p = profile.value
  const b = p.baller
  const title = ballerTitle(b)
  const [sales, mates, sameNumber] = await Promise.all([
    p.nft ? readSales(BALLERZ_COLLECTION_ID, { kind: "baller", nftId: p.nft.nft_id, limit: 50 }) : Promise.resolve(null),
    b.team ? readBallerz({ team: b.team, sort: "overall", limit: 7 }) : Promise.resolve(null),
    // Gaia gave some numbers to more than one Baller (sets 1 and 3 re-use main-set numbers, and
    // a few numbers repeat inside the main set). A failed read shows no list, never "no other".
    b.baller_number != null ? readBallerz({ number: b.baller_number, limit: 12 }) : Promise.resolve(null),
  ])
  // An ask exists only for a Baller on Flow EVM (OpenSea). A failed read shows no ask, never "not listed".
  const askRead = p.nft && isEvmAddress(p.nft.holder_address) ? await readBallerAsks(p.nft.nft_id) : null
  const ask = askRead?.ok ? askRead.value[0] ?? null : null
  const twins = sameNumber?.ok ? sameNumber.value.rows.filter((m) => m.template_id !== b.template_id) : []
  const share = (n: number) => `${formatCount(n)} · ${((n / p.total) * 100).toFixed(n / p.total < 0.01 ? 2 : 1)}%`
  const traitRows: Array<{ label: string; value: string | null; n: number; href?: string }> = [
    { label: "Team", value: b.team, n: p.counts.team, href: b.team ? marketHref({ team: b.team, sort: "overall" }) : undefined },
    { label: "Role", value: b.role, n: p.counts.role, href: b.role ? marketHref({ role: b.role, sort: "overall" }) : undefined },
    { label: "Body", value: b.body, n: p.counts.body, href: b.body ? marketHref({ body: b.body, sort: "overall" }) : undefined },
    { label: "Hair", value: b.hair, n: p.counts.hair },
    { label: "Jersey", value: b.jersey, n: p.counts.jersey },
    { label: "Accessories", value: b.accessories, n: p.counts.accessories },
  ]
  const others = mates?.ok ? mates.value.rows.filter((m) => m.template_id !== b.template_id).slice(0, 6) : []

  return (
    <div data-item-grain="ballerz" data-item-kind="baller" data-baller-template={b.template_id}>
      <section className="rpc-card" style={{ ...card, display: "flex", gap: 16, flexWrap: "wrap" }}>
        {b.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={proxyIpfsImageUrl(b.image_url, 640) ?? undefined} alt={title} width={240} height={240} style={{ borderRadius: 8, objectFit: "contain", maxWidth: "100%", height: "auto", ...pixel }} />
        ) : null}
        <div style={{ flex: "1 1 260px" }}>
          <div className="rpc-label">{`BALLERZ${b.team ? ` · ${b.team}` : ""}`}</div>
          <h1 style={{ ...h2, fontSize: 26, margin: "6px 0 8px" }}>{title}</h1>
          <p style={muted}>
            {[b.role, b.jersey_number ? `Jersey #${b.jersey_number}` : null, b.jersey ? `${b.jersey} kit` : null].filter(Boolean).join(" · ")}
          </p>
          {twins.length > 0 ? (
            <p style={{ ...muted, marginTop: 6 }} data-state="shared-number">
              {`${b.set_id !== 2 ? `Minted in Gaia set ${b.set_id}, a small set that re-uses Baller numbers from the main set. ` : ""}Gaia gave #${b.baller_number} to more than one Baller. The other${twins.length === 1 ? "" : "s"}: `}
              {twins.map((t, i) => (
                <span key={t.template_id}>
                  {i > 0 ? ", " : ""}
                  <Link href={ballerHref(t.template_id)}>{`${t.team ?? "no team"} (${t.set_id === 2 ? "main set" : `Gaia set ${t.set_id}`})`}</Link>
                </span>
              ))}
              {"."}
            </p>
          ) : b.set_id !== 2 ? (
            <p style={{ ...muted, marginTop: 6 }}>{`Minted in Gaia set ${b.set_id}, a small set that re-uses Baller numbers from the main set.`}</p>
          ) : null}
          <div style={{ ...grid(150), marginTop: 12 }}>
            <Stat label="Overall" value={fmtOverall(b.overall)} caption={rankCaption(p.ranks.overall, p.total)} />
            {b.team ? <Stat label="On the team" value={`No. ${formatCount(p.team_rank)}`} caption={`of ${formatCount(p.counts.team)} ${b.team} Ballerz, by overall`} /> : null}
          </div>
          <p style={{ ...muted, marginTop: 12 }} data-state="not-priced">
            {NOT_PRICED}
            {p.sales.n > 0 && p.sales.last_price_usd !== null && p.sales.last_sold_at ? ` It last sold for ${formatCurrency(p.sales.last_price_usd)} on ${shortDatePt(p.sales.last_sold_at)}.` : ""}
          </p>
        </div>
      </section>

      <section className="rpc-card" style={card} aria-label="Ratings">
        <h2 style={h2}>Ratings</h2>
        <div style={grid(150)}>
          <Stat label="Shooting" value={String(b.shooting ?? "—")} caption={rankCaption(p.ranks.shooting, p.total)} />
          <Stat label="Playmaking" value={String(b.playmaking ?? "—")} caption={rankCaption(p.ranks.playmaking, p.total)} />
          <Stat label="Defense" value={String(b.defense ?? "—")} caption={rankCaption(p.ranks.defense, p.total)} />
          <Stat label="Dunks" value={String(b.dunks ?? "—")} caption={rankCaption(p.ranks.dunks, p.total)} />
        </div>
        <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{`Ratings are part of the Baller, set when it was minted. Overall is their average. Ranks are among all ${formatCount(p.total)} minted Ballerz; Ballerz with the same rating share a rank.`}</p>
      </section>

      <section className="rpc-card" style={card} aria-label="Traits">
        <h2 style={h2}>Traits</h2>
        <div className="rpc-table-wrapper">
          <table className="rpc-table">
            <thead>
              <tr>
                <th scope="col">Trait</th>
                <th scope="col">This Baller</th>
                <th scope="col" style={{ textAlign: "right" }}>Ballerz with it</th>
              </tr>
            </thead>
            <tbody>
              {traitRows.map((t) => (
                <tr key={t.label}>
                  <td className="rpc-table-cell--muted">{t.label}</td>
                  <td>{t.value === null ? "—" : t.href ? <Link href={t.href}>{t.value}</Link> : t.value}</td>
                  <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{t.value === null ? "—" : share(t.n)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rpc-card" style={card} aria-label="Holder">
        <h2 style={h2}>Holder</h2>
        {p.nft === null ? (
          <p style={muted} data-state="not-located">{"RPC has not found this Baller in a wallet it knows. It checks every Flow wallet it has seen once a day; a wallet it has never seen isn't checked."}</p>
        ) : p.nft.holder_address === null && p.nft.holder_checked_at === null ? (
          <p style={muted} data-state="nft-known-not-located">{`RPC knows this Baller is Gaia NFT #${p.nft.nft_id} because it was once bridged to Flow EVM and brought back. It has not found the Flow wallet holding it.`}</p>
        ) : p.nft.holder_address === null ? (
          <p style={muted} data-state="moved">{`This Baller (Gaia NFT #${p.nft.nft_id}) left the wallet RPC last found it in${p.nft.holder_checked_at ? `, checked ${timeAgo(p.nft.holder_checked_at)}` : ""}, and RPC has not found it since.`}</p>
        ) : isEvmAddress(p.nft.holder_address) ? (
          <p style={muted} data-state="on-evm">
            {"Bridged to Flow EVM, where it can be listed on OpenSea. It is in wallet "}
            <a href={gaiaEvmTokenHref(p.nft.nft_id)} target="_blank" rel="noopener noreferrer">{shortAddress(p.nft.holder_address)}</a>
            {` as token #${p.nft.nft_id}${p.nft.holder_checked_at ? `, checked ${timeAgo(p.nft.holder_checked_at)}` : ""}. RPC's binder opens Flow wallets only, so this one has no binder page.`}
            {ask ? <span data-state="opensea-ask">{` ${askSentence(ask)}`}</span> : null}
            {" "}
            <a href={openSeaFlowItemUrl(p.nft.nft_id)} target="_blank" rel="noopener noreferrer">See it on OpenSea</a>
            {"."}
          </p>
        ) : p.nft.label ? (
          <p style={muted} data-state="system-wallet">
            {`In the ${p.nft.label} (`}
            <Link href={binderHref(p.nft.holder_address)}>{shortAddress(p.nft.holder_address)}</Link>
            {`), not a collector's, as Gaia NFT #${p.nft.nft_id}${p.nft.holder_checked_at ? `, checked on Flow ${timeAgo(p.nft.holder_checked_at)}` : ""}.`}
          </p>
        ) : (
          <p style={muted} data-state="located">
            {"Held by "}
            <Link href={binderHref(p.nft.holder_address)}>{p.nft.username ? `@${p.nft.username}` : shortAddress(p.nft.holder_address)}</Link>
            {` as Gaia NFT #${p.nft.nft_id}${p.nft.holder_checked_at ? `, checked on Flow ${timeAgo(p.nft.holder_checked_at)}` : ""}.`}
          </p>
        )}
      </section>

      <section className="rpc-card" style={card} aria-label="Sales history">
        <h2 style={h2}>Sales history</h2>
        {p.nft === null ? (
          <p style={muted} data-state="not-located">{"Sales are recorded by NFT, and RPC doesn't know this Baller's NFT yet, so it can't list its sales."}</p>
        ) : !sales || !sales.ok ? <Unavailable what="sales history" /> : sales.value.rows.length === 0 ? (
          <p style={muted} data-state="empty">No sale of this Baller on Dapper&apos;s marketplace since December 29, 2025, or on OpenSea.</p>
        ) : (
          <SalesTable rows={sales.value.rows} urlSlug="ballerz" showItem={false} />
        )}
      </section>

      {b.team ? (
        <section className="rpc-card" style={card} aria-label={`More from the ${b.team}`}>
          <h2 style={h2}>{`Top ${b.team} Ballerz`}</h2>
          {mates && !mates.ok ? <Unavailable what="this team" /> : others.length === 0 ? (
            <p style={muted} data-state="empty">This is the only Baller on the team.</p>
          ) : (
            <>
              <div style={grid(150)}>{others.map((m) => <BallerCard key={m.template_id} b={m} />)}</div>
              <p style={{ ...muted, marginTop: 8 }}><Link href={marketHref({ team: b.team, sort: "overall" })}>{`All ${formatCount(p.counts.team)} ${b.team} Ballerz →`}</Link></p>
            </>
          )}
        </section>
      ) : null}
    </div>
  )
}

/** "Listed on OpenSea for 50,000 FLOW (about $568.93), seen 2 h ago." — an ask, worded as one. */
function askSentence(a: BallerAsk): string {
  const native = a.price_native !== null && a.currency ? `${formatCount(a.price_native)} ${a.currency}` : null
  const usd = a.price_usd !== null ? formatCurrency(a.price_usd) : null
  const price = native && usd ? `${native} (about ${usd})` : native ?? usd
  return `Listed on OpenSea${price ? ` for ${price}` : ""}, seen ${timeAgo(a.last_seen_at)}. That is the seller's asking price, not what a Baller sells for.`
}

/** A team's header above its catalog page: size, ratings, and who holds the most of it among located Ballerz. */
export function BallerzTeamHeader({ team }: { team: Read<BallerzTeam | null> }) {
  if (!team.ok) return <p style={{ ...muted, marginBottom: 12 }} data-state="read-failed">{"Couldn't load this team's summary right now; its Ballerz are listed below."}</p>
  if (team.value === null) return null
  const t = team.value
  return (
    <div style={{ marginBottom: 16 }} data-ballerz-team={t.team}>
      <h3 style={{ ...h2, fontSize: 16, margin: "0 0 8px" }}>{t.team}</h3>
      <div style={grid(150)}>
        <Stat label="Ballerz" value={formatCount(t.ballerz)} />
        <Stat label="Average overall" value={fmtOverall(t.avg_overall)} caption={`Best ${fmtOverall(t.best_overall)}`} />
        <Stat label="Found in wallets" value={`${formatCount(t.located)} of ${formatCount(t.ballerz)}`} caption={`${formatCount(t.holders)} ${t.holders === 1 ? "wallet" : "wallets"} RPC knows`} />
      </div>
      {t.top.length > 0 ? (
        <p style={{ ...muted, marginTop: 8 }}>
          {"Holding the most, among wallets RPC knows: "}
          {t.top.map((h, i) => (
            <span key={h.holder_address}>
              {i > 0 ? ", " : ""}
              <Link href={binderHref(h.holder_address)} prefetch={false}>{h.username ? `@${h.username}` : shortAddress(h.holder_address)}</Link>
              {` (${formatCount(h.ballerz)})`}
            </span>
          ))}
          {"."}
        </p>
      ) : (
        <p style={{ ...muted, marginTop: 8 }} data-state="none-located">RPC has not found any of this team&apos;s Ballerz in a wallet it knows.</p>
      )}
    </div>
  )
}

/** Overview panels below the 30-day tiles: top-rated, holders, recorded sales, teams. Sync: ItemOverview reads the data. */
export function BallerzOverviewPanels({ facets, summary, board, asks }: { facets: Read<BallerzFacets> | null; summary: Read<BallerzSummary>; board: Read<HolderBoard>; asks?: Read<BallerAsk[]> }) {
  return (
    <>
      <section className="rpc-card" style={card} aria-label="Top-rated Ballerz">
        <h2 style={h2}>Top-rated Ballerz</h2>
        {!summary.ok ? <Unavailable what="the top-rated Ballerz" /> : (
          <>
            <div style={grid(150)}>{summary.value.top_rated.map((b) => <BallerCard key={b.template_id} b={b} />)}</div>
            <p style={{ ...muted, marginTop: 8 }}><Link href="/ballerz/market?sort=overall">All Ballerz by overall rating →</Link></p>
          </>
        )}
      </section>

      <section className="rpc-card" style={card} aria-label="Who holds Ballerz">
        <h2 style={h2}>Who holds Ballerz</h2>
        {!board.ok ? <Unavailable what="holders" /> : board.value.located === 0 ? (
          <p style={muted} data-state="empty">RPC has not located any Ballerz in the wallets it knows yet.</p>
        ) : (
          <>
            <p style={{ ...muted, marginBottom: 12 }}>
              {`RPC has found ${formatCount(board.value.located)} of ${formatCount(board.value.total)} Ballerz in ${formatCount(board.value.holders)} wallets. It checks every Flow wallet it has seen once a day; Ballerz in wallets it has never seen are not counted, so this is not every holder.${board.value.system_held > 0 ? ` ${formatCount(board.value.system_held)} more ${board.value.system_held === 1 ? "is" : "are"} in the BALLERZ project's own wallet and ${board.value.system_held === 1 ? "is" : "are"} left off this table.` : ""}${board.value.evm_held > 0 ? ` ${formatCount(board.value.evm_held)} more ${board.value.evm_held === 1 ? "is" : "are"} bridged to Flow EVM, in ${formatCount(board.value.evm_wallets)} ${board.value.evm_wallets === 1 ? "wallet" : "wallets"} there, where OpenSea lists them.` : ""}`}
              {board.value.oldest_check ? ` Oldest check: ${timeAgo(board.value.oldest_check)}.` : ""}
            </p>
            {asks?.ok && asks.value.length > 0 ? (
              <p style={{ ...muted, marginBottom: 12 }} data-state="opensea-asks">
                {`Listed on OpenSea when RPC last looked (${timeAgo(asks.value[0].last_seen_at)}): `}
                {asks.value.map((a, i) => (
                  <span key={a.nft_id}>
                    {i > 0 ? ", " : ""}
                    {a.template_id !== null ? <Link href={ballerHref(a.template_id)} prefetch={false}>{a.name ?? `Gaia NFT #${a.nft_id}`}</Link> : (a.name ?? `Gaia NFT #${a.nft_id}`)}
                    {a.price_native !== null && a.currency ? ` for ${formatCount(a.price_native)} ${a.currency}` : ""}
                    {a.price_usd !== null ? ` (about ${formatCurrency(a.price_usd)})` : ""}
                  </span>
                ))}
                {". Asking prices, not what Ballerz sell for."}
              </p>
            ) : null}
            <div className="rpc-table-wrapper">
              <table className="rpc-table">
                <thead>
                  <tr>
                    <th scope="col">Collector</th>
                    <th scope="col" style={{ textAlign: "right" }}>Ballerz</th>
                    <th scope="col" style={{ textAlign: "right" }}>Teams</th>
                    <th scope="col" style={{ textAlign: "right" }}>Best overall</th>
                  </tr>
                </thead>
                <tbody>
                  {board.value.top.map((h) => (
                    <tr key={h.holder_address}>
                      <td><Link href={binderHref(h.holder_address)} prefetch={false}>{h.username ? `@${h.username}` : shortAddress(h.holder_address)}</Link></td>
                      <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(h.ballerz)}</td>
                      <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(h.teams)}</td>
                      <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{fmtOverall(h.best_overall)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="rpc-card" style={card} aria-label="Recorded sales">
        <h2 style={h2}>Recorded sales</h2>
        {!summary.ok ? <Unavailable what="recorded sales" /> : summary.value.sales.n === 0 ? (
          <p style={muted} data-state="empty">No BALLERZ sale on Dapper&apos;s marketplace since December 29, 2025, the earliest block RPC reads.</p>
        ) : (
          <>
            <div style={grid(150)}>
              <Stat label="Sales recorded" value={formatCount(summary.value.sales.n)} caption={`${shortDatePt(summary.value.sales.first_at)} – ${shortDatePt(summary.value.sales.last_at)}`} />
              {summary.value.sales.median_usd !== null ? <Stat label="Middle sale" value={formatCurrency(summary.value.sales.median_usd)} caption="Half sold for less, half for more" /> : null}
              {summary.value.sales.max_usd !== null ? <Stat label="Highest sale" value={formatCurrency(summary.value.sales.max_usd)} /> : null}
            </div>
            <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{`Sales on Dapper's marketplace since December 29, 2025, the earliest block RPC reads, and on OpenSea for Ballerz bridged to Flow EVM. The last one was ${timeAgo(summary.value.sales.last_at)}; these are history, not a price for a Baller today.${summary.value.sales.transfers > 0 ? ` ${formatCount(summary.value.sales.transfers)} more changed wallets for a cent or two (a collector moving a Baller between wallets) and ${summary.value.sales.transfers === 1 ? "is" : "are"} left out.` : ""}`}</p>
          </>
        )}
      </section>

      {facets?.ok ? (
        <section className="rpc-card" style={card} aria-label="Teams">
          <details>
            <summary style={{ ...h2, margin: 0, cursor: "pointer" }}>{`All ${formatCount(facets.value.teams.length)} teams`}</summary>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
              {facets.value.teams.map((t) => (
                <Link key={t.team} href={marketHref({ team: t.team, sort: "overall" })} prefetch={false} className="rpc-chip">{`${t.team} · ${formatCount(t.n)}`}</Link>
              ))}
            </div>
          </details>
        </section>
      ) : null}
    </>
  )
}
