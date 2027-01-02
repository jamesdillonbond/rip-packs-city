// What GET /api/public/queue-wallet says about a wallet, asked from the browser (components/wallet/WalletReadNote.tsx).
//
// 2027-01-01: most pages mount that note WITH their numbers, so it asked only once they were on screen: for about a
// second a part-read wallet's figures stood there with nothing said, long enough for a screenshot. A page now calls
// askWalletRead() as it starts fetching its numbers, and the note has the answer on its first paint.
//
// Asked before the numbers, so a read that ends in between is still called unfinished (the note's next look corrects
// it and re-reads them) and never the other way round.

import { isBotUserAgent } from "@/lib/bot-ua"

export const FLOW_ADDRESS = /^0x[0-9a-f]{16}$/
/** As the route reads one. A Solana key is longer. */
const USERNAME = /^@?(?!0x)[\w.-]{1,30}$/i
export type Unfinished = { slug: string; name: string }
export type WalletReadAnswer = { wallet?: string | null; reads?: Record<string, { at?: string | null }> | null; unfinished?: Unfinished[] | null; now?: string }

/** Longer than any page's own read takes; past it the note asks for itself. */
const KEEP_MS = 30_000
interface Early { at: number; answer: Promise<WalletReadAnswer | null>; value?: WalletReadAnswer | null }
const early = new Map<string, Early>()

/** null = could not ask. Never throws. */
export async function fetchWalletRead(wallet: string): Promise<WalletReadAnswer | null> {
  try {
    const res = await fetch(`/api/public/queue-wallet?wallet=${encodeURIComponent(wallet)}`, { cache: "no-store" })
    return res.ok ? ((await res.json()) as WalletReadAnswer) : null
  } catch {
    return null
  }
}

/**
 * Call as a page starts fetching a wallet's numbers: an address, or a username (kept under the address it turns out to
 * be, which is what the note is given). Anything else (a Candy key) is ignored.
 */
export function askWalletRead(raw: string | null | undefined): void {
  const typed = (raw ?? "").trim()
  const wallet = typed.toLowerCase()
  const isAddress = FLOW_ADDRESS.test(wallet)
  // A crawler must not spend reads on a page it is only indexing.
  if ((!isAddress && !USERNAME.test(typed)) || typeof navigator === "undefined" || isBotUserAgent(navigator.userAgent)) return
  const entry: Early = { at: Date.now(), answer: fetchWalletRead(isAddress ? wallet : typed) }
  if (isAddress) early.set(wallet, entry)
  void entry.answer.then((v) => {
    entry.value = v
    if (!isAddress && v?.wallet && FLOW_ADDRESS.test(v.wallet)) early.set(v.wallet, entry)
  })
}

const fresh = (wallet: string) => {
  const e = early.get(wallet)
  return e && Date.now() - e.at < KEEP_MS ? e : undefined
}

/** The early answer if it is already in, for a first paint. Does not use it up. */
export function peekWalletRead(wallet: string): WalletReadAnswer | null {
  return fresh(wallet)?.value ?? null
}

/** The early answer, used once; otherwise undefined. */
export function takeWalletRead(wallet: string): Promise<WalletReadAnswer | null> | undefined {
  const e = fresh(wallet)
  early.delete(wallet)
  return e?.answer
}
