// lib/candy/printing-premiums-server.ts
//
// SERVER-ONLY reads for the "Printing Premiums" section on Candy set pages (2026-12-11); the model and its
// constants are in lib/candy/printing-premiums.ts. readCandyPrintingPremiums is bounded by withBoardBudget (a set
// page must never hang on a secondary section) and NEVER throws: a failure or timeout is { ok: false } and the
// section says it couldn't load.

import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { fetchAllPaged } from "@/lib/supabase-paginate"
import {
  CANDY_COLLECTION_ID,
  CHUNK,
  MAX_EDITIONS,
  MIN_PLAYERS_COMPARED,
  PRINTING_PREMIUM_WINDOW_DAYS,
  computeCandyPrintingPremiums,
  type CandyPrintingPremiumsRead,
  type Ed,
  type SaleRow,
} from "@/lib/candy/printing-premiums"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export async function fetchCandyPrintingPremiums(db: Db, setNames: string[], now = Date.now()): Promise<CandyPrintingPremiumsRead> {
  const names = [...new Set(setNames.filter((n) => typeof n === "string" && n.trim() !== ""))]
  if (names.length === 0) return { ok: true, premiums: { rows: [], baseCirculation: null } }
  try {
    const setsRes = await db.from("sets").select("id").eq("collection_id", CANDY_COLLECTION_ID).in("name", names).limit(20)
    if (setsRes.error || !Array.isArray(setsRes.data)) return { ok: false }
    const setIds = (setsRes.data as { id: string }[]).map((r) => r.id).filter(Boolean)
    if (setIds.length === 0) return { ok: true, premiums: { rows: [], baseCirculation: null } }

    // 2026-12-12: count first. A set over MAX_EDITIONS is skipped by design, but reading it to find that out
    // made the capped read below log "hit maxPages=1; result is partial" as an ERROR on every such set page
    // (20 lines from 12 users in ~10 h, the top Vercel error group). A failed count is a failure, never 0.
    const countRes = await db
      .from("editions")
      .select("id", { count: "exact", head: true })
      .eq("collection_id", CANDY_COLLECTION_ID)
      .in("set_id", setIds)
    if (countRes.error || typeof countRes.count !== "number") return { ok: false }
    if (countRes.count > MAX_EDITIONS) return { ok: true, premiums: { rows: [], baseCirculation: null } }

    const eds = await fetchAllPaged<Ed>(
      (from, to) =>
        db
          .from("editions")
          .select("id,player_id,name,circulation_count")
          .eq("collection_id", CANDY_COLLECTION_ID)
          .in("set_id", setIds)
          .order("id", { ascending: true })
          .range(from, to),
      { pageSize: 1000, maxPages: 1, label: "candy-printing-premiums/editions" },
    )
    if (eds.error) return { ok: false }
    // Too large to be worth the reads (see header) — or truncated: either way, no section, not a claim.
    if (eds.truncated || eds.rows.length > MAX_EDITIONS) return { ok: true, premiums: { rows: [], baseCirculation: null } }
    // Only sets where some player has more than one printing can have a premium.
    const circsByPlayer = new Map<string, Set<number>>()
    for (const e of eds.rows) {
      if (!e.player_id || e.circulation_count == null) continue
      const s = circsByPlayer.get(e.player_id) ?? new Set<number>()
      s.add(e.circulation_count)
      circsByPlayer.set(e.player_id, s)
    }
    const multi = [...circsByPlayer.values()].filter((s) => s.size > 1).length
    if (multi < MIN_PLAYERS_COMPARED) return { ok: true, premiums: { rows: [], baseCirculation: null } }

    const since = new Date(now - PRINTING_PREMIUM_WINDOW_DAYS * 86_400_000).toISOString()
    const ids = eds.rows.map((e) => e.id)
    const sales: SaleRow[] = []
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK)
      const res = await fetchAllPaged<SaleRow & { id: string }>(
        (from, to) =>
          db
            .from("sales_market")
            .select("id,edition_id,price_usd,serial_number")
            .in("edition_id", chunk)
            .gt("sold_at", since)
            .gt("price_usd", 0)
            .order("id", { ascending: true })
            .range(from, to),
        { pageSize: 1000, maxPages: 10, label: "candy-printing-premiums/sales" },
      )
      // A partial sales read would shift every median — fail rather than publish it.
      if (res.error || res.truncated) return { ok: false }
      sales.push(...res.rows)
    }
    return { ok: true, premiums: computeCandyPrintingPremiums(eds.rows, sales) }
  } catch (e) {
    console.error("[candy-printing-premiums] threw", e instanceof Error ? e.message : String(e))
    return { ok: false }
  }
}

export async function readCandyPrintingPremiums(setNames: string[]): Promise<CandyPrintingPremiumsRead> {
  try {
    return await withBoardBudget(fetchCandyPrintingPremiums(supabaseAdmin, setNames), "candy-printing-premiums")
  } catch (e) {
    console.error("[candy-printing-premiums] budget", e instanceof Error ? e.message : String(e))
    return { ok: false }
  }
}
