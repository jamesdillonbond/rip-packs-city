// lib/flow-items/evm.ts
//
// BALLERZ on Flow EVM (2026-12-06). Gaia is onboarded to Flow's VM bridge: a Gaia NFT bridged
// to EVM is an ERC-721 on contract 0x798b…fAb6 ("Ballerz", token id = Gaia NFT id) and can be
// listed on OpenSea. On the Cadence side it sits in the bridge's escrow, where the holder census
// (lib/flow-items/census.ts) cannot see it, and an OpenSea sale emits no Cadence marketplace
// event, so the sale lane cannot see that either. Trevor asked on 12-06 whether RPC picks up
// Ballerz sales on OpenSea; it did not.
//
// Measured 12-06: 225 Gaia NFTs ever bridged (190 Sneakerz, 33 Ballerz, 2 others); 17 Ballerz on
// EVM in 6 wallets, 16 back on Cadence; 3 OpenSea (Seaport) sales of Ballerz, all 2026-07-25 PT,
// 2,000–3,000 FLOW each.
//
// One daily read of Flow's own EVM node (lib/flow-items/evm-node.ts; until 2026-12-24 the block
// explorer's API, which has answered HTTP 403 since 12-21):
//   holders  every token of the contract with its owner and metadata, at one block. A Baller owned by
//            anyone but the bridge's own EVM account is ON EVM and stored with that 0x…40-hex holder.
//   sales    every transfer of a Ballerz token since the lane's block cursor (event_cursor
//            `ballerz-evm-logs`) whose transaction was sent to Seaport. The price is the FLOW the
//            buyer sent, converted at the FLOW/USD price of that minute. The cursor moves only when
//            every transfer in the range was read and every sale in it was stored.
//
// Honesty rules:
//   * the token list is a CENSUS only when it is complete (rows == the contract's total supply).
//     An incomplete list still stores what it read, retires nobody, and fails the run.
//   * a sale is stored only when its price is certain: one NFT in the transaction, paid in FLOW
//     sent with the call or (an accepted offer) in wrapped FLOW from one wallet, and a FLOW/USD
//     price read for that time. Anything else is counted, never guessed.
//   * a Baller the token metadata cannot tie to exactly one catalog template is counted, not stored.

import { BALLERZ_COLLECTION_ID, BALLERZ_SET_IDS, SNEAKERZ_SET_ID } from "@/lib/flow-items/registry"
import { openSeaFlowItemUrl } from "@/lib/flow-items/format"
import type { EvmSource } from "@/lib/flow-items/evm-node"

export const GAIA_EVM_CONTRACT = "0x798b0effe43a1144acf1be107f2e04bc5688fab6"
/** The VM bridge's own EVM account: a token it owns has been bridged back to Cadence. */
export const BRIDGE_EVM_ACCOUNT = "0x00000000000000000000000249250a5c27ecab3b"
export const SEAPORT_NAME = "Seaport"
export const OPENSEA_VENUE = "opensea_flow_evm"
/** event_cursor id: the last EVM block whose transfers this lane has fully dealt with. */
export const EVM_CURSOR_ID = "ballerz-evm-logs"
/** At most this many blocks a run (about 27 days): a long outage catches up over several runs. */
export const MAX_EVM_BLOCKS = 3_000_000

export type FetchJson = (url: string) => Promise<unknown>

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/** PostgREST `like` pattern for a stored EVM holder: 0x + exactly 40 characters. */
const EVM_HOLDER_LIKE = "0x" + "_".repeat(40)

/**
 * The NFT ids RPC holds as on Flow EVM, by kind (get_ballerz_evm_held, 2026-12-24). A plain
 * `like` over flow_items read every row of the kind and was killed by the statement timeout on
 * four of twelve runs; the function's own partial index holds only these rows. Throws on a failed read.
 */
async function readEvmHeld(db: Db): Promise<Record<"baller" | "sneaker", number[]>> {
  const { data, error } = await db.rpc("get_ballerz_evm_held")
  if (error || !Array.isArray(data)) throw new Error(`evm holders read: ${error?.message ?? "no data"}`)
  const out: Record<"baller" | "sneaker", number[]> = { baller: [], sneaker: [] }
  for (const r of data as Array<{ kind: string; nft_id: number | string }>) {
    const id = Number(r.nft_id)
    if ((r.kind === "baller" || r.kind === "sneaker") && Number.isSafeInteger(id)) out[r.kind].push(id)
  }
  return out
}

export interface EvmToken {
  nft_id: number
  owner: string | null
  set_id: number | null
  set_name: string | null
  baller_number: number | null
  /** "Sneakerz #n" (Gaia set 7, 2026-12-11). */
  sneaker_number: number | null
  image: string | null
  traits: Record<string, string>
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {})
const hashOf = (v: unknown): string | null => {
  const h = rec(v).hash
  return typeof h === "string" ? h.toLowerCase() : null
}

/** Pure: one token of the contract → what RPC needs of it, or null when it has no numeric id. */
export function parseEvmToken(raw: unknown): EvmToken | null {
  const t = rec(raw)
  const id = Number(t.id)
  if (!Number.isSafeInteger(id) || id < 0) return null
  const meta = rec(t.metadata)
  const traits: Record<string, string> = {}
  for (const a of Array.isArray(meta.attributes) ? meta.attributes : []) {
    const k = rec(a).trait_type
    const v = rec(a).value
    if (typeof k === "string" && (typeof v === "string" || typeof v === "number")) traits[k] = String(v)
  }
  const name = typeof meta.name === "string" ? meta.name : null
  const m = name ? /^Baller #(\d+)$/i.exec(name.trim()) : null
  const sn = name ? /^Sneakerz? #(\d+)$/i.exec(name.trim()) : null
  const setId = traits.setID !== undefined && /^\d+$/.test(traits.setID) ? Number(traits.setID) : null
  return {
    nft_id: id,
    owner: hashOf(t.owner),
    set_id: setId,
    set_name: traits.set ?? null,
    baller_number: m ? Number(m[1]) : null,
    sneaker_number: sn ? Number(sn[1]) : null,
    image: typeof meta.image === "string" ? meta.image : null,
    traits,
  }
}

/** Pure: is this token a Baller (a Gaia set RPC's catalog covers, named "Baller #n")? */
export const isBallerToken = (t: EvmToken): boolean => t.set_id !== null && BALLERZ_SET_IDS.has(t.set_id) && t.baller_number !== null

/** Pure: is this token a Sneaker (Gaia set 7, named "Sneakerz #n")? 2026-12-11. */
export const isSneakerToken = (t: EvmToken): boolean => t.set_id === SNEAKERZ_SET_ID && t.sneaker_number !== null

export interface SneakerTemplateRow { template_id: number; sneaker_number: number; image_url: string | null }

/** Pure: the ONE Sneakerz template a bridged Sneaker is — by number, the art file settling a shared number; else null. */
export function matchSneakerTemplate(t: EvmToken, templates: SneakerTemplateRow[]): number | null {
  const c = templates.filter((r) => r.sneaker_number === t.sneaker_number)
  if (c.length === 1) return c[0].template_id
  if (c.length === 0) return null
  const tail = ipfsTail(t.image)
  const byArt = tail ? c.filter((r) => ipfsTail(r.image_url) === tail) : []
  return byArt.length === 1 ? byArt[0].template_id : null
}

/** `ipfs://CID/346.png` → `CID/346.png`, the part every gateway URL of the same file ends with. */
export const ipfsTail = (u: string | null): string | null => {
  if (!u) return null
  const m = /(?:ipfs:\/\/|\/ipfs\/)(.+)$/.exec(u)
  return m ? m[1] : null
}

export interface TemplateRow { template_id: number; set_id: number; baller_number: number; image_url: string | null }

/**
 * Pure: the ONE catalog template a bridged Baller is. Set + number names it; where Gaia gave a
 * number to two Ballerz of a set, the art file settles it. Two templates with the same art are
 * the same Baller minted twice — the token id cannot tell them apart from here, so: null.
 */
export function matchTemplate(t: EvmToken, templates: TemplateRow[]): number | null {
  const c = templates.filter((r) => r.set_id === t.set_id && r.baller_number === t.baller_number)
  if (c.length === 1) return c[0].template_id
  if (c.length === 0) return null
  const tail = ipfsTail(t.image)
  const byArt = tail ? c.filter((r) => ipfsTail(r.image_url) === tail) : []
  return byArt.length === 1 ? byArt[0].template_id : null
}

export interface EvmTransfer { nft_id: number; tx: string; from: string | null; to: string | null; at: string | null; block: number | null }

/** Pure: a token transfer → its facts, or null without a token id and a transaction. */
export function parseEvmTransfer(raw: unknown): EvmTransfer | null {
  const t = rec(raw)
  const id = Number(rec(t.total).token_id)
  const tx = typeof t.transaction_hash === "string" ? t.transaction_hash.toLowerCase() : null
  if (!Number.isSafeInteger(id) || !tx) return null
  return { nft_id: id, tx, from: hashOf(t.from), to: hashOf(t.to), at: typeof t.timestamp === "string" ? t.timestamp : null, block: Number.isSafeInteger(Number(t.block_number)) ? Number(t.block_number) : null }
}

export type SaleVerdict =
  | { sale: true; flow: number; buyer: string | null }
  | { sale: false; reason: "not_seaport" | "failed_tx" | "no_flow_sent" }

/**
 * Pure: is this transaction an OpenSea purchase paid in FLOW? It must have succeeded, been sent
 * to a Seaport contract, and carried FLOW. An accepted offer carries none
 * (`no_flow_sent`): its price is read from the wrapped FLOW that moved, by wflowPaid.
 */
export function seaportSale(txRaw: unknown): SaleVerdict {
  const tx = rec(txRaw)
  if (rec(tx.to).name !== SEAPORT_NAME) return { sale: false, reason: "not_seaport" }
  if (tx.status !== "ok") return { sale: false, reason: "failed_tx" }
  let wei: bigint
  try { wei = BigInt(String(tx.value ?? "0")) } catch { wei = BigInt(0) }
  if (wei <= BigInt(0)) return { sale: false, reason: "no_flow_sent" }
  return { sale: true, flow: Number(wei / BigInt(1e12)) / 1e6, buyer: hashOf(tx.from) }
}

/** Wrapped FLOW on Flow EVM: what an accepted OpenSea offer is paid in. */
export const WFLOW_CONTRACT = "0xd3bf53dac106a0290b0483ecbc89d40fcc961f3e"

/**
 * Pure: the FLOW an accepted offer paid, from the transaction's token transfers — or null when
 * the price is not certain. Certain = exactly one NFT moved, every other transfer is wrapped
 * FLOW, and all of it left ONE wallet (the buyer: seller's share + OpenSea's fee).
 */
export function wflowPaid(transfersRaw: unknown): { flow: number; buyer: string } | null {
  const body = rec(transfersRaw)
  if (!Array.isArray(body.items) || (body.next_page_params !== null && body.next_page_params !== undefined)) return null
  let nfts = 0
  let wei = BigInt(0)
  const payers = new Set<string>()
  for (const raw of body.items) {
    const x = rec(raw)
    const token = rec(x.token)
    if (token.type === "ERC-721") { nfts++; continue }
    const addr = typeof token.address_hash === "string" ? token.address_hash.toLowerCase() : null
    const from = hashOf(x.from)
    if (token.type !== "ERC-20" || addr !== WFLOW_CONTRACT || !from) return null
    try { wei += BigInt(String(rec(x.total).value ?? "")) } catch { return null }
    payers.add(from)
  }
  if (nfts !== 1 || payers.size !== 1 || wei <= BigInt(0)) return null
  return { flow: Number(wei / BigInt(1e12)) / 1e6, buyer: [...payers][0] }
}

/** FLOW/USD at a moment (DefiLlama's historical price), or null when it could not be read. */
export async function flowUsdAt(iso: string, fetchJson: FetchJson): Promise<number | null> {
  const ts = Math.floor(Date.parse(iso) / 1000)
  if (!Number.isFinite(ts)) return null
  try {
    const body = rec(await fetchJson(`https://coins.llama.fi/prices/historical/${ts}/coingecko:flow`))
    const p = Number(rec(rec(body.coins)["coingecko:flow"]).price)
    return Number.isFinite(p) && p > 0 ? p : null
  } catch {
    return null
  }
}

export interface EvmReport { ok: boolean; error: string | null; counts: Record<string, number | string | null> }

/** One EVM read: holders, then OpenSea sales. Never throws; `ok` is derived from what landed. */
export async function runBallerzEvmRead(db: Db, source: EvmSource, fetchJson: FetchJson, nowIso: string): Promise<EvmReport> {
  const counts: Record<string, number | string | null> = {}
  const problems: string[] = []
  try {
    // ── holders ──
    const list = await source.tokens(GAIA_EVM_CONTRACT)
    const supply = list.supply
    counts.evm_total_supply = supply
    counts.evm_block = list.block
    const tokens = list.items.map(parseEvmToken).filter((t): t is EvmToken => t !== null)
    counts.tokens_read = tokens.length
    const complete = list.complete && supply !== null && tokens.length === supply
    counts.token_list_complete = complete ? 1 : 0
    if (!complete) problems.push(`token list incomplete (${tokens.length} of ${supply ?? "unknown"}${list.error ? `: ${list.error}` : ""})`)

    const ballerz = tokens.filter(isBallerToken)
    counts.ballerz_bridged_ever = ballerz.length
    const onEvm = ballerz.filter((t) => t.owner !== null && t.owner !== BRIDGE_EVM_ACCOUNT)
    counts.ballerz_on_evm = onEvm.length
    counts.ballerz_back_on_cadence = ballerz.filter((t) => t.owner === BRIDGE_EVM_ACCOUNT).length
    counts.ballerz_owner_unread = ballerz.filter((t) => t.owner === null).length

    const numbers = [...new Set(ballerz.map((t) => t.baller_number as number))]
    const templates: TemplateRow[] = []
    for (let i = 0; i < numbers.length; i += 200) {
      const { data, error } = await db.from("ballerz_templates").select("template_id,set_id,baller_number,image_url").gt("minted", 0).in("baller_number", numbers.slice(i, i + 200))
      if (error) throw new Error(`ballerz_templates read: ${error.message}`)
      for (const r of (data ?? []) as Array<Record<string, unknown>>) templates.push({ template_id: Number(r.template_id), set_id: Number(r.set_id), baller_number: Number(r.baller_number), image_url: (r.image_url as string | null) ?? null })
    }
    const byTemplate = new Map(templates.map((r) => [r.template_id, r]))

    const rows: Array<Record<string, unknown>> = []
    let unmatched = 0
    for (const t of onEvm) {
      const tpl = matchTemplate(t, templates)
      if (tpl === null) { unmatched++; continue }
      rows.push({
        collection_id: BALLERZ_COLLECTION_ID, kind: "baller", nft_id: t.nft_id,
        name: `Baller #${t.baller_number}`, image_url: byTemplate.get(tpl)?.image_url ?? null, traits: t.traits,
        template_id: tpl, holder_address: t.owner, holder_checked_at: nowIso, traits_read_at: nowIso, updated_at: nowIso,
      })
    }
    counts.ballerz_unmatched = unmatched
    let written = 0
    if (rows.length > 0) {
      const { data, error } = await db.from("flow_items").upsert(rows, { onConflict: "collection_id,kind,nft_id" }).select("nft_id")
      if (error) throw new Error(`flow_items write: ${error.message}`)
      written = Array.isArray(data) ? data.length : 0
    }
    counts.holders_written = written
    if (written !== rows.length) problems.push(`holders: ${written} of ${rows.length} written`)

    // A Baller that was bridged and is back on Cadence: RPC now knows which NFT it is (so a sale
    // of it is named and shown on its page) but not the Flow wallet holding it. Insert-only: a
    // row the census already wrote, with its holder, is never touched.
    const back: Array<Record<string, unknown>> = []
    for (const t of ballerz) {
      if (t.owner !== BRIDGE_EVM_ACCOUNT) continue
      const tpl = matchTemplate(t, templates)
      if (tpl === null) continue
      back.push({
        collection_id: BALLERZ_COLLECTION_ID, kind: "baller", nft_id: t.nft_id,
        name: `Baller #${t.baller_number}`, image_url: byTemplate.get(tpl)?.image_url ?? null, traits: t.traits,
        template_id: tpl, traits_read_at: nowIso, updated_at: nowIso,
      })
    }
    counts.returned_rows_added = 0
    if (back.length > 0) {
      const { data, error } = await db.from("flow_items").upsert(back, { onConflict: "collection_id,kind,nft_id", ignoreDuplicates: true }).select("nft_id")
      if (error) throw new Error(`flow_items returned-Ballerz write: ${error.message}`)
      counts.returned_rows_added = Array.isArray(data) ? data.length : 0
    }

    // Retire an EVM holder only on a COMPLETE list that no longer shows the token on EVM.
    const stored = complete ? await readEvmHeld(db) : null
    counts.evm_holders_retired = null
    if (stored) {
      const still = new Set(onEvm.map((t) => t.nft_id))
      const gone = stored.baller.filter((id) => !still.has(id))
      let retired = 0
      if (gone.length > 0) {
        const { data, error: e2 } = await db.from("flow_items").update({ holder_address: null, holder_checked_at: nowIso, updated_at: nowIso })
          .eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "baller").in("nft_id", gone).like("holder_address", EVM_HOLDER_LIKE).select("nft_id")
        if (e2) throw new Error(`flow_items evm holder retire: ${e2.message}`)
        retired = Array.isArray(data) ? data.length : 0
      }
      counts.evm_holders_retired = retired
    }

    // ── Sneakerz on Flow EVM (2026-12-11) — the same three steps for Gaia set 7 ──
    const sneakers = tokens.filter(isSneakerToken)
    counts.sneakerz_bridged_ever = sneakers.length
    const sneakersOnEvm = sneakers.filter((t) => t.owner !== null && t.owner !== BRIDGE_EVM_ACCOUNT)
    counts.sneakerz_on_evm = sneakersOnEvm.length
    counts.sneakerz_back_on_cadence = sneakers.filter((t) => t.owner === BRIDGE_EVM_ACCOUNT).length
    const sNumbers = [...new Set(sneakers.map((t) => t.sneaker_number as number))]
    const sTemplates: SneakerTemplateRow[] = []
    for (let i = 0; i < sNumbers.length; i += 200) {
      const { data, error } = await db.from("sneakerz_templates").select("template_id,sneaker_number,image_url").gt("minted", 0).in("sneaker_number", sNumbers.slice(i, i + 200))
      if (error) throw new Error(`sneakerz_templates read: ${error.message}`)
      for (const r of (data ?? []) as Array<Record<string, unknown>>) sTemplates.push({ template_id: Number(r.template_id), sneaker_number: Number(r.sneaker_number), image_url: (r.image_url as string | null) ?? null })
    }
    const sByTemplate = new Map(sTemplates.map((r) => [r.template_id, r]))
    const sneakerRow = (t: EvmToken, tpl: number): Record<string, unknown> => ({
      collection_id: BALLERZ_COLLECTION_ID, kind: "sneaker", nft_id: t.nft_id,
      name: `Sneaker #${t.sneaker_number}`, image_url: sByTemplate.get(tpl)?.image_url ?? null, traits: t.traits,
      template_id: tpl, traits_read_at: nowIso, updated_at: nowIso,
    })
    const sRows: Array<Record<string, unknown>> = []
    let sUnmatched = 0
    for (const t of sneakersOnEvm) {
      const tpl = matchSneakerTemplate(t, sTemplates)
      if (tpl === null) { sUnmatched++; continue }
      sRows.push({ ...sneakerRow(t, tpl), holder_address: t.owner, holder_checked_at: nowIso })
    }
    counts.sneakerz_unmatched = sUnmatched
    let sWritten = 0
    if (sRows.length > 0) {
      const { data, error } = await db.from("flow_items").upsert(sRows, { onConflict: "collection_id,kind,nft_id" }).select("nft_id")
      if (error) throw new Error(`flow_items sneaker write: ${error.message}`)
      sWritten = Array.isArray(data) ? data.length : 0
    }
    counts.sneaker_holders_written = sWritten
    if (sWritten !== sRows.length) problems.push(`Sneakerz holders: ${sWritten} of ${sRows.length} written`)
    // Back on Cadence: insert-only, never over a row the census wrote with its holder.
    const sBack: Array<Record<string, unknown>> = []
    for (const t of sneakers) {
      if (t.owner !== BRIDGE_EVM_ACCOUNT) continue
      const tpl = matchSneakerTemplate(t, sTemplates)
      if (tpl !== null) sBack.push(sneakerRow(t, tpl))
    }
    counts.sneaker_returned_rows_added = 0
    if (sBack.length > 0) {
      const { data, error } = await db.from("flow_items").upsert(sBack, { onConflict: "collection_id,kind,nft_id", ignoreDuplicates: true }).select("nft_id")
      if (error) throw new Error(`flow_items returned-Sneakerz write: ${error.message}`)
      counts.sneaker_returned_rows_added = Array.isArray(data) ? data.length : 0
    }
    counts.sneaker_evm_holders_retired = null
    if (stored) {
      const still = new Set(sneakersOnEvm.map((t) => t.nft_id))
      const gone = stored.sneaker.filter((id) => !still.has(id))
      let retired = 0
      if (gone.length > 0) {
        const { data, error: e2 } = await db.from("flow_items").update({ holder_address: null, holder_checked_at: nowIso, updated_at: nowIso })
          .eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "sneaker").in("nft_id", gone).like("holder_address", EVM_HOLDER_LIKE).select("nft_id")
        if (e2) throw new Error(`flow_items sneaker evm holder retire: ${e2.message}`)
        retired = Array.isArray(data) ? data.length : 0
      }
      counts.sneaker_evm_holders_retired = retired
    }

    // ── OpenSea sales ──
    const ballerIds = new Set(ballerz.map((t) => t.nft_id))
    const sneakerIds = new Set(sneakers.map((t) => t.nft_id))
    // Without a complete token list this run cannot tell a Baller from a Sneaker or another Gaia set,
    // so it reads no transfers and leaves the cursor where it is.
    if (!complete || list.block === null) return { ok: false, error: problems.join("; "), counts }
    const { data: cur, error: curErr } = await db.from("event_cursor").select("last_processed_block").eq("id", EVM_CURSOR_ID).maybeSingle()
    if (curErr) throw new Error(`evm cursor read: ${curErr.message}`)
    const last = Number(rec(cur).last_processed_block)
    if (!Number.isSafeInteger(last) || last <= 0) throw new Error("evm cursor unreadable")
    const target = Math.min(list.block, last + MAX_EVM_BLOCKS)
    counts.evm_cursor_before = last
    counts.evm_cursor_after = last
    const tl = await source.transfers(GAIA_EVM_CONTRACT, last + 1, target)
    if (!tl.complete) problems.push(`transfer list incomplete${tl.error ? `: ${tl.error}` : ""}`)
    const transfers = tl.items.map(parseEvmTransfer).filter((t): t is EvmTransfer => t !== null)
    counts.transfers_read = transfers.length
    const perTx = new Map<string, EvmTransfer[]>()
    for (const t of transfers) perTx.set(t.tx, [...(perTx.get(t.tx) ?? []), t])
    const candidates = [...perTx.entries()].filter(([, ts]) => ts.some((t) => ballerIds.has(t.nft_id) || sneakerIds.has(t.nft_id)) && ts.every((t) => t.from !== "0x0000000000000000000000000000000000000000"))
    counts.ballerz_transfer_txs = candidates.filter(([, ts]) => ts.some((t) => ballerIds.has(t.nft_id))).length
    counts.sneakerz_transfer_txs = candidates.filter(([, ts]) => ts.some((t) => sneakerIds.has(t.nft_id))).length

    const { data: have, error: haveErr } = await db.from("flow_item_sales").select("transaction_hash").eq("collection_id", BALLERZ_COLLECTION_ID).eq("venue", OPENSEA_VENUE)
    if (haveErr) throw new Error(`flow_item_sales read: ${haveErr.message}`)
    const known = new Set(((have ?? []) as Array<Record<string, unknown>>).map((r) => String(r.transaction_hash)))
    counts.sales_known_before = known.size

    const sales: Array<Record<string, unknown>> = []
    let txUnread = 0, notSeaport = 0, multiItem = 0, noFlow = 0, priceUnread = 0, failedTx = 0, offers = 0
    for (const [tx, ts] of candidates) {
      if (known.has(tx)) continue
      let raw: unknown
      try { raw = await source.transaction(tx) } catch { txUnread++; continue }
      const direct = seaportSale(raw)
      if (!direct.sale && direct.reason !== "no_flow_sent") { if (direct.reason === "not_seaport") notSeaport++; else failedTx++; continue }
      if (ts.length !== 1) { multiItem++; continue }
      // No FLOW sent with the call: an accepted offer, paid in wrapped FLOW inside the transaction.
      let v: { flow: number; buyer: string | null }
      if (direct.sale) v = direct
      else {
        let moved: unknown
        try { moved = await source.tokenTransfers(tx) } catch { txUnread++; continue }
        const paid = wflowPaid(moved)
        if (paid === null) { noFlow++; continue }
        v = paid
        offers++
      }
      const t = ts[0]
      if (!t.at || t.block === null) { txUnread++; continue }
      const usd = await flowUsdAt(t.at, fetchJson)
      if (usd === null) { priceUnread++; continue }
      sales.push({
        collection_id: BALLERZ_COLLECTION_ID, kind: sneakerIds.has(t.nft_id) ? "sneaker" : "baller", nft_id: t.nft_id,
        price_usd: Math.round(v.flow * usd * 100) / 100, currency: "FLOW", venue: OPENSEA_VENUE, is_primary: false,
        seller_address: t.from, buyer_address: t.to ?? v.buyer, transaction_hash: tx, block_height: t.block, sold_at: t.at,
      })
    }
    counts.sales_found = sales.length
    counts.sneaker_sales_found = sales.filter((r) => r.kind === "sneaker").length
    counts.sale_tx_unread = txUnread
    counts.not_seaport = notSeaport
    counts.sale_multi_item = multiItem
    counts.sale_no_flow_sent = noFlow
    counts.sales_from_accepted_offers = offers
    counts.sale_failed_tx = failedTx
    counts.sale_price_unread = priceUnread
    let salesWritten = 0
    if (sales.length > 0) {
      const { data, error } = await db.from("flow_item_sales").upsert(sales, { onConflict: "transaction_hash,kind,nft_id", ignoreDuplicates: true }).select("id")
      if (error) throw new Error(`flow_item_sales write: ${error.message}`)
      salesWritten = Array.isArray(data) ? data.length : 0
    }
    counts.sales_written = salesWritten
    if (txUnread > 0) problems.push(`${txUnread} sale transaction(s) unread`)
    if (priceUnread > 0) problems.push(`${priceUnread} sale(s) without a FLOW price`)

    // Move the cursor only past a range whose transfers were all read and whose sales were all priced
    // and stored (a failed write threw above); otherwise the next run reads the same range again.
    if (tl.complete && txUnread === 0 && priceUnread === 0 && target > last) {
      const { data: moved, error } = await db.from("event_cursor").update({ last_processed_block: target, updated_at: nowIso }).eq("id", EVM_CURSOR_ID).select("id")
      if (error || !Array.isArray(moved) || moved.length !== 1) problems.push(`evm cursor not advanced${error ? `: ${error.message}` : ""}`)
      else counts.evm_cursor_after = target
    }

    return { ok: problems.length === 0, error: problems.length > 0 ? problems.join("; ") : null, counts }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), counts }
  }
}

// ───────────────────────── OpenSea asks (2026-12-06) ─────────────────────────
//
// A Seaport listing is a signed order OpenSea holds, not a chain event, so asks come from
// OpenSea's API, which needs a key: OPENSEA_API_KEY (opensea.io → Settings → Developer).
// RUNNING since 2026-12-06 8:12 PM PT (Trevor set the key in Vercel); watched as
// `ballerz-opensea-asks`. Without the env var the route skips this step and claims nothing.
// OpenSea also issues a no-signup free-tier key from one call (`POST /api/v2/auth/keys`, 600
// reads an hour, expires after 7 days). The whole read below was proven with one from a cloud
// session (key 201 → contract → 4 listings), but that call answered `HTTP 429` to Vercel on 3 of
// 3 tries, and a key that dies weekly is not something a daily lane should depend on.
//
// History, same day: the first build read OpenSea's item PAGES (schema.org data). It worked from
// the measuring session and drew `HTTP 403` on 17 of 17 pages from Vercel, three runs. RPC did
// not route around that; the page reader was removed in favour of the API. ⚠ Kept from it: an
// unlisted item's page carries `offers.price` = the collection floor — a page price is not an ask.
//
// One read = the collection's whole live book (4 listings on 12-06: 3 Sneakerz, 1 Baller), so it
// is a census: an ask is stored when the book shows it for a Baller RPC holds as on EVM, and a
// stored ask is deleted when a COMPLETE book no longer shows it. An incomplete book stores what
// it read, deletes nothing and fails the run.

export const OPENSEA_ASKS_PIPELINE = "ballerz-opensea-asks"
const OPENSEA_API = "https://api.opensea.io/api/v2"

export { openSeaFlowItemUrl }

export interface OpenSeaApi {
  /** A key for this run. Never logged, never stored. */
  key(): Promise<string>
  get(url: string, key: string): Promise<unknown>
}

export interface OpenSeaAsk { nft_id: number; native: number; currency: string; seller: string | null; expiresAt: string | null }

/**
 * Pure: one API listing → an ask on a Gaia NFT, or null when it is not a plain live listing of
 * one token of this contract at a fixed price (a bundle, a criteria order, another contract, a
 * filled or cancelled order).
 */
export function parseOpenSeaListing(raw: unknown): OpenSeaAsk | null {
  const l = rec(raw)
  if (l.status !== undefined && l.status !== "ACTIVE") return null
  if (l.remaining_quantity !== undefined && Number(l.remaining_quantity) < 1) return null
  const params = rec(rec(l.protocol_data).parameters)
  const offer = Array.isArray(params.offer) ? params.offer : []
  if (offer.length !== 1) return null
  const item = rec(offer[0])
  if (Number(item.itemType) !== 2 || String(item.token ?? "").toLowerCase() !== GAIA_EVM_CONTRACT) return null
  const id = Number(item.identifierOrCriteria)
  if (!Number.isSafeInteger(id) || id < 0) return null
  const price = rec(rec(l.price).current)
  const decimals = Number(price.decimals)
  let units: bigint
  try { units = BigInt(String(price.value ?? "")) } catch { return null }
  if (typeof price.currency !== "string" || !Number.isInteger(decimals) || decimals < 6 || decimals > 36 || units <= BigInt(0)) return null
  const native = Number(units / BigInt(10) ** BigInt(decimals - 6)) / 1e6
  if (!(native > 0)) return null
  const end = Number(params.endTime)
  return {
    nft_id: id, native, currency: price.currency,
    seller: typeof params.offerer === "string" ? params.offerer.toLowerCase() : null,
    expiresAt: Number.isFinite(end) && end > 0 ? new Date(end * 1000).toISOString() : null,
  }
}

/** The collection's whole live book. `complete` is false when a page failed or the page cap was hit. */
export async function readOpenSeaBook(api: OpenSeaApi, key: string, slug: string): Promise<{ asks: OpenSeaAsk[]; listings: number; complete: boolean; error: string | null }> {
  const asks: OpenSeaAsk[] = []
  let listings = 0
  let next: string | null = null
  for (let page = 0; page < 40; page++) {
    let body: Record<string, unknown>
    try {
      body = rec(await api.get(`${OPENSEA_API}/listings/collection/${encodeURIComponent(slug)}/all?limit=100${next ? `&next=${encodeURIComponent(next)}` : ""}`, key))
    } catch (e) {
      return { asks, listings, complete: false, error: e instanceof Error ? e.message : String(e) }
    }
    if (!Array.isArray(body.listings)) return { asks, listings, complete: false, error: "opensea: no listings array" }
    listings += body.listings.length
    for (const l of body.listings) { const a = parseOpenSeaListing(l); if (a) asks.push(a) }
    if (typeof body.next !== "string" || body.next === "") return { asks, listings, complete: true, error: null }
    next = body.next
  }
  return { asks, listings, complete: false, error: "opensea: more than 40 pages" }
}

/** One pass: OpenSea's live book for the Gaia contract → asks on the Ballerz RPC holds as on EVM. Never throws. */
export async function runBallerzOpenSeaAsks(db: Db, api: OpenSeaApi, fetchJson: FetchJson, nowIso: string): Promise<EvmReport> {
  const counts: Record<string, number | string | null> = {}
  try {
    // Ballerz AND Sneakerz (2026-12-11) RPC holds as on EVM, each ask stored under its own kind.
    const kindOf = new Map<number, "baller" | "sneaker">()
    const heldOnEvm = await readEvmHeld(db)
    for (const kind of ["baller", "sneaker"] as const) for (const id of heldOnEvm[kind]) kindOf.set(id, kind)
    const onEvm = new Set(kindOf.keys())
    counts.ballerz_on_evm = [...kindOf.values()].filter((k) => k === "baller").length
    counts.sneakerz_on_evm = [...kindOf.values()].filter((k) => k === "sneaker").length

    let key: string
    try { key = await api.key() } catch (e) { throw new Error(`opensea key: ${e instanceof Error ? e.message : String(e)}`) }
    let slug: string | null = null
    try {
      const c = rec(await api.get(`${OPENSEA_API}/chain/flow/contract/${GAIA_EVM_CONTRACT}`, key)).collection
      slug = typeof c === "string" && c !== "" ? c : null
    } catch (e) { throw new Error(`opensea contract: ${e instanceof Error ? e.message : String(e)}`) }
    if (slug === null) throw new Error("opensea contract: no collection slug")

    const book = await readOpenSeaBook(api, key, slug)
    counts.listings_read = book.listings
    counts.book_complete = book.complete ? 1 : 0
    // Cheapest live ask per Baller / Sneaker on EVM; listings of anything RPC does not hold as on EVM are left out.
    const best = new Map<number, OpenSeaAsk>()
    for (const a of book.asks) {
      if (!onEvm.has(a.nft_id)) continue
      const cur = best.get(a.nft_id)
      if (!cur || (a.currency === cur.currency && a.native < cur.native)) best.set(a.nft_id, a)
    }
    counts.other_listings = book.asks.length - [...book.asks].filter((a) => onEvm.has(a.nft_id)).length
    counts.asks_found = best.size
    counts.sneaker_asks_found = [...best.keys()].filter((id) => kindOf.get(id) === "sneaker").length

    const usd = best.size > 0 && [...best.values()].some((a) => a.currency === "FLOW" || a.currency === "WFLOW") ? await flowUsdAt(nowIso, fetchJson) : null
    counts.flow_usd = usd
    const rows = [...best.values()].map((a) => ({
      collection_id: BALLERZ_COLLECTION_ID, kind: kindOf.get(a.nft_id) ?? "baller", nft_id: a.nft_id, venue: OPENSEA_VENUE,
      price_usd: usd !== null && (a.currency === "FLOW" || a.currency === "WFLOW") ? Math.round(a.native * usd * 100) / 100 : null,
      price_native: a.native, currency: a.currency, seller_name: a.seller, expires_at: a.expiresAt,
      venue_url: openSeaFlowItemUrl(a.nft_id), last_seen_at: nowIso,
    }))
    counts.asks_without_usd = rows.filter((r) => r.price_usd === null).length
    let written = 0
    if (rows.length > 0) {
      const { data, error: e } = await db.from("flow_item_asks").upsert(rows, { onConflict: "collection_id,kind,nft_id,venue" }).select("nft_id")
      if (e) throw new Error(`flow_item_asks write: ${e.message}`)
      written = Array.isArray(data) ? data.length : 0
    }
    counts.asks_written = written

    counts.asks_retired = null
    if (book.complete) {
      let retired = 0
      for (const kind of ["baller", "sneaker"] as const) {
        const { data: stored, error: se } = await db.from("flow_item_asks").select("nft_id").eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", kind).eq("venue", OPENSEA_VENUE)
        if (se) throw new Error(`flow_item_asks read: ${se.message}`)
        const gone = ((stored ?? []) as Array<Record<string, unknown>>).map((r) => Number(r.nft_id)).filter((id) => !(best.has(id) && kindOf.get(id) === kind))
        if (gone.length > 0) {
          const { data, error: de } = await db.from("flow_item_asks").delete().eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", kind).eq("venue", OPENSEA_VENUE).in("nft_id", gone).select("nft_id")
          if (de) throw new Error(`flow_item_asks retire: ${de.message}`)
          retired += Array.isArray(data) ? data.length : 0
        }
      }
      counts.asks_retired = retired
    }

    const problems: string[] = []
    if (!book.complete) problems.push(`OpenSea book incomplete${book.error ? `: ${book.error}` : ""}`)
    if (written !== rows.length) problems.push(`asks: ${written} of ${rows.length} written`)
    return { ok: problems.length === 0, error: problems.length > 0 ? problems.join("; ") : null, counts }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), counts }
  }
}
