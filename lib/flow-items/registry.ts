// lib/flow-items/registry.ts
//
// ITEM-grain Flow collections (2026-11-28): every NFT is one of a kind, so there is no
// edition and no serial. MFL (Metaverse Football League) players, clubs and packs, and
// BALLERZ avatars (Gaia sets 1-3). Rows live in public.flow_items / flow_item_sales,
// not editions / sales. One registry feeds the ingest lane, the readers and the pages.
//
// Addresses and type IDs were read from mainnet on 2026-11-28 (account contracts and
// live sale transactions); see Project doc claude/mfl-ballerz-scoping-2026-11-28.md.

export const MFL_COLLECTION_ID = "46701f87-dc58-4edd-b38a-7b44d7acf6d4"
export const BALLERZ_COLLECTION_ID = "8ea6e910-7755-4130-8372-59693ee9b187"

export const MFL_ADDRESS = "0x8ebcbfd516b1da27"
export const GAIA_ADDRESS = "0x8b148183c28ff88f"

/** Gaia set IDs whose name is "Ballerz" (Gaia also holds Sneakerz, Shareef O'Neal, rings…). */
export const BALLERZ_SET_IDS: ReadonlySet<number> = new Set([1, 2, 3])

/**
 * Gaia set 7, "Sneakerz" (2026-12-11): 20,735 templates, every one minted, read from Gaia. A
 * Sneaker is a template of this set; flow_items stores held ones as kind "sneaker" under the
 * BALLERZ collection.
 */
export const SNEAKERZ_SET_ID = 7

/**
 * MFL's own wallet: it collects the marketplace fee on player sales and lists packs on the
 * v1 storefront (22 of 88 sampled pack sales, 2026-11-28). A sale it SELLS is a primary sale.
 */
export const MFL_PUBLISHER_WALLETS: ReadonlySet<string> = new Set(["0x15e71a9f7fe7d53d"])

/**
 * MFL's pack-distribution wallet: after MFLPack.Opened burns a pack, this wallet signs and pays
 * a SEPARATE tx that withdraws the Players from itself and deposits them to the opener (3 of 3
 * probed openings, 2026-11-28, ~25 blocks later). A Player transfer FROM it is a pack delivery.
 */
export const MFL_DISTRIBUTOR_WALLETS: ReadonlySet<string> = new Set(["0xff8d2bbed8164db0"])

export type FlowItemKind = "player" | "club" | "pack" | "baller" | "sneaker"

export interface FlowItemType {
  nftTypeId: string
  collectionId: string
  collectionSlug: "mfl" | "ballerz"
  kind: FlowItemKind
  contractAddress: string
  contractName: string
  /** Contract-specific Deposit / Withdraw event types (the v1 price decoder keys on them). */
  depositEvent: string
  withdrawEvent: string
}

function t(collectionSlug: "mfl" | "ballerz", kind: FlowItemKind, address: string, contractName: string): FlowItemType {
  const a = address.replace(/^0x/, "")
  return {
    nftTypeId: `A.${a}.${contractName}.NFT`,
    collectionId: collectionSlug === "mfl" ? MFL_COLLECTION_ID : BALLERZ_COLLECTION_ID,
    collectionSlug,
    kind,
    contractAddress: address,
    contractName,
    depositEvent: `A.${a}.${contractName}.Deposit`,
    withdrawEvent: `A.${a}.${contractName}.Withdraw`,
  }
}

export const FLOW_ITEM_TYPES: readonly FlowItemType[] = [
  t("mfl", "player", MFL_ADDRESS, "MFLPlayer"),
  t("mfl", "club", MFL_ADDRESS, "MFLClub"),
  t("mfl", "pack", MFL_ADDRESS, "MFLPack"),
  t("ballerz", "baller", GAIA_ADDRESS, "Gaia"),
]

const BY_TYPE_ID = new Map(FLOW_ITEM_TYPES.map((x) => [x.nftTypeId, x]))

export function flowItemTypeFor(nftTypeId: string | null | undefined): FlowItemType | null {
  if (!nftTypeId) return null
  return BY_TYPE_ID.get(nftTypeId) ?? null
}

/** Display unit per kind (Trevor's unit rule: never "Moments" outside Top Shot / All Day / Golazos / UFC). */
export const FLOW_ITEM_UNITS: Record<FlowItemKind, { one: string; many: string }> = {
  player: { one: "Player", many: "Players" },
  club: { one: "Club", many: "Clubs" },
  pack: { one: "Pack", many: "Packs" },
  baller: { one: "Baller", many: "Ballerz" },
  sneaker: { one: "Sneaker", many: "Sneakerz" },
}

/**
 * A secondary sale at or under this price is a TRANSFER, not a price (2026-12-06): MFL collectors
 * move Players between their own wallets by accepting a $0.01 offer — 489 of 4,168 secondary
 * Player sales in 30 days, all accepted offers, in 89 seller→buyer pairs. Mirrors the `<= 0.02`
 * in get_mfl_comp_ladder / get_mfl_comp_ladder_fresh / get_flow_item_overview (20261206175713).
 */
export const TRANSFER_MAX_USD = 0.02

/** Pure: a recorded sale that is really a wallet-to-wallet move. A publisher (primary) sale never is. */
export function isTransferSale(priceUsd: number, isPrimary: boolean): boolean {
  return !isPrimary && Number.isFinite(priceUsd) && priceUsd <= TRANSFER_MAX_USD
}

/**
 * The mirror of a transfer (2026-12-06): a few MFL wallets pay each other by selling a near-worthless
 * Player for hundreds of dollars (a 43-rated, 37-year-old MID for $800; a 43-rated DEF for $2,000).
 * A secondary sale is a PAYMENT, not a price, when it is at least PAYMENT_MIN_USD AND at least
 * PAYMENT_MEDIAN_MULTIPLE × the median of its rating + position group. 24 sales in 60 days, 7.1 % of
 * Player USD; only 1 sale sat between 30× and 50×. Mirrors get_mfl_comp_ladder /
 * get_mfl_comp_ladder_fresh (20261206233321), which leave them out of comparables.
 */
export const PAYMENT_MIN_USD = 50
export const PAYMENT_MEDIAN_MULTIPLE = 50

/** Pure: a recorded sale priced so far above its group that it is a payment, not a price. */
export function isPaymentSale(priceUsd: number, groupMedianUsd: number | null): boolean {
  if (!Number.isFinite(priceUsd) || groupMedianUsd === null || !Number.isFinite(groupMedianUsd)) return false
  return priceUsd >= PAYMENT_MIN_USD && priceUsd >= PAYMENT_MEDIAN_MULTIPLE * groupMedianUsd
}

/** Payment vaults priced at $1 (Dapper Utility Coin). Anything else is not priced yet. */
export const USD_PEGGED_VAULTS: ReadonlySet<string> = new Set([
  "A.ead892083b3e2c6c.DapperUtilityCoin.Vault",
])

/** Parse MFL's comma-separated `positions` trait ("CB", "LM, RM") into a clean array. */
export function parsePositions(raw: unknown): string[] | null {
  if (typeof raw !== "string" || raw.trim() === "") return null
  const out = raw
    .split(/[,|/]/)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^[A-Z]{1,4}$/.test(s))
  return out.length > 0 ? out : null
}

/** A trait value as an integer, or null when absent / not a number (never a default 0). */
export function intTrait(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null
  const n = Number(raw)
  return Number.isInteger(n) ? n : null
}
