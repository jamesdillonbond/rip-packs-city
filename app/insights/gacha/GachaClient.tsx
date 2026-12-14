"use client"

// app/insights/gacha/GachaClient.tsx
//
// Client interactivity for /insights/gacha. Renders the server's initialRows (every live Courtyard machine) at once for
// crawlers, then sorts and filters them locally. "Odds" opens one machine's published odds bands and the showcase cards
// it lists (and the ones that left it this week) from /api/public/insights/gacha?machine=…. `?category=` / `?machine=`
// in the page URL pre-select either.
//
// Every figure is the platform's own (price, stated value, buyback ratio, odds, pulls, card values — labelled as
// Courtyard's) or plain arithmetic on them (sell-back return, the EV range the bands allow, the chance a pull is worth
// the price, spend). No RPC FMV and no confidence. A failed read is a banner, never "no machines".

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import {
  sortGachaRows,
  summarizeGacha,
  type GachaMachineDetail,
  type GachaRow,
  type GachaSort,
} from "@/lib/insights/gacha-board"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"

function fmtUsd(n: number | null | undefined): string {
  if (n == null) return "—"
  const v = Number(n)
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(v >= 10_000_000 ? 0 : 1)}M`
  if (v >= 100) return `$${Math.round(v).toLocaleString("en-US")}`
  return `$${v.toFixed(2)}`
}
function fmtPct(n: number | null | undefined, digits = 0): string {
  if (n == null) return "—"
  return `${(Number(n) * 100).toFixed(digits)}%`
}
function fmtChance(lo: number | null, hi: number | null): string {
  if (hi == null) return "—"
  if (lo == null || Math.abs(hi - lo) < 0.05) return `${Math.round(hi)}%`
  return `${Math.round(lo)}–${Math.round(hi)}%`
}
function fmtPt(iso: string | null): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT"
}

const SORTS: { key: GachaSort; label: string; blurb: string }[] = [
  { key: "sellback", label: "Best sell-back", blurb: "Packs that give back the most, on average, if you sell every pull straight back to Courtyard." },
  { key: "chance", label: "Best shot at the price", blurb: "Packs where Courtyard's own odds give the biggest chance that a pull is worth at least what you paid." },
  { key: "pulls", label: "Most ripped today", blurb: "Packs with the most pulls in the last 24 hours, by Courtyard's count." },
  { key: "price", label: "Cheapest", blurb: "Packs by price, cheapest first." },
]

type DetailState = { kind: "idle" } | { kind: "loading"; id: string } | { kind: "error"; id: string } | { kind: "ok"; d: GachaMachineDetail }

export default function GachaClient({
  initialRows,
  initialFailed = false,
  initialFetchedAt,
}: {
  initialRows: GachaRow[]
  /** TRUE when the SERVER read failed, so `initialRows`'s `[]` is an absence of data, not "no machines". */
  initialFailed?: boolean
  /** `null` when the server read FAILED — the stamp then renders "—", never a clock. */
  initialFetchedAt: string | null
}) {
  const [sort, setSort] = useState<GachaSort>("sellback")
  const [category, setCategory] = useState<string>("all")
  const [detail, setDetail] = useState<DetailState>({ kind: "idle" })
  const detailRef = useRef<HTMLElement | null>(null)

  const categories = useMemo(() => {
    const m = new Map<string, string>()
    for (const r of initialRows) if (r.category) m.set(r.category, r.category_title ?? r.category)
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [initialRows])

  const shown = useMemo(() => {
    const f = category === "all" ? initialRows : initialRows.filter((r) => r.category === category)
    return sortGachaRows(f, sort)
  }, [initialRows, category, sort])
  const summary = useMemo(() => summarizeGacha(initialRows), [initialRows])
  const buyback = useMemo(() => initialRows.find((r) => r.buyback_ratio != null)?.buyback_ratio ?? null, [initialRows])

  function openMachine(id: string) {
    setDetail({ kind: "loading", id })
    fetchJson<{ machine?: GachaMachineDetail }>(`/api/public/insights/gacha?machine=${encodeURIComponent(id)}`).then((res) => {
      const m = res.json?.machine
      if (!res.ok || !m || !m.row) return setDetail({ kind: "error", id })
      setDetail({ kind: "ok", d: m })
      requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }))
    })
  }

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    const c = sp.get("category")?.trim().toLowerCase() ?? ""
    const m = sp.get("machine")?.trim() ?? ""
    const t = setTimeout(() => {
      if (c && initialRows.some((r) => r.category === c)) setCategory(c)
      if (m) openMachine(m)
    }, 0)
    return () => clearTimeout(t)
    // mount only: the URL is read once, by design
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const sortBlurb = SORTS.find((s) => s.key === sort)?.blurb ?? ""

  return (
    <main style={{ maxWidth: 1080, margin: "0 auto", padding: "32px 16px 80px" }}>
      <header style={{ marginBottom: 20 }}>
        <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>
          SURFACE · LIVE
        </div>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(28px, 5vw, 44px)", letterSpacing: "0.5px", textTransform: "uppercase", margin: "6px 0 10px", lineHeight: 1.02 }}>
          Gacha Pack Odds &amp; Real Returns
        </h1>
        <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 760, fontSize: 15, lineHeight: 1.5 }}>
          Courtyard sells random pulls of real graded cards held in its vault, and offers to buy every pull straight back.
          Most rippers take that offer. This board puts Courtyard&apos;s own numbers side by side for every pack it sells &mdash; the price,
          the value Courtyard says a pull is worth, its odds &mdash; and works out what you actually get back if you sell your pulls back.
        </p>
      </header>

      {!initialFailed && summary.machines > 0 ? (
        <section aria-label="Summary" style={{ display: "flex", flexWrap: "wrap", gap: 12, marginBottom: 20 }}>
          <Stat label="Sell every pull back, you get back" value={summary.sellbackMin != null && summary.sellbackMax != null ? `${fmtPct(summary.sellbackMin)}–${fmtPct(summary.sellbackMax)}` : "—"} note="of what you paid, on average" accent />
          <Stat label="Courtyard says a pull is worth" value={summary.statedMin != null && summary.statedMax != null ? `${fmtPct(summary.statedMin)}–${fmtPct(summary.statedMax)}` : "—"} note="of the price, by its own figures" />
          <Stat label="Spent on these packs" value={fmtUsd(summary.spend24h)} note={`last 24 h · ${fmtUsd(summary.spend30d)} in 30 days`} />
          <Stat label="Packs tracked" value={summary.machines.toLocaleString("en-US")} note="Courtyard vending machines" />
        </section>
      ) : null}

      <div role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} aria-label="Sort" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        {SORTS.map((s) => (
          <button key={s.key} role="tab" aria-selected={sort === s.key} onClick={() => setSort(s.key)} className="rpc-mono" style={chipBtn(sort === s.key)}>
            {s.label}
          </button>
        ))}
      </div>
      {categories.length > 1 ? (
        <div role="group" aria-label="Category" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8, alignItems: "center" }}>
          <span style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>Category</span>
          <button type="button" aria-pressed={category === "all"} onClick={() => setCategory("all")} className="rpc-mono" style={chipBtn(category === "all")}>
            All
          </button>
          {categories.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={category === id} onClick={() => setCategory(id)} className="rpc-mono" style={chipBtn(category === id)}>
              {label}
            </button>
          ))}
        </div>
      ) : null}
      <p style={{ fontSize: 12, color: "var(--rpc-text-muted)", margin: "0 0 16px" }}>{sortBlurb}</p>

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--rpc-text-muted)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
              <th scope="col" style={th}>Pack</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Price</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Courtyard&apos;s value</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Sell-back return</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Worth the price</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Typical pull</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Pulls 24h</th>
              <th scope="col" style={th}><span style={{ position: "absolute", left: -9999 }}>Details</span></th>
            </tr>
          </thead>
          <ShowMoreRows initial={25} mobileOnly>
            {shown.map((r) => (
              <tr key={r.machine_id} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                <td style={td}>
                  <a href={r.source_url} target="_blank" rel="nofollow noopener noreferrer" style={{ color: "var(--rpc-text-primary)", textDecoration: "none", fontWeight: 600 }}>
                    {r.title}
                  </a>
                  <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>
                    {[r.category_title, r.tier].filter(Boolean).join(" · ")}
                    {r.out_of_stock ? " · out of stock" : r.low_stock ? " · low stock" : ""}
                  </div>
                </td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: 700 }}>{fmtUsd(r.price_usd)}</td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>
                  {fmtUsd(r.stated_ev_usd)}
                  <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{fmtPct(r.stated_ev_pct)}</div>
                </td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-red-text)", fontWeight: 800 }}>
                  {fmtPct(r.sellback_return_pct, 1)}
                  <div style={{ fontSize: 10, color: "var(--rpc-text-muted)", fontWeight: 400 }}>
                    {r.sellback_cost_per_pull != null ? `−${fmtUsd(r.sellback_cost_per_pull)} a pull` : ""}
                  </div>
                </td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>{fmtChance(r.chance_at_price_low, r.chance_at_price_high)}</td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>
                  {r.typical_min != null && r.typical_max != null ? `${fmtUsd(r.typical_min)}–${fmtUsd(r.typical_max)}` : "—"}
                </td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-muted)" }}>{r.pulls_24h == null ? "—" : r.pulls_24h.toLocaleString("en-US")}</td>
                <td style={td}>
                  <button type="button" onClick={() => openMachine(r.machine_id)} className="rpc-mono" style={chipBtn(detail.kind === "ok" && detail.d.row.machine_id === r.machine_id)}>
                    Odds
                  </button>
                </td>
              </tr>
            ))}
          </ShowMoreRows>
        </table>
        {initialFailed ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--rpc-text-muted)" }}>
            Couldn&apos;t load the machines just now &mdash; this says nothing about the packs themselves.
          </div>
        ) : shown.length === 0 ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--rpc-text-muted)" }}>No Courtyard pack in this category right now.</div>
        ) : null}
      </div>

      <section ref={detailRef} aria-live="polite" style={{ marginTop: 28 }}>
        {detail.kind === "loading" ? (
          <p style={{ color: "var(--rpc-text-muted)", fontSize: 13 }}>Reading the odds…</p>
        ) : detail.kind === "error" ? (
          <p style={{ color: "var(--rpc-text-muted)", fontSize: 13 }}>Couldn&apos;t read that pack&apos;s odds just now &mdash; this says nothing about the pack. Try again shortly.</p>
        ) : detail.kind === "ok" ? (
          <MachineDetail d={detail.d} />
        ) : null}
      </section>

      <section style={{ marginTop: 32, borderTop: "1px solid var(--rpc-border)", paddingTop: 20, maxWidth: 820 }}>
        <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, textTransform: "uppercase", margin: "0 0 8px" }}>How to read this</h2>
        <ul style={{ color: "var(--rpc-text-secondary)", fontSize: 13, lineHeight: 1.6, paddingLeft: 18, margin: 0 }}>
          <li><strong>Courtyard&apos;s value</strong> is the average a pull is worth by Courtyard&apos;s own card values, as it publishes it. It is not an RPC price.</li>
          <li>
            <strong>Sell-back return</strong> is what you get back on average if you sell every pull back: Courtyard&apos;s buyback share of its own card value
            {buyback != null ? ` (${fmtPct(buyback, 1)} today${Math.abs(buyback - 0.846) < 0.0005 ? ": a 90% offer less its 6% fee" : ""})` : ""} times Courtyard&apos;s value, divided by the price.
          </li>
          <li><strong>Worth the price</strong> is the chance a pull is worth at least the price, from Courtyard&apos;s odds bands. A range means one band spans the price.</li>
          <li><strong>Typical pull</strong> is the band the middle pull lands in: half of pulls are worth less than its top.</li>
          <li>Keeping a card instead of selling it back is a bet that it is worth more than Courtyard&apos;s value. RPC does not price these cards yet.</li>
        </ul>
      </section>

      <p style={{ marginTop: 18, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
        Source: Courtyard&apos;s public vending machine data, read every 15 minutes. Courtyard changes its odds and values often, and the pack page on
        Courtyard decides. Pull counts and spend are Courtyard&apos;s counts times the price. RPC has no tie to Courtyard and earns nothing from these
        links. {initialFetchedAt ? `Board read ${fmtPt(initialFetchedAt)}.` : "Board read — (the read did not complete, so there is no data time to show)."}
      </p>
    </main>
  )
}

function MachineDetail({ d }: { d: GachaMachineDetail }) {
  const r = d.row
  const bands = d.bands
  const maxPct = Math.max(1, ...bands.map((b) => b.pct))
  return (
    <div>
      <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, textTransform: "uppercase", margin: "0 0 4px" }}>{r.title}</h2>
      <p style={{ color: "var(--rpc-text-secondary)", fontSize: 13, margin: "0 0 12px", lineHeight: 1.5 }}>
        {fmtUsd(r.price_usd)} a pull. Courtyard says a pull is worth {fmtUsd(r.stated_ev_usd)} on average
        {r.ev_low != null && r.ev_high != null ? `; its odds bands allow anywhere from ${fmtUsd(r.ev_low)} to ${fmtUsd(r.ev_high)}` : ""}.
        Selling a pull back returns {fmtUsd(r.buyback_ratio != null && r.stated_ev_usd != null ? r.buyback_ratio * r.stated_ev_usd : null)} on average.
        {r.terms_changes_7d > 0 ? ` Courtyard changed this pack's odds or values ${r.terms_changes_7d} time${r.terms_changes_7d === 1 ? "" : "s"} in the last 7 days.` : ""}
      </p>
      {bands.length ? (
        <table style={{ width: "100%", maxWidth: 620, borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12, marginBottom: 16 }}>
          <caption style={{ textAlign: "left", fontSize: 11, color: "var(--rpc-text-muted)", paddingBottom: 6 }}>Courtyard&apos;s odds bands</caption>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--rpc-text-muted)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
              <th scope="col" style={th}>Card value</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Chance</th>
              <th scope="col" style={th}><span style={{ position: "absolute", left: -9999 }}>Bar</span></th>
            </tr>
          </thead>
          <tbody>
            {bands.map((b) => (
              <tr key={`${b.min}-${b.max}`} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                <td style={td}>
                  {fmtUsd(b.min)}–{fmtUsd(b.max)}
                  {b.min >= r.price_usd ? <span style={{ color: "var(--rpc-red-text)", fontWeight: 700 }}> · above price</span> : null}
                </td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: 700 }}>{b.pct.toFixed(b.pct < 1 && b.pct > 0 ? 2 : 0)}%</td>
                <td style={{ ...td, width: "45%" }}>
                  <div style={{ height: 8, borderRadius: 4, background: "var(--rpc-border)" }}>
                    <div style={{ height: 8, borderRadius: 4, width: `${(b.pct / maxPct) * 100}%`, background: b.min >= r.price_usd ? "var(--rpc-red)" : "var(--rpc-text-muted)" }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p style={{ color: "var(--rpc-text-muted)", fontSize: 13 }}>Courtyard publishes no odds for this pack.</p>
      )}
      {d.cards.length ? (
        <CardList title={`Top cards Courtyard shows in this pack (${r.cards_shown} shown in all)`} cards={d.cards} />
      ) : null}
      {d.gone.length ? <CardList title="Left the showcase in the last 7 days (pulled or removed)" cards={d.gone} /> : null}
      <p style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>
        Card values are Courtyard&apos;s. The showcase is Courtyard&apos;s list of top cards, not every card in the pack.{" "}
        <a href={r.source_url} target="_blank" rel="nofollow noopener noreferrer">Open this pack on Courtyard</a>.
      </p>
    </div>
  )
}

function CardList({ title, cards }: { title: string; cards: GachaMachineDetail["cards"] }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <h3 style={{ fontSize: 13, color: "var(--rpc-text-secondary)", margin: "0 0 6px" }}>{title}</h3>
      <ul style={{ listStyle: "none", padding: 0, margin: 0, fontFamily: "var(--font-mono)", fontSize: 12 }}>
        {cards.map((c) => (
          <li key={c.collectible_id} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "6px 0", borderTop: "1px solid var(--rpc-border)" }}>
            <span style={{ color: "var(--rpc-text-primary)" }}>
              {c.title ?? c.collectible_id}
              {c.grader && c.cert ? <span style={{ color: "var(--rpc-text-muted)" }}> · {c.grader} {c.cert}</span> : null}
            </span>
            <span style={{ color: "var(--rpc-text-secondary)", whiteSpace: "nowrap" }}>{fmtUsd(c.platform_fmv_usd)}</span>
          </li>
        ))}
      </ul>
    </div>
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

const th: CSSProperties = { padding: "8px 10px", fontWeight: 600, position: "relative" }
const td: CSSProperties = { padding: "10px" }

function chipBtn(active: boolean): CSSProperties {
  return {
    padding: "6px 12px",
    borderRadius: 999,
    fontSize: 12,
    cursor: "pointer",
    fontFamily: "var(--font-mono)",
    border: `1px solid ${active ? "var(--rpc-red)" : "var(--rpc-border)"}`,
    background: active ? "var(--rpc-red-fill)" : "transparent",
    color: active ? "#fff" : "var(--rpc-text-secondary)",
  }
}
