// lib/allday/edition-supply-since.ts
//
// NFL All Day edition page → one line: "Since Dec 11: −N burned · M unsealed from packs" (2026-12-26).
//
// Source: allday_supply_edition_changes, written daily by record_allday_supply_daily() (pg_cron 999). The
// writer stores a row for an edition ONLY on a day its counts changed — except the ledger's FIRST day, which
// holds every edition with a positive mint (5,599 rows on 2026-12-11 = the writer's own rows_total, re-checked
// 2026-12-26). So for an edition IN the ledger, its earliest row is its baseline and its latest row is now:
//   burned delta  = latest.burned − earliest.burned
//   unsealed      = earliest.in_packs − latest.in_packs
// and a single row (or equal counts) is a MEASURED zero: "No burns or pack opens since Dec 11".
//
// Three states, never two:
//   · read failed                 → { ok:false }  → render nothing (never a zero)
//   · edition has NO rows         → { ok:true, line:null } → render nothing. It is NOT in the ledger (591 of
//                                    6,190 All Day editions on 12-26: no positive mint, or a supply read the
//                                    writer skipped), so "no burns" would be a claim we never measured.
//   · rows that move the wrong way (burned DOWN or in_packs UP net — supply cannot un-burn, packs cannot
//     reseal; 0 such editions on 12-26) → line:null. Unrenderable, not a number.

import { supabaseAdmin } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"

export interface SupplyLedgerRow {
  day: string
  burned: number
  in_packs: number
}

export type SupplySinceRead =
  | { ok: false }
  | { ok: true; first: SupplyLedgerRow | null; last: SupplyLedgerRow | null }

function toRow(r: unknown): SupplyLedgerRow | null {
  if (!r || typeof r !== "object") return null
  const o = r as Record<string, unknown>
  const day = typeof o.day === "string" ? o.day : null
  const burned = Number(o.burned)
  const inPacks = Number(o.in_packs)
  if (!day || o.burned == null || o.in_packs == null || !Number.isFinite(burned) || !Number.isFinite(inPacks)) return null
  return { day, burned, in_packs: inPacks }
}

/** Reads the edition's earliest and latest ledger rows (two bounded reads on the (external_id, day) key). */
export async function fetchAllDaySupplySince(
  externalId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any = supabaseAdmin,
): Promise<SupplySinceRead> {
  try {
    const q = (asc: boolean) =>
      boundedRead(
        db
          .from("allday_supply_edition_changes")
          .select("day, burned, in_packs")
          .eq("external_id", externalId)
          .order("day", { ascending: asc })
          .limit(1),
        `allday_supply_edition_changes/edition-since-${asc ? "first" : "last"}`,
        3_000,
      )
    const [a, b] = await Promise.all([q(true), q(false)])
    if (a.error || b.error) return { ok: false }
    const aRows = Array.isArray(a.data) ? a.data : null
    const bRows = Array.isArray(b.data) ? b.data : null
    if (aRows == null || bRows == null) return { ok: false }
    if (aRows.length === 0 && bRows.length === 0) return { ok: true, first: null, last: null }
    const first = toRow(aRows[0])
    const last = toRow(bRows[0])
    // One side present and the other absent, or a row that will not parse: not a read we can trust.
    if (!first || !last) return { ok: false }
    return { ok: true, first, last }
  } catch {
    return { ok: false }
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "2026-12-11" → "Dec 11". A ledger day is already a PT calendar day; no zone conversion. */
export function fmtLedgerDay(day: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return null
  const mi = Number(m[2]) - 1
  if (mi < 0 || mi > 11) return null
  return `${MONTHS[mi]} ${Number(m[3])}`
}

/** Pure: the line to show, or null to render nothing. */
export function supplySinceLine(read: SupplySinceRead): string | null {
  if (!read.ok) return null
  const { first, last } = read
  if (!first || !last) return null
  const since = fmtLedgerDay(first.day)
  if (!since) return null
  const burned = last.burned - first.burned
  const unsealed = first.in_packs - last.in_packs
  if (burned < 0 || unsealed < 0) return null
  if (burned === 0 && unsealed === 0) return `No burns or pack opens since ${since}`
  const n = (v: number) => v.toLocaleString("en-US")
  return `Since ${since}: ${burned > 0 ? `−${n(burned)}` : "0"} burned · ${n(unsealed)} unsealed from packs`
}
