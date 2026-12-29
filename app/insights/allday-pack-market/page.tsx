// app/insights/allday-pack-market/page.tsx
//
// PUBLIC INSIGHTS — NFL All Day Pack Market (sealed-pack secondary resale).
//
// Server-rendered board: what a SEALED All Day pack actually trades for on the
// secondary market, vs its original retail price. Reads v_allday_pack_market
// (complete Dapper Studio Platform sale history, backfilling to AllDay's 2022
// genesis) directly via supabaseAdmin so the ranked rows are crawlable. Gated on
// n_sales >= 5 so the resale signal is stable.
//
// This is genuinely novel — Top Shot's own site never surfaces what an unopened
// pack resells for, or whether it trades above or below the price it dropped at.

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import Link from "next/link"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import {
  fetchPackMarketBuckets,
  num,
  type PackMarketBuckets,
  type PackMarketRow,
} from "@/lib/insights/pack-market-board"
import { usdSignFirst } from "@/lib/usd-format"
import { accentText } from "@/lib/accent-text"

export const revalidate = 600

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

// Row shape, ranking constants and the paged read all live in
// lib/insights/pack-market-board.ts, shared with the sibling board — see that
// file for why the two must not diverge. `num` is re-exported from there so
// the page and the ranking cannot disagree about what a numeric cell is.
type Buckets = PackMarketBuckets

async function fetchBuckets(): Promise<Buckets> {
  return fetchPackMarketBuckets("allday")
}

function fmtUsd(v: number | null): string {
  const neg = usdSignFirst(v, fmtUsd); if (neg !== null) return neg
  if (v == null) return "—"
  if (Math.abs(v) >= 100) return `$${Math.round(v).toLocaleString("en-US")}`
  return `$${v.toFixed(2)}`
}

function fmtCount(v: number | null): string {
  if (v == null) return "—"
  return Math.round(v).toLocaleString("en-US")
}

function fmtRatio(v: number | null): string {
  if (v == null) return "—"
  return `${v.toFixed(2)}×`
}

function freshnessLabel(iso: string | null): string {
  if (!iso) return "—"
  const then = new Date(iso).getTime()
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000))
  if (mins < 1) return "just now"
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.round(hrs / 24)}d ago`
}

const cardStyle: React.CSSProperties = {
  background: "var(--rpc-surface)",
  border: "1px solid var(--rpc-border-subtle)",
  borderRadius: 8,
  padding: 18,
}

function MarketTable({ rows, accent, showRatio }: { rows: PackMarketRow[]; accent: string; showRatio: boolean }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
        <thead>
          <tr style={{ color: "var(--rpc-text-muted)", textAlign: "left" }}>
            <th scope="col" style={{ padding: "6px 10px", fontWeight: 600 }}>Pack</th>
            <th scope="col" style={{ padding: "6px 10px", fontWeight: 600, textAlign: "right" }}>Retail</th>
            <th scope="col" style={{ padding: "6px 10px", fontWeight: 600, textAlign: "right" }}>Median 90d</th>
            <th scope="col" style={{ padding: "6px 10px", fontWeight: 600, textAlign: "right" }}>Last</th>
            {showRatio ? (
              <th scope="col" style={{ padding: "6px 10px", fontWeight: 600, textAlign: "right" }}>vs retail</th>
            ) : null}
            <th scope="col" style={{ padding: "6px 10px", fontWeight: 600, textAlign: "right" }}>Sales 90d</th>
            <th scope="col" style={{ padding: "6px 10px", fontWeight: 600, textAlign: "right" }}>Sales all time</th>
            <th scope="col" style={{ padding: "6px 10px", fontWeight: 600, textAlign: "right" }}>Opened</th>
          </tr>
        </thead>
        <ShowMoreRows initial={25} mobileOnly>
          {rows.map((r) => {
            const opened = num(r.opened_pct)
            return (
              <tr key={r.dist_id} style={{ borderTop: "1px solid var(--rpc-border-subtle)" }}>
                <td style={{ padding: "8px 10px" }}>
                  <Link prefetch={false}
                    href={`/nfl-all-day/pack/dist/${encodeURIComponent(r.dist_id)}`}
                    style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}
                  >
                    {r.title ?? `Dist ${r.dist_id}`}
                  </Link>
                </td>
                <td style={{ padding: "8px 10px", textAlign: "right", color: "var(--rpc-text-secondary)" }}>{fmtUsd(num(r.retail_price))}</td>
                <td style={{ padding: "8px 10px", textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: 700 }}>{fmtUsd(num(r.median_price_90d))}</td>
                <td style={{ padding: "8px 10px", textAlign: "right", color: "var(--rpc-text-secondary)" }}>{fmtUsd(num(r.last_sale_price))}</td>
                {showRatio ? (
                  <td style={{ padding: "8px 10px", textAlign: "right", color: accentText(accent), fontWeight: 700 }}>{fmtRatio(num(r.secondary_vs_retail_ratio))}</td>
                ) : null}
                <td style={{ padding: "8px 10px", textAlign: "right", color: "var(--rpc-text-secondary)" }}>{fmtCount(num(r.n_sales_90d))}</td>
                <td style={{ padding: "8px 10px", textAlign: "right", color: "var(--rpc-text-secondary)" }}>{fmtCount(num(r.n_sales))}</td>
                <td style={{ padding: "8px 10px", textAlign: "right", color: "var(--rpc-text-muted)" }}>{opened != null ? `${opened.toFixed(opened >= 10 ? 0 : 1)}%` : "—"}</td>
              </tr>
            )
          })}
        </ShowMoreRows>
      </table>
    </div>
  )
}

function Bucket({
  title,
  blurb,
  rows,
  accent,
  showRatio,
}: {
  title: string
  blurb: string
  rows: PackMarketRow[]
  accent: string
  showRatio: boolean
}) {
  if (rows.length === 0) return null
  return (
    <section style={cardStyle}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 4 }}>
        <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.05em", color: "var(--rpc-text-primary)", textTransform: "uppercase" }}>
          {title}
        </h2>
        <span style={{ width: 8, height: 8, borderRadius: "50%", background: accent, display: "inline-block" }} aria-hidden="true" />
      </div>
      <p style={{ margin: "0 0 12px", fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>{blurb}</p>
      <MarketTable rows={rows} accent={accent} showRatio={showRatio} />
    </section>
  )
}

export default async function AllDayPackMarketPage() {
  const { discount, premium, mostTraded, qualifying, lastSaleAt, ok } = await fetchBuckets()
  const hasData = discount.length + premium.length + mostTraded.length > 0

  return (
    <div style={{ maxWidth: 980, margin: "0 auto", padding: "28px 18px 64px", display: "flex", flexDirection: "column", gap: 16 }}>
      {/* ── Hero ──────────────────────────────────────────────────────────── */}
      <header style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: "0.22em", textTransform: "uppercase", color: "var(--rpc-red-text)" }}>
          RPC Insights · Public
        </span>
        <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 38, letterSpacing: "0.02em", color: "var(--rpc-text-primary)", textTransform: "uppercase", lineHeight: 1.05 }}>
          All Day Pack Market
        </h1>
        <p style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.55, maxWidth: 720 }}>
          What a <strong>sealed</strong> NFL All Day pack actually trades for — and whether it resells above or below the
          price it dropped at. We roll up the complete on-chain secondary sale history of sealed packs and rank them by
          discount-to-retail, resale premium, and trading volume. Only packs with 5+ secondary sales
          qualify, and a pack is compared with retail only when 3 or more sold in the last 90 days.
        </p>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--rpc-text-muted)", border: "1px solid var(--rpc-border)", borderRadius: 999, padding: "3px 10px" }}>
            ● Last sale {freshnessLabel(lastSaleAt)}
          </span>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
            {ok ? `${qualifying} qualifying dist${qualifying === 1 ? "" : "s"}` : "qualifying dists unavailable"}
          </span>
        </div>
      </header>

      <DegradedDataNotice summary={summarizeDegraded([boardStatus("All Day pack market", ok)])} />

      {hasData ? (
        <>
          <Bucket
            title="Trading below retail"
            blurb="Sealed packs reselling for the biggest discount to their original drop price — most All Day packs settle below retail once the drop hype fades."
            rows={discount}
            accent="rgb(252,211,77)"
            showRatio
          />
          <Bucket
            title="Trading above retail"
            blurb="The rare packs the market pays a premium for — sealed resale above the original drop price, usually low-supply or chase-heavy pools."
            rows={premium}
            accent="rgb(110,231,183)"
            showRatio
          />
          <Bucket
            title="Most traded"
            blurb="The most liquid sealed-pack markets by total secondary sales, all time. A dash means none sold in the last 90 days."
            rows={mostTraded}
            accent="var(--rpc-text-primary)"
            showRatio={false}
          />
        </>
      ) : ok ? (
        <section style={cardStyle}>
          <p style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }}>
            Still gathering sales. The complete sealed-pack sale history is backfilling to NFL All Day&rsquo;s 2022 genesis —
            packs appear here once we&rsquo;ve recorded 5+ secondary sales. Check back shortly.
          </p>
          <p style={{ margin: "12px 0 0", fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.6 }}>
            In the meantime, see the{" "}
            <Link href="/insights/allday-pack-reality" style={{ color: "var(--rpc-red-text)", textDecoration: "none" }}>
              All Day Pack Reality board
            </Link>{" "}
            for what opened packs actually pull.
          </p>
        </section>
      ) : null}

      {/* ── Methodology / footer ──────────────────────────────────────────── */}
      <footer style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)", lineHeight: 1.7 }}>
        <p style={{ margin: 0 }}>
          Method: secondary resale of <strong>sealed</strong> packs only, from the complete on-chain sale
          history via <code>v_allday_pack_market</code>. Median 90d is the trailing-90-day median secondary price; vs
          retail = median 90d ÷ the pack&rsquo;s original drop price, from 3 or more sales (reward/airdrop packs with $0 retail have no ratio and
          appear only under Most traded). Prices in USD. Opened % is the authoritative complete depletion across
          all minted packs.
        </p>
        <div style={{ marginTop: 12, display: "flex", gap: 16, flexWrap: "wrap" }}>
          <Link href="/insights" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>
            ← All insights
          </Link>
          <a
            href={`https://twitter.com/intent/tweet?text=${encodeURIComponent("NFL All Day Pack Market — what sealed packs actually resell for, above or below retail.")}&url=${encodeURIComponent(`${SITE_URL}/insights/allday-pack-market`)}`}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}
          >
            Share on X
          </a>
        </div>
      </footer>
    </div>
  )
}
