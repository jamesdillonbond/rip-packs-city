// app/api/search/route.ts
//
// Global catalog search. Backs the header search bar.
//
// Before this, "search" on RPC meant one of three narrow things, none of which
// was a catalog index: /api/edition-search (player_name ilike only, limit 10),
// /api/search-editions (auth-gated, for the alert-create modal), or a
// client-side .includes() over rows a board had already loaded. There was no
// /api/search and no global search bar.
//
// Public GET, same posture as /api/entity/* — it indexes data that is already
// anonymously readable (collection tabs un-gated 2026-07-17; player/set/team
// pages are in the sitemap). It exposes nothing new, it just makes what is
// already public findable. Writes nothing.
//
// NARRATIVE SEARCH IS LIVE, AND PARTIAL — which is why coverage is reported.
// As of 2026-08-13 `editions.description` carries the upstream prose the Top
// Shot moment page renders. The prose exists for only part of the catalog
// (measured, not guessed: see `meta.coverage`), and ONLY for Top Shot — All
// Day's ingest is WAF-blocked, and no other collection has a prose source.
//
// ⚠ This header used to cite "Damian Lillard game winner" returning the "For
// the Win" moments as proof it worked. That was a FALSE POSITIVE: "For The
// Win" is a SET NAME containing the query words, i.e. set-name matching read
// as prose matching. A domain expert spotted it in one sentence. Do not
// re-introduce a claim of this shape without checking the returned rows are
// the RIGHT rows — a non-empty result is not a correct result.
//
// ⚠ And it matches WORDS, not concepts. There is no stemming: the two most
// famous Blazers game winners say "game-winning" and "buzzer" in their prose
// and never "winner" or "beater", so `game winner` cannot reach one and
// `buzzer beater` cannot reach the other, while `game winning` reaches both.
// (Measured: Postgres English stemming does NOT relate winner↔winning or
// buzzer↔beater, so switching to `websearch_to_tsquery` would not fix this —
// and it ANDs its terms by default too.) A 3-or-more-token query may miss ONE
// token (rpc_search_catalog, 2026-08-14), which is what makes "lillard buzzer
// beater" work; a 1- or 2-token query must still match every word.
//
// That partiality is the thing this route must not hide. A narrative query
// that matches nothing could mean "no such moment" OR "we have no prose for
// that slice of the catalog", and those are completely different statements to
// make to a collector. `meta.coverage` is read LIVE from
// edition_description_coverage — never hardcoded, because the backfill moves
// the number every run and a hardcoded percentage is stale the moment it ships
// (the Panini lesson).

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { getCollectionByUrlSlug, getCollectionByUuid } from "@/lib/collection-slug"
import { fromDbSlug, getCollection } from "@/lib/collections"
import { mflItemHits, wantsMflHits } from "@/lib/search/item-hits"
import { BALLERZ_COLLECTION_ID, ballerzHits, parseBallerzQuery } from "@/lib/search/ballerz-hits"
import { MFL_COLLECTION_ID } from "@/lib/flow-items/registry"
import { buildSearchHref, type SearchHit } from "@/lib/search/href"
import { mergePlayerHubHits, type SearchResultWithSlug } from "@/lib/search/player-hub-hits"
import { mergeTeamHubHits, type FranchiseHubKey } from "@/lib/search/team-hub-hits"
import { boundedRead } from "@/lib/api/bounded-read"
// The coverage read and the accented re-run add nothing when they fail, and nothing logged it (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead } from "@/lib/api/logged-bounded-read"
import { accentOnlyLabelMatches, loadAccentedLabels } from "@/lib/search/accented-labels"
import { fuzzyPlayerHits, type FuzzyMeta } from "@/lib/search/fuzzy-players"
import { leagueHits, loadLeagueIndex } from "@/lib/search/league-hits"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const MIN_Q = 2
const MAX_Q = 80

interface CoverageRow {
  collection_slug: string
  searchable_editions: number
  with_description: number
  pct: number | string | null
}

/**
 * Live descriptive-prose coverage per collection. Returns null on any failure —
 * the search still answers; it just omits a disclosure it cannot substantiate.
 * Never hardcode these numbers: the backfill moves them on every run.
 */
async function fetchDescriptionCoverage(): Promise<CoverageRow[] | null> {
  try {
    const supa = supabaseAdmin as unknown as {
      from: (t: string) => { select: (c: string) => Promise<{ data: unknown; error: unknown }> }
    }
    const { data, error } = await loggedBoundedRead(
      supa
        .from("edition_description_coverage")
        .select("collection_slug, searchable_editions, with_description, pct"),
      "api/search/edition_description_coverage",
    )
    if (error || !Array.isArray(data)) return null
    return data as CoverageRow[]
  } catch {
    return null
  }
}

function coverageNote(coverage: CoverageRow[] | null): string {
  const base =
    "Searches player, set, team, play type, edition key, and moment descriptions."
  if (!coverage || coverage.length === 0) return base
  const withProse = coverage
    .filter((c) => Number(c.with_description) > 0)
    .sort((a, b) => Number(b.with_description) - Number(a.with_description))
  if (withProse.length === 0) {
    return base + " No moment descriptions are loaded yet, so narrative queries return nothing."
  }
  // 2026-12-23: the collection's NAME and grouped numbers. This note is the search
  // box's empty state, read by a person; it printed the database slug and a bare
  // ratio ("nba_top_shot 99.6% (15633/15691)"). An unknown slug still shows as itself.
  const parts = withProse.map((c) => {
    const urlSlug = fromDbSlug(String(c.collection_slug))
    const name = (urlSlug ? getCollection(urlSlug)?.label : null) ?? String(c.collection_slug)
    const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v).toLocaleString("en-US") : String(v))
    return `${name} ${c.pct ?? "?"}% (${n(c.with_description)} of ${n(c.searchable_editions)})`
  })
  return (
    base +
    ` Descriptions cover only part of the catalog — ${parts.join(", ")} — so a narrative query` +
    " that matches nothing may mean we have no description for that moment, not that it does not exist." +
    // Word-matching, not concept-matching, and there is no stemming: the prose
    // that says "game-winning" is unreachable by "game winner". Telling the
    // user that is worth more than another apology for an empty result.
    " It matches words, not concepts — if a phrase finds nothing, try the words the story would use" +
    " (\"game winning\" rather than \"game winner\"), or add the player's name."
  )
}

/**
 * The franchise hub of each team row, in ONE call. A failed or slow read
 * returns [] and the rows keep their collection team-page links — correct
 * pages, so the fallback states nothing false; it only skips the upgrade.
 */
async function fetchFranchiseHubKeys(
  supa: { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> },
  rows: SearchResultWithSlug[],
): Promise<FranchiseHubKey[]> {
  const pairs = rows.filter((r) => r.kind === "team").map((r) => ({ collection_id: r.collectionId, team_slug: r.slug }))
  if (pairs.length === 0) return []
  try {
    const { data, error } = await boundedRead(
      supa.rpc("franchise_hub_keys", { p_pairs: pairs }),
      "api/search/franchise_hub_keys",
    )
    if (error) {
      console.error("[api/search] franchise_hub_keys", error.message)
      return []
    }
    return Array.isArray(data) ? (data as FranchiseHubKey[]) : []
  } catch (e) {
    console.error("[api/search] franchise_hub_keys bound", e instanceof Error ? e.message : e)
    return []
  }
}

/**
 * #207 (2026-10-23): the team and set arms match the raw query, so "atletico"
 * found no Atlético de Madrid team row. When the query matches an accented team /
 * set label only accent-blind, the search re-runs with that exact label and its
 * team / set row LEADS (it is what the query meant). A failed re-run adds nothing.
 */
async function withAccentedLabelHits(
  supa: { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> },
  q: string,
  collectionId: string | null,
  limit: number,
  rows: SearchHit[],
): Promise<SearchHit[]> {
  const matches = accentOnlyLabelMatches(q, await loadAccentedLabels(supa))
  if (matches.length === 0) return rows
  const key = (r: SearchHit) => `${r.kind}|${r.collection_id}|${r.slug}`
  const seen = new Set(rows.map(key))
  const lead: SearchHit[] = []
  for (const m of matches) {
    try {
      const { data, error } = await loggedBoundedRead(
        supa.rpc("rpc_search_catalog", { p_q: m.label, p_collection_id: collectionId, p_limit: limit }),
        "api/search/rpc_search_catalog_accented",
      )
      if (error || !Array.isArray(data)) continue
      for (const r of data as SearchHit[]) {
        if (r.kind !== m.kind || r.label !== m.label || seen.has(key(r))) continue
        seen.add(key(r))
        lead.push(r)
      }
    } catch { /* a failed re-run adds nothing */ }
  }
  return [...lead, ...rows]
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const q = (sp.get("q") ?? "").trim().slice(0, MAX_Q)

  if (q.length < MIN_Q) {
    return NextResponse.json(
      { results: [], meta: { q, reason: "too_short", min: MIN_Q } },
      { headers: { "Cache-Control": "no-store" } }
    )
  }

  // Optional collection scope, given as the URL slug the app routes on
  // ("nba-top-shot"), resolved to the uuid the RPC takes. An unknown slug is a
  // 400 rather than a silent all-collections search, so a typo in a caller
  // can't quietly widen the query.
  const collectionParam = sp.get("collection")
  let collectionId: string | null = null
  if (collectionParam === "mfl") {
    // Item grain: no entity pages, so not in the slug map. The catalog RPC answers nothing for
    // it; MFL's rows come from lib/search/item-hits.ts below.
    collectionId = MFL_COLLECTION_ID
  } else if (collectionParam === "ballerz") {
    // Item grain too (2026-12-24): lib/search/ballerz-hits.ts answers for it.
    collectionId = BALLERZ_COLLECTION_ID
  } else if (collectionParam) {
    const coll = getCollectionByUrlSlug(collectionParam)
    if (!coll) {
      return NextResponse.json({ error: "unknown collection" }, { status: 400 })
    }
    collectionId = coll.id
  }

  const limitRaw = Number(sp.get("limit") ?? 20)
  const limit = Math.max(1, Math.min(30, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 20))

  const supa = supabaseAdmin as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>
  }

  // Coverage is fetched alongside the search, not derived from it. A failed
  // coverage read must NOT fail the search — it degrades to null and the
  // client simply omits the disclosure rather than showing a wrong number.
  // MFL Players / Clubs are item grain: not in the catalog RPC, read beside it (2026-12-06).
  const askMfl = wantsMflHits(q, collectionParam ?? null)
  // BALLERZ by number, team or look (2026-12-24), read the same way.
  const ballerzAsk = parseBallerzQuery(q, collectionParam ?? null)
  const [{ data, error }, coverage, mfl, ballerz] = await Promise.all([
    boundedRead(
      supa.rpc("rpc_search_catalog", { p_q: q, p_collection_id: collectionId, p_limit: limit }),
      "api/search/rpc_search_catalog",
    ),
    fetchDescriptionCoverage(),
    askMfl ? mflItemHits(q) : Promise.resolve(null),
    ballerzAsk ? ballerzHits(ballerzAsk) : Promise.resolve(null),
  ])
  // Scoped to MFL, the MFL read IS the answer: its failure is an outage, not "no match".
  if (collectionParam === "mfl" && mfl && !mfl.ok) {
    console.error("[api/search] mfl", mfl.error)
    return NextResponse.json(
      { error: "Search is unavailable right now.", code: "search_unavailable" },
      { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } }
    )
  }
  const mflHits = mfl?.ok ? mfl.value : []
  if (collectionParam === "ballerz" && ballerz && !ballerz.ok) {
    console.error("[api/search] ballerz", ballerz.error)
    return NextResponse.json(
      { error: "Search is unavailable right now.", code: "search_unavailable" },
      { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } }
    )
  }
  const ballerzRows = ballerz?.ok ? ballerz.value : []

  if (error) {
    // 503, not a 200 with an empty `results` array. An empty array here would
    // be byte-identical to a legitimate "nothing matched", so a database
    // outage would render to the user as "we have no such moment" — the
    // failure-renders-as-data class this codebase has been burned by. The
    // driver message is logged, never published.
    console.error("[api/search]", error.message)
    return NextResponse.json(
      { error: "Search is unavailable right now.", code: "search_unavailable" },
      { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } }
    )
  }

  const rows = await withAccentedLabelHits(supa, q, collectionId, limit, Array.isArray(data) ? (data as SearchHit[]) : [])
  // 2026-11-06: a typo must not be a dead end. ONLY when the exact search found
  // nothing, name the nearest player names and search those instead — labelled
  // as such in meta.fuzzy (lib/search/fuzzy-players.ts).
  let fuzzy: FuzzyMeta | null = null
  let searched: SearchHit[] = rows
  // "Closest matches" is for a query that found NOTHING; an MFL or BALLERZ match is something.
  if (rows.length === 0 && mflHits.length === 0 && ballerzRows.length === 0) {
    const f = await fuzzyPlayerHits<SearchHit>(supa, q, collectionId, limit)
    searched = f.rows
    fuzzy = f.fuzzy
  }
  const mapped = searched
    .map((r): SearchResultWithSlug | null => {
      const coll = getCollectionByUuid(r.collection_id)
      if (!coll) return null // unpublished/unknown collection → no route to link to
      const href = buildSearchHref(r.kind, coll.urlSlug, r.slug)
      if (!href) return null
      return {
        kind: r.kind,
        label: r.label,
        sublabel: r.sublabel,
        href,
        collection: coll.urlSlug,
        collectionName: coll.displayName,
        thumbnailUrl: r.thumbnail_url,
        editionCount: r.edition_count,
        slug: r.slug,
        collectionId: coll.id,
      }
    })
    .filter((r): r is SearchResultWithSlug => r != null)
  // 2026-10-22: team rows link their franchise hub and player rows the player
  // hub; each entity's per-collection rows collapse into one
  // (lib/search/team-hub-hits.ts, lib/search/player-hub-hits.ts).
  const teamKeys = await fetchFranchiseHubKeys(supa, mapped)
  // 2026-11-26: a league or brand name ("dc", "nascar", "world cup") leads with its Panini / Candy page.
  // The index read is optional and memoized; a failure adds nothing (lib/search/league-hits.ts).
  const leagues = leagueHits(q, await loadLeagueIndex(supabaseAdmin), collectionParam ?? null)
  const results = [...leagues, ...mergePlayerHubHits(mergeTeamHubHits(mapped, teamKeys)), ...ballerzRows, ...mflHits]

  return NextResponse.json(
    {
      results,
      meta: {
        q,
        count: results.length,
        collection: collectionParam ?? null,
        // Stated, not implied — see the honesty note at the top of this file.
        // "MFL Player or Club" is listed only when that read ran AND succeeded.
        searches: ["league or brand", "player", "set", "team", "edition key", "play type", "moment description", ...(mfl?.ok ? ["MFL Player or Club"] : []), ...(ballerz?.ok ? ["Baller, BALLERZ team or look"] : [])],
        coverage,
        note: coverageNote(coverage),
        // Set only when the list is a "closest matches" answer to a query that
        // found nothing exactly; absent otherwise.
        ...(fuzzy ? { fuzzy } : {}),
      },
    },
    // Short public cache: the catalog changes on a catalog-backfill cadence,
    // not per request, and repeated type-ahead prefixes are the common case.
    { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } }
  )
}
