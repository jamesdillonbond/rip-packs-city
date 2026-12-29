"use client"

// app/insights/gacha/GachaClient.tsx
//
// The on-chain gacha returns board (Courtyard first). Renders the server-built board as-is: per closed Monday week and
// per price point — Cards pulled, USDC paid, share sold back within 7 days, USDC paid back, return %.
//
// ⛔ Required on this page (docs/strategy/features/gacha-and-vaulted-cards.md, approved by Trevor 2026-12-14), pinned by
// __tests__/component-GachaClient.test.tsx — do not reword lines a–d:
//   a. not-affiliated line · b. past-results / not-odds line near the headline · c. 18+ note + 1-800-GAMBLER line ·
//   d. "Public blockchain records, queried with Dune" · e. Courtyard by plain name only, no logo/images ·
//   f. "Report an error" → the existing /help contact section · g. no wallet addresses or transaction hashes.
// No ranking or "best pack" words, no referral links, no promotion of pulls, no pricing confidence. Units are "Cards".

import Link from "next/link"
import ShowMoreRows from "@/components/ui/ShowMoreRows"
import type { CSSProperties } from "react"
import { MIN_PRICE_CARDS, PRICE_TABLE_WEEKS, type GachaBoard, type GachaWeek } from "@/lib/insights/gacha-onchain-board"

export const LINE_NOT_AFFILIATED = "Rip Packs City is not affiliated with, endorsed by or sponsored by Courtyard."
export const LINE_PAST_RESULTS =
  "These are past results from public records. They are not odds, not a prediction for any pull, and not financial or gambling advice."
export const LINE_GAMBLER = "If buying packs stops being fun, call 1-800-GAMBLER."
export const LINE_SOURCE = "Public blockchain records, queried with Dune"

function fmtUsd(v: number | null | undefined): string {
  if (v == null) return "—"
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`
  if (v >= 1_000) return `$${Math.round(v).toLocaleString("en-US")}`
  return `$${v.toFixed(2)}`
}
function fmtPrice(v: number): string {
  return Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`
}
function fmtPct(v: number | null | undefined): string {
  return v == null ? "—" : `${(v * 100).toFixed(1)}%`
}
function fmtInt(v: number): string {
  return v.toLocaleString("en-US")
}
/** "Dec 1 – Dec 7" for a Monday week (dates are UTC calendar days, the chain's day boundary). */
export function weekLabel(weekStart: string): string {
  const d = new Date(`${weekStart}T00:00:00Z`)
  const e = new Date(d.getTime() + 6 * 86_400_000)
  const f = (x: Date) => x.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" })
  return `${f(d)} – ${f(e)}`
}
function dayLabel(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" })
}
function fmtPt(iso: string | null): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT"
}

export default function GachaClient({ board, failed = false }: { board: GachaBoard; failed?: boolean }) {
  const latest = board.latestComplete
  return (
    <main style={{ maxWidth: 1080, margin: "0 auto", padding: "32px 16px 80px" }}>
      <header style={{ marginBottom: 16 }}>
        <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>
          PUBLIC RECORDS · COURTYARD
        </div>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(28px, 5vw, 44px)", letterSpacing: "0.5px", textTransform: "uppercase", margin: "6px 0 10px", lineHeight: 1.02 }}>
          Courtyard Pull Returns
        </h1>
        <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 760, fontSize: 15, lineHeight: 1.5, margin: "0 0 10px" }}>
          Courtyard sells random pulls of graded cards it holds in a vault, and offers to buy each one back. This board
          adds up, from public Polygon records, what pulls paid in USDC cost and how much USDC came back to the people who
          sold their Cards back within 7 days.
        </p>
        <p data-testid="gacha-past-results" style={{ fontSize: 13, color: "var(--rpc-text-primary)", fontWeight: 600, maxWidth: 760, margin: 0 }}>
          {LINE_PAST_RESULTS}
        </p>
      </header>

      {failed ? (
        <p role="status" style={{ padding: 24, textAlign: "center", color: "var(--rpc-text-muted)", border: "1px solid var(--rpc-border)", borderRadius: 12 }}>
          Couldn&apos;t load the records just now. This says nothing about the pulls themselves.
        </p>
      ) : latest ? (
        <section aria-label="Latest closed week" style={{ display: "flex", flexWrap: "wrap", gap: 12, marginBottom: 24 }}>
          <Stat label={`Paid back within 7 days, ${weekLabel(latest.week_start)}`} value={fmtPct(latest.return_pct)} note="of the USDC paid for those pulls" accent />
          <Stat label="Cards pulled" value={fmtInt(latest.cards_pulled)} note="pack-contract pulls paid in USDC" />
          <Stat label="USDC paid" value={fmtUsd(latest.usdc_paid)} note={`${fmtUsd(latest.usdc_back_7d)} came back`} />
          <Stat label="Cards sold back within 7 days" value={fmtPct(latest.sold_back_share)} note={`${fmtInt(latest.cards_sold_back_7d)} Cards`} />
        </section>
      ) : (
        <p role="status" style={{ padding: 24, textAlign: "center", color: "var(--rpc-text-muted)", border: "1px solid var(--rpc-border)", borderRadius: 12 }}>
          No closed week of public records is loaded yet.
        </p>
      )}

      {!failed && board.weeks.length > 0 ? (
        <section aria-labelledby="gacha-weeks-h" style={{ marginBottom: 28 }}>
          <h2 id="gacha-weeks-h" style={h2}>By week</h2>
          <p style={sub}>Pull dates in UTC, Monday to Sunday. A week still filling in is marked; its return is not the headline.{board.lastPullDate ? ` Loaded through ${dayLabel(board.lastPullDate)}.` : ""}</p>
          <div style={{ overflowX: "auto" }}>
            <table style={table}>
              <thead>
                <tr style={thead}>
                  <th scope="col" style={th}>Week</th>
                  <th scope="col" style={thR}>Cards pulled</th>
                  <th scope="col" style={thR}>USDC paid</th>
                  <th scope="col" style={thR}>Sold back in 7 days</th>
                  <th scope="col" style={thR}>USDC back</th>
                  <th scope="col" style={thR}>Return</th>
                  <th scope="col" style={thR}>Not counted: relayer / $0 on-chain</th>
                </tr>
              </thead>
              <ShowMoreRows initial={8} mobileOnly>
                {board.weeks.map((w) => (
                  <WeekRow key={w.week_start} w={w} />
                ))}
              </ShowMoreRows>
            </table>
          </div>
        </section>
      ) : null}

      {!failed && board.prices.length > 0 ? (
        <section aria-labelledby="gacha-prices-h" style={{ marginBottom: 28 }}>
          <h2 id="gacha-prices-h" style={h2}>By price point</h2>
          <p style={sub}>
            The latest {board.priceWeeks.length === 1 ? "closed week" : `${board.priceWeeks.length} closed weeks`}
            {board.priceWeeks.length < PRICE_TABLE_WEEKS ? " loaded so far" : ""}. Price per pull is an estimate: the USDC in a
            transaction divided by the Cards it minted. Sorted by price; odd prices from multi-Card or discounted transactions are grouped at the end.
          </p>
          <div style={{ overflowX: "auto" }}>
            <table style={table}>
              <thead>
                <tr style={thead}>
                  <th scope="col" style={th}>Price (est.)</th>
                  <th scope="col" style={thR}>Cards pulled</th>
                  <th scope="col" style={thR}>USDC paid</th>
                  <th scope="col" style={thR}>Sold back in 7 days</th>
                  <th scope="col" style={thR}>USDC back</th>
                  <th scope="col" style={thR}>Return</th>
                </tr>
              </thead>
              <ShowMoreRows initial={10} mobileOnly>
                {board.prices.map((p) => (
                  <tr key={p.price_usd} style={rowStyle}>
                    <td style={{ ...td, fontWeight: 700, color: "var(--rpc-text-primary)" }}>{fmtPrice(p.price_usd)}</td>
                    <td style={tdR}>{fmtInt(p.cards_pulled)}</td>
                    <td style={tdR}>{fmtUsd(p.usdc_paid)}</td>
                    <td style={tdR}>{fmtPct(p.sold_back_share)}</td>
                    <td style={tdR}>{fmtUsd(p.usdc_back_7d)}</td>
                    <td style={{ ...tdR, fontWeight: 700, color: "var(--rpc-text-primary)" }}>{fmtPct(p.return_pct)}</td>
                  </tr>
                ))}
              </ShowMoreRows>
              {board.priceOther ? (
                <tfoot>
                  <tr style={rowStyle}>
                    <td style={{ ...td, color: "var(--rpc-text-secondary)" }}>
                      Other prices
                      <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>
                        {board.priceOther.points} price point{board.priceOther.points === 1 ? "" : "s"} under {MIN_PRICE_CARDS} Cards each
                      </div>
                    </td>
                    <td style={tdR}>{fmtInt(board.priceOther.cards_pulled)}</td>
                    <td style={tdR}>{fmtUsd(board.priceOther.usdc_paid)}</td>
                    <td style={tdR}>{fmtPct(board.priceOther.sold_back_share)}</td>
                    <td style={tdR}>{fmtUsd(board.priceOther.usdc_back_7d)}</td>
                    <td style={{ ...tdR, fontWeight: 700, color: "var(--rpc-text-primary)" }}>{fmtPct(board.priceOther.return_pct)}</td>
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="gacha-method-h" style={{ borderTop: "1px solid var(--rpc-border)", paddingTop: 20, maxWidth: 820 }}>
        <h2 id="gacha-method-h" style={h2}>What this counts</h2>
        <ul style={{ color: "var(--rpc-text-secondary)", fontSize: 13, lineHeight: 1.6, paddingLeft: 18, margin: 0 }}>
          <li>Only public Polygon records. Courtyard pack-contract pulls paid in USDC on-chain, with the payment in the same transaction as the new Card.</li>
          <li>Pack pulls with $0 in USDC on-chain (mostly free promotional pulls; a few may be paid some other way), and pulls through Courtyard&apos;s relayer path (whose payments are only partly on-chain), are not in any return figure. Their Cards are counted separately.</li>
          <li>Sold back means the same Card went back to Courtyard through its buyback by the seventh day after the pull date (UTC days); USDC back is what the seller received in that transaction, split evenly across the Cards in it.</li>
          <li>Selling back is optional. A kept Card counts as $0 back, so the return understates what people who keep their Cards hold.</li>
          <li>A pull date is added once its 7-day window has closed, so the newest week shown ends at least 8 days ago.</li>
          <li>The board starts with the week of Nov 2, 2026: before late October, Courtyard&apos;s buybacks did not run through the route these records follow.</li>
        </ul>
      </section>

      <footer style={{ marginTop: 22, fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.6, maxWidth: 820 }}>
        <p style={{ margin: "0 0 6px" }}>
          Source: {LINE_SOURCE}. Totals only. Updated {fmtPt(failed ? null : board.computedAt)}.
        </p>
        <p style={{ margin: "0 0 6px" }}>{LINE_NOT_AFFILIATED}</p>
        <p style={{ margin: "0 0 6px" }}>
          For adults 18 and over. {LINE_GAMBLER}
        </p>
        <p style={{ margin: 0 }}>
          <Link href="/help#contact-h" style={{ color: "var(--rpc-text-primary)", textDecoration: "underline", textDecorationColor: "var(--rpc-red)" }}>
            Report an error
          </Link>
        </p>
      </footer>
    </main>
  )
}

function WeekRow({ w }: { w: GachaWeek }) {
  return (
    <tr style={rowStyle}>
      <td style={{ ...td, color: "var(--rpc-text-primary)" }}>
        {weekLabel(w.week_start)}
        {w.complete ? null : <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{w.days} of 7 days loaded</div>}
      </td>
      <td style={tdR}>{fmtInt(w.cards_pulled)}</td>
      <td style={tdR}>{fmtUsd(w.usdc_paid)}</td>
      <td style={tdR}>{fmtPct(w.sold_back_share)}</td>
      <td style={tdR}>{fmtUsd(w.usdc_back_7d)}</td>
      <td style={{ ...tdR, fontWeight: 700, color: "var(--rpc-text-primary)" }}>{fmtPct(w.return_pct)}</td>
      <td style={{ ...tdR, color: "var(--rpc-text-muted)" }}>
        {fmtInt(w.relayer_cards)} / {fmtInt(w.unpaid_cards)}
      </td>
    </tr>
  )
}

function Stat({ label, value, note, accent = false }: { label: string; value: string; note: string; accent?: boolean }) {
  return (
    <div style={{ flex: "1 1 200px", border: "1px solid var(--rpc-border)", borderRadius: 12, padding: "12px 14px" }}>
      <div style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>{label}</div>
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 28, color: accent ? "var(--rpc-red-text)" : "var(--rpc-text-primary)", lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>{note}</div>
    </div>
  )
}

const h2: CSSProperties = { fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, textTransform: "uppercase", margin: "0 0 6px" }
const sub: CSSProperties = { fontSize: 12, color: "var(--rpc-text-muted)", margin: "0 0 10px", maxWidth: 760 }
const table: CSSProperties = { width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }
const thead: CSSProperties = { textAlign: "left", color: "var(--rpc-text-muted)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em" }
const th: CSSProperties = { padding: "8px 10px", fontWeight: 600 }
const thR: CSSProperties = { ...th, textAlign: "right" }
const td: CSSProperties = { padding: "10px" }
const tdR: CSSProperties = { ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }
const rowStyle: CSSProperties = { borderTop: "1px solid var(--rpc-border)" }
