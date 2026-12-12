"use client"

// app/insights/big-nights/BigNightsClient.tsx
//
// Client interactivity for /insights/big-nights. Renders the server's night (the latest held, every player) at once
// for crawlers; sorting and the player search run on the loaded night in the browser (a night is a few hundred rows);
// picking another night refetches /api/public/insights/big-nights?date=. `?date=` / `?sort=` / `?player=` in the
// page URL pre-select.
//
// FACTS only: box-score lines, Moment counts, Top Shot's lowest asks, sale counts. No projections, no FMV, no
// confidence. A failed read is a banner, never "no players"; a player with no Moment says so, never "0 sales".

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import Link from "next/link"
import {
  NIGHT_SORTS,
  demandLift,
  nightEditionHref,
  nightPlayerHref,
  parseNightDate,
  parseNightSort,
  sortNight,
  type NightDate,
  type NightRow,
  type NightSort,
} from "@/lib/insights/nba-nights-board"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { textIncludes } from "@/lib/filter-match"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"

function fmtUsd(n: number | null): string {
  if (n == null) return "—"
  return n >= 100 ? `$${Math.round(n).toLocaleString("en-US")}` : `$${n.toFixed(2)}`
}
function fmtNum(n: number | null): string {
  if (n == null) return "—"
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}
function fmtPt(iso: string | null): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT"
}
/** "Dec 10" from a YYYY-MM-DD game night (a calendar date, so no time-zone shift). */
function fmtNight(d: string): string {
  const [y, m, day] = d.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })
}
function lineOf(r: NightRow): string {
  const parts = [`${fmtNum(r.pts)} PTS`, `${fmtNum(r.reb)} REB`, `${fmtNum(r.ast)} AST`]
  if ((r.stl ?? 0) >= 3) parts.push(`${fmtNum(r.stl)} STL`)
  if ((r.blk ?? 0) >= 3) parts.push(`${fmtNum(r.blk)} BLK`)
  if ((r.fg3m ?? 0) >= 4) parts.push(`${fmtNum(r.fg3m)} 3PM`)
  return parts.join(" · ")
}
function gameOf(r: NightRow): string {
  const opp = r.opp_abbr ?? "?"
  const at = r.is_home === false ? "@" : "vs"
  if (r.team_score == null || r.opp_score == null) return `${r.team_abbr ?? ""} ${at} ${opp}`
  const res = r.game_final ? (r.team_score > r.opp_score ? "W" : "L") + " " : ""
  return `${r.team_abbr ?? ""} ${at} ${opp} · ${res}${r.team_score}–${r.opp_score}${r.game_final ? "" : " (live)"}`
}

const SORT_LABELS: Record<NightSort, { label: string; blurb: string }> = {
  fantasy: { label: "Best lines", blurb: "Ranked by fantasy points from the box score (DraftKings scoring)." },
  pts: { label: "Most points", blurb: "Ranked by points scored." },
  lift: { label: "Market reaction", blurb: "Ranked by Moment sales in the 24 hours after tip-off against the average day in the week before." },
  floor: { label: "Cheapest Moment", blurb: "Players with a live Top Shot listing, cheapest first." },
}

type Payload = { rows?: NightRow[]; meta?: { fetched_at?: string; date?: string | null; not_held?: boolean } }

export default function BigNightsClient({
  initialDate,
  initialDates,
  initialRows,
  initialFailed = false,
  initialFetchedAt,
}: {
  initialDate: string | null
  initialDates: NightDate[]
  initialRows: NightRow[]
  /** TRUE when the SERVER read failed, so `initialRows`'s `[]` is an absence of data, not "no players". */
  initialFailed?: boolean
  /** `null` when the server read FAILED — the stamp then renders "—", never a clock. */
  initialFetchedAt: string | null
}) {
  const [date, setDate] = useState<string | null>(initialDate)
  const [rows, setRows] = useState<NightRow[]>(initialRows)
  const [notHeld, setNotHeld] = useState(false)
  const [fetchedAt, setFetchedAt] = useState<string | null>(initialFetchedAt)
  const [sort, setSort] = useState<NightSort>("fantasy")
  const [player, setPlayer] = useState("")
  const [loading, setLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(initialFailed)
  const ctrlRef = useRef<AbortController | null>(null)

  function loadNight(d: string) {
    ctrlRef.current?.abort()
    const ctrl = new AbortController()
    ctrlRef.current = ctrl
    setLoading(true)
    setLoadFailed(false)
    fetchJson<Payload>(`/api/public/insights/big-nights?date=${encodeURIComponent(d)}&limit=500`, { signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted) return
        if (!res.ok || !Array.isArray(res.json?.rows)) {
          // Clear rather than keep: stale rows would answer the PREVIOUS night.
          setLoadFailed(true)
          setRows([])
          return
        }
        setRows(res.json.rows as NightRow[])
        setNotHeld(res.json.meta?.not_held === true)
        if (res.json.meta?.fetched_at) setFetchedAt(res.json.meta.fetched_at)
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false)
      })
  }
  useEffect(() => () => ctrlRef.current?.abort(), [])

  function pickNight(d: string) {
    if (d === date) return
    setDate(d)
    loadNight(d)
  }

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    const d = parseNightDate(sp.get("date"))
    const s = sp.get("sort")
    const p = sp.get("player")?.trim() ?? ""
    const t = setTimeout(() => {
      if (s) setSort(parseNightSort(s))
      if (p) setPlayer(p)
      if (d) {
        setDate(d)
        loadNight(d)
      }
    }, 0)
    return () => clearTimeout(t)
    // mount only: the URL is read once, by design
  }, [])

  const shown = useMemo(() => {
    const q = player.trim()
    const matched = q ? rows.filter((r) => textIncludes(r.player_name, q) || textIncludes(r.topshot_name ?? "", q)) : rows
    return sortNight(matched, sort)
  }, [rows, player, sort])

  const night = initialDates.find((x) => x.game_date === date) ?? null
  const windowOpen = rows.some((r) => !r.after_complete)

  return (
    <main style={{ maxWidth: 1080, margin: "0 auto", padding: "32px 16px 80px" }}>
      <header style={{ marginBottom: 20 }}>
        <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>
          SURFACE · LIVE
        </div>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(28px, 5vw, 44px)", letterSpacing: "0.5px", textTransform: "uppercase", margin: "6px 0 10px", lineHeight: 1.02 }}>
          Big Nights on Top Shot
        </h1>
        <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 760, fontSize: 15, lineHeight: 1.5 }}>
          Who went off last night, what their Top Shot Moments cost now, and whether collectors noticed. Every NBA player who
          played, with his box-score line, his number of Moments, his cheapest live listing, and how many of his Moments sold in the
          24 hours after tip-off against the week before.
        </p>
      </header>

      {initialDates.length > 0 ? (
        <div role="group" aria-label="Game night" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
          {initialDates.slice(0, 10).map((d) => (
            <button key={d.game_date} type="button" aria-pressed={date === d.game_date} onClick={() => pickNight(d.game_date)} className="rpc-mono" style={chipBtn(date === d.game_date)}>
              {fmtNight(d.game_date)}
              <span style={{ opacity: 0.7 }}> · {d.games} {d.games === 1 ? "game" : "games"}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} aria-label="Sort" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        {NIGHT_SORTS.map((k) => (
          <button key={k} role="tab" type="button" aria-selected={sort === k} tabIndex={sort === k ? 0 : -1} onClick={() => setSort(k)} className="rpc-mono" style={chipBtn(sort === k)}>
            {SORT_LABELS[k].label}
          </button>
        ))}
      </div>
      <input value={player} onChange={(e) => setPlayer(e.target.value)} placeholder="Find a player" aria-label="Find a player" className="rpc-mono" style={{ ...input, marginBottom: 8 }} />
      <p style={{ fontSize: 12, color: "var(--rpc-text-muted)", margin: "0 0 16px" }}>
        {SORT_LABELS[sort].blurb}
        {windowOpen ? " The 24-hour window after tip-off is still open for some games, so those sale counts are so far." : ""}
      </p>

      <div style={{ overflowX: "auto", opacity: loading ? 0.6 : 1, transition: "opacity 120ms" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--rpc-text-muted)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
              <th scope="col" style={th}>Player</th>
              <th scope="col" style={th}>Line</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Fantasy</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Moments</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Cheapest</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Sold, 7 d before</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Sold, 24 h after</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Reaction</th>
            </tr>
          </thead>
          <ShowMoreRows initial={25} mobileOnly>
            {shown.map((r) => {
              const href = nightPlayerHref(r)
              const lift = demandLift(r)
              return (
                <tr key={r.nba_player_id} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                  <td style={td}>
                    {href ? (
                      <Link href={href} style={{ color: "var(--rpc-text-primary)", textDecoration: "none", fontWeight: 600 }}>
                        {r.player_name}
                      </Link>
                    ) : (
                      <span style={{ color: "var(--rpc-text-primary)", fontWeight: 600 }}>{r.player_name}</span>
                    )}
                    <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{gameOf(r)}</div>
                  </td>
                  <td style={{ ...td, color: "var(--rpc-text-secondary)" }}>
                    {lineOf(r)}
                    <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{r.minutes != null ? `${fmtNum(r.minutes)} min${r.starter ? " · starter" : ""}` : ""}</div>
                  </td>
                  <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: 700 }}>{fmtNum(r.fp_dk)}</td>
                  {r.editions === 0 ? (
                    <td colSpan={5} style={{ ...td, textAlign: "right", color: "var(--rpc-text-muted)" }}>No Top Shot Moment yet</td>
                  ) : (
                    <>
                      <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>{r.editions}</td>
                      <td style={{ ...td, textAlign: "right" }}>
                        {r.floor_external_id ? (
                          <Link href={nightEditionHref(r.floor_external_id)} style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}>
                            {fmtUsd(r.floor_ask)}
                          </Link>
                        ) : (
                          <span style={{ color: "var(--rpc-text-muted)" }}>—</span>
                        )}
                      </td>
                      <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-muted)" }}>{r.sales_before_7d ?? "—"}</td>
                      <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>
                        {r.sales_after_24h ?? "—"}
                        {!r.after_complete ? <span style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}> so far</span> : null}
                      </td>
                      <td style={{ ...td, textAlign: "right", color: "var(--rpc-red-text)", fontWeight: 800 }}>
                        {lift != null ? `${lift}×` : (r.sales_after_24h ?? 0) > 0 ? <span style={{ fontWeight: 600 }}>new demand</span> : "—"}
                      </td>
                    </>
                  )}
                </tr>
              )
            })}
          </ShowMoreRows>
        </table>
        {loadFailed ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--rpc-text-muted)" }}>
            Couldn&apos;t load this night just now &mdash; this says nothing about the games or the market.
          </div>
        ) : notHeld ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--rpc-text-muted)" }}>RPC holds no box scores for that night.</div>
        ) : date == null ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--rpc-text-muted)" }}>No game night with box scores is held yet.</div>
        ) : shown.length === 0 ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--rpc-text-muted)" }}>
            {player.trim() ? `No player matching “${player.trim()}” played that night.` : "No player lines are held for that night yet."}
          </div>
        ) : null}
      </div>

      <p style={{ marginTop: 18, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
        Lines come from the official box scores. Fantasy = that line scored with DraftKings classic NBA scoring. Moments = Top Shot editions of the player, every printing. Cheapest = Top
        Shot&apos;s lowest listing across those editions at the last read; one Moment at that price is confirmed, the next may cost more.
        Sold = marketplace sales of his Moments (sell-backs to Top Shot left out) in the 7 days before tip-off and the 24 hours after.
        Reaction = the 24 hours after ÷ the average day before; &ldquo;new demand&rdquo; means sales after with none in the week before.
        Updated hourly{night ? `; ${night.games} ${night.games === 1 ? "game" : "games"}, ${night.players} players that night` : ""}.{" "}
        {fetchedAt ? `Board read ${fmtPt(fetchedAt)}.` : "Board read — (the read did not complete, so there is no data time to show)."}
      </p>
    </main>
  )
}

const th: CSSProperties = { padding: "8px 10px", fontWeight: 600 }
const td: CSSProperties = { padding: "10px" }
const input: CSSProperties = {
  width: "100%",
  maxWidth: 360,
  padding: "6px 10px",
  borderRadius: 999,
  border: "1px solid var(--rpc-border)",
  background: "var(--rpc-bg)",
  color: "var(--rpc-text-primary)",
  fontSize: 12,
}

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
