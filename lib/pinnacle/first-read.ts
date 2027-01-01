// Read a Pinnacle wallet RPC has never read: the chain's pins, stored named and priced in one write each.
//
// 2026-12-31. The regular walk reads each pin's traits (~125 pins per 3 s) and leaves which pin it is, and its
// price, to two hourly lanes: measured tonight, 11,873 pins took 6 min 20 s and 25,628 pins hit the 10-minute
// wall unpriced. This asks the chain only for the pin's EDITION number and serial (8,000 pins in ~2 s);
// pinnacle_catalog is unique on edition_id and carries everything else. See the migration that adds
// write_pinnacle_first_read for what was compared before trusting it.

import fcl from "@/lib/chains/flow/flow"
import * as t from "@onflow/types"

/** [[total, 0, 0], [nft_id, edition_id, serial (0 = none)], …] for ids[start, start + count). No collection → [[0, 0, 0]]. */
export const GET_PINNACLE_EDITIONS_RANGE = `
import NonFungibleToken from 0x1d7e57aa55817448
import Pinnacle from 0xedf9df96c92f4595

access(all) fun main(addr: Address, start: Int, count: Int): [[UInt64]] {
    let col = getAccount(addr).capabilities.borrow<&{NonFungibleToken.Collection}>(/public/PinnacleCollection)
    if col == nil { return [[0, 0, 0]] }
    let ids = col!.getIDs()
    let out: [[UInt64]] = [[UInt64(ids.length), 0, 0]]
    var end = start + count
    if end > ids.length { end = ids.length }
    var i = start
    while i < end {
        if let pin = col!.borrowNFT(ids[i]) as? &Pinnacle.NFT {
            out.append([pin.id, UInt64(pin.editionID), pin.serialNumber ?? 0])
        }
        i = i + 1
    }
    return out
}
`.trim()

/** 8,000 fits Flow's computation budget on a 25,609-pin wallet and 16,000 does not (12-31); half that is the start. */
const WINDOW = 4_000
const WINDOW_FLOOR = 250
const WRITE_CHUNK = 1_000
const QUERY_TIMEOUT_MS = 45_000

export type FirstReadResult = {
  onChain: number | null
  read: number
  written: number
  /** Every pin the chain listed was read and stored. */
  complete: boolean
  error: string | null
}

type Query = (wallet: string, start: number, count: number) => Promise<unknown>

const chainQuery: Query = (wallet, start, count) =>
  fcl.query({
    cadence: GET_PINNACLE_EDITIONS_RANGE,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    args: (arg: any) => [arg(wallet, t.Address), arg(String(start), t.Int), arg(String(count), t.Int)],
  })

async function bounded<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("chain read timed out")), QUERY_TIMEOUT_MS) }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Never throws. Each window is stored before the next is read, so a stop keeps everything read so far. */
export async function readWalletPins(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  wallet: string,
  deadlineAt: number,
  query: Query = chainQuery,
): Promise<FirstReadResult> {
  const out: FirstReadResult = { onChain: null, read: 0, written: 0, complete: false, error: null }
  const seen = new Set<string>()
  let window = WINDOW
  let start = 0
  let retried = false
  try {
    for (;;) {
      if (Date.now() > deadlineAt) return { ...out, error: "stopped at its deadline" }
      let raw: unknown
      try {
        raw = await bounded(query(wallet, start, window))
      } catch (e) {
        // A computation limit is about the window, not the wallet. Anything else gets one retry.
        const message = e instanceof Error ? e.message : String(e)
        if (/computation/i.test(message) && window > WINDOW_FLOOR) { window = Math.floor(window / 2); continue }
        if (!retried) { retried = true; continue }
        throw e
      }
      retried = false
      const rows = Array.isArray(raw) ? (raw as unknown[][]).map((r) => (Array.isArray(r) ? r.map(String) : [])) : []
      const total = Number(rows[0]?.[0])
      if (rows.length === 0 || !Number.isFinite(total)) throw new Error("chain read: unreadable answer")
      out.onChain = total
      // A sale between two windows can shift the list by one, so an id may come twice.
      const pins = rows.slice(1).filter((r) => r.length >= 3 && !seen.has(r[0]))
      for (const r of pins) seen.add(r[0])
      for (let i = 0; i < pins.length; i += WRITE_CHUNK) {
        if (Date.now() > deadlineAt) return { ...out, error: "stopped at its deadline" }
        const { data, error } = await db.rpc("write_pinnacle_first_read", { p_wallet: wallet, p_pins: pins.slice(i, i + WRITE_CHUNK) })
        if (error) throw new Error(`write: ${error.message}`)
        out.written += Number(data) || 0
        out.read += Math.min(WRITE_CHUNK, pins.length - i)
      }
      start += window
      if (start >= total) break
    }
    out.complete = true
  } catch (e) {
    out.error = e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300)
  }
  return out
}
