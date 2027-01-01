// lib/panini/product-name.ts
//
// One Panini product's name (2027-01-01). Every Panini edition page asked for it twice, from two sections that do not
// know of each other: 75,575 requests in a day for 126 names. The answer is now shared: two reads of one product at
// the same time are one request, and a name is kept in this server's memory for an hour (a product is named once).
//
// Only a NAME is kept. A failed read, a missing product or a product with no name yet is asked again next time, so a
// failure never outlives its request. An injected client (a test, a script) is always asked directly.

import { supabaseAdmin } from "@/lib/supabase"

export const PRODUCT_NAME_TTL_MS = 60 * 60_000
/** A request older than this is not joined: one left hanging by a paused server must not hold every later page. */
export const JOIN_WITHIN_MS = 3_000

export type PaniniProductNameRead = { name: string | null; error: { message?: string } | null }

const kept = new Map<number, { name: string; until: number }>()
const inFlight = new Map<number, { p: Promise<PaniniProductNameRead>; at: number }>()

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function ask(setId: number, db: any): Promise<PaniniProductNameRead> {
  const { data, error } = await db.from("panini_products").select("name").eq("set_id", setId).limit(1)
  if (error) return { name: null, error }
  const name = (Array.isArray(data) ? (data[0] as { name?: unknown } | undefined) : undefined)?.name
  return { name: typeof name === "string" && name.trim() !== "" ? name : null, error: null }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readPaniniProductName(setId: number, db: any = supabaseAdmin): Promise<PaniniProductNameRead> {
  if (db !== supabaseAdmin) return ask(setId, db)
  const hit = kept.get(setId)
  if (hit && hit.until > Date.now()) return { name: hit.name, error: null }
  const running = inFlight.get(setId)
  if (running && Date.now() - running.at < JOIN_WITHIN_MS) return running.p
  const p: Promise<PaniniProductNameRead> = ask(setId, db)
    .then((r) => {
      if (r.name !== null) kept.set(setId, { name: r.name, until: Date.now() + PRODUCT_NAME_TTL_MS })
      return r
    })
    .finally(() => {
      if (inFlight.get(setId)?.p === p) inFlight.delete(setId)
    })
  inFlight.set(setId, { p, at: Date.now() })
  return p
}
