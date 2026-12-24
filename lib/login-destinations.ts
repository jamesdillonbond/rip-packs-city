// lib/login-destinations.ts
//
// The signed-in tools that say what they are when a signed-out visitor is sent to /login for
// them. Text only, no read, the same for every visitor. Two readers:
//   · lib/login-metadata.ts — the pasted-link card for /login?next=<tool> (2026-12-10);
//   · app/login/LoginClient.tsx — one line on the form itself (2026-12-23): a visitor who
//     pressed "Trades" in the nav landed on "Sign in to your account" with no word of what
//     they were signing in to.
// ⛔ The form prints text from THIS MAP, never anything from the query string: the lookup is an
// exact own-property match on the path, so a crafted `next` can select a card or nothing.
// No imports, so it is safe in a client bundle.

/**
 * Signed-in tools whose link, pasted somewhere, should say what it opens.
 * EXACT paths only: a deeper path (a trade listing, a dashboard tab that a
 * later page might make public) is not claimed here.
 */
export const GATED_DESTINATION_CARDS: Readonly<Record<string, { title: string; description: string }>> = {
  "/alerts": {
    title: "Deal alerts",
    description:
      "Sign in to Rip Packs City to set alerts for listings below fair market value, by player, set, team, tier, price and discount. Delivered by email, Telegram or Discord.",
  },
  "/my-teams": {
    title: "My Teams",
    description:
      "Sign in to Rip Packs City to follow your teams: checklist completion, cost to complete and market activity in one place.",
  },
  "/trades": {
    title: "Trades",
    description:
      "Sign in to Rip Packs City to trade Moments collector to collector. Both wallets sign one transaction, so every Moment moves or nothing does. No custody, no fee.",
  },
  "/dashboard": {
    title: "Your collection dashboard",
    description:
      "Sign in to Rip Packs City to see what your collection is worth across every collection you hold, with pack history and deal alerts.",
  },
}

/** The card for `next`, when `next` is exactly one of the gated tools. Own-property lookup only. */
export function gatedDestinationCard(next: string | null | undefined): { title: string; description: string } | null {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return null
  const path = next.split("?")[0].split("#")[0]
  return Object.prototype.hasOwnProperty.call(GATED_DESTINATION_CARDS, path) ? GATED_DESTINATION_CARDS[path] : null
}
