// lib/ufc-aptos-supply.ts
//
// UFC Strike, collection-wide: how much of the mint exists on Aptos (2026-12-06).
//
// WHY: UFC's migration is an opt-in burn-and-mint. Measured 2026-12-06: 526,719 of 1,990,001 minted Moments
// (26.5 %) are on Aptos, +232 in three weeks. The rest sit on Flow, where nothing has traded since 2026-05-13.
// That is the first thing a UFC collector needs to know about supply, and the overview said nothing about it
// while its third KPI read "24h Sales Volume — None indexed" on a market that clears about one sale a month.
//
// SOURCE: ufc_aptos_collections (one row per edition's Aptos collection; scripts/ufc-aptos-supply.mjs re-reads
// current_supply every run and issuer_held stalest-first) + a head count of ufc_aptos_listings re-confirmed in
// the last 3 days (the same "live" window the FMV cap and the Sniper use).
//
// THREE STATES per figure: a failed read is `ok: false` (the caller renders "couldn't load", never a number);
// `listed` and `issuerHeld` are null when THEIR read failed or is incomplete — issuerHeld is a sum over every
// edition, so it is withheld until every edition's holder read exists (a partial sum would understate it and
// nothing on the page could tell).

import { supabaseAdmin } from "@/lib/supabase"
import { apiReadTimeoutMs } from "@/lib/api/bounded-read"
import { withQueryDeadline } from "@/lib/analytics/rpc-with-retry"

import type { UfcAptosSupplyTotals } from "@/lib/ufc-aptos"
export type { UfcAptosSupplyTotals }

type Raw = { data: unknown; error: unknown; count?: number | null }
const LIVE_LISTING_DAYS = 3
const READ_CAP = 1000
/** "Migrated since": compare against the newest snapshot at least this old … */
export const RECENT_ANCHOR_DAYS = 7
/** … or, while the record is younger than that, the oldest one at least this old (a 1-day delta is noise). */
export const RECENT_MIN_DAYS = 3

/**
 * The snapshot to compare today's total against (ufc_aptos_supply_daily rows, any order): the newest at least
 * RECENT_ANCHOR_DAYS old, else the oldest at least RECENT_MIN_DAYS old, else none. Pure, for the test.
 */
export function pickRecentAnchor(rows: Array<{ day: unknown; aptos_supply: unknown }>, now: Date): { day: string; supply: number } | null {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const dayMs = 86_400_000
  const ok = rows
    .map((r) => ({ day: typeof r.day === "string" ? r.day.slice(0, 10) : "", supply: int(r.aptos_supply) }))
    .filter((r): r is { day: string; supply: number } => /^\d{4}-\d{2}-\d{2}$/.test(r.day) && r.supply != null && r.supply > 0)
    .map((r) => ({ ...r, age: Math.round((today - Date.parse(r.day + "T00:00:00Z")) / dayMs) }))
  const week = ok.filter((r) => r.age >= RECENT_ANCHOR_DAYS).sort((a, b) => a.age - b.age)[0]
  if (week) return { day: week.day, supply: week.supply }
  const young = ok.filter((r) => r.age >= RECENT_MIN_DAYS).sort((a, b) => b.age - a.age)[0]
  return young ? { day: young.day, supply: young.supply } : null
}

function int(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

export async function readUfcAptosSupplyTotals(
  db: any = supabaseAdmin, // eslint-disable-line @typescript-eslint/no-explicit-any
  now: Date = new Date(),
): Promise<{ ok: true; totals: UfcAptosSupplyTotals } | { ok: false }> {
  try {
    const since = new Date(now.getTime() - LIVE_LISTING_DAYS * 86_400_000).toISOString()
    const [collRes, listRes, dailyRes] = await Promise.all([
      withQueryDeadline<Raw>(
        db.from("ufc_aptos_collections")
          .select("aptos_collection_id,edition_id,current_supply,max_supply,issuer_held,supply_read_at")
          .order("aptos_collection_id", { ascending: true })
          .limit(READ_CAP),
        "ufc-aptos-supply/collections",
        apiReadTimeoutMs(),
      ),
      withQueryDeadline<Raw>(
        db.from("ufc_aptos_listings").select("token_data_id", { count: "exact", head: true }).gt("last_checked_at", since),
        "ufc-aptos-supply/listed",
        apiReadTimeoutMs(),
      ),
      withQueryDeadline<Raw>(
        db.from("ufc_aptos_supply_daily").select("day,aptos_supply").order("day", { ascending: false }).limit(60),
        "ufc-aptos-supply/daily",
        apiReadTimeoutMs(),
      ),
    ])
    if (collRes.error) return { ok: false }
    const rows = ((collRes.data ?? []) as Record<string, unknown>[]).filter((r) => r.edition_id != null)
    // A full page means the read may be clamped (PostgREST caps at 1000): a total over it would be partial.
    if (((collRes.data ?? []) as unknown[]).length >= READ_CAP || rows.length === 0) return { ok: false }
    let onAptos = 0
    let minted = 0
    let issuerHeld: number | null = 0
    let readAt: string | null = null
    for (const r of rows) {
      const cur = int(r.current_supply)
      const max = int(r.max_supply)
      // One unread supply makes the sum partial: no total at all, rather than a smaller one.
      if (cur == null || max == null || cur < 0 || max <= 0) return { ok: false }
      onAptos += cur
      minted += max
      const held = int(r.issuer_held)
      issuerHeld = issuerHeld == null || held == null ? null : issuerHeld + held
      const at = typeof r.supply_read_at === "string" ? r.supply_read_at : null
      if (at && (readAt == null || at < readAt)) readAt = at
    }
    if (!(minted > 0) || onAptos > minted) return { ok: false }
    const lr = listRes as unknown as Raw
    const listed = lr.error || typeof lr.count !== "number" ? null : lr.count
    // "Migrated since": its own read; a failure there drops only this figure (CLAUDE.md: a failure flag for ONE
    // source must not gate a field fed by ANOTHER).
    const dr = dailyRes as unknown as Raw
    const anchor = dr.error ? null : pickRecentAnchor(((dr.data ?? []) as Array<{ day: unknown; aptos_supply: unknown }>), now)
    const totals: UfcAptosSupplyTotals = { onAptos, minted, editions: rows.length, listed, issuerHeld, readAt }
    if (anchor && onAptos >= anchor.supply) totals.recent = { sinceDay: anchor.day, added: onAptos - anchor.supply }
    return { ok: true, totals }
  } catch {
    return { ok: false }
  }
}
