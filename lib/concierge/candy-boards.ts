// lib/concierge/candy-boards.ts
//
// The concierge's Candy MLB (Solana) reads — Candy ↔ Top Shot parity, 2026-10-26.
//
// Before this file, a Candy question to the concierge fell into one of three holes:
//   · REFUSED — analyze_wallet_holdings / find_quirky_serials answered
//     `unsupported_chain` for every Solana wallet, though wallet_moments_cache holds a full
//     daily census of every Candy card;
//   · SUBSTITUTED — get_special_serial_owners / search_serial_deals / get_hot_floors /
//     get_edition_sweep read TOP SHOT tables unconditionally, so on a Candy page they answered
//     about Top Shot (CLAUDE.md "SUBSTITUTION is the face where nothing fails");
//   · ABSENT FROM THE WRONG TABLE — compare_pack_value read pack_table_rows (0 Candy rows) and
//     said "no buyable packs"; the set tools resolved a base58 wallet as a Top Shot username
//     and asked for "the 0x address".
//
// This module answers from Candy's own planes: /api/candy-set-progress (the Sets tab's backend),
// /api/candy-pack-market (the Packs tab's backend) and candy_special_serials_board.
//
// ── HONESTY ────────────────────────────────────────────────────────────────
//   · A Candy wallet is a base58 Solana key, CASE-SENSITIVE — passed through verbatim, never
//     folded or 0x-prefixed. An SNS name (alice.sol / alice.sns) is resolved; a failed lookup
//     is reported as failed, never as "no such wallet".
//   · A failed read is an ERROR payload, never an empty board (three states).
//   · FMV CONFIDENCE IS INTERNAL (CLAUDE.md concierge rule 3): every confidence field the
//     routes return is dropped here before it reaches the model.
//   · RPC is read-only: links to the tabs and to Magic Eden; never an offer to buy.

import { postgrestOrIlike } from "@/lib/postgrest-or-ilike"
import type { DcPackList } from "@/lib/candy/dc-pack-rows"
import { readCandyPackValues } from "@/lib/candy/pack-pull-server"
import { toWalletSealedPacks, withPackValues } from "@/lib/candy/wallet-sealed-packs"
import { isSolanaAddress } from "@/lib/address"
import { parseSnsName, resolveSnsName } from "@/lib/chains/solana/sns"
import { resolvePlayerName, singleRetryLabel } from "@/lib/concierge/player-identity"
import { shareWorthAtLeast, type CandyPackPullView } from "@/lib/candy/pack-pull-model"

export const CANDY_COLLECTION_UUID = "209ade70-32c5-4470-bc7c-4793d660f713"
export const CANDY_URL_SLUG = "candy-mlb"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export type CandyWalletResolution =
  | { kind: "wallet"; wallet: string; typed: string; via: "address" | "sns" }
  | { kind: "not_candy" }
  | { kind: "error"; payload: string }

/**
 * A typed Candy collector → a base58 wallet, verbatim. `not_candy` when the input is neither a
 * Solana address nor an SNS name (the caller decides what that means on its page).
 */
export async function resolveCandyWallet(typedRaw: unknown, fetchImpl: typeof fetch = fetch): Promise<CandyWalletResolution> {
  const typed = String(typedRaw ?? "").trim()
  if (!typed) return { kind: "not_candy" }
  if (isSolanaAddress(typed)) return { kind: "wallet", wallet: typed, typed, via: "address" }
  const name = parseSnsName(typed)
  if (!name) return { kind: "not_candy" }
  const r = await resolveSnsName(name, fetchImpl)
  if (r.kind === "resolved") return { kind: "wallet", wallet: r.wallet, typed, via: "sns" }
  if (r.kind === "not_found") {
    return { kind: "error", payload: JSON.stringify({ status: "name_not_found", name, message: `${name} does not point at a Solana wallet. Ask for the Solana wallet address. Do not say the collector owns nothing.` }) }
  }
  return { kind: "error", payload: JSON.stringify({ status: "name_lookup_failed", name, message: "The Solana name lookup failed — say the lookup failed and ask for the wallet address. Never say the name does not exist." }) }
}

/** The message every Candy wallet tool returns when the input is not a Candy collector. */
export const CANDY_NEEDS_SOLANA_WALLET = JSON.stringify({
  status: "need_solana_wallet",
  message: "Candy MLB lives on Solana: a Candy collector is a Solana wallet address (base58, no 0x) or an SNS name like alice.sol. Ask the user for it. A Top Shot username or a 0x Flow wallet holds no Candy cards — never look one up for a Candy question.",
})

// ── Set completion (the Sets tab's backend) ─────────────────────────────────

export async function readCandySetCompletionForConcierge(
  base: string,
  wallet: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const failed = JSON.stringify({ status: "error", message: "The Candy set read failed — say the check failed; never say this wallet has no set progress." })
  try {
    const res = await fetchImpl(`${base}/api/candy-set-progress?wallet=${encodeURIComponent(wallet)}`, { signal: AbortSignal.timeout(12_000) })
    if (!res.ok) return failed
    const body = (await res.json()) as Record<string, unknown>
    const sets = Array.isArray(body.sets) ? (body.sets as Record<string, unknown>[]) : null
    if (!sets) return failed
    const tabUrl = `${base}/${CANDY_URL_SLUG}/sets?wallet=${encodeURIComponent(wallet)}`
    const piece = (p: Record<string, unknown>) => ({
      player: p.playerName ?? null,
      printing: p.tier ?? null,
      ask_usd: num(p.lowestAsk),
      fmv_usd: num(p.fmv),
      serial: num(p.serialNumber),
      edition_url: typeof p.topshotUrl === "string" ? `${base}${p.topshotUrl}` : null,
    })
    return JSON.stringify({
      status: "ok",
      collection: CANDY_URL_SLUG,
      wallet,
      asks_as_of: body.asksAsOf ?? null,
      sets: sets.map((s) => ({
        set: s.setName,
        slots_total: num(s.totalEditions),
        slots_owned: num(s.ownedCount),
        slots_missing: num(s.missingCount),
        completion_pct: num(s.completionPct),
        missing_with_live_ask: num(s.listedCount),
        cost_to_finish_usd: num(s.totalMissingCost),
        every_missing_slot_priced: s.costConfidence === "high",
        cheapest_single_ask_usd: num(s.lowestSingleAsk),
        bottleneck: s.bottleneckPrice != null ? { player: s.bottleneckPlayerName ?? null, ask_usd: num(s.bottleneckPrice) } : null,
        // 2026-12-11: rank among every census holder of the set by players held (sets of 5+ players; daily).
        rank_among_holders: s.holderRank && typeof s.holderRank === "object" ? num((s.holderRank as Record<string, unknown>).rank) : null,
        holders: s.holderRank && typeof s.holderRank === "object" ? num((s.holderRank as Record<string, unknown>).holders) : null,
        rank_counted_at: s.holderRank && typeof s.holderRank === "object" ? ((s.holderRank as Record<string, unknown>).countedAt ?? null) : null,
        rainbow_printings_owned: num(s.ownedPrintings),
        printings_total: num(s.totalPrintings),
        cheapest_missing: Array.isArray(s.missing) ? (s.missing as Record<string, unknown>[]).slice(0, 8).map(piece) : [],
      })),
      sets_tab_url: tabUrl,
      rank_note: body.ranksError === true
        ? "The rank read failed — do not state any rank or holder count for this wallet; say it could not be loaded."
        : "rank_among_holders is the wallet's place among every collector holding a card of that set, by players held, counted once a day from the chain (rank_counted_at); null means the set is not ranked (fewer than 5 players) — never call that 'unranked last'.",
      how_to_read:
        "A Candy set slot is a PLAYER (100 in the 2026 ICONs set); the five-colour Rainbow cards are extra printings of five of those players — depth, not slots. cost_to_finish sums the cheapest live Magic Eden ask per missing slot; when every_missing_slot_priced is false, some missing players have no live ask, so the cost is a lower bound — say so. Quote the numbers; never call a set cheap or a good buy.",
      note: "RPC is read-only — link the Sets tab; never offer to buy.",
    })
  } catch {
    return failed
  }
}

// ── Pack market (the Packs tab's backend) ───────────────────────────────────

export async function readCandyPackMarketForConcierge(base: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const failed = JSON.stringify({ status: "error", message: "The Candy pack read failed — say the check failed; never say there are no Candy packs." })
  try {
    const res = await fetchImpl(`${base}/api/candy-pack-market`, { signal: AbortSignal.timeout(12_000) })
    if (!res.ok) return failed
    const b = (await res.json()) as Record<string, any>
    const m = b.market ?? {}
    const ev = b.ev ?? null
    const cost = num(ev?.packCostUsd) ?? num(b.product?.retailUsd)
    const floor = num(m.confirmedFloorUsd)
    const typical = num(ev?.typicalPullUsd)
    // The route lists confirmed asks first, cheapest first.
    const floorAsk = Array.isArray(b.asks) ? (b.asks as Array<Record<string, unknown>>).find((a) => a?.confirmed === true && num(a.priceUsd) === floor) : undefined
    const mean = num(ev?.actualEvUsd)
    // Same verdict ladder as Panini's: a mean edge carried by the Rainbow chase is not a pack
    // that usually pays. Candy publishes no pull odds beyond the model's rainbow chance.
    const basis = floor ?? cost
    let verdict: "no_price" | "no_edge" | "positive_on_mean_only" | "typical_pack_beats_cost" = "no_price"
    if (basis != null && mean != null) {
      if (typical != null && typical >= basis) verdict = "typical_pack_beats_cost"
      else if (mean > basis) verdict = "positive_on_mean_only"
      else verdict = "no_edge"
    }
    return JSON.stringify({
      status: "ok",
      collection: CANDY_URL_SLUG,
      product: b.product?.name ?? "2026 MLB Base Series ICONs",
      retail_usd: num(b.product?.retailUsd),
      declared_supply: num(b.product?.declaredSupply),
      supply: {
        indexed: num(b.supply?.indexed),
        // 2026-12-24: NOT "unsold". An opened pack's token goes back to Candy, so this holds both; the old name made the
        // live concierge say "2,347 of the 2,500 packs are still unsold" while collectors held 21,254 of the 25,375 cards.
        in_candys_wallet_opened_and_unsold_together: num(b.supply?.treasuryHeld),
        held_by_collectors: num(b.supply?.collectorHeld),
        collector_wallets: num(b.supply?.collectorWallets),
        opened_burnt: num(b.supply?.burnt),
        note: "An opened Candy pack's token goes back to Candy's wallet, so in_candys_wallet_opened_and_unsold_together cannot tell opened from unsold. Never say how many packs are unsold or how many were opened. held_by_collectors is the number still sealed in collectors' hands.",
      },
      market: b.asks_error
        ? { asks_read_failed: true }
        : {
            confirmed_floor_ask_usd: floor,
            cheapest_ask_marketplace: floorAsk?.venue ?? null,
            cheapest_ask_url: floorAsk?.url ?? null,
            confirmed_asks: num(m.confirmedAsks),
            confirmed_within_hours: num(m.confirmedWithinHours),
            sales_7d: num(m.sales7d),
            median_sale_7d_usd: num(m.median7dUsd),
            last_sale_usd: num(m.lastSaleUsd),
            last_sale_at: m.lastSaleAt ?? null,
          },
      ev_model: ev
        ? {
            icon_slots_per_pack: num(ev.iconSlots),
            rainbow_chance_per_pack: num(ev.rainbowChance),
            typical_pull_usd: typical,
            mean_ev_usd: mean,
            note: ev.note ?? null,
          }
        : b.ev_error ? { read_failed: true } : null,
      rip_verdict: verdict,
      // 2026-12-06: the figures above are the 2026 Base Series pack ONLY. Candy sells sealed packs for other
      // products too (DC comic packs, All-Star Game, older MLB sets); RPC records their SALES, nothing else.
      // The live concierge answered "Candy has one pack product" to "did any other Candy pack sell this week?".
      other_sealed_packs: b.other_products_error || b.other_products == null
        ? { read_failed: true }
        : {
            products: (b.other_products as Array<Record<string, unknown>>).slice(0, 25).map((p) => ({
              pack: p.name ?? null,
              brand: p.brandSlug ?? null,
              last_sale_usd: num(p.lastSaleUsd),
              last_sale_at: p.lastSaleAt ?? null,
              sales_30d: num(p.sales30d),
              median_30d_usd: num(p.median30dUsd),
              sales_recorded: num(p.salesAll),
              // null = this pack's asks have not been checked; 0 = checked, none confirmed.
              confirmed_asks: num(p.asks),
              lowest_confirmed_ask_usd: num(p.lowestAskUsd),
              lowest_ask_url: p.lowestAskUrl ?? null,
              asks_checked_at: p.asksCheckedAt ?? null,
            })),
            asks_read_failed: b.other_products_asks_error === true,
            sales_not_yet_matched_to_a_product: num(b.other_products_pending),
            note: "RPC has sales and confirmed asks (Magic Eden and OpenSea) for these packs — no supply, and a pull value only for those in modelled_other_packs or dc_comic_packs. confirmed_asks null means that pack's asks have not been checked (say so; never say it has no asks); 0 means checked with none confirmed. If products is empty while sales_not_yet_matched_to_a_product is above 0, say other Candy pack sales are recorded but not yet matched to their product; never say Candy has only one pack product, and never say no other pack has sold.",
          },
      // 2026-12-24: packs of other sets whose contents Candy published. "ok" carries a value; "waiting" = its cards
      // have too few prices yet; a pack absent from this list has no pull value at all.
      modelled_other_packs: b.pack_pulls == null
        ? { read_failed: true }
        : (b.pack_pulls as CandyPackPullView[]).filter((p) => p.pull.status !== "mismatch").map((p) => ({
            pack: p.name,
            candy_price_usd: p.priceUsd,
            cards_per_pack: p.slots,
            status: p.pull.status,
            typical_pack_usd: p.pull.status === "ok" ? p.pull.typicalUsd : null,
            average_pack_usd: p.pull.status === "ok" ? p.pull.averageUsd : null,
            lowest_confirmed_ask_usd: p.lowestAskUsd,
            percent_of_packs_worth_the_ask: p.pull.status === "ok" ? shareWorthAtLeast(p.pull.quantiles, p.lowestAskUsd) : null,
            regular_cards_priced: p.pull.status === "waiting" ? `${p.pull.priced} of ${p.pull.needed}` : null,
            set_url: `${base}/${CANDY_URL_SLUG}/set/${p.setSlug}`,
          })),
      // 2026-12-24: DC packs with a figure, those on sale first. 25 rows; the rest are on the Packs tab.
      dc_comic_packs: b.dc_packs == null
        ? { read_failed: true }
        : {
            packs_with_a_figure: (b.dc_packs as DcPackList).rows.length,
            packs_without_enough_prices: (b.dc_packs as DcPackList).waiting,
            packs: (b.dc_packs as DcPackList).rows.slice(0, 25).map((p) => ({ pack: p.name, comics_per_pack: p.comics, typical_pack_usd: p.typicalUsd, average_pack_usd: p.averageUsd, confirmed_asks: p.asks, lowest_confirmed_ask_usd: p.lowestAskUsd, lowest_ask_url: p.lowestAskUrl ?? null, set_url: `${base}/${CANDY_URL_SLUG}/set/${p.setSlug}` })),
            // Over EVERY pack with a figure, not the 25 above, so "which are listed below" has a whole answer.
            packs_listed_now: (b.dc_packs as DcPackList).rows.filter((p) => p.asks).length,
            listed_at_or_below_their_typical_figure: (b.dc_packs as DcPackList).rows.filter((p) => p.asks && p.lowestAskUsd !== null && p.lowestAskUsd <= p.typicalUsd).slice(0, 25).map((p) => ({ pack: p.name, lowest_confirmed_ask_usd: p.lowestAskUsd, typical_pack_usd: p.typicalUsd, lowest_ask_url: p.lowestAskUrl ?? null })),
          },
      how_to_read:
        "rip_verdict compares the pack's value to the cheapest confirmed ask (retail when nothing is listed). Only typical_pack_beats_cost may be described as a pack that usually pays; positive_on_mean_only means the average is carried by rare Rainbow pulls and a typical pack is worth less than it costs. These figures and rip_verdict are the 2026 Base Series pack ONLY. modelled_other_packs has the pull value of the All-Star Game and Postseason packs (typical = the median pack, average = lifted by rare cards; quote both, never advise buying; status waiting = its cards are not priced yet, so there is no value to quote). dc_comic_packs has DC packs: a single-issue pack holds one comic of random rarity, a Super Power Pack three; listed_at_or_below_their_typical_figure covers every pack, the packs list only the first 25 (typical_pack_usd = half of packs hold at least that; average null = one of its comics has no price; these comics seldom sell and many of their prices rest on a sale from months ago, say so). Every other sealed pack is in other_sealed_packs (sales and confirmed asks, no pull value). None of them is in the Flow pack tables.",
      packs_tab_url: `${base}/${CANDY_URL_SLUG}/packs`,
      note: "RPC is read-only — link the Packs tab; never offer to buy.",
    })
  } catch {
    return failed
  }
}

// ── A wallet's sealed packs (get_candy_wallet_sealed_packs, 2026-12-24) ─────

/** Every Candy product. Not counted in the wallet's cards or value; the note says so. */
export async function readCandySealedPacksForConcierge(db: Db, wallet: string): Promise<Record<string, unknown>> {
  const failed = { status: "error", message: "The sealed-pack read failed. Say the check failed; never say this wallet has no sealed packs." }
  try {
    const [{ data, error }, values] = await Promise.all([db.rpc("get_candy_wallet_sealed_packs", { p_wallet: wallet }), readCandyPackValues()])
    const read = error ? null : toWalletSealedPacks(data)
    if (!read) return failed
    const packs = withPackValues(read, values)
    return {
      status: "ok",
      packs: packs.packs,
      products_total: packs.products.length,
      products: packs.products.slice(0, 25).map((p) => ({ pack: p.name, held: p.packs, listed_for_sale: p.listed, lowest_confirmed_ask_usd: p.lowestAskUsd, last_sale_usd: p.lastSaleUsd, typical_pack_usd: p.typicalUsd })),
      note: "half of that product's packs hold at least typical_pack_usd at RPC's prices (null = no figure); it is not a sale price and never a total for the wallet. Sealed Candy packs RPC has seen in this wallet, separate from its card count and value. products lists the 25 most held of products_total. 0 means RPC has seen none, not that none exist: a pack that arrived in the last day or two may not show until the wallet is opened on the Binder.",
    }
  } catch {
    return failed
  }
}

// ── Special serials (candy_special_serials_board) ───────────────────────────

// The board's kinds (measured 2026-10-26: first_mint 125 · jersey_match 107 · last_mint 125 ·
// low_serial 250). The concierge tool's tags are "#1" | "perfect" | "jersey" (Top Shot's words);
// "perfect" is Top Shot's name for the last mint.
const TAG_TO_KIND: Record<string, string> = { "#1": "first_mint", perfect: "last_mint", jersey: "jersey_match" }

export async function readCandySpecialSerialsForConcierge(
  db: Db,
  base: string,
  input: { player?: string | null; holder?: string | null; tag?: string | null; limit?: number | null },
): Promise<string> {
  const failed = JSON.stringify({ status: "error", message: "The Candy special-serial read failed — say the check failed; never say there are none." })
  try {
    const n = Math.min(Math.max(Math.trunc(Number(input.limit ?? 25)) || 25, 1), 100)
    let q = db
      .from("candy_special_serials_board")
      .select("external_id,player_name,edition_name,tier,circulation_count,serial_number,kind,owner,is_treasury,fmv_usd,last_sale_usd,last_sale_at")
    // #207: an ilike is accent-sensitive ("acuna" misses "Acuña") — search the resolver's spelling
    // when the typed name names one Candy player; an ambiguous / unknown name keeps the typed text.
    const typedPlayer = input.player ? String(input.player).trim() : ""
    const player = typedPlayer
      ? (singleRetryLabel(await resolvePlayerName(db, CANDY_COLLECTION_UUID, typedPlayer).catch(() => null), typedPlayer) ?? typedPlayer)
      : ""
    if (player) q = q.ilike("player_name", `%${player.replace(/[%_]/g, (c: string) => "\\" + c)}%`)
    // ⛔ verbatim — a base58 holder is case-sensitive.
    const holder = input.holder ? String(input.holder).trim() : ""
    if (holder) q = q.eq("owner", holder)
    const tag = input.tag ? String(input.tag).trim() : ""
    const { data, error } = await q
      .order("fmv_usd", { ascending: false, nullsFirst: false })
      .order("external_id", { ascending: true })
      .order("serial_number", { ascending: true })
      .range(0, 499)
    if (error || !Array.isArray(data)) return failed
    const wantKind = tag ? (TAG_TO_KIND[tag] ?? null) : null
    const kindMatches = (k: unknown) => !wantKind || String(k ?? "") === wantKind
    const rows = (data as Record<string, unknown>[]).filter((r) => kindMatches(r.kind)).slice(0, n).map((r) => ({
      player: r.player_name,
      printing: r.edition_name,
      serial: num(r.serial_number),
      circulation: num(r.circulation_count),
      kind: r.kind,
      holder: r.is_treasury ? null : (r.owner ?? null),
      // Held by a Candy-owned wallet (unsold stock or a bought-back ICON) — candy_house_wallets.
      still_with_candy: r.is_treasury === true,
      edition_fmv_usd: num(r.fmv_usd),
      last_sale_usd: num(r.last_sale_usd),
      last_sale_at: r.last_sale_at ?? null,
      edition_url: typeof r.external_id === "string" ? `${base}/${CANDY_URL_SLUG}/edition/${encodeURIComponent(r.external_id)}` : null,
    }))
    if (rows.length === 0) {
      return JSON.stringify({ status: "no_results", collection: CANDY_URL_SLUG, message: "No Candy special serial matches those filters." })
    }
    return JSON.stringify({
      status: "ok",
      collection: CANDY_URL_SLUG,
      total: rows.length,
      // `total` is the rows RETURNED (at most `n`, out of a 500-row read) — when either
      // bound fills, more matches may exist (audit 2026-11-15 E-2).
      total_is_capped: rows.length >= n || data.length >= 500,
      rows,
      note: "Candy MLB (Solana). kind: first_mint = serial #1, last_mint = the final serial (Top Shot calls it 'perfect'), jersey_match = serial equals the player's jersey number, low_serial = another low serial. holder is the wallet holding it in RPC's daily on-chain census; still_with_candy = it sits in a Candy-owned wallet (unsold stock, or an ICON a collector sold back to Candy), not with a collector.",
    })
  } catch {
    return failed
  }
}

/** A Top Shot-only tool asked on a Candy page — answered as not applicable, never with Top Shot rows. */
export function candyNotApplicable(tool: string, why: string, instead?: string): string {
  return JSON.stringify({
    status: "not_applicable",
    collection: CANDY_URL_SLUG,
    tool,
    message: `${why}${instead ? ` ${instead}` : ""} Do not answer with Top Shot data on a Candy question.`,
  })
}

// ── Deals (search_live_deals / search_catalog_deals on Candy) ───────────────
// The Flow path called /api/sniper-feed (no Candy source → an empty board) and then
// cached_listings (no Candy rows) and answered "no deals". Candy's deals are its own
// board. Since 2026-09-25 a Candy FMV is capped at the cheapest confirmed ask, so a
// listing BELOW FMV exists only briefly (between a new undercut and the next recalc):
// `candy_deals_board` is usually empty BY CONSTRUCTION. So this answers with the
// below-FMV rows when there are any, and otherwise with the cheapest confirmed asks
// relative to FMV (`closest_to_fmv`) — labelled as such, never as deals.

export const CANDY_ASK_CONFIRMED_HOURS = 12

export async function readCandyDealsForConcierge(
  db: Db,
  base: string,
  input: { player?: string | null; maxPrice?: number | null; tier?: string | null; limit?: number | null },
): Promise<string> {
  const failed = JSON.stringify({ status: "error", message: "The Candy listings read failed — say the check failed; never say there are no Candy deals or listings." })
  try {
    const n = Math.min(Math.max(Math.trunc(Number(input.limit ?? 5)) || 5, 1), 15)
    const typedPlayer = input.player ? String(input.player).trim() : ""
    // #207: the resolver's spelling when it names one Candy player.
    const player = typedPlayer
      ? (singleRetryLabel(await resolvePlayerName(db, CANDY_COLLECTION_UUID, typedPlayer).catch(() => null), typedPlayer) ?? typedPlayer)
      : ""
    const since = new Date(Date.now() - CANDY_ASK_CONFIRMED_HOURS * 3600_000).toISOString()
    let q = db
      .from("candy_market_board")
      .select("external_id,player_name,edition_name,tier,circulation_count,serial_number,ask_usd,fmv_usd,discount_pct,last_seen_at,venue_url")
      .gte("last_seen_at", since)
      .gt("ask_usd", 0)
    // The item's own name too: 61 % of live Candy asks (comics, tickets) have no player (2026-12-29).
    if (player) {
      const typed = [player.replace(/[%_]/g, (c: string) => "\\" + c)]
      q = q.or(`${postgrestOrIlike("player_name", typed)},${postgrestOrIlike("edition_name", typed)}`)
    }
    const maxPrice = Number(input.maxPrice)
    if (Number.isFinite(maxPrice) && maxPrice > 0) q = q.lte("ask_usd", maxPrice)
    const tier = input.tier ? String(input.tier).trim().toUpperCase() : ""
    if (tier) q = q.eq("tier", tier)
    const { data, error } = await q
      .order("discount_pct", { ascending: false, nullsFirst: false })
      .order("ask_usd", { ascending: true })
      .order("token_mint", { ascending: true })
      .range(0, 199)
    if (error || !Array.isArray(data)) return failed
    const rows = (data as Record<string, unknown>[]).map((r) => {
      const ask = num(r.ask_usd)
      const fmv = num(r.fmv_usd)
      return {
        // null for a comic, ticket or collectible: `printing` is its name.
        player: r.player_name,
        printing: r.edition_name,
        serial: num(r.serial_number),
        mint: num(r.circulation_count),
        ask_usd: ask,
        fmv_usd: fmv,
        ask_vs_fmv_pct: ask != null && fmv != null && fmv > 0 ? Math.round(((ask - fmv) / fmv) * 1000) / 10 : null,
        edition_url: typeof r.external_id === "string" ? `${base}/${CANDY_URL_SLUG}/edition/${encodeURIComponent(r.external_id)}` : null,
        listing_url: typeof r.venue_url === "string" ? r.venue_url : null,
      }
    })
    const below = rows.filter((r) => r.ask_vs_fmv_pct != null && r.ask_vs_fmv_pct < 0)
    const scope = player ? ` for ${player}` : ""
    if (below.length > 0) {
      return JSON.stringify({
        status: "ok",
        collection: CANDY_URL_SLUG,
        kind: "below_fmv",
        deals: below.slice(0, n),
        note: `Candy listings confirmed on Magic Eden in the last ${CANDY_ASK_CONFIRMED_HOURS} h asking under FMV${scope}. RPC is read-only — link the listing; never offer to buy.`,
      })
    }
    if (rows.length === 0) {
      return JSON.stringify({
        status: "no_results",
        collection: CANDY_URL_SLUG,
        message: `No Candy listing${scope} confirmed on Magic Eden in the last ${CANDY_ASK_CONFIRMED_HOURS} h matches those filters. Say exactly that — it is about live listings, not about who owns the cards.`,
      })
    }
    const closest = [...rows].sort((a, b) => (a.ask_vs_fmv_pct ?? 1e9) - (b.ask_vs_fmv_pct ?? 1e9)).slice(0, n)
    return JSON.stringify({
      status: "ok",
      collection: CANDY_URL_SLUG,
      kind: "closest_to_fmv",
      deals: [],
      closest_to_fmv: closest,
      note: `No Candy listing${scope} is asking under FMV right now. That is the normal state: a Candy FMV is capped at the cheapest confirmed ask, so an under-FMV listing exists only until the next price update. closest_to_fmv are the confirmed asks nearest their FMV — do NOT call them deals or discounts. RPC is read-only.`,
    })
  } catch {
    return failed
  }
}
