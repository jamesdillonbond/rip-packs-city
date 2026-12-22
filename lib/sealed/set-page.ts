// lib/sealed/set-page.ts
//
// /sealed/set/<group id> (2026-12-21, Trevor: "Keep going"): one set's sealed products — every board-type product of
// the set with its market price, MSRP where verified, and moves — read through the same get_sealed_board_view (its
// p_group_id filter), so a set page can never disagree with the board. A TCGCSV group id is unique across games.
// Three states: not_found (no such set), read_failed (says so on the page), ok (possibly with no priced products,
// which the page treats as not found — an empty set page is not worth a URL).

import { unstable_cache } from "next/cache"
import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { fetchSealedPublicBoard, SEALED_CACHE_SECONDS } from "@/lib/sealed/public-board"
import type { SealedPublicBoard } from "@/lib/sealed/public-board-shape"
import { SEALED_GAMES, type SealedGame } from "@/lib/sealed/release-alert"

export function isSealedSetId(v: unknown): boolean {
  return typeof v === "string" && /^[0-9]{1,9}$/.test(v) && Number(v) > 0
}

export type SealedSetPage =
  | { ok: true; groupId: number; game: SealedGame; set: string; released_on: string | null; board: Extract<SealedPublicBoard, { ok: true }> }
  | { ok: false; reason: "not_found" | "read_failed" }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchSealedSetPage(id: string, db: any = supabaseAdmin): Promise<SealedSetPage> {
  if (!isSealedSetId(id)) return { ok: false, reason: "not_found" }
  const groupId = Number(id)
  try {
    const head = await withBoardBudget(
      Promise.resolve(db.from("sealed_products").select("game, group_name, group_published_on").eq("group_id", groupId).limit(1)) as Promise<{ data: unknown; error: { message: string } | null }>,
      "sealed_set_head",
      8_000,
      "sealed/",
    )
    if (head.error) {
      console.error("[sealed] set head read", head.error.message)
      return { ok: false, reason: "read_failed" }
    }
    const h = (Array.isArray(head.data) ? head.data[0] : null) as Record<string, unknown> | null | undefined
    if (!h || !(SEALED_GAMES as readonly string[]).includes(String(h.game))) return { ok: false, reason: "not_found" }
    const game = String(h.game) as SealedGame
    const board = await fetchSealedPublicBoard(game, db, { view: "market", limit: 200, groupId })
    if (!board.ok) return { ok: false, reason: "read_failed" }
    return {
      ok: true,
      groupId,
      game,
      set: String(h.group_name ?? ""),
      released_on: typeof h.group_published_on === "string" ? h.group_published_on.slice(0, 10) : null,
      board,
    }
  } catch (e) {
    console.error("[sealed] set bound", e instanceof Error ? e.message : e)
    return { ok: false, reason: "read_failed" }
  }
}

class SetReadFailed extends Error {}

const cachedSet = unstable_cache(
  async (id: string) => {
    const s = await fetchSealedSetPage(id)
    if (!s.ok && s.reason === "read_failed") throw new SetReadFailed("set")
    return s
  },
  ["sealed-set-page-v1"],
  { revalidate: SEALED_CACHE_SECONDS, tags: ["sealed-board"] },
)

/** Cached like the board; a failed read throws inside, so it is never cached. */
export async function fetchSealedSetPageCached(id: string): Promise<SealedSetPage> {
  try {
    return await cachedSet(id)
  } catch (e) {
    if (!(e instanceof SetReadFailed)) console.error("[sealed] cached set", e instanceof Error ? e.message : e)
    return { ok: false, reason: "read_failed" }
  }
}
