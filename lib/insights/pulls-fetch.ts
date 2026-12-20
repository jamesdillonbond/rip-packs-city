// lib/insights/pulls-fetch.ts
//
// The two reads behind the Pulls feed (see lib/insights/pulls-board.ts for what they return and why).
// Kept apart from the formatters: __tests__/usd-negative-sign-first.test.ts calls every export of a
// dollar-building lib module with a number, and an async DB read called that way is an unhandled
// rejection that reds the shard.

import { PULLS_COLLECTIONS, shapeHit, shapePullsBoard, shapeRow, type PackRip, type PullHit, type PullsBoard } from "@/lib/insights/pulls-board"

/**
 * Read the precomputed board. THROWS on a failed read AND on a missing row — the snapshot is
 * rewritten every 20 minutes, so "no row" means the writer never ran, which is not the same
 * answer as "nobody opened a pack" and must not render as one.
 */
export async function fetchPullsBoard(db: any): Promise<PullsBoard> {
  const { data, error } = await db.from("public_pulls_board").select("board, computed_at").eq("id", 1).maybeSingle()
  if (error) throw new Error(`public_pulls_board: ${error.message}`)
  if (!data?.board) throw new Error("public_pulls_board: no snapshot has been written")
  return shapePullsBoard(data.board, typeof data.computed_at === "string" ? data.computed_at : null)
}

/**
 * One rip with every pull. Returns `{ rip: null }` for a pack we hold no open of (unknown, or
 * still sealed). THROWS on a failed read — a timeout must not render as "this pack was never
 * opened".
 */
export async function fetchPackRip(db: any, collectionDbSlug: string, packNftId: string): Promise<{ rip: PackRip | null }> {
  if (!(PULLS_COLLECTIONS as readonly string[]).includes(collectionDbSlug)) return { rip: null }
  if (!/^[0-9A-Za-z_-]{1,80}$/.test(packNftId)) return { rip: null }
  const { data, error } = await db.rpc("get_public_pack_rip", { p_collection_slug: collectionDbSlug, p_pack_nft_id: packNftId })
  if (error) throw new Error(`get_public_pack_rip: ${error.message}`)
  if (!data || data.found !== true) return { rip: null }
  const row = shapeRow(data)
  if (!row) return { rip: null }
  const pull_list = Array.isArray(data.pulls) ? data.pulls.map(shapeHit).filter((x: PullHit | null): x is PullHit => x !== null) : []
  return { rip: { ...row, hit: pull_list[0] ?? null, pull_list } }
}

