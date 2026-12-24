// app/api/public/insights/trophies/route.ts
//
// PUBLIC INSIGHTS — Trophy Room. The rarest grail editions across Flow:
// every 1-of-1 edition plus Ultimate-tier moments, ranked by FMV.
//
// Read-only JSON endpoint backing /insights/trophies. Lives under
// /api/public/* so the proxy.ts allowlist lets it through with no auth.
// Reads the public `v_insights_trophies` view — since 2026-11-19 through `get_insights_trophies(p_collections)`,
// which filters collections before the one-of-one wallet probe (lib/insights/trophies-board.ts) — (shipped 2026-06-13 via
// `audit_20260613_v_insights_trophies`, security_invoker=on, granted to
// anon) which filters editions to is_one_of_one OR is_ultimate WHERE
// thumbnail_url IS NOT NULL and laterals the latest FMV per edition off
// idx_fmv_edition_time. Bounded (~683 rows), sub-second.
//
// Why this exists: trophy-hunting is core collector behavior and none of
// the other public /insights surfaces cover it. Top Shot's own site shows
// nominal circulation; we surface the grails — 1-of-1s and Ultimates — with
// honest FMV + confidence. Most grails rarely trade, so FMV is mostly
// ASK_ONLY / STALE / NULL by design (see the page's honesty framing).
//
// Query params:
//   collection=<any published collection, DB slug>  single-collection filter
//   type=one_of_one|ultimate|all               trophy class (default all)
//   sort=fmv|circulation                       default fmv (desc, nulls last)
//   limit=<1..500>                             default 200
//   property=<slug>                            a league / brand, with collection=panini_blockchain|candy_mlb
//
// Response:
//   {
//     meta: { fetched_at, source, total_rows, elapsed_ms, filters },
//     rows: [{ edition_id, external_id, collection, collection_id, name,
//              player_name, set_name, team_name, tier, series,
//              circulation_count, thumbnail_url, video_url, is_one_of_one,
//              is_ultimate, fmv_usd, confidence, fmv_computed_at,
//              last_sale_usd, last_sale_at  (1-of-1s only; null = none on file, not "never sold"),
//              not_pulled  (Disney Pinnacle 1-of-1s: true = no collector has pulled it; null = not known) }, ...]
//   }
//
// CACHE: 1-hour s-maxage. FMV recomputes on its own cron and trophies move
// slowly, so an hour is well inside the freshness window and protects the
// DB from a viral OG-share spike.

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin as supabase } from "@/lib/supabase";
import { boardUnavailable } from "@/lib/insights/board-error";
import { fetchTrophiesBoard, TROPHY_COLLECTIONS } from "@/lib/insights/trophies-board";
import { withLastSales } from "@/lib/insights/trophy-last-sales";
import { PINNACLE_TROPHY_COLLECTION } from "@/lib/insights/trophy-collections";

import { boardRowMeta } from "@/lib/insights/board-meta"
import { resolveLeagueScope } from "@/lib/insights/league-scope"
const VALID_COLLECTIONS: ReadonlySet<string> = new Set(TROPHY_COLLECTIONS);
const VALID_TYPES = new Set(["one_of_one", "ultimate", "all"]);
const VALID_SORTS = new Set(["fmv", "circulation"]);

export async function GET(req: NextRequest) {
  const startedAt = Date.now();
  const sp = new URL(req.url).searchParams;

  const collection = sp.get("collection")?.trim().toLowerCase() ?? null;
  const type = (sp.get("type")?.trim().toLowerCase() ?? "all") || "all";
  const sort = sp.get("sort") ?? "fmv";
  const limit = Math.max(1, Math.min(500, Number(sp.get("limit")) || 200));

  if (collection && !VALID_COLLECTIONS.has(collection)) {
    return NextResponse.json(
      { error: `collection must be one of ${[...VALID_COLLECTIONS].join(",")}` },
      { status: 400 }
    );
  }
  if (!VALID_TYPES.has(type)) {
    return NextResponse.json(
      { error: `type must be one of ${[...VALID_TYPES].join(",")}` },
      { status: 400 }
    );
  }
  if (!VALID_SORTS.has(sort)) {
    return NextResponse.json(
      { error: `sort must be one of ${[...VALID_SORTS].join(",")}` },
      { status: 400 }
    );
  }

  // 2026-11-26: ?property=<slug> narrows Panini or Candy to one league / brand. Resolved first: an unknown
  // slug is a 400 and a failed lookup the board's unavailable response — never the whole collection.
  const league = await resolveLeagueScope(collection, sp.get("property"), "api/public/insights/trophies");
  if (!league.ok) {
    if (league.kind === "unknown") return NextResponse.json({ error: "unknown league or brand for this collection" }, { status: 400 });
    return boardUnavailable(league.error, "insights/trophies");
  }

  // The QUERY lives in lib/insights/trophies-board.ts, shared with the server page
  // so the crawlable board and this route cannot drift. This route keeps its
  // own failure policy (boardUnavailable).
  const { data, error } = await fetchTrophiesBoard(
    { collection, type, sort, limit, scope: league.scope },
    supabase,
  );
  if (error) {
    return boardUnavailable(error, "insights/trophies");
  }
  const sales = await withLastSales((data ?? []) as Record<string, unknown>[], supabase);

  const elapsedMs = Date.now() - startedAt;
  console.log(
    `[public/insights/trophies] returned=${data?.length ?? 0} collection=${collection ?? "*"} type=${type} sort=${sort} elapsedMs=${elapsedMs}`
  );

  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      // Names what was actually read: Pinnacle comes from pinnacle_catalog, every
      // other collection from the view, and the unfiltered board merges both.
      source: !collection
        ? "v_insights_trophies+pinnacle_catalog"
        : collection === PINNACLE_TROPHY_COLLECTION
          ? "pinnacle_catalog"
          : "v_insights_trophies",
      ...boardRowMeta(data?.length ?? 0, limit),
      elapsed_ms: elapsedMs,
      // false = the last-sale read failed, so every last_sale_* below is unknown rather than "no sale".
      last_sales_ok: sales.ok,
      filters: { collection, type, sort, limit },
    },
    rows: sales.rows,
  });

  // 1-hour edge cache. FMV recomputes on its own cron; trophies move slowly.
  // A failed last-sale read is kept for a minute, not the hour.
  res.headers.set("Cache-Control", sales.ok ? "public, s-maxage=3600, stale-while-revalidate=300" : "public, s-maxage=60");
  return res;
}
