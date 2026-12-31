// Pure formatting/mapping logic lifted out of
// components/packs/WalletPacksView.tsx so the coverage ratchet can see it
// (components/** is excluded). No React, no JSX, no browser globals — the
// component imports these back and renders identically.
//
// A regression here mis-labels the pack sub-filter tabs, mis-maps a filter to
// the wrong server-side status, mis-tints P&L, or mangles the relative "when"
// column / USD figures.

import { oldSaleNote } from "@/lib/packs/old-sale-share"
import { currencySuffix, usdSignFirst } from "@/lib/usd-format"

export type PackFilter = "unopened" | "opened" | "sold"

export type PackHistoryStatus = "ripped" | "flipped" | "sold" | "held" | "transferred" | "other"

/** Sub-filter -> the `status` value understood by /api/wallet/pack-history.
 *
 *  `sold_any` (not `sold`) is deliberate. get_wallet_pack_history classifies
 *  has_rip -> 'ripped' | has_sell AND has_buy -> 'flipped' | has_sell -> 'sold',
 *  so a sealed pack the wallet bought AND sold is 'flipped'. Wiring the Sold
 *  tab to 'sold' alone would silently hide those rows; `sold_any` = flipped +
 *  sold. */
export const PACK_FILTER_STATUS: Record<PackFilter, string> = {
  unopened: "held",
  opened: "ripped",
  sold: "sold_any",
}

export const PACK_FILTER_LABEL: Record<PackFilter, string> = {
  unopened: "Sealed",
  opened: "Opened",
  sold: "Sold",
}

/** Render order for the sub-filter tab bar. */
export const PACK_FILTERS: readonly PackFilter[] = ["unopened", "opened", "sold"]

export const STATUS_COLOR: Record<PackHistoryStatus, string> = {
  ripped: "#3B82F6",
  flipped: "#A855F7",
  sold: "#34D399",
  held: "var(--rpc-text-muted)",
  // 2026-09-18: the pack left the wallet with no sale we can see (gift/transfer,
  // or a sale the marketplace walker has not reached). Dapper's index names the
  // current holder; the row says so instead of reading HELD.
  transferred: "#F59E0B",
  other: "var(--rpc-text-muted)",
}

/** Chip color for a pack status, falling back to the muted token for any
 *  unexpected value. */
export function packStatusColor(status: string): string {
  return STATUS_COLOR[status as PackHistoryStatus] ?? "var(--rpc-text-muted)"
}

const POSITIVE_TINT = "#34D399"
const NEGATIVE_TINT = "var(--rpc-red-text)" // a P/L figure is TEXT: the text-safe red
const MUTED_TINT = "var(--rpc-text-muted)"

/** Tint for a realized-P&L figure: green >= 0, red < 0, muted when unknown.
 *  Mirrors the per-row P&L tint (null -> muted). */
export function realizedPlTint(realized: number | null | undefined): string {
  if (realized == null) return MUTED_TINT
  return realized >= 0 ? POSITIVE_TINT : NEGATIVE_TINT
}

/** Tint for the hero Net P&L stat: green when the row exists and net >= 0,
 *  otherwise the brand red (also used when the summary row is absent). */
export function netPlTint(netPlUsd: number | null | undefined): string {
  return netPlUsd != null && netPlUsd >= 0 ? POSITIVE_TINT : NEGATIVE_TINT
}

/** Human pack name, falling back to a short id-derived label when unnamed. */
export function packDisplayName(packName: string | null | undefined, packNftId: string): string {
  return packName ?? `Pack #${packNftId.slice(-6)}`
}

export function fmtPackUsd(n: number | null | undefined): string {
  const neg = usdSignFirst(n, fmtPackUsd); if (neg !== null) return neg
  if (n == null || !Number.isFinite(Number(n))) return "—"
  const v = Number(n)
  if (v === 0) return "$0"
  if (Math.abs(v) >= 1000) return "$" + Math.round(v).toLocaleString("en-US")
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** Coarse "time ago" label. `now` is injectable for deterministic testing;
 *  callers in the component omit it (defaults to Date.now()). */
export function relativePackTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "—"
  const ms = now - new Date(iso).getTime()
  if (!Number.isFinite(ms)) return "—"
  const mins = Math.floor(ms / 60000)
  if (mins < 1) return "just now"
  if (mins < 60) return mins + "m ago"
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return hrs + "h ago"
  const days = Math.floor(hrs / 24)
  if (days < 30) return days + "d ago"
  const mos = Math.floor(days / 30)
  if (mos < 12) return mos + "mo ago"
  return Math.floor(mos / 12) + "y ago"
}

// ── 2026-09-18: honest identity + provenance for the pack column ─────────────
//
// get_wallet_pack_history v4 emits NULL (never 0) for an unknown price and adds
// provenance keys. A sealed Top Shot primary-drop pack has NO distribution
// recorded anywhere on this platform until it is opened or resold, so its name
// cannot be known; the row must SAY that instead of dressing a serial fragment
// up as a name.

// "retail_inferred" (2026-09-26): no buy row, but the pack was acquired inside
// its drop's sale window where our marketplace history is complete, so it
// came from Dapper at the drop's retail -- shown as an inference, never a record.
// "box" (2026-10-10, #187): the pack came out of a box / case this wallet opened. It was
// never bought on its own -- its cost is part of the box's price -- so it has no buy price
// and no P/L of its own (a sold topper used to read "$0 (reward, inferred)" + the whole sale).
// "trade_tickets" (2026-11-14, Trevor): a Trade Ticket pack, valued at its ticket count x the
// lowest listed Top Shot moment. "reward" (same day): a Top Shot reward pack with no buy row -- $0.
// A pack carries its own cost; the moments it yields carry $0 in moment P/L.
// "retail_estimated" (2026-12-14, get_wallet_pack_history v41): a pack opened with no pack NFT
// (reconstructed from its delivery burst) priced at the retail of the drop its Moments most likely
// came from -- only when that drop's price holds >= 70 % of the likelihood. An estimate, said so.
export type BuyPriceSource = "onchain" | "marketplace" | "retail" | "retail_inferred" | "retail_estimated" | "box" | "trade_tickets" | "reward" | null

/** Second line under the pack name. `null` when nothing needs saying. */
export function packIdentityNote(
  row: {
    dist_id: string | null; status: string; pack_name?: string | null; current_owner?: string | null
    minted_to_wallet_at?: string | null; dist_source?: string | null
  },
): string | null {
  // v41: the drop of a pack opened before pack NFTs is estimated from the Moments it delivered
  if (row.dist_source === "estimated" && row.dist_id) return "Opened without a pack NFT · drop estimated from its Moments"
  if (row.status === "transferred") {
    const owner = row.current_owner ? ` · now held by ${row.current_owner.slice(0, 6)}…${row.current_owner.slice(-4)}` : ""
    return "Left this wallet without a recorded sale" + owner
  }
  // 2026-09-26 (get_wallet_pack_history v11): Flow's PackNFT.Minted says Dapper
  // minted this pack straight into the wallet -- often a pack long held at
  // Dapper turned into an NFT (one mint on 2026-04-24 carried 215 of them), so
  // the date is when it became an NFT here, not when it was bought.
  if (row.minted_to_wallet_at) {
    const d = new Date(row.minted_to_wallet_at)
    if (Number.isFinite(d.getTime())) {
      const day = d.toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric" })
      return `Minted into this wallet by Dapper · ${day}`
    }
  }
  if (row.dist_id) return null
  // 2026-11-07: a sealed pack's drop IS resolvable (Dapper's pack index, else the chain's
  // PackNFT.Minted event via the mint-tail lane) — it just has not landed yet. The old line
  // ("not recorded until opened or resold") told a collector who had just bought 15 packs that
  // nothing would ever show, which was both wrong and the thing he reported. Say what is
  // happening and roughly when it resolves; never a fake name.
  if (row.status === "held") return "Sealed · still identifying this pack's drop — name and price land once Dapper's index or the chain confirms it (usually within a day)"
  return "Distribution unknown"
}

/** The Buy cell. A primary drop prices at the distribution's retail price
 *  (tagged so "$0" reads as "free reward pack", not as a missing number). */
export function packBuyLabel(row: {
  has_buy: boolean
  buy_usd?: number | null
  buy_price?: number | null
  buy_currency?: string | null
  buy_price_source?: BuyPriceSource
}): string {
  const usd = row.buy_usd ?? row.buy_price
  if (row.buy_price_source === "trade_tickets" && usd != null) return fmtPackUsd(usd) + " (trade tickets)"
  if (row.buy_price_source === "reward" && usd != null) return "$0 (reward)"
  if (!row.has_buy) {
    if (row.buy_price_source === "box") return "From a box"
    if (row.buy_price_source === "retail_estimated" && row.buy_usd != null) {
      return fmtPackUsd(row.buy_usd) + " retail (est.)"
    }
    if (row.buy_price_source === "retail_inferred" && row.buy_usd != null) {
      return row.buy_usd === 0 ? "$0 (reward, inferred)" : fmtPackUsd(row.buy_usd) + " retail (inferred)"
    }
    return "—"
  }
  if (usd == null) return "—"
  if (row.buy_price_source === "retail") return usd === 0 ? "$0 (reward)" : fmtPackUsd(usd) + " retail"
  // 2026-09-25: a dollar-pegged unit (USD, Dapper's DUC) shows no ticker —
  // "$10.00", never "$10.00 DUC"; FLOW / USDC keep theirs.
  return fmtPackUsd(usd) + currencySuffix(row.buy_currency)
}

/** Pull-value cell (2026-09-26, get_wallet_pack_history v8). A pack that was
 *  opened shows its value; when Dapper's pull list is held but not every
 *  moment is priced, it says how close ("2/3 priced") instead of a bare dash.
 *  Unknown is never rendered as $0. Not opened -> "—". */
export function packPullLabel(row: {
  status: string
  has_rip: boolean
  pull_value_usd: number | null
  pulls_total?: number | null
  pulls_priced?: number | null
  /** 2026-09-29: pulls named by inference (id neighbours), not by a record. */
  pulls_inferred?: number | null
  /** 2026-09-29: packs a BOX yielded (a box yields packs, not moments). */
  box_packs?: number | null
  /** 2026-10-10 (v22): how many of them are realized (sold, or opened with a value) and their total. */
  box_packs_realized?: number | null
  box_realized_usd?: number | null
}): string {
  if (!row.has_rip && row.status !== "ripped") return "—"
  // A box has no moment pull value of its own: say what it yielded.
  if ((row.box_packs ?? 0) > 0 && row.pull_value_usd == null) {
    const n = row.box_packs as number
    const base = `Box · ${n} pack${n === 1 ? "" : "s"}`
    const r = row.box_packs_realized ?? 0
    // v22: every pack realized -> what they became; some -> how far along (the P/L waits for all)
    if (r >= n && row.box_realized_usd != null) return `${base} · ${fmtPackUsd(row.box_realized_usd)} realized`
    if (r > 0) return `${base} · ${r} of ${n} realized`
    return base
  }
  // A value that rests on inferred pull names reads as an estimate ("≈").
  if (row.pull_value_usd != null) return (row.pulls_inferred ?? 0) > 0 ? `≈${fmtPackUsd(row.pull_value_usd)}` : fmtPackUsd(row.pull_value_usd)
  if (row.pulls_total != null && row.pulls_total > 0 && row.pulls_priced != null) {
    return `— (${row.pulls_priced}/${row.pulls_total} priced)`
  }
  return "—"
}

/** "Packs ripped" caption (2026-09-26). `reconstructed` is how many of the
 *  rips are packs opened with NO pack NFT, rebuilt from moment deliveries
 *  (get_wallet_pack_summary.packs_ripped_reconstructed) -- said out loud so a
 *  reconstruction never reads as an open event we hold. */
export function packsRippedCaption(
  total: number, known: number | null | undefined, reconstructed: number | null | undefined,
  // 2026-09-26: how many reconstructed rips are ONE moment delivery -- which may
  // be a reward or a gift rather than an opened pack (nothing we hold tells
  // them apart), so the caption says how much of the count rests on them.
  reconstructedSingle?: number | null,
): string | undefined {
  const parts: string[] = []
  if (known != null) parts.push(known < total ? `${known.toLocaleString("en-US")} with a known pull value` : "all valued")
  if (reconstructed != null && reconstructed > 0) {
    const single = reconstructedSingle != null && reconstructedSingle > 0
      ? `; ${reconstructedSingle.toLocaleString("en-US")} of them a single moment, which may be a reward`
      : ""
    parts.push(`${reconstructed.toLocaleString("en-US")} reconstructed (no pack NFT${single})`)
  }
  return parts.length ? parts.join(" · ") : undefined
}

/** "Total spent" caption (2026-09-26). The recorded figure covers
 *  `spendKnown` of `purchased` buys; packs the wallet sold or opened with no
 *  buy row but acquired inside their drop's sale window carry an INFERRED
 *  drop cost (get_wallet_pack_summary.inferred_primary_*), said apart so an
 *  inference never reads as money we saw leave the wallet. */
export function spentCaption(
  spendKnown: number, purchased: number,
  inferredCount: number | null | undefined, inferredUsd: number | null | undefined,
): string | undefined {
  const parts: string[] = []
  if (spendKnown < purchased) parts.push(`across ${spendKnown.toLocaleString("en-US")} of ${purchased.toLocaleString("en-US")} packs with a known price`)
  if (inferredCount != null && inferredCount > 0 && inferredUsd != null) {
    parts.push(`+ ${fmtPackUsd(inferredUsd)} at drop retail for ${inferredCount.toLocaleString("en-US")} more packs (inferred)`)
  }
  return parts.length ? parts.join(" · ") : undefined
}

/** "Packs sold" caption (2026-09-26): the headline count is every collection
 *  together, so a collector checking one collection's number (e.g. Top Shot)
 *  reads it here instead of against the all-collection total. Undefined when
 *  only one collection has sales (the headline already is that number). */
export function packsSoldCaption(
  byCollection: ReadonlyArray<{ collection_name: string; packs_sold: number }> | null | undefined,
): string | undefined {
  const withSales = (byCollection ?? []).filter((c) => c.packs_sold > 0)
  if (withSales.length < 2) return undefined
  return withSales
    .slice()
    .sort((a, b) => b.packs_sold - a.packs_sold)
    .map((c) => `${c.packs_sold.toLocaleString("en-US")} ${c.collection_name}`)
    .join(" · ")
}

export interface IdentitySync {
  requested_at?: string | null
  completed_at?: string | null
  pages?: number | null
  packs?: number | null
  last_error?: string | null
}

/** One line on how complete the holdings list is. Dapper's pack index is
 *  consulted per wallet; until a sync completes the list is only what our own
 *  tables hold, and the line must say so rather than let the tab read as
 *  complete. `now` is injectable for tests. */
export function identitySyncNote(sync: IdentitySync | null | undefined, now: number = Date.now()): string {
  if (!sync) return "Holdings not yet confirmed with the Dapper pack index — this list is what our own tables hold."
  if (sync.completed_at) {
    const ago = relativePackTime(sync.completed_at, now)
    const n = sync.packs != null ? ` (${sync.packs.toLocaleString("en-US")} packs)` : ""
    return sync.last_error
      ? `Holdings check with the Dapper pack index failed ${ago}${n} — list may be incomplete.`
      : `Holdings confirmed with the Dapper pack index ${ago}${n}.`
  }
  return "Confirming holdings with the Dapper pack index now — refresh in a few minutes for the full list."
}

/** Market context for a row whose distribution is known: floor ask · rip EV ·
 *  last sale, each omitted when unknown. Empty string when nothing is known.
 *
 *  2026-09-26: "Rip EV" is pack_gross_ev_usd -- the contents' expected value,
 *  what ripping the pack yields -- set beside the floor ask (what selling it
 *  yields). pack_ev_usd is that value MINUS the drop price; it was shown as
 *  "EV", so an Anthology Quick Rip worth $2.33 inside read "EV -$6.67". The net
 *  figure is never labelled EV. */
export function packMarketLabel(row: {
  lowest_ask_usd?: number | null
  pack_ev_usd?: number | null
  pack_gross_ev_usd?: number | null
  pack_opened_avg_usd?: number | null
  pack_opened_n?: number | null
  last_sale_usd?: number | null
}): string {
  const parts: string[] = []
  if (row.lowest_ask_usd != null) parts.push("Ask " + fmtPackUsd(row.lowest_ask_usd))
  if (row.pack_gross_ev_usd != null) parts.push("Rip EV " + fmtPackUsd(row.pack_gross_ev_usd))
  // 2026-09-26: no published pool to model (reward / chance-hit drops) -> what
  // this drop's opened packs actually yielded, with how many -- never as "EV"
  else if (row.pack_opened_avg_usd != null && row.pack_opened_n != null) {
    parts.push(`Opened avg ${fmtPackUsd(row.pack_opened_avg_usd)} (${row.pack_opened_n.toLocaleString("en-US")} packs)`)
  }
  if (row.last_sale_usd != null) parts.push("Last " + fmtPackUsd(row.last_sale_usd))
  return parts.join(" · ")
}

export interface HeldPackValue {
  count: number
  complete?: boolean
  rows_read?: number
  listed_count?: number
  floor_ask_usd?: number
  /** v3 (2026-11-21): asks capped at 3x the drop's best reference; listed packs with none add nothing. */
  capped_ask_count?: number
  capped_ask_usd?: number
  unreferenced_ask_count?: number
  oldest_ask_checked_at?: string | null
  last_sale_count?: number
  last_sale_usd?: number
  rip_ev_count?: number
  rip_ev_usd?: number
  opened_avg_count?: number
  opened_avg_usd?: number
  error?: string
}

/** "Sealed packs held" caption (2026-09-26, get_wallet_pack_summary.held). Every
 *  sum names how many packs it covers, and the oldest ask it relies on (PT), so
 *  a floor total over asks a month old does not read as today's price. Unrealized
 *  -- the page shows it beside net P&L, never inside it. */
export function heldPacksCaption(held: HeldPackValue | null | undefined, now: number = Date.now()): string | undefined {
  if (!held || held.error || !held.count) return undefined
  const n = (x: number) => x.toLocaleString("en-US")
  const parts: string[] = []
  if (held.complete === false && held.rows_read != null) parts.push(`first ${n(held.rows_read)} valued`)
  if (held.listed_count) {
    // v3: the capped total when the server sends it (a never-sold pack's ask is not a value)
    const capped = held.capped_ask_usd != null && held.capped_ask_count != null
    // 2026-11-22: a capped total over ZERO priced asks is not $0 — the SQL coalesces an empty sum to 0
    // (e.g. a wallet whose only listing is a never-sold one-of-one). Say that none is priced instead,
    // the same wording the dashboard helper uses (lib/dashboard/held-packs.ts).
    let ask = capped && (held.capped_ask_count ?? 0) === 0
      ? `${n(held.listed_count)} listed with no sale to price ${held.listed_count === 1 ? "it" : "them"}`
      : capped
      ? `${fmtPackUsd(held.capped_ask_usd ?? 0)} at floor ask (${n(held.capped_ask_count ?? 0)} of ${n(held.listed_count)} listed priced)`
      : `${fmtPackUsd(held.floor_ask_usd ?? 0)} at floor ask (${n(held.listed_count)} listed)`
    if (held.oldest_ask_checked_at) {
      const d = new Date(held.oldest_ask_checked_at)
      if (Number.isFinite(d.getTime()) && now - d.getTime() > 24 * 3600 * 1000) {
        ask += `, asks checked since ${d.toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" })}`
      }
    }
    parts.push(ask)
  }
  if (held.rip_ev_count) parts.push(`rip EV ${fmtPackUsd(held.rip_ev_usd ?? 0)} (${n(held.rip_ev_count)} priced)`)
  if (held.opened_avg_count) {
    parts.push(`${fmtPackUsd(held.opened_avg_usd ?? 0)} more at their drops' opened averages (${n(held.opened_avg_count)})`)
  }
  return parts.length ? parts.join(" · ") : undefined
}

/** "How acquired" for a pack with NO buy row we hold (2026-09-29). The cost
 *  column may carry an inferred drop retail; this says what the inference
 *  rests on, and says nothing when there is nothing to say. Dates in PT. */
export function packInferredAcquisitionLine(row: {
  has_buy: boolean
  buy_price_source?: string | null
  primary_minted_at?: string | null
  minted_to_wallet_at?: string | null
}): string | null {
  if (row.has_buy) return null
  const day = (iso: string) => {
    const d = new Date(iso)
    return Number.isNaN(d.getTime())
      ? null
      : d.toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric" })
  }
  if (row.minted_to_wallet_at) {
    const d = day(row.minted_to_wallet_at)
    if (d) return `Minted into this wallet by Dapper · ${d}`
  }
  if (row.primary_minted_at) {
    const d = day(row.primary_minted_at)
    if (d) return `Bought at the drop · minted ${d}, no marketplace sale before yours`
  }
  if (row.buy_price_source === "box") return "Came out of a box you opened · its cost is part of the box's price"
  if (row.buy_price_source === "retail_inferred") return "No purchase on record · acquired inside the drop's sale window"
  if (row.buy_price_source === "retail_estimated") return "No purchase on record · the drop's retail, drop estimated from the Moments it delivered"
  if (row.buy_price_source === "trade_tickets") return "Bought with Trade Tickets · each ticket valued at the lowest listed Top Shot moment"
  if (row.buy_price_source === "reward") return "Reward pack · no cost"
  return null
}

/** A pull tile's serial: "#459 / 15,000" (2026-09-29). The mint size only when
 *  it is a positive count; nothing at all without a serial -- never "#0" or
 *  "#null" out of a missing read. */
export function packPullSerialLabel(
  serial: number | string | null | undefined,
  circulation: number | string | null | undefined,
): string | null {
  const s = serial == null || serial === "" ? NaN : Number(serial)
  if (!Number.isInteger(s) || s <= 0) return null
  const c = circulation == null || circulation === "" ? NaN : Number(circulation)
  return Number.isInteger(c) && c > 0 ? `#${s.toLocaleString("en-US")} / ${c.toLocaleString("en-US")}` : `#${s.toLocaleString("en-US")}`
}


/** The totals fields Net P&L coverage needs (the `/api/wallet/pack-summary`
 *  payload's `totals`). Moved here from app/dashboard/packs/PackHistoryClient.tsx
 *  on 2026-10-18 so the Collection tab's Packs view (components/packs/
 *  WalletPacksView.tsx) applies the SAME withhold rule: it published Net P&L with
 *  no coverage check at all, one tab away from the dashboard that withheld it. */
export interface PackCoverageTotals {
  packs_purchased: number
  packs_ripped: number
  ripped_value_known_count?: number
  primary_spend_unknown_count?: number
  inferred_primary_count?: number
  /** Packs that left the wallet by sale. With packs_ripped, a floor on packs acquired. */
  packs_sold?: number
}

/** How much of the wallet's pack activity each money figure actually covers.
 *
 * ⚠ Both money tiles are sums over a SUBSET of the wallet's packs, and until
 * 2026-09-12 neither said so. Measured that day on 0xbd94cade097e50ac: the
 * history list holds 598 packs, the hero said "PACKS PURCHASED 133", TOTAL SPENT
 * $398 covered 47 of them (33 secondary + 14 primary with a recoverable retail
 * price; 86 primary drops have none), and RIPPED VALUE $241.40 was the sum over
 * 50 of 503 rips. `pack_rips.pull_value_usd` is populated on 312,202 of
 * 3,685,525 rows product-wide — 8.5% — so the rip side understates by roughly an
 * order of magnitude for EVERY user, not just this one. NET P&L then subtracted
 * the first from the second and published the difference as a measured result.
 *
 * ⛔ ROOT-CAUSED 2026-09-12, AND IT IS NOT A COVERAGE RAMP — DO NOT TUNE THE
 * BACKFILL. The 8.5% does not fill in over time, because `pull_value_usd` was
 * computed ONLY by joining `moment_acquisitions` on `source_pack_rip_id`, and
 * that column is populated on **94.8% of NBA Top Shot rows and 0.0% of every
 * other collection** — no collection outside Top Shot has ever written an
 * `acquisition_method = 'pack_pull'` row. `moments` also holds ZERO All Day
 * rows, so the join's second hop is empty too.
 *
 * ⚠ AND THE COLLECTION THAT BLOCKED IS THREE QUARTERS OF THE CORPUS.
 * `pack_rips` is **Top Shot + All Day and nothing else** — Pinnacle, Golazos,
 * UFC and Candy have **ZERO rows** in it, so they were never a pricing gap, they
 * have no pack-open activity to price. Measured 2026-09-12 (PT):
 *     All Day .... 2,816,589 rips (76.4%) ....  25,195 valued (0.89%)
 *     Top Shot ...   868,944 rips (23.6%) ... 287,368 valued (33.1%)
 *     others .....         0 rips
 * So the product-wide 8.5% was almost entirely All Day being the large half of
 * the corpus at under 1%, NOT a broad multi-collection famine.
 *
 * ⭐ PARTLY FIXED THE SAME DAY, for All Day only:
 * `audit_20260912_pack_rip_pull_value_allday_arm` gave the backfill a second
 * pricing source, `allday_pack_pull` — per-pull moment ids written at open,
 * 1,485,444 rows over 419,012 packs, joined to `pack_rips` on `pack_nft_id`
 * (an exact key, not the Top Shot linkage's ±5/30min time window). 77,800 All
 * Day packs are fully priced and drain at ~1,200/day; every FUTURE All Day open
 * is priced on arrival, which is the durable half — and it lands on the
 * collection that is 76% of all pack rips.
 *
 * ⚠ THAT ARM IS A COLD-START SWEEP, NOT A SECOND PRICER, and knowing which
 * matters. `rollup_allday_rip_pull_value()` already prices All Day packs the
 * same way and is healthy — but it is INCREMENTAL on
 * `allday_pack_pull.updated_at >= last_run_at`, so packs already fully priced
 * before its watermark were never swept. That is the whole gap: 77,800 priceable
 * packs against 25,195 valued rips.
 *
 * ✅ `pull_value_usd` IS NOW **CURRENT FMV FOR EVERY COLLECTION** (2026-09-12,
 * Trevor's delegated call; register #92 closed). It used to mean two different
 * things and this file summed them: Top Shot the LATEST `fmv_snapshots` row per
 * edition (CURRENT), All Day `allday_pack_pull.fmv_usd` (AT OPEN) — measured on
 * 500 resolved 2026-06+ pulls at a mean of **$3.14 vs $8.97**, agreeing on 22 of
 * 500, with RIPPED VALUE and NET P&L adding both together.
 *
 * ⭐ CURRENT WON BECAUSE IT WAS ALREADY THE HOUSE BASIS, not as a coin-flip: the
 * whole Top Shot pack-reality / realized-EV estate already read this column as
 * current, Top Shot is ~92% of valued rips, and the 7-day `stale_valued`
 * re-price loop exists ONLY to keep it current — that machinery is meaningless
 * under an at-open basis. It also covers MORE (3,967 vs 3,780 whole packs per
 * 4,000). **Both writers were changed together** — `backfill_pack_rip_metadata`
 * AND `rollup_allday_rip_pull_value()` (pg_cron jobid 72) — because changing one
 * alone makes them fight, which is how the first attempt at this failed.
 * ⚠ Nothing was lost: the at-open number is still per-pull in
 * `allday_pack_pull.fmv_usd`, so at-open realized value stays computable.
 *
 * ⚠ ALL DAY HAS ITS OWN CEILING, and it is well under 100%: only **419,012 of
 * its 2,816,589 rips (14.9%)** appear in `allday_pack_pull` at all — the table
 * starts 2024-07-27 and everything before that is simply absent. Of those,
 * 77,800 (2.8% of All Day) are fully priced today. A perfect forward resolver
 * still caps here until the deep history is hydrated.
 *
 * ⚠ THE 2024–2025 ALL DAY TAIL STAYS DARK. `allday_pack_pull.edition_id` is
 * resolved on 100% of 2026-Q1-onward pulls but ~0–24% before that, and neither
 * `moments` (no All Day rows) nor `wallet_moments_cache` (7.1% hit rate — it
 * holds only currently-HELD moments) can close it. That needs a Flow re-fetch.
 * Measured on this very wallet: of its 503 rips, 385 are All Day — only 123 of
 * those even appear in `allday_pack_pull` (the rest predate it) and 19 are fully
 * priced. So this wallet goes 50 → ~69 of 503, still far under the floor, and
 * NET P&L rightly keeps withholding.
 *
 * ⚠ AND THE BACKFILL MARKS THOSE FAILURES AS DONE. `backfill_pack_rip_metadata`
 * stamps `metadata_updated_at` on every candidate it touches, including the ones
 * whose pull value came back NULL — and its two legs re-select on
 * `metadata_updated_at IS NULL` (the drain) and `pull_value_usd IS NOT NULL`
 * (the stale re-price), so a NULL-valued row is invisible to BOTH forever.
 * 363,336 rows are already in that state — MORE than the 312,202 it has
 * successfully valued. ⛔ Do not "fix" that by retrying them: sampled 2,000 of
 * them and **0** had acquisition rows, so a retry leg would spin on 363k
 * permanently unpriceable rows and starve the real drain.
 *
 * ⛔ LOCAL MINING FOR THE ALL DAY TAIL IS EXHAUSTED — MEASURED AT THE PACK
 * GRAIN, WHICH IS THE GRAIN THAT MATTERS. A 2026-07-31 pass concluded the same
 * thing by counting resolvable MOMENTS; this was re-derived 2026-09-12 by
 * counting resolvable PACKS, because pricing is all-or-nothing per pack and a
 * scattered 10% of moments buys almost no whole packs. Mining `sales` (which
 * that pass never checked — it carries both `nft_id` and `edition_id`) plus
 * `wallet_moments_cache` over 3,000 unresolved 2025-Q3 packs moved 1,658 →
 * 1,730 resolvable pulls of 9,010, and made **11 of 3,000 packs (0.37%)** whole.
 * The remaining unlock really is a Flow re-fetch: resolution borrows each moment
 * at its open block via `/v1/scripts`, which `spork-proxy` does not front (it
 * serves only its events and transactions endpoints), so historical opens fall
 * outside Flow's execution-state window. Until that exists, these captions are
 * the honest output and should keep withholding — they are not a stopgap.
 *
 * `ripped_value_known_count` absent (an older cached payload) is treated as
 * coverage UNKNOWN, which withholds — never as full coverage.
 */
export function packCoverage(t: PackCoverageTotals): {
  spendKnown: number
  ripKnown: number | null
  plWithheld: boolean
} {
  const spendKnown = Math.max(0, t.packs_purchased - (t.primary_spend_unknown_count ?? 0))
  const ripKnown = t.ripped_value_known_count ?? null
  // ⚠ 2026-10-18 (Cowork, Trevor's own wallet): `inferred_primary_count` packs
  // were sold or opened with NO buy row; their inferred drop cost is kept OUT of
  // spent_usd, yet their rips and sales are IN ripped_value / proceeds. Measured
  // on 0xbd94…: 252 of 261 purchases priced (97% — passed the floor) while 486
  // more packs carried no cost at all, so NET P&L published +$45,491 with up to
  // $18,061 of drop spend missing from its subtraction. Those packs belong in the
  // spend denominator: their cost is not known, only inferred.
  // ⚠ 2026-10-18: and every pack that LEFT the wallet (ripped or sold) was
  // acquired somehow, so exits are a floor on the packs whose cost the
  // subtraction needs. Without it a wallet with NO buy rows at all had nothing
  // to cost, spend coverage read a perfect 1.0, and Net P&L published the gross
  // rip value as profit — measured on 0xd708cc29ee72b8ee (Disney Pinnacle,
  // which has no pack buy source): 2,651 rips, $0 spent, "NET P&L +$111,399.85".
  const exits = Math.max(0, t.packs_ripped) + Math.max(0, t.packs_sold ?? 0)
  const costedPacks = Math.max(t.packs_purchased + Math.max(0, t.inferred_primary_count ?? 0), exits)
  const spendCov = costedPacks > 0 ? spendKnown / costedPacks : 1
  const ripCov = t.packs_ripped > 0 ? (ripKnown == null ? 0 : ripKnown / t.packs_ripped) : 1
  // A FLOOR, not a measurement. Below it the two sides of the subtraction
  // describe samples too small and too different for the difference to mean
  // anything. Same family as the pack-EV publish guard (FMV coverage >= 25%):
  // pick a floor, state it, withhold below it. Set higher here because P&L is a
  // claim about the reader's own money rather than about a market.
  const PL_COVERAGE_FLOOR = 0.8
  return { spendKnown, ripKnown, plWithheld: spendCov < PL_COVERAGE_FLOOR || ripCov < PL_COVERAGE_FLOOR }
}

// ── 2026-11-13 (get_wallet_pack_history v27): per-tab columns + metrics ─────────
//
// Trevor: "Packs under my binder should show their own wallet fmv for what's still
// held. We also need better metrics and columns, depending on what's relevant, under
// the unopened, opened, and sold tabs." Every helper below renders an UNKNOWN as "—"
// (never $0) and names the basis or the coverage of every number it shows.

export type PackValueBasis =
  | "ask" | "ask_capped" | "last_sale" | "rip_ev" | "opened_avg" | "atlas_last_sale" | "opened_few"

export const PACK_VALUE_BASIS_LABEL: Record<PackValueBasis, string> = {
  ask: "floor ask",
  // v33 (2026-11-21): the ask was above 3x the drop's best reference, so it counts at that cap
  ask_capped: "ask capped at 3× sales/EV",
  last_sale: "last sale",
  rip_ev: "rip EV",
  opened_avg: "opened avg",
  // v34 (2026-11-24): used only when the drop has no last sale, rip EV or opened average of ours
  atlas_last_sale: "marketplace last sale",
  opened_few: "opened avg (few opens)",
}

/** A sealed pack's value with its basis: "$25.00 · floor ask". "—" when unknown. */
export function packValueLabel(row: { value_usd?: number | null; value_basis?: string | null }): string {
  if (row.value_usd == null) return "—"
  const basis = row.value_basis ? PACK_VALUE_BASIS_LABEL[row.value_basis as PackValueBasis] : undefined
  return basis ? `${fmtPackUsd(row.value_usd)} · ${basis}` : fmtPackUsd(row.value_usd)
}

/** Rip EV over the pack's floor ask (2026-12-29, Trevor): what is inside for each dollar the
 *  pack sells for right now. Above 1 = worth more ripped than its ask. Always the LIVE ask, never the
 *  capped one or a last sale. NULL when the pack is not listed or has no rip EV.
 *  ⛔ Never the opened average: it is what already came OUT. For two hours it stood in where there was no
 *  EV, and a drop with 76 of its 683 Moments left read 1.01× in green against a true 0.31×. */
export function packEvAsk(row: { lowest_ask_usd?: number | null; pack_gross_ev_usd?: number | null }): number | null {
  if (row.lowest_ask_usd == null || row.pack_gross_ev_usd == null) return null
  const ask = Number(row.lowest_ask_usd)
  const ev = Number(row.pack_gross_ev_usd)
  return Number.isFinite(ask) && ask > 0 && Number.isFinite(ev) ? ev / ask : null
}

/** "0.93×", "—" when unknown. Cut, never rounded up: a pack at 0.998 is under its ask and must
 *  not read 1.00. */
export function packEvAskLabel(ratio: number | null): string {
  return ratio == null ? "—" : (Math.floor(ratio * 100 + 1e-9) / 100).toFixed(2) + "×"
}

export function packEvAskTint(ratio: number | null, oldSalePct?: number | null): string {
  return ratio == null ? MUTED_TINT : ratio >= 1 && oldSalePct == null ? POSITIVE_TINT : "var(--rpc-text-secondary)"
}

export function packEvAskHint(ratio: number | null, oldSalePct?: number | null): string {
  if (ratio == null) return "Needs a rip EV and a live listing"
  if (ratio >= 1 && oldSalePct != null) return `Not a clear rip: ${oldSaleNote(oldSalePct)}`
  return ratio >= 1 ? "Worth more ripped than its low ask (rip EV ÷ low ask)" : "Worth more sealed at its low ask (rip EV ÷ low ask)"
}

/** Unrealized gain on a sealed pack: its value minus what was paid. NULL unless both
 *  are known (a "From a box" pack has no cost of its own, so no unrealized either). */
export function packUnrealizedUsd(row: { value_usd?: number | null; buy_usd?: number | null; buy_price_source?: string | null }): number | null {
  if (row.value_usd == null || row.buy_usd == null || row.buy_price_source === "box") return null
  return Math.round((Number(row.value_usd) - Number(row.buy_usd)) * 100) / 100
}

/** "2 of 3" — the opened pack's pulls still in this wallet. When fewer pulls are
 *  named than the pack yielded, says so ("2 of 3 named") so a partial list never
 *  reads as the whole pack. "—" when no pull list is held. */
export function packHeldPullsLabel(row: {
  pulls_listed?: number | null
  pulls_held?: number | null
  moments_pulled?: number | null
}): string {
  if (row.pulls_listed == null || row.pulls_held == null || row.pulls_listed <= 0) return "—"
  const named = row.pulls_listed
  const total = row.moments_pulled ?? null
  if (total != null && total > named) return `${row.pulls_held} of ${named} named`
  return `${row.pulls_held} of ${Math.max(named, total ?? 0)}`
}

/** The wallet FMV of what an opened pack yielded that the wallet still holds.
 *  NULL from the reader means a held pull has no FMV: say how close instead of a
 *  partial sum. */
export function packHeldFmvLabel(row: {
  pulls_listed?: number | null
  pulls_held?: number | null
  pulls_held_priced?: number | null
  held_fmv_usd?: number | null
}): string {
  if (row.pulls_listed == null || row.pulls_listed <= 0 || row.pulls_held == null) return "—"
  if (row.held_fmv_usd != null) return fmtPackUsd(row.held_fmv_usd)
  if (row.pulls_held > 0 && row.pulls_held_priced != null) return `— (${row.pulls_held_priced}/${row.pulls_held} priced)`
  return "—"
}

/** Return on a sold pack: (sale − cost) / cost, "+150%". NULL without a positive cost. */
export function packRoiLabel(row: { realized_pl_usd?: number | null; buy_usd?: number | null }): string {
  if (row.realized_pl_usd == null || row.buy_usd == null || !(Number(row.buy_usd) > 0)) return "—"
  const pct = (Number(row.realized_pl_usd) / Number(row.buy_usd)) * 100
  if (!Number.isFinite(pct)) return "—"
  const r = Math.round(pct)
  return (r > 0 ? "+" : "") + r.toLocaleString("en-US") + "%"
}

/** How long a sold pack was held: "12d", "3h", "4mo". "—" unless both ends are known and ordered. */
export function packHoldLabel(boughtAt: string | null | undefined, soldAt: string | null | undefined): string {
  if (!boughtAt || !soldAt) return "—"
  const ms = new Date(soldAt).getTime() - new Date(boughtAt).getTime()
  if (!Number.isFinite(ms) || ms < 0) return "—"
  const hrs = Math.floor(ms / 3_600_000)
  if (hrs < 24) return `${Math.max(hrs, 0)}h`
  const days = Math.floor(hrs / 24)
  if (days < 60) return `${days}d`
  const mos = Math.floor(days / 30)
  if (mos < 24) return `${mos}mo`
  return `${Math.floor(mos / 12)}y`
}

/** get_wallet_pack_history v27 `tab_totals`: the requested tab over ALL its rows. */
export interface PackTabTotals {
  packs: number
  cost_usd?: number | null
  cost_known?: number
  realized_pl_usd?: number | null
  realized_pl_known?: number
  held_packs?: number
  held_value_usd?: number | null
  held_valued?: number
  held_valued_by_ask?: number
  held_ask_oldest_checked_at?: string | null
  held_unrealized_usd?: number | null
  held_unrealized_n?: number
  opened_packs?: number
  pull_value_usd?: number | null
  pull_valued?: number
  opened_with_pull_list?: number
  pulls_listed?: number
  pulls_held?: number
  pulls_held_priced?: number
  held_fmv_usd?: number | null
  sold_packs?: number
  proceeds_usd?: number | null
  proceeds_known?: number
  /** v38: the tab before the binder's filters (packs = after them). */
  tab_packs?: number
  /** v38: the tab's tiers, case-folded, with how many packs carry each (before the filters). */
  tiers?: Record<string, number> | null
}

// ── Binder Packs filters (2026-11-26, get_wallet_pack_history v38) ─────────────────────────────
// Trevor: "Can we add more filters within the packs section within my binder?" -- search by pack name,
// sort, pack tier, winners / losers. All four are applied in the RPC before the page, so the count,
// the page and the tab's metrics stay one population.

export type PackSort =
  | "recent" | "oldest" | "value_desc" | "value_asc" | "cost_desc" | "cost_asc" | "pl_desc" | "pl_asc" | "name"
  | "held_desc" | "held_asc" | "ev_ask_desc" | "ev_ask_asc"

export const PACK_SORTS: readonly PackSort[] = [
  "recent", "oldest", "ev_ask_desc", "ev_ask_asc", "value_desc", "value_asc", "cost_desc", "cost_asc", "pl_desc", "pl_asc", "held_desc", "held_asc", "name",
]

/** The sorts a tab offers. "Still held" (v40, an opened pack's pulls still in the wallet at wallet FMV)
 *  only means something where packs were opened: the Opened tab and the dashboard's mixed list.
 *  "EV / ask" (v47, 2026-12-29) only means something for a sealed pack. */
export function packSortsFor(filter: PackFilter | "all"): readonly PackSort[] {
  const stillHeld = filter === "opened" || filter === "all"
  const evAsk = filter === "unopened"
  return PACK_SORTS.filter((s) => (stillHeld || !s.startsWith("held_")) && (evAsk || !s.startsWith("ev_ask_")))
}

export type PackOutcome = "all" | "up" | "down"

export const PACK_OUTCOMES: readonly PackOutcome[] = ["all", "up", "down"]

/** The sort menu's label in this tab -- "value" and "gain" mean what that tab's columns show. */
export function packSortLabel(filter: PackFilter | "all", sort: PackSort): string {
  // "all" (the dashboard's mixed list): each row's own value -- sealed value, pull value or sale price.
  const value = filter === "unopened" ? "Value" : filter === "opened" ? "Pull value" : filter === "sold" ? "Sold for" : "Value"
  const gain = filter === "unopened" ? "Unrealized" : "P&L"
  switch (sort) {
    case "recent": return "Newest"
    case "oldest": return "Oldest"
    case "value_desc": return `${value}: high to low`
    case "value_asc": return `${value}: low to high`
    case "cost_desc": return "Cost: high to low"
    case "cost_asc": return "Cost: low to high"
    case "pl_desc": return `${gain}: best first`
    case "pl_asc": return `${gain}: worst first`
    case "held_desc": return "Still held: high to low"
    case "held_asc": return "Still held: low to high"
    case "ev_ask_desc": return "EV / ask: high to low"
    case "ev_ask_asc": return "EV / ask: low to high"
    case "name": return "Name A–Z"
  }
}

export function packOutcomeLabel(outcome: PackOutcome): string {
  return outcome === "up" ? "Winners" : outcome === "down" ? "Losers" : "All"
}

/** What winners / losers is measured against in this tab (the chip's hover text). */
export function packOutcomeHint(filter: PackFilter | "all"): string {
  if (filter === "all") {
    return "Packs worth more (winners) or less (losers) than you paid: a sealed pack's value, an opened pack's pulls, a sold pack's sale. Only packs you paid for count; free reward packs and packs with no known cost or value are in neither."
  }
  return filter === "unopened"
    ? "Sealed packs worth more (winners) or less (losers) than you paid. Only packs you paid for count; free reward packs and packs with no known cost or value are in neither."
    : filter === "opened"
      ? "Opened packs whose pulls are worth more (winners) or less (losers) than you paid. Only packs you paid for count; free reward packs and packs with no known cost or pull value are in neither."
      : "Packs you sold for more (winners) or less (losers) than you paid. Only packs you paid for count; free reward packs and packs with no known cost are in neither."
}

/** The dashboard's status filter, as the binder tab whose labels fit it ("all" for a mixed list). */
export function packFilterForStatus(status: string): PackFilter | "all" {
  if (status === "held") return "unopened"
  if (status === "ripped") return "opened"
  if (status === "sold_any" || status === "sold" || status === "flipped") return "sold"
  return "all"
}

/** "rare" -> "Rare", "PREMIUM" -> "Premium", "in_season_premium" -> "In season premium". */
export function packTierLabel(tier: string): string {
  const t = tier.trim().replace(/[_-]+/g, " ").replace(/\s+/g, " ")
  return t ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : t
}

/** Tier chips, most packs first; ties by name so the order never shuffles between reads. */
export function packTierOptions(tiers: Record<string, number> | null | undefined): { tier: string; count: number }[] {
  if (!tiers) return []
  return Object.entries(tiers)
    .filter(([k, v]) => k.trim() !== "" && Number.isFinite(v) && v > 0)
    .map(([tier, count]) => ({ tier, count }))
    .sort((a, b) => b.count - a.count || a.tier.localeCompare(b.tier))
}

export interface PackFilterState {
  search: string
  tier: string | null
  outcome: PackOutcome
  sort: PackSort
}

export const PACK_FILTER_DEFAULTS: PackFilterState = { search: "", tier: null, outcome: "all", sort: "recent" }

// ── Filters in the address bar (2026-11-26, Trevor: "Keep going") ─────────────────────────────
// A filtered pack list survives a refresh, the back button and a shared link. Keys are prefixed so
// they never collide with the Moments view's own params (?q=, ?tier=, ?sort= …). Every value read
// back is validated; anything unknown is dropped, never passed to the read.

export const PACK_URL_KEYS = {
  view: "packs_view",
  q: "packs_q",
  tier: "packs_tier",
  outcome: "packs_result",
  sort: "packs_sort",
} as const

const TIER_URL_RE = /^[a-z0-9][a-z0-9 _-]{0,29}$/

/** The filters a URL carries (validated) and its raw view value (the caller validates that). */
export function packFiltersFromUrl(get: (key: string) => string | null): { filters: PackFilterState; view: string | null } {
  const q = (get(PACK_URL_KEYS.q) ?? "").trim().slice(0, 80)
  const tierRaw = (get(PACK_URL_KEYS.tier) ?? "").trim().toLowerCase()
  const outcomeRaw = (get(PACK_URL_KEYS.outcome) ?? "").trim().toLowerCase()
  const sortRaw = (get(PACK_URL_KEYS.sort) ?? "").trim().toLowerCase()
  return {
    filters: {
      search: q,
      tier: TIER_URL_RE.test(tierRaw) ? tierRaw : null,
      outcome: outcomeRaw === "up" || outcomeRaw === "down" ? outcomeRaw : "all",
      sort: (PACK_SORTS as readonly string[]).includes(sortRaw) ? (sortRaw as PackSort) : "recent",
    },
    view: get(PACK_URL_KEYS.view),
  }
}

/** `href` with the pack filters written in (defaults removed, every other param kept). Returns the
 *  same string when nothing changed, so a caller can skip a history write. */
export function packFiltersHref(href: string, f: PackFilterState, view: string | null, defaultView: string): string {
  const url = new URL(href)
  const set = (k: string, v: string | null) => { if (v) url.searchParams.set(k, v); else url.searchParams.delete(k) }
  const p = packFilterParams(f)
  set(PACK_URL_KEYS.q, p.q ?? null)
  set(PACK_URL_KEYS.tier, p.tier ?? null)
  set(PACK_URL_KEYS.outcome, p.outcome ?? null)
  set(PACK_URL_KEYS.sort, p.sort ?? null)
  set(PACK_URL_KEYS.view, view && view !== defaultView ? view : null)
  const out = url.toString()
  return out === new URL(href).toString() ? href : out
}

/** A sort the tab does not offer (Still held on the Sealed tab) falls back to newest. */
export function packSortForTab(filter: PackFilter | "all", sort: PackSort): PackSort {
  return packSortsFor(filter).includes(sort) ? sort : "recent"
}

/** True when any filter narrows the tab (a sort alone does not narrow). */
export function packFiltersNarrow(f: PackFilterState): boolean {
  return f.search.trim() !== "" || f.tier != null || f.outcome !== "all"
}

/** The query params /api/wallet/pack-history takes for these filters; defaults are omitted. */
export function packFilterParams(f: PackFilterState): Record<string, string> {
  const out: Record<string, string> = {}
  const q = f.search.trim().slice(0, 80)
  if (q) out.q = q
  if (f.tier) out.tier = f.tier.toLowerCase()
  if (f.outcome !== "all") out.outcome = f.outcome
  if (f.sort !== "recent") out.sort = f.sort
  return out
}

export interface PackTabMetric {
  label: string
  value: string
  /** Coverage / basis line under the value; undefined when the value covers every row. */
  caption?: string
  tone: "neutral" | "positive" | "negative" | "muted"
}

const n_ = (x: number) => x.toLocaleString("en-US")

/** "across 230 of 422" — only when a sum covers fewer rows than the tab holds. */
function coverage(known: number | undefined, total: number): string | undefined {
  if (known == null || known >= total) return undefined
  return `across ${n_(known)} of ${n_(total)}`
}

function plTone(v: number | null | undefined): PackTabMetric["tone"] {
  if (v == null) return "muted"
  return v >= 0 ? "positive" : "negative"
}

/** The metric tiles for a tab, built from tab_totals alone. Each money figure is a
 *  sum over the rows it names; a sum over zero rows renders "—", never "$0". */
export function packTabMetrics(filter: PackFilter, t: PackTabTotals | null | undefined, now: number = Date.now()): PackTabMetric[] {
  if (!t) return []
  const money = (v: number | null | undefined, known: number | undefined) =>
    known != null && known > 0 && v != null ? fmtPackUsd(v) : "—"
  if (filter === "unopened") {
    const total = t.held_packs ?? t.packs
    let valueCaption = coverage(t.held_valued, total)
    if ((t.held_valued_by_ask ?? 0) > 0 && t.held_ask_oldest_checked_at) {
      const d = new Date(t.held_ask_oldest_checked_at)
      if (Number.isFinite(d.getTime()) && now - d.getTime() > 24 * 3600 * 1000) {
        const since = `asks checked since ${d.toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" })}`
        valueCaption = valueCaption ? `${valueCaption} · ${since}` : since
      }
    }
    return [
      { label: "Sealed packs", value: n_(total), tone: "neutral" },
      { label: "Cost basis", value: money(t.cost_usd, t.cost_known), caption: coverage(t.cost_known, total), tone: "neutral" },
      { label: "Market value", value: money(t.held_value_usd, t.held_valued), caption: valueCaption, tone: "neutral" },
      {
        label: "Unrealized",
        value: money(t.held_unrealized_usd, t.held_unrealized_n),
        caption: (t.held_unrealized_n ?? 0) > 0 ? coverage(t.held_unrealized_n, total) ?? "value vs cost" : "needs a cost and a value",
        tone: (t.held_unrealized_n ?? 0) > 0 ? plTone(t.held_unrealized_usd) : "muted",
      },
    ]
  }
  if (filter === "opened") {
    const total = t.opened_packs ?? t.packs
    const listed = t.pulls_listed ?? 0
    const held = t.pulls_held ?? 0
    const priced = t.pulls_held_priced ?? 0
    const heldCaption = listed > 0
      ? `${n_(held)} of ${n_(listed)} pulls still held` + (priced < held ? ` · ${n_(priced)} priced` : "")
        + ((t.opened_with_pull_list ?? 0) < total ? ` · ${n_(t.opened_with_pull_list ?? 0)} of ${n_(total)} packs' pulls known` : "")
      : "no pull list held yet"
    return [
      { label: "Packs opened", value: n_(total), tone: "neutral" },
      { label: "Still held · wallet FMV", value: listed > 0 ? fmtPackUsd(t.held_fmv_usd ?? 0) : "—", caption: heldCaption, tone: listed > 0 ? "positive" : "muted" },
      { label: "Pull value", value: money(t.pull_value_usd, t.pull_valued), caption: coverage(t.pull_valued, total), tone: "neutral" },
      { label: "Cost", value: money(t.cost_usd, t.cost_known), caption: coverage(t.cost_known, total), tone: "neutral" },
      { label: "Realized P&L", value: money(t.realized_pl_usd, t.realized_pl_known), caption: coverage(t.realized_pl_known, total), tone: (t.realized_pl_known ?? 0) > 0 ? plTone(t.realized_pl_usd) : "muted" },
    ]
  }
  const total = t.sold_packs ?? t.packs
  const avg = (t.proceeds_known ?? 0) > 0 && t.proceeds_usd != null ? Number(t.proceeds_usd) / (t.proceeds_known as number) : null
  return [
    { label: "Packs sold", value: n_(total), tone: "neutral" },
    { label: "Proceeds", value: money(t.proceeds_usd, t.proceeds_known), caption: coverage(t.proceeds_known, total), tone: "neutral" },
    { label: "Avg sale", value: avg == null ? "—" : fmtPackUsd(Math.round(avg * 100) / 100), tone: "neutral" },
    { label: "Cost", value: money(t.cost_usd, t.cost_known), caption: coverage(t.cost_known, total), tone: "neutral" },
    { label: "Realized P&L", value: money(t.realized_pl_usd, t.realized_pl_known), caption: coverage(t.realized_pl_known, total), tone: (t.realized_pl_known ?? 0) > 0 ? plTone(t.realized_pl_usd) : "muted" },
  ]
}

/** Tile tint for a metric tone. */
export function packMetricTint(tone: PackTabMetric["tone"]): string {
  return tone === "positive" ? POSITIVE_TINT : tone === "negative" ? NEGATIVE_TINT : tone === "muted" ? MUTED_TINT : "var(--rpc-text-primary)"
}

/** Line under a pack's "Pulls" heading on /dashboard/packs (2026-11-13): how many of
 *  the pulls the wallet still holds and their wallet FMV. `checked` is the lifecycle
 *  route's holdings_checked: false = the read failed (say so, never "0 held"); null =
 *  no scoped answer (say nothing). An unpriced held pull is counted, not summed as $0. */
export function pullsHeldLine(
  pulls: ReadonlyArray<{ still_held?: boolean; wallet_fmv_usd?: number | null }>,
  checked: boolean | null | undefined,
): string | null {
  if (checked === false) return "couldn't check which of these you still hold"
  if (checked !== true || pulls.length === 0) return null
  const held = pulls.filter((p) => p.still_held === true)
  if (held.length === 0) return `none still held`
  const priced = held.filter((p) => p.wallet_fmv_usd != null)
  const sum = priced.reduce((a, p) => a + Number(p.wallet_fmv_usd), 0)
  const value = priced.length === 0 ? "" : ` · ${fmtPackUsd(Math.round(sum * 100) / 100)} wallet FMV` + (priced.length < held.length ? ` (${priced.length} of ${held.length} priced)` : "")
  return `${held.length} of ${pulls.length} still held${value}`
}

/**
 * Is ONE collection's Net P&L publishable? (2026-11-14, fresh-eyes review.)
 *
 * The per-collection P&L tiles (Collection tab Packs view, Pack History's
 * collection rows) were gated on the WALLET's coverage alone. A wallet whose
 * well-covered Top Shot activity passes the floor then published its Disney
 * Pinnacle row — no pack-buy source, $0 spent — as profit: live on
 * 0xd708cc29ee72b8ee, by_collection read "net_pl_usd 111399.85" from 2,651 rips
 * and $0 spent, the 10-18 defect back at collection grain.
 *
 * `get_wallet_pack_summary.by_collection` carries the spend side (purchased,
 * ripped, sold, spend-unknown) but not rip-value coverage or inferred drops, so
 * the row is checked on SPEND coverage (its own costed-packs floor) and the
 * wallet check still owns rip coverage and inferred drops. Withheld if EITHER fails.
 */
export function collectionPlWithheld(
  walletTotals: PackCoverageTotals | null | undefined,
  row: PackCoverageTotals | null | undefined,
): boolean {
  if (!walletTotals || !row) return true
  if (packCoverage(walletTotals).plWithheld) return true
  // Rip coverage is not knowable per collection: neutralise that arm here (the
  // wallet check above enforces it) and keep the spend arm, which the row carries.
  return packCoverage({ ...row, ripped_value_known_count: row.packs_ripped, inferred_primary_count: 0 }).plWithheld
}

/** 2026-12-14 (/api/wallet/pack-history cache): a heavy wallet's first page may be a precomputed copy.
 *  Say so, with its time in PT -- never pass it off as live. `null` for a live read. */
export interface PackHistoryCacheStamp { computed_at?: string | null; age_seconds?: number | null; stale?: boolean | null }
export function packHistoryCacheNote(cache: PackHistoryCacheStamp | null | undefined, what: "list" | "totals" = "list"): string | null {
  if (!cache || !cache.computed_at) return null
  const d = new Date(cache.computed_at)
  if (!Number.isFinite(d.getTime())) return null
  const at = d.toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
  return cache.stale
    ? `Showing your ${what} from ${at} PT — the live read didn't finish in time. It will update here on its own.`
    : `Large pack history · as of ${at} PT (refreshed every 2 hours)`
}
