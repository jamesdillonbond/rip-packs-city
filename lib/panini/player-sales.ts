// lib/panini/player-sales.ts
//
// A Panini player's sales across all their editions, for the player page (2026-09-28), over
// panini_sales (every sale the walk reads, kept since 2026-09-28). Server only.
//
// ── HONESTY ────────────────────────────────────────────────────────────────
//   · "Top" and "recent" are among the sales RPC HOLDS, and the payload says how many of the
//     player's editions have their sales fully on record (panini_sales_reads), so the page can
//     say how complete the lists are.
//   · Each read fails on its own to null — a failed read is never "no sales".
//
// ── 2026-12-23: THE TWO LISTS ARE READ PER EDITION, THROUGH A FUNCTION ──────────
// They were one PostgREST query each: `panini_sales WHERE edition_external_id IN (<every
// key>) ORDER BY sold_at DESC LIMIT 10`. With the keys as literals the planner walks
// idx_panini_sales_sold backwards over the whole table, filtering as it goes — 32,732
// buffers and 18.7 s for a player with 175 editions — and the read deadline ended it, so
// "Most recent" said "Couldn't load these sales" on every load of that page (304 players
// have more than 40 editions). `panini_recent_sales_for_editions` / `panini_top_sales_for_editions`
// (migration 20261224022550) probe the covering index once per key: 1,402 buffers, same rows.
// ⛔ Do not move these back to a `.in(keys).order().limit()` read: a LIMIT bounds the
// output, not the cost.

import { supabaseAdmin } from "@/lib/supabase"
import { apiReadTimeoutMs } from "@/lib/api/bounded-read"
import { withQueryDeadline } from "@/lib/analytics/rpc-with-retry"
import { serialOfSku } from "@/lib/panini/edition-market"

const PANINI_COLLECTION_ID = "d1a0a7f5-609a-49f4-a1a7-4eaac55b020b"
/** Editions per player read for the sales lists. The largest Panini player has 322 (measured
 *  2026-12-23; it was 33 on 2026-09-28, before the NBA products were bridged, and the cap of 300
 *  that stood until then silently dropped that player's last 22). 1,000 is PostgREST's own ceiling. */
const MAX_EDITIONS = 1000
const LIST = 10
/** Edition keys per coverage-count request (the keys travel in the URL). */
const READS_SLICE = 100

function keySlices(keys: string[], size: number): string[][] {
  const out: string[][] = []
  for (let i = 0; i < keys.length; i += size) out.push(keys.slice(i, i + size))
  return out
}

export interface PaniniPlayerSale {
  editionKey: string
  setName: string | null
  serial: number | null
  mintCap: number | null
  amountUsd: number
  soldAt: string
}

export interface PaniniPlayerSales {
  top: PaniniPlayerSale[] | null
  recent: PaniniPlayerSale[] | null
  editions: number | null
  /** Editions whose sales are fully on record (whole history, or complete since a moment). */
  editionsRead: number | null
}

type Rows = Record<string, unknown>[]
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export async function fetchPaniniPlayerSales(
  playerId: string,
  db: any = supabaseAdmin, // eslint-disable-line @typescript-eslint/no-explicit-any
): Promise<PaniniPlayerSales> {
  const failed: PaniniPlayerSales = { top: null, recent: null, editions: null, editionsRead: null }
  let eds: Rows
  try {
    const { data, error } = await withQueryDeadline<Rows>(
      db.from("editions").select("external_id,set_name")
        .eq("collection_id", PANINI_COLLECTION_ID)
        .eq("player_id", playerId)
        .order("external_id", { ascending: true })
        .limit(MAX_EDITIONS),
      "player/panini-editions",
      apiReadTimeoutMs(),
    )
    if (error) return failed
    eds = (data ?? []) as Rows
  } catch {
    return failed
  }
  const setByKey = new Map<string, string | null>()
  for (const e of eds) if (typeof e.external_id === "string") setByKey.set(e.external_id, typeof e.set_name === "string" ? e.set_name : null)
  const keys = [...setByKey.keys()]
  if (keys.length === 0) return { top: [], recent: [], editions: 0, editionsRead: 0 }

  const read = (fn: "panini_top_sales_for_editions" | "panini_recent_sales_for_editions") =>
    withQueryDeadline<Rows>(
      db.rpc(fn, { p_edition_keys: keys, p_limit: LIST }),
      `player/${fn}`,
      apiReadTimeoutMs(),
    ).catch((e: unknown) => ({ data: null, error: e }))
  const [topRes, recentRes, readsRes] = await Promise.all([
    read("panini_top_sales_for_editions"),
    read("panini_recent_sales_for_editions"),
    // The coverage count still names its keys in the URL, so it goes in slices: 322 keys is
    // ~11 KB of query string in one request. Any slice failing makes the whole count unknown.
    Promise.all(
      keySlices(keys, READS_SLICE).map((slice) =>
        withQueryDeadline<Rows>(
          db.from("panini_sales_reads").select("edition_external_id", { count: "exact", head: true })
            .in("edition_external_id", slice)
            .not("complete_since", "is", null),
          "player/panini-sales-reads",
          apiReadTimeoutMs(),
        ).catch((e: unknown) => ({ data: null, error: e, count: null })),
      ),
    ).then((parts) => {
      let total = 0
      for (const part of parts) {
        const c = (part as { count?: unknown }).count
        if (part.error || typeof c !== "number") return { error: part.error ?? new Error("no count"), count: null }
        total += c
      }
      return { error: null, count: total }
    }),
  ])
  const map = (res: { data: unknown; error: unknown }): PaniniPlayerSale[] | null => {
    if (res.error) return null
    const out: PaniniPlayerSale[] = []
    for (const r of (res.data ?? []) as Rows) {
      const sku = typeof r.sku === "string" ? r.sku : null
      const key = typeof r.edition_external_id === "string" ? r.edition_external_id : null
      const amount = num(r.amount_usd)
      const soldAt = typeof r.sold_at === "string" ? r.sold_at : null
      if (!sku || !key || amount === null || !soldAt) continue
      out.push({ editionKey: key, setName: setByKey.get(key) ?? null, ...serialOfSku(sku), amountUsd: amount, soldAt })
    }
    return out
  }
  const readsCount = (readsRes as { count?: unknown }).count
  return {
    top: map(topRes),
    recent: map(recentRes),
    editions: keys.length,
    editionsRead: readsRes.error || typeof readsCount !== "number" ? null : readsCount,
  }
}
