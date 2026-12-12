// lib/candy/set-completion-server.ts
//
// SERVER-ONLY reader for the "Closest to Completing" section on Candy set pages (2026-12-11). Kept apart from
// lib/candy/set-completers.ts so a client component can import the types without the service-role client. The
// read is bounded by withBoardBudget (a set page must never hang on a decorative section) and NEVER throws:
// null = the read failed or timed out, and the section says so.

import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { fetchCandySetCompletionForSet, type CandySetCompletion } from "@/lib/candy/set-completers"

export async function readCandySetCompletion(setNames: string[]): Promise<CandySetCompletion | null> {
  try {
    return await withBoardBudget(fetchCandySetCompletionForSet(supabaseAdmin, setNames), "candy-set-completion")
  } catch (e) {
    console.error("[candy-set-completion] budget", e instanceof Error ? e.message : String(e))
    return null
  }
}
