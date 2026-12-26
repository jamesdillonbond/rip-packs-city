"use client"

// PaniniPackMarket — the Panini Packs body (standalone /panini-blockchain/packs
// and the Market tab's Packs sub-section, via PackMarketView). Reads
// /api/panini-pack-market, which serves Panini's native pack plane — two sealed
// WC Prizm products (Hobby, FOTL), none of it in the Flow `pack_distributions`
// board. 2026-09-27.
//
// Honesty rules this component keeps (see the route header for the why):
//   · "Typical pull" leads the EV block; the chase-inclusive mean is secondary
//   · a product whose market stats are older than the route's stale bound says so
//     beside the price, instead of reading as the live price
//   · a cost that is an AVERAGE SALE (no floor) is labelled as such
//   · each panel has three states — failed, empty, rows — and a failed read
//     renders as "couldn't load", never as "none"
//   · the listing-gated coverage disclosure always renders (the EV legs are priced
//     off FMV on an index that sees a card only once it has been listed)
//   · MULTI-PRODUCT (2026-09-28): a pack whose product the EV model does not price
//     (evModeled !== true — WNBA, NBA, NFL… as they are discovered) shows its market
//     stats and says EV is NOT MODELED; it never renders an EV figure, a "—" that
//     could read as "worthless", or the EV-legs table

import PaniniScopeBar, { usePaniniScope } from "@/components/collection/PaniniScopeBar"
import { PaniniProductStrip, usePaniniProductScope } from "@/components/panini/PaniniProductScope"
import { countByProperty, propertyOfSetId } from "@/lib/panini/scope"
import { useEffect, useRef, useState } from "react"
import { fetchJson } from "@/lib/analytics/fetch-json"
import PaniniCoverageNote from "@/components/collection/PaniniCoverageNote"
import type { PaniniCoverage } from "@/lib/panini/coverage"
import type { PaniniPackLabel } from "@/lib/panini/pack-market"
import MomentMedia from "@/components/MomentMedia"
import PaniniPackSniper from "@/components/packs/PaniniPackSniper"

export interface PaniniPackProduct {
  id: string
  packType: string
  label: string
  name: string | null
  /** Panini's product (collection) name, e.g. "2026 Panini NFT Prizm WNBA". */
  productName?: string | null
  /** Panini set id (2026-11-26) — what the league / brand scope places the pack by; null when unknown. */
  productSetId?: number | null
  sport?: string | null
  /** True only when the pack-EV model prices this pack's product (today: WC Prizm). */
  evModeled?: boolean
  imageUrl?: string | null
  /** The pack's page on Panini's marketplace (nft.paniniamerica.net); null when unknown. */
  marketUrl?: string | null
  labels: PaniniPackLabel[]
  cardsPerPack: number | null
  costUsd: number | null
  costBasis: "floor" | "avg_sale" | "primary" | null
  floorUsd: number | null
  avgSaleUsd: number | null
  recentSaleUsd: number | null
  topSaleUsd: number | null
  listedCount: number | null
  packsTotal: number | null
  packsRemaining: number | null
  rippedPct: number | null
  typicalEvUsd: number | null
  actualEvUsd: number | null
  netRipEdgeUsd: number | null
  /** The EV is a lower bound (an under-catalogued rare tier is missing from the pool) — shown "at least $X". */
  evFloor?: boolean
  /** Simulated pack outcome; null when not simulated, failed, stale, or the EV is withheld. */
  sim?: { medianPullUsd: number; pBeatCost: number; costUsd: number | null; computedAt: string | null } | null
  legs: { silver: number | null; baseParallel: number | null; insert: number | null; fotlExclusive: number | null }
  modelNote: string | null
  updatedAt: string | null
  stale: boolean
}

export interface PaniniPackMarketResponse {
  products: PaniniPackProduct[]
  details_error: boolean
  history: { packId?: string; packType: string; observedAt: string | null; floorUsd: number | null; recentSaleUsd: number | null; avgSaleUsd: number | null; packsRemaining: number | null }[] | null
  history_error: boolean
  history_days: number
  stale_after_hours: number
  /** The runner is behind: the newest stamp on the whole board is older than `refresh_behind_after_hours`. Optional: a cached pre-12-04 payload has none. */
  refresh_behind?: boolean
  refresh_behind_after_hours?: number
  newest_updated_at?: string | null
  coverage: PaniniCoverage | null
  coverage_error: boolean
}

const mono = "var(--font-mono)"
const display = "var(--font-display)"

function usd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—"
  return "$" + n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : 2, minimumFractionDigits: n >= 100 ? 0 : 2 })
}

function signedUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—"
  return (n > 0 ? "+" : n < 0 ? "−" : "") + usd(Math.abs(n))
}

// ⚠ 2026-11-25: net_rip_edge_usd is WHOLE DOLLARS — panini_pack_ev_board computes it as round(ev − cost).
// Printed through usd() it read "$0.00 vs cost" for New Yolk City Green (EV $14.12 on a $14 floor: a $0.12
// edge rounded to 0 and shown as an exact break-even), and "+$1.00" for anything from +$0.50 to +$1.49.
// Print it at the precision it has, and a rounded zero as what it is.
function signedWholeUsd(n: number): string {
  const r = Math.round(n)
  return (r > 0 ? "+" : r < 0 ? "−" : "") + "$" + Math.abs(r).toLocaleString("en-US")
}

// A positive MEAN edge is carried by chase cards most packs never contain (measured 2026-10-18:
// WC Hobby/FOTL means sat +$3/+$25 over cost while P(pull >= price) was 13%/18%), so it never
// renders alone: when the typical pull is under cost, the same line says so.
function meanEdgeSub(edge: number | null, typical: number | null, cost: number | null, floor = false): string | undefined {
  if (edge === null || !Number.isFinite(edge)) return undefined
  // A floor EV bounds the mean from BELOW: a positive edge is "at least", a negative one proves nothing
  // about the mean — never print it as the pack's edge.
  if (floor) return edge > 0 ? `at least ${signedWholeUsd(edge)} vs cost` : "a lower bound — can't say if the mean beats cost"
  if (Math.round(edge) === 0) return "about even with cost (within $0.50)"
  const base = `${signedWholeUsd(edge)} vs cost`
  if (edge > 0 && typical !== null && cost !== null && Number.isFinite(typical) && Number.isFinite(cost) && typical < cost) {
    return `${base} on the mean only · typical pull ${signedUsd(typical - cost)}`
  }
  return base
}

function count(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—"
  return n.toLocaleString("en-US")
}

/** Absolute PT date+time — the reader's clock never enters render. */
function ptStamp(iso: string | null): string {
  if (!iso) return "—"
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return "—"
  return new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }) + " PT"
}

function Tile({ label, value, sub, lead }: { label: string; value: string; sub?: string; lead?: boolean }) {
  return (
    <div
      style={{
        background: "var(--rpc-surface)",
        border: `1px solid ${lead ? "var(--rpc-red-border)" : "var(--rpc-border)"}`,
        borderRadius: 8,
        padding: "12px 14px",
        minWidth: 140,
        flex: "1 1 140px",
      }}
    >
      <div style={{ fontFamily: mono, fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>{label}</div>
      <div style={{ fontFamily: display, fontWeight: 800, fontSize: 22, color: "var(--rpc-text-primary)", marginTop: 4 }}>{value}</div>
      {sub ? <div style={{ fontFamily: mono, fontSize: 11, color: "var(--rpc-text-muted)", marginTop: 2 }}>{sub}</div> : null}
    </div>
  )
}

/** On a phone, more sport chips than this ("All" included) are one select instead. */
const SPORT_CHIPS_AS_SELECT_OVER = 8

function Note({ children }: { children: React.ReactNode }) {
  return <div style={{ fontFamily: mono, fontSize: 12, lineHeight: 1.6, color: "var(--rpc-text-muted)" }}>{children}</div>
}

const th: React.CSSProperties = { textAlign: "left", padding: "6px 8px", fontFamily: mono, fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--rpc-text-muted)", borderBottom: "1px solid var(--rpc-border)" }
const td: React.CSSProperties = { padding: "6px 8px", fontFamily: mono, fontSize: 12, color: "var(--rpc-text-secondary)", borderBottom: "1px solid var(--rpc-border-subtle)" }

function ProductCard({ p, staleAfterHours }: { p: PaniniPackProduct; staleAfterHours: number }) {
  const costLabel = p.costBasis === "avg_sale" ? "Cost (avg sale — no floor)" : p.costBasis === "primary" ? "Panini drop price" : "Floor"
  const modeled = p.evModeled === true
  // Hobby/FOTL models carry Silver / base / insert legs; a pack priced from Panini's guaranteed
  // contents (2026-10-10) has none, and three "—" rows would read as legs worth nothing.
  const hasLegs = modeled && (p.legs.silver !== null || p.legs.baseParallel !== null || p.legs.insert !== null)
  // A typed pack (Hobby, FOTL, Blaster…) heads with its type; an un-typed secondary-market pack
  // ("pack", 2026-10-03) heads with its own published name — "Pack pack" says nothing, and one product
  // can carry a dozen distinct packs (Red Mosaic, Gold Vinyl, Base Wave 3…).
  const title = p.packType === "pack" && p.name ? p.name : `${p.label} pack`
  const subtitle = title === p.name ? p.productName : (p.name ?? p.productName)
  return (
    <section
      id={`panini-pack-${p.id}`}
      data-testid={`panini-pack-${p.id}`}
      data-ev-modeled={modeled ? "true" : "false"}
      style={{ marginTop: 20, scrollMarginTop: 72, padding: "16px 16px 12px", background: "var(--rpc-surface-raised, var(--rpc-surface))", border: "1px solid var(--rpc-border)", borderRadius: 10 }}
    >
      <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
        {p.imageUrl ? (
          <div style={{ width: 64, height: 64, borderRadius: 8, overflow: "hidden", flex: "0 0 auto" }}>
            <MomentMedia thumbnailUrl={p.imageUrl} alt={title} size={64} rounded={8} />
          </div>
        ) : null}
        <div>
          <h2 style={{ fontFamily: display, fontWeight: 800, fontSize: 18, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "0 0 4px" }}>
            {title}{p.cardsPerPack !== null ? ` · ${p.cardsPerPack} cards` : ""}
          </h2>
          {subtitle ? <Note>{subtitle}</Note> : null}
          {p.marketUrl ? (
            <a
              href={p.marketUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ fontFamily: mono, fontSize: 11, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-text-secondary)" }}
            >
              View on Panini ↗
            </a>
          ) : null}
        </div>
      </div>
      {p.stale ? (
        <div role="status" style={{ marginTop: 8, padding: "8px 12px", background: "var(--rpc-red-bg)", border: "1px solid var(--rpc-red-border)", borderRadius: 6 }}>
          <Note>
            These market stats were last refreshed {ptStamp(p.updatedAt)} — more than {staleAfterHours} h ago — so the prices below may not be current.
          </Note>
        </div>
      ) : null}

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 12 }}>
        <Tile label={costLabel} value={usd(p.costUsd)} sub={p.recentSaleUsd !== null ? `recent sale ${usd(p.recentSaleUsd)}` : undefined} lead />
        {modeled ? (
          <>
            <Tile label="Typical pull" value={usd(p.typicalEvUsd)} sub="each card slot at its median card" />
            <Tile
              label={p.evFloor ? "EV (mean, at least)" : "EV (mean)"}
              value={p.evFloor && p.actualEvUsd !== null ? `at least ${usd(p.actualEvUsd)}` : usd(p.actualEvUsd)}
              sub={meanEdgeSub(p.netRipEdgeUsd, p.typicalEvUsd, p.costUsd, p.evFloor === true)}
            />
            {p.sim ? (
              <Tile
                label="Packs that beat the price"
                value={`${(p.sim.pBeatCost * 100).toFixed(p.sim.pBeatCost < 0.1 ? 1 : 0)}%`}
                sub={`simulated · median pack ${usd(p.sim.medianPullUsd)}${p.sim.costUsd !== null ? ` vs ${usd(p.sim.costUsd)}` : ""}`}
              />
            ) : null}
          </>
        ) : (
          <Tile label="Pack EV" value="Not modeled" sub={notModeledReason(p.modelNote)} />
        )}
        <Tile
          label="Sealed"
          value={count(p.packsRemaining)}
          sub={p.packsTotal !== null ? `of ${count(p.packsTotal)}${p.rippedPct !== null ? ` · ${p.rippedPct}% ripped` : ""}` : undefined}
        />
      </div>

      <div style={{ overflowX: "auto", marginTop: 12 }}>
        <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 320 }}>
          <tbody>
            <tr><td style={td}>Average sale</td><td style={td}>{usd(p.avgSaleUsd)}</td></tr>
            <tr><td style={td}>Top sale</td><td style={td}>{usd(p.topSaleUsd)}</td></tr>
            <tr><td style={td}>Market listings (Panini&apos;s count)</td><td style={td}>{count(p.listedCount)}</td></tr>
            {hasLegs ? (
              <>
                <tr><td style={td}>EV legs — Base Silver</td><td style={td}>{usd(p.legs.silver)}</td></tr>
                <tr><td style={td}>EV legs — Base non-Silver parallel</td><td style={td}>{usd(p.legs.baseParallel)}</td></tr>
                <tr><td style={td}>EV legs — Insert</td><td style={td}>{usd(p.legs.insert)}</td></tr>
              </>
            ) : null}
            {hasLegs && p.packType === "fotl" ? (
              <tr><td style={td}>EV legs — FOTL-exclusive parallel</td><td style={td}>{usd(p.legs.fotlExclusive)}</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {p.labels.length ? (
        <div style={{ marginTop: 12 }}>
          {p.labels.map((l) => (
            <div key={l.label} style={{ marginTop: 6 }}>
              <div style={{ fontFamily: mono, fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>{l.label} (Panini)</div>
              <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                {l.lines.map((line) => (
                  <li key={line} style={{ fontFamily: mono, fontSize: 12, lineHeight: 1.5, color: "var(--rpc-text-secondary)" }}>{line}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : null}

      <div style={{ marginTop: 10 }}>
        <Note>Updated {ptStamp(p.updatedAt)}{modeled && p.modelNote ? ` · model ${p.modelNote.split(" · ")[0]}` : ""}</Note>
        {modeled && includesUnlistedEstimate(p.modelNote) ? (
          <Note>This EV includes an estimate for rarer cards nobody has listed yet. Each is priced from the same player&apos;s other cards and from listed cards of the same parallel.</Note>
        ) : null}
        {modeled && p.evFloor ? (
          <Note>EV is a floor: some of this pack&apos;s rarer cards aren&apos;t in our catalogue yet (Panini lists a card only once it&apos;s been for sale), so their value is missing from the average.</Note>
        ) : null}
      </div>
    </section>
  )
}

/**
 * The short reason under "Not modeled", from the board's own model_note — never a blanket claim.
 * Since 2026-10-10 most Panini products ARE priced, so "RPC doesn't price this product's cards" is
 * false for a pack whose guaranteed contents are a choice/range, or whose slots lack sales.
 */
/**
 * 2026-12-06: the tier-composition model (panini_pack_ev_board's tier branch) prices cards that are not in the
 * catalogue yet, and its model note says so. The card must say it too: the EV is partly an estimate.
 */
export function includesUnlistedEstimate(note: string | null | undefined): boolean {
  return (note ?? "").toLowerCase().includes("cards nobody has listed yet")
}

export function notModeledReason(note: string | null | undefined): string {
  const n = (note ?? "").toLowerCase()
  if (n.includes("choice, a range or a mixed pool")) return "its contents aren't fixed slots"
  if (n.includes("not enough recorded sales")) return "not enough card sales for every slot yet"
  if (n.includes("sales model for this product needs")) return "not enough card sales yet"
  if (n.includes("standard hobby and fotl packs only")) return "this pack's contents differ from the modeled packs"
  // 2026-10-18: the WC FOTL gate (panini_pack_ev_board) withholds EV while under 90 % of the
  // exclusive cards still in packs are indexed. The cards ARE priced, so the fallback below would be false.
  if (n.includes("fotl-exclusive cards still in these packs are indexed")) return "only part of its exclusive-card supply is indexed"
  return "RPC doesn't price this product's cards yet"
}

/** "FOTL" alone is ambiguous once two products each have a FOTL pack — name the product when it isn't WC. */
function historyLabel(h: { packId?: string; packType: string }, products: PaniniPackProduct[]): string {
  const prod = h.packId ? products.find((p) => p.id === h.packId) : undefined
  // The pack's CURRENT type, not the one stamped on an old history row (rows captured before
  // 2026-10-03 call every secondary pack "hobby").
  const t = prod?.packType ?? h.packType
  const type = t === "fotl" ? "FOTL" : t ? t.charAt(0).toUpperCase() + t.slice(1) : t
  if (!prod || prod.evModeled === true) return type
  // An un-typed secondary pack is named by itself — "<product> · Pack" names a dozen packs at once.
  if (t === "pack" && prod.name) return prod.name
  return prod.productName ? `${prod.productName} · ${type}` : prod.name ?? type
}

/** Panini's sport label ("WOMENS BASKETBALL") as a filter key; null when the pack has none. */
function sportKey(s: string | null | undefined): string | null {
  return typeof s === "string" && s.trim() ? s.trim().toUpperCase() : null
}
function sportLabel(key: string): string {
  return key.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
}

/**
 * How many pack cards the tab shows before "Show all N packs" (2026-12-23). The tab rendered every card:
 * 394 of them on 12-23, 273,152 px on a 390 px phone (411 screens), with the price trail under all of it.
 * Trevor's 11-28 rule: a long list may not bury what is under it. Each card is a full panel (~700 px on a
 * phone), so the cap is small and applies at every width.
 */
export const PANINI_PACKS_INITIAL = 8

/** The pack id a `#panini-pack-<id>` fragment names; null for any other fragment. */
export function packIdFromHash(hash: string): string | null {
  const m = /^#panini-pack-(.+)$/.exec(hash)
  if (!m) return null
  try {
    return decodeURIComponent(m[1])
  } catch {
    return m[1]
  }
}

/**
 * The cards to render and how many the cap is holding back. A card the URL fragment names is never held
 * back: the list opens as far as that card needs, so a link to it lands on it.
 */
export function capPackCards<T extends { id: string }>(shown: T[], opts: { open: boolean; hashId: string | null; initial?: number }): { cards: T[]; hidden: number } {
  const initial = opts.initial ?? PANINI_PACKS_INITIAL
  if (opts.open || shown.length <= initial) return { cards: shown, hidden: 0 }
  const at = opts.hashId === null ? -1 : shown.findIndex((p) => p.id === opts.hashId)
  if (at >= initial) return { cards: shown, hidden: 0 }
  return { cards: shown.slice(0, initial), hidden: shown.length - initial }
}

export default function PaniniPackMarket() {
  const [data, setData] = useState<PaniniPackMarketResponse | null>(null)
  const [failed, setFailed] = useState(false)
  const [methodOpen, setMethodOpen] = useState(false)
  // Sport filter (2026-10-03): the secondary pack listings brought in ~350 pack pages across five
  // sports; one undifferentiated list stopped being readable. "" = all sports.
  const [sport, setSport] = useState("")
  // 2026-11-26: the league / brand scope shared by every Panini tab (replaces the sport chips when it loads).
  const scope = usePaniniScope()
  // 2026-12-24: one product (?product=<slug>); narrower than the league, so it wins.
  const one = usePaniniProductScope()
  // 2026-12-23: the list is capped (see PANINI_PACKS_INITIAL). `openFor` is the filter the reader opened the
  // full list under, so changing the sport or scope starts a new, capped list with its own count.
  const [openFor, setOpenFor] = useState<string | null>(null)
  // A link to one card (`#panini-pack-<id>`, the Sniper's rows above the list) must reach a card the cap hides.
  const [hashId, setHashId] = useState<string | null>(null)
  const listTop = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const read = () => setHashId(packIdFromHash(typeof window === "undefined" ? "" : window.location.hash))
    read()
    window.addEventListener("hashchange", read)
    return () => window.removeEventListener("hashchange", read)
  }, [])

  useEffect(() => {
    let cancelled = false
    fetchJson<PaniniPackMarketResponse>("/api/panini-pack-market").then((r) => {
      if (cancelled) return
      // The discriminator is `ok`, never the payload: a failed read is not an empty board.
      if (!r.ok || !r.json || !Array.isArray(r.json.products)) {
        setFailed(true)
        return
      }
      setData(r.json)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // The browser's own jump to a fragment happens before the cards exist (they arrive with the fetch), and
  // cannot reach a card the cap was hiding. Once the named card is rendered, bring it into view.
  const loaded = data !== null
  useEffect(() => {
    if (!loaded || hashId === null) return
    const el = document.getElementById(`panini-pack-${hashId}`)
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "start" })
  }, [loaded, hashId])

  if (failed) {
    return (
      <div role="alert" style={{ padding: "16px 20px", background: "var(--rpc-red-bg)", border: "1px solid var(--rpc-red-border)", borderRadius: 8 }}>
        <div style={{ fontFamily: display, fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)", textTransform: "uppercase" }}>Couldn&apos;t load packs</div>
        <Note>Pack market is unavailable right now.</Note>
      </div>
    )
  }
  if (!data) {
    return (
      <div aria-busy="true" style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="rpc-skeleton" style={{ width: 150, height: 72, borderRadius: 8 }} />
        ))}
      </div>
    )
  }

  const history = data.history
  const sportCounts = new Map<string, number>()
  for (const p of data.products) {
    const sp = sportKey(p.sport)
    if (sp) sportCounts.set(sp, (sportCounts.get(sp) ?? 0) + 1)
  }
  const sports = [...sportCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const scoped = !one.slug && scope.slug !== "" && !!scope.index
  const scopeCounts = countByProperty(scope.index, data.products, (p) => p.productSetId)
  const shown = data.products.filter(
    (p) => (!sport || sportKey(p.sport) === sport) && (!scoped || propertyOfSetId(scope.index, p.productSetId) === scope.slug) && (!one.setIds || (p.productSetId != null && one.setIds.has(p.productSetId))),
  )
  const filterKey = `${sport}|${scoped ? scope.slug : ""}|${one.setIds ? one.slug : ""}`
  const capped = capPackCards(shown, { open: openFor === filterKey, hashId })

  return (
    <div>
      {/* h2, not h1 (2026-11-23): the collection banner owns this page's h1 ("… — Packs"), and the Market tab's Packs section has its own; an h1 here made two (served HTML, 11-23). */}
      <h2 style={{ fontFamily: display, fontWeight: 900, fontSize: 24, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "0 0 6px" }}>
        Panini — Pack Market
      </h2>
      {/* 2026-12-26 (phone design pass): 160 words, 307px on a phone above the first pack. Every
          sentence is kept and a desktop reads them in the same order. On a phone the one sentence
          that is METHOD (how each kind of pack is modeled) sits behind "How pack EV is modeled";
          what the figures are and how to read them (typical pull first; the mean is indicative,
          not a sale price) stay drawn.  The id and test id do not begin "panini-pack-":
          that prefix is how this file's pack cards are found. */}
      <Note>
        Sealed Panini NFT packs, bought and sold on Panini&apos;s own marketplace. Prices and supply are Panini&apos;s market
        stats as of RPC&apos;s last walk.{" "}
        <span className="rpc-phone-fold" id="pack-ev-method-note" data-open={methodOpen ? "true" : "false"}>
          Pack EV is modeled for the standard Hobby and FOTL packs from their odds, with each card at its
          latest FMV — some of those FMVs rest on old sales or on asks alone — and for other packs from the contents Panini guarantees on
          the pack page, priced from those cards&apos; recent sales; packs with a choice or range of contents, or too few card sales, show
          market stats and say so.{" "}
        </span>
        Read the typical pull first: it adds up the median card for each slot in the pack — a stand-in for an ordinary pack, not a simulated median pack. The mean is dragged up by chase cards most
        packs never contain, and it is priced off FMV on a listing-fed index, so it is indicative pull value, not what the cards would sell for.{" "}
        <button
          type="button"
          className="rpc-clamp-toggle"
          data-testid="pack-ev-method-toggle"
          aria-expanded={methodOpen}
          aria-controls="pack-ev-method-note"
          onClick={() => setMethodOpen((o) => !o)}
        >
          {methodOpen ? <>Hide the method &#9652;</> : <>How pack EV is modeled &#9662;</>}
        </button>
      </Note>

      <div style={{ marginTop: 12 }}>
        <PaniniCoverageNote coverage={data.coverage} failed={data.coverage_error} />
      </div>

      {data.refresh_behind === true ? (
        <div role="status" data-testid="panini-packs-refresh-behind" style={{ marginTop: 12, padding: "8px 12px", background: "var(--rpc-red-bg)", border: "1px solid var(--rpc-red-border)", borderRadius: 6 }}>
          <Note>
            {data.newest_updated_at
              ? `RPC last read any Panini pack's market stats ${ptStamp(data.newest_updated_at)}${data.refresh_behind_after_hours ? `, more than ${data.refresh_behind_after_hours} h ago` : ""}. Every price below is at least that old.`
              : "RPC has no refresh time for any Panini pack, so the prices below may not be current."}
          </Note>
        </div>
      ) : null}

      {data.products.length === 0 ? (
        <div style={{ marginTop: 16 }}>
          <Note>No Panini pack products are tracked.</Note>
        </div>
      ) : (
        <>
          <PaniniProductStrip collection="panini-blockchain" slug={one.slug} name={one.name} state={one.state} clear={one.clear} />
          {!one.slug ? <PaniniScopeBar scope={scope} counts={scopeCounts} total={data.products.length} /> : null}
          {/* A long list of sports is one select on a phone (2026-12-26): 17 chips wrapped to
              seven rows there, about 330px above the first pack. Both controls are rendered and
              the stylesheet draws one (`.rpc-off-phone` / `.rpc-on-phone`), so nothing waits on
              a measurement. A short list stays chips at every width. */}
          {sports.length > 1 && !scope.index && !one.slug && sports.length + 1 > SPORT_CHIPS_AS_SELECT_OVER ? (
            <select
              aria-label="Filter packs by sport"
              className="rpc-filter-select rpc-on-phone"
              data-testid="panini-sport-select"
              value={sport}
              onChange={(e) => setSport(e.target.value)}
              style={{ marginTop: 16, width: "100%", minHeight: 44 }}
            >
              {[["", data.products.length] as [string, number], ...sports].map(([key, n]) => (
                <option key={key || "all"} value={key}>{key ? sportLabel(key) : "All"} · {n}</option>
              ))}
            </select>
          ) : null}
          {sports.length > 1 && !scope.index && !one.slug ? (
            <div role="group" aria-label="Filter packs by sport" className={sports.length + 1 > SPORT_CHIPS_AS_SELECT_OVER ? "rpc-off-phone" : undefined} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 16 }}>
              {[["", data.products.length] as [string, number], ...sports].map(([key, n]) => (
                <button
                  key={key || "all"}
                  type="button"
                  aria-pressed={sport === key}
                  onClick={() => setSport(key)}
                  style={{
                    fontFamily: mono, fontSize: 11, letterSpacing: "0.08em", textTransform: "uppercase", cursor: "pointer",
                    padding: "6px 10px", borderRadius: 6, minHeight: 32,
                    background: sport === key ? "var(--rpc-red-bg)" : "var(--rpc-surface)",
                    border: `1px solid ${sport === key ? "var(--rpc-red-border)" : "var(--rpc-border)"}`,
                    color: "var(--rpc-text-primary)",
                  }}
                >
                  {key ? sportLabel(key) : "All"} · {n}
                </button>
              ))}
            </div>
          ) : null}
          {sport || scoped || one.setIds ? (
            <div style={{ marginTop: 8 }} data-testid="panini-packs-filtered">
              <Note>
                Showing {shown.length} of {data.products.length} packs{scoped && scope.name ? ` · ${scope.name}` : ""}.
                {shown.length === 0 ? (one.setIds ? " RPC tracks no pack of this product." : " No pack RPC tracks sits under this one right now.") : ""}
              </Note>
            </div>
          ) : null}
          {/* 2026-12-21: the Pack Sniper, folded onto Panini's pack pages (each card below is one). */}
          <PaniniPackSniper products={shown} refreshBehind={data.refresh_behind === true} />
          <div ref={listTop} style={{ scrollMarginTop: 72 }} />
          {capped.cards.map((p) => <ProductCard key={p.id} p={p} staleAfterHours={data.stale_after_hours} />)}
          {shown.length > PANINI_PACKS_INITIAL ? (
            <div style={{ margin: "16px 0 0", display: "flex", justifyContent: "center" }}>
              <button
                type="button"
                className="rpc-btn-ghost"
                data-testid="panini-packs-show-all"
                aria-expanded={capped.hidden === 0}
                onClick={() => {
                  if (capped.hidden > 0) {
                    setOpenFor(filterKey)
                    return
                  }
                  // Closing also lets go of a card the fragment named, or the list would stay open for it.
                  setOpenFor(null)
                  setHashId(null)
                  const top = listTop.current
                  if (top && typeof top.scrollIntoView === "function") top.scrollIntoView({ block: "start" })
                }}
              >
                {capped.hidden === 0 ? <>Show fewer &#9652;</> : <>Show all {shown.length} packs &#9662;</>}
              </button>
            </div>
          ) : null}
        </>
      )}
      {data.details_error ? (
        <div style={{ marginTop: 8 }}>
          <Note>Pack contents and top-sale figures couldn&apos;t be loaded right now.</Note>
        </div>
      ) : null}

      <section style={{ marginTop: 24 }}>
        <h2 style={{ fontFamily: display, fontWeight: 800, fontSize: 16, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "0 0 10px" }}>
          Price trail — last {data.history_days} days
        </h2>
        {data.history_error || history === null ? (
          <Note>Couldn&apos;t load the price trail right now.</Note>
        ) : history.length === 0 ? (
          <Note>No pack price changes were recorded in the last {data.history_days} days.</Note>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 420 }}>
              <thead>
                <tr>
                  <th scope="col" style={th}>Seen</th>
                  <th scope="col" style={th}>Pack</th>
                  <th scope="col" style={th}>Floor</th>
                  <th scope="col" style={th}>Recent sale</th>
                  <th scope="col" style={th}>Sealed</th>
                </tr>
              </thead>
              <tbody>
                {history.slice(0, 40).map((h, i) => (
                  <tr key={`${h.packId ?? h.packType}-${h.observedAt}-${i}`}>
                    <td style={td}>{ptStamp(h.observedAt)}</td>
                    <td style={td}>{historyLabel(h, data.products)}</td>
                    <td style={td}>{usd(h.floorUsd)}</td>
                    <td style={td}>{usd(h.recentSaleUsd)}</td>
                    <td style={td}>{count(h.packsRemaining)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Note>One row per recorded change, newest first{history.length > 40 ? ` (latest 40 of ${history.length})` : ""}.</Note>
          </div>
        )}
      </section>
    </div>
  )
}
