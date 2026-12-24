// lib/trophy/mfl-item.ts
//
// An MFL Player or Club as a trophy (2026-12-24). Pure and client-safe: ids, links and the words on the slab.
//
// MFL has no editions, serials or tiers, so the slab's fields carry what an MFL collector looks at instead:
//   tier slot  → "71 OVR" / "DIV 8"   (no tier word: MFL publishes no rating-to-tier table RPC could check)
//   set line   → "CM/LW · Brazil" / "Guayaquil, Ecuador"
// ⚠ Player and Club ids OVERLAP, so trophy_moments.moment_id is "player:<id>" / "club:<id>", never the bare id.

export const MFL_TROPHY_COLLECTION_ID = "46701f87-dc58-4edd-b38a-7b44d7acf6d4"

export type MflTrophyKind = "player" | "club"

export function mflTrophyId(kind: MflTrophyKind, id: number | string): string {
  return `${kind}:${id}`
}

export function parseMflTrophyId(raw: unknown): { kind: MflTrophyKind; id: string } | null {
  const m = typeof raw === "string" ? /^(player|club):([1-9]\d{0,14})$/.exec(raw) : null
  return m ? { kind: m[1] as MflTrophyKind, id: m[2] } : null
}

export function isMflTrophy(t: { collection_id?: string | null; collection_slug?: string | null }): boolean {
  return t.collection_id === MFL_TROPHY_COLLECTION_ID || t.collection_slug === "mfl"
}

/** The Player's or Club's own RPC page, or null for an id this module did not write. */
export function mflTrophyHref(momentId: string): string | null {
  const p = parseMflTrophyId(momentId)
  return p ? `/mfl/item/${p.kind}/${p.id}` : null
}

/** Empty copy for the picker's MFL chip. `savedChains` null = the wallet read failed: never "you haven't added one". */
export function mflEmptyPoolCopy(savedChains: readonly string[] | null): string {
  if (savedChains != null && !savedChains.includes("flow")) {
    return "You haven’t added a Flow wallet, so there are no MFL Players or Clubs to show. Add your Dapper wallet with “Add wallet” on your dashboard."
  }
  return "No MFL Players or Clubs in your saved wallets."
}
