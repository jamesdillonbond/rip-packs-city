// lib/insights/squeeze-board.ts
//
// The single query behind the Top Shot lock-rate squeeze board, shared by BOTH
// consumers: `app/insights/squeeze/page.tsx` (server-renders the default view so
// the ranked rows and their per-edition drill-down links are crawlable) and
// `app/api/public/insights/squeeze/route.ts` (the client's filtered refetches).
//
// Same rationale as lib/insights/allday-scarcity-board.ts, which this follows:
// both consumers carried their own copy of the query and the page's comment
// claimed it read the view "exactly as the API route does" — a claim nothing
// enforced. The copies were verified equivalent when this was extracted
// (2026-08-15), so this fixes no live defect; it removes the way they drift.
// Adding a column to the route alone would leave the SERVER-RENDERED html
// missing it while the client's first refetch silently filled it in.
//
// It also takes the page off `__tests__/server-page-data-access-ratchet.test.ts`,
// which is the other half: `app/**/page.tsx` is measured by NEITHER coverage
// gate, so the page's copy was untestable where the route's is not.
//
// 2026-10-27 (All Day ↔ Top Shot parity pass 6): `collection: "nfl-all-day"` reads
// `allday_squeeze_board` — the same column contract over All Day's badge_editions
// locked / burned (no owner census, so top5_share_pct / holders are NULL there).
// The team resolver and the player-accent retry run against the SAME collection,
// so an All Day question never resolves through Top Shot's names.
//
// ⚠ DEFAULTS ARE NOT SHARED, DELIBERATELY. The page pins `limit: 200` and
// `minSqueeze: 50`; the route defaults to `limit: 50` for a direct API caller.
// That looks like drift and is not — the client refetches with its own explicit
// limit. This module owns the QUERY, not the policy.

import { retryEmptyPlayerSearch, type PlayerResolved } from "@/lib/search/player-search-retry"
import { getCollectionUuid } from "@/lib/collections"
import { supabaseAdmin } from "@/lib/supabase"
import { SQUEEZE_RANKING_MIN_MINT, type SqueezeCollection } from "@/lib/insights/squeeze-collections"
import { describeBoardFailures, type BoardLiveResult } from "@/lib/insights/board-cache"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/** Columns both consumers select. Duplicating this list was the drift risk. */
export const SQUEEZE_COLS =
  "edition_id, external_id, player_name, set_name, tier, circulation, locked, burned, lock_pct, burn_pct, squeeze_pct, effectively_buyable, low_ask, low_ask_disconnected, fmv_usd, confidence, game_date, thumbnail_url, team_name, top5_share_pct, holders, subedition_name, league"
/** Top Shot's collection row — the board's default collection. */
export const SQUEEZE_COLLECTION_ID = "95f28a17-224a-4025-96ad-adf8a4c63bfd"

/** The collections this board serves, each with its own view and collection row. */
export const SQUEEZE_SOURCES: Record<SqueezeCollection, { view: string; collectionId: string }> = {
  "nba-top-shot": { view: "topshot_squeeze_board", collectionId: SQUEEZE_COLLECTION_ID },
  "nfl-all-day": { view: "allday_squeeze_board", collectionId: "dee28451-5d62-409e-a1ad-a83f763ac070" },
}
export { isSqueezeCollection, type SqueezeCollection } from "@/lib/insights/squeeze-collections"

export interface TeamResolution {
  /** "one" = a franchise; "many" = several matched (all their labels are used); "none" = no team label matched. */
  status: "one" | "many" | "none"
  /** Every team_name label the matched franchise(s) have minted under (historic names included). */
  labels: string[]
  /** The franchise's current name, when exactly one matched. */
  currentName: string | null
}

/**
 * Resolve a typed team to its FRANCHISE's labels through resolve_team_name()
 * (beta feedback 10253, 2026-10-03). A team label is not a franchise: "LA
 * Clippers", "Los Angeles Clippers" and "Buffalo Braves" are one team, so a
 * filter on the typed label alone would silently drop the historic eras
 * (CLAUDE.md concierge rule 2). Several franchises matching ("New York") all
 * count — the board then shows all of them, the same breadth the player ilike
 * gives. No match → `none` with no labels; the caller answers an honest empty
 * board naming the query, never the unfiltered one. A failed RPC is returned
 * as an error, never as "no team".
 */
export async function resolveSqueezeTeam(
  team: string,
  db: Db = supabaseAdmin,
  collection: SqueezeCollection = "nba-top-shot",
): Promise<{ data: TeamResolution | null; error: { message: string } | null }> {
  const { data, error } = await db.rpc("resolve_team_name", { p_collection_id: SQUEEZE_SOURCES[collection].collectionId, p_name: team })
  if (error) return { data: null, error }
  // Shapes (measured 2026-10-03): status "one" carries `names[]` + `current_name`;
  // status "ambiguous" carries `franchises[]`, each with its own `names[]`;
  // status "none" carries nothing. Anything else is treated as no match.
  const r = (data ?? {}) as {
    status?: string
    names?: { team_name?: string }[]
    current_name?: string | null
    franchises?: { names?: { team_name?: string }[] }[]
  }
  const fromNames = (ns: { team_name?: string }[] | undefined) =>
    (ns ?? []).map((n) => n.team_name).filter((x): x is string => typeof x === "string" && x.trim() !== "")
  if (r.status === "one") return { data: { status: "one", labels: fromNames(r.names), currentName: r.current_name ?? null }, error: null }
  if (r.status === "ambiguous") {
    const labels = [...new Set((r.franchises ?? []).flatMap((f) => fromNames(f.names)))]
    return { data: { status: "many", labels, currentName: null }, error: null }
  }
  return { data: { status: "none", labels: [], currentName: null }, error: null }
}

export interface SqueezeBoardOptions {
  /** Which collection's board. Default Top Shot. */
  collection?: SqueezeCollection
  tier?: string | null
  set?: string | null
  player?: string | null
  /** Floor on squeeze_pct. The board's whole premise, so it has no null default. */
  minSqueeze?: number
  maxBuyable?: number | null
  maxCirculation?: number | null
  /** Floor on circulation — hides 1/1s and other ultra-low mints that are 100 % squeezed by arithmetic (beta feedback 10250/10252). */
  minCirculation?: number | null
  /** Floor on effectively_buyable — same ask, on the supply that is actually buyable. */
  minBuyable?: number | null
  /** team_name labels to keep (a franchise's every label — see resolveSqueezeTeam). An EMPTY list matches nothing. */
  teamNames?: string[] | null
  /** League (beta feedback 11682): one of SQUEEZE_LEAGUES[collection] — NBA or WNBA on Top Shot. The view carries the column. */
  league?: string | null
  sort?: string
  limit: number
}


/**
 * Build and run the board query.
 *
 * Returns supabase-js's `{ data, error }` UNTOUCHED so each caller keeps its own
 * failure policy: the route needs `boardUnavailable(error, …)` to publish a 503
 * without leaking the driver message, the page needs `ok:false` to render the
 * degraded notice. Normalising here would force one of them to re-derive what
 * it lost.
 */
export async function fetchSqueezeBoard(
  opts: SqueezeBoardOptions,
  db: Db = supabaseAdmin,
): Promise<{ data: unknown[] | null; error: { message: string } | null; playerResolved: PlayerResolved | null }> {
  // #207: an accent-only miss ("doncic") is retried with the resolver's single
  // spelling; both callers report playerResolved (lib/search/player-search-retry).
  const first = await runFetchSqueezeBoard(opts, db)
  const out = await retryEmptyPlayerSearch({
    supabase: db,
    collectionUuid: getCollectionUuid(opts.collection ?? "nba-top-shot"),
    typed: opts.player,
    first,
    run: (label) => runFetchSqueezeBoard({ ...opts, player: label }, db),
  })
  return { data: out.data, error: out.error as { message: string } | null, playerResolved: out.playerResolved }
}

async function runFetchSqueezeBoard(
  opts: SqueezeBoardOptions,
  db: Db,
): Promise<{ data: unknown[] | null; error: { message: string } | null }> {
  const {
    collection = "nba-top-shot",
    tier = null,
    set = null,
    player = null,
    minSqueeze = 50,
    maxBuyable = null,
    maxCirculation = null,
    minCirculation = null,
    minBuyable = null,
    teamNames = null,
    league = null,
    sort = "squeeze",
    limit,
  } = opts

  let q = db.from(SQUEEZE_SOURCES[collection].view).select(SQUEEZE_COLS).gte("squeeze_pct", minSqueeze)

  if (tier) q = q.eq("tier", tier.toUpperCase())
  if (set) q = q.ilike("set_name", `%${set}%`)
  if (player) q = q.ilike("player_name", `%${player}%`)
  if (maxBuyable != null && Number.isFinite(maxBuyable)) q = q.lte("effectively_buyable", maxBuyable)
  if (maxCirculation != null && Number.isFinite(maxCirculation)) q = q.lte("circulation", maxCirculation)
  if (minCirculation != null && Number.isFinite(minCirculation)) q = q.gte("circulation", minCirculation)
  if (minBuyable != null && Number.isFinite(minBuyable)) q = q.gte("effectively_buyable", minBuyable)
  // A resolved team with NO labels must match nothing — never fall through to
  // the unfiltered board (a filter that silently widens is the #146 shape).
  if (teamNames != null) q = q.in("team_name", teamNames)
  // League is a column of the view (NBA / WNBA from the team label + set), so it
  // filters server-side like every other pill — never over the 200 rows in hand.
  if (league) q = q.eq("league", league)

  // ⚠ EVERY sort carries a SECONDARY ordering, and they are not decoration.
  // Without a tiebreak, rows equal on the primary key order arbitrarily, so the
  // server-rendered html and the client's first refetch can disagree on row
  // order for identical data — a flash that looks like the board reshuffling
  // itself. The squeeze_pct secondary also does real work on the non-default
  // sorts: it surfaces trophy-circ editions above commons at the same value.
  if (sort === "circulation") {
    q = q.order("circulation", { ascending: true }).order("squeeze_pct", { ascending: false })
  } else if (sort === "fmv") {
    q = q
      .order("fmv_usd", { ascending: false, nullsFirst: false })
      .order("squeeze_pct", { ascending: false })
  } else if (sort === "buyable") {
    q = q.order("effectively_buyable", { ascending: true }).order("squeeze_pct", { ascending: false })
  } else if (sort === "concentration") {
    // Beta feedback 10256 (2026-10-03): editions where a few wallets hold the
    // supply. NULL (no complete owner census) sorts LAST — it is unknown, not 0.
    q = q
      .order("top5_share_pct", { ascending: false, nullsFirst: false })
      .order("squeeze_pct", { ascending: false })
  } else {
    q = q.order("squeeze_pct", { ascending: false }).order("circulation", { ascending: true })
  }

  return q.limit(limit)
}

/** The /insights/squeeze page's default view (Top Shot, 50%+ squeezed, 1-of-1s left out, top 200). */
export const SQUEEZE_PAGE_DEFAULT = { limit: 200, minSqueeze: 50, minCirculation: SQUEEZE_RANKING_MIN_MINT } as const

/**
 * The page's default view as a cached board payload (board-cache key `squeeze`,
 * 2026-11-26). Shared by the page (readBoardOrLive) and the warm cron (warmBoard).
 *
 * WHY: the page re-ran the full view (~72k buffers, 0.2 s warm) on every 5-minute
 * ISR regeneration, and under IO pressure that read crossed the 8 s board budget
 * 7 times in the week to 11-26 — each one an honest "couldn't load" page served for
 * the whole revalidate window. Through the ladder the page serves the warmed
 * snapshot, falls back to the live read, and on a failed live read serves the last
 * COMPLETE board with its own `fetched_at` instead of an empty one.
 *
 * `fetched_at` is when the rows were read, and NULL when the read failed — never
 * the render clock (R95). `ok` is false on any error, so a failed read is never cached.
 */
export async function fetchSqueezeDefault(
  db: Db = supabaseAdmin,
): Promise<BoardLiveResult<{ rows: unknown[]; fetched_at: string | null }>> {
  return squeezeDefaultFor("nba-top-shot", { ...SQUEEZE_PAGE_DEFAULT }, db)
}

/** The /insights/allday-squeeze page's default view (NFL All Day, 50%+ squeezed, 1-of-1s left out, top 200). */
export const ALLDAY_SQUEEZE_PAGE_DEFAULT = { collection: "nfl-all-day", limit: 200, minSqueeze: 50, minCirculation: SQUEEZE_RANKING_MIN_MINT } as const

/**
 * NFL All Day's default view as a cached board payload (board-cache key
 * `allday-squeeze`, 2026-12-04). Same contract as fetchSqueezeDefault above.
 *
 * WHY: the page read allday_squeeze_board directly on every 5-minute regeneration
 * (~16.7k buffers; 0.67 s with 1,221 of them read from disk, measured 12-04 5:30 AM
 * PT). That read crossed the 8 s board budget 6 times in the week to 12-04, and each
 * one was served as "couldn't load" for the whole revalidate window. Top Shot's
 * board left this shape on 11-26; All Day's page was added a month earlier and
 * never followed it.
 */
export async function fetchAllDaySqueezeDefault(
  db: Db = supabaseAdmin,
): Promise<BoardLiveResult<{ rows: unknown[]; fetched_at: string | null }>> {
  return squeezeDefaultFor("nfl-all-day", { ...ALLDAY_SQUEEZE_PAGE_DEFAULT }, db)
}

/** One collection's default view, reduced to the ladder's contract. The failure label
 *  is the collection's OWN view, so the cron's telemetry names what actually failed. */
async function squeezeDefaultFor(
  collection: SqueezeCollection,
  opts: Parameters<typeof fetchSqueezeBoard>[0],
  db: Db,
): Promise<BoardLiveResult<{ rows: unknown[]; fetched_at: string | null }>> {
  const { data, error } = await fetchSqueezeBoard(opts, db)
  const ok = !error
  const rows = ok ? (data ?? []) : []
  return {
    payload: { rows, fetched_at: ok ? new Date().toISOString() : null },
    ok,
    rowCount: ok ? rows.length : null,
    error: describeBoardFailures([{ label: SQUEEZE_SOURCES[collection].view, ok, error: error?.message }]),
  }
}
