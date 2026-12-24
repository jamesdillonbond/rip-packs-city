// lib/insights/pinnacle-one-of-ones.ts
//
// What RPC knows about each Disney Pinnacle 1-of-1 on the Trophy Room board (2026-12-24): its last sale, and whether
// anyone has pulled it. Kept apart from sales_market because Pinnacle's sales live in pinnacle_sales, by render_id.
//
// NOT PULLED YET = Disney Pinnacle's own supply record counts the one copy as hidden and nobody as holding or listing
// it. Checked 2026-12-24 against RPC's own read of pack opens: of the 21 1-of-1s in that record then on the board, the
// 14 RPC saw come out of a pack all read not hidden, and the two that read hidden have no open on file. ⛔ It is NOT "in
// a sealed pack": those two (Snow White and Steamboat Willie, Walt Disney Animation) belong to a drop whose 100 packs
// are all open, so where the pin sits is not known.
//
// Returns null on any failed or incomplete read; absence of a pin from the map means nothing is known about it.

const PAGE = 1000

export interface PinnacleOneOfOne { usd: number | null; at: string | null; not_pulled: boolean | null }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readPinnacleOneOfOnes(db: any, renderIds: string[]): Promise<Map<string, PinnacleOneOfOne> | null> {
  const out = new Map<string, PinnacleOneOfOne>()
  if (renderIds.length === 0) return out
  const fail = (what: string, e?: { message?: string } | null) => {
    console.error(`[insights/trophies] pinnacle ${what}`, e?.message ?? "incomplete read")
    return null
  }
  const [sales, pins] = await Promise.all([
    db.from("pinnacle_sales").select("render_id, sale_price_usd, sold_at").in("render_id", renderIds).gt("sale_price_usd", 0).order("sold_at", { ascending: false }).limit(PAGE),
    db.from("pinnacle_catalog").select("render_id, edition_id").in("render_id", renderIds).limit(PAGE),
  ])
  if (sales.error || !Array.isArray(sales.data) || sales.data.length >= PAGE) return fail("last sales", sales.error)
  if (pins.error || !Array.isArray(pins.data) || pins.data.length >= PAGE) return fail("editions", pins.error)
  const byEdition = new Map<string, string>()
  for (const p of pins.data as Array<{ render_id: string; edition_id: string | null }>) {
    out.set(p.render_id, { usd: null, at: null, not_pulled: null })
    if (p.edition_id) byEdition.set(String(p.edition_id), p.render_id)
  }
  // Newest first, so the first sale seen for a pin is its last.
  for (const s of sales.data as Array<{ render_id: string; sale_price_usd: number | string; sold_at: string }>) {
    const row = out.get(s.render_id)
    if (row && row.at == null) { row.usd = Number(s.sale_price_usd); row.at = s.sold_at }
  }
  if (byEdition.size > 0) {
    const supply = await db.from("atlas_edition_supply").select("edition_id, minted, owned, listed, hidden").eq("product", "disney").in("edition_id", [...byEdition.keys()]).limit(PAGE)
    if (supply.error || !Array.isArray(supply.data)) return fail("supply", supply.error)
    for (const a of supply.data as Array<Record<string, unknown>>) {
      const row = out.get(byEdition.get(String(a.edition_id)) ?? "")
      const [minted, owned, listed, hidden] = [a.minted, a.owned, a.listed, a.hidden].map((v) => (v == null ? null : Number(v)))
      // A pin with a sale has been pulled, whatever the supply record says.
      if (row && minted === 1 && owned != null && listed != null && hidden != null) row.not_pulled = row.at == null && hidden === 1 && owned === 0 && listed === 0
    }
  }
  return out
}
