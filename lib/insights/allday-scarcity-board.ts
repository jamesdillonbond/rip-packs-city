// lib/insights/allday-scarcity-board.ts
//
// The single query behind the All Day scarcity board, shared by BOTH consumers.
//
// ── WHY IT IS SHARED ───────────────────────────────────────────────────────
// The board is served twice: `app/insights/allday-scarcity/page.tsx` renders the
// default view server-side (so the ranked rows and their drill-down links are
// crawlable) and `app/api/public/insights/allday-scarcity/route.ts` serves the
// client's filtered refetches. Both carried their OWN copy of the query, and the
// page's comment said it read the view "exactly as the API route does" — a claim
// nothing enforced.
//
// The copies were verified identical when this was extracted (2026-08-15), so
// this fixes no live defect. What it removes is the way they would drift: the
// column list is duplicated verbatim, and adding a column to the route alone
// would leave the SERVER-RENDERED html missing it while the client's first
// refetch silently filled it in — visible only as a flash, and only to someone
// looking for it.
//
// It also takes the page off `server-page-data-access-ratchet`, which is the
// other half of the point: `app/**/page.tsx` is measured by neither coverage
// gate, so the page's copy of this query was untestable where the route's is not.
//
// ⚠ THE DEFAULTS ARE NOT SHARED, DELIBERATELY. The page pins `limit: 100` and
// the route defaults to `50`. That looks like drift and is not: the client
// refetches with an explicit `limit=100`, so the board is consistent, and the
// route's 50 is the courtesy default for a direct API caller. Collapsing them
// would change one surface or the other. Callers pass their own options; this
// module owns the QUERY, not the policy.

import { supabaseAdmin } from "@/lib/supabase"
import { readCappedByEditionId } from "@/lib/fmv-capped"

/** Columns both consumers select. Duplicating this list was the drift risk. */
export const ALLDAY_SCARCITY_COLS =
  "external_id, player_name, set_name, tier, team_name, series, mint_count, family_avg_mint, family_size, scarcity_vs_family_pct, fmv_usd, fmv_confidence, thumbnail_url, edition_id"

export const ALLDAY_SCARCITY_SORTS = new Set(["scarcity", "mint", "fmv"])

/**
 * The smallest edition a RANKING starts at (2026-12-29). A 1-of-1 is ~95 % below its family's average by
 * arithmetic: 77 of the board's 100 rows were 1-of-1s, 70 of them with no price, and every edition a collector
 * can actually buy sat below them. Applied when ranking by scarcity or mint; the FMV order needs no floor, and a
 * caller that passes `minMint` (1 = every edition) gets exactly that.
 */
export const ALLDAY_SCARCITY_RANKING_MIN_MINT = 2

export interface AllDayScarcityOptions {
  tier?: string | null
  set?: string | null
  maxMint?: number | null
  /** Floor on mint_count. Omitted = the ranking's own floor (see ALLDAY_SCARCITY_RANKING_MIN_MINT). */
  minMint?: number | null
  /** Cohort gate: families large enough for their average to mean anything. */
  minFamilySize?: number | null
  /** Default 0 → only editions actually scarcer than their family. */
  minScarcity?: number | null
  sort?: string
  limit: number
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/**
 * Build and run the board query.
 *
 * Returns supabase-js's `{ data, error }` untouched so each caller keeps its own
 * failure policy — the route needs `boardUnavailable(error, …)` to publish a
 * 503 without leaking the driver message, while the page needs `ok:false` to
 * render the degraded notice. Normalising here would force one of them to
 * re-derive what it lost.
 */
export async function fetchAllDayScarcityBoard(
  opts: AllDayScarcityOptions,
  db: Db = supabaseAdmin,
): Promise<{ data: unknown[] | null; error: { message: string } | null }> {
  const { tier = null, set = null, maxMint = null, minFamilySize = 3, minScarcity = 0, sort = "scarcity", limit } = opts

  // A cap of 1 asks for the 1-of-1s, so it lifts the ranking's own floor.
  const rankingFloor = sort === "fmv" || (maxMint != null && maxMint < ALLDAY_SCARCITY_RANKING_MIN_MINT) ? null : ALLDAY_SCARCITY_RANKING_MIN_MINT
  const minMint = opts.minMint != null && Number.isFinite(opts.minMint) ? opts.minMint : rankingFloor

  let q = db.from("allday_scarcity_board").select(ALLDAY_SCARCITY_COLS)

  // Cohort gate: only families with enough members to make the average mean
  // anything, and (by default) only editions actually scarcer than their family.
  if (Number.isFinite(minFamilySize)) q = q.gte("family_size", minFamilySize)
  if (Number.isFinite(minScarcity)) q = q.gt("scarcity_vs_family_pct", minScarcity)

  if (tier) q = q.eq("tier", tier.toUpperCase())
  if (set) q = q.ilike("set_name", `%${set}%`)
  if (maxMint != null && Number.isFinite(maxMint)) q = q.lte("mint_count", maxMint)
  if (minMint != null && minMint > 1) q = q.gte("mint_count", minMint)

  if (sort === "scarcity") {
    q = q.order("scarcity_vs_family_pct", { ascending: false, nullsFirst: false })
  } else if (sort === "mint") {
    q = q.order("mint_count", { ascending: true })
  } else if (sort === "fmv") {
    q = q.order("fmv_usd", { ascending: false, nullsFirst: false })
  }

  const res = await q.limit(limit)
  if (res?.error || !Array.isArray(res?.data)) return res
  return { data: await withCappedFlag(res.data, db), error: null }
}

/**
 * #215 — mark which ASK_ONLY prices are CAPPED at the edition's sales
 * (_salescap / _histcap). The view's FMV comes from edition_fmv_current, which
 * carries no algo_version, so read the latest snapshot per ASK_ONLY edition and
 * pair it ONLY when it is the same price as the row's. `fmv_basis_capped`:
 * true / false when checked, null when not ASK_ONLY, unpaired, or the read
 * failed (the board then shows its old marker). Never fails the board.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function withCappedFlag(rows: any[], db: Db): Promise<any[]> {
  const flag = await readCappedByEditionId(
    rows.map((r) => ({ key: r?.edition_id, fmv: r?.fmv_usd, confidence: r?.fmv_confidence })),
    db,
  )
  return rows.map((r) => ({ ...r, fmv_basis_capped: r?.edition_id ? (flag.get(String(r.edition_id)) ?? null) : null }))
}
