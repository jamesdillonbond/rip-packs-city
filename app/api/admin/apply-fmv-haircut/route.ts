// app/api/admin/apply-fmv-haircut/route.ts
//
// POST — wraps the public.fmv_apply_thin_sale_haircut RPC.
//
// Modes:
//   ?mode=dry   → SELECT * FROM fmv_apply_thin_sale_haircut(p_collection_id, true)
//                 (preview, no writes)
//   ?mode=live  → SELECT * FROM fmv_apply_thin_sale_haircut(p_collection_id, false)
//                 (applies the haircut)
//
// Optional ?collection=topshot|allday|golazos|ufc|pinnacle resolves to the
// collection UUID; omit to scope across every collection (NULL).
//
// The RPC itself filters to LOW + ASK_ONLY confidence — HIGH/MEDIUM are
// untouched. Returns rows_examined / rows_haircut / total_dollars_removed.
//
// ⭐ IT IS SAFE TO RE-FIRE, AND THAT IS NOT OBVIOUS FROM THE WRITE — documented
// 2026-09-13 because the natural reading is the opposite one. The UPDATE is
// MULTIPLICATIVE (`fmv_usd = ROUND(fmv_usd * 0.85|0.75|0.65|0.55, 2)`) and there
// is no `haircut_applied` flag, no cursor and no time window, so a reader
// reasonably concludes that a second run compounds the discount — and then
// either refuses to give this lane a backstop or "fixes" the guard.
//
// The idempotence is carried by one clause in the RPC's WHERE:
//     AND ABS(fs.fmv_usd - fs.floor_price_usd) < 0.01
// A row only qualifies while its FMV still EQUALS its floor. Applying the
// haircut is exactly what breaks that equality, so the row excludes itself from
// every later run. ⚠ The `algo_version || '_haircut'` marker is a RECORD, not the
// guard — nothing reads it back.
//
// ⭐ MEASURED, not argued (2026-09-13, live): of 190,851 snapshot rows whose
// `algo_version` carries a haircut marker, **189,193 were haircut exactly once,
// 1,657 were haircut then `_p90clamp`ed by a later writer, and exactly ONE shows
// `_haircut_haircut`.** So the guard holds ~1 in 190k.
// ⚠ THE LEAK HAS A MECHANISM, so it is not noise: if some other writer later
// re-syncs `floor_price_usd` down to the already-haircut `fmv_usd`, the equality
// is restored and the row becomes eligible again. One row today; it would grow if
// floor re-sync ever became routine. `_haircut_haircut` is the query that finds it.
//
// ⛔ DO NOT add this to `dead-lane-backstop.yml` on the strength of "safe to
// re-fire". It is safe, but that backstop fires every 15 minutes and this RPC
// walks `DISTINCT ON (edition_id)` over `fmv_snapshots` — a table CLAUDE.md books
// at 13.9% of all instance disk reads. 96 no-op walks a day is a real cost for a
// lane that runs once. A daily lane needs a daily backstop with a ran-today gate.
//
// Auth: Bearer RPC_ADMIN_TOKEN (?token= retired) via verifyAdminRequest.

import { NextRequest, NextResponse, after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { verifyAdminRequest, adminUnauthorizedResponse } from "@/lib/admin-auth";
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat";
import { hasFloorPricedThinRows, HAIRCUT_PRECHECK_BOUND_MS } from "@/lib/fmv/haircut-precheck";
import { ownLookup } from "@/lib/safe-lookup";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

// ── LEG-START DEADLINE (2026-09-13) ─────────────────────────────────────────
// The 2026-09-12 15:35 PT tick was KILLED AT THE 300 s WALL: Vercel logged
// `Task timed out after 300 seconds`, no terminal pipeline_runs row was written
// (try/catch cannot catch a maxDuration kill), and the only instrument that
// noticed was the 30 h silence arm — a day later. The mechanism is the leg loop
// below: under saturation EACH leg can hold ~120 s before the Supabase gateway
// answers `upstream request timeout`, and two such legs plus the small ones
// exceed the wall before the terminal write runs.
//
// So a leg is not STARTED once the elapsed time passes this deadline. It is
// DERIVED from budgets this file already declares, not chosen: the wall, minus
// the ~120 s a single leg can take through the gateway, minus a reserve for the
// terminal log_pipeline_run. A leg that starts later than this is already
// doomed to outlive the wall, so skipping it cannot turn a working run into a
// failing one — it turns a SILENT kill into a LOGGED partial failure (ok=false,
// the skipped legs named in `extra.legs`), which is the honest shape. Same
// argument as lib/http/sweep-deadline.ts.
const WALL_MS = maxDuration * 1000;
const GATEWAY_LEG_MAX_MS = 120_000;
const TERMINAL_WRITE_RESERVE_MS = 30_000;
// Not exported: a Next.js route module may only export the route fields. The
// deadline test re-derives it from `maxDuration` and asserts it on the terminal
// row's error text, which is what a reader of pipeline_runs sees.
const LEG_START_DEADLINE_MS = WALL_MS - GATEWAY_LEG_MAX_MS - TERMINAL_WRITE_RESERVE_MS;

// Legs measured as the expensive ones; they run after every other leg (see
// HEAVY LEG RUNS LAST in the live branch), lowest rank first. `duration_ms` per leg in
// pipeline_runs.extra.legs is the instrument to revisit this list with.
//
// 2026-12-10: a rank, not a set, because there are now two. Panini's leg takes
// 37 to 125 s and examined 0 rows on each of the three days pipeline_runs keeps;
// on 12-10 it ran ahead of Top Shot by slug order, timed out at the gateway at
// 125 s, and the deadline then skipped ufc_strike and nba_top_shot. Top Shot is
// the leg that changes prices (4 to 6 a day). So Panini runs after it: when the
// deadline costs a leg, it costs the one that had nothing to do. The run still
// logs ok=false with the skipped leg named.
const HEAVY_LAST_RANK: Readonly<Record<string, number>> = { nba_top_shot: 1, panini_blockchain: 2 };
const heavyRank = (slug: string): number => ownLookup(HEAVY_LAST_RANK, slug) ?? 0;

// CLAUDE.md infra block — long-form vocabulary keyed by the short-form
// query-param tokens callers will pass.
const COLLECTION_UUID: Record<string, string> = {
  topshot: "95f28a17-224a-4025-96ad-adf8a4c63bfd",
  allday: "dee28451-5d62-409e-a1ad-a83f763ac070",
  golazos: "06248cc4-b85f-47cd-af67-1855d14acd75",
  ufc: "9b4824a8-736d-4a96-b450-8dcc0c46b023",
  pinnacle: "7dd9dd11-e8b6-45c4-ac99-71331f959714",
};

export async function POST(req: NextRequest) {
  if (!verifyAdminRequest(req)) return adminUnauthorizedResponse();

  const mode = (req.nextUrl.searchParams.get("mode") ?? "").toLowerCase();
  if (mode !== "dry" && mode !== "live") {
    return NextResponse.json(
      { error: "mode query param must be 'dry' or 'live'" },
      { status: 400 }
    );
  }

  const collectionParam = req.nextUrl.searchParams.get("collection");
  let collectionId: string | null = null;
  if (collectionParam) {
    const key = collectionParam.toLowerCase();
    // Own keys only: `"constructor" in obj` is true, and a function value
    // drops out of the RPC body, so p_collection_id fell to its NULL default
    // and a live run haircut EVERY collection (2026-10-10 audit).
    if (!Object.prototype.hasOwnProperty.call(COLLECTION_UUID, key)) {
      return NextResponse.json(
        {
          error: `unknown collection '${collectionParam}'. Valid: ${Object.keys(
            COLLECTION_UUID
          ).join(", ")}`,
        },
        { status: 400 }
      );
    }
    collectionId = COLLECTION_UUID[key];
  }

  // Dry-run is an interactive preview the operator reads — keep it synchronous
  // so the response carries rows_examined / rows_haircut / total_dollars_removed.
  if (mode === "dry") {
    const startedAt = Date.now();
    const { data, error } = await supabaseAdmin.rpc("fmv_apply_thin_sale_haircut", {
      p_collection_id: collectionId,
      p_dry_run: true,
    });
    if (error) {
      console.error(
        `[apply-fmv-haircut] mode=dry collection=${collectionParam ?? "all"} error: ${error.message}`
      );
      return NextResponse.json(
        { error: error.message, mode, collection: collectionParam ?? null },
        { status: 500 }
      );
    }
    const row = Array.isArray(data) && data.length > 0 ? data[0] : null;
    return NextResponse.json({
      mode,
      collection: collectionParam ?? null,
      rows_examined: row?.rows_examined ?? 0,
      rows_haircut: row?.rows_haircut ?? 0,
      total_dollars_removed: row?.total_dollars_removed ?? 0,
      duration_ms: Date.now() - startedAt,
    });
  }

  // Live mode is the daily cron (06:30 UTC) and can exceed cron-job.org's 30s
  // client cap. 202 + after(): auth + validation already ran synchronously; the
  // write + log_pipeline_run run in after() and pipeline_runs is the real signal.
  const startedAtIso = new Date().toISOString();
  after(async () => {
    const startedAt = Date.now();
    // Invocation heartbeat, FIRST statement of after(): a `maxDuration` kill runs
    // neither the success path nor the catch, so without this marker a killed
    // tick is indistinguishable from a cron that never fired — and this pipeline
    // is on `pipeline_cadence_watchlist`, so the two produce the same alert and
    // need opposite responses. The separate `-heartbeat` name is required: a
    // marker under the REAL name would refresh `last_run` every tick and silence
    // the silence arm on the outage it exposes. Pinned to startedAtIso so the
    // kill-correlation query (`npm run pipelines:kills`) matches it to the
    // terminal row within its ±5 s window.
    await writeInvocationHeartbeat({
      pipeline: "apply-fmv-haircut",
      startedAtMs: Date.parse(startedAtIso),
      extra: { mode, collection: collectionParam ?? null },
    });

    // ── PER-COLLECTION SPLIT (2026-08-16) ────────────────────────────────────
    // The un-scoped call (p_collection_id NULL = every collection in ONE
    // statement) failed 100% of its daily runs from at least 2026-08-14, each
    // at ~125.17s.
    //
    // ⚠ ATTRIBUTION CORRECTED — THE BOUND IS THE SUPABASE GATEWAY (~120s), NOT
    // Postgres `statement_timeout`. This comment used to read "the global
    // `statement_timeout` of 120s plus the documented overshoot under IO
    // throttle", which names the wrong mechanism and sends the next reader to
    // tune a clock that was never holding the rope. The two limits sit within
    // seconds of each other, so ⚠ THE DURATION CANNOT TELL THEM APART — only
    // the ERROR STRING can:
    //   `upstream request timeout`                     -> Supabase GATEWAY
    //   `canceling statement due to statement timeout` -> Postgres (SQLSTATE
    //                                                     57014)
    // What this route actually observes is the FORMER. It is also NOT this
    // route's maxDuration of 300s, and NOT the RPC's own declared
    // `statement_timeout=300s`, which is INERT (a function-level SET does not
    // bind the statements inside it; see the 195-function inert-timeout
    // population). So no clock available here can fix it: the lever is the WORK.
    //
    // ⚠ THE DIFFERENCE IS OPERATIONAL, not pedantic. Postgres CANCELS the
    // statement when `statement_timeout` fires; the gateway does NOT — it hangs
    // up on the client and the backend keeps going. So each failed nightly run
    // leaves ~100s of scan still burning after the failure has already been
    // recorded, which is IO this box is paying for and no instrument attributes.
    //
    // The cost is `SELECT DISTINCT ON (edition_id) * FROM fmv_snapshots` over
    // ~1.15M rows, whose collection filter is the non-sargable
    // `(p_collection_id IS NULL OR collection_id = p_collection_id)`. Splitting
    // by collection gives each leg its OWN 120s budget. Measured share of
    // fmv_snapshots: topshot 67.3%, allday 31.2%, golazos 0.9%, ufc 0.3%,
    // candy_mlb 0.2% — so the four small legs become trivial and finish, where
    // today a single over-budget statement discards all five.
    //
    // ⚠ This is output-identical to the un-scoped call, not a policy change:
    // the RPC, its haircut predicate and its confidence gate are untouched, and
    // the union of per-collection runs covers exactly the same rows. What DOES
    // change is that a failure is now PARTIAL — the collections that fit still
    // get their haircut instead of being discarded alongside the one that
    // didn't.
    //
    // ⚠ The list is derived from `collections`, NOT from COLLECTION_UUID above.
    // That map omits `candy_mlb` (2,815 live snapshots) and includes `pinnacle`
    // (ZERO — Pinnacle FMV lives in pinnacle_fmv_history, not fmv_snapshots), so
    // splitting on it would have silently dropped Candy from the haircut while
    // looking complete. A hardcoded member list is exactly what goes stale when
    // a collection is added.
    //
    // ⛔ MEASURED 2026-08-23: the Top Shot leg does NOT fit, and the estimate
    // above was wrong in both directions. In a genuinely quiet window
    // (io_wait 8 / active 9) the read half ALONE ran 101,425 ms and touched
    // 800,545 buffers (~6.25 GB) — walking 850,490 index entries down to
    // 19,667 editions to find FOURTEEN rows. This function runs that
    // DISTINCT ON twice (measurement CTE + the UPDATE ... FROM latest), so the
    // leg is ~200s of work. It has failed every run since the split.
    //
    // ⚠ The failure this leg records is the gateway one described at the top of
    // this block — `upstream request timeout`, NOT a Postgres cancellation. Do
    // not re-derive it from the ~125s number; that number is ambiguous.
    //
    // ⚠ Column projection is NOT the lever, tested rather than assumed: the
    // unnarrowed SELECT * timed out at 110s and an eight-column projection
    // still took 101.4s. The cost is the 850,490-entry walk.
    //
    // ⛔ Do NOT "fix" this by sourcing candidates from edition_fmv_current. It
    // is 771x cheaper (1,038 buffers / 363 ms) and LOSES 71% OF THE ROWS —
    // one statement, one MVCC snapshot, set difference: old 14 / new 4 /
    // in_old_not_new 10 / in_new_not_old 0. It stores stale copies of the very
    // columns the predicate tests, so it drops editions whose TRUE latest
    // snapshot qualifies. Zero false positives is what makes it dangerous.
    // Full write-up + the re-runnable refutation query:
    // docs/overnight/inbox/2026-08-24T0455Z-the-fmv-haircut-topshot-leg-costs-800k-buffers-and-the-obvious-fix-loses-71pct-of-it.md
    //
    // Severity is MEDIUM, not an accuracy breach: /api/fmv-recalc applies the
    // haircut inline per collection on every pass and this daily job is a
    // catch-up sweep. Verified while measuring — topshot_fmv_stale_hours 0.1
    // against a breach threshold of 6.
    let legs: Array<{ id: string | null; slug: string }>
    if (collectionId) {
      legs = [{ id: collectionId, slug: collectionParam ?? "unknown" }]
    } else {
      const { data: rows, error: listErr } = await (supabaseAdmin as any)
        .from("collections")
        .select("id, slug")
        .order("slug", { ascending: true })
      if (listErr || !Array.isArray(rows) || rows.length === 0) {
        // Fall back to the original single un-scoped call rather than skipping
        // the run: a failed catalogue read must not silently narrow the sweep.
        legs = [{ id: null, slug: "all" }]
      } else {
        legs = rows.map((r: { id: string; slug: string }) => ({ id: r.id, slug: r.slug }))
      }
    }
    // ── HEAVY LEG RUNS LAST (2026-11-19) ──────────────────────────────────────
    // The 11-19 14:35 PT tick: nba_top_shot (the ~800k-buffer leg, inbox
    // 2026-08-24T0455Z) ran 4th by slug order, held ~150 s, and the deadline
    // above then SKIPPED nfl_all_day, panini_blockchain and ufc_strike — three
    // cheap legs starved by one expensive one. Running the expensive leg LAST
    // means it is the only leg the deadline can ever cost; the cheap legs
    // always finish first. A stable sort, so the rest keep slug order.
    legs = [...legs].sort((a, b) => heavyRank(a.slug) - heavyRank(b.slug))

    const legResults: Array<{
      slug: string
      ok: boolean
      rows_examined: number
      rows_haircut: number
      dollars_removed: number
      error: string | null
      duration_ms: number | null
      skipped?: true
      /** The RPC was NOT called: a successful read found nothing it could examine. */
      not_applicable?: string
    }> = []

    for (const leg of legs) {
      // See LEG_START_DEADLINE_MS. Checked BEFORE the leg, never mid-leg: the
      // RPC is one statement and cannot be partially applied.
      const elapsedMs = Date.now() - startedAt
      if (elapsedMs > LEG_START_DEADLINE_MS) {
        // 2026-12-18: a leg past the deadline may still have NOTHING TO DO. The
        // precheck below answers that in one bounded read (≤ 5 s; Panini's leg
        // read 180 ms on 12-16), and the 12-17 and 12-18 runs logged ok=false
        // only because Panini, ranked last, was skipped before it could say so.
        // Asked only while the read plus the terminal-write reserve still fits
        // inside the wall; a successful zero records not_applicable (ok), and
        // anything else (rows to haircut, a failed or slow read) is the same
        // logged skip as before, never a pass.
        const precheckFits =
          leg.id !== null && elapsedMs + HAIRCUT_PRECHECK_BOUND_MS < WALL_MS - TERMINAL_WRITE_RESERVE_MS
        if (precheckFits) {
          const precheckStartedAt = Date.now()
          if ((await hasFloorPricedThinRows(supabaseAdmin, leg.id as string)) === false) {
            legResults.push({
              slug: leg.slug,
              ok: true,
              rows_examined: 0,
              rows_haircut: 0,
              dollars_removed: 0,
              error: null,
              duration_ms: Date.now() - precheckStartedAt,
              not_applicable: "no thin row with a floor price",
            })
            continue
          }
        }
        legResults.push({
          slug: leg.slug,
          ok: false,
          rows_examined: 0,
          rows_haircut: 0,
          dollars_removed: 0,
          error: `skipped: ${elapsedMs} ms elapsed exceeds the ${LEG_START_DEADLINE_MS} ms leg-start deadline (wall ${WALL_MS} ms); this leg did not run`,
          // NULL, not 0: the leg did not run, so it has no duration.
          duration_ms: null,
          skipped: true,
        })
        continue
      }
      // 2026-06-11: the haircut RPC previously sat OUTSIDE a try/catch, so a
      // THROW (pool timeout under saturation, not a returned error) rejected
      // the after() before any log_pipeline_run — a silent run while
      // cron-job.org acked green. Capture the thrown case alongside the
      // existing returned-error path. Per-leg now, so one bad leg cannot
      // discard the legs that already succeeded.
      const legStartedAt = Date.now()
      // 2026-12-11: ask the one-row-per-edition table first whether this
      // collection has ANY thin row with a floor price. Without one the RPC can
      // examine nothing, and it streams the collection's whole snapshot history
      // to find that out (Panini: 37 to 125 s a day for 0 rows). Only a read
      // that SUCCEEDED and counted zero skips the RPC; a failed or unreadable
      // count runs it, as before. See lib/fmv/haircut-precheck.ts.
      // A null id is the single all-collections leg (the registry read failed):
      // there is no one collection to ask about, so it always runs.
      if (leg.id !== null && (await hasFloorPricedThinRows(supabaseAdmin, leg.id)) === false) {
        legResults.push({
          slug: leg.slug,
          ok: true,
          rows_examined: 0,
          rows_haircut: 0,
          dollars_removed: 0,
          error: null,
          duration_ms: Date.now() - legStartedAt,
          not_applicable: "no thin row with a floor price",
        })
        continue
      }
      let legData: any = null
      let legError: { message: string } | null = null
      try {
        const res = await supabaseAdmin.rpc("fmv_apply_thin_sale_haircut", {
          p_collection_id: leg.id,
          p_dry_run: false,
        })
        legData = res.data
        legError = res.error
      } catch (e) {
        legError = { message: e instanceof Error ? e.message : String(e) }
      }

      const legRow = Array.isArray(legData) && legData.length > 0 ? legData[0] : null
      legResults.push({
        slug: leg.slug,
        ok: !legError,
        rows_examined: Number(legRow?.rows_examined ?? 0),
        rows_haircut: Number(legRow?.rows_haircut ?? 0),
        dollars_removed: Number(legRow?.total_dollars_removed ?? 0),
        error: legError?.message ?? null,
        duration_ms: Date.now() - legStartedAt,
      })
    }

    const failedLegs = legResults.filter((r) => !r.ok)
    const skippedLegs = legResults.filter((r) => r.skipped === true)
    // Every leg failing is the old whole-run failure and reports as one; a
    // partial failure must NOT read as success, because the un-run collections
    // did not get their haircut.
    const error: { message: string } | null =
      failedLegs.length === 0
        ? null
        : {
            message: `${failedLegs.length}/${legResults.length} legs failed: ${failedLegs
              .map((r) => `${r.slug}: ${r.error}`)
              .join(" | ")}`,
          }
    const data = [
      {
        rows_examined: legResults.reduce((s, r) => s + r.rows_examined, 0),
        rows_haircut: legResults.reduce((s, r) => s + r.rows_haircut, 0),
        total_dollars_removed: legResults.reduce((s, r) => s + r.dollars_removed, 0),
      },
    ]

    if (error) {
      console.error(
        `[apply-fmv-haircut] mode=live collection=${collectionParam ?? "all"} error: ${error.message}`
      );
      try {
        // ⚠ Report what the SURVIVING legs actually did, not 0. Hardcoding 0
        // here predates the split, when any failure meant the whole statement
        // rolled back and nothing was written. With per-collection legs a
        // failure is partial, and publishing 0 would understate real applied
        // haircuts — the mirror of the drain-fmv-cold-tail defect fixed the
        // same day, where a working pipeline reported nothing.
        const partialExamined = legResults.reduce((s, r) => s + r.rows_examined, 0)
        const partialHaircut = legResults.reduce((s, r) => s + r.rows_haircut, 0)
        await (supabaseAdmin as any).rpc("log_pipeline_run", {
          p_pipeline: "apply-fmv-haircut",
          p_started_at: startedAtIso,
          p_rows_found: partialExamined,
          p_rows_written: partialHaircut,
          p_rows_skipped: Math.max(0, partialExamined - partialHaircut),
          p_ok: false,
          p_error: error.message,
          p_collection_slug: collectionParam ?? null,
          p_cursor_before: null,
          p_cursor_after: null,
          p_extra: {
            mode,
            total_dollars_removed: legResults.reduce((s, r) => s + r.dollars_removed, 0),
            legs: legResults,
            legs_failed: failedLegs.length,
            // Skipped legs are a SUBSET of legs_failed (a leg that did not run
            // did not haircut anything). Counted separately so a reader can tell
            // "the RPC failed" from "we ran out of wall before reaching it".
            legs_skipped: skippedLegs.length,
            legs_total: legResults.length,
          },
        });
      } catch (logErr) {
        console.warn(
          `[apply-fmv-haircut] log_pipeline_run err: ${
            logErr instanceof Error ? logErr.message : String(logErr)
          }`
        );
      }
      return;
    }

    const row = Array.isArray(data) && data.length > 0 ? data[0] : null;
    const durationMs = Date.now() - startedAt;
    const rowsExamined = Number(row?.rows_examined ?? 0);
    const rowsHaircut = Number(row?.rows_haircut ?? 0);
    const totalDollarsRemoved = Number(row?.total_dollars_removed ?? 0);

    console.log(
      `[apply-fmv-haircut] mode=live collection=${collectionParam ?? "all"} examined=${rowsExamined} haircut=${rowsHaircut} dollars_removed=${totalDollarsRemoved} duration_ms=${durationMs}`
    );

    try {
      await (supabaseAdmin as any).rpc("log_pipeline_run", {
        p_pipeline: "apply-fmv-haircut",
        p_started_at: startedAtIso,
        p_rows_found: rowsExamined,
        p_rows_written: rowsHaircut,
        p_rows_skipped: Math.max(0, rowsExamined - rowsHaircut),
        p_ok: true,
        p_error: null,
        p_collection_slug: collectionParam ?? null,
        p_cursor_before: null,
        p_cursor_after: null,
        p_extra: {
          mode,
          total_dollars_removed: totalDollarsRemoved,
          legs: legResults,
          legs_failed: 0,
          legs_skipped: 0,
          legs_total: legResults.length,
        },
      });
    } catch (logErr) {
      console.warn(
        `[apply-fmv-haircut] log_pipeline_run err: ${
          logErr instanceof Error ? logErr.message : String(logErr)
        }`
      );
    }
  });

  return NextResponse.json(
    { ok: true, accepted: true, pipeline: "apply-fmv-haircut", mode, collection: collectionParam ?? null },
    { status: 202 }
  );
}
