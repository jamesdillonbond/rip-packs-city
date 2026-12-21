// app/api/profile/trophy-challenges/needs/route.ts
//
// GET ?slug=<challenge> → what a signed-in collector still needs to finish an OPEN trophy challenge, and what
// that costs at today's confirmed Top Shot asks (2026-12-20, the live challenge banner's signed-in line; plan
// and its rules: lib/trophy/challenge-cost.ts).
//
//   { held, need, teamNeed, teamLabel, costUsd, short, wallets }
//
// `held` counts pieces that can fill a slot (off-team pieces past the rule's allowance don't count). A listing
// whose NFT the collector already owns is never priced as something to buy. `wallets: 0` = no saved wallet, so
// the banner can say "add your wallet" instead of "you hold nothing".
// ⚠ A FAILED READ IS A 503 (apiErrorResponse), never "you need all 6" — the banner then falls back to the
// signed-out full-set price.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { requireUser } from "@/lib/auth/supabase-server"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { challengeIsOpen } from "@/lib/trophy/cases"
import { parseChallengeRules } from "@/lib/trophy/challenge-rules"
import { CHALLENGE_SLOTS, loadHoldings, loadListings, loadPlayerEditions, planChallengeCost, takesTopShot } from "@/lib/trophy/challenge-cost"

export const dynamic = "force-dynamic"

const ROUTE = "api/profile/trophy-challenges/needs"
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/

export async function GET(req: NextRequest) {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }
  const slug = (new URL(req.url).searchParams.get("slug") ?? "").trim()
  if (!SLUG_RE.test(slug)) return NextResponse.json({ error: "slug must be a challenge slug" }, { status: 400 })

  const ch = await boundedRead(
    (supabaseAdmin as any)
      .from("trophy_challenges")
      .select("id, slug, title, rules, is_active, starts_at, ends_at")
      .eq("slug", slug)
      .limit(1),
    `${ROUTE}/challenge`,
  )
  if (ch.error) return apiErrorResponse(ch.error, ROUTE)
  const c = ((ch.data ?? []) as any[])[0]
  if (!c || !challengeIsOpen({ is_active: c.is_active === true, starts_at: c.starts_at ?? null, ends_at: c.ends_at ?? null })) {
    return NextResponse.json({ error: "That challenge isn't open." }, { status: 404 })
  }
  const rules = parseChallengeRules(c.rules)
  if (!takesTopShot(rules)) return NextResponse.json({ error: "No price for this challenge." }, { status: 404 })

  const eds = await loadPlayerEditions(supabaseAdmin, rules)
  if (!eds.ok) return apiErrorResponse(eds.error, ROUTE)
  const [held, ls] = await Promise.all([
    loadHoldings(supabaseAdmin, rules, user.id, String(c.id), eds.value),
    loadListings(supabaseAdmin, eds.value),
  ])
  if (!held.ok) return apiErrorResponse(held.error, ROUTE)
  if (!ls.ok) return apiErrorResponse(ls.error, ROUTE)

  const owned = held.value.momentIds
  const plan = planChallengeCost({
    team: rules.teamMinimum,
    teamOwned: held.value.teamOwned,
    offTeamOwned: held.value.offTeamOwned,
    listings: ls.value.filter((l) => !l.nftId || !owned.has(l.nftId)),
  })
  return NextResponse.json(
    {
      held: CHALLENGE_SLOTS - plan.need,
      need: plan.need,
      teamNeed: plan.teamNeed,
      teamLabel: rules.teamMinimum?.label ?? null,
      costUsd: plan.costUsd,
      short: plan.short,
      wallets: held.value.wallets,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  )
}
