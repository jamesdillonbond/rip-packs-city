// app/api/candy-pack-market/route.ts
//
// Candy MLB Packs tab backend (2026-09-25). Candy sells ONE sealed pack product
// (2026 MLB Base Series ICONs, $10 retail, 2,500 declared) as a Metaplex Core
// asset that trades on Magic Eden. None of it lives in `pack_distributions`, so
// the shared Flow pack board (/api/packs → pack_table_rows) has nothing to read;
// this route reads Candy's native pack plane instead: `candy_pack_market` (supply
// + market + EV rollup), `candy_pack_ev_model`, `candy_pack_listings`,
// `candy_base_pack_sales` (candy_pack_sales ∩ candy_packs), `candy_packs`.
//
// ── HONESTY ────────────────────────────────────────────────────────────────
//   · The market rollup is the page's primary read: if it fails the route answers
//     503 through `apiErrorResponse`, never a zeroed board.
//   · Every SECONDARY panel (asks, sales, the wallet's packs) carries its own
//     `*_error` flag, so "no asks" and "the asks read failed" are different
//     payloads (three states: failed · empty · rows).
//   · THE FLOOR IS SPLIT BY CONFIRMATION. `candy_pack_market.floor_ask_usd` is the
//     min over every `is_active` row, and the indexer deliberately never retires
//     an ask on absence (a short Magic Eden answer once wiped 419 live asks). So an
//     ask can sit "active" long after it stopped being seen — measured
//     2026-09-25, the floor was a listing last seen 2026-07-30 whose token had
//     since sold. That class is now retired on sale evidence (migration
//     20260926020528), but an ask with no sale evidence can still be stale. This
//     route therefore reports the floor over asks CONFIRMED within
//     CANDY_PACK_ASK_CONFIRMED_HOURS separately from the unconfirmed count, and
//     never lets an unconfirmed ask be the headline.
//   · AN ASK IS ONLY LIVE WHILE ITS PACK IS NOT BACK IN THE TREASURY (2026-09-25).
//     Magic Eden kept returning launch-week asks (Jul 27–30) on packs whose
//     indexed holder is Candy's treasury wallet — 9 of 23 active asks, one of them
//     "confirmed" at $36.27 and headlining the tile while every escrowed ask
//     started at $76.17. A seller cannot have a live listing on a pack the
//     treasury holds, so such an ask (or one on a burnt pack) is excluded from the
//     floor, the counts and the list, and counted in `market.staleAsks`. If the
//     holder check cannot run, the asks panel reports itself failed rather than
//     publish unverified asks.
//   · A wallet is read only if it is a Solana address, verbatim (base58 is
//     case-sensitive); anything else is refused for that panel, not zeroed.
//   · A LISTED pack is still the wallet's: Magic Eden moves it to its escrow
//     wallet, so `candy_packs.owner` stops being the seller. "My sealed packs"
//     counts packs held AND packs the wallet has actively listed (not held by the
//     treasury), and says how many are listed.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
// The pack-image and pending-count reads answer null when they fail, and nothing logged it (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead } from "@/lib/api/logged-bounded-read"
import { isSolanaAddress } from "@/lib/address"
import { packAskUrl, packVenueLabel } from "@/lib/candy/pack-ask"
import { dcPackRows } from "@/lib/candy/dc-pack-rows"
import { readIssuePacks } from "@/lib/candy/issue-packs-server"
import { readCandyPackPulls } from "@/lib/candy/pack-pull-server"

export const dynamic = "force-dynamic"
export const maxDuration = 30

/**
 * How recently an ask must have been seen by the indexer to count as confirmed.
 * ⚠ DERIVED FROM THE WRITER: /api/candy-listings-indexer runs `35 *\/3 * * *`
 * (vercel.json), so a live ask is re-seen every 3 h; 12 h is four missed sweeps.
 */
export const CANDY_PACK_ASK_CONFIRMED_HOURS = 12

const MAX_ASKS = 50
const MAX_SALES = 20
const MAX_OTHER_PRODUCTS = 60
const MAX_OWNED_SERIALS = 100

interface AskRow {
  token_mint: string
  price_usd: number | string | null
  price_sol: number | string | null
  last_seen_at: string | null
  expiry: string | null
  venue: string | null
}

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

type PackHolder = { owner: string | null; burnt: boolean; serial: number | null }

/** Holder of each pack, plus the treasury wallet. null = the check could not run. */
async function readPackHolders(mints: string[]): Promise<{ byMint: Map<string, PackHolder>; treasury: string | null } | null> {
  if (mints.length === 0) return { byMint: new Map(), treasury: null }
  const [packsRes, treasuryRes] = await Promise.all([
    boundedRead(
      (supabaseAdmin as any).from("candy_packs").select("token_mint, owner, is_burnt, serial_number").in("token_mint", mints),
      "candy-pack-market/holders",
    ),
    boundedRead((supabaseAdmin as any).from("candy_treasury_wallet").select("wallet_address").limit(1), "candy-pack-market/treasury"),
  ])
  if (packsRes.error || treasuryRes.error) {
    console.error("[candy-pack-market] holder check failed:", packsRes.error ?? treasuryRes.error)
    return null
  }
  const treasury = ((treasuryRes.data ?? [])[0] as { wallet_address?: string } | undefined)?.wallet_address ?? null
  // Without the treasury wallet the check cannot tell a ghost from a live ask.
  if (!treasury) return null
  const byMint = new Map<string, PackHolder>()
  for (const r of (packsRes.data ?? []) as { token_mint: string; owner: string | null; is_burnt: boolean | null; serial_number: number | null }[]) {
    byMint.set(r.token_mint, { owner: r.owner, burnt: r.is_burnt === true, serial: r.serial_number })
  }
  return { byMint, treasury }
}

/** Packs the wallet has ACTIVELY listed (held by the venue's escrow, not the treasury). null = read failed. */
async function readListedPacks(wallet: string): Promise<{ mint: string; serial: number | null }[] | null> {
  const { data, error } = await boundedRead(
    (supabaseAdmin as any)
      .from("candy_base_pack_asks")
      .select("token_mint, expiry")
      .eq("seller", wallet)
      .eq("is_active", true)
      .limit(MAX_OWNED_SERIALS),
    "candy-pack-market/listed",
  )
  if (error) return null
  const now = Date.now()
  const mints = [...new Set(((data ?? []) as { token_mint: string; expiry: string | null }[])
    .filter((r) => !r.expiry || Date.parse(r.expiry) > now)
    .map((r) => r.token_mint))]
  const holders = await readPackHolders(mints)
  if (!holders) return null
  return mints
    .filter((m) => {
      const h = holders.byMint.get(m)
      // Held by the wallet itself is already in the owner count; treasury/burnt is not the wallet's.
      return !!h && !h.burnt && h.owner !== holders.treasury && h.owner !== wallet
    })
    .map((m) => ({ mint: m, serial: holders.byMint.get(m)?.serial ?? null }))
}

export async function GET(req: NextRequest) {
  const rawWallet = req.nextUrl.searchParams.get("wallet")?.trim() ?? ""

  try {
    const [marketRes, evRes, asksRes, salesRes, imageRes, productsRes, pendingRes, productAsksRes, pullsRes, sealedRes, issuePacks] = await Promise.all([
      boundedRead((supabaseAdmin as any).from("candy_pack_market").select("*").limit(1), "candy-pack-market/market"),
      boundedRead(
        (supabaseAdmin as any)
          .from("candy_pack_ev_model")
          .select("icon_slots, rainbow_chance, pack_cost_usd, typical_pull_ev_usd, actual_ev_usd, rainbow_priced, rainbow_total, common_priced, common_total, model_note")
          .limit(1),
        "candy-pack-market/ev",
      ),
      boundedRead(
        (supabaseAdmin as any)
          // Both venues (2026-12-24): Magic Eden's book plus the OpenSea asks the chain lane files.
          .from("candy_base_pack_asks")
          .select("token_mint, price_usd, price_sol, last_seen_at, expiry, venue")
          .eq("is_active", true)
          .order("price_usd", { ascending: true })
          .order("pda_address", { ascending: true })
          // Active pack asks measured 23 after the 2026-09-25 repair; the cap is
          // well above that and the count below says if it is ever hit.
          .limit(500),
        "candy-pack-market/asks",
      ),
      boundedRead(
        (supabaseAdmin as any)
          // candy_base_pack_sales, not candy_pack_sales (2026-12-06): the table holds pack sales of EVERY
          // Candy product, and this page is the 2026 Base Series pack — its "last sale" was a DC comic pack.
          .from("candy_base_pack_sales")
          .select("serial_number, price_usd, price_sol, marketplace, sold_at")
          .order("sold_at", { ascending: false })
          .order("transaction_hash", { ascending: true })
          .limit(MAX_SALES),
        "candy-pack-market/sales",
      ),
      loggedBoundedRead(
        (supabaseAdmin as any).from("candy_packs").select("name, image_url").not("image_url", "is", null).limit(1),
        "candy-pack-market/image",
      ),
      // Sealed packs of Candy's OTHER products (2026-12-06): every pack sale carries its product since
      // migration 20261206210000. The Base pack is this page's subject and is left out of the list.
      boundedRead(
        (supabaseAdmin as any)
          .from("candy_pack_sales_by_product")
          .select("pack_collection, product_name, property_slug, registry_key, sales_all, sales_30d, median_30d_usd, last_sale_at, last_sale_usd")
          .order("last_sale_at", { ascending: false })
          .order("pack_collection", { ascending: true })
          .limit(MAX_OTHER_PRODUCTS + 1),
        "candy-pack-market/other-products",
      ),
      // Sales not attributed to a product yet (the backfill reads 100 tokens a run from the chain).
      loggedBoundedRead(
        (supabaseAdmin as any).from("candy_pack_sales").select("token_mint", { count: "exact", head: true }).is("pack_collection", null),
        "candy-pack-market/other-products-pending",
      ),
      // Confirmed asks on those products (2026-12-06; both venues since 12-24): a pack counts only while the chain shows
      // it in the venue's escrow. One row per product a complete Magic Eden sweep has judged, or that has a live ask.
      // No row = unknown.
      boundedRead(
        (supabaseAdmin as any)
          .from("candy_product_pack_asks")
          .select("pack_collection, checked_at, asks, lowest_ask_usd, lowest_ask_venue, lowest_ask_mint")
          .order("pack_collection", { ascending: true })
          .limit(1000),
        "candy-pack-market/other-product-asks",
      ),
      // Pull value of the packs whose contents Candy published (2026-12-24: All-Star Game, Postseason).
      readCandyPackPulls(),
      // Sealed packs collectors hold, per product (2026-12-24): Candy's own wallets are left out, because an opened pack's
      // token goes back to one. Empty until every collection has had time for a full walk.
      boundedRead(
        (supabaseAdmin as any).from("candy_sealed_pack_supply").select("pack_collection, sealed").order("pack_collection", { ascending: true }).limit(1000),
        "candy-pack-market/sealed-supply",
      ),
      // DC packs that hold one comic (2026-12-24), from the copies minted.
      readIssuePacks(),
    ])

    if (marketRes.error) throw marketRes.error
    const m = (marketRes.data ?? [])[0] as Record<string, unknown> | undefined
    if (!m) {
      // The rollup always returns one row (it is an aggregate). No row means the
      // read did not answer, not that Candy has no packs.
      throw Object.assign(new Error("candy_pack_market returned no row"), { code: "57014" })
    }

    const ev = evRes.error ? null : ((evRes.data ?? [])[0] as Record<string, unknown> | undefined) ?? null
    if (evRes.error) console.error("[candy-pack-market] ev read failed:", evRes.error)

    // ── Asks, split by confirmation ──────────────────────────────────────────
    const now = Date.now()
    const cutoff = now - CANDY_PACK_ASK_CONFIRMED_HOURS * 3_600_000
    let asks: {
      priceUsd: number | null
      priceSol: number | null
      lastSeenAt: string | null
      confirmed: boolean
      /** The pack's page on its venue — the outbound link Top Shot / All Day pack rows carry; null unless the mint is a
       *  valid Solana address. */
      url: string | null
      venue: string | null
    }[] = []
    let confirmedFloorUsd: number | null = null
    let confirmedFloorSol: number | null = null
    let confirmedCount = 0
    let unconfirmedCount = 0
    let staleAsks = 0
    let asksFailed = !!asksRes.error
    if (!asksRes.error) {
      const unexpired = ((asksRes.data ?? []) as AskRow[]).filter(
        (r) => !r.expiry || Date.parse(r.expiry) > now,
      )
      // Holder check (see the header): drop asks on treasury-held / burnt packs.
      const holders = await readPackHolders(unexpired.map((r) => r.token_mint))
      if (!holders) {
        asksFailed = true
      }
      const rows = holders
        ? unexpired.filter((r) => {
            const h = holders.byMint.get(r.token_mint)
            const dead = !!h && (h.burnt || (holders.treasury !== null && h.owner === holders.treasury))
            if (dead) staleAsks++
            return !dead
          })
        : []
      for (const r of rows) {
        const seen = r.last_seen_at ? Date.parse(r.last_seen_at) : NaN
        const confirmed = !Number.isNaN(seen) && seen >= cutoff
        const usd = num(r.price_usd)
        const sol = num(r.price_sol)
        if (confirmed) {
          confirmedCount++
          if (usd !== null && (confirmedFloorUsd === null || usd < confirmedFloorUsd)) {
            confirmedFloorUsd = usd
            confirmedFloorSol = sol
          }
        } else {
          unconfirmedCount++
        }
        asks.push({ priceUsd: usd, priceSol: sol, lastSeenAt: r.last_seen_at, confirmed, url: packAskUrl(r.venue, r.token_mint), venue: packVenueLabel(r.venue) })
      }
      // Confirmed first (cheapest first within each group) — an unconfirmed ask
      // must never be the top row a reader takes as "the price".
      asks = [...asks.filter((a) => a.confirmed), ...asks.filter((a) => !a.confirmed)].slice(0, MAX_ASKS)
    } else {
      console.error("[candy-pack-market] asks read failed:", asksRes.error)
    }
    if (asksFailed) {
      asks = []
      confirmedFloorUsd = null
      confirmedFloorSol = null
    }

    const sales = salesRes.error
      ? null
      : ((salesRes.data ?? []) as Record<string, unknown>[]).map((s) => ({
          serial: num(s.serial_number),
          priceUsd: num(s.price_usd),
          priceSol: num(s.price_sol),
          marketplace: typeof s.marketplace === "string" ? s.marketplace : null,
          soldAt: typeof s.sold_at === "string" ? s.sold_at : null,
        }))
    if (salesRes.error) console.error("[candy-pack-market] sales read failed:", salesRes.error)

    // Three states: null = the read failed; [] = read ok, no other product has a recorded sale; rows.
    const otherProductsFailed = !!productsRes.error
    // A failed asks read leaves every product's ask fields null (unknown) — never "no asks".
    const otherAsksFailed = !!productAsksRes.error
    if (productAsksRes.error) console.error("[candy-pack-market] other-product asks read failed:", productAsksRes.error)
    const asksByProduct = new Map<string, Record<string, unknown>>()
    if (!otherAsksFailed) {
      for (const r of (productAsksRes.data ?? []) as Record<string, unknown>[]) {
        if (typeof r.pack_collection === "string") asksByProduct.set(r.pack_collection, r)
      }
    }
    if (productsRes.error) console.error("[candy-pack-market] other-products read failed:", productsRes.error)
    // A failed or not-yet-ready count leaves every product's `sealed` null: no column, never a 0.
    if (sealedRes.error) console.error("[candy-pack-market] sealed-supply read failed:", sealedRes.error)
    const sealedByProduct = new Map(((sealedRes.error ? [] : sealedRes.data ?? []) as Record<string, unknown>[]).map((r) => [r.pack_collection, num(r.sealed)]))
    const otherProducts = otherProductsFailed
      ? null
      : ((productsRes.data ?? []) as Record<string, unknown>[])
          .filter((r) => r.registry_key !== "base26" && typeof r.product_name === "string" && r.product_name)
          .slice(0, MAX_OTHER_PRODUCTS)
          .map((r) => {
            const judged = typeof r.pack_collection === "string" ? asksByProduct.get(r.pack_collection) : undefined
            return {
            name: String(r.product_name),
            brandSlug: typeof r.property_slug === "string" && r.property_slug ? r.property_slug : null,
            salesAll: num(r.sales_all),
            sales30d: num(r.sales_30d),
            median30dUsd: num(r.median_30d_usd),
            lastSaleAt: typeof r.last_sale_at === "string" ? r.last_sale_at : null,
            lastSaleUsd: num(r.last_sale_usd),
            // asks: null = this product's asks have not been judged (or the read failed); 0 = judged, none stand.
            asks: judged ? num(judged.asks) : null,
            lowestAskUsd: judged ? num(judged.lowest_ask_usd) : null,
            lowestAskUrl: judged ? packAskUrl(judged.lowest_ask_venue as string | null, judged.lowest_ask_mint as string | null) : null,
            asksCheckedAt: judged && typeof judged.checked_at === "string" ? judged.checked_at : null,
            sealed: sealedByProduct.get(r.pack_collection) ?? null,
            }
          })
    // Either half missing would read as "RPC has no figure for those packs", so both or neither.
    const dcPacks =
      pullsRes.packs && issuePacks
        ? dcPackRows(pullsRes.packs, issuePacks, new Map([...asksByProduct].map(([k, r]) => [k, { asks: num(r.asks), lowestAskUsd: num(r.lowest_ask_usd), lowestAskUrl: packAskUrl(r.lowest_ask_venue as string | null, r.lowest_ask_mint as string | null) }])))
        : null
    // null when the count itself could not be read — never a 0 that says "all attributed".
    const otherProductsPending = pendingRes.error || typeof pendingRes.count !== "number" ? null : pendingRes.count

    const image = imageRes.error ? null : ((imageRes.data ?? [])[0] as { image_url?: string } | undefined)?.image_url ?? null

    // ── The wallet's sealed packs ───────────────────────────────────────────
    let owned: { wallet: string; count: number; listed: number; serials: number[] } | null = null
    let ownedError: string | null = null
    if (rawWallet) {
      if (!isSolanaAddress(rawWallet)) {
        ownedError = "Candy lives on Solana — enter a Solana wallet address."
      } else {
        const { data, error, count } = await boundedRead(
          (supabaseAdmin as any)
            .from("candy_packs")
            .select("serial_number", { count: "exact" })
            .eq("owner", rawWallet)
            .eq("is_burnt", false)
            .order("serial_number", { ascending: true })
            .limit(MAX_OWNED_SERIALS),
          "candy-pack-market/owned",
        )
        const listed = error ? null : await readListedPacks(rawWallet)
        if (error || count === null || count === undefined || listed === null) {
          console.error("[candy-pack-market] owned read failed:", error ?? "listed-packs read failed")
          ownedError = "Could not read this wallet's packs right now."
        } else {
          const heldSerials = ((data ?? []) as { serial_number: number | null }[])
            .map((r) => r.serial_number)
            .filter((n): n is number => typeof n === "number")
          owned = {
            wallet: rawWallet,
            count: count + listed.length,
            listed: listed.length,
            serials: [...heldSerials, ...listed.map((l) => l.serial).filter((n): n is number => n !== null)]
              .sort((a, b) => a - b),
          }
        }
      }
    }

    return NextResponse.json(
      {
        product: {
          name: "2026 MLB Base Series ICONs",
          imageUrl: image,
          retailUsd: num(m.retail_usd),
          declaredSupply: num(m.declared_supply),
        },
        supply: {
          indexed: num(m.pack_assets_indexed),
          duplicateSerials: num(m.duplicate_serials),
          treasuryHeld: num(m.treasury_held),
          collectorHeld: num(m.collector_held),
          collectorWallets: num(m.collector_wallets),
          burnt: num(m.burnt_assets),
          refreshedAt: typeof m.inventory_refreshed_at === "string" ? m.inventory_refreshed_at : null,
        },
        market: {
          confirmedFloorUsd,
          confirmedFloorSol,
          confirmedAsks: asksFailed ? null : confirmedCount,
          unconfirmedAsks: asksFailed ? null : unconfirmedCount,
          staleAsks: asksFailed ? null : staleAsks,
          confirmedWithinHours: CANDY_PACK_ASK_CONFIRMED_HOURS,
          salesAll: num(m.sales_all),
          sales7d: num(m.sales_7d),
          median7dUsd: num(m.median_7d_usd),
          lastSaleAt: typeof m.last_sale_at === "string" ? m.last_sale_at : null,
          lastSaleUsd: num(m.last_sale_usd),
        },
        ev: ev
          ? {
              iconSlots: num(ev.icon_slots),
              rainbowChance: num(ev.rainbow_chance),
              packCostUsd: num(ev.pack_cost_usd),
              typicalPullUsd: num(ev.typical_pull_ev_usd),
              actualEvUsd: num(ev.actual_ev_usd),
              rainbowPriced: num(ev.rainbow_priced),
              rainbowTotal: num(ev.rainbow_total),
              commonPriced: num(ev.common_priced),
              commonTotal: num(ev.common_total),
              note: typeof ev.model_note === "string" ? ev.model_note : null,
            }
          : null,
        ev_error: evRes.error ? true : false,
        asks: asksFailed ? null : asks,
        asks_error: asksFailed,
        sales,
        sales_error: salesRes.error ? true : false,
        other_products: otherProducts,
        other_products_error: otherProductsFailed,
        other_products_pending: otherProductsPending,
        other_products_asks_error: otherAsksFailed,
        // null = the read failed; each pack says itself whether it has a value yet.
        pack_pulls: pullsRes.packs?.filter((p) => p.line !== "dc") ?? null,
        dc_packs: dcPacks,
        owned,
        owned_error: ownedError,
        generatedAt: new Date(now).toISOString(),
      },
      // 2026-11-14 (packs review): a PARTIAL failure (asks / sales / EV) is not shared at the CDN —
      // the page says "couldn't load" honestly, but served to everyone for minutes after recovery.
      { headers: { "Cache-Control": rawWallet || asksFailed || !!salesRes.error || !!evRes.error || otherAsksFailed || !dcPacks || !pullsRes.ok || pullsRes.packs.some((x) => x.asksFailed) ? "private, no-store" : "public, s-maxage=120, stale-while-revalidate=300" } },
    )
  } catch (err) {
    return apiErrorResponse(err, "api/candy-pack-market", "Pack market is unavailable right now.")
  }
}
