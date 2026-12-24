"use client"

// Physical cards on a public profile (2026-12-24), only for a collector who turned it on. Raw cards are the collector's
// own record and say so; a slab is "PSA-verified card and grade", never "owned". Prices are TCGplayer's market price
// for the card in general, shown only when the collector chose to, and never part of Portfolio FMV.
//
// Not shown and could-not-be-read both render NOTHING here: the page cannot tell a visitor "their cards didn't load"
// without revealing that this collector keeps cards they may have set to private.

import { useEffect, useState } from "react"
import { TCGPLAYER_CREDIT } from "@/lib/physical/price-credit"
import { asPublicPhysicalCards, type PublicPhysicalCards as Section } from "@/lib/physical/profile-section"

const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const n = (x: number, one: string, many = `${one}s`) => `${x.toLocaleString("en-US")} ${x === 1 ? one : many}`
/** Cards shown before "Show all": a long list must not bury what is below it. */
const FIRST = 6

export default function PublicPhysicalCards({ username }: { username: string }) {
  const [d, setD] = useState<Section | null>(null)
  const [all, setAll] = useState(false)
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const res = await fetch(`/api/public/profile/${encodeURIComponent(username)}/physical`)
        if (!res.ok) return
        const b = (await res.json()) as { shown?: unknown }
        if (live && b?.shown === true) setD(asPublicPhysicalCards(b))
      } catch {
        // Left as it is: nothing shown (see the header).
      }
    })()
    return () => { live = false }
  }, [username])

  if (!d || (d.cards === 0 && d.slabs === 0)) return null
  const cards = all ? d.top_cards : d.top_cards.slice(0, FIRST)
  const more = d.cards - cards.length
  return (
    <section id="physical-cards" data-testid="public-physical-cards" aria-labelledby="public-physical-h" style={{ marginBottom: 32, scrollMarginTop: 80 }}>
      <h2 id="public-physical-h" style={{ ...mono, fontSize: 10, fontWeight: 400, letterSpacing: "0.2em", color: "var(--rpc-text-muted)", textTransform: "uppercase", margin: "0 0 8px" }}>Physical cards</h2>
      <p style={{ ...mono, fontSize: 13, color: "var(--rpc-text-secondary)", margin: "0 0 12px", lineHeight: 1.5 }}>
        {[d.cards > 0 ? `${n(d.copies, "card")} from ${n(d.sets, "set")}` : null, d.slabs > 0 ? n(d.slabs, "PSA slab") : null].filter(Boolean).join(" · ")}
        {d.show_value && d.value_usd != null ? <> · <span style={{ color: "var(--rpc-text-primary)" }}>{usd(d.value_usd)}</span> at TCGplayer market{d.unpriced_copies ? `, ${n(d.unpriced_copies, "card")} with no price` : ""}</> : null}
      </p>

      {d.top_slabs.length > 0 ? (
        <ul data-testid="public-slabs" style={{ listStyle: "none", margin: "0 0 12px", padding: 0, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(240px, 100%), 1fr))", gap: 8 }}>
          {d.top_slabs.map((s, i) => (
            <li key={i} style={{ border: "1px solid var(--rpc-border-subtle)", borderRadius: 10, padding: 12, background: "var(--rpc-surface)" }}>
              <span style={{ display: "block", fontSize: 14, color: "var(--rpc-text-primary)" }}>{[s.year, s.subject].filter(Boolean).join(" ") || "PSA slab"}</span>
              <span style={{ ...muted, display: "block" }}>{[s.set_name, s.card_number ? `#${s.card_number}` : null].filter(Boolean).join(" · ")}</span>
              <span style={{ ...mono, display: "block", fontSize: 12, marginTop: 4, color: "var(--rpc-text-primary)" }}>{s.grader.toUpperCase()} {s.grade ?? ""}</span>
              <span style={{ ...muted, display: "block" }}>PSA-verified card and grade</span>
            </li>
          ))}
        </ul>
      ) : null}
      {d.slabs > d.top_slabs.length ? <p style={{ ...muted, margin: "0 0 12px" }}>Showing the newest {d.top_slabs.length} of {d.slabs} slabs.</p> : null}

      {cards.length > 0 ? (
        <ul data-testid="public-raw" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(100px, 1fr))", gap: 10 }}>
          {cards.map((c, i) => (
            <li key={i} style={{ border: "1px solid var(--rpc-border-subtle)", borderRadius: 10, padding: 8, background: "var(--rpc-surface)", minWidth: 0 }}>
              <span style={{ display: "flex", justifyContent: "center", background: "var(--rpc-black)", borderRadius: 6, aspectRatio: "5 / 7", overflow: "hidden", marginBottom: 6 }}>
                {c.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.image_url} alt="" loading="lazy" style={{ width: "100%", objectFit: "contain" }} />
                ) : null}
              </span>
              <span style={{ display: "block", fontSize: 12, lineHeight: 1.25, color: "var(--rpc-text-primary)", overflowWrap: "anywhere" }}>{c.name}</span>
              <span style={{ ...muted, display: "block", fontSize: 10 }}>{c.set_name}</span>
              {c.printing && c.printing !== "Normal" ? <span style={{ ...muted, display: "block", fontSize: 10 }}>{c.printing}</span> : null}
              {c.quantity > 1 || d.show_value ? (
                <span style={{ ...mono, display: "block", fontSize: 12, marginTop: 4, color: "var(--rpc-text-primary)" }}>
                  {[d.show_value ? (c.market_usd != null ? usd(c.market_usd) : "No price") : null, c.quantity > 1 ? `×${c.quantity}` : null].filter(Boolean).join(" ")}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {!all && d.top_cards.length > FIRST ? (
        <button type="button" onClick={() => setAll(true)} style={{ ...mono, fontSize: 12, minHeight: 44, marginTop: 8, padding: "0 16px", borderRadius: 999, border: "1px solid var(--rpc-border)", background: "transparent", color: "var(--rpc-text-secondary)", cursor: "pointer" }}>Show {d.top_cards.length - FIRST} more</button>
      ) : more > 0 ? <p style={{ ...muted, margin: "8px 0 0" }}>And {n(more, "more card", "more cards")}.</p> : null}
      {d.cards > 0 ? (
        <p style={{ ...muted, margin: "10px 0 0" }}>
          Self-reported by the collector.{d.show_value ? " Prices are for the card in general, not these copies, and aren't part of Portfolio FMV. " + TCGPLAYER_CREDIT : ""}
        </p>
      ) : null}
    </section>
  )
}
