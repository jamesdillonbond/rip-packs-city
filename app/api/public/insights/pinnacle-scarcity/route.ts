// app/api/public/insights/pinnacle-scarcity/route.ts
//
// PUBLIC INSIGHTS — Disney Pinnacle Scarcity Board.
//
// Sister surface to /insights/squeeze, scoped to Pinnacle. Ranks pins by how far
// below their variant family's average mint they sit, and (2026-12-24) says how
// many copies are left: Disney Pinnacle's own all-time burned count, read daily,
// plus the burns RPC has read from the chain since. Null = unknown, never 0.
//
// Backing view shipped 2026-05-30 via
// audit_20260530_pinnacle_scarcity_board_view_for_surface_h.
//
// Query params:
//   variant=<text>           ilike match on variant_type (e.g. Digital Display)
//   franchise=<text>         ilike match on franchise (e.g. Star Wars, Toy Story)
//   studio=<name>            Walt Disney | Pixar | Star Wars | 20th Century | Other Disney
//   max_mint=<int>           ceiling on mint_count
//   chasers_only=true        filter to is_chaser=true rows only
//   sort=scarcity|mint|left|burned|fmv   default scarcity (left = fewest copies left, burned = share of the mint burned)
//   limit=<1..200>           default 50
//
// CACHE: 30-min s-maxage (pinnacle_editions changes slowly, fmv hourly).

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin as supabase } from "@/lib/supabase";
import { boardUnavailable } from "@/lib/insights/board-error";
import { fetchPinnacleScarcityBoard, PINNACLE_SCARCITY_SORTS, PINNACLE_STUDIOS } from "@/lib/insights/pinnacle-scarcity-board";

import { boardRowMeta } from "@/lib/insights/board-meta"
const VALID_SORTS = new Set<string>(PINNACLE_SCARCITY_SORTS);

export async function GET(req: NextRequest) {
  const startedAt = Date.now();
  const sp = new URL(req.url).searchParams;

  const variant = sp.get("variant")?.trim() ?? null;
  const franchise = sp.get("franchise")?.trim() ?? null;
  const studio = sp.get("studio")?.trim() || null;
  const maxMint = sp.get("max_mint") ? Number(sp.get("max_mint")) : null;
  const chasersOnly = sp.get("chasers_only") === "true";
  const sort = sp.get("sort") ?? "scarcity";
  const limit = Math.max(1, Math.min(200, Number(sp.get("limit")) || 50));

  if (!VALID_SORTS.has(sort)) {
    return NextResponse.json(
      { error: `sort must be one of ${[...VALID_SORTS].join(",")}` },
      { status: 400 }
    );
  }

  if (studio && !Object.hasOwn(PINNACLE_STUDIOS, studio)) {
    return NextResponse.json({ error: `studio must be one of ${Object.keys(PINNACLE_STUDIOS).join(", ")}` }, { status: 400 });
  }

  // The QUERY lives in lib/insights/pinnacle-scarcity-board.ts, shared with the server page
  // so the crawlable board and this route cannot drift. This route keeps its
  // own failure policy (boardUnavailable).
  const { data, error } = await fetchPinnacleScarcityBoard(
    { variant, franchise, studio, maxMint, chasersOnly, sort, limit },
    supabase,
  );
  if (error) {
    return boardUnavailable(error, "insights/pinnacle-scarcity");
  }

  const elapsedMs = Date.now() - startedAt;
  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      source: "pinnacle_scarcity_supply",
      elapsed_ms: elapsedMs,
      ...boardRowMeta(data?.length ?? 0, limit),
      filters: { variant, franchise, studio, max_mint: maxMint, chasers_only: chasersOnly, sort, limit },
    },
    rows: data ?? [],
  });
  res.headers.set("Cache-Control", "public, s-maxage=1800, stale-while-revalidate=300");
  return res;
}
