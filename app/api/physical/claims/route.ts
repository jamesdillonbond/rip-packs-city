// app/api/physical/claims/route.ts
//
// Physical cards a user claims into their profile (2026-12-22, Trevor: raw = self-reported, slab = PSA-verified card
// and grade, one profile per cert). Same switch as the scanner: 404 unless physicalScanAllowed for this account.
//
//   GET ?offset=N                                — { claims: [...], complete, total }: a page, newest first (the page asks
//                                                 again from where it got to, so a big collection is never cut off)
//   POST { kind: "raw", singleId, via, printing? } — add a card ("In my collection"); a repeat adds 1. printing is one of
//                                                 the card's own (Normal, Reverse Holofoil …) or left out = not said
//   POST { kind: "graded", grader: "psa", certNumber } — check the cert with PSA, then save it verified
//   PATCH { id, quantity } or { id, printing }  — set how many copies of a raw card (1–999), or which printing it is
//   DELETE { id }                               — remove one of the user's own claims
//
// Prices are read from the TCGCSV catalogue at read time and labelled as TCGplayer's market price for the card in
// general; nothing is valued per copy and nothing here is ever written to RPC FMV. A slab carries no price (no
// graded comps source yet), and never a $0.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
// The price read answers `prices_unavailable` when it fails; nothing logged why (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead } from "@/lib/api/logged-bounded-read"
import { bumpAnonRates } from "@/lib/abuse/anon-rate"
import { NO_STORE, physicalBad as bad, physicalGate as gate, UUID_RE as UUID } from "@/lib/physical/api-gate"
import { pickPrice, type PriceRow } from "@/lib/physical/claim-list"
import { lookupPsaCert, normalizeCertNumber, PSA_FAILURE_COPY } from "@/lib/physical/psa"

export const dynamic = "force-dynamic"
/** Claims per GET; `complete` says when there are more. */
export const CLAIMS_PAGE = 500
/** Slab checks a day, all accounts together. Raise only with a paid PSA plan. */
export const PSA_SITE_DAILY = 90
/** Per-user cap; the table's row-cap trigger (5,000 since 2026-12-24) is the backstop. */
export const MAX_CLAIMS = 5000
/** Where a raw add can come from: the camera, the typed box / name search, or a set checklist. */
const VIA = ["scan", "typed", "checklist"] as const

type ClaimRow = {
  id: string
  kind: "raw" | "graded"
  tcg_single_id: string | null
  added_via: string
  quantity: number
  printing: string | null
  grader: string | null
  cert_number: string | null
  grade: string | null
  verified_by: string | null
  verified_at: string | null
  verified_subject: string | null
  verified_year: string | null
  verified_set: string | null
  verified_card_number: string | null
  created_at: string
  tcg_singles: { game: string; name: string; group_name: string; card_number: string | null; rarity: string | null; image_url: string | null; tcgplayer_url: string | null } | null
}

/** disputable: the page may offer "This is my slab" (/api/physical/cert-dispute). */
const heldElsewhere = () => NextResponse.json({ error: "That slab is already on another collector's profile.", disputable: true }, { status: 409, headers: NO_STORE })

export async function GET(req: NextRequest) {
  const g = await gate()
  if (g instanceof Response) return g
  const asked = Number(new URL(req.url).searchParams.get("offset") ?? 0)
  if (!Number.isInteger(asked) || asked < 0 || asked > MAX_CLAIMS) return bad("offset must be a whole number.")
  const { data, error, count } = await boundedRead(
    supabase
      .from("physical_card_claims")
      .select(
        "id, kind, tcg_single_id, added_via, quantity, printing, grader, cert_number, grade, verified_by, verified_at, verified_subject, verified_year, verified_set, verified_card_number, created_at, tcg_singles(game, name, group_name, card_number, rarity, image_url, tcgplayer_url)",
        { count: "exact" },
      )
      .eq("user_id", g.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(asked, asked + CLAIMS_PAGE - 1),
    "api/physical/claims/list",
  )
  // Asked past the end (cards were removed while the page was still loading): an empty page, not a failure.
  if (error && asked > 0 && (error as { code?: string }).code === "PGRST103") return NextResponse.json({ claims: [], complete: true, total: null, prices_unavailable: false }, { headers: NO_STORE })
  if (error) return apiErrorResponse(error, "api/physical/claims")
  const rows = (data ?? []) as unknown as ClaimRow[]

  // Prices for the raw cards on this page. A failed price read is reported as such, never as "no price".
  const ids = [...new Set(rows.map((r) => r.tcg_single_id).filter((x): x is string => !!x))]
  const bySingle = new Map<string, PriceRow[]>()
  let pricesError = false
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200)
    const pr = await loggedBoundedRead(
      supabase.from("tcg_single_prices").select("single_id, sub_type, market_usd, priced_on").in("single_id", chunk).limit(1000),
      "api/physical/claims/prices",
    )
    // A full answer may be a cut one, and a printing cut off would misprice its card.
    if (pr.error || (pr.data ?? []).length >= 1000) {
      pricesError = true
      break
    }
    for (const p of (pr.data ?? []) as PriceRow[]) {
      const list = bySingle.get(p.single_id) ?? []
      list.push(p)
      bySingle.set(p.single_id, list)
    }
  }

  const claims = rows.map((r) => {
    const price = r.kind === "raw" && r.tcg_single_id && !pricesError ? pickPrice(bySingle.get(r.tcg_single_id) ?? [], r.printing ?? null) : null
    return {
      id: r.id,
      kind: r.kind,
      quantity: r.quantity,
      printing: r.printing ?? null,
      // The printings TCGplayer lists for this card, so the page can ask which one it is. Empty when that read failed.
      printings: r.tcg_single_id ? (bySingle.get(r.tcg_single_id) ?? []).map((p) => p.sub_type).filter((x): x is string => !!x).sort() : [],
      prices: r.tcg_single_id && !pricesError ? (bySingle.get(r.tcg_single_id) ?? []).filter((p) => typeof p.market_usd === "number").map((p) => ({ printing: p.sub_type, usd: p.market_usd as number })) : [],
      added_via: r.added_via,
      created_at: r.created_at,
      card: r.tcg_singles
        ? { game: r.tcg_singles.game, name: r.tcg_singles.name, set_name: r.tcg_singles.group_name, card_number: r.tcg_singles.card_number, rarity: r.tcg_singles.rarity, image_url: r.tcg_singles.image_url, tcgplayer_url: r.tcg_singles.tcgplayer_url }
        : null,
      slab:
        r.kind === "graded"
          ? { grader: r.grader, cert_number: r.cert_number, grade: r.grade, verified: r.verified_by != null, verified_by: r.verified_by, verified_at: r.verified_at, subject: r.verified_subject, year: r.verified_year, set_name: r.verified_set, card_number: r.verified_card_number }
          : null,
      market_usd: price?.market_usd ?? null,
      priced_on: price?.priced_on ?? null,
    }
  })
  const total = typeof count === "number" ? count : null
  const complete = total != null ? total <= asked + rows.length : rows.length < CLAIMS_PAGE
  return NextResponse.json({ claims, complete, total, prices_unavailable: pricesError }, { headers: NO_STORE })
}

export async function POST(req: NextRequest) {
  const g = await gate()
  if (g instanceof Response) return g
  let body: Record<string, unknown> = {}
  try {
    const b = await req.json()
    if (b && typeof b === "object") body = b as Record<string, unknown>
  } catch {
    /* empty body → 400 below */
  }

  if (body.kind === "raw") {
    const singleId = typeof body.singleId === "string" ? body.singleId : ""
    if (!UUID.test(singleId)) return bad("Pick your card from the results first.")
    const via = (VIA as readonly string[]).includes(String(body.via)) ? String(body.via) : "typed"
    const printing = typeof body.printing === "string" && body.printing ? body.printing.slice(0, 40) : null
    const { data, error } = await supabase.rpc("add_raw_card_claim", { p_user_id: g.id, p_tcg_single_id: singleId, p_added_via: via, p_printing: printing })
    if (error) {
      const code = (error as { code?: string }).code
      if (code === "23503") return bad("That card isn't in our catalogue. Scan or type it again.")
      if (code === "22023") return bad("That card doesn't come in that printing. Pick another, or leave it unsaid.")
      if (code === "P0001" && /row cap/.test((error as { message?: string }).message ?? "")) return bad(`You can add up to ${MAX_CLAIMS} physical cards.`, 409)
      return apiErrorResponse(error, "api/physical/claims/raw")
    }
    const row = (Array.isArray(data) ? data[0] : data) as { id?: string; quantity?: number } | undefined
    // The write must have landed: no row back means we cannot say it was added.
    if (!row || typeof row.quantity !== "number" || typeof row.id !== "string") return apiErrorResponse(new Error("add_raw_card_claim returned no row"), "api/physical/claims/raw")
    return NextResponse.json({ id: row.id, quantity: row.quantity }, { status: 201, headers: NO_STORE })
  }

  if (body.kind === "graded") {
    if (body.grader !== "psa") return bad("Only PSA slabs can be checked for now.")
    const cert = normalizeCertNumber(body.certNumber)
    if (!cert) return bad("Enter the cert number from the slab's label (6 to 12 digits).")

    // Already on a profile? Answered before spending a PSA call. One profile per cert, site-wide.
    const existing = await boundedRead(
      supabase.from("physical_card_claims").select("id, user_id").eq("kind", "graded").eq("grader", "psa").eq("cert_number", cert).limit(1),
      "api/physical/claims/cert-exists",
    )
    if (existing.error) return apiErrorResponse(existing.error, "api/physical/claims/cert-exists")
    const owner = ((existing.data ?? []) as { id: string; user_id: string }[])[0]
    if (owner) return owner.user_id === g.id ? bad("That slab is already in your profile.", 409) : heldElsewhere()

    // PSA's free API answers 100 calls a day (psacard.com/publicapi/documentation, read 2026-12-24), so the site-wide cap
    // stays under that: past it PSA refuses and the collector would read "couldn't reach PSA" instead of the real reason.
    const verdict = await bumpAnonRates([
      { bucket: "physical_cert_user", key: g.id, limit: 30, windowSecs: 86_400 },
      { bucket: "physical_cert_global", key: "*", limit: PSA_SITE_DAILY, windowSecs: 86_400 },
    ])
    if (!verdict.allowed) return bad(verdict.failed ? "Slab checks are unavailable right now." : "That's a lot of slab checks today. Try again tomorrow.", verdict.failed ? 503 : 429)

    const psa = await lookupPsaCert(cert)
    if (!psa.ok) {
      const copy = PSA_FAILURE_COPY[psa.reason]
      return bad(copy.error, copy.status)
    }
    const c = psa.cert
    const { data, error } = await supabase
      .from("physical_card_claims")
      .insert({
        user_id: g.id,
        kind: "graded",
        added_via: "cert",
        grader: "psa",
        cert_number: c.certNumber,
        grade: c.grade,
        verified_by: "psa",
        verified_at: new Date().toISOString(),
        verified_subject: c.subject,
        verified_year: c.year,
        verified_set: [c.brand, c.variety].filter(Boolean).join(" · ") || null,
        verified_card_number: c.cardNumber,
      })
      .select("id")
      .single()
    if (error) {
      const code = (error as { code?: string }).code
      if (code === "23505") return heldElsewhere()
      if (code === "P0001" && /row cap/.test((error as { message?: string }).message ?? "")) return bad(`You can add up to ${MAX_CLAIMS} physical cards.`, 409)
      return apiErrorResponse(error, "api/physical/claims/graded")
    }
    if (!data || typeof (data as { id?: unknown }).id !== "string") return apiErrorResponse(new Error("graded insert returned no row"), "api/physical/claims/graded")
    return NextResponse.json(
      { id: (data as { id: string }).id, quantity: 1, slab: { grader: "psa", cert_number: c.certNumber, grade: c.grade, subject: c.subject, year: c.year, set_name: c.brand, card_number: c.cardNumber } },
      { status: 201, headers: NO_STORE },
    )
  }

  return bad('Say what you are adding: kind "raw" or "graded".')
}

export async function PATCH(req: NextRequest) {
  const g = await gate()
  if (g instanceof Response) return g
  let body: { id?: unknown; quantity?: unknown; printing?: unknown } = {}
  try {
    body = ((await req.json()) ?? {}) as typeof body
  } catch {
    /* fall through */
  }
  const id = String(body.id ?? "")
  const quantity = body.quantity
  if (!UUID.test(id)) return bad("id required")
  if (quantity === undefined && typeof body.printing === "string" && body.printing) return setPrinting(g.id, id, body.printing.slice(0, 40))
  if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 999) return bad("Quantity must be a whole number from 1 to 999. To take a card off, remove it.")
  // A slab is one card by definition, so only raw rows change count. user_id in the filter: the service role bypasses RLS.
  const { data, error } = await supabase
    .from("physical_card_claims")
    .update({ quantity, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", g.id)
    .eq("kind", "raw")
    .select("id, quantity")
  if (error) return apiErrorResponse(error, "api/physical/claims/quantity")
  const row = Array.isArray(data) ? (data[0] as { id: string; quantity: number } | undefined) : undefined
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE })
  return NextResponse.json({ id: row.id, quantity: row.quantity }, { headers: NO_STORE })
}

/** Say which printing a raw card is. The printing must be one TCGplayer lists for that card. */
async function setPrinting(userId: string, id: string, printing: string) {
  const own = await boundedRead(
    supabase.from("physical_card_claims").select("tcg_single_id").eq("id", id).eq("user_id", userId).eq("kind", "raw").limit(1),
    "api/physical/claims/printing-own",
  )
  if (own.error) return apiErrorResponse(own.error, "api/physical/claims/printing-own")
  const single = ((own.data ?? []) as { tcg_single_id: string | null }[])[0]?.tcg_single_id
  if (!single) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE })
  const known = await boundedRead(
    supabase.from("tcg_single_prices").select("sub_type").eq("single_id", single).eq("sub_type", printing).limit(1),
    "api/physical/claims/printing-known",
  )
  if (known.error) return apiErrorResponse(known.error, "api/physical/claims/printing-known")
  if (((known.data ?? []) as unknown[]).length === 0) return bad("That card doesn't come in that printing.")
  const { data, error } = await supabase
    .from("physical_card_claims")
    .update({ printing, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("kind", "raw")
    .select("id, printing")
  if (error) {
    // The unique index: this card is already listed in that printing, so the two rows are one card with two counts.
    if ((error as { code?: string }).code === "23505") return bad("You already have that printing listed. Raise its count and remove this one.", 409)
    return apiErrorResponse(error, "api/physical/claims/printing")
  }
  const row = Array.isArray(data) ? (data[0] as { id: string; printing: string } | undefined) : undefined
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE })
  return NextResponse.json({ id: row.id, printing: row.printing }, { headers: NO_STORE })
}

export async function DELETE(req: NextRequest) {
  const g = await gate()
  if (g instanceof Response) return g
  let id = ""
  try {
    id = String(((await req.json()) as { id?: unknown })?.id ?? "")
  } catch {
    /* fall through */
  }
  if (!UUID.test(id)) return bad("id required")
  // user_id in the filter: the service role bypasses RLS, so ownership is enforced here.
  const { data, error } = await supabase.from("physical_card_claims").delete().eq("id", id).eq("user_id", g.id).select("id")
  if (error) return apiErrorResponse(error, "api/physical/claims/delete")
  if (!Array.isArray(data) || data.length === 0) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE })
  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}
