// lib/flow-items/openings.ts
//
// MFL Pack openings and the Players each produced (2026-11-28). Pack value is MEASURED from what
// openings returned, not modelled from slot odds (the odds are by rarity and no first-party
// source maps rarity to rating).
//
// Chain shape (probe 11-28, three openings):
//   * MFLPack.Opened(id) burns the pack; the opener is the MFLPack.Withdraw `from` in that tx;
//   * ~25 blocks later MFL's distribution wallet (MFL_DISTRIBUTOR_WALLETS) signs a SEPARATE tx
//     that withdraws the Players from itself and deposits them to the opener.
// This module reads both sides for a block range; public.get_mfl_pack_openings pairs them.
//
// Honesty rules (same as the sales half, lib/flow-items/ingest.ts):
//   * a failed event window is reported (firstFailed) — never read as "no openings";
//   * a tx that cannot be read after retries is reported (firstTxFailedHeight) — the caller
//     holds its cursor below it, so a dropped opening is never a finished run;
//   * a delivered Player's traits are read from its new holder NOW (the opener has just
//     received it) and NULL when that read fails — never guessed.

import { normalizeFlowEventAddress } from "@/lib/address"
import { CHUNK_SIZE, decodePayload, fetchEventRange, fetchTxEvents, readFromHolders, type RawTxEvent } from "@/lib/flow-items/chain"
import { pool, type ItemRow } from "@/lib/flow-items/ingest"
import { MFL_COLLECTION_ID, MFL_DISTRIBUTOR_WALLETS, intTrait, parsePositions } from "@/lib/flow-items/registry"

export const PACK_OPENED = "A.8ebcbfd516b1da27.MFLPack.Opened"
/** MFLPack.Minted(id, packTemplateID): which pack product a Pack is (20261129060500). */
export const PACK_MINTED = "A.8ebcbfd516b1da27.MFLPack.Minted"
export const PACK_WITHDRAW = "A.8ebcbfd516b1da27.MFLPack.Withdraw"
export const PLAYER_WITHDRAW = "A.8ebcbfd516b1da27.MFLPlayer.Withdraw"
export const PLAYER_DEPOSIT = "A.8ebcbfd516b1da27.MFLPlayer.Deposit"

export interface OpenRow { open_tx: string; pack_id: number; opener: string; block_height: number; opened_at: string }
export interface MintRow { pack_id: number; template_id: number; block_height: number; minted_at: string }
export interface DeliveryRow { delivery_tx: string; from_address: string; to_address: string; player_ids: number[]; block_height: number; delivered_at: string }

const addr = (v: unknown): string | null => (typeof v === "string" && v ? normalizeFlowEventAddress(v) : null)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function withRetry<T>(fn: () => Promise<T | null>, attempts = 4): Promise<T | null> {
  for (let a = 0; a < attempts; a++) {
    try {
      const v = await fn()
      if (v !== null) return v
    } catch {
      /* retried below */
    }
    if (a < attempts - 1) await sleep(400 * 2 ** a + Math.floor(Math.random() * 200))
  }
  return null
}

/** Pure: the opener of a pack from its open tx's events (the MFLPack.Withdraw `from`). */
export function openerFromTx(events: RawTxEvent[], packId: string): string | null {
  for (const e of events) {
    if (e.type !== PACK_WITHDRAW) continue
    const p = decodePayload(e.payload)
    if (p && String(p.id) === packId) return addr(p.from)
  }
  return null
}

/** Pure: recipient → Player ids for the Players a distributor withdrew in this tx. */
export function deliveriesFromTx(events: RawTxEvent[]): { from: string; byRecipient: Map<string, number[]> } | null {
  let from: string | null = null
  const sent = new Set<string>()
  for (const e of events) {
    if (e.type !== PLAYER_WITHDRAW) continue
    const p = decodePayload(e.payload)
    const f = p ? addr(p.from) : null
    if (p && f && MFL_DISTRIBUTOR_WALLETS.has(f)) {
      from = f
      sent.add(String(p.id))
    }
  }
  if (!from) return null
  const byRecipient = new Map<string, number[]>()
  for (const e of events) {
    if (e.type !== PLAYER_DEPOSIT) continue
    const p = decodePayload(e.payload)
    const to = p ? addr(p.to) : null
    const id = p ? String(p.id) : ""
    // Deposits to null are the tx's own intermediate moves; a deposit back to the distributor is not a delivery.
    if (!to || MFL_DISTRIBUTOR_WALLETS.has(to) || !sent.has(id) || !/^\d+$/.test(id)) continue
    const list = byRecipient.get(to) ?? []
    if (!list.includes(Number(id))) list.push(Number(id))
    byRecipient.set(to, list)
  }
  return { from, byRecipient }
}

export interface OpeningsScan {
  mints: MintRow[]
  opens: OpenRow[]
  deliveries: DeliveryRow[]
  items: ItemRow[]
  counts: { windows: number; minted_events: number; opened_events: number; distributor_withdrawals: number; tx_read_failed: number; opener_not_found: number; holder_read_failed: number }
  firstFailed: number | null
  firstError: string | null
  firstTxFailedHeight: number | null
}

export async function scanOpenings(from: number, to: number, concurrency = 6, nowIso = new Date().toISOString()): Promise<OpeningsScan> {
  const counts: OpeningsScan["counts"] = { windows: 0, minted_events: 0, opened_events: 0, distributor_withdrawals: 0, tx_read_failed: 0, opener_not_found: 0, holder_read_failed: 0 }
  const jobs: Array<{ event: string; start: number; end: number }> = []
  for (let s = from; s <= to; s += CHUNK_SIZE) {
    const e = Math.min(s + CHUNK_SIZE - 1, to)
    jobs.push({ event: PACK_MINTED, start: s, end: e }, { event: PACK_OPENED, start: s, end: e }, { event: PLAYER_WITHDRAW, start: s, end: e })
  }
  counts.windows = jobs.length
  let firstFailed: number | null = null
  let firstError: string | null = null
  const openTxs = new Map<string, { packId: string; height: number; ts: string }>()
  const deliveryTxs = new Map<string, { height: number; ts: string }>()
  const mints = new Map<number, MintRow>()

  await pool(jobs, concurrency, async (j) => {
    let blocks: Awaited<ReturnType<typeof fetchEventRange>> | undefined
    let lastErr: unknown = null
    for (let a = 0; a < 4 && blocks === undefined; a++) {
      try {
        blocks = await fetchEventRange(j.event, j.start, j.end)
      } catch (err) {
        lastErr = err
        await sleep(400 * 2 ** a + Math.floor(Math.random() * 200))
      }
    }
    if (blocks === undefined) {
      if (firstFailed === null || j.start < firstFailed) {
        firstFailed = j.start
        firstError = lastErr instanceof Error ? lastErr.message : String(lastErr)
      }
      return
    }
    for (const b of blocks) {
      for (const ev of b.events ?? []) {
        const p = decodePayload(ev.payload)
        if (!p) continue
        if (j.event === PACK_MINTED) {
          const id = String(p.id ?? "")
          const t = String(p.packTemplateID ?? "")
          if (/^\d+$/.test(id) && /^\d+$/.test(t)) {
            counts.minted_events++
            mints.set(Number(id), { pack_id: Number(id), template_id: Number(t), block_height: Number(b.block_height), minted_at: new Date(b.block_timestamp).toISOString() })
          }
        } else if (j.event === PACK_OPENED) {
          counts.opened_events++
          openTxs.set(ev.transaction_id, { packId: String(p.id), height: Number(b.block_height), ts: new Date(b.block_timestamp).toISOString() })
        } else {
          const f = addr(p.from)
          if (f && MFL_DISTRIBUTOR_WALLETS.has(f)) {
            counts.distributor_withdrawals++
            deliveryTxs.set(ev.transaction_id, { height: Number(b.block_height), ts: new Date(b.block_timestamp).toISOString() })
          }
        }
      }
    }
  })

  let firstTxFailedHeight: number | null = null
  const failTx = (h: number) => {
    counts.tx_read_failed++
    if (firstTxFailedHeight === null || h < firstTxFailedHeight) firstTxFailedHeight = h
  }

  const opens: OpenRow[] = []
  await pool([...openTxs.entries()], 8, async ([tx, o]) => {
    const ev = await withRetry(() => fetchTxEvents(tx))
    if (!ev) return failTx(o.height)
    const opener = openerFromTx(ev, o.packId)
    if (!opener || !/^\d+$/.test(o.packId)) {
      counts.opener_not_found++
      return
    }
    opens.push({ open_tx: tx, pack_id: Number(o.packId), opener, block_height: o.height, opened_at: o.ts })
  })

  const deliveries: DeliveryRow[] = []
  await pool([...deliveryTxs.entries()], 8, async ([tx, d]) => {
    const ev = await withRetry(() => fetchTxEvents(tx))
    if (!ev) return failTx(d.height)
    const r = deliveriesFromTx(ev)
    if (!r) return
    for (const [toAddr, ids] of r.byRecipient) {
      deliveries.push({ delivery_tx: tx, from_address: r.from, to_address: toAddr, player_ids: ids.sort((a, b) => a - b), block_height: d.height, delivered_at: d.ts })
    }
  })

  // Traits of every delivered Player, read from the recipient now (batches of 40, 4 in flight).
  const wanted = deliveries.flatMap((d) => d.player_ids.map((id) => ({ holder: d.to_address, id })))
  const batches: (typeof wanted)[] = []
  for (let i = 0; i < wanted.length; i += 40) batches.push(wanted.slice(i, i + 40))
  const items: ItemRow[] = []
  await pool(batches, 4, async (batch) => {
    try {
      const res = await readFromHolders(batch.map((x) => ({ holder: x.holder, kind: "player" as const, id: String(x.id) })))
      res.forEach((r, i) => {
        if (!r.found || !r.traits) return
        const traits = r.traits
        items.push({
          collection_id: MFL_COLLECTION_ID,
          kind: "player",
          nft_id: batch[i].id,
          name: r.name ?? null,
          image_url: r.img ?? null,
          traits,
          overall: intTrait(traits.overall),
          positions: parsePositions(traits.positions),
          division: null,
          pack_template_id: null,
          template_id: null,
          holder_address: batch[i].holder,
          holder_checked_at: nowIso,
          traits_read_at: nowIso,
          updated_at: nowIso,
        })
      })
    } catch {
      counts.holder_read_failed += batch.length
    }
  })

  return { mints: [...mints.values()], opens, deliveries, items, counts, firstFailed, firstError, firstTxFailedHeight }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/** Writes openings and deliveries (duplicates ignored) and the delivered Players' traits. THROWS on any write error. */
export async function writeOpenings(db: Db, scan: Pick<OpeningsScan, "opens" | "deliveries" | "items"> & { mints?: MintRow[] }) {
  let mints = 0
  const mintRows = scan.mints ?? []
  for (let i = 0; i < mintRows.length; i += 1000) {
    const { data, error } = await db.from("mfl_pack_mints").upsert(mintRows.slice(i, i + 1000), { onConflict: "pack_id", ignoreDuplicates: true }).select("pack_id")
    if (error) throw new Error(`mfl_pack_mints write: ${error.message}`)
    mints += Array.isArray(data) ? data.length : 0
  }
  let opens = 0
  let deliveries = 0
  if (scan.opens.length) {
    const { data, error } = await db.from("mfl_pack_opens").upsert(scan.opens, { onConflict: "open_tx", ignoreDuplicates: true }).select("open_tx")
    if (error) throw new Error(`mfl_pack_opens write: ${error.message}`)
    opens = Array.isArray(data) ? data.length : 0
  }
  if (scan.deliveries.length) {
    const { data, error } = await db.from("mfl_player_deliveries").upsert(scan.deliveries, { onConflict: "delivery_tx,to_address", ignoreDuplicates: true }).select("delivery_tx")
    if (error) throw new Error(`mfl_player_deliveries write: ${error.message}`)
    deliveries = Array.isArray(data) ? data.length : 0
  }
  let items = 0
  for (let i = 0; i < scan.items.length; i += 500) {
    const { data, error } = await db.from("flow_items").upsert(scan.items.slice(i, i + 500), { onConflict: "collection_id,kind,nft_id" }).select("nft_id")
    if (error) throw new Error(`flow_items write: ${error.message}`)
    items += Array.isArray(data) ? data.length : 0
  }
  return { mints, opens, deliveries, items }
}
