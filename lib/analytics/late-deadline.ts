// lib/analytics/late-deadline.ts
//
// A read deadline that does not mistake a PAUSED SERVER for a slow read (2026-12-30).
//
// A serverless instance is paused once its response is sent. A background refresh still waiting on the database then
// sees nothing until the next request wakes the instance, and on waking an overdue timer runs BEFORE the socket is
// read: the deadline fires on an answer that has already arrived. Observed 2026-12-30 on the Panini league page: the
// database gateway logged the two reads answered in 50 ms and 114 ms, and the app logged both as "timed out after
// 8000ms", 12 s and 37 s after they were sent.
//
// So when the timer runs far later than it was set for, the read gets one short extra wait to be read off the socket.
// A timer that fires on time is final at once, so an ordinary slow read waits exactly as long as before.

/** Later than this past its time, the timer was held up (a paused or blocked process), not merely slow to run. */
export const LATE_BY_MS = 1_000
/** The one extra wait a held-up read gets. */
export const LATE_GRACE_MS = 1_000

/** Runs `onDeadline` after `ms`, or `LATE_GRACE_MS` after a late wake-up. Returns the cancel function. */
export function startDeadline(ms: number, onDeadline: () => void): () => void {
  const due = Date.now() + ms
  let timer = setTimeout(() => {
    if (Date.now() - due > LATE_BY_MS) timer = setTimeout(onDeadline, LATE_GRACE_MS)
    else onDeadline()
  }, ms)
  return () => clearTimeout(timer)
}
