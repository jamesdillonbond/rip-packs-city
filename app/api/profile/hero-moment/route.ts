// app/api/profile/hero-moment/route.ts
//
// Returns the user's Hero Moment via the get_user_hero_moment RPC, which
// honors a manual override on profile_bio (hero_moment_id +
// hero_moment_collection_id) and otherwise falls back to the highest-FMV
// owned moment across the user's saved wallets.
//
// Resolution order for the user_id:
//   1. ?ownerKey=<wallet_addr | username> query param (when supplied)
//   2. Authenticated session (requireUser fallback)
//   3. X-RPC-Smoke-Test header (constant-time-matched against
//      SMOKE_TEST_SESSION_TOKEN) → returns a synthetic stub hero so the
//      smoke harness verifies route shape, not just the 401 fall-through.
//      Mirrors the pattern in /api/support-chat.

import { NextRequest, NextResponse } from "next/server";
import { resolveOwnOwner } from "@/lib/profile/own-owner";
import { apiErrorResponse } from "@/lib/api-error";
import { boundedRead } from "@/lib/api/bounded-read";
import { supabaseAdmin as supabase } from "@/lib/supabase";
import { COLLECTIONS } from "@/lib/collections";

function isSmokeTestRequest(req: NextRequest): boolean {
  const presented = req.headers.get("x-rpc-smoke-test");
  const expected = process.env.SMOKE_TEST_SESSION_TOKEN;
  if (!presented || !expected) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { timingSafeEqual } = require("node:crypto") as typeof import("node:crypto");
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

const SMOKE_TEST_HERO = {
  hero: {
    momentId: "smoke-test-stub",
    playerName: "Smoke Test Player",
    setName: "Smoke Test Set",
    tier: "COMMON",
    serialNumber: 1,
    mintCount: 100,
    imageUrl: null,
    editionKey: "smoke:1",
    fmvUsd: 1,
    isLocked: false,
    isManualOverride: false,
    collectionId: "nba-top-shot",
    collectionUuid: "95f28a17-224a-4025-96ad-adf8a4c63bfd",
    collectionLabel: "NBA Top Shot",
    collectionAccent: "#E03A2F",
    isSmokeTestStub: true,
  },
} as const;

// ⚠ HONESTY CANON — a byte-for-byte COPY of the resolver in
// `app/api/profile/top-moments/route.ts`, carrying the same defect, which is
// exactly why the canon says to grep for the EXPRESSION rather than the file.
// Both reads swallowed `error`; supabase-js RESOLVES on a query error, so a
// FAILED read of an explicitly-requested `ownerKey` fell through to
// `getCurrentUser()` and this route answered with THE VIEWER'S OWN hero moment
// under someone else's key — a different answer, not an empty one, about the
// reader's own account. Anonymously it instead published `reason: "no_user"`
// at 401 out of a database timeout.
//
// The documented resolution order is unchanged: an ownerKey that genuinely
// resolves to nobody still falls back to the session. Only a read FAILURE stops
// being spelled like "no such owner".

// WHALE BUDGET (2026-12-14): one signed-in viewer's hero card timed out three times at 1:20–1:23 PM PT.
// The auto-pick reads every holding's FMV; for a 240k-Moment wallet that is 147 ms warm but 8.8 s cold —
// past the old 5 s function timeout and the 8 s default read budget. The function's statement_timeout is
// now 30 s (20261214223530) and this read gets the same 30 s, mirroring app/api/profile/top-moments.
const HERO_MOMENT_READ_TIMEOUT_MS = 30_000;
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const ownerKey = req.nextUrl.searchParams.get("ownerKey");
  const strict = req.nextUrl.searchParams.get("strict") === "1";
  // 2026-11-14 (account review): only the SIGNED-IN viewer's own moments — lib/profile/own-owner.ts.
  const owner = await resolveOwnOwner(supabase, ownerKey, strict, "api/profile/hero-moment");
  if (!owner.ok) {
    if (owner.status === 500) {
      console.error("[profile/hero-moment] owner resolve failed", (owner.cause as { message?: string })?.message);
      return apiErrorResponse(owner.cause, "api/profile/hero-moment");
    }
    if (owner.status === 401) {
      if (isSmokeTestRequest(req)) return NextResponse.json(SMOKE_TEST_HERO);
      return NextResponse.json({ hero: null, reason: "no_user" }, { status: 401 });
    }
    return NextResponse.json({ error: owner.error }, { status: owner.status });
  }
  const userId = owner.userId;

  const { data, error } = await boundedRead(supabase.rpc("get_user_hero_moment", {
    p_user_id: userId,
  }), "api/profile/hero-moment/get_user_hero_moment", HERO_MOMENT_READ_TIMEOUT_MS);

  if (error) {
    console.error("[profile/hero-moment]", error.message);
    return apiErrorResponse(error, "api/profile/hero-moment");
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    return NextResponse.json({ hero: null, reason: "no_moments" });
  }

  const fmv = Number(row.fmv_usd);
  if (!Number.isFinite(fmv) || fmv <= 0) {
    return NextResponse.json({
      hero: null,
      reason: row.is_manual_override ? "manual_no_fmv" : "no_fmv",
    });
  }

  const coll = COLLECTIONS.find((c) => c.supabaseCollectionId === row.collection_id);

  return NextResponse.json({
    hero: {
      momentId: row.moment_id,
      playerName: row.player_name,
      setName: row.set_name,
      tier: row.tier,
      serialNumber: row.serial_number,
      mintCount: row.mint_count,
      imageUrl: row.image_url,
      editionKey: row.edition_key,
      fmvUsd: fmv,
      isLocked: !!row.is_locked,
      isManualOverride: !!row.is_manual_override,
      collectionId: coll?.id ?? null,
      collectionUuid: row.collection_id ?? null,
      collectionLabel: coll?.label ?? null,
      collectionAccent: coll?.accent ?? null,
    },
  });
}
