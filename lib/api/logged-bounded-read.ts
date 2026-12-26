// lib/api/logged-bounded-read.ts
//
// `boundedRead` plus one line in the log when the read failed.
//
// WHY THIS EXISTS (measured 2026-12-26). `boundedRead` hands a failure back as
// `{ data: null, error }` and writes nothing. An API route passes that error to
// `apiErrorResponse`, which logs it. A LIBRARY reader that turns it into
// `{ ok: false, error }` for a server page does not: the page shows its
// "couldn't load" panel and nothing anywhere records that it did. The seven
// readers in `lib/flow-items/` (MFL, Ballerz, Sneakerz) made 79 bounded reads
// that way with no log call in any of the seven files, while
// `pg_stat_statements` showed their reads running 15 to 29 s at worst against
// the 8 s bound. A failure there was visible to the visitor and to nobody else.
//
// WHY NOT LOG INSIDE `boundedRead`. About 190 route files already log the same
// failure through `apiErrorResponse`. A line in the shared helper would double
// each of those, and the nightly pass counts error lines per route against
// thresholds written for one line a failure. So the line is opt-in, for readers
// whose callers do not log.
//
// THE LINE is the one `withQueryDeadline` writes (`lib/analytics/rpc-with-retry.ts`):
//
//     [<label>] read failed (<code or "no code">): <first line of the message>
//
// so one search for `] read failed (` finds both.
//
// WHAT IS NOT A FAILED READ, and gets no line:
//   - `.single()` that matched no row (`PGRST116`, details "0 rows"). The read
//     worked; there is no such row.
//   - whatever the caller names with `isAnswer`. A counted `.range()` past the
//     end of its list answers `PGRST103`; whether that is an answer depends on
//     the OFFSET (`isPageBeyondTheEnd`), which only the caller knows.
//
// It returns exactly what `boundedRead` returned. The log line cannot throw.

import { boundedRead, type BoundedReadResult } from "@/lib/api/bounded-read"

export interface LoggedReadOptions {
  /** Budget for this read. Defaults to `boundedRead`'s own default. */
  timeoutMs?: number
  /** True when this error is an answer the caller handles, not a failed read. */
  isAnswer?: (error: unknown) => boolean
}

export async function loggedBoundedRead(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  p: PromiseLike<any>,
  label: string,
  timeoutOrOptions?: number | LoggedReadOptions,
): Promise<BoundedReadResult> {
  const options: LoggedReadOptions = typeof timeoutOrOptions === "number" ? { timeoutMs: timeoutOrOptions } : (timeoutOrOptions ?? {})
  const settled = options.timeoutMs === undefined ? await boundedRead(p, label) : await boundedRead(p, label, options.timeoutMs)
  if (settled?.error && !isNoRowAnswer(settled.error) && !callerSaysAnswer(options.isAnswer, settled.error)) {
    logFailedRead(label, settled.error)
  }
  return settled
}

function callerSaysAnswer(isAnswer: LoggedReadOptions["isAnswer"], error: unknown): boolean {
  if (!isAnswer) return false
  try {
    return isAnswer(error) === true
  } catch {
    // A predicate that throws has not said "answer": log the read as failed.
    return false
  }
}

/**
 * True for `.single()` matching no row (`PGRST116`, details "0 rows"): an answer, not a failure.
 * Exported 2026-12-26 so a route can tell "no such row" (404) from a read that failed (5xx).
 */
export function isNoRowAnswer(error: unknown): boolean {
  try {
    const rec = (error !== null && typeof error === "object" ? error : {}) as { code?: unknown; details?: unknown }
    return rec.code === "PGRST116" && typeof rec.details === "string" && /\b0 rows\b/.test(rec.details)
  } catch {
    // An error whose fields cannot be read has not said "no such row".
    return false
  }
}

/**
 * The line itself, for a caller that already holds a failed read's error and whose own log said only that the
 * read failed (the overview page's stats seed, 2026-12-26). Cannot throw.
 */
export function logFailedRead(label: string, cause: unknown): void {
  try {
    const rec = (cause !== null && typeof cause === "object" ? cause : {}) as { code?: unknown; message?: unknown }
    const code = typeof rec.code === "string" && rec.code !== "" ? rec.code : "no code"
    const text = typeof rec.message === "string" && rec.message !== "" ? rec.message : printable(cause)
    console.error(`[${oneLine(label, 80)}] read failed (${oneLine(code, 40)}): ${oneLine(text, 300)}`)
  } catch {
    // The error could not be read. Say that much; never let the line cost the caller its own error.
    try {
      console.error(`[${oneLine(label, 80)}] read failed (no code): an error that could not be printed`)
    } catch {
      // Nothing left to try.
    }
  }
}

/** A value as text, for a log line. Cannot throw, whatever it is handed. */
function printable(value: unknown): string {
  try {
    if (value !== null && typeof value === "object" && !(value instanceof Error)) {
      const json = JSON.stringify(value)
      return json === undefined || json === "{}" ? "an error with no message" : json
    }
    return String(value)
  } catch {
    return "an error that could not be printed"
  }
}

function oneLine(text: string, max: number): string {
  const first = String(text).split(/[\r\n]/, 1)[0] ?? ""
  return first.length > max ? `${first.slice(0, max)}…` : first
}
