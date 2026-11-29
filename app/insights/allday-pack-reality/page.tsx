// app/insights/allday-pack-reality/page.tsx
//
// PUBLIC INSIGHTS — NFL All Day Pack Reality (model vs realized pulls).
//
// Server-rendered honesty board: "the model says $X, packs actually pull $Y."
// Reads v_allday_pack_realized_ev (the AllDay sibling of the TS realized-EV
// view) directly via supabaseAdmin so the ranked rows are crawlable. Gated on
// n_opens >= 5 with low-confidence (stale-FMV) dists excluded, matching the
// /api/public/insights/allday-pack-reality endpoint.
//
// The view is sparse today — it populates as resolve-allday-pack-dist
// attributes opened packs to PAID distributions. Until a paid dist clears the
// open threshold the board renders an honest "still gathering" empty state.

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import Link from "next/link"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import {
  fetchPackRealityBuckets,
  num,
  type PackRealityBuckets,
  type PackRealityRow,
} from "@/lib/insights/pack-reality-board"
import { usdSignFirst } from "@/lib/usd-format"
import { accentText } from "@/lib/accent-text"

export const revalidate = 600

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

// Row shape, every threshold, and the paged read live in
// lib/insights/pack-reality-board.ts — see that file for why the three buckets
// are deliberately asymmetric. `num` comes from there too, so the page and the
// ranking cannot disagree about what a numeric cell is.
type Buckets = PackRealityBuckets

async function fetchBuckets(): Promise<Buckets> {
  return fetchPackRealityBuckets()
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

function freshnessLabel(iso: string): string {
  const then = new Date(iso).getTime()
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000))
  if (mins < 1) return "just now"
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.round(mins / 60)
  return `${hrs}h ago`
}

const cardStyle: React.CSSProperties = {
  background: "var(--rpc-surface)",
  border: "1px solid var(--rpc-border-subtle)",
  borderRadius: 8,
  padding: 18,
}

function RealizedTable({ rows, accent }: { rows: PackRealityRow[]; accent: string }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
        <thead>
          <tr style={{ color: "var(--rpc-text-muted)", textAlign: "left" }}>
            <th scope="col" style={{ padding: "6px 10px", fontWeight: 600 }}>Pack</th>
            <th scope="col" style={{ padding: "6px 10px", fontWeight: 600, textAlign: "right" }}>Model EV</th>
            <th scope="col" style={{ padding: "6px 10px", fontWeight: 600, textAlign: "right" }}>Realized avg</th>
            <th scope="col" style={{ padding: "6px 10px", fontWeight: 600, textAlign: "right" }}>Median</th>
            <th scope="col" style={{ padding: "6px 10px", fontWeight: 600, textAlign: "right" }}>Ratio</th>
            <th scope="col" style={{ padding: "6px 10px", fontWeight: 600, textAlign: "right" }}>Opens · valued</th>
          </tr>
        </thead>
        <ShowMoreRows initial={25} mobileOnly>
          {rows.map((r) => {
            const ratio = num(r.realized_to_modeled_ratio)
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
                <td style={{ padding: "8px 10px", textAlign: "right", color: "var(--rpc-text-secondary)" }}>{fmtUsd(num(r.modeled_gross_ev))}</td>
                <td style={{ padding: "8px 10px", textAlign: "right", color: accentText(accent), fontWeight: 700 }}>{fmtUsd(num(r.realized_mean))}</td>
                <td style={{ padding: "8px 10px", textAlign: "right", color: "var(--rpc-text-secondary)" }}>{fmtUsd(num(r.realized_median))}</td>
                <td style={{ padding: "8px 10px", textAlign: "right", color: accentText(accent) }}>{ratio != null ? `${ratio.toFixed(2)}×` : "—"}</td>
                <td style={{ padding: "8px 10px", textAlign: "right", color: "var(--rpc-text-secondary)" }}>{fmtCount(num(r.n_opens))} · {fmtCount(num(r.n_valued))}</td>
              </tr>
            )
          })}
        </ShowMoreRows>
      </table>
    </div>
  )
}

function Bucket({ title, blurb, rows, accent }: { title: string; blurb: string; rows: PackRealityRow[]; accent: string }) {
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
      <RealizedTable rows={rows} accent={accent} />
    </section>
  )
}

export default async function AllDayPackRealityPage() {
  const { over, under, onModel, qualifying, fetchedAt, ok } = await fetchBuckets()
  const hasData = over.length + under.length + onModel.length > 0

  return (
    <div style={{ maxWidth: 980, margin: "0 auto", padding: "28px 18px 64px", display: "flex", flexDirection: "column", gap: 16 }}>
      {/* ── Hero ──────────────────────────────────────────────────────────── */}
      <header style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: "0.22em", textTransform: "uppercase", color: "var(--rpc-red-text)" }}>
          RPC Insights · Public
        </span>
        <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 38, letterSpacing: "0.02em", color: "var(--rpc-text-primary)", textTransform: "uppercase", lineHeight: 1.05 }}>
          All Day Pack Reality
        </h1>
        <p style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.55, maxWidth: 720 }}>
          The model says one number — opened packs pull another. We compare each NFL All Day pack&rsquo;s odds-corrected
          expected value against the value its packs <strong>actually delivered</strong>, resolved on-chain from real
          opens. Thin and stale-FMV dists are excluded; only packs with 5+ observed opens qualify.
        </p>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--rpc-text-muted)", border: "1px solid var(--rpc-border)", borderRadius: 999, padding: "3px 10px" }}>
            ● Updated {freshnessLabel(fetchedAt)}
          </span>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
            {ok ? `${qualifying} qualifying dist${qualifying === 1 ? "" : "s"}` : "qualifying dists unavailable"}
          </span>
        </div>
      </header>

      <DegradedDataNotice summary={summarizeDegraded([boardStatus("All Day pack reality", ok)])} />

      {hasData ? (
        <>
          <Bucket
            title="Model over-values"
            blurb="The corrected model expected more than these packs actually pulled — buyer beware, the headline EV runs hot."
            rows={over}
            accent="rgb(248,113,113)"
          />
          <Bucket
            title="Model under-values"
            blurb="These packs out-pulled their modeled EV — the model was conservative on what came out."
            rows={under}
            accent="rgb(110,231,183)"
          />
          <Bucket
            title="Model tracks reality"
            blurb="Modeled EV and realized pulls line up within a quarter — the EV here is trustworthy."
            rows={onModel}
            accent="var(--rpc-text-primary)"
          />
        </>
      ) : ok ? (
        <section style={cardStyle}>
          <p style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }}>
            Still gathering opens. NFL All Day primary pack sales have ended, so this reality-check fills in as opened
            secondary packs get attributed to their paid distribution. Once a paid pack clears 5 observed opens it
            appears here with its model-vs-reality verdict.
          </p>
          <p style={{ margin: "12px 0 0", fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.6 }}>
            In the meantime, see the{" "}
            <Link href="/insights/pack-reality" style={{ color: "var(--rpc-red-text)", textDecoration: "none" }}>
              Top Shot Pack Reality board
            </Link>{" "}
            for the same audit on a fully-attributed collection.
          </p>
        </section>
      ) : null}

      {/* ── Methodology / footer ──────────────────────────────────────────── */}
      <footer style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)", lineHeight: 1.7 }}>
        <p style={{ margin: 0 }}>
          Method: modeled EV is the odds/median-corrected value from <code>v_allday_pack_info</code> (tiers valued by
          median FMV, weighted by published pack odds or circulation share). Realized value is the on-chain pull value of
          opened packs attributed to each distribution. Ratio = realized mean ÷ modeled EV. Realized value rides on
          AllDay FMV, which is thin — stale-FMV dists are excluded from this board.
        </p>
        <div style={{ marginTop: 12, display: "flex", gap: 16, flexWrap: "wrap" }}>
          <Link href="/insights" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>
            ← All insights
          </Link>
          <a
            href={`https://twitter.com/intent/tweet?text=${encodeURIComponent("NFL All Day Pack Reality — what the model says vs what packs actually pull.")}&url=${encodeURIComponent(`${SITE_URL}/insights/allday-pack-reality`)}`}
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
