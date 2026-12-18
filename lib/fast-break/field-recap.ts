// lib/fast-break/field-recap.ts
//
// "How the field did" on the Fast Break page: for each FINISHED night, how many lineups were
// entered and how many met the night's target. Read from fast_break_atlas_contests, which
// fast_break_atlas_tick fills from Top Shot's own contest totals (GameEngineService
// GetContestStats). Totals only: no lineup, no collector, no username is stored or shown.
//
// ⚠ THREE STATES, as everywhere on this page (lib/fast-break/page-data.ts):
//   • ok:false          the read failed or ran past its budget  -> the panel says it could not load
//   • ok:true, []       no finished night has been read yet     -> the panel renders nothing
//   • ok:true, [night…] the table
// A failed read must never render as "no nights", and a night whose totals do not add up is
// shown with its entries and no percentage rather than a made-up one.

import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { STAT_LABELS, type StatKey } from "@/lib/fast-break/threshold-optimizer"

/** One indexed read of a table with a few dozen rows; it shares the page's 3 s per-read budget. */
const FIELD_RECAP_TIMEOUT_MS = 3_000

/** How many finished nights the panel lists (about a week of play). */
export const FIELD_RECAP_NIGHTS = 7

export type FieldNight = {
  /** The night's date as Top Shot names it, `YYYY-MM-DD`. */
  gameDate: string
  /** "Combine for 16 3-Pointers Made", or null when the targets could not be read. */
  objective: string | null
  /** A Pro night's fielding rule in Top Shot's words, or null. */
  requirement: string | null
  /** Lineups entered. */
  entries: number
  /** Lineups that met the target, of `scored`. Null when the night has no win condition. */
  cleared: number | null
  /** Lineups Top Shot scored as cleared or missed. Null with `cleared`. */
  scored: number | null
  /** cleared / scored as a whole percent, or null when there is nothing to divide. */
  clearedPct: number | null
}

function wholeNumber(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
  return Number.isFinite(n) && n >= 0 && Number.isInteger(n) ? n : null
}

/**
 * The night's target in words, from the stored `targets` object (`{ reb: 49, blk: 5 }`).
 * Largest number first, which is how Top Shot words a two-stat night. Null for anything
 * that is not a non-empty object of known stats with positive whole numbers: a target we
 * cannot read is left blank, never guessed.
 */
export function objectiveText(targets: unknown): string | null {
  if (!targets || typeof targets !== "object" || Array.isArray(targets)) return null
  const parts: Array<{ label: string; n: number }> = []
  for (const [key, raw] of Object.entries(targets as Record<string, unknown>)) {
    const label = STAT_LABELS[key as StatKey]
    const n = wholeNumber(raw)
    if (!label || n === null || n === 0) return null
    parts.push({ label, n })
  }
  if (parts.length === 0) return null
  parts.sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
  return `Combine for ${parts.map((p) => `${p.n.toLocaleString("en-US")} ${p.label}`).join(" + ")}`
}

/** Rows as the table returns them -> nights the panel can show. Rows without a date or entries are dropped. */
export function normalizeFieldNights(rows: unknown): FieldNight[] {
  if (!Array.isArray(rows)) return []
  const out: FieldNight[] = []
  for (const r of rows as Array<Record<string, unknown>>) {
    if (!r || typeof r !== "object") continue
    const gameDate = typeof r.game_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.game_date) ? r.game_date : null
    const entries = wholeNumber(r.submissions)
    if (!gameDate || entries === null || entries === 0) continue
    const wins = wholeNumber(r.wins)
    const losses = wholeNumber(r.losses)
    // A percentage needs a win condition and both halves of the count. Anything less is
    // shown as entries only.
    const counted = r.has_win_condition === true && wins !== null && losses !== null && wins + losses > 0
    const scored = counted ? wins! + losses! : null
    out.push({
      gameDate,
      objective: objectiveText(r.targets),
      requirement: typeof r.requirement_text === "string" && r.requirement_text.trim() !== "" ? r.requirement_text.trim() : null,
      entries,
      cleared: counted ? wins : null,
      scored,
      clearedPct: counted ? Math.round((wins! / scored!) * 100) : null,
    })
  }
  return out
}

/**
 * The last finished nights of one mode, newest first.
 *
 * Only `stats_final` rows: a night still being played has running totals, and "36 % cleared"
 * said at half-time would be a claim about a result that does not exist yet.
 */
export async function fetchFieldRecap(
  mode: "classic" | "pro",
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any = supabaseAdmin,
): Promise<{ ok: boolean; nights: FieldNight[] }> {
  let data: unknown
  let error: { message: string } | null = null
  try {
    ;({ data, error } = await withBoardBudget<{ data: unknown; error: { message: string } | null }>(
      Promise.resolve(
        db
          .from("fast_break_atlas_contests")
          .select("contest_id, game_date, targets, requirement_text, submissions, wins, losses, has_win_condition")
          .eq("mode", mode)
          .eq("stats_final", true)
          .not("submissions", "is", null)
          .order("game_date", { ascending: false })
          .order("contest_id", { ascending: true })
          .limit(FIELD_RECAP_NIGHTS),
      ),
      "field-recap",
      FIELD_RECAP_TIMEOUT_MS,
      "fast-break/",
    ))
  } catch (e) {
    console.log("[fast-break] field recap read bound:", e instanceof Error ? e.message : e)
    return { ok: false, nights: [] }
  }
  if (error) {
    console.log("[fast-break] field recap read error:", error.message)
    return { ok: false, nights: [] }
  }
  return { ok: true, nights: normalizeFieldNights(data) }
}
