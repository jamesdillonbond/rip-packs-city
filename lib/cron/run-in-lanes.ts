// lib/cron/run-in-lanes.ts
//
// Runs a job's pieces a few at a time instead of all at once, for background work that shares the database
// with visitors. Pieces start in the order given and results come back in that order.
//
// `openAfterMs` is the safety valve: once the run is that old, every piece still waiting starts at once. A slow
// spell can then delay the last pieces by at most that long, never leave them out.

export async function runInLanes<R>(
  tasks: ReadonlyArray<() => Promise<R>>,
  opts: { lanes: number; openAfterMs: number },
): Promise<R[]> {
  const results = new Array<R>(tasks.length)
  let next = 0
  const lane = async (): Promise<void> => {
    while (next < tasks.length) {
      const i = next++
      results[i] = await tasks[i]()
    }
  }

  const running = Array.from({ length: Math.min(Math.max(1, opts.lanes), tasks.length) }, lane)
  const opened: Promise<void>[] = []
  const valve = setTimeout(() => {
    for (let n = tasks.length - next; n > 0; n--) opened.push(lane())
  }, opts.openAfterMs)
  try {
    await Promise.all(running)
    // Nothing can be added now: the lanes only finish once no piece is waiting.
    await Promise.all(opened)
  } finally {
    clearTimeout(valve)
  }
  return results
}
