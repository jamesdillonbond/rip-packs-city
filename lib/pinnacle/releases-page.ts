// lib/pinnacle/releases-page.ts
//
// Reads Disney Pinnacle's own releases page (https://disneypinnacle.com/releases) — 2026-12-06.
//
// WHY. The page embeds the issuer's release book (its last ~20 releases) as data: price, purchase
// window, capsules sold, the PackNFT distributions a release sells, and — for a mystery-capsule
// release — the OFFICIAL ODDS of every pin a capsule can reveal (`capsuleEditions[].odds`, a weight
// per edition; a pin's chance is its weight over the release's total). Until now RPC had no odds for
// any Pinnacle product ("Dapper publishes no per-tier pull odds" on the Packs tab) and the drops
// calendar learned a capsule sale's price and close from hand-entered corrections.
//
// Checked against the chain the day this was written: Winnie the Pooh Gingerbread Vol.1's stated
// odds by finish (58.50 / 23.58 / 14.57 / 3.34 %) against 24,123 minted pins (57.28 / 24.46 / 14.34 /
// 3.91 %).
//
// SHAPE. A Next.js flight payload: JSON inside a JS string, so every quote arrives as \" and a big
// integer as the string "$n<digits>". Pure — no fetch, no DB. A page that does not carry the
// release book THROWS (the caller fails its run); it never returns an empty list as "no releases".

export interface PinnacleReleaseCapsuleEdition {
  /** pinnacle_catalog.edition_id (text there; digits only). */
  editionId: string
  /** The issuer's weight for this edition; chance = weight / sum of the release's weights. */
  odds: number
  sortOrder: number | null
}

export interface PinnacleRelease {
  releaseId: string
  title: string
  /** The release's own render id, e.g. "OEV1-WPGB-R1". */
  renderId: string | null
  /** The set's render prefix (renderId without its "-R<n>" tail), e.g. "OEV1-WPGB". */
  setKey: string | null
  priceUsd: number
  maxPerPurchase: number | null
  isPurchasable: boolean | null
  purchaseStart: string | null
  purchaseEnd: string | null
  /** Units sold so far, as the issuer counts them. */
  totalPurchaseCount: number | null
  /** The release's cap, where it has one (a Limited Edition draw). */
  maxTotal: number | null
  /** PackNFT distribution ids this release sells (empty for an open-edition capsule). */
  distIds: string[]
  capsuleEditions: PinnacleReleaseCapsuleEdition[]
}

const RELEASE_START = '{"$typeName":"atlas.v1.Release","releaseId":"'
const CAPSULE_EDITION_TYPE = '"$typeName":"atlas.v1.ReleaseCapsuleEdition"'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function bigIntField(seg: string, key: string): number | null {
  const m = seg.match(new RegExp(`"${key}":"\\$n([0-9]{1,15})"`))
  return m ? Number(m[1]) : null
}

function timestampField(seg: string, key: string): string | null {
  const m = seg.match(new RegExp(`"${key}":\\{"\\$typeName":"google\\.protobuf\\.Timestamp","seconds":"\\$n([0-9]{9,11})"`))
  if (!m) return null
  const ms = Number(m[1]) * 1000
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

function decodeJsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string
  } catch {
    return raw
  }
}

/**
 * Every release the page carries, newest first as the page lists them.
 * Throws when the page holds no release object, or when a release's capsule editions could not
 * all be read (a partial odds table would publish wrong chances for the editions it did read).
 */
export function parsePinnacleReleases(html: string): PinnacleRelease[] {
  if (!html) throw new Error("pinnacle releases page: empty body")
  // Flight strings escape quotes once; a title's own escapes (&) survive and are decoded per field.
  const text = html.replace(/\\"/g, '"')
  const starts: number[] = []
  for (let i = text.indexOf(RELEASE_START); i !== -1; i = text.indexOf(RELEASE_START, i + 1)) starts.push(i)
  if (starts.length === 0) throw new Error("pinnacle releases page: no release objects found (page shape changed?)")

  const byId = new Map<string, PinnacleRelease>()
  for (let k = 0; k < starts.length; k++) {
    const seg = text.slice(starts[k], k + 1 < starts.length ? starts[k + 1] : starts[k] + 200_000)
    const releaseId = seg.slice(RELEASE_START.length, RELEASE_START.length + 36)
    if (!UUID_RE.test(releaseId)) throw new Error(`pinnacle releases page: unreadable release id at object ${k}`)
    if (byId.has(releaseId)) continue // the page repeats its payload for hydration; first copy wins
    const titleRaw = seg.match(/"title":"((?:[^"\\]|\\.)*)"/)?.[1]
    const priceCents = bigIntField(seg, "priceCents")
    if (!titleRaw || priceCents == null) throw new Error(`pinnacle releases page: release ${releaseId} has no title or price`)
    const renderId = seg.match(/"renderId":"([A-Za-z0-9-]{3,64})"/)?.[1] ?? null

    // Capsule editions: only up to the next top-level field after the array, so a later release's
    // editions can never be read into this one (the segment already ends at the next release).
    const capsuleEditions: PinnacleReleaseCapsuleEdition[] = []
    const seen = new Set<string>()
    for (const m of seg.matchAll(/\{"\$typeName":"atlas\.v1\.ReleaseCapsuleEdition"([^}]*)\}/g)) {
      const body = m[1]
      const odds = bigIntField(body, "odds")
      const editionId = body.match(/"editionId":"\$n([0-9]{1,9})"/)?.[1]
      if (odds == null || odds <= 0 || !editionId) {
        throw new Error(`pinnacle releases page: release ${releaseId} has a capsule edition without odds or an edition id`)
      }
      if (seen.has(editionId)) throw new Error(`pinnacle releases page: release ${releaseId} lists edition ${editionId} twice`)
      seen.add(editionId)
      capsuleEditions.push({ editionId, odds, sortOrder: bigIntField(body, "sortOrder") })
    }
    const stated = seg.split(CAPSULE_EDITION_TYPE).length - 1
    if (stated !== capsuleEditions.length) {
      throw new Error(`pinnacle releases page: release ${releaseId} states ${stated} capsule editions, read ${capsuleEditions.length}`)
    }

    const distIds: string[] = []
    for (const m of seg.matchAll(/"distributionId":"\$n([0-9]{1,9})"/g)) if (!distIds.includes(m[1])) distIds.push(m[1])

    const purchasable = seg.match(/"isPurchasable":(true|false)/)?.[1]
    byId.set(releaseId, {
      releaseId,
      title: decodeJsonString(titleRaw),
      renderId,
      setKey: renderId ? renderId.replace(/-R[0-9]+$/, "") : null,
      priceUsd: priceCents / 100,
      maxPerPurchase: bigIntField(seg, "maxPerPurchase"),
      isPurchasable: purchasable == null ? null : purchasable === "true",
      purchaseStart: timestampField(seg, "purchaseStartDate"),
      purchaseEnd: timestampField(seg, "purchaseEndDate"),
      totalPurchaseCount: bigIntField(seg, "totalPurchaseCount"),
      maxTotal: bigIntField(seg, "maxTotal"),
      distIds,
      capsuleEditions,
    })
  }
  return [...byId.values()]
}

export const PINNACLE_RELEASES_URL = "https://disneypinnacle.com/releases"
