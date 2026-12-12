"use client"

// components/ufc/UfcCardFilterChip.tsx
//
// UFC Strike sniper: "On the UFC 335 card" — show only asks for fighters on this week's card (2026-12-11).
// The card comes from /api/ufc/fight-card (lib/ufc-fight-card.ts); the filter is applied by filterSniperDeals'
// `fighterKeys` option, so the board's counts and empty states stay honest about it.
//
// The UFC sniper reads the WHOLE Aptos book (lib/sniper/ufc-aptos.ts refuses a read at its 1,000-row cap), so a
// client-side fighter filter is complete, not a sample.
//
// THREE STATES: loading → the chip waits (no filter yet; a `?card=1` link says so); the read failed → the chip is
// absent and a `?card=1` link says the card couldn't load and every ask is shown (never a silently unfiltered board
// presented as filtered); a card with no fighters holding Moments → no chip (nothing to filter to).

import { useEffect, useMemo, useState } from "react"
import { cardFighterKeys, fightCardShortName, parseUfcFightCard, type UfcFightCard } from "@/lib/ufc-fight-card"

type CardState = { s: "loading" } | { s: "failed" } | { s: "ok"; card: UfcFightCard | null }

function writeCardParam(on: boolean) {
  try {
    const url = new URL(window.location.href)
    if (on) url.searchParams.set("card", "1")
    else url.searchParams.delete("card")
    window.history.replaceState(window.history.state, "", url.toString())
  } catch {
    /* the filter still applies; only the URL is not updated */
  }
}

/** The fight-card filter for the UFC sniper. `enabled` false (any other collection) → no fetch, no keys, no chip. */
export function useUfcCardFilter(enabled: boolean, initialOn: boolean) {
  const [state, setState] = useState<CardState>({ s: "loading" })
  const [on, setOn] = useState(enabled && initialOn)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    fetch("/api/ufc/fight-card")
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status))
        const parsed = parseUfcFightCard(((await r.json()) as { card?: unknown })?.card ?? null)
        if (!cancelled) setState(parsed.ok ? { s: "ok", card: parsed.card } : { s: "failed" })
      })
      .catch(() => { if (!cancelled) setState({ s: "failed" }) })
    return () => { cancelled = true }
  }, [enabled])

  const keys = useMemo(() => (state.s === "ok" && state.card ? cardFighterKeys(state.card) : null), [state])
  const usable = enabled && keys != null && keys.size > 0
  const toggle = () => { const next = !on; setOn(next); writeCardParam(next) }

  return {
    /** Pass to filterSniperDeals as `fighterKeys`; null = no filter. */
    fighterKeys: usable && on ? keys : null,
    /** Part of the board's page key so paging resets when the filter flips. */
    active: usable && on,
    state,
    on,
    toggle,
    keys,
  }
}

export default function UfcCardFilterChip({ f, accent }: { f: ReturnType<typeof useUfcCardFilter>; accent: string }) {
  const { state, on, keys } = f
  if (state.s === "loading") {
    return on ? (
      <p className="rpc-mono" data-testid="ufc-card-chip-loading" style={{ margin: "0 0 8px", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>
        Loading this week{"’"}s UFC card…
      </p>
    ) : null
  }
  if (state.s === "failed") {
    return on ? (
      <p className="rpc-mono" data-testid="ufc-card-chip-failed" style={{ margin: "0 0 8px", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>
        Couldn{"’"}t load this week{"’"}s UFC card, so every ask is shown.
      </p>
    ) : null
  }
  if (!state.card || !keys || keys.size === 0) return null
  const label = `On the ${fightCardShortName(state.card.eventName)} card · ${keys.size} ${keys.size === 1 ? "fighter" : "fighters"}`
  return (
    <div style={{ margin: "0 0 8px" }}>
      <button
        type="button"
        data-testid="ufc-card-chip"
        aria-pressed={on}
        onClick={f.toggle}
        className="rpc-chip"
        style={{
          minHeight: 32,
          borderColor: on ? accent : undefined,
          color: on ? "var(--rpc-text-primary)" : undefined,
          fontWeight: on ? 700 : undefined,
        }}
      >
        {on ? "✓ " : ""}{label}
      </button>
    </div>
  )
}
