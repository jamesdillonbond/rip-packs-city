// lib/insights/pinnacle-burns.ts
//
// The read behind /insights/pinnacle-burns, its JSON twin and the concierge (2026-12-24): get_pinnacle_burn_board over
// pinnacle_burn_events, the pins destroyed on chain since 12-10 (lib/pinnacle/burns-ingest.ts, every 15 min).
//
// ⛔ The chain records THAT a pin was destroyed, not why. The burns began the week Disney Pinnacle announced The Forge
//    (recast a pin for Prisms), and copy says exactly that — never "recast in The Forge" as a fact about a pin.
// ⛔ While the lane is behind the chain (its first hours, or after an outage) the totals are a floor and the last 24 hours
//    are not known: `caught_up` is false and burned_24h is null, never 0.
// THROWS on a failed read or an unexpected body. The page dates the count (read_at).

import { supabaseAdmin } from "@/lib/supabase"
import { num } from "@/lib/insights/pinnacle-boards"

export interface PinnacleBurnRow {
  render_id: string
  name: string | null
  set_name: string | null
  variant: string | null
  edition_type: string | null
  is_chaser: boolean | null
  burned: number
  burned_24h: number | null
  minted: number | null
  /** Share of every copy ever minted, by this count; null when the mint count is unknown. */
  pct_burned: number | null
  fmv_usd: number | null
  floor_ask_usd: number | null
}

/** Blocks the lane may trail the chain and still be called current: ~2.2 hours at 0.8 s a block. A tick is ~1,100. */
export const CAUGHT_UP_BLOCKS = 10_000

export interface PinnacleBurnsPayload {
  /** When the lane last read the chain; null while it is behind (the time of the read is not the time it reached). */
  read_at: string | null
  /** False while the lane is still reading history. Null heights count as behind. */
  caught_up: boolean
  first_burn_at: string | null
  last_burn_at: string | null
  burned: number
  burned_24h: number | null
  editions: number
  wallets: number
  priced: number
  fmv_usd: number
  /** Disney Pinnacle's own all-time count, every burn before 12-10 included. */
  issuer_burned_all_time: number | null
  issuer_counted_at: string | null
  days: { day: string; burned: number }[]
  finishes: { finish: string; burned: number }[]
  sets: { set_name: string; burned: number }[]
  rows: PinnacleBurnRow[]
}

export const EMPTY_BURNS: PinnacleBurnsPayload = {
  read_at: null, caught_up: false, first_burn_at: null, last_burn_at: null, burned: 0, burned_24h: null, editions: 0, wallets: 0, priced: 0, fmv_usd: 0,
  issuer_burned_all_time: null, issuer_counted_at: null,
  days: [], finishes: [], sets: [], rows: [],
}

export function shapeBurns(raw: unknown): PinnacleBurnsPayload {
  const r = raw as Record<string, unknown> | null
  if (!r || !Array.isArray(r.rows) || !Array.isArray(r.days) || num(r.burned) == null) throw new Error("pinnacle burns: unexpected payload")
  const list = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : [])
  const str = (v: unknown) => (typeof v === "string" && v ? v : null)
  const readTo = num(r.read_to_height)
  const chain = num(r.chain_height)
  const caughtUp = readTo != null && chain != null && chain - readTo <= CAUGHT_UP_BLOCKS
  return {
    read_at: caughtUp ? str(r.read_at) : null,
    caught_up: caughtUp,
    first_burn_at: str(r.first_burn_at),
    last_burn_at: str(r.last_burn_at),
    burned: Number(r.burned),
    burned_24h: caughtUp ? num(r.burned_24h) : null,
    editions: Number(r.editions ?? 0),
    wallets: Number(r.wallets ?? 0),
    priced: Number(r.priced ?? 0),
    fmv_usd: Number(r.fmv_usd ?? 0),
    issuer_burned_all_time: num(r.issuer_burned_all_time),
    issuer_counted_at: str(r.issuer_counted_at),
    days: list(r.days).map((d) => ({ day: String(d.day), burned: Number(d.burned) })),
    finishes: list(r.finishes).map((d) => ({ finish: String(d.finish), burned: Number(d.burned) })),
    sets: list(r.sets).map((d) => ({ set_name: String(d.set_name), burned: Number(d.burned) })),
    rows: list(r.rows).map((x) => {
      const minted = num(x.minted)
      const burned = Number(x.burned)
      return {
        render_id: String(x.render_id),
        name: str(x.name),
        set_name: str(x.set_name),
        variant: str(x.variant),
        edition_type: str(x.edition_type),
        is_chaser: typeof x.is_chaser === "boolean" ? x.is_chaser : null,
        burned,
        burned_24h: caughtUp ? num(x.burned_24h) : null,
        minted,
        pct_burned: minted != null && minted > 0 ? Math.round((burned / minted) * 1000) / 10 : null,
        fmv_usd: num(x.fmv_usd),
        floor_ask_usd: num(x.floor_ask_usd),
      }
    }),
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchPinnacleBurns(db: any = supabaseAdmin, limit = 100): Promise<PinnacleBurnsPayload> {
  const { data, error } = await db.rpc("get_pinnacle_burn_board", { p_limit: limit })
  if (error) throw new Error(`pinnacle burns: ${error.message}`)
  return shapeBurns(data)
}
