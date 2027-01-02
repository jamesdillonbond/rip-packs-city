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
export type Unfinished = { slug: string; name: string }
export type WalletReadAnswer = { reads?: Record<string, { at?: string | null }> | null; unfinished?: Unfinished[] | null; now?: string }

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

/** Call as a page starts fetching a wallet's numbers. Anything but a Flow address (a username, Candy) is ignored. */
export function askWalletRead(raw: string | null | undefined): void {
  const wallet = (raw ?? "").trim().toLowerCase()
  // A crawler must not spend reads on a page it is only indexing.
  if (!FLOW_ADDRESS.test(wallet) || typeof navigator === "undefined" || isBotUserAgent(navigator.userAgent)) return
  const entry: Early = { at: Date.now(), answer: fetchWalletRead(wallet) }
  void entry.answer.then((v) => { entry.value = v })
  early.set(wallet, entry)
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
