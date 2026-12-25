"use client"

// app/insights/topshot-rewards-store/RewardsStoreClient.tsx
//
// Three server-read lists, switched in the browser. FACTS only: tickets paid, asks, recent sales. No FMV, no confidence. A
// list that could not be read says so; a list that was read and is empty says that instead.

import { useState, type CSSProperties } from "react"
import Link from "next/link"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import {
  STORE_SORTS,
  coverageText,
  perTicketText,
  priceRangeText,
  storeEditionHref,
  ticketsText,
  type StoreRow,
  type StoreSort,
  type StoreSummary,
} from "@/lib/insights/topshot-rewards-store"

const SHOWN = 25
const SORT: Record<StoreSort, { label: string; blurb: string }> = {
  value: { label: "Best value", blurb: "Most Moment per ticket: what the Moment is worth today, divided by the tickets it last took." },
  bought: { label: "Most bought", blurb: "Bought most often in the store in the last 7 days." },
  recent: { label: "Latest", blurb: "The newest store purchases." },
}
const th: CSSProperties = { padding: "8px 6px", fontWeight: 600 }
const td: CSSProperties = { padding: "10px 6px", verticalAlign: "top" }
function chip(on: boolean): CSSProperties {
  return {
    padding: "6px 12px", borderRadius: 999, fontSize: 12, cursor: "pointer", fontFamily: "var(--font-mono)",
    border: `1px solid ${on ? "var(--rpc-red)" : "var(--rpc-border)"}`,
    background: on ? "var(--rpc-red-fill)" : "transparent", color: on ? "#fff" : "var(--rpc-text-secondary)",
  }
}
function usd(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function pt(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT"
}
function subtitle(r: StoreRow): string {
  return [r.set_name, r.printing !== "Standard" ? r.printing : null, r.circulation_count != null ? `/${r.circulation_count.toLocaleString("en-US")}` : null].filter(Boolean).join(" · ")
}

export default function RewardsStoreClient({ lists, summary }: { lists: Record<StoreSort, StoreRow[] | null>; summary: StoreSummary | null }) {
  const [sort, setSort] = useState<StoreSort>("value")
  const [all, setAll] = useState(false)
  const rows = lists[sort]
  const shown = rows ? (all ? rows : rows.slice(0, SHOWN)) : []
  const coverage = summary ? coverageText(summary) : null

  return (
    <main style={{ maxWidth: 1080, margin: "0 auto", padding: "32px 16px 80px" }}>
      <header style={{ marginBottom: 20 }}>
        <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>SURFACE · LIVE</div>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(28px, 5vw, 44px)", letterSpacing: "0.5px", textTransform: "uppercase", margin: "6px 0 10px", lineHeight: 1.02 }}>
          What a Trade Ticket buys
        </h1>
        <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 760, fontSize: 15, lineHeight: 1.5 }}>
          The Moments collectors bought in Top Shot&apos;s rewards store this week, the Trade Tickets each one took, and what it is worth on the
          marketplace today.
        </p>
      </header>

      {summary && summary.sold_7d > 0 ? (
        <div data-testid="store-summary" style={{ margin: "0 0 16px" }}>
          {summary.usd_per_ticket_mid != null ? (
            <p style={{ fontSize: 16, color: "var(--rpc-text-primary)", margin: "0 0 4px" }}>
              A ticket typically bought about <strong>{usd(summary.usd_per_ticket_mid)}</strong> of Moment.
            </p>
          ) : null}
          <p style={{ fontSize: 12, color: "var(--rpc-text-secondary)", margin: 0, lineHeight: 1.5 }}>
            Last 7 days: {summary.sold_7d.toLocaleString("en-US")} Moments for {ticketsText(summary.tickets_7d)}, by{" "}
            {summary.buyers_7d.toLocaleString("en-US")} {summary.buyers_7d === 1 ? "collector" : "collectors"}. {coverage}
          </p>
        </div>
      ) : null}

      <div role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} aria-label="Sort" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        {STORE_SORTS.map((k) => (
          <button key={k} role="tab" type="button" aria-selected={sort === k} tabIndex={sort === k ? 0 : -1} onClick={() => { setSort(k); setAll(false) }} className="rpc-mono" style={chip(sort === k)}>
            {SORT[k].label}
          </button>
        ))}
      </div>
      <p style={{ fontSize: 12, color: "var(--rpc-text-muted)", margin: "0 0 10px" }}>{SORT[sort].blurb}</p>

      {rows == null ? (
        <div style={{ padding: 32, textAlign: "center", color: "var(--rpc-text-muted)" }}>
          Couldn&apos;t load this list just now. This says nothing about what the store sold.
        </div>
      ) : rows.length === 0 ? (
        <div style={{ padding: 32, textAlign: "center", color: "var(--rpc-text-muted)" }}>
          RPC has no store purchases on record for the last 7 days.
        </div>
      ) : (
        <>
          <div {...scrollRegion("Rewards store purchases")} style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--rpc-text-muted)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                  <th scope="col" style={{ ...th, paddingLeft: 0 }}>Moment</th>
                  <th scope="col" style={{ ...th, textAlign: "right" }}>Tickets</th>
                  <th scope="col" style={{ ...th, textAlign: "right" }}>Worth today</th>
                  <th scope="col" style={{ ...th, textAlign: "right" }}>Per ticket</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.external_id} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                    <td style={{ ...td, paddingLeft: 0 }}>
                      <Link href={storeEditionHref(r.external_id)} prefetch={false} style={{ color: "var(--rpc-text-primary)", fontWeight: 700, textDecoration: "none" }}>
                        {r.player_name ?? r.team_name ?? "Team Moment"}
                      </Link>
                      <div style={{ fontSize: 11, color: "var(--rpc-text-secondary)" }}>{subtitle(r)}</div>
                      <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>
                        {r.sold_7d.toLocaleString("en-US")} sold · last {pt(r.last_sold_at)}
                      </div>
                    </td>
                    <td style={{ ...td, textAlign: "right" }}>
                      <span style={{ color: "var(--rpc-text-primary)", fontWeight: 700 }}>{r.tickets.toLocaleString("en-US")}</span>
                      {priceRangeText(r) ? <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{priceRangeText(r)}</div> : null}
                    </td>
                    <td style={{ ...td, textAlign: "right" }}>
                      <span style={{ color: "var(--rpc-text-primary)" }}>{r.worth_usd != null ? usd(r.worth_usd) : "—"}</span>
                      <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>
                        ask {r.low_ask != null ? usd(r.low_ask) : "—"}
                        <br />
                        sells {r.avg_sale != null ? usd(r.avg_sale) : "—"}
                      </div>
                    </td>
                    <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: 700 }}>{perTicketText(r) ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > SHOWN ? (
            <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className="rpc-mono" style={{ ...chip(false), marginTop: 12 }}>
              {all ? "Show fewer" : `Show all ${rows.length}`}
            </button>
          ) : null}
        </>
      )}
      <p style={{ marginTop: 14, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
        These are prices collectors paid. Your own shelf is personal and changes every day, so a Moment here may not be on it. Worth today is the
        lower of the lowest ask and the average of the last 10 sales, before marketplace fees. Trade Tickets cannot be sold. Packs are not
        listed: Top Shot does not publish which ones were bought. Data from NBA Top Shot.{" "}
        <Link href="/insights/trade-in-auctions" prefetch={false} style={{ color: "var(--rpc-red-text)" }}>Trade Ticket auctions →</Link>
      </p>
    </main>
  )
}
