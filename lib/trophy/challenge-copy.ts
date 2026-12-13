// lib/trophy/challenge-copy.ts
//
// The link-preview line for a trophy challenge board (2026-11-07).
// ⚠ Never a zero we did not read: a missing count drops out of the sentence;
// a READ zero invites the first entry.

import { pinsToken } from "@/lib/og/card-url"

/**
 * The board card's token. Since 12-12 the board card is STATIC (Trevor: "Should show almost a
 * static one that shouldn't change since it's [live]") — the challenge's title, tagline and rules,
 * never its entries. So the token is a hash of exactly that: a new entry is the SAME card URL, and
 * only an edit to the challenge itself (or a new layout key) re-renders it. Null when the payload is
 * unreadable: no token, never a token of a failed read.
 */
export function challengeBoardToken(raw: unknown): string | null {
  const d = raw as { entries?: unknown; challenge?: { title?: unknown; tagline?: unknown; rules?: unknown } } | null
  if (!d || !Array.isArray(d.entries)) return null
  const c = d.challenge ?? {}
  const content = JSON.stringify([c.title ?? null, c.tagline ?? null, c.rules ?? null])
  const pins: { slot: number; moment_id: string }[] = [
    { slot: 1, moment_id: content },
    { slot: 997, moment_id: "showcase-v1" },
  ]
  // The showcase case is the only entry the card draws, so only its pins move the token.
  const want = (c.rules as any)?.card_showcase_username
  const e = typeof want === "string"
    ? (d.entries as any[]).find((x) => String(x?.username ?? "").toLowerCase() === want.trim().toLowerCase())
    : null
  for (const s of Array.isArray(e?.slabs) ? e.slabs : []) pins.push({ slot: 10 + Number(s?.slot ?? 0), moment_id: String(s?.moment_id ?? "") })
  return pinsToken(pins)
}

export function challengeDescription(p: { tagline: string | null; entryCount?: number | null } | null): string {
  if (!p) return "Collectors show off their trophy cases for a Rip Packs City challenge."
  const lead = p.tagline ? p.tagline.replace(/[.\s]+$/, "") + "." : "A Rip Packs City Trophy Case Challenge."
  // 12-12 (Trevor): a preview never says how many have entered or finished — the count is the board's to show.
  return `${lead} Enter free on Rip Packs City.`
}
