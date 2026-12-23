import { createClient } from "@supabase/supabase-js"

const INGEST_SECRET_TOKEN = Deno.env.get("INGEST_SECRET_TOKEN")
if (!INGEST_SECRET_TOKEN) throw new Error("INGEST_SECRET_TOKEN env var is required")

const FLOW_REST = "https://rest-mainnet.onflow.org"
// 2026-05-07: bumped DEFAULT_BATCH_SIZE 25 → 100 to drain the ~30,900-row
// held-moment mapping backlog from ~116 days at the prior cadence down to
// ~1 week. Per-call latency is ~430ms (150ms sleep + ~280ms script), so
// 100 ids/run = ~43s of work — well under the 300s function ceiling.
// Cron-job.org schedule (every 2h → every 30m) is configured separately
// by Trevor; that lever is not in this file.
//
// 2026-12-23 (v12): THE BINDING LIMIT IS THE CALLER'S, NOT THE FUNCTION'S. cron-job.org cuts every call
// at 30 s and marks it failed; the 300 s ceiling above never mattered. While the queue re-offered the
// same 100 unresolvable sales (each answered in ~80 ms) a run took ~8 s. The 12-22 queue fix
// (pinnacle_get_unresolved_batch_v2, 6 h back-off) reached the trade leg, whose lookups resolve: runs
// went to 22-34 s, and 12 of the 50 executions from 8:11 PM to 12:46 AM PT read "Failed (timeout)" on
// the console while every one of them finished here and logged ok. Enough of those in a row and
// cron-job.org disables the entry. So: a smaller default batch, and a lookup budget that stops taking
// new Pins in time to write what was resolved and answer inside the cap.
// A Pin the budget skips was already recorded as attempted by the queue function, so it is offered
// again after the 6 h back-off: delayed, not lost. `extra.not_attempted` counts them.
const DEFAULT_BATCH_SIZE = 70
const INTER_CALL_DELAY_MS = 150
/** Stop starting lookups after this long; the writes after the loop need the rest of the 30 s. */
const LOOKUP_BUDGET_MS = 20_000
/** One lookup may run this far past the budget before it is cut (it then counts as failed). */
const LOOKUP_GRACE_MS = 3_000

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? Deno.env.get("NEXT_PUBLIC_SUPABASE_URL") ?? ""
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SERVICE_ROLE_KEY") ?? ""
const supabase = createClient(SUPABASE_URL, SERVICE_KEY)

// v8: fixed Cadence compile bug — init was referencing `rawTypeInfo` which is
// a local in main(), not a visible identifier inside the struct init scope.
// That caused every script to fail with Error Code 1101 (observed across 3
// v7 cron runs logged in pipeline_runs). Changed to reference the init param.
const RESOLVE_SCRIPT = `
import Pinnacle from 0xedf9df96c92f4595
import NonFungibleToken from 0x1d7e57aa55817448
import MetadataViews from 0x1d7e57aa55817448

access(all) struct Resolved {
    access(all) let nftID: UInt64
    access(all) let royaltyCode: String?
    access(all) let variant: String?
    access(all) let printing: UInt64?
    access(all) let setName: String?
    access(all) let editionKey: String?
    access(all) let rawRoyaltyCodeType: String?

    init(
        nftID: UInt64,
        royaltyCode: String?,
        variant: String?,
        printing: UInt64?,
        setName: String?,
        editionKey: String?,
        rawRoyaltyCodeType: String?
    ) {
        self.nftID = nftID
        self.royaltyCode = royaltyCode
        self.variant = variant
        self.printing = printing
        self.setName = setName
        self.editionKey = editionKey
        self.rawRoyaltyCodeType = rawRoyaltyCodeType
    }
}

access(all) fun main(nftID: UInt64, ownerAddress: Address): Resolved {
    let account = getAccount(ownerAddress)
    let collectionCap = account.capabilities.get<&{NonFungibleToken.Collection}>(Pinnacle.CollectionPublicPath)
    if !collectionCap.check() {
        return Resolved(nftID: nftID, royaltyCode: nil, variant: nil, printing: nil, setName: nil, editionKey: nil, rawRoyaltyCodeType: "no_capability")
    }
    let collection = collectionCap.borrow()!
    let nftRef = collection.borrowNFT(nftID)
    if nftRef == nil {
        return Resolved(nftID: nftID, royaltyCode: nil, variant: nil, printing: nil, setName: nil, editionKey: nil, rawRoyaltyCodeType: "borrow_nil")
    }
    let nft = nftRef!
    var royaltyCode: String? = nil
    var variant: String? = nil
    var printing: UInt64? = nil
    var setName: String? = nil
    var rawTypeInfo: String? = nil
    if let traits = MetadataViews.getTraits(nft) {
        for trait in traits.traits {
            if trait.name == "RoyaltyCodes" {
                rawTypeInfo = trait.value.getType().identifier
                if let arr = trait.value as? [String] {
                    if arr.length > 0 { royaltyCode = arr[0] }
                }
            } else if trait.name == "Variant" {
                if let v = trait.value as? String { variant = v }
            } else if trait.name == "Printing" {
                if let p = trait.value as? Int { printing = UInt64(p) }
                else if let p2 = trait.value as? UInt64 { printing = p2 }
                else if let p3 = trait.value as? Int32 { printing = UInt64(p3) }
                else if let p4 = trait.value as? UInt32 { printing = UInt64(p4) }
            } else if trait.name == "SetName" {
                if let s = trait.value as? String { setName = s }
            }
        }
    }
    var editionKey: String? = nil
    if royaltyCode != nil && variant != nil && printing != nil {
        editionKey = royaltyCode!.concat(":").concat(variant!).concat(":").concat(printing!.toString())
    }
    return Resolved(nftID: nftID, royaltyCode: royaltyCode, variant: variant, printing: printing, setName: setName, editionKey: editionKey, rawRoyaltyCodeType: rawTypeInfo)
}
`.trim()

function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)) }

interface Target { nft_id: string; owner: string; source: string }
interface ResolvedPair { nft_id: string; edition_key: string; owner: string }

// v10: switched from the sales-only `pinnacle_unresolved_with_owner` view to
// `pinnacle_get_unresolved_batch_v2`, which surfaces both sales-table NFTs
// (hint = last buyer) AND wmc-table NFTs (hint = current owner). The wmc
// branch was previously invisible to this resolver — 32k+ wmc moments had no
// path to edition resolution. Rows with NULL hint_address can't be resolved
// via Cadence (no on-chain account to query) and are filtered out here.
async function loadBatch(limit: number): Promise<{ targets: Target[]; rawCount: number; noHint: number }> {
  // deno-lint-ignore no-explicit-any
  const { data, error } = await (supabase as any).rpc("pinnacle_get_unresolved_batch_v2", { p_limit: limit })
  if (error) throw new Error(`load batch v2: ${error.message}`)
  const rows = (data ?? []) as Array<{ nft_id: string; source: string; hint_address: string | null }>
  let noHint = 0
  const targets: Target[] = []
  for (const r of rows) {
    if (!r.hint_address) { noHint++; continue }
    targets.push({ nft_id: r.nft_id, owner: r.hint_address, source: r.source })
  }
  return { targets, rawCount: rows.length, noHint }
}

function extractEditionKey(raw: unknown): string | null {
  const envelope = raw as { type?: string; value?: unknown }
  if (!envelope || typeof envelope !== "object") return null
  const structValue = envelope.value as { fields?: Array<{ name: string; value: unknown }> } | undefined
  const fields = structValue?.fields
  if (!Array.isArray(fields)) return null
  for (const f of fields) {
    if (f.name !== "editionKey") continue
    const outer = f.value as { type?: string; value?: unknown } | null
    if (!outer) return null
    if (outer.type === "Optional") {
      const inner = outer.value as { type?: string; value?: unknown } | null
      if (!inner) return null
      const v = inner.value
      return typeof v === "string" && v.length > 0 ? v : null
    }
    const v = outer.value
    return typeof v === "string" && v.length > 0 ? v : null
  }
  return null
}

async function logPipelineRun(args: { pipeline: string; startedAt: string; rowsFound?: number; rowsWritten?: number | null; rowsSkipped?: number; ok: boolean; error?: string | null; collectionSlug?: string | null; extra?: Record<string, unknown> }): Promise<void> {
  try {
    // deno-lint-ignore no-explicit-any
    const { error } = await (supabase as any).rpc("log_pipeline_run", {
      p_pipeline: args.pipeline, p_started_at: args.startedAt,
      // rows_written null = unknown (a failed write), never a 0
      p_rows_found: args.rowsFound ?? 0, p_rows_written: args.rowsWritten === undefined ? 0 : args.rowsWritten, p_rows_skipped: args.rowsSkipped ?? 0,
      p_ok: args.ok, p_error: args.error ?? null, p_collection_slug: args.collectionSlug ?? null,
      p_cursor_before: null, p_cursor_after: null, p_extra: args.extra ?? null,
    })
    // an rpc { error } is returned, not thrown: read it, or a lost run record is silent
    if (error) console.log(`[${args.pipeline}] log_pipeline_run err: ${error.message}`)
  } catch (e) { console.log(`[${args.pipeline}] log_pipeline_run err: ${e instanceof Error ? e.message : String(e)}`) }
}

async function resolveOne(nftId: string, owner: string, timeoutMs = 20000): Promise<string | null> {
  const body = { script: btoa(RESOLVE_SCRIPT), arguments: [btoa(JSON.stringify({ type: "UInt64", value: String(nftId) })), btoa(JSON.stringify({ type: "Address", value: owner }))] }
  const res = await fetch(`${FLOW_REST}/v1/scripts?block_height=sealed`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`script HTTP ${res.status}: ${text.slice(0, 300)}`)
  }
  const rawText = (await res.text()).trim().replace(/^"|"$/g, "")
  const decoded = JSON.parse(atob(rawText))
  return extractEditionKey(decoded)
}

Deno.serve(async (req: Request) => {
  const auth = req.headers.get("Authorization") ?? ""
  if (auth !== `Bearer ${INGEST_SECRET_TOKEN}`) return new Response("Unauthorized", { status: 401 })
  const url = new URL(req.url)
  const batchParam = Number(url.searchParams.get("batch") ?? DEFAULT_BATCH_SIZE)
  const batchSize = Math.max(1, Math.min(200, Number.isFinite(batchParam) ? batchParam : DEFAULT_BATCH_SIZE))
  const started = Date.now()
  const startedAtIso = new Date(started).toISOString()
  try {
    const { targets, rawCount, noHint } = await loadBatch(batchSize)
    if (targets.length === 0) {
      await logPipelineRun({ pipeline: "pinnacle-nft-resolver", startedAt: startedAtIso, ok: true, collectionSlug: "disney-pinnacle", extra: { message: "no unresolved", raw_count: rawCount, no_hint: noHint, elapsed_ms: Date.now() - started, resolver_version: 12 } })
      return new Response(JSON.stringify({ ok: true, message: "no unresolved", raw_count: rawCount, no_hint: noHint }), { headers: { "Content-Type": "application/json" } })
    }
    let queried = 0, nullEdition = 0, failed = 0
    const sourceCounts: Record<string, number> = {}
    const failures: Array<{ nft_id: string; reason: string }> = []
    const resolvedPairs: ResolvedPair[] = []
    let notAttempted = 0
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i]
      const spent = Date.now() - started
      if (spent > LOOKUP_BUDGET_MS) { notAttempted = targets.length - i; break }
      queried++
      sourceCounts[t.source] = (sourceCounts[t.source] ?? 0) + 1
      try {
        const editionKey = await resolveOne(t.nft_id, t.owner, Math.min(20000, LOOKUP_BUDGET_MS - spent + LOOKUP_GRACE_MS))
        if (editionKey == null) { nullEdition++; continue }
        resolvedPairs.push({ nft_id: t.nft_id, edition_key: editionKey, owner: t.owner })
      } catch (err) {
        failed++
        const reason = err instanceof Error ? err.message : String(err)
        failures.push({ nft_id: t.nft_id, reason: reason.slice(0, 200) })
      }
      await sleep(INTER_CALL_DELAY_MS)
    }
    let batchResult: Record<string, unknown> | null = null
    let batchErr: string | null = null
    if (resolvedPairs.length > 0) {
      const { data, error } = await supabase.rpc("pinnacle_upsert_nft_map_batch", { p_rows: resolvedPairs })
      if (error) batchErr = error.message
      else batchResult = data as Record<string, unknown>
    }
    let stubResult: Record<string, unknown> | null = null
    let stubErrMsg: string | null = null
    try {
      const { data: stub, error: stubErr } = await supabase.rpc("backfill_missing_pinnacle_editions")
      if (stubErr) stubErrMsg = stubErr.message
      else stubResult = stub as Record<string, unknown>
    } catch (e) { stubErrMsg = e instanceof Error ? e.message : String(e) }
    const { data: promoted, error: promoteErr } = await supabase.rpc("backfill_pinnacle_sale_editions")
    const elapsed = Date.now() - started
    const rowsWrittenEffective = typeof batchResult?.inserted === "number" ? (batchResult.inserted as number) + (typeof batchResult.updated === "number" ? (batchResult.updated as number) : 0) : 0
    // v11 (2026-12-22): ok is DERIVED, not hardcoded. Through v10 every run that reached here logged
    // ok:true, even with a failed map write (batch_upsert_err), a failed sale promotion (promote_err), a
    // swallowed stub-edition error, or every lookup throwing. 0 resolved with no error stays ok: the chain
    // answering "no edition" is an outcome, and the 6 h back-off in pinnacle_get_unresolved_batch_v2
    // (20261223002426) now stops the same Pins being re-offered every run.
    const runErrors = [
      batchErr ? `map write: ${batchErr}` : null,
      promoteErr ? `promote: ${promoteErr.message}` : null,
      stubErrMsg ? `stub editions: ${stubErrMsg}` : null,
      queried > 0 && failed === queried ? `every lookup failed (${failed}/${queried}; first: ${failures[0]?.reason ?? "?"})` : null,
    ].filter((x): x is string => x != null)
    const runOk = runErrors.length === 0
    const runError = runOk ? null : runErrors.join("; ").slice(0, 900)
    await logPipelineRun({
      pipeline: "pinnacle-nft-resolver", startedAt: startedAtIso,
      rowsFound: queried, rowsWritten: batchErr ? null : rowsWrittenEffective, rowsSkipped: nullEdition + failed,
      ok: runOk, error: runError, collectionSlug: "disney-pinnacle",
      extra: {
        resolver_version: 12, resolved_pairs_count: resolvedPairs.length,
        batch_upsert_result: batchResult, batch_upsert_err: batchErr,
        stub_editions_result: stubResult, stub_editions_err: stubErrMsg, null_edition: nullEdition,
        failed, failures: failures.slice(0, 10),
        promoted: promoted ?? null, promote_err: promoteErr ? promoteErr.message : null,
        raw_batch_count: rawCount, no_hint_skipped: noHint, source_counts: sourceCounts,
        elapsed_ms: elapsed, batch_size: batchSize,
        not_attempted: notAttempted, lookup_budget_ms: LOOKUP_BUDGET_MS,
      },
    })
    return new Response(JSON.stringify({ ok: runOk, error: runError, queried, resolved: resolvedPairs.length, nullEdition, failed, source_counts: sourceCounts, no_hint_skipped: noHint, not_attempted: notAttempted, batch_upsert: batchResult, stub_editions: stubResult, promoted: promoted ?? null, elapsed }), { status: runOk ? 200 : 500, headers: { "Content-Type": "application/json" } })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    await logPipelineRun({ pipeline: "pinnacle-nft-resolver", startedAt: startedAtIso, ok: false, error: msg, collectionSlug: "disney-pinnacle", extra: { elapsed_ms: Date.now() - started, resolver_version: 12 } })
    return new Response(JSON.stringify({ ok: false, error: msg }), { status: 500, headers: { "Content-Type": "application/json" } })
  }
})
