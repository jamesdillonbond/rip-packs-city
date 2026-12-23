#!/usr/bin/env node
// scripts/candy-wallet-auto-review.mjs — review the Candy house-wallet candidates that are plainly collectors.
//
// 2026-12-23 (Cowork cloud; Trevor 11:29 AM PT "Yes do it all", the question being whether these reviews should
// be automated). The trust arm `candy_house_wallet_candidates` (breach at 1) flags any Candy wallet that gained
// 500+ census rows in 7 days with no market activity. Since 12-18 Candy has been minting customers' legacy cards
// into their Candy Wallets in batches, and each batch trips the arm: 15 wallets in four hand reviews (12-11,
// 12-19, 12-21/22, 12-23), every one the same finding from scripts/candy-wallet-origin-trace.mjs — Core CreateV2
// mints into the wallet, Candy's fee payer, nothing signed by the wallet, no transfers in. Each sat red for hours
// until a person ran the trace and wrote a migration.
//
// WHAT THIS DOES. For every current candidate it runs the same trace (48 transactions, twice the hand sample)
// and writes a `collector` row to `candy_wallet_reviews` ONLY when every condition of `autoVerdict` holds. The
// detector skips reviewed wallets, so its next run (7:49 AM / 7:49 PM PT) retires the row and the arm clears.
//
// WHAT IT NEVER DOES. It never writes `candy_house` and never touches `candy_holder_board_exclusions`: a wallet
// with any transfer in, any transaction it signed itself, another fee payer, an unreadable transaction or an
// incomplete listing is LEFT on the candidate list with its reasons printed, the arm stays red, and a person
// decides. A trace that could not run is a failed run (ok=false), never a verdict. Only wallets read from
// `candy_house_wallet_candidates` are ever written; `--wallets` is a dry run by construction.
//
// Usage:
//   node scripts/candy-wallet-auto-review.mjs --apply            judge the candidates, write the plain collectors
//   node scripts/candy-wallet-auto-review.mjs                    judge the candidates, write nothing
//   node scripts/candy-wallet-auto-review.mjs --wallets A B ...  judge these wallets, write nothing (controls)
// Needs NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY, except with --wallets.
// Caller: .github/workflows/candy-wallet-auto-review.yml (twice a day, after the detector).
// Revert: delete that workflow (the script then has no caller). A row it wrote is removed with
//   DELETE FROM public.candy_wallet_reviews WHERE wallet_address = '<wallet>' AND reviewed_by LIKE 'auto:%';

import { trace } from "./candy-wallet-origin-trace.mjs"

// Candy's fee payer on every migration mint traced so far (15 wallets; full address from GHA run 51396317108).
export const CANDY_MINT_FEE_PAYER = "2K9BZnuiNb5Vr1LRqXz6FUrJqu2P5CWviNUm3e1uF7UU"
export const RULE = "auto-collector-v1"
// Twice the hand sample: a wallet that is 90 % mints and 10 % transfers passes an even 24-transaction sample
// about 8 % of the time and a 48-transaction one about 0.6 %.
export const AUTO_SAMPLE = 48
// Fewer readable transactions than this is not enough to judge unattended.
export const MIN_SAMPLED = 20
// A batch is 1–9 wallets so far; more than this in one run is itself worth a person's look.
export const MAX_WALLETS = 12
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

const isCount = (v) => typeof v === "number" && Number.isInteger(v) && v >= 0

/**
 * The unattended verdict for one trace. `collector` only when EVERY condition holds; anything else returns
 * `auto: false` with the reasons, and the wallet stays flagged for a person. A missing or non-numeric field is a
 * reason, never a pass: every comparison is strict.
 */
export function autoVerdict(t, sample = AUTO_SAMPLE) {
  const why = []
  if (!t || typeof t !== "object") return { auto: false, why: ["no trace"] }
  if (t.error) return { auto: false, why: [`the trace failed: ${String(t.error).slice(0, 160)}`] }
  if (t.listing_complete !== true) why.push("the transaction listing is not complete")
  if (!isCount(t.signatures) || t.signatures < 1) why.push("no transactions were listed")
  if (!isCount(t.sampled) || !isCount(t.create_txs) || !isCount(t.transfer_txs) || !isCount(t.wallet_signed_txs) || !isCount(t.fetch_errors)) {
    why.push("the trace is missing a count")
    return { auto: false, why }
  }
  if (t.fetch_errors !== 0) why.push(`${t.fetch_errors} sampled transactions could not be read`)
  if (t.sampled < MIN_SAMPLED) why.push(`only ${t.sampled} transactions were read (need ${MIN_SAMPLED})`)
  if (isCount(t.signatures) && t.sampled !== Math.min(sample, t.signatures)) why.push(`read ${t.sampled} of the ${Math.min(sample, t.signatures)} sampled transactions`)
  if (t.transfer_txs !== 0) why.push(`${t.transfer_txs} of ${t.sampled} sampled transactions are transfers in`)
  if (t.wallet_signed_txs !== 0) why.push(`${t.wallet_signed_txs} of ${t.sampled} sampled transactions were signed by the wallet`)
  if (t.create_txs !== t.sampled) why.push(`${t.create_txs} of ${t.sampled} sampled transactions are mints into the wallet`)
  const payers = t.fee_payers && typeof t.fee_payers === "object" ? Object.entries(t.fee_payers) : []
  if (payers.length !== 1 || payers[0][0] !== CANDY_MINT_FEE_PAYER || payers[0][1] !== t.sampled) {
    why.push("the fee payer is not Candy's mint fee payer on every sampled transaction")
  }
  return why.length === 0 ? { auto: true, verdict: "collector", why: [] } : { auto: false, why }
}

/** The `candy_wallet_reviews` row for a wallet `autoVerdict` passed. Same evidence keys as the hand reviews. */
export function reviewRow(t, candidate, run) {
  return {
    wallet_address: t.wallet,
    verdict: "collector",
    reason:
      `Late Candy migration (first transaction ${t.first_pt} PT, span ${t.span_min} min): ${t.create_txs} of ${t.sampled} sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet, 0 transfers in — a customer's legacy cards minted to their Candy Wallet, not cards moved in from other owners. ` +
      `Reviewed automatically (rule ${RULE}); a wallet that fails any condition is left for a person.`,
    evidence: {
      rule: RULE,
      measured_at: run.measured_at,
      candidate_rows: candidate?.new_rows_7d ?? null,
      wmc_rows: candidate?.total_rows ?? null,
      chain_signatures: t.signatures,
      listing_complete: t.listing_complete,
      first_tx_pt: t.first_pt,
      span_min: t.span_min,
      sampled: t.sampled,
      create_v2: t.create_txs,
      transfer: t.transfer_txs,
      wallet_signed: t.wallet_signed_txs,
      fetch_errors: t.fetch_errors,
      fee_payer: `${CANDY_MINT_FEE_PAYER} (Candy)`,
      trace: `${run.source}, scripts/candy-wallet-auto-review.mjs`,
    },
    reviewed_by: `auto: candy-wallet-auto-review (${run.source})`,
  }
}

/**
 * What the run reports. `ok` is false when a wallet could not be traced, a write failed or the candidates could
 * not all be reached: each of those leaves a wallet without a judgement. A wallet left for a person is NOT a
 * failure (the trust arm is the alarm for it).
 */
export function summarize(outcomes, notReached = 0) {
  const n = (k) => outcomes.filter((o) => o.outcome === k).length
  const s = {
    candidates: outcomes.length + notReached,
    written: n("written"),
    would_write: n("would_write"),
    left_for_person: n("left_for_person"),
    already_reviewed: n("already_reviewed"),
    trace_errors: n("trace_error"),
    write_errors: n("write_error"),
    not_reached: notReached,
  }
  const problems = []
  if (s.trace_errors) problems.push(`${s.trace_errors} of ${s.candidates} candidates could not be traced`)
  if (s.write_errors) problems.push(`${s.write_errors} reviews failed to write`)
  if (s.not_reached) problems.push(`${s.not_reached} candidates not reached (limit ${MAX_WALLETS} a run)`)
  return { ...s, ok: problems.length === 0, error: problems.length ? problems.join("; ") : null }
}

/** `--wallets` makes the run a control: nothing is ever written for explicit wallets, whatever else is passed. */
export function parseArgs(args) {
  const wi = args.indexOf("--wallets")
  const explicit = wi >= 0 ? args.slice(wi + 1).filter((a) => !a.startsWith("--")) : null
  return { explicit, apply: args.includes("--apply") && explicit === null }
}

async function main() {
  const { explicit, apply: APPLY } = parseArgs(process.argv.slice(2))
  const t0 = Date.now()
  const source = process.env.GITHUB_RUN_ID ? `GHA run ${process.env.GITHUB_RUN_ID}` : "manual run"
  const run = { source, measured_at: new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }) }

  let db = null
  let candidates
  if (explicit !== null) {
    if (explicit.length === 0) { console.error("--wallets needs at least one address"); process.exit(2) }
    for (const w of explicit) if (!BASE58.test(w)) { console.error(`not a base58 address: ${w}`); process.exit(2) }
    candidates = explicit.map((w) => ({ wallet_address: w, new_rows_7d: null, total_rows: null }))
  } else {
    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) { console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required"); process.exit(2) }
    const { createClient } = await import("@supabase/supabase-js")
    db = createClient(url, key, { auth: { persistSession: false } })
    const { data, error } = await db
      .from("candy_house_wallet_candidates")
      .select("wallet_address,new_rows_7d,total_rows,first_seen")
      .order("wallet_address")
    // A failed read is not "no candidates": the run fails and writes nothing.
    if (error) throw new Error(`candidates read failed: ${error.message}`)
    candidates = data ?? []
  }

  const reached = candidates.slice(0, MAX_WALLETS)
  const notReached = candidates.length - reached.length

  // The candidate list is rewritten twice a day, so a wallet reviewed since the last rewrite is still on it.
  const reviewed = new Set()
  if (db && reached.length > 0) {
    const { data, error } = await db.from("candy_wallet_reviews").select("wallet_address").in("wallet_address", reached.map((c) => c.wallet_address))
    if (error) throw new Error(`reviews read failed: ${error.message}`)
    for (const r of data ?? []) reviewed.add(r.wallet_address)
  }

  const outcomes = []
  for (const c of reached) {
    const w = c.wallet_address
    if (reviewed.has(w)) { outcomes.push({ wallet: w, outcome: "already_reviewed" }); continue }
    let t
    try {
      t = await trace(w, AUTO_SAMPLE)
    } catch (e) {
      outcomes.push({ wallet: w, outcome: "trace_error", why: [e instanceof Error ? e.message.slice(0, 200) : String(e)] })
      continue
    }
    console.log(JSON.stringify(t))
    const v = autoVerdict(t)
    if (!v.auto) { outcomes.push({ wallet: w, outcome: "left_for_person", why: v.why }); continue }
    if (!APPLY) { outcomes.push({ wallet: w, outcome: "would_write" }); continue }
    const { error } = await db.from("candy_wallet_reviews").insert(reviewRow(t, c, run))
    if (!error) outcomes.push({ wallet: w, outcome: "written" })
    // 23505: another session reviewed it between the read above and this write. Theirs stands.
    else if (error.code === "23505") outcomes.push({ wallet: w, outcome: "already_reviewed" })
    else outcomes.push({ wallet: w, outcome: "write_error", why: [error.message.slice(0, 200)] })
  }

  const s = summarize(outcomes, notReached)
  console.log("\nwallet | outcome | why")
  for (const o of outcomes) console.log(`${o.wallet} | ${o.outcome} | ${(o.why ?? []).join("; ") || "-"}`)
  console.log(JSON.stringify({ ...s, apply: APPLY, seconds: Math.round((Date.now() - t0) / 1000) }))

  if (APPLY) {
    const { error } = await db.rpc("log_pipeline_run", {
      p_pipeline: "candy-wallet-auto-review", p_started_at: new Date(t0).toISOString(),
      p_rows_found: s.candidates, p_rows_written: s.written, p_rows_skipped: s.left_for_person + s.already_reviewed,
      p_ok: s.ok, p_error: s.error, p_collection_slug: "candy_mlb", p_cursor_before: null, p_cursor_after: null,
      p_extra: { ...s, rule: RULE, sample: AUTO_SAMPLE, source, outcomes },
    })
    if (error) { console.error(`log_pipeline_run failed: ${error.message}`); process.exit(1) }
  }
  if (!s.ok) { console.error(s.error); process.exit(1) }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  await main()
}
