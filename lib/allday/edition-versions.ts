// lib/allday/edition-versions.ts
//
// NFL All Day (Top Shot parity, 2026-12-11): the edition page's "Other Versions of
// This Play" ladder. Top Shot builds its parallel ladder from `setID:playID::subID`
// keys; All Day has no such key — every version of a play is its own numeric
// edition that shares the play's on-chain id (`editions.play_id_onchain`) inside one
// set. Measured 12-11 over the closed 6,190-edition catalogue: 551 plays carry more
// than one edition, all inside a single set — 240 a two-edition ladder (most a
// Rare /300 beside a Legendary /30 of the same play, e.g. "Dynamic"), 260 three
// (e.g. "Ball Hawk (Parallel)" /299 · /50 · /25), 48 four. Until this module the
// page showed none of them: `get_edition_parallels` matches `setID:playID` keys
// only and excludes the edition's own set, so All Day's ladders were invisible.
//
// Labels are the tier (Rare, Legendary …) and the card's second line carries the
// mint; All Day publishes no colour name for its parallels in our data, so none
// is invented.
//
// THREE STATES: a failed read returns ok:false and the section renders nothing
// (no ladder is a layout choice, never a claim); an edition with one version returns
// ok:true with no rows and the section self-hides; a failed FMV read keeps the
// ladder and shows "no FMV", never $0.

import { supabaseAdmin } from "@/lib/supabase"
import { apiReadTimeoutMs } from "@/lib/api/bounded-read"
import { withQueryDeadline } from "@/lib/analytics/rpc-with-retry"

export const ALLDAY_COLLECTION_ID = "dee28451-5d62-409e-a1ad-a83f763ac070"

export interface AllDayVersion {
  id: string
  externalId: string
  /** The tier in title case ("Rare", "Legendary"); "Version" when the tier is unknown. */
  label: string
  circulation: number | null
  thumbnailUrl: string | null
  fmvUsd: number | null
  isSelf: boolean
  /**
   * This version's price as a multiple of the WIDEST version's (largest mint) — the
   * All Day reading of Top Shot's "premium vs Standard" pill. Null for the widest
   * version itself, a version tied with it on mint, or when either price is unknown.
   */
  premiumVsWidest: number | null
}

/** Premium of each version over the widest-mint version. Pure; exported for the test. */
export function withPremiums(versions: Array<Omit<AllDayVersion, "premiumVsWidest">>): AllDayVersion[] {
  let widest: Omit<AllDayVersion, "premiumVsWidest"> | null = null
  for (const v of versions) if (v.circulation != null && (widest == null || v.circulation > (widest.circulation ?? -1))) widest = v
  const base = widest?.fmvUsd ?? null
  return versions.map((v) => ({
    ...v,
    premiumVsWidest:
      widest && v !== widest && base != null && base > 0 && v.fmvUsd != null &&
      v.circulation != null && v.circulation < (widest.circulation ?? 0)
        ? v.fmvUsd / base
        : null,
  }))
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any
type SelfRows = Array<{ play_id_onchain: number | null; set_id_onchain: number | null }>
type SibRows = Array<Record<string, unknown>>
type FmvRows = Array<{ edition_id: string; fmv_usd: unknown }>

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** "RARE" → "Rare", "ULTIMATE" → "Ultimate"; anything unusable → "Version". */
export function allDayTierLabel(tier: unknown): string {
  if (typeof tier !== "string") return "Version"
  const t = tier.trim().toLowerCase()
  if (!t) return "Version"
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export async function fetchAllDayVersions(
  editionId: string,
  injected?: Db,
): Promise<{ ok: boolean; versions: AllDayVersion[] }> {
  const db: Db = injected ?? supabaseAdmin
  try {
    const self = await withQueryDeadline<SelfRows>(
      db.from("editions").select("play_id_onchain,set_id_onchain").eq("id", editionId).eq("collection_id", ALLDAY_COLLECTION_ID).limit(1),
      "edition/allday-versions-self",
      apiReadTimeoutMs(),
    )
    if (self.error) return { ok: false, versions: [] }
    const row = (self.data ?? [])[0]
    const playId = row?.play_id_onchain ?? null
    if (playId == null) return { ok: true, versions: [] }
    let sibQuery = db.from("editions")
      .select("id,external_id,tier,circulation_count,thumbnail_url")
      .eq("collection_id", ALLDAY_COLLECTION_ID)
      .eq("play_id_onchain", playId)
    // Versions are siblings INSIDE one ON-CHAIN set (true of every multi-edition play on
    // 12-11); the filter keeps a future cross-set reuse of a play id from reading as a
    // parallel. ⛔ Not `set_id`: RPC's `sets` rows split one on-chain set by tier, so the
    // Rare /300 and Legendary /30 of a "Dynamic" play carry DIFFERENT set_id uuids — a
    // set_id filter hid all 180 tier ladders (caught live on edition 1506, 12-11).
    if (row?.set_id_onchain != null) sibQuery = sibQuery.eq("set_id_onchain", row.set_id_onchain)
    const sibs = await withQueryDeadline<SibRows>(
      sibQuery
        .order("circulation_count", { ascending: false })
        .order("external_id", { ascending: true })
        .limit(12),
      "edition/allday-versions",
      apiReadTimeoutMs(),
    )
    if (sibs.error) return { ok: false, versions: [] }
    const rows = (sibs.data ?? []).filter((r) => typeof r.id === "string" && typeof r.external_id === "string")
    if (rows.length < 2) return { ok: true, versions: [] }
    const fmv = await withQueryDeadline<FmvRows>(
      db.from("edition_fmv_current").select("edition_id,fmv_usd").in("edition_id", rows.map((r) => r.id as string)),
      "edition/allday-versions-fmv",
      apiReadTimeoutMs(),
    )
    const fmvBy = new Map<string, number | null>()
    if (!fmv.error) for (const f of fmv.data ?? []) fmvBy.set(f.edition_id, num(f.fmv_usd))
    return {
      ok: true,
      versions: withPremiums(rows.map((r) => ({
        id: r.id as string,
        externalId: r.external_id as string,
        label: allDayTierLabel(r.tier),
        circulation: num(r.circulation_count),
        thumbnailUrl: typeof r.thumbnail_url === "string" ? r.thumbnail_url : null,
        fmvUsd: fmvBy.get(r.id as string) ?? null,
        isSelf: r.id === editionId,
      }))),
    }
  } catch {
    return { ok: false, versions: [] }
  }
}
