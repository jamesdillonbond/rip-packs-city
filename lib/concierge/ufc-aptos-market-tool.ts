// lib/concierge/ufc-aptos-market-tool.ts — the concierge's get_ufc_aptos_market tool (2026-12-24).
//
// "What sold on UFC Strike lately?", "is anyone buying UFC Moments?", "who owns the most of this Moment?" — the reads
// behind the /ufc/overview "On Aptos" panel (get_ufc_aptos_activity) and the edition page's Top Owners
// (get_ufc_edition_top_owners), both kept minutes old by the Aptos change feed.
//
// States stay apart: a failed or malformed read is `error` (say you could not check, never "nothing sold"); an edition
// that is not a UFC Strike one is `not_found`; owners we cannot rank right now are `owners_unavailable`, never "nobody".
// The activity answer carries no wallet. Owners are the shortened addresses the edition page already shows.

import { parseUfcAptosActivity, ufcAptosActivitySummary, ufcAptosEventLabel } from "@/lib/ufc-aptos-activity"
import { bundleSavingPct, parseUfcBundles } from "@/lib/ufc-aptos-bundles"
import { truncateAddressForDisplay } from "@/lib/address"

const UFC_COLLECTION_ID = "9b4824a8-736d-4a96-b450-8dcc0c46b023"

export interface UfcAptosMarketToolDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any
}

export const UFC_APTOS_MARKET_METHOD =
  "Read from the Aptos chain (Rarible and Tradeport sales), refreshed every few minutes. Sales counts are single Moments; a bundle is one purchase of several. " +
  "'estimated' prices are converted at the latest APT price: listings, and sales from today. UFC Strike's Flow market closed in May 2026, so Aptos is the whole market. Full list: /ufc/overview."

export const UFC_TOP_OWNERS_METHOD =
  "Every Moment of this edition on Aptos, counted by owner. UFC Strike's own unsold stock is left out and a listed Moment counts for its seller. Moments still on Flow are not counted, so say 'on Aptos'."

export const UFC_BUNDLES_METHOD =
  "Bundles for sale now, best value first: several Moments for one price. one_at_a_time_usd is the cheapest single listing of each Moment added up, null when some are not listed singly (then no comparison can be made). What is inside each: /ufc/sniper."

/** The three best-value bundles, or why there are none to name. A failed read is said, never "no bundles". */
async function bundlesForSale(deps: UfcAptosMarketToolDeps): Promise<Record<string, unknown>> {
  const failed = { bundles_error: "The bundles could not be read just now. Say you could not check them, never that there are none." }
  try {
    const { data, error } = await deps.supabase.rpc("get_ufc_aptos_bundles")
    const p = error ? ({ ok: false } as const) : parseUfcBundles(data)
    if (!p.ok || !p.data.current) return failed
    return {
      bundles_for_sale: p.data.bundles.length,
      best_value_bundles: p.data.bundles.slice(0, 3).map((b) => ({
        moments: b.moments, price_usd: b.priceUsd, price_apt: b.priceApt, one_at_a_time_usd: b.singlesUsd, percent_less: bundleSavingPct(b),
        seller_is_ufc_strike_store: b.fromStore, fighters: [...new Set(b.items.flatMap((i) => (i.player ? [i.player] : [])))].slice(0, 8),
      })),
      bundles_method: UFC_BUNDLES_METHOD,
    }
  } catch {
    return failed
  }
}

const editionHref = (key: string | null) => (key ? `/ufc/edition/${encodeURIComponent(key)}` : null)

export async function runUfcAptosMarketTool(input: { editionKey?: unknown; limit?: unknown }, deps: UfcAptosMarketToolDeps): Promise<Record<string, unknown>> {
  const n = Number(input.limit)
  const limit = Number.isFinite(n) && n > 0 ? Math.min(20, Math.floor(n)) : 10
  const editionKey = typeof input.editionKey === "string" ? input.editionKey.trim() : ""
  try {
    if (editionKey) return await topOwners(editionKey, limit, deps)
    const [{ data, error }, bundles] = await Promise.all([deps.supabase.rpc("get_ufc_aptos_activity", { p_limit: limit }), bundlesForSale(deps)])
    const parsed = error ? ({ ok: false } as const) : parseUfcAptosActivity(data)
    if (!parsed.ok) return { status: "error", message: "UFC Strike's Aptos activity could not be read just now. Say you could not check, never that nothing sold." }
    const a = parsed.activity
    return {
      status: "ok",
      current: a.current,
      ...(a.current ? {} : { behind_note: `This read is behind the chain (last caught up ${a.asOf ?? "at an unknown time"}). Say so.` }),
      summary: ufcAptosActivitySummary(a),
      single_sales_30d: a.sales30d,
      single_sales_volume_30d_usd: a.volume30dUsd,
      buyers_30d: a.buyers30d,
      moments_moved_from_flow_7d: a.migrated7d,
      latest: a.events.map((e) => {
        const l = ufcAptosEventLabel(e)
        return {
          what: l.tag, title: l.title, set_name: e.setName, moments: e.moments, price_usd: e.priceUsd, estimated: e.estimated,
          at: e.at, seller_is_ufc_strike_store: e.fromStore, edition: editionHref(e.editionKey),
        }
      }),
      ...bundles,
      method: UFC_APTOS_MARKET_METHOD,
    }
  } catch {
    return { status: "error", message: "UFC Strike's Aptos market could not be read just now. Say you could not check." }
  }
}

async function topOwners(editionKey: string, limit: number, deps: UfcAptosMarketToolDeps): Promise<Record<string, unknown>> {
  const ed = await deps.supabase.from("editions").select("id, external_id, player_name, set_name")
    .eq("collection_id", UFC_COLLECTION_ID).eq("external_id", editionKey).maybeSingle()
  if (ed.error) return { status: "error", message: "That edition could not be read just now. Say you could not check." }
  if (!ed.data) return { status: "not_found", message: "No UFC Strike edition has that key. Find it with search_catalog or get_player_editions (collectionId ufc), then call again with its edition key." }
  const { data, error } = await deps.supabase.rpc("get_ufc_edition_top_owners", { p_edition_id: ed.data.id, p_limit: limit })
  if (error || !Array.isArray(data)) return { status: "error", message: "The owners could not be read just now. Say you could not check, never that nobody owns it." }
  const edition = { player: ed.data.player_name, set_name: ed.data.set_name, page: editionHref(ed.data.external_id) }
  if (data.length === 0) {
    return { status: "owners_unavailable", edition, message: "No owner list for this edition right now: either no collector has moved one to Aptos yet, or the count is being rebuilt. Say you can't rank its owners." }
  }
  const rows = data as Array<{ owner_address: string; moment_count: number; low_serial: number | null; total_holders: number; total_moments: number }>
  return {
    status: "ok",
    edition,
    collectors_holding_on_aptos: rows[0].total_holders,
    moments_held_by_collectors_on_aptos: rows[0].total_moments,
    top_owners: rows.map((r, i) => ({
      rank: i + 1, owner: truncateAddressForDisplay(r.owner_address), moments: r.moment_count, lowest_serial: r.low_serial,
      binder: `/ufc/collection?wallet=${r.owner_address}`,
    })),
    method: UFC_TOP_OWNERS_METHOD,
  }
}
