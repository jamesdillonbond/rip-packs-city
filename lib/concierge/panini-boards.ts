// lib/concierge/panini-boards.ts
//
// The concierge's reads of two Panini boards it could not reach before 2026-10-19:
//   · the Panini PACK MARKET (/api/panini-pack-market, the Packs tab's backend) — 351 packs,
//     a few dozen modelled. The route's payload is far too large to forward whole (500 history
//     rows), so it is trimmed here to one compact row per pack.
//   · the Panini PREMIUMS boards (/insights/panini-premiums, lib/insights/panini-premiums.ts).
//
// ── HONESTY ────────────────────────────────────────────────────────────────
//   · A failed read is an ERROR payload, never an empty board (three states: failed · empty · rows).
//   · A pack's EV is a model over a LISTING-GATED index, and its mean is carried by a few chase
//     cards (the 10-18 re-measure: four LOW chase editions add ~$33/pack). So every row carries a
//     `rip_verdict` computed HERE, and the model is told to quote it: a positive mean edge whose
//     typical pull (or simulated median pack) is under cost is `positive_on_mean_only`, never "+EV".
//     Only `typical_pack_beats_cost` (simulated P(pull ≥ cost) ≥ 50 %) may be described as a
//     pack that usually pays — the same gate the Packs tab applies (panini.md Next 4).
//   · FMV CONFIDENCE IS INTERNAL (CLAUDE.md concierge rule 3): the premiums rows drop the
//     *_confidence fields before they reach the model.
//
// ── DEALS (added the same evening) ──────────────────────────────────────────
// search_live_deals on a Panini page called /api/sniper-feed, which answers an EMPTY board
// for every collection it has no source for, then fell back to `cached_listings`, which
// holds no Panini rows: "no deals" while the Sniper tab showed hundreds. Panini's deals are
// the hourly `panini-boards` snapshot (`deals_all`) the Sniper tab is seeded from. This
// reads that SNAPSHOT ONLY, at any age, stamped with its age: the live rebuild is ~138k
// buffers and must not run per chat message (lib/insights/panini-more-boards.ts).

import { fetchPaniniPremiums } from "@/lib/insights/panini-premiums"
import { readBoardSnapshot } from "@/lib/insights/board-cache"
import { editionKeyOfSku } from "@/lib/panini/overview-feeds"
import { readPaniniNewestProducts } from "@/lib/panini/product"
import { parsePaniniOneAway } from "@/lib/panini/set-progress"
import { paniniEditionUrl } from "@/lib/panini/edition-url"
import { textIncludes } from "@/lib/filter-match"
import { slugifyPlayerName } from "@/lib/entity-labels"
import { resolvePlayerName, singleRetryLabel } from "@/lib/concierge/player-identity"
import { COLLECTION_UUID_BY_SLUG } from "@/lib/collections"
import { classifySerial } from "@/lib/serials/fun-patterns"
import { isPaniniUsername } from "@/lib/address"
import type { PaniniExportRow } from "@/lib/panini/collection-export"

const PANINI_COLLECTION_UUID = COLLECTION_UUID_BY_SLUG["panini-blockchain"] ?? null

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/** At or above this simulated P(pull ≥ cost) a pack may be called one that usually pays. */
export const PANINI_PACK_TYPICAL_BEATS_COST = 0.5

export type PaniniRipVerdict =
  | "not_modeled"
  | "no_price"
  | "no_edge"
  /** The mean EV is only a LOWER BOUND and sits below cost — the mean itself may or may not beat cost. */
  | "floor_below_cost"
  | "positive_on_mean_only"
  | "typical_pack_beats_cost"

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Classify one pack-market product. Exported for the test. */
export function paniniRipVerdict(p: {
  evModeled?: unknown
  costUsd?: unknown
  netRipEdgeUsd?: unknown
  typicalEvUsd?: unknown
  evFloor?: unknown
  sim?: { pBeatCost?: unknown } | null
}): PaniniRipVerdict {
  if (p.evModeled !== true) return "not_modeled"
  const cost = num(p.costUsd)
  const edge = num(p.netRipEdgeUsd)
  if (cost === null || edge === null) return "no_price"
  const pBeat = num(p.sim?.pBeatCost)
  if (pBeat !== null && pBeat >= PANINI_PACK_TYPICAL_BEATS_COST) return "typical_pack_beats_cost"
  if (edge <= 0) return p.evFloor === true ? "floor_below_cost" : "no_edge"
  // A positive mean edge. Without a simulation, the typical pull stands in for the median pack;
  // with neither, the edge is still only a mean.
  const typical = num(p.typicalEvUsd)
  if (pBeat === null && typical !== null && typical >= cost) return "typical_pack_beats_cost"
  return "positive_on_mean_only"
}

export async function readPaniniPackMarketForConcierge(base: string, limit: number): Promise<string> {
  try {
    const res = await fetch(`${base}/api/panini-pack-market`, { signal: AbortSignal.timeout(9000) })
    if (!res.ok) {
      return JSON.stringify({
        status: "error",
        http_status: res.status,
        message: "The Panini pack market read failed — say the check failed; do NOT say there are no packs.",
      })
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json: any = await res.json()
    if (!Array.isArray(json?.products)) {
      return JSON.stringify({ status: "error", message: "The Panini pack market returned an unreadable payload — say the check failed." })
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const all = json.products as any[]
    // The route sorts modelled packs first; keep that order so a short limit shows the priced ones.
    const rows = all.slice(0, limit).map((p) => {
      const verdict = paniniRipVerdict(p)
      const modeled = p.evModeled === true
      return {
        pack: p.name ?? p.label ?? p.id,
        product: p.productName ?? null,
        sport: p.sport ?? null,
        pack_type: p.packType ?? null,
        cost_usd: num(p.costUsd),
        // floor = a live lowest ask; avg_sale = an average sale (not buyable at); primary = Panini's drop price.
        cost_basis: p.costBasis ?? null,
        packs_remaining: num(p.packsRemaining),
        ev_modeled: modeled,
        typical_pull_usd: modeled ? num(p.typicalEvUsd) : null,
        mean_ev_usd: modeled ? num(p.actualEvUsd) : null,
        // true = mean_ev_usd (and the edge) is a LOWER BOUND: a valuable rarity tier is under-catalogued.
        mean_ev_is_floor: modeled && p.evFloor === true,
        net_edge_on_mean_usd: modeled ? num(p.netRipEdgeUsd) : null,
        simulated_median_pack_usd: num(p.sim?.medianPullUsd),
        simulated_p_pull_beats_cost: num(p.sim?.pBeatCost),
        rip_verdict: verdict,
        model_note: p.modelNote ?? null,
        stats_updated_at: p.updatedAt ?? null,
        stats_stale: p.stale === true,
        // The pack's page on Panini's own marketplace (the route passes only that host).
        panini_url: typeof p.marketUrl === "string" ? p.marketUrl : null,
      }
    })
    return JSON.stringify({
      status: "ok",
      board_url: `${base}/panini-blockchain/packs`,
      total_packs: all.length,
      modeled_packs: all.filter((p) => p.evModeled === true).length,
      count: rows.length,
      rows,
      coverage_note:
        "Pack EV is modelled over a listing-fed index (Panini publishes no checklist), so it is a floor, not a census. " +
        "Lead with the typical pull / simulated median pack; the mean is carried by a few chase cards. " +
        "rip_verdict is authoritative: never call a pack +EV, profitable or worth ripping unless it reads typical_pack_beats_cost; " +
        "positive_on_mean_only means most packs return less than they cost. " +
        "mean_ev_is_floor=true means the mean EV is a LOWER BOUND (rare cards missing from our catalogue) — say \"at least $X\"; " +
        "floor_below_cost means that bound is under cost, which does NOT show the mean is below cost — say it can't be told from the mean. ev_modeled=false means NOT MODELLED — never $0. " +
        (typeof json.stale_after_hours === "number"
          ? `A stats_stale price is older than ${json.stale_after_hours} h, longer than RPC takes to re-read every pack — say so when you quote it.`
          : "A stats_stale price is overdue for a re-read — say so when you quote it.") +
        (json.refresh_behind === true
          ? " stats_refresh_behind is true: RPC has not re-read ANY Panini pack since newest_stats_at — say every pack price here is at least that old."
          : ""),
      stats_refresh_behind: json.refresh_behind === true,
      newest_stats_at: typeof json.newest_updated_at === "string" ? json.newest_updated_at : null,
      coverage: json.coverage ?? null,
      coverage_error: json.coverage_error === true,
    })
  } catch {
    return JSON.stringify({ status: "error", message: "The Panini pack market read failed — say the check failed; do NOT say there are no packs." })
  }
}

export async function readPaniniPremiumsForConcierge(db: Db, base: string, limit: number): Promise<string> {
  try {
    const board = await fetchPaniniPremiums(db)
    return JSON.stringify({
      status: "ok",
      board_url: `${base}/insights/panini-premiums`,
      parallels: board.parallels.slice(0, limit).map((r) => ({
        player: r.player_name,
        product: r.product_name,
        sport: r.sport,
        parallel: r.parallel,
        mint_cap: r.mint_cap,
        parallel_fmv_usd: r.parallel_fmv_usd,
        base_parallel: r.base_parallel,
        base_mint_cap: r.base_mint_cap,
        base_fmv_usd: r.base_fmv_usd,
        premium_mult: r.premium_mult,
        edition_url: `${base}/panini-blockchain/edition/${encodeURIComponent(r.external_id)}`,
      })),
      parallels_total: board.parallels.length,
      parallels_capped: board.parallelsCapped,
      serials: board.serials.slice(0, limit).map((r) => ({
        player: r.player_name,
        product: r.product_name,
        sport: r.sport,
        parallel: r.parallel,
        serial_number: r.serial_number,
        mint_cap: r.mint_cap,
        sale_usd: r.sale_usd,
        sold_at: r.sold_at,
        edition_median_usd: r.edition_median_usd,
        edition_sales_n: r.edition_sales_n,
        premium_mult: r.premium_mult,
        edition_url: `${base}/panini-blockchain/edition/${encodeURIComponent(r.external_id)}`,
      })),
      serials_total: board.serials.length,
      serials_capped: board.serialsCapped,
      note:
        "parallels: a numbered parallel's FMV over the same player's most common base parallel in the same product (only well-supported prices, premium ≥ 1.5×). " +
        "serials: real sales of an edition's #1 or perfect-mint serial at ≥ 2× the median of its other 90-day sales. Listing-fed index — a floor, not a census.",
    })
  } catch {
    return JSON.stringify({ status: "error", message: "The Panini premiums read failed — say the check failed; do NOT say there are no premiums." })
  }
}

/** The deal-basis value the board uses for a deal its recent sales also back. */
const DEAL_BACKED = "fmv_and_recent_sales"
/** Past this age the snapshot is called stale to the model (three missed hourly warms). */
export const PANINI_DEALS_STALE_HOURS = 3

export interface PaniniDealFilters {
  /** 2026-10-25: edition keys of one franchise (panini_edition_team_keys) — a team filter. */
  editionKeys?: Set<string> | null
  team?: string | null
  /** A typed team: resolved here through paniniTeamEditionKeys (needs `db`). */
  teamQuery?: unknown
  db?: Db
  player?: unknown
  /**
   * 2026-11-07: the resolved person's name slugs (their labels, catalog slug and
   * aliases). The deal board carries Panini's RAW label ("Stephen Curry") while
   * the catalog shows "Steph Curry", so a typed-text match missed one spelling
   * or the other. A row matches when its slug contains one of these as whole words.
   */
  playerSlugs?: readonly string[] | null
  setName?: unknown
  sport?: unknown
  maxPrice?: unknown
  minDiscount?: unknown
  limit?: unknown
}

/** True when the label's slug holds one of `slugs` as whole hyphen-delimited words ("stephen-curry" in "stephen-curry-trae-young"). */
export function nameSlugMatches(label: unknown, slugs: readonly string[] | null | undefined): boolean {
  if (!slugs || slugs.length === 0 || typeof label !== "string" || !label.trim()) return false
  const hay = `-${slugifyPlayerName(label)}-`
  return slugs.some((s) => {
    const n = String(s ?? "").replace(/^-+|-+$/g, "")
    return n.length > 0 && hay.includes(`-${n}-`)
  })
}

export async function readPaniniDealsForConcierge(
  base: string,
  f: PaniniDealFilters,
  read: typeof readBoardSnapshot = readBoardSnapshot,
): Promise<string> {
  const failed = JSON.stringify({
    status: "error",
    message: "The Panini deal board could not be read — say the check failed and link the Sniper tab; do NOT say there are no deals.",
    sniper_url: `${base}/panini-blockchain/sniper`,
  })
  if (typeof f.teamQuery === "string" && f.teamQuery.trim() && f.db) {
    const tk = await paniniTeamEditionKeys(f.db, f.teamQuery)
    if (tk.status === "ambiguous") return JSON.stringify({ status: "ambiguous", candidates: tk.candidates, message: "More than one franchise matches — ask which, then call again with its full name." })
    if (tk.status === "none") return JSON.stringify({ status: "no_results", message: `No NBA, WNBA, NFL or MLB team matches "${f.teamQuery}". Offer a player or sport filter.` })
    if (tk.status === "none_placed_yet") return JSON.stringify({ status: "none_placed_yet", team: tk.team, message: "RPC has not placed any Panini card on this team yet — say exactly that, never that there are no deals for the team; offer a player filter." })
    if (tk.status !== "ok") return JSON.stringify({ status: "error", message: "The Panini team lookup failed — say the check failed; do NOT say there are no deals. Offer a player filter or link /panini-blockchain/sniper." })
    f = { ...f, editionKeys: tk.keys, team: tk.team }
  }
  const snap = await read("panini-boards")
  if (!snap) return failed
  const p = snap.payload
  const allProducts = Array.isArray(p.deals_all)
  const raw = allProducts ? p.deals_all : p.deals
  if (!Array.isArray(raw) || (allProducts ? p.deals_all_error === true : p.deals_error === true)) return failed

  const lower = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().toLowerCase() : null)
  const player = lower(f.player)
  const set = lower(f.setName)
  const sport = lower(f.sport)
  const maxPrice = num(f.maxPrice)
  // The board's discount_pct is a PERCENT (e.g. 42); a model passing 0.3 means 30 %.
  const md = num(f.minDiscount)
  const minDiscount = md === null ? null : md > 0 && md < 1 ? md * 100 : md
  const limit = Math.min(Math.max(Math.trunc(num(f.limit) ?? 5) || 5, 1), 15)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = (raw as any[]).filter((r) => {
    if (!r || typeof r !== "object") return false
    if (f.editionKeys) {
      const ek = editionKeyOfSku(r.sku)
      if (!ek || !f.editionKeys.has(ek)) return false
    }
    if (player && !textIncludes(String(r.player_name ?? ""), player) && !nameSlugMatches(r.player_name, f.playerSlugs)) return false
    if (set && !textIncludes(`${r.product_name ?? ""} ${r.parallel ?? ""}`, set)) return false
    if (sport && String(r.sport ?? "").toLowerCase() !== sport) return false
    const ask = num(r.ask_usd)
    if (ask === null || ask <= 0) return false
    if (maxPrice !== null && ask > maxPrice) return false
    if (minDiscount !== null && (num(r.discount_pct) ?? 0) < minDiscount) return false
    return true
  })
  // Sale-backed deals lead (the Sniper tab's order), then the deepest discount.
  rows.sort((a, b) =>
    Number(b.deal_basis === DEAL_BACKED) - Number(a.deal_basis === DEAL_BACKED) ||
    (num(b.discount_pct) ?? 0) - (num(a.discount_pct) ?? 0) ||
    String(a.sku).localeCompare(String(b.sku)))

  const ageHours = Math.round((snap.ageMs / 3_600_000) * 10) / 10
  return JSON.stringify({
    status: rows.length ? "ok" : "no_matching_deals",
    scope: allProducts ? "every walked Panini product" : "2026 Prizm World Cup only (older snapshot)",
    ...(f.team ? { team: f.team, team_note: "Team = the cards RPC's Panini team map places on this franchise (a partial floor); a deal on an unplaced card is not shown." } : {}),
    board_total: raw.length,
    board_capped: allProducts ? p.deals_all_capped === true : p.deals_capped === true,
    matched: rows.length,
    results: rows.slice(0, limit).map((r) => {
      const ek = editionKeyOfSku(r.sku)
      return {
        player: r.player_name ?? null,
        product: r.product_name ?? null,
        sport: r.sport ?? null,
        parallel: r.parallel ?? null,
        serial: num(r.serial_number),
        mint_cap: num(r.mint_cap),
        ask_usd: num(r.ask_usd),
        fmv_usd: num(r.fmv_usd),
        discount_pct: num(r.discount_pct),
        est_edge_before_fees_usd: num(r.est_profit_usd),
        last_sale_usd: num(r.last_sale_usd),
        recent_sales_median_usd: num(r.recent_sales_median_usd),
        recent_sales_30d: num(r.recent_sales_n),
        backed_by_recent_sales: r.deal_basis === DEAL_BACKED,
        special_serial: r.special_flag ?? null,
        ask_seen_at: r.ask_confirmed_at ?? null,
        edition_url: ek ? `${base}/panini-blockchain/edition/${encodeURIComponent(ek)}` : null,
        panini_url: paniniEditionUrl(ek),
      }
    }),
    snapshot_refreshed_at: snap.refreshedAt,
    snapshot_age_hours: ageHours,
    snapshot_stale: ageHours > PANINI_DEALS_STALE_HOURS,
    sniper_url: `${base}/panini-blockchain/sniper`,
    note:
      "Discounted Panini asks vs RPC FMV, from the hourly deal snapshot behind the Sniper tab. Lead with backed_by_recent_sales deals; " +
      "a deal NOT backed by recent sales rests on FMV alone and you must say so. Asks are as of ask_seen_at and may be gone — " +
      "send the user to panini_url to check. no_matching_deals means no DISCOUNTED ask matched the filters, never that nothing is listed. " +
      "Panini's index is listing-fed (a floor, not a census). RPC does not buy or sell.",
  })
}

// ── COLLECTION BY USERNAME (added the same evening) ──────────────────────────
// check_wallet resolved any non-address input as a TOP SHOT username, so on a Panini
// page a Panini handle that also exists on Top Shot came back as some Top Shot
// collector's Flow portfolio — a substitution (another person's holdings under this
// name). A Panini owner is a Panini USERNAME; this reads the Collection tab's own
// backend (/api/panini-collection: cards seen under the name + the profile walk).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function topCards(cards: any[], n: number) {
  return [...cards]
    .filter((c) => c && typeof c === "object")
    .sort((a, b) => (num(b.fmvUsd) ?? -1) - (num(a.fmvUsd) ?? -1))
    .slice(0, n)
    .map((c) => ({
      player: c.playerName ?? null,
      set: c.setName ?? null,
      serial: num(c.serial),
      mint_cap: num(c.mintCap),
      fmv_usd: num(c.fmvUsd),
      listed_now_at_usd: c.isListed === true ? num(c.askUsd) : null,
      special_serial: Array.isArray(c.flags) && c.flags.length ? c.flags.join(", ") : null,
      edition_url: typeof c.editionKey === "string" && c.catalogued === true
        ? `/panini-blockchain/edition/${encodeURIComponent(c.editionKey)}`
        : null,
    }))
}

export async function readPaniniCollectionForConcierge(base: string, username: string): Promise<string> {
  const failed = (message: string) => JSON.stringify({ status: "error", message })
  try {
    const res = await fetch(`${base}/api/panini-collection?username=${encodeURIComponent(username)}`, { signal: AbortSignal.timeout(10000) })
    if (res.status === 400) {
      return JSON.stringify({ status: "bad_username", message: "That doesn't look like a Panini username (2–16 letters, numbers, . _ -). Ask the user to check it." })
    }
    if (!res.ok) return failed("The Panini collection read failed — say the check failed; never say this collector holds nothing.")
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const j: any = await res.json()
    if (!j || typeof j.cardsSeen !== "number") return failed("The Panini collection read returned an unreadable payload — say the check failed.")
    const profile = j.profile ?? null
    const walked = !!profile?.walk
    const tabUrl = `${base}/panini-blockchain/collection?username=${encodeURIComponent(j.username ?? username)}`
    const withBase = (rows: ReturnType<typeof topCards>) => rows.map((r) => ({ ...r, edition_url: r.edition_url ? `${base}${r.edition_url}` : null }))
    return JSON.stringify({
      status: walked || j.cardsSeen > 0 ? "ok" : "not_seen",
      username: j.username ?? username,
      collection_tab_url: tabUrl,
      // The PROFILE walk is the whole public collection as of that walk; null = never walked.
      profile_walk: walked
        ? {
            last_walk_at: profile.walk.lastWalkAt ?? null,
            // Large collections are answered from a stored copy: when its prices and listings were read. null = just now.
            prices_and_listings_as_of: profile.storedAt ?? null,
            profile_state: profile.walk.profileState ?? null,
            cards_held: num(profile.cardsHeld),
            editions: num(profile.editions),
            listed_now: num(profile.listedNow),
            special_serials: num(profile.specialSerials),
            fmv_held_usd: num(profile.fmvHeldUsd),
            fmv_priced_cards: num(profile.fmvPricedCards),
            top_cards: withBase(topCards(Array.isArray(profile.cards) ? profile.cards : [], 5)),
            // 2026-10-26: the recorded value lane (panini_portfolio_daily), newest first. null = that
            // read failed (say so); [] = nothing recorded yet (the record starts 2026-10-26).
            value_by_day: Array.isArray(j.valueHistory)
              ? (j.valueHistory as Record<string, unknown>[]).slice(0, 7).map((d) => ({
                  day: d.day ?? null,
                  fmv_of_priced_cards_usd: num(d.fmvUsd),
                  priced_cards: num(d.pricedCards),
                  cards: num(d.cards),
                  walk_complete: d.walkComplete === true,
                }))
              : j.valueHistory === null ? null : undefined,
            value_by_day_note: "Recorded each morning from the profile as RPC last read it, since 2026-10-26 (nothing earlier). A change can be cards bought or sold or FMV moving — do not call it a gain or loss on the market alone. value_by_day null = that read failed.",
          }
        : null,
      // Cards RPC's marketplace walk has SEEN under this name — not a collection total.
      seen_on_marketplace: {
        cards_seen: j.cardsSeen,
        listed_now: num(j.listedNow),
        editions: num(j.editions),
        special_serials: num(j.specialSerials),
        fmv_seen_usd: num(j.fmvSeenUsd),
        fmv_priced_cards: num(j.fmvPricedCards),
        last_seen_at: j.lastSeenAt ?? null,
        top_cards: walked ? [] : withBase(topCards(Array.isArray(j.cards) ? j.cards : [], 5)),
      },
      note:
        "A Panini owner is a Panini USERNAME, not a wallet, and is unrelated to any Top Shot account of the same name. " +
        "profile_walk (when present) is the whole public profile as of last_walk_at; otherwise only seen_on_marketplace exists, " +
        "which is the cards RPC's walk has seen under this name — never call it their full collection. " +
        "status not_seen means RPC has not seen this username — NOT that they hold nothing. FMV totals cover fmv_priced_cards only. " +
        "Link collection_tab_url.",
    })
  } catch {
    return failed("The Panini collection read failed — say the check failed; never say this collector holds nothing.")
  }
}

// ── Panini teams (2026-10-25) ────────────────────────────────────────────────
// get_team_checklist / get_team_intel refused Panini ("RPC has no team data for Panini cards") —
// true until 10-25, when panini_edition_team_keys began placing catalogued cards on franchises
// (the team walk, the team printed on the card, or the same player's other cards in that product (for NFL and MLB, in other products of the same season), or for NFL and WNBA the team the player's own NFL All Day / Top Shot WNBA moments show that season).
// This answers from the same reads as the franchise hub's Panini panel. Coverage is PARTIAL by
// construction, so every answer carries it and a team with nothing placed is "not placed yet",
// never "Panini has no cards for that team". No FMV confidence leaves (concierge rule 3).

const PANINI_TEAM_LEAGUES = ["NBA", "WNBA", "NFL", "MLB"] as const

export interface PaniniTeamCandidate {
  league: string
  slug: string
  team_name: string
}

/** Pick a franchise from teams_master rows for a typed name. Exported for the test. */
export function pickPaniniTeam(
  typed: string,
  rows: PaniniTeamCandidate[],
): { status: "one"; team: PaniniTeamCandidate } | { status: "ambiguous"; candidates: PaniniTeamCandidate[] } | { status: "none" } {
  const q = typed.trim().toLowerCase()
  if (!q) return { status: "none" }
  const exact = rows.filter((r) => r.team_name.toLowerCase() === q || r.slug === q.replace(/\s+/g, "-"))
  if (exact.length === 1) return { status: "one", team: exact[0] }
  const hits = exact.length > 1 ? exact : rows.filter((r) => textIncludes(r.team_name, q))
  if (hits.length === 1) return { status: "one", team: hits[0] }
  if (hits.length > 1) return { status: "ambiguous", candidates: hits.slice(0, 8) }
  return { status: "none" }
}

export async function readPaniniTeamForConcierge(db: Db, base: string, typed: string, limit: number, username: string | null = null): Promise<string> {
  try {
    const q = typed.trim()
    if (!q || q.length > 60) return JSON.stringify({ status: "error", message: "team is required." })
    const { data: tm, error: tmErr } = await db
      .from("teams_master")
      .select("league,slug,team_name")
      .in("league", [...PANINI_TEAM_LEAGUES])
      .eq("active", true)
      .limit(400)
    if (tmErr || !Array.isArray(tm)) {
      return JSON.stringify({ status: "error", message: "The team lookup failed — say the check failed; do NOT say Panini has no cards for that team." })
    }
    const picked = pickPaniniTeam(q, (tm as Record<string, unknown>[]).map((r) => ({ league: String(r.league), slug: String(r.slug), team_name: String(r.team_name) })))
    if (picked.status === "none") {
      return JSON.stringify({ status: "no_results", team: q, message: `No NBA, WNBA, NFL or MLB team matches "${q}". Panini's other sports (soccer, racing) are not on teams — offer a player search instead.` })
    }
    if (picked.status === "ambiguous") {
      return JSON.stringify({ status: "ambiguous", team: q, candidates: picked.candidates.map((c) => ({ league: c.league, team: c.team_name })), message: "More than one franchise matches — ask which, then call again with its full name." })
    }
    const t = picked.team
    const hubUrl = `${base}/teams/${t.league.toLowerCase()}/${encodeURIComponent(t.slug)}`
    const [panel, eds] = await Promise.all([
      db.rpc("get_panini_franchise_panel", { p_league: t.league, p_team_slug: t.slug }),
      db.rpc("get_panini_franchise_editions", { p_league: t.league, p_team_slug: t.slug, p_limit: Math.min(Math.max(limit, 1), 15), p_offset: 0 }),
    ])
    if (panel.error) {
      return JSON.stringify({ status: "error", team: t.team_name, hub_url: hubUrl, message: "The Panini team read failed — say the check failed and link hub_url; do NOT say there are no cards." })
    }
    const p = panel.data as Record<string, unknown> | null
    const cov = (p?.coverage ?? null) as Record<string, unknown> | null
    const coverage = cov && num(cov.catalogued) ? {
      sport: cov.sport ?? null,
      cards_placed_on_a_team: num(cov.mapped),
      cards_tracked: num(cov.catalogued),
    } : null
    const how = "Panini cards carry no team field; RPC places a card on a team from Panini's marketplace team filter, the team printed on the card, or the same player's other cards in that product (for NFL and MLB, in other products of the same season), or for NFL and WNBA the team the player's own NFL All Day / Top Shot WNBA moments show that season. A card with none of the three is not counted, so these are floors, not complete checklists."
    if (!p) {
      return JSON.stringify({ status: "none_placed_yet", team: t.team_name, league: t.league, hub_url: hubUrl, how_teams_are_assigned: how,
        message: "RPC has not placed any Panini card on this team yet. Say exactly that — never that Panini has no cards for this team." })
    }
    const rows = eds.error || !Array.isArray(eds.data) ? null : (eds.data as Record<string, unknown>[])
    // 2026-11-23 (Panini parity pass 2): with a Panini username, the hub panel's checklist — owned vs missing,
    // cost to complete — from the same read the page renders (get_panini_franchise_checklist).
    const checklist = username
      ? summarizePaniniChecklist(await db.rpc("get_panini_franchise_checklist", { p_league: t.league, p_team_slug: t.slug, p_username: username }), base, 15)
      : null
    return JSON.stringify({
      status: "ok",
      team: t.team_name,
      ...(checklist ? { checklist } : {}),
      league: t.league,
      hub_url: hubUrl,
      editions_on_team: num(p.edition_count),
      players: num(p.player_count),
      fmv_total_usd: num(p.fmv_total_usd),
      coverage,
      how_teams_are_assigned: how,
      top_editions: rows === null ? null : rows.map((r) => ({
        player: r.player_name ?? null,
        set: r.set_name ?? null,
        fmv_usd: num(r.fmv_usd),
        mint: num(r.circulation_count),
        edition_url: typeof r.route_slug === "string" ? `${base}/panini-blockchain/edition/${encodeURIComponent(r.route_slug)}` : null,
      })),
      top_editions_note: rows === null ? "The edition list failed to load — link hub_url." : "Highest FMV first.",
    })
  } catch {
    return JSON.stringify({ status: "error", message: "The Panini team read failed — say the check failed; do NOT say Panini has no cards for that team." })
  }
}

/**
 * A typed team → the edition keys RPC's Panini team map places on that franchise (2026-10-25), for the
 * deal tool's team filter. ok / ambiguous / none / none_placed_yet / error — never an empty set that
 * would read as "no deals for this team" when the lookup failed.
 */
export async function paniniTeamEditionKeys(
  db: Db,
  typed: string,
): Promise<
  | { status: "ok"; team: string; league: string; slug: string; keys: Set<string> }
  | { status: "ambiguous"; candidates: { league: string; team: string }[] }
  | { status: "none" | "none_placed_yet" | "error"; team?: string }
> {
  try {
    const { data: tm, error } = await db.from("teams_master").select("league,slug,team_name").in("league", [...PANINI_TEAM_LEAGUES]).eq("active", true).limit(400)
    if (error || !Array.isArray(tm)) return { status: "error" }
    const picked = pickPaniniTeam(typed, (tm as Record<string, unknown>[]).map((r) => ({ league: String(r.league), slug: String(r.slug), team_name: String(r.team_name) })))
    if (picked.status === "none") return { status: "none" }
    if (picked.status === "ambiguous") return { status: "ambiguous", candidates: picked.candidates.map((c) => ({ league: c.league, team: c.team_name })) }
    const t = picked.team
    // Paged at PostgREST's 1,000-row cap on a unique key, so a big franchise is never silently truncated
    // (the Lakers held 569 on 2026-10-25). Any failed page fails the whole lookup.
    // The page cap (2026-10-27): a walk that reaches it without a short page is INCOMPLETE — an error,
    // never a franchise silently cut at 20,000 keys.
    const keys = new Set<string>()
    let complete = false
    for (let from = 0; from < 20_000; from += 1000) {
      const { data, error: kErr } = await db.from("panini_edition_team_keys").select("external_id")
        .contains("franchise_keys", [`${t.league}:${t.slug}`]).order("external_id", { ascending: true }).range(from, from + 999)
      if (kErr || !Array.isArray(data)) return { status: "error", team: t.team_name }
      for (const r of data as Record<string, unknown>[]) keys.add(String(r.external_id))
      if (data.length < 1000) { complete = true; break }
    }
    if (!complete) return { status: "error", team: t.team_name }
    if (keys.size === 0) return { status: "none_placed_yet", team: t.team_name }
    return { status: "ok", team: t.team_name, league: t.league, slug: t.slug, keys }
  } catch {
    return { status: "error" }
  }
}

// ── Panini holdings breakdown (2026-10-26) ──────────────────────────────────
// analyze_wallet_holdings refused Panini ("Panini has no wallets"). This answers it over a Panini
// USERNAME from panini_holdings_breakdown: the collector's public profile as of the last walk, or —
// never mixed — the cards RPC has seen under the name. Filters player / set / sport / team and
// group_by player / set / sport / team, like the Top Shot breakdown; tier, badge and series have no
// Panini counterpart and are reported as ignored, never silently dropped. Cards on no team and
// cards of unknown sport are counted, so a team or sport breakdown is never read as the whole
// collection. No FMV confidence leaves (concierge rule 3).

export const PANINI_BREAKDOWN_GROUPS = ["player", "set", "sport", "team"] as const

export interface PaniniBreakdownInput {
  username: string
  groupBy?: string | null
  player?: string | null
  set?: string | null
  sport?: string | null
  team?: string | null
  tier?: string | null
  badge?: string | null
  limit?: number | null
}

export async function readPaniniBreakdownForConcierge(db: Db, base: string, input: PaniniBreakdownInput): Promise<string> {
  const failed = (message: string) => JSON.stringify({ status: "error", message })
  try {
    const username = String(input.username ?? "").trim().replace(/^@/, "")
    if (!isPaniniUsername(username)) {
      return JSON.stringify({ status: "bad_username", message: "That doesn't look like a Panini username — ask the user to check it. A Panini collector is a Panini username, not a wallet." })
    }
    const groupBy = input.groupBy ? String(input.groupBy).toLowerCase() : null
    if (groupBy && !(PANINI_BREAKDOWN_GROUPS as readonly string[]).includes(groupBy)) {
      return JSON.stringify({ status: "error", message: "On Panini, groupBy must be one of: player, set, sport, team (Panini cards have no tier or series)." })
    }
    let franchiseKey: string | null = null
    let teamName: string | null = null
    if (input.team && String(input.team).trim()) {
      const typed = String(input.team).trim()
      const { data: tm, error: tmErr } = await db
        .from("teams_master")
        .select("league,slug,team_name")
        .in("league", [...PANINI_TEAM_LEAGUES])
        .eq("active", true)
        .limit(400)
      if (tmErr || !Array.isArray(tm)) return failed("The team lookup failed — say the check failed; do NOT say the collector has no cards for that team.")
      const picked = pickPaniniTeam(typed, (tm as Record<string, unknown>[]).map((r) => ({ league: String(r.league), slug: String(r.slug), team_name: String(r.team_name) })))
      if (picked.status === "none") return JSON.stringify({ status: "no_results", team: typed, message: `No NBA, WNBA, NFL or MLB team matches "${typed}". Panini's soccer and racing cards are not on teams — offer a player filter instead.` })
      if (picked.status === "ambiguous") return JSON.stringify({ status: "ambiguous", team: typed, candidates: picked.candidates.map((c) => ({ league: c.league, team: c.team_name })), message: "More than one franchise matches — ask which, then call again with its full name." })
      franchiseKey = `${picked.team.league}:${picked.team.slug}`
      teamName = picked.team.team_name
    }
    const limit = typeof input.limit === "number" && Number.isFinite(input.limit) ? Math.min(Math.max(1, Math.round(input.limit)), 25) : 10
    // The function ILIKEs p_player accent-sensitively ("luka doncic" vs "Luka Dončić"): use the
    // resolver's spelling when it names one person with one label (#207), else the typed text.
    const typedPlayer = input.player ? String(input.player).trim() : ""
    const player = typedPlayer
      ? singleRetryLabel(await resolvePlayerName(db, PANINI_COLLECTION_UUID, typedPlayer), typedPlayer) ?? typedPlayer
      : null
    const { data, error } = await db.rpc("panini_holdings_breakdown", {
      p_username: username,
      p_group_by: groupBy,
      p_player: player,
      p_set: input.set ? String(input.set).trim() || null : null,
      p_sport: input.sport ? String(input.sport).trim() || null : null,
      p_franchise_key: franchiseKey,
      p_limit: limit,
    })
    const d = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null
    if (error || !d || typeof d !== "object" || num(d.total_cards) === null || num(d.cards) === null) {
      return failed("The Panini holdings read failed — say the check failed; never say this collector holds nothing.")
    }
    const totalCards = num(d.total_cards)!
    const source = d.source === "profile" ? "profile" : "seen"
    const tabUrl = `${base}/panini-blockchain/collection?username=${encodeURIComponent(username.toLowerCase())}`
    if (totalCards === 0) {
      return JSON.stringify({
        status: "not_seen",
        username: username.toLowerCase(),
        collection_tab_url: tabUrl,
        message: "RPC has no profile read and has not seen a card under this Panini username. Say exactly that — it does NOT mean they hold nothing. Suggest linking the username on their RPC dashboard so RPC reads their public Panini profile daily.",
      })
    }
    const ignored = [input.tier ? "tier" : null, input.badge ? "badge" : null].filter(Boolean)
    // ⚠ A profile read is complete only when the LATEST walk completed (last_complete_at === last_walk_at) —
    // the Collection tab's rule (components/collection/PaniniCollection.tsx). A non-null last_complete_at alone
    // means SOME walk once completed; today's may be partial (2026-10-27: the note was dropped then).
    const profileComplete = typeof d.last_complete_at === "string" && d.last_complete_at === d.last_walk_at
    const partialNote = profileComplete
      ? ""
      : num(d.reported_total) !== null
        ? `That read is PARTIAL — the profile reports ${num(d.reported_total)} cards; say the numbers cover the cards read so far.`
        : "That read is PARTIAL (the profile's own total is unknown); say the numbers cover the cards read so far."
    const groups = Array.isArray(d.groups) ? (d.groups as Record<string, unknown>[]) : []
    const topCards = Array.isArray(d.top_cards) ? (d.top_cards as Record<string, unknown>[]) : []
    return JSON.stringify({
      status: "ok",
      username: d.username ?? username.toLowerCase(),
      collection: "panini-blockchain",
      source,
      source_note: source === "profile"
        ? `From the collector's public Panini profile as RPC last read it (${typeof d.last_walk_at === "string" ? d.last_walk_at : "time unknown"}). ${partialNote}`.trim()
        : "From the cards RPC has SEEN under this username in the Panini products it walks — NOT the whole collection; say so.",
      total_cards: totalCards,
      filters: { player: input.player || null, set: input.set || null, sport: input.sport || null, team: teamName },
      ...(ignored.length ? { ignored_filters: ignored, ignored_note: "Panini cards have no tier or badge in RPC's data — these filters were NOT applied; say so." } : {}),
      cards: num(d.cards),
      fmv_usd: num(d.fmv_usd),
      fmv_priced_cards: num(d.fmv_priced_cards),
      fmv_note: "fmv_usd covers fmv_priced_cards only; an unpriced card is not $0.",
      group_by: groupBy,
      groups: groups.map((g) => ({ key: g.key ?? null, cards: num(g.cards), fmv_usd: num(g.fmv_usd), fmv_priced_cards: num(g.fmv_priced_cards) })),
      ...(groupBy === "team" || franchiseKey
        ? { cards_not_on_a_team: num(d.cards_not_on_a_team), team_note: "Panini cards carry no team field; RPC places a card on a team from Panini's team filter, the team printed on the card, or the same player's other cards in that product (for NFL and MLB, in other products of the same season), or for NFL and WNBA the team the player's own NFL All Day / Top Shot WNBA moments show that season. Soccer and racing cards are never on a team, and some others are not placed yet — team counts are floors." }
        : {}),
      ...(groupBy === "sport" ? { cards_sport_unknown: num(d.cards_sport_unknown) } : {}),
      top_cards: topCards.map((c) => ({
        player: c.player ?? null,
        set: c.set ?? null,
        sport: c.sport ?? null,
        fmv_usd: num(c.fmv_usd),
        edition_url: typeof c.edition_key === "string" && c.edition_key ? `${base}/panini-blockchain/edition/${encodeURIComponent(c.edition_key)}` : null,
      })),
      collection_tab_url: tabUrl,
      note: "A Panini collector is a Panini USERNAME, unrelated to any Top Shot account of the same name. Owners are never named beyond the username the user gave. Link collection_tab_url.",
    })
  } catch {
    return failed("The Panini holdings read failed — say the check failed; never say this collector holds nothing.")
  }
}

// ── Panini quirky serials (2026-10-26) ──────────────────────────────────────
// find_quirky_serials refused Panini. It now scans the cards held under a Panini USERNAME (the same
// pages as the full-collection CSV, panini_collection_export) through the shared classifySerial —
// palindromes, repdigits, runs, #1, last mint — plus Panini's own jersey-mint flag (Panini marks a
// serial that equals the player's jersey number). Same rules as the Top Shot branch: novelty only,
// never a price signal; a scan stopped at the page cap is a LOWER BOUND and says so; a failed page
// fails the tool (a partial scan is never presented as complete).

const QUIRK_MAX_PAGES = 8

export async function readPaniniQuirkySerialsForConcierge(db: Db, base: string, typed: string, limit: number): Promise<string> {
  const failed = (message: string) => JSON.stringify({ status: "error", message })
  try {
    const username = String(typed ?? "").trim().replace(/^@/, "")
    if (!isPaniniUsername(username)) {
      return JSON.stringify({ status: "bad_username", message: "That doesn't look like a Panini username — ask the user to check it. A Panini collector is a Panini username, not a wallet." })
    }
    const rows: PaniniExportRow[] = []
    let source: string | null = null
    let after: string | null = null
    let truncated = false
    for (let page = 0; ; page++) {
      if (page >= QUIRK_MAX_PAGES) { truncated = true; break }
      const { data, error } = await db.rpc("panini_collection_export", { p_username: username, p_after_sku: after, p_limit: 1000 })
      const d = (Array.isArray(data) ? data[0] : data) as { source?: string; rows?: PaniniExportRow[] } | null
      if (error || !d || !Array.isArray(d.rows)) return failed("The Panini collection read failed — say the check failed; never say this collector has no quirky serials.")
      // Each page reads whichever source is current (profile vs observed). A source that changes mid-scan
      // stitches two different reads into one list — refuse, as the CSV export route does.
      const pageSource = d.source ?? null
      if (page > 0 && pageSource !== source) return failed("The Panini collection changed while it was being read — say the check could not complete and to try again; never present a partial scan.")
      source = pageSource
      rows.push(...d.rows)
      if (d.rows.length < 1000) break
      after = String(d.rows[d.rows.length - 1].sku)
    }
    const tabUrl = `${base}/panini-blockchain/collection?username=${encodeURIComponent(username.toLowerCase())}`
    if (rows.length === 0) {
      return JSON.stringify({ status: "not_seen", username: username.toLowerCase(), collection_tab_url: tabUrl,
        message: "RPC has no profile read and has not seen a card under this Panini username — say exactly that; it does NOT mean they hold nothing." })
    }
    const findings = rows
      .map((r) => {
        const serial = num(r.serial)
        const quirks = classifySerial(serial, {
          circulationCount: num(r.mint_cap),
          jerseyNumber: r.is_jersey_mint && serial != null ? serial : null,
        })
        if (quirks.length === 0) return null
        return {
          player: r.player ?? null,
          set: r.set ?? null,
          serial,
          mintCount: num(r.mint_cap),
          edition_url: r.catalogued && r.edition_key ? `${base}/panini-blockchain/edition/${encodeURIComponent(r.edition_key)}` : null,
          quirks: quirks.map((q) => ({ kind: q.kind, label: q.label, why: q.kind === "jersey_match" ? "Panini marks this serial as the player's jersey number" : q.why })),
        }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
    const n = Math.min(Math.max(Math.trunc(limit) || 20, 1), 40)
    const sourceNote = source === "profile"
      ? "Scanned the collector's public Panini profile as RPC last read it."
      : "Scanned the cards RPC has SEEN under this username — not the whole collection; say so."
    if (findings.length === 0) {
      return JSON.stringify({ status: "no_results", username: username.toLowerCase(), cards_scanned: rows.length, scan_complete: !truncated, source_note: sourceNote,
        message: "No quirky serials among the cards scanned — an ordinary serial is the normal case." })
    }
    return JSON.stringify({
      status: "ok",
      username: username.toLowerCase(),
      collection: "panini-blockchain",
      source_note: sourceNote,
      cards_scanned: rows.length,
      scan_complete: !truncated,
      total_found: findings.length,
      count_is_lower_bound: truncated,
      returned: Math.min(findings.length, n),
      findings: findings.slice(0, n),
      collection_tab_url: tabUrl,
      not_a_price_signal: "These are novelty finds only. They carry NO value premium — do not describe them as valuable, rare, or worth more.",
    })
  } catch {
    return failed("The Panini collection read failed — say the check failed; never say this collector has no quirky serials.")
  }
}

// ── Panini set completion (2026-10-26) ──────────────────────────────────────
// get_set_completion_cost / get_cheapest_sets_to_complete are Top Shot tools. On a Panini page a
// Panini username went to the Top Shot resolver — a DIFFERENT PERSON's wallet, or "not found" (the
// substitution face: nothing fails, the subject changes). They now read Panini's own set tracker
// (panini_set_progress_all, the Sets tab's backend), filtered and ordered SERVER-side so the
// 1,000-row clamp cannot cut the ranking (one collector has 2,712 set rows). Rules carried over
// from that route: Panini publishes no checklist, so "editions seen" and the cost are FLOORS; a
// missing edition with no confirmed ask is counted, never priced $0; "owned" is a serial RPC has
// SEEN under the username, point-in-time.

const PANINI_SET_NOTE =
  "Panini publishes no checklist: editions_seen counts the editions RPC has seen listed, so a set can be larger. cost_usd sums today's lowest confirmed asks (re-read in 7 days) over the missing editions that have one — missing_without_ask editions are NOT priced, so the cost is a floor whenever that is above 0. owned = editions where RPC has seen a serial under this username on its last read."

function paniniSetRow(r: Record<string, unknown>, base: string, username: string) {
  const unasked = num(r.missing_unasked) ?? 0
  return {
    product: r.product_name ?? null,
    set: r.set_name ?? null,
    sport: typeof r.sport === "string" ? r.sport : null,
    editions_seen: num(r.editions_seen),
    owned: num(r.owned),
    missing: num(r.missing),
    missing_with_ask: num(r.missing_asked),
    missing_without_ask: unasked,
    cost_usd: num(r.cost_usd),
    cost_is_floor: unasked > 0,
    largest_single_ask_usd: num(r.max_missing_ask_usd),
    sets_tab_url: `${base}/panini-blockchain/sets?username=${encodeURIComponent(username)}` +
      (typeof r.product_set_id === "number" || typeof r.product_set_id === "string" ? `&product=${encodeURIComponent(String(r.product_set_id))}` : ""),
  }
}

export async function readPaniniSetCompletionForConcierge(
  db: Db,
  base: string,
  input: { username: string; setName?: string | null; limit?: number | null },
): Promise<string> {
  const failed = (message: string) => JSON.stringify({ status: "error", message })
  try {
    const username = String(input.username ?? "").trim().replace(/^@/, "")
    if (!isPaniniUsername(username)) {
      return JSON.stringify({ status: "bad_username", message: "That doesn't look like a Panini username — ask the user to check it. A Panini collector is a Panini username, not a wallet." })
    }
    const n = Math.min(Math.max(Math.trunc(Number(input.limit ?? 10)) || 10, 1), 25)
    const setName = input.setName ? String(input.setName).trim() : ""
    let q = db.rpc("panini_set_progress_all", { p_username: username }).gt("owned", 0).gt("missing", 0)
    if (setName) q = q.ilike("set_name", `%${setName.replace(/[%_]/g, (c: string) => "\\" + c)}%`)
    const { data, error } = await q
      .order("missing_unasked", { ascending: true })
      .order("cost_usd", { ascending: true, nullsFirst: false })
      .order("missing", { ascending: true })
      .order("product_set_id", { ascending: true })
      .order("set_name", { ascending: true })
      .range(0, n - 1)
    if (error || !Array.isArray(data)) return failed("The Panini set read failed — say the check failed; never say this collector has no sets in progress.")
    const tabUrl = `${base}/panini-blockchain/sets?username=${encodeURIComponent(username.toLowerCase())}`
    if (data.length === 0) {
      return JSON.stringify({
        status: "no_results",
        username: username.toLowerCase(),
        set_query: setName || null,
        sets_tab_url: tabUrl,
        message: setName
          ? `RPC has not seen this username part-way through a Panini set matching "${setName}". Say exactly that — RPC only sees serials it has read under the name, so it does NOT mean they own none of it.`
          : "RPC has not seen this username part-way through any Panini set. Say exactly that — it does NOT mean they own nothing; RPC only sees serials it has read under the name.",
      })
    }
    // 2026-12-11: players held and rank among holders per set (get_panini_set_ranks), one read per product shown.
    // Best effort: a failed read leaves rank fields off those rows and says so (rank_note), never a made-up rank.
    const rows = data as Record<string, unknown>[]
    const rankKey = (pid: unknown, sn: unknown) => `${String(pid)}::${String(sn)}`
    const ranks = new Map<string, { players: number; owned_players: number; rank: number; holders: number }>()
    let rankFailed = false
    const productIds = [...new Set(rows.map((r) => Number(r.product_set_id)).filter((x) => Number.isInteger(x)))]
    for (const pid of productIds) {
      const rk = await db.rpc("get_panini_set_ranks", { p_username: username.toLowerCase(), p_product_set_id: pid })
      if (rk.error || !Array.isArray(rk.data)) { rankFailed = true; continue }
      for (const x of rk.data as Record<string, unknown>[]) {
        const players = num(x.players), owned = num(x.owned_players), rank = num(x.rank), holders = num(x.holders)
        if (players === null || owned === null || rank === null || holders === null) continue
        ranks.set(rankKey(pid, x.set_name), { players, owned_players: owned, rank, holders })
      }
    }
    // 2026-12-11 evening: sets completed / one player away across every product, naming the missing player
    // (get_panini_one_away_sets). Best effort: a failed read is said, never "0 completed".
    let completion: Record<string, unknown>
    try {
      const oa = await db.rpc("get_panini_one_away_sets", { p_username: username.toLowerCase(), p_limit: 10 })
      const parsed = oa.error ? null : parsePaniniOneAway(oa.data)
      completion = parsed
        ? {
            sets_completed: parsed.completed,
            sets_one_player_away: parsed.oneAway,
            one_player_away: parsed.sets.map((x) => ({
              set: x.setName,
              product: x.productName,
              players_in_set: x.players,
              missing_player: x.missingPlayer,
              set_url: x.setSlug ? `${base}/panini-blockchain/set/${encodeURIComponent(x.setSlug)}` : null,
            })),
            note: "Across every Panini product, sets of 5+ players, counted once a day from Panini's serial pages — floors that can trail a recent buy or sale.",
          }
        : { status: "unavailable", note: "The completed / one-away read failed — do not state how many sets this collector has completed." }
    } catch {
      completion = { status: "unavailable", note: "The completed / one-away read failed — do not state how many sets this collector has completed." }
    }
    return JSON.stringify({
      status: "ok",
      username: username.toLowerCase(),
      collection: "panini-blockchain",
      set_query: setName || null,
      completion_summary: completion,
      ordering: "fully priced sets first (no missing edition without an ask), then by cost to finish, cheapest first",
      sets: rows.map((r) => {
        const rk = ranks.get(rankKey(r.product_set_id, r.set_name))
        return { ...paniniSetRow(r, base, username.toLowerCase()), ...(rk ? { players_in_set: rk.players, players_held: rk.owned_players, rank_among_holders: rk.rank, holders: rk.holders } : {}) }
      }),
      rank_note: rankFailed
        ? "The rank read failed for at least one product — do not state a rank for sets without rank_among_holders."
        : "players_held / players_in_set and rank_among_holders (of holders) count players held at least one card of, from Panini's serial pages, once a day; a set without them has fewer than 5 players or is not ranked yet. Ranks are floors on what RPC has read — say 'at least' style, never claim a definitive leaderboard.",
      how_to_read: PANINI_SET_NOTE,
      sets_tab_url: tabUrl,
      note: "A Panini collector is a Panini USERNAME, unrelated to any Top Shot account of the same name. RPC is read-only — link the Sets tab; never offer to buy.",
    })
  } catch {
    return failed("The Panini set read failed — say the check failed; never say this collector has no sets in progress.")
  }
}

/**
 * One Panini checklist read (get_panini_player_checklist / get_panini_franchise_checklist, 2026-11-23) as the
 * concierge reports it. Three honest states: the read failed (ownership and cost UNKNOWN — never "owns none"),
 * a username RPC has never seen (not_seen — never "owns none"), ok. "seen" ownership is a lower bound and says so.
 */
export function summarizePaniniChecklist(
  res: { data: unknown; error: unknown },
  base: string,
  missingLimit: number,
): Record<string, unknown> {
  if (res.error) {
    return { status: "error", message: "The Panini checklist read failed — ownership and cost are unknown. Say the check failed; never that the collector owns none." }
  }
  const d = res.data as Record<string, unknown> | null
  if (!d || !Array.isArray(d.cards)) return { status: "no_cards" }
  const username = typeof d.username === "string" ? d.username : null
  if (username && d.username_seen === false) {
    return {
      status: "username_not_seen",
      username,
      total_cards: num(d.total),
      message: `RPC has not seen any Panini card under "${username}" — ownership is unknown, not zero. Ask them to check the spelling, or link the username on their RPC dashboard so RPC reads their public Panini profile.`,
    }
  }
  const lim = Math.min(Math.max(Math.trunc(missingLimit) || 15, 1), 40)
  const cards = d.cards as Record<string, unknown>[]
  const missing = username
    ? cards
        .filter((c) => Number(c.owned_count) === 0)
        .sort((a, b) => (num(b.cost_usd) ?? -1) - (num(a.cost_usd) ?? -1))
        .slice(0, lim)
        .map((c) => ({
          player: c.player_name ?? null,
          card: c.set_name ?? null,
          product: c.product_name ?? null,
          mint: num(c.mint_cap),
          cost_usd: num(c.cost_usd),
          cost_source: c.cost_source ?? null,
          edition_url: typeof c.external_id === "string" ? `${base}/panini-blockchain/edition/${encodeURIComponent(c.external_id)}` : null,
        }))
    : null
  return {
    status: "ok",
    username,
    ownership_source: d.source ?? null,
    ownership_note: d.source === "seen"
      ? "Owned = cards RPC has read under this username on Panini's marketplace: a LOWER BOUND, not their whole collection. Say so."
      : d.source === "profile"
        ? `Owned = the collector's public Panini profile as RPC last read it (${String(d.profile_read_at ?? "time unknown")}; convert to PT when you quote it).`
        : null,
    total_cards: num(d.total),
    owned: username ? num(d.owned) : null,
    missing: username ? num(d.missing) : null,
    cost: {
      at_confirmed_asks_usd: num(d.cost_at_ask_usd),
      cards_at_asks: num(d.priced_at_ask),
      at_fmv_usd: num(d.cost_at_fmv_usd),
      cards_at_fmv: num(d.priced_at_fmv),
      unpriced_but_listed_usd: num(d.cost_ask_no_fmv_usd),
      unpriced_but_listed_cards: num(d.priced_ask_no_fmv),
      unpriced_cards: num(d.unpriced),
    },
    most_valuable_missing: missing,
    how_to_read: (username ? "Cost to complete" : "Cost of every card") + " = confirmed asks (re-confirmed within 7 days, used when within 3x FMV) + FMV where no ask is near it. Unpriced-but-listed cards and unpriced cards are counted beside it, NOT in it, so the true cost is at least that sum. Never quote an FMV confidence tier.",
  }
}

/**
 * A Panini PLAYER's checklist for the concierge (2026-11-23): resolves the typed name to the player page's slug
 * (slugifyPlayerName — the same slug the page and get_panini_player_checklist match, unaccent included).
 */
export async function readPaniniPlayerChecklistForConcierge(
  db: Db,
  base: string,
  typed: string,
  username: string | null,
  missingLimit: number,
): Promise<string> {
  const name = typed.trim()
  if (!name || name.length > 80) return JSON.stringify({ status: "error", message: "player is required." })
  const slug = slugifyPlayerName(name)
  const pageUrl = `${base}/panini-blockchain/player/${encodeURIComponent(slug)}`
  try {
    const res = await db.rpc("get_panini_player_checklist", { p_player_slug: slug, p_username: username })
    const out = summarizePaniniChecklist(res, base, missingLimit)
    if (out.status === "no_cards") {
      return JSON.stringify({ status: "no_results", player: name, message: `No Panini player page matches "${name}". Ask for the name as Panini spells it, or search with search_across_collections.` })
    }
    return JSON.stringify({ player: name, page_url: pageUrl, checklist_on_page: "The \"<Player> Checklist\" section of page_url shows the same list; the collector can enter their Panini username there.", ...out })
  } catch {
    return JSON.stringify({ status: "error", player: name, page_url: pageUrl, message: "The Panini checklist read failed — ownership and cost are unknown. Say the check failed and link page_url." })
  }
}

/**
 * get_team_checklist on Panini (2026-11-23): a Panini USERNAME (validated — never looked up as a Top Shot account)
 * scores the franchise hub's checklist; kind 'player' makes the team argument a player and reads that player's.
 */
export async function readPaniniChecklistToolForConcierge(
  db: Db,
  base: string,
  typed: string,
  input: Record<string, unknown>,
): Promise<string> {
  const unameIn = String(input.username ?? "").trim().replace(/^@/, "")
  if (unameIn && !isPaniniUsername(unameIn)) {
    return JSON.stringify({ status: "error", message: "That is not a Panini username (2–16 letters, numbers, . _ -). Ask for their Panini username." })
  }
  const uname = unameIn ? unameIn.toLowerCase() : null
  if (input.kind === "player") {
    return readPaniniPlayerChecklistForConcierge(db, base, typed, uname, Number(input.missingLimit ?? 15))
  }
  return readPaniniTeamForConcierge(db, base, typed, Number(input.limit ?? input.missingLimit ?? 10) || 10, uname)
}

/**
 * get_insight_board 'panini_rookies' (2026-11-23): the Rookie cards tab of /insights/panini-squeeze —
 * mv_panini_rookie_board, busiest first. A failed read says so (never "no rookies"); FMV totals cover priced
 * editions only; sales are on record and lag days.
 */
export async function readPaniniRookiesForConcierge(db: Db, base: string, limit: number, sport: string | null = null): Promise<string> {
  try {
    let q = db.from("mv_panini_rookie_board")
      .select("player_name,sport,rc_editions,rc_products,priced_editions,fmv_total_usd,cheapest_ask_usd,cheapest_ask_external_id,sales_30d,volume_30d_usd,top_external_id,top_set_name,top_fmv_usd,computed_at")
    if (sport) q = q.ilike("sport", sport.trim())
    const { data, error } = await q
      .order("volume_30d_usd", { ascending: false })
      .order("fmv_total_usd", { ascending: false, nullsFirst: false })
      .order("player_name", { ascending: true })
      .limit(Math.min(Math.max(Math.trunc(limit) || 20, 1), 50))
    if (error || !Array.isArray(data)) {
      return JSON.stringify({ status: "error", board: "panini_rookies", message: "The Panini rookie board read failed — say the check failed; never that there are no rookie cards." })
    }
    const rows = data as Record<string, unknown>[]
    return JSON.stringify({
      status: rows.length ? "ok" : "no_results",
      board: "panini_rookies",
      board_url: `${base}/insights/panini-squeeze?tab=rookies`,
      computed_at: rows[0]?.computed_at ?? null,
      how_to_read: "One row per player whose Panini cards are flagged 'rookie card', busiest first by sales in the last 30 days. fmv_total_usd covers priced_editions of rc_editions (null = none priced — never $0). cheapest_ask_usd was re-confirmed in the last 7 days. Panini sales reach RPC days late, so the newest days are under-counted — say so. Never quote an FMV confidence tier.",
      rows: rows.map((r) => ({
        player: r.player_name,
        sport: r.sport ?? null,
        rookie_editions: num(r.rc_editions),
        products: num(r.rc_products),
        priced_editions: num(r.priced_editions),
        fmv_total_usd: num(r.fmv_total_usd),
        cheapest_ask_usd: num(r.cheapest_ask_usd),
        cheapest_ask_url: typeof r.cheapest_ask_external_id === "string" ? `${base}/panini-blockchain/edition/${encodeURIComponent(r.cheapest_ask_external_id)}` : null,
        sales_30d_on_record: num(r.sales_30d),
        volume_30d_usd_on_record: num(r.volume_30d_usd),
        top_card: r.top_set_name ?? null,
        top_card_fmv_usd: num(r.top_fmv_usd),
        player_url: typeof r.player_name === "string" ? `${base}/panini-blockchain/player/${encodeURIComponent(slugifyPlayerName(r.player_name))}` : null,
      })),
    })
  } catch {
    return JSON.stringify({ status: "error", board: "panini_rookies", message: "The Panini rookie board read failed — say the check failed; never that there are no rookie cards." })
  }
}

// ── Panini autographs + Scarcer for less (2026-11-23 night boards) ───────────────────────────────────────────────
// Both are service-role matviews (mv_panini_autographs hourly, mv_panini_scarcer_for_less every 2 h). Market facts only:
// asks and realised sales, never FMV or a confidence tier. A failed read says so — never "none".

function clampLimit(limit: number): number {
  return Math.min(Math.max(Math.trunc(limit) || 20, 1), 50)
}

export async function readPaniniAutographsForConcierge(db: Db, base: string, limit: number, sport: string | null = null): Promise<string> {
  const fail = JSON.stringify({ status: "error", board: "panini_autographs", message: "The Panini autographs read failed — say the check failed; never that Panini has no autograph cards." })
  try {
    let q = db.from("mv_panini_autographs")
      .select("external_id,player_name,set_name,circulation_count,product_name,sport,low_ask,sales_90d,median_90d,last_sale_usd,last_sale_at,computed_at")
      .not("low_ask", "is", null)
    if (sport) q = q.ilike("sport", sport.trim())
    const { data, error } = await q
      .order("low_ask", { ascending: true })
      .order("edition_id", { ascending: true })
      .limit(clampLimit(limit))
    if (error || !Array.isArray(data)) return fail
    const rows = data as Record<string, unknown>[]
    return JSON.stringify({
      status: rows.length ? "ok" : "no_results",
      board: "panini_autographs",
      board_url: `${base}/insights/autographs`,
      computed_at: rows[0]?.computed_at ?? null,
      how_to_read: "Panini on-chain autograph cards (an insert named Signature(s) / Autograph(s)) that have a listing, cheapest first. low_ask_usd was re-confirmed in the last 7 days. Panini prints autographs as their own cards, so there is NO unsigned printing to compare and no autograph premium — never quote one. Sales reach RPC days late. Never quote FMV or a confidence tier from this board. The board's Panini tab is on /insights/autographs.",
      rows: rows.map((r) => ({
        player: r.player_name ?? null,
        card: r.set_name ?? null,
        minted: num(r.circulation_count),
        product: r.product_name ?? null,
        sport: r.sport ?? null,
        low_ask_usd: num(r.low_ask),
        sales_90d_on_record: num(r.sales_90d),
        median_90d_usd: num(r.median_90d),
        last_sale_usd: num(r.last_sale_usd),
        last_sale_at: r.last_sale_at ?? null,
        edition_url: typeof r.external_id === "string" ? `${base}/panini-blockchain/edition/${encodeURIComponent(r.external_id)}` : null,
      })),
    })
  } catch {
    return fail
  }
}

export async function readPaniniScarcerForConcierge(db: Db, base: string, limit: number, sport: string | null = null): Promise<string> {
  const fail = JSON.stringify({ status: "error", board: "panini_scarcer_for_less", message: "The Scarcer for less read failed — say the check failed; never that no such listings exist." })
  try {
    let q = db.from("mv_panini_scarcer_for_less")
      .select("external_id,player_name,set_name,mint_cap,product_name,sport,low_ask_usd,own_sales_90d,own_median_90d_usd,common_external_id,common_set_name,common_mint_cap,common_sales_90d,common_median_90d_usd,gap_usd,gap_pct,computed_at")
    if (sport) q = q.ilike("sport", sport.trim())
    const { data, error } = await q
      .order("gap_usd", { ascending: false })
      .order("external_id", { ascending: true })
      .limit(clampLimit(limit))
    if (error || !Array.isArray(data)) return fail
    const rows = data as Record<string, unknown>[]
    return JSON.stringify({
      status: rows.length ? "ok" : "no_results",
      board: "panini_scarcer_for_less",
      board_url: `${base}/insights/panini-squeeze?tab=scarcer`,
      computed_at: rows[0]?.computed_at ?? null,
      how_to_read: "Each row: a Panini printing whose cheapest listing (re-confirmed in the last 7 days) is below the 90-day median sale of a MORE COMMON printing of the same card (same product, player, card number and parallel line, more copies minted); when several more common printings have 3+ sales, the comparison is the one that sells for the least. These are market facts, NOT a buy call — some parallels sell above scarcer ones on looks alone; always mention the scarcer printing's own sales (own_*) beside the gap. Sales reach RPC days late. Never quote FMV or a confidence tier.",
      rows: rows.map((r) => ({
        player: r.player_name ?? null,
        printing: r.set_name ?? null,
        minted: num(r.mint_cap),
        product: r.product_name ?? null,
        listed_at_usd: num(r.low_ask_usd),
        own_sales_90d: num(r.own_sales_90d),
        own_median_90d_usd: num(r.own_median_90d_usd),
        more_common_printing: r.common_set_name ?? null,
        more_common_minted: num(r.common_mint_cap),
        more_common_sales_90d: num(r.common_sales_90d),
        more_common_median_90d_usd: num(r.common_median_90d_usd),
        gap_usd: num(r.gap_usd),
        gap_pct: num(r.gap_pct),
        edition_url: typeof r.external_id === "string" ? `${base}/panini-blockchain/edition/${encodeURIComponent(r.external_id)}` : null,
        more_common_url: typeof r.common_external_id === "string" ? `${base}/panini-blockchain/edition/${encodeURIComponent(r.common_external_id)}` : null,
      })),
    })
  } catch {
    return fail
  }
}

/**
 * get_insight_board 'panini_newest_products' (2026-12-11 evening): products whose first sale RPC has on record falls in the
 * last 120 days, newest first (panini_product_first_sales, daily). A failed read is an error, never "no new products".
 */
export async function readPaniniNewestProductsForConcierge(db: Db, base: string, limit: number, now: number = Date.now()): Promise<string> {
  const newest = await readPaniniNewestProducts(120, Math.min(Math.max(limit, 1), 12), db, now)
  if (newest === null) {
    return JSON.stringify({ status: "error", message: "The newest Panini products could not be loaded right now. Do not say there are no new products." })
  }
  return JSON.stringify({
    status: "ok",
    board: "panini_newest_products",
    url: `${base}/panini-blockchain/product`,
    rows: newest.map((p) => ({
      product: p.name,
      sport: p.sport,
      first_sale_on_record: new Date(p.first_sale_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) + " PT",
      product_url: `${base}/panini-blockchain/product/${encodeURIComponent(p.slug)}`,
    })),
    how_to_read: "Newest first. first_sale_on_record is the earliest sale RPC holds for the product, in PT — usually within hours of the drop opening, not Panini's announced release time. An empty list means no product's first sale falls in the last 120 days.",
  })
}
