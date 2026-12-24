// app/api/physical/claims/route.ts
//
// Physical cards a user claims into their profile (2026-12-22, Trevor: raw = self-reported, slab = PSA-verified card
// and grade, one profile per cert). Same switch as the scanner: 404 unless physicalScanAllowed for this account.
//
//   GET                                         — { claims: [...], complete, total } for the signed-in user
//   POST { kind: "raw", singleId, via }         — add a scanned/typed card ("In my collection"); a repeat adds 1
//   POST { kind: "graded", grader: "psa", certNumber } — check the cert with PSA, then save it verified
//   PATCH { id, quantity }                      — set how many copies of a raw card (1–999)
//   DELETE { id }                               — remove one of the user's own claims
//
// Prices are read from the TCGCSV catalogue at read time and labelled as TCGplayer's market price for the card in
// general; nothing is valued per copy and nothing here is ever written to RPC FMV. A slab carries no price (no
// graded comps source yet), and never a $0.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { requireUser } from "@/lib/auth/supabase-server"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { bumpAnonRates } from "@/lib/abuse/anon-rate"
import { physicalScanAllowed, physicalScanEnabled } from "@/lib/physical/flags"
import { lookupPsaCert, normalizeCertNumber, PSA_FAILURE_COPY } from "@/lib/physical/psa"

export const dynamic = "force-dynamic"
const NO_STORE = { "Cache-Control": "no-store" }
/** Newest claims returned per GET; `complete` says when there are more. */
export const CLAIMS_PAGE = 500
/** Slab checks a day, all accounts together. Raise only with a paid PSA plan. */
export const PSA_SITE_DAILY = 90
/** Per-user cap; the table's row-cap trigger (2,000) is the backstop. */
export const MAX_CLAIMS = 2000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const off = () => NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE })
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: NO_STORE })

/** The signed-in account, or the Response to return (401 signed out, 404 not on the preview list). */
async function gate(): Promise<{ id: string } | Response> {
  if (!physicalScanEnabled()) return off()
  let u: { id: string }
  try {
    u = await requireUser()
  } catch (res) {
    return res as Response
  }
  return physicalScanAllowed(u.id) ? u : off()
}

type ClaimRow = {
  id: string
  kind: "raw" | "graded"
  tcg_single_id: string | null
  added_via: string
  quantity: number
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
type PriceRow = { single_id: string; sub_type: string | null; market_usd: number | null; priced_on: string | null }

/** Same printing preference as match_tcg_card: Holofoil, then Normal, then the highest. */
export function pickPrice(rows: PriceRow[]): { market_usd: number; priced_on: string | null } | null {
  const priced = rows.filter((r) => typeof r.market_usd === "number")
  if (priced.length === 0) return null
  const rank = (r: PriceRow) => (r.sub_type === "Holofoil" ? 2 : r.sub_type === "Normal" ? 1 : 0)
  priced.sort((a, b) => rank(b) - rank(a) || (b.market_usd as number) - (a.market_usd as number))
  return { market_usd: priced[0].market_usd as number, priced_on: priced[0].priced_on }
}

export async function GET() {
  const g = await gate()
  if (g instanceof Response) return g
  const { data, error, count } = await boundedRead(
    supabase
      .from("physical_card_claims")
      .select(
        "id, kind, tcg_single_id, added_via, quantity, grader, cert_number, grade, verified_by, verified_at, verified_subject, verified_year, verified_set, verified_card_number, created_at, tcg_singles(game, name, group_name, card_number, rarity, image_url, tcgplayer_url)",
        { count: "exact" },
      )
      .eq("user_id", g.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .limit(CLAIMS_PAGE),
    "api/physical/claims/list",
  )
  if (error) return apiErrorResponse(error, "api/physical/claims")
  const rows = (data ?? []) as unknown as ClaimRow[]

  // Prices for the raw cards on this page. A failed price read is reported as such, never as "no price".
  const ids = [...new Set(rows.map((r) => r.tcg_single_id).filter((x): x is string => !!x))]
  const bySingle = new Map<string, PriceRow[]>()
  let pricesError = false
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200)
    const pr = await boundedRead(
      supabase.from("tcg_single_prices").select("single_id, sub_type, market_usd, priced_on").in("single_id", chunk).limit(1000),
      "api/physical/claims/prices",
    )
    if (pr.error) {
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
    const price = r.kind === "raw" && r.tcg_single_id && !pricesError ? pickPrice(bySingle.get(r.tcg_single_id) ?? []) : null
    return {
      id: r.id,
      kind: r.kind,
      quantity: r.quantity,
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
  const complete = total != null ? total <= rows.length : rows.length < CLAIMS_PAGE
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
    const via = body.via === "scan" ? "scan" : "typed"
    const { data, error } = await supabase.rpc("add_raw_card_claim", { p_user_id: g.id, p_tcg_single_id: singleId, p_added_via: via })
    if (error) {
      const code = (error as { code?: string }).code
      if (code === "23503") return bad("That card isn't in our catalogue. Scan or type it again.")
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
    if (owner) return bad(owner.user_id === g.id ? "That slab is already in your profile." : "That slab is already on another collector's profile.", 409)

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
      if (code === "23505") return bad("That slab is already on another collector's profile.", 409)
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
  let body: { id?: unknown; quantity?: unknown } = {}
  try {
    body = ((await req.json()) ?? {}) as typeof body
  } catch {
    /* fall through */
  }
  const id = String(body.id ?? "")
  const quantity = body.quantity
  if (!UUID.test(id)) return bad("id required")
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
