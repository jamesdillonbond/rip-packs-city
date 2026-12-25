// components/item-collection/ItemParts.tsx
//
// Shared pieces of the ITEM-grain server views (MFL, BALLERZ): the card styles, the honest
// "couldn't load" line, the stat tile and the sales table. Split out of ItemViews.tsx on
// 2026-12-06 so BallerViews.tsx can use them without importing ItemViews.

import Link from "next/link"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import { formatCount, formatCurrency } from "@/lib/format"
import ShowMoreRows from "@/components/ui/ShowMoreRows"
import type { SaleView } from "@/lib/flow-items/read"
import { FLOW_ITEM_UNITS } from "@/lib/flow-items/registry"
import { VENUE_LABEL, flowscanTxHref, itemHref, itemSubtitle, shortDatePt, timeAgo } from "@/lib/flow-items/format"

export const card: React.CSSProperties = { padding: 16, marginBottom: 16 }
export const h2: React.CSSProperties = { fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "0 0 12px" }
export const muted: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }
/** A text box or select that reads as one on the dark cards (the bare control had no visible edge). */
export const field: React.CSSProperties = { minHeight: 36, padding: "6px 10px", background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderRadius: 6, color: "var(--rpc-text-primary)" }
export const grid = (min: number): React.CSSProperties => ({ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))`, gap: 12 })

export function Unavailable({ what }: { what: string }) {
  return (
    <p style={muted} role="status" data-state="read-failed">
      {`Couldn't load ${what} right now. Try again in a minute.`}
    </p>
  )
}

export function Stat({ label, value, caption }: { label: string; value: string; caption?: React.ReactNode }) {
  return (
    <div className="rpc-stat-tile" style={{ padding: 12 }}>
      <div className="rpc-stat-eyebrow">{label}</div>
      <div className="rpc-stat-value">{value}</div>
      {caption ? <div className="rpc-stat-caption">{caption}</div> : null}
    </div>
  )
}

/** What a sale row sold, as it was at the time: a Baller's team, else rating + positions, division, or "Pack". */
const saleDetail = (r: SaleView): string => (r.kind === "baller" && r.team ? r.team : itemSubtitle(r.kind, r.overall_at_sale, r.positions_at_sale, r.division_at_sale))

/** `initial`: rows shown before "Show all" (2026-12-24; long lists must not bury what is under them). `mobileOnly`: cap on phones only. */
export function SalesTable({ rows, urlSlug, showItem = true, initial, mobileOnly = false }: { rows: SaleView[]; urlSlug: string; showItem?: boolean; initial?: number; mobileOnly?: boolean }) {
  return (
    <div className="rpc-table-wrapper">
      <table className="rpc-table rpc-table--fit">
        <thead>
          <tr>
            {showItem ? <th scope="col">Item</th> : null}
            {showItem ? null : <th scope="col">Details at sale</th>}
            <th scope="col" style={{ textAlign: "right" }}>Price</th>
            <th scope="col">Type</th>
            <th scope="col">When</th>
          </tr>
        </thead>
        <ShowMoreRows initial={initial ?? rows.length} mobileOnly={mobileOnly}>
          {rows.map((r) => (
            <tr key={`${r.transaction_hash}:${r.kind}:${r.nft_id}`}>
              {showItem ? (
                <td className="rpc-table-cell--player">
                  <Link href={itemHref(urlSlug, r.kind, r.nft_id)} style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "inherit" }}>
                    {r.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={proxyIpfsImageUrl(r.image_url, 160) ?? undefined} alt="" width={32} height={32} style={{ borderRadius: 4, objectFit: "cover" }} loading="lazy" />
                    ) : null}
                    <span>
                      {r.name ?? `${FLOW_ITEM_UNITS[r.kind].one} #${r.nft_id}`}
                      {/* what was sold, under its name: its own column pushed the price off a phone (2026-12-24) */}
                      <span style={{ ...muted, display: "block", fontSize: 12, fontWeight: 400 }}>{saleDetail(r)}</span>
                    </span>
                  </Link>
                </td>
              ) : null}
              {showItem ? null : <td className="rpc-table-cell--muted">{saleDetail(r)}</td>}
              <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCurrency(r.price_usd)}</td>
              <td className="rpc-table-cell--muted">
                {r.transfer ? <span title="Sold for a cent or two: a collector moving it between wallets. Left out of every price on RPC.">Transfer</span> : r.is_primary ? "Primary" : r.venue === "opensea_flow_evm" ? <span title="Bought on OpenSea on Flow EVM and paid in FLOW. The dollar price is that FLOW at the FLOW price of the minute it sold.">OpenSea</span> : (VENUE_LABEL[r.venue] ?? r.venue)}
              </td>
              <td className="rpc-table-cell--muted">
                <a href={flowscanTxHref(r.transaction_hash)} target="_blank" rel="noopener noreferrer" title={shortDatePt(r.sold_at)}>
                  {timeAgo(r.sold_at)}
                </a>
              </td>
            </tr>
          ))}
        </ShowMoreRows>
      </table>
    </div>
  )
}

/**
 * An EMPTY page other than the first (a typed or stale `?page=`). It says nothing about the list, so it must
 * not borrow the list's empty copy, nor its failed-read copy. Its readers must hand it an empty page: a
 * counted PostgREST range past the end answers 416, which `isPageBeyondTheEnd` (lib/api/page-beyond-the-end.ts)
 * turns into one; before that `/ballerz/market?number=5&page=2` read "Couldn't load the catalog right now"
 * (2026-12-25, read live). Page 1 keeps the real empty state.
 */
export function PastTheEnd({ page, firstHref }: { page: number; firstHref: string }) {
  return (
    <p style={muted} data-state="past-the-end">
      {`Nothing on page ${formatCount(page)}. `}
      <Link href={firstHref}>Back to page 1</Link>
    </p>
  )
}

/** Previous / next links of a paged list. */
export function Pager({ page, hasMore, total, hrefFor, prev = "← Newer", next = "Older →" }: { page: number; hasMore: boolean; total: number | null; hrefFor: (p: number) => string; prev?: string; next?: string }) {
  return (
    <nav aria-label="Pages" style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 12, ...muted }}>
      {page > 1 ? <Link href={hrefFor(page - 1)}>{prev}</Link> : null}
      <span>{`Page ${page}${total !== null ? ` · ${formatCount(total)} total` : ""}`}</span>
      {hasMore ? <Link href={hrefFor(page + 1)}>{next}</Link> : null}
    </nav>
  )
}
