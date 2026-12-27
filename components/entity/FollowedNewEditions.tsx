"use client"

// components/entity/FollowedNewEditions.tsx
//
// "New from players you follow" (2026-12-27): NBA Top Shot editions added in the last 30 days of
// the member's followed players, with the ones added since their last visit on this device marked
// NEW. On /dashboard it draws only when there is something to show; on /my-teams (`explain`) it
// also says "nothing new" and says when it could not check.
//
// The last visit is per device (localStorage). Storage can throw or come back empty; then nothing
// is marked NEW, which understates rather than inventing news.

import { useEffect, useState } from "react"
import Link from "next/link"
import ShowMoreItems from "@/components/ui/ShowMoreItems"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { editionRouteHref } from "@/lib/entity-href"
import { NEW_EDITION_DAYS, isNewSince, type PlayerNewEditions } from "@/lib/fan-teams/new-editions"
import { playerHubPath } from "@/lib/player-hub-path"
import { track } from "@/lib/telemetry/track"

const KEY = "rpc_followed_new_editions_seen"
const PLAYERS_SHOWN = 5
const EDITIONS_SHOWN = 4

const mono = "var(--font-mono, monospace)"
const muted = { fontFamily: mono, fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.6 } as const

// The visit before this one, kept for the page's life: the dashboard remounts this card on every
// tab switch, and re-reading storage then would drop every NEW mark after the first look.
let previousVisit: string | null | undefined

function readPreviousVisit(): string | null {
  if (previousVisit !== undefined) return previousVisit
  previousVisit = null
  try {
    previousVisit = window.localStorage.getItem(KEY)
    // hydration-safe: runs only after the client fetch answers, never during render
    window.localStorage.setItem(KEY, new Date().toISOString())
  } catch { /* storage blocked: nothing is marked NEW */ }
  return previousVisit
}
/** Tests only: a fresh page load. */
export function resetPreviousVisit() { previousVisit = undefined }

const day = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(iso))
const tierWord = (t: string | null) => (t ? t.charAt(0) + t.slice(1).toLowerCase() : null)

function PlayerRow({ player, lastVisit }: { player: PlayerNewEditions; lastVisit: string | null }) {
  const more = player.editions.length - EDITIONS_SHOWN
  return (
    <div data-testid="followed-new-player" style={{ borderTop: "1px solid var(--rpc-border-subtle)", padding: "10px 0" }}>
      <Link href={playerHubPath(player.slug)} prefetch={false} style={{ fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)", textDecoration: "none" }}>
        {player.name}
      </Link>
      {player.editions.slice(0, EDITIONS_SHOWN).map((e) => (
        <div key={e.key} style={{ fontSize: 13 }}>
          <Link
            href={editionRouteHref("nba-top-shot", e.key)}
            prefetch={false}
            onClick={() => track("followed-new-edition-click", { edition: e.key })}
            style={{ display: "inline-block", padding: "6px 0", color: "var(--rpc-red-text)", textDecoration: "underline", textUnderlineOffset: 3 }}
          >
            {e.set_name ?? "New edition"}
          </Link>{" "}
          <span style={{ color: "var(--rpc-text-secondary)" }}>
            {[tierWord(e.tier), e.printings > 1 ? `+${e.printings - 1} ${e.printings === 2 ? "parallel" : "parallels"}` : null, day(e.added_at)].filter(Boolean).join(" · ")}
          </span>
          {isNewSince(e.added_at, lastVisit) && (
            <span style={{ fontFamily: mono, fontSize: 10, fontWeight: 700, letterSpacing: "0.08em", color: "var(--rpc-success-text)", marginLeft: 8 }}>NEW</span>
          )}
        </div>
      ))}
      {more > 0 && <div style={{ ...muted, fontSize: 11 }}>and {more} more on their page</div>}
    </div>
  )
}

export default function FollowedNewEditions({ explain = false }: { explain?: boolean }) {
  const [players, setPlayers] = useState<PlayerNewEditions[] | null>(null)
  const [lastVisit, setLastVisit] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    void fetchJson<{ players?: PlayerNewEditions[] }>("/api/players/new-editions", { cache: "no-store" }).then((res) => {
      if (!alive) return
      if (!res.ok || !Array.isArray(res.json?.players)) {
        setFailed(true)
        return
      }
      const list = res.json.players
      setLastVisit(readPreviousVisit()) // only a list that was read counts as a visit
      setPlayers(list)
      if (list.length > 0) track("followed-new-editions-shown", { players: list.length })
    })
    return () => { alive = false }
  }, [])

  const has = players != null && players.length > 0
  if (!explain && !has) return null

  return (
    <section
      data-testid="followed-new-editions"
      aria-labelledby="followed-new-title"
      style={{ background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderRadius: 10, padding: "14px 16px" }}
    >
      <h2 id="followed-new-title" style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 12, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--rpc-text-secondary)", margin: "0 0 8px" }}>
        New on Top Shot from players you follow
      </h2>
      {has ? (
        <ShowMoreItems initial={PLAYERS_SHOWN} noun="players" testId="followed-new-list">
          {players.map((p) => <PlayerRow key={p.slug} player={p} lastVisit={lastVisit} />)}
        </ShowMoreItems>
      ) : (
        <div role="status" style={muted}>
          {failed
            ? "New editions couldn't be checked just now. Reload in a moment."
            : players
              ? `Nothing added in the last ${NEW_EDITION_DAYS} days.`
              : "Loading…"}
        </div>
      )}
    </section>
  )
}
