// lib/allow-list/prewarm.ts
//
// Per-row prewarm orchestration shared by:
//   - app/api/admin/allow-list/prewarm-drain  (cron-triggered, batch)
//   - app/api/admin/allow-list/prewarm-now    (admin-triggered, single row)
//
// Responsibilities:
//   1. For each collection the user flagged, run the corresponding seeder
//      (currently only nba_top_shot has a real seeder; others are deferred).
//   2. Build a prewarm_summary jsonb keyed by collection.
//   3. Call allow_list_finish_prewarm with status complete | complete_partial
//      | failed.
//   4. If not failed, render and send the welcome email via Resend, then call
//      allow_list_mark_welcome_sent. On Resend error, also page Trevor on
//      Telegram.
//   5. After 3+ failed prewarm attempts, send a fallback "you're in but data
//      is loading" email and Telegram-alert Trevor.
//
// The function assumes the row has already been claimed (i.e.
// prewarm_status='in_progress'). The drain route claims via the
// allow_list_claim_prewarm RPC; the admin one-shot route stamps the row
// manually before calling in.

import { supabaseAdmin } from "@/lib/supabase"
import { fitTelegramText } from "@/lib/telegram-message"
import {
  buildWelcomeEmailHtml,
  buildWelcomeEmailSubject,
  buildWelcomeEmailText,
  type PrewarmCollectionMeta,
  type PrewarmStatusValue,
  type PrewarmSummary,
} from "@/lib/emails/welcome-email"
import { resolveTopShotUsername } from "@/lib/chains/flow/topshot-username-resolve"
import { REPLY_TO } from "@/lib/emails/sender-identity"

const TS_SEEDER_TIMEOUT_MS = 90_000
// Bound on the Telegram page itself. A page that hangs holds the row's lane
// open for the lambda's whole budget; Telegram answers in well under a second.
const TELEGRAM_TIMEOUT_MS = 10_000

// How long processSinglePrewarmRow will wait for the dispatched multicollection
// backfill to finish walking each flagged collection before giving up and
// marking the stragglers in_progress. Callers override via opts.pollBudgetMs —
// prewarm-drain divides its remaining maxDuration across the claimed batch so a
// 5-row burst can never blow the 300s lambda. A 320-moment wallet completes all
// 5 collections in ~95s; whales exceed any sane budget and are left to the
// hourly reconciler by design.
//
// 120s is sized off a real 2026-07-20 signup (320 moments across TS +
// All Day) dispatched 20:44:07Z and its last collection landed 20:45:40Z — 93s.
// A 60s budget would have timed that out and shown "Loading…" on a wallet that
// was in fact fully indexed, so the budget must clear the observed case with
// margin rather than sit under it.
const DEFAULT_POLL_BUDGET_MS = 120_000
const POLL_INTERVAL_MS = 3_000

const ALL_COLLECTIONS = [
  "nba_top_shot",
  "nfl_all_day",
  "laliga_golazos",
  "disney_pinnacle",
  "ufc_strike",
] as const

type CollectionKey = (typeof ALL_COLLECTIONS)[number]

const FROM_ADDRESS = "Rip Packs City <noreply@rippackscity.com>"

export interface AllowListRow {
  id: string
  email: string
  wallet_addr: string | null
  username: string | null
  collections: string[] | null
  prewarm_attempts: number | null
}

export interface ProcessOutcome {
  id: string
  email: string
  finish_status: "complete" | "complete_partial" | "failed"
  prewarm_summary: PrewarmSummary
  ts_error: string | null
  welcome_sent: boolean
  welcome_error: string | null
  attempts: number
  /**
   * Outcome of the operator page for this row: `"sent"` when Telegram
   * ACCEPTED it, `FAILED:<reason>` when it did not (non-2xx, throw, timeout,
   * env missing), `null` when no page was attempted. Recorded because until
   * 2026-09-18 the sender discarded the response, so a rejected page — the
   * #77 over-long-message class, a bad token, a 429 — was indistinguishable
   * from a delivered one anywhere this outcome is read.
   */
  telegram_page: string | null
}

interface SeedResult {
  status: PrewarmStatusValue
  error?: string | null
  found?: number
}

async function runTopShotSeeder(
  origin: string,
  walletAddr: string
): Promise<SeedResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TS_SEEDER_TIMEOUT_MS)
  try {
    const res = await fetch(`${origin}/api/wallet-search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input: walletAddr, collection: "nba-top-shot" }),
      signal: controller.signal,
    })
    if (!res.ok) {
      return {
        status: "failed",
        error: `wallet-search HTTP ${res.status}`,
      }
    }
    // wallet-search response shape: { summary: { totalMoments: number, ... }, ... }
    // Read totalMoments so the orchestrator can record a real count in
    // prewarm_summary._meta and the reconciler can distinguish a truly empty
    // wallet from a silent scan failure.
    // ⚠ An unreadable body leaves `found` UNSET, never 0 (2026-11-28): a 0 here
    // was persisted as `_meta.found: 0` — "scanned and empty" — which is the
    // exact conflation this count exists to prevent (known-issues, 11-02 sweep).
    let found: number | undefined
    try {
      const body = (await res.json().catch(() => null)) as {
        summary?: { totalMoments?: number }
      } | null
      const tm = body?.summary?.totalMoments
      if (typeof tm === "number" && Number.isFinite(tm)) found = tm
    } catch {
      // body parse failure is non-fatal — the seed ran; only its count is unknown.
    }
    return { status: "complete", found }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if ((err as { name?: string })?.name === "AbortError") {
      return { status: "failed", error: `wallet-search timed out after ${TS_SEEDER_TIMEOUT_MS}ms` }
    }
    return { status: "failed", error: `wallet-search threw: ${msg}` }
  } finally {
    clearTimeout(timer)
  }
}

// Early-access form lets users sign up with email + username only (no wallet
// address). Without a wallet, the seeder branch below would short-circuit
// every flagged collection to "deferred" and the user would land on an empty
// dashboard. Resolve the username to a Flow address up front so the rest of
// processSinglePrewarmRow has something to seed against. The same Top Shot
// username + Dapper SSO link governs all 4 marketplaces, so a single
// resolution covers every flagged collection.
async function resolveUsernameToWallet(
  row: AllowListRow,
  summary: PrewarmSummary
): Promise<void> {
  if (row.wallet_addr) return
  if (!row.username || !row.username.trim()) return

  let resolved
  try {
    resolved = await resolveTopShotUsername(row.username)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    summary.username_resolution_failure = `gql_error: ${msg.slice(0, 200)}`
    return
  }
  if (!resolved) {
    summary.username_resolution_failure = `not_found:${row.username}`
    return
  }

  const { error: updateErr } = await supabaseAdmin
    .from("allow_list")
    .update({ wallet_addr: resolved.walletAddress })
    .eq("id", row.id)
  if (updateErr) {
    summary.username_resolution_failure = `update_error: ${updateErr.message.slice(0, 200)}`
    return
  }
  row.wallet_addr = resolved.walletAddress
}

// Prewarm marks NBA Top Shot "complete" the moment /api/wallet-search returns
// 200, but that endpoint only proves the wallet resolves — it does NOT dispatch
// the real multicollection backfill (the thing that fills wallet_moments_cache)
// and it does NOT create the seeded_wallets row the hourly reconciler hard-
// requires (reconcile_allow_list_prewarm()'s missing_seeded_wallets_row guard).
// Without these two steps the user lands on an empty dashboard and the
// reconciler skips them forever. Do both here, once a wallet is known, so every
// future signup self-heals with no manual SQL.
//
// Each step is independently try/catch'd: neither may flip finishStatus to
// failed or block the welcome email. A dispatch failure is recorded on the
// summary (string key, ignored by the email renderer) so monitoring can see it.
async function dispatchBackfillAndSeedWallet(
  row: AllowListRow,
  origin: string,
  summary: PrewarmSummary
): Promise<void> {
  const walletAddr = row.wallet_addr
  if (!walletAddr) return

  // ── Step 1: fire the real multicollection backfill ──────────────────
  // The route ACKs in ~1s (dispatch phase; heavy Cadence walks run in after()),
  // so a short-timeout await is fine — we do NOT wait for completion. force/
  // skip_cached:false bypasses the skip-cached short-circuit so a partially-
  // warmed wallet still gets a full re-walk. This is what creates the
  // wallet_backfill_state rows the reconciler checks.
  try {
    const ingestToken = process.env.INGEST_SECRET_TOKEN
    if (!ingestToken) {
      summary.backfill_dispatch = "failed: INGEST_SECRET_TOKEN not set"
      console.log("[prewarm] backfill dispatch skipped — INGEST_SECRET_TOKEN missing")
    } else {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 15_000)
      try {
        const res = await fetch(
          `${origin}/api/wallet-backfill-multicollection?force=true`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${ingestToken}`,
            },
            body: JSON.stringify({ wallet: walletAddr, skip_cached: false }),
            signal: controller.signal,
          }
        )
        if (!res.ok) {
          summary.backfill_dispatch = `failed: HTTP ${res.status}`
          console.log(
            `[prewarm] backfill dispatch HTTP ${res.status} for wallet=${walletAddr}`
          )
        }
      } finally {
        clearTimeout(timer)
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    summary.backfill_dispatch = `failed: ${msg.slice(0, 200)}`
    console.log(`[prewarm] backfill dispatch threw for wallet=${walletAddr}: ${msg}`)
  }

  // ── Step 2: seed the wallet into the recurring-scan rotation ─────────
  // The reconciler's missing_seeded_wallets_row guard requires an active
  // seeded_wallets row keyed by wallet_address. UNIQUE is on username only
  // (a null username never conflicts), and wallet_address has no unique
  // constraint, so select-by-wallet first and insert only when absent. Treat a
  // username unique-key collision as already-seeded (swallow it).
  try {
    const { data: existing, error: selErr } = await supabaseAdmin
      .from("seeded_wallets")
      .select("id")
      .eq("wallet_address", walletAddr)
      .limit(1)
      .maybeSingle()
    if (selErr) {
      console.log(
        `[prewarm] seeded_wallets select failed for wallet=${walletAddr}: ${selErr.message}`
      )
      return
    }
    if (existing) return

    const { error: insErr } = await supabaseAdmin.from("seeded_wallets").insert({
      username: row.username ?? null,
      wallet_address: walletAddr,
      display_name: row.username ?? null,
      tags: ["early_access_signup"],
      priority: 1,
      is_active: true,
    })
    if (insErr) {
      // A username unique-key collision means the row already exists under that
      // username — treat as already-seeded, not an error.
      console.log(
        `[prewarm] seeded_wallets insert non-fatal for wallet=${walletAddr}: ${insErr.message}`
      )
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.log(`[prewarm] seeded_wallets upsert threw for wallet=${walletAddr}: ${msg}`)
  }
}

// ── Backfill completion polling ──────────────────────────────────────────
//
// dispatchBackfillAndSeedWallet fires /api/wallet-backfill-multicollection,
// which ACKs in ~1s and walks ALL FIVE collections in its own after(). Prewarm
// used to hardcode the four non-TopShot collections to "deferred" ("Coming
// soon" in the welcome email) because that hardcode predates the dispatch —
// so a user owning All Day moments was told All Day wasn't available yet, then
// the hourly reconciler quietly fixed the row up to an hour later.
//
// These helpers close that gap by watching the authoritative per-collection
// completion signal the backfill already writes: wallet_backfill_state, one row
// per (wallet, collection), stamped last_scanned_at + last_found_count when
// that collection's walk finishes.
//
// Staleness guard: those rows PERSIST across scans (a returning wallet already
// has all five). So "done" is never "a row exists" — it is "last_scanned_at
// CHANGED from the baseline captured before dispatch". Comparing against a
// baseline rather than an app-server timestamp also makes this immune to clock
// skew between the lambda and Postgres.

interface BackfillObservation {
  done: boolean
  found: number
}

async function loadCollectionIds(
  slugs: readonly string[]
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (slugs.length === 0) return out
  const { data, error } = await supabaseAdmin
    .from("collections")
    .select("id, slug")
    .in("slug", slugs as string[])
  if (error || !data) {
    console.log(
      `[prewarm] collections lookup failed: ${error?.message ?? "no rows"}`
    )
    return out
  }
  for (const r of data as { id: string; slug: string }[]) {
    if (r?.slug && r?.id) out.set(r.slug, r.id)
  }
  return out
}

// Map of collection_id → last_scanned_at for the wallet. Missing rows are
// simply absent from the map, which reads as "never scanned" downstream.
async function readBackfillState(
  walletAddr: string,
  collectionIds: string[]
): Promise<Map<string, { scannedAt: string | null; found: number }>> {
  const out = new Map<string, { scannedAt: string | null; found: number }>()
  if (collectionIds.length === 0) return out
  const { data, error } = await supabaseAdmin
    .from("wallet_backfill_state")
    .select("collection_id, last_scanned_at, last_found_count")
    .eq("wallet_address", walletAddr)
    .in("collection_id", collectionIds)
  if (error || !data) return out
  for (const r of data as {
    collection_id: string
    last_scanned_at: string | null
    last_found_count: number | null
  }[]) {
    out.set(r.collection_id, {
      scannedAt: r.last_scanned_at ?? null,
      found: typeof r.last_found_count === "number" ? r.last_found_count : 0,
    })
  }
  return out
}

// Poll until every requested collection has a FRESH wallet_backfill_state row
// (last_scanned_at differs from the pre-dispatch baseline) or the budget runs
// out. Returns one observation per slug; slugs still unfinished at the deadline
// come back done=false so the caller can mark them in_progress.
async function pollBackfillCompletion(
  walletAddr: string,
  slugToId: Map<string, string>,
  baseline: Map<string, { scannedAt: string | null; found: number }>,
  budgetMs: number
): Promise<Map<string, BackfillObservation>> {
  const result = new Map<string, BackfillObservation>()
  const ids = Array.from(slugToId.values())
  if (ids.length === 0 || budgetMs <= 0) return result

  const deadline = Date.now() + budgetMs
  while (true) {
    const current = await readBackfillState(walletAddr, ids)
    let allDone = true
    for (const [slug, id] of slugToId) {
      if (result.has(slug)) continue
      const now = current.get(id)
      const before = baseline.get(id)
      const isFresh =
        now !== undefined &&
        now.scannedAt !== null &&
        now.scannedAt !== (before?.scannedAt ?? null)
      if (isFresh) {
        result.set(slug, { done: true, found: now.found })
      } else {
        allDone = false
      }
    }
    if (allDone) break
    if (Date.now() + POLL_INTERVAL_MS >= deadline) break
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS))
  }

  for (const slug of slugToId.keys()) {
    if (!result.has(slug)) result.set(slug, { done: false, found: 0 })
  }
  return result
}

function flaggedSet(row: AllowListRow): Set<CollectionKey> {
  const out = new Set<CollectionKey>()
  for (const raw of row.collections ?? []) {
    if ((ALL_COLLECTIONS as readonly string[]).includes(raw)) {
      out.add(raw as CollectionKey)
    }
  }
  return out
}

// ⚠ Returns the DELIVERY outcome and never throws. Before 2026-09-18 this
// `await fetch(...)`ed and discarded the response (known-issues #77's recorded
// residual): a 400 "message is too long", a revoked token or a 429 all read
// as a delivered page, and only a thrown error was even logged. Now it is the
// same shape as sendViaResend below — the caller records what it returns.
async function sendTelegramAlert(text: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!token || !chatId) {
    console.log("[prewarm] telegram env missing — skip alert")
    return { ok: false, error: "telegram not_configured" }
  }
  // See lib/telegram-message.ts: Telegram REJECTS an over-long message rather
  // than truncating it, so an unbounded alert is a silent one.
  text = fitTelegramText(text)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS)
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    })
    if (!res.ok) {
      const body = await res.text().catch(() => "")
      const error = `telegram http_${res.status}: ${body.slice(0, 200)}`
      console.log(`[prewarm] telegram page FAILED: ${error}`)
      return { ok: false, error }
    }
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.log(`[prewarm] telegram page FAILED: threw: ${msg}`)
    return { ok: false, error: `telegram threw: ${msg}` }
  } finally {
    clearTimeout(timer)
  }
}

interface SendEmailArgs {
  to: string
  subject: string
  html: string
  text: string
}

async function sendViaResend(args: SendEmailArgs): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    return { ok: false, error: "RESEND_API_KEY is not set" }
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: FROM_ADDRESS,
        reply_to: REPLY_TO,
        to: args.to,
        subject: args.subject,
        html: args.html,
        text: args.text,
      }),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => "")
      return { ok: false, error: `Resend HTTP ${res.status}: ${body.slice(0, 300)}` }
    }
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { ok: false, error: `Resend threw: ${msg}` }
  }
}

// Prewarm can run multiple times for the same row (prewarm_attempts > 1 on
// retries), and the welcome branch below would re-send on every pass —
// banana_boat got the welcome email twice this way. Skip the send when a clean
// welcome has already gone out. A prior FAILED send leaves welcome_email_sent_at
// NULL (allow_list_mark_welcome_sent only stamps sent_at when p_error IS NULL),
// so failed sends still retry. One cheap read per prewarmed row.
async function welcomeAlreadySent(rowId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("allow_list")
    .select("welcome_email_sent_at, welcome_email_error")
    .eq("id", rowId)
    .maybeSingle()
  if (error || !data) return false
  const sentAt = (data as { welcome_email_sent_at?: string | null }).welcome_email_sent_at
  const sendErr = (data as { welcome_email_error?: string | null }).welcome_email_error
  return Boolean(sentAt) && !sendErr
}

async function sendWelcomeEmail(
  row: AllowListRow,
  prewarmSummary: PrewarmSummary
): Promise<{ ok: true } | { ok: false; error: string }> {
  const opts = {
    email: row.email,
    wallet_addr: row.wallet_addr,
    username: row.username,
    collections: row.collections,
    prewarm_summary: prewarmSummary,
  }
  return sendViaResend({
    to: row.email,
    subject: buildWelcomeEmailSubject(opts),
    html: buildWelcomeEmailHtml(opts),
    text: buildWelcomeEmailText(opts),
  })
}

async function sendFallbackLoadingEmail(
  row: AllowListRow,
  prewarmSummary: PrewarmSummary
): Promise<{ ok: true } | { ok: false; error: string }> {
  const opts = {
    email: row.email,
    wallet_addr: row.wallet_addr,
    username: row.username,
    collections: row.collections,
    prewarm_summary: prewarmSummary,
  }
  // Same HTML template — the badges already convey the in-progress state.
  // Subject is tweaked so Trevor can spot the fallback path in his outbox.
  const subject = "You're in at Rip Packs City — your data is still loading"
  return sendViaResend({
    to: row.email,
    subject,
    html: buildWelcomeEmailHtml(opts),
    text: buildWelcomeEmailText(opts),
  })
}

export async function processSinglePrewarmRow(
  row: AllowListRow,
  origin: string,
  opts?: { pollBudgetMs?: number }
): Promise<ProcessOutcome> {
  const flagged = flaggedSet(row)
  const summary: PrewarmSummary = {}
  const meta: Record<string, PrewarmCollectionMeta> = {}
  let tsError: string | null = null

  await resolveUsernameToWallet(row, summary)

  // nba_top_shot — has a fast synchronous seeder (wallet-search) that returns a
  // real count in seconds, so it still runs first and reports immediately.
  if (flagged.has("nba_top_shot")) {
    if (!row.wallet_addr) {
      summary.nba_top_shot = "deferred"
      meta.nba_top_shot = { scanned: false, found: 0 }
    } else {
      const r = await runTopShotSeeder(origin, row.wallet_addr)
      summary.nba_top_shot = r.status
      meta.nba_top_shot = {
        scanned: r.status === "complete",
        found: typeof r.found === "number" ? r.found : null,
      }
      if (r.status === "failed") tsError = r.error ?? "unknown seeder failure"
    }
  }

  // Collections other than Top Shot are covered by the multicollection backfill
  // dispatched just below — it walks all five. Capture the pre-dispatch
  // wallet_backfill_state so a returning wallet's stale rows can't be mistaken
  // for this run's completions.
  const pollSlugs = (
    ["nfl_all_day", "disney_pinnacle", "laliga_golazos", "ufc_strike"] as CollectionKey[]
  ).filter((k) => flagged.has(k))

  let slugToId = new Map<string, string>()
  let baseline = new Map<string, { scannedAt: string | null; found: number }>()
  if (row.wallet_addr && pollSlugs.length > 0) {
    slugToId = await loadCollectionIds(pollSlugs)
    if (slugToId.size > 0) {
      baseline = await readBackfillState(
        row.wallet_addr,
        Array.from(slugToId.values())
      )
    }
  }

  // Dispatch the real multicollection backfill + seed the wallet into the
  // recurring-scan rotation now that a wallet is known. Kept BEFORE
  // allow_list_finish_prewarm so any thrown error surfaces in attempts/
  // telemetry, but internally each step is try/catch'd so it can't flip
  // finishStatus to failed or block the welcome email.
  await dispatchBackfillAndSeedWallet(row, origin, summary)

  // Wait (bounded) for those walks to land so the summary — and therefore the
  // welcome email the user reads — reports what we actually found instead of a
  // blanket "Coming soon". Stragglers become in_progress ("Loading…"), never
  // deferred; the hourly reconciler promotes them to reconciled_* afterwards.
  if (pollSlugs.length > 0) {
    if (!row.wallet_addr || slugToId.size === 0) {
      for (const key of pollSlugs) {
        summary[key] = "deferred"
        meta[key] = { scanned: false, found: 0 }
      }
    } else {
      const observed = await pollBackfillCompletion(
        row.wallet_addr,
        slugToId,
        baseline,
        opts?.pollBudgetMs ?? DEFAULT_POLL_BUDGET_MS
      )
      for (const key of pollSlugs) {
        const o = observed.get(key)
        // A finished walk that found nothing is still a finished walk —
        // "complete" with found:0 is strictly more honest than "deferred", and
        // it stops the reconciler re-examining a settled collection.
        summary[key] = o?.done ? "complete" : "in_progress"
        meta[key] = { scanned: Boolean(o?.done), found: o?.found ?? 0 }
      }
    }
  }

  // Stash structured per-collection telemetry in a sibling key. The welcome
  // email renderer only iterates known collection labels, so `_meta` won't
  // surface to the user — it exists for the reconciler / monitoring to spot
  // silent failures (status='complete' but found=0 across the board).
  if (Object.keys(meta).length > 0) summary._meta = meta

  // Determine finish status.
  // - failed if the TS seeder errored out
  // - complete if every flagged collection completed
  // - complete_partial if anything was deferred (or nothing was flagged at all)
  const flaggedKeys = Array.from(flagged)
  const allComplete =
    flaggedKeys.length > 0 &&
    flaggedKeys.every((k) => summary[k] === "complete")
  const anyFailed = flaggedKeys.some((k) => summary[k] === "failed")

  let finishStatus: "complete" | "complete_partial" | "failed"
  if (anyFailed) {
    finishStatus = "failed"
  } else if (allComplete) {
    finishStatus = "complete"
  } else {
    finishStatus = "complete_partial"
  }

  const { error: finishErr } = await supabaseAdmin.rpc("allow_list_finish_prewarm", {
    p_id: row.id,
    p_status: finishStatus,
    p_summary: summary as unknown as Record<string, unknown>,
    p_error: tsError,
  })
  if (finishErr) {
    console.log(
      `[prewarm] finish_prewarm RPC failed for row=${row.id}: ${finishErr.message}`
    )
  }

  const attempts = (row.prewarm_attempts ?? 0) + 1

  // ── Welcome email branch ─────────────────────────────────────────────
  let welcomeSent = false
  let welcomeError: string | null = null
  let telegramPage: string | null = null

  // Dedupe across prewarm retries — see welcomeAlreadySent. Failed sends still
  // retry; the Telegram operational alerts below stay unconditional.
  const alreadyWelcomed = await welcomeAlreadySent(row.id)

  if (finishStatus !== "failed" && alreadyWelcomed) {
    welcomeSent = true
  } else if (finishStatus !== "failed") {
    const send = await sendWelcomeEmail(row, summary)
    if (send.ok) {
      welcomeSent = true
      const { error: markErr } = await supabaseAdmin.rpc("allow_list_mark_welcome_sent", {
        p_id: row.id,
        p_error: null,
      })
      if (markErr) {
        console.log(
          `[prewarm] mark_welcome_sent failed for row=${row.id}: ${markErr.message}`
        )
      }
    } else {
      welcomeError = send.error
      await supabaseAdmin.rpc("allow_list_mark_welcome_sent", {
        p_id: row.id,
        p_error: send.error,
      })
      const page = await sendTelegramAlert(
        [
          "⚠️ RPC welcome email FAILED",
          `Row: ${row.id}`,
          `Email: ${row.email}`,
          `Error: ${send.error}`,
        ].join("\n")
      )
      telegramPage = page.ok ? "sent" : `FAILED:${page.error}`
    }
  } else if (attempts >= 3) {
    // Failed three times in a row — switch to a "you're in, data still loading"
    // fallback email so the user isn't left in limbo, and page Trevor. Skip the
    // email send if a welcome (or a prior fallback) already went out cleanly;
    // the Telegram page below still fires every failing attempt.
    let fallbackEmailSent = false
    if (alreadyWelcomed) {
      // A welcome (or prior fallback) already went out — don't re-email.
      welcomeSent = true
      fallbackEmailSent = false
    } else {
      const send = await sendFallbackLoadingEmail(row, summary)
      if (send.ok) {
        welcomeSent = true
        fallbackEmailSent = true
        await supabaseAdmin.rpc("allow_list_mark_welcome_sent", {
          p_id: row.id,
          p_error: null,
        })
      } else {
        welcomeError = send.error
        await supabaseAdmin.rpc("allow_list_mark_welcome_sent", {
          p_id: row.id,
          p_error: send.error,
        })
      }
    }
    const page = await sendTelegramAlert(
      [
        "🚨 RPC prewarm failing repeatedly",
        `Row: ${row.id}`,
        `Email: ${row.email}`,
        `Wallet: ${row.wallet_addr ?? "(none)"}`,
        `Attempts: ${attempts}`,
        `Last error: ${tsError ?? "(unknown)"}`,
        `Sent fallback email: ${fallbackEmailSent ? "yes" : alreadyWelcomed ? "skipped (already sent)" : "no"}`,
      ].join("\n")
    )
    telegramPage = page.ok ? "sent" : `FAILED:${page.error}`
  }

  return {
    id: row.id,
    email: row.email,
    finish_status: finishStatus,
    prewarm_summary: summary,
    ts_error: tsError,
    welcome_sent: welcomeSent,
    welcome_error: welcomeError,
    attempts,
    telegram_page: telegramPage,
  }
}
