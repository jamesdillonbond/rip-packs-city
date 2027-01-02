// Which collections has a FINISHED read NOT covered, for a page that adds a whole account up (2027-01-01)?
//
// /share/<wallet> calls its figure "Total Collection FMV". A wallet looked up once in the Top Shot binder has only Top
// Shot read, and a new wallet's card loaded as soon as the FIRST collection landed. Measured on the 152 wallets viewed
// there in 30 days: 61 had never had All Day read, and the chain shows 44 of the 64 with any unread collection holding
// something outside Top Shot (0xbf625ec65e10f04c: 2,263 All Day Moments and 2,812 Pins its total never mentioned).
//
// Same records as finished-read.ts (wallet_backfill_state, else wmc_clean_walks), asked once for all five Flow
// collections. Of 306 wallets a whole-account read finished for in 72 h, none came back short of its own count.

import { normalizeFlowAddress } from "@/lib/address"
import { loggedBoundedRead } from "@/lib/api/logged-bounded-read"
import { readAllDayWithoutLocked } from "@/lib/wallet-search/allday-without-locked"

/** What /api/wallet-backfill-multicollection reads, in the order the site names them. */
export const ACCOUNT_COLLECTIONS = [
  { slug: "nba_top_shot", name: "NBA Top Shot", id: "95f28a17-224a-4025-96ad-adf8a4c63bfd" },
  { slug: "nfl_all_day", name: "NFL All Day", id: "dee28451-5d62-409e-a1ad-a83f763ac070" },
  { slug: "disney_pinnacle", name: "Disney Pinnacle", id: "7dd9dd11-e8b6-45c4-ac99-71331f959714" },
  { slug: "laliga_golazos", name: "LaLiga Golazos", id: "06248cc4-b85f-47cd-af67-1855d14acd75" },
  { slug: "ufc_strike", name: "UFC Strike", id: "9b4824a8-736d-4a96-b450-8dcc0c46b023" },
] as const

export interface FinishedRead {
  found: number
  at: string | null
  /** All Day only: everything on chain was read, but Dapper would not say what this wallet has LOCKED. */
  lockedUnread?: true
  /** How many of `found` were sold or burned since, by our own log. Absent = not known. */
  gone?: number
}
/** slug → its last finished read. A slug that is absent has never had one. */
export type FinishedReads = Record<string, FinishedRead>

/** One collection the account total is missing, wholly (`part: false`) or in part. */
export interface UnfinishedCollection { slug: string; name: string; part: boolean }

const SAMPLE = 200

/**
 * Judged on the first SAMPLE stored rows. Asked of all of them (`created_at <= at`, limit 1), a wallet with no older row
 * read every row it has: 18,804 Moments, 6.8 s, and two look-ups timed out (2027-01-02). Of 164 stored collections the
 * sample never disagreed with the whole. A failed look answers false: the record then counts.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function everyRowIsNewerThan(client: any, addr: string, collectionId: string, at: string): Promise<boolean> {
  try {
    const { data, error } = await loggedBoundedRead(
      client.from("wallet_moments_cache").select("created_at").eq("wallet_address", addr).eq("collection_id", collectionId).order("moment_id").limit(SAMPLE),
      "account-read/row-older-than-record",
    )
    return !error && Array.isArray(data) && (data as Array<{ created_at?: string }>).every((r) => Date.parse(r.created_at ?? "") > Date.parse(at))
  } catch {
    return false
  }
}

/**
 * Far less is stored than this read found, and sales and burns since do not explain it: the rest expired, or is being
 * read again right now. A stored row leaves between reads only when it is sold (sync_wmc_sold_away, every 5 minutes,
 * logged), burned (pinnacle_burn_events) or expired. Measured 2027-01-01 on the 274 stored collections holding less than
 * their last read found: 225 explained to the Moment, and a flat 10 % was wrong both ways (15 whose collector sold or
 * burned more than that read "still reading"; 10 missing over 1 % for no reason passed as whole).
 */
function isShort(read: FinishedRead, held: number): boolean {
  if (read.gone === undefined) return held < read.found * 0.9
  return held < read.found - read.gone - Math.max(1, read.found * 0.01)
}

/** Sets `gone` on each read. One whose look failed stays without it, and is judged on the flat 10 % as before. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function addGoneSince(client: any, addr: string, out: FinishedReads): Promise<void> {
  const dated = ACCOUNT_COLLECTIONS.flatMap((c) => (out[c.slug]?.at && out[c.slug].found > 0 ? [{ id: c.id as string, read: out[c.slug], at: Date.parse(out[c.slug].at as string) }] : []))
  const first = Math.min(...dated.map((d) => d.at))
  if (!Number.isFinite(first)) return
  const pins = out.disney_pinnacle
  const [sold, burned] = await Promise.all([
    loggedBoundedRead(
      client.from("wmc_sold_away_log").select("collection_id, removed_at").eq("wallet_address", addr).gte("removed_at", new Date(first).toISOString()).limit(1000),
      "account-read/sold-since",
    ),
    pins?.at && pins.found > 0
      ? loggedBoundedRead(
          client.from("pinnacle_burn_events").select("nft_id", { count: "exact" }).eq("burned_by", addr).gte("burned_at", pins.at).limit(1),
          "account-read/burned-since",
        )
      : null,
  ])
  if (sold.error || !Array.isArray(sold.data)) return
  for (const d of dated) {
    const n = (sold.data as Array<{ collection_id: string; removed_at: string }>).filter((r) => r.collection_id === d.id && Date.parse(r.removed_at) >= d.at).length
    if (d.read !== pins) d.read.gone = n
    else if (burned && !burned.error && typeof burned.count === "number") d.read.gone = n + burned.count
  }
}

/** True when the stored All Day rows are short of the record. A failed count answers false. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function allDayIsShort(client: any, addr: string, read: FinishedRead): Promise<boolean> {
  if (read.found <= 0) return false
  const { count, error } = await loggedBoundedRead(
    client.from("wallet_moments_cache").select("moment_id", { count: "exact" }).eq("wallet_address", addr).eq("collection_id", ACCOUNT_COLLECTIONS[1].id).limit(1),
    "account-read/all-day-held",
  )
  return !error && typeof count === "number" && isShort(read, count)
}

/** null = could not tell (not a Flow address, or the look failed): say nothing, never "unread". */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readFinishedReads(client: any, wallet: string): Promise<FinishedReads | null> {
  const addr = normalizeFlowAddress(wallet)
  if (!addr) return null
  try {
    const [scans, walks] = await Promise.all([
      loggedBoundedRead(
        client.from("wallet_backfill_state").select("collection_id, last_found_count, last_scanned_at").eq("wallet_address", addr).limit(50),
        "account-read/wallet_backfill_state",
      ),
      loggedBoundedRead(
        client.from("wmc_clean_walks").select("collection_id, observed_count, last_clean_walk_at").eq("wallet_address", addr).limit(50),
        "account-read/wmc_clean_walks",
      ),
    ])
    if (scans.error || walks.error || !Array.isArray(scans.data) || !Array.isArray(walks.data)) return null
    const scanRows = scans.data as Array<{ collection_id: string; last_found_count: number | null; last_scanned_at: string | null }>
    const walkRows = walks.data as Array<{ collection_id: string; observed_count: number | null; last_clean_walk_at: string | null }>
    const out: FinishedReads = {}
    for (const c of ACCOUNT_COLLECTIONS) {
      const s = scanRows.find((r) => r.collection_id === c.id && r.last_scanned_at)
      const w = walkRows.find((r) => r.collection_id === c.id)
      if (s) out[c.slug] = { found: Number(s.last_found_count ?? 0) || 0, at: s.last_scanned_at }
      else if (w) out[c.slug] = { found: Number(w.observed_count ?? 0) || 0, at: w.last_clean_walk_at }
    }
    // 2027-01-01: a record is about the rows it read. Once those expire and the wallet is read again from nothing, the
    // OLD record still stands until the new one lands: the card called 2,400 of 2,552 Moments the total, and $36,673 of
    // $69,640. So it counts only while some stored row is at least as old as it is.
    const outlived = await Promise.all(
      ACCOUNT_COLLECTIONS.map(async (c) => {
        const r = out[c.slug]
        return r && r.at && r.found > 0 && (await everyRowIsNewerThan(client, addr, c.id, r.at)) ? c.slug : null
      }),
    )
    for (const slug of outlived) if (slug) delete out[slug]
    await addGoneSince(client, addr, out).catch(() => undefined)
    // Last, so a walk that read All Day whole but for its locked Moments replaces an old record just set aside, or one
    // the stored rows fall short of: the card otherwise waited 12 minutes on a read that had ended.
    const allDay = out.nfl_all_day
    if (!allDay || (await allDayIsShort(client, addr, allDay).catch(() => false))) {
      const chainOnly = await readAllDayWithoutLocked(client, addr).catch(() => null)
      if (chainOnly && (!allDay?.at || (chainOnly.at !== null && Date.parse(chainOnly.at) > Date.parse(allDay.at)))) out.nfl_all_day = chainOnly
    }
    return out
  } catch {
    return null
  }
}

/**
 * The collections an account total leaves out: never read to the end, or far less stored than the last finished read
 * found with no sale or burn to explain it (isShort).
 */
export function unfinishedCollections(reads: FinishedReads | null, perCollection: unknown): UnfinishedCollection[] {
  if (!reads) return []
  const rows = Array.isArray(perCollection) ? (perCollection as Array<{ slug?: unknown; moments?: unknown }>) : []
  return ACCOUNT_COLLECTIONS.flatMap((c) => {
    const held = Number(rows.find((r) => r?.slug === c.slug)?.moments ?? 0) || 0
    const read = reads[c.slug]
    return read && !isShort(read, held) ? [] : [{ slug: c.slug, name: c.name, part: held > 0 }]
  })
}

/**
 * The same question for a page that has no per-collection count of its own (2027-01-01 evening, X, @JCRLA77). Every page
 * that adds a wallet up had to solve this alone: the share card and the binder had, while the Top Collector Report said
 * "200 moments, ≈ $0.00 FMV, 0 of 4 WNBA sets" 15 s into a first read, and never corrected it.
 * `unfinished: null` = could not tell: say nothing. `slugs` (DB slugs) narrows it to the collections the page shows.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readUnfinished(client: any, wallet: string, slugs?: readonly string[]): Promise<{ reads: FinishedReads | null; unfinished: UnfinishedCollection[] | null }> {
  const addr = normalizeFlowAddress(wallet)
  const reads = addr ? await readFinishedReads(client, addr) : null
  if (!addr || !reads) return { reads: null, unfinished: null }
  const asked = ACCOUNT_COLLECTIONS.filter((c) => !slugs || slugs.includes(c.slug))
  try {
    const held = await Promise.all(
      asked.map(async (c) => {
        const read = reads[c.slug]
        if (!read || read.found <= 0) return { slug: c.slug, moments: 0 }
        const { count, error } = await loggedBoundedRead(
          client.from("wallet_moments_cache").select("moment_id", { count: "exact" }).eq("wallet_address", addr).eq("collection_id", c.id).limit(1),
          "account-read/held",
        )
        // Could not count: the finished read stands, as it does everywhere else.
        return { slug: c.slug, moments: !error && typeof count === "number" ? count : read.found }
      }),
    )
    return { reads, unfinished: unfinishedCollections(reads, held).filter((u) => asked.some((c) => c.slug === u.slug)) }
  } catch {
    return { reads, unfinished: null }
  }
}

/** True when the totals hold every All Day Moment on chain but the wallet's LOCKED ones could not be checked. */
export function allDayLockedUnread(reads: FinishedReads | null): boolean {
  return reads?.nfl_all_day?.lockedUnread === true
}

/** The names of the collections no finished read covers. Empty when it could not be told. */
export function unreadNames(reads: FinishedReads | null): string[] {
  return reads ? ACCOUNT_COLLECTIONS.filter((c) => !reads[c.slug]).map((c) => c.name) : []
}

/**
 * Across several wallets: the collections at least one of them has never been read whole for. For totals built from
 * saved_wallets' cached figures (the public profile, its preview image), which a signup stamps from a 50-row first page
 * minutes before its read finishes. A wallet that could not be asked about adds nothing.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function stillReadingNames(client: any, wallets: readonly string[]): Promise<string[]> {
  const reads = await Promise.all([...new Set(wallets)].slice(0, 8).map((w) => readFinishedReads(client, w)))
  const names = new Set(reads.flatMap((r) => unreadNames(r)))
  return ACCOUNT_COLLECTIONS.map((c) => c.name).filter((n) => names.has(n))
}
