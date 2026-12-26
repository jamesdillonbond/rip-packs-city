// app/api/public/trophy-challenges/live/route.ts
//
// GET → { challenges: LiveChallenge[] } — every trophy challenge open right now, for the "Live now"
// banner on the home page and the dashboard (2026-12-12, Trevor: "Make sure there's a clear CTA and
// visibility on the homepage and dashboard, driving towards this").
//
// Each item: slug, title, the one-line rule, the stored showcase thumbnails (rules.card_showcase —
// the same six the link card shows), ends_at, and `reward: true` only when a reward drop for the
// challenge's finishers exists (draft / sealed / open). A failed reward read leaves `reward` false
// rather than failing the banner — the banner then simply doesn't promise a pack.
// A failed challenge read → 503 (the banner renders nothing; never "no challenge").
//
// 2026-12-20 (Trevor picked all four usage-backed ideas; idea 3): each item also carries `cost`, the
// cheapest full set at today's confirmed Top Shot asks (lib/trophy/challenge-cost.ts). A failed price read
// leaves `cost` null — the banner then shows no price, never "$0".

import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
// The LOGGED bounded read: this file hands a failed read back as an empty answer and its callers do not log it
// (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"
import { challengeIsOpen } from "@/lib/trophy/cases"
import { parseChallengeRules } from "@/lib/trophy/challenge-rules"
import { fullSetCost } from "@/lib/trophy/challenge-cost"

export const dynamic = "force-dynamic"

export interface LiveChallenge {
  slug: string
  title: string
  rule: string | null
  showcase: string[]
  ends_at: string | null
  reward: boolean
  /** Cheapest full set with Top Shot Moments; `short` = slots no confirmed listing could price. */
  cost: { usd: number; short: number } | null
}

/** "Pin 6 CJ McCollum pieces · 3 from his Blazers years" — null when the rule isn't one-player. */
export function liveRuleLine(rules: unknown): string | null {
  const r = parseChallengeRules(rules)
  if (r.playerNames.length !== 1) return null
  const tm = r.teamMinimum
  return `Pin 6 ${r.playerNames[0]} pieces${tm ? ` · ${tm.count} from ${tm.label}` : ""}`
}

export function showcaseThumbs(rules: unknown): string[] {
  const list = (rules as { card_showcase?: unknown } | null)?.card_showcase
  if (!Array.isArray(list)) return []
  return list
    .map((x: any) => (x && typeof x.thumbnail_url === "string" ? x.thumbnail_url : null))
    .filter((u): u is string => !!u && /^https:\/\//.test(u))
    .slice(0, 6)
}

export async function GET() {
  const { data, error } = await boundedRead(
    // Server client: trophy_challenges has no anon grant (RLS on, no policy). Only public columns leave.
    (supabaseAdmin as any)
      .from("trophy_challenges")
      .select("id, slug, title, rules, is_active, starts_at, ends_at")
      .eq("is_active", true)
      .order("starts_at", { ascending: false })
      .limit(10),
    "api/public/trophy-challenges/live",
  )
  if (error) return NextResponse.json({ error: "Couldn't load challenges" }, { status: 503 })
  const open = ((data ?? []) as any[]).filter((c) =>
    challengeIsOpen({ is_active: c.is_active === true, starts_at: c.starts_at ?? null, ends_at: c.ends_at ?? null }),
  )
  let rewarded = new Set<string>()
  if (open.length) {
    const drops = await boundedRead(
      (supabaseAdmin as any)
        .from("giveaway_drops")
        .select("eligible_challenge_id, status")
        .in("eligible_challenge_id", open.map((c) => c.id))
        .in("status", ["draft", "sealed", "open"]),
      "api/public/trophy-challenges/live/drops",
    )
    if (!drops.error) rewarded = new Set(((drops.data ?? []) as any[]).map((d) => String(d.eligible_challenge_id)))
  }
  const costs = await Promise.all(
    open.map((c) => fullSetCost(supabaseAdmin, parseChallengeRules(c.rules)).catch(() => null)),
  )
  const challenges: LiveChallenge[] = open.map((c, i) => ({
    slug: String(c.slug),
    title: String(c.title),
    rule: liveRuleLine(c.rules),
    showcase: showcaseThumbs(c.rules),
    ends_at: c.ends_at ?? null,
    reward: rewarded.has(String(c.id)),
    cost: costs[i] && costs[i]!.costUsd != null ? { usd: costs[i]!.costUsd!, short: costs[i]!.short } : null,
  }))
  return NextResponse.json({ challenges }, { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } })
}
