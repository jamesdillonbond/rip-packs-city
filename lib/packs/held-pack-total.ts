// lib/packs/held-pack-total.ts
//
// SERVER-ONLY. Sealed packs held across a set of wallets, at the lowest live ask —
// wallet_held_pack_value(p_wallet) once per distinct Flow address, in parallel.
// Shared by /api/profile/held-pack-value (dashboard) and
// /api/public/profile/<username>/packs (public profile). Measured 2026-11-21:
// 0.2–3.1 s per wallet. A wallet whose read fails is counted in walletsFailed,
// never folded in as $0.

// The LOGGED bounded read: a failed cache read is an empty cache and a failed live read is "no value", and
// nothing logged either (lib/api/logged-bounded-read.ts).
import { after } from "next/server"
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"
import { isCadenceAddress, normalizeAddress } from "@/lib/address"
import { packsByCollection, sumHeldPacks, type CollectionPacks, type HeldPackValueRow, type HeldPacksTotal } from "@/lib/dashboard/held-packs"

// wallet_held_pack_value carries its own 20 s statement_timeout; wait just past it.
const READ_BUDGET_MS = 21_000
// Cap the fan-out (one Dapper wallet per account since 2026-11-07; older accounts a handful).
export const MAX_PACK_WALLETS = 12

/** Distinct Flow addresses only — a Solana or Aptos address cannot hold a pack. */
export function packWalletAddresses(raw: Array<string | null | undefined>): string[] {
  return Array.from(new Set(
    raw.map((a) => normalizeAddress(a ?? "")).filter((a) => a && isCadenceAddress(a)),
  )).slice(0, MAX_PACK_WALLETS)
}

// 2026-11-22 (inbox 2026-11-22T0440Z, Trevor "Apply it"): the biggest pack wallets take ~19 s
// and hit the function's 20 s ceiling. wallet_pack_value_cache is filled hourly in the
// background (refresh_wallet_pack_value_cache, no request ceiling there) and on each live
// success. A cache row younger than FRESH_MS is served as is; otherwise the live read runs,
// and if it FAILS a row up to STALE_OK_MS old is served instead — a failed read never adds $0.
// Since 2026-12-27 that same row also answers when the live read is still running after
// STALE_ANSWER_WAIT_MS (below); with no such row the whole read is waited for, as before.
export const CACHE_FRESH_MS = 30 * 60 * 1000
export const CACHE_STALE_OK_MS = 24 * 60 * 60 * 1000

// 2026-12-07: a HEAVY wallet's live read cannot finish. The 2,000-pack wallets cost ~19 s and
// 1.5 M buffers against the function's 20 s ceiling, and that read timed out 44 times in the 24 h
// to 11 AM PT 12-07, around the clock: every view in the back half of each hour (cache row
// > 30 min) re-ran it, it died at 20 s, and the stale fallback below served the cached row
// anyway — the same number, 20 s late. The hourly refresh (job 913, :16) runs these wallets
// FIRST since 12-07, so their row is <= ~60 min old; serve it for up to 90 min without a live read.
export const HEAVY_WALLET_PACKS = 1000
export const CACHE_HEAVY_FRESH_MS = 90 * 60 * 1000

// 2026-12-27: how long a visitor waits for the live read when a cached row under 24 h old exists.
// In the 22 h to 11:40 AM PT 12-27 the live read failed 22 times on /api/public/wallet-packs, every
// one at the function's 20 s ceiling, on ten wallets with 900 to 10,000 opened packs (none a saved
// wallet, so the hourly refresh does not cover them). 14 of the 22 were then answered from the
// cached row: the same number, 20 s late. An ordinary wallet's read takes 0.2 to 3.1 s (11-21), so a
// read still running at 5 s is one of the slow ones. Past the wait the cached row answers and the
// read goes on behind the response, so a read that does finish still refreshes the cache.
export const STALE_ANSWER_WAIT_MS = 5_000

type CacheRow = { wallet_addr: string; value: HeldPackValueRow; computed_at: string }

/** Pure: the cached row's own pack count says its live read cannot finish under the ceiling. */
export function isHeavyWallet(cached: CacheRow | undefined): boolean {
  const n = Number((cached?.value as { count?: unknown } | undefined)?.count)
  return Number.isFinite(n) && n >= HEAVY_WALLET_PACKS
}

/** Pure: which cached value (if any) to serve, given the live answer and the clock. */
export function pickHeldValue(
  cached: CacheRow | undefined,
  live: HeldPackValueRow | null | "skipped",
  now: number,
): HeldPackValueRow | null {
  const age = cached ? now - Date.parse(cached.computed_at) : Infinity
  if (live === "skipped") {
    const freshFor = isHeavyWallet(cached) ? CACHE_HEAVY_FRESH_MS : CACHE_FRESH_MS
    return cached && age < freshFor ? cached.value : null
  }
  if (live) return live
  return cached && age < CACHE_STALE_OK_MS ? cached.value : null
}

/**
 * Pure: the context line for a live read that did not answer (2026-12-26).
 *
 * The read wrapper already logs the failure itself, but that line carries no wallet: 18 statement
 * timeouts in 23 hours on /api/public/wallet-packs could not be told apart (one wallet read after
 * every deploy, or many wallets?), and the visitor's outcome was not on record either. A failed read
 * that the cached row covered and one that answered nothing are different events. Wallet addresses
 * are public chain data and already sit in this log's request paths.
 */
export function failedLiveReadNote(addr: string, cached: CacheRow | undefined, answered: boolean, now: number): string {
  const packs = Number((cached?.value as { count?: unknown } | undefined)?.count)
  const ageMin = cached ? Math.round((now - Date.parse(cached.computed_at)) / 60_000) : null
  const row = cached
    ? `cached row ${Number.isFinite(packs) ? `${packs} packs` : "with no pack count"}, ${ageMin} min old`
    : "no cached row"
  return `live pack value read failed for ${addr}: ${row}; ${answered ? "answered from the cached row" : "answered nothing (wallet counted as not read)"}`
}

/** Pure: the line for a live read that was still running when the cached row answered (2026-12-27). */
export function slowLiveReadNote(addr: string, cached: CacheRow, waitMs: number, now: number): string {
  const packs = Number((cached.value as { count?: unknown } | undefined)?.count)
  const ageMin = Math.round((now - Date.parse(cached.computed_at)) / 60_000)
  return `live pack value read for ${addr} still running after ${waitMs} ms: answered from the cached row (${Number.isFinite(packs) ? `${packs} packs` : "no pack count"}, ${ageMin} min old); the read goes on and refreshes the cache if it finishes`
}

/** Keep a promise alive past the response where there is a request to outlive; elsewhere it just runs. */
function finishBehindTheResponse(work: Promise<unknown>): void {
  try {
    after(() => work)
  } catch {
    // No request scope (a script, a test): the promise is already running and never rejects.
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readHeldPackTotal(sb: any, addrs: string[], label: string, now: number = Date.now(), staleWaitMs: number = STALE_ANSWER_WAIT_MS): Promise<HeldPacksTotal> {
  // One cache read for every address. A failed cache read is an empty cache, never an error.
  const cache = new Map<string, CacheRow>()
  if (addrs.length > 0) {
    try {
      const { data, error } = await boundedRead(
        sb.from("wallet_pack_value_cache").select("wallet_addr, value, computed_at").in("wallet_addr", addrs),
        `${label}/wallet_pack_value_cache`,
      )
      if (!error && Array.isArray(data)) {
        for (const r of data as CacheRow[]) {
          if (r && typeof r.wallet_addr === "string" && r.value && typeof r.value === "object" && Number.isFinite(Date.parse(r.computed_at))) {
            cache.set(r.wallet_addr, r)
          }
        }
      }
    } catch {
      /* empty cache */
    }
  }
  // The live read for one wallet. Never rejects: null is a read that did not answer. A success is
  // written to the cache here, so a read that finishes behind the response still refreshes it.
  const readLive = async (addr: string): Promise<HeldPackValueRow | null> => {
    let live: HeldPackValueRow | null = null
    try {
      const { data, error } = await boundedRead(
        sb.rpc("wallet_held_pack_value", { p_wallet: addr }),
        `${label}/wallet_held_pack_value`,
        READ_BUDGET_MS,
      )
      if (!error && data && typeof data === "object" && !("error" in data)) live = data as HeldPackValueRow
    } catch {
      live = null
    }
    if (live) {
      // Best effort: a failed cache write changes nothing the reader sees.
      try {
        const { error: cacheError } = await sb.from("wallet_pack_value_cache")
          .upsert({ wallet_addr: addr, value: live, computed_at: new Date(now).toISOString() }, { onConflict: "wallet_addr" })
        if (cacheError) console.error(`[${label}] wallet_pack_value_cache write failed:`, cacheError.message)
      } catch {
        /* ignore */
      }
    }
    return live
  }
  const answers = await Promise.all(addrs.map(async (addr): Promise<HeldPackValueRow | null> => {
    const cached = cache.get(addr)
    const fresh = pickHeldValue(cached, "skipped", now)
    if (fresh) return fresh
    const reading = readLive(addr)
    // The row a FAILED live read would be answered from (under 24 h old), or null.
    const fallback = pickHeldValue(cached, null, now)
    if (cached && fallback !== null) {
      // Wait a bounded time for the live read; past it the same row answers now, not 20 s from now.
      let timer: ReturnType<typeof setTimeout> | undefined
      const waited = new Promise<"waited">((resolve) => { timer = setTimeout(() => resolve("waited"), staleWaitMs) })
      const first = await Promise.race([reading, waited])
      clearTimeout(timer)
      if (first === "waited") {
        console.warn(`[${label}] ${slowLiveReadNote(addr, cached, staleWaitMs, now)}`)
        // warn, not error, for the same reason as below. The visitor has been answered already.
        finishBehindTheResponse(reading.then((late) => {
          if (!late) console.warn(`[${label}] ${failedLiveReadNote(addr, cached, true, now)}`)
        }))
        return fallback
      }
    }
    const live = await reading
    const answer = pickHeldValue(cached, live, now)
    // warn, not error: the wrapper's own line is the error; this one says WHICH wallet and what the
    // visitor got, without doubling the error count.
    if (!live) console.warn(`[${label}] ${failedLiveReadNote(addr, cached, answer !== null, now)}`)
    return answer
  }))
  const byWallet: Record<string, Record<string, CollectionPacks> | null> = {}
  addrs.forEach((addr, i) => {
    const a = answers[i]
    if (a === null) { byWallet[addr] = null; return }
    const split = packsByCollection(a)
    if (split) byWallet[addr] = split
  })
  return { ...sumHeldPacks(answers), byWallet }
}
