// lib/panini/league-licence.ts
//
// "Issued under the league licence" (2026-12-11). Panini's NBA licence moved to Fanatics in October 2025 and its NFL
// licence ended on March 31, 2026, so no new NBA- or NFL-licensed Panini Blockchain products are being issued; those
// issued before are a finished run. The product page states that ONLY on positive evidence: a sale on record before
// the licence ended (get_panini_product_first_sale). No sale before the cutoff, an unknown sport, or a missing date →
// no claim at all (a product first sold later may still be licensed stock; RPC cannot tell, so it says nothing).
// Pure: no I/O, safe in client and server code.

export interface PaniniLeagueLicence {
  league: "NBA" | "NFL"
  /** Plain-words end of Panini's licence, for the sentence. */
  endedLabel: string
}

const LICENCES: Record<string, { league: "NBA" | "NFL"; cutoffIso: string; endedLabel: string }> = {
  // The licence moved during October 2025; only a first sale before October 1 is unambiguous.
  basketball: { league: "NBA", cutoffIso: "2025-10-01T00:00:00Z", endedLabel: "moved to Fanatics in October 2025" },
  // Ended March 31, 2026 (US time); April 1 00:00 PT is the first instant after it.
  football: { league: "NFL", cutoffIso: "2026-04-01T07:00:00Z", endedLabel: "ended on March 31, 2026" },
}

/** The licence a product was issued under, or null when RPC cannot say so from the evidence. */
export function paniniIssuedUnderLicence(sport: string | null | undefined, firstSaleAt: string | null | undefined): PaniniLeagueLicence | null {
  if (!sport || !firstSaleAt) return null
  const rule = LICENCES[sport.trim().toLowerCase()]
  if (!rule) return null
  const t = Date.parse(firstSaleAt)
  if (Number.isNaN(t)) return null
  return t < Date.parse(rule.cutoffIso) ? { league: rule.league, endedLabel: rule.endedLabel } : null
}
