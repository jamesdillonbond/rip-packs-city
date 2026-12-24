// lib/panini/challenges-read.ts — the one server read of Panini's live challenges (get_panini_challenges, 2026-12-24).
// null = the read failed; callers say so, never "no challenges".

import { supabaseAdmin } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { toChallengesRead, type PaniniChallengesRead } from "@/lib/panini/challenges"

export async function fetchPaniniChallenges(username: string | null = null): Promise<PaniniChallengesRead | null> {
  const db = supabaseAdmin as unknown as { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<unknown> }
  const { data, error } = await boundedRead(db.rpc("get_panini_challenges", { p_username: username }), "panini/challenges")
  if (error) {
    console.error(`[panini/challenges] ${error.message}`)
    return null
  }
  return toChallengesRead(data)
}
