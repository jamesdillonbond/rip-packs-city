// lib/topshot/set-completion-server.ts
//
// SERVER-ONLY reader for "Closest to Completing" on Top Shot set pages (2026-12-11). Kept apart from
// lib/topshot/set-completers.ts so a component can import the types without the service-role client. Bounded by
// withBoardBudget (a set page must never hang on this section) and NEVER throws: null = failed or timed out.

import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { fetchTopShotSetCompletionForSet, type TopShotSetCompletion } from "@/lib/topshot/set-completers"

export async function readTopShotSetCompletion(setNames: string[]): Promise<TopShotSetCompletion | null> {
  try {
    return await withBoardBudget(fetchTopShotSetCompletionForSet(supabaseAdmin, setNames), "topshot-set-completion")
  } catch (e) {
    console.error("[topshot-set-completion] budget", e instanceof Error ? e.message : String(e))
    return null
  }
}
