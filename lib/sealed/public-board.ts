/**
 * The PUBLIC sealed-product board (/sealed) — built 2026-12-20 (Trevor: "Yes do it all"),
 * switched OFF until he approves showing TCGplayer prices (via TCGCSV) publicly. Decision 1 in
 * docs/physical/product-ideas-2026-12-20.md. Off = the route answers 404; /admin/sealed shows the
 * same board as a preview.
 *
 * Differs from the admin board on purpose: no "net per unit" (that is Trevor's own flipping
 * math, fees and shipping included), only the market price, the MSRP where one is seeded and
 * sourced, the spread between them, and the 7/30-day change from our own nightly history.
 *
 * Honesty: a failed read is ok:false (the page says so, never "no products"); an unknown MSRP,
 * spread or change is null and renders "—", never 0.
 */
import { unstable_cache } from "next/cache"
import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { SEALED_GAMES, type SealedGame } from "@/lib/sealed/release-alert"
import { SEALED_SORT_KEYS, isStandardMsrpSource, cleanSealedQuery, escapeLike, dropStalePrices, todayPt, PUBLIC_PRODUCT_TYPES, SEALED_CORE_TYPES, SEALED_LAUNCH_WINDOW_DAYS, launchCoverageByGame, shapeSealedRow, isVerifiedMsrpSource, type SealedCatalogueRow, type SealedLaunchCoverage, type SealedRowMeta, type SealedPublicRow, type SealedPublicBoard, type SealedSort, type SealedTypeCount } from "@/lib/sealed/public-board-shape"
export { PUBLIC_PRODUCT_TYPES, PRODUCT_TYPE_LABEL, shapeSealedRow, isVerifiedMsrpSource, type SealedPublicRow, type SealedPublicBoard } from "@/lib/sealed/public-board-shape"

/** The switch. Only the exact value "1" turns the public board on. */
export function isSealedBoardPublic(env: Record<string, string | undefined> = process.env): boolean {
  return env.SEALED_BOARD_PUBLIC === "1"
}


export type SealedLaunchStatus = { ok: true; byGame: Record<SealedGame, SealedLaunchCoverage>; launched: SealedGame[] } | { ok: false }

/**
 * Which games clear the launch bar (lib/sealed/public-board-shape.ts). One read of the catalogue's core
 * products released in the window. Fails CLOSED: a failed read, or a result at the 1,000-row cap that
 * may be clamped, is ok:false and no game is shown publicly.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchSealedLaunchStatus(db: any = supabaseAdmin, now: Date = new Date()): Promise<SealedLaunchStatus> {
  const CAP = 1000
  try {
    const cutoff = new Date(now.getTime() - SEALED_LAUNCH_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10)
    const res = (await withBoardBudget(
      Promise.resolve(
        db.from("sealed_products").select("game, product_type, msrp_usd, msrp_source").in("product_type", [...SEALED_CORE_TYPES]).gte("group_published_on", cutoff).limit(CAP),
      ) as Promise<{ data: unknown; error: { message: string } | null }>,
      "sealed_launch",
      10_000,
      "sealed/",
    )) as { data: unknown; error: { message: string } | null }
    if (res.error) {
      console.error("[sealed] launch coverage read", res.error.message)
      return { ok: false }
    }
    const rows = (Array.isArray(res.data) ? res.data : []) as SealedCatalogueRow[]
    if (rows.length >= CAP) {
      console.error("[sealed] launch coverage read hit the row cap; treating as incomplete")
      return { ok: false }
    }
    const byGame = launchCoverageByGame(rows)
    return { ok: true, byGame, launched: SEALED_GAMES.filter((g) => byGame[g].meetsBar) }
  } catch (e) {
    console.error("[sealed] launch coverage bound", e instanceof Error ? e.message : e)
    return { ok: false }
  }
}

export function parseSealedGame(raw: string | null | undefined): SealedGame {
  return raw && (SEALED_GAMES as readonly string[]).includes(raw) ? (raw as SealedGame) : "pokemon"
}

const TYPE_COUNTS_TIMEOUT_MS = 4_000

export type SealedBoardRead = { view?: SealedSort; type?: string | null; limit?: number; query?: string | null; groupId?: number | null }

/**
 * One game's board, read for ONE view (get_sealed_board_view, 2026-12-21). Before, every view was cut from one
 * 300-row slice (MSRP rows first, then by price), so on Pokémon and Magic no product without an MSRP under
 * ~$600 reached the page: the type filters, "Moving" and "Most valuable" were silently partial. The function
 * filters by type, keeps only verified MSRPs, gives a pre-order no vs-MSRP figure, drops prices more than
 * 3 days behind the game's newest, orders by the view and returns the view's full count.
 * A failed read is ok:false. A failed TYPE-list read only drops the type chips' counts.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchSealedPublicBoard(game: SealedGame, db: any = supabaseAdmin, opts: SealedBoardRead = {}): Promise<SealedPublicBoard> {
  const view: SealedSort = opts.view && (SEALED_SORT_KEYS as readonly string[]).includes(opts.view) ? opts.view : "spread"
  const type = opts.type && (PUBLIC_PRODUCT_TYPES as readonly string[]).includes(opts.type) ? opts.type : null
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 200), 1), 500)
  const query = cleanSealedQuery(opts.query)
  try {
    const [board, typesRes] = await Promise.all([
      withBoardBudget(
        Promise.resolve(db.rpc("get_sealed_board_view", { p_game: game, p_view: view, p_types: type ? [type] : [...PUBLIC_PRODUCT_TYPES], p_limit: limit, p_query: query ? escapeLike(query) : null, ...(opts.groupId != null ? { p_group_id: opts.groupId } : {}) })) as Promise<{ data: unknown; error: { message: string } | null }>,
        "sealed_board",
        10_000,
        "sealed/",
      ),
// The type chips' counts are the whole game's, so a set page (groupId) has no use for them: it waited for this
      // read on every build, up to 30 s (2027-01-01). Elsewhere it gets its own bound: late costs the counts only.
      opts.groupId != null
        ? Promise.resolve({ data: null, error: null })
        : withBoardBudget(
            Promise.resolve(db.rpc("get_sealed_board_types", { p_game: game })) as Promise<{ data: unknown; error: { message: string } | null }>,
            "sealed_board_types",
            TYPE_COUNTS_TIMEOUT_MS,
            "sealed/",
          ).catch((e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) } })),
    ])
    if (board.error) {
      console.error("[sealed] board read", board.error.message)
      return { ok: false, game }
    }
    const raw = (Array.isArray(board.data) ? board.data : []) as Record<string, unknown>[]
    const meta = new Map<string, SealedRowMeta>()
    for (const r of raw) {
      if (typeof r.product_id !== "string") continue
      meta.set(r.product_id, {
        image_url: typeof r.image_url === "string" ? r.image_url : null,
        msrp_verified: isVerifiedMsrpSource(r.msrp_source),
        msrp_standard: isStandardMsrpSource(r.msrp_source),
        released_on: typeof r.released_on === "string" ? r.released_on : null,
      })
    }
    const today = todayPt()
    const shaped = raw.map((r) => shapeSealedRow(r, meta, today)).filter((r): r is SealedPublicRow => r !== null)
    const { rows, pricedOn } = dropStalePrices(shaped)
    const total = raw.length ? Number(raw[0].total_count) : 0
    let types: SealedTypeCount[] | undefined
    if (typesRes.error) console.error("[sealed] board types read", typesRes.error.message)
    else if (Array.isArray(typesRes.data)) {
      types = (typesRes.data as { product_type?: unknown; n?: unknown }[])
        .map((t) => ({ type: String(t.product_type ?? ""), n: Number(t.n) }))
        .filter((t) => (PUBLIC_PRODUCT_TYPES as readonly string[]).includes(t.type) && Number.isFinite(t.n) && t.n > 0)
        .sort((a, b) => PUBLIC_PRODUCT_TYPES.indexOf(a.type as (typeof PUBLIC_PRODUCT_TYPES)[number]) - PUBLIC_PRODUCT_TYPES.indexOf(b.type as (typeof PUBLIC_PRODUCT_TYPES)[number]))
    }
    return { ok: true, game, rows, pricedOn, view, type, total: Number.isFinite(total) ? total : rows.length, types, query }
  } catch (e) {
    console.error("[sealed] board bound", e instanceof Error ? e.message : e)
    return { ok: false, game }
  }
}

/**
 * Cached reads for the public surfaces (2026-12-21): prices change once a night, so a board view or the launch
 * status is kept for SEALED_CACHE_SECONDS instead of re-reading on every visit (Pokémon "Moving" is ~0.7 s).
 * A FAILED read throws inside the cached function, so it is never cached (ISR caching a failure for its whole
 * window is the #33 class); the caller gets ok:false for that one request.
 */
export const SEALED_CACHE_SECONDS = 1800

class SealedReadFailed extends Error {}

const cachedBoard = unstable_cache(
  async (game: SealedGame, view: SealedSort, type: string | null, limit: number, query: string | null) => {
    const b = await fetchSealedPublicBoard(game, supabaseAdmin, { view, type, limit, query })
    if (!b.ok) throw new SealedReadFailed("board")
    return b
  },
  ["sealed-board-view-v1"],
  { revalidate: SEALED_CACHE_SECONDS, tags: ["sealed-board"] },
)

export async function fetchSealedPublicBoardCached(game: SealedGame, opts: SealedBoardRead = {}): Promise<SealedPublicBoard> {
  const view: SealedSort = opts.view && (SEALED_SORT_KEYS as readonly string[]).includes(opts.view) ? opts.view : "spread"
  const type = opts.type && (PUBLIC_PRODUCT_TYPES as readonly string[]).includes(opts.type) ? opts.type : null
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 200), 1), 500)
  try {
    return await cachedBoard(game, view, type, limit, cleanSealedQuery(opts.query))
  } catch (e) {
    if (!(e instanceof SealedReadFailed)) console.error("[sealed] cached board", e instanceof Error ? e.message : e)
    return { ok: false, game }
  }
}

const cachedLaunch = unstable_cache(
  async () => {
    const s = await fetchSealedLaunchStatus(supabaseAdmin)
    if (!s.ok) throw new SealedReadFailed("launch")
    return s
  },
  ["sealed-launch-status-v1"],
  { revalidate: SEALED_CACHE_SECONDS, tags: ["sealed-board"] },
)

export async function fetchSealedLaunchStatusCached(): Promise<SealedLaunchStatus> {
  try {
    return await cachedLaunch()
  } catch (e) {
    if (!(e instanceof SealedReadFailed)) console.error("[sealed] cached launch status", e instanceof Error ? e.message : e)
    return { ok: false }
  }
}
