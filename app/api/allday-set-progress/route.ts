// app/api/allday-set-progress/route.ts
//
// Thin wrapper around get_allday_set_progress(wallet) SECDEF RPC.
// Returns the same shape as /api/sets so the existing sets page can
// render AllDay without UI changes.
//
// Differences vs. the older /api/allday-sets route:
//  - Pre-aggregated from Supabase (analytics_sales + editions); no Cadence
//    or GraphQL fan-out at request time.
//  - Returns missingPreview[] (top-5 by FMV) instead of the full per-piece
//    missing list with live asks.
//  - Owned[] is intentionally empty — the existing detail-modal callback
//    hardcodes /api/sets which only works for TopShot, so per-set deep
//    dives weren't functional for AllDay anyway.

import { NextRequest, NextResponse } from "next/server";
import { resolveSetProgressWallet, notScannedResponse, setProgressCacheControl } from "@/lib/sets/set-progress-wallet";
import { supabaseAdmin } from "@/lib/supabase";
import { apiErrorResponse } from "@/lib/api-error";
import { boundedRead } from "@/lib/api/bounded-read";
import { ALLDAY_COLLECTION_ID } from "@/lib/allday-lock";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

import { classifySetTier, completionPercent, type SetTier } from "@/lib/set-completion-tier";

interface MissingPiece {
  playId: string;
  playerName: string;
  tier: string;
  lowestAsk: number | null;
  thumbnailUrl: string | null;
  topshotUrl: string;
  fmv: number | null;
}

interface OwnedPiece {
  playId: string;
  playerName: string;
  tier: string;
  serialNumber: number | null;
  thumbnailUrl: string | null;
  topshotUrl: string;
}

interface SetProgress {
  setId: string;
  setName: string;
  series?: number | null;
  setTier?: string | null;
  totalEditions: number;
  ownedCount: number;
  missingCount: number;
  listedCount: number;
  completionPct: number;
  totalMissingCost: number | null;
  lowestSingleAsk: number | null;
  bottleneckPrice: number | null;
  bottleneckPlayerName: string | null;
  tier: SetTier;
  owned: OwnedPiece[];
  missing: MissingPiece[];
  asksEnriched: boolean;
}

interface SetsResponse {
  wallet: string;
  resolvedAddress: string;
  totalSets: number;
  completeSets: number;
  inProgressSets: number;
  notStartedSets: number;
  sets: SetProgress[];
  generatedAt: string;
}

interface RpcMissingPreview {
  playerName?: string | null;
  tier?: string | null;
  fmvUsd?: number | null;
  thumbnailUrl?: string | null;
}

interface RpcSet {
  setId: string;
  setName: string;
  setTier?: string | null;
  ownedPlays: number;
  totalPlays: number;
  missingPlays: number;
  completionPct: number;
  estimatedCostToComplete?: number | null;
  missingPreview?: RpcMissingPreview[] | null;
}

interface RpcResponse {
  wallet?: string | null;
  resolvedAddress?: string | null;
  totalSets?: number | null;
  completeSets?: number | null;
  inProgressSets?: number | null;
  notStartedSets?: number | null;
  sets?: RpcSet[] | null;
  generatedAt?: string | null;
}

// Shares lib/set-completion-tier.ts. Behaviour is unchanged for this surface
// (it already used the <= 3 threshold that is now canonical).
function classifyTier(s: RpcSet): SetTier {
  return classifySetTier({
    completionPct: s.completionPct,
    missingCount: s.missingPlays,
    estimatedCost: s.estimatedCostToComplete ?? null,
  });
}

const ALLDAY_SEARCH = "https://nflallday.com/search?query=";
function alldaySearchUrl(playerName: string | null | undefined): string {
  return ALLDAY_SEARCH + encodeURIComponent(playerName ?? "");
}

// ── per-set detail (?set=<setId>) ────────────────────────────────────────────
// Full owned + missing edition lists for ONE set, so the sets-page detail
// modal / card-expand render real pieces for AllDay (parity with Top Shot's
// /api/sets?set=). Returns the same SetsResponse shape (sets:[oneSet]) the
// shared fetchSetDetail() consumer reads.
interface RpcDetailOwned {
  playId?: string | null;
  playerName?: string | null;
  tier?: string | null;
  serialNumber?: number | null;
  thumbnailUrl?: string | null;
}
interface RpcDetailMissing {
  playId?: string | null;
  playerName?: string | null;
  tier?: string | null;
  fmvUsd?: number | null;
  thumbnailUrl?: string | null;
}
interface RpcSetDetail extends RpcSet {
  owned?: RpcDetailOwned[] | null;
  missing?: RpcDetailMissing[] | null;
}

async function handleSetDetail(wallet: string, setId: string): Promise<NextResponse> {
  const cacheControl = setProgressCacheControl(wallet, "nfl_all_day", "public, s-maxage=120, stale-while-revalidate=300");
  const { data, error } = await boundedRead(supabaseAdmin.rpc("get_allday_set_detail", {
    p_wallet: wallet,
    p_set_id: setId,
  }), "api/allday-set-progress/get_allday_set_detail");
  if (error) {
    console.log(`[allday-set-progress] detail rpc error: ${error.message}`);
    return apiErrorResponse(error, "api/allday-set-progress");
  }
  const d = data as RpcSetDetail | null;
  if (!d || !d.setId) {
    // Unknown set for this collection — empty, not an error.
    return NextResponse.json(
      { wallet, resolvedAddress: wallet, totalSets: 0, completeSets: 0, inProgressSets: 0, notStartedSets: 0, sets: [], generatedAt: new Date().toISOString() } satisfies SetsResponse,
      { headers: { "Cache-Control": await cacheControl } },
    );
  }

  const owned: OwnedPiece[] = (d.owned ?? []).map((p) => ({
    playId: String(p.playId ?? ""),
    playerName: p.playerName ?? "—",
    tier: (p.tier ?? "COMMON").toUpperCase(),
    serialNumber: p.serialNumber ?? null,
    thumbnailUrl: p.thumbnailUrl ?? null,
    topshotUrl: alldaySearchUrl(p.playerName),
  }));
  const missing: MissingPiece[] = (d.missing ?? []).map((m) => ({
    playId: String(m.playId ?? ""),
    playerName: m.playerName ?? "—",
    tier: (m.tier ?? "COMMON").toUpperCase(),
    lowestAsk: null,
    thumbnailUrl: m.thumbnailUrl ?? null,
    topshotUrl: alldaySearchUrl(m.playerName),
    fmv: m.fmvUsd ?? null,
  }));

  // A set missing pieces never costs $0 (unpriced plays summed as 0) → unknown.
  const cost = d.missingPlays > 0 && (d.estimatedCostToComplete ?? 0) <= 0 ? null : (d.estimatedCostToComplete ?? null);
  const set: SetProgress = {
    setId: d.setId,
    setName: d.setName,
    setTier: d.setTier ?? null,
    totalEditions: d.totalPlays,
    ownedCount: d.ownedPlays,
    missingCount: d.missingPlays,
    listedCount: 0,
    completionPct: completionPercent(d.ownedPlays, d.totalPlays),
    totalMissingCost: cost,
    lowestSingleAsk: null,
    bottleneckPrice: null,
    bottleneckPlayerName: null,
    tier: classifyTier(d),
    owned,
    missing,
    asksEnriched: false,
  };

  const out: SetsResponse = {
    wallet,
    resolvedAddress: wallet,
    totalSets: 1,
    completeSets: set.tier === "complete" ? 1 : 0,
    inProgressSets: set.ownedCount > 0 && set.completionPct < 100 ? 1 : 0,
    notStartedSets: set.ownedCount === 0 ? 1 : 0,
    sets: [set],
    generatedAt: new Date().toISOString(),
  };
  return NextResponse.json(out, {
    headers: { "Cache-Control": await cacheControl },
  });
}

export async function GET(req: NextRequest) {
  const input = req.nextUrl.searchParams.get("wallet")?.trim();
  if (!input) {
    return NextResponse.json({ error: "wallet param required" }, { status: 400 });
  }

  const setId = req.nextUrl.searchParams.get("set")?.trim();
  if (setId) {
    try {
      const gate = await resolveSetProgressWallet(input);
      if (!gate.ok) return gate.response;
      return await handleSetDetail(gate.wallet, setId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`[allday-set-progress] detail fatal: ${msg}`);
      return apiErrorResponse(err, "api/allday-set-progress");
    }
  }

  try {
    // 2026-11-14: a username / un-prefixed address used to reach the RPC raw and
    // match nothing — "0% of every set". See lib/sets/set-progress-wallet.ts.
    const gate = await resolveSetProgressWallet(input);
    if (!gate.ok) return gate.response;
    const wallet = gate.wallet;
    const cacheControl = setProgressCacheControl(wallet, "nfl_all_day", "public, s-maxage=120, stale-while-revalidate=300");
    const { data, error } = await boundedRead(supabaseAdmin.rpc("get_allday_set_progress", {
      p_wallet: wallet,
    }), "api/allday-set-progress/get_allday_set_progress");
    if (error) {
      console.log(`[allday-set-progress] rpc error: ${error.message}`);
      return apiErrorResponse(error, "api/allday-set-progress");
    }

    const rpc = (data ?? {}) as RpcResponse;
    const rpcSets = Array.isArray(rpc.sets) ? rpc.sets : [];
    // 2026-11-14: owning NOTHING has two meanings — an indexed wallet with no
    // pieces here (0% is true) or a wallet RPC never walked (0% is a claim).
    if (!rpcSets.some((s) => (s.ownedPlays ?? 0) > 0)) {
      const notScanned = await notScannedResponse(wallet);
      if (notScanned) return notScanned;
    }

    // 2026-11-10: an All Day set NAME is not a set. The catalogue holds one set per
    // (name, rarity, series) — 363 sets under 281 name+rarity pairs, "Base" five times,
    // "49ers Vintage" four — and the RPC returns the rarity but not the series, so the
    // tracker listed identical rows a collector could not tell apart. Read the series
    // beside it. FAIL-SOFT: a failed read leaves `series` undefined and the row simply
    // carries no series chip — smaller, never wrong.
    const seriesBySet = new Map<string, number>();
    try {
      const sr = await boundedRead(
        supabaseAdmin.from("sets").select("id, series").eq("collection_id", ALLDAY_COLLECTION_ID).order("id").limit(1000),
        "api/allday-set-progress/sets-series",
      );
      if (sr.error) console.log(`[allday-set-progress] series read: ${sr.error.message}`);
      for (const r of (sr.data ?? []) as Array<{ id: string; series: number | null }>) {
        if (typeof r.series === "number") seriesBySet.set(r.id, r.series);
      }
    } catch (e) {
      console.log(`[allday-set-progress] series read threw: ${e instanceof Error ? e.message : String(e)}`);
    }

    const sets: SetProgress[] = rpcSets.map((s) => {
      const missing: MissingPiece[] = (s.missingPreview ?? []).map((m, i) => ({
        playId: `${s.setId}:preview:${i}`,
        playerName: m.playerName ?? "—",
        tier: (m.tier ?? "COMMON").toUpperCase(),
        lowestAsk: null,
        thumbnailUrl: m.thumbnailUrl ?? null,
        topshotUrl: `https://nflallday.com/search?query=${encodeURIComponent(m.playerName ?? "")}`,
        fmv: m.fmvUsd ?? null,
      }));

      const tier = classifyTier(s);
      // A set missing pieces never costs $0 (unpriced plays summed as 0) → unknown.
      const cost = s.missingPlays > 0 && (s.estimatedCostToComplete ?? 0) <= 0 ? null : (s.estimatedCostToComplete ?? null);

      return {
        setId: s.setId,
        setName: s.setName,
        series: seriesBySet.get(s.setId) ?? null,
        setTier: s.setTier ?? null,
        totalEditions: s.totalPlays,
        ownedCount: s.ownedPlays,
        missingCount: s.missingPlays,
        listedCount: 0,
        completionPct: completionPercent(s.ownedPlays, s.totalPlays),
        totalMissingCost: cost,
        lowestSingleAsk: null,
        bottleneckPrice: null,
        bottleneckPlayerName: null,
        tier,
        owned: [],
        missing,
        asksEnriched: false,
      };
    });

    const completeSets = sets.filter((s) => s.tier === "complete").length;
    const inProgressSets = sets.filter((s) => s.ownedCount > 0 && s.completionPct < 100).length;
    const notStartedSets = sets.filter((s) => s.ownedCount === 0).length;

    const out: SetsResponse = {
      wallet: rpc.wallet ?? wallet,
      resolvedAddress: rpc.resolvedAddress ?? wallet,
      totalSets: sets.length,
      completeSets,
      inProgressSets,
      notStartedSets,
      sets,
      generatedAt: rpc.generatedAt ?? new Date().toISOString(),
    };

    return NextResponse.json(out, {
      headers: { "Cache-Control": await cacheControl },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.log(`[allday-set-progress] fatal: ${msg}`);
    return apiErrorResponse(err, "api/allday-set-progress");
  }
}
