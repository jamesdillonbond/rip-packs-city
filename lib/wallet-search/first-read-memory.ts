// This tab's memory of a wallet whose first read it has watched start (2026-12-31).
//
// A reload part-way through a first read gets the list (and its part-read total) a second before
// /api/wallet-summary can say the read is unfinished, so the card flashed "$1,022 · 1,200 Moments" on
// a 2,231-Moment wallet (live, first deploy of this fix). Knowing it was open a moment ago, the card
// starts at "reading" and the summary then confirms or clears it. Every access can throw (private
// mode); forgetting only brings the flash back.

const MAX_AGE_MS = 11 * 60_000 // = FIRST_READ_WINDOW_MS: no walk outlives it
const keyFor = (collection: string, wallet: string) => "rpc_first_read:" + collection + ":" + wallet.toLowerCase()

export function rememberFirstRead(collection: string, wallet: string, total: number | null): void {
  try { sessionStorage.setItem(keyFor(collection, wallet), JSON.stringify({ at: Date.now(), total })) } catch {}
}

export function forgetFirstRead(collection: string, wallet: string): void {
  try { sessionStorage.removeItem(keyFor(collection, wallet)) } catch {}
}

/** The chain count noted when the read started (null when none was known), or null when nothing recent is noted. */
export function recallFirstRead(collection: string, wallet: string): { total: number | null } | null {
  try {
    const raw = sessionStorage.getItem(keyFor(collection, wallet))
    if (!raw) return null
    const v = JSON.parse(raw) as { at?: unknown; total?: unknown } | null
    const age = Date.now() - Number(v?.at)
    if (!(age >= 0 && age < MAX_AGE_MS)) return null
    return { total: typeof v?.total === "number" && v.total > 0 ? v.total : null }
  } catch {
    return null
  }
}
