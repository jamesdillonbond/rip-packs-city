// lib/candy/pack-ask.ts
//
// Where a sealed Candy pack's ask stands (2026-12-24): the venue's name and the pack's own page there. Pure.
// ⛔ A Solana mint is passed through untouched; anything that is not one gives no link, never a guessed page.

import { isValidAddressForChain } from "@/lib/address"
import { marketplaceMomentUrl } from "@/lib/collections"

const VENUES: Record<string, { label: string; url: (mint: string) => string | null }> = {
  magic_eden: { label: "Magic Eden", url: (mint) => marketplaceMomentUrl("candy-mlb", mint) },
  // The shape measured in lib/candy/opensea-chain-listings.ts.
  opensea: { label: "OpenSea", url: (mint) => `https://opensea.io/item/solana/${mint}` },
}

export const packVenueLabel = (venue: string | null | undefined): string | null => (venue ? VENUES[venue]?.label ?? null : null)

export function packAskUrl(venue: string | null | undefined, mint: string | null | undefined): string | null {
  if (!venue || !mint || !isValidAddressForChain(mint, "solana")) return null
  return VENUES[venue]?.url(mint) ?? null
}
