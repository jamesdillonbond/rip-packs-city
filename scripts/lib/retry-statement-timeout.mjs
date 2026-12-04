// scripts/lib/retry-statement-timeout.mjs — re-send a Supabase read that was killed by statement_timeout.
//
// WHY (2026-12-03): scripts/ufc-aptos-identity-link.mjs opens with get_ufc_identity_link_candidates, which
// reads every UFC Flow sale (847k rows, 66k buffers) to find the latest sale per Moment. service_role's
// statement_timeout is 30 s. Measured on prod 11:50 PM PT 12-03: the first (cold) call took 42.0 s, the
// call straight after it 19.0 s, the same body a minute later 2.7 s. So a daily job meets it cold, is
// killed at 30 s, and the script threw the PostgrestError at top level: GitHub run 47274742020 went red
// on 12-03 9:34 PM PT with nothing printed and no pipeline_runs row.
//
// A killed read is not wasted: the pages it touched are cached for the next attempt. Re-sending is the
// right response to 57014 and ONLY to 57014 — any other error (a bad grant, a missing function, a 4xx)
// is returned at once, because repeating it changes nothing and hides the cause for longer.
//
// Returns the LAST result as { data, error, attempts }; never throws for a read error. The caller decides
// what a final failure means (see the script: it records a failed run and exits non-zero).

/** True when a PostgrestError is Postgres cancelling the statement on statement_timeout. */
export function isStatementTimeout(error) {
  return Boolean(error) && typeof error === "object" && error.code === "57014"
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * @template T
 * @param {() => PromiseLike<{ data: T | null, error: any }>} read  builds and sends the read (called once per attempt)
 * @param {{ attempts?: number, pauseMs?: number, sleep?: (ms: number) => Promise<unknown>, onRetry?: (attempt: number, error: any) => void }} [opts]
 * @returns {Promise<{ data: T | null, error: any, attempts: number }>}
 */
export async function readWithTimeoutRetry(read, opts = {}) {
  const attempts = Math.max(1, Math.floor(opts.attempts ?? 3))
  const pauseMs = opts.pauseMs ?? 2000
  const sleep = opts.sleep ?? pause
  let last = { data: null, error: null }
  for (let attempt = 1; attempt <= attempts; attempt++) {
    last = await read()
    if (!last.error) return { data: last.data, error: null, attempts: attempt }
    if (!isStatementTimeout(last.error) || attempt === attempts) return { data: null, error: last.error, attempts: attempt }
    opts.onRetry?.(attempt, last.error)
    await sleep(pauseMs)
  }
  return { data: null, error: last.error, attempts }
}
