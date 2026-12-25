import { NextRequest, NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error"
import { normalizeFlowAddress } from "@/lib/address"
import { readHoldings } from "@/lib/flow-items/holdings"
import { MFL_SQUAD_VALUE_SINCE, readSquadValueDays, type SquadValueDay, squadWeek, type SquadWeek } from "@/lib/flow-items/mfl-squad-value"
import { readMflItemChanges, type MflItemChanges } from "@/lib/flow-items/mfl-changes"
import { combineLines, hasPlayed, readStreetballRecord, readStreetballSummary, type StreetballLine } from "@/lib/flow-items/streetball"
import { bestPickupSquad, DEFAULT_SALARY_CAP, squadCandidates, type Squad } from "@/lib/flow-items/streetball-squad"
import { traitLines, traitProgress, type LookTrait, type TraitProgress } from "@/lib/flow-items/ballerz-traits"
import { bestSquadAgainst, type CourtAnswer } from "@/lib/flow-items/streetball-court"
import { gameSkills, isRated, readCourtSquad } from "@/lib/flow-items/streetball-sides"
import { readBallerzTraitBoard } from "@/lib/flow-items/ballerz-traits-read"
import { clubValueFor, compValueForPlayer, positionGroup, readBallerRarity, readBallerzFacets, readClubLadder, readFreshPlayers, readMflSquadRank, readMflWalletListings, readMflWalletPulls, readPlayerComps, type ClubValue, type MflWalletListings, type MflWalletPulls, type CompValue } from "@/lib/flow-items/read"

// GET /api/flow-items/holdings?collection=mfl|ballerz&wallet=0x…
//
// A wallet's MFL Players / Clubs / Packs or BALLERZ, read live from chain (lib/flow-items/
// holdings.ts). MFL Players carry their comparable sales (recent secondary sales of Players
// with the same rating and position group, ≥ 3 sales): a RANGE per Player, and a squad
// estimate that sums the comparables' averages (backtest: lib/flow-items/read.ts
// compValueFor). Null = "no comparable sales" — never a guess. Clubs, Packs and Ballerz are
// not priced yet and say so.
//
// Three states: a failed chain read is an error response (never "holds nothing"); a read
// that succeeded with no collection is `counts: {}`; a priced total sums only priced items
// and states how many were priced.

/** A held Player's age at mint (chain trait), or null — a fresh pull is then priced by rating + position. */
function ageAtMintOf(traits: unknown): number | null {
  const n = traits && typeof traits === "object" ? Number((traits as Record<string, unknown>).ageAtMint) : NaN
  return Number.isInteger(n) ? n : null
}

export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const collection = req.nextUrl.searchParams.get("collection")
  const wallet = normalizeFlowAddress(req.nextUrl.searchParams.get("wallet"))
  if (collection !== "mfl" && collection !== "ballerz") {
    return NextResponse.json({ error: "collection must be mfl or ballerz" }, { status: 400 })
  }
  if (!wallet) return NextResponse.json({ error: "wallet must be a Flow address (0x + 16 hex)" }, { status: 400 })

  let holdings
  try {
    holdings = await readHoldings(wallet, collection)
  } catch (err) {
    return apiErrorResponse(err, "flow-items/holdings", "Couldn't read this wallet from Flow right now.")
  }

  let priced: { value_usd: number; priced: number; players: number } | null = null
  let ladderError: string | null = null
  const values: Record<string, CompValue | null> = {}
  if (collection === "mfl") {
    // Fresh pulls (delivered from a Pack within FRESH_DAYS) have their own comparables — they sell
    // 2–4× other Players at the same rating + position (2026-11-29). Both reads must succeed: a
    // failed freshness read would price fresh pulls as old Players, so it fails the value instead.
    const playerIds = holdings.items.filter((it) => it.kind === "player").map((it) => Number(it.nft_id))
    const [ladder, freshIds] = await Promise.all([readPlayerComps(30), readFreshPlayers(playerIds)])
    if (ladder.ok && freshIds.ok) {
      let value = 0
      let n = 0
      let players = 0
      for (const it of holdings.items) {
        if (it.kind !== "player") continue
        players++
        const v = it.read ? compValueForPlayer(ladder.value, it.overall, positionGroup(it.positions), freshIds.value.has(Number(it.nft_id)), ageAtMintOf(it.traits)) : null
        values[it.nft_id] = v
        if (v) {
          value += v.mean_usd
          n++
        }
      }
      priced = { value_usd: Math.round(value * 100) / 100, priced: n, players }
    } else {
      // The holdings still render; the values say "unavailable", not $0.
      ladderError = "comparable sales unavailable"
    }
  }

  // ?summary=1 (dashboard tiles, 2026-11-28): counts and the priced total only — a big wallet's
  // item list is ~1 MB the dashboard never renders.
  // Clubs by division (2026-11-28): a TYPICAL price at ≥ 20 division sales, else a range, else
  // null. Read only when the wallet holds a Club; a failed read says so and prices no Club.
  const clubValues: Record<string, ClubValue | null> = {}
  let clubLadderError: string | null = null
  const clubs = collection === "mfl" ? holdings.items.filter((it) => it.kind === "club") : []
  if (clubs.length) {
    const cl = await readClubLadder(30)
    if (cl.ok) for (const it of clubs) clubValues[it.nft_id] = it.read ? clubValueFor(cl.value, it.division) : null
    else clubLadderError = "club prices unavailable"
  }

  // Where this squad stands among the squads RPC found (2026-12-06), on the Player count just read.
  // null = not stated: the read failed, the wallet is not ranked, or no census has run. Never "#1".
  let squadRank: { rank: number; of: number; counted_at: string } | null = null
  const playersHeld = holdings.counts.player ?? 0
  if (collection === "mfl" && playersHeld > 0 && req.nextUrl.searchParams.get("summary") !== "1") {
    const sr = await readMflSquadRank(wallet, playersHeld)
    if (sr.ok && sr.value.rank !== null && sr.value.of !== null && sr.value.countedAt) squadRank = { rank: sr.value.rank, of: sr.value.of, counted_at: sr.value.countedAt }
  }

  // Packs this wallet opened (2026-12-11): null = the read failed (the binder says so, never "opened 0").
  let pulls: MflWalletPulls | null = null
  // The squad estimate by day (2026-12-24): null = the read failed; [] = none recorded for this wallet.
  let squadDays: SquadValueDay[] | null = null
  // Rating and division changes seen in the last 7 days (2026-12-24): null = the read failed, never "nothing changed".
  let changes: MflItemChanges | null = null
  // Players this wallet has listed (2026-12-11), from the latest listings census: three states,
  // so a failed or stale read never renders as "nothing listed".
  let listed: ({ state: "ok" } & MflWalletListings) | { state: "stale" } | { state: "unavailable" } | undefined
  if (collection === "mfl" && req.nextUrl.searchParams.get("summary") !== "1") {
    const ids = (kind: "player" | "club") => holdings.items.filter((it) => it.kind === kind).map((it) => Number(it.nft_id)).filter(Number.isSafeInteger)
    const [wp, wl, sv, ch] = await Promise.all([readMflWalletPulls(wallet, 90), readMflWalletListings(wallet), readSquadValueDays(wallet), readMflItemChanges(ids("player"), ids("club"))])
    if (ch.ok) changes = ch.value
    if (wp.ok) pulls = wp.value
    if (sv.ok) squadDays = sv.value
    listed = !wl.ok ? { state: "unavailable" } : wl.value === null ? { state: "stale" } : { state: "ok", ...wl.value }
  }

  if (req.nextUrl.searchParams.get("summary") === "1") {
    // The squad estimate's week (2026-12-24): null = not enough days yet, or the read failed. The tile then shows no change.
    let week: SquadWeek | null = null
    if (collection === "mfl" && playersHeld > 0) {
      const sv = await readSquadValueDays(wallet, 12)
      if (sv.ok) week = squadWeek(sv.value)
    }
    return NextResponse.json(
      { wallet: holdings.wallet, counts: holdings.counts, capped: holdings.capped, unread: holdings.unread, priced, ladder_error: ladderError, squad_week: week },
      { headers: { "Cache-Control": "public, s-maxage=120, stale-while-revalidate=300" } },
    )
  }

  // BALLERZ (2026-12-06): how many Ballerz each team has, so the binder can show how close the wallet
  // is to a full team. null = the read failed (the binder then shows no team progress, not "0 of 0").
  let teamSizes: Record<string, number> | null = null
  // Rarity by template (2026-12-11): null = the read failed, and the binder then shows no rarity.
  let rarity: Record<string, { rank: number; score: number }> | null = null
  // Streetball (2026-12-11): the wallet's on-chain game record, and its linked Flow wallet's (a Dapper
  // wallet plays through it). null = the chain read failed (shown as nothing, never "0-0");
  // { played: false } = read fine, no game.
  let streetball: { played: boolean; record: Omit<StreetballLine, "player"> | null; players: string[] } | null = null
  // 2026-12-24: the best three for a Pickup game (null = no three fit, or fewer than three were read),
  // and which looks the wallet holds (null = the trait catalog could not be read: no checklist shown).
  let squad: Squad | null = null
  let traits: TraitProgress[] | null = null
  // Its best squad against the one waiting on the Pickup court; null = nobody waits, it is this wallet's own, no three fit, or a read failed.
  let court: CourtAnswer | null = null
  if (collection === "ballerz") {
    const templateIds = holdings.items.map((it) => it.template_id).filter((x): x is number => x !== null)
    const [f, r, sb, summary, board] = await Promise.all([
      readBallerzFacets(),
      readBallerRarity(templateIds),
      readStreetballRecord(wallet).then((lines) => ({ ok: true as const, lines }), () => ({ ok: false as const })),
      readStreetballSummary(),
      readBallerzTraitBoard(),
    ])
    const c = squadCandidates(holdings.items)
    squad = bestPickupSquad(c.ballerz, c.sneakerz, (summary.ok ? summary.value.pickupSalaryCap : null) ?? DEFAULT_SALARY_CAP)
    const held = new Set(holdings.items.map((it) => String(it.nft_id)))
    const waiting = squad ? await readCourtSquad(summary) : null
    if (waiting?.ok && waiting.value && waiting.value.every((p) => isRated(p.baller) && !held.has(String(p.nftId)))) {
      const pick = bestSquadAgainst(gameSkills(waiting.value), c.ballerz, c.sneakerz, (summary.ok ? summary.value.pickupSalaryCap : null) ?? DEFAULT_SALARY_CAP)
      if (pick) court = { ...pick, rival: waiting.value.map((p) => ({ name: `Baller #${p.baller.baller_number ?? p.nftId}`, templateId: p.baller.template_id })) }
    }
    if (board.ok) {
      const values = (t: LookTrait) => traitLines(board.value, t).map((x) => x.value)
      traits = traitProgress(holdings.items.filter((it) => it.kind === "baller" && it.read).map((it) => ({ ...(it.traits ?? {}), face: (it.template_id !== null && r.ok ? r.value.get(it.template_id)?.face : null) ?? undefined })), { body: values("body"), hair: values("hair"), ...(r.ok ? { face: values("face") } : {}), accessory: values("accessory"), role: values("role") })
    }
    if (f.ok) teamSizes = Object.fromEntries(f.value.teams.map((t) => [t.team, t.n]))
    if (r.ok) rarity = Object.fromEntries([...r.value].map(([k, v]) => [String(k), v]))
    if (sb.ok) {
      const played = hasPlayed(sb.lines)
      streetball = { played, record: played ? combineLines(sb.lines) : null, players: sb.lines.filter((l) => hasPlayed([l])).map((l) => l.player) }
    }
  }

  return NextResponse.json(
    { ...holdings, priced, ladder_error: ladderError, values, club_values: clubValues, club_ladder_error: clubLadderError, ...(collection === "ballerz" ? { team_sizes: teamSizes, rarity, streetball, squad, court, traits } : { squad_rank: squadRank, pulls, listed, changes, squad_value: { days: squadDays, since: MFL_SQUAD_VALUE_SINCE } }) },
    { headers: { "Cache-Control": "public, s-maxage=120, stale-while-revalidate=300" } },
  )
}
