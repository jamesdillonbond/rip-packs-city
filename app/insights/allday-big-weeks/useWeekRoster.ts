"use client"

// app/insights/allday-big-weeks/useWeekRoster.ts
//
// The "your players" lookup behind /insights/allday-big-weeks: a Dapper username or Flow wallet → the NFL players it holds
// All Day Moments of. A failed read says nothing about the wallet. One RPC has never scanned answers "not_indexed", never
// "holds nothing": the page then mounts FirstWalletRead, which starts the read and calls read(input, true) until it lands.

import { useCallback, useEffect, useRef, useState } from "react"
import { askWalletRead } from "@/lib/wallet-search/ask-wallet-read"
import { parseWeekRoster, type WeekRoster } from "@/lib/insights/nfl-weeks-board"

export type RosterState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "not_found"; input: string }
  | { kind: "error" }
  | { kind: "none"; input: string; wallet: string; indexState: "empty" | "not_indexed" | "unknown" }
  | { kind: "ok"; /** As typed: a re-read by address would lose the username. */ input: string; roster: WeekRoster; label: string }

export function useWeekRoster() {
  const [state, setState] = useState<RosterState>({ kind: "idle" })
  const ctrlRef = useRef<AbortController | null>(null)
  useEffect(() => () => ctrlRef.current?.abort(), [])

  const clear = useCallback(() => {
    ctrlRef.current?.abort()
    setState({ kind: "idle" })
  }, [])

  /** `quiet`: more of the wallet landed, or may have. Keep what is shown until there is an answer, or if it fails. */
  const read = useCallback(async (raw: string, quiet = false) => {
    const w = raw.trim()
    if (!w) return
    ctrlRef.current?.abort()
    const ctrl = new AbortController()
    ctrlRef.current = ctrl
    const set = (s: RosterState) => {
      if (!ctrl.signal.aborted && (!quiet || s.kind === "ok" || (s.kind === "none" && s.indexState === "empty"))) setState(s)
    }
    set({ kind: "loading" })
    if (!quiet) askWalletRead(w)
    try {
      const res = await fetch(`/api/public/insights/allday-big-weeks/roster?wallet=${encodeURIComponent(w)}`, { signal: ctrl.signal })
      // a body that is not JSON throws to the catch below: a failed read
      const body = (await res.json()) as { code?: unknown; index_state?: unknown; meta?: { username?: unknown }; roster?: unknown } | null
      if (res.status === 404 && body?.code === "username_not_found") return set({ kind: "not_found", input: w })
      const roster = res.ok ? parseWeekRoster(body?.roster) : null
      if (!roster) return set({ kind: "error" })
      const username = typeof body?.meta?.username === "string" ? body.meta.username : null
      if (roster.moments > 0) {
        return set({ kind: "ok", input: w, roster, label: username ?? `${roster.wallet.slice(0, 6)}…${roster.wallet.slice(-4)}` })
      }
      const indexState = body?.index_state === "empty" || body?.index_state === "not_indexed" ? body.index_state : "unknown"
      set({ kind: "none", input: w, wallet: roster.wallet, indexState })
    } catch {
      set({ kind: "error" })
    }
  }, [])

  return { state, read, clear }
}
