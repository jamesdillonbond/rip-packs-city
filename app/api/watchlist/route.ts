// app/api/watchlist/route.ts
// GET    /api/watchlist?owner_key=X — fetch watchlist with FMV, low_ask, discount, alert status
// POST   /api/watchlist — upsert a watchlist row
// DELETE /api/watchlist — remove a watchlist row

export const maxDuration = 10;

import { NextRequest, NextResponse } from "next/server";
import { apiErrorResponse } from "@/lib/api-error";
import { createClient } from "@supabase/supabase-js";
import { requireOwnedKey } from "@/lib/auth/owner-key-guard";
import { awardPoints } from "@/lib/rewards";
import { selectInChunks } from "@/lib/supabase/chunked-in";
import { errorKeepingCode } from "@/lib/error-keeping-code";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const supabase: any = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: NextRequest) {
  const owner_key = req.nextUrl.searchParams.get("owner_key");
  if (!owner_key) {
    return NextResponse.json({ error: "Missing required parameter: owner_key" }, { status: 400 });
  }

  // SECURITY: a watchlist (and its fmv_alerts join) is PRIVATE, and this is a
  // service-role read whose row selector (`owner_key`) came from the query
  // param rather than the session — so any caller could enumerate another
  // user's watchlist + active alerts by supplying their (public) username.
  const gate = await requireOwnedKey(owner_key);
  if (gate instanceof Response) return gate;
  // 2026-10-10 (known-issues #176): rows are keyed by the SESSION user, never by
  // the client's owner_key. An address-shaped key can be squatted (anyone can
  // save any address first), so it may authenticate the caller's claim but must
  // not select private rows. /api/alerts already keys fmv_alerts on user.id, so
  // this also makes the "alert active" flag below read the alerts it writes.
  const rowKey = gate.user.id;

  try {
    // Fetch all watchlist rows for this owner
    const { data: rows, error } = await supabase
      .from("watchlist")
      .select("*")
      .eq("owner_key", rowKey)
      .order("added_at", { ascending: false });

    if (error) throw errorKeepingCode(error);
    if (!rows || rows.length === 0) return NextResponse.json([]);

    // Gather unique edition_keys for batch lookups
    const editionKeys = rows.map((r: any) => r.edition_key);

    // Fetch edition internal IDs. A watchlist has NO size cap, so every `.in()`
    // below is chunked — an unchunked `.in()` past 1000 matches silently drops
    // the overflow (missing FMV/low_ask on those rows).
    const editionRows = await selectInChunks(
      supabase, "editions", "id, external_id", "external_id", editionKeys
    );

    const extToId = new Map<string, string>();
    for (const row of editionRows) {
      extToId.set(row.external_id, row.id);
    }

    // Latest FMV per edition from fmv_current (DISTINCT ON (edition_id) latest),
    // NOT raw fmv_snapshots — the DESC-history read would blow the 1000-row clamp
    // and drop overflow editions' FMV. fmv_current returns one row per edition,
    // so no ordering is needed here.
    const internalIds = Array.from(extToId.values());
    const fmvMap = new Map<string, number>();
    const fmvRows = await selectInChunks(
      supabase, "fmv_current", "edition_id, fmv_usd", "edition_id", internalIds
    );
    for (const row of fmvRows) {
      if (!fmvMap.has(row.edition_id)) fmvMap.set(row.edition_id, row.fmv_usd);
    }

    // Fetch low_ask from badge_editions for each edition_key
    const badgeRows = await selectInChunks(
      supabase, "badge_editions", "edition_key, low_ask", "edition_key", editionKeys
    );

    const lowAskMap = new Map<string, number>();
    for (const row of badgeRows) {
      if (row.low_ask != null) {
        // Keep the lowest low_ask per edition_key
        const existing = lowAskMap.get(row.edition_key);
        if (existing == null || row.low_ask < existing) {
          lowAskMap.set(row.edition_key, row.low_ask);
        }
      }
    }

    // Check active alerts for this owner. A failed read is "unknown" (null),
    // not "no alert" — until 2026-10-23 the error was discarded and every row
    // read has_alert:false.
    const { data: alertRows, error: alertErr } = await supabase
      .from("fmv_alerts")
      .select("edition_key")
      .eq("owner_key", rowKey)
      .eq("active", true);
    if (alertErr) console.error("[watchlist GET] fmv_alerts read failed:", alertErr.message);

    const alertSet = new Set<string>();
    for (const row of alertRows ?? []) {
      alertSet.add(row.edition_key);
    }

    // Enrich each watchlist row
    const enriched = rows.map((row: any) => {
      const internalId = extToId.get(row.edition_key);
      const fmv = internalId ? fmvMap.get(internalId) ?? null : null;
      const low_ask = lowAskMap.get(row.edition_key) ?? null;
      const discount_pct =
        fmv != null && low_ask != null && fmv > 0
          ? Math.round(((fmv - low_ask) / fmv) * 100)
          : null;
      const has_alert = alertErr ? null : alertSet.has(row.edition_key);

      return { ...row, fmv, low_ask, discount_pct, has_alert };
    });

    return NextResponse.json(enriched);
  } catch (err: any) {
    console.error("[watchlist GET]", err);
    return apiErrorResponse(err, "api/watchlist");
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { owner_key, edition_key, player_name, set_name, series_number, tier, thumbnail_url, notes } = body;

    if (!owner_key) {
      return NextResponse.json({ error: "Missing required field: owner_key" }, { status: 400 });
    }
    if (!edition_key) {
      return NextResponse.json({ error: "Missing required field: edition_key" }, { status: 400 });
    }

    // SECURITY: service-role upsert whose `owner_key` came from the request body
    // rather than the session — any caller could write rows into another user's
    // watchlist.
    const gate = await requireOwnedKey(owner_key);
    if (gate instanceof Response) return gate;

    const { data, error } = await supabase
      .from("watchlist")
      .upsert(
        {
          owner_key: gate.user.id, // session-keyed (#176), never the body's owner_key
          edition_key,
          player_name,
          set_name,
          series_number: series_number ?? null,
          tier: tier ?? null,
          thumbnail_url: thumbnail_url ?? null,
          notes: notes ?? null,
        },
        { onConflict: "owner_key,edition_key" }
      )
      .select()
      .single();

    if (error) throw errorKeepingCode(error);

    // Rewards: a logged-in user tracking a Moment earns add_watchlist_item
    // (daily_cap 5). Best-effort — never block the save, and never trust the
    // client for the user id: gate.user is the authenticated caller the
    // ownership guard already proved owns this owner_key.
    try {
      await awardPoints(gate.user.id, "add_watchlist_item");
    } catch { /* rewards must never break the watchlist write */ }

    return NextResponse.json(data, { status: 201 });
  } catch (err: any) {
    console.error("[watchlist POST]", err);
    return apiErrorResponse(err, "api/watchlist");
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const body = await req.json();
    const { owner_key, edition_key } = body;

    if (!owner_key) {
      return NextResponse.json({ error: "Missing required field: owner_key" }, { status: 400 });
    }
    if (!edition_key) {
      return NextResponse.json({ error: "Missing required field: edition_key" }, { status: 400 });
    }

    // SECURITY: service-role delete scoped by an `owner_key` that came from the
    // request body rather than the session — any caller could delete rows out of
    // another user's watchlist.
    const gate = await requireOwnedKey(owner_key);
    if (gate instanceof Response) return gate;

    const { error } = await supabase
      .from("watchlist")
      .delete()
      .eq("owner_key", gate.user.id)
      .eq("edition_key", edition_key);

    if (error) throw errorKeepingCode(error);

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("[watchlist DELETE]", err);
    return apiErrorResponse(err, "api/watchlist");
  }
}
