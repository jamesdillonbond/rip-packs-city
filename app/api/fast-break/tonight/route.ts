// app/api/fast-break/tonight/route.ts
//
// Regular-season Fast Break (2026-27): tonight's stat targets, and the five players
// (plus a bench pick) from THIS wallet most likely to clear them. Runs whose objective is
// 'thresholds' use this route; playoff runs ('max_points') keep /api/fast-break/optimize.
//
// Reads, all service-role:
//   fast_break_runs            the run (lineup size, captain)
//   fast_break_nights          tonight's targets for that run — recorded by hand from
//                              nbatopshot.com/fastbreak; a night with no row is
//                              `targets_unknown`, never "no targets"
//   get_fb_eligible_players_v3 the wallet's players and THIS user's uses left this run
//                              (higher of Top Shot ASP band and tier, 2026-27 rule)
//   nba_games + nba_player_projections  tonight's slate and the blended projections
//   (whole-run plan, 2026-11-30) every later night of the run, each night's games, each
//   player's latest projection (get_fb_latest_projections) and, on Pro, the sets / badges of
//   the wallet's Moments (get_fb_player_moment_traits) to apply each night's rule
//
// Three states, never two (CLAUDE.md honesty rules): every failed read is a 500 with
// a named error; an empty answer is only returned when every read succeeded.

import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { requireUser } from "@/lib/auth/supabase-server"
import { nbaFeedAnsweredRecently } from "@/lib/fast-break/nba-feed"
import {
  buildThresholdLineup,
  coverageScore,
  isAvailable,
  lineupOutlook,
  planTwoNights,
  runHasCaptain,
  type StatKey,
  type Targets,
  type ThresholdPlayer,
} from "@/lib/fast-break/threshold-optimizer"
import { planRun, type RunPlanNight } from "@/lib/fast-break/run-planner"
import { parseProRule, qualifies, type MomentTraits } from "@/lib/fast-break/pro-rules"
import { PROJ_COLUMN, scoreUserNight, summarizeRunRecord, summarizeTrackRecord, type RunRecord, type ScoredUserNight, type TrackRecord, type UserResult } from "@/lib/fast-break/track-record"

export const dynamic = "force-dynamic"

const ROUTE_HEADERS: Record<string, string> = { "X-RPC-Route": "fast-break-tonight" }

const bodySchema = z.object({
  walletAddr: z.string().regex(/^0x[a-f0-9]{16}$/i, "walletAddr must be a 0x + 16 hex Flow address"),
  runId: z.string().uuid(),
  gameDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
})

function todayInET(now: Date = new Date()): string {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
  const parts = Object.fromEntries(fmt.formatToParts(now).map(p => [p.type, p.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}


function fail(error: string, status = 500) {
  return NextResponse.json({ error }, { status, headers: ROUTE_HEADERS })
}

export async function POST(req: NextRequest) {
  // Uses left are per COLLECTOR (fast_break_player_uses.user_id), so the caller must be known.
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }

  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return fail("malformed_json", 400)
  }
  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", detail: parsed.error.format() },
      { status: 400, headers: ROUTE_HEADERS },
    )
  }
  const { runId } = parsed.data
  const walletAddr = parsed.data.walletAddr.toLowerCase()
  const gameDate = parsed.data.gameDate ?? todayInET()

  try {
    const { data: run, error: runErr } = await supabase
      .from("fast_break_runs")
      .select("id, name, lineup_size, has_captain, start_date, end_date, objective, mode")
      .eq("id", runId)
      .maybeSingle()
    if (runErr) {
      console.error("[fast-break-tonight] run:", runErr.message)
      return fail("run_lookup_failed")
    }
    if (!run) return fail("run_not_found", 404)

    const { data: night, error: nightErr } = await supabase
      .from("fast_break_nights")
      .select("objective, targets, requirement, requirement_count")
      .eq("run_id", runId)
      .eq("game_date", gameDate)
      .maybeSingle()
    if (nightErr) {
      console.error("[fast-break-tonight] night:", nightErr.message)
      return fail("targets_lookup_failed")
    }

    const { data: games, error: gamesErr } = await supabase
      .from("nba_games")
      .select("id, home_team_abbr, away_team_abbr, tipoff_at, status")
      .eq("game_date", gameDate)
    if (gamesErr) {
      console.error("[fast-break-tonight] games:", gamesErr.message)
      return fail("games_lookup_failed")
    }
    const gameIds = (games ?? []).map(g => g.id as string)
    const gameById = new Map((games ?? []).map(g => [g.id as string, g]))

    const targets: Targets = (night?.targets as Targets | undefined) ?? {}
    const statCols = Array.from(new Set((Object.keys(targets) as StatKey[]).map(k => PROJ_COLUMN[k]).filter(Boolean)))

    let projRows: any[] = []
    if (gameIds.length > 0) {
      const { data, error: projErr } = await supabase
        .from("nba_player_projections")
        .select(["nba_player_id", "game_id", "injury_status", "projection_method", ...statCols].join(", "))
        .in("game_id", gameIds)
        .eq("game_date", gameDate)
        .not("proj_fp_dk", "is", null)
      if (projErr) {
        console.error("[fast-break-tonight] projections:", projErr.message)
        return fail("projections_lookup_failed")
      }
      projRows = data ?? []
    }
    const projByPlayer = new Map<string, any>(projRows.map(r => [r.nba_player_id, r]))

    const { data: eligibleRaw, error: eligErr } = await (supabase as any).rpc(
      "get_fb_eligible_players_v3",
      { p_wallet_addr: walletAddr, p_run_id: runId, p_user_id: user.id },
    )
    if (eligErr) {
      console.error("[fast-break-tonight] get_fb_eligible_players_v3:", eligErr.message)
      return fail("eligible_rpc_failed")
    }
    let eligible = (eligibleRaw ?? []) as any[]
    // Every Moment-holding player, before a Pro night narrows to tonight's list (the next Pro night
    // allows a different set).
    const allEligible = eligible

    // Top Shot's own player cards for this night, synced from nbatopshot.com/fastbreak
    // (fast_break_topshot_cards). When present they are the authority on plays left;
    // on a Pro night they are also the ONLY source of which players are eligible —
    // Pro restricts Moments and RPC cannot derive the restriction itself.
    const isPro = run.mode === "pro"
    const { data: cardRows, error: cardsErr } = await supabase
      .from("fast_break_topshot_cards")
      .select("nba_player_id, plays_left, plays_total, eligibility")
      .eq("user_id", user.id)
      .eq("run_id", runId)
      .eq("game_date", gameDate)
    if (cardsErr) {
      console.error("[fast-break-tonight] topshot cards:", cardsErr.message)
      return fail("topshot_cards_lookup_failed")
    }
    const cards = (cardRows ?? []) as Array<{ nba_player_id: string | null; plays_left: number | null; plays_total: number | null; eligibility?: string | null }>
    // Top Shot's own verdict per card (2026-11-29, data-eligibility). Only ELIGIBLE can be fielded;
    // GAME_STARTED's game is already left out below. Anything else — PLAYER_OUT, NOT_OWNED, or a
    // Pro night's rule failing ("Only Moments with the Top Shot Debut badge…": 20 of 215 ELIGIBLE)
    // — is not fieldable. A card with no value (older reader) is kept, as before.
    const notFieldable = cards.filter(c => c.eligibility != null && c.eligibility !== "ELIGIBLE" && c.eligibility !== "GAME_STARTED")
    const notFieldableIds = new Set(notFieldable.map(c => c.nba_player_id).filter((x): x is string => !!x))
    const cardById = new Map(cards.filter(c => c.nba_player_id && !notFieldableIds.has(c.nba_player_id)).map(c => [c.nba_player_id as string, c]))
    const haveSnapshot = cards.length > 0
    if (haveSnapshot) {
      if (isPro) eligible = eligible.filter(e => cardById.has(e.nba_player_id))
      else eligible = eligible.filter(e => !notFieldableIds.has(e.nba_player_id))
      eligible = eligible.map(e => {
        const c = cardById.get(e.nba_player_id)
        if (!c) return e
        // plays_total null = Top Shot shows "Unlimited plays".
        return c.plays_total == null
          ? { ...e, total_allowed: null, remaining_uses: null }
          : { ...e, total_allowed: c.plays_total, remaining_uses: c.plays_left }
      })
    }

    const runLiveToday = run.start_date <= gameDate && gameDate <= run.end_date
    let feedAnsweredRecently = true
    if (gameIds.length === 0 && runLiveToday) {
      feedAnsweredRecently = await nbaFeedAnsweredRecently(supabase, "[fast-break-tonight]")
    }
    const dataStatus:
      | "ok" | "no_games" | "slate_unavailable" | "projections_unavailable" | "targets_unknown" | "pro_eligibility_unknown" | "run_ended" =
      // The run RPC holds as active ended before tonight (2026-11-29: the Nov 16–29 runs stay
      // "active" until a sync reads the next one) — never show its name over tonight's games.
      gameDate > run.end_date
        ? "run_ended"
        : gameIds.length === 0
        ? runLiveToday && !feedAnsweredRecently ? "slate_unavailable" : "no_games"
        : projRows.length === 0
          ? "projections_unavailable"
          : !night
            ? "targets_unknown"
            : isPro && !haveSnapshot
              // Not "none of your players are eligible": we have not read the list.
              ? "pro_eligibility_unknown"
              : "ok"

    const toPlayer = (e: any, proj: any): ThresholdPlayer => {
      const game = gameById.get(proj.game_id)
      const team = e.current_team_abbr ?? ""
      const opponent = game
        ? game.home_team_abbr === team ? game.away_team_abbr : game.away_team_abbr === team ? game.home_team_abbr : ""
        : ""
      const projStats: Partial<Record<StatKey, number>> = {}
      for (const k of Object.keys(targets) as StatKey[]) {
        const v = proj[PROJ_COLUMN[k]]
        if (v != null) projStats[k] = Number(v)
      }
      return {
        nbaPlayerId: e.nba_player_id,
        fullName: e.full_name,
        teamAbbr: team,
        proj: projStats,
        injuryStatus: proj.injury_status ?? null,
        remainingUses: e.remaining_uses == null ? null : Number(e.remaining_uses),
        totalUses: e.total_allowed == null ? null : Number(e.total_allowed),
        highestTier: e.highest_tier ?? "COMMON",
        bestMomentId: e.best_moment_id ?? "",
        bestSerial: Number(e.best_serial ?? 0),
        gameId: proj.game_id,
        opponentTeamAbbr: opponent,
      }
    }

    // Top Shot locks a player once his game starts: he can no longer be added (or removed). A
    // started game is left out of tonight's pick — recommending him would be a lineup the
    // collector cannot set. Started = the game's status says so, or its tip-off time has passed.
    const nowMs = Date.now()
    const startedGameIds = new Set(
      (games ?? [])
        .filter(g => (g.status && g.status !== "scheduled") || (g.tipoff_at && Date.parse(g.tipoff_at as string) <= nowMs))
        .map(g => g.id as string),
    )
    const onSlate: ThresholdPlayer[] = []
    let startedLeftOut = 0
    for (const e of eligible) {
      const proj = projByPlayer.get(e.nba_player_id)
      if (!proj) continue
      if (startedGameIds.has(proj.game_id)) { startedLeftOut++; continue }
      onSlate.push(toPlayer(e, proj))
    }

    const lineupSize = Number(run.lineup_size) || 5

    // The collector's SAVED lineup on Top Shot (synced; fast_break_saved_lineup, 2026-11-28). After
    // tip-off part of it is locked: a starter whose game has started stays, and so does the bench
    // once any game has tipped. Those are kept and counted toward the targets; only the open slots
    // are chosen. A failed read is reported, never silently treated as "no lineup".
    let savedLineupFailed = false
    const fixed: ThresholdPlayer[] = []
    let fixedBench: ThresholdPlayer | null = null
    let lockedWithoutProjection = 0
    // Saved starters Top Shot still shows OPEN after their game started: only a ruled-out player
    // who did not play can be (11-28, Josh Giddey). Left in, he sits and the locked bench subs in.
    const openStartedSaved: string[] = []
    {
      const { data: sl, error: slErr } = await supabase
        .from("fast_break_saved_lineup")
        .select("player_name, nba_player_id, on_bench, locked, captured_at")
        .eq("user_id", user.id)
        .eq("run_id", runId)
        .eq("game_date", gameDate)
      if (slErr) {
        console.error("[fast-break-tonight] saved lineup:", slErr.message)
        savedLineupFailed = true
      } else {
        const eligById = new Map((allEligible as any[]).map(e => [e.nba_player_id as string, e]))
        // Top Shot's own label wins once it was read AFTER the tip-off it would reflect: a ruled-out
        // player who did not play can still be swapped after his game starts, and Top Shot keeps his
        // Remove button (Josh Giddey, 11-28 5:56 PM PT). A capture from BEFORE tip-off cannot know,
        // so then the started game decides. An unknown tip-off time counts as before (locked).
        const tipoffMs = new Map((games ?? []).map(g => [g.id as string, g.tipoff_at ? Date.parse(g.tipoff_at as string) : NaN]))
        const firstStartedTip = Math.min(...[...startedGameIds].map(id => tipoffMs.get(id) ?? NaN).filter(Number.isFinite))
        const readAfter = (capturedAt: string | null, tip: number | undefined) =>
          capturedAt != null && tip != null && Number.isFinite(tip) && Date.parse(capturedAt) >= tip
        for (const r of (sl ?? []) as Array<{ player_name: string; nba_player_id: string | null; on_bench: boolean; locked: boolean; captured_at: string | null }>) {
          if (!r.nba_player_id) continue
          const proj = projByPlayer.get(r.nba_player_id)
          const gameStarted = proj ? startedGameIds.has(proj.game_id) : false
          const isLocked = r.on_bench
            ? r.locked || (startedGameIds.size > 0 && !readAfter(r.captured_at, firstStartedTip))
            : r.locked || (gameStarted && !readAfter(r.captured_at, proj ? tipoffMs.get(proj.game_id) : undefined))
          if (!isLocked) { if (!r.on_bench && gameStarted) openStartedSaved.push(r.player_name); continue }
          const e = eligById.get(r.nba_player_id) ?? { nba_player_id: r.nba_player_id, full_name: r.player_name, current_team_abbr: "", remaining_uses: null }
          if (!proj) lockedWithoutProjection++
          const p: ThresholdPlayer = { ...toPlayer(e, proj ?? { game_id: "" }), locked: true }
          if (r.on_bench) fixedBench = p
          else fixed.push(p)
        }
      }
    }
    let buildOpts: Parameters<typeof buildThresholdLineup>[2] = { lineupSize, hasCaptain: runHasCaptain(run), fixed, fixedBench }

    let lineup = dataStatus === "ok"
      ? buildThresholdLineup(onSlate, targets, buildOpts)
      : null

    // A ruled-out saved starter left in his slot sits, and the locked bench subs in — so "keep him"
    // is a real option, scored with the bench's stats in that slot. Swapping him for an open player
    // (only possible from a game not yet started) leaves the bench unused. Take whichever clears
    // the targets more often; with every game tipped, keeping is the only lineup Top Shot allows.
    let benchSub: { out: string; sub: string } | null = null
    if (dataStatus === "ok" && fixedBench && openStartedSaved.length > 0) {
      const sub: ThresholdPlayer = { ...fixedBench, subFor: openStartedSaved[0] }
      const keepOpts = { ...buildOpts, fixed: [...fixed, sub], fixedBench: null, benchSpent: true }
      const keep = buildThresholdLineup(onSlate, targets, keepOpts)
      if (keep && (!lineup || keep.winProbability >= lineup.winProbability)) {
        lineup = keep
        buildOpts = keepOpts
        benchSub = { out: openStartedSaved[0], sub: fixedBench.fullName }
      }
    }

    // Plan the WHOLE run (2026-11-30, Trevor: "optimizing for the entire run with the amount of
    // uses I have"). Every later night's targets, games and (Pro) rule; each player's latest
    // projection stands in for a night that has none yet. Tonight's lineup is the first night of
    // that plan. Only while nothing of tonight's lineup is locked — once part of it is, the
    // open slots are filled as before. Any failed read drops the plan (runPlanFailed) and the
    // one-night look-ahead below runs instead; it never sinks tonight's lineup.
    let runPlan: {
      nights: Array<{
        date: string; objective: string | null; requirement: string | null
        probability: number | null
        players: Array<{ nbaPlayerId: string; fullName: string; teamAbbr: string }>
        unplannedReason?: string
      }>
      expectedNights: number; greedyExpectedNights: number; plannedNights: number
      held: Array<{ nbaPlayerId: string; fullName: string; nights: string[] }>
    } | null = null
    let runPlanFailed = false
    if (lineup && fixed.length === 0 && !fixedBench && !benchSub) {
      try {
        const { data: later, error: laterErr } = await supabase
          .from("fast_break_nights")
          .select("game_date, objective, targets, requirement, requirement_count")
          .eq("run_id", runId)
          .gt("game_date", gameDate)
          .order("game_date", { ascending: true })
        if (laterErr) throw new Error(`later nights: ${laterErr.message}`)
        const laterNights = ((later ?? []) as any[]).filter(n => n.game_date <= run.end_date)
        if (laterNights.length > 0) {
          const dates = laterNights.map(n => n.game_date as string)
          const ids = (allEligible as any[]).map(e => e.nba_player_id as string)
          const [gamesRes, projRes, traitsRes, cardsRes] = await Promise.all([
            supabase.from("nba_games").select("game_date, home_team_abbr, away_team_abbr").in("game_date", dates),
            (supabase as any).rpc("get_fb_latest_projections", { p_player_ids: ids, p_as_of: gameDate }),
            isPro
              ? (supabase as any).rpc("get_fb_player_moment_traits", { p_wallet_addr: walletAddr })
              : Promise.resolve({ data: [], error: null }),
            isPro
              ? supabase.from("fast_break_topshot_cards").select("nba_player_id, game_date, eligibility")
                  .eq("user_id", user.id).eq("run_id", runId).in("game_date", dates)
              : Promise.resolve({ data: [], error: null }),
          ])
          if (gamesRes.error) throw new Error(`later games: ${gamesRes.error.message}`)
          if (projRes.error) throw new Error(`latest projections: ${projRes.error.message}`)
          if (traitsRes.error) throw new Error(`moment traits: ${traitsRes.error.message}`)
          if (cardsRes.error) throw new Error(`later cards: ${cardsRes.error.message}`)
          const teamsByDate = new Map<string, Set<string>>()
          for (const g of (gamesRes.data ?? []) as any[]) {
            const set = teamsByDate.get(g.game_date) ?? new Set<string>()
            if (g.home_team_abbr) set.add(g.home_team_abbr)
            if (g.away_team_abbr) set.add(g.away_team_abbr)
            teamsByDate.set(g.game_date, set)
          }
          const latest = new Map<string, any>(((projRes.data ?? []) as any[]).map(r => [r.nba_player_id as string, r]))
          const traits = new Map<string, MomentTraits>(((traitsRes.data ?? []) as any[]).map(r => [
            r.nba_player_id as string, { setNames: r.set_names ?? [], badges: r.badges ?? [] },
          ]))
          // Top Shot's own list for a night it has already shown (Pro: the next night) wins over
          // RPC's reading of the rule.
          const cardsByDate = new Map<string, Set<string>>()
          for (const c of (cardsRes.data ?? []) as any[]) {
            if (!c.nba_player_id) continue
            const set = cardsByDate.get(c.game_date) ?? new Set<string>()
            if (c.eligibility == null || c.eligibility === "ELIGIBLE") set.add(c.nba_player_id)
            cardsByDate.set(c.game_date, set)
          }
          // Plays left: tonight's (Top Shot's own count where synced), else the wallet model's.
          const tonightById = new Map((eligible as any[]).map(e => [e.nba_player_id as string, e]))
          const allProjKeys = Object.keys(PROJ_COLUMN) as StatKey[]
          const futurePlayer = (e0: any, pr: any): ThresholdPlayer => {
            const e = tonightById.get(e0.nba_player_id) ?? e0
            const proj: Partial<Record<StatKey, number>> = {}
            for (const k of allProjKeys) { const v = pr[PROJ_COLUMN[k]]; if (v != null) proj[k] = Number(v) }
            return {
              ...toPlayer(e, { ...pr, game_id: "" }),
              proj,
              injuryStatus: pr.injury_status ?? null,
              gameId: "",
              opponentTeamAbbr: "",
            }
          }
          const runNights: RunPlanNight[] = [{ date: gameDate, targets, players: onSlate }]
          for (const n of laterNights) {
            const t = (n.targets ?? {}) as Targets
            const teams = teamsByDate.get(n.game_date)
            if (!teams || teams.size === 0) { runNights.push({ date: n.game_date, targets: t, players: null, unplannedReason: "slate_unknown" }); continue }
            let allow: ((id: string) => boolean) | null = null
            if (isPro) {
              const shown = cardsByDate.get(n.game_date)
              const count = n.requirement_count as number | null
              if (shown && shown.size > 0) allow = id => shown.has(id)
              else if (count === 0) allow = null
              else {
                const rule = parseProRule(n.requirement)
                if (!rule) { runNights.push({ date: n.game_date, targets: t, players: null, unplannedReason: "rule_unknown" }); continue }
                allow = id => qualifies(rule, traits.get(id))
              }
            }
            const players: ThresholdPlayer[] = []
            for (const e of allEligible as any[]) {
              if (!teams.has(e.current_team_abbr)) continue
              if (allow && !allow(e.nba_player_id)) continue
              const pr = latest.get(e.nba_player_id)
              if (!pr) continue
              players.push(futurePlayer(e, pr))
            }
            runNights.push({ date: n.game_date, targets: t, players })
          }
          const plan = planRun(runNights, { lineupSize })
          if (plan) {
            lineup = plan.tonight
            const byDate = new Map(laterNights.map(n => [n.game_date as string, n]))
            runPlan = {
              nights: plan.nights.map(pn => ({
                date: pn.date,
                objective: pn.date === gameDate ? night?.objective ?? null : byDate.get(pn.date)?.objective ?? null,
                requirement: pn.date === gameDate
                  ? (night as { requirement?: string | null } | null)?.requirement ?? null
                  : byDate.get(pn.date)?.requirement ?? null,
                probability: pn.probability,
                players: pn.players.map(p => ({ nbaPlayerId: p.nbaPlayerId, fullName: p.fullName, teamAbbr: p.teamAbbr })),
                ...(pn.unplannedReason ? { unplannedReason: pn.unplannedReason } : {}),
              })),
              expectedNights: plan.expectedNights,
              greedyExpectedNights: plan.greedyExpectedNights,
              plannedNights: plan.plannedNights,
              held: plan.held,
            }
          }
        }
      } catch (err) {
        console.error("[fast-break-tonight] run plan:", err instanceof Error ? err.message : err)
        runPlanFailed = true
      }
    }

    // Look one night ahead (2026-11-28). A run is won on nights won and a play spent tonight is
    // gone tomorrow, so tonight's lineup is chosen for both nights when tomorrow's targets and
    // projections are known. On Pro the next night's own eligible list must have been synced
    // (the sync reads the next night's cards too); without it there is no look-ahead. A failed
    // read here drops the look-ahead (tonight's lineup stands), never the route.
    let lookahead: {
      date: string; objective: string | null; requirement?: string | null; requirementCount?: number | null
      tonightProbability: number; tomorrowProbability: number
      expectedNights: number; greedyExpectedNights: number
      held: Array<{ nbaPlayerId: string; fullName: string }>
    } | null = null
    let lookaheadFailed = false
    if (lineup && !runPlan) {
      try {
        const { data: next, error: nextErr } = await supabase
          .from("fast_break_nights")
          .select("game_date, objective, targets, requirement, requirement_count")
          .eq("run_id", runId)
          .gt("game_date", gameDate)
          .order("game_date", { ascending: true })
          .limit(1)
          .maybeSingle()
        if (nextErr) throw new Error(`next night: ${nextErr.message}`)
        const nextTargets = (next?.targets ?? {}) as Targets
        if (next && Object.keys(nextTargets).length > 0) {
          const { data: nextGames, error: ngErr } = await supabase
            .from("nba_games").select("id").eq("game_date", next.game_date)
          if (ngErr) throw new Error(`next games: ${ngErr.message}`)
          const nextIds = (nextGames ?? []).map(g => g.id as string)
          const nextCols = Array.from(new Set((Object.keys(nextTargets) as StatKey[]).map(k => PROJ_COLUMN[k]).filter(Boolean)))
          let nextProj: any[] = []
          if (nextIds.length) {
            const { data: np, error: npErr } = await supabase
              .from("nba_player_projections")
              .select(["nba_player_id", "game_id", "injury_status", ...nextCols].join(", "))
              .in("game_id", nextIds)
              .eq("game_date", next.game_date)
              .not("proj_fp_dk", "is", null)
            if (npErr) throw new Error(`next projections: ${npErr.message}`)
            nextProj = np ?? []
          }
          const nextByPlayer = new Map<string, any>(nextProj.map(r => [r.nba_player_id, r]))
          let nextAllowed: Set<string> | null = null
          let nextCards: Map<string, any> | null = null
          if (isPro) {
            const { data: nc, error: ncErr } = await supabase
              .from("fast_break_topshot_cards")
              .select("nba_player_id, plays_left, plays_total, eligibility")
              .eq("user_id", user.id)
              .eq("run_id", runId)
              .eq("game_date", next.game_date)
            if (ncErr) throw new Error(`next cards: ${ncErr.message}`)
            // The next night's rule too: only what Top Shot marks fieldable for it (2026-11-29).
            const ncOk = ((nc ?? []) as any[]).filter(c => c.nba_player_id && (c.eligibility == null || c.eligibility === "ELIGIBLE" || c.eligibility === "GAME_STARTED"))
            nextAllowed = new Set(ncOk.map(c => c.nba_player_id))
            nextCards = new Map(ncOk.map(c => [c.nba_player_id as string, c]))
          }
          const tomorrowPlayers: ThresholdPlayer[] = []
          // Pro: tomorrow's own list, with Top Shot's plays left as of the sync (tonight's picks
          // then come off them in planTwoNights). Classic: the same wallet as tonight.
          for (const e0 of isPro ? allEligible : eligible) {
            if (nextAllowed && !nextAllowed.has(e0.nba_player_id)) continue
            const nc0 = nextCards?.get(e0.nba_player_id)
            const e = nc0
              ? { ...e0, total_allowed: nc0.plays_total, remaining_uses: nc0.plays_total == null ? null : nc0.plays_left }
              : e0
            const pr = nextByPlayer.get(e.nba_player_id)
            if (!pr) continue
            const projStats: Partial<Record<StatKey, number>> = {}
            for (const k of Object.keys(nextTargets) as StatKey[]) {
              const v = pr[PROJ_COLUMN[k]]
              if (v != null) projStats[k] = Number(v)
            }
            tomorrowPlayers.push({ ...toPlayer(e, { ...pr, game_id: pr.game_id }), proj: projStats })
          }
          if (tomorrowPlayers.length >= lineupSize && (!nextAllowed || nextAllowed.size > 0)) {
            const plan = planTwoNights(onSlate, targets, tomorrowPlayers, nextTargets, buildOpts)
            if (plan) {
              lineup = plan.tonight
              lookahead = {
                date: next.game_date,
                objective: next.objective ?? null,
                requirement: (next as { requirement?: string | null }).requirement ?? null,
                requirementCount: (next as { requirement_count?: number | null }).requirement_count ?? null,
                tonightProbability: plan.tonight.winProbability,
                tomorrowProbability: plan.tomorrowProbability,
                expectedNights: plan.expectedNights,
                greedyExpectedNights: plan.greedyExpectedNights,
                held: plan.heldForTomorrow.map(p => ({ nbaPlayerId: p.nbaPlayerId, fullName: p.fullName })),
              }
            }
          }
        }
      } catch (err) {
        console.error("[fast-break-tonight] look-ahead:", err instanceof Error ? err.message : err)
        lookaheadFailed = true
      }
    }

    // The same night with no ownership limit: what the best possible lineup's odds are,
    // and which of its players this wallet lacks or has no plays left for.
    let slateBest: { winProbability: number; missing: Array<{ nbaPlayerId: string; fullName: string | null; teamAbbr: string | null; reason: "not_owned" | "no_uses_left" }> } | null = null
    // On Pro nights the whole-slate comparison would ignore Pro's Moment restriction,
    // so it would claim odds no lineup can reach. Leave it out rather than mislead.
    if (dataStatus === "ok" && !isPro) {
      const ownedById = new Map(onSlate.map(p => [p.nbaPlayerId, p]))
      const everyone: ThresholdPlayer[] = projRows.filter(r => !startedGameIds.has(r.game_id)).map(r => {
        const owned = ownedById.get(r.nba_player_id)
        const stub = owned ?? toPlayer({ nba_player_id: r.nba_player_id, full_name: r.nba_player_id, current_team_abbr: "", remaining_uses: null }, r)
        return { ...stub, remainingUses: null }
      })
      const best = buildThresholdLineup(everyone, targets, buildOpts)
      if (best) {
        const missingIds = best.players
          .filter(p => { const o = ownedById.get(p.nbaPlayerId); return !o || !isAvailable(o) })
          .map(p => p.nbaPlayerId)
        let names = new Map<string, { full_name: string; current_team_abbr: string | null }>()
        if (missingIds.length) {
          const { data: meta, error: metaErr } = await supabase
            .from("nba_players")
            .select("id, full_name, current_team_abbr")
            .in("id", missingIds)
          if (metaErr) console.error("[fast-break-tonight] missing meta:", metaErr.message)
          names = new Map((meta ?? []).map(m => [m.id as string, m as any]))
        }
        slateBest = {
          winProbability: best.winProbability,
          missing: missingIds.map(id => ({
            nbaPlayerId: id,
            fullName: names.get(id)?.full_name ?? null,
            teamAbbr: names.get(id)?.current_team_abbr ?? null,
            reason: ownedById.has(id) ? "no_uses_left" : "not_owned",
          })),
        }
      }
    }

    // Top options per target, from this wallet's available players, for manual building.
    const options = dataStatus === "ok"
      ? onSlate
          .filter(isAvailable)
          .sort((a, b) => coverageScore(b, targets) - coverageScore(a, targets))
          .slice(0, 15)
      : []

    // The model's own record this run (fast_break_predictions, scored from box scores). A failed
    // read is reported as such, not as "no record yet", and does not sink tonight's lineup.
    let trackRecord: TrackRecord | null = null
    let trackRecordFailed = false
    {
      const { data: preds, error: predErr } = await supabase
        .from("fast_break_predictions")
        .select("predicted_p, cleared")
        .eq("run_id", runId)
        .eq("kind", "slate_best")
      if (predErr) {
        console.error("[fast-break-tonight] predictions:", predErr.message)
        trackRecordFailed = true
      } else {
        trackRecord = summarizeTrackRecord((preds ?? []) as any[])
      }
    }

    // The collector's own results this run, from the Top Shot date chips (sync). A failed read
    // reports as failed; no rows means not synced yet — never "0 nights won".
    let runRecord: RunRecord | null = null
    let runRecordFailed = false
    let runRecordPartial = false
    {
      const { data: un, error: unErr } = await supabase
        .from("fast_break_user_nights")
        .select("status")
        .eq("user_id", user.id)
        .eq("run_id", runId)
      const { count: runNights, error: rnErr } = await supabase
        .from("fast_break_nights")
        .select("game_date", { count: "exact", head: true })
        .eq("run_id", runId)
      if (unErr || rnErr || runNights == null) {
        console.error("[fast-break-tonight] user nights:", unErr?.message ?? rnErr?.message ?? "no count")
        runRecordFailed = true
      } else {
        runRecord = summarizeRunRecord((un ?? []) as any[], runNights)
        runRecordPartial = runRecord == null && (un ?? []).length > 0
      }
    }

    // The collector's own finished nights (2026-11-29): Top Shot's result for the lineup he played,
    // beside RPC's pre-tip projection for the five who counted. Its own reads: a failure says so
    // (`yourNightsFailed`), never "no finished nights", and never sinks tonight's lineup.
    let yourNights: ScoredUserNight[] = []
    let yourNightsFailed = false
    {
      const { data: ur, error: urErr } = await supabase
        .from("fast_break_user_results")
        .select("game_date, status, rank, totals, players")
        .eq("user_id", user.id)
        .eq("run_id", runId)
        .lt("game_date", gameDate)
        .order("game_date", { ascending: false })
        .limit(5)
      if (urErr) {
        console.error("[fast-break-tonight] your nights:", urErr.message)
        yourNightsFailed = true
      } else if ((ur ?? []).length) {
        const rows = (ur ?? []) as Array<{ game_date: string; status: "won" | "lost"; rank: number | null; totals: Record<string, number>; players: UserResult["players"] }>
        const dates = rows.map(r => r.game_date)
        const ids = [...new Set(rows.flatMap(r => r.players.map(p => p.nba_player_id).filter((x): x is string => !!x)))]
        const [{ data: nn, error: nnErr }, { data: sn, error: snErr }] = await Promise.all([
          supabase.from("fast_break_nights").select("game_date, targets").eq("run_id", runId).in("game_date", dates),
          supabase.from("fast_break_projection_snapshots").select("game_date, nba_player_id, stats").in("game_date", dates).in("nba_player_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]),
        ])
        if (nnErr || snErr) {
          console.error("[fast-break-tonight] your nights detail:", nnErr?.message ?? snErr?.message)
          yourNightsFailed = true
        } else {
          const tByDate = new Map((nn ?? []).map((n: any) => [n.game_date as string, (n.targets ?? {}) as Record<string, number>]))
          yourNights = rows.map(r => {
            const snaps = new Map(((sn ?? []) as any[]).filter(x => x.game_date === r.game_date).map(x => [x.nba_player_id as string, x.stats as Record<string, number>]))
            return scoreUserNight({ date: r.game_date, status: r.status, rank: r.rank, totals: r.totals ?? {}, players: r.players ?? [] }, tByDate.get(r.game_date) ?? {}, snaps)
          })
        }
      }
    }

    return NextResponse.json(
      {
        walletAddr,
        yourNights,
        yourNightsFailed,
        // Cards Top Shot marks not fieldable tonight (the night's rule, ruled out, not owned).
        notFieldable: notFieldable.length,
        cardCount: cards.length,
        lookahead,
        lookaheadFailed,
        runPlan,
        runPlanFailed,
        runRecord,
        runRecordFailed,
        runRecordPartial,
        trackRecord,
        trackRecordFailed,
        runId,
        runName: run.name,
        mode: isPro ? "pro" : "classic",
        playsSyncedFromTopShot: haveSnapshot,
        gameDate,
        dataStatus,
        objective: night?.objective ?? null,
        // Pro LINEUP REQUIREMENTS read off Top Shot (2026-11-28); count null = not synced yet.
        requirement: (night as { requirement?: string | null } | null)?.requirement ?? null,
        requirementCount: (night as { requirement_count?: number | null } | null)?.requirement_count ?? null,
        targets,
        lineupSize,
        hasCaptain: runHasCaptain(run),
        eligibleCount: eligible.length,
        onSlateCount: onSlate.length,
        startedGames: startedGameIds.size,
        startedLeftOut,
        lockedInLineup: fixed.length + (fixedBench ? 1 : 0),
        benchSub,
        lockedWithoutProjection,
        savedLineupFailed,
        lineup,
        slateBest,
        options: options.map(p => ({ ...p, outlookAlone: lineupOutlook([p], null, targets).targets })),
      },
      { headers: ROUTE_HEADERS },
    )
  } catch (err: any) {
    console.error("[fast-break-tonight]", err?.message ?? err)
    return fail("internal_error")
  }
}
