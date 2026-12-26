// components/entity/PopularOnCollection.tsx
//
// Server-rendered public fan-out for the per-collection /overview page — and,
// since 2026-09-07, the five indexable client-shell tabs (see the cache note
// above `loadPopularCached`). The
// overview page itself is a client component whose prominent links (Tools,
// "View all") point at auth-gated tabs that 302→/login for an anonymous
// crawler. This block adds real, server-rendered links into public entity
// pages so Googlebot has a path FROM the high-authority /overview page INTO
// the ~24K-page entity corpus (which was otherwise reachable only via the XML
// sitemap). SEO internal-linking pass, 2026-06-05.
//
// Standard collections link to /<collection>/edition/<external_id> (the
// route_slug get_edition_detail resolves on). Disney Pinnacle pins are
// pinnacle_catalog renders and link to /pinnacle/moment/<render_id> (2026-09-27;
// until then this read the SET-level pinnacle_editions — see fetchLinkRows).

import Link from "next/link"
import { paniniSubjectIsPlayer } from "@/lib/panini/subjects"
import { seriesPageLabel } from "@/lib/series-label"
import { unstable_cache } from "next/cache"
import { getCollection } from "@/lib/collections"
import { getCollectionByUrlSlug } from "@/lib/collection-slug"
import { fetchHubRows, fetchLinkRows, fetchPinnacleHubRows } from "@/lib/entity/popular-on-collection-fetchers"
import { slugifyName, slugifyPlayerName, getEntityLabels } from "@/lib/entity-labels"
import { isTeamMoment, pinnacleRenderHref } from "@/lib/entity-href"
import { isExhibitionTeamSlug } from "@/lib/team-denylist"
import { tileSubject } from "./_shared"

interface EntityLink {
  href: string
  name: string
  sub: string | null
}

// A link to a hub entity page (set / player / team / series). These pages each
// fan out to dozens of editions, so linking the overview → hubs flows crawl
// equity FAR deeper into the corpus than 18 leaf-edition links alone.
interface HubLink {
  href: string
  label: string
}

interface Hubs {
  sets: HubLink[]
  players: HubLink[]
  teams: HubLink[]
  series: HubLink[]
}

const EMPTY_HUBS: Hubs = { sets: [], players: [], teams: [], series: [] }

// Dedupe a list of raw entity names into the first `cap` distinct hub links.
// Slugs use slugifyName so they roundtrip with the sitemap + the entity RPCs.
export function distinctSlugLinks(
  names: Array<string | null | undefined>,
  collection: string,
  segment: "set" | "player" | "team" | "series",
  cap: number,
  dropExhibition = false,
): HubLink[] {
  const seen = new Set<string>()
  const out: HubLink[] = []
  for (const raw of names) {
    const name = (raw ?? "").trim()
    if (!name) continue
    // A player page's slug drops accents ("Noémie" → noemie); slugifyName alone built
    // /nba-top-shot/player/no-mie-brochant, a 404 (link crawl 2026-09-29). Pinnacle
    // character pages keep slugifyName (lib/entity-href.ts pinnacle character href).
    const slug = segment === "player" && collection !== "disney-pinnacle" ? slugifyPlayerName(name) : slugifyName(name)
    if (!slug || seen.has(slug)) continue
    if (dropExhibition && isExhibitionTeamSlug(slug)) continue
    seen.add(slug)
    out.push({ href: `/${collection}/${segment === "player" && collection === "disney-pinnacle" ? "character" : segment}/${encodeURIComponent(slug)}`, label: name })
    if (out.length >= cap) break
  }
  return out
}

// Server-rendered hub links (sets / players / teams / series). Disney Pinnacle
// reads its render catalog (fetchPinnacleHubRows) — it used to be skipped because
// its hub pages "resolve differently", which stopped being true on 2026-09-26.
// Sourced from a single bounded, recency-ordered editions sample
// (diverse coverage, cheap) plus collection_series — the layout ISR-caches the
// segment hourly so these queries don't run per request.
async function loadHubs(collection: string): Promise<{ hubs: Hubs; ok: boolean; reason?: string }> {
  const { data, ok, reason } = collection === "disney-pinnacle" ? await fetchPinnacleHubRows() : await fetchHubRows(collection)
  if (!ok) return { hubs: EMPTY_HUBS, ok: false, reason }
  return {
    hubs: {
      sets: distinctSlugLinks(data.editions.map((r) => r.set_name), collection, "set", 12),
      // Panini (2026-09-27): dual-player cards and nation/poster sets have no player
      // page — the same rule the bridge uses to link a `players` row.
      players: distinctSlugLinks(
        data.editions
          .filter((r) => collection !== "panini-blockchain" || paniniSubjectIsPlayer(r.player_name, r.set_name))
          // A team moment's subject is the franchise — the teams row links it; /player/ 404s.
          .filter((r) => !isTeamMoment(r.player_name, r.team_name))
          .map((r) => r.player_name),
        collection,
        "player",
        12,
      ),
      teams: distinctSlugLinks(data.editions.map((r) => r.team_name), collection, "team", 10, true),
      // Slug from the DB label (that is the series page's URL); the PILL reads
      // the site-wide series name ("Series 2025-26", not "Series 7") — 2026-09-24.
      series: distinctSlugLinks(data.series.map((r) => r.display_label), collection, "series", 12).map((l) => {
        const row = data.series.find((r) => slugifyName((r.display_label ?? "").trim()) === l.href.split("/").pop())
        return row ? { ...l, label: seriesPageLabel(row.series_number, row.display_label, collection) } : l
      }),
    },
    ok: true,
  }
}

async function loadLinks(collection: string): Promise<{ links: EntityLink[]; ok: boolean; reason?: string }> {
  const { data, ok, reason } = await fetchLinkRows(collection)
  if (!ok) return { links: [], ok: false, reason }
  if (collection === "disney-pinnacle") {
    return {
      links: data.map((r) => ({
        // The pin's own page (see fetchLinkRows): no redirect hop, and the
        // canonical URL the sitemap publishes.
        href: pinnacleRenderHref(String(r.render_id ?? r.id)),
        name: r.character_name as string,
        // The variant tells apart pins that share a name and set (the overview
        // showed "Mickey Mouse · 2026 Trading Event Vol.1" three times).
        sub: [(r.set_name as string | null)?.trim(), (r.variant as string | null)?.trim()].filter(Boolean).join(" · ") || null,
      })),
      ok: true,
    }
  }
  return {
    links: dedupeLinksBySubject(
      data.map((r) => ({
        href: `/${collection}/edition/${encodeURIComponent(String(r.external_id))}`,
        name: tileSubject({ player_name: r.player_name, team_name: r.team_name, play_type: r.play_type, name: r.set_name }),
        sub: (r.set_name as string) ?? null,
      })),
      POPULAR_LINK_COUNT,
    ),
    ok: true,
  }
}

export const POPULAR_LINK_COUNT = 18

// One tile per subject + set. A lowest-mint sample over a parallel-heavy
// catalogue (Candy MLB: base + four colour parallels per player) is otherwise
// the same handful of names repeated with nothing on the tile to tell them
// apart (live 2026-09-24: Murakami ×4, Caminero ×5, Trout ×3 of 18 tiles).
export function dedupeLinksBySubject(links: EntityLink[], max: number): EntityLink[] {
  const seen = new Set<string>()
  const out: EntityLink[] = []
  for (const l of links) {
    const key = `${l.name}\u0000${l.sub ?? ""}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(l)
    if (out.length >= max) break
  }
  return out
}

// One labeled row of hub pill-links (e.g. "Sets" → 12 set pages). Renders
// nothing when the group is empty (UFC has no teams, etc.).
function HubRow({ label, links }: { label: string; links: HubLink[] }) {
  if (links.length === 0) return null
  return (
    <div style={{ marginTop: 12 }}>
      <div className="rpc-mono" style={{ fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--rpc-text-muted)", marginBottom: 6 }}>
        {label}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {links.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className="rpc-mono"
            style={{
              display: "inline-block",
              padding: "4px 10px",
              border: "1px solid var(--rpc-border)",
              borderRadius: "var(--radius-sm)",
              background: "var(--rpc-surface-raised)",
              fontSize: "var(--text-xs)",
              color: "var(--rpc-text-secondary)",
              textDecoration: "none",
            }}
          >
            {l.label}
          </Link>
        ))}
      </div>
    </div>
  )
}

type PopularData = {
  linkRes: Awaited<ReturnType<typeof loadLinks>>
  hubRes: Awaited<ReturnType<typeof loadHubs>>
}

async function loadPopularUncached(collection: string): Promise<PopularData> {
  const [linkRes, hubRes] = await Promise.all([loadLinks(collection), loadHubs(collection)])
  return { linkRes, hubRes }
}

// Thrown INSIDE the cached callback so a failed read is never stored for the
// whole revalidate window — `unstable_cache` does not cache a rejection. The
// caller unwraps the result it carries, so a failure costs ONE read, not two.
class PopularReadFailed extends Error {
  constructor(public readonly result: PopularData) {
    super("popular-on-collection read failed")
  }
}

// 2026-09-07 (Search Console pass, part three). This block is now mounted on
// the five indexable client-shell tabs (collection / sniper / analytics / sets /
// market) as well as /overview — those tabs serve Googlebot ≤ 180 chars of
// <main> and ZERO entity links before hydration (measured 2026-09-07 03:30Z on
// every published collection), so the fan-out is the only server-rendered
// crawl path on them. Six routes × per-request reads is not acceptable on a
// SMALL compute tier, and /overview's `revalidate = 3600` never applied (the
// route renders dynamic: `cache-control: private, no-store`, `x-vercel-cache:
// MISS` on every hit), so the two bounded reads are cached here, per
// collection, for an hour, on the Data Cache — which works on a dynamic route.
//
// ⚠ Outside a Next request scope (vitest, a bare Node script) `unstable_cache`
// throws its `incrementalCache missing` invariant on CALL; the fallback below
// runs the reads uncached, which is the pre-2026-09-07 behaviour exactly.
const loadPopularCached = unstable_cache(
  async (collection: string): Promise<PopularData> => {
    const result = await loadPopularUncached(collection)
    if (!result.linkRes.ok || !result.hubRes.ok) throw new PopularReadFailed(result)
    return result
  },
  // The cache stores the COMPUTED links (hrefs, labels), and the Data Cache outlives a deploy: a
  // change to how a link is built stays invisible for up to an hour unless this key is bumped
  // (2026-09-29: the accent-free player slug shipped READY and prod kept serving the old href;
  // v3 2026-11-24: All Day series pills kept "Series 9" after the official-name labels shipped).
  ["popular-on-collection-v3"],
  { revalidate: 3600, tags: ["popular-on-collection"] },
)

export async function loadPopularOnCollection(collection: string): Promise<PopularData> {
  try {
    return await loadPopularCached(collection)
  } catch (e) {
    if (e instanceof PopularReadFailed) return e.result
    return loadPopularUncached(collection)
  }
}

export default async function PopularOnCollection({ collection }: { collection: string }) {
  const coll = getCollection(collection)
  if (!coll) return null
  // Link only into entity pages that EXIST. The entity routes (edition / set /
  // player / team / series) resolve a collection through the lib/collection-slug
  // facade and 404 anything outside it. Panini (published 2026-09-25, not in the
  // facade) rendered this block on /overview and /market: 42 links, every one a
  // 404 (measured by a link crawl 2026-09-26) — the same class that hit Candy's
  // Market tab before 09-19. A collection joins the fan-out when it joins the
  // facade, never before.
  if (!getCollectionByUrlSlug(collection)) return null
  // Pinnacle's hubs are Characters / Franchises (lib/entity-labels).
  const labels = getEntityLabels(collection)
  const { linkRes, hubRes } = await loadPopularOnCollection(collection)
  const links = linkRes.links
  const hubs = hubRes.hubs

  // ⚠ A FAILED READ AND AN EMPTY CATALOGUE BOTH RENDER NOTHING HERE, and that
  // is the right call — an anonymous crawler has no use for a degraded notice
  // and there is no honest user-facing claim to make about absent internal
  // links. But the two must remain DISTINGUISHABLE somewhere, or a timeout
  // silently deletes the crawl path from a page that still returns 200 and
  // still looks complete. This log is that somewhere: it makes an SEO
  // regression falsifiable instead of invisible.
  if (!linkRes.ok) console.warn(`[popular-on-collection] links read failed collection=${collection}: ${linkRes.reason}`)
  if (!hubRes.ok) console.warn(`[popular-on-collection] hubs read failed collection=${collection}: ${hubRes.reason}`)

  const hasHubs = hubs.sets.length + hubs.players.length + hubs.teams.length + hubs.series.length > 0
  if (links.length === 0 && !hasHubs) return null

  return (
    <section className="rpc-card" style={{ padding: "16px 20px", marginTop: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
        <div style={{ width: 6, height: 6, borderRadius: "50%", background: coll.accent }} />
        <span className="rpc-label">Explore the {coll.label} catalog</span>
        <Link
          href="/insights"
          className="rpc-mono"
          style={{ marginLeft: "auto", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)", textDecoration: "none" }}
        >
          Public insights →
        </Link>
      </div>
      {/* The grid lives in app/rpc-tokens.css (.rpc-popular-grid): at phone width the 200px
          minimum gave one link per row, about 60px each, so 16 links were ~960px of page.
          Two per row there (2026-12-25); names already ellipsize. */}
      <div className="rpc-popular-grid">
        {links.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            style={{
              display: "block",
              padding: "10px 12px",
              background: "var(--rpc-surface-raised)",
              border: "1px solid var(--rpc-border)",
              borderRadius: "var(--radius-sm)",
              textDecoration: "none",
            }}
          >
            <div
              style={{
                fontFamily: "var(--font-display)",
                fontWeight: 700,
                fontSize: "var(--text-sm)",
                color: "var(--rpc-text-primary)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {l.name}
            </div>
            {l.sub ? (
              <div
                className="rpc-mono"
                style={{
                  fontSize: "var(--text-xs)",
                  color: "var(--rpc-text-muted)",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {l.sub}
              </div>
            ) : null}
          </Link>
        ))}
      </div>

      {/* Hub links — sets / players / teams / series. Each target page itself
          fans out to many editions, so these are the high-leverage internal
          links that push crawl depth into the corpus. (SEO pass, 2026-06-21) */}
      {hasHubs && (
        <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--rpc-border)" }}>
          <HubRow label="Sets" links={hubs.sets} />
          <HubRow label={labels.players} links={hubs.players} />
          <HubRow label={labels.team === "Franchise" ? "Franchises" : "Teams"} links={hubs.teams} />
          <HubRow label="Series" links={hubs.series} />
        </div>
      )}
    </section>
  )
}
