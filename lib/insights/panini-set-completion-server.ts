// lib/insights/panini-set-completion-server.ts
//
// SERVER-ONLY reader for the "Closest to Completing" section on Panini set pages (2026-12-11). Kept apart from
// lib/insights/panini-set-completers.ts because the board's client component imports that module, and this one
// imports the service-role client. The read is bounded by withBoardBudget (a set page must never hang on a
// decorative section) and NEVER throws: null = the read failed or timed out, and the section says so.

import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { fetchPaniniSetCompletionForSet, type PaniniSetCompleterRow } from "@/lib/insights/panini-set-completers"

export async function readPaniniSetCompletion(
  setNames: string[],
  productName: string | null,
): Promise<PaniniSetCompleterRow[] | null> {
  try {
    return await withBoardBudget(fetchPaniniSetCompletionForSet(supabaseAdmin, setNames, productName), "panini-set-completion")
  } catch (e) {
    console.error("[panini-set-completion] budget", e instanceof Error ? e.message : String(e))
    return null
  }
}
