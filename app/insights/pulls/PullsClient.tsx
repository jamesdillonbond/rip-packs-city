"use client"

// app/insights/pulls/PullsClient.tsx
//
// Client layer for the public Pulls feed. The server page passes the whole precomputed board in
// as `initialBoard` (crawlable); the list tabs and collection chips select loaded rows locally.
//
// Honesty: a FAILED read renders as a failure, never as "no rips"; an OK read with no rows in a
// list says so in words. Each list is ranked per collection in the board, so "All" re-sorts the
// union by the list's own key. Long lists show 24 cards and a "Show all" button (Trevor's rule:
// a long list must not bury the page on a phone).
//
// Panini has no per-pack opens, so it gets its own section below the rips: cards SEEN PULLED between
// two walks of Panini's pulled counts, each with its window (PT days), never an opener or a time.

import { useMemo, useState } from "react"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import RipCard from "@/components/pulls/RipCard"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"
import {
  fmtUsd,
  paniniHitHref,
  paniniWindowLabel,
  pullThumb,
  pullsCollectionLabel,
  PULLS_COLLECTION_ORDER,
  type PaniniPullHit,
  type PaniniPulls,
  type PullRow,
  type PullsBoard,
  type PullsList,
} from "@/lib/insights/pulls-board"

const LISTS: { val: PullsList; label: string; blurb: string }[] = [
  { val: "latest", label: "Latest standouts", blurb: "Rips in the top 5% of their pack, or worth 3× the pack price or more — newest first." },
  { val: "best_24h", label: "Best today", blurb: "The best-ranked rips of the last 24 hours against every opened pack of the same drop." },
  { val: "biggest", label: "Biggest this week", blurb: "The most valuable rips of the last 7 days, by what the pulls are worth now." },
  { val: "best_roi", label: "Best ROI", blurb: "The biggest multiples of the pack price in the last 7 days — packs priced $1 or more. A market-price multiple is against what the pack sells for now." },
]

const INITIAL = 24

function sortFor(list: PullsList, rows: PullRow[]): PullRow[] {
  const out = rows.slice()
  if (list === "latest") out.sort((a, b) => b.opened_at.localeCompare(a.opened_at))
  else if (list === "biggest") out.sort((a, b) => (b.value_usd ?? -1) - (a.value_usd ?? -1))
  else if (list === "best_roi") out.sort((a, b) => (b.mult ?? -1) - (a.mult ?? -1) || (b.value_usd ?? -1) - (a.value_usd ?? -1))
  else out.sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || (b.value_usd ?? -1) - (a.value_usd ?? -1))
  return out
}

type Props = {
  initialBoard: PullsBoard
  initialFetchedAt: string | null
  initialFailed?: boolean
}

export default function PullsClient({ initialBoard, initialFailed = false }: Props) {
  const board = initialBoard
  const [list, setList] = useState<PullsList>("latest")
  const [coll, setColl] = useState<string>("all")
  const [expanded, setExpanded] = useState(false)
  const chips = PULLS_COLLECTION_ORDER.filter((c) => board.stats[c])
  const rows = useMemo(() => {
    const all = board.lists[list] ?? []
    return sortFor(list, coll === "all" ? all : all.filter((r) => r.collection === coll))
  }, [board, list, coll])
  const shown = expanded ? rows : rows.slice(0, INITIAL)
  const totals = Object.values(board.stats)
  const rips7d = totals.reduce((s, x) => s + x.rips_7d, 0)
  const rips24 = totals.reduce((s, x) => s + x.rips_24h, 0)
  const value7d = totals.reduce((s, x) => s + x.value_7d_usd, 0)
  const best = totals.reduce<number | null>((m, x) => (x.best_usd != null && (m == null || x.best_usd > m) ? x.best_usd : m), null)
  const current = LISTS.find((l) => l.val === list)!

  const chip = (active: boolean): React.CSSProperties => ({
    padding: "6px 12px",
    minHeight: 44,
    borderRadius: 4,
    border: "1px solid var(--rpc-border)",
    background: active ? "var(--rpc-red-fill)" : "transparent",
    color: "var(--rpc-text-primary)",
    fontFamily: "var(--font-display)",
    fontWeight: 700,
    fontSize: 12,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    cursor: "pointer",
  })

  return (
    <main style={{ minHeight: "100vh", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)", padding: "28px 16px 64px" }}>
      <div style={{ maxWidth: 1080, margin: "0 auto" }}>
        <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-red-text)", textTransform: "uppercase", letterSpacing: "0.12em", marginBottom: 6 }}>
          Insights · Top Shot · Pinnacle · All Day · Golazos · Panini
        </div>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 34, textTransform: "uppercase", lineHeight: 1.05, margin: "0 0 10px" }}>
          Pulls
        </h1>
        <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 740, margin: "0 0 8px", fontSize: 15, lineHeight: 1.5 }}>
          Every opened pack, valued at today&apos;s fair market value and ranked against every other rip of the same pack. A
          &ldquo;Top 2%&rdquo; rip beat 98 of every 100 openings of that drop.
        </p>
        <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-muted)", marginBottom: 22 }}>
          {board.computed_at ? (
            <>Updated <FreshnessStamp iso={board.computed_at} /> · refreshes every 20 minutes</>
          ) : null}
        </div>

        {initialFailed ? (
          <div role="alert" style={{ padding: 16, borderRadius: 8, border: "1px solid var(--rpc-danger)", background: "var(--rpc-surface-raised)", marginBottom: 24 }}>
            We couldn&apos;t load the Pulls feed just now. This is a loading problem, not a week without rips — try again in a few minutes.
          </div>
        ) : (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12, marginBottom: 24 }}>
              <Stat label="Packs opened · 24h" value={rips24.toLocaleString("en-US")} />
              <Stat label="Packs opened · 7 days" value={rips7d.toLocaleString("en-US")} />
              <Stat label="Pulled · 7 days" value={fmtUsd(value7d)} />
              <Stat label="Best rip · 7 days" value={fmtUsd(best)} />
            </div>

            <div role="tablist" aria-label="List" onKeyDown={onTablistKeyDown} tabIndex={-1} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
              {LISTS.map((l) => (
                <button
                  key={l.val}
                  role="tab"
                  aria-selected={l.val === list}
                  tabIndex={l.val === list ? 0 : -1}
                  onClick={() => { setList(l.val); setExpanded(false) }}
                  style={chip(l.val === list)}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <div aria-label="Collection" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
              <button aria-pressed={coll === "all"} onClick={() => { setColl("all"); setExpanded(false) }} style={chip(coll === "all")}>All</button>
              {chips.map((c) => (
                <button key={c} aria-pressed={coll === c} onClick={() => { setColl(c); setExpanded(false) }} style={chip(coll === c)}>
                  {pullsCollectionLabel(c)}
                </button>
              ))}
            </div>
            <p style={{ color: "var(--rpc-text-muted)", fontSize: 13, margin: "0 0 14px" }}>{current.blurb}</p>

            {rows.length === 0 ? (
              <div style={{ padding: 16, borderRadius: 8, border: "1px solid var(--rpc-border)", color: "var(--rpc-text-secondary)" }}>
                No rips on this list {coll === "all" ? "" : `for ${pullsCollectionLabel(coll)} `}in the last {list === "best_24h" ? "24 hours" : "7 days"}.
              </div>
            ) : (
              <>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(320px, 100%), 1fr))", gap: 12 }}>
                  {shown.map((r) => (
                    <RipCard key={`${list}-${r.collection}-${r.pack_nft_id}`} r={r} />
                  ))}
                </div>
                {rows.length > INITIAL ? (
                  <div style={{ textAlign: "center", marginTop: 16 }}>
                    <button onClick={() => setExpanded((x) => !x)} style={chip(false)}>
                      {expanded ? "Show fewer" : `Show all ${rows.length}`}
                    </button>
                  </div>
                ) : null}
              </>
            )}

            {board.panini ? <PaniniSection p={board.panini} /> : null}

            <p style={{ color: "var(--rpc-text-muted)", fontSize: 12, lineHeight: 1.5, marginTop: 28 }}>
              How it works: a rip&apos;s value is what its pulls are worth now. Its rank compares it with every opened pack of the same
              drop we have valued, with ties counted as half; drops with fewer than 20 valued openings, or where every opening pulls the same value, are not ranked. The pack price is the drop&apos;s price where
              we hold it, otherwise the pack&apos;s current market price, and the card says which. Only opened packs appear here.
            </p>
          </>
        )}
      </div>
    </main>
  )
}

const PANINI_INITIAL = 12

function PaniniSection({ p }: { p: PaniniPulls }) {
  const [open, setOpen] = useState(false)
  const shown = open ? p.hits : p.hits.slice(0, PANINI_INITIAL)
  return (
    <section aria-labelledby="panini-pulls" data-testid="panini-pulls" style={{ marginTop: 36 }}>
      <h2 id="panini-pulls" style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 24, textTransform: "uppercase", margin: "0 0 6px" }}>
        Panini · Cards pulled this week
      </h2>
      <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 740, margin: "0 0 14px", fontSize: 14, lineHeight: 1.5 }}>
        Panini doesn&apos;t publish who opened which pack, so there are no rips to rank here. It does publish how many of
        each card have come out of packs. We read those counts every few days, and each card below rose between two
        readings — the dates show that window.
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12, marginBottom: 16 }}>
        <Stat label="Cards pulled · 7 days" value={p.cards_7d.toLocaleString("en-US")} />
        <Stat label="Different cards · 7 days" value={p.editions_7d.toLocaleString("en-US")} />
        <Stat label="Pulled value · 7 days" value={fmtUsd(p.value_7d_usd)} />
      </div>
      {p.hits.length === 0 ? (
        <div style={{ padding: 16, borderRadius: 8, border: "1px solid var(--rpc-border)", color: "var(--rpc-text-secondary)" }}>
          No valued Panini cards were seen pulled in the last 7 days.
        </div>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(300px, 100%), 1fr))", gap: 10 }}>
            {shown.map((h) => (
              <PaniniCard key={h.link_key ?? `${h.name}-${h.set}`} h={h} />
            ))}
          </div>
          {p.hits.length > PANINI_INITIAL ? (
            <div style={{ textAlign: "center", marginTop: 14 }}>
              <button
                onClick={() => setOpen((x) => !x)}
                style={{ padding: "6px 12px", minHeight: 44, borderRadius: 4, border: "1px solid var(--rpc-border)", background: "transparent", color: "var(--rpc-text-primary)", fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 12, textTransform: "uppercase", letterSpacing: "0.04em", cursor: "pointer" }}
              >
                {open ? "Show fewer" : `Show all ${p.hits.length}`}
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}

function PaniniCard({ h }: { h: PaniniPullHit }) {
  const href = paniniHitHref(h)
  const thumb = pullThumb(h.thumb, 56)
  const when = paniniWindowLabel(h.since, h.seen)
  const body = (
    <div style={{ display: "flex", gap: 12, alignItems: "center", padding: 10, borderRadius: 8, background: "var(--rpc-surface-raised)", border: "1px solid var(--rpc-border)", height: "100%" }}>
      {thumb ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={thumb} alt="" width={56} height={78} loading="lazy" style={{ width: 56, height: 78, objectFit: "contain", flexShrink: 0 }} />
      ) : null}
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 16, lineHeight: 1.15 }}>{h.name}</div>
        <div style={{ color: "var(--rpc-text-secondary)", fontSize: 13, overflowWrap: "anywhere" }}>
          {[h.set, h.circ != null ? `/${h.circ}` : null].filter(Boolean).join(" · ")}
        </div>
        {h.product ? <div style={{ color: "var(--rpc-text-muted)", fontSize: 12, overflowWrap: "anywhere" }}>{h.product}</div> : null}
        <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-muted)", marginTop: 4 }}>
          {h.pulled > 1 ? `${h.pulled} pulled` : "Pulled"}{when ? ` ${when}` : ""}
        </div>
      </div>
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 18, flexShrink: 0 }}>{fmtUsd(h.fmv_usd)}</div>
    </div>
  )
  return href ? (
    <a href={href} style={{ color: "inherit", textDecoration: "none" }} aria-label={`${h.name}, ${h.set ?? "card"}, worth ${fmtUsd(h.fmv_usd)}`}>
      {body}
    </a>
  ) : (
    body
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ padding: 14, borderRadius: 8, background: "var(--rpc-surface-raised)", border: "1px solid var(--rpc-border)", borderLeft: "3px solid var(--rpc-red)" }}>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>{label}</div>
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 24 }}>{value}</div>
    </div>
  )
}
