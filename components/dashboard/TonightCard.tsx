"use client"

// components/dashboard/TonightCard.tsx
//
// "Today's NBA games" (2026-12-27): each game with the member's NBA Top Shot Moments of players on
// the two teams. On /dashboard it draws only when some of their Moments are in play today, and is
// absent otherwise (a failed read included: an absent card claims nothing). On /my-teams
// (`explain`) it says why there is nothing to show.
//
// Tip-off times are formatted only after the client fetch, so they are the reader's own time and
// nothing here can differ between server and client render.

import { useEffect, useState } from "react"
import Link from "next/link"
import ShowMoreItems from "@/components/ui/ShowMoreItems"
import { fetchJson } from "@/lib/analytics/fetch-json"
import type { TonightGame, TonightResponse } from "@/lib/fan-teams/tonight-games"
import { playerPagePath } from "@/lib/player-route"
import { track } from "@/lib/telemetry/track"

const PLAYERS_SHOWN = 3
const GAMES_SHOWN = 4
const RETRY_MS = 4_000

const mono = "var(--font-mono, monospace)"
const muted = { fontFamily: mono, fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.6 } as const

function gameTime(g: TonightGame): string {
  if (g.state === "final") return "Final"
  if (g.state === "started") return "Started"
  const ms = g.tipoffAt ? Date.parse(g.tipoffAt) : NaN
  return Number.isFinite(ms) ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(ms)) : "Time TBD"
}

const count = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "Moment" : "Moments"}`

function GameRow({ game }: { game: TonightGame }) {
  const [open, setOpen] = useState(false)
  const shown = open ? game.players : game.players.slice(0, PLAYERS_SHOWN)
  const more = game.players.length - PLAYERS_SHOWN
  return (
    <div data-testid="tonight-game" style={{ borderTop: "1px solid var(--rpc-border-subtle)", padding: "10px 0" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
        <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 17, letterSpacing: "0.04em", color: "var(--rpc-text-primary)" }}>
          {game.away} @ {game.home}
          <span style={{ fontFamily: mono, fontWeight: 400, fontSize: 11, letterSpacing: 0, color: "var(--rpc-text-secondary)", marginLeft: 8 }}>{gameTime(game)}</span>
        </span>
        <span style={{ fontFamily: mono, fontSize: 12, color: "var(--rpc-text-secondary)", whiteSpace: "nowrap" }}>{count(game.moments)}</span>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 14px", marginTop: 2, fontSize: 13 }}>
        {shown.map((p) => (
          // prefetch off: a player page is a heavy read, and a slate lists dozens of them
          <Link
            key={p.slug}
            href={playerPagePath("nba-top-shot", p.slug)}
            prefetch={false}
            onClick={() => track("tonight-player-click", { slug: p.slug })}
            style={{ color: "var(--rpc-text-primary)", textDecoration: "none", padding: "6px 0" }}
          >
            {p.name} <span style={{ color: "var(--rpc-text-muted)" }}>×{p.moments}</span>
          </Link>
        ))}
        {more > 0 && (
          <button
            type="button"
            aria-expanded={open}
            aria-label={open ? `Show fewer players in ${game.away} at ${game.home}` : `Show ${more} more players in ${game.away} at ${game.home}`}
            onClick={() => setOpen(!open)}
            style={{ background: "none", border: "none", padding: "6px 0", cursor: "pointer", fontSize: 13, color: "var(--rpc-red-text)" }}
          >
            {open ? "Show fewer" : `+${more} more`}
          </button>
        )}
      </div>
    </div>
  )
}

/** What to say on /my-teams when there is no list to draw. */
export function emptyLine(d: TonightResponse): string {
  switch (d.state) {
    case "unavailable": return "Today's games couldn't be loaded. Try again in a few minutes."
    case "no_games": return "No NBA games today."
    case "no_wallet": return "Save your Top Shot username or wallet on your dashboard to see which of your Moments are in play today."
    case "no_moments": return "We haven't read any Top Shot Moments for your saved wallet yet, so we can't match it to today's games."
    case "ok": return "None of your Top Shot Moments are of players on teams playing today."
  }
}

export default function TonightCard({ explain = false }: { explain?: boolean }) {
  const [data, setData] = useState<TonightResponse | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // One retry: the first read of a large wallet can outlast the route's 8 s bound, and the
    // second finds it in memory.
    const load = async (retry: boolean) => {
      const res = await fetchJson<TonightResponse>("/api/profile/tonight", { cache: "no-store" })
      if (!alive) return
      if (res.ok && res.json?.state) {
        setData(res.json)
        if (res.json.state === "ok" && res.json.moments > 0) track("tonight-card-shown", { games: res.json.games.length })
      } else if (retry) timer = setTimeout(() => void load(false), RETRY_MS)
      else setFailed(true)
    }
    void load(true)
    return () => { alive = false; if (timer) clearTimeout(timer) }
  }, [])

  const mine = data?.state === "ok" ? data.games.filter((g) => g.moments > 0) : []
  if (!explain && mine.length === 0) return null

  const rest = data?.state === "ok" ? data.games.filter((g) => g.moments === 0) : []
  return (
    <section
      data-testid="tonight-card"
      aria-labelledby="tonight-title"
      style={{ background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderRadius: 10, padding: "14px 16px" }}
    >
      <h2 id="tonight-title" style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 12, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--rpc-text-secondary)", margin: "0 0 8px" }}>
        Your Moments in today&rsquo;s NBA games
      </h2>
      {mine.length > 0 ? (
        <>
          <ShowMoreItems initial={GAMES_SHOWN} noun="games" testId="tonight-games">
            {mine.map((g) => <GameRow key={g.gameId} game={g} />)}
          </ShowMoreItems>
          {rest.length > 0 && <div style={{ ...muted, fontSize: 11 }}>Also today: {rest.map((g) => `${g.away} @ ${g.home}`).join(" · ")}</div>}
        </>
      ) : (
        <div role="status" style={muted}>
          {failed ? "Your Moments couldn't be matched to today's games. Reload in a moment." : data ? emptyLine(data) : "Loading…"}
        </div>
      )}
    </section>
  )
}
