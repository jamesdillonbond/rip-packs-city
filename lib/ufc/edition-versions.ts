// lib/ufc/edition-versions.ts
//
// UFC Strike (Top Shot parity, 2026-12-24): the edition page's ladder of other versions of the same Moment.
// 35 Moments were minted twice: the Standard edition (/23,970) and a 1 of 1 "ORIGIN" beside it, in a set named
// "<set> ORIGIN" with the same fighter and the same clip. Measured over all 582 editions: 35 pairs, no ORIGIN
// without its Standard edition, and no other two editions share a fighter and a set.
//
// THREE STATES, as on All Day: a failed read is ok:false and the section renders nothing (no ladder is a layout
// choice, never a claim); one version is ok:true with no rows; a failed FMV read keeps the ladder, "no FMV".

import { supabaseAdmin } from "@/lib/supabase"
import { apiReadTimeoutMs } from "@/lib/api/bounded-read"
import { withQueryDeadline } from "@/lib/analytics/rpc-with-retry"
import type { AllDayVersion } from "@/lib/allday/edition-versions"

const UFC_COLLECTION_ID = "9b4824a8-736d-4a96-b450-8dcc0c46b023"
const ORIGIN = " ORIGIN"

/** The two set names a Moment's versions live under, or null when there is no set name to go by. */
export function ufcVersionSetNames(setName: string | null | undefined): [string, string] | null {
  const s = setName?.trim()
  if (!s) return null
  const standard = s.toUpperCase().endsWith(ORIGIN) ? s.slice(0, -ORIGIN.length).trim() : s
  return standard ? [standard, standard + ORIGIN] : null
}

type Rows = Array<Record<string, unknown>>

export async function fetchUfcVersions(
  edition: { id: string; playerName: string | null | undefined; setName: string | null | undefined },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any = supabaseAdmin,
): Promise<{ ok: boolean; versions: AllDayVersion[] }> {
  const names = ufcVersionSetNames(edition.setName)
  if (!names || !edition.playerName) return { ok: true, versions: [] }
  try {
    const sibs = await withQueryDeadline<Rows>(
      db.from("editions").select("id,external_id,set_name,circulation_count,thumbnail_url")
        .eq("collection_id", UFC_COLLECTION_ID).eq("player_name", edition.playerName).in("set_name", names)
        .order("circulation_count", { ascending: false }).order("external_id", { ascending: true }).limit(4),
      "edition/ufc-versions",
      apiReadTimeoutMs(),
    )
    if (sibs.error) return { ok: false, versions: [] }
    const rows = (sibs.data ?? []).filter((r) => typeof r.id === "string" && typeof r.external_id === "string")
    if (rows.length < 2) return { ok: true, versions: [] }
    const fmv = await withQueryDeadline<Rows>(
      db.from("edition_fmv_current").select("edition_id,fmv_usd").in("edition_id", rows.map((r) => r.id as string)),
      "edition/ufc-versions-fmv",
      apiReadTimeoutMs(),
    )
    const priced = new Map((fmv.error ? [] : fmv.data ?? []).map((f) => [f.edition_id as string, f.fmv_usd == null ? null : Number(f.fmv_usd)]))
    return {
      ok: true,
      versions: rows.map((r) => ({
        id: r.id as string,
        externalId: r.external_id as string,
        label: r.set_name === names[1] ? "Origin" : "Standard",
        circulation: r.circulation_count == null ? null : Number(r.circulation_count),
        thumbnailUrl: typeof r.thumbnail_url === "string" ? r.thumbnail_url : null,
        fmvUsd: priced.get(r.id as string) ?? null,
        isSelf: r.id === edition.id,
        premiumVsWidest: null,
      })),
    }
  } catch {
    return { ok: false, versions: [] }
  }
}
