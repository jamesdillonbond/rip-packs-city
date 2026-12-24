// app/api/physical/import/route.ts
//
// Bring a collection in from another app's CSV (2026-12-24). The browser parses the file (lib/physical/collection-import)
// and sends card identities in batches; the file itself is never uploaded.
//   POST { action: "match", rows: ImportRow[≤250] } → { ok, matches }  — reads only; an ambiguous line comes back unmatched
//   POST { action: "save", cards: [{ single_id, printing, quantity }][≤500] } → { ok, added, updated, unchanged, skipped }
// A save SETS each card's count to the file's, so importing the same file again changes nothing. Cards that are not in
// the file are not touched. Same preview switch as the scanner.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { bumpAnonRates } from "@/lib/abuse/anon-rate"
import { NO_STORE, physicalBad, physicalGate, UUID_RE } from "@/lib/physical/api-gate"
import { SCAN_GAMES } from "@/lib/physical/card-scan"

export const dynamic = "force-dynamic"
export const maxDuration = 30
const MATCH_BATCH = 250
const SAVE_BATCH = 500

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "")

export async function POST(req: NextRequest) {
  const g = await physicalGate()
  if (g instanceof Response) return g
  let body: Record<string, unknown> = {}
  try {
    const b = await req.json()
    if (b && typeof b === "object") body = b as Record<string, unknown>
  } catch {
    /* empty body → 400 below */
  }

  const verdict = await bumpAnonRates([{ bucket: "physical_import_user", key: g.id, limit: 300, windowSecs: 3600 }])
  if (!verdict.allowed) return physicalBad(verdict.failed ? "Imports are unavailable right now." : "That's a lot of imports. Try again in a little while.", verdict.failed ? 503 : 429)

  if (body.action === "match") {
    if (!Array.isArray(body.rows) || body.rows.length === 0 || body.rows.length > MATCH_BATCH) return physicalBad(`Send 1 to ${MATCH_BATCH} cards at a time.`)
    const rows = (body.rows as Record<string, unknown>[]).map((r, i) => ({
      i,
      product_id: typeof r?.product_id === "number" && Number.isSafeInteger(r.product_id) && r.product_id > 0 ? r.product_id : null,
      game: (SCAN_GAMES as readonly string[]).includes(String(r?.game)) ? String(r.game) : null,
      set: text(r?.set, 120),
      number: text(r?.number, 24),
      name: text(r?.name, 160),
      printing: text(r?.printing, 40),
    }))
    const { data, error } = await boundedRead(supabaseAdmin.rpc("match_tcg_import", { p_rows: rows }), "api/physical/import/match")
    if (error) return apiErrorResponse(error, "api/physical/import/match", "Couldn't match those cards. Try again.")
    // One answer per line or the read is not trusted: a short list would read as "no match" for the rest.
    if (!Array.isArray(data) || data.length !== rows.length) return apiErrorResponse(new Error("match_tcg_import returned a short list"), "api/physical/import/match", "Couldn't match those cards. Try again.")
    return NextResponse.json({ ok: true, matches: data }, { headers: NO_STORE })
  }

  if (body.action === "save") {
    if (!Array.isArray(body.cards) || body.cards.length === 0 || body.cards.length > SAVE_BATCH) return physicalBad(`Send 1 to ${SAVE_BATCH} cards at a time.`)
    const cards: { single_id: string; printing: string | null; quantity: number }[] = []
    for (const c of body.cards as Record<string, unknown>[]) {
      const id = typeof c?.single_id === "string" ? c.single_id : ""
      const q = c?.quantity
      if (!UUID_RE.test(id) || typeof q !== "number" || !Number.isInteger(q) || q < 1 || q > 999) return physicalBad("One of those cards isn't readable. Nothing was saved.")
      cards.push({ single_id: id, printing: typeof c.printing === "string" && c.printing ? c.printing.slice(0, 40) : null, quantity: q })
    }
    const { data, error } = await supabaseAdmin.rpc("import_raw_card_claims", { p_user_id: g.id, p_rows: cards })
    if (error) {
      const e = error as { code?: string; message?: string }
      if (e.code === "P0001" && /row cap/.test(e.message ?? "")) return physicalBad("A profile holds up to 5,000 physical cards. This batch would go over, so none of it was saved.", 409)
      return apiErrorResponse(error, "api/physical/import/save", "Couldn't save those cards. Try again.")
    }
    const r = (Array.isArray(data) ? data[0] : data) as { added?: unknown; updated?: unknown; unchanged?: unknown; skipped?: unknown } | undefined
    if (!r || typeof r.added !== "number" || typeof r.updated !== "number" || typeof r.unchanged !== "number" || typeof r.skipped !== "number") {
      return apiErrorResponse(new Error("import_raw_card_claims returned no counts"), "api/physical/import/save", "Couldn't save those cards. Try again.")
    }
    return NextResponse.json({ ok: true, added: r.added, updated: r.updated, unchanged: r.unchanged, skipped: r.skipped }, { headers: NO_STORE })
  }
  return physicalBad('Say what to do: action "match" or "save".')
}
