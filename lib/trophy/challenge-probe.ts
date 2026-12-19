// lib/trophy/challenge-probe.ts
//
// Server-side existence read for /trophy-challenges/<slug> (2026-11-06).
//
// Before this, the page shell answered HTTP 200 for ANY slug and only the
// client learned (from the API's 404) that the challenge did not exist — a soft
// 404. The page now asks once, server-side, and calls notFound() on a slug the
// database says is unknown.
//
// ⚠ THREE outcomes, never two (CLAUDE.md "Honesty"):
//   found    — the challenge exists; its title feeds <title>.
//   missing  — the read SUCCEEDED and returned NULL (the RPC's documented
//              answer for an unknown slug). Only this one may become a 404.
//   unknown  — the read FAILED or overran its budget. The page still renders and
//              ChallengeBoardClient shows its own retry notice. A failed read must
//              never be published as "this challenge does not exist".

import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { supabase } from "@/lib/supabase"
import { challengeBoardToken } from "@/lib/trophy/challenge-copy"

export type ChallengeProbe =
  | { kind: "found"; title: string; tagline: string | null; entryCount?: number | null; cardToken?: string | null }
  | { kind: "missing" }
  | { kind: "unknown" }

export const CHALLENGE_PROBE_TIMEOUT_MS = 3000
/** Six, not one (2026-11-07, #239): the board card's token needs the entries it draws. */
// 48 (was 6, 12-12): the card reads the showcase case wherever it sits among the entries.
export const CHALLENGE_PROBE_ENTRIES = 48
/**
 * The PAGE probe reads ONE entry (12-19). It uses only the challenge row, entry_count and
 * challengeBoardToken — which since showcase-v3 keys on the challenge's title/tagline/rules,
 * never on entry contents (it only needs `entries` to be an array). At 48 the probe read a
 * 111 KB payload and hit its 3 s budget 15x in 20 h on blazers-legends-3j; at 1 it is
 * 7.9 KB, 50 ms / 6.6k buffers warm (vs 253 ms / 11.7k), with identical challenge + count.
 * CHALLENGE_PROBE_ENTRIES stays 48 for the OG / card-warm / email routes that DRAW entries.
 */
export const CHALLENGE_PAGE_PROBE_ENTRIES = 1

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function probeTrophyChallenge(db: any, slug: string): Promise<ChallengeProbe> {
  try {
    const { data, error } = await withBoardBudget(
      // One entry: the token no longer depends on entry contents (see above).
      db.rpc("get_trophy_challenge_entries", { p_slug: slug, p_limit: CHALLENGE_PAGE_PROBE_ENTRIES }) as Promise<{ data: unknown; error: unknown }>,
      "probe",
      CHALLENGE_PROBE_TIMEOUT_MS,
      "trophy-challenges/",
    )
    if (error) {
      console.error("[trophy-challenges/probe]", error)
      return { kind: "unknown" }
    }
    if (data == null) return { kind: "missing" }
    const ch = (data as { challenge?: { title?: unknown; tagline?: unknown } }).challenge
    const count = (data as { entry_count?: unknown }).entry_count
    if (!ch || typeof ch.title !== "string" || ch.title.trim() === "") {
      // A body we cannot read is not evidence of absence.
      return { kind: "unknown" }
    }
    return {
      kind: "found",
      title: ch.title,
      tagline: typeof ch.tagline === "string" ? ch.tagline : null,
      // For the link preview's line; null (not 0) when the payload lacked it.
      entryCount: typeof count === "number" ? count : null,
      // The board card's content token (#239) — from the same six entries the card draws.
      cardToken: challengeBoardToken(data),
    }
  } catch (e) {
    console.error("[trophy-challenges/probe]", e instanceof Error ? e.message : e)
    return { kind: "unknown" }
  }
}

/** The page's entry point: the anon client (the RPC is granted to anon). */
export function probeTrophyChallengeLive(slug: string): Promise<ChallengeProbe> {
  return probeTrophyChallenge(supabase, slug)
}
