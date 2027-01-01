// lib/panini/edition-row.ts
//
// One card's row in panini_editions, read once per page (2027-01-01). Two sections of the edition page ("Parallel
// Printings" and the pack section) each looked up the same row: 37,800 + 37,200 requests in a day. React's `cache`
// shares it within one page render and keeps nothing after it. An injected client is always asked directly.

import { cache } from "react"
import { supabaseAdmin } from "@/lib/supabase"
import { apiReadTimeoutMs } from "@/lib/api/bounded-read"
import { withQueryDeadline } from "@/lib/analytics/rpc-with-retry"

export type PaniniEditionRow = { product_set_id: number | string | null; player_name: string | null; still_in_packs: number | string | null; is_fotl_exclusive: boolean | null }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ask = (externalId: string, db: any) =>
  withQueryDeadline<PaniniEditionRow[]>(
    db.from("panini_editions").select("product_set_id,player_name,still_in_packs,is_fotl_exclusive").eq("external_id", externalId).limit(1),
    "edition/panini-edition-row",
    apiReadTimeoutMs(),
  )

const perRender = cache((externalId: string) => ask(externalId, supabaseAdmin))

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readPaniniEditionRow(externalId: string, db: any = supabaseAdmin) {
  return db === supabaseAdmin ? perRender(externalId) : ask(externalId, db)
}
