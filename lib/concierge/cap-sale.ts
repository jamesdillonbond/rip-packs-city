// 2026-12-08: the concierge explained a capped price without the sale it was capped at.
// LeBron James "The Anthology" (Top Shot 100:3345, Legendary /99) read $1,204 while the answer
// quoted a "$2,880 sale average" and said only that the price was "held to what this edition has
// actually sold for". The cap trigger (fmv_snapshots_cap_allday_ask_only_to_recent_sales) had held
// the ask to ONE sale — the last ordinary sale, $1,380 on Sep 17 — and an offer pull then moved it
// lower. This reads that sale back with the trigger's own filter so the answer can name it.

/** The trigger's "ordinary sale" test: on an edition of 50 or fewer every serial except #1, the
 *  jersey number and the last mint; above 50, serials over 25 (a null serial counts as ordinary). */
export function isOrdinaryCapSale(
  serial: number | null | undefined,
  circulation: number | null | undefined,
  jersey: number | null | undefined,
): boolean {
  const lowMint = typeof circulation === "number" && circulation > 0 && circulation <= 50
  if (lowMint) {
    if (serial == null) return false
    if (serial === 1) return false
    if (jersey != null && jersey !== 0 && serial === jersey) return false
    if (serial === circulation) return false
    return true
  }
  return serial == null || serial > 25
}

export type CapSale = { price_usd: number; sold_at: string; serial_number: number | null }

export type CapKind = "salescap" | "histcap" | "stalecap" | null

/** Which last-sale cap (if any) moved this price, from the algo_version suffix chain. */
export function capKind(algoVersion: string | null | undefined): CapKind {
  if (typeof algoVersion !== "string") return null
  if (/_salescap(_|$)/.test(algoVersion)) return "salescap"
  if (/_histcap(_|$)/.test(algoVersion)) return "histcap"
  if (/_stalecap(_|$)/.test(algoVersion)) return "stalecap"
  return null
}

/** Pick the sale the cap used: the newest ordinary sale at or before the snapshot. `salescap`
 *  only looks back 180 days from the snapshot; `histcap` and `stalecap` use the last sale of any age. */
export function pickCapSale(
  sales: Array<{ price_usd: number | string | null; sold_at: string; serial_number: number | null }>,
  opts: { kind: Exclude<CapKind, null>; computedAt: string; circulation: number | null; jersey: number | null },
): CapSale | null {
  const at = new Date(opts.computedAt).getTime()
  const floor = opts.kind === "salescap" ? at - 180 * 86_400_000 : -Infinity
  const rows = sales
    .map((s) => ({ ...s, price: Number(s.price_usd), t: new Date(s.sold_at).getTime() }))
    .filter((s) => s.price > 0 && s.t <= at && s.t > floor)
    .filter((s) => (opts.kind === "stalecap" && s.serial_number == null) || isOrdinaryCapSale(s.serial_number, opts.circulation, opts.jersey))
    .sort((a, b) => b.t - a.t)
  // 2026-12-30 (fmv_snapshots_cap_thin_to_newest_special_sale): a special serial's sale also sets the price when it is
  // the edition's NEWEST sale and lower than the last ordinary one. A 1-of-1 is out of that rule.
  const newest = sales
    .map((s) => ({ ...s, price: Number(s.price_usd), t: new Date(s.sold_at).getTime() }))
    .filter((s) => s.price > 0 && s.t <= at && s.t > floor)
    .sort((a, b) => b.t - a.t)[0]
  const special =
    newest != null && newest.serial_number != null && (opts.circulation ?? 0) > 1 &&
    !isOrdinaryCapSale(newest.serial_number, opts.circulation, opts.jersey)
  const top = special && (rows[0] == null || newest.price < rows[0].price) ? newest : rows[0]
  return top ? { price_usd: top.price, sold_at: top.sold_at, serial_number: top.serial_number ?? null } : null
}

/** One plain sentence naming the sale the price was held to. */
export function capSaleSentence(sale: CapSale, kind: Exclude<CapKind, null>): string {
  const date = new Date(sale.sold_at).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles",
  })
  const serial = sale.serial_number != null ? ` (serial #${sale.serial_number})` : ""
  const why = kind === "stalecap"
    ? "because it has not sold recently"
    : "because the lowest ask was higher than that"
  return `The price was held to this edition's most recent sale, $${sale.price_usd.toFixed(2)} on ${date}${serial}, ${why}.`
}
