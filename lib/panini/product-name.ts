// lib/panini/product-name.ts
//
// One Panini product's name (2027-01-01). Every Panini edition page asked for it twice, from two sections that do not
// know of each other: 75,575 requests in a day for 126 names. It is a shared read now (lib/api/shared-read.ts): one
// request at a time, and a name is kept for an hour (a product is named once).
//
// Only a NAME is kept. A failed read, a missing product or a product with no name yet is asked again next time.
// An injected client (a test, a script) is always asked directly.

import { supabaseAdmin } from "@/lib/supabase"
import { sharedRead } from "@/lib/api/shared-read"

export const PRODUCT_NAME_TTL_MS = 60 * 60_000

export type PaniniProductNameRead = { name: string | null; error: { message?: string } | null }

type Answer = { data?: unknown; error?: { message?: string } | null }

const nameOf = (data: unknown): string | null => {
  const name = (Array.isArray(data) ? (data[0] as { name?: unknown } | undefined) : undefined)?.name
  return typeof name === "string" && name.trim() !== "" ? name : null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readPaniniProductName(setId: number, db: any = supabaseAdmin): Promise<PaniniProductNameRead> {
  const ask = (): PromiseLike<Answer> => db.from("panini_products").select("name").eq("set_id", setId).limit(1)
  const r = db === supabaseAdmin ? await sharedRead(`panini-product-name:${setId}`, PRODUCT_NAME_TTL_MS, ask, (d) => nameOf(d) !== null) : await ask()
  return r.error ? { name: null, error: r.error } : { name: nameOf(r.data), error: null }
}
