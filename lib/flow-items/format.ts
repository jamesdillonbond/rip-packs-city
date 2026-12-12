// lib/flow-items/format.ts — display helpers for the item-grain pages (MFL, BALLERZ).

import type { FlowItemKind } from "@/lib/flow-items/registry"

export function timeAgo(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "—"
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return "—"
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return "just now"
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  const d = Math.round(h / 24)
  return `${d} d ago`
}

/** "Jan 5, 2026" in Pacific time (Trevor: every date a user reads is PT). */
export function shortDatePt(iso: string | null | undefined): string {
  if (!iso) return "—"
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return "—"
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" })
}

export const VENUE_LABEL: Record<string, string> = {
  dapper_storefront_v1: "Listing",
  dapper_storefront_v2: "Listing",
  dapper_offers_v2: "Offer",
  flowty_storefront_v2: "Flowty",
  // 2026-12-06: a Baller bridged to Flow EVM and bought on OpenSea, paid in FLOW.
  opensea_flow_evm: "OpenSea",
}

/** A one-line description of what was sold: rating + positions for a Player, division for a Club. */
export function itemSubtitle(kind: FlowItemKind, overall: number | null, positions: string[] | null, division: number | null): string {
  if (kind === "player") {
    const parts = [overall !== null ? `${overall} OVR` : null, positions && positions.length ? positions.join("/") : null].filter(Boolean)
    return parts.length ? parts.join(" · ") : "Rating not read"
  }
  if (kind === "club") return division !== null ? `Division ${division}` : "Division not read"
  if (kind === "pack") return "Pack"
  return "Baller"
}

export function itemHref(collectionUrlSlug: string, kind: FlowItemKind, nftId: number | string): string {
  return `/${collectionUrlSlug}/item/${kind}/${nftId}`
}

/** A Cadence transaction, or (0x + 64 hex) a Flow EVM one on the EVM explorer. */
export function flowscanTxHref(tx: string): string {
  return /^0x[0-9a-f]{64}$/i.test(tx) ? `https://evm.flowscan.io/tx/${tx}` : `https://www.flowscan.io/tx/${tx}`
}

/** A Gaia NFT bridged to Flow EVM, on the EVM explorer (token id = Gaia NFT id). */
export function gaiaEvmTokenHref(nftId: number | string): string {
  return `https://evm.flowscan.io/token/0x798b0effe43a1144acf1be107f2e04bc5688fab6/instance/${nftId}`
}

/** OpenSea's item page for a Gaia NFT on Flow EVM (shape confirmed 12-06: 200 with the Baller's name; an unknown id redirects to the collection). */
export function openSeaFlowItemUrl(nftId: number | string): string {
  return `https://opensea.io/item/flow/0x798b0effe43a1144acf1be107f2e04bc5688fab6/${nftId}`
}

/** A Flow EVM address (0x + 40 hex). Cadence addresses are 0x + 16 hex. */
export function isEvmAddress(a: string | null | undefined): a is string {
  return typeof a === "string" && /^0x[0-9a-f]{40}$/i.test(a)
}

/**
 * A Baller's page. Keyed by Gaia TEMPLATE id ("t1741"), not NFT id: every minted Baller has a
 * template (each was minted once) while RPC knows the NFT id only for Ballerz it has located
 * (2026-12-06). The NFT-id URL (/ballerz/item/baller/<nft>) still resolves to the same page.
 */
export function ballerHref(templateId: number | string): string {
  return `/ballerz/item/baller/t${templateId}`
}

/** "1,047 of 9,902" → the share a rank sits in, for copy like "top 11%". Null when unreadable. */
export function topPercent(rank: number, total: number): number | null {
  if (!Number.isFinite(rank) || !Number.isFinite(total) || total <= 0 || rank < 1) return null
  return Math.max(1, Math.ceil((rank / total) * 100))
}

/** "0xab08…756a" for a wallet with no username. */
export function shortAddress(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a
}

/**
 * MFL art for a link-preview card (2026-12-11, app/api/og/item): satori cannot decode WebP, and a
 * Club's `logo.webp` has a `logo.png` twin on the same path (measured 200 image/png). Null for any
 * other host — the card then draws no art rather than fetching an unknown origin.
 */
export function mflOgArt(url: string | null | undefined): string | null {
  if (!url || !/^https:\/\/d13e14gtps4iwl\.cloudfront\.net\//.test(url)) return null
  return url.replace(/\.webp(?=$|\?)/i, ".png")
}

/**
 * The Baller's page on ballerz.com, the community's official site (2026-12-11). This is the URL the
 * Gaia contract itself returns as the NFT's ExternalURL since its 2026-10-04 update
 * (github.com/Ballerz-NFT/Ballerz PR #8): `https://ballerz.com/ballerz/` + the template metadata's
 * "id", which equals the Baller number on all 9,902 minted Ballerz (read 2026-12-11). A number Gaia
 * gave to more than one Baller (sets 1 and 3) therefore opens the same page for each of them.
 */
export function ballerzOfficialUrl(ballerNumber: number | null | undefined): string | null {
  return ballerNumber != null && Number.isSafeInteger(ballerNumber) && ballerNumber > 0 ? `https://ballerz.com/ballerz/${ballerNumber}` : null
}

/** Pack types with the same name (MFL re-releases a template under a new id) counted together, biggest first. */
export function mergePulledPackTypes(byPack: Array<{ templateId: number | null; name: string | null; opened: number }>): Array<{ name: string; opened: number }> {
  const m = new Map<string, number>()
  for (const p of byPack) {
    const name = p.name ?? (p.templateId !== null ? `Pack type ${p.templateId}` : "Type not read")
    m.set(name, (m.get(name) ?? 0) + p.opened)
  }
  return [...m.entries()].map(([name, opened]) => ({ name, opened })).sort((a, b) => b.opened - a.opened || a.name.localeCompare(b.name))
}

/** A Sneaker's own page (2026-12-11), keyed by Gaia template like a Baller's. Pure, so client modules can import it. */
export function sneakerHref(templateId: number | string): string {
  return `/ballerz/item/sneaker/t${templateId}`
}
