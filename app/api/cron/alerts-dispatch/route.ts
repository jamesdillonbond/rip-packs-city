// app/api/cron/alerts-dispatch/route.ts
//
// Dispatcher cron. Scans active deal subscriptions + triggered per-edition FMV
// alerts and enqueues alert_deliveries rows (deduped) for each linked+verified
// channel. The per-channel senders (alerts-send) then drain the outbox.
//
// Auth: Bearer ${INGEST_SECRET_TOKEN} or ${CRON_SECRET}.
// Cron-job.org: every ~15 min, off the :00 rush, www domain.

// 120s so the lambda outlives the deal-dispatch RPC's 90s statement_timeout
// (raised from 45s once the board grew a 3rd leg — NFL All Day — and the
// tmp_deal_pool materialization got heavier). Well under the 800s Pro cap.
export const maxDuration = 120;
export const dynamic = "force-dynamic";

import { bearerMatches } from "@/lib/auth/bearer-secret"
import { NextRequest, NextResponse, after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat";
import { dispatchDueDealAlerts, dispatchTriggeredFmvAlerts, dispatchWalletMoveAlerts, dispatchMflSquadAlerts, dispatchMflListingAlerts, getOwnerChannelTargets } from "@/lib/alerts";
import { runPackChaseDispatch, type PackChaseRunResult } from "@/lib/packs/chase-alerts";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
) as any;

const PIPELINE_NAME = "alerts-dispatch";

// dispatch_due_deal_alerts' verdict keys → the pipeline_runs.extra keys they
// are logged under. The `unconfirmed_*` names predate the pool sizes and are
// kept, since readers already key on them.
const DEAL_VERDICT_KEYS: ReadonlyArray<readonly [string, string]> = [
  ["subscriptions_scanned", "subscriptions_scanned"],
  ["serial_enqueued", "enqueued_serial"],
  ["deal_pool_size", "pool_deal"],
  ["price_pool_size", "pool_price"],
  ["serial_pool_size", "pool_serial"],
  ["deal_pool_unconfirmed", "unconfirmed_deal"],
  ["price_pool_unconfirmed", "unconfirmed_price"],
  ["serial_pool_unconfirmed", "unconfirmed_serial"],
  // audit_20261014: matches held back because the listing is the SAME one this
  // subscriber was already sent (notify_mode). Without it a quiet run after the
  // once-per-listing change reads as "nothing matched".
  ["suppressed_unchanged", "suppressed_unchanged"],
  // audit_20261114: pass 3 — exact-serial listings (a Top Shot serial window of <= 10 serials
  // matched against every NEW listing). Included in `enqueued`; logged on its own so the lane's
  // contribution is visible rather than folded into the deal total.
  ["exact_serial_enqueued", "enqueued_exact_serial"],
];

function authed(req: NextRequest): boolean {
  const auth = req.headers.get("authorization");
  return (
    bearerMatches(auth, "INGEST_SECRET_TOKEN", "CRON_SECRET")
  );
}

async function run(req: NextRequest) {
  if (!authed(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const startedAt = new Date().toISOString();

  after(async () => {
    const startedMs = Date.now();
    // Invocation heartbeat, written BEFORE the work and awaited (E5, 2026-10-13).
    // This pipeline's OUTPUT is user alerts, so a killed tick fails by
    // ENQUEUEING NOTHING -- unfalsifiable from outside without this marker.
    // Measured 72 h to 2026-10-13: max 12,315 ms of a 120,000 ms wall (10%),
    // every 10 minutes. The db argument is explicit: this route builds its OWN client.
    await writeInvocationHeartbeat(
      { pipeline: PIPELINE_NAME, startedAtMs: Date.parse(startedAt) },
      supabaseAdmin,
    );
    let ok = true;
    let errMsg: string | null = null;
    let enqueuedDeal = 0;
    let enqueuedFmv = 0;
    // FMV verdict keys, present only when the RPC answered (same rule as dealVerdict).
    let fmvVerdict: Record<string, number> | null = null;
    // Pack-chase leg (2026-11-02). Null until it ran — an absent leg is not zeros.
    let chase: PackChaseRunResult | null = null;
    // How many candidate rows the freshness gate held back this tick, and how
    // many were in each pool to begin with. Null until a successful deal
    // dispatch reports them — an absent count must not read as a measured zero
    // (audit_20260912).
    //
    // ⚠ THE POOL SIZES ARE THE DENOMINATOR, and without them `unconfirmed_serial: 0`
    // is ambiguous: `count(*) FILTER (WHERE NOT alertable)` over an EMPTY pool is
    // also 0. The RPC has always returned `*_pool_size`; this route dropped it, so
    // telling "the gate held nothing back" from "there was nothing to gate" took a
    // hand query against the board (inbox 2026-09-23T0155Z). A key the RPC did not
    // return is OMITTED, never defaulted to 0.
    let dealVerdict: Record<string, number | string> | null = null;

    try {
      const deal = await dispatchDueDealAlerts(1000);
      if ("error" in deal) {
        ok = false;
        errMsg = `deal: ${deal.error}`;
      } else {
        enqueuedDeal = deal.enqueued ?? 0;
        dealVerdict = {};
        for (const [from, to] of DEAL_VERDICT_KEYS) {
          const v = (deal as Record<string, unknown>)[from];
          if (typeof v === "number" && Number.isFinite(v)) dealVerdict[to] = v;
        }
        // The RPC's early return for "no active subscriptions" reports every pool
        // as 0 without building one. Carry its reason so those zeros are read as
        // NOT MEASURED rather than as empty pools.
        if (typeof deal.skipped === "string") dealVerdict.deal_skipped = deal.skipped;
      }
    } catch (e) {
      ok = false;
      errMsg = `deal threw: ${e instanceof Error ? e.message : String(e)}`;
    }

    try {
      const fmv = await dispatchTriggeredFmvAlerts(200);
      if ("error" in fmv) {
        ok = false;
        errMsg = `${errMsg ? errMsg + "; " : ""}fmv: ${fmv.error}`;
      } else {
        enqueuedFmv = fmv.enqueued ?? 0;
        fmvVerdict = {};
        // 2026-11-14: + `eligible` — the count the rotating scan chose from, so a
        // backlog (eligible > scanned) is visible in the run row.
        for (const k of ["scanned", "eligible", "suppressed_unchanged", "rearmed"] as const) {
          const v = (fmv as Record<string, unknown>)[k];
          if (typeof v === "number") fmvVerdict[`fmv_${k}`] = v;
        }
      }
    } catch (e) {
      ok = false;
      errMsg = `${errMsg ? errMsg + "; " : ""}fmv threw: ${e instanceof Error ? e.message : String(e)}`;
    }

    // Pack-chase watches (lib/packs/chase-alerts.ts): edge-triggered, enqueue-then-disarm.
    try {
      chase = await runPackChaseDispatch(supabaseAdmin, (owner) => getOwnerChannelTargets(owner));
      if (chase.enqueue_error || chase.state_error) {
        ok = false;
        errMsg = `${errMsg ? errMsg + "; " : ""}chase: ${chase.enqueue_error ?? chase.state_error}`;
      }
    } catch (e) {
      ok = false;
      errMsg = `${errMsg ? errMsg + "; " : ""}chase threw: ${e instanceof Error ? e.message : String(e)}`;
    }
    const enqueuedChase = chase?.deliveries_written ?? 0;

    // Whole-wallet alerts (2026-12-20). Null until the RPC answered — an absent
    // leg is not zeros (same rule as the verdicts above).
    let enqueuedWallet = 0;
    let walletVerdict: Record<string, number | boolean> | null = null;
    try {
      const wm = await dispatchWalletMoveAlerts(3);
      if ("error" in wm) {
        ok = false;
        errMsg = `${errMsg ? errMsg + "; " : ""}wallet: ${wm.error}`;
      } else {
        enqueuedWallet = wm.enqueued ?? 0;
        walletVerdict = {};
        for (const k of ["scanned", "eligible", "seeded", "quiet", "fired", "no_channel", "empty_wallet"] as const) {
          const v = (wm as Record<string, unknown>)[k];
          if (typeof v === "number" && Number.isFinite(v)) walletVerdict[`wallet_${k}`] = v;
        }
        if (typeof wm.stopped_early === "boolean") walletVerdict.wallet_stopped_early = wm.stopped_early;
      }
    } catch (e) {
      ok = false;
      errMsg = `${errMsg ? errMsg + "; " : ""}wallet threw: ${e instanceof Error ? e.message : String(e)}`;
    }

    // MFL squad alerts (2026-12-24). Same rule: a leg that did not answer carries no key.
    let enqueuedSquad = 0;
    let squadVerdict: Record<string, number | boolean | string> | null = null;
    try {
      const sq = await dispatchMflSquadAlerts(50);
      if ("error" in sq) {
        ok = false;
        errMsg = `${errMsg ? errMsg + "; " : ""}squad: ${sq.error}`;
      } else {
        enqueuedSquad = sq.enqueued ?? 0;
        squadVerdict = {};
        for (const k of ["scanned", "eligible", "quiet", "fired", "no_channel", "no_squad", "stale_squad"] as const) {
          const v = (sq as Record<string, unknown>)[k];
          if (typeof v === "number" && Number.isFinite(v)) squadVerdict[`squad_${k}`] = v;
        }
        if (typeof sq.stopped_early === "boolean") squadVerdict.squad_stopped_early = sq.stopped_early;
        // "settling": the morning's changes are under an hour old, so this tick looked at nobody.
        if (typeof sq.skipped === "string") squadVerdict.squad_skipped = sq.skipped;
      }
    } catch (e) {
      ok = false;
      errMsg = `${errMsg ? errMsg + "; " : ""}squad threw: ${e instanceof Error ? e.message : String(e)}`;
    }

    // MFL price alerts (2026-12-24). Same rule again.
    let enqueuedListing = 0;
    let listingVerdict: Record<string, number | boolean | string> | null = null;
    try {
      const li = await dispatchMflListingAlerts(100);
      if ("error" in li) {
        ok = false;
        errMsg = `${errMsg ? errMsg + "; " : ""}listing: ${li.error}`;
      } else {
        enqueuedListing = li.enqueued ?? 0;
        listingVerdict = {};
        for (const k of ["scanned", "eligible", "quiet", "fired", "no_channel"] as const) {
          const v = (li as Record<string, unknown>)[k];
          if (typeof v === "number" && Number.isFinite(v)) listingVerdict[`listing_${k}`] = v;
        }
        if (typeof li.stopped_early === "boolean") listingVerdict.listing_stopped_early = li.stopped_early;
        // "stale_listings": the last complete read of MFL's listings is over 30 hours old.
        if (typeof li.skipped === "string") listingVerdict.listing_skipped = li.skipped;
      }
    } catch (e) {
      ok = false;
      errMsg = `${errMsg ? errMsg + "; " : ""}listing threw: ${e instanceof Error ? e.message : String(e)}`;
    }

    try {
      // supabase-js RESOLVES with { error } rather than throwing, so an
      // un-destructured await dropped a failed log write without a trace.
      const { error: logError } = await supabaseAdmin.rpc("log_pipeline_run", {
        p_pipeline: PIPELINE_NAME,
        p_started_at: startedAt,
        p_rows_found: enqueuedDeal + enqueuedFmv + enqueuedChase + enqueuedWallet + enqueuedSquad + enqueuedListing,
        p_rows_written: enqueuedDeal + enqueuedFmv + enqueuedChase + enqueuedWallet + enqueuedSquad + enqueuedListing,
        p_rows_skipped: 0,
        p_ok: ok,
        p_error: errMsg,
        p_extra: {
          enqueued_deal: enqueuedDeal,
          enqueued_fmv: enqueuedFmv,
          // Spread, so a run that never got a verdict carries NO key rather than
          // zeroes that read as "nothing was suppressed".
          ...(dealVerdict ?? {}),
          ...(fmvVerdict ?? {}),
          ...(chase
            ? {
                chase_watches_scanned: chase.watches_scanned,
                chase_fired: chase.fired,
                chase_rearmed: chase.rearmed,
                chase_unknown: chase.unknown,
                chase_no_channel: chase.no_channel,
                enqueued_chase: chase.deliveries_written,
              }
            : {}),
          ...(walletVerdict ? { enqueued_wallet: enqueuedWallet, ...walletVerdict } : {}),
          ...(squadVerdict ? { enqueued_squad: enqueuedSquad, ...squadVerdict } : {}),
          ...(listingVerdict ? { enqueued_listing: enqueuedListing, ...listingVerdict } : {}),
          duration_ms: Date.now() - startedMs,
        },
      });
      if (logError) {
        console.error(`[${PIPELINE_NAME}] log_pipeline_run error: ${logError.message}`);
      }
    } catch (logErr) {
      console.log(
        `[${PIPELINE_NAME}] log_pipeline_run err: ${logErr instanceof Error ? logErr.message : String(logErr)}`
      );
    }
  });

  return NextResponse.json({ ok: true, accepted: true, pipeline: PIPELINE_NAME }, { status: 202 });
}

export async function GET(req: NextRequest) {
  return run(req);
}
export async function POST(req: NextRequest) {
  return run(req);
}
