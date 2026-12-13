// lib/trophy/challenge-copy.ts
//
// The link-preview line for a trophy challenge board (2026-11-07).
// ⚠ Never a zero we did not read: a missing count drops out of the sentence;
// a READ zero invites the first entry.

import { pinsToken } from "@/lib/og/card-url"

/**
 * The board card's content token (known-issues #239): what the card draws — the
 * entry count and the first six entries' pins — so a new or changed entry is a
 * NEW card URL for every cache (same idea as a case's pinsToken). Null when the
 * payload is unreadable: no token, never a token of a failed read.
 */
export function challengeBoardToken(raw: unknown): string | null {
  const d = raw as { entries?: unknown; entry_count?: unknown } | null
  if (!d || !Array.isArray(d.entries)) return null
  const pins: { slot: number; moment_id: string }[] = []
  ;(d.entries as any[]).slice(0, 6).forEach((e, i) => {
    for (const s of Array.isArray(e?.slabs) ? e.slabs : []) {
      pins.push({ slot: i * 10 + Number(s?.slot ?? 0), moment_id: `${String(e?.username ?? "")}:${String(s?.moment_id ?? "")}` })
    }
  })
  const n = typeof d.entry_count === "number" ? d.entry_count : d.entries.length
  pins.push({ slot: 999, moment_id: `n${n}` })
  // 12-12: the empty card started saying the rule and the close time; a new key so stored empty cards re-render.
  if (n === 0) pins.push({ slot: 998, moment_id: "empty-v2" })
  // 12-12: 1–3 entry boards show the rule + the leading case (v4); no entry count on any card (v5). A new key so stored cards re-render.
  pins.push({ slot: 997, moment_id: "layout-v5" })
  return pinsToken(pins)
}

export function challengeDescription(p: { tagline: string | null; entryCount?: number | null } | null): string {
  if (!p) return "Collectors show off their trophy cases for a Rip Packs City challenge."
  const lead = p.tagline ? p.tagline.replace(/[.\s]+$/, "") + "." : "A Rip Packs City Trophy Case Challenge."
  // 12-12 (Trevor): a preview never says how many have entered or finished — the count is the board's to show.
  return `${lead} Show off your six on Rip Packs City.`
}
