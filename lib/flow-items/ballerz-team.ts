// lib/flow-items/ballerz-team.ts
//
// A BALLERZ team's header (size, ratings, how many of its Ballerz RPC has found in
// a wallet, and who holds the most), kept between visits.
//
// WHY (2026-12-26). The header is one database function, get_ballerz_team_summary.
// For a team of 254 it touches 12,780 blocks, and when the database has not served
// that team lately the read runs past the 8 s limit. In the 23 hours to 9:20 PM PT
// that was 40 failed reads: 25 on 21 team pages and 15 on the Market's team filter,
// each one a visitor shown "Couldn't load this team's summary". Each team is opened
// a few times a day, so nearly every visit is the first in hours and meets the
// database cold. A cheaper function is written and waits for Trevor's word
// (docs/pending-sql/20261226-ballerz-team-summary-probes-per-baller.sql). This file
// changes what a visitor sees until then, and costs nothing after.
//
// WHAT THE ANSWER IS MADE OF, and why keeping it is honest. The team's size and
// ratings come from the minted set, which does not change. The wallet figures come
// from the holder check, which rewrites every Baller's holder in one pass of about
// four minutes, once a day at 3:17 AM PT (`ballerz-holder-census`: 12-24, 12-25
// and 12-26, plus two runs by hand on 12-24). At 9:30 PM PT on 12-26 the newest
// check on any Baller was from 9:33 that morning. So an answer read an hour ago
// and one read now are, almost always, the same answer. The header prints when
// its answer was read (`read_at`, "Wallet figures read 3 h ago"), so a kept one
// never passes as new.
//
// WHAT A VISITOR GETS (lib/analytics/kept-read.ts has the mechanics):
//   - an answer read in the last TEAM_MAX_AGE_MS: served at once. Past
//     TEAM_KEEP_SECONDS a fresh read is started behind the request for the next
//     visitor; if that read fails the kept answer stays;
//   - an older answer: the request waits for a fresh read. If that read fails and
//     the kept answer is no older than TEAM_LAST_ANSWER_MS, the visitor gets the
//     kept answer with its own time, and the failed read is logged at error level;
//   - nothing kept, or only an answer older than that: the header says it couldn't
//     load, as before, and ONE line is logged that says so ("header not shown for").
//     That line is the count of failed headers; the read's own failure line is not,
//     because it is also written when a refresh fails behind a request.
//
// ONLY A TEAM THAT EXISTS IS KEPT. On the Market page the team is the visitor's
// own text (?team=). The function answers NULL for a name no minted Baller is on;
// that is thrown as NoSuchTeam and never kept, so an invented name costs one read,
// as it did before, and leaves nothing behind. There are 55 teams (12-26).

import { keptReader } from "@/lib/analytics/kept-read"
import { readBallerzTeam, type BallerzTeam, type Read } from "@/lib/flow-items/read"

export const TEAM_KEEP_SECONDS = 1800
export const TEAM_MAX_AGE_MS = 6 * 60 * 60_000
export const TEAM_LAST_ANSWER_MS = 24 * 60 * 60_000

class NoSuchTeam extends Error {}

interface KeptTeam {
  team: BallerzTeam
  readAt: number
}

async function readTeamOrThrow(team: string): Promise<KeptTeam> {
  const r = await readBallerzTeam(team)
  if (!r.ok) throw new Error(r.error)
  if (r.value === null) throw new NoSuchTeam(team)
  // Checked HERE, before anything is kept: an answer for another team must not be kept under this one.
  if (r.value.team !== team) throw new Error("the answer is another team's summary")
  return { team: r.value, readAt: Date.now() }
}

const keptTeam = keptReader<KeptTeam>({
  // Bump when BallerzTeam's shape changes: nothing else retires a kept copy.
  cacheKey: "ballerz-team-v1",
  label: "flow-items/ballerz-team",
  keepSeconds: TEAM_KEEP_SECONDS,
  maxAgeMs: TEAM_MAX_AGE_MS,
  lastAnswerMs: TEAM_LAST_ANSWER_MS,
  isAnswer: (e) => e instanceof NoSuchTeam,
  read: readTeamOrThrow,
  readAtMs: (v) => (v && typeof v.readAt === "number" && Number.isFinite(v.readAt) ? v.readAt : null),
})

/**
 * One team's header with the time it was read, { ok: true, value: null } when no minted
 * Baller is on a team of that name, or { ok: false } when the read failed and nothing
 * recent enough is kept.
 */
export async function readBallerzTeamKept(team: string): Promise<Read<BallerzTeam | null>> {
  try {
    const k = await keptTeam(team)
    return { ok: true, value: { ...k.team, read_at: new Date(k.readAt).toISOString() } }
  } catch (e) {
    if (e instanceof NoSuchTeam) return { ok: true, value: null }
    const error = e instanceof Error ? e.message : String(e)
    // The ONE line that means a visitor was shown "couldn't load". The read's own failure line
    // is also written when a refresh fails behind a request, where the visitor got the kept
    // header, so that line cannot be counted as a failed page. Count this one.
    console.error(`[flow-items/ballerz-team] header not shown for ${JSON.stringify(team.slice(0, 60))}: no answer kept within ${TEAM_LAST_ANSWER_MS / 3_600_000} h (${error})`)
    return { ok: false, error }
  }
}
