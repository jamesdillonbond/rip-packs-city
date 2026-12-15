// lib/dune/topshot-acquisition-stage.ts
//
// Known-issue #190: the row mapper for /api/cron/stage-topshot-acquisitions-dune, kept out of the
// route file (a Next.js route may export only its handlers and segment config).

import { mapProvenanceRow, padFlowAddress, type ProvenanceRow } from "@/lib/dune/arrival-provenance"

// Private temp query (team-owned). The id is not a secret: it is useless without the Dune key,
// which only the dune-proxy worker holds. It must be in the worker's DUNE_ALLOWED_QUERY_IDS.
export const STAGE_QUERY_ID = "9129456"

export type StageRow = {
  wallet: string
  nft_id: string
  acquired_at: string
  tx_hash: string
  price_usd: number
  market: string
  seller: string | null
  dune_query_id: string
  dune_execution_id: string
}

// Dune renders timestamps as "2021-03-01 12:34:56.000 UTC".
function parseDuneTs(s: string): number {
  return Date.parse(s.replace(" UTC", "Z").replace(" ", "T"))
}

// Map one Dune row. null = skipped (reported, never written).
export function mapStageRow(raw: Record<string, unknown>, executionId: string): StageRow | null {
  const wallet = typeof raw.wallet === "string" ? raw.wallet : null
  const nft = raw.nft_id == null ? null : String(raw.nft_id)
  const at = typeof raw.acquired_at === "string" ? raw.acquired_at : null
  const tx = typeof raw.tx_hash === "string" ? raw.tx_hash : null
  const market = typeof raw.market === "string" ? raw.market : null
  const price = typeof raw.price === "number" ? raw.price : Number.NaN
  // Flow addresses are hex; the Dune feed already emits them lowercase. Do not fold here: a
  // value that is not already canonical is a shape we have not seen, so it is skipped.
  if (!wallet || !/^0x[0-9a-f]{16}$/.test(wallet)) return null
  if (!nft || !/^\d+$/.test(nft)) return null
  if (!at || Number.isNaN(parseDuneTs(at))) return null
  if (!tx || !market) return null
  if (!Number.isFinite(price) || price < 0) return null
  const seller = typeof raw.seller === "string" && /^0x[0-9a-f]{16}$/.test(raw.seller) ? raw.seller : null
  return {
    wallet,
    nft_id: nft,
    acquired_at: new Date(parseDuneTs(at)).toISOString(),
    tx_hash: tx,
    price_usd: price,
    market,
    seller,
    dune_query_id: STAGE_QUERY_ID,
    dune_execution_id: executionId,
  }
}


// ── Provenance lane (#190 step 2) ────────────────────────────────────────────────────────────
// Private temp query 9129489: the arrival-provenance classification of Dune query 9129294
// (MP/LC/OC/P/X/S/T/N, see app/api/cron/topshot-arrival-provenance-dune) run ONCE over every
// moment whose latest Deposit is into a saved wallet, instead of 2,000 ids per execution. It feeds
// public.topshot_arrival_provenance; apply_topshot_arrival_provenance() decides what is written.
export const PROVENANCE_QUERY_ID = "9129489"

export function mapProvenanceStageRow(
  raw: Record<string, unknown>,
  executionId: string,
): (ProvenanceRow & { probed_at: string; dune_execution_id: string }) | null {
  const row = mapProvenanceRow(raw)
  if (!row) return null
  return { ...row, probed_at: new Date().toISOString(), dune_execution_id: executionId }
}

// ── Transfer-hop lane (#190 step 3) ──────────────────────────────────────────────────────────
// Private temp query 9129613 (v2): for every account that transferred a moment into a saved wallet
// (2,034 senders, listed in the query), each sender's LATEST arrival of each moment that ever
// reached a saved wallet, classified MP/LC/OC/P/N/S/T like the provenance lane. The database joins
// it to the transfer (sender = topshot_arrival_provenance.from_addr, hop height < transfer height).
// REVIEW data: whether a sender's price may stand as the recipient's cost (own account vs gift or
// trade) is Trevor's decision, so nothing here or downstream writes moment_acquisitions.
export const HOP_QUERY_ID = "9129613"

export type HopRow = {
  sender: string
  nft_id: string
  hop_height: number | null
  hop_date: string | null
  hop_tx: string
  hop_kind: string
  hop_price: number | null
  hop_from: string | null
  dune_query_id: string
  dune_execution_id: string
}

const HOP_KINDS = new Set(["MP", "LC", "OC", "P", "N", "S", "T"])

export function mapHopRow(raw: Record<string, unknown>, executionId: string): HopRow | null {
  const sender = padFlowAddress(raw.f)
  const nft = raw.id == null ? "" : String(raw.id)
  const tx = raw.htx == null ? "" : String(raw.htx).toLowerCase()
  const kind = raw.hk == null ? "" : String(raw.hk)
  if (!sender || !/^\d+$/.test(nft) || !/^[0-9a-f]{64}$/.test(tx) || !HOP_KINDS.has(kind)) return null
  const p = raw.hp == null || raw.hp === "" ? null : Number(raw.hp)
  const h = raw.hh == null ? null : Number(raw.hh)
  return {
    sender,
    nft_id: nft,
    hop_height: h != null && Number.isFinite(h) ? h : null,
    hop_date: raw.hdt == null ? null : String(raw.hdt).slice(0, 10),
    hop_tx: tx,
    hop_kind: kind,
    hop_price: p != null && Number.isFinite(p) ? p : null,
    hop_from: padFlowAddress(raw.hf),
    dune_query_id: HOP_QUERY_ID,
    dune_execution_id: executionId,
  }
}

// ── Flow arrival-date lane (#261, 2026-12-14) ────────────────────────────────────────────────
// Private temp query 9301326: for All Day, Pinnacle, Golazos and UFC Strike, each NFT whose LATEST
// <Contract>.Deposit (Dune flow.cadence_events, 2021 → Dune's last day, 2026-10-23 at the build)
// is into a saved Flow wallet — the wallet that holds it, and when it arrived. Dates only: nothing
// here is a price, so apply_flow_arrival_dates() writes method 'unknown' rows with no buy_price, for
// held items that have no acquisition row at all. The wallet list is the query's `wallets`
// parameter (never saved into the SQL). Cost measured 2026-12-14: 33.6 credits for one wallet —
// the cost is the full-history Deposit scan, not the wallet count.
export const FLOW_ARRIVAL_QUERY_ID = "9301326"

// Dune's contract name (split_part(topic, '.', 3)) → collections.slug.
export const FLOW_ARRIVAL_COLLECTIONS: Record<string, string> = {
  AllDay: "nfl_all_day",
  Pinnacle: "disney_pinnacle",
  Golazos: "laliga_golazos",
  UFC_NFT: "ufc_strike",
}

export type FlowArrivalRow = {
  collection_slug: string
  wallet: string
  nft_id: string
  arrived_at: string
  arrival_tx: string
  dune_query_id: string
  dune_execution_id: string
}

// Map one Dune row (c, id, w, at, tx). null = skipped (reported, never written).
export function mapFlowArrivalRow(raw: Record<string, unknown>, executionId: string): FlowArrivalRow | null {
  const contract = typeof raw.c === "string" ? raw.c : ""
  const slug = Object.prototype.hasOwnProperty.call(FLOW_ARRIVAL_COLLECTIONS, contract)
    ? FLOW_ARRIVAL_COLLECTIONS[contract]
    : null
  // Dune strips leading zeros from Flow addresses; padFlowAddress restores the 16-digit form.
  const wallet = padFlowAddress(raw.w)
  const nft = raw.id == null ? "" : String(raw.id)
  const at = typeof raw.at === "string" ? raw.at : ""
  const tx = raw.tx == null ? "" : String(raw.tx).toLowerCase()
  if (!slug || !wallet || !/^\d+$/.test(nft) || !/^[0-9a-f]{64}$/.test(tx)) return null
  const ms = parseDuneTs(at)
  if (Number.isNaN(ms)) return null
  return {
    collection_slug: slug,
    wallet,
    nft_id: nft,
    arrived_at: new Date(ms).toISOString(),
    arrival_tx: tx,
    dune_query_id: FLOW_ARRIVAL_QUERY_ID,
    dune_execution_id: executionId,
  }
}

// ── Pack reveal lane (#263, 2026-12-14) ─────────────────────────────────────────────────────────
// Private temp query 9302464 = docs/integrations/dune-topshot-pack-reveals.sql: for every Top Shot /
// All Day pack that left a saved wallet before 2025-10-15, its PackNFT.Revealed contents (one row per
// item) with the moment's mint (Top Shot set/play/subedition/serial; All Day editionID/serial). No live
// Flow node serves those blocks (#181), so this is the only source. The wallet list is the query's
// `wallets` parameter, passed at execution only. load_pack_reveal_import() turns the rows into
// pack_open_pulls / pack_box_contents; this mapper never sets loaded_at / load_outcome, so re-staging an
// execution cannot reset a row the loader already handled.
export const PACK_REVEAL_QUERY_ID = "9302464"

export const PACK_REVEAL_COLLECTIONS: Record<string, string> = {
  ts: "95f28a17-224a-4025-96ad-adf8a4c63bfd",
  ad: "dee28451-5d62-409e-a1ad-a83f763ac070",
}

export type PackRevealRow = {
  collection_id: string
  pack_nft_id: string
  item_kind: "moment" | "pack"
  item_id: string
  reveal_tx: string | null
  reveal_block: number | null
  set_id: number | null
  play_id: number | null
  subedition_id: number | null
  edition_key: string | null
  serial_number: number | null
  source: "dune"
  dune_execution_id: string
}

// A whole number from Dune (number or numeric string), else null. Never 0 for a missing value.
function intOrNull(v: unknown): number | null {
  if (typeof v === "number") return Number.isSafeInteger(v) ? v : null
  if (typeof v === "string" && /^-?\d{1,15}$/.test(v.trim())) return Number(v.trim())
  return null
}

// Map one Dune row (collection, pack_nft_id, item_kind, item_id, reveal_tx, reveal_block, set_id,
// play_id, subedition_id, edition_key, serial_number). null = skipped (reported, never written).
export function mapPackRevealRow(raw: Record<string, unknown>, executionId: string): PackRevealRow | null {
  const coll = typeof raw.collection === "string" ? raw.collection : ""
  const collectionId = Object.prototype.hasOwnProperty.call(PACK_REVEAL_COLLECTIONS, coll)
    ? PACK_REVEAL_COLLECTIONS[coll]
    : null
  const pack = raw.pack_nft_id == null ? "" : String(raw.pack_nft_id).trim()
  const item = raw.item_id == null ? "" : String(raw.item_id).trim()
  const kind = raw.item_kind === "moment" || raw.item_kind === "pack" ? raw.item_kind : null
  if (!collectionId || !kind || !/^\d{1,24}$/.test(pack) || !/^\d{1,24}$/.test(item)) return null
  const txRaw = raw.reveal_tx == null ? "" : String(raw.reveal_tx).toLowerCase().replace(/^0x/, "")
  const editionKey = raw.edition_key == null ? "" : String(raw.edition_key).trim()
  return {
    collection_id: collectionId,
    pack_nft_id: pack,
    item_kind: kind,
    item_id: item,
    reveal_tx: /^[0-9a-f]{64}$/.test(txRaw) ? txRaw : null,
    reveal_block: intOrNull(raw.reveal_block),
    set_id: intOrNull(raw.set_id),
    play_id: intOrNull(raw.play_id),
    subedition_id: intOrNull(raw.subedition_id),
    edition_key: /^\d{1,24}$/.test(editionKey) ? editionKey : null,
    serial_number: intOrNull(raw.serial_number),
    source: "dune",
    dune_execution_id: executionId,
  }
}

// 2026-12-14 (#263 follow-up): the reveal read above only covers packs that LEFT a saved wallet. Pulls a
// saved wallet opened itself before 2025-10-15 (and the few the read could not name) sit in
// pack_open_pulls unnamed with their pack and NFT ids known. The same query names them through its
// `extra` parameter ('<coll>:<pack>:<nft>' tokens; its mint lookups then run to the run date), so a
// re-execution with wallets = '' and extra = these tokens needs no SQL change. Builds that token list:
// numeric ids only, Top Shot / All Day only, each (coll, pack, nft) once, in a stable order.
export function buildRevealExtraTokens(
  rows: Array<{ collection_id?: unknown; pack_nft_id?: unknown; nft_id?: unknown }>,
): string[] {
  const byUuid: Record<string, string> = {}
  for (const [k, v] of Object.entries(PACK_REVEAL_COLLECTIONS)) byUuid[v] = k
  const out = new Set<string>()
  for (const r of rows) {
    const coll = typeof r.collection_id === "string" && Object.prototype.hasOwnProperty.call(byUuid, r.collection_id)
      ? byUuid[r.collection_id]
      : null
    const pack = r.pack_nft_id == null ? "" : String(r.pack_nft_id)
    const nft = r.nft_id == null ? "" : String(r.nft_id)
    if (!coll || !/^\d{1,24}$/.test(pack) || !/^\d{1,24}$/.test(nft)) continue
    out.add(`${coll}:${pack}:${nft}`)
  }
  return Array.from(out).sort()
}

// ── Wallet chain ledger lane (2026-12-14) ───────────────────────────────────────────────────────────
// Private temp query 9304903 = docs/integrations/dune-wallet-chain-history.sql: every TopShot / AllDay
// Deposit into and Withdraw out of the `wallets` parameter from 2020-09-01 to Dune's end, with the
// same-tx counterparty and the USD settlement for that id (MP = MomentPurchased, LC = ListingCompleted
// paid in DUC, OC = OfferCompleted not in FLOW; X = a purchase in another currency; P = a delivery from
// a Dapper pack account or in a PackNFT transaction; T = a transfer; S = the wallet to itself; N = no
// other side). RPC's own `sales` has 2020–23 prices with almost no buyer/seller, so this is the only
// record of a wallet's early trading. load_wallet_chain_history() marks the rows our own tables already
// show (covered_by), so readers add only what was missing.
export const WALLET_CHAIN_HISTORY_QUERY_ID = "9304903"

export const WALLET_CHAIN_HISTORY_COLLECTIONS: Record<string, string> = {
  TopShot: "95f28a17-224a-4025-96ad-adf8a4c63bfd",
  AllDay: "dee28451-5d62-409e-a1ad-a83f763ac070",
}

const CHAIN_KINDS = new Set(["MP", "LC", "OC", "X", "P", "N", "S", "T"])

export type WalletChainHistoryRow = {
  collection_id: string
  wallet: string
  nft_id: string
  direction: "in" | "out"
  occurred_at: string
  block_height: number | null
  log_index: number
  tx_hash: string
  kind: string
  price_usd: number | null
  counterparty: string | null
  dune_query_id: string
  dune_execution_id: string
}

// Map one Dune row (c, id, w, dir, at, h, li, tx, k, p, cp). null = skipped (reported, never written).
export function mapWalletChainHistoryRow(
  raw: Record<string, unknown>,
  executionId: string,
): WalletChainHistoryRow | null {
  const contract = typeof raw.c === "string" ? raw.c : ""
  const collectionId = Object.prototype.hasOwnProperty.call(WALLET_CHAIN_HISTORY_COLLECTIONS, contract)
    ? WALLET_CHAIN_HISTORY_COLLECTIONS[contract]
    : null
  // Dune strips leading zeros from Flow addresses; padFlowAddress restores the 16-digit form.
  const wallet = padFlowAddress(raw.w)
  const nft = raw.id == null ? "" : String(raw.id).trim()
  const dir = raw.dir === "in" || raw.dir === "out" ? raw.dir : null
  const kind = typeof raw.k === "string" && CHAIN_KINDS.has(raw.k) ? raw.k : null
  const tx = raw.tx == null ? "" : String(raw.tx).toLowerCase().replace(/^0x/, "")
  const li = intOrNull(raw.li)
  const at = typeof raw.at === "string" ? raw.at : ""
  if (!collectionId || !wallet || !dir || !kind || li == null || !/^\d{1,24}$/.test(nft) || !/^[0-9a-f]{64}$/.test(tx)) {
    return null
  }
  const ms = parseDuneTs(at)
  if (Number.isNaN(ms)) return null
  // A price is only a price on a settled kind; a non-numeric or negative one is not stored as a number.
  let price: number | null = null
  if (kind === "MP" || kind === "LC" || kind === "OC") {
    const n = typeof raw.p === "number" ? raw.p : typeof raw.p === "string" ? Number(raw.p) : NaN
    if (!Number.isFinite(n) || n < 0) return null
    price = Math.round(n * 100) / 100
  }
  const cp = raw.cp == null || raw.cp === "" ? null : padFlowAddress(raw.cp)
  return {
    collection_id: collectionId,
    wallet,
    nft_id: nft,
    direction: dir,
    occurred_at: new Date(ms).toISOString(),
    block_height: intOrNull(raw.h),
    log_index: li,
    tx_hash: tx,
    kind,
    price_usd: price,
    counterparty: cp,
    dune_query_id: WALLET_CHAIN_HISTORY_QUERY_ID,
    dune_execution_id: executionId,
  }
}

// ── Wallet chain mints lane (2026-12-14) ─────────────────────────────────────────────────────────────
// Private temp query 9305074 = docs/integrations/dune-wallet-chain-mints.sql: for every TopShot / AllDay
// Moment ever deposited into the `wallets` parameter, its mint (Top Shot setID/playID/subeditionID/serial,
// All Day editionID/serial). It names the Moments in wallet_chain_history the wallet no longer holds;
// load_wallet_chain_mints() resolves each to an RPC edition (NULL when RPC has no such edition).
export const WALLET_CHAIN_MINTS_QUERY_ID = "9305074"

export type WalletChainMintRow = {
  collection_id: string
  nft_id: string
  set_id: number | null
  play_id: number | null
  subedition_id: number | null
  edition_key: string | null
  serial_number: number | null
  dune_query_id: string
  dune_execution_id: string
}

// Map one Dune row (c, id, s, p, sub, ed, sn). null = skipped (reported, never written). A Top Shot row
// needs set + play and an All Day row needs its edition: a mint that cannot name an edition is not stored.
export function mapWalletChainMintRow(raw: Record<string, unknown>, executionId: string): WalletChainMintRow | null {
  const contract = typeof raw.c === "string" ? raw.c : ""
  const collectionId = Object.prototype.hasOwnProperty.call(WALLET_CHAIN_HISTORY_COLLECTIONS, contract)
    ? WALLET_CHAIN_HISTORY_COLLECTIONS[contract]
    : null
  const nft = raw.id == null ? "" : String(raw.id).trim()
  if (!collectionId || !/^\d{1,24}$/.test(nft)) return null
  const setId = intOrNull(raw.s)
  const playId = intOrNull(raw.p)
  const ed = raw.ed == null ? "" : String(raw.ed).trim()
  if (contract === "TopShot" && (setId == null || playId == null)) return null
  if (contract === "AllDay" && !/^\d{1,24}$/.test(ed)) return null
  return {
    collection_id: collectionId,
    nft_id: nft,
    set_id: contract === "TopShot" ? setId : null,
    play_id: contract === "TopShot" ? playId : null,
    subedition_id: contract === "TopShot" ? intOrNull(raw.sub) : null,
    edition_key: contract === "AllDay" ? ed : null,
    serial_number: intOrNull(raw.sn),
    dune_query_id: WALLET_CHAIN_MINTS_QUERY_ID,
    dune_execution_id: executionId,
  }
}
