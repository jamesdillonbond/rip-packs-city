// lib/flow-items/ballerz-traits-read.ts — server reads behind ballerz-traits.ts (2026-12-24).

import { unstable_cache } from "next/cache"
// Every bounded read in this file is the LOGGED one: these readers hand a failure back as
// `{ ok: false }` and their callers do not log it (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"
import { supabaseAdmin } from "@/lib/supabase"
import { parseTraitBoard, teamForSlug, traitLines, type TraitBoard } from "@/lib/flow-items/ballerz-traits"
import { readBallerzByTemplate, type BallerRow, type Read } from "@/lib/flow-items/read"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any

async function readBoardUncached(): Promise<TraitBoard> {
  const { data, error } = await boundedRead(db.rpc("get_ballerz_trait_board"), "flow-items/ballerz-trait-board")
  if (error) throw new Error(String((error as { message?: string }).message ?? error))
  return parseTraitBoard(data)
}
// One stored row, rebuilt by the daily holder census (20261225020022). A failed read throws, so it is never cached.
const cachedBoard = unstable_cache(readBoardUncached, ["ballerz-trait-board-v2"], { revalidate: 3600, tags: ["ballerz-traits"] })

export async function readBallerzTraitBoard(): Promise<Read<TraitBoard>> {
  try {
    return { ok: true, value: await cachedBoard() }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface SimilarBaller { baller: BallerRow; shared: Array<{ trait: string; value: string }> }

/** Ballerz that look most like this one: shared body, hair, role and accessories, rarer ones counting more. */
export async function readSimilarBallerz(templateId: number, limit = 6): Promise<Read<SimilarBaller[]>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_similar_ballerz", { p_template_id: templateId, p_limit: limit }), "flow-items/ballerz-similar")
    if (error || !Array.isArray(data)) return { ok: false, error: String((error as { message?: string } | null)?.message ?? "no data") }
    const hits = data as Array<{ template_id: number | string; shared: Array<{ trait: string; value: string }> }>
    if (hits.length === 0) return { ok: true, value: [] }
    const rows = await readBallerzByTemplate(hits.map((h) => Number(h.template_id)))
    if (!rows.ok) return rows
    return { ok: true, value: hits.flatMap((h) => { const b = rows.value.get(Number(h.template_id)); return b ? [{ baller: b, shared: h.shared }] : [] }) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** The team a /ballerz/team/<slug> names; value null = no such team; ok:false = could not tell. */
export async function ballerzTeamFromSlug(slug: string): Promise<Read<string | null>> {
  const board = await readBallerzTraitBoard()
  return board.ok ? { ok: true, value: teamForSlug(traitLines(board.value, "team").map((t) => t.value), slug) } : board
}
