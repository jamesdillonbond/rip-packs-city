// lib/api/shared-read.ts
//
// One answer for everybody, asked once (2027-01-01).
//
// Some reads on a page have the same answer for every page that asks: when MFL's last season turn was, when its
// listings were last walked, what a Panini product is called. Each was asked afresh by every render: 76,500 requests a
// day apiece for the two MFL ones. `sharedRead` keeps a good answer in this server's memory for a stated time, and
// callers that arrive while it is being read wait for that one request.
//
// The three rules that keep it honest:
//  1. ONLY A GOOD ANSWER IS KEPT. `keep` says which answers are good; an error, and anything `keep` refuses (an empty
//     read, an unexpected shape), is handed to the callers that asked and is asked again next time.
//  2. A REQUEST OLDER THAN JOIN_WITHIN_MS IS NOT JOINED. A server can be paused mid-request and resume minutes later;
//     one left hanging must not hold every later page.
//  3. KEYS MUST BE FEW. Nothing is evicted: use it for an answer with a handful of variants (a rating, a product),
//     never for one per card, wallet or visitor.

export const JOIN_WITHIN_MS = 3_000

type Settled = { data?: unknown; error?: unknown }

const kept = new Map<string, { answer: unknown; until: number }>()
const inFlight = new Map<string, { p: Promise<unknown>; at: number }>()

export async function sharedRead<A extends Settled>(key: string, ttlMs: number, ask: () => PromiseLike<A>, keep: (data: unknown) => boolean): Promise<A> {
  const hit = kept.get(key)
  if (hit && hit.until > Date.now()) return hit.answer as A
  const running = inFlight.get(key)
  if (running && Date.now() - running.at < JOIN_WITHIN_MS) return running.p as Promise<A>
  const p: Promise<A> = Promise.resolve()
    .then(ask)
    .then((answer) => {
      if (!answer.error && keep(answer.data)) kept.set(key, { answer, until: Date.now() + ttlMs })
      return answer
    })
    .finally(() => {
      if (inFlight.get(key)?.p === p) inFlight.delete(key)
    })
  inFlight.set(key, { p, at: Date.now() })
  return p
}

/** Tests only: forget everything. A test file whose cases give one shared read different answers calls it before each. */
export function __resetSharedReads(): void {
  kept.clear()
  inFlight.clear()
}
