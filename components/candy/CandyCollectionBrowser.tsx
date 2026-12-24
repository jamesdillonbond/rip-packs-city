"use client"

// components/candy/CandyCollectionBrowser.tsx
//
// Browse every Candy collection (2026-12-24; Trevor: "a smooth UI for navigating all of the Candy collections").
// Used by /candy-mlb/browse and, with `fixedBrand`, by each league / brand page. The whole catalogue is already in
// the page (~390 rows), so search and every filter answer instantly with no request.
//   · A comic's issues fold into one tile that opens in place ("Absolute Batman (2024) · 12 issues").
//   · The address keeps the view, and the history entry keeps the tile that was opened, so Back lands on it.
//   · With a Candy wallet on this device (or saved on the account) tiles say how many different cards are held.
// HONESTY: "No ask" = no confirmed ask; "Not on sale yet" = every card is still in Candy's own wallets; a failed
// holdings read says so and never reads as holding nothing. ⛔ The word "property" never renders.

import Link from "next/link"
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import CandyCollectionArt from "@/components/candy/CandyCollectionArt"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { getOwnerKeyForChain, ownerKeyMatchesChain } from "@/lib/owner-key"
import { fetchSavedWalletForCollection } from "@/lib/profile/saved-wallet-for-collection"
import { toCandyCollectionsProgress } from "@/lib/candy/collections-progress"
import { fmtCount, fmtUsd } from "@/components/entity/_shared"
import {
  CANDY_BROWSE_DEFAULT,
  CANDY_SORTS,
  browseEntries,
  candySetHref,
  comicIssue,
  filterCollections,
  lineOptions,
  readBrowseParams,
  writeBrowseParams,
  yearOptions,
  type CandyBrand,
  type CandyBrowseEntry,
  type CandyBrowseState,
  type CandyCollectionItem,
  type CandySort,
} from "@/lib/candy/collection-browse"

const PAGE = 24
const TILE_SIZES = "(max-width: 640px) 32vw, 180px"

// The server paints the default view (the page is cached for everyone); the reader's address and history entry are
// read on arrival. Neither changes under the page except by its own hand, so there is nothing to subscribe to.
const noSubscription = () => () => {}
type Remembered = { shown?: number; key?: string }
const remembered = (): Remembered | undefined => (window.history.state as { rpcCandyBrowse?: Remembered } | null)?.rpcCandyBrowse

type Held = Map<string, { owned: number; of: number }>
type HeldState = { status: "none" } | { status: "loading" } | { status: "failed" } | { status: "ok"; held: Held }

/** The wallet this device (or account) knows for Candy, and what it holds per collection. */
function useCandyHoldings(collection: string): HeldState {
  const [state, setState] = useState<HeldState>({ status: "none" })
  useEffect(() => {
    let cancelled = false
    const load = (wallet: string) => {
      setState({ status: "loading" })
      fetchJson<unknown>(`/api/candy-collections-progress?wallet=${encodeURIComponent(wallet)}`).then((r) => {
        if (cancelled) return
        const p = r.ok ? toCandyCollectionsProgress(r.json) : null
        if (!p) return setState({ status: "failed" })
        const held: Held = new Map()
        for (const c of p.collections) if (c.set_slug) held.set(`${c.brand ?? "-"}/${c.set_slug}`, { owned: c.owned_editions, of: c.editions })
        setState({ status: "ok", held })
      })
    }
    // ⛔ A Solana key only: a Flow wallet is never sent to a Candy read (lib/owner-key.ts).
    const key = getOwnerKeyForChain("solana")
    if (key && ownerKeyMatchesChain(key, "solana")) load(key)
    else
      fetchSavedWalletForCollection(collection).then((w) => {
        if (!cancelled && w && ownerKeyMatchesChain(w, "solana")) load(w)
      })
    return () => {
      cancelled = true
    }
  }, [collection])
  return state
}

const issuesWord = (n: number) => `${fmtCount(n)} issues`

function Meta({ ask, sales, cards, unsold }: { ask: number | null; sales: number; cards: number; unsold: boolean }) {
  return (
    <span className="rpc-cb-meta">
      <span style={{ color: ask !== null ? "var(--rpc-text-primary)" : "var(--rpc-text-muted)" }}>
        {unsold ? "Not on sale yet" : ask !== null ? `From ${fmtUsd(ask)}` : "No ask"}
      </span>
      <span>{sales > 0 ? `${fmtCount(sales)} ${sales === 1 ? "sale" : "sales"} in 90d` : `${fmtCount(cards)} cards`}</span>
    </span>
  )
}

function heldIn(entry: CandyBrowseEntry, held: Held | null): string | null {
  if (!held) return null
  if (entry.items.length > 1) {
    const n = entry.items.filter((i) => held.has(i.key)).length
    return n > 0 ? `You hold ${n} of ${entry.items.length}` : null
  }
  const h = held.get(entry.items[0].key)
  return h ? `You hold ${fmtCount(h.owned)} of ${fmtCount(h.of)}` : null
}

export default function CandyCollectionBrowser({
  collection,
  brands,
  items,
  fixedBrand,
}: {
  collection: string
  brands: CandyBrand[]
  items: CandyCollectionItem[]
  /** A league / brand page: only that brand, and no brand row. */
  fixedBrand?: string
}) {
  const index = useMemo(() => ({ brands, items }), [brands, items])
  const search = useSyncExternalStore(noSubscription, () => window.location.search, () => "")
  const arrived = useMemo(() => readBrowseParams(search, index, fixedBrand), [search, index, fixedBrand])
  const [picked, setView] = useState<CandyBrowseState | null>(null)
  const view = picked ?? arrived
  const kept = useSyncExternalStore(noSubscription, () => remembered()?.shown ?? 0, () => 0)
  const [more, setShown] = useState<number | null>(null)
  const shown = more ?? Math.max(PAGE, Math.min(kept, 1000))
  const [open, setOpen] = useState<string | null>(null)
  const holdings = useCandyHoldings(collection)
  const held = holdings.status === "ok" ? holdings.held : null
  const gridRef = useRef<HTMLUListElement | null>(null)

  // Back from a collection lands on the tile that was opened.
  useEffect(() => {
    const key = remembered()?.key
    if (!key) return
    const frame = requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const el = [...(gridRef.current?.querySelectorAll<HTMLElement>("[data-entry]") ?? [])].find((n) => n.dataset.entry === key)
        el?.scrollIntoView?.({ block: "center" })
      }),
    )
    return () => cancelAnimationFrame(frame)
  }, [])

  const update = (patch: Partial<CandyBrowseState>) => {
    const next = { ...view, ...patch }
    // A line or season of one brand means nothing in another.
    if (patch.brand !== undefined && patch.brand !== view.brand) {
      next.line = ""
      if (!yearOptions(items, next.brand).includes(next.year)) next.year = ""
    }
    setView(next)
    setShown(PAGE)
    setOpen(null)
    // Next's router follows a plain replaceState (it adds its own state); handing back the old state hides the change.
    window.history.replaceState(null, "", `${window.location.pathname}${writeBrowseParams(next, fixedBrand)}`)
  }

  const remember = (key: string) => {
    window.history.replaceState({ rpcCandyBrowse: { shown, key } }, "")
  }

  const heldKeys = useMemo(() => (held ? new Set(held.keys()) : null), [held])
  // ?mine=1 waits for the wallet: until it is known the list is not cut down to "nothing held".
  const effective = useMemo(() => ({ ...view, mine: view.mine && heldKeys !== null }), [view, heldKeys])
  const filtered = useMemo(() => filterCollections(index, effective, heldKeys), [index, effective, heldKeys])
  const entries = useMemo(() => browseEntries(filtered, view.sort), [filtered, view.sort])
  const visible = entries.slice(0, shown)

  const scoped = fixedBrand ? items.filter((i) => i.brand === fixedBrand) : items
  const lines = lineOptions(items, view.brand)
  const years = yearOptions(scoped, view.brand)
  const brandName = new Map(brands.map((b) => [b.slug, b.name]))
  const count = (slug: string) => items.reduce((n, i) => n + (i.brand === slug ? 1 : 0), 0)
  const heldHere = heldKeys ? scoped.filter((i) => heldKeys.has(i.key)).length : 0
  // A brand with a handful of collections needs no search box above them.
  const small = !!fixedBrand && scoped.length <= 8
  const pristine = writeBrowseParams(view, fixedBrand) === ""
  const fresh = pristine ? scoped.filter((i) => i.fresh).sort((a, b) => b.cards - a.cards) : []

  return (
    <section data-testid="candy-browser" className="rpc-cb" aria-label="Browse Candy collections">
      {small ? null : (
        <input
          type="search"
          value={view.q}
          onChange={(e) => update({ q: e.target.value })}
          placeholder={fixedBrand === "dc" ? "Search, e.g. absolute batman #3" : "Search, e.g. all-star 2024"}
          aria-label="Search collections"
          data-testid="candy-browser-search"
          className="rpc-cb-field rpc-cb-search"
        />
      )}

      {fixedBrand ? null : (
        <div role="group" aria-label="League or brand" className="rpc-cb-row" data-testid="candy-browser-brands">
          <button type="button" className="rpc-cb-pill" aria-pressed={view.brand === ""} onClick={() => update({ brand: "" })}>
            All {fmtCount(items.length)}
          </button>
          {[...brands]
            .map((b) => ({ ...b, n: count(b.slug) }))
            .filter((b) => b.n > 0)
            .sort((a, b) => b.n - a.n)
            .map((b) => (
              <button key={b.slug} type="button" className="rpc-cb-pill" aria-pressed={view.brand === b.slug} onClick={() => update({ brand: view.brand === b.slug ? "" : b.slug })}>
                {b.name} {fmtCount(b.n)}
              </button>
            ))}
        </div>
      )}
      {lines.length > 0 ? (
        <div role="group" aria-label="Line" className="rpc-cb-row" data-testid="candy-browser-lines">
          <button type="button" className="rpc-cb-pill rpc-cb-pill--sub" aria-pressed={view.line === ""} onClick={() => update({ line: "" })}>
            Every line
          </button>
          {lines.map((l) => (
            <button key={l.line} type="button" className="rpc-cb-pill rpc-cb-pill--sub" aria-pressed={view.line === l.line} onClick={() => update({ line: view.line === l.line ? "" : l.line })}>
              {l.line} {fmtCount(l.n)}
            </button>
          ))}
        </div>
      ) : null}
      {small ? null : (
        <div className="rpc-cb-row" role="group" aria-label="Sort and narrow">
          <select aria-label="Sort collections" value={view.sort} onChange={(e) => update({ sort: e.target.value as CandySort })} data-testid="candy-browser-sort" className="rpc-cb-field">
            {CANDY_SORTS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
          {pristine ? null : (
            <button type="button" className="rpc-cb-pill rpc-cb-pill--sub" data-testid="candy-browser-clear" onClick={() => update({ ...CANDY_BROWSE_DEFAULT, brand: fixedBrand ?? "" })}>
              Clear
            </button>
          )}
          <button type="button" className="rpc-cb-pill rpc-cb-pill--sub" aria-pressed={view.sale} data-testid="candy-browser-sale" onClick={() => update({ sale: !view.sale })}>
            For sale now
          </button>
          {held && heldHere > 0 ? (
            <button type="button" className="rpc-cb-pill rpc-cb-pill--sub" aria-pressed={view.mine} data-testid="candy-browser-mine" onClick={() => update({ mine: !view.mine })}>
              Yours {fmtCount(heldHere)}
            </button>
          ) : null}
          {years.length > 0 ? (
            <select aria-label="Season" value={view.year} onChange={(e) => update({ year: e.target.value })} data-testid="candy-browser-year" className="rpc-cb-field">
              <option value="">Any season</option>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          ) : null}
        </div>
      )}

      {fresh.length > 0 ? (
        <div className="rpc-cb-new" data-testid="candy-browser-new">
          <h2 className="rpc-label" style={{ margin: "0 0 8px" }}>New on Candy</h2>
          <ul>
            {fresh.map((i) => (
              <li key={i.key}>
                <Link prefetch={false} href={candySetHref(collection, i.slug)} className="rpc-cb-newcard">
                  <CandyCollectionArt art={i.art} sizes="72px" eager />
                  <span>
                    <span className="rpc-cb-name">{i.name}</span>
                    <Meta ask={i.ask} sales={i.sales} cards={i.cards} unsold={i.unsold} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="rpc-mono rpc-cb-count" role="status" data-testid="candy-browser-count">
        {fmtCount(filtered.length)} {filtered.length === 1 ? "collection" : "collections"}
        {entries.length < filtered.length ? `, ${fmtCount(entries.length)} titles` : ""}
        {holdings.status === "failed" ? " · Couldn’t load which of these you hold just now." : ""}
      </div>

      {entries.length === 0 ? (
        <div className="rpc-mono" data-testid="candy-browser-empty" style={{ padding: "28px 0", fontSize: 12, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }}>
          No Candy collection matches{view.q.trim() ? ` “${view.q.trim()}”` : " these filters"}.
        </div>
      ) : (
        <ul className="rpc-cb-grid" ref={gridRef} data-testid="candy-browser-grid">
          {visible.map((e, n) => {
            const run = e.items.length > 1
            const mine = heldIn(e, held)
            const isOpen = open === e.key
            const body = (
              <>
                <span className={run ? "rpc-cb-frame rpc-cb-frame--run" : "rpc-cb-frame"}>
                  <CandyCollectionArt art={e.cover.art} sizes={TILE_SIZES} eager={n < 6} />
                  {e.fresh ? <span className="rpc-cb-badge">New</span> : null}
                  {run ? <span className="rpc-cb-badge rpc-cb-badge--run">{issuesWord(e.items.length)}</span> : null}
                </span>
                <span className="rpc-cb-name">{e.title}</span>
                <Meta ask={e.ask} sales={e.sales} cards={e.cards} unsold={e.unsold} />
                {mine ? <span className="rpc-cb-mine">{mine}</span> : null}
              </>
            )
            return [
              <li key={e.key} data-entry={e.key}>
                {run ? (
                  <button type="button" className="rpc-cb-tile" aria-expanded={isOpen} data-testid="candy-browser-run" onClick={() => setOpen(isOpen ? null : e.key)}>
                    {body}
                  </button>
                ) : (
                  <Link prefetch={false} href={candySetHref(collection, e.items[0].slug)} className="rpc-cb-tile" onClick={() => remember(e.key)}>
                    {body}
                  </Link>
                )}
              </li>,
              run && isOpen ? (
                <li key={`${e.key}:open`} className="rpc-cb-issues" data-testid="candy-browser-issues">
                  <div className="rpc-cb-issues-head">
                    <h3>{e.title}</h3>
                    <button type="button" className="rpc-cb-pill rpc-cb-pill--sub" onClick={() => setOpen(null)}>
                      Close
                    </button>
                  </div>
                  <ul>
                    {e.items.map((i) => {
                      const c = comicIssue(i.name)
                      return (
                        <li key={i.key}>
                          <Link prefetch={false} href={candySetHref(collection, i.slug)} className="rpc-cb-tile" onClick={() => remember(e.key)}>
                            <span className="rpc-cb-frame">
                              <CandyCollectionArt art={i.art} sizes="110px" />
                            </span>
                            <span className="rpc-cb-name">
                              #{c?.issue}
                              {c?.variant ? ` ${c.variant}` : ""}
                            </span>
                            <Meta ask={i.ask} sales={i.sales} cards={i.cards} unsold={i.unsold} />
                          </Link>
                        </li>
                      )
                    })}
                  </ul>
                </li>
              ) : null,
            ]
          })}
        </ul>
      )}
      {entries.length > shown ? (
        <button type="button" className="rpc-cb-pill rpc-cb-more" data-testid="candy-browser-more" onClick={() => setShown(shown + PAGE)}>
          Show {fmtCount(Math.min(PAGE, entries.length - shown))} more of {fmtCount(entries.length)}
        </button>
      ) : null}
      {view.brand && !fixedBrand && brandName.has(view.brand) ? (
        <div className="rpc-mono" style={{ marginTop: 14, fontSize: 12 }}>
          <Link prefetch={false} href={`/${collection}/property/${encodeURIComponent(view.brand)}`} style={{ color: "var(--rpc-red-text)" }}>
            {brandName.get(view.brand)}: top cards, sales and subjects →
          </Link>
        </div>
      ) : null}
    </section>
  )
}
