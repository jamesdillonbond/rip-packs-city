// lib/fan-teams/new-editions.ts
//
// Editions Top Shot added lately of the players a member follows (2026-12-27; the "Player Watch"
// idea on Top Shot's builder page). NBA Top Shot only: it is the one collection where the date we
// first saw an edition is close to the date it appeared (get_followed_new_editions says why).

export const NEW_EDITION_DAYS = 30

export interface NewEdition {
  /** setID:playID, the Standard printing's edition key */
  key: string
  set_name: string | null
  tier: string | null
  /** Standard + parallels */
  printings: number
  added_at: string
}
export interface PlayerNewEditions { slug: string; name: string; editions: NewEdition[] }

/** The RPC's payload, or null when it is not the list we expect (a failed read, never "nothing new"). */
export function parseNewEditions(data: unknown): PlayerNewEditions[] | null {
  if (!Array.isArray(data)) return null
  const out: PlayerNewEditions[] = []
  for (const p of data as Array<Partial<PlayerNewEditions>>) {
    if (!p || typeof p.slug !== "string" || typeof p.name !== "string" || !Array.isArray(p.editions)) return null
    const editions = p.editions.filter((e) => !!e && typeof e.key === "string" && Number.isFinite(Date.parse(e.added_at)))
    if (editions.length > 0) out.push({ slug: p.slug, name: p.name, editions })
  }
  return out
}

/** Added since the last visit on this device. No visit on record marks nothing as new. */
export function isNewSince(addedAt: string, lastVisit: string | null): boolean {
  if (!lastVisit) return false
  const last = Date.parse(lastVisit)
  return Number.isFinite(last) && Date.parse(addedAt) > last
}
