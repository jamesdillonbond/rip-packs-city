// lib/concierge/item-collection-tool.ts
//
// The concierge's get_item_collection tool (2026-11-28): MFL and BALLERZ, the two ITEM-grain
// collections. Every NFT there is one of a kind, so none of the edition tools (get_fmv,
// deals, market cap, wallet cache…) can answer for them — the route refuses those tools for
// an item-grain subject and points here instead.
//
// What it can say, and nothing more:
//   * the last 30 days of sales by type (Players / Clubs / Packs, or Ballerz), with MFL's own
//     primary Pack sales separated out;
//   * for an MFL Player of a given rating (and position), what COMPARABLE Players sold for —
//     a RANGE (middle half, and 8-in-10), never a single price: a backtest on 10,824
//     Oct–Nov sales put a point estimate within ±25 % only 22.9 % of the time;
//   * a wallet's holdings read live from Flow, and for MFL a squad estimate that sums the
//     comparables' averages (Σ means read 0.969 of realised), with how many Players it priced.
//   * an MFL Club of a division: its TYPICAL price (the division median) only with ≥ 20 sales in
//     30 days (backtest: within ±25 % 90 % of the time there), else the middle half, else none;
//   * Ballerz and Packs are NOT priced.
//
// Three states per part: a failed read is `status: "unavailable"`, never a zero; an empty
// read is an answer; rows otherwise.

import type { BallerProfile, BallerRow, BallerzQuery, ClubRow, ClubValue, CompRow, CompValue, HolderBoard, ItemOverview, ListingBoardQuery, ListingBoardRow, ListingsStatus, MflClubOwner, MflDailyRow, MflPackDropRow, MflSimilarListings, PlayerComps, RatingRisers, Read, SquadBoard, SquadRank, UnpulledPool } from "@/lib/flow-items/read"
import type { Holdings } from "@/lib/flow-items/holdings"
import type { FlowItemKind } from "@/lib/flow-items/registry"
import type { SneakerProfile, SneakerRow, SneakerzQuery, SneakerzSummary } from "@/lib/flow-items/sneakerz-read"
import { boostLine, gearBoost, shootoutExpected } from "@/lib/flow-items/streetball-gear"
import { horseOdds, pctLabel, rumbleOdds, versusHref } from "@/lib/flow-items/ballerz-versus"
import { ballerzTeamHref, teamRanking, traitHref, traitLines, type TraitBoard, type TraitLine } from "@/lib/flow-items/ballerz-traits"
import { bestSneakerz, type GearGroups } from "@/lib/flow-items/sneakerz-best"
import { sneakerHref } from "@/lib/flow-items/format"
import { textIncludes } from "@/lib/filter-match"
import { seasonLinesForTeam, type StreetballRead } from "@/lib/flow-items/streetball"

export interface ItemCollectionToolDeps {
  readItemOverview: (collectionId: string, days?: number) => Promise<Read<ItemOverview>>
  /** Fresh-aware comparables (2026-11-29): fresh pulls sell 2–4× other Players at the same rating. */
  readPlayerComps: (days?: number) => Promise<Read<PlayerComps>>
  readFreshPlayers: (ids: number[]) => Promise<Read<Set<number>>>
  compValueForPlayer: (comps: PlayerComps, overall: number | null, group: string | null, fresh: boolean, ageAtMint?: number | null) => CompValue | null
  readClubLadder: (days?: number) => Promise<Read<ClubRow[]>>
  clubValueFor: (ladder: ClubRow[], division: number | null) => ClubValue | null
  readHoldings: (wallet: string, collection: "mfl" | "ballerz") => Promise<Holdings>
  compValueFor: (ladder: CompRow[], overall: number | null, group: string | null) => CompValue | null
  positionGroup: (positions: string[] | null) => string | null
  normalizeFlowAddress: (input: unknown) => string | null
  collectionIdFor: (slug: "mfl" | "ballerz") => string
  siteBase: string
  /** BALLERZ (2026-12-06): one Baller by number, and who holds Ballerz. Optional so a caller without them still answers the rest. */
  readBallerz?: (q: BallerzQuery) => Promise<Read<{ rows: BallerRow[]; total: number | null }>>
  readBallerProfile?: (templateId: number) => Promise<Read<BallerProfile | null>>
  readBallerzHolderBoard?: (limit?: number) => Promise<Read<HolderBoard>>
  /** MFL listings (2026-12-06): the census of the last 3 days of listings, read in a browser from MFL's API. Optional like the above. */
  readListingsStatus?: () => Promise<Read<ListingsStatus>>
  readListingBoard?: (q: ListingBoardQuery) => Promise<Read<{ rows: ListingBoardRow[]; matched: number }>>
  /** MFL squads (2026-12-06): the daily count of Players / Clubs / Packs in every wallet RPC knows. Optional like the above. */
  readMflSquadBoard?: (limit?: number) => Promise<Read<SquadBoard>>
  readMflSquadRank?: (address: string, players: number) => Promise<Read<SquadRank>>
  /** MFL (2026-12-06): Players still in MFL's distribution account, by rating band. */
  readMflUnpulledPool?: () => Promise<Read<UnpulledPool | null>>
  /** MFL (2026-12-06): ratings that rose in the last week, from the catalog walk. */
  readMflRatingRisers?: (days?: number, limit?: number) => Promise<Read<RatingRisers>>
  /** MFL (2026-12-11): sales and Pack openings per Pacific day, every day present. */
  readMflDailyActivity?: (days?: number) => Promise<Read<MflDailyRow[]>>
  /** MFL's own Pack sales by type, 30 days (2026-12-11). Optional so older callers keep compiling. */
  readMflPackDrops?: (days?: number) => Promise<Read<MflPackDropRow[]>>
  /** One MFL Player by id: listings of the same rating + group from the census (2026-12-11). */
  readMflSimilarListings?: (playerId: number, limit?: number) => Promise<Read<MflSimilarListings | null>>
  /** One MFL Club by id: who holds it and what that wallet holds (2026-12-11). */
  readMflClubOwner?: (clubId: number) => Promise<Read<MflClubOwner | null>>
  /** BALLERZ Sneakerz (Gaia set 7, 2026-12-11): one Sneaker by number, and the census. Optional like the above. */
  readSneakerz?: (q: SneakerzQuery) => Promise<Read<{ rows: SneakerRow[]; total: number | null }>>
  readSneakerProfile?: (templateId: number) => Promise<Read<SneakerProfile | null>>
  readSneakerzSummary?: (limit?: number) => Promise<Read<SneakerzSummary>>
  /** BALLERZ stats and traits, and the Streetball standings (2026-12-24). Optional like the above. */
  readBallerzTraitBoard?: () => Promise<Read<TraitBoard>>
  readSneakerzGearGroups?: () => Promise<Read<GearGroups>>
  readStreetballSummary?: () => Promise<StreetballRead>
}

/** The board's own age ceiling (lib/flow-items/read.ts LISTING_BOARD_DEFAULT_MAX_AGE; pinned equal by the tool's test). */
export const LISTED_MAX_AGE = 28

const GROUPS = new Set(["GK", "DEF", "MID", "FWD"])
const round2 = (n: number) => Math.round(n * 100) / 100

/** "mfl" | "ballerz" from what the model passed, else null. */
export function itemCollectionSlug(raw: unknown): "mfl" | "ballerz" | null {
  const s = String(raw ?? "").trim().toLowerCase().replace(/[\s_]+/g, "-")
  if (s === "mfl" || s === "metaverse-football-league") return "mfl"
  if (s === "ballerz" || s === "ballers" || s === "gaia") return "ballerz"
  return null
}

/** A position name or group → the comps group (GK/DEF/MID/FWD), or null. */
function groupFrom(raw: unknown, positionGroup: ItemCollectionToolDeps["positionGroup"]): string | null {
  const s = String(raw ?? "").trim().toUpperCase()
  if (!s) return null
  if (GROUPS.has(s)) return s
  const aliases: Record<string, string> = { GOALKEEPER: "GK", DEFENDER: "DEF", DEFENCE: "DEF", DEFENSE: "DEF", MIDFIELDER: "MID", MIDFIELD: "MID", FORWARD: "FWD", STRIKER: "FWD", ATTACKER: "FWD" }
  if (aliases[s]) return aliases[s]
  return positionGroup([s])
}

/** Mirror of COMP_CLAIM_MIN_SALES (lib/flow-items/read.ts; pinned equal by the tool's test): the 8-in-10 range is stated only with this many comparables. */
export const CLAIM_MIN_SALES = 20

export async function runItemCollectionTool(input: Record<string, unknown>, activeCollectionId: string | null | undefined, deps: ItemCollectionToolDeps): Promise<Record<string, unknown>> {
  const slug = itemCollectionSlug(input.collectionId) ?? itemCollectionSlug(activeCollectionId)
  if (!slug) {
    return { status: "error", message: "collectionId must be mfl or ballerz. This tool covers only the two one-of-a-kind collections; every other collection has its own tools." }
  }
  const cid = deps.collectionIdFor(slug)
  const pages = {
    overview: `${deps.siteBase}/${slug}/overview`,
    market: `${deps.siteBase}/${slug}/market`,
    binder: `${deps.siteBase}/${slug}/collection`,
  }
  const out: Record<string, unknown> = {
    status: "ok",
    collection: slug === "mfl" ? "MFL (Metaverse Football League)" : "BALLERZ",
    grain: "item — every NFT is one of a kind; there is no edition, serial, floor or FMV",
    pages,
    pricing_rule: slug === "mfl"
      ? "MFL Players are valued only as a RANGE of what comparable Players (same rating and position group, last 30 days, at least 3 sales) sold for. Quote the range and its basis; NEVER state a single price or call it FMV. Sales of a cent or two are transfers between a collector's own wallets and are left out of every price and total. A Club is priced by its division: a TYPICAL price only when club_prices says kind 'typical', otherwise only its range. Packs are not priced."
      : "Ballerz are NOT priced: too few recent sales to price one fairly. Quote recorded sales as sales, never as a value.",
  }

  // 1 · the market, last 30 days.
  const ov = await deps.readItemOverview(cid, 30)
  if (!ov.ok) {
    out.market_30d = { status: "unavailable", message: "The sales read failed — say you could not read it right now; never say nothing sold." }
  } else {
    const byKind: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(ov.value.byKind) as Array<[FlowItemKind, NonNullable<ItemOverview["byKind"][FlowItemKind]>]>) {
      byKind[k] = {
        sales: v.sales,
        volume_usd: round2(v.volume_usd),
        buyers: v.buyers,
        ...(v.primary_sales ? { of_which_sold_by_the_publisher: { sales: v.primary_sales, volume_usd: round2(v.primary_volume_usd) } } : {}),
        ...(v.transfers ? { transfers_left_out: { count: v.transfers, note: "Sold for a cent or two: collectors moving items between their own wallets. NOT in sales, volume or any price." } } : {}),
        last_sale_at: v.last_sale_at,
      }
    }
    out.market_30d = {
      status: Object.keys(byKind).length ? "ok" : "no_sales_in_window",
      by_type: byKind,
      buyers: ov.value.buyers,
      last_sale_at: ov.value.lastSaleAt,
      recorded_since: "2025-12-29 (the earliest Flow history RPC reads)",
    }
  }

  // 2 · comparable Players for a rating (MFL only).
  const overallRaw = input.overall ?? input.rating
  const overall = overallRaw == null || overallRaw === "" ? null : Number(overallRaw)
  let ladder: Read<PlayerComps> | null = null
  if (slug === "mfl" && overall !== null) {
    if (!Number.isInteger(overall) || overall < 1 || overall > 99) {
      out.comparables = { status: "error", message: "overall must be a whole rating from 1 to 99." }
    } else {
      ladder = await deps.readPlayerComps(30)
      const group = groupFrom(input.position, deps.positionGroup)
      if (!ladder.ok) {
        out.comparables = { status: "unavailable", message: "The comparable-sales read failed — say so; never quote a price from memory." }
      } else {
        const v = deps.compValueFor(ladder.value.all, overall, group)
        const fresh = deps.compValueFor(ladder.value.fresh, overall, group)
        out.comparables = v
          ? {
              status: "ok",
              for: `${group ? `${group} ` : ""}Players rated ${overall}`,
              basis: v.basis === "rating_and_position" ? "same rating and position group" : "same rating, all positions (too few sales in the position group)",
              sales_last_30d: v.sales,
              middle_half_usd: [round2(v.p25_usd), round2(v.p75_usd)],
              ...(v.sales >= CLAIM_MIN_SALES ? { eight_in_ten_usd: [round2(v.p10_usd), round2(v.p90_usd)] } : { range_note: `Fewer than ${CLAIM_MIN_SALES} comparable sales: quote only the middle half, as what those sold for — not a forecast.` }),
              recently_pulled: fresh
                ? {
                    note: "Players that came out of a Pack in the last 90 days sell for more than older Players at the same rating — quote this range for a fresh pull.",
                    sales_last_30d: fresh.sales,
                    middle_half_usd: [round2(fresh.p25_usd), round2(fresh.p75_usd)],
                    ...(fresh.sales >= CLAIM_MIN_SALES ? { eight_in_ten_usd: [round2(fresh.p10_usd), round2(fresh.p90_usd)] } : {}),
                  }
                : { note: "Fewer than 3 sales of recently pulled Players at this rating — RPC has no separate price for a fresh pull." },
            }
          : { status: "no_comparable_sales", for: `${group ? `${group} ` : ""}Players rated ${overall}`, message: "Fewer than 3 comparable sales in 30 days — say RPC has no comparable sales for it; do not estimate." }
      }
    }
  } else if (slug === "ballerz" && overall !== null) {
    out.comparables = { status: "not_priced", message: "Ballerz are not priced." }
  }

  // 2a · what is listed now (MFL only). Four answers, never conflated: not read yet · read too
  // old · read failed · the census with what sits under comparables.
  if (slug === "mfl" && deps.readListingsStatus && deps.readListingBoard) {
    const page = `${pages.market}#listings`
    const st = await deps.readListingsStatus()
    if (!st.ok) {
      out.listed_now = { status: "unavailable", message: "The listings read failed — say you could not read it right now; never say nothing is listed." }
    } else if (!st.value.walkFinishedAt) {
      out.listed_now = { status: "not_read_yet", message: "RPC has not finished a read of MFL's listings — say RPC cannot tell what is listed; never say nothing is listed." }
    } else if (!st.value.walkIsRecent) {
      out.listed_now = { status: "read_too_old", last_read_at: st.value.walkFinishedAt, message: "RPC's last read of MFL's listings is too old to quote as current — say so; quote no listing." }
    } else {
      const wantRating = overall !== null && Number.isInteger(overall) && overall >= 1 && overall <= 99
      const b = await deps.readListingBoard({ minOverall: wantRating ? overall : null, maxOverall: wantRating ? overall : null, maxAge: LISTED_MAX_AGE, limit: 5 })
      out.listed_now = {
        status: "ok",
        read_at: st.value.walkFinishedAt,
        covers: "MFL Player listings made in the last 3 days (older listings are not read); a listing can sell or be taken down before RPC's next read",
        open_listings: st.value.open,
        page,
        under_comparables: !b.ok
          ? { status: "unavailable", message: "Could not read which listings sit under comparables — say so." }
          : {
              status: "ok",
              scope: `${wantRating ? `Players rated ${overall}` : "all ratings"}, age ${LISTED_MAX_AGE} and under`,
              count: b.value.matched,
              how: "Listed for less than the middle half of what Players with the same rating and position sold for in 30 days (at least 10 sales). Age is NOT in the comparison yet and older Players sell for less at the same rating — always give the age. Never call a listing a bargain, a steal or undervalued; RPC cannot buy it — link MFL's page.",
              examples: b.value.rows.map((r) => ({
                player: r.name ?? `Player #${r.player_id}`,
                rating: r.overall,
                positions: r.positions,
                age: r.age,
                recently_pulled: r.fresh,
                listed_usd: round2(r.price_usd),
                similar_sold_middle_half_usd: [round2(r.comp_p25_usd), round2(r.comp_p75_usd)],
                comparable_sales: r.comp_sales,
                rpc_page: `${deps.siteBase}/mfl/item/player/${r.player_id}`,
                mfl_page: `https://app.playmfl.com/players/${r.player_id}`,
              })),
            },
      }
    }
  }

  // 2b · Clubs by division (MFL only).
  const divRaw = input.division
  const division = divRaw == null || divRaw === "" ? null : Number(divRaw)
  if (slug === "mfl" && division !== null) {
    if (!Number.isInteger(division) || division < 1 || division > 10) {
      out.club_prices = { status: "error", message: "division must be a whole number from 1 to 10." }
    } else {
      const cl = await deps.readClubLadder(30)
      if (!cl.ok) out.club_prices = { status: "unavailable", message: "The Club-price read failed — say so; never quote a price from memory." }
      else {
        const v = deps.clubValueFor(cl.value, division)
        out.club_prices = !v
          ? { status: "no_comparable_sales", for: `Division ${division} Clubs`, message: "Fewer than 3 Division sales of $1+ in 30 days — say RPC has no comparable sales; do not estimate." }
          : v.kind === "typical"
            ? { status: "ok", kind: "typical", for: `Division ${division} Clubs`, typical_usd: round2(v.median_usd), middle_half_usd: [round2(v.p25_usd), round2(v.p75_usd)], sales_last_30d: v.sales, note: "Median of the division's sales of $1+; one Club can sell above or below it." }
            : { status: "ok", kind: "range", for: `Division ${division} Clubs`, middle_half_usd: [round2(v.p25_usd), round2(v.p75_usd)], sales_last_30d: v.sales, note: "Too few sales for a typical price — quote only the range." }
      }
    }
  }

  // 3 · a wallet.
  const walletRaw = input.wallet
  if (walletRaw != null && String(walletRaw).trim() !== "") {
    const wallet = deps.normalizeFlowAddress(walletRaw)
    if (!wallet) {
      out.wallet = { status: "error", message: "This tool needs a Flow address (0x + 16 hex characters). Ask for it — a Top Shot username does not identify MFL or BALLERZ holdings here." }
    } else {
      let h: Holdings | null = null
      try {
        h = await deps.readHoldings(wallet, slug)
      } catch {
        out.wallet = { status: "unavailable", wallet, message: "Reading this wallet from Flow failed — say you could not read it right now; NEVER say it holds nothing." }
      }
      if (h) {
        const w: Record<string, unknown> = {
          status: "ok",
          wallet,
          counts: h.counts,
          ...(h.capped ? { capped: "the wallet holds more than RPC reads in one go; counts are a floor" } : {}),
          ...(h.unread ? { items_whose_traits_could_not_be_read: h.unread } : {}),
          binder: `${pages.binder}?wallet=${wallet}`,
        }
        if (slug === "mfl" && deps.readMflSquadRank && (h.counts.player ?? 0) > 0) {
          const sr = await deps.readMflSquadRank(wallet, h.counts.player ?? 0)
          w.squad_rank = !sr.ok
            ? { status: "unavailable", message: "The rank read failed — give the counts; state no rank." }
            : sr.value.rank === null || sr.value.of === null
              ? { status: "not_ranked", message: "RPC does not rank this wallet (it is not a collector's account RPC can vouch for, or squads have not been counted yet). State no rank." }
              : { status: "ok", rank_by_players_held: sr.value.rank, of_squads_rpc_found: sr.value.of, counted_at: sr.value.countedAt, rule: "Say 'of the squads RPC has found' — RPC counts only wallets it knows, not every MFL holder." }
        }
        if (slug === "mfl") {
          if (!ladder) ladder = await deps.readPlayerComps(30)
          const freshIds = await deps.readFreshPlayers(h.items.filter((it) => it.kind === "player").map((it) => Number(it.nft_id)))
          if (!ladder.ok || !freshIds.ok) {
            w.squad_estimate = { status: "unavailable", message: "Comparable sales could not be read — give the counts, no value." }
          } else {
            let sum = 0
            let priced = 0
            let players = 0
            for (const it of h.items) {
              if (it.kind !== "player") continue
              players++
              const v = it.read ? deps.compValueForPlayer(ladder.value, it.overall, deps.positionGroup(it.positions), freshIds.value.has(Number(it.nft_id)), Number.isInteger(Number((it.traits as Record<string, unknown> | null)?.ageAtMint)) ? Number((it.traits as Record<string, unknown>).ageAtMint) : null) : null
              if (v) {
                sum += v.mean_usd
                priced++
              }
            }
            w.squad_estimate = {
              status: priced ? "ok" : "none_priced",
              value_usd: priced ? round2(sum) : null,
              players_priced: priced,
              players_held: players,
              how: "Sum of the average recent sale of Players with the same rating and position (Players pulled from a Pack in the last 90 days are compared only with other recent pulls, which sell for more). An estimate, not an offer: one Player can sell well above or below it. Clubs and Packs are not counted.",
            }
          }
        }
        out.wallet = w
      }
    }
  }

  // 3b · MFL: the biggest squads RPC found (2026-12-06).
  if (slug === "mfl" && deps.readMflSquadBoard) {
    const sb = await deps.readMflSquadBoard(10)
    out.squads = !sb.ok
      ? { status: "unavailable", message: "The squad read failed — say so; never say nobody holds MFL." }
      : !sb.value.newestCheck
        ? { status: "not_counted_yet", message: "RPC has not counted MFL squads yet — say so; name no squad." }
        : {
            status: "ok",
            counted_at: sb.value.newestCheck,
            wallets_holding: sb.value.holders,
            players_found: sb.value.players,
            clubs_found: sb.value.clubs,
            packs_found: sb.value.packs,
            ...(sb.value.systemPlayers > 0 ? { players_in_mfls_own_accounts: sb.value.systemPlayers } : {}),
            ...(sb.value.unrankedPlayers > 0 ? { players_in_accounts_rpc_cannot_identify: sb.value.unrankedPlayers } : {}),
            biggest_squads: sb.value.top.map((t) => ({ collector: t.username ? `@${t.username}` : t.address, players: t.players, clubs: t.clubs, packs: t.packs, ...(t.top11Avg !== null ? { best_11_average_rating: t.top11Avg } : {}), ...(t.bestOverall !== null ? { best_player_rating: t.bestOverall } : {}), binder: `${pages.binder}?wallet=${t.address}` })),
            ...(sb.value.strongest.length > 0 ? { strongest_squads_by_best_11_average_rating: sb.value.strongest.slice(0, 10).map((t) => ({ collector: t.username ? `@${t.username}` : t.address, best_11_average_rating: t.top11Avg, best_player_rating: t.bestOverall, players_rated_85_plus: t.rated85Plus, players: t.players, binder: `${pages.binder}?wallet=${t.address}` })) } : {}),
            page: `${deps.siteBase}/mfl/overview#squads`,
            rule: "RPC counts every Flow wallet it has seen once a day. Wallets it has never seen are NOT counted, so say 'the biggest squad RPC has found' and 'among wallets RPC knows' — never 'the biggest squad' or 'all holders' without that qualifier. Counts are how many items a wallet holds, not their value.",
          }
  }

  // 3c · MFL: what is still waiting to be pulled (2026-12-06).
  if (slug === "mfl" && deps.readMflUnpulledPool) {
    const up = await deps.readMflUnpulledPool()
    out.waiting_to_be_pulled = !up.ok
      ? { status: "unavailable", message: "The read failed — say so; never say nothing is left to pull." }
      : !up.value
        ? { status: "not_counted_yet", message: "RPC has not counted MFL's distribution account yet — say so; give no number." }
        : {
            status: "ok",
            checked_at: up.value.checkedAt,
            players_in_mfls_distribution_account: up.value.players,
            by_rating: Object.fromEntries(up.value.bands.map((b) => [b.label, b.players])),
            ...(up.value.unread > 0 ? { players_whose_rating_rpc_has_not_read: up.value.unread } : {}),
            highest_rated_waiting: up.value.best.slice(0, 5).map((b) => ({ name: b.name ?? `Player #${b.nft_id}`, rating: b.overall, positions: b.positions, page: `${deps.siteBase}/mfl/item/player/${b.nft_id}` })),
            page: `${deps.siteBase}/mfl/market?view=packs#unpulled`,
            rule: "This is what MFL's distribution account holds — the account every Pack's Players come from. RPC does NOT know which Pack type draws which Player, or whether every Player there will ever be put in a Pack, so never state a Pack's odds or say a Pack 'can' or 'will' contain a Player; give the counts and say that.",
          }
  }

  // 3d · MFL: ratings that rose (2026-12-06).
  if (slug === "mfl" && deps.readMflRatingRisers) {
    const rr = await deps.readMflRatingRisers(8, 10)
    out.rating_risers = !rr.ok
      ? { status: "unavailable", message: "The read failed — say so; never say no rating changed." }
      : !rr.value.windowFrom || rr.value.rows.length === 0
        ? { status: "none_recorded", message: "RPC has recorded no rating change in the last week — say that; it is not a claim that none happened." }
        : {
            status: "ok",
            between: [rr.value.windowFrom, rr.value.windowTo],
            players_whose_rating_rose: rr.value.playersRisen,
            players_whose_rating_fell: rr.value.playersFallen,
            biggest_rises: rr.value.rows.map((r) => ({ name: r.name ?? `Player #${r.player_id}`, positions: r.positions, was: r.oldOverall, now: r.newOverall, page: `${deps.siteBase}/mfl/item/player/${r.player_id}` })),
            page: `${deps.siteBase}/mfl/overview#risers`,
            rule: "Ratings are MFL's own, read from the chain; RPC re-reads every Player over seven days. Give the dates. Do not predict a rating or a price from a rise.",
          }
  }

  // 3e · MFL: the last two weeks day by day (2026-12-11).
  if (slug === "mfl" && deps.readMflDailyActivity) {
    const da = await deps.readMflDailyActivity(14)
    if (!da.ok) {
      out.day_by_day = { status: "unavailable", message: "The read failed — say so; never describe a day as quiet or give a weekly total from it." }
    } else {
      const total = (r: MflDailyRow) => Math.round((r.player_usd + r.club_usd + r.pack_resale_usd + r.pack_primary_usd) * 100) / 100
      const sumUsd = (rs: MflDailyRow[]) => Math.round(rs.reduce((a, r) => a + total(r), 0) * 100) / 100
      const rows = da.value
      const last7 = rows.slice(-7), prev7 = rows.slice(0, rows.length - 7)
      out.day_by_day = {
        status: "ok",
        timezone: "America/Los_Angeles",
        days: rows.map((r) => ({ day: r.day, sold_usd: total(r), players_usd: r.player_usd, clubs_usd: r.club_usd, packs_resold_usd: r.pack_resale_usd, packs_sold_by_mfl_usd: r.pack_primary_usd, sales: r.sales, buyers: r.buyers, packs_opened: r.openings })),
        last_7_days_sold_usd: sumUsd(last7),
        previous_7_days_sold_usd: sumUsd(prev7),
        last_7_days_packs_opened: last7.reduce((a, r) => a + r.openings, 0),
        previous_7_days_packs_opened: prev7.reduce((a, r) => a + r.openings, 0),
        page: `${deps.siteBase}/mfl/overview#daily`,
        rule: "Pacific-time days; the last day is today and still running, so never call it slow. One-cent wallet-to-wallet transfers are left out. A day with 0 sales is a real zero. Describe what happened; do not predict where volume or prices go next.",
      }
    }
  }

  // 3f · MFL: the Packs MFL itself sold in the last 30 days, by type (2026-12-11).
  if (slug === "mfl" && deps.readMflPackDrops) {
    const pd = await deps.readMflPackDrops(30)
    if (!pd.ok) {
      out.packs_sold_by_mfl = { status: "unavailable", message: "The read failed — say so; never say MFL sold no Packs." }
    } else {
      out.packs_sold_by_mfl = {
        status: "ok",
        days: 30,
        types: pd.value.map((r) => ({ name: r.name ?? (r.templateId !== null ? `Pack type ${r.templateId}` : "Pack type not read"), sold: r.sold, sold_usd: r.usd, middle_price_usd: r.medianUsd, buyers: r.buyers, already_opened: r.opened, first_sold_at: r.firstSoldAt, last_sold_at: r.lastSoldAt })),
        page: `${deps.siteBase}/mfl/market?view=packs#pack-drops`,
        rule: "These are MFL's own primary sales (the price MFL charged), not resales and not a Pack's value. middle_price_usd is the median price paid. Say whether a type is still selling only from last_sold_at; never state odds, what a Pack will pull, or whether it is worth buying.",
      }
    }
  }

  // 3g · MFL: one Player by id — is it listed, and what else of its rating + group is (2026-12-11).
  const playerIdRaw = input.playerId ?? input.player_id
  if (slug === "mfl" && playerIdRaw != null && String(playerIdRaw).trim() !== "" && deps.readMflSimilarListings) {
    const pid = Number(String(playerIdRaw).replace(/^#/, ""))
    if (!Number.isInteger(pid) || pid < 1) {
      out.player_listings = { status: "error", message: "playerId must be a whole MFL Player id (the number in the Player's RPC or MFL page address)." }
    } else {
      const sl = await deps.readMflSimilarListings(pid, 8)
      if (!sl.ok) out.player_listings = { status: "unavailable", message: "The listings read failed — say so; never say the Player or anything like it is not listed." }
      else if (sl.value === null) out.player_listings = { status: "read_too_old", message: "RPC has not read MFL's listings in the last 30 hours — say RPC cannot tell what is listed; quote no listing." }
      else {
        const self = sl.value.rows.find((r) => r.isThisPlayer)
        out.player_listings = {
          status: "ok",
          read_at: sl.value.walkFinishedAt,
          covers: "Listings created in the 3 days before RPC's last read of MFL's market; Players sold since are left out. Older listings are not in it, so 'not listed' means not among those.",
          this_player_listed_usd: self ? round2(self.priceUsd) : null,
          others_in_group: Math.max(0, sl.value.openInGroup - (self ? 1 : 0)),
          cheapest_others: sl.value.rows.filter((r) => !r.isThisPlayer).map((r) => ({ player: r.name ?? `Player #${r.playerId}`, rating: r.overall, positions: r.positions, age: r.age, listed_usd: round2(r.priceUsd), rpc_page: `${deps.siteBase}/mfl/item/player/${r.playerId}` })),
          page: `${deps.siteBase}/mfl/item/player/${pid}`,
          rule: "Same rating and position group only. Always give each Player's age (age moves price a lot). Never call a listing a bargain; RPC cannot buy it.",
        }
      }
    }
  }

  // 3h · MFL: one Club by id — who holds it (2026-12-11).
  const clubIdRaw = input.clubId ?? input.club_id
  if (slug === "mfl" && clubIdRaw != null && String(clubIdRaw).trim() !== "" && deps.readMflClubOwner) {
    const cidNum = Number(String(clubIdRaw).replace(/^#/, ""))
    if (!Number.isInteger(cidNum) || cidNum < 1) {
      out.club_owner = { status: "error", message: "clubId must be a whole MFL Club id." }
    } else {
      const co = await deps.readMflClubOwner(cidNum)
      if (!co.ok) out.club_owner = { status: "unavailable", message: "The owner read failed — say so; never say nobody owns the Club." }
      else if (co.value === null) out.club_owner = { status: "not_found", message: "RPC has not found this Club in a wallet it knows — say exactly that, not that nobody owns it." }
      else {
        const o = co.value
        out.club_owner = {
          status: "ok",
          holder: o.kind === "collector" ? (o.username ? `@${o.username}` : o.address) : o.kind === "mfl" ? "MFL's own account" : `an account RPC cannot identify as a collector's (${o.address})`,
          as_of: o.checkedAt,
          as_of_source: o.source === "sale" ? "the sale that moved it after RPC's last check" : "RPC's last check of the wallet",
          wallet_counted: o.counted,
          wallet_players: o.players,
          wallet_clubs: o.clubs,
          wallet_best_11_average: o.best.length >= 11 ? o.top11Avg : null,
          wallet_rated_85_plus: o.rated85Plus,
          wallet_best_players: o.best.slice(0, 5).map((b) => ({ player: b.name ?? `Player #${b.nft_id}`, rating: b.overall, positions: b.positions })),
          page: `${deps.siteBase}/mfl/item/club/${cidNum}`,
          rule: "These are the OWNER WALLET's Players — MFL puts Players in Clubs inside the game, so never call them the Club's squad or lineup. Refer to the owner by username when there is one.",
        }
      }
    }
  }

  // 4 · BALLERZ: one Baller by its number, and who holds Ballerz (2026-12-06).
  if (slug === "ballerz") {
    const numRaw = input.ballerNumber ?? input.baller_number
    if (numRaw != null && String(numRaw).trim() !== "" && deps.readBallerz && deps.readBallerProfile) {
      const n = Number(String(numRaw).replace(/^#/, ""))
      if (!Number.isInteger(n) || n < 1) {
        out.baller = { status: "error", message: "ballerNumber must be a whole Baller number, like 1769." }
      } else {
        const list = await deps.readBallerz({ number: n, limit: 5 })
        if (!list.ok) out.baller = { status: "unavailable", message: "The catalog read failed — say you could not read it right now; never say the Baller does not exist." }
        else if (list.value.rows.length === 0) out.baller = { status: "no_such_baller", message: `No minted Baller has the number ${n}.` }
        else {
          const gear = deps.readSneakerzGearGroups ? await deps.readSneakerzGearGroups() : null
          const found: Array<Record<string, unknown>> = []
          for (const b of list.value.rows) {
            const p = await deps.readBallerProfile(b.template_id)
            const base = {
              name: `Baller #${b.baller_number}`,
              ...(b.set_id !== 2 ? { note: `Minted in Gaia set ${b.set_id}, which re-uses numbers from the main set.` } : {}),
              team: b.team, role: b.role, body: b.body, hair: b.hair, ...(b.face ? { face: b.face } : {}), accessories: b.accessories,
              ...(gear?.ok ? (() => { const best = bestSneakerz(b, gear.value); return best ? { best_sneakerz: { would_add_most_in_streetball: best.picks.map((x) => ({ sneaker: x.number, rarity: x.rarity, adds: boostLine(x.boost), skill_points: x.gain, page: `${deps.siteBase}${sneakerHref(x.templateId)}` })), of_all_sneakerz: best.total, as_good_as_the_first: best.sameAsTop, note: "Among every Sneaker minted, not the ones this holder owns." } } : {} })() : {}),
              ratings: { overall: b.overall, shooting: b.shooting, playmaking: b.playmaking, defense: b.defense, dunks: b.dunks },
              // 2026-12-11: trait rarity (rank 1 = rarest of all minted Ballerz; ratings are not part of it).
              ...(b.rarity_rank != null ? { rarity: { rank: b.rarity_rank, of_minted: "all minted Ballerz", method: "how few Ballerz share each trait and each accessory, added up; ratings excluded" } } : {}),
              // 2026-12-11: the daily Streetball Shootout's expected rack, barefoot (the contract's shot chances).
              ...(shootoutExpected(b) !== null ? { streetball_shootout: { expected_points_per_rack: shootoutExpected(b), game_max: 14.87, note: "Expected value of one rack without a Sneaker, from the game's shot chances; a Sneaker can add to it." } } : {}),
              page: `${deps.siteBase}/ballerz/item/baller/t${b.template_id}`,
              official_page: b.baller_number != null ? `https://ballerz.com/ballerz/${b.baller_number}` : null,
            }
            if (!p.ok || !p.value) {
              found.push({ ...base, details: { status: "unavailable", message: "Ranks, holder and sales could not be read — give the traits above, nothing else." } })
              continue
            }
            const v = p.value
            found.push({
              ...base,
              ranks_among_all_ballerz: { of: v.total, ...v.ranks },
              rank_on_team: { rank: v.team_rank, of: v.counts.team },
              ballerz_sharing_each_trait: v.counts,
              holder: v.nft === null
                ? { status: "not_located", message: "RPC has not found this Baller in a wallet it knows. Say so; do not guess a holder." }
                : v.nft.holder_address === null && v.nft.holder_checked_at === null
                  ? { status: "not_located", message: "RPC knows its NFT id (it was once bridged to Flow EVM and brought back) but has not found the Flow wallet holding it. Do not guess a holder." }
                : v.nft.holder_address === null
                  ? { status: "moved", message: "It left the wallet RPC last found it in and has not been found since." }
                  : /^0x[0-9a-f]{40}$/i.test(v.nft.holder_address)
                    ? { status: "on_flow_evm", evm_wallet: v.nft.holder_address, checked_at: v.nft.holder_checked_at, message: "Bridged to Flow EVM, where it can be listed on OpenSea. RPC has no binder page for an EVM wallet; do not offer one." }
                  : v.nft.label
                    ? { status: "system_wallet", wallet_is: v.nft.label, wallet: v.nft.holder_address, checked_at: v.nft.holder_checked_at, message: "Not a collector's wallet — say whose it is; do not call it the holder or a collector." }
                  : { status: "located", username: v.nft.username, wallet: v.nft.holder_address, checked_at: v.nft.holder_checked_at, binder: `${pages.binder}?wallet=${v.nft.holder_address}` },
              recorded_sales: v.nft === null
                ? { status: "unknown", message: "Sales are recorded by NFT and RPC does not know this Baller's NFT yet." }
                : { status: "ok", sales_since_2025_12_29: v.sales.n, last_sale_usd: v.sales.last_price_usd, last_sale_at: v.sales.last_sold_at, note: "A past sale, not a value. Ballerz are not priced." },
            })
          }
          out.baller = { status: "ok", ballerz: found }
        }
      }
    }
    // 5 · Sneakerz (2026-12-11): the BALLERZ Sneakerz series, Gaia set 7. Asked for by number, or
    // with sneakerz: true for the census. Not priced, like Ballerz.
    const snRaw = input.sneakerNumber ?? input.sneaker_number
    const wantSneakerz = (snRaw != null && String(snRaw).trim() !== "") || input.sneakerz === true || input.sneakerz === "true"
    if (wantSneakerz && snRaw != null && String(snRaw).trim() !== "" && deps.readSneakerz && deps.readSneakerProfile) {
      const n = Number(snRaw)
      if (!Number.isInteger(n) || n < 1) {
        out.sneaker = { status: "error", message: "sneakerNumber must be a whole Sneaker number, like 20678." }
      } else {
        const list = await deps.readSneakerz({ number: n, limit: 5 })
        if (!list.ok) out.sneaker = { status: "unavailable", message: "The Sneakerz catalog read failed — say you could not read it right now; never say the Sneaker does not exist." }
        else if (list.value.rows.length === 0) out.sneaker = { status: "no_such_sneaker", message: `No Sneaker has the number ${n}.` }
        else {
          const found: Array<Record<string, unknown>> = []
          for (const sn of list.value.rows) {
            const base: Record<string, unknown> = {
              name: `Sneaker #${sn.sneaker_number ?? n}`,
              rarity: sn.rarity, design: sn.design, style: sn.style, enhancement: sn.enhancement, accessory: sn.accessory, background: sn.background,
              team_colorway: sn.team, jump: sn.jump, drip_factor: sn.dripfactor,
              ...(sn.rarity_rank != null ? { trait_rarity: { rank: sn.rarity_rank, of_minted: "all minted Sneakerz", method: "how few Sneakerz share each trait, added up; jump excluded" } } : {}),
              // 2026-12-11: what it adds in Streetball, from the contract's own gearBoost / teamMatch.
              streetball_gear: { adds: boostLine(gearBoost(sn)) || "nothing", ...(sn.team ? { team_match: `+1 playmaking and +1 defense more on a ${sn.team} Baller` } : {}), source: "the Streetball contract's rules; the game caps each skill at its maximum" },
              page: `${deps.siteBase}/ballerz/item/sneaker/t${sn.template_id}`,
              official_page: sn.sneaker_number != null ? `https://ballerz.com/sneakerz/${sn.sneaker_number}` : null,
            }
            const p = await deps.readSneakerProfile(sn.template_id)
            if (!p.ok || !p.value) {
              found.push({ ...base, details: { status: "unavailable", message: "Ranks and holder could not be read — give the traits above, nothing else." } })
              continue
            }
            const v = p.value
            found.push({
              ...base,
              jump_rank: { rank: v.jump_rank, of: v.total, note: "1 = the highest jump of all Sneakerz" },
              sneakerz_sharing_each_trait: v.counts,
              holder: v.nft === null
                ? { status: "not_located", message: "RPC has not found this Sneaker in a wallet it knows. Say so; do not guess a holder." }
                : v.nft.holder_address === null
                  ? { status: "not_located", message: "RPC has not found the Flow wallet holding it now. Do not guess a holder." }
                  : /^0x[0-9a-f]{40}$/i.test(v.nft.holder_address)
                    ? { status: "on_flow_evm", evm_wallet: v.nft.holder_address, checked_at: v.nft.holder_checked_at, message: "Bridged to Flow EVM. RPC has no binder page for an EVM wallet; do not offer one." }
                  : v.nft.label
                    ? { status: "system_wallet", wallet_is: v.nft.label, wallet: v.nft.holder_address, checked_at: v.nft.holder_checked_at, message: "Not a collector's wallet — say whose it is." }
                  : { status: "located", username: v.nft.username, wallet: v.nft.holder_address, checked_at: v.nft.holder_checked_at, binder: `${pages.binder}?wallet=${v.nft.holder_address}` },
              recorded_sales: v.nft === null || v.sales === null
                ? { status: "unknown", message: "Sales are recorded by NFT and RPC does not know this Sneaker's NFT yet." }
                : { status: "ok", sales_since_2025_12_29: v.sales.n, last_sale_usd: v.sales.last_price_usd, last_sale_at: v.sales.last_sold_at, last_venue: v.sales.last_venue, note: "A past sale, not a value. Sneakerz are not priced." },
            })
          }
          out.sneaker = { status: "ok", sneakerz: found, rule: "Sneakerz are not priced. Never state a value." }
        }
      }
    }
    if (wantSneakerz && deps.readSneakerzSummary) {
      const ss = await deps.readSneakerzSummary(10)
      out.sneakerz = !ss.ok
        ? { status: "unavailable", message: "The Sneakerz holder read failed — say so; never say nobody holds Sneakerz." }
        : {
            status: "ok",
            sneakerz_minted: ss.value.total,
            sneakerz_located: ss.value.located,
            wallets_holding: ss.value.holders,
            ...(ss.value.system_held > 0 ? { held_by_the_project_wallet: ss.value.system_held } : {}),
            ...(ss.value.evm_held > 0 ? { bridged_to_flow_evm: { sneakerz: ss.value.evm_held, evm_wallets: ss.value.evm_wallets, note: "Not in located or the holder ranking. OpenSea lists these." } } : {}),
            by_rarity: ss.value.by_rarity,
            top_holders: ss.value.top.map((t) => ({ collector: t.username ? `@${t.username}` : t.holder_address, sneakerz: t.sneakerz, iconic: t.iconic, legendary: t.legendary, team_colorways: t.team_colorways, binder: `${pages.binder}?wallet=${t.holder_address}` })),
            catalog: `${pages.market}?kind=sneaker`,
            rule: "RPC checks every Flow wallet it has seen once a day. Say 'RPC has found N of M' and 'among wallets RPC knows' — never 'all holders' without that qualifier. Sneakerz are not priced.",
          }
    }
    // 6 · Stats, traits and teams (2026-12-24), from the same board as the Teams and Traits tabs.
    // Two Ballerz head to head (2026-12-24): the odds the /ballerz/market?kind=versus page shows, barefoot.
    if (Array.isArray(input.compareBallerNumbers) && deps.readBallerz) {
      const nums = input.compareBallerNumbers.map(Number)
      if (nums.length !== 2 || nums.some((n) => !Number.isInteger(n) || n < 0) || nums[0] === nums[1]) {
        out.head_to_head = { status: "error", message: "compareBallerNumbers needs two different whole Baller numbers." }
      } else {
        const reads = await Promise.all(nums.map((n) => deps.readBallerz!({ number: n, limit: 12 })))
        // The main set (Gaia set 2) first, as the page does: 127 numbers belong to more than one Baller.
        const picks = reads.map((r) => (r.ok ? [...r.value.rows].sort((x, y) => Number(y.set_id === 2) - Number(x.set_id === 2) || x.template_id - y.template_id)[0] ?? null : null))
        const missing = nums.filter((_, i) => reads[i].ok && picks[i] === null)
        if (reads.some((r) => !r.ok)) out.head_to_head = { status: "unavailable", message: "The BALLERZ catalog read failed — say you could not compare them right now." }
        else if (missing.length > 0) out.head_to_head = { status: "no_such_baller", message: `No minted Baller has the number ${missing.join(" or ")}.` }
        else {
          const [a, b] = picks as [BallerRow, BallerRow]
          const horse = horseOdds(a, b), rumble = rumbleOdds(a, b)
          const side = (x: BallerRow) => ({ name: `Baller #${x.baller_number}`, team: x.team, overall: x.overall, shooting: x.shooting, playmaking: x.playmaking, defense: x.defense, dunks: x.dunks, rarity_rank: x.rarity_rank, page: `${deps.siteBase}/ballerz/item/baller/t${x.template_id}` })
          const won = (p: number) => ({ [`baller_${nums[0]}_wins`]: pctLabel(p), [`baller_${nums[1]}_wins`]: pctLabel(1 - p) })
          out.head_to_head = {
            status: "ok", ballerz: [side(a), side(b)],
            horse: horse ? { ...won(horse.chanceA), best_shots: { [`baller_${nums[0]}`]: horse.callA, [`baller_${nums[1]}`]: horse.callB } } : "unavailable",
            rumble: rumble !== null ? won(rumble) : "unavailable",
            page: `${deps.siteBase}${versusHref(a.template_id, b.template_id)}`,
            rule: "Chances from the Streetball contracts' own rules, no Sneakerz. An edge, not a forecast of one game, and not a price.",
          }
        }
      }
    }
    const traitRaw = typeof input.ballerzTrait === "string" ? input.ballerzTrait.trim() : ""
    const teamRaw = typeof input.ballerzTeam === "string" ? input.ballerzTeam.trim() : ""
    if ((input.ballerzTraits === true || traitRaw !== "" || teamRaw !== "") && deps.readBallerzTraitBoard) {
      const board = await deps.readBallerzTraitBoard()
      const failed = { status: "unavailable", message: "The read failed — say you could not read it right now; never say the trait or team does not exist." }
      const look = (t: TraitLine) => ({ trait: t.trait, value: t.value, ballerz_with_it: t.n, share_pct: board.ok ? round2((t.n / board.value.total) * 100) : null, average_overall: t.overall, page: `${deps.siteBase}${traitHref(t.trait, t.value)}` })
      if (input.ballerzTraits === true || traitRaw !== "") {
        if (!board.ok) out.traits = failed
        else {
          const hits = traitRaw === "" ? [] : board.value.traits.filter((t) => t.trait !== "team" && t.value.toLowerCase() === traitRaw.toLowerCase())
          const near = traitRaw === "" || hits.length > 0 ? [] : board.value.traits.filter((t) => t.trait !== "team" && textIncludes(t.value, traitRaw)).slice(0, 8)
          out.traits = {
            status: "ok",
            ballerz_minted: board.value.total,
            what_a_good_rating_is: Object.fromEntries(Object.entries(board.value.ratings).map(([k, r]) => [k, { middle: r.p50, top_10_pct: r.p90, top_1_pct: r.p99, rated_90_or_more: r.n90 }])),
            ...(traitRaw !== "" ? { asked: hits.length > 0 ? hits.map(look) : { status: "no_exact_match", close: near.map(look) } } : {}),
            rarest: Object.fromEntries((["body", "hair", "face", "accessory"] as const).map((t) => [t, traitLines(board.value, t).slice(0, 5).map(look)])),
            page: `${deps.siteBase}/ballerz/traits`,
            rule: "Looks barely move ratings: quote average_overall as an average, never as a boost a look gives. Rarity is not a price; Ballerz are not priced.",
          }
        }
      }
      if (teamRaw !== "") {
        if (!board.ok) out.team = failed
        else {
          const teams = teamRanking(board.value)
          const sb = deps.readStreetballSummary ? await deps.readStreetballSummary() : null
          const season = sb?.ok ? sb.value.season : null
          const q = teamRaw.toLowerCase()
          const line = (t: TraitLine) => ({ team: t.value, rank_by_average_overall: teams.findIndex((x) => x.value === t.value) + 1, of_teams: teams.length, ballerz: t.n, average: { overall: t.overall, shooting: t.shooting, playmaking: t.playmaking, defense: t.defense, dunks: t.dunks }, best_baller: t.bestNumber !== null ? { number: t.bestNumber, overall: t.best } : null, page: `${deps.siteBase}${ballerzTeamHref(t.value)}` })
          const champions = season ? season.champions.map((c) => ({ season: c.season + 1, team: c.team })) : null
          if (q === "all") out.team = { status: "ok", top_by_rating: teams.slice(0, 10).map(line), streetball_champions: champions ?? "unavailable", page: `${deps.siteBase}/ballerz/teams` }
          else {
            const hits = teams.filter((t) => t.value.toLowerCase() === q)
            const found = hits.length > 0 ? hits : teams.filter((t) => textIncludes(t.value, teamRaw)).slice(0, 4)
            out.team = found.length === 0
              ? { status: "no_such_team", message: `No BALLERZ team matches "${teamRaw}".` }
              : { status: "ok", teams: found.map((t) => ({ ...line(t), streetball_seasons: season ? seasonLinesForTeam(season, t.value).map((l) => ({ season: l.season + 1, wins: l.wins, losses: l.losses, points: l.points, season_over: l.season < season.current, champions: season.champions.some((c) => c.season === l.season && c.team === t.value) })) : "unavailable" })), note: "A Streetball win or loss is counted once per Baller that played, three a side." }
          }
        }
      }
    }
    if (deps.readBallerzHolderBoard) {
      const hb = await deps.readBallerzHolderBoard(10)
      out.holders = !hb.ok
        ? { status: "unavailable", message: "The holder read failed — say so; never say nobody holds Ballerz." }
        : {
            status: "ok",
            ballerz_minted: hb.value.total,
            ballerz_located: hb.value.located,
            wallets_holding: hb.value.holders,
            ...(hb.value.system_held > 0 ? { held_by_the_project_wallet: hb.value.system_held } : {}),
            ...(hb.value.evm_held > 0 ? { bridged_to_flow_evm: { ballerz: hb.value.evm_held, evm_wallets: hb.value.evm_wallets, note: "Not in located or the holder ranking. OpenSea lists these." } } : {}),
            top_holders: hb.value.top.map((t) => ({ collector: t.username ? `@${t.username}` : t.holder_address, ballerz: t.ballerz, teams: t.teams, best_overall: t.best_overall, binder: `${pages.binder}?wallet=${t.holder_address}` })),
            rule: "RPC checks every Flow wallet it has seen once a day. Ballerz in wallets it has never seen are NOT counted, so say 'RPC has found N of M' and 'among wallets RPC knows' — never 'the top holder' or 'all holders' without that qualifier.",
          }
    }
  }
  return out
}

// ⛔ SUBSTITUTION GUARD, item grain (2026-11-28). MFL and BALLERZ have no editions, so an edition tool
// asked about them (named, or by default on an MFL / BALLERZ page) would answer with another
// collection's rows, or an empty read rendered as "nothing". Refuse — no rows, no subject name — and
// point at get_item_collection. Only collection-free tools pass. A NEW tool is refused by default.
export const ITEM_GRAIN_SAFE_TOOLS = new Set([
  "get_item_collection", "log_bug", "log_feature_request", "log_feedback", "get_my_feedback_status", "escalate_to_human", "explain_ui_field",
]);
export function itemGrainRefusal(toolName: string, toolInput: unknown, pageCollectionId: string | null | undefined): string | null {
  if (ITEM_GRAIN_SAFE_TOOLS.has(toolName)) return null;
  const named = toolInput && typeof toolInput === "object" ? (toolInput as Record<string, unknown>).collectionId : undefined;
  const subject = named != null && String(named).trim() !== "" ? named : pageCollectionId;
  if (!itemCollectionSlug(subject)) return null;
  return JSON.stringify({
    status: "item_grain_collection",
    message: "MFL and BALLERZ are one-of-a-kind collections this tool does not cover. Call get_item_collection for them. For a question about another collection, call this tool again with that collection's collectionId.",
  });
}
