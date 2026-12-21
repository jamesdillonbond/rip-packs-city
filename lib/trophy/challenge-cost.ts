// lib/trophy/challenge-cost.ts
//
// "What's still needed and what it costs" on the live challenge banner (2026-12-20, Trevor picked all four
// usage-backed feature ideas; this is idea 3 — the banner is the most-clicked prompt on the site, 31 clicks
// by 14 people). Signed out, the banner shows what the cheapest full set costs; signed in, what the collector
// still needs beyond what they already hold, and what that costs.
//
// The plan mirrors /api/topshot/challenge-plan (get_challenge_plan): every unfilled slot is priced at the
// cheapest eligible listing, and the total is the sum. Here a slot is "any piece of the challenge's player",
// and a challenge with a team_minimum (Blazers Legends: 3 of 6 from his Blazers years) needs its team slots
// priced from team pieces only.
//
// ⚠ ONE LISTING PER EDITION. edition_offers carries the edition's LOWEST ask only, so the plan never prices
// two slots from one edition's single listing — the total is what you can actually buy today, never a
// figure that needs the same $0.19 listing twice.
// ⚠ ONLY ASKS SEEN IN THE LAST 7 DAYS (low_ask_confirmed_at — a CHECK time, never updated_at, which is a
// change time: lib/asks/edition-live-ask.ts uses the same 7-day rule). An unconfirmed ask is left out.
// ⚠ TOP SHOT ONLY. Panini cards count toward the challenge but carry no per-edition ask we re-confirm, so
// the price is "with Top Shot Moments". When fewer priced listings exist than slots to fill, `short` says
// how many could not be priced — the banner then says so instead of showing a partial total as the price.
// ⚠ A FAILED READ IS NOT A PRICE: every loader returns ok:false on any error and the banner shows no cost.

import { PANINI_COLLECTION_ID } from "@/lib/trophy/slab-href"
import { TOP_SHOT_COLLECTION_ID } from "@/lib/trade-room/holdings"
import { normalizeName, pieceOnTeam, type ChallengeRules, type TeamMinimum } from "@/lib/trophy/challenge-rules"
import { provablyHeld, type FillCandidateRow } from "@/lib/trophy/fill-case"

export const CHALLENGE_SLOTS = 6
export const ASK_CONFIRMED_WITHIN_DAYS = 7
const CANONICAL_TS = /^[0-9]+:[0-9]+(::[0-9]+)?$/
const CHUNK = 400

export interface PricedListing {
  editionKey: string
  askUsd: number
  onTeam: boolean
  /** The NFT behind the low ask — a collector is never told to buy a Moment they already own. */
  nftId: string | null
}

export interface CostPlan {
  /** Slots still to fill. 0 = the collector already holds enough to finish. */
  need: number
  /** Of `need`, how many must come from the team (0 without a team rule). */
  teamNeed: number
  /** Sum of the cheapest priced listings for the slots that could be priced; null when none needed pricing. */
  costUsd: number | null
  /** Slots that could not be priced (no confirmed listing left). > 0 means `costUsd` is NOT the full price. */
  short: number
}

/**
 * PURE. Owned counts → how many slots remain, how many of those must be team pieces, and the cheapest
 * way to buy them from `listings` (one per edition). A team piece fills any slot; an off-team piece only
 * fills the 6 - team.count open slots.
 */
export function planChallengeCost(input: {
  team: Pick<TeamMinimum, "count"> | null
  teamOwned: number
  offTeamOwned: number
  listings: readonly PricedListing[]
}): CostPlan {
  const tmCount = input.team ? input.team.count : 0
  const teamOwned = Math.max(0, input.teamOwned)
  const offUsable = Math.min(Math.max(0, input.offTeamOwned), CHALLENGE_SLOTS - tmCount)
  const have = Math.min(CHALLENGE_SLOTS, teamOwned + offUsable)
  const need = CHALLENGE_SLOTS - have
  const teamNeed = Math.min(need, Math.max(0, tmCount - teamOwned))
  if (need === 0) return { need: 0, teamNeed: 0, costUsd: null, short: 0 }

  const byAsk = [...input.listings]
    .filter((l) => Number.isFinite(l.askUsd) && l.askUsd > 0)
    .sort((a, b) => a.askUsd - b.askUsd || a.editionKey.localeCompare(b.editionKey))
  const used = new Set<string>()
  let cost = 0
  let priced = 0
  // Team slots first, from team listings only; then the rest from whatever is cheapest.
  for (const l of byAsk) {
    if (priced >= teamNeed) break
    if (!l.onTeam || used.has(l.editionKey)) continue
    used.add(l.editionKey)
    cost += l.askUsd
    priced += 1
  }
  const teamShort = teamNeed - priced
  // An unpriceable team slot still has to be filled by a team piece, so it is not re-offered to the rest.
  const rest = need - teamNeed
  let restPriced = 0
  for (const l of byAsk) {
    if (restPriced >= rest) break
    if (used.has(l.editionKey)) continue
    used.add(l.editionKey)
    cost += l.askUsd
    restPriced += 1
  }
  const short = teamShort + (rest - restPriced)
  const anyPriced = priced + restPriced > 0
  return { need, teamNeed, costUsd: anyPriced ? Math.round(cost * 100) / 100 : null, short }
}

type Read<T> = { ok: true; value: T } | { ok: false; error: unknown }

/** Does this challenge take Top Shot pieces at all? (No collection rule = every collection.) */
export function takesTopShot(rules: ChallengeRules): boolean {
  return rules.playerNames.length > 0 && (!rules.collectionSlugs || rules.collectionSlugs.includes("nba_top_shot"))
}

function onTeam(team: TeamMinimum | null, teamName: unknown): boolean {
  if (!team || typeof teamName !== "string") return false
  return new Set(team.teamNames.map(normalizeName)).has(normalizeName(teamName))
}

/**
 * Every Top Shot edition of the challenge's player(s), keyed by external_id → on-team. Exact player_name
 * match, canonical keys only (UUID-pair rows are inert duplicates).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadPlayerEditions(db: any, rules: ChallengeRules): Promise<Read<Map<string, boolean>>> {
  try {
    const res = await db
      .from("editions")
      .select("external_id, team_name")
      .eq("collection_id", TOP_SHOT_COLLECTION_ID)
      .in("player_name", rules.playerNames)
      .order("external_id", { ascending: true })
      .limit(1000)
    if (res.error) return { ok: false, error: res.error }
    const map = new Map<string, boolean>()
    for (const r of (res.data ?? []) as { external_id: unknown; team_name: unknown }[]) {
      if (typeof r.external_id === "string" && CANONICAL_TS.test(r.external_id)) {
        map.set(r.external_id, onTeam(rules.teamMinimum, r.team_name))
      }
    }
    return { ok: true, value: map }
  } catch (error) {
    return { ok: false, error }
  }
}

/** The confirmed low ask of each of those editions. */
export async function loadListings(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  editions: ReadonlyMap<string, boolean>,
  nowMs = Date.now(),
): Promise<Read<PricedListing[]>> {
  try {
    const keys = [...editions.keys()]
    const since = new Date(nowMs - ASK_CONFIRMED_WITHIN_DAYS * 86_400_000).toISOString()
    const out: PricedListing[] = []
    for (let i = 0; i < keys.length; i += CHUNK) {
      const res = await db
        .from("edition_offers")
        .select("external_id, low_ask, low_ask_nft_id, low_ask_confirmed_at")
        .eq("collection_id", TOP_SHOT_COLLECTION_ID)
        .in("external_id", keys.slice(i, i + CHUNK))
        .gte("low_ask_confirmed_at", since)
        .order("external_id", { ascending: true })
        .limit(1000)
      if (res.error) return { ok: false, error: res.error }
      for (const r of (res.data ?? []) as Record<string, unknown>[]) {
        const ask = Number(r.low_ask)
        const key = typeof r.external_id === "string" ? r.external_id : null
        if (!key || !editions.has(key) || !Number.isFinite(ask) || ask <= 0) continue
        out.push({ editionKey: key, askUsd: ask, onTeam: editions.get(key) === true, nftId: r.low_ask_nft_id == null ? null : String(r.low_ask_nft_id) })
      }
    }
    return { ok: true, value: out }
  } catch (error) {
    return { ok: false, error }
  }
}

/** Signed out: the cheapest full set. null = no cost to show (no Top Shot rule, or a read failed). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fullSetCost(db: any, rules: ChallengeRules): Promise<CostPlan | null> {
  if (!takesTopShot(rules)) return null
  const eds = await loadPlayerEditions(db, rules)
  if (!eds.ok) return null
  const ls = await loadListings(db, eds.value)
  if (!ls.ok) return null
  const plan = planChallengeCost({ team: rules.teamMinimum, teamOwned: 0, offTeamOwned: 0, listings: ls.value })
  return plan.costUsd == null ? null : plan
}

export interface Holdings {
  teamOwned: number
  offTeamOwned: number
  momentIds: Set<string>
}

/**
 * Signed in: the challenge pieces the collector provably holds across their saved wallets (the same
 * ownership test as "Fill my case": seen in the wallet's latest walk, or locked), plus Panini cards already
 * pinned in their entry (Panini holdings are verified per card at pin time, not in the wallet index).
 * `wallets: 0` lets the caller say "add your wallet" instead of "you hold nothing".
 */
export async function loadHoldings(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  rules: ChallengeRules,
  userId: string,
  challengeId: string,
  editions: ReadonlyMap<string, boolean>,
  nowMs = Date.now(),
): Promise<Read<Holdings & { wallets: number }>> {
  try {
    const sw = await db.from("saved_wallets").select("wallet_addr").eq("user_id", userId)
    if (sw.error) return { ok: false, error: sw.error }
    const wallets = [
      ...new Set(((sw.data ?? []) as { wallet_addr: unknown }[]).map((r) => r.wallet_addr).filter((w): w is string => typeof w === "string" && !!w)),
    ]
    const held: Holdings = { teamOwned: 0, offTeamOwned: 0, momentIds: new Set() }

    if (wallets.length > 0 && takesTopShot(rules)) {
      const [cand, ...newest] = await Promise.all([
        db
          .from("wallet_moments_cache")
          .select("wallet_address, moment_id, edition_key, fmv_usd, serial_number, last_seen_at, is_locked, lock_checked_at")
          .in("wallet_address", wallets)
          .eq("collection_id", TOP_SHOT_COLLECTION_ID)
          .in("player_name", rules.playerNames)
          .order("moment_id", { ascending: true })
          .limit(1000),
        ...wallets.map((w) =>
          db
            .from("wallet_moments_cache")
            .select("last_seen_at")
            .eq("wallet_address", w)
            .not("last_seen_at", "is", null)
            .order("last_seen_at", { ascending: false })
            .limit(1),
        ),
      ])
      if (cand.error) return { ok: false, error: cand.error }
      const walletNewestMs = new Map<string, number>()
      newest.forEach((r: { data?: { last_seen_at?: string }[] | null; error?: unknown }, i: number) => {
        // A failed newest read leaves that wallet on the locked branch only — stricter, never looser.
        const ms = !r.error && r.data?.[0]?.last_seen_at ? Date.parse(r.data[0].last_seen_at) : NaN
        if (Number.isFinite(ms)) walletNewestMs.set(wallets[i], ms)
      })
      for (const row of (cand.data ?? []) as FillCandidateRow[]) {
        const id = String(row.moment_id)
        if (held.momentIds.has(id) || !row.edition_key || !editions.has(row.edition_key)) continue
        if (!provablyHeld(row, walletNewestMs, nowMs)) continue
        held.momentIds.add(id)
        if (editions.get(row.edition_key)) held.teamOwned += 1
        else held.offTeamOwned += 1
      }
    }

    // Panini cards already pinned in this challenge's entry count as held.
    const ruledPanini = !rules.collectionSlugs || rules.collectionSlugs.includes("panini_blockchain")
    if (ruledPanini) {
      const cases = await db.from("trophy_cases").select("id").eq("user_id", userId).eq("challenge_id", challengeId).limit(1)
      if (cases.error) return { ok: false, error: cases.error }
      const caseId = (cases.data ?? [])[0]?.id
      if (caseId) {
        const pins = await db
          .from("trophy_moments")
          .select("moment_id, edition_id, collection_id")
          .eq("user_id", userId)
          .eq("case_id", caseId)
          .eq("collection_id", PANINI_COLLECTION_ID)
        if (pins.error) return { ok: false, error: pins.error }
        const pinned = (pins.data ?? []) as { moment_id: unknown; edition_id: unknown }[]
        if (pinned.length > 0) {
          const teamKeys = rules.teamMinimum ? await paniniTeamPskus(db, rules.teamMinimum, pinned) : { ok: true as const, value: new Set<string>() }
          if (!teamKeys.ok) return teamKeys
          for (const p of pinned) {
            const id = `panini:${String(p.moment_id)}`
            if (held.momentIds.has(id)) continue
            held.momentIds.add(id)
            if (typeof p.edition_id === "string" && teamKeys.value.has(p.edition_id)) held.teamOwned += 1
            else held.offTeamOwned += 1
          }
        }
      }
    }
    return { ok: true, value: { ...held, wallets: wallets.length } }
  } catch (error) {
    return { ok: false, error }
  }
}

async function paniniTeamPskus(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  tm: TeamMinimum,
  pinned: readonly { edition_id: unknown }[],
): Promise<Read<Set<string>>> {
  // Same placement as a hand pin (pieceOnTeam), one card at a time — a case holds at most 6.
  const out = new Set<string>()
  for (const p of pinned) {
    if (typeof p.edition_id !== "string") continue
    const r = await pieceOnTeam(db, tm, { collectionId: PANINI_COLLECTION_ID, momentId: "", paniniEditionId: p.edition_id })
    if (!r.ok) return { ok: false, error: r.error }
    if (r.onTeam) out.add(p.edition_id)
  }
  return { ok: true, value: out }
}
