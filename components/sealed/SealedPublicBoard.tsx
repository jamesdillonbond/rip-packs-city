"use client"

/**
 * The public sealed-product board body (/sealed, and its preview on /admin/sealed).
 * Presentational: the server hands it one game's rows. Filters and sorts are local.
 *
 * Honesty: a failed read says so (never "no products"); an unknown MSRP, spread or change
 * renders "—"; a spread is shown only against a seeded MSRP. Prices are TCGplayer market
 * prices via TCGCSV, credited on the page.
 */
import { useEffect, useMemo, useRef, useState } from "react"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"
import Link from "next/link"
import { SEALED_GAMES, SEALED_GAME_LABEL, type SealedGame } from "@/lib/sealed/release-alert"
import { TCGPLAYER_CREDIT } from "@/lib/physical/price-credit"
import { PRODUCT_TYPE_LABEL, SEALED_DISCLOSURE, type SealedPublicBoard as Board, type SealedPublicRow, type SealedSort } from "@/lib/sealed/public-board-shape"

type Sort = SealedSort
const SORTS: { key: Sort; label: string; blurb: string }[] = [
  { key: "spread", label: "Above MSRP", blurb: "Products with a known MSRP, by how far today's market price sits above it. The rest follow by price." },
  { key: "below", label: "Below MSRP", blurb: "Released products selling under their launch price today, furthest below first. Pre-orders and products with no MSRP on file are left out." },
  { key: "change7", label: "Moved this week", blurb: "Market price up or down 5% or more against our read 7–10 days ago, biggest move first. Only products with a listing within 1.5× their market price, so one odd sale cannot top the list." },
  { key: "market", label: "Most valuable", blurb: "Highest market price first." },
  { key: "change30", label: "Moving (30 days)", blurb: "Biggest rise in market price against our read 30–37 days ago. Only products with a listing within 1.5× their market price, so one odd sale cannot top the list." },
]

function usd(v: number | null): string {
  if (v == null) return "—"
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function pct(v: number | null): string {
  if (v == null) return "—"
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`
}

export function sortSealedRows(rows: SealedPublicRow[], sort: Sort): SealedPublicRow[] {
  const out = rows.slice()
  if (sort === "market") out.sort((a, b) => b.market_usd - a.market_usd)
  else if (sort === "below") return out.filter((r) => r.spread_pct != null && r.spread_pct < 0).sort((a, b) => (a.spread_pct as number) - (b.spread_pct as number))
  else if (sort === "change7") return out.filter((r) => r.change_7d_pct != null && Math.abs(r.change_7d_pct) >= 5).sort((a, b) => Math.abs(b.change_7d_pct as number) - Math.abs(a.change_7d_pct as number) || b.market_usd - a.market_usd)
  else if (sort === "change30") out.sort((a, b) => (b.change_30d_pct ?? -Infinity) - (a.change_30d_pct ?? -Infinity) || b.market_usd - a.market_usd)
  else out.sort((a, b) => (b.spread_pct ?? -Infinity) - (a.spread_pct ?? -Infinity) || b.market_usd - a.market_usd)
  return out
}

const INITIAL = 30

/** `basePath` makes the game tabs links (`/sealed?game=…`); `onGame` makes them buttons (the admin preview). */
export default function SealedPublicBoard({ board, basePath, onGame, games = SEALED_GAMES, initialSort = "spread" }: { board: Board; basePath?: string; onGame?: (g: SealedGame) => void; games?: readonly SealedGame[]; initialSort?: SealedSort }) {
  // SERVER mode (the public page): the rows were read for one view and one type, so the view and type
  // controls are LINKS that re-read the board, and the page can say "first N of M". CLIENT mode (the admin
  // preview, or a board read without a view) sorts and filters the rows it was handed.
  const server = !!basePath && board.ok && board.view !== undefined
  const [typeState, setType] = useState<string>("all")
  const [sortState, setSort] = useState<Sort>(initialSort)
  const [all, setAll] = useState(false)
  const type = server && board.ok ? board.type ?? "all" : typeState
  const sort: Sort = server && board.ok ? (board.view as Sort) : sortState
  const rows = useMemo(() => (board.ok ? board.rows : []), [board])
  const types = useMemo(
    () => (board.ok && board.types?.length ? board.types.map((t) => t.type) : Array.from(new Set(rows.map((r) => r.product_type)))),
    [board, rows],
  )
  const shown = useMemo(() => sortSealedRows(type === "all" ? rows : rows.filter((r) => r.product_type === type), sort), [rows, type, sort])
  const total = server && board.ok && typeof board.total === "number" ? board.total : null
  const query = server && board.ok ? board.query ?? null : null
  const href = (o: { sort?: Sort; type?: string; q?: string | null }) => {
    const q = new URLSearchParams({ game: board.game })
    const so = o.sort ?? sort
    const ty = o.type ?? type
    if (so !== "spread") q.set("sort", so)
    if (ty !== "all") q.set("type", ty)
    const qq = o.q === undefined ? query : o.q
    if (qq) q.set("q", qq)
    return `${basePath ?? "/sealed"}?${q.toString()}`
  }
  const emptyGame = rows.length === 0 && (!server || (sort === "spread" && type === "all" && !query))
  const visible = all ? shown : shown.slice(0, INITIAL)

  // On a phone the chip rows scroll sideways, and a chosen chip far along a row (Lorcana, "Moved this week") opened
  // half off-screen. Bring each row's current chip into view, scrolling only the row (never the page).
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    rootRef.current?.querySelectorAll("nav").forEach((nav) => revealCurrentChip(nav))
  }, [board, sort, type])

  return (
    <div ref={rootRef}>
      <nav aria-label="Game" style={{ ...chipRow, marginBottom: 10 }}>
        {games.map((g) =>
          onGame ? (
            <button key={g} aria-pressed={g === board.game} onClick={() => onGame(g)} style={chip(g === board.game)}>
              {SEALED_GAME_LABEL[g]}
            </button>
          ) : (
            <Link key={g} href={`${basePath ?? "/sealed"}?game=${g}${sort === "spread" ? "" : `&sort=${sort}`}`} aria-current={g === board.game ? "page" : undefined} style={chip(g === board.game)}>
              {SEALED_GAME_LABEL[g]}
            </Link>
          ),
        )}
      </nav>

      {!board.ok ? (
        <p data-testid="sealed-unavailable" style={muted}>Couldn&apos;t load sealed prices just now. That says nothing about the market — reload to try again.</p>
      ) : emptyGame ? (
        <p data-testid="sealed-empty" style={muted}>No {SEALED_GAME_LABEL[board.game]} product priced at $5 or more in the last two weeks.</p>
      ) : (
        <>
          {server ? (
            <>
              {/* A plain GET form: works without JS, keeps the game, view and type. */}
              <form role="search" action={basePath} method="get" style={{ display: "flex", gap: 6, marginBottom: 8 }}>
                <input type="hidden" name="game" value={board.game} />
                {sort !== "spread" ? <input type="hidden" name="sort" value={sort} /> : null}
                {type !== "all" ? <input type="hidden" name="type" value={type} /> : null}
                <label htmlFor="sealed-q" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Search {SEALED_GAME_LABEL[board.game]} products</label>
                <input id="sealed-q" name="q" type="search" defaultValue={query ?? ""} maxLength={60} placeholder={`Search ${SEALED_GAME_LABEL[board.game]} sets and products`}
                  style={{ flex: 1, minWidth: 0, fontSize: 16, padding: "8px 12px", borderRadius: 999, border: "1px solid var(--rpc-border)", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)", fontFamily: "var(--font-mono)" }} />
                <button type="submit" style={chip(false)}>Search</button>
                {query ? <Link href={href({ q: null })} style={chip(false)}>Clear</Link> : null}
              </form>
              <nav aria-label="View" style={{ ...chipRow, marginBottom: 6 }}>
                {SORTS.map((s) => (
                  <Link key={s.key} href={href({ sort: s.key })} aria-current={sort === s.key ? "page" : undefined} style={chip(sort === s.key)}>
                    {s.label}
                  </Link>
                ))}
              </nav>
              <nav aria-label="Product type" style={{ ...chipRow, marginBottom: 8 }}>
                <Link href={href({ type: "all" })} aria-current={type === "all" ? "page" : undefined} style={chip(type === "all")}>All</Link>
                {types.map((t) => (
                  <Link key={t} href={href({ type: t })} aria-current={type === t ? "page" : undefined} style={chip(type === t)}>
                    {PRODUCT_TYPE_LABEL[t] ?? t}
                  </Link>
                ))}
              </nav>
            </>
          ) : (
            <>
              <div role="tablist" aria-label="Sort" onKeyDown={onTablistKeyDown} tabIndex={-1} style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>
                {SORTS.map((s) => (
                  <button key={s.key} role="tab" aria-selected={sort === s.key} tabIndex={sort === s.key ? 0 : -1} onClick={() => { setSort(s.key); setAll(false) }} style={chip(sort === s.key)}>
                    {s.label}
                  </button>
                ))}
              </div>
              <div aria-label="Product type" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                <button aria-pressed={type === "all"} onClick={() => { setType("all"); setAll(false) }} style={chip(type === "all")}>All</button>
                {types.map((t) => (
                  <button key={t} aria-pressed={type === t} onClick={() => { setType(t); setAll(false) }} style={chip(type === t)}>
                    {PRODUCT_TYPE_LABEL[t] ?? t}
                  </button>
                ))}
              </div>
            </>
          )}
          <p style={{ ...muted, margin: "0 0 12px" }}>{SORTS.find((s) => s.key === sort)?.blurb}</p>
          {shown.length === 0 ? (
            <p data-testid="sealed-none-in-view" style={muted}>
              {query ? `No ${SEALED_GAME_LABEL[board.game]} product matching “${query}”${type === "all" ? "" : ` (${(PRODUCT_TYPE_LABEL[type] ?? type).toLowerCase()})`}${sort === "below" ? " is selling below its MSRP right now" : sort === "change7" ? " moved 5% or more this week" : " priced at $5 or more in the last two weeks"}.` : sort === "below" ? `No released ${SEALED_GAME_LABEL[board.game]} product with an MSRP on file is selling below it right now${type === "all" ? "" : " in this product type"}.` : sort === "change7" ? `No ${SEALED_GAME_LABEL[board.game]} ${type === "all" ? "product" : (PRODUCT_TYPE_LABEL[type] ?? type).toLowerCase()} moved 5% or more this week.` : `No ${SEALED_GAME_LABEL[board.game]} ${type === "all" ? "product" : (PRODUCT_TYPE_LABEL[type] ?? type).toLowerCase()} priced at $5 or more in the last two weeks.`}
            </p>
          ) : null}
          <ul data-testid="sealed-rows" style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
            {visible.map((r) => (
              <li key={r.product_id} style={{ position: "relative", display: "grid", gridTemplateColumns: "56px minmax(0,1fr) auto", gap: 10, alignItems: "center", background: "var(--rpc-surface)", border: "1px solid var(--rpc-border-subtle)", borderRadius: 8, padding: 8 }}>
                <div style={{ width: 56, height: 56, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--rpc-black)", borderRadius: 6, overflow: "hidden" }}>
                  {r.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.image_url} alt="" loading="lazy" style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
                  ) : null}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {server ? (
                      // The product's own page (price history, 2026-12-21). prefetch off: a list of 30+ links to a
                      // dynamic page must not fire 30 reads on view (the franchise-hub prefetch storm).
                      <Link href={`/sealed/${r.product_id}`} prefetch={false} style={{ color: "inherit", textDecoration: "none" }}>
                        {r.name}
                        {/* the whole row is the tap target (a 17 px name line was too small on a phone) */}
                        <span aria-hidden="true" style={{ position: "absolute", inset: 0, borderRadius: 8 }} />
                      </Link>
                    ) : r.tcgplayer_url ? (
                      <a href={r.tcgplayer_url} target="_blank" rel="noopener noreferrer nofollow" style={{ color: "inherit", textDecoration: "none" }}>
                        {r.name}
                        <span aria-hidden="true" style={{ position: "absolute", inset: 0, borderRadius: 8 }} />
                      </a>
                    ) : r.name}
                  </div>
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {PRODUCT_TYPE_LABEL[r.product_type] ?? r.product_type} · {r.set}
                  </div>
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)" }}>
                    MSRP {usd(r.msrp_usd)}{r.msrp_standard ? " (store standard)" : ""} · 7d {pct(r.change_7d_pct)} · 30d {pct(r.change_30d_pct)}
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, color: "var(--rpc-text-primary)" }}>{usd(r.market_usd)}</div>
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)" }}>{sort === "change7" && r.change_7d_pct != null ? `${pct(r.change_7d_pct)} this week` : r.preorder ? `pre-order${r.released_on ? ` · out ${r.released_on}` : ""}` : r.spread_pct == null ? "no MSRP on file" : `${pct(r.spread_pct)} vs MSRP`}</div>
                </div>
              </li>
            ))}
          </ul>
          {shown.length > INITIAL && !all ? (
            <button onClick={() => setAll(true)} style={{ ...chip(false), marginTop: 10 }}>Show all {shown.length}</button>
          ) : null}
          {total != null && total > rows.length ? (
            <p data-testid="sealed-partial" style={{ ...muted, marginTop: 10 }}>
              This view holds {total.toLocaleString("en-US")} products; the first {rows.length.toLocaleString("en-US")} are listed. Pick a product type to narrow it.
            </p>
          ) : null}
        </>
      )}
      <p style={{ ...muted, marginTop: 16, fontSize: 11 }}>
        Market prices are TCGplayer&apos;s market price, via TCGCSV, read nightly
        {board.ok && board.pricedOn ? ` (latest ${board.pricedOn})` : ""}. MSRP is shown only where we hold a sourced launch price (“store standard” marks a Pokémon Center ETB priced at the $59.99 every Pokémon Center ETB we could read carries, not read for that product); a product not yet released shows its pre-order price and no vs-MSRP figure.
        Changes compare with our own earlier nightly reads. Not advice to buy or sell. {SEALED_DISCLOSURE} {TCGPLAYER_CREDIT}
      </p>
    </div>
  )
}

/** One scrolling line of chips instead of three wrapped rows: on a 320 px phone the wrapped controls filled the first screen. */
/** Scroll a sideways chip row so its aria-current chip is fully visible. Exported for the test. */
export function revealCurrentChip(nav: Element, margin = 12): void {
  const cur = nav.querySelector('[aria-current="page"], [aria-pressed="true"]')
  if (!cur) return
  const n = nav.getBoundingClientRect()
  const c = cur.getBoundingClientRect()
  if (c.right > n.right) nav.scrollLeft += c.right - n.right + margin
  else if (c.left < n.left) nav.scrollLeft -= n.left - c.left + margin
}

const chipRow: React.CSSProperties = { display: "flex", flexWrap: "nowrap", gap: 6, overflowX: "auto", WebkitOverflowScrolling: "touch", scrollbarWidth: "thin", paddingBottom: 2 }

const muted: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-muted)" }

function chip(active: boolean): React.CSSProperties {
  return {
    flexShrink: 0,
    whiteSpace: "nowrap",
    padding: "6px 12px",
    borderRadius: 999,
    border: `1px solid ${active ? "var(--rpc-red)" : "var(--rpc-border)"}`,
    background: active ? "var(--rpc-red-fill)" : "transparent",
    // brand-exception: white label on the red fill — theme-independent
    color: active ? "#fff" : "var(--rpc-text-secondary)",
    fontFamily: "var(--font-mono)",
    fontSize: 12,
    cursor: "pointer",
    textDecoration: "none",
  }
}
