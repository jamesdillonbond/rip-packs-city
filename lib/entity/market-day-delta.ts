// lib/entity/market-day-delta.ts
//
// The edition page's "24h Change", minus the days RPC itself corrected a price (2026-12-24).
// A re-price by rule is recorded in `fmv_restatements` (docs/reference/database.md, #233); without this check the
// step from the wrong price to the right one reads as the market moving. Seen the evening UFC Strike's one-cent wallet
// transfers stopped counting as sales: "+30,749,900 %" on a Moment nobody had traded in 16 months.
//
// The extra read happens only when there is a move to explain. A failed read withholds the figure: an unexplained
// jump on a day we cannot check is unknown, not a rally.

import { supabaseAdmin } from "@/lib/supabase"
import { apiReadTimeoutMs } from "@/lib/api/bounded-read"
import { withQueryDeadline } from "@/lib/analytics/rpc-with-retry"
import { fmvDayDelta } from "@/lib/edition-detail-format"

export async function marketDayDelta(
  history: { fmv_usd: number | null; day?: string | null }[],
  edition: { collectionSlug: string; externalId: string | null | undefined },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any = supabaseAdmin,
): Promise<number | null> {
  const delta = fmvDayDelta(history)
  const day = history[history.length - 1]?.day
  if (!delta || !day || !edition.externalId) return delta
  try {
    const { data, error } = await withQueryDeadline<unknown[]>(
      db.from("fmv_restatements").select("source")
        .eq("collection_slug", edition.collectionSlug).eq("ext_id", edition.externalId)
        .gte("restated_at", `${String(day).slice(0, 10)}T00:00:00Z`).limit(1),
      "edition/fmv-restated",
      apiReadTimeoutMs(),
    )
    return error || (data ?? []).length > 0 ? null : delta
  } catch {
    return null
  }
}
