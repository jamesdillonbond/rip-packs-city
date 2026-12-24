// A database answer kept for a few minutes, that is never served past its last day.
//
// Used by the Analytics pack summary (lib/analytics/packs-summary.ts) and the
// liquidity panel (lib/analytics/liquidity-distribution.ts): two reads that cost
// 6 to 20 s whenever the database has not served them recently.
//
// WHAT `unstable_cache` DOES, read from its source (next 16,
// server/web/spec-extension/unstable-cache.js), not from its name:
//   - nothing kept: it runs the read, hands the result back and keeps it;
//   - something kept, however OLD: it hands the kept value back AT ONCE and, if
//     the value is past `revalidate`, starts the read again behind the request.
//     It never waits for that read, and if the read fails it logs and keeps the
//     old value. A route handler is never told which of the two it got.
//   - the kept copy is shared across regions and survives a deploy.
//
// So the age of a kept answer is unbounded: one request an hour after the last
// gets an hour-old answer, and one after a quiet night gets last night's.
//
// ⚠ 2026-12-24, the first version of the pack summary (pushed 1:04 PM PT)
// answered an ERROR when the kept answer was more than an hour old. That turned
// "the first visitor after a quiet hour waits for the read" into "the first
// visitor after a quiet hour is told the panel failed", and every request until
// the background read landed got the same. Found by reading the source above
// 20 minutes later, before any request had hit it. The rule now:
//
//   a kept answer no older than `maxAgeMs` is served as it is (it carries the
//   time it was read); an older one, or one that cannot say when it was read, is
//   NOT served and NOT refused: the request waits for a fresh read.
//
// That fresh read is the one `unstable_cache` has just started behind the
// request. Both go through `readShared`, which lets one read per key run at a
// time on an instance, so the wait costs no second walk and the fresh answer is
// kept for the next request.
//
// ⚠ KEYS MUST COME FROM A CLOSED SET (a registry key, a constant). The helper
// holds the newest answer per key for the life of the server instance, so a key
// taken straight from a query string would let a caller grow that map without
// bound. Both users validate the key first. And ask whether the read needs
// keeping at all: the marketplace status was kept and costs 1.5 ms to read
// (lib/marketplace-status.ts); the keep was removed, not moved here.
//
// A FAILED READ THROWS and is never kept: `unstable_cache` stores a resolved
// value only. `read` must therefore throw on an error AND on an answer of the
// wrong shape, so an empty stand-in can never be kept as the market's state.

import { unstable_cache } from "next/cache"

export interface KeptReadOptions<T> {
  /** Names the kept copy. Must be unique per reader: bump it when the answer's shape changes. */
  cacheKey: string
  /** Log prefix, e.g. "analytics/packs/summary". */
  label: string
  /** How long an answer is served before a refresh is started behind the next request. */
  keepSeconds: number
  /** Past this age a kept answer is not served: the request waits for a fresh read. */
  maxAgeMs: number
  /** The database read for one key. Throws on a failed read or an answer of the wrong shape. */
  read: (key: string) => Promise<T>
  /** When the answer was read, in ms, or null when it cannot say. */
  readAtMs: (value: T) => number | null
}

export interface KeptReader<T> {
  /** The answer for `key`: kept if young enough, otherwise freshly read. Throws when the read fails. */
  (key: string): Promise<T>
  /** One read of `key`, shared with any read of it already running on this instance. Not kept. */
  readNow: (key: string) => Promise<T>
}

export function keptReader<T>(opts: KeptReadOptions<T>): KeptReader<T> {
  const reading = new Map<string, Promise<T>>()
  // The newest answer each key's reads have produced on this instance, numbered,
  // so a request can tell that a read FINISHED while it was looking at the kept
  // copy (the refresh behind it can be done before the request gets to join it).
  const finished = new Map<string, { n: number; value: T }>()

  const readShared = (key: string): Promise<T> => {
    let p = reading.get(key)
    if (!p) {
      p = opts
        .read(key)
        .then((value) => {
          finished.set(key, { n: (finished.get(key)?.n ?? 0) + 1, value })
          return value
        })
        .finally(() => {
          reading.delete(key)
        })
      reading.set(key, p)
    }
    return p
  }

  const kept = unstable_cache((key: string) => readShared(key), [opts.cacheKey], {
    revalidate: opts.keepSeconds,
  })

  const reader = async (key: string): Promise<T> => {
    const finishedBefore = finished.get(key)?.n ?? 0
    const value = await kept(key)
    // A read that finished while this request was in flight is the fresh answer,
    // whether it was this request's own (nothing was kept) or the refresh behind it.
    const done = finished.get(key)
    if (done && done.n > finishedBefore) return done.value
    const at = opts.readAtMs(value)
    const age = at === null ? null : Date.now() - at
    if (age !== null && age <= opts.maxAgeMs) return value
    console.warn(
      `[${opts.label}] kept answer for ${key} is ${age === null ? "of unknown age" : `${Math.round(age / 60_000)} min old`}; waiting for a fresh read`
    )
    return readShared(key)
  }
  reader.readNow = readShared
  return reader
}
