// app/api/physical/export/route.ts
//
// GET — the signed-in collector's physical cards as a CSV (2026-12-24). Same preview switch as the rest of /api/physical.
// ?what=sealed: the sealed products instead, with what the collector said they paid.
// All of them or an error: a file missing cards looks exactly like a whole one, so a failed page fails the download.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { NO_STORE, physicalGate } from "@/lib/physical/api-gate"
import { PRODUCT_TYPE_LABEL } from "@/lib/sealed/public-board-shape"
import { MAX_SEALED } from "@/lib/physical/sealed-holdings"
import { physicalCsv, sealedCsv, type ExportRow, type SealedExportRow } from "@/lib/physical/collection-export"

export const dynamic = "force-dynamic"
const PAGE = 1000
/** A profile holds up to 5,000 cards. */
const MOST_PAGES = 6

const file = (csv: string, name: string, lines: number) =>
  new NextResponse(csv, { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "X-Card-Lines": String(lines) } })

async function sealed(userId: string) {
  const { data, error } = await boundedRead(
    supabaseAdmin
      .from("physical_sealed_holdings")
      .select("quantity, paid_each_usd, product:sealed_products(source_product_id, game, group_name, name, product_type)")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(MAX_SEALED + 1),
    "api/physical/export/sealed",
  )
  if (error || !Array.isArray(data) || data.length > MAX_SEALED) return apiErrorResponse(error ?? new Error("sealed rows missing or over the cap"), "api/physical/export", "Couldn't make the file. Try again.")
  return file(sealedCsv(data as unknown as SealedExportRow[], PRODUCT_TYPE_LABEL), "rip-packs-city-sealed-products.csv", data.length)
}

export async function GET(req: NextRequest) {
  const g = await physicalGate()
  if (g instanceof Response) return g
  if (req.nextUrl.searchParams.get("what") === "sealed") return sealed(g.id)
  const rows: ExportRow[] = []
  let done = false
  for (let p = 0; p < MOST_PAGES && !done; p++) {
    const { data, error } = await boundedRead(
      supabaseAdmin
        .from("physical_card_claims")
        .select("id, kind, quantity, printing, grader, cert_number, grade, verified_subject, verified_year, verified_set, verified_card_number, card:tcg_singles(source_product_id, game, name, group_name, set_code, card_number, rarity)")
        .eq("user_id", g.id)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(p * PAGE, p * PAGE + PAGE - 1),
      "api/physical/export",
    )
    if (error || !Array.isArray(data)) return apiErrorResponse(error ?? new Error("no rows array"), "api/physical/export", "Couldn't make the file. Try again.")
    rows.push(...(data as unknown as ExportRow[]))
    done = data.length < PAGE
  }
  if (!done) return apiErrorResponse(new Error("more cards than the export reads"), "api/physical/export", "Couldn't make the file. Try again.")
  return file(physicalCsv(rows), "rip-packs-city-physical-cards.csv", rows.length)
}
