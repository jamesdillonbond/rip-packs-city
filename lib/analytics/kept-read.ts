// A database answer kept for a few minutes, that is never served past its last day.
//
// Used by the Analytics pack summary (lib/analytics/packs-summary.ts), the
// liquidity panel (lib/analytics/liquidity-distribution.ts) and, since
// 2026-12-25, the sales summary (lib/analytics/sales-summary.ts): reads that cost
// 6 to 20 s, or time out, whenever the database has not served them recently.
// Also, since the evening of 2026-12-25, the Candy league / brand board
// (lib/candy/properties.ts), which sets no `lastAnswerMs`: no page that shows it
// shows when it was read. And, since 2026-12-26, the Panini league page and its
// teams section (lib/panini/properties.ts), keyed by a slug FROM THE URL: read
// "KEYS" below for why that is safe there, and `isAnswer` for what it needed.
//
// WHAT `unstable_cache` DOES, read from its source (next 16,
// server/web/spec-extension/unstable-cache.js), not from its name:
//   - nothing kept: it runs the read, hands the result back and keeps it;
//   - something kept, however OLD: it hands the kept value back AT ONCE and, if
//     the value is past `revalidate`, starts the read again behind the request.
//     It never waits for that read, and if the read fails it logs and keeps the
//     old value. A route handler is never told which of the two it got.
//   - the kept copy is shared across regions and survives a deploy, IF ITS NAME
//     does. The name is `${cb.toString()}-${keyParts.join(",")}-${args}`: it
//     starts with the TEXT of the function handed in, which in production is
//     minified build output (`e=>l(e)` on 2026-12-25). See KEPT_COPY_NAME below.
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
// 2026-12-25, WHEN THAT FRESH READ FAILS. Until then the request got the
// failure, whatever was kept. In the 12 hours to 3 AM PT that was 7 failed
// panels (4 liquidity, 3 pack summary), each 6 to 16 minutes after a deploy,
// when the read ran into the statement timeout under the load of a cold page
// cache. A reader that sets `lastAnswerMs` now gets the kept answer back
// instead, when that answer can say when it was read and that is no longer ago
// than `lastAnswerMs`. Three conditions on setting it:
//   - the surface SHOWS the answer's time. The answer carries the time it was
//     read and is never restamped; without that line on screen an answer from
//     four hours ago looks like one from now;
//   - the route keeps such an answer only briefly at the CDN, so the next
//     request asks again (`isLastAnswer` in each reader's file);
//   - the failed read is still logged at error level. It did fail.
// With nothing kept, or an answer older than that, the request gets the
// failure as before.
//
// ⚠ KEYS MUST COME FROM A CLOSED SET (a registry key, a constant). The helper
// holds the newest answer per key for the life of the server instance, so a key
// taken straight from a query string would let a caller grow that map without
// bound. Every user either validates the key first or, where the key is a
// visitor's text (the Panini league slug), has a `read` that THROWS for a key
// that names nothing: a throw is neither kept nor held, so only real keys ever
// occupy the map. A reader that returned an empty answer for an unknown key
// would break this. And ask whether the read needs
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
  /**
   * Optional. When the fresh read FAILS, a kept answer read no longer ago than
   * this is served in place of the failure. Only for a surface that shows the
   * answer's time (see the header). Unset: the request gets the failure.
   */
  lastAnswerMs?: number
  /**
   * Optional. True for an error `read` throws to say something TRUE about the key
   * ("no such league") instead of returning a value that would be kept. When the
   * fresh read throws one, it reaches the caller whatever is kept: the last answer
   * stands in for a read that FAILED, never for one that answered. Without this a
   * league that stopped existing was shown from its kept copy for `lastAnswerMs`
   * and logged as a failed read on every visit (found in review, 2026-12-26).
   * A kept answer younger than `maxAgeMs` is still served: that is the keep.
   */
  isAnswer?: (e: unknown) => boolean
}

export interface KeptReader<T> {
  /**
   * The answer for `key`: kept if young enough, otherwise freshly read. When that read fails it throws,
   * unless `lastAnswerMs` is set and the kept answer is inside it: then the kept answer, with its own time.
   */
  (key: string): Promise<T>
  /** One read of `key`, shared with any read of it already running on this instance. Not kept. */
  readNow: (key: string) => Promise<T>
}

/**
 * What `unstable_cache` sees as the text of the function it is handed, for every
 * reader. Next puts that text at the front of a kept copy's name, so the copy is
 * found again only while the text is the same. Left alone it is whatever the
 * minifier wrote for this file in that build.
 *
 * 2026-12-25, 3:37 AM PT: a deploy that edited this file started with no kept
 * copies at all. The two reads then timed out under the cold page cache and
 * five requests in ten minutes got the failure, on the deploy that shipped
 * `lastAnswerMs` to prevent exactly that: there was no last answer to find.
 *
 * With a fixed text the name is `rpc-kept-read-<cacheKey>-<args>`, and only
 * `cacheKey` can change it. Next's reason for using the text (a changed function
 * may keep a differently shaped answer) never held here: the function handed in
 * is a one-line wrapper whose text says nothing about `opts.read`. The shape is
 * guarded by `cacheKey`, as its doc comment says: BUMP IT WHEN THE ANSWER'S
 * SHAPE CHANGES, because nothing else retires the old copies now.
 *
 * Pinned in __tests__/analytics-kept-read.test.ts, with the line of Next's
 * source this depends on.
 */
export const KEPT_COPY_NAME = "rpc-kept-read"

function namedForTheCache<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  return Object.assign(fn, { toString: () => KEPT_COPY_NAME })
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

  const kept = unstable_cache(namedForTheCache((key: string) => readShared(key)), [opts.cacheKey], {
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
    try {
      return await readShared(key)
    } catch (e) {
      // `age` was taken before the wait; a read that ran into a 30 s timeout adds 30 s to it, no more.
      if (opts.isAnswer?.(e)) throw e
      if (opts.lastAnswerMs === undefined || age === null || age > opts.lastAnswerMs) throw e
      console.error(
        `[${opts.label}] fresh read for ${key} failed (${e instanceof Error ? e.message : String(e)}); serving the answer read ${Math.round(age / 60_000)} min ago`
      )
      return value
    }
  }
  reader.readNow = readShared
  return reader
}
