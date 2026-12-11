// lib/fan-teams/fetchers.ts
//
// The reads behind /my-teams, the auth-gated cross-collection fan hub.
//
// ⚠ WHY THEY MOVED. They lived in a `page.tsx`, which neither coverage gate
// measures, and TWO of them turned a failed read into a false claim about the
// READER'S OWN ACCOUNT — the worst version of this class, because the reader is
// the one person who knows it is wrong and has no way to tell that we do not:
//
//   • `fetchFanTeams` returned `[]` on error, and the page renders zero teams as
//     "Follow a team to build your hub" with two suggested teams. A collector
//     who follows six was told they follow none and invited to start over. Same
//     shape as /alerts inviting a duplicate of an alert you already have.
//   • `fetchBoundWallet` returned `null` on error, and the page renders a null
//     wallet as "Add a wallet address or Top Shot username on your profile" —
//     told to add the wallet they already added.
//
// ⚠ These are behind sign-in, which is exactly why no sweep had reached them:
// the anon driver-message guard derives its file set from `isPublicPath`, so
// everything past the auth wall is outside it BY CONSTRUCTION. A signed-in user
// is still a member of the public.

import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { closestSeries, parseTeamSeriesChecklists } from "@/lib/entity/team-series-checklists"

// ── BUDGETS ─────────────────────────────────────────────────────────────────
// ⚠ Every read below is awaited INLINE by a server page with no Suspense
// boundary, and a read that is merely SLOW errors nowhere: supabase-js resolves
// `{ data, error }` only when the query finishes. Under DB saturation the page
// hangs on a streaming shell, which Vercel logs as a 200 — the "200-but-broken-
// DOM" shape in its latency form. Bounding turns that into the `ok: false`
// branches this module already exposes and the page already renders.
//
// ⚠ THE WORST CASE IS THE SUM, NOT THE MAX, and it is stated here rather than
// left to be discovered: `app/my-teams/page.tsx` awaits `fetchFanTeams` then
// `fetchBoundWallet` SEQUENTIALLY, then all `fetchTeamCard` calls in ONE
// `Promise.all`. So the page's ceiling is 4 + 3 + 5 = 12s regardless of how many
// teams are followed — comfortably inside the ~30s a document has, and the
// numbers are sized to that budget rather than borrowed from a board's.
//
// ⚠ These are per-CALL, not a shared deadline, because the three are separate
// exported functions with separate callers. Anyone adding a fourth sequential
// await here must re-do the arithmetic above rather than assume headroom.
const FAN_TEAMS_TIMEOUT_MS = 4_000
const BOUND_WALLET_TIMEOUT_MS = 3_000
const TEAM_CARD_TIMEOUT_MS = 5_000


export interface FanTeam {
  league: string
  /**
   * The league's PRIMARY collection (lowest-display_order enabled
   * league_collections row). NULL when no collection is enabled for the league —
   * the card then renders with no stats rather than reading a guessed collection.
   */
  collection_slug: string | null
  collection_id: string | null
  team_name: string
  /** teams_master short slug — the franchise hub's URL key (/teams/<league>/<team_slug>). */
  team_slug?: string | null
  route_slug: string
  primary_color: string | null
  secondary_color: string | null
  abbreviation: string | null
  external_id: string | null
  is_primary: boolean
}

export interface TeamDetail {
  fmv_total_usd?: number | null
  floor_total_usd?: number | null
  edition_count?: number | null
  sales_30d?: number | null
  volume_30d_usd?: number | string | null
}

export interface TeamProgress {
  total?: number
  owned?: number
  completion_pct?: number
  cost_to_complete_usd?: number
  locked_owned?: number
  missing_count?: number
  wallet_cached?: boolean
}

export interface RpcClient {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>
}

/**
 * The teams this user follows.
 *
 * ⚠ `ok` is what stops the page telling a collector they follow nothing. An
 * empty list with `ok: true` is a real answer — a new account genuinely follows
 * no teams, and the follow prompt is the right thing to show THEM.
 */
export async function fetchFanTeams(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  session: any,
): Promise<{ teams: FanTeam[]; ok: boolean }> {
  let data: unknown
  let error: { message: string } | null = null
  try {
    ;({ data, error } = await withBoardBudget(
      (session as RpcClient).rpc("get_my_fan_teams", {}),
      "fan-teams",
      FAN_TEAMS_TIMEOUT_MS,
      "my-teams/",
    ))
  } catch (e) {
    // ⚠ Same outcome as an error, deliberately. "We could not read your teams"
    // is the honest thing to say for both, and a third state would only tempt a
    // caller into treating one of them as "follows nothing" — the exact false
    // claim about the reader's own account this module exists to prevent.
    console.error("[my-teams] get_my_fan_teams bound:", e instanceof Error ? e.message : e)
    return { teams: [], ok: false }
  }
  if (error) {
    console.error("[my-teams] get_my_fan_teams error:", error.message)
    return { teams: [], ok: false }
  }
  return { teams: Array.isArray(data) ? (data as FanTeam[]) : [], ok: true }
}

/**
 * The user's saved Flow wallet: a verified one first, then the most recently pinned.
 *
 * ⚠ 2026-11-14: NOT "verified only". Few wallets are verified (the Verify button was missing 09-06 → 11-15) and the
 * 09-06 decision (#59) moved every wallet gate from VERIFIED to SAVED; this read kept the old
 * filter, so 54 of the 56 accounts with a saved wallet (2 have any verified row) were told on
 * /my-teams to "Add a wallet address or Top Shot username on your profile". Teams are Flow
 * collections, so a Candy (Solana) key is not picked as the wallet their progress is read for.
 *
 * ⚠ Three states, not two: a wallet, no wallet (`ok: true`), and we could not
 * ask (`ok: false`). The page prompts only on the middle one — an unread wallet
 * must not be reported to its owner as an absent one.
 */
export async function fetchBoundWallet(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  session: any,
  userId: string,
): Promise<{ wallet: string | null; ok: boolean }> {
  let data: unknown
  let error: { message: string } | null = null
  try {
    ;({ data, error } = await withBoardBudget<{
      data: unknown
      error: { message: string } | null
    }>(
      Promise.resolve(
        session
          .from("saved_wallets")
          .select("wallet_addr, pinned_at, verified_at")
          .eq("user_id", userId)
          .like("wallet_addr", "0x%")
          .order("verified_at", { ascending: false, nullsFirst: false })
          .order("pinned_at", { ascending: false, nullsFirst: false })
          .limit(1)
          .maybeSingle(),
      ),
      "bound-wallet",
      BOUND_WALLET_TIMEOUT_MS,
      "my-teams/",
    ))
  } catch (e) {
    console.log("[my-teams] saved wallet read bound:", e instanceof Error ? e.message : e)
    return { wallet: null, ok: false }
  }
  if (error) {
    console.log("[my-teams] saved wallet read error:", error.message)
    return { wallet: null, ok: false }
  }
  const addr = (data as { wallet_addr?: string } | null)?.wallet_addr
  return { wallet: addr && addr.trim() ? addr.trim() : null, ok: true }
}

/**
 * Public team detail + this user's checklist progress for one team.
 *
 * ⚠ Deliberately NO `ok` flag, and that is not an oversight. Both halves render
 * as an OMISSION — the stat row and the completion bar simply do not appear —
 * which understates, the safe direction, and neither makes a claim the reader
 * could mistake for a measurement. Adding a failure banner per card would put
 * up to N notices on one page for one transient blip; the two account-level
 * reads above are where the honesty actually has to live.
 */
export async function fetchTeamCard(
  team: FanTeam,
  wallet: string | null,
  db: RpcClient = supabaseAdmin as unknown as RpcClient,
): Promise<{ detail: TeamDetail | null; progress: TeamProgress | null }> {
  // No enabled collection for this league: nothing to read. An omission, the
  // same safe direction as a failed read below.
  if (!team.collection_id) return { detail: null, progress: null }
  // ⚠ ONE BUDGET PER HALF (2026-12-10). The two reads used to share one 5 s
  // budget, so a slow checklist read blanked the whole card. Measured on the
  // operator's own page that evening: `get_team_checklist_progress` for a
  // 20k-Moment wallet took 4.7 s cache-cold (2,079 disk reads) while
  // `get_team_detail` for the same team answered in 66 ms — and the card showed
  // "Checklist count unavailable right now" with dashes for 30-day sales and
  // volume, figures that had been read. Each half now degrades on its own; a
  // half that fails is still an OMISSION, as documented above. Both still run in
  // parallel, so the card's ceiling is unchanged (max, not sum).
  // `read` is a thunk so a client that throws synchronously lands in the same catch.
  const bounded = async (name: string, read: () => PromiseLike<{ data: unknown }>): Promise<{ data: unknown }> => {
    try {
      return await withBoardBudget(Promise.resolve().then(read), `team-card:${name}:${team.route_slug}`, TEAM_CARD_TIMEOUT_MS, "my-teams/")
    } catch (e) {
      console.log(`[my-teams] team card ${name} bound team=${team.route_slug}:`, e instanceof Error ? e.message : e)
      return { data: null }
    }
  }
  const [detailRes, progressRes] = await Promise.all([
    bounded("detail", () =>
      db.rpc("get_team_detail", {
        p_collection_id: team.collection_id,
        p_team_slug: team.route_slug,
      }),
    ),
    bounded("progress", () =>
      db.rpc("get_team_checklist_progress", {
        p_collection_id: team.collection_id,
        p_team_slug: team.route_slug,
        p_scope: "all_time",
        p_wallet: wallet,
      }),
    ),
  ])
  const detail =
    detailRes.data && typeof detailRes.data === "object"
      ? Array.isArray(detailRes.data)
        ? (detailRes.data[0] as TeamDetail)
        : (detailRes.data as TeamDetail)
      : null
  // ⚠ `!Array.isArray` here where detail unwraps one: progress is a single row,
  // so an array means the RPC's shape changed and the object would be wrong.
  const progress =
    progressRes.data && typeof progressRes.data === "object" && !Array.isArray(progressRes.data)
      ? (progressRes.data as TeamProgress)
      : null
  return { detail, progress }
}

// ── Closest Series Checklist (2026-11-23) ────────────────────────────────────
// The team page's Series Checklists panel (get_team_series_checklists — one Moment of every player
// per series) distilled to the one line a My Teams card has room for: the incomplete series with the
// fewest players to go. Read IN PARALLEL with fetchTeamCard (the page's Promise.all), so the page's
// ceiling arithmetic above is unchanged (max, not sum). Every non-answer is null and the card omits
// the line — no wallet, an UNWALKED wallet (ownership unknown, never "0 owned"), a failed or slow
// read, a team with no series. `allComplete` is a measured fact (every series 0 to go), not a default.
export interface ClosestSeriesSummary {
  allComplete: boolean
  series_num: number | null
  to_go: number
  players_total: number
  cost_to_go_usd: number
  unlisted: number
}

export async function fetchTeamClosestSeries(
  team: FanTeam,
  wallet: string | null,
  db: RpcClient = supabaseAdmin as unknown as RpcClient,
): Promise<ClosestSeriesSummary | null> {
  if (!team.collection_id || !wallet) return null
  let res: Awaited<ReturnType<RpcClient["rpc"]>>
  try {
    res = await withBoardBudget(
      db.rpc("get_team_series_checklists", {
        p_collection_id: team.collection_id,
        p_team_slug: team.route_slug,
        p_wallet: wallet,
      }),
      `team-series:${team.route_slug}`,
      TEAM_CARD_TIMEOUT_MS,
      "my-teams/",
    )
  } catch {
    return null
  }
  if (res.error) return null
  const parsed = parseTeamSeriesChecklists(res.data)
  if (parsed.wallet_cached !== true || parsed.series.length === 0) return null
  const closest = closestSeries(parsed.series, true)
  if (closest == null) {
    // `complete` is the RPC's own flag (to_go = 0 with a wallet). Not `to_go === 0`: the parser defaults a missing
    // to_go to 0, so a malformed row would read as "every series finished" (2026-11-24 review).
    return parsed.series.every((s) => s.complete === true)
      ? { allComplete: true, series_num: null, to_go: 0, players_total: 0, cost_to_go_usd: 0, unlisted: 0 }
      : null
  }
  const s = parsed.series.find((x) => x.series_num === closest)!
  return { allComplete: false, series_num: s.series_num, to_go: s.to_go, players_total: s.players_total, cost_to_go_usd: s.cost_to_go_usd, unlisted: s.unlisted }
}
