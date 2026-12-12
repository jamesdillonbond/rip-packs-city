"use client"
// components/ufc/UfcFightWeekNote.tsx — "Fights Dec 12 at UFC 335 vs Diego Lopes" on a UFC Strike edition page
// (2026-12-11) when this Moment's fighter is on the next UFC card, and "Won / Lost at UFC 335" in the 30 hours
// after. Reads the same /api/ufc/fight-card the overview panel and the sniper chip read (CDN-cached).
//
// Decorative, so a failed read renders NOTHING here (the overview panel owns the "couldn't load" message);
// a fighter not on the card renders nothing. Matching is by ufcNameKey of the fighter's RPC name, the key the
// fight card itself used to join ESPN's fighters to editions (rpc_name), so a match here is the card's own.

import { useEffect, useState } from "react"
import Link from "next/link"
import { parseUfcFightCard, ufcNameKey, fightCardShortName, type UfcFightCard } from "@/lib/ufc-fight-card"
import { ufcNextFightDate } from "@/lib/ufc-fighter-fights"
import { fetchJson } from "@/lib/analytics/fetch-json"

export type UfcFightWeekLine = { text: string; tone: "next" | "won" | "lost" | "done" }

/** The line for `fighterName` on `card`, or null when they are not on it. Pure, for tests. */
export function ufcFightWeekLine(card: UfcFightCard | null, fighterName: string): UfcFightWeekLine | null {
  if (!card) return null
  const key = ufcNameKey(fighterName)
  if (!key) return null
  const ev = fightCardShortName(card.eventName)
  for (const b of card.bouts) {
    const i = b.fighters.findIndex((f) => f.editions > 0 && ufcNameKey(f.rpcName ?? f.name) === key)
    if (i < 0) continue
    const me = b.fighters[i]
    const opp = b.fighters[1 - i]
    if (!b.completed) {
      const when = card.eventAt ? ufcNextFightDate(card.eventAt) : null
      return { text: `Fights ${when ? `${when} ` : ""}at ${ev} vs ${opp.name}`, tone: "next" }
    }
    if (me.winner === true) return { text: `Won at ${ev} vs ${opp.name}`, tone: "won" }
    if (opp.winner === true) return { text: `Lost at ${ev} vs ${opp.name}`, tone: "lost" }
    return { text: `Fought at ${ev} vs ${opp.name}`, tone: "done" }
  }
  return null
}

export default function UfcFightWeekNote({ fighterName, fighterHref }: { fighterName: string; fighterHref: string | null }) {
  const [line, setLine] = useState<UfcFightWeekLine | null>(null)
  useEffect(() => {
    let live = true
    // A failed read (ok:false) and a malformed card both leave the note absent: it is decorative, and the
    // overview Fight Card owns the "couldn't load" message. Only a successful parse can produce a line.
    fetchJson<{ card?: unknown }>("/api/ufc/fight-card").then((r) => {
      if (!live || !r.ok || !r.json) return
      const parsed = parseUfcFightCard(r.json.card)
      if (parsed.ok) setLine(ufcFightWeekLine(parsed.card, fighterName))
    })
    return () => {
      live = false
    }
  }, [fighterName])
  if (!line) return null
  const color = line.tone === "won" ? "var(--rpc-success)" : line.tone === "next" ? "var(--rpc-red-text)" : "var(--rpc-text-secondary)"
  const body = (
    <span className="rpc-mono" data-testid="ufc-fight-week-note" style={{ fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase", color }}>
      {line.text}
      {fighterHref ? " →" : ""}
    </span>
  )
  return (
    <div style={{ marginTop: 10 }}>
      {fighterHref ? (
        <Link href={fighterHref} style={{ textDecoration: "none" }}>
          {body}
        </Link>
      ) : (
        body
      )}
    </div>
  )
}
