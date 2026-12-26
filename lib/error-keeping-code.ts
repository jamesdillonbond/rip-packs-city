// lib/error-keeping-code.ts
//
// A failed Supabase read hands back a plain object, `{ message, code, details, hint }`.
// `throw new Error(error.message)` copies the text and DROPS the code, and the code is
// what lib/api-error.ts classifies by: 42P01 / 42883 ("unavailable"), the transport
// codes, our own read-bound code. A statement timeout survived the copy only because
// its message happens to say so. Everything else was answered as a 500 "internal"
// where the same failure, rethrown whole, is a retryable 503.
//
// 2026-12-26: 79 sites in 61 files threw the copy (45 bare, 34 with a `?? "…"`
// fallback). They throw this instead. It is still an Error, so every catcher that
// reads `err.message`, tests `instanceof Error` or logs the value sees what it saw
// before; the only addition is `code`.
//
// Guard: __tests__/thrown-read-errors-keep-their-code.test.ts bans the copy at zero
// across app/, lib/ and components/.

export type ErrorWithCode = Error & { code?: string }

/**
 * The Error to throw for a failed read. An Error is returned as it is (class, code,
 * cause and stack intact) unless its message is empty; anything else becomes an
 * Error carrying the source's message, or `fallback` when it has none, and the
 * source's string `code` when it has one.
 */
export function errorKeepingCode(source: unknown, fallback = "read failed"): ErrorWithCode {
  if (source instanceof Error && source.message) return source as ErrorWithCode
  const s = source && typeof source === "object" ? (source as { message?: unknown; code?: unknown }) : null
  const message = typeof s?.message === "string" && s.message.length > 0 ? s.message : fallback
  const err: ErrorWithCode = new Error(message)
  if (typeof s?.code === "string" && s.code.length > 0) err.code = s.code
  return err
}
