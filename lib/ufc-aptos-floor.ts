// lib/ufc-aptos-floor.ts
//
// UFC Strike's lowest live ask on Aptos, for the edition page (2026-11-25).
//
// WHY: UFC moved Flow -> Aptos and Rarible is its only venue there. Measured 2026-11-25 PT: Rarible
// recorded 5 purchases across ALL Aptos collections from 09-13 to 11-25 (the last on 10-22), while UFC's
// own store wallet listed 55 Moments 10-19..11-13. Asks are the only live price evidence, so the edition
// page shows the cheapest single-Moment Rarible ask even while RPC still treats UFC's FMV as closed.
//
// SOURCE: v_ufc_aptos_edition_floor (service-role only), fed by scripts/ufc-aptos-listings.mjs, which
// re-checks every stored listing's owner each run and deletes only listings whose token moved elsewhere.
// The buy link is the Rarible COLLECTION page: per-token Rarible links 404 for some real tokens
// (verified 2026-11-15, #733 Geoff Neal).
//
// THREE STATES: a failed read is { ok: false } (render nothing, claim nothing); ok + no single listing
// is { ok: true, floor: null } (render nothing — the lane may not have reached this edition yet, so
// "none listed" would be a claim we cannot back); ok + a listing is the floor.

import { supabaseAdmin } from "@/lib/supabase"
import { apiReadTimeoutMs } from "@/lib/api/bounded-read"
import { withQueryDeadline } from "@/lib/analytics/rpc-with-retry"
import { raribleAptosCollectionUrl } from "@/lib/ufc-aptos"

export interface UfcAptosFloor {
  floorUsd: number
  floorApt: number | null
  singleListings: number
  checkedAt: string | null
  raribleUrl: string | null
}

// How much of the edition exists on Aptos (2026-12-06). UFC's migration is opt-in burn-and-mint, and measured that
// day only 526,719 of 1,990,001 minted Moments had made the move: the rest sit on Flow, where nothing has traded
// since 2026-05-13. So "minted 1,309" overstates what can change hands; `onAptos` is the tradable float.
// Fed by scripts/ufc-aptos-supply.mjs (supply every run; holders stalest-first). A field is null when its read
// has not happened yet — never 0.
export interface UfcAptosSupply {
  onAptos: number
  minted: number | null
  holders: number | null
  issuerHeld: number | null
  // Moments listed on Rarible right now (single listings + Moments inside bundles), or null when the listings
  // read failed or returned no row. A missing row is NOT "none listed" (see THREE STATES above).
  listed: number | null
  readAt: string | null
}

// "% Listed" for UFC = Moments listed on Rarible / Moments that exist on Aptos. Null unless both are known and the
// listed count fits inside the supply (a count above supply means the two reads are out of step, not 100 %+).
export function ufcAptosPctListed(supply: UfcAptosSupply | null): number | null {
  if (!supply || supply.listed == null || !(supply.onAptos > 0) || supply.listed > supply.onAptos) return null
  return (supply.listed / supply.onAptos) * 100
}

type RawRows = { data: unknown; error: unknown }

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

// raribleAptosCollectionUrl lives in lib/ufc-aptos.ts (client-safe); re-exported here for server callers.
export { raribleAptosCollectionUrl }

export async function fetchUfcAptosEditionFloor(
  editionId: string,
  db: any = supabaseAdmin, // eslint-disable-line @typescript-eslint/no-explicit-any
): Promise<{ floor: UfcAptosFloor | null; supply: UfcAptosSupply | null; ok: boolean }> {
  try {
    const [floorRes, collRes] = await Promise.all([
      withQueryDeadline<RawRows>(
        db.from("v_ufc_aptos_edition_floor").select("floor_usd,floor_apt,single_listings,bundled_tokens,checked_at").eq("edition_id", editionId).limit(1),
        "edition/ufc-aptos-floor",
        apiReadTimeoutMs(),
      ),
      withQueryDeadline<RawRows>(
        db.from("ufc_aptos_collections").select("aptos_collection_id,current_supply,max_supply,holders,issuer_held,supply_read_at").eq("edition_id", editionId).order("aptos_collection_id", { ascending: true }).limit(1),
        "edition/ufc-aptos-collection",
        apiReadTimeoutMs(),
      ),
    ])
    // The collection row carries the link AND the Aptos supply; a failed read there drops both, never the ask.
    const c = collRes.error ? undefined : ((collRes.data ?? []) as Record<string, unknown>[])[0]
    const r = floorRes.error ? undefined : ((floorRes.data ?? []) as Record<string, unknown>[])[0]
    const onAptos = num(c?.current_supply)
    const single = num(r?.single_listings)
    const bundled = num(r?.bundled_tokens)
    const supply: UfcAptosSupply | null =
      onAptos != null && onAptos > 0
        ? {
            onAptos,
            minted: num(c?.max_supply),
            holders: num(c?.holders),
            issuerHeld: num(c?.issuer_held),
            listed: r && single != null ? single + (bundled ?? 0) : null,
            readAt: typeof c?.supply_read_at === "string" ? c.supply_read_at : null,
          }
        : null
    if (floorRes.error) return { floor: null, supply, ok: false }
    const floorUsd = num(r?.floor_usd)
    if (!r || floorUsd == null || floorUsd <= 0) return { floor: null, supply, ok: true }
    return {
      floor: {
        floorUsd,
        floorApt: num(r.floor_apt),
        singleListings: single ?? 0,
        checkedAt: typeof r.checked_at === "string" ? r.checked_at : null,
        raribleUrl: raribleAptosCollectionUrl(typeof c?.aptos_collection_id === "string" ? c.aptos_collection_id : null),
      },
      supply,
      ok: true,
    }
  } catch {
    return { floor: null, supply: null, ok: false }
  }
}
