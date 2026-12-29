// app/api/search-editions/route.ts
//
// Lightweight edition search for the alert-create modal. Cookie-auth gated.
// Searches by player_name, the item's own name, set_name, or external_id (the edition_key).
// Returns {edition_id, edition_key, player_name, set_name, collection_id, tier, printing, mint}.
//
// 2026-12-29: a Candy comic or ticket has no player, so it was listed as "—" and could not be found by its
// name; player_name now falls back to the edition's name. tier / printing / mint tell apart printings that share
// a player and a set. A name typed without its accent ("doncic") is retried, as in /api/edition-search (#207).

import { NextRequest, NextResponse } from "next/server";
import { apiErrorResponse } from "@/lib/api-error";
import { boundedRead } from "@/lib/api/bounded-read";
import { supabaseAdmin } from "@/lib/supabase";
import { sanitizeOrIlikeValue } from "@/lib/postgrest-safe";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { COLLECTION_UUID_BY_SLUG } from "@/lib/collections";
import { retryEmptyPlayerSearch } from "@/lib/search/player-search-retry";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const q = req.nextUrl.searchParams.get("q")?.trim();
  if (!q || q.length < 2) {
    return NextResponse.json({ ok: true, editions: [] });
  }

  const limitRaw = Number(req.nextUrl.searchParams.get("limit") ?? 20);
  const limit = Math.max(1, Math.min(50, isNaN(limitRaw) ? 20 : Math.floor(limitRaw)));

  // `q` is spliced into an `.or()` filter STRING below, so strip the PostgREST
  // grammar metacharacters (`,` pivots columns, `()` injects a nested logic
  // tree) before interpolating — same sanitizer as app/api/admin/feedback.
  const COLS = ["player_name", "name", "set_name", "external_id"];
  const search = (text: string) => {
    const like = `%${sanitizeOrIlikeValue(text)}%`;
    return boundedRead((supabaseAdmin as any)
      .from("editions")
      .select("id, external_id, player_name, name, set_name, tier, subedition_name, circulation_count, collection_id")
      .or(COLS.map((c) => `${c}.ilike.${like}`).join(","))
      .not("external_id", "is", null)
      .order("player_name", { ascending: true })
      .order("id", { ascending: true })
      .limit(limit), "api/search-editions/editions") as Promise<{ data: any[] | null; error: unknown }>;
  };
  const { data, error } = await retryEmptyPlayerSearch({
    supabase: supabaseAdmin,
    collectionUuid: Object.values(COLLECTION_UUID_BY_SLUG),
    typed: q,
    first: await search(q),
    run: search,
  });

  if (error) {
    console.log(`[search-editions] err: ${(error as { message?: string }).message ?? String(error)}`);
    return apiErrorResponse(error, "api/search-editions");
  }

  const editions = (data ?? []).map((row: any) => ({
    edition_id: row.id,
    edition_key: row.external_id,
    player_name: row.player_name || row.name || null,
    set_name: row.set_name,
    collection_id: row.collection_id,
    tier: row.tier ?? null,
    printing: row.subedition_name ?? null,
    mint: row.circulation_count ?? null,
  }));

  return NextResponse.json({ ok: true, editions });
}
