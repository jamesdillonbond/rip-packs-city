// lib/pinnacle/spares.ts — "Your spares" on /insights/pinnacle-burns (2026-12-24). Client-safe: the caller brings the db.
//
// The Forge asks a collector to give up pins, and 64 % of the pins in the wallets RPC tracks are a second or later copy
// of a design that wallet already holds. So the useful question is which copies cost least to lose. A spare is a copy
// past the first, of a pin whose edition type The Forge's rules leave open (not Starter, Legendary or Genesis).
//
// ⛔ RPC cannot see whose pins are locked (lib/pinnacle/set-locks-view.ts), and the wallet cache does not rank serials,
//    so neither is guessed: the page tells the collector to check both. Prism values are not published, so none is shown.

export interface SparePin {
  render_id: string
  character_name: string | null
  set_name: string | null
  variant: string | null
  edition_type: string | null
  copies: number
  spares: number
  fmv_usd: number | null
  ask_usd: number | null
}

export interface WalletBurns {
  pins: number
  designs: number
  first_at: string | null
  last_at: string | null
  fmv_usd: number
  unpriced: number
  /** Of those pins, how many this wallet bought (its own purchase was the pin's last sale), and what it paid. */
  bought: number
  spent_usd: number
}

export interface PinnacleSpares {
  wallet: string
  /** false = RPC has no Pinnacle holdings for this wallet: unknown, never "holds none". */
  wallet_indexed: boolean
  pins_held: number
  /** Held pins whose design RPC has not identified, so they are not counted either way. */
  pins_unnamed: number
  pins_allowed: number
  spares: number
  spare_designs: number
  spares_fmv_usd: number
  spares_unpriced: number
  /** By lowest ask, or FMV for a pin nobody lists. */
  spares_at_2_or_less: number
  /** What this wallet has burned since 12-10, read from the chain, so known for any wallet; null when not supplied. */
  burned: WalletBurns | null
  cheapest: SparePin[]
  most_valuable: SparePin[]
}

const COUNTS = ["pins_held", "pins_unnamed", "pins_allowed", "spares", "spare_designs", "spares_fmv_usd", "spares_unpriced", "spares_at_2_or_less"] as const

/** The function's jsonb, checked. A payload missing a count throws: a missing count must not read as 0 spares. */
export function shapeSpares(raw: unknown): PinnacleSpares {
  const d = raw as Record<string, unknown> | null
  if (!d || typeof d.wallet_indexed !== "boolean" || !Array.isArray(d.cheapest) || !Array.isArray(d.most_valuable) || COUNTS.some((k) => typeof d[k] !== "number")) {
    throw new Error("get_pinnacle_spares returned an unreadable payload")
  }
  const b = d.burned as Record<string, unknown> | null | undefined
  const burned = b && ["pins", "designs", "fmv_usd", "unpriced", "bought", "spent_usd"].every((k) => typeof b[k] === "number") ? b : null
  return { ...d, burned } as unknown as PinnacleSpares
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchPinnacleSpares(db: any, wallet: string): Promise<PinnacleSpares> {
  const { data, error } = await db.rpc("get_pinnacle_spares", { p_wallet: wallet, p_limit: 40 })
  if (error) throw new Error(`get_pinnacle_spares: ${error.message}`)
  return shapeSpares(data)
}
