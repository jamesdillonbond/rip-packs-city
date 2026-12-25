// app/api/physical/sealed/route.ts
//
// Sealed products a collector has (2026-12-24). Same preview switch as the rest of /api/physical.
//
//   GET                                       — { holdings, complete, prices_unavailable } for the signed-in user
//   GET ?q=<words>                            — { products, too_many, prices_unavailable }: find one in the catalogue
//   PUT { productId, quantity, paidEach? }    — have this many. The count itself, not "one more", so a retry is safe.
//                                               paidEach: dollars, null to clear it, left out to keep what is saved
//   DELETE { productId }                      — take it off the list
//
// A failed read is an error status, never an empty list. A failed PRICE read is said beside the list, never "$0".

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { bumpAnonRates } from "@/lib/abuse/anon-rate"
import { NO_STORE, physicalBad as bad, physicalGate as gate, UUID_RE } from "@/lib/physical/api-gate"
import { searchWords } from "@/lib/physical/card-search"
import { MAX_SEALED, sealedChange, sealedProduct, type LatestPrice, type ProductRow } from "@/lib/physical/sealed-holdings"

export const dynamic = "force-dynamic"
const PRODUCT = "id, group_id, game, group_name, name, product_type, image_url, tcgplayer_url"
const FOUND = 24

/** Newest market prices for these products; null = the read failed. */
async function pricesOf(ids: string[]): Promise<Map<string, LatestPrice> | null> {
  if (ids.length === 0) return new Map()
  const { data, error } = await boundedRead(supabase.rpc("get_sealed_latest_prices", { p_ids: ids }), "api/physical/sealed/prices")
  if (error || !Array.isArray(data)) return null
  return new Map((data as LatestPrice[]).map((p) => [p.product_id, p]))
}

export async function GET(req: NextRequest) {
  const g = await gate()
  if (g instanceof Response) return g
  const q = req.nextUrl.searchParams.get("q")
  if (q != null) return search(g.id, q.slice(0, 80))

  const { data, error } = await boundedRead(
    supabase
      .from("physical_sealed_holdings")
      .select(`product_id, quantity, paid_each_usd, product:sealed_products(${PRODUCT})`)
      .eq("user_id", g.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .limit(MAX_SEALED + 1),
    "api/physical/sealed/list",
  )
  if (error || !Array.isArray(data)) return apiErrorResponse(error ?? new Error("no rows array"), "api/physical/sealed", "Couldn't load your sealed products.")
  const rows = data as unknown as { product_id: string; quantity: number; paid_each_usd: number | string | null; product: ProductRow | null }[]
  if (rows.some((r) => !r.product)) return apiErrorResponse(new Error("a holding has no product"), "api/physical/sealed", "Couldn't load your sealed products.")
  const prices = await pricesOf(rows.map((r) => r.product_id))
  return NextResponse.json(
    {
      holdings: rows.slice(0, MAX_SEALED).map((r) => ({ product_id: r.product_id, quantity: r.quantity, paid_each_usd: r.paid_each_usd == null ? null : Number(r.paid_each_usd), product: sealedProduct(r.product!, prices ?? new Map()) })),
      complete: rows.length <= MAX_SEALED,
      prices_unavailable: prices == null,
    },
    { headers: NO_STORE },
  )
}

async function search(userId: string, q: string) {
  const words = searchWords(q)
  if (words.join("").length < 2) return bad("Type at least two letters of the product or set.")
  const verdict = await bumpAnonRates([{ bucket: "physical_search_user", key: userId, limit: 600, windowSecs: 3600 }])
  if (!verdict.allowed) return bad(verdict.failed ? "Search is unavailable right now." : "Too many searches. Try again in a little while.", verdict.failed ? 503 : 429)
  let read = supabase.from("sealed_products").select(PRODUCT)
  // Every word must be in the product's name or its set. searchWords leaves nothing that is filter syntax.
  for (const w of words) read = read.or(`name.ilike."%${w}%",group_name.ilike."%${w}%"`)
  const { data, error } = await boundedRead(
    read.order("group_published_on", { ascending: false, nullsFirst: false }).order("name", { ascending: true }).order("id", { ascending: true }).limit(FOUND + 1),
    "api/physical/sealed/search",
  )
  if (error || !Array.isArray(data)) return apiErrorResponse(error ?? new Error("no rows array"), "api/physical/sealed/search", "Search failed. Try again.")
  const rows = (data as unknown as ProductRow[]).slice(0, FOUND)
  const prices = await pricesOf(rows.map((r) => r.id))
  return NextResponse.json({ products: rows.map((r) => sealedProduct(r, prices ?? new Map())), too_many: data.length > FOUND, prices_unavailable: prices == null }, { headers: NO_STORE })
}

export async function PUT(req: NextRequest) {
  const g = await gate()
  if (g instanceof Response) return g
  let body: unknown = null
  try {
    body = await req.json()
  } catch {
    /* refused below */
  }
  const c = sealedChange(body)
  if (typeof c === "string") return bad(c)

  const others = await boundedRead(
    supabase.from("physical_sealed_holdings").select("id", { count: "exact", head: true }).eq("user_id", g.id).neq("product_id", c.productId),
    "api/physical/sealed/count",
  )
  if (others.error || typeof others.count !== "number") return apiErrorResponse(others.error ?? new Error("count unavailable"), "api/physical/sealed/count", "Couldn't save that. Try again.")
  if (others.count >= MAX_SEALED) return bad(`You can list up to ${MAX_SEALED} different sealed products.`, 409)

  const { data, error } = await supabase
    .from("physical_sealed_holdings")
    .upsert(
      { user_id: g.id, product_id: c.productId, quantity: c.quantity, updated_at: new Date().toISOString(), ...(c.paidEach === undefined ? {} : { paid_each_usd: c.paidEach }) },
      { onConflict: "user_id,product_id" },
    )
    .select("product_id, quantity, paid_each_usd")
  if (error) {
    if ((error as { code?: string }).code === "23503") return bad("That product isn't in our catalogue. Search for it again.")
    return apiErrorResponse(error, "api/physical/sealed/save", "Couldn't save that. Try again.")
  }
  const row = Array.isArray(data) ? (data[0] as { product_id: string; quantity: number; paid_each_usd: number | string | null } | undefined) : undefined
  // No row back means we cannot say it was saved.
  if (!row) return apiErrorResponse(new Error("sealed upsert returned no row"), "api/physical/sealed/save", "Couldn't save that. Try again.")
  return NextResponse.json({ product_id: row.product_id, quantity: row.quantity, paid_each_usd: row.paid_each_usd == null ? null : Number(row.paid_each_usd) }, { headers: NO_STORE })
}

export async function DELETE(req: NextRequest) {
  const g = await gate()
  if (g instanceof Response) return g
  let id = ""
  try {
    id = String(((await req.json()) as { productId?: unknown })?.productId ?? "")
  } catch {
    /* refused below */
  }
  if (!UUID_RE.test(id)) return bad("productId required")
  const { data, error } = await supabase.from("physical_sealed_holdings").delete().eq("product_id", id).eq("user_id", g.id).select("id")
  if (error) return apiErrorResponse(error, "api/physical/sealed/delete", "Couldn't remove that. Try again.")
  if (!Array.isArray(data) || data.length === 0) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE })
  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}
