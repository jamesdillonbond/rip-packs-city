"use client"

// PaniniCollection — the Panini Collection tab body (/panini-blockchain/collection,
// 2026-09-27). Reads /api/panini-collection for a Panini USERNAME — Panini has no
// wallets. Two views, never mixed:
//   · PROFILE (a collector walk has read this username's public Panini profile —
//     linked on an RPC profile): the whole collection AS OF THAT WALK, with its
//     time, whether it read every card, and the profile's sealed-pack count
//   · SEEN (never walked): the cards RPC has seen under the username on the market
//
// Honesty rules this component keeps (see the route header for the why):
//   · profile holdings carry the walk's own time and say "partial read (N of M)"
//     when the walk did not read every card; a private / missing profile says so
//   · a card from a sport RPC does not price yet (NBA, NFL, …) is "not priced by
//     RPC", never $0, and does not link to an edition page RPC does not have
//   · it is "cards RPC has seen under this username", never "your collection":
//     RPC reads the holder of EVERY serial of each Prizm World Cup edition it
//     tracks (corrected 2026-09-28 — this once said "only when listed"), but it
//     tracks no other Panini set, and only editions it has indexed — the tab says so
//   · "Listed now" counts cards with a buy-now price; a held card is not listed
//     (panini_card_serials.is_listed meant "exists" until 2026-09-28)
//   · a username with nothing seen reads "RPC hasn't seen a card under …",
//     never "0 cards" / "holds nothing"
//   · the FMV tile says how many of the seen cards it prices; unpriced cards are
//     not $0
//   · a failed read is "couldn't load", never an empty grid

import PaniniScopeBar, { usePaniniScope } from "@/components/collection/PaniniScopeBar"
import { countByProperty, paniniSetIdOf } from "@/lib/panini/scope"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import MomentMedia from "@/components/MomentMedia"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import type { PaniniCollectionResponse, PaniniOwnerCard, PaniniProfileHoldings, PaniniValueDay } from "@/lib/panini/owner-cards"
import {
  EMPTY_PANINI_CARD_FILTER,
  PANINI_CARD_SORTS,
  buildPaniniCollectionCsv,
  filterSortPaniniCards,
  paniniCardSports,
  type PaniniCardFilter,
  type PaniniCardSort,
} from "@/lib/panini/collection-view"
import { paniniSportLabel } from "@/lib/panini/sport-label"
import { PANINI_FMV_SOURCE_NOTE } from "@/lib/panini/fmv-source-note"
import { PANINI_USERNAME_STORAGE_KEY } from "@/lib/panini/username-storage"
import { fetchSavedPaniniUsername } from "@/lib/profile/saved-wallet-for-collection"

const STORAGE_KEY = PANINI_USERNAME_STORAGE_KEY
const mono = "var(--font-mono)"
const display = "var(--font-display)"

function usd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—"
  return "$" + n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : 2, minimumFractionDigits: n >= 100 ? 0 : 2 })
}
function count(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—"
  return n.toLocaleString("en-US")
}
/** Absolute PT date — the reader's clock never enters render. */
function ptDate(iso: string | null): string {
  if (!iso) return "—"
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return "—"
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" })
}
const FLAG_LABEL: Record<string, string> = { "#1": "#1", jersey: "Jersey", last_mint: "Perfect" }

function Note({ children }: { children: React.ReactNode }) {
  return <div style={{ fontFamily: mono, fontSize: 12, lineHeight: 1.6, color: "var(--rpc-text-muted)" }}>{children}</div>
}
function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div style={{ background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderRadius: 8, padding: "12px 14px", minWidth: 130, flex: "1 1 130px" }}>
      <div style={{ fontFamily: mono, fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>{label}</div>
      <div style={{ fontFamily: display, fontWeight: 800, fontSize: 22, color: "var(--rpc-text-primary)", marginTop: 4 }}>{value}</div>
      {sub ? <div style={{ fontFamily: mono, fontSize: 11, color: "var(--rpc-text-muted)", marginTop: 2 }}>{sub}</div> : null}
    </div>
  )
}

type LoadState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ok"; data: PaniniCollectionResponse }

function initialUsername(): string {
  try {
    const fromUrl = (new URLSearchParams(window.location.search).get("username") || "").trim()
    if (fromUrl) return fromUrl
    return (window.localStorage.getItem(STORAGE_KEY) || "").trim()
  } catch {
    return ""
  }
}

export default function PaniniCollection() {
  const inputRef = useRef<HTMLInputElement>(null)
  const [username, setUsername] = useState<string | null>(null)
  const [state, setState] = useState<LoadState>({ kind: "idle" })

  useEffect(() => {
    let u = username
    if (u === null) {
      u = initialUsername()
      if (inputRef.current) inputRef.current.value = u
      // 2026-12-02: nothing in the URL or this browser — open a signed-in member's OWN linked Panini
      // username (as the Flow binders open the saved wallet). Signed out or none linked: the box stays.
      if (!u) {
        let off = false
        fetchSavedPaniniUsername().then((saved) => {
          if (off || !saved) return
          if (inputRef.current && inputRef.current.value.trim()) return // the reader started typing
          if (inputRef.current) inputRef.current.value = saved
          setState({ kind: "loading" })
          setUsername(saved)
        })
        return () => {
          off = true
        }
      }
    }
    if (!u) return
    let cancelled = false
    const fail = "This collection is unavailable right now."
    fetch("/api/panini-collection?username=" + encodeURIComponent(u))
      .then(async (res) => {
        let body: unknown = undefined
        try {
          body = await res.json()
        } catch {
          body = undefined
        }
        if (cancelled) return
        if (res.status === 400) {
          const e = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined
          setState({ kind: "failed", message: typeof e === "string" ? e : fail })
          return
        }
        // Discriminate on status + shape: a failed read is not an empty collection.
        if (
          !res.ok ||
          !body ||
          typeof body !== "object" ||
          typeof (body as PaniniCollectionResponse).cardsSeen !== "number" ||
          !(body as PaniniCollectionResponse).profile ||
          typeof (body as PaniniCollectionResponse).profile.cardsHeld !== "number"
        ) {
          setState({ kind: "failed", message: fail })
          return
        }
        setState({ kind: "ok", data: body as PaniniCollectionResponse })
      })
      .catch(() => {
        if (!cancelled) setState({ kind: "failed", message: fail })
      })
    return () => {
      cancelled = true
    }
  }, [username])

  const submit = useCallback((e: React.FormEvent) => {
    e.preventDefault()
    const next = (inputRef.current?.value ?? "").trim().replace(/^@/, "")
    if (!next) return
    setState({ kind: "loading" })
    setUsername(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
      const url = new URL(window.location.href)
      url.searchParams.set("username", next)
      window.history.replaceState(null, "", url.toString())
    } catch {
      // Remembering the username is a convenience; the read does not depend on it.
    }
  }, [])

  return (
    <div>
      <h1 style={{ fontFamily: display, fontWeight: 900, fontSize: 24, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "0 0 6px" }}>
        Panini — Binder
      </h1>
      <Note>
        Enter a Panini username. For a username linked to an RPC profile, RPC reads the collector&apos;s public Panini profile daily and
        shows the whole collection. For any other username it shows the cards RPC has read under that name across the Panini products it walks — soccer, NBA, NFL, WNBA, MLB and NASCAR.
      </Note>

      <form onSubmit={submit} style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
        <label htmlFor="panini-collection-username" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
          Panini username
        </label>
        <input
          id="panini-collection-username"
          ref={inputRef}
          defaultValue=""
          placeholder="Panini username"
          autoComplete="off"
          spellCheck={false}
          maxLength={32}
          style={{ flex: "1 1 220px", minWidth: 0, padding: "8px 10px", fontFamily: mono, fontSize: 13, background: "var(--rpc-surface)", color: "var(--rpc-text-primary)", border: "1px solid var(--rpc-border)", borderRadius: 6 }}
        />
        <button
          type="submit"
          style={{ padding: "8px 16px", fontFamily: display, fontWeight: 700, fontSize: 13, letterSpacing: "0.06em", textTransform: "uppercase", background: "var(--rpc-red-fill)", color: "#fff", border: "none", borderRadius: 6, cursor: "pointer" }}
        >
          Look up
        </button>
      </form>

      {state.kind === "idle" ? null : state.kind === "loading" ? (
        <div aria-busy="true" className="rpc-skeleton" style={{ height: 120, borderRadius: 8 }} />
      ) : state.kind === "failed" ? (
        <div role="alert" style={{ padding: "16px 20px", background: "var(--rpc-red-bg)", border: "1px solid var(--rpc-red-border)", borderRadius: 8 }}>
          <div style={{ fontFamily: display, fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)", textTransform: "uppercase" }}>Couldn&apos;t load this collection</div>
          <Note>{state.message}</Note>
        </div>
      ) : (
        <CollectionBody data={state.data} />
      )}
    </div>
  )
}

function CollectionBody({ data }: { data: PaniniCollectionResponse }) {
  if (data.profile.walk) return <ProfileBody username={data.username} profile={data.profile} valueHistory={data.valueHistory} />
  return <SeenBody data={data} />
}

function linkNote() {
  return (
    <>
      {" "}
      Link your Panini username on your <Link href="/dashboard" style={{ color: "var(--rpc-text-primary)" }}>dashboard</Link> and RPC will read
      your full collection from your public Panini profile each day.
    </>
  )
}

/** Absolute PT date and time of a walk. */
function ptDateTime(iso: string | null): string {
  if (!iso) return "—"
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return "—"
  return (
    new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }) + " PT"
  )
}

function ProfileBody({ username, profile, valueHistory }: { username: string; profile: PaniniProfileHoldings; valueHistory?: PaniniValueDay[] | null }) {
  const w = profile.walk!
  if (w.profileState === "private" || w.profileState === "not_found") {
    return (
      <div data-testid="panini-collection-profile-unreadable" style={{ padding: "14px 16px", border: "1px dashed var(--rpc-border)", borderRadius: 8 }}>
        <Note>
          {w.profileState === "private"
            ? <>Panini shows <b>{username}</b>&apos;s profile as private, so RPC can&apos;t read the collection (last tried {ptDateTime(w.lastWalkAt)}).</>
            : <>Panini had no profile named <b>{username}</b> when RPC last looked ({ptDateTime(w.lastWalkAt)}).</>}
          {profile.cardsHeld > 0 ? ` The ${count(profile.cardsHeld)} cards below are from an earlier read.` : ""}
        </Note>
        {profile.cardsHeld > 0 ? <CardGrid cards={profile.cards} /> : null}
      </div>
    )
  }
  const complete = w.lastCompleteAt !== null && w.lastCompleteAt === w.lastWalkAt
  const unpriced = profile.cardsHeld - profile.fmvPricedCards
  return (
    <>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <Tile
          label="Cards held"
          value={count(profile.cardsHeld)}
          sub={w.reportedTotal != null && !complete ? `of ${count(w.reportedTotal)} on the profile` : `${count(profile.editions)} editions`}
        />
        <Tile label="Sealed packs" value={count(w.unopenedPacks)} sub={w.unopenedPacks == null ? "not read yet" : undefined} />
        <Tile
          label="FMV of priced cards"
          value={usd(profile.fmvHeldUsd)}
          sub={`${count(profile.fmvPricedCards)} of ${count(profile.cardsHeld)} priced`}
        />
        <Tile label="Listed now" value={count(profile.listedNow)} sub={profile.specialSerials > 0 ? `${count(profile.specialSerials)} special serials` : undefined} />
      </div>
      <div style={{ marginTop: 8 }} data-testid="panini-collection-profile-note">
        <Note>
          Read from <b>{username}</b>&apos;s public Panini profile {ptDateTime(w.lastWalkAt)}.{" "}
          {complete
            ? "Every card on the profile was read."
            : // 2026-10-15: this said "cards missing from this read are not shown" — false. A
              // profile too big for one pass is read a part at a time and the walks ADD UP
              // (spinotron read "7,543 of 7,542"), so the honest statements are: how many so far,
              // when the last complete read was, and that a sale can lag until one.
              `Partial read — ${count(profile.cardsHeld)} of ${w.reportedTotal != null ? count(w.reportedTotal) : "an unknown number of"} cards so far. The profile is read a part at a time and earlier reads are kept, so a card sold since RPC last saw it can still appear until a complete read (${w.lastCompleteAt ? `last one ${ptDateTime(w.lastCompleteAt)}` : "none yet"}).`}
          {profile.cardsMovedSinceSeen != null && profile.cardsMovedSinceSeen > 0
            ? ` ${count(profile.cardsMovedSinceSeen)} card${profile.cardsMovedSinceSeen === 1 ? "" : "s"} Panini's marketplace now shows under another owner ${profile.cardsMovedSinceSeen === 1 ? "is" : "are"} left out.`
            : ""}
          {/* 2026-10-10: this used to say "RPC prices Panini's soccer cards; other
              sports aren't covered" — false since the 09-28 multi-product walk:
              a live profile showed NBA cards at $28 FMV beside that sentence. The
              honest reason a card is unpriced is per-edition, not per-sport. */}
          {unpriced > 0
            ? ` ${count(unpriced)} card${unpriced === 1 ? "" : "s"} ${unpriced === 1 ? "has" : "have"} no RPC price yet — a card is priced once RPC has walked its edition and seen a sale or a live ask; until then it is left unpriced rather than counted as $0.`
            : ""}
          {/* 2026-12-30: a large collection is answered from a stored copy (refreshed at least every six hours). */}
          {profile.storedAt ? ` Prices and listings on this tab are as of ${ptDateTime(profile.storedAt)}.` : ""}
          {` ${PANINI_FMV_SOURCE_NOTE}`}
        </Note>
      </div>
      {valueHistory !== undefined ? <ValueHistory rows={valueHistory} /> : null}
      <CardBrowser cards={profile.cards} total={profile.cardsHeld} username={username} />
    </>
  )
}

/** The value-history lane (panini_portfolio_daily) holds nothing before this PT day. */
export const PANINI_VALUE_HISTORY_SINCE = "2026-10-26"
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
function dayLabel(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  return m ? `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${Number(m[3])}, ${m[1]}` : day
}

/**
 * Collection value over time (2026-10-26) — Top Shot's profile portfolio-value history. One row per
 * PT day RPC recorded this collector (after the morning profile walk): the FMV of the priced cards,
 * and how many cards that covers. Recorded forward only — nothing before the lane started.
 */
function ValueHistory({ rows }: { rows: PaniniValueDay[] | null }) {
  const head: React.CSSProperties = { padding: "6px 8px", fontFamily: mono, fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-text-muted)", textAlign: "left" }
  const cell: React.CSSProperties = { padding: "6px 8px", fontFamily: mono, fontSize: 11, color: "var(--rpc-text-secondary)", borderTop: "1px solid var(--rpc-border)" }
  return (
    <div data-testid="panini-value-history" style={{ marginTop: 14 }}>
      <div style={{ fontFamily: mono, fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)", marginBottom: 6 }}>Collection value by day</div>
      {rows === null ? (
        <Note>The value history couldn&apos;t be loaded — refresh to try again.</Note>
      ) : rows.length === 0 ? (
        <Note>{`RPC records this collection's value each morning after reading the profile; nothing is recorded yet (the record starts ${dayLabel(PANINI_VALUE_HISTORY_SINCE)}).`}</Note>
      ) : (
        <>
          <div className="rpc-scroll-x" {...scrollRegion("Collection value by day")}>
            <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 360 }}>
              <thead>
                <tr><th scope="col" style={head}>Day</th><th scope="col" style={head}>FMV of priced cards</th><th scope="col" style={head}>Cards priced</th></tr>
              </thead>
              <tbody>
                {rows.slice(0, 14).map((r) => (
                  <tr key={r.day}>
                    <td style={cell}>{dayLabel(r.day)}</td>
                    <td style={{ ...cell, color: "var(--rpc-text-primary)" }}>{usd(r.fmvUsd)}</td>
                    <td style={cell}>{`${count(r.pricedCards)} of ${count(r.cards)}${r.walkComplete ? "" : " · partial read"}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 4 }}>
            <Note>{`Recorded each morning from the profile as RPC last read it, since ${dayLabel(PANINI_VALUE_HISTORY_SINCE)}. A change can come from cards bought or sold or from FMV moving; unpriced cards are not counted as $0.`}</Note>
          </div>
        </>
      )}
    </div>
  )
}

function SeenBody({ data }: { data: PaniniCollectionResponse }) {
  if (data.cardsSeen === 0) {
    return (
      <div data-testid="panini-collection-unseen" style={{ padding: "14px 16px", border: "1px dashed var(--rpc-border)", borderRadius: 8 }}>
        <Note>
          RPC hasn&apos;t seen a card under <b>{data.username}</b>. RPC reads who holds every serial of the editions it tracks in the Panini
          products it walks, and nothing else — so this does not mean the collector holds nothing: cards from Panini products RPC doesn&apos;t walk
          yet, and editions RPC has not indexed yet, are not covered.{linkNote()}
        </Note>
      </div>
    )
  }
  const unlisted = data.cardsSeen - data.listedNow
  return (
    <>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <Tile label="Cards seen" value={count(data.cardsSeen)} sub={`${count(data.editions)} editions`} />
        <Tile label="Listed now" value={count(data.listedNow)} sub={unlisted > 0 ? `${count(unlisted)} not listed` : undefined} />
        <Tile
          label="FMV of cards seen"
          value={usd(data.fmvSeenUsd)}
          sub={`${count(data.fmvPricedCards)} of ${count(data.cardsSeen)} priced`}
        />
        <Tile label="Special serials" value={count(data.specialSerials)} />
      </div>
      <div style={{ marginTop: 8 }}>
        <Note>
          Last read {ptDate(data.lastSeenAt)}. These are the cards RPC read under this username in the Panini products it walks, not the whole
          collection — products RPC doesn&apos;t walk yet aren&apos;t covered. A card sold since RPC last read its edition can still appear here.
          {linkNote()}
          {` ${PANINI_FMV_SOURCE_NOTE}`}
        </Note>
      </div>
      <CardBrowser cards={data.cards} total={data.cardsSeen} username={data.username} />
    </>
  )
}

const controlStyle: React.CSSProperties = {
  padding: "6px 8px",
  fontFamily: mono,
  fontSize: 12,
  background: "var(--rpc-surface)",
  color: "var(--rpc-text-primary)",
  border: "1px solid var(--rpc-border)",
  borderRadius: 6,
}

/**
 * Filter, sort and CSV export over the LOADED cards (2026-10-26, the Top Shot
 * collection tab's filter bar / sort bar / Export CSV). The loaded cards are the
 * highest-FMV ones, so whenever they are not the whole collection the export
 * button and the count say "of the N loaded", never imply the full collection.
 */
function CardBrowser({ cards, total, username }: { cards: PaniniOwnerCard[]; total: number; username: string }) {
  const [filter, setFilter] = useState<PaniniCardFilter>(EMPTY_PANINI_CARD_FILTER)
  const [sort, setSort] = useState<PaniniCardSort>("fmv_desc")
  const sports = useMemo(() => paniniCardSports(cards), [cards])
  // 2026-11-26: the league / brand scope shared by every Panini tab; cards carry their Panini set id in the sku.
  const scope = usePaniniScope()
  const scopeCounts = useMemo(() => countByProperty(scope.index, cards, (c) => paniniSetIdOf(c.sku)), [scope.index, cards])
  const scopeSetIds = useMemo(() => {
    if (!scope.slug || !scope.index) return null
    const ids = new Set<number>()
    for (const [k, v] of Object.entries(scope.index.setProperty)) if (v === scope.slug) ids.add(Number(k))
    return ids
  }, [scope.slug, scope.index])
  const view = useMemo(() => filterSortPaniniCards(cards, { ...filter, setIds: scopeSetIds }, sort), [cards, filter, sort, scopeSetIds])
  const filtered = view.length !== cards.length
  const partial = cards.length < total

  const exportCsv = useCallback(() => {
    try {
      const blob = new Blob([buildPaniniCollectionCsv(view)], { type: "text/csv;charset=utf-8;" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `panini-${username.replace(/[^A-Za-z0-9_-]/g, "") || "collection"}.csv`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch {
      // A browser without Blob downloads keeps the on-page view; nothing is lost.
    }
  }, [view, username])

  if (cards.length === 0) return null
  return (
    <div data-testid="panini-collection-browser">
      <PaniniScopeBar scope={scope} counts={scopeCounts} total={cards.length} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 14 }}>
        <label style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }} htmlFor="panini-card-search">Search player or card</label>
        <input
          id="panini-card-search"
          type="search"
          placeholder="Search player or card"
          value={filter.query}
          onChange={(e) => setFilter((f) => ({ ...f, query: e.target.value }))}
          style={{ ...controlStyle, flex: "1 1 180px", minWidth: 0 }}
        />
        {sports.length > 1 && !scope.index ? (
          <select aria-label="Sport" value={filter.sport} onChange={(e) => setFilter((f) => ({ ...f, sport: e.target.value }))} style={controlStyle}>
            <option value="">Every sport</option>
            {sports.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        ) : null}
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as PaniniCardSort)} style={controlStyle}>
          {PANINI_CARD_SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
        <label style={{ fontFamily: mono, fontSize: 12, color: "var(--rpc-text-secondary)", display: "inline-flex", gap: 4, alignItems: "center" }}>
          <input type="checkbox" checked={filter.listedOnly} onChange={(e) => setFilter((f) => ({ ...f, listedOnly: e.target.checked }))} /> Listed
        </label>
        <label style={{ fontFamily: mono, fontSize: 12, color: "var(--rpc-text-secondary)", display: "inline-flex", gap: 4, alignItems: "center" }}>
          <input type="checkbox" checked={filter.specialOnly} onChange={(e) => setFilter((f) => ({ ...f, specialOnly: e.target.checked }))} /> Special serials
        </label>
        <button type="button" onClick={exportCsv} disabled={view.length === 0} data-testid="panini-collection-export" style={{ ...controlStyle, cursor: view.length === 0 ? "default" : "pointer", textTransform: "uppercase", letterSpacing: "0.06em" }}>
          Export CSV ({count(view.length)})
        </button>
      </div>
      <div style={{ marginTop: 6 }} data-testid="panini-collection-view-count">
        <Note>
          {filtered ? `${count(view.length)} of the ${count(cards.length)} loaded cards match.` : `${count(cards.length)} cards loaded.`}
          {partial ? ` Filters, sort and the CSV cover the ${count(cards.length)} highest-FMV cards loaded here, not all ${count(total)}.` : ""}
        </Note>
        {partial ? (
          <a
            href={`/api/panini-collection/export?username=${encodeURIComponent(username)}`}
            download
            data-testid="panini-collection-export-all"
            style={{ display: "inline-block", marginTop: 4, fontFamily: mono, fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--rpc-red-text)", textDecoration: "none" }}
          >
            Download all {count(total)} cards (CSV) →
          </a>
        ) : null}
      </div>
      {view.length === 0 ? (
        <div data-testid="panini-collection-no-match" style={{ marginTop: 10 }}>
          <Note>No loaded card matches these filters.</Note>
        </div>
      ) : (
        <CardGrid cards={view} />
      )}
    </div>
  )
}

function CardGrid({ cards }: { cards: PaniniOwnerCard[] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 10, marginTop: 14 }}>
      {cards.map((c) => {
        const inner = (
          <>
            <div style={{ aspectRatio: "1 / 1", borderRadius: 6, overflow: "hidden", background: "var(--rpc-surface)" }}>
              {c.thumbnailUrl ? <MomentMedia thumbnailUrl={c.thumbnailUrl} alt={`${c.playerName ?? "Card"} — ${c.setName ?? ""}`} size={160} rounded={6} /> : null}
            </div>
            <div style={{ fontFamily: display, fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)", marginTop: 6, lineHeight: 1.2 }}>{c.playerName ?? "—"}</div>
            <div style={{ fontSize: 12, color: "var(--rpc-text-secondary)" }}>{c.setName ?? "—"}</div>
            <div style={{ fontFamily: mono, fontSize: 10, color: "var(--rpc-text-muted)", marginTop: 4 }}>
              {c.serial != null ? `#${c.serial}${c.mintCap != null ? `/${c.mintCap}` : ""}` : "serial —"}
              {c.flags.length ? ` · ${c.flags.map((f) => FLAG_LABEL[f] ?? f).join(", ")}` : ""}
            </div>
            <div style={{ fontFamily: mono, fontSize: 11, color: "var(--rpc-text-secondary)", marginTop: 2 }}>
              {c.catalogued ? <>FMV {usd(c.fmvUsd)}</> : <>{c.sport ? `${paniniSportLabel(c.sport)} · ` : ""}not priced by RPC</>}
              {c.isListed && c.askUsd != null ? <> · listed {usd(c.askUsd)}</> : null}
            </div>
          </>
        )
        return c.editionKey && c.catalogued ? (
          <Link key={c.sku} href={`/panini-blockchain/edition/${encodeURIComponent(c.editionKey)}`} className="rpc-card" style={{ padding: 8, textDecoration: "none", color: "inherit", display: "block" }}>
            {inner}
          </Link>
        ) : (
          <div key={c.sku} className="rpc-card" style={{ padding: 8 }}>{inner}</div>
        )
      })}
    </div>
  )
}
