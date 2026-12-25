// lib/ufc-aptos.ts
//
// UFC Strike moved from Flow to Aptos (Trevor 2026-11-15: Aptos extends the existing ufc_strike
// collection). 2026-11-26 (Trevor: "view this from a chain-agnostic view … just on the specific
// assets in the binder, specific listings in sniper, specific sales on the moment's own pages, we
// give them a Flow or Aptos tag"): the binder is ONE table across both chains — Flow holdings from
// the wallet cache, Aptos holdings from /api/ufc/aptos-holdings — each row tagged with its chain,
// and one wallet value over both. No collection-wide migration messaging.
//
// ⚠ DELIBERATELY SEPARATE FROM lib/market-closed.ts: UFC left CLOSED_MARKETS on 2026-11-26.

import type { MomentRow } from "@/lib/collection/types"

/** Rarible's collection page for an Aptos collection id (redirects to og.rarible.com). */
export function raribleAptosCollectionUrl(aptosCollectionId: string | null | undefined): string | null {
  if (!aptosCollectionId || !/^0x[0-9a-f]{1,64}$/i.test(aptosCollectionId)) return null
  return `https://rarible.com/collection/aptos/${aptosCollectionId}/items`
}

export type AssetChain = "flow" | "aptos"
export const CHAIN_LABEL: Readonly<Record<AssetChain, string>> = { flow: "Flow", aptos: "Aptos" }

const UFC_SLUGS = new Set(["ufc", "ufc-strike"])

/** True for the UFC Strike binder: Flow holdings at current FMV + an On Aptos section. */
export function isUfcAptosBinder(collectionSlug: string | null | undefined): boolean {
  return !!collectionSlug && UFC_SLUGS.has(collectionSlug)
}

// ── Aptos wallets and venues on sales rows (2026-11-25) ──────────────────────────────────────
//
// UFC sales ingested from Aptos (sales.source = 'aptos_indexer_v1') carry 64-hex Aptos account
// addresses. The sales tables linked every buyer/seller into RPC's wallet analyzer,
// /<collection>/collection?wallet=<addr>, which reads FLOW wallets — an Aptos address there is
// a link to a wallet page that cannot describe that collector. Aptos addresses go to the Aptos
// explorer instead, and UFC's own two wallets are named (78 % of UFC's single Rarible listings
// on 2026-11-15 came from the store wallet).

const APTOS_ACCOUNT_RE = /^0x[0-9a-fA-F]{64}$/

/** A full-length Aptos account address (0x + 64 hex). Flow (16 hex) and EVM (40 hex) never match. */
export function isAptosAccountAddress(value: string | null | undefined): boolean {
  return !!value && APTOS_ACCOUNT_RE.test(value.trim())
}

/** Set Tracker copy for an Aptos address RPC holds no UFC Moments for (it may simply not be indexed). */
export const UFC_APTOS_NOT_INDEXED_COPY =
  "RPC hasn't indexed UFC Moments for this Aptos wallet yet. Search it on the Binder tab to see what it holds."

/** UFC Strike's own Aptos wallets, by lowercase address. */
export const UFC_APTOS_KNOWN_WALLETS: Readonly<Record<string, string>> = {
  "0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f": "UFC Strike store",
  "0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb": "UFC Strike",
}

/**
 * Display for an Aptos address in a buyer/seller cell, or null when the address is not Aptos
 * (the caller keeps its own Flow/EVM/Solana path untouched).
 */
export function aptosWalletDisplay(
  address: string | null | undefined,
  name?: string | null,
): { label: string; href: string; title: string } | null {
  if (!address || !isAptosAccountAddress(address)) return null
  const a = address.trim().toLowerCase()
  const known = UFC_APTOS_KNOWN_WALLETS[a]
  const label = known ?? (name ? `@${name}` : `${a.slice(0, 6)}…${a.slice(-4)}`)
  return {
    label,
    href: `https://explorer.aptoslabs.com/account/${a}?network=mainnet`,
    title: `${known ? `${known} · ` : ""}${a} (Aptos)`,
  }
}

/** Hover text for a UFC Strike Flow row that moved a Moment between wallets. */
export const UFC_TRANSFER_TITLE = "Listed at the lowest price Flow allowed to move it between wallets. Not counted as a sale or in FMV."

/** The rule of public.sales_market (20261225020157): on Flow, $0.05 or less is a wallet transfer. On Aptos it can be a real price. */
export function isUfcWalletTransfer(sale: { price_usd: number | null; source: string | null }): boolean {
  return sale.source !== "aptos_indexer_v1" && sale.price_usd != null && Number(sale.price_usd) <= 0.05
}

/**
 * Which chain a UFC Strike sale happened on (2026-11-26: every UFC sale row carries a Flow or Aptos tag).
 * Aptos sales come from aptos_indexer_v1 on Rarible / Tradeport and carry 64-hex Aptos accounts; every
 * other UFC sale (ufcstrike / flowty / flowverse, through 2026-05-13) is Flow. Reads only fields every
 * sales surface already carries, so the moment page needs no new RPC column.
 */
export function ufcSaleChain(s: { source?: string | null; marketplace?: string | null; buyer_address?: string | null; seller_address?: string | null }): AssetChain {
  if (s.source === "aptos_indexer_v1") return "aptos"
  const m = (s.marketplace ?? "").toLowerCase()
  if (m === "rarible" || m === "tradeport") return "aptos"
  if (isAptosAccountAddress(s.buyer_address) || isAptosAccountAddress(s.seller_address)) return "aptos"
  return "flow"
}

/** The Aptos venue's display name for an Aptos sale's marketplace; null when unknown. */
export function aptosVenueName(marketplace: string | null | undefined): string | null {
  const m = (marketplace ?? "").toLowerCase()
  return m === "rarible" ? "Rarible" : m === "tradeport" ? "Tradeport" : null
}

/** "Aptos · Rarible" for a sale ingested from Aptos; null for every other sale. */
export function aptosSaleVenue(source: string | null | undefined, marketplace: string | null | undefined): string | null {
  if (source !== "aptos_indexer_v1") return null
  const m = (marketplace ?? "").toLowerCase()
  const venue = m === "rarible" ? "Rarible" : m === "tradeport" ? "Tradeport" : null
  return venue ? `Aptos · ${venue}` : "Aptos"
}

/** One Moment held on Aptos, as /api/ufc/aptos-holdings returns it. */
export interface UfcAptosHolding {
  token_data_id: string
  edition_id: string | null
  edition_key?: string | null
  aptos_collection_id?: string | null
  name: string | null
  player_name: string | null
  set_name: string | null
  tier: string | null
  serial_number: number | null
  circulation_count: number | null
  thumbnail_url: string | null
  fmv_usd: number | null
  series?: number | null
  low_ask_usd?: number | null
}

/**
 * The binder's Aptos half, in three states plus loading (CLAUDE.md "Honesty"): "none" covers a wallet RPC has
 * not linked to an Aptos account yet as well as a linked one holding nothing — so no copy may claim "holds none
 * on Aptos"; "failed" is a read that did not answer, never a zero.
 */
export type UfcAptosState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "none"; direct?: boolean }
  | { status: "ok"; count: number; totalFmv: number | null; unpriced: number; capped: boolean; direct?: boolean }
// `direct`: the searched wallet IS an Aptos account (read live), not a Flow address with linked Aptos accounts.

/** A held Aptos Moment as a binder row: same table, same filters, tagged Aptos. */
export function aptosHoldingToRow(m: UfcAptosHolding): MomentRow {
  return {
    chain: "aptos",
    momentId: "aptos:" + m.token_data_id,
    playerName: m.player_name ?? m.name ?? "UFC Strike Moment",
    setName: m.set_name ?? "",
    tier: m.tier ?? undefined,
    serialNumber: m.serial_number ?? undefined,
    serial: m.serial_number ?? undefined,
    mintSize: m.circulation_count ?? undefined,
    mintCount: m.circulation_count ?? undefined,
    editionKey: m.edition_key ?? null,
    thumbnailUrl: m.thumbnail_url,
    fmv: m.fmv_usd,
    // Same shape the Flow rows carry (lib/collection/server-moment.ts): the series number as a string.
    series: m.series != null ? String(m.series) : undefined,
    lowAsk: typeof m.low_ask_usd === "number" && m.low_ask_usd > 0 ? m.low_ask_usd : null,
    valuationScope: "Edition",
    raribleUrl: raribleAptosCollectionUrl(m.aptos_collection_id ?? null),
  }
}

/**
 * Aptos rows with what their owner paid, from /api/cost-basis (keyed "aptos:<token>", this row's own momentId).
 * A row with no entry is returned as it was: no price on record, never $0.
 */
export function withAptosCostBasis(
  rows: MomentRow[],
  costBasis: ReadonlyMap<string, { buyPrice: number; acquiredDate: string; acquisitionMethod: string | null; costBasisLabel: string | null }>,
): MomentRow[] {
  if (costBasis.size === 0) return rows
  return rows.map((r) => {
    const cb = r.chain === "aptos" ? costBasis.get(r.momentId) : undefined
    if (!cb || !(cb.buyPrice > 0)) return r
    return { ...r, costBasis: cb.buyPrice, costBasisLabel: cb.costBasisLabel, acquisitionMethod: cb.acquisitionMethod ?? undefined, acquiredAt: cb.acquiredDate || null }
  })
}

/**
 * Empty-state copy for the UFC binder table, which lists BOTH chains (2026-11-26). "Not linked" and "linked,
 * holds none" are indistinguishable here, so the copy names what was searched and claims nothing more.
 */
export function ufcBinderEmptyCopy(aptos: UfcAptosState["status"], direct = false): string {
  if (direct) {
    if (aptos === "failed") return "Couldn't read this Aptos account right now — search again to retry."
    if (aptos === "loading") return "Reading this Aptos account…"
    return "No UFC Strike Moments found in this Aptos account."
  }
  if (aptos === "failed") return "No UFC Strike Moments found on Flow for this wallet, and its Aptos holdings couldn't load — search again to retry."
  if (aptos === "loading") return "No UFC Strike Moments found on Flow for this wallet. Checking Aptos…"
  return "No UFC Strike Moments found for this wallet on Flow or on any Aptos account RPC has linked to it."
}

/** One /api/ufc/aptos-holdings answer, as the binder reads it. */
export interface UfcAptosHoldingsAnswer {
  linked?: boolean
  capped?: boolean
  moments?: UfcAptosHolding[]
}

/**
 * Merge one or more aptos-holdings answers into the binder's Aptos state (2026-11-27). A collector's own Flow
 * binder reads the wallet's LINKED Aptos accounts and their separately SAVED Aptos account — often the same
 * account, so a Moment is kept once (by token_data_id) and the totals are computed from the merged list, never
 * by adding the two answers' totals. Same pricing rule as the route: a Moment with an FMV (even $0) is priced, one
 * without is counted but not valued, and nothing priced means no total (null), never $0.
 */
export function mergeUfcAptosAnswers(
  answers: readonly UfcAptosHoldingsAnswer[],
  direct: boolean,
): { state: UfcAptosState; moments: UfcAptosHolding[] } {
  const seen = new Set<string>()
  const moments: UfcAptosHolding[] = []
  for (const j of answers) {
    if (!j.linked) continue
    for (const m of Array.isArray(j.moments) ? j.moments : []) {
      if (seen.has(m.token_data_id)) continue
      seen.add(m.token_data_id)
      moments.push(m)
    }
  }
  if (moments.length === 0) return { state: { status: "none", direct }, moments }
  const priced = moments.filter((m) => typeof m.fmv_usd === "number")
  return {
    state: {
      status: "ok",
      count: moments.length,
      totalFmv: priced.length ? Math.round(priced.reduce((t, m) => t + (m.fmv_usd as number), 0) * 100) / 100 : null,
      unpriced: moments.length - priced.length,
      capped: answers.some((j) => !!j.capped),
      direct,
    },
    moments,
  }
}

// ── Collection-wide Aptos supply (2026-12-06; read server-side by lib/ufc-aptos-supply.ts) ──
export interface UfcAptosSupplyTotals {
  onAptos: number
  minted: number
  editions: number
  listed: number | null
  issuerHeld: number | null
  /** Oldest supply read among the rows: the totals are at least this fresh. */
  readAt: string | null
  /**
   * Moments migrated since a dated snapshot (2026-12-11, ufc_aptos_supply_daily): `onAptos` minus that day's total.
   * Absent when the daily read failed or holds no snapshot old enough to compare against.
   */
  recent?: { sinceDay: string; added: number }
}


/** The overview's sentence under the KPI row. Pure, so the copy is testable. */
export function ufcAptosSupplySentence(t: UfcAptosSupplyTotals): string {
  const n = (v: number) => v.toLocaleString("en-US")
  const pct = Math.round((t.onAptos / t.minted) * 100)
  const parts = [
    `${n(t.onAptos)} of ${n(t.minted)} minted Moments (${pct}%) have been migrated to Aptos, where UFC Strike trades; the rest are still on Flow, which has had no marketplace since May 2026.`,
  ]
  if (t.recent && t.recent.added >= 0) {
    const d = new Date(t.recent.sinceDay + "T12:00:00Z")
    const since = Number.isFinite(d.getTime()) ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : t.recent.sinceDay
    parts.push(t.recent.added > 0 ? `${n(t.recent.added)} migrated since ${since}.` : `None migrated since ${since}.`)
  }
  if (t.listed != null) parts.push(`${n(t.listed)} are listed on Rarible.`)
  if (t.issuerHeld != null && t.issuerHeld > 0) parts.push(`UFC Strike's own wallets hold ${n(t.issuerHeld)}.`)
  return parts.join(" ")
}

// ── Supply boards on the UFC overview (2026-12-06) ───────────────────────────────────────────────────
// Two short lists from the per-edition Aptos counts (ufc_aptos_collections, written by the census lane):
// the editions with the fewest Moments in collectors' hands on Aptos, and the editions UFC Strike's own
// wallets still hold the most of. Client-safe types + the pure picker; the reader is lib/ufc-aptos-supply-boards.ts.

export interface UfcAptosSupplyBoardRow {
  editionId: string
  /** editions.external_id, for the edition link; null when the name read missed it. */
  editionKey: string | null
  fighter: string | null
  setName: string | null
  /** Moments on Aptos held by collectors (on Aptos minus UFC Strike's own stock). */
  float: number
  onAptos: number
  minted: number
  holders: number
  issuerHeld: number
}

export interface UfcAptosSupplyBoards {
  scarcest: UfcAptosSupplyBoardRow[]
  storeStock: UfcAptosSupplyBoardRow[]
}

export interface UfcAptosSupplyCountRow {
  edition_id: string | null
  current_supply: number | null
  max_supply: number | null
  holders: number | null
  issuer_held: number | null
}

/**
 * Pure. Only editions whose supply, holder count and issuer stock were all read count (a missing read is not 0).
 * Scarcest = smallest collector float of at least 1 among editions that are NOT fully on Aptos (a 1-of-1 with
 * its one Moment on Aptos is scarce by its mint, which the page already says; this list is about a small
 * tradable float against a larger mint). Ties: the larger mint first (the wider gap), then id.
 * Store stock = most held by UFC Strike, at least 1.
 */
export function pickUfcAptosSupplyBoards(rows: readonly UfcAptosSupplyCountRow[], limit = 5): { scarcest: Omit<UfcAptosSupplyBoardRow, "editionKey" | "fighter" | "setName">[]; storeStock: Omit<UfcAptosSupplyBoardRow, "editionKey" | "fighter" | "setName">[] } {
  const ok = [] as Omit<UfcAptosSupplyBoardRow, "editionKey" | "fighter" | "setName">[]
  for (const r of rows) {
    const { edition_id: id, current_supply: cur, max_supply: max, holders, issuer_held: iss } = r
    if (!id || cur == null || max == null || holders == null || iss == null) continue
    if (!(max > 0) || cur < 0 || cur > max || iss < 0 || iss > cur || holders < 0) continue
    ok.push({ editionId: id, float: cur - iss, onAptos: cur, minted: max, holders, issuerHeld: iss })
  }
  const byId = (a: { editionId: string }, b: { editionId: string }) => (a.editionId < b.editionId ? -1 : a.editionId > b.editionId ? 1 : 0)
  const scarcest = ok.filter((r) => r.float >= 1 && r.onAptos < r.minted).sort((a, b) => a.float - b.float || b.minted - a.minted || byId(a, b)).slice(0, limit)
  const storeStock = ok.filter((r) => r.issuerHeld >= 1).sort((a, b) => b.issuerHeld - a.issuerHeld || byId(a, b)).slice(0, limit)
  return { scarcest, storeStock }
}
