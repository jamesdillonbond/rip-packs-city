// app/api/fast-break/topshot-sync/route.ts
//
// "Sync from Top Shot": the signed-in collector's own Fast Break page, read in their browser
// (lib/fast-break/topshot-sync.ts → TOPSHOT_READER_SOURCE), lands here from RPC's Fast Break page.
// Writes, for THIS user and their pinned Top Shot wallet: the run (keyed by Top Shot's contest
// id), every night's objective and parsed targets, tonight's player list (= Pro eligibility) and
// Top Shot's own plays left. All in public.fast_break_ingest_topshot().
//
// The payload is the collector's own page as they see it — it can only describe their account,
// and the user id and wallet come from the session, never from the body.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { requireUser } from "@/lib/auth/supabase-server"
import { fetchPinnedWallet } from "@/lib/wallet/pinned-wallet"
import { cardEligibility, historicSyncSchema, normalizePlayers, topShotSyncSchema } from "@/lib/fast-break/topshot-sync"

export const dynamic = "force-dynamic"

const ROUTE_HEADERS: Record<string, string> = { "X-RPC-Route": "fast-break-topshot-sync" }
const NBA_TOP_SHOT_UUID = "95f28a17-224a-4025-96ad-adf8a4c63bfd"

function fail(error: string, status: number, detail?: unknown) {
  return NextResponse.json(detail === undefined ? { error } : { error, detail }, { status, headers: ROUTE_HEADERS })
}

export async function POST(req: NextRequest) {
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
  // Historic (league=simulation) is its own payload: tonight's legend pool, no wallet needed.
  if ((raw as { kind?: unknown } | null)?.kind === "historic") {
    const h = historicSyncSchema.safeParse(raw)
    if (!h.success) return fail("invalid_payload", 400, h.error.format())
    // Tonight's pool — only when the cards rendered (a FINAL night shows none; then only results).
    let data: unknown = null
    if (h.data.pool.length >= 5) {
      const { data: d, error } = await (supabase as any).rpc("fast_break_ingest_historic", {
        p: { contest_id: h.data.contest_id, today: h.data.today, pool: h.data.pool, user_id: user.id },
      })
      if (error) {
        console.error("[fast-break-topshot-sync] historic ingest:", error.message)
        return fail("ingest_failed", 500)
      }
      data = d
    }
    // Finished nights' results (2026-11-28), their own write: a failure is reported, the pool stands.
    let resultsFailed = false
    let resultsWritten: number | null = null
    if (h.data.results?.length) {
      const { data: rd, error: rErr } = await (supabase as any).rpc("fast_break_ingest_historic_results", {
        p: { user_id: user.id, results: h.data.results },
      })
      if (rErr) {
        console.error("[fast-break-topshot-sync] historic results:", rErr.message)
        resultsFailed = true
      } else resultsWritten = Number((rd as { nights?: number } | null)?.nights ?? 0)
    }
    // Top Shot's Historic date strip (2026-12-05), its own write: which nights have a slate at all.
    // A failure is reported; it never sinks the pool or the results.
    let scheduleFailed = false
    let scheduleWritten: number | null = null
    if (h.data.schedule?.length) {
      const rpc = supabase.rpc.bind(supabase) as unknown as (fn: string, args: unknown) => Promise<{ data: unknown; error: { message: string } | null }>
      const { data: sd, error: sErr } = await rpc("fast_break_ingest_historic_schedule", { p: { schedule: h.data.schedule } })
      if (sErr) {
        console.error("[fast-break-topshot-sync] historic schedule:", sErr.message)
        scheduleFailed = true
      } else scheduleWritten = Number((sd as { written?: number } | null)?.written ?? 0)
    }
    if (data == null && resultsFailed) return fail("ingest_failed", 500)
    return NextResponse.json({ ok: true, kind: "historic", result: data, poolWritten: data != null, resultsWritten, resultsFailed, scheduleWritten, scheduleFailed }, { headers: ROUTE_HEADERS })
  }

  const parsed = topShotSyncSchema.safeParse(raw)
  if (!parsed.success) return fail("invalid_payload", 400, parsed.error.format())

  const { wallet, ok: walletOk } = await fetchPinnedWallet(user.id, NBA_TOP_SHOT_UUID)
  if (!walletOk) return fail("wallet_lookup_failed", 500)

  const payload = {
    contest_id: parsed.data.contest_id,
    today: parsed.data.today,
    nights: parsed.data.nights,
    players: normalizePlayers(parsed.data.players),
    next_night: parsed.data.next_night
      ? { date: parsed.data.next_night.date, players: normalizePlayers(parsed.data.next_night.players) }
      : null,
    user_id: user.id,
    // Without a pinned wallet the run, nights and cards are still recorded; the uses
    // budget (which needs the wallet's Moments) is skipped.
    wallet: wallet ? wallet.toLowerCase() : null,
  }

  const { data, error } = await (supabase as any).rpc("fast_break_ingest_topshot", { p: payload })
  if (error) {
    console.error("[fast-break-topshot-sync] ingest:", error.message)
    return fail("ingest_failed", 500)
  }
  // The saved lineup is a second write. Its failure must not erase the sync that landed, and must
  // not read as success either: report it on its own field.
  let lineup: { players: number } | null = null
  let lineupFailed = false
  if (parsed.data.lineup) {
    const { data: ln, error: lnErr } = await (supabase as any).rpc("fast_break_ingest_saved_lineup", {
      p: { contest_id: parsed.data.contest_id, today: parsed.data.today, lineup: parsed.data.lineup, user_id: user.id },
    })
    if (lnErr) {
      console.error("[fast-break-topshot-sync] saved lineup:", lnErr.message)
      lineupFailed = true
    } else lineup = { players: Number((ln as { players?: number } | null)?.players ?? 0) }
  }
  // Each card's Top Shot eligibility (2026-11-29), its own write: on a Pro night with a rule it is
  // the only record of which Moments can be fielded; a failure is reported, the sync stands.
  let eligibilityFailed = false
  const days = [
    { date: parsed.data.today, cards: cardEligibility(parsed.data.players) },
    ...(parsed.data.next_night ? [{ date: parsed.data.next_night.date, cards: cardEligibility(parsed.data.next_night.players) }] : []),
  ].filter(d => d.cards.length > 0)
  if (days.length) {
    const { error: elErr } = await (supabase as any).rpc("fast_break_ingest_card_eligibility", {
      p: { contest_id: parsed.data.contest_id, user_id: user.id, days },
    })
    if (elErr) {
      console.error("[fast-break-topshot-sync] card eligibility:", elErr.message)
      eligibilityFailed = true
    }
  }
  // Pro nights' LINEUP REQUIREMENTS (2026-11-28), its own write: a failure is reported, the sync stands.
  let requirementsFailed = false
  const reqNights = parsed.data.nights.filter(n => n.requirement_count !== undefined)
  if (reqNights.length) {
    const { error: rqErr } = await (supabase as any).rpc("fast_break_ingest_night_requirements", {
      p: { contest_id: parsed.data.contest_id, nights: reqNights.map(n => ({ date: n.date, requirement_count: n.requirement_count, requirement: n.requirement ?? null })) },
    })
    if (rqErr) {
      console.error("[fast-break-topshot-sync] night requirements:", rqErr.message)
      requirementsFailed = true
    }
  }
  // Finished nights' results (2026-11-29), their own write: a failure is reported, the sync stands.
  let resultsFailed = false
  let resultsWritten: number | null = null
  // A result whose counted lineup did not read in full (fewer than 5 non-bench players — the 11-29
  // 11:24 AM PT sync kept ONE player on 4 of 6 nights) is not stored: it would overwrite a complete
  // row and be scored as if one player were the lineup.
  // ONE result per night (2026-12-13): the reader retries a night whose objective has not rendered
  // and pushes its result on EACH attempt, so a payload can carry the same date twice. The upsert
  // then fails whole ("ON CONFLICT DO UPDATE command cannot affect row a second time") and NO
  // night lands — Classic Dec 10–12 on the 12-13 11:43 AM PT sync. Keep the LAST read of a date.
  const byDate = new Map<string, NonNullable<typeof parsed.data.results>[number]>()
  for (const r of parsed.data.results ?? []) byDate.set(r.date, r)
  const readResults = [...byDate.values()]
  const completeResults = readResults.filter(r => r.players.filter(p => !p.bench).length >= 5)
  const resultsIncomplete = readResults.length - completeResults.length
  if (completeResults.length) {
    const { data: rd, error: rsErr } = await (supabase as any).rpc("fast_break_ingest_user_results", {
      p: { contest_id: parsed.data.contest_id, user_id: user.id, results: completeResults },
    })
    if (rsErr) {
      console.error("[fast-break-topshot-sync] user results:", rsErr.message)
      resultsFailed = true
    } else resultsWritten = Number((rd as { nights?: number } | null)?.nights ?? 0)
  }
  // Finished nights the page SHOWED but whose result the reader could not read (2026-12-12: Top
  // Shot relabelled "Your Rank:" as "Your place:", the reader read every finished night as null, and
  // for a day every sync reported success while no result landed). The reader sends its newest three
  // reads, so up to three are owed; fewer sent than that is reported, never silent.
  const finishedShown = parsed.data.nights.filter(n => n.status === "won" || n.status === "lost").length
  const resultsUnread = Math.max(0, Math.min(3, finishedShown) - readResults.length)
  if (resultsUnread > 0) console.warn(`[fast-break-topshot-sync] ${resultsUnread} finished night(s) shown on Top Shot but not read by the reader`)
  return NextResponse.json({ ok: true, result: data, walletPinned: !!wallet, lineup, lineupFailed, requirementsFailed, resultsWritten, resultsFailed, resultsIncomplete, resultsUnread, eligibilityFailed }, { headers: ROUTE_HEADERS })
}
