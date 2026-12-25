// The Market tab's "RPC has no product at this address" state (2026-12-25).
//
// `/api/market?product=<a slug with no row>` answers 400 with `{ error: "unknown product" }`. The tab
// showed that as "Couldn't load market — HTTP 400" under a strip saying "Showing one product: see its
// page". It is an answer, not a failed read: the address names nothing RPC has.
//
// Kept out of MarketClient.tsx so that file does not grow for it.

import Link from "next/link"

/** /api/market's body for a `?product=` it has no row for (status 400). */
export function isUnknownProductAnswer(body: unknown): boolean {
  return !!body && typeof body === "object" && (body as { error?: unknown }).error === "unknown product"
}

/**
 * True only when the response is a 400 whose body could be READ and is the route's "unknown product"
 * answer. Any other status, and a body that cannot be read, is not that answer, so the caller goes on to
 * report the status as a failed read. (A yes/no question on purpose: the failure is never turned into an
 * empty value that something downstream could take for "nothing here".)
 */
export async function saysUnknownProduct(r: Response): Promise<boolean> {
  if (r.status !== 400) return false
  let body: unknown
  try {
    body = await r.json()
  } catch {
    return false
  }
  return isUnknownProductAnswer(body)
}

/**
 * Shown in place of the listings. The product strip above it is hidden in this state: "Showing one
 * product: see its page" would name a product and link a page that do not exist. Say only what is true
 * and give the way back to the whole market.
 */
export function UnknownProductCard({ collectionId }: { collectionId: string }) {
  return (
    <div
      className="rpc-card"
      style={{ padding: 24, textAlign: "center", display: "flex", flexDirection: "column", gap: 10, alignItems: "center" }}
      data-testid="market-unknown-product"
    >
      <span className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.7 }}>
        RPC has no product at this address. The link may be mistyped or out of date.
      </span>
      <Link prefetch={false} href={`/${collectionId}/market`} className="rpc-chip" style={{ textDecoration: "none" }}>
        Show every product
      </Link>
    </div>
  )
}
