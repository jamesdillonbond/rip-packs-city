// app/api/ufc-set-progress/route.ts
//
// Thin wrapper around get_ufc_set_progress(wallet) SECDEF RPC.
// Returns the same shape as /api/sets so the existing sets page can render
// UFC Strike without UI changes.
//
// 2026-12-24: the RPC names every edition the collector lacks, cheapest live Aptos ask first
// (`missing`), and says whether the listings book is fresh (`asksCurrent`). So a set's cost is the
// sum of real asks, and:
//   - a piece nobody is selling is UNPRICED: the cost is a lower bound and `unpricedMissingCount` says so;
//   - a stale book prices nothing (cost null, tier "unpriced"), never an FMV sum passed off as a cost.

import { NextRequest, NextResponse } from "next/server";
import { resolveSetProgressWallet, notScannedResponse, setProgressCacheControl } from "@/lib/sets/set-progress-wallet";
import { supabaseAdmin } from "@/lib/supabase";
import { apiErrorResponse } from "@/lib/api-error";
import { boundedRead } from "@/lib/api/bounded-read";
import { editionHref } from "@/lib/entity-href";
import { proxyIpfsImageUrl } from "@/lib/ipfs-media";
import { isAptosAccountAddress, UFC_APTOS_NOT_INDEXED_COPY } from "@/lib/ufc-aptos";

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
  /** Missing pieces with no live ask. Above 0, totalMissingCost is a lower bound. */
  unpricedMissingCount: number;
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

interface RpcMissing {
  editionKey?: string | null;
  playerName?: string | null;
  tier?: string | null;
  fmvUsd?: number | null;
  /** The cheapest live single ask on Aptos, in dollars. Null: nobody is selling one. */
  lowAskUsd?: number | null;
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
  missing?: RpcMissing[] | null;
}

interface RpcResponse {
  wallet?: string | null;
  resolvedAddress?: string | null;
  totalSets?: number | null;
  completeSets?: number | null;
  inProgressSets?: number | null;
  notStartedSets?: number | null;
  sets?: RpcSet[] | null;
  /** The Aptos listings book was checked within 48 hours. */
  asksCurrent?: boolean | null;
  generatedAt?: string | null;
}

export async function GET(req: NextRequest) {
  const input = req.nextUrl.searchParams.get("wallet")?.trim();
  if (!input) {
    return NextResponse.json({ error: "wallet param required" }, { status: 400 });
  }

  try {
    // 2026-11-14: a username / un-prefixed address used to reach the RPC raw and
    // match nothing — "0% of every set". See lib/sets/set-progress-wallet.ts.
    // 2026-11-26: UFC Strike lives on Flow and Aptos. An Aptos account address is taken as
    // itself (get_ufc_set_progress counts ufc_aptos_holdings for it); the Flow gate would
    // read it as a username and answer "couldn't find a Flow wallet".
    const aptos = isAptosAccountAddress(input);
    let wallet: string;
    if (aptos) {
      wallet = input.toLowerCase();
    } else {
      const gate = await resolveSetProgressWallet(input);
      if (!gate.ok) return gate.response;
      wallet = gate.wallet;
    }
    const cacheControl = setProgressCacheControl(wallet, "ufc_strike", "public, s-maxage=120, stale-while-revalidate=300");
    const { data, error } = await boundedRead(supabaseAdmin.rpc("get_ufc_set_progress", {
      p_wallet: wallet,
    }), "api/ufc-set-progress/get_ufc_set_progress");
    if (error) {
      console.log(`[ufc-set-progress] rpc error: ${error.message}`);
      return apiErrorResponse(error, "api/ufc-set-progress");
    }

    const rpc = (data ?? {}) as RpcResponse;
    const rpcSets = Array.isArray(rpc.sets) ? rpc.sets : [];
    // 2026-11-14: owning NOTHING has two meanings — an indexed wallet with no
    // pieces here (0% is true) or a wallet RPC never walked (0% is a claim).
    if (!rpcSets.some((s) => (s.ownedPlays ?? 0) > 0)) {
      // RPC indexes Aptos holdings only for wallets it has walked, so owning nothing on an
      // Aptos address is not evidence of an empty wallet: say so, never "0% of every set".
      if (aptos) {
        return NextResponse.json(
          { error: UFC_APTOS_NOT_INDEXED_COPY, code: "wallet_not_indexed", retryable: false },
          { status: 409 },
        );
      }
      const notScanned = await notScannedResponse(wallet);
      if (notScanned) return notScanned;
    }

    const asksCurrent = rpc.asksCurrent === true;
    const sets: SetProgress[] = rpcSets.map((s) => {
      const missing: MissingPiece[] = (s.missing ?? []).map((m, i) => ({
        playId: m.editionKey ?? `${s.setId}:missing:${i}`,
        playerName: m.playerName ?? "—",
        tier: (m.tier ?? "FANDOM").toUpperCase(),
        lowestAsk: asksCurrent && m.lowAskUsd != null && m.lowAskUsd > 0 ? m.lowAskUsd : null,
        thumbnailUrl: proxyIpfsImageUrl(m.thumbnailUrl, 320),
        topshotUrl: m.editionKey ? editionHref("ufc", m.editionKey, m.editionKey) : "",
        fmv: m.fmvUsd ?? null,
      }));
      const asks = missing.flatMap((m) => (m.lowestAsk != null ? [m.lowestAsk] : []));
      const unpriced = Math.max(0, s.missingPlays - asks.length);
      // Cents, so 12 asks never sum to $3.5999999.
      const cost = asks.length ? Math.round(asks.reduce((sum, a) => sum + a, 0) * 100) / 100 : null;

      return {
        setId: s.setId,
        setName: s.setName,
        setTier: s.setTier ?? null,
        totalEditions: s.totalPlays,
        ownedCount: s.ownedPlays,
        missingCount: s.missingPlays,
        listedCount: asks.length,
        completionPct: completionPercent(s.ownedPlays, s.totalPlays),
        totalMissingCost: cost,
        unpricedMissingCount: unpriced,
        lowestSingleAsk: asks.length ? Math.min(...asks) : null,
        bottleneckPrice: null,
        bottleneckPlayerName: null,
        tier: classifySetTier({
          completionPct: s.completionPct,
          missingCount: s.missingPlays,
          estimatedCost: cost,
          allPriced: s.missingPlays > 0 && unpriced === 0,
          asksEnriched: asksCurrent,
        }),
        owned: [],
        missing,
        asksEnriched: asksCurrent,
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
    console.log(`[ufc-set-progress] fatal: ${msg}`);
    return apiErrorResponse(err, "api/ufc-set-progress");
  }
}
