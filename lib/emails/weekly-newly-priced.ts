// lib/emails/weekly-newly-priced.ts
//
// "How much of this week's change is editions that had NO PRICE a week ago" — for the weekly portfolio email.
//
// WHY (2026-12-23): the 12-21 email told a collector "+61.2 % this week". $3,110.80 of the +$3,128.85 was one
// 1-of-1 whose edition had no price until that week (unpriced → priced, by the designed rule). Nothing he
// held went up 61 %; we started counting something.
// Measured on the 12-23 comparison window: 17 of 70 members hold 53 such editions, $2,063 in all, and for one
// member they are +$528 of a +$312 week (the rest of the portfolio was down).
//
// The headline stays the computed change (it is what our estimate of their holdings did). Beneath it a line
// states the newly priced part; when that part is at least half of the move, the subject drops the percentage.
// The sibling of lib/emails/weekly-repricing.ts (our price CORRECTIONS), and deliberately the same shape.
//
// Source: get_weekly_newly_priced_impact (the migration of 2026-12-23), the same comparison window as the
// headline. It counts an edition only on a positive record at BOTH ends: an unpriced price record just before
// the week began and a priced one inside it. No record = unknown, and unknown is never counted.
//
// HONESTY: a failed read is NOT "nothing newly priced". The loader returns { ok: false } and the route skips
// the member (counted as incomplete), exactly as it does for the repricing read.

import { supabaseAdmin } from "@/lib/supabase"

export type NewlyPriced = { usd: number; editions: number }
export type NewlyPricedRead = { ok: true; newlyPriced: NewlyPriced } | { ok: false }

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN
  return Number.isFinite(n) ? n : null
}

/** Pure: the RPC payload → a NewlyPriced, or null when the payload is not a readable answer. */
export function newlyPricedFrom(payload: unknown): NewlyPriced | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  const p = payload as Record<string, unknown>
  const usd = num(p.usd)
  const editions = num(p.editions)
  if (usd == null || editions == null || usd < 0 || editions < 0) return null
  return { usd, editions }
}

async function readOnce(ownerKey: string, priorDate: string, latestDate: string): Promise<NewlyPricedRead & { errored: boolean }> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabaseAdmin as any).rpc("get_weekly_newly_priced_impact", {
      p_owner_key: ownerKey,
      p_prior_date: priorDate,
      p_latest_date: latestDate,
    })
    if (error) return { ok: false, errored: true }
    const newlyPriced = newlyPricedFrom(data)
    // An unreadable ANSWER (NULL = a snapshot row is missing) is the database's own "unknown": asking again
    // returns the same thing, so it is not retried.
    return newlyPriced ? { ok: true, newlyPriced, errored: false } : { ok: false, errored: false }
  } catch {
    return { ok: false, errored: true }
  }
}

/**
 * One retry on an ERROR, none on an unreadable answer. Measured 2026-12-23: the first call of a run reads the
 * week's unpriced records cold (11.5 s, against the 30 s the service role allows) and every later call is
 * warm (62 ms average over 70 members). A first call lost to a slow morning would drop that member's email
 * for the week; the second attempt finds the pages the first one loaded.
 */
export async function loadNewlyPriced(ownerKey: string, priorDate: string | null, latestDate: string | null): Promise<NewlyPricedRead> {
  if (!priorDate || !latestDate) return { ok: false }
  const first = await readOnce(ownerKey, priorDate, latestDate)
  if (first.ok) return { ok: true, newlyPriced: first.newlyPriced }
  if (!first.errored) return { ok: false }
  const second = await readOnce(ownerKey, priorDate, latestDate)
  return second.ok ? { ok: true, newlyPriced: second.newlyPriced } : { ok: false }
}

const usd = (n: number): string =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** True when newly priced editions added at least a dollar (smaller is not worth a line). */
export function hasNewlyPriced(n: NewlyPriced | null): n is NewlyPriced {
  return n != null && n.editions > 0 && n.usd >= 1
}

/** True when newly priced editions are at least half of the week's move — the subject should not headline a %. */
export function newlyPricedDominates(n: NewlyPriced | null, weekDeltaUsd: number): boolean {
  return hasNewlyPriced(n) && n.usd >= 0.5 * Math.abs(weekDeltaUsd)
}

/** One line for the email (HTML-safe text; the route styles it). Null when there is nothing to say. */
export function newlyPricedLine(n: NewlyPriced | null): string | null {
  if (!hasNewlyPriced(n)) return null
  const eds = n.editions === 1 ? "1 of your editions" : `${n.editions.toLocaleString("en-US")} of your editions`
  return `Includes about +${usd(n.usd)} from ${eds} that had no price a week ago — not market moves.`
}
