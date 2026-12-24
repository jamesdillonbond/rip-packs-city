// A physical card was added, removed, recounted or re-labelled on this page: the "Your sets" panel re-reads
// (2026-12-24). A window event, so the card list and the set panel stay separate components with separate failures.
export const CLAIMS_CHANGED = "rpc:physical-claims-changed"
export function announceClaimsChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CLAIMS_CHANGED))
}
