// app/insights/pinnacle-burns/page.tsx
//
// PUBLIC INSIGHTS — Disney Pinnacle Burns (2026-12-24). Pins collectors have destroyed on chain, by day, finish and pin.
// Server-rendered; the read is lib/insights/pinnacle-burns.ts. A failed read renders the degraded notice, never "0
// burned". The chain does not say why a pin was burned, so the page does not either: it says when it started.

import Link from "next/link"
import ShowMoreRows from "@/components/ui/ShowMoreRows"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { EMPTY_BURNS, fetchPinnacleBurns } from "@/lib/insights/pinnacle-burns"
import { fmtBoardDay, fmtBoardUsd } from "@/lib/insights/pinnacle-board-format"
import { lockTimePT } from "@/lib/pinnacle/set-locks-view"

export const revalidate = 900
const READ_BUDGET_MS = 25_000

const mono: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }
const cell: React.CSSProperties = { ...mono, color: "var(--rpc-text-primary)", padding: "8px 10px", textAlign: "right", whiteSpace: "nowrap" }
const head: React.CSSProperties = { ...cell, fontWeight: 600, color: "var(--rpc-text-muted)" }
const card: React.CSSProperties = { background: "var(--rpc-surface)", border: "1px solid var(--rpc-border-subtle)", borderRadius: 8, padding: 14 }
const h2: React.CSSProperties = { margin: "0 0 8px", fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, textTransform: "uppercase", color: "var(--rpc-text-primary)" }
const n = (v: number) => v.toLocaleString("en-US")

/** "2026-12-23" → "Dec 23". The day is already Pacific; noon UTC keeps it that day in any zone. */
const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })

function Bars({ items, label }: { items: { key: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...items.map((x) => x.value))
  return (
    <ul aria-label={label} style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
      {items.map((x) => (
        <li key={x.key} style={{ display: "grid", gridTemplateColumns: "minmax(96px, 38%) 1fr auto", gap: 10, alignItems: "center", ...mono }}>
          <span style={{ color: "var(--rpc-text-primary)", overflowWrap: "anywhere" }}>{x.key}</span>
          <span aria-hidden style={{ height: 8, borderRadius: 2, background: "var(--rpc-red)", width: `${Math.max(1, (x.value / max) * 100)}%` }} />
          <span style={{ color: "var(--rpc-text-primary)" }}>{n(x.value)}</span>
        </li>
      ))}
    </ul>
  )
}

export default async function PinnacleBurnsPage() {
  const res = await fetchBoardForPage("Pinnacle burns", EMPTY_BURNS, (db) => fetchPinnacleBurns(db), READ_BUDGET_MS)
  const d = res.data
  const stats = [
    { label: "Pins burned", value: n(d.burned), note: d.first_burn_at ? `since ${fmtBoardDay(d.first_burn_at)}` : "" },
    { label: "Last 24 hours", value: d.burned_24h == null ? "—" : n(d.burned_24h), note: d.burned_24h == null ? "still reading the chain" : "" },
    { label: "Collectors", value: n(d.wallets), note: "wallets that burned a pin" },
    { label: "Value at today's FMV", value: fmtBoardUsd(d.fmv_usd), note: d.priced < d.burned ? `${n(d.burned - d.priced)} burned pins have no price and aren't included` : "" },
  ]
  return (
    <div style={{ maxWidth: 1080, margin: "0 auto", padding: "28px 18px 64px", display: "flex", flexDirection: "column", gap: 18 }}>
      <header style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: "0.22em", textTransform: "uppercase", color: "var(--rpc-red-text)" }}>RPC Insights · Public</span>
        <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 38, letterSpacing: "0.02em", color: "var(--rpc-text-primary)", textTransform: "uppercase", lineHeight: 1.05 }}>
          Disney Pinnacle Burns
        </h1>
        <p style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.55, maxWidth: 760 }}>
          Pins permanently destroyed since December 10, read from the Flow blockchain. They took off the week Disney
          Pinnacle announced The Forge, where a pin can be given up for Prisms. A burned pin is gone for good, so every
          one makes its design a little scarcer.
        </p>
        {res.ok && !d.caught_up && d.last_burn_at ? (
          <span role="status" style={{ ...mono, color: "var(--rpc-text-primary)" }}>
            Still reading the chain: burns up to {lockTimePT(d.last_burn_at)} are counted so far, so these totals will rise.
          </span>
        ) : null}
        {res.ok && d.read_at ? <span style={{ ...mono, fontSize: 11, color: "var(--rpc-text-muted)" }}>Read to {lockTimePT(d.read_at)}</span> : null}
      </header>

      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Pinnacle burns", res.ok)])} />

      {res.ok && d.burned > 0 ? (
        <>
          <dl style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12, margin: 0 }}>
            {stats.map((s) => (
              <div key={s.label} style={card}>
                <dt style={{ ...mono, fontSize: 11, color: "var(--rpc-text-muted)" }}>{s.label}</dt>
                <dd style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 28, color: "var(--rpc-text-primary)" }}>{s.value}</dd>
                {s.note ? <div style={{ ...mono, fontSize: 11 }}>{s.note}</div> : null}
              </div>
            ))}
          </dl>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))", gap: 14 }}>
            <section style={card}>
              <h2 style={h2}>By day</h2>
              <Bars label="Pins burned per day, Pacific time" items={d.days.map((x) => ({ key: dayLabel(x.day), value: x.burned }))} />
            </section>
            <section style={card}>
              <h2 style={h2}>By finish</h2>
              <Bars label="Pins burned per finish" items={d.finishes.slice(0, 10).map((x) => ({ key: x.finish, value: x.burned }))} />
            </section>
          </div>

          <section style={card}>
            <h2 style={h2}>Most burned pins</h2>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ ...head, textAlign: "left" }}>Pin</th>
                    <th scope="col" style={head}>Burned</th>
                    <th scope="col" style={head}>% of mint</th>
                    <th scope="col" style={head}>Minted</th>
                    <th scope="col" style={head}>FMV</th>
                    <th scope="col" style={head}>Lowest ask</th>
                  </tr>
                </thead>
                <ShowMoreRows initial={25} mobileOnly>
                  {d.rows.map((r) => (
                    <tr key={r.render_id} style={{ borderTop: "1px solid var(--rpc-border-subtle)" }}>
                      <td style={{ ...cell, textAlign: "left", whiteSpace: "normal", minWidth: 180 }}>
                        <Link prefetch={false} href={`/pinnacle/moment/${encodeURIComponent(r.render_id)}`} style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}>{r.name ?? r.render_id}</Link>
                        <div style={{ color: "var(--rpc-text-muted)", fontSize: 10, marginTop: 2 }}>{[r.variant, r.edition_type, r.set_name].filter(Boolean).join(" · ")}</div>
                      </td>
                      <td style={{ ...cell, fontWeight: 700 }}>{n(r.burned)}</td>
                      <td style={cell}>{r.pct_burned == null ? "—" : r.pct_burned < 0.1 ? "<0.1%" : `${r.pct_burned}%`}</td>
                      <td style={cell}>{r.minted == null ? "—" : n(r.minted)}</td>
                      <td style={cell}>{fmtBoardUsd(r.fmv_usd)}</td>
                      <td style={cell}>{r.floor_ask_usd == null ? "none listed" : fmtBoardUsd(r.floor_ask_usd)}</td>
                    </tr>
                  ))}
                </ShowMoreRows>
              </table>
            </div>
          </section>
        </>
      ) : res.ok ? (
        <p style={mono}>{d.caught_up ? "No burned pin has been read yet." : "Still reading the chain. The first counts will be here within the hour."}</p>
      ) : null}

      <footer style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)", lineHeight: 1.7 }}>
        <p style={{ margin: 0 }}>
          Method: every pin destroyed on the Pinnacle contract since December 10, 2026, read every 15 minutes. The
          blockchain records that a pin was burned, not why. Days are Pacific. Starter, Legendary and Genesis pins can&rsquo;t
          be recast in The Forge, by Disney Pinnacle&rsquo;s rules, and neither can locked pins. % of mint counts only the burns
          on this page, so a pin burned before December 10 may have fewer copies left than it suggests.
          {d.issuer_burned_all_time != null && d.issuer_counted_at
            ? ` Disney Pinnacle's own count of every pin ever burned was ${n(d.issuer_burned_all_time)} at ${lockTimePT(d.issuer_counted_at)}.`
            : ""}
        </p>
        <div style={{ marginTop: 12, display: "flex", gap: 16, flexWrap: "wrap" }}>
          <Link href="/insights" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>← All insights</Link>
          <Link href="/insights/pinnacle-squeeze" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>Pinnacle squeeze</Link>
          <a href="https://disneypinnacle.com/news/meet-the-forge" target="_blank" rel="noopener noreferrer" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>Meet The Forge ↗</a>
        </div>
      </footer>
    </div>
  )
}
