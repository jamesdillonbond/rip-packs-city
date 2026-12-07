import { describe, it, expect, beforeEach, vi } from "vitest"

// POST /api/fast-break/tonight — regular-season Fast Break (nightly stat targets).
// Pins the three-states rule: a FAILED read is a named 500, a missing night is
// `targets_unknown` (never "no targets"), and only a fully answered read builds a lineup.

const state: { tables: Record<string, any>; rpc: Record<string, any> } = { tables: {}, rpc: {} }

vi.mock("@/lib/supabase", () => {
  const makeBuilder = (table: string) => {
    const b: any = {}
    const filters: Record<string, unknown> = {}
    for (const m of ["select", "in", "not", "order", "gt", "gte", "lt", "limit"]) b[m] = () => b
    b.eq = (col: string, val: unknown) => { filters[col] = val; return b }
    b.single = async () => state.tables[table]?.single ?? { data: null, error: null }
    b.maybeSingle = async () => {
      const v = state.tables[table]?.single
      // An array answers successive maybeSingle() calls in order (tonight's night, then the next).
      if (Array.isArray(v)) return v.length > 1 ? v.shift() : v[0]
      return v ?? { data: null, error: null }
    }
    b.then = (resolve: any) => {
      const l = state.tables[table]?.list
      // A function answers per filter set (e.g. tonight's cards vs the next night's).
      resolve(typeof l === "function" ? l(filters) : l ?? { data: [], error: null })
    }
    return b
  }
  const admin: any = {
    from: (t: string) => makeBuilder(t),
    rpc: async (name: string) => state.rpc[name] ?? { data: null, error: null },
  }
  return { supabaseAdmin: admin, supabase: admin }
})

vi.mock("@/lib/fast-break/nba-feed", () => ({ nbaFeedAnsweredRecently: async () => true }))
let signedIn = true
vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => {
    if (!signedIn) throw new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 })
    return { id: "22222222-2222-4222-8222-222222222222" }
  },
}))

import { POST } from "@/app/api/fast-break/tonight/route"

const RUN_ID = "11111111-1111-4111-8111-111111111111"
const WALLET = "0xabcdef0123456789"
const DATE = "2026-11-27"

const req = (body: any, opts: { bad?: boolean } = {}) =>
  ({
    headers: new Headers(),
    json: async () => {
      if (opts.bad) throw new Error("bad json")
      return body
    },
  }) as any

const RUN = {
  id: RUN_ID, name: "Classic Run — Nov 16–29", lineup_size: 5, has_captain: true,
  start_date: "2026-11-16", end_date: "2026-11-29", objective: "thresholds",
}

function slate(n: number) {
  const ids = Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`)
  return {
    eligible: ids.map((id, i) => ({
      nba_player_id: id, full_name: `Player ${i}`, current_team_abbr: "POR", highest_tier: "RARE",
      total_allowed: 2, remaining_uses: 2, best_moment_id: `m${i}`, best_serial: 10 + i,
    })),
    proj: ids.map((id, i) => ({
      nba_player_id: id, game_id: "g1", injury_status: "ACTIVE", proj_threes: 3 + i * 0.1, proj_three_attempts: 8,
    })),
  }
}

beforeEach(() => {
  state.tables = {}
  state.rpc = {}
  signedIn = true
})

describe("POST /api/fast-break/tonight", () => {
  it("401s a signed-out caller — uses left are per collector", async () => {
    signedIn = false
    expect((await POST(req({ walletAddr: WALLET, runId: RUN_ID }))).status).toBe(401)
  })

  it("400s on malformed JSON and on a bad wallet", async () => {
    expect((await POST(req(null, { bad: true }))).status).toBe(400)
    expect((await POST(req({ walletAddr: "nope", runId: RUN_ID }))).status).toBe(400)
  })

  it("404s when the run is not found", async () => {
    const res = await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))
    expect(res.status).toBe(404)
  })

  it("500s with a named error when the targets read fails — never 'no targets'", async () => {
    state.tables.fast_break_runs = { single: { data: RUN, error: null } }
    state.tables.fast_break_nights = { single: { data: null, error: { message: "boom" } } }
    const res = await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("targets_lookup_failed")
  })

  it("500s when the eligibility read fails rather than reporting an empty roster", async () => {
    const s = slate(6)
    state.tables.fast_break_runs = { single: { data: RUN, error: null } }
    state.tables.fast_break_nights = { single: { data: { objective: "x", targets: { fg3m: 18 } }, error: null } }
    state.tables.nba_games = { list: { data: [{ id: "g1", home_team_abbr: "POR", away_team_abbr: "LAL" }], error: null } }
    state.tables.nba_player_projections = { list: { data: s.proj, error: null } }
    state.rpc.get_fb_eligible_players_v3 = { data: null, error: { message: "boom" } }
    const res = await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("eligible_rpc_failed")
  })

  it("says targets_unknown (no lineup) when tonight has games but no recorded targets", async () => {
    const s = slate(6)
    state.tables.fast_break_runs = { single: { data: RUN, error: null } }
    state.tables.fast_break_nights = { single: { data: null, error: null } }
    state.tables.nba_games = { list: { data: [{ id: "g1", home_team_abbr: "POR", away_team_abbr: "LAL" }], error: null } }
    state.tables.nba_player_projections = { list: { data: s.proj, error: null } }
    state.rpc.get_fb_eligible_players_v3 = { data: s.eligible, error: null }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.dataStatus).toBe("targets_unknown")
    expect(body.lineup).toBeNull()
  })

  it("builds five players and a bench pick — no Captain in 2026-27 — when every read answers", async () => {
    const s = slate(7)
    state.tables.fast_break_runs = { single: { data: RUN, error: null } }
    state.tables.fast_break_nights = {
      single: { data: { objective: "Combine for 18 3-Pointers Made + 40 3-Pointers Attempted", targets: { fg3m: 18, fg3a: 40 } }, error: null },
    }
    state.tables.nba_games = { list: { data: [{ id: "g1", home_team_abbr: "POR", away_team_abbr: "LAL" }], error: null } }
    state.tables.nba_player_projections = { list: { data: s.proj, error: null } }
    state.rpc.get_fb_eligible_players_v3 = { data: s.eligible, error: null }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.dataStatus).toBe("ok")
    expect(body.lineup.players).toHaveLength(5)
    // The run row still says has_captain (seeded from the playoff format); thresholds runs have none.
    expect(body.lineup.captainNbaPlayerId).toBeNull()
    expect(body.hasCaptain).toBe(false)
    expect(body.lineup.bench).toBeTruthy()
    expect(body.lineup.targets.map((t: any) => t.stat).sort()).toEqual(["fg3a", "fg3m"])
    expect(body.lineup.winProbability).toBeGreaterThan(0)
  })

  it("leaves out players whose game has started — Top Shot won't let them be added — and says how many", async () => {
    const s = slate(8)
    // Players 0–2 play in g2, which tipped off an hour ago; the other five are in g1, still to come.
    s.proj = s.proj.map((p, i) => (i < 3 ? { ...p, game_id: "g2", proj_threes: 9 } : p))
    state.tables.fast_break_runs = { single: { data: RUN, error: null } }
    state.tables.fast_break_nights = { single: { data: { objective: "Combine for 18 3-Pointers Made", targets: { fg3m: 18 } }, error: null } }
    state.tables.nba_games = { list: { data: [
      { id: "g1", home_team_abbr: "POR", away_team_abbr: "LAL", status: "scheduled", tipoff_at: new Date(Date.now() + 3600_000).toISOString() },
      { id: "g2", home_team_abbr: "BOS", away_team_abbr: "NYK", status: "scheduled", tipoff_at: new Date(Date.now() - 3600_000).toISOString() },
    ], error: null } }
    state.tables.nba_player_projections = { list: { data: s.proj, error: null } }
    state.rpc.get_fb_eligible_players_v3 = { data: s.eligible, error: null }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.startedGames).toBe(1)
    expect(body.startedLeftOut).toBe(3)
    // The three best shooters are in the started game, so they are NOT in the lineup.
    const ids = body.lineup.players.map((p: any) => p.nbaPlayerId)
    for (let i = 0; i < 3; i++) expect(ids).not.toContain(`00000000-0000-4000-8000-00000000000${i}`)
  })

  it("keeps a starter LOCKED in the saved lineup (his game started), counts him, and fills only the open slots", async () => {
    const s = slate(8)
    // Player 0 is in g2, which has tipped; he is in the collector's saved lineup → locked, kept.
    // Player 1 is in g2 too but NOT in the lineup → left out. Players 2–7 are in g1 (still to come).
    s.proj = s.proj.map((p, i) => (i < 2 ? { ...p, game_id: "g2", proj_threes: 9 } : p))
    state.tables.fast_break_runs = { single: { data: RUN, error: null } }
    state.tables.fast_break_nights = { single: { data: { objective: "Combine for 18 3-Pointers Made", targets: { fg3m: 18 } }, error: null } }
    state.tables.nba_games = { list: { data: [
      { id: "g1", home_team_abbr: "POR", away_team_abbr: "LAL", status: "scheduled", tipoff_at: new Date(Date.now() + 3600_000).toISOString() },
      { id: "g2", home_team_abbr: "BOS", away_team_abbr: "NYK", status: "live", tipoff_at: new Date(Date.now() - 3600_000).toISOString() },
    ], error: null } }
    state.tables.nba_player_projections = { list: { data: s.proj, error: null } }
    state.rpc.get_fb_eligible_players_v3 = { data: s.eligible, error: null }
    state.tables.fast_break_saved_lineup = { list: { data: [
      { player_name: "Player 0", nba_player_id: s.eligible[0].nba_player_id, on_bench: false, locked: false, captured_at: new Date(Date.now() - 7200_000).toISOString() }, // synced before tip-off
      { player_name: "Player 5", nba_player_id: s.eligible[5].nba_player_id, on_bench: true, locked: false },
    ], error: null } }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    const ids = body.lineup.players.map((p: any) => p.nbaPlayerId)
    expect(ids).toContain(s.eligible[0].nba_player_id) // locked starter kept
    expect(body.lineup.players.find((p: any) => p.nbaPlayerId === s.eligible[0].nba_player_id).locked).toBe(true)
    expect(ids).not.toContain(s.eligible[1].nba_player_id) // started, not his → left out
    expect(body.lineup.players).toHaveLength(5)
    // The slate has tipped, so the saved bench is locked too — and is not used as a starter.
    expect(body.lineup.bench.nbaPlayerId).toBe(s.eligible[5].nba_player_id)
    expect(ids).not.toContain(s.eligible[5].nba_player_id)
    expect(body.lockedInLineup).toBe(2)
    // His 9 projected threes count toward the 18.
    expect(body.lineup.targets[0].projected).toBeGreaterThan(9)
  })

  it("trusts Top Shot's open slot when it was read AFTER tip-off (a ruled-out player can still be swapped)", async () => {
    const s = slate(8)
    s.proj = s.proj.map((p, i) => (i < 2 ? { ...p, game_id: "g2", proj_threes: 9 } : p))
    state.tables.fast_break_runs = { single: { data: RUN, error: null } }
    state.tables.fast_break_nights = { single: { data: { objective: "Combine for 18 3-Pointers Made", targets: { fg3m: 18 } }, error: null } }
    state.tables.nba_games = { list: { data: [
      { id: "g1", home_team_abbr: "POR", away_team_abbr: "LAL", status: "scheduled", tipoff_at: new Date(Date.now() + 3600_000).toISOString() },
      { id: "g2", home_team_abbr: "BOS", away_team_abbr: "NYK", status: "live", tipoff_at: new Date(Date.now() - 3600_000).toISOString() },
    ], error: null } }
    state.tables.nba_player_projections = { list: { data: s.proj, error: null } }
    state.rpc.get_fb_eligible_players_v3 = { data: s.eligible, error: null }
    const after = new Date(Date.now() - 60_000).toISOString() // read 59 min after g2 tipped
    state.tables.fast_break_saved_lineup = { list: { data: [
      // Top Shot still showed "Remove Player 0 from Slot 1" after his game started → open (ruled out).
      { player_name: "Player 0", nba_player_id: s.eligible[0].nba_player_id, on_bench: false, locked: false, captured_at: after },
      { player_name: "Player 1", nba_player_id: s.eligible[1].nba_player_id, on_bench: false, locked: true, captured_at: after },
    ], error: null } }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    const ids = body.lineup.players.map((p: any) => p.nbaPlayerId)
    expect(ids).not.toContain(s.eligible[0].nba_player_id) // not forced in: his slot is open
    expect(ids).toContain(s.eligible[1].nba_player_id) // Top Shot said locked → kept
    expect(body.lockedInLineup).toBe(1)
  })

  it("a ruled-out saved starter left in: the locked bench subs in and is counted in his slot (11-28 Giddey/SGA)", async () => {
    const s = slate(8)
    // Every game has tipped (g2): nobody can be added. Players 0–3 locked starters, 4 = Giddey
    // (OUT, still open on Top Shot after tip-off), 5 = SGA locked on the bench.
    s.proj = s.proj.map((p, i) => ({ ...p, game_id: "g2", proj_threes: 4, ...(i === 4 ? { injury_status: "OUT" } : {}) }))
    state.tables.fast_break_runs = { single: { data: RUN, error: null } }
    state.tables.fast_break_nights = { single: { data: { objective: "Combine for 18 3-Pointers Made", targets: { fg3m: 18 } }, error: null } }
    state.tables.nba_games = { list: { data: [
      { id: "g2", home_team_abbr: "BOS", away_team_abbr: "NYK", status: "live", tipoff_at: new Date(Date.now() - 3600_000).toISOString() },
    ], error: null } }
    state.tables.nba_player_projections = { list: { data: s.proj, error: null } }
    state.rpc.get_fb_eligible_players_v3 = { data: s.eligible, error: null }
    const after = new Date(Date.now() - 60_000).toISOString()
    state.tables.fast_break_saved_lineup = { list: { data: [
      ...[0, 1, 2, 3].map(i => ({ player_name: `Player ${i}`, nba_player_id: s.eligible[i].nba_player_id, on_bench: false, locked: true, captured_at: after })),
      { player_name: "Josh Giddey", nba_player_id: s.eligible[4].nba_player_id, on_bench: false, locked: false, captured_at: after },
      { player_name: "Shai Gilgeous-Alexander", nba_player_id: s.eligible[5].nba_player_id, on_bench: true, locked: true, captured_at: after },
    ], error: null } }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.lineup).not.toBeNull()
    const ids = body.lineup.players.map((p: any) => p.nbaPlayerId)
    expect(ids).toHaveLength(5)
    const sub = body.lineup.players.find((p: any) => p.nbaPlayerId === s.eligible[5].nba_player_id)
    expect(sub.subFor).toBe("Josh Giddey")
    expect(ids).not.toContain(s.eligible[4].nba_player_id)
    expect(body.lineup.bench).toBeNull() // the bench is spent, not re-shown as an idle sub
    expect(body.benchSub).toEqual({ out: "Josh Giddey", sub: "Player 5" })
    // Five players × 4 projected threes count toward the 18.
    expect(body.lineup.targets[0].projected).toBeCloseTo(20, 0)
  })

  it("scores the collector's own finished night against RPC's pre-tip projection for the five who counted", async () => {
    const s = slate(7)
    readyNight(s)
    state.tables.fast_break_nights.list = { data: [{ game_date: "2026-11-26", targets: { ast: 32 } }], error: null, count: 14 }
    state.tables.fast_break_user_results = { list: { data: [{
      game_date: "2026-11-26", status: "lost", rank: 580, totals: { Assists: 31 },
      players: [
        { name: "A A", bench: false, sub_for: "Out Guy", not_needed: false, nba_player_id: "a" },
        { name: "B B", bench: false, sub_for: null, not_needed: false, nba_player_id: "b" },
        { name: "D D", bench: false, sub_for: null, not_needed: false, nba_player_id: "d" },
        { name: "E E", bench: false, sub_for: null, not_needed: false, nba_player_id: "e" },
        { name: "F F", bench: false, sub_for: null, not_needed: false, nba_player_id: "f" },
        { name: "C C", bench: true, sub_for: null, not_needed: true, nba_player_id: "c" },
      ],
    }], error: null } }
    state.tables.fast_break_projection_snapshots = { list: { data: [
      { game_date: "2026-11-26", nba_player_id: "a", stats: { ast: 20 } },
      { game_date: "2026-11-26", nba_player_id: "b", stats: { ast: 4.5 } },
      { game_date: "2026-11-26", nba_player_id: "d", stats: { ast: 3 } },
      { game_date: "2026-11-26", nba_player_id: "e", stats: { ast: 3 } },
      { game_date: "2026-11-26", nba_player_id: "f", stats: { ast: 3 } },
    ], error: null } }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.yourNightsFailed).toBe(false)
    const n = body.yourNights[0]
    expect(n).toMatchObject({ date: "2026-11-26", status: "lost", rank: 580, subIn: { name: "A A", for: "Out Guy" }, counted: ["A A", "B B", "D D", "E E", "F F"], incomplete: false })
    expect(n.targets).toEqual([{ stat: "ast", label: "Assists", target: 32, actual: 31, projected: 33.5 }])
    expect(n.probability).toBeGreaterThan(0)
  })

  it("names a failed finished-nights read instead of showing none, and keeps tonight's lineup", async () => {
    const s = slate(7)
    readyNight(s)
    state.tables.fast_break_user_results = { list: { data: null, error: { message: "timeout" } } }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.yourNightsFailed).toBe(true)
    expect(body.yourNights).toEqual([])
    expect(body.lineup).not.toBeNull()
  })

  it("says the run has ended instead of showing an ended run over tonight's games (11-30, before the next run is synced)", async () => {
    const s = slate(7)
    readyNight(s)
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: "2026-11-30" }))).json()
    expect(body.dataStatus).toBe("run_ended")
    expect(body.lineup).toBeNull()
  })

  it("passes the night's Pro lineup rule through, and null when the night was never read", async () => {
    const s = slate(7)
    readyNight(s)
    state.tables.fast_break_nights.single.data = { ...state.tables.fast_break_nights.single.data, requirement: "Only Moments with the Rookie Year badge can be fielded.", requirement_count: 1 }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.requirement).toBe("Only Moments with the Rookie Year badge can be fielded.")
    expect(body.requirementCount).toBe(1)
    readyNight(s)
    const body2 = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body2.requirement).toBeNull()
    expect(body2.requirementCount).toBeNull()
  })

  it("names a failed saved-lineup read instead of treating it as no lineup", async () => {
    const s = slate(7)
    readyNight(s)
    state.tables.fast_break_saved_lineup = { list: { data: null, error: { message: "timeout" } } }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.savedLineupFailed).toBe(true)
    expect(body.lineup.players).toHaveLength(5)
  })

  function readyNight(s: ReturnType<typeof slate>, run: any = RUN) {
    state.tables.fast_break_runs = { single: { data: run, error: null } }
    state.tables.fast_break_nights = {
      single: { data: { objective: "Combine for 18 3-Pointers Made", targets: { fg3m: 18 } }, error: null },
    }
    state.tables.nba_games = { list: { data: [{ id: "g1", home_team_abbr: "POR", away_team_abbr: "LAL" }], error: null } }
    state.tables.nba_player_projections = { list: { data: s.proj, error: null } }
    state.rpc.get_fb_eligible_players_v3 = { data: s.eligible, error: null }
  }
  const PRO_RUN = { ...RUN, name: "Pro Run — Nov 16–29", mode: "pro" }

  it("500s when the synced Top Shot cards read fails — never a lineup built without them", async () => {
    readyNight(slate(7))
    state.tables.fast_break_topshot_cards = { list: { data: null, error: { message: "boom" } } }
    const res = await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("topshot_cards_lookup_failed")
  })

  it("on a Pro night with no synced eligible list says pro_eligibility_unknown, not 'no eligible players'", async () => {
    readyNight(slate(7), PRO_RUN)
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.dataStatus).toBe("pro_eligibility_unknown")
    expect(body.mode).toBe("pro")
    expect(body.lineup).toBeNull()
  })

  it("on a Pro night picks only from the players Top Shot lists and drops the whole-slate comparison", async () => {
    const s = slate(8)
    readyNight(s, PRO_RUN)
    const allowed = s.eligible.slice(0, 6).map(e => e.nba_player_id)
    state.tables.fast_break_topshot_cards = {
      list: { data: allowed.map(id => ({ nba_player_id: id, plays_left: 1, plays_total: 2 })), error: null },
    }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.dataStatus).toBe("ok")
    expect(body.playsSyncedFromTopShot).toBe(true)
    const picked = [...body.lineup.players.map((p: any) => p.nbaPlayerId), body.lineup.bench?.nbaPlayerId].filter(Boolean)
    for (const id of picked) expect(allowed).toContain(id)
    expect(body.slateBest).toBeNull()
  })

  it("fields only cards Top Shot marks fieldable: a Pro rule's REQUIREMENT_NOT_MET and a Classic PLAYER_OUT are left out", async () => {
    const s = slate(8)
    readyNight(s, PRO_RUN)
    const ids = s.eligible.map(e => e.nba_player_id)
    // Pro 11-29: everything synced, only six pass the night's rule.
    state.tables.fast_break_topshot_cards = {
      list: { data: ids.map((id, i) => ({ nba_player_id: id, plays_left: 1, plays_total: 2, eligibility: i < 6 ? "ELIGIBLE" : "REQUIREMENT_NOT_MET" })), error: null },
    }
    let body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.dataStatus).toBe("ok")
    let picked = [...body.lineup.players.map((p: any) => p.nbaPlayerId), body.lineup.bench?.nbaPlayerId].filter(Boolean)
    for (const id of picked) expect(ids.slice(0, 6)).toContain(id)
    expect(body.notFieldable).toBe(2)
    expect(body.cardCount).toBe(8)

    // Classic: the best projection is ruled out; GAME_STARTED and no value stay as before.
    const c = slate(7)
    readyNight(c)
    const best = c.eligible[6].nba_player_id
    state.tables.fast_break_topshot_cards = {
      list: { data: [{ nba_player_id: best, plays_left: 2, plays_total: 2, eligibility: "PLAYER_OUT" },
        { nba_player_id: c.eligible[0].nba_player_id, plays_left: 2, plays_total: 2, eligibility: "GAME_STARTED" },
        { nba_player_id: c.eligible[1].nba_player_id, plays_left: 2, plays_total: 2, eligibility: null }], error: null },
    }
    body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    picked = [...body.lineup.players.map((p: any) => p.nbaPlayerId), body.lineup.bench?.nbaPlayerId].filter(Boolean)
    expect(picked).not.toContain(best)
    expect(body.notFieldable).toBe(1)
  })

  it("takes plays left from the synced Top Shot cards over RPC's own count", async () => {
    const s = slate(7)
    readyNight(s)
    // RPC thinks everyone has 2 left; Top Shot says player 6 (the best projection) has none.
    const best = s.eligible[6].nba_player_id
    state.tables.fast_break_topshot_cards = {
      list: { data: [{ nba_player_id: best, plays_left: 0, plays_total: 2 }], error: null },
    }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.dataStatus).toBe("ok")
    expect(body.lineup.players.map((p: any) => p.nbaPlayerId)).not.toContain(best)
    expect(body.lineup.bench?.nbaPlayerId).not.toBe(best)
  })

  it("returns the collector's synced run record, and flags a failed read instead of a zero record", async () => {
    readyNight(slate(7))
    state.tables.fast_break_nights.list = { data: null, count: 4, error: null }
    state.tables.fast_break_user_nights = { list: { data: [{ status: "won" }, { status: "won" }, { status: "lost" }, { status: "open" }], error: null } }
    let body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.runRecord).toEqual({ won: 2, lost: 1, missed: 0, toPlay: 1, awaitingScore: 0 })
    expect(body.runRecordFailed).toBe(false)

    // Fewer synced results than the run has nights: partial, never a short record.
    state.tables.fast_break_nights.list = { data: null, count: 13, error: null }
    body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.runRecord).toBeNull()
    expect(body.runRecordPartial).toBe(true)
    state.tables.fast_break_nights.list = { data: null, count: 4, error: null }
    state.tables.fast_break_user_nights = { list: { data: null, error: { message: "boom" } } }
    const res = await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))
    expect(res.status).toBe(200) // tonight's lineup still builds
    body = await res.json()
    expect(body.runRecord).toBeNull()
    expect(body.runRecordFailed).toBe(true)
    expect(body.lineup).not.toBeNull()
  })

  it("holds a one-play star for tomorrow when that wins more nights over the two (Classic)", async () => {
    const ids = ["big", "a", "b", "c", "d", "e", "f"].map((k, i) => `00000000-0000-4000-8000-00000000010${i}`)
    const pts = [26, 21, 21, 21, 21, 20, 20]
    const reb = [14, 4, 4, 4, 4, 4, 4]
    state.tables.fast_break_runs = { single: { data: RUN, error: null } }
    state.tables.fast_break_nights = {
      single: [
        { data: { objective: "Combine for 95 Points", targets: { pts: 95 } }, error: null },
        { data: { game_date: "2026-11-28", objective: "Combine for 26 Rebounds", targets: { reb: 26 } }, error: null },
      ],
      list: { data: null, count: 2, error: null },
    }
    state.tables.nba_games = { list: { data: [{ id: "g1", home_team_abbr: "POR", away_team_abbr: "LAL" }], error: null } }
    state.tables.nba_player_projections = {
      list: { data: ids.map((id, i) => ({ nba_player_id: id, game_id: "g1", injury_status: "ACTIVE", proj_points: pts[i], proj_rebounds: reb[i] })), error: null },
    }
    state.rpc.get_fb_eligible_players_v3 = {
      data: ids.map((id, i) => ({
        nba_player_id: id, full_name: i === 0 ? "Big Man" : `Guard ${i}`, current_team_abbr: "POR", highest_tier: "RARE",
        total_allowed: i === 0 ? 1 : null, remaining_uses: i === 0 ? 1 : null, best_moment_id: `m${i}`, best_serial: 5,
      })),
      error: null,
    }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.dataStatus).toBe("ok")
    expect(body.lookahead.held.map((h: any) => h.fullName)).toEqual(["Big Man"])
    expect(body.lineup.players.map((p: any) => p.fullName)).not.toContain("Big Man")
    expect(body.lookahead.expectedNights).toBeGreaterThan(body.lookahead.greedyExpectedNights)
  })

  it("plans a Pro night ahead only from the next night's own synced list — none synced, no look-ahead", async () => {
    const s = slate(7)
    readyNight(s, PRO_RUN)
    state.tables.fast_break_nights.single = [
      { data: { objective: "Combine for 18 3-Pointers Made", targets: { fg3m: 18 } }, error: null },
      { data: { game_date: "2026-11-28", objective: "Combine for 30 Rebounds", targets: { reb: 30 } }, error: null },
    ]
    const tonightCards = s.eligible.map(e => ({ nba_player_id: e.nba_player_id, plays_left: 2, plays_total: 2 }))
    state.tables.fast_break_topshot_cards = {
      list: (f: any) => ({ data: f.game_date === DATE ? tonightCards : [], error: null }),
    }
    let body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.dataStatus).toBe("ok")
    expect(body.lookahead).toBeNull()

    // With the next night's list synced, the plan runs — and only from that list.
    state.tables.fast_break_nights.single = [
      { data: { objective: "Combine for 18 3-Pointers Made", targets: { fg3m: 18 } }, error: null },
      { data: { game_date: "2026-11-29", objective: "Combine for 10 3-Pointers Made", targets: { fg3m: 10 } }, error: null },
    ]
    state.tables.fast_break_topshot_cards = {
      list: (f: any) => ({ data: f.game_date === DATE ? tonightCards : tonightCards.slice(0, 6), error: null }),
    }
    body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.lookahead).not.toBeNull()
    expect(body.lookahead.date).toBe("2026-11-29")
  })

  // Whole-run plan (Trevor 2026-11-30: "optimizing for the entire run with the amount of uses I
  // have"). The star is needed TWO nights out, which a one-night look-ahead cannot see.
  it("holds a one-play star for a night two days out when that wins more nights over the run (Classic)", async () => {
    const ids = ["big", "a", "b", "c", "d", "e", "f"].map((k, i) => `00000000-0000-4000-8000-00000000020${i}`)
    const pts = [26, 21, 21, 21, 21, 20, 20]
    const reb = [14, 4, 4, 4, 4, 4, 4]
    const ast = [2, 3, 3, 3, 3, 3, 3]
    state.tables.fast_break_runs = { single: { data: RUN, error: null } }
    state.tables.fast_break_nights = {
      single: { data: { objective: "Combine for 95 Points", targets: { pts: 95 } }, error: null },
      list: {
        data: [
          { game_date: "2026-11-28", objective: "Combine for 5 Assists", targets: { ast: 5 }, requirement: null, requirement_count: 0 },
          { game_date: "2026-11-29", objective: "Combine for 26 Rebounds", targets: { reb: 26 }, requirement: null, requirement_count: 0 },
        ],
        count: 3,
        error: null,
      },
    }
    state.tables.nba_games = {
      list: (f: any) => f.game_date === DATE
        ? { data: [{ id: "g1", home_team_abbr: "POR", away_team_abbr: "LAL" }], error: null }
        : { data: [
            { game_date: "2026-11-28", home_team_abbr: "POR", away_team_abbr: "LAL" },
            { game_date: "2026-11-29", home_team_abbr: "POR", away_team_abbr: "DEN" },
          ], error: null },
    }
    const projRows = ids.map((id, i) => ({ nba_player_id: id, game_id: "g1", injury_status: "ACTIVE", proj_points: pts[i], proj_rebounds: reb[i], proj_assists: ast[i] }))
    state.tables.nba_player_projections = { list: { data: projRows, error: null } }
    state.rpc.get_fb_latest_projections = { data: projRows.map(r => ({ ...r, game_date: DATE })), error: null }
    state.rpc.get_fb_eligible_players_v3 = {
      data: ids.map((id, i) => ({
        nba_player_id: id, full_name: i === 0 ? "Big Man" : `Guard ${i}`, current_team_abbr: "POR", highest_tier: "RARE",
        total_allowed: i === 0 ? 1 : null, remaining_uses: i === 0 ? 1 : null, best_moment_id: `m${i}`, best_serial: 5,
      })),
      error: null,
    }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.dataStatus).toBe("ok")
    expect(body.runPlanFailed).toBe(false)
    expect(body.lookahead).toBeNull()
    expect(body.lineup.players.map((p: any) => p.fullName)).not.toContain("Big Man")
    expect(body.runPlan.held).toEqual([{ nbaPlayerId: ids[0], fullName: "Big Man", nights: ["2026-11-29"] }])
    expect(body.runPlan.nights.map((n: any) => n.date)).toEqual([DATE, "2026-11-28", "2026-11-29"])
    expect(body.runPlan.nights[2].players.map((p: any) => p.fullName)).toContain("Big Man")
    expect(body.runPlan.expectedNights).toBeGreaterThan(body.runPlan.greedyExpectedNights)
  })

  it("applies a later Pro night's rule to the wallet's Moments, and never plans a night whose rule it cannot read", async () => {
    const s = slate(7)
    readyNight(s, PRO_RUN)
    state.tables.fast_break_nights.list = {
      data: [
        { game_date: "2026-11-28", objective: "Combine for 12 3-Pointers Made", targets: { fg3m: 12 },
          requirement: "Only Moments with the Rookie Year badge can be fielded.", requirement_count: 1 },
        { game_date: "2026-11-29", objective: "Combine for 12 3-Pointers Made", targets: { fg3m: 12 },
          requirement: "Only Rare or higher Moments of players under 25 can be fielded.", requirement_count: 1 },
      ],
      count: 3,
      error: null,
    }
    const tonightCards = s.eligible.map(e => ({ nba_player_id: e.nba_player_id, plays_left: 2, plays_total: 2 }))
    state.tables.fast_break_topshot_cards = { list: (f: any) => ({ data: f.game_date === DATE ? tonightCards : [], error: null }) }
    state.tables.nba_games = {
      list: (f: any) => f.game_date === DATE
        ? { data: [{ id: "g1", home_team_abbr: "POR", away_team_abbr: "LAL" }], error: null }
        : { data: [
            { game_date: "2026-11-28", home_team_abbr: "POR", away_team_abbr: "LAL" },
            { game_date: "2026-11-29", home_team_abbr: "POR", away_team_abbr: "LAL" },
          ], error: null },
    }
    state.rpc.get_fb_latest_projections = { data: s.proj.map(r => ({ ...r, game_date: DATE })), error: null }
    // Players 1–5 carry a Rookie Year Moment; 0 and 6 do not.
    state.rpc.get_fb_player_moment_traits = {
      data: s.eligible.map((e, i) => ({ nba_player_id: e.nba_player_id, set_names: ["Base Set"], badges: i >= 1 && i <= 5 ? ["Rookie Year"] : [] })),
      error: null,
    }
    const body = await (await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))).json()
    expect(body.dataStatus).toBe("ok")
    expect(body.runPlan).not.toBeNull()
    const ruled = body.runPlan.nights.find((n: any) => n.date === "2026-11-28")
    expect(ruled.players.map((p: any) => p.fullName).sort()).toEqual(["Player 1", "Player 2", "Player 3", "Player 4", "Player 5"])
    const unread = body.runPlan.nights.find((n: any) => n.date === "2026-11-29")
    // Absence of the false claim: an unreadable rule is not "anyone can be fielded".
    expect(unread.players).toEqual([])
    expect(unread.probability).toBeNull()
    expect(unread.unplannedReason).toBe("rule_unknown")
  })

  it("drops the run plan on a failed read and falls back to the one-night look-ahead, keeping tonight's lineup", async () => {
    readyNight(slate(7))
    state.tables.fast_break_nights.list = {
      data: [{ game_date: "2026-11-28", objective: "x", targets: { fg3m: 10 }, requirement: null, requirement_count: 0 }],
      count: 2, error: null,
    }
    state.rpc.get_fb_latest_projections = { data: null, error: { message: "boom" } }
    const res = await POST(req({ walletAddr: WALLET, runId: RUN_ID, gameDate: DATE }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.runPlan).toBeNull()
    expect(body.runPlanFailed).toBe(true)
    expect(body.lineup).not.toBeNull()
  })
})
