// lib/panini/crafting-read.ts — the one server read of Panini's crafting events (get_panini_crafting, 2026-12-24).
// null = the read failed; callers say so, never "no events".

import { supabaseAdmin } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { toCraftingRead, type PaniniCraftingRead } from "@/lib/panini/crafting"

export async function fetchPaniniCrafting(username: string | null = null): Promise<PaniniCraftingRead | null> {
  const db = supabaseAdmin as unknown as { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<unknown> }
  const { data, error } = await boundedRead(db.rpc("get_panini_crafting", { p_username: username }), "panini/crafting")
  if (error) {
    console.error(`[panini/crafting] ${error.message}`)
    return null
  }
  return toCraftingRead(data)
}
