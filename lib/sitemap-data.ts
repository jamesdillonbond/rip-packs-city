// lib/sitemap-data.ts
//
// Enumerates every ANON-INDEXABLE URL on the site for search-engine crawlers.
// The sitemap must list only routes a logged-out Googlebot can actually fetch
// (HTTP 200) — anything that 302→/login wastes crawl budget and lands in GSC's
// "Page with redirect" coverage bucket. The public surface is defined by
// proxy.ts `isPublicPath`; this file mirrors it. (Pruned 2026-05-31.)
//
// Covers:
//   • root + static legal/marketing pages (about, privacy, terms)
//   • /nba/fast-break (public optimizer) + /insights/* (public wedge surfaces)
//   • /{collection}/overview + the anon-public in-app FEATURE TABS.
//     ⚠ CORRECTED 2026-08-20 — this block used to read "overview is the ONLY
//     anon-public per-collection page … the in-app feature tabs are auth-gated,
//     so they are NOT listed." That was true when written (2026-05-31) and
//     STOPPED being true on 2026-07-17, when proxy.ts un-gated the read-only
//     feature tabs for anonymous visitors (GET/HEAD, the 5 published slugs).
//     For a month those tabs were anon-200, robots-allowed, self-canonical and
//     carrying bespoke per-tab SEO copy — every signal saying "index me" — while
//     the one file whose job is to tell Googlebot they exist asserted they were
//     gated. Measured 2026-08-20: 28 such URLs.
//     The set is DERIVED, never listed: each collection's own `pages` array
//     intersected with lib/seo `PUBLIC_TAB_PAGES`. Tabs with no PAGE_META entry
//     (pack-sniper / challenges / hot-floors) are excluded because they
//     canonicalise to the collection root rather than to themselves.
//     The /analytics/** SECTION (a different surface from the per-collection
//     /{collection}/analytics TAB) was auth-gated and unlisted until 2026-10-25;
//     it is anon-public now and its hub / API / methodology pages are listed in
//     STATIC_SITEMAP_PAGES.
//     __tests__/sitemap-urls-are-anon-public.test.ts cross-checks every emitted
//     URL against proxy.ts `isPublicPath` in BOTH directions, so the claim in
//     this comment can no longer drift back into unverified prose.
//   • per-edition pages — every editions row in a published collection (~23.5K)
//   • per-set / per-player / per-team pages — distinct slugs derived from
//     those edition rows
//   • per-series pages — one per collection_series.display_label (~28)
//   • per-pack pages — every pack_distributions row (~5.2K)
//   • /moment/<id> — top-N cross-collection canonical detail pages
//   • /profile/<username> — public profile cards (robots allows; /profile/edit
//     is gated and never listed)
//
// Edition collections are filtered by collection_id directly (not via a
// PostgREST embedded join on collections.slug, which returned 0 rows at
// generation time). collection_series carries NO timestamp column, so its
// entries carry no lastModified.
//
// ⚠ NO ENTRY IS EVER STAMPED "NOW" (2026-09-25, the child-segment half of R35).
// A lastModified we do not know is OMITTED, never filled with the generation
// time: every static page, insights board and collection tab used to read
// <lastmod>=now on every fetch — /privacy and /terms included — and Google
// discounts a sitemap whose lastmod always says "now", which costs the rows
// whose timestamps ARE real (editions, packs, profiles) their signal too.
// <lastmod> is optional in the protocol; the route emits it only when known.
//
// SPLIT (2026-07-11): served as 5 segment children via generateSitemaps()
// (/sitemap/0.xml … /sitemap/4.xml) behind a hand-rolled sitemap INDEX at
// /sitemap.xml (app/sitemap.xml/route.ts) so the GSC-registered URL keeps
// working. Segments: 0 static+insights+overviews+series+profiles,
// 1 Top Shot editions, 2 AllDay/Golazos/UFC/Candy editions,
// 3 set/player/team entities + top moments, 4 packs + Pinnacle pins,
// 5-8 Panini editions in four id-range shards (2026-10-14, see PANINI_SHARDS),
// 9 BALLERZ Baller pages, one per minted Gaia template (2026-12-06).
// Google rejects a WHOLE child over 50,000 URLs or 50MB, so
// buildSitemapSegment refuses to emit one (MAX_URLS_PER_SITEMAP).
// Served by app/sitemap/[id]/route.ts (children) + app/sitemap.xml/route.ts
// (index) — Next's metadata sitemap convention claims /sitemap.xml even with
// generateSitemaps (build error: 'Conflicting route and metadata'), so the
// whole surface is hand-rolled route handlers.

import { ballerzTeamHref } from '@/lib/flow-items/ballerz-traits'
import { PRICED_ONLY_EDITION_COLLECTIONS, isItemKindSearchable } from '@/lib/seo-index-policy'
import type { MetadataRoute } from 'next'
import { paniniSubjectIsPlayer } from '@/lib/panini/subjects'
import { paniniLineSlugsOf } from '@/lib/panini/lines'
import { createClient } from '@supabase/supabase-js'
import { listedCollections } from '@/lib/collections'
import { getCollectionByDbSlug, getCollectionByUuid } from '@/lib/collection-slug'
import { slugifyName, slugifyPlayerName } from '@/lib/entity-labels'
import { isTeamMoment, pinnacleFranchiseName } from '@/lib/entity-href'
import { isExhibitionTeamSlug } from '@/lib/team-denylist'
import { CANDY_MLB_PUBLIC, GACHA_ONCHAIN_PUBLIC, PANINI_PUBLIC } from '@/lib/launch-flags'
import { PUBLIC_TAB_PAGES, isStandaloneFoldedTab } from '@/lib/seo'
import { franchiseHubPath } from '@/lib/franchise-hub-path'
import { playerHubPath } from '@/lib/player-hub-path'

const BASE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://www.rippackscity.com'

/**
 * The hand-authored, non-database-derived pages of segment 0.
 *
 * ⚠ EXPORTED SO A TEST CAN READ IT, and that is the whole point. These are the
 * URLs this repo TELLS GOOGLE TO CRAWL, which is a stronger claim than "proxy.ts
 * does not redirect it" — `isPublicPath` returns true for `/admin/**` too, where
 * the page enforces its own bearer auth and an anonymous visitor sees nothing.
 * Sitemap membership is therefore the repo's own assertion that a path renders
 * real content to an anonymous crawler, which makes it the right population for
 * `__tests__/e2e-smoke-covers-sitemap-static-pages.test.ts` to demand the
 * rendered-DOM monitor covers. Restating these paths in the test would rebuild
 * the curated list the monitor already drifted on once.
 */
export const STATIC_SITEMAP_PAGES: ReadonlyArray<{
  path: string
  changeFrequency: 'daily' | 'weekly' | 'monthly' | 'yearly'
  priority: number
}> = [
  { path: '/',                                 changeFrequency: 'daily',   priority: 1.0 },
  { path: '/about',                            changeFrequency: 'monthly', priority: 0.5 },
  // 2026-10-24: help, FAQ and contact (app/help/page.tsx).
  { path: '/help',                             changeFrequency: 'monthly', priority: 0.4 },
  // 2026-11-27: the beginner's guide (app/help/new-to-collecting/page.tsx).
  { path: '/help/new-to-collecting',           changeFrequency: 'monthly', priority: 0.5 },
  // 2026-10-25: the /analytics section is anon-public (proxy.ts). Its hub, the
  // public FMV API doc and the methodology index are advertised; per-wallet and
  // per-set detail pages are not (an unbounded population, reached by links).
  { path: '/analytics',                        changeFrequency: 'daily',   priority: 0.6 },
  { path: '/analytics/api',                    changeFrequency: 'monthly', priority: 0.5 },
  { path: '/analytics/methodology',            changeFrequency: 'monthly', priority: 0.4 },
  // 2026-09-28: the cross-collection Sniper hub (app/sniper/page.tsx).
  { path: '/sniper',                           changeFrequency: 'daily',   priority: 0.7 },
  // 2026-09-28: the cross-collection Market hub (app/market/page.tsx).
  { path: '/market',                           changeFrequency: 'daily',   priority: 0.7 },
  { path: '/privacy',                          changeFrequency: 'yearly',  priority: 0.3 },
  { path: '/terms',                            changeFrequency: 'yearly',  priority: 0.3 },
  { path: '/legal/fmv-methodology',            changeFrequency: 'monthly', priority: 0.4 },
  { path: '/blog',                             changeFrequency: 'weekly',  priority: 0.5 },
  { path: '/blog/permanent-moments-ipfs',      changeFrequency: 'monthly', priority: 0.5 },
  { path: '/blog/pinnacle-star-wars-day-2026', changeFrequency: 'monthly', priority: 0.5 },
  { path: '/blog/premium-chance-hit-vs-chance-hit', changeFrequency: 'monthly', priority: 0.5 },
  // 2026-09-25: the team-hub directory (app/teams/page.tsx). The hubs it links
  // were kept OUT of the sitemap while hubIsIndexable() kept them noindex (one
  // collection per league then) — a noindex URL in a sitemap is a
  // contradiction the crawler resolves against us. 2026-10-23: the hubs a page
  // renders indexable (Panini panel = a second collection, 10-22) are listed in
  // segment 3 from list_indexable_franchise_hubs(); the rest stay out.
  { path: '/teams',                            changeFrequency: 'weekly',  priority: 0.6 },
  // 2026-11-26: the coverage map (app/leagues/page.tsx) — every league and brand, and where its cards live.
  { path: '/leagues',                          changeFrequency: 'weekly',  priority: 0.6 },
  // 2026-12-21: the physical sealed-product board (app/sealed/page.tsx), public since Trevor's OK that day.
  // It shows only games that clear the verified-MSRP launch bar, and answers 404 if none do.
  { path: '/sealed',                           changeFrequency: 'daily',   priority: 0.6 },
  // /nba/fast-break added 2026-08-01: public (proxy.ts) and the header comment
  // at the top of this file had claimed it was covered since the file was
  // written — it never was. /pricing was added the same day and REMOVED
  // 2026-09-07 with its footer link (Trevor, Search Console pass): a page that
  // says the product is free is not a search answer, and it was drawing 27,566
  // internal links. Since 2026-09-25 it redirects home (no paid tier is
  // mentioned anywhere until 100 WAU).
  // 2026-09-24: /nba/fast-break REMOVED while parked — app/nba/fast-break/layout.tsx
  // redirect()s it to "/" (shelved 2026-09-23, known-issues #8), so the sitemap was
  // handing Google a 307 at priority 0.7 daily. Re-add it with the redirect.
]



async function getPublicProfiles(): Promise<Array<{ username: string; updated_at: string | null }>> {
  // profile_bio.username is the public handle for /profile/[username]. We
  // pull the rows where that's been set so each public profile gets a
  // sitemap entry. Service-role client to bypass RLS — the username column
  // is intentionally public-readable but service role keeps this fast.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  // ⚠ A MISSING KEY IS NOT AN EMPTY CATALOGUE — see fetchAllByCollection.
  if (!url || !key) throw new SitemapReadIncomplete('public profiles: supabase env missing, so nothing could be read')
  try {
    const sb: any = createClient(url, key)
    // PostgREST caps reads at 1,000 and silently CLAMPS a bare .limit(5000) to
    // 1,000 with no error — so once public profiles pass 1,000 (self-serve signup
    // opened 2026-07-20) the sitemap would quietly drop every profile beyond the
    // first 1,000. Page in 1,000-row windows with a stable order, exactly like
    // fetchAllByCollection below (profile_bio has no collection_id to reuse it).
    const PAGE = 1000
    const out: Array<{ username: string; updated_at: string | null }> = []
    for (let from = 0; from < 50000; from += PAGE) {
      const { data, error } = await sb
        .from('profile_bio')
        .select('username, updated_at')
        .not('username', 'is', null)
        .order('username', { ascending: true })
        .range(from, from + PAGE - 1)
      if (error) {
        // R47: partial-under-200. `username` is already the order key and is
        // UNIQUE (it is the public handle), so this loop needs no tiebreaker —
        // only the honest error.
        throw new SitemapReadIncomplete(
          'profile_bio page ' + from + ' failed, so the set is partial: ' + error.message,
        )
      }
      const rows = data ?? []
      out.push(...rows)
      if (rows.length < PAGE) return out as Array<{ username: string; updated_at: string | null }>
    }
    throw new SitemapReadIncomplete('profile_bio filled every page up to 50000, so there are probably more')
  } catch (err) {
    if (err instanceof SitemapReadIncomplete) throw err
    throw new SitemapReadIncomplete(
      'profile_bio query threw: ' + (err instanceof Error ? err.message : String(err)),
    )
  }
}

// Collection UUIDs that have rows in the `editions` table. We filter by
// collection_id directly (the canonical FK) rather than via a PostgREST
// embedded join on `collections.slug` — the embed returned 0 rows at sitemap
// generation time even though the data + FK exist. Pinnacle data lives in
// `pinnacle_editions` (different schema) so it's excluded from edition
// enumeration; its entity pages are still reachable via in-app navigation.
const PINNACLE_COLLECTION_ID = '7dd9dd11-e8b6-45c4-ac99-71331f959714'

const EDITION_COLLECTION_IDS = [
  '95f28a17-224a-4025-96ad-adf8a4c63bfd', // nba_top_shot
  'dee28451-5d62-409e-a1ad-a83f763ac070', // nfl_all_day
  '06248cc4-b85f-47cd-af67-1855d14acd75', // laliga_golazos
  '9b4824a8-736d-4a96-b450-8dcc0c46b023', // ufc_strike
  // candy_mlb — added 2026-09-19, in the SAME commit that registered Candy in
  // lib/collection-slug.ts. The ordering matters and is the whole risk here: a
  // sitemap URL whose route is not in that facade is a 404 handed to a crawler,
  // which is strictly worse than being absent. Registered first, measured
  // second — get_edition_detail / get_player_detail / get_set_detail /
  // get_team_detail each answered live for this UUID before either edit.
  // 125 editions, 100% FMV-covered, every row carrying player/set/team, so this
  // adds ~125 edition URLs plus their derived player/set/team slugs — a rounding
  // error against the ~23.5K already enumerated here.
  '209ade70-32c5-4470-bc7c-4793d660f713', // candy_mlb
  // panini_blockchain — added 2026-09-27 in the SAME commit that registered
  // Panini in lib/collection-slug.ts, on the same rule as Candy above. Measured
  // first: get_edition_detail / get_player_detail / get_set_detail answer for
  // this UUID (5,101 bridged editions, 62 sets via sets_summary's Panini arm,
  // 552 of 552 linkable player names resolve). team_name is NULL on every
  // Panini row (a nation is not a team), so no team URLs; dual-player cards and
  // nation/poster sets are kept out of the player map below. Its pack pools are
  // not in pack_distributions, so PACK_COLLECTION_IDS gains nothing from it.
  'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b', // panini_blockchain
]

// Pack distributions exist for the edition collections plus Disney Pinnacle
// (159 Pinnacle rows, read 2026-10-19; new drops are discovered from the opens).
const PACK_COLLECTION_IDS = [
  ...EDITION_COLLECTION_IDS,
  '7dd9dd11-e8b6-45c4-ac99-71331f959714', // disney_pinnacle
]

const PANINI_ID = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'

/** Half-open range on a uuid primary key: [gte, lt). An absent end is open. */
export interface IdRange {
  gte?: string
  lt?: string
}

/**
 * Google's hard per-file limit. A child over it is rejected WHOLE — every URL in
 * it, not the overflow — so a segment that would exceed it is refused (the route
 * serves 503 and the crawler keeps its last good copy) rather than published.
 */
export const MAX_URLS_PER_SITEMAP = 50000

/**
 * Panini edition URLs, split across segments 5-8 by the first hex digit of
 * `editions.id` (a random v4 uuid, so the quarters are even: 7,343 / 7,612 /
 * 7,684 / 7,621 of 30,251 measured 2026-10-14).
 *
 * WHY: Panini lived in segment 2 and grew from 5,100 editions (09-26) to 30,251
 * (10-14), ~1,400/day, taking segment 2 to 37,659 URLs — ~9 days from the
 * 50,000 cap at which Google drops the whole file. An id-range shard keeps every
 * URL in the same child forever (no reshuffle as rows arrive) and gives ~200K of
 * headroom. If a shard nears the cap, split it — add segments, never truncate.
 */
export const PANINI_SHARDS: ReadonlyArray<{ segment: number; range: IdRange }> = [
  { segment: 5, range: { lt: '40000000-0000-0000-0000-000000000000' } },
  { segment: 6, range: { gte: '40000000-0000-0000-0000-000000000000', lt: '80000000-0000-0000-0000-000000000000' } },
  { segment: 7, range: { gte: '80000000-0000-0000-0000-000000000000', lt: 'c0000000-0000-0000-0000-000000000000' } },
  { segment: 8, range: { gte: 'c0000000-0000-0000-0000-000000000000' } },
]

/**
 * Thrown when a sitemap read could not be COMPLETED. Never swallow it into an
 * empty or partial list — see the header on `fetchAllByCollection`.
 */
export class SitemapReadIncomplete extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SitemapReadIncomplete'
  }
}

/**
 * Reject a tiebreaker that cannot break ties.
 *
 * ⚠ CHECKED BY VALUE, BECAUSE THE VALUE ONLY EXISTS AT RUNTIME. The static ban
 * in __tests__/paginated-range-requires-order-ratchet.test.ts can see that a
 * SECOND `.order()` is present but not what was passed to it — mutation proved
 * the gap: swapping `getEditionRows`'s `'id'` back to `'updated_at'` left that
 * ban green while restoring R47 in full. A shape check and a value check are
 * different guards.
 *
 * ⚠ It caught a live one on the day it was written: `getPackRows` passed
 * `'dist_id'` as BOTH keys, which reads as a tiebreaker and provides nothing.
 */
export function assertUsableTiebreak(table: string, orderColumn: string, tiebreakColumn: string): void {
  if (tiebreakColumn === orderColumn) {
    throw new Error(
      `fetchAllByCollection(${table}): tiebreakColumn must differ from orderColumn (both '${orderColumn}') — a column cannot break its own ties`,
    )
  }
  if (/(_at|_time|timestamp)$/i.test(tiebreakColumn)) {
    throw new Error(
      `fetchAllByCollection(${table}): tiebreakColumn '${tiebreakColumn}' is timestamp-shaped and cannot be unique — pass a unique key`,
    )
  }
}

// PostgREST enforces a hard db-max-rows cap (1000 on this project), so a single
// .limit(50000) silently returns only the first 1000 rows. Page through with
// .range() in 1000-row windows until a short page signals the end.
//
// ── R47 / known-issues #28, fixed 2026-08-23. TWO defects, and the first hid
//    the second. ────────────────────────────────────────────────────────────
//
// 1. THIS LOOP USED TO `break` ON ERROR AND RETURN WHAT IT HAD. Measured from a
//    production runtime log: `editions page 24000 error: canceling statement due
//    to statement timeout`, served under a **200**. A sitemap is a claim about
//    which URLs EXIST — a partial one under a 200 tells Google the missing
//    3,000-odd pages are gone. **No caller could tell a truncated list from a
//    complete one**, because the only difference was a log line.
//    ⚠ There is no copy to grep for this defect class: the tell is the
//    CONTROL-FLOW KEYWORD. It now THROWS, and the route serves 503 so a crawler
//    retries and keeps the sitemap it already has.
//
// 2. STABLE ORDERING IS NOT ENOUGH — THE KEY MUST BE UNIQUE. `.range()` paging
//    over a non-unique ORDER BY is free to return rows in a different order per
//    page, so rows repeat and rows vanish. ⚠ **The duplicates and omissions
//    CANCEL**, so every count-based check passes and only a DISTINCT count sees
//    it. `editions.updated_at` was the order key: re-measured 2026-08-23 over
//    the four published collections, **8,927 distinct values across 27,121 rows
//    — 68.4% of rows sit in a tied group, and the LARGEST TIE GROUP IS 1,084,
//    which is bigger than the 1,000-row page.** A tie group wider than a page is
//    the case where loss is not merely possible but forced.
//    Hence the required `tiebreakColumn`, which must be UNIQUE.
//
// 3. `maxRows` was a third silent truncation: the loop simply ended. It now
//    throws too, because "we stopped counting" is not "that is all of them".
async function fetchAllByCollection(
  sb: any,
  table: string,
  select: string,
  collectionIds: string[],
  orderColumn: string,
  orderAsc: boolean,
  // ⚠ MUST BE UNIQUE over the selected set, or defect 2 above is unfixed. Verified
  // live 2026-08-23: editions.id (uuid PK); pack_distributions.dist_id
  // (5,514/5,514 distinct). Do not pass a timestamp here.
  tiebreakColumn: string,
  // ⚠ A SAFETY NET, NOT A BUDGET (2026-10-14). It was 60,000 while segment 3
  // reads EVERY edition row: 52,187 on 10-14 with Panini adding ~1,400/day, so
  // segment 3 — every set/player/team URL — was days from a permanent 503 from
  // this ceiling alone. Each page re-sorts the filtered set (~86 ms at 52K,
  // measured), so the walk's cost, not this number, is the real limit.
  maxRows = 250000,
  // Optional half-open range on the uuid PK, used to shard one collection's
  // rows across several sitemap children ([gte, lt); either end may be open).
  idRange?: IdRange,
): Promise<any[]> {
  // ⚠ CHECKED HERE BECAUSE THE VALUE ONLY EXISTS HERE. The static guard
  // (__tests__/paginated-range-requires-order-ratchet.test.ts) can see that a
  // SECOND `.order()` is present but not what the caller passed to it — mutation
  // proved that: swapping this call's `'id'` back to `'updated_at'` left the
  // static ban green while restoring the whole defect. A shape check and a value
  // check are different guards, and this one is two lines.
  assertUsableTiebreak(table, orderColumn, tiebreakColumn)
  const PAGE = 1000
  const out: any[] = []
  for (let from = 0; from < maxRows; from += PAGE) {
    let q = sb.from(table).select(select).in('collection_id', collectionIds)
    if (idRange?.gte) q = q.gte('id', idRange.gte)
    if (idRange?.lt) q = q.lt('id', idRange.lt)
    const { data, error } = await q
      .order(orderColumn, { ascending: orderAsc, nullsFirst: false })
      .order(tiebreakColumn, { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) {
      throw new SitemapReadIncomplete(
        `${table} page ${from} failed, so the set is partial: ${error.message}`,
      )
    }
    const rows = data ?? []
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
  throw new SitemapReadIncomplete(
    `${table} filled every page up to maxRows=${maxRows}, so there are probably more rows we never read`,
  )
}

// ── KEYSET, NOT OFFSET (2026-12-07). The editions walk used `.range()` (LIMIT/OFFSET) over
//    ORDER BY collection_id, id with no index on that pair, so EVERY page re-read and re-sorted
//    the whole filtered set: ~34k buffers a page, 1,669 pages = 66.9 M buffers in 6.5 h
//    (pg_stat_statements diff, 9:38 AM → ~4:20 PM PT), the costliest statement on the estate. It now
//    walks one collection at a time on `id > <last id read>`, which the (collection_id, id) index
//    answers with ~1,000 rows a page. Same set, same guarantees: both order keys are immutable
//    (the 11-14 rule above), `id` is unique within the read, a failed page throws, and a set
//    larger than maxRows throws. The order of URLs in a sitemap carries no meaning.
async function fetchAllEditionsKeyset(
  sb: any,
  select: string,
  collectionIds: string[],
  idRange?: IdRange,
  maxRows = 250000,
): Promise<any[]> {
  assertUsableTiebreak('editions', 'collection_id', 'id')
  const PAGE = 1000
  const out: any[] = []
  for (const cid of [...collectionIds].sort()) {
    let last: string | null = null
    for (;;) {
      let q = sb.from('editions').select(select).in('collection_id', [cid])
      if (idRange?.gte) q = q.gte('id', idRange.gte)
      if (idRange?.lt) q = q.lt('id', idRange.lt)
      if (last !== null) q = q.gt('id', last)
      const { data, error } = await q
        .order('collection_id', { ascending: true })
        .order('id', { ascending: true })
        .limit(PAGE)
      if (error) {
        throw new SitemapReadIncomplete(
          `editions page after ${last ?? 'start'} (collection ${cid}) failed, so the set is partial: ${error.message}`,
        )
      }
      const rows = data ?? []
      out.push(...rows)
      if (out.length > maxRows) {
        throw new SitemapReadIncomplete(
          `editions passed maxRows=${maxRows}, so there are probably more rows we never read`,
        )
      }
      if (rows.length < PAGE) break
      const next = rows[rows.length - 1]?.id
      // A full page whose last row has no id cannot be continued from; stopping here would
      // publish a partial list as complete.
      if (typeof next !== 'string' || next === last) {
        throw new SitemapReadIncomplete(`editions page after ${last ?? 'start'} ended without a usable id`)
      }
      last = next
    }
  }
  return out
}

interface EditionRow {
  id: string
  external_id: string | null
  collection_db_slug: string
  player_name: string | null
  set_name: string | null
  team_name: string | null
  last_updated_at: string | null
}

async function getEditionRows(
  collectionIds: string[] = EDITION_COLLECTION_IDS,
  idRange?: IdRange,
): Promise<EditionRow[]> {
  // One sitemap entry per edition in a published collection (~23.5K rows
  // today). Service-role client bypasses RLS; paginated via fetchAllByCollection
  // to clear the 1000-row PostgREST cap. We also derive distinct
  // set/player/team slugs from these rows for the entity sitemap entries.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  // ⚠ A MISSING KEY IS NOT AN EMPTY CATALOGUE. `return []` here published a
  // sitemap asserting the site has no editions, out of a configuration problem.
  if (!url || !key) throw new SitemapReadIncomplete('editions: supabase env missing, so nothing could be read')
  try {
    const sb: any = createClient(url, key)
    // Source the lastModified hint from `updated_at` (100% populated, kept
    // current on every row touch) rather than `editions.last_updated_at`, which
    // is an orphaned one-time backfill: only 147/24,779 rows carry a value (all
    // stamped 2026-05-06) and nothing has written it since, so reading it made
    // ~99.4% of edition URLs fall back to `now()` — a useless (always-fresh)
    // lastModified signal. Ordering by `updated_at` (non-null) also makes the
    // paginated fetch stable (null ordering is not).
    // ⛔ 2026-11-14: NOT ordered by `updated_at`. Writers bump it WHILE the walk runs (allday-pack-ev,
    // allday-resolve-unmapped, the Panini ingest), so a row not yet read jumped to the
    // already-read head and was silently skipped, and a head insert duplicated a row at each
    // later page boundary — a 200 sitemap missing edition URLs, cached 6 h (the partial-list
    // class, with no error raised). Page on columns no writer changes (collection_id, then the
    // uuid PK); lastModified still comes from `updated_at`. 2026-12-07: keyset, not OFFSET (above).
    const data = await fetchAllEditionsKeyset(
      sb,
      'id, external_id, updated_at, player_name, set_name, team_name, collection_id',
      collectionIds,
      idRange,
    )
    return ((data ?? []) as Array<{
      id: string
      external_id: string | null
      updated_at: string | null
      player_name: string | null
      set_name: string | null
      team_name: string | null
      collection_id: string | null
    }>).map((r) => ({
      id: r.id,
      external_id: r.external_id,
      collection_db_slug: getCollectionByUuid(r.collection_id ?? '')?.dbSlug ?? '',
      player_name: r.player_name,
      set_name: r.set_name,
      team_name: r.team_name,
      last_updated_at: r.updated_at,
    }))
  } catch (err) {
    // ⚠ RETHROWN, NOT SWALLOWED (R47). `return []` here defeated the throw one
    // level down: the loop stopped lying and this caught the truth and published
    // the same empty list. Every failure to read is now the route's decision.
    if (err instanceof SitemapReadIncomplete) throw err
    throw new SitemapReadIncomplete(
      'editions query threw: ' + (err instanceof Error ? err.message : String(err)),
    )
  }
}

/**
 * Editions with a published price, for the collections whose unpriced edition pages are noindex
 * (lib/seo-index-policy.ts). The same `fmv_usd > 0` the page's own robots tag tests. Keyset on the
 * primary key, past the 1,000-row clamp. A failed page throws (R47): a short set would silently drop
 * priced cards from the sitemap.
 */
async function getPricedEditionIds(collectionIds: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  if (collectionIds.length === 0) return out
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('priced editions: supabase env missing, so nothing could be read')
  const sb: any = createClient(url, key)
  const PAGE = 1000
  let last: string | null = null
  for (;;) {
    let q = sb.from('edition_fmv_current').select('edition_id').in('collection_id', collectionIds).gt('fmv_usd', 0)
    if (last !== null) q = q.gt('edition_id', last)
    const { data, error } = await q.order('edition_id', { ascending: true }).limit(PAGE)
    if (error) throw new SitemapReadIncomplete(`edition_fmv_current page after ${last ?? 'start'} failed, so the priced set is partial: ${error.message}`)
    if (!Array.isArray(data)) throw new SitemapReadIncomplete('edition_fmv_current returned no list')
    for (const r of data as Array<{ edition_id: string }>) out.add(r.edition_id)
    if (data.length < PAGE) return out
    const next = (data[data.length - 1] as { edition_id?: unknown }).edition_id
    if (typeof next !== 'string' || next === last) throw new SitemapReadIncomplete('edition_fmv_current ended a full page without a usable id')
    last = next
  }
}

interface SeriesRow {
  collection_db_slug: string
  display_label: string
  last_updated_at: string | null
}

/**
 * 2026-09-25: player NAME aliases (public.player_name_aliases) → the canonical
 * slug, so a player URL the sitemap derives from an EDITION LABEL ("Jimmy
 * Butler", "Patrick Mahomes II", "Stephen Curry") is advertised as the page it
 * 308s to, never as itself. 30 alias slugs exist after the #139 merge; a
 * sitemap entry that redirects is crawl waste and a "page with redirect" row in
 * Search Console. Keyed `${urlSlug}|${aliasSlug}` → canonical slug.
 *
 * ⚠ A failed read is NOT "there are no aliases": the segment throws, exactly
 * as the edition and series reads do (R47) — a sitemap that silently lists
 * redirecting URLs on a bad day is the partial-read class.
 */
async function getPlayerAliasMap(): Promise<Map<string, string>> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('player aliases: supabase env missing, so nothing could be read')
  const sb: any = createClient(url, key)
  // 31 rows on 2026-09-25 (Curry + #139), 178 on 2026-12-23. One page, and the page SAYS when it is
  // full: at 1,000 rows PostgREST has clamped the read, the aliases past the clamp would be listed
  // under the URL that redirects, and nothing would report it (the partial-read class). A non-list
  // answer is not an answered-empty either.
  const { data, error } = await sb
    .from('player_name_aliases')
    .select('collection_id, alias_slug, players(name)')
    .limit(1000)
  if (error) throw new SitemapReadIncomplete('player_name_aliases read failed: ' + error.message)
  if (!Array.isArray(data)) throw new SitemapReadIncomplete('player_name_aliases returned no list')
  if (data.length >= 1000) throw new SitemapReadIncomplete('player_name_aliases reached the 1,000-row clamp; page this read')
  const out = new Map<string, string>()
  for (const r of data as Array<{ collection_id: string | null; alias_slug: string | null; players: { name: string | null } | Array<{ name: string | null }> | null }>) {
    const coll = r.collection_id ? getCollectionByUuid(r.collection_id) : null
    const rel = Array.isArray(r.players) ? r.players[0] : r.players
    const name = rel?.name
    if (!coll || !r.alias_slug || !name) continue
    out.set(`${coll.urlSlug}|${r.alias_slug}`, slugifyPlayerName(name))
  }
  return out
}

/**
 * 2026-09-25 (batch 62): a team label whose franchise has a DIFFERENT primary
 * name (Oakland Raiders → Las Vegas Raiders, Washington Bullets → Wizards) is a
 * URL that 308s to the primary page (the team layout's canonical-slug
 * redirect), so it is never listed — the same rule as the player alias map
 * above. `team_historic_slugs(collection)` is the DB's own list, keyed the way
 * every team read now is; a failed read fails the segment (never a partial).
 * Returns the set of `${urlSlug}|${teamSlug}` keys to drop.
 */
async function getHistoricTeamSlugs(collectionIds: string[]): Promise<Set<string>> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('historic team slugs: supabase env missing, so nothing could be read')
  const sb: any = createClient(url, key)
  const out = new Set<string>()
  for (const cid of collectionIds) {
    const coll = getCollectionByUuid(cid)
    if (!coll) continue
    const { data, error } = await sb.rpc('team_historic_slugs', { p_collection_id: cid })
    if (error) throw new SitemapReadIncomplete(`team_historic_slugs(${coll.urlSlug}) read failed: ` + error.message)
    // the RPC returns text[] ('{}' when none); anything else is not an answer
    if (!Array.isArray(data)) throw new SitemapReadIncomplete(`team_historic_slugs(${coll.urlSlug}) returned no list`)
    for (const s of data as unknown[]) if (typeof s === 'string' && s) out.add(`${coll.urlSlug}|${s}`)
  }
  return out
}

/**
 * The set slugs the set page can RESOLVE, per collection: `get_set_detail`
 * reads the `sets_summary` materialized view (refreshed hourly at :50), so a
 * set whose editions were ingested after the last refresh 404s until the next
 * one. Segment 3 derives set URLs from `editions.set_name` LIVE, so it used to
 * advertise that set for up to an hour as a page that did not exist — caught
 * 2026-09-30 by the E2E DOM smoke: /panini-blockchain/set/dominance-prizms-green,
 * created 4 minutes after the 6:50 AM PT refresh, 404 on production. Listing
 * only resolvable slugs makes the sitemap agree with the page by construction;
 * the set appears on the next build after the refresh.
 *
 * Returns `${urlSlug}|${setSlug}` keys. A failed or partial read throws — the
 * segment fails rather than publish a partial list (this file's contract).
 */
async function getRoutableSetSlugs(): Promise<Set<string>> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('routable set slugs: supabase env missing, so nothing could be read')
  const sb: any = createClient(url, key)
  const PAGE = 1000
  const out = new Set<string>()
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .from('sets_summary')
      .select('collection_id, set_slug')
      .order('collection_id', { ascending: true })
      .order('set_slug', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new SitemapReadIncomplete('sets_summary read failed: ' + error.message)
    if (!Array.isArray(data)) throw new SitemapReadIncomplete('sets_summary returned no list')
    for (const r of data as Array<{ collection_id?: unknown; set_slug?: unknown }>) {
      if (typeof r.collection_id !== 'string' || typeof r.set_slug !== 'string' || !r.set_slug) continue
      const coll = getCollectionByUuid(r.collection_id)
      if (coll) out.add(`${coll.urlSlug}|${r.set_slug}`)
    }
    if (data.length < PAGE) break
  }
  return out
}

/**
 * The player slugs the player page can RESOLVE, per collection (2026-10-23).
 * `get_player_detail` matches a `players` row by name slug; segment 3 derives
 * player URLs from `editions.player_name` LIVE, so a newly minted player was
 * advertised the moment its first edition landed while its `players` row
 * waited for the minter (`rpc-ensure-players-from-edition-names`, daily until
 * 10-23, hourly since) — an indexable 404 for up to a day, and a red deployment
 * smoke whenever its sitemap discovery picked that URL (10-23 3:27 PM PT,
 * /nba-top-shot/player/keaton-wagler, run 40033753464). Same rule as
 * getRoutableSetSlugs: list only what the page resolves TODAY; the player
 * appears on the next build after its row exists.
 *
 * Keys are `${urlSlug}|${slugifyPlayerName(name)}` — the same slug the walk
 * builds from the edition label (and the alias map resolves to), so an alias
 * label is matched by its CANONICAL row. Pinnacle characters are not players
 * and are listed from the catalog below, not through this set. Paged past the
 * 1,000-row clamp on a unique key; a failed or partial read throws (this
 * file's contract).
 */
async function getRoutablePlayerSlugs(): Promise<Set<string>> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('routable player slugs: supabase env missing, so nothing could be read')
  const sb: any = createClient(url, key)
  const PAGE = 1000
  const out = new Set<string>()
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .from('players')
      .select('id, collection_id, name')
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new SitemapReadIncomplete('players read failed: ' + error.message)
    if (!Array.isArray(data)) throw new SitemapReadIncomplete('players returned no list')
    for (const r of data as Array<{ collection_id?: unknown; name?: unknown }>) {
      if (typeof r.collection_id !== 'string' || typeof r.name !== 'string' || !r.name.trim()) continue
      const coll = getCollectionByUuid(r.collection_id)
      if (coll) out.add(`${coll.urlSlug}|${slugifyPlayerName(r.name)}`)
    }
    if (data.length < PAGE) break
  }
  return out
}

/**
 * Panini PRODUCT set pages (2026-10-21, #204): /panini-blockchain/set/<product key> for each set
 * whose NAME several products share — the key is then that product's canonical page. (A name one
 * product carries, and every 2026 World Cup catalog set, is already listed under its name slug by
 * the editions walk above; their keys 308 there and are not listed.) From
 * `panini_product_set_pages()`, ~1,070 rows — past PostgREST's 1,000-row clamp, so it is paged.
 * A failed or partial read throws (this file's contract).
 */
/**
 * The cross-collection hubs the sitemap lists (2026-10-23). Both hub pages
 * became indexable on 10-22 evening: a player hub (/players/<slug>) is
 * `index, follow` when one sport group gathers 2+ collections, and a franchise
 * hub (/teams/<league>/<slug>) once its Panini panel counts as a gathered
 * collection — the 30 NBA franchises flipped that night. The 09-25 note on the
 * static list ("the hubs stay OUT while hubIsIndexable() keeps them noindex")
 * had inverted. `list_indexable_player_hubs()` / `list_indexable_franchise_hubs()`
 * are the BULK form of the predicate each page applies (and the player hub's
 * canonical_slug rule), so the sitemap agrees with the page by construction —
 * 40 of 40 sampled slugs read canonical = slug through get_player_hub on apply.
 *
 * Both are set-returning RPCs, so they are PAGED like panini_product_set_pages
 * (PostgREST clamps a set-returning result at 1,000 rows silently; the player
 * list is ~2,000). A failed or partial read throws (this file's contract).
 */
async function getIndexableHubPaths(): Promise<string[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('indexable hubs: supabase env missing, so nothing could be read')
  const sb: any = createClient(url, key)
  const PAGE = 1000
  const out: string[] = []

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .rpc('list_indexable_player_hubs')
      .order('slug', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new SitemapReadIncomplete('list_indexable_player_hubs read failed: ' + error.message)
    if (!Array.isArray(data)) throw new SitemapReadIncomplete('list_indexable_player_hubs returned no list')
    for (const r of data as Array<{ slug?: unknown }>) {
      if (typeof r.slug === 'string' && r.slug) out.push(playerHubPath(r.slug))
    }
    if (data.length < PAGE) break
  }

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .rpc('list_indexable_franchise_hubs')
      .order('league', { ascending: true })
      .order('slug', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new SitemapReadIncomplete('list_indexable_franchise_hubs read failed: ' + error.message)
    if (!Array.isArray(data)) throw new SitemapReadIncomplete('list_indexable_franchise_hubs returned no list')
    for (const r of data as Array<{ league?: unknown; slug?: unknown }>) {
      if (typeof r.league === 'string' && r.league && typeof r.slug === 'string' && r.slug) {
        out.push(franchiseHubPath(r.league, r.slug))
      }
    }
    if (data.length < PAGE) break
  }

  return out
}

async function getPaniniProductSetPages(): Promise<Array<{ slug: string; editions: number; ts: Date | null }>> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('panini product set pages: supabase env missing, so nothing could be read')
  const sb: any = createClient(url, key)
  const PAGE = 1000
  const out: Array<{ slug: string; editions: number; ts: Date | null }> = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .rpc('panini_product_set_pages')
      .order('slug', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new SitemapReadIncomplete('panini_product_set_pages read failed: ' + error.message)
    if (!Array.isArray(data)) throw new SitemapReadIncomplete('panini_product_set_pages returned no list')
    for (const r of data as Array<{ slug?: unknown; editions?: unknown; last_updated_at?: unknown }>) {
      const n = Number(r.editions)
      if (typeof r.slug !== 'string' || !r.slug || !Number.isFinite(n)) continue
      const ts = typeof r.last_updated_at === 'string' ? new Date(r.last_updated_at) : null
      out.push({ slug: r.slug, editions: n, ts: ts && !Number.isNaN(ts.getTime()) ? ts : null })
    }
    if (data.length < PAGE) break
  }
  return out
}

/**
 * Panini PRODUCT pages (2026-10-25 parity pass): /panini-blockchain/product/<id>-<slug>, one per product in
 * `panini_product_rollup` (~106 rows — under PostgREST's 1,000-row clamp, asserted below rather than paged).
 * Only rows from the newest rollup run resolve (get_panini_product), so only those are listed, and a product
 * with fewer than 2 editions is left out under the same one-edition rule as sets. A failed or partial read
 * throws (this file's contract).
 */
async function getPaniniProductPaths(): Promise<string[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('panini products: supabase env missing, so nothing could be read')
  const sb: any = createClient(url, key)
  const { data, error } = await sb
    .from('panini_product_rollup')
    .select('slug,name,editions,computed_at')
    .order('product_set_id', { ascending: true })
    .range(0, 999)
  if (error) throw new SitemapReadIncomplete('panini_product_rollup read failed: ' + error.message)
  if (!Array.isArray(data)) throw new SitemapReadIncomplete('panini_product_rollup returned no list')
  if (data.length >= 1000) throw new SitemapReadIncomplete('panini_product_rollup reached the 1,000-row clamp; page this read')
  const rows = data as Array<{ slug?: unknown; name?: unknown; editions?: unknown; computed_at?: unknown }>
  const newest = rows.reduce<string>((m, r) => (typeof r.computed_at === 'string' && r.computed_at > m ? r.computed_at : m), '')
  const paths = rows
    .filter((r) => r.computed_at === newest && typeof r.slug === 'string' && r.slug && Number(r.editions) >= 2)
    .map((r) => `/panini-blockchain/product/${encodeURIComponent(r.slug as string)}`)
  if (!paths.length) return paths
  // 2026-11-26: one page per league / brand that has a product page (get_panini_property_board lists only
  // those). A failed read throws, like every read in this file.
  const { data: board, error: boardError } = await sb.rpc('get_panini_property_board')
  if (boardError) throw new SitemapReadIncomplete('get_panini_property_board read failed: ' + boardError.message)
  const props = (board as { properties?: unknown } | null)?.properties
  if (!Array.isArray(props)) throw new SitemapReadIncomplete('get_panini_property_board returned no list')
  const propertyPaths = (props as Array<{ slug?: unknown }>)
    .filter((r) => typeof r.slug === 'string' && r.slug)
    .map((r) => `/panini-blockchain/property/${encodeURIComponent(r.slug as string)}`)
  // 2026-12-24: one page per LINE with two or more products (every Prizm), by the page's own rule.
  const linePaths = paniniLineSlugsOf(rows.filter((r) => r.computed_at === newest)).map((slug) => `/panini-blockchain/line/${slug}`)
  // The products index rides along whenever there is a product to index.
  return ['/panini-blockchain/product', ...propertyPaths, ...linePaths, ...paths]
}

/**
 * /candy-mlb/property/<slug> — one page per league / brand Candy has published a collection under
 * (2026-11-26; get_candy_property_board lists only those). A failed read throws, like every read here.
 */
async function getCandyPropertyPaths(): Promise<string[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('candy property pages: supabase env missing, so nothing could be read')
  const sb = createClient(url, key)
  const { data: board, error } = await sb.rpc('get_candy_property_board')
  if (error) throw new SitemapReadIncomplete('get_candy_property_board read failed: ' + error.message)
  const props = (board as { properties?: unknown } | null)?.properties
  if (!Array.isArray(props)) throw new SitemapReadIncomplete('get_candy_property_board returned no list')
  return (props as Array<{ slug?: unknown; collections?: unknown }>)
    .filter((r) => typeof r.slug === 'string' && r.slug && Number(r.collections) > 0)
    .map((r) => `/candy-mlb/property/${encodeURIComponent(r.slug as string)}`)
}

async function getCollectionSeries(): Promise<SeriesRow[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  // ⚠ A MISSING KEY IS NOT AN EMPTY CATALOGUE — see fetchAllByCollection.
  if (!url || !key) throw new SitemapReadIncomplete('collection series: supabase env missing, so nothing could be read')
  try {
    const sb: any = createClient(url, key)
    // collection_series carries no timestamp column — select only what exists
    // and carry no lastModified downstream (never "now" — see the header).
    // 2026-10-17: a series MEASURED at 0 editions (series_detail_rollup.edition_count
    // = 0 — today only UFC Series 0) is noindex on its page (seriesPageMetadata),
    // and a noindex URL in a sitemap is a Search Console "Submitted URL marked
    // noindex" error. Leave those out. A series with NO rollup row is UNKNOWN, not
    // empty, and stays in; a failed rollup read filters nothing (it is a pruning
    // hint, not the catalogue — the catalogue read below still throws on failure).
    const emptySeries = new Set<string>()
    try {
      const { data: rollup, error: rollupError } = await sb
        .from('series_detail_rollup')
        .select('collection_id, series_number, edition_count')
        .eq('edition_count', 0)
        .limit(1000)
      if (!rollupError && Array.isArray(rollup)) {
        for (const r of rollup as Array<{ collection_id: string | null; series_number: number | null; edition_count: number | null }>) {
          if (r.edition_count === 0 && r.collection_id && r.series_number != null) {
            emptySeries.add(`${r.collection_id}:${r.series_number}`)
          }
        }
      }
    } catch {
      // pruning hint only — see above
    }
    const { data, error } = await sb
      .from('collection_series')
      .select('display_label, collection_id, series_number')
      // + Disney Pinnacle (2026-09-27): not an EDITIONS collection (0 rows in
      // `editions`), but its series pages resolve (4/4 measured live).
      .in('collection_id', [...EDITION_COLLECTION_IDS, PINNACLE_COLLECTION_ID])
      // collection_series holds 26 rows in total (measured 2026-09-09). Any
      // bound above PostgREST's 1,000-row cap is clamped silently, so 2000 was
      // a claim, not a limit.
      .limit(1000)
    if (error) {
      // R47: a failed read is not "this site has no series".
      throw new SitemapReadIncomplete('collection_series read failed: ' + error.message)
    }
    // 2026-12-23: a full page is a clamped read, and the series past the clamp would vanish from the
    // sitemap with nothing reporting it. Say so; whoever meets this pages the read.
    if (Array.isArray(data) && data.length >= 1000) {
      throw new SitemapReadIncomplete('collection_series reached the 1,000-row clamp; page this read')
    }
    return ((data ?? []) as Array<{
      display_label: string | null
      collection_id: string | null
      series_number?: number | null
    }>)
      .filter((r) => typeof r.display_label === 'string' && r.display_label.length > 0)
      .filter((r) => !(r.collection_id && r.series_number != null && emptySeries.has(`${r.collection_id}:${r.series_number}`)))
      .map((r) => ({
        collection_db_slug: getCollectionByUuid(r.collection_id ?? '')?.dbSlug ?? '',
        display_label: r.display_label as string,
        last_updated_at: null,
      }))
  } catch (err) {
    if (err instanceof SitemapReadIncomplete) throw err
    throw new SitemapReadIncomplete(
      'collection_series query threw: ' + (err instanceof Error ? err.message : String(err)),
    )
  }
}

interface PackRow {
  dist_id: string
  collection_id: string
  updated_at: string | null
}

// Sitemap pruning (2026-09-07, Search Console pass). Google's "Discovered –
// currently not indexed" bucket (2,827 URLs on 09-06) was dominated by pack
// pages, and the catalogue explains why: NFL All Day's median pack
// distribution is 25 packs — challenge-reward and promo drops, 1,866 of 3,052
// under 50 packs — each a near-identical shell with no odds, no EV and no
// market. Advertising 34K URLs from a domain with no authority spends the
// crawl budget on those and Google says so. A distribution with a KNOWN
// mint of 1–49 packs, or no title, leaves the sitemap; the page stays live.
// `total_minted` 0/NULL is "unknown" (every Golazos row is 0) and is KEPT —
// an unread field is not a small pack. Measured 09-07: 2,065 of 5,529 pruned.
export const SITEMAP_PACK_MIN_MINTED = 50
// 2026-11-06: a distribution the ISSUER labels as not a product — "[OLD] Summer
// Splash", "Internal Test", "Distribution Mock Test" (3 rows live, all 0
// minted) — is not a page to advertise either. The label is the test, never
// the mint count (0 is "unknown", see above).
export const SITEMAP_PACK_NON_PRODUCT_TITLE = /^\s*\[old\]|\b(?:internal|mock)\s+test\b|\btest\s+distribution\b/i
export function packDistributionIsSitemapWorthy(r: { title?: string | null; total_minted?: number | null }): boolean {
  if (typeof r.title !== 'string' || r.title.trim().length === 0) return false
  if (SITEMAP_PACK_NON_PRODUCT_TITLE.test(r.title)) return false
  const minted = r.total_minted
  if (typeof minted === 'number' && minted > 0 && minted < SITEMAP_PACK_MIN_MINTED) return false
  return true
}

async function getPackRows(): Promise<PackRow[]> {
  // One sitemap entry per pack distribution → /<collection>/pack/dist/<distId>.
  // Filtered by collection_id (the canonical FK) over the published
  // collections. ~5.2K rows today (AllDay + Top Shot + Golazos).
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  // ⚠ A MISSING KEY IS NOT AN EMPTY CATALOGUE. `return []` here published a
  // sitemap asserting the site has no pack distributions, out of a configuration problem.
  if (!url || !key) throw new SitemapReadIncomplete('pack distributions: supabase env missing, so nothing could be read')
  try {
    const sb: any = createClient(url, key)
    const data = await fetchAllByCollection(
      sb,
      'pack_distributions',
      'dist_id, collection_id, updated_at, title, total_minted',
      PACK_COLLECTION_IDS,
      'dist_id',
      true,
      // ⚠ `dist_id` is already unique here (5,514/5,514 distinct, verified
      // 2026-08-23), so this tiebreaker is a no-op — but it must still be a
      // DIFFERENT column: the helper rejects `tiebreakColumn === orderColumn`,
      // and it caught this line when it was first written as `'dist_id'`. A
      // column cannot break its own ties, so passing the same one reads as a
      // tiebreaker while providing nothing.
      'id',
    )
    return ((data ?? []) as Array<{
      dist_id: string | null
      collection_id: string | null
      updated_at: string | null
      title?: string | null
      total_minted?: number | null
    }>)
      .filter((r) => typeof r.dist_id === 'string' && r.dist_id.length > 0 && !!r.collection_id)
      .filter(packDistributionIsSitemapWorthy)
      .map((r) => ({
        dist_id: r.dist_id as string,
        collection_id: r.collection_id as string,
        updated_at: r.updated_at,
      }))
  } catch (err) {
    // ⚠ RETHROWN, NOT SWALLOWED (R47). `return []` here defeated the throw one
    // level down: the loop stopped lying and this caught the truth and published
    // the same empty list. Every failure to read is now the route's decision.
    if (err instanceof SitemapReadIncomplete) throw err
    throw new SitemapReadIncomplete(
      'pack_distributions query threw: ' + (err instanceof Error ? err.message : String(err)),
    )
  }
}

interface PinnacleRenderRow {
  render_id: string
  updated_at: string | null
  // 2026-09-27: the pin's hub keys, so segment 4 can list Pinnacle's set /
  // character / franchise pages from the SAME read (no second walk).
  set_name?: string | null
  characters?: string[] | null
  franchises?: string[] | null
}

async function getPinnacleRenderRows(): Promise<PinnacleRenderRow[]> {
  // One sitemap entry per Pinnacle render → /pinnacle/moment/<render_id> (the
  // render-keyed per-pin page, Wave 1b). pinnacle_catalog has no collection_id
  // (it's all Pinnacle), so page it directly rather than via fetchAllByCollection.
  // Limited to catalogued pins (character_name present) — a DATED SAMPLE:
  // ~2,079 rows when written, re-derived 2026-09-12 (PT) as 2,600. Re-measure
  // before quoting it; it is the population the OG-card transformation ceiling
  // is counted over (known-issues #95), and reading the ~2,079 as current — or
  // reaching for pinnacle_editions, which is a DIFFERENT and 9.6x smaller set —
  // is how that count was got wrong the first time.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  // ⚠ A MISSING KEY IS NOT AN EMPTY CATALOGUE. `return []` here published a
  // sitemap asserting the site has no pinnacle renders, out of a configuration problem.
  if (!url || !key) throw new SitemapReadIncomplete('pinnacle renders: supabase env missing, so nothing could be read')
  try {
    const sb: any = createClient(url, key)
    const PAGE = 1000
    const out: PinnacleRenderRow[] = []
    for (let from = 0; from < 10000; from += PAGE) {
      const { data, error } = await sb
        .from('pinnacle_catalog')
        .select('render_id, updated_at, set_name, characters, franchises')
        .not('render_id', 'is', null)
        .not('character_name', 'is', null)
        .order('render_id', { ascending: true })
        .range(from, from + PAGE - 1)
      if (error) {
        // Same defect as fetchAllByCollection's, in the one loop that does not
        // use it (pinnacle_catalog has no collection_id to filter on).
        throw new SitemapReadIncomplete(
          'pinnacle_catalog page ' + from + ' failed, so the set is partial: ' + error.message,
        )
      }
      const rows = (data ?? []) as PinnacleRenderRow[]
      out.push(...rows)
      if (rows.length < PAGE) return out
    }
    throw new SitemapReadIncomplete('pinnacle_catalog filled every page up to 10000, so there are probably more')
  } catch (err) {
    // ⚠ RETHROWN, NOT SWALLOWED (R47). `return []` here defeated the throw one
    // level down: the loop stopped lying and this caught the truth and published
    // the same empty list. Every failure to read is now the route's decision.
    if (err instanceof SitemapReadIncomplete) throw err
    throw new SitemapReadIncomplete(
      'pinnacle_catalog query threw: ' + (err instanceof Error ? err.message : String(err)),
    )
  }
}

const TS_ID = '95f28a17-224a-4025-96ad-adf8a4c63bfd'

// Inert UUID-keyed Top Shot fossil filter (see segment notes below): canonical
// TS editions are int-pair keyed (`setID:playID`, no hyphen); hyphenated
// external_ids are dedup-merge leftovers with NULL on-chain ids that Google
// flags "Duplicate, chose different canonical". TS-scoped ONLY — UFC canonical
// ids are uuid-like (hyphenated) and must not be dropped.
function dropTsFossils(rows: EditionRow[]): EditionRow[] {
  return rows.filter(
    (e) => !(e.collection_db_slug === 'nba_top_shot' && (e.external_id ?? '').includes('-')),
  )
}

/**
 * Top Shot ALIAS edition keys (`topshot_edition_aliases`, 25 rows on 2026-11-14 — the `149:<play>::8`
 * Diced listings) — the edition layout 308s each to its canonical key, so listing them in the sitemap
 * submits "Page with redirect" URLs (the same reason player/team aliases are already excluded).
 * ⚠ NON-FATAL by design: a failed read lists them anyway — 25 redirecting URLs are harmless, a 503
 * sitemap segment is not. Returns an empty set on failure, and says so in the log.
 */
async function getTsAliasEditionKeys(): Promise<Set<string>> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return new Set()
  try {
    const sb: any = createClient(url, key)
    const { data, error } = await sb.from('topshot_edition_aliases').select('alias_external_id').limit(1000)
    if (error) {
      console.warn('[sitemap] topshot_edition_aliases unavailable — alias editions stay listed:', error.message)
      return new Set()
    }
    return new Set(((data ?? []) as Array<{ alias_external_id: string | null }>).map((r) => r.alias_external_id ?? '').filter(Boolean))
  } catch (e) {
    console.warn('[sitemap] topshot_edition_aliases threw — alias editions stay listed:', e instanceof Error ? e.message : e)
    return new Set()
  }
}

function buildEditionPages(editions: EditionRow[]): MetadataRoute.Sitemap {
  return editions
    .filter((e) => !!e.external_id)
    .map((e) => {
      const coll = getCollectionByDbSlug(e.collection_db_slug)
      if (!coll) return null
      return {
        url: `${BASE_URL}/${coll.urlSlug}/edition/${encodeURIComponent(e.external_id as string)}`,
        lastModified: e.last_updated_at ? new Date(e.last_updated_at) : undefined,
        changeFrequency: 'daily' as const,
        priority: 0.6,
      }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
}

// The /insights boards the sitemap advertises. Module-scope + exported (2026-10-11)
// so public/llms.txt's test can demand every one of them is listed there too —
// the AI-crawler index and the sitemap must name the same public boards.
export const INSIGHT_ROUTES: readonly string[] = [
  'squeeze',
  'pack-reality',
  'allday-pack-reality',
  'allday-pack-market',
  'topshot-pack-market',
  'rookies',
  'rookie-board',
  'first-mint',
  'cross-collection',
  'set-squeeze',
  'pinnacle-scarcity',
  'pinnacle-pack-reality',
  'pinnacle-market',
  'pinnacle-serial-premiums',
  'pinnacle-squeeze',
  'pinnacle-set-locks',
  'pinnacle-burns',
  'mfl-player-prices',
  'candy-serial-premiums',
  'candy-squeeze',
  'candy-set-completers',
  'allday-scarcity',
  'allday-squeeze',
  'allday-set-squeeze',
  'allday-market',
  'allday-serial-premiums',
  'allday-version-premiums',
  'allday-big-weeks',
  'allday-playoff-race',
  'market',
  'offer-spread',
  'deals',
  'trophies',
  'top-sales',
  'serial-premiums',
  'parallel-premiums',
  'autographs',
  'trade-in',
  'trade-in-auctions',
  'topshot-rewards-store',
  'trade-in-or-sell',
  'big-nights',
  'market-pulse',
  'drops',
  'new-collectors',
  'whales',
  'pulls',
  'set-completers',
  'market-cap',
  'underpriced-serials',
  'pack-drops',
  'squeeze-check',
  'tc-report',
  'account-value',
  // STAGED surfaces — included only once their launch flag flips, so the
  // sitemap never advertises a URL that proxy.ts 302s to /login (a
  // crawl-budget burn + a "Crawled, currently not indexed" signal). Adding
  // the slug here is NOT a separate go-live step; it rides the launch flag.
  ...(CANDY_MLB_PUBLIC ? ['candy-mlb'] : []),
  ...(GACHA_ONCHAIN_PUBLIC ? ['gacha'] : []),
  ...(PANINI_PUBLIC ? ['panini-squeeze', 'panini-premiums', 'panini-set-completers', 'panini-new-collectors', 'panini-top-of-market'] : []),
]

/** Segment 9: the BALLERZ team pages; plus every minted Baller's page (~9,902) while lib/seo-index-policy.ts lists that kind (not since 2026-12-31). */
export const BALLERZ_SEGMENT = 9

/** MFL sections and Pack types; plus the bounded mfl_sitemap_items set while lib/seo-index-policy.ts lists those kinds (not since 2026-12-31). */
export const MFL_SEGMENT = 10

/**
 * BALLERZ Sneakerz pages (/ballerz/item/sneaker/t<template>), ~20,735 URLs (2026-12-11). The child is
 * in the index only while lib/seo-index-policy.ts lists the kind (not since 2026-12-31): Sneakerz are all
 * it holds, and an empty child is an error in Search Console.
 */
export const SNEAKERZ_SEGMENT = 11

/** /sealed/<id> product pages (2026-12-21): products of the games launched on /sealed, ~2.9k URLs. */
export const SEALED_SEGMENT = 12

export const SITEMAP_SEGMENT_IDS = [0, 1, 2, 3, 4, ...PANINI_SHARDS.map((s) => s.segment), BALLERZ_SEGMENT, MFL_SEGMENT, ...(isItemKindSearchable('sneaker') ? [SNEAKERZ_SEGMENT] : []), SEALED_SEGMENT]

/**
 * Sealed product pages worth a URL (view sealed_sitemap_products: board product types, priced $5+ in the last 14
 * days), kept to the games launched on /sealed. Off (or no game launched, or the launch read failed) → no URLs:
 * those pages answer 404 then. Paged past the 1,000-row clamp on the unique id; a failed page throws (R47).
 */
type SealedSitemap = { launched: string[]; products: Array<{ id: string; ts: Date | null; set: number | null }>; sets: Set<number> }

async function getSealedSitemapProducts(): Promise<SealedSitemap> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('sealed products: supabase env missing, so nothing could be read')
  const { isSealedBoardPublic, fetchSealedLaunchStatus } = await import('@/lib/sealed/public-board')
  if (!isSealedBoardPublic()) return { launched: [], products: [], sets: new Set() }
  const sb = createClient(url, key)
  const status = await fetchSealedLaunchStatus(sb)
  if (!status.ok) throw new SitemapReadIncomplete('sealed launch status could not be read, so the launched games are unknown')
  if (status.launched.length === 0) return { launched: [], products: [], sets: new Set() }
  try {
    const PAGE = 1000
    const out: Array<{ id: string; ts: Date | null; set: number | null }> = []
    for (let from = 0; from < 40000; from += PAGE) {
      const { data, error } = await sb
        .from('sealed_sitemap_products')
        .select('id,last_priced_on,group_id')
        .in('game', status.launched)
        .order('id', { ascending: true })
        .range(from, from + PAGE - 1)
      if (error) throw new SitemapReadIncomplete('sealed_sitemap_products page ' + from + ' failed, so the set is partial: ' + error.message)
      const rows = (data ?? []) as Array<{ id: string; last_priced_on: string | null; group_id?: number | string | null }>
      for (const r of rows) {
        if (!/^[0-9a-f-]{36}$/i.test(String(r.id))) continue
        const t = r.last_priced_on ? new Date(`${r.last_priced_on}T00:00:00Z`) : null
        const g = Number(r.group_id)
        out.push({ id: String(r.id), ts: t && Number.isFinite(t.getTime()) ? t : null, set: Number.isInteger(g) && g > 0 ? g : null })
      }
      if (rows.length < PAGE) {
        // Sets come from get_sealed_sets — the /sealed/sets index's own list, with the board's stale cut — so the
        // sitemap never lists a set whose page would be 404 (2026-12-21). One call per launched game; a failure throws.
        const sets = new Set<number>()
        for (const game of status.launched) {
          const { data: sd, error: se } = await sb.rpc('get_sealed_sets', { p_game: game })
          if (se) throw new SitemapReadIncomplete('get_sealed_sets(' + game + ') failed, so the set list is partial: ' + se.message)
          for (const r of (Array.isArray(sd) ? sd : []) as Array<{ group_id?: number | string }>) {
            const g = Number(r.group_id)
            if (Number.isInteger(g) && g > 0) sets.add(g)
          }
        }
        return { launched: [...status.launched], products: out, sets }
      }
    }
    throw new SitemapReadIncomplete('sealed_sitemap_products filled every page up to 40000, so there are probably more')
  } catch (err) {
    if (err instanceof SitemapReadIncomplete) throw err
    throw new SitemapReadIncomplete('sealed_sitemap_products query threw: ' + (err instanceof Error ? err.message : String(err)))
  }
}

/**
 * MFL Players and Clubs worth a URL (view mfl_sitemap_items, 20261206191744): Players with a
 * secondary sale of $10+ and Clubs with one of $1+ in the last 90 days — NOT all ~150k Players RPC
 * knows, most of them penny Players with thin pages. Paged past the 1,000-row clamp on the unique
 * (kind, nft_id); a failed page throws (R47: never a partial set).
 */
async function getMflSitemapItems(): Promise<Array<{ kind: 'player' | 'club'; id: number; ts: Date | null }>> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('mfl items: supabase env missing, so nothing could be read')
  try {
    const sb = createClient(url, key)
    const PAGE = 1000
    const out: Array<{ kind: 'player' | 'club'; id: number; ts: Date | null }> = []
    for (let from = 0; from < 40000; from += PAGE) {
      const { data, error } = await sb
        .from('mfl_sitemap_items')
        .select('kind,nft_id,last_sale_at')
        .order('kind', { ascending: true })
        .order('nft_id', { ascending: true })
        .range(from, from + PAGE - 1)
      if (error) {
        throw new SitemapReadIncomplete('mfl_sitemap_items page ' + from + ' failed, so the set is partial: ' + error.message)
      }
      const rows = (data ?? []) as Array<{ kind: string; nft_id: number | string; last_sale_at: string | null }>
      for (const r of rows) {
        const n = Number(r.nft_id)
        if ((r.kind !== 'player' && r.kind !== 'club') || !Number.isInteger(n) || n <= 0) continue
        const t = r.last_sale_at ? new Date(r.last_sale_at) : null
        out.push({ kind: r.kind, id: n, ts: t && Number.isFinite(t.getTime()) ? t : null })
      }
      if (rows.length < PAGE) return out
    }
    throw new SitemapReadIncomplete('mfl_sitemap_items filled every page up to 40000, so there are probably more')
  } catch (err) {
    if (err instanceof SitemapReadIncomplete) throw err
    throw new SitemapReadIncomplete('mfl_sitemap_items query threw: ' + (err instanceof Error ? err.message : String(err)))
  }
}

/**
 * MFL Pack types with a page (/mfl/item/pack-type/<id>, 2026-12-24): mfl_pack_type_stats holds one row per type
 * under the id its page is canonical at, minted types only, MFL's test templates left out. ~70 rows; a full page
 * means the list was cut, and throws (R47).
 */
async function getMflPackTypeIds(): Promise<number[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('mfl pack types: supabase env missing, so nothing could be read')
  const { data, error } = await createClient(url, key).from('mfl_pack_type_stats').select('id').order('id', { ascending: true }).range(0, 999)
  if (error) throw new SitemapReadIncomplete('mfl_pack_type_stats failed, so the Pack types are unknown: ' + error.message)
  const rows = (data ?? []) as Array<{ id: number | string }>
  if (rows.length >= 1000) throw new SitemapReadIncomplete('mfl_pack_type_stats filled a page, so there are probably more')
  return rows.map((r) => Number(r.id)).filter((n) => Number.isInteger(n) && n > 0)
}

/**
 * Minted BALLERZ templates. A Baller's page is keyed by its Gaia template, and a template that was
 * never minted (122 of set 2) has no page — it renders noindex — so only `minted >= 1` is listed.
 * Paged past the 1,000-row clamp on the unique key; a failed page throws (R47: never a partial set).
 */
async function getBallerTemplateIds(table: 'ballerz_templates' | 'sneakerz_templates' = 'ballerz_templates'): Promise<number[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('ballerz templates: supabase env missing, so nothing could be read')
  try {
    const sb = createClient(url, key)
    const PAGE = 1000
    const out: number[] = []
    for (let from = 0; from < 50000; from += PAGE) {
      const { data, error } = await sb
        .from(table)
        .select('template_id')
        .gte('minted', 1)
        .order('template_id', { ascending: true })
        .range(from, from + PAGE - 1)
      if (error) {
        throw new SitemapReadIncomplete(table + ' page ' + from + ' failed, so the set is partial: ' + error.message)
      }
      const rows = (data ?? []) as Array<{ template_id: number | string }>
      for (const r of rows) {
        const n = Number(r.template_id)
        if (Number.isInteger(n) && n > 0) out.push(n)
      }
      if (rows.length < PAGE) return out
    }
    throw new SitemapReadIncomplete(table + ' filled every page up to 50000, so there are probably more')
  } catch (err) {
    if (err instanceof SitemapReadIncomplete) throw err
    throw new SitemapReadIncomplete(table + ' query threw: ' + (err instanceof Error ? err.message : String(err)))
  }
}

/** Every BALLERZ team with a minted Baller (get_ballerz_facets). A failed read throws (never a partial set). */
async function getBallerzTeams(): Promise<string[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new SitemapReadIncomplete('ballerz teams: supabase env missing, so nothing could be read')
  const { data, error } = await createClient(url, key).rpc('get_ballerz_facets')
  const teams = (data as { teams?: Array<{ v?: unknown }> } | null)?.teams
  if (error || !Array.isArray(teams)) throw new SitemapReadIncomplete('get_ballerz_facets failed: ' + (error?.message ?? 'no teams'))
  return teams.map((t) => String(t.v ?? '')).filter((t) => t !== '')
}

export async function buildSitemapSegment(id: number): Promise<MetadataRoute.Sitemap> {
  const entries = await buildSitemapSegmentUncapped(id)
  if (entries.length > MAX_URLS_PER_SITEMAP) {
    throw new Error(
      `sitemap segment ${id} has ${entries.length} URLs, over the ${MAX_URLS_PER_SITEMAP}-URL cap at which Google rejects the whole file — split it into more segments`,
    )
  }
  return entries
}

async function buildSitemapSegmentUncapped(id: number): Promise<MetadataRoute.Sitemap> {

  // ── Segment 1: Top Shot edition pages ─────────────────────────────────────
  if (id === 1) {
    const [allRows, aliasKeys] = await Promise.all([getEditionRows([TS_ID]), getTsAliasEditionKeys()])
    const rows = dropTsFossils(allRows).filter((e) => !aliasKeys.has(e.external_id ?? ''))
    return buildEditionPages(rows)
  }

  // ── Segment 2: AllDay / Golazos / UFC / Candy edition pages ───────────────
  if (id === 2) {
    const rows = await getEditionRows(EDITION_COLLECTION_IDS.filter((c) => c !== TS_ID && c !== PANINI_ID))
    // 2026-12-31: an unpriced Candy card's page is noindex (lib/seo-index-policy.ts), so it is not listed.
    const pricedOnly = EDITION_COLLECTION_IDS.filter((c) => PRICED_ONLY_EDITION_COLLECTIONS.has(getCollectionByUuid(c)?.urlSlug ?? ''))
    const priced = await getPricedEditionIds(pricedOnly)
    return buildEditionPages(
      rows.filter((r) => !PRICED_ONLY_EDITION_COLLECTIONS.has(getCollectionByDbSlug(r.collection_db_slug)?.urlSlug ?? '') || priced.has(r.id)),
    )
  }

  // ── Segment 9: BALLERZ Baller pages ───────────────────────────────────────
  // No lastModified: a Baller's ratings and traits never change, and the catalog's read_at is
  // when RPC read it, not when the page changed. Listed only while BALLERZ is a listed collection.
  if (id === BALLERZ_SEGMENT) {
    if (!listedCollections().some((c) => c.id === 'ballerz')) return []
    const [ids, teams] = await Promise.all([isItemKindSearchable('baller') ? getBallerTemplateIds() : [], getBallerzTeams()])
    return [
      // 2026-12-24: a page per BALLERZ team (55), listed before its Ballerz.
      ...teams.map((t) => ({ url: `${BASE_URL}${ballerzTeamHref(t)}`, changeFrequency: 'weekly' as const, priority: 0.5 })),
      ...ids.map((t) => ({ url: `${BASE_URL}/ballerz/item/baller/t${t}`, changeFrequency: 'monthly' as const, priority: 0.4 })),
    ]
  }

  // ── Segment 11: BALLERZ Sneakerz pages (2026-12-11) ───────────────────────
  if (id === SNEAKERZ_SEGMENT) {
    if (!listedCollections().some((c) => c.id === 'ballerz')) return []
    const ids = await getBallerTemplateIds('sneakerz_templates')
    return ids.map((t) => ({ url: `${BASE_URL}/ballerz/item/sneaker/t${t}`, changeFrequency: 'monthly' as const, priority: 0.3 }))
  }

  // ── Segment 12: /sealed/<id> product pages (2026-12-21) ───────────────────
  // lastModified = the product's latest price read: its price history is what changed.
  if (id === SEALED_SEGMENT) {
    const { launched, products: items, sets: listedSets } = await getSealedSitemapProducts()
    // One URL per set too (/sealed/set/<group id>, 2026-12-21), lastModified = its newest product read; only sets the
    // index lists. Then the set index per launched game (/sealed/sets, its own canonical per game).
    const sets = new Map<number, Date | null>()
    for (const it of items) {
      if (it.set == null || !listedSets.has(it.set)) continue
      const prev = sets.get(it.set)
      if (!sets.has(it.set) || (it.ts && (!prev || it.ts > prev))) sets.set(it.set, it.ts ?? prev ?? null)
    }
    return [
      ...launched.map((g, i) => ({ url: i === 0 ? `${BASE_URL}/sealed/sets` : `${BASE_URL}/sealed/sets?game=${g}`, changeFrequency: 'daily' as const, priority: 0.5 })),
      // 2026-12-23: every game after the first is its OWN canonical on the board too (app/sealed/page.tsx names
      // /sealed?game=<game>), and none was listed — only the first game's board is a static page (/sealed).
      ...launched.slice(1).map((g) => ({ url: `${BASE_URL}/sealed?game=${g}`, changeFrequency: 'daily' as const, priority: 0.6 })),
      ...[...sets.entries()].sort((a, b) => a[0] - b[0]).map(([g, ts]) => ({
        url: `${BASE_URL}/sealed/set/${g}`,
        ...(ts ? { lastModified: ts } : {}),
        changeFrequency: 'daily' as const,
        priority: 0.5,
      })),
      ...items.map((it) => ({
        url: `${BASE_URL}/sealed/${it.id}`,
        ...(it.ts ? { lastModified: it.ts } : {}),
        changeFrequency: 'daily' as const,
        priority: 0.4,
      })),
    ]
  }

  // ── Segment 10: MFL Players and Clubs with a recent sale worth a page ──────
  // lastModified = the item's latest qualifying sale: its sales history is what changed.
  if (id === MFL_SEGMENT) {
    if (!listedCollections().some((c) => c.id === 'mfl')) return []
    const listed = isItemKindSearchable('player') || isItemKindSearchable('club')
    const [allItems, packTypes] = await Promise.all([listed ? getMflSitemapItems() : [], getMflPackTypeIds()])
    const items = allItems.filter((it) => isItemKindSearchable(it.kind))
    return [
      // The Market's Clubs, Packs and Sales sections: each has its own title and canonical address (Players is
      // /mfl/market itself, listed with the other tabs).
      ...(['clubs', 'packs', 'sales'] as const).map((v) => ({ url: `${BASE_URL}/mfl/market?view=${v}`, changeFrequency: 'daily' as const, priority: 0.6 })),
      ...packTypes.map((id) => ({ url: `${BASE_URL}/mfl/item/pack-type/${id}`, changeFrequency: 'weekly' as const, priority: 0.5 })),
      ...items.map((it) => ({
        url: `${BASE_URL}/mfl/item/${it.kind}/${it.id}`,
        ...(it.ts ? { lastModified: it.ts } : {}),
        changeFrequency: 'weekly' as const,
        priority: it.kind === 'club' ? 0.4 : 0.5,
      })),
    ]
  }

  // ── Segments 5-8: Panini edition pages, one uuid-range quarter each ───────
  const paniniShard = PANINI_SHARDS.find((s) => s.segment === id)
  if (paniniShard) {
    const rows = await getEditionRows([PANINI_ID], paniniShard.range)
    return buildEditionPages(rows)
  }

  // ── Segment 3: set / player / team entities + top moments ────────────────
  // Derived from the full (fossil-filtered) edition rows, exactly as before.
  if (id === 3) {
    const editions = dropTsFossils(await getEditionRows())
    const aliasMap = await getPlayerAliasMap()
    const historicTeams = await getHistoricTeamSlugs(EDITION_COLLECTION_IDS)
    const routableSets = await getRoutableSetSlugs()
    const routablePlayers = await getRoutablePlayerSlugs()
    const paniniProductSets = await getPaniniProductSetPages()
    const hubPaths = await getIndexableHubPaths()
    const paniniProductPaths = [...(await getPaniniProductPaths()), ...(await getCandyPropertyPaths())]

    // /moment/<edition uuid> is NO LONGER LISTED (2026-09-06, Search Console).
    // Every one of those URLs canonicalises to /<collection>/edition/<slug>
    // (lib/moment-detail-seo.ts) and, since the same day, 301s there — so a
    // sitemap entry for it was a URL that told Google "index me" while the page
    // said "index the other one". GSC counted 6,462 of the family as
    // "Alternate page with proper canonical tag" and 4,448 as "Crawled -
    // currently not indexed": crawl budget spent on duplicates of pages this
    // file already lists. The edition pages themselves are in segment 2.
    const momentPages: MetadataRoute.Sitemap = []

    // An entity's lastModified is the newest KNOWN timestamp of its editions;
    // null when none is known (never "now" — see the header).
    const setMap = new Map<string, Date | null>()
    // Editions per set key, so a ONE-edition set can be left out (below).
    const setEditionCount = new Map<string, number>()
    const playerMap = new Map<string, Date | null>()
    const teamMap = new Map<string, Date | null>()
    const newer = (prev: Date | null | undefined, ts: Date | null): boolean =>
      prev === undefined || (ts !== null && (prev === null || ts > prev))
    for (const e of editions) {
      const coll = getCollectionByDbSlug(e.collection_db_slug)
      if (!coll) continue
      const ts = e.last_updated_at ? new Date(e.last_updated_at) : null
      if (e.set_name) {
        const k = `${coll.urlSlug}|${slugifyName(e.set_name)}`
        // Only a set the page can resolve (see getRoutableSetSlugs).
        if (routableSets.has(k)) {
          const prev = setMap.get(k)
          if (newer(prev, ts)) setMap.set(k, ts)
          setEditionCount.set(k, (setEditionCount.get(k) ?? 0) + 1)
        }
      }
      // ⚠ A TEAM Moment stores its franchise in player_name (Squad Goals, Season
      // Rewind, WNBA Skyline: 44 distinct names / 431 editions on 2026-09-06).
      // No `players` row exists for a franchise, so `/player/<franchise>` is a
      // guaranteed 404 — and `/team/<franchise>` already resolves and is already
      // emitted from teamMap below. Same rule as lib/entity-href.ts. Measured:
      // 57 of the 1,413 Top Shot player URLs in the sitemap 404'd; 44 were this.
      // 2026-09-29: the shared predicate also covers All Day's Team Melt ("Denver" / "Denver Broncos"),
      // whose 14 city names were all listed here as /player/<city> 404s.
      const teamMoment = isTeamMoment(e.player_name, e.team_name)
      // Panini: a dual-player card or a Team Badges / World Cup Posters card has no
      // player page (lib/panini/subjects.ts — the bridge's own rule).
      const noPlayerPage = coll.urlSlug === "panini-blockchain" && !paniniSubjectIsPlayer(e.player_name, e.set_name)
      if (e.player_name && !teamMoment && !noPlayerPage) {
        // 2026-09-25: an edition label that is a registered ALIAS of the player
        // ("Patrick Mahomes II" → patrick-mahomes) is listed under the canonical
        // slug, never under a URL that 308s.
        const raw = `${coll.urlSlug}|${slugifyPlayerName(e.player_name)}`
        const canonical = aliasMap.get(raw)
        const k = canonical ? `${coll.urlSlug}|${canonical}` : raw
        // 2026-10-23: only a player the page can resolve (see getRoutablePlayerSlugs) —
        // a label whose `players` row the minter has not created yet is a 404 today.
        if (routablePlayers.has(k)) {
          const prev = playerMap.get(k)
          if (newer(prev, ts)) playerMap.set(k, ts)
        }
      }
      if (e.team_name) {
        const teamSlug = slugifyName(e.team_name)
        const k = `${coll.urlSlug}|${teamSlug}`
        // Exhibition / all-star rosters are not real franchises — skip. A
        // historic label of a franchise (oakland-raiders) 308s to the primary
        // page (las-vegas-raiders, already listed from its own editions) — skip.
        if (!isExhibitionTeamSlug(teamSlug) && !historicTeams.has(k)) {
          const prev = teamMap.get(k)
          if (newer(prev, ts)) teamMap.set(k, ts)
        }
      }
    }

    function entityPages(map: Map<string, Date | null>, segment: 'set' | 'player' | 'team', priority: number): MetadataRoute.Sitemap {
      const out: MetadataRoute.Sitemap = []
      for (const [key, ts] of map) {
        const [urlSlug, slug] = key.split('|')
        out.push({
          url: `${BASE_URL}/${urlSlug}/${segment}/${encodeURIComponent(slug)}`,
          lastModified: ts ?? undefined,
          changeFrequency: 'weekly',
          priority,
        })
      }
      return out
    }

    // ⚠ A ONE-EDITION SET IS NOT LISTED (2026-10-14, the 09-06 Search Console
    // read's "fewer, stronger pages" item). Its page shows the same single
    // edition the edition page already shows, so it is a near-duplicate the
    // sitemap was asking Google to index: 677 such URLs measured live (UFC 257,
    // Panini 413, All Day 5, Golazos 2; Top Shot 0). The PAGES stay up and stay
    // linked — only the sitemap stops advertising them, the same rule as the
    // 09-07 pack-dist pruning.
    for (const [k, n] of setEditionCount) if (n < 2) setMap.delete(k)
    // Panini product set pages (#204), under the same one-edition rule.
    for (const p of paniniProductSets) {
      if (p.editions < 2) continue
      const k = `panini-blockchain|${p.slug}`
      if (!setMap.has(k)) setMap.set(k, p.ts)
    }

    return [
      ...momentPages,
      ...entityPages(setMap, 'set', 0.6),
      ...entityPages(playerMap, 'player', 0.6),
      ...entityPages(teamMap, 'team', 0.55),
      // Cross-collection hubs (2026-10-23): the player hubs and franchise hubs
      // their pages render indexable (getIndexableHubPaths). No lastModified —
      // a hub's freshness is its panels', which this read does not carry, and
      // "now" is never written (header).
      ...hubPaths.map((path) => ({
        url: `${BASE_URL}${path}`,
        changeFrequency: 'weekly' as const,
        priority: 0.6,
      })),
      // Panini product pages (2026-10-25) — the series-page counterpart. No lastModified, as for hubs.
      ...paniniProductPaths.map((path) => ({
        url: `${BASE_URL}${path}`,
        changeFrequency: 'daily' as const,
        priority: 0.6,
      })),
    ]
  }

  // ── Segment 4: pack distributions + Pinnacle per-pin pages ────────────────
  if (id === 4) {
    const packRows = await getPackRows()
    const packPages: MetadataRoute.Sitemap = packRows
      .map((p) => {
        const coll = getCollectionByUuid(p.collection_id)
        if (!coll) return null
        return {
          url: `${BASE_URL}/${coll.urlSlug}/pack/dist/${encodeURIComponent(p.dist_id)}`,
          lastModified: p.updated_at ? new Date(p.updated_at) : undefined,
          changeFrequency: 'weekly' as const,
          priority: 0.5,
        }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)

    const pinnacleRenders = await getPinnacleRenderRows()
    const pinnaclePinPages: MetadataRoute.Sitemap = pinnacleRenders
      .filter((r) => typeof r.render_id === 'string' && r.render_id.length > 0)
      .map((r) => ({
        url: `${BASE_URL}/pinnacle/moment/${encodeURIComponent(r.render_id)}`,
        lastModified: r.updated_at ? new Date(r.updated_at) : undefined,
        changeFrequency: 'weekly' as const,
        priority: 0.55,
      }))

    // Disney Pinnacle's set / character / franchise pages (2026-09-27). They
    // were left out because they "resolve differently"; since 2026-09-26 they
    // resolve from the render catalog. Keys are the ones each page resolves,
    // measured live 2026-09-28: set = slug of the trimmed set_name (178/178),
    // character = slug of each `characters` TRAIT value — NOT character_name,
    // the pin's own name (513/513; the catalog trigger 20260928111652 keeps it
    // so) — franchise = slug with ™/®/© dropped (81/81; the raw "star-wars-"
    // 404s). An entity's lastModified is the newest of its pins' (never "now").
    const pinSets = new Map<string, Date | null>()
    const pinChars = new Map<string, Date | null>()
    const pinFranchises = new Map<string, Date | null>()
    const touch = (m: Map<string, Date | null>, slug: string, ts: Date | null) => {
      if (!slug) return
      const prev = m.get(slug)
      if (prev === undefined || (ts !== null && (prev === null || ts > prev))) m.set(slug, ts)
    }
    for (const r of pinnacleRenders) {
      const ts = r.updated_at ? new Date(r.updated_at) : null
      if (r.set_name && r.set_name.trim()) touch(pinSets, slugifyName(r.set_name.trim()), ts)
      for (const c of r.characters ?? []) if (c && c.trim()) touch(pinChars, slugifyName(c.trim()), ts)
      for (const f of r.franchises ?? []) {
        const name = pinnacleFranchiseName(f ?? '')
        if (name) touch(pinFranchises, slugifyName(name), ts)
      }
    }
    const pinnacleHub = (m: Map<string, Date | null>, segment: 'set' | 'character' | 'team', priority: number): MetadataRoute.Sitemap =>
      [...m].map(([slug, ts]) => ({
        url: `${BASE_URL}/disney-pinnacle/${segment}/${encodeURIComponent(slug)}`,
        lastModified: ts ?? undefined,
        changeFrequency: 'weekly' as const,
        priority,
      }))

    return [
      ...packPages,
      ...pinnaclePinPages,
      ...pinnacleHub(pinSets, 'set', 0.6),
      ...pinnacleHub(pinChars, 'character', 0.6),
      ...pinnacleHub(pinFranchises, 'team', 0.55),
    ]
  }

  // ── Segment 0 (default): static + insights + overviews + series + profiles ─
  const staticPages: MetadataRoute.Sitemap = STATIC_SITEMAP_PAGES.map((e) => ({
    url: e.path === '/' ? BASE_URL : `${BASE_URL}${e.path}`,
    changeFrequency: e.changeFrequency,
    priority: e.priority,
  }))

  const insightsPages: MetadataRoute.Sitemap = [
    { url: `${BASE_URL}/insights`, changeFrequency: 'daily', priority: 0.9 },
    ...INSIGHT_ROUTES.map((r) => ({
      url: `${BASE_URL}/insights/${r}`,
      changeFrequency: 'daily' as const,
      priority: 0.8,
    })),
  ]

  // Per-collection: /overview plus every anon-public, self-canonical feature tab.
  // Derived per collection from its OWN `pages` array (so a collection that does
  // not ship a tab never gets a URL for it) intersected with PUBLIC_TAB_PAGES.
  // See the corrected header note for why that intersection IS the indexability
  // test and not a convenience.
  const featurePages: MetadataRoute.Sitemap = listedCollections().flatMap((col) => [
    {
      url: `${BASE_URL}/${col.id}/overview`,
      changeFrequency: 'daily' as const,
      priority: 0.9,
    },
    ...(col.pages ?? [])
      // …plus a folded tab that is a page of its own for this collection (it
      // self-canonicalises there: lib/seo isStandaloneFoldedTab).
      .filter((p) => p !== 'overview' && (PUBLIC_TAB_PAGES.includes(p) || isStandaloneFoldedTab(p, col.id)))
      .map((p) => ({
        url: `${BASE_URL}/${col.id}/${p}`,
        // Below /overview (0.9): a tab is what a collector lands on from a
        // query, the overview is the collection front door.
        changeFrequency: 'daily' as const,
        priority: 0.7,
      })),
  ])

  const seriesRows = await getCollectionSeries()
  const seriesPages: MetadataRoute.Sitemap = seriesRows
    .map((r) => {
      const coll = getCollectionByDbSlug(r.collection_db_slug)
      if (!coll) return null
      const slug = slugifyName(r.display_label)
      return {
        url: `${BASE_URL}/${coll.urlSlug}/series/${encodeURIComponent(slug)}`,
        lastModified: r.last_updated_at ? new Date(r.last_updated_at) : undefined,
        changeFrequency: 'weekly' as const,
        priority: 0.55,
      }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)

  const profiles = await getPublicProfiles()
  const profilePages: MetadataRoute.Sitemap = profiles.map((p) => ({
    url: `${BASE_URL}/profile/${encodeURIComponent(p.username)}`,
    lastModified: p.updated_at ? new Date(p.updated_at) : undefined,
    changeFrequency: 'weekly' as const,
    priority: 0.5,
  }))

  return [...staticPages, ...insightsPages, ...featurePages, ...seriesPages, ...profilePages]
}
