"use client"

// app/insights/allday-big-weeks/BigWeeksClient.tsx
//
// Client interactivity for /insights/allday-big-weeks. Renders the server's week (the latest held) at once for crawlers;
// sorting and the player search run on the loaded week in the browser; picking another week refetches
// /api/public/insights/allday-big-weeks?week=. `?week=` / `?sort=` / `?player=` in the page URL pre-select.
//
// FACTS only: box-score lines, Moment counts, lowest asks, sale counts. No projections, no FMV, no confidence. A failed
// read is a banner, never "no players"; a player with no Moment says so, never "0 sales" — and because All Day is a
// closed catalogue, a rookie who has none is told apart from one whose Moment is merely not listed.
//
// "Your players" (2026-12-24): a Dapper username or wallet marks and filters the week to the players it holds.

import WalletReadNote from "@/components/wallet/WalletReadNote"
import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import Link from "next/link"
import {
  MIN_BASELINE_SALES,
  WEEK_SORTS,
  matchesWeekQuery,
  nflWeekName,
  parseWeekDate,
  parseWeekSort,
  rosterWeek,
  sortWeek,
  weekDemandLift,
  weekEditionHref,
  weekLine,
  weekMarketTotals,
  weekPlayerHref,
  weekSpan,
  weekStartOf,
  type WeekDate,
  type WeekRow,
  type WeekSort,
} from "@/lib/insights/nfl-weeks-board"
import { ALLDAY_ISSUANCE_ENDED_LABEL } from "@/lib/allday-final-supply"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"
import { useOwnFlowWallet } from "@/lib/hooks/useOwnFlowWallet"
import { useWeekRoster, type RosterState } from "./useWeekRoster"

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
function gameOf(r: WeekRow): string {
  return [r.position, `${r.team_abbr ?? ""} ${r.is_home === false ? "@" : "vs"} ${r.opp_abbr ?? "?"}`].filter(Boolean).join(" · ")
}

const SORT_LABELS: Record<WeekSort, { label: string; blurb: string }> = {
  offense: { label: "Best offense", blurb: "Ranked by fantasy points from the box score (half-PPR scoring)." },
  defense: { label: "Best defense", blurb: "Ranked by sacks, interceptions and defensive touchdowns added together, then by tackles." },
  lift: { label: "Market reaction", blurb: "Ranked by Moment sales in the 48 hours after kickoff against two average days of the week before, for players with at least 5 sales that week." },
  floor: { label: "Cheapest Moment", blurb: "Players with a live NFL All Day listing, cheapest first." },
}

/** Four weeks as chips (two rows on a phone); the rest of the season is in the picker. */
const WEEK_CHIPS = 4

type Payload = { rows?: WeekRow[]; meta?: { fetched_at?: string; week?: string | null; not_held?: boolean } }

export default function BigWeeksClient({
  initialWeek,
  initialWeeks,
  initialRows,
  initialFailed = false,
  initialFetchedAt,
}: {
  initialWeek: string | null
  initialWeeks: WeekDate[]
  initialRows: WeekRow[]
  /** TRUE when the SERVER read failed, so `initialRows`'s `[]` is an absence of data, not "no players". */
  initialFailed?: boolean
  /** `null` when the server read FAILED — the stamp then renders "—", never a clock. */
  initialFetchedAt: string | null
}) {
  const [week, setWeek] = useState<string | null>(initialWeek)
  const [rows, setRows] = useState<WeekRow[]>(initialRows)
  const [notHeld, setNotHeld] = useState(false)
  const [fetchedAt, setFetchedAt] = useState<string | null>(initialFetchedAt)
  const [sort, setSort] = useState<WeekSort>("offense")
  const [player, setPlayer] = useState("")
  const [loading, setLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(initialFailed)
  const ctrlRef = useRef<AbortController | null>(null)
  const { state: rosterState, read: readRoster, clear: clearRoster } = useWeekRoster()
  const [mineOnly, setMineOnly] = useState(true)
  const own = useOwnFlowWallet()
  const [walletInput, setWalletInput] = useState("")

  function loadWeek(w: string) {
    ctrlRef.current?.abort()
    const ctrl = new AbortController()
    ctrlRef.current = ctrl
    setLoading(true)
    setLoadFailed(false)
    setNotHeld(false)
    fetchJson<Payload>(`/api/public/insights/allday-big-weeks?week=${encodeURIComponent(w)}&limit=1500`, { signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted) return
        if (!res.ok || !Array.isArray(res.json?.rows)) {
          // Clear rather than keep: stale rows would answer the PREVIOUS week.
          setLoadFailed(true)
          setRows([])
          return
        }
        setRows(res.json.rows as WeekRow[])
        setNotHeld(res.json.meta?.not_held === true)
        if (res.json.meta?.fetched_at) setFetchedAt(res.json.meta.fetched_at)
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false)
      })
  }
  useEffect(() => () => ctrlRef.current?.abort(), [])

  function pickWeek(w: string) {
    if (w === week && !loadFailed) return
    setWeek(w)
    loadWeek(w)
  }

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    const w = parseWeekDate(sp.get("week"))
    const s = sp.get("sort")
    const p = sp.get("player")?.trim() ?? ""
    const mine = sp.get("wallet")?.trim() ?? ""
    const t = setTimeout(() => {
      if (mine) {
        setWalletInput(mine)
        void readRoster(mine)
      }
      if (s) setSort(parseWeekSort(s))
      if (p) setPlayer(p)
      if (w && weekStartOf(w) !== initialWeek) {
        setWeek(weekStartOf(w))
        loadWeek(w)
      }
    }, 0)
    return () => clearTimeout(t)
    // mount only: the URL is read once, by design
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const held = useMemo(
    () => (rosterState.kind === "ok" ? new Map(rosterState.roster.players.map((x) => [x.espn_id, x.moments])) : null),
    [rosterState],
  )
  const onlyMine = held != null && mineOnly
  const shown = useMemo(
    () => sortWeek(rows.filter((r) => matchesWeekQuery(r, player) && (!onlyMine || held?.has(r.espn_id))), sort),
    [rows, player, sort, onlyMine, held],
  )
  // On the two ranked-by-play tabs a player who did not play that side of the ball is not "last", he is off the list.
  const listed = useMemo(() => {
    if (player.trim()) return shown
    if (sort === "offense") return shown.filter((r) => (r.fp_half_ppr ?? 0) > 0)
    if (sort === "defense") return shown.filter((r) => r.def_big_plays > 0 || (r.tackles ?? 0) > 0)
    if (sort === "lift") return shown.filter((r) => weekDemandLift(r) != null)
    return shown.filter((r) => r.floor_ask != null)
  }, [shown, player, sort])
  const totals = useMemo(() => weekMarketTotals(rows), [rows])
  const mine = useMemo(() => (rosterState.kind === "ok" ? rosterWeek(rosterState.roster, rows) : null), [rosterState, rows])

  const current = initialWeeks.find((x) => x.week_start === week) ?? null

  return (
    <main style={{ maxWidth: 1080, margin: "0 auto", padding: "32px 16px 80px" }}>
      <header style={{ marginBottom: 20 }}>
        <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>
          SURFACE · LIVE
        </div>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(28px, 5vw, 44px)", letterSpacing: "0.5px", textTransform: "uppercase", margin: "6px 0 10px", lineHeight: 1.02 }}>
          Big Weeks on NFL All Day
        </h1>
        <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 760, fontSize: 15, lineHeight: 1.5 }}>
          Who went off in the NFL, what their NFL All Day Moments cost now, and whether collectors noticed. Every player&apos;s
          box-score line beside his number of Moments, his cheapest live listing, and how many of his Moments sold in the 48 hours
          after kickoff against the week before.
        </p>
      </header>

      {initialWeeks.length > 0 ? (
        <div role="group" aria-label="Game week" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
          {initialWeeks.slice(0, WEEK_CHIPS).map((w) => (
            <button key={w.week_start} type="button" aria-pressed={week === w.week_start} onClick={() => pickWeek(w.week_start)} className="rpc-mono" style={chipBtn(week === w.week_start)}>
              {nflWeekName(w) ?? weekSpan(w)}
              {nflWeekName(w) ? <span style={{ opacity: 0.7 }}> · {weekSpan(w)}</span> : null}
            </button>
          ))}
          {initialWeeks.length > WEEK_CHIPS ? (
            <select
              aria-label="Earlier weeks"
              value={initialWeeks.slice(WEEK_CHIPS).some((w) => w.week_start === week) ? (week ?? "") : ""}
              onChange={(e) => e.target.value && pickWeek(e.target.value)}
              className="rpc-mono"
              style={{ ...input, width: "auto" }}
            >
              <option value="">Earlier weeks</option>
              {initialWeeks.slice(WEEK_CHIPS).map((w) => (
                <option key={w.week_start} value={w.week_start}>
                  {[nflWeekName(w), weekSpan(w)].filter(Boolean).join(" · ")}
                </option>
              ))}
            </select>
          ) : null}
        </div>
      ) : null}
      <div role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} aria-label="Sort" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        {WEEK_SORTS.map((k) => (
          <button key={k} role="tab" type="button" aria-selected={sort === k} tabIndex={sort === k ? 0 : -1} onClick={() => setSort(k)} className="rpc-mono" style={chipBtn(sort === k)}>
            {SORT_LABELS[k].label}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void readRoster(walletInput)
        }}
        aria-label="Your players"
        style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}
      >
        <input value={walletInput} onChange={(e) => setWalletInput(e.target.value)} placeholder="Your Dapper username or 0x wallet" aria-label="Your Dapper username or Flow wallet address" className="rpc-mono" style={{ ...input, width: "auto", flex: "1 1 220px" }} />
        <button type="submit" className="rpc-mono" style={chipBtn(false)} disabled={rosterState.kind === "loading"}>
          {rosterState.kind === "loading" ? "Reading…" : "Show my players"}
        </button>
        {own.wallet && !own.loading && rosterState.kind === "idle" ? (
          <button
            type="button"
            className="rpc-mono"
            style={chipBtn(false)}
            onClick={() => {
              setWalletInput(own.wallet as string)
              void readRoster(own.wallet as string)
            }}
          >
            Use my wallet
          </button>
        ) : null}
      </form>
      {rosterState.kind === "ok" ? (
        <WalletReadNote wallet={rosterState.roster.wallet} collections={["nfl_all_day"]} onChange={() => void readRoster(rosterState.roster.wallet, true)} style={{ margin: "0 0 10px" }} />
      ) : null}
      <RosterLine
        state={rosterState}
        mine={mine}
        weekReady={!loading && !loadFailed && rows.length > 0}
        mineOnly={mineOnly}
        setMineOnly={setMineOnly}
        clear={() => {
          clearRoster()
          setWalletInput("")
        }}
        retry={(w) => void readRoster(w)}
      />
      <input value={player} onChange={(e) => setPlayer(e.target.value)} placeholder="Find a player or team (KC)" aria-label="Find a player or team" className="rpc-mono" style={{ ...input, marginBottom: 8 }} />
      <p style={{ fontSize: 12, color: "var(--rpc-text-muted)", margin: "0 0 6px" }}>
        {SORT_LABELS[sort].blurb}
        {totals.open ? " The 48-hour window after kickoff is still open for some games, so those sale counts are so far." : ""}
      </p>
      {totals.lift != null ? (
        <p data-testid="week-market" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", margin: "0 0 16px" }}>
          All players together: {totals.after48h.toLocaleString("en-US")} Moments sold in the 48 hours after kickoff{totals.open ? " so far" : ""},{" "}
          <strong style={{ color: "var(--rpc-text-primary)" }}>{totals.lift.toFixed(1)}×</strong> two average days of the week before. Read one player&apos;s
          reaction against that.
        </p>
      ) : null}

      <div style={{ overflowX: "auto", opacity: loading ? 0.6 : 1, transition: "opacity 120ms" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--rpc-text-muted)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
              <th scope="col" style={th}>Player</th>
              <th scope="col" style={th}>Line</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>{sort === "defense" ? "Big plays" : "Fantasy"}</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Moments</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Cheapest</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Sold, 7 d before</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Sold, 48 h after</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Reaction</th>
            </tr>
          </thead>
          <ShowMoreRows key={`${week}-${sort}`} initial={30}>
            {listed.map((r) => {
              const href = weekPlayerHref(r)
              const lift = weekDemandLift(r)
              const name = r.allday_name ?? r.player_name
              return (
                <tr key={r.espn_id} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                  <td style={td}>
                    {href ? (
                      <Link href={href} prefetch={false} style={{ color: "var(--rpc-text-primary)", textDecoration: "none", fontWeight: 600 }}>
                        {name}
                      </Link>
                    ) : (
                      <span style={{ color: "var(--rpc-text-primary)", fontWeight: 600 }}>{name}</span>
                    )}
                    <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{gameOf(r)}</div>
                  </td>
                  <td style={{ ...td, color: "var(--rpc-text-secondary)", minWidth: 180 }}>{weekLine(r) || "Played, no counted stat"}</td>
                  <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: 700 }}>
                    {sort === "defense" ? fmtNum(r.def_big_plays) : fmtNum(r.fp_half_ppr)}
                  </td>
                  {r.editions === 0 ? (
                    <td colSpan={5} style={{ ...td, textAlign: "right", color: "var(--rpc-text-muted)" }}>No NFL All Day Moment</td>
                  ) : (
                    <>
                      <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>
                        {r.editions}
                        {held?.has(r.espn_id) ? (
                          <div style={{ fontSize: 10, color: "var(--rpc-text-primary)" }}>you hold {(held.get(r.espn_id) ?? 0).toLocaleString("en-US")}</div>
                        ) : null}
                      </td>
                      <td style={{ ...td, textAlign: "right" }}>
                        {r.floor_external_id ? (
                          <Link href={weekEditionHref(r.floor_external_id)} prefetch={false} style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}>
                            {fmtUsd(r.floor_ask)}
                          </Link>
                        ) : (
                          <span style={{ color: "var(--rpc-text-muted)" }}>—</span>
                        )}
                      </td>
                      <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-muted)" }}>{r.sales_before_7d ?? "—"}</td>
                      <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>
                        {r.sales_after_48h ?? "—"}
                        {!r.after_complete ? <span style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}> so far</span> : null}
                      </td>
                      <td style={{ ...td, textAlign: "right", color: "var(--rpc-red-text)", fontWeight: 800 }}>
                        {lift != null ? `${lift}×` : <span style={{ fontWeight: 400, color: "var(--rpc-text-muted)" }}>few sales</span>}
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
            Couldn&apos;t load this week just now &mdash; this says nothing about the games or the market.
            {week ? (
              <div style={{ marginTop: 12 }}>
                <button type="button" className="rpc-btn-ghost" onClick={() => loadWeek(week)}>Try again</button>
              </div>
            ) : null}
          </div>
        ) : notHeld ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--rpc-text-muted)" }}>RPC holds no box scores for that week.</div>
        ) : week == null ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--rpc-text-muted)" }}>No game week with box scores is held yet.</div>
        ) : listed.length === 0 && !loading ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--rpc-text-muted)" }}>
            {player.trim()
              ? `No player or team matching “${player.trim()}”${onlyMine ? " among your players" : ""} played that week.`
              : onlyMine
                ? "None of your players has a line to rank here that week."
                : "No players to rank here for that week yet."}
          </div>
        ) : null}
      </div>

      <p style={{ marginTop: 18, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
        Lines come from the official box scores; weeks run Tuesday to Monday. Fantasy = the offensive line scored half-PPR. Moments = NFL All
        Day editions of the player, matched by his league record, not his name. NFL All Day stopped issuing Moments on {ALLDAY_ISSUANCE_ENDED_LABEL}, so
        a player without one is not getting one there. Cheapest = the lowest live listing across those editions now, whichever week is open;
        one Moment at that price is confirmed, the next may cost more. Sold = marketplace sales of his Moments (sell-backs left out) in the
        7 days before kickoff and the 48 hours after. Reaction = the 48 hours after ÷ two average days before, printed only with {MIN_BASELINE_SALES} or more
        sales in the week before; &ldquo;few sales&rdquo; means the counts are too small for a multiple to mean anything.
        Updated hourly{current ? `; ${current.games} ${current.games === 1 ? "game" : "games"}, ${current.players.toLocaleString("en-US")} players that week` : ""}.{" "}
        {fetchedAt ? `Board read ${fmtPt(fetchedAt)}.` : "Board read — (the read did not complete, so there is no data time to show)."}
      </p>
    </main>
  )
}

function RosterLine({
  state,
  mine,
  weekReady,
  mineOnly,
  setMineOnly,
  clear,
  retry,
}: {
  state: RosterState
  mine: ReturnType<typeof rosterWeek> | null
  /** FALSE while the week is loading or failed: "0 of your players played" would be a claim nobody read. */
  weekReady: boolean
  mineOnly: boolean
  setMineOnly: (b: boolean) => void
  clear: () => void
  retry: (wallet: string) => void
}) {
  const p: CSSProperties = { fontSize: 12, color: "var(--rpc-text-secondary)", margin: "0 0 10px", lineHeight: 1.6 }
  if (state.kind === "loading")
    return <p data-testid="roster-line" role="status" style={p}>Reading the wallet. The first look at a big one can take up to 25 seconds.</p>
  if (state.kind === "error")
    return <p data-testid="roster-line" style={p}>Couldn&apos;t read that wallet just now &mdash; this says nothing about what it holds. Try again in a minute.</p>
  if (state.kind === "not_found")
    return <p data-testid="roster-line" style={p}>No Dapper user is named &ldquo;{state.input}&rdquo;. Check the spelling, or paste the wallet address.</p>
  if (state.kind === "none")
    return (
      <p data-testid="roster-line" style={p}>
        {state.indexState === "empty"
          ? "RPC's last scan of that wallet found no NFL All Day Moments."
          : state.indexState === "unknown"
            ? "RPC holds no NFL All Day Moments for that wallet, and couldn't check when it was last scanned."
            : `RPC hasn't indexed NFL All Day Moments for that wallet yet. ${
                state.queue === "queued" ? "It's being read now, usually a minute or two." : state.queue === "failed" ? "Indexing couldn't be started just now." : "Starting that now…"
              }`}{" "}
        {state.queue !== "idle" ? (
          <button type="button" className="rpc-mono" style={linkBtn} onClick={() => retry(state.wallet)}>Check again</button>
        ) : null}
      </p>
    )
  if (state.kind !== "ok" || !mine) return null
  const { roster, label } = state
  const unplaced = roster.moments - roster.player_moments
  return (
    <p data-testid="roster-line" style={p}>
      <strong style={{ color: "var(--rpc-text-primary)" }}>{label}</strong> holds Moments of {mine.players.toLocaleString("en-US")} NFL {mine.players === 1 ? "player" : "players"}
      {weekReady ? (
        <>
          ; <strong style={{ color: "var(--rpc-text-primary)" }}>{mine.played.toLocaleString("en-US")}</strong> played this week, for{" "}
          {mine.fantasy.toLocaleString("en-US")} fantasy points and {fmtNum(mine.bigPlays)} defensive big plays
        </>
      ) : null}
      .{unplaced > 0 ? ` ${unplaced.toLocaleString("en-US")} of ${roster.moments.toLocaleString("en-US")} Moments are team Moments or players the league feed doesn't list.` : ""}{" "}
      <button type="button" className="rpc-mono" aria-pressed={mineOnly} style={linkBtn} onClick={() => setMineOnly(!mineOnly)}>
        {mineOnly ? "Show everyone" : "Only my players"}
      </button>{" "}
      <button type="button" className="rpc-mono" style={linkBtn} onClick={clear}>Clear</button>
    </p>
  )
}

const linkBtn: CSSProperties = {
  background: "none",
  border: "none",
  padding: "4px 2px",
  color: "var(--rpc-red-text)",
  fontSize: 12,
  cursor: "pointer",
  textDecoration: "underline",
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
