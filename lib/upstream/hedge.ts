// lib/upstream/hedge.ts
//
// Hedged request (2026-11-30): if `attempt()` has not answered within `hedgeAfterMs`, start an
// identical second attempt and resolve with the first SUCCESS.
//
// Why: /api/wallet-search's on-chain reads to the public Flow access node still stalled ~3 s on
// some calls after they moved to the sealed block (11-30 1:05 PM PT: 3 of 14 stage reads), and a
// sandbox saw a lone 3.4 s stall on a fresh connection — the shape of a lost connection packet
// being resent, which a fresh serverless instance pays per new socket. A second attempt on a new
// socket usually answers in ~0.3–1 s.
//
// Rules:
//   * Only for idempotent reads, and only where a user is waiting — never inside bulk walks
//     (the access node rate-limits at 100 requests/s; hedging a walk doubles its slow calls).
//   * A failure is an answer, not a stall: with nothing else in flight it is returned at once and
//     never starts a hedge. A first attempt that fails AFTER the hedge started waits for the hedge.
//   * At most two attempts. The losing attempt is left to finish; its result is ignored.

/** `onHedge` is called once if the second attempt starts (for per-request timing lines). */
export async function hedged<T>(attempt: () => Promise<T>, hedgeAfterMs: number, onHedge?: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    let running = 0
    let firstError: unknown = undefined
    let timer: ReturnType<typeof setTimeout> | undefined

    const start = () => {
      running++
      let p: Promise<T>
      try {
        p = attempt()
      } catch (e) {
        p = Promise.reject(e)
      }
      p.then(
        (v) => {
          if (settled) return
          settled = true
          if (timer) clearTimeout(timer)
          resolve(v)
        },
        (e) => {
          if (settled) return
          if (firstError === undefined) firstError = e
          running--
          if (running === 0) {
            settled = true
            if (timer) clearTimeout(timer)
            reject(firstError)
          }
        },
      )
    }

    start()
    timer = setTimeout(() => {
      timer = undefined
      if (settled) return
      onHedge?.()
      start()
    }, hedgeAfterMs)
  })
}
