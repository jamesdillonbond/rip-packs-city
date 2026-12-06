// lib/sniper/types.ts
//
// Shared types for the collection sniper page, extracted verbatim in the
// Phase 1 structural refactor of app/(collections)/[collection]/sniper/page.tsx.
// Behavior-identical — no field or shape changes.

export interface SniperDeal {
  flowId: string;
  momentId: string;
  editionKey: string;
  intEditionKey?: string | null;
  playerName: string;
  teamName: string;
  setName: string;
  seriesName: string;
  tier: string;
  parallel: string;
  parallelId: number;
  serial: number;
  circulationCount: number;
  askPrice: number;
  baseFmv: number;
  adjustedFmv: number;
  aspUsd: number | null;
  daysSinceSale: number | null;
  salesCount30d: number | null;
  discount: number;
  confidence: string;
  confidenceSource?: string;
  /** #215: an ASK_ONLY price capped at the edition's sales (from /api/sniper-feed). null = not checked. */
  fmvCapped?: boolean | "comparables" | "offers" | null;
  hasBadge: boolean;
  badgeSlugs: string[];
  badgeLabels: string[];
  badgePremiumPct: number;
  serialMult: number;
  isSpecialSerial: boolean;
  isJersey: boolean;
  serialSignal: string | null;
  thumbnailUrl: string | null;
  /** Disney Pinnacle: the exact catalog render (the pin's own page), null when unresolved. */
  renderId?: string | null;
  /** Disney Pinnacle: the pin is a chaser variant. */
  isChaser?: boolean;
  /** Disney Pinnacle: the studio (Walt Disney Animation Studios, Pixar, Lucasfilm …). */
  studio?: string;
  isLocked: boolean;
  updatedAt: string | null;
  packListingId: string | null;
  packName: string | null;
  packEv: number | null;
  packEvRatio: number | null;
  buyUrl: string;
  listingResourceID: string | null;
  storefrontAddress: string | null;
  source?: "topshot" | "allday" | "golazos" | "pinnacle" | "flowty" | "ufc_aptos";
  paymentToken?: "DUC" | "FUT" | "FLOW" | "USDC_E" | "APT";
  /** Where the listing lives (2026-11-26): set on multi-chain collections (UFC Strike: "aptos"). */
  chain?: "flow" | "aptos";
  /** The venue on that chain ("Rarible"), shown with the chain tag. */
  venue?: string;
  /** UFC Strike on Aptos: the ask in APT (askPrice is its USD value at the day's APT/USD rate). */
  askApt?: number;

  offerAmount?: number | null;
  offerFmvPct?: number | null;
  dealRating?: number;
  isLowestAsk?: boolean;
  // P1a: FMV is thin/uncertain or was clamped to the 90d max sale — show a
  // caveat instead of headlining the discount (Top Shot only).
  lowConfidenceFmv?: boolean;
  /** Disney Pinnacle price drop (2026-12-06): `adjustedFmv` is the MEDIAN of the pin's sales in the last
   *  30 days and `discount` is measured against it, not against the published price. Absent otherwise. */
  priceAnchor?: "recent_sales";
  // Fee-net math (lib/marketplace-fees.ts). Every other price on a deal is
  // GROSS; the marketplace takes its cut out of the SELLER's proceeds, so the
  // headline discount overstates what a flip is worth. netMarginPct is measured
  // against the ASK — the money at risk. Null when the collection has no
  // VERIFIED published rate. Additive only: never feeds discount or ranking.
  netOfFees?: {
    feePct: number;
    netIfResold: number;
    netMarginUsd: number;
    netMarginPct: number;
    flipsNegative: boolean;
  } | null;
  // Phase 2 serial-adjusted FMV (validated #1/perfect premium; additive guide).
  serialFmvEstimate?: {
    estimate_usd: number;
    multiplier: number;
    serial_bucket: "first" | "perfect";
    label: string;
  } | null;
}

export interface FeedResult {
  count: number;
  tsCount?: number;
  flowtyCount?: number;
  lastRefreshed: string;
  deals: SniperDeal[];
  cached?: boolean;
  /**
   * Deal-bearing reads that FAILED on this build (internal source labels, not
   * UI copy). Empty means every source answered, so an empty `deals` is a
   * genuine "nothing matched" — the only case the UI may say so in.
   * See lib/sniper/source-failures.ts.
   */
  sourcesFailed?: string[];
  /** `sourcesFailed.length > 0`. Sent by the route so clients need not derive it. */
  degraded?: boolean;
  /**
   * Every team the collection's Team filter can offer, beyond those on the
   * current board (Top Shot: NBA + WNBA). Absent when not known.
   */
  teamOptions?: string[];
  /**
   * The team the route filtered by, server-side, over its whole pool (every
   * label of the franchise). Null/absent when no team filter was applied.
   */
  teamApplied?: string | null;
  /**
   * #207: the typed player matched nothing as typed, so the route retried with
   * the single catalog name it matches accent-blind. Absent otherwise.
   */
  playerResolved?: { from: string; to: string };
}

export type SortOption =
  | "discount"
  | "price_asc"
  | "price_desc"
  | "fmv_desc"
  | "serial_asc"
  | "listed_desc";
