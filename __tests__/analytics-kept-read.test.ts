import { describe, it, expect, beforeEach, vi } from "vitest"

// lib/analytics/kept-read.ts keeps a slow database answer for a few minutes.
//
// The fake below does what `unstable_cache` does in a route handler, read from
// its source: with something kept it hands the kept value back AT ONCE, however
// old, and (when the value is past its time) runs the read again behind the
// request without waiting for it. That behaviour is the whole reason the helper
// exists, so a pass-through fake would test nothing here.
//
// What must stay true:
//   - a kept answer young enough is served without waiting for any read;
//   - one past its last day is neither served nor refused: the caller gets the
//     fresh read, and that read is the ONE the cache started, not a second;
//   - when that read fails the caller gets the failure, never the old answer,
//     unless the reader asked for its last answer (`lastAnswerMs`, 2026-12-25)
//     and the kept one is inside it: then that answer, with the time IT was
//     read. Nothing kept, an answer that cannot be dated, or one older than
//     that: the failure;
//   - a failed read is never kept;
//   - a kept copy's name holds nothing a build can change (2026-12-25): the
//     fake names a copy the way Next does, with the TEXT of the function first.

const cache = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  pastItsTime: true,
  // true: the refresh behind the request is over before the kept value is handed back
  refreshWinsTheRace: false,
  behind: [] as Promise<unknown>[],
  names: [] as string[],
}))

vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...a: unknown[]) => Promise<unknown>, keyParts: string[]) =>
    async (...args: unknown[]) => {
      // unstable-cache.js lines 54 and 77: `${cb.toString()}-${keyParts.join(",")}` then `-${JSON.stringify(args)}`
      const k = `${fn.toString()}-${keyParts.join(",")}-${JSON.stringify(args)}`
      cache.names.push(k)
      if (!cache.store.has(k)) {
        const v = await fn(...args)
        cache.store.set(k, v)
        return v
      }
      const keptValue = cache.store.get(k)
      if (cache.pastItsTime) {
        const refresh = fn(...args).then(
          (v) => {
            cache.store.set(k, v)
          },
          () => {}
        )
        cache.behind.push(refresh)
        if (cache.refreshWinsTheRace) await refresh
      }
      return keptValue
    },
}))

import { readFileSync } from "node:fs"
import { join } from "node:path"
import { keptReader, KEPT_COPY_NAME } from "@/lib/analytics/kept-read"

interface Answer {
  at: number | null
  n: number
}

const HOUR = 60 * 60 * 1000
const minutesAgo = (m: number) => Date.now() - m * 60_000

/** A database whose answers are queued by the test; each read takes the next one. */
function database() {
  const queue: Array<() => Promise<Answer>> = []
  const db = {
    reads: [] as string[],
    answer: (a: Answer) => queue.push(async () => a),
    fail: (msg: string) =>
      queue.push(async () => {
        throw new Error(msg)
      }),
    /** A read that stays open until the returned function is called. */
    hold: (a: Answer | Error) => {
      let release!: () => void
      const gate = new Promise<void>((r) => (release = r))
      queue.push(async () => {
        await gate
        if (a instanceof Error) throw a
        return a
      })
      return release
    },
    read: async (key: string): Promise<Answer> => {
      db.reads.push(key)
      const next = queue.shift()
      if (!next) throw new Error(`unexpected read of ${key}`)
      return next()
    },
  }
  return db
}

let seq = 0
function reader(db: ReturnType<typeof database>, cacheKey = `t-${++seq}`, lastAnswerMs?: number, isAnswer?: (e: unknown) => boolean) {
  const read = keptReader<Answer>({
    cacheKey,
    label: "test",
    keepSeconds: 600,
    maxAgeMs: HOUR,
    read: db.read,
    readAtMs: (v) => v.at,
    lastAnswerMs,
    isAnswer,
  })
  /**
   * Put an answer in the kept copy as an earlier request, another region or an EARLIER BUILD left it:
   * under the name that holds the reader's key and nothing from this build's function text.
   */
  const keep = (key: string, a: Answer) => cache.store.set(`rpc-kept-read-${cacheKey}-${JSON.stringify([key])}`, a)
  return { read, keep }
}

beforeEach(() => {
  cache.store.clear()
  cache.pastItsTime = true
  cache.refreshWinsTheRace = false
  cache.behind = []
  cache.names = []
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("keptReader", () => {
  it("reads once when nothing is kept, and keeps the answer", async () => {
    const db = database()
    const { read } = reader(db)
    db.answer({ at: minutesAgo(0), n: 1 })
    expect((await read("all")).n).toBe(1)
    cache.pastItsTime = false
    expect((await read("all")).n).toBe(1)
    expect(db.reads).toEqual(["all"])
  })

  it("serves a kept answer inside its last day without waiting for the refresh behind it", async () => {
    const db = database()
    const { read, keep } = reader(db)
    keep("all", { at: minutesAgo(25), n: 1 })
    const release = db.hold({ at: minutesAgo(0), n: 2 })
    // The refresh is still open: an answer here proves nothing waited for it.
    expect((await read("all")).n).toBe(1)
    expect(db.reads.length).toBe(1)
    release()
    await Promise.all(cache.behind)
    cache.pastItsTime = false
    expect((await read("all")).n).toBe(2)
  })

  it("does not serve a kept answer past its last day: the caller gets the fresh read", async () => {
    const db = database()
    const { read, keep } = reader(db)
    keep("all", { at: minutesAgo(180), n: 1 })
    const release = db.hold({ at: minutesAgo(0), n: 2 })
    const pending = read("all")
    release()
    expect((await pending).n).toBe(2)
    // ONE read: the wait joined the read the cache started behind the request
    // instead of starting a second walk.
    expect(db.reads.length).toBe(1)
    await Promise.all(cache.behind)
    cache.pastItsTime = false
    expect((await read("all")).n).toBe(2)
    expect(db.reads.length).toBe(1)
  })

  it("still gets the fresh read when the refresh behind the request finishes before it can be joined", async () => {
    const db = database()
    const { read, keep } = reader(db)
    keep("all", { at: minutesAgo(180), n: 1 })
    db.answer({ at: minutesAgo(0), n: 2 })
    // The read is over, and no longer there to join, when the helper gets the
    // old kept value back: it must use that read's result, not walk again.
    cache.refreshWinsTheRace = true
    expect((await read("all")).n).toBe(2)
    expect(db.reads.length).toBe(1)
  })

  it("answers the failure, never the old answer, when the fresh read fails and the reader asked for nothing else", async () => {
    const db = database()
    const { read, keep } = reader(db)
    keep("all", { at: minutesAgo(180), n: 1 })
    // The cache swallows its refresh's failure; the request must not.
    const release = db.hold(new Error("statement timeout"))
    const pending = read("all")
    release()
    await expect(pending).rejects.toThrow("statement timeout")
    expect(db.reads.length).toBe(1)
  })

  describe("a reader that asked for its last answer when the fresh read fails", () => {
    const SIX_HOURS = 6 * HOUR
    const lastAnswerReader = (db: ReturnType<typeof database>) => reader(db, undefined, SIX_HOURS)

    it("gets the kept answer with the time IT was read, and the failure is logged as an error", async () => {
      const db = database()
      const { read, keep } = lastAnswerReader(db)
      const readAt = minutesAgo(180)
      keep("all", { at: readAt, n: 1 })
      const release = db.hold(new Error("statement timeout"))
      const pending = read("all")
      release()
      const got = await pending
      expect(got.n).toBe(1)
      // Not restamped: the answer still says it is three hours old.
      expect(got.at).toBe(readAt)
      expect(db.reads.length).toBe(1)
      const logged = (console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]))
      expect(logged.some((l) => l.includes("statement timeout") && l.includes("180 min ago"))).toBe(true)
    })

    it("still gets the FRESH answer when the read works: the last answer is for a failure only", async () => {
      const db = database()
      const { read, keep } = lastAnswerReader(db)
      keep("all", { at: minutesAgo(180), n: 1 })
      const release = db.hold({ at: minutesAgo(0), n: 2 })
      const pending = read("all")
      release()
      expect((await pending).n).toBe(2)
    })

    it("does not keep the failure or stop asking: the next request reads again", async () => {
      const db = database()
      const { read, keep } = lastAnswerReader(db)
      keep("all", { at: minutesAgo(180), n: 1 })
      db.fail("statement timeout")
      expect((await read("all")).n).toBe(1)
      await Promise.all(cache.behind)
      db.answer({ at: minutesAgo(0), n: 2 })
      expect((await read("all")).n).toBe(2)
      expect(db.reads.length).toBe(2)
    })

    it("gets the failure for an answer older than it asked for", async () => {
      const db = database()
      const { read, keep } = lastAnswerReader(db)
      keep("all", { at: minutesAgo(6 * 60 + 5), n: 1 })
      db.fail("statement timeout")
      await expect(read("all")).rejects.toThrow("statement timeout")
    })

    it("gets the failure for a kept answer that cannot say when it was read", async () => {
      const db = database()
      const { read, keep } = lastAnswerReader(db)
      keep("all", { at: null, n: 1 })
      db.fail("statement timeout")
      await expect(read("all")).rejects.toThrow("statement timeout")
    })

    it("gets the failure when nothing is kept", async () => {
      const db = database()
      const { read } = lastAnswerReader(db)
      db.fail("statement timeout")
      await expect(read("all")).rejects.toThrow("statement timeout")
    })

    // 2026-12-26 (the Panini league page): "no such league" is thrown so that it is never kept. With an
    // older page kept, that throw was taken for a failed read and the old page was shown for a day.
    describe("and named an error that is the read's ANSWER (`isAnswer`)", () => {
      class Gone extends Error {}
      const goneReader = (db: ReturnType<typeof database>) => reader(db, undefined, SIX_HOURS, (e) => e instanceof Gone)

      it("gets THAT error, the same object, not the kept answer, and nothing is logged as a failed read", async () => {
        const db = database()
        const { read, keep } = goneReader(db)
        keep("all", { at: minutesAgo(180), n: 1 })
        // The spy is shared with the tests above, which do log that line.
        ;(console.error as unknown as { mockClear: () => void }).mockClear()
        const gone = new Gone("no such key")
        const release = db.hold(gone)
        const pending = read("all")
        release()
        await expect(pending).rejects.toBe(gone)
        const logged = (console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]))
        expect(logged.some((l) => l.includes("serving the answer read"))).toBe(false)
      })

      it("still gets the kept answer for any OTHER error: only the named one is an answer", async () => {
        const db = database()
        const { read, keep } = goneReader(db)
        keep("all", { at: minutesAgo(180), n: 1 })
        db.fail("statement timeout")
        expect((await read("all")).n).toBe(1)
      })
    })
  })

  it("an answer that cannot say when it was read is served fresh, never from the kept copy", async () => {
    const db = database()
    const { read } = reader(db)
    db.answer({ at: null, n: 1 })
    // Nothing kept: this request's own read is fresh by construction. One read.
    expect((await read("all")).n).toBe(1)
    expect(db.reads.length).toBe(1)
    // Now it is kept, and cannot be dated: the next request waits for a read.
    cache.pastItsTime = false
    db.answer({ at: null, n: 2 })
    expect((await read("all")).n).toBe(2)
    expect(db.reads.length).toBe(2)
  })

  it("shares one read between calls that arrive together with nothing kept", async () => {
    const db = database()
    const { read } = reader(db)
    const release = db.hold({ at: minutesAgo(0), n: 1 })
    const five = [read("all"), read("all"), read("all"), read("all"), read("all")]
    release()
    expect((await Promise.all(five)).map((a) => a.n)).toEqual([1, 1, 1, 1, 1])
    expect(db.reads.length).toBe(1)
  })

  it("never keeps a failed read: the next call reads again", async () => {
    const db = database()
    const { read } = reader(db)
    db.fail("connection reset")
    await expect(read("all")).rejects.toThrow("connection reset")
    db.answer({ at: minutesAgo(0), n: 7 })
    expect((await read("all")).n).toBe(7)
    expect(db.reads.length).toBe(2)
  })

  it("keeps each key's answer apart, and each reader's", async () => {
    const db = database()
    const a = reader(db, "reader-a").read
    const b = reader(db, "reader-b").read
    cache.pastItsTime = false
    db.answer({ at: minutesAgo(0), n: 1 })
    db.answer({ at: minutesAgo(0), n: 2 })
    db.answer({ at: minutesAgo(0), n: 3 })
    expect((await a("topshot")).n).toBe(1)
    expect((await a("allday")).n).toBe(2)
    // Same key, another reader: its own read, not reader-a's kept answer.
    expect((await b("topshot")).n).toBe(3)
    expect((await a("topshot")).n).toBe(1)
    expect(db.reads).toEqual(["topshot", "allday", "topshot"])
  })
})

// 2026-12-25, 3:37 AM PT. Next names a kept copy with the TEXT of the function it
// is handed, then the key parts, then the arguments. In production that text is
// minified output, so a deploy that edited kept-read.ts started with no kept
// copies: the two Analytics reads timed out and five requests got the failure, on
// the deploy that shipped the last-answer fallback. Every test above that calls
// `keep` also depends on this: `keep` writes under the build-independent name, so
// a reader whose function text leaks into the name finds nothing kept.
describe("the name of a kept copy", () => {
  it("holds the reader's key and the argument, and nothing from the function's text", async () => {
    const db = database()
    db.answer({ at: Date.now(), n: 1 })
    const { read } = reader(db, "name-check")
    await read("topshot")
    // Written out, not built from the constant: renaming the constant retires every kept copy in production.
    expect(cache.names).toEqual(['rpc-kept-read-name-check-["topshot"]'])
    expect(KEPT_COPY_NAME).toBe("rpc-kept-read")
  })

  it("is the same for two readers built from differently written reads, apart from their keys", async () => {
    const db = database()
    db.answer({ at: Date.now(), n: 1 })
    db.answer({ at: Date.now(), n: 2 })
    const one = keptReader<Answer>({ cacheKey: "one", label: "t", keepSeconds: 600, maxAgeMs: HOUR, read: (k) => db.read(k), readAtMs: (v) => v.at })
    const two = keptReader<Answer>({
      cacheKey: "two",
      label: "t",
      keepSeconds: 600,
      maxAgeMs: HOUR,
      read: async function aDifferentlyWrittenRead(k: string) {
        return await db.read(k)
      },
      readAtMs: (v) => v.at,
    })
    await one("allday")
    await two("allday")
    expect(cache.names.map((n) => n.replace(/-(one|two)-/, "-KEY-"))).toEqual(['rpc-kept-read-KEY-["allday"]', 'rpc-kept-read-KEY-["allday"]'])
  })

  it("is built by Next the way the fake above builds it (re-read unstable-cache.js if this fails after an upgrade)", () => {
    const src = readFileSync(join(process.cwd(), "node_modules/next/dist/server/web/spec-extension/unstable-cache.js"), "utf8")
    expect(src).toContain("const fixedKey = `${cb.toString()}-${Array.isArray(keyParts) && keyParts.join(',')}`")
    expect(src).toContain("const invocationKey = `${fixedKey}-${JSON.stringify(args)}`")
  })
})
