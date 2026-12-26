import { emailBrandHeader } from "@/lib/emails/brand"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { NextRequest, NextResponse, after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { redactSecrets } from "@/lib/redact-secrets";
import { OPS_ALERT_EMAIL } from "@/lib/ops-alert";
import { isMarketClosed } from "@/lib/market-closed";
import { isSaturationError } from "@/lib/pipeline/saturation";
import { escapeTelegramHtml, fitTelegramMessage, fitTelegramText } from "@/lib/telegram-message";
import { summariseAlertDelivery } from "@/lib/sentinel/alert-delivery";
import { summariseZeroYield } from "@/lib/sentinel/zero-yield";
import { summariseBlindChecks, BLIND_CHECK_NAME, isBlind, isRefused } from "@/lib/sentinel/blind-checks";
import { rotateStarvedTail } from "@/lib/sentinel/tail-rotation";
import { summariseCadenceCollapse } from "@/lib/sentinel/cadence-collapse";
import { summariseWallKills } from "@/lib/sentinel/wall-kills";
import { summariseProbeCost } from "@/lib/sentinel/probe-cost";
import { summarisePgNet } from "@/lib/sentinel/pg-net";
import { summariseCronJobsFailing } from "@/lib/sentinel/cron-job-failing";
import { summariseCronMissedSlots } from "@/lib/sentinel/cron-missed-slot";
import { summariseTopShotAskOnlyAtSale } from "@/lib/sentinel/topshot-ask-only-at-sale";
import { summariseMaintenanceLoad } from "@/lib/sentinel/maintenance-load";
import { summariseContinuity, CONTINUITY_CHECK_NAME } from "@/lib/sentinel/continuity";
import {
  summariseCorrelatedTickLoss,
  CORRELATED_TICK_LOSS_CHECK_NAME,
  CORRELATED_TICK_LOSS_DEFAULT_WARN_AT,
} from "@/lib/sentinel/correlated-tick-loss";
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat";
import { createWallBudgetFetch, type WallBudgetClock } from "@/lib/sentinel/wall-budget";
import { currentSentinelClock, withSentinelClock } from "@/lib/sentinel/clock-store";
import { REPLY_TO } from "@/lib/emails/sender-identity";
import { errorKeepingCode } from "@/lib/error-keeping-code";

// Named once: the arm pushes it, the threshold/ack rows key on it, and the
// migration that seeds those rows quotes it verbatim. A typo here is a silently
// unconfigurable check.
const CADENCE_CHECK_NAME = "Cadence Collapse";
const WALL_KILLS_CHECK_NAME = "Wall Kills (24h)";
const PROBE_COST_CHECK_NAME = "Ops Probe Cost";
const PG_NET_CHECK_NAME = "pg_net Dispatch";
const MAINTENANCE_CHECK_NAME = "Maintenance Load";
const CRON_JOB_FAILING_CHECK_NAME = "pg_cron Job Failing Every Run";
const CRON_MISSED_SLOT_CHECK_NAME = "pg_cron Missed Slot";
const TOPSHOT_ASK_ONLY_AT_SALE_CHECK_NAME = "Top Shot Sales Against ASK_ONLY (6h)";
// The Sniper Feed arm's HTTP bound — see the comment at the fetch.
const SNIPER_FEED_FETCH_MS = 20_000;

// Explicit Vercel Function budget (GHA-triggered; some use after() fire-and-forget).
// Bumped 60 -> 180 on 2026-08-08: under pooler saturation the ~8 sequential
// health-check DB reads were blowing the 60s cap and 504ing ~88% of runs (7 of 8
// over an 8h window), so the sentinel was failing BLIND — no report, no digest,
// no alerting — most of the day. The GHA caller waits up to 5 min (timeout-minutes:
// 5) so 180s is safely inside it; Pro cap is 800s. A completing-but-slow sentinel
// beats a 504.
//
// ⚠ The follow-up this note used to prescribe — "drop the ingested_at seq-scan" —
// was HALF DONE on 2026-08-13, and the other half must not be done as written.
// Dropping the check would delete the only sales-ingest tripwire that reads the
// sales TABLE instead of pipeline_runs, and that independence is exactly what
// matters: a 403'd edge fn writes no pipeline_runs row at all. It is also not
// redundant with the per-collection arm, which keys on `sold_at` rather than
// `ingested_at`. What was actually done is a partition-key bound that prunes 6
// of 8 partitions on the healthy path (cost 212,454 -> 107,025), with the
// unbounded scan kept for the one case that needs it. See the check itself.
// Per-check timeouts landed 2026-09-13 as ONE wall budget on the client below,
// not forty-five per-arm edits — see lib/sentinel/wall-budget.ts.
export const maxDuration = 180;

// ── THE SENTINEL'S OWN WALL BUDGET ───────────────────────────────────────────
// Every read this route issues goes through a fetch that knows the clock. A
// saturated arm can no longer wait out a two-minute statement budget three
// times inside a 180 s wall: each request is bounded to
// min(SENTINEL_QUERY_CAP_MS, what the budget has left), and once the budget is
// spent the remaining arms are REFUSED before their request leaves the process,
// with a message their catch branches classify INCONCLUSIVE. The sweep then
// still reaches its terminal row, its delivery and its JSON — which a wall kill
// never does (16:48Z 2026-09-13: "Task timed out after 180 seconds", nothing
// written anywhere; p90 of the SURVIVING runs was already 153.6 s).
//
// ⚠ Derived, not chosen: the cap lets three consecutive worst-case arms fit the
// budget (3 × 45 s < 140 s); the reserve covers two 10 s delivery bounds plus a
// terminal write measured at up to 47 s under saturation. The test pins the
// inequality, so raising either without re-deriving reds the build.
// ⚠ The clock is PER INVOCATION (lib/sentinel/clock-store.ts), read on EVERY
// request from the async context of the sweep that issued it. It was module
// state for one afternoon, on the premise that sentinel invocations never
// overlap — and the redundant cron-job.org caller (register #79) overlapped the
// delayed GitHub tick by 50.8 s the same day. Two sweeps on one warm instance
// must each keep their own start and phase, or one runs into its wall and the
// other loses its budget; the store guarantees that, with nothing to clear.
export const SENTINEL_WALL_MS = maxDuration * 1000;
export const SENTINEL_RESERVE_MS = 40_000;
const SENTINEL_QUERY_CAP_MS = 45_000;

const supabase: any = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  {
    global: {
      fetch: createWallBudgetFetch({
        wallMs: SENTINEL_WALL_MS,
        reserveMs: SENTINEL_RESERVE_MS,
        perQueryCapMs: SENTINEL_QUERY_CAP_MS,
        clock: currentSentinelClock,
      }),
    },
  },
);

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || "";
const RESEND_API_KEY = process.env.RESEND_API_KEY || "";
// ⚠ Imported, not re-read from the env. This line used to be
// `process.env.ALERT_EMAIL || ""`, which made sendEmail() return
// `not_configured` on 18 of 18 runs while a sibling route with a fallback
// delivered fine. See OPS_ALERT_EMAIL in lib/ops-alert.ts.
const ALERT_EMAIL = OPS_ALERT_EMAIL;

interface HealthCheck {
  name: string;
  status: "ok" | "warn" | "critical";
  detail: string;
  value?: string | number;
  // ⚠ Set `didEvaluate: true` ONLY on a branch that successfully evaluated AND
  // QUOTES an upstream error string in its detail. The Measurement Blackout arm
  // detects blindness by CONDITION (it sniffs the detail for a saturation
  // signature), which cannot tell "my read failed" from "I successfully read
  // that something else's read failed" — measured over-counting on the 09-13
  // 02:46 and 03:31 PT sweeps. See lib/sentinel/blind-checks.ts.
  didEvaluate?: boolean;
}

// A DB statement timeout, connection-pool exhaustion, or fetch abort under DB
// saturation is NOT data loss — it's the DB being slow. A check whose QUERY
// fails this way is INCONCLUSIVE, so it should warn ("db saturated"), not page
// CRITICAL (the 2026-06-10 12:44Z Telegram CRITICAL was 4 parts timeout noise,
// 0 parts data loss). Genuine threshold breaches (zero sales, stale FMV) still
// evaluate normally and stay CRITICAL.
// The text a check quotes for a failed read. supabase-js surfaces a request
// that was aborted or dropped under load as { message: "" }, and thirteen arms
// interpolate that message directly — so a sweep under saturation printed
// "Query error: " with nothing after it (09:51 and 11:41 PT, 2026-09-13), a
// detail that reads like a truncated line rather than a stated condition. The
// classification (isSaturationError treats empty as inconclusive) was already
// right; the sentence was not.
function errorText(msg: string | undefined | null): string {
  const m = String(msg ?? "").trim();
  return m.length > 0
    ? m
    : "(empty error message — supabase-js reports a request aborted or dropped under load as an empty error; the read did not complete)";
}

// ⭐ ONE IMPLEMENTATION, shared with lib/pipeline/upstream-breaker.ts and
// app/api/admin/analytics-smoke — this route used to carry a BYTE-IDENTICAL
// private copy of the classifier (found 2026-09-18). Two copies of a predicate
// that decides warn-vs-page is the copy-paste drift this repo keeps paying for:
// widening one leaves the other narrow, and only the lib copy had a test.
const INCONCLUSIVE = "INCONCLUSIVE (db saturated) — ";

// ⭐ ONE renderer for a THROWN error, used by every catch branch below. Before
// 2026-09-18, sixteen of the twenty-four catch branches emitted a bare
// `Exception: ${e.message}` with no classification, while eight prefixed
// INCONCLUSIVE via the same classifier the `if (error)` paths use — so an arm
// killed by the very same statement timeout was countable in one branch and
// invisible in the next (the 09-13 filing "the marker an observer would count
// is not applied uniformly", measured as 3 counted of 4 blind). The gap was
// papered over by `lib/sentinel/blind-checks.ts` sniffing the detail with its
// OWN regex, which has the gateway-522 gap the shared classifier closed on
// 2026-09-18 and which — by that file's own admission — cannot tell a failed
// read from a successful read of someone else's failure. The fix is for the
// arm to DECLARE its condition, not for the sniffer to guess it.
//
// ⚠ Classification only — never status. A branch that pages CRITICAL on a
// non-saturation exception keeps computing `sat` for its status; this decides
// what the DETAIL says, so blindness is countable by one marker everywhere.
function exceptionDetail(e: unknown): string {
  const raw = (e as { message?: unknown } | null | undefined)?.message;
  const msg =
    typeof raw === "string" ? raw : typeof e === "string" ? e : raw == null ? "" : String(raw);
  return `${isSaturationError(msg) ? INCONCLUSIVE : ""}Exception: ${errorText(msg)}`;
}

// Returns true only when the channel actually accepted the message, so the
// report's `notifications` list reflects real delivery — a dead token or a
// non-2xx must NOT show up as "telegram"/"email" notified (silent-alert-failure
// guard).
// ── WHY A REASON AND NOT A BOOLEAN (2026-08-30) ───────────────────────────
// Observed live: run 33283636751 reported `"notifications":["telegram-FAILED"]`
// on a CRITICAL sweep — the sentinel correctly detected three dead Top Shot
// GraphQL pipelines and could not tell anyone, and WHY went to console.error
// only. From outside, a revoked token, a non-2xx and a thrown fetch were
// indistinguishable. That is CLAUDE.md's alert sub-class exactly: an alert's
// output is silence, so its error is unfalsifiable.
//
// ⚠ The `not_configured` case is now REPORTED rather than skipped. It used to
// sit behind an `if (TOKEN && CHAT_ID)` guard at the call site, so an
// unconfigured channel produced NO entry at all — absence, which reads
// identically to "no notification was needed".
//
// 🚨 Every reason goes through `redactSecrets`, and that is load-bearing rather
// than decorative: the Telegram bot token is IN THE URL PATH, so a thrown fetch
// quoting the URL would write a live credential into `pipeline_runs.extra` and
// into this route's JSON response.
type Delivery = { ok: true } | { ok: false; reason: string };

// Per-channel delivery bound. Sized off the UPSTREAM (a small JSON POST to
// Telegram / Resend, both of which answer in well under a second when healthy),
// never off maxDuration — the guard in
// __tests__/unbounded-fetch-in-after-routes-ratchet.test.ts says so explicitly,
// and sizing off the budget would just reproduce the hang one level down.
// 10s is ~an order of magnitude above the healthy band, so it can only fire on
// a genuinely wedged connection, and both channels plus the sweep still fit the
// 180s budget with room to spare.
export const DELIVERY_TIMEOUT_MS = 10_000;

// Bounds on the per-check detail persisted into `pipeline_runs.extra.findings`
// (see the comment at the log_pipeline_run call). Sized so a worst-case run —
// every check non-ok — stays a few KB: this row is joined by the alert views on
// every tick, so it must not grow with the size of an incident.
const SENTINEL_MAX_FINDINGS = 25;
const SENTINEL_DETAIL_CHARS = 400;

/**
 * The non-ok checks, with their DETAIL, shaped for `pipeline_runs.extra.findings`.
 *
 * ⚠ EXPORTED AND PURE ON PURPOSE. Inlined at the call site, the two caps were
 * untestable through the route: no fixture produces a 400-character detail, so an
 * assertion on the cap passed whether or not the cap existed — measured, by
 * deleting `.slice()` and watching the suite stay green. A guard that cannot fail
 * is not a guard, and the caps are the part protecting a row the alert views join
 * on every tick.
 */
/**
 * Clamp a detail to `max` characters KEEPING BOTH ENDS.
 *
 * 🚨 A HEAD-ONLY `.slice(0, max)` LOSES THE FINDING AND KEEPS THE ANNOTATION,
 * and that is not hypothetical — it is what the most severe pages were doing.
 * `[ACKNOWLEDGED until …]`, `[ACK EXPIRED …]` and `[check disabled via config]`
 * are all PREFIXES, and the ack's `reason` is operator-supplied free text with
 * no length bound. Measured 2026-09-19 over 48 h: `Cadence Collapse` drove 15 of
 * the 22 CRITICAL pages, and on every one of those 15 its detail was exactly 400
 * chars of expired-ack prose that ends mid-word — **the arm's own measurement was
 * not in the page at all.** The reader was told, at CRITICAL, only why a
 * DIFFERENT and already-recovered condition had once been acceptable.
 * `Detector Health (GitHub Actions)` (53/53 runs) and `Measurement Blackout`
 * (22/22) were pinned at the cap the same way.
 *
 * ⚠ So the tail is the part that must survive: annotations are prepended, the
 * measurement is appended. The head is kept too, because losing WHICH ack is in
 * force would trade one silent omission for another.
 *
 * ⚠ Output length still equals `max` exactly — the cap is load-bearing (this row
 * is joined by the alert views on every tick) and this does not relax it.
 */
export function clampSentinelDetail(s: string, max: number): string {
  if (s.length <= max) return s
  const marker = " …[cut]… "
  if (max <= marker.length) return s.slice(0, max)
  const keepTail = Math.floor((max - marker.length) * 0.45)
  const keepHead = max - marker.length - keepTail
  return s.slice(0, keepHead) + marker + s.slice(s.length - keepTail)
}

/**
 * ⭐ `blind` and `refused` ARE PERSISTED BECAUSE THE REPORT COULD NOT OTHERWISE BE
 * REPRODUCED FROM ITS OWN RECORD.
 *
 * `isBlind()` takes a `didEvaluate` override, and that override existed ONLY in
 * memory: it is consulted while the sweep runs and then dropped here, so the row
 * in `pipeline_runs` kept the detail text and threw away the one field that says
 * how to read it. An auditor re-deriving blindness from `extra.findings` has no
 * choice but to re-run the SATURATION signature — which is exactly the heuristic
 * `didEvaluate` exists to correct, and it disagrees in the direction that
 * over-counts.
 *
 * Measured 2026-09-19 over the 83 sweeps then in retention: re-deriving from the
 * stored text scored `Trust Health` blind on 38 of 83 sweeps and
 * `Pipeline Success Coverage` on 24 — both arms that had evaluated fine and were
 * quoting somebody else's timeout, which is the precise over-count
 * lib/sentinel/blind-checks.ts documents. `refused` re-derives correctly (only
 * the wall budget can refuse an arm, so that string cannot be inherited), and it
 * is persisted alongside anyway so the two never have to be told apart by regex.
 *
 * ⚠ BOTH ARE COMPUTED FROM THE RAW DETAIL, BEFORE THE CLAMP. The saturation
 * signature can sit anywhere in the string and `clampSentinelDetail` removes the
 * middle, so classifying the clamped text would silently lose long details —
 * the annotation-prefix case that clamp exists for is the same shape.
 */
export function buildSentinelFindings(
  checks: Array<{ name: string; status: string; detail?: string; didEvaluate?: boolean }>,
  maxFindings: number = SENTINEL_MAX_FINDINGS,
  detailChars: number = SENTINEL_DETAIL_CHARS,
): Array<{ name: string; status: string; detail: string; blind: boolean; refused: boolean }> {
  return checks
    .filter((c) => c.status !== "ok")
    .slice(0, maxFindings)
    .map((c) => {
      const raw = String(c.detail ?? "");
      return {
        name: c.name,
        status: c.status,
        detail: clampSentinelDetail(redactSecrets(raw), detailChars),
        blind: isBlind(raw, c.didEvaluate),
        refused: isRefused(raw),
      };
    });
}

// How many changed arm names the header will list before it stops naming them.
// The header is never dropped by `fitTelegramMessage`, so an unbounded list here
// would eat the budget the per-check lines need.
const SENTINEL_MAX_DELTA_NAMES = 6;

/**
 * What the previous sentinel run found, or why that is unknown.
 *
 * ⚠ THE `ok: false` ARM IS THE WHOLE POINT. A failed read of the previous run
 * must render as "unavailable", never as "no change" — "no change" is a claim
 * about the fleet, and publishing it out of a failed read is this repo's most
 * productive defect class, committed inside an alarm.
 */
export type SentinelPrevious =
  // `critical` + `status` feed the EMAIL rule (sentinelShouldEmail). Optional so
  // a hand-built previous without them reads as "unknown", never as "was clear".
  | { ok: true; names: string[]; at: string | null; critical?: string[]; status?: SentinelOverallStatus }
  // `at` is present when a previous sweep row WAS read but its names were not
  // usable: the delta is unavailable, the gap is still measurable (R77).
  | { ok: false; reason: string; at?: string | null };

// The previous-sweep read is the ONE terminal-phase request that runs before
// delivery, so its bound is part of the delivery guarantee: with the checks
// budget spent (wall − reserve), this read plus both delivery bounds plus the
// terminal margin must still fit the wall. `__tests__/sentinel-delivery-survives-a-hung-database.test.ts`
// pins that inequality from the exported constants.
export const PREVIOUS_SWEEP_READ_MS = 8_000;

/**
 * What the previous sweep found — answered within `timeoutMs` or reported as
 * UNAVAILABLE. Never waits longer: a hung database must cost the header its
 * delta line, never cost the alarm its delivery (R77). Exported so the bound is
 * testable without driving the whole sweep.
 */
export async function readPreviousSweep(
  client: any,
  nowIso: string,
  timeoutMs: number = PREVIOUS_SWEEP_READ_MS,
): Promise<SentinelPrevious> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<SentinelPrevious>((resolve) => {
    timer = setTimeout(
      () =>
        resolve({
          ok: false,
          reason: `read did not answer within ${(timeoutMs / 1000).toFixed(0)}s — skipped so delivery still runs`,
        }),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([queryPreviousSweep(client, nowIso), deadline]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function queryPreviousSweep(supabase: any, nowIso: string): Promise<SentinelPrevious> {
  let previous: SentinelPrevious;
  try {
    const { data: prevRows, error: prevErr } = await supabase
      .from("pipeline_runs")
      .select("started_at, extra")
      .eq("pipeline", "sentinel")
      .lt("started_at", nowIso)
      .order("started_at", { ascending: false })
      .limit(5);
    // ⚠ Skip rows the GitHub RUNNER wrote (`extra.source = 'github-actions'`):
    // those record that the route did NOT complete (pipeline-sentinel.yml's
    // unreachable path), so they carry no check names and must not count as a
    // sweep — for the header delta or for Alarm Continuity (R77).
    const prevRow = Array.isArray(prevRows)
      ? (prevRows.find((r: any) => (r?.extra as any)?.source !== "github-actions") ?? null)
      : null;
    const prevExtra = (prevRow?.extra ?? null) as Record<string, any> | null;
    if (prevErr) {
      previous = { ok: false, reason: `read failed: ${prevErr.message}` };
    } else if (!prevRow) {
      // `pipeline_runs` retains ~73h and this sweep runs ~3-hourly, so this is
      // a real anomaly rather than a cold start — say so instead of implying
      // the fleet was clean.
      previous = { ok: false, reason: "no earlier sweep in retention" };
    } else if (
      !prevExtra ||
      (!Array.isArray(prevExtra.warn) && !Array.isArray(prevExtra.critical))
    ) {
      // A row whose `extra` carries neither key is not a measured zero: older
      // rows predate those keys, and a partial write leaves them absent.
      previous = { ok: false, reason: "earlier sweep stored no check names", at: prevRow.started_at ?? null };
    } else {
      const w = Array.isArray(prevExtra.warn) ? prevExtra.warn : [];
      const c = Array.isArray(prevExtra.critical) ? prevExtra.critical : [];
      previous = {
        ok: true,
        names: [...c, ...w].map((n) => String(n)),
        at: prevRow.started_at ?? null,
        critical: c.map((n: unknown) => String(n)),
        // Derived from the SAME arrays as `names`, not from `extra.status`, so the
        // two can never disagree about one row.
        status: c.length ? "CRITICAL" : w.length ? "WARN" : "ALL CLEAR",
      };
    }
  } catch (e: any) {
    previous = { ok: false, reason: `read threw: ${e?.message ?? "unknown"}` };
  }

  return previous;
}

/** PT, because this string is read by Trevor. Never a UTC/`Z` time. */
export function formatPT(iso: string | null): string {
  if (!iso) return "unknown time";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown time";
  return (
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(d) + " PT"
  );
}

/**
 * The one line that separates today's WARN from yesterday's.
 *
 * ⭐ WHY THIS EXISTS. Overall status is `checks.some(c => c.status === "warn")`,
 * so one warn and thirteen warns are the identical `WARN`, and at least two arms
 * are CHRONICALLY warn by design (`Detector Health`, acknowledged to 2026-10-03;
 * `Dune Spend`, a spent cycle that is a CONFIGURED stop). Measured 2026-09-13
 * over the 21 runs in retention: **every single run was WARN or CRITICAL, with a
 * minimum of 4 warn arms** — the sweep has not been clean once. So the header has
 * been byte-identical on a quiet afternoon and during the nine-hour 09-11
 * saturation incident, which is the documented reason that incident's Telegram
 * was indistinguishable from routine noise.
 *
 * ⚠ Names the SET that changed, never a count of it: a count reads "no change"
 * across a fix landing and a new arm firing in the same window.
 */
export function summarizeSentinelChange(
  checks: Array<{ name: string; status: string }>,
  previous: SentinelPrevious,
  maxNames: number = SENTINEL_MAX_DELTA_NAMES,
): string {
  const nonOk = checks.filter((c) => c.status !== "ok").map((c) => c.name);
  if (!previous.ok) return `change vs last run UNAVAILABLE (${previous.reason})`;

  const when = formatPT(previous.at);
  const prev = new Set(previous.names);
  const now = new Set(nonOk);
  const added = nonOk.filter((n) => !prev.has(n));
  const cleared = previous.names.filter((n) => !now.has(n));

  const list = (names: string[]) =>
    names.length > maxNames
      ? `${names.slice(0, maxNames).join(", ")} +${names.length - maxNames} more`
      : names.join(", ");

  const parts: string[] = [];
  if (added.length) parts.push(`NEW: ${list(added)}`);
  if (cleared.length) parts.push(`cleared: ${list(cleared)}`);
  if (!parts.length) return `no change since ${when}`;
  return `${parts.join(" | ")} (vs ${when})`;
}

/**
 * Whether this sweep should email + Telegram.
 *
 * 2026-12-03: every WARN run notified, so one standing warn (Trust Health on two
 * not-yet-minted Origins containers, 12-03) became 24 identical emails a day —
 * and Trevor deletes routine alert mail unread, so a repeat is not a reminder, it
 * is cover for the one that matters. Now:
 *   - CRITICAL always notifies;
 *   - the 6-hourly scheduled report always notifies (the standing state is still
 *     restated four times a day);
 *   - a WARN-only sweep notifies when its non-ok SET differs from the previous
 *     sweep's (a check added or cleared), and a sweep that clears everything the
 *     last one flagged notifies too;
 *   - a previous sweep that could not be read notifies (fail OPEN: "unchanged" is
 *     a claim, and it must not be made out of a failed read).
 */
export function sentinelShouldNotify(args: {
  checks: Array<{ name: string; status: string }>;
  previous: SentinelPrevious;
  isScheduledReport: boolean;
}): { notify: boolean; reason: string } {
  const { checks, previous, isScheduledReport } = args;
  const nonOk = checks.filter((c) => c.status !== "ok").map((c) => c.name);
  if (checks.some((c) => c.status === "critical")) return { notify: true, reason: "critical" };
  if (isScheduledReport) return { notify: true, reason: "scheduled" };
  if (!previous.ok) return { notify: nonOk.length > 0, reason: "previous-unavailable" };
  const prev = new Set(previous.names);
  const now = new Set(nonOk);
  const changed =
    nonOk.some((n) => !prev.has(n)) || previous.names.some((n) => !now.has(n));
  return changed ? { notify: true, reason: "changed" } : { notify: false, reason: "unchanged" };
}

export type SentinelOverallStatus = "ALL CLEAR" | "WARN" | "CRITICAL";

export function sentinelOverallStatus(checks: Array<{ status: string }>): SentinelOverallStatus {
  if (checks.some((c) => c.status === "critical")) return "CRITICAL";
  if (checks.some((c) => c.status === "warn")) return "WARN";
  return "ALL CLEAR";
}

/**
 * Whether this sweep should EMAIL. Stricter than `sentinelShouldNotify`, which
 * still governs Telegram unchanged.
 *
 * 2026-12-13: the sentinel emailed 34 times in 48 h (0 of them CRITICAL) — WARN
 * set churn plus the 6-hourly restatement. Resend's free tier is 100 emails/day
 * SHARED with user sign-in (magic-link) mail, so ops noise spent the budget that
 * lets users log in. Email now sends only when:
 *   - the overall status CHANGED (ALL CLEAR ↔ WARN ↔ CRITICAL), or
 *   - a check went critical that was not critical on the previous sweep.
 * Over the same 48 h that is 7 emails, not 34.
 *
 * ⚠ An unreadable previous sweep emails ONLY if this sweep has a critical check:
 * failing open on WARN would restore hourly email for as long as the read fails,
 * and Telegram already fails open for that case.
 */
export function sentinelShouldEmail(args: {
  checks: Array<{ name: string; status: string }>;
  previous: SentinelPrevious;
}): { email: boolean; reason: string } {
  const { checks, previous } = args;
  const status = sentinelOverallStatus(checks);
  const critNow = checks.filter((c) => c.status === "critical").map((c) => c.name);
  if (!previous.ok || !previous.status || !previous.critical) {
    return critNow.length
      ? { email: true, reason: "critical-previous-unavailable" }
      : { email: false, reason: "previous-unavailable" };
  }
  if (status !== previous.status) return { email: true, reason: `status:${previous.status}->${status}` };
  const prevCrit = new Set(previous.critical);
  const newlyCritical = critNow.filter((n) => !prevCrit.has(n));
  if (newlyCritical.length) return { email: true, reason: "newly-critical" };
  return { email: false, reason: "status-unchanged" };
}

/**
 * One Telegram line per check. The NAME and DETAIL are values, so they are
 * escaped; the `<b>` around the name is ours and is not.
 *
 * 🚨 Pulled out of the handler on 2026-09-19 because the raw interpolation it
 * replaces (`<b>${c.name}</b>: ${c.detail}`) cost the sentinel its Telegram
 * channel for five hours that day: an acknowledgement reason containing
 * `baseline_per_day < 400` reached this line through the detail, and Telegram
 * rejected every send with `can't parse entities: Unsupported start tag ""`.
 * The detail is BUILT FROM DATA — ack reasons, lane names, error strings from
 * Postgres and upstream APIs — so it is not ours to keep angle-bracket-free;
 * the boundary has to be. See `escapeTelegramHtml` for the contract.
 */
export function renderSentinelTelegramLine(
  c: { status: string; name: string; detail: string },
  emoji: (status: string) => string,
): string {
  return `${emoji(c.status)} <b>${escapeTelegramHtml(c.name)}</b>: ${escapeTelegramHtml(c.detail)}`;
}

async function sendTelegram(text: string): Promise<Delivery> {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return { ok: false, reason: "not_configured" };
  // 🚨 The cap is enforced HERE, at the boundary, not only at the call site.
  // On 2026-09-11T00:01:09Z this route detected a CRITICAL and got back
  // `http_400 … "message is too long"`, so the alarm fired and nobody heard it.
  // A call site can always be copied without its length handling; the sender
  // cannot be bypassed.
  text = fitTelegramText(text);
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: TELEGRAM_CHAT_ID,
          text,
          parse_mode: "HTML",
        }),
        // ⚠ BOUNDED because this now runs inside after(): an unbounded send can
        // eat the whole maxDuration, and a maxDuration kill writes NO terminal
        // pipeline_runs row — so a hung pager reads as "the sentinel never ran"
        // rather than "the alarm could not be delivered". A pager that fails
        // fast is strictly better than one that hangs: the failure is recorded
        // in `reason` and the OTHER channel still gets its turn.
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      },
    );
    if (!res.ok) {
      const body = redactSecrets((await res.text().catch(() => "")).slice(0, 200));
      console.error("Telegram send non-OK:", res.status, body);
      return { ok: false, reason: `http_${res.status}: ${body}` };
    }
    return { ok: true };
  } catch (e: any) {
    const msg = redactSecrets(e?.message ?? e);
    console.error("Telegram send failed:", msg);
    return { ok: false, reason: `threw: ${msg}` };
  }
}

async function sendEmail(subject: string, html: string): Promise<Delivery> {
  if (!RESEND_API_KEY || !ALERT_EMAIL) return { ok: false, reason: "not_configured" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "RPC Sentinel <noreply@rippackscity.com>",
        reply_to: REPLY_TO,
        to: [ALERT_EMAIL],
        subject,
        html,
      }),
      // Bounded for the same reason as the Telegram sender above — see that
      // comment. Both channels are tried on one invocation, so an unbounded
      // hang here also denies the other channel its attempt.
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(
        "Email send non-OK:",
        res.status,
        (await res.text().catch(() => "")).slice(0, 200),
      );
      return { ok: false, reason: `http_${res.status}` };
    }
    return { ok: true };
  } catch (e: any) {
    const msg = redactSecrets(e?.message ?? e);
    console.error("Email send failed:", msg);
    return { ok: false, reason: `threw: ${msg}` };
  }
}

// CRON-30S. The sentinel's own measured wall is 62.4s avg / 162.4s max / 16.1s
// min (pipeline_runs, 21 completed runs, read 2026-09-12) — well past the 30s
// client timeout cron-job.org enforces, which marks such a run FAILED and then
// AUTO-DISABLES the entry after enough of them. That is not hypothetical here:
// nine entries were auto-disabled on 2026-09-10 by exactly that class and ran
// dead for two days (register #76). So a caller that cannot hold the connection
// passes `?ack=1` and gets 202 immediately while the sweep runs to completion
// inside after() on the same invocation (maxDuration 180 covers the 162.4s max).
//
// ⚠ 202 means ACCEPTED, NOT HEALTHY. The ack response deliberately carries no
// status, no check count and no report: a caller that rendered it as a verdict
// would be reading a dispatch receipt as an all-clear, which is the same class
// of lie as a failed read rendering as an answer. The report still lands in
// pipeline_runs (pipeline='sentinel') and in whatever notification channels the
// run itself fires — those, not the HTTP response, are where the answer lives.
// GHA and manual callers omit `ack` and keep the full synchronous report.
export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (!bearerMatches(auth, "INGEST_SECRET_TOKEN")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (new URL(req.url).searchParams.get("ack") === "1") {
    // ⭐ THE ROUTE WRITES ITS OWN INVOCATION HEARTBEAT IN ACK MODE, AND THIS IS
    // NOT BOILERPLATE — IT IS THE ONLY THING THAT CAN.
    // `sentinel-heartbeat` has always been written by the GHA RUNNER, before it
    // calls this route, and that is what separates "the tick fired and the route
    // stayed silent" from "the tick never happened" (register #80). ⛔ A
    // cron-job.org caller has no runner: it fires and forgets. So without this
    // write, an ack-mode tick killed at `maxDuration` inside `after()` would
    // produce NO row of any kind — neither the heartbeat nor the terminal
    // `sentinel` row — and would be indistinguishable from a cron that never
    // fired. That is precisely the failure class CLAUDE.md's after()-heartbeat
    // rule exists for, and moving the sentinel to a fire-and-forget caller is
    // what put this route into that population.
    //
    // ⚠ `event: "cron-ack"`, NOT `"schedule"`. `rpc_gha_schedule_watchdog()`
    // counts only `event = 'schedule'` heartbeats to decide whether GitHub's
    // scheduler is alive; tagging these as `schedule` would let a healthy
    // cron-job.org lane mask a total GHA stall — an alarm reporting on the
    // wrong subject. The two callers stay separately countable.
    //
    // ⛔ IT MUST NEVER BLOCK THE DISPATCH. Telemetry does not get to break the
    // thing it measures: a failed heartbeat costs this run its distinguishability
    // and nothing else, so the 202 and the sweep both still happen.
    // ⛔ Through the SHARED helper, not `log_pipeline_run`: that RPC has no
    // `p_finished_at`, so `finished_at` takes its now() default and the
    // GENERATED `duration_ms` publishes this INSERT's own latency as a run
    // duration — measured elsewhere at up to 47 s. The helper writes the table
    // directly to pin the marker's duration to 0, and it is already non-fatal by
    // construction, which is what telemetry about an alarm has to be.
    //
    // ⛔ AND IT IS GUARDED HERE TOO, even though the helper swallows its own
    // insert errors. A test written for this call site threw from the helper and
    // the 202 never went out — so "non-fatal by construction" was a property of
    // the helper's internals, not of this route, and the alarm's dispatch must
    // not depend on another module's internal contract. One line, and the class
    // of failure it removes is "the pager stopped answering because its
    // telemetry helper changed".
    try {
      await writeInvocationHeartbeat({
        pipeline: "sentinel",
        startedAtMs: Date.now(),
        extra: { source: "api-route", event: "cron-ack" },
      });
    } catch (e: any) {
      console.error("[sentinel] ack-mode heartbeat threw:", redactSecrets(e?.message ?? e));
    }

    after(async () => {
      try {
        await runSentinel();
      } catch (e: any) {
        // after() rejections are invisible otherwise: the 202 has already been
        // sent, so a throw here would leave NO trace anywhere but this log.
        console.error("[sentinel] ack-mode run threw:", redactSecrets(e?.message ?? e));
      }
    });
    return NextResponse.json({ accepted: true, mode: "ack" }, { status: 202 });
  }

  return NextResponse.json(await runSentinel());
}

async function runSentinel() {
  // Start the wall budget's clock (see the client above) and scope it to THIS
  // invocation. Every read from here to the Measurement Blackout arm is in the
  // "checks" phase.
  return withSentinelClock({ startedAtMs: Date.now(), phase: "checks" }, runSentinelWithin);
}

async function runSentinelWithin(clock: WallBudgetClock) {
  const checks: HealthCheck[] = [];
  let paniniTailH: number | null = null;
  const now = new Date(clock.startedAtMs);

  // Table-driven thresholds (audit_20260627_sentinel_threshold_config). A MISSING
  // row falls back to the hardcoded default below (a config gap can never silently
  // disable a check); enabled=false neutralizes the check to ok after evaluation.
  // The route uses the service-role key, so it bypasses the table's RLS.
  //
  // ACK (audit_20260903_sentinel_threshold_config_ack_with_reason_and_expiry). A
  // row may also carry `ack_reason` + `ack_expires_at`: a critical check with an
  // UNEXPIRED ack is downgraded to warn after evaluation, with the reason and the
  // expiry rendered in its detail. It never reaches ok, it never touches a check
  // that is not critical, and an EXPIRED ack leaves the check critical and says
  // so — the red comes back on its own. Built for the case the Detector Health
  // arm did not anticipate: a red whose clearing condition is outside the estate
  // (edge-fn-drift correctly red for functions only an operator can move) paged
  // CRITICAL every hour from 2026-08-30 and masked every other arm. `enabled=false`
  // is the wrong lever for that — it is permanent and carries no reason.
  const cfgMap: Record<
    string,
    {
      warn_at: number | null;
      crit_at: number | null;
      enabled: boolean;
      ack: { reason: string; expiresAt: Date } | null;
    }
  > = {};
  // ⚠ A FAILED CONFIG READ MUST NOT RENDER AS "CONFIG APPLIED". supabase-js RETURNS
  // its error rather than throwing, so the old `const { data } = …` shape fell
  // every check back to its hardcoded threshold, dropped every `enabled=false`
  // and every ack, and said nothing — the report looked identical to a healthy
  // one with an empty table. The fallback itself is right (a config gap can never
  // disable a check); the silence was the defect. It is now a visible warn arm.
  let cfgReadFailure: string | null = null;
  try {
    const { data: cfgRows, error: cfgErr } = await supabase
      .from("sentinel_threshold_config")
      .select("check_name, warn_at, crit_at, enabled, ack_reason, ack_expires_at");
    if (cfgErr) cfgReadFailure = cfgErr.message || String(cfgErr);
    else if (!Array.isArray(cfgRows)) cfgReadFailure = "no payload and no error";
    for (const r of cfgRows || []) {
      // An ack is honoured only when BOTH halves are present and the date parses;
      // half an ack is no ack, so a malformed row can never silence a page.
      const ackDate = r.ack_expires_at ? new Date(r.ack_expires_at) : null;
      const ack =
        typeof r.ack_reason === "string" &&
        r.ack_reason.trim() !== "" &&
        ackDate !== null &&
        !Number.isNaN(ackDate.getTime())
          ? { reason: r.ack_reason.trim(), expiresAt: ackDate }
          : null;
      cfgMap[r.check_name] = {
        warn_at:
          r.warn_at === null || r.warn_at === undefined
            ? null
            : Number(r.warn_at),
        crit_at:
          r.crit_at === null || r.crit_at === undefined
            ? null
            : Number(r.crit_at),
        enabled: r.enabled !== false,
        ack,
      };
    }
  } catch (e: any) {
    /* config table unreadable -> every check uses its hardcoded fallback */
    cfgReadFailure = e?.message ?? String(e);
  }
  if (cfgReadFailure !== null) {
    checks.push({
      name: "Threshold Config",
      status: "warn",
      detail:
        `[CONFIG READ FAILED: ${cfgReadFailure}] every check in this report ran on its HARDCODED ` +
        `thresholds — no enabled=false and no acknowledgement was applied, so an acked critical ` +
        `pages again below and a disabled check may reappear. The fallback is correct; this line is ` +
        `here so it is not silent.`,
    });
  }
  // Returns the configured threshold, or `fallback` when the row/value is absent.
  const thr = (
    name: string,
    key: "warn_at" | "crit_at",
    fallback: number,
  ): number => {
    const v = cfgMap[name]?.[key];
    return v === null || v === undefined ? fallback : v;
  };

  // Sales Ingest (2h) — the one tripwire that reads the sales TABLE rather than
  // pipeline_runs, which is exactly why it is worth keeping: a 403'd edge fn
  // writes no pipeline_runs row at all, so a pipeline-log-based check is blind
  // to the outage class this platform keeps hitting (2026-08-11, 24h silent).
  // This check is independent of that log.
  //
  // ⚠ It is NOT superseded by the per-collection arm below, despite reading that
  // way: `sentinel_sales_ingest_health()` keys entirely on `sold_at` (market
  // time), while this keys on `ingested_at` (did we WRITE anything). A history
  // backfill landing 485 rows dated four months ago is invisible to one and
  // plainly visible to the other. Do not delete this as redundant.
  //
  // COST. There is no index on `sales.ingested_at`, so the predicate alone
  // parallel-seq-scans all 8 partitions every run — measured 2026-08-13 at
  // ~2.2 GB per call, 11.7% buffer hit, 28.3 GB over 39.7 h, the largest
  // low-hit-ratio reader on the instance. On a disk-IO-throttled Small tier that
  // is the sentinel's own 504 budget being spent on a check that only fires when
  // EVERYTHING stops.
  //
  // So it runs in two phases:
  //   1. Bound `sold_at` (the PARTITION KEY) to the current year, which lets the
  //      planner prune 6 of 8 partitions — measured cost 212,454 -> 107,025.
  //      This asks the STRICTER question, and deliberately so: "is FORWARD sales
  //      ingest alive". Previously a lone history backfill ticking away satisfied
  //      the check while every forward indexer was dead.
  //   2. Only when phase 1 reads exactly zero — i.e. an incident is already
  //      indicated — pay for the unbounded scan, to separate "forward ingest is
  //      dead" from "everything is dead". That distinction is new; the old check
  //      could not make it at all, and it is the difference between one broken
  //      indexer and a total outage.
  // The 45-day offset on the year floor avoids a New Year cliff: for the first
  // weeks of January, sales sold in late December are still counted.
  try {
    const twoHoursAgo = new Date(
      now.getTime() - 2 * 60 * 60 * 1000,
    ).toISOString();
    const yearFloor = new Date(
      Date.UTC(
        new Date(now.getTime() - 45 * 24 * 60 * 60 * 1000).getUTCFullYear(),
        0,
        1,
      ),
    ).toISOString();
    const salesCrit = thr("Sales Ingest (2h)", "crit_at", 0);

    const { count, error } = await supabase
      .from("sales")
      .select("*", { count: "exact", head: true })
      .gte("ingested_at", twoHoursAgo)
      .gte("sold_at", yearFloor);

    if (error) {
      const sat = isSaturationError(error.message);
      checks.push({
        name: "Sales Ingest (2h)",
        status: sat ? "warn" : "critical",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(error.message)}`,
      });
    } else {
      const forwardCount = count || 0;
      if (forwardCount > salesCrit) {
        checks.push({
          name: "Sales Ingest (2h)",
          status: "ok",
          detail: `${forwardCount} new sales in last 2 hours`,
          value: forwardCount,
        });
      } else if (forwardCount > 0) {
        // Above zero but under a configured floor — a threshold breach, NOT an
        // outage. Saying "ZERO" here would be a false statement about the data.
        checks.push({
          name: "Sales Ingest (2h)",
          status: "critical",
          detail: `${forwardCount} new sales in last 2 hours - below the configured floor of ${salesCrit}`,
          value: forwardCount,
        });
      } else {
        // Phase 2: genuinely zero forward ingest. Now the expensive scan earns
        // its cost by naming WHICH failure this is.
        let historical: number | null = null;
        let historicalErr: string | null = null;
        try {
          const { count: allCount, error: allErr } = await supabase
            .from("sales")
            .select("*", { count: "exact", head: true })
            .gte("ingested_at", twoHoursAgo);
          if (allErr) historicalErr = allErr.message || "";
          else historical = (allCount || 0) - forwardCount;
        } catch (e2: any) {
          historicalErr = e2?.message || "unknown";
        }
        const detail =
          historicalErr !== null
            ? `ZERO forward sales ingested in last 2 hours - pipeline may be down (historical-backfill probe failed: ${isSaturationError(historicalErr) ? "db saturated" : "error"})`
            : historical && historical > 0
              ? `ZERO forward sales ingested in last 2 hours - forward indexers appear DOWN (${historical} historical backfill rows still landing, so the writer itself is alive)`
              : "ZERO sales ingested in last 2 hours - pipeline may be down";
        checks.push({
          name: "Sales Ingest (2h)",
          status: "critical",
          detail,
          value: 0,
        });
      }
    }
  } catch (e: any) {
    const sat = isSaturationError(e?.message);
    checks.push({
      name: "Sales Ingest (2h)",
      status: sat ? "warn" : "critical",
      detail: exceptionDetail(e),
    });
  }

  // Per-collection + per-source sales-ingest health (2026-08-08). The aggregate
  // "Sales Ingest (2h)" above is ~92% Top Shot volume and only crits at ZERO
  // total, so it cannot see a silent ingest death in AllDay/Golazos/Candy — and
  // Pinnacle sales live in a separate table it never reads. sentinel_sales_
  // ingest_health() reports EVERY watched collection + per-source lane,
  // index-bounded per collection so it stays cheap under pooler saturation.
  // Silence ceilings + loudness are calibrated per collection in
  // sentinel_ingest_watch (page for TS/AllDay, warn the rest, off for UFC —
  // whose revival is detected by v_rpc_trust_health.ufc_flow_revival_sales_30d).
  let ingestRows: any[] | null = null;
  let ingestErr: string | null = null;
  try {
    const { data, error } = await supabase.rpc("sentinel_sales_ingest_health");
    if (error) throw errorKeepingCode(error);
    ingestRows = Array.isArray(data) ? data : [];
  } catch (e: any) {
    ingestErr = e?.message || "unknown";
  }

  // Sales Ingest by Collection — pages when a page-loud collection (TS/AllDay)
  // goes silent past its calibrated ceiling; warns the rest; UFC (off) and
  // no-history collections never alarm.
  try {
    if (ingestErr) {
      const sat = isSaturationError(ingestErr);
      checks.push({
        name: "Sales Ingest by Collection",
        status: sat ? "warn" : "critical",
        detail: `${sat ? INCONCLUSIVE : ""}RPC error: ${ingestErr}`,
      });
    } else {
      const rank: Record<string, number> = { critical: 0, warn: 1, off: 2 };
      const byColl = new Map<
        string,
        {
          key: string;
          display: string;
          loud: string;
          ceil: number;
          hrs: number | null;
          s24: number;
        }
      >();
      for (const r of ingestRows || []) {
        const key = String(r.collection);
        const cur = byColl.get(key) || {
          key,
          display: String(r.display_name ?? key),
          loud: String(r.loudness),
          ceil: Number(r.silence_hours),
          hrs:
            r.coll_hours_since_last == null
              ? null
              : Number(r.coll_hours_since_last),
          s24: 0,
        };
        cur.s24 += Number(r.sales_24h || 0);
        byColl.set(key, cur);
      }
      let worst: "ok" | "warn" | "critical" = "ok";
      const bump = (s: "warn" | "critical") => {
        if (s === "critical" || worst === "ok") worst = s;
      };
      const ordered = [...byColl.values()].sort(
        (a, b) => rank[a.loud] - rank[b.loud] || b.s24 - a.s24,
      );
      const segs = ordered.map((c) => {
        let st: "ok" | "warn" | "critical" = "ok";
        if (c.loud !== "off" && c.hrs != null && c.hrs > c.ceil)
          st = c.loud === "critical" ? "critical" : "warn";
        if (st !== "ok") bump(st);
        const flag = st === "critical" ? "🚨" : st === "warn" ? "⚠️" : "";
        // "off" is a decision, not a closure: only a market in CLOSED_MARKETS reads
        // "market closed" (the watch key is the DB slug; its dashed form is a URL alias).
        const closed =
          c.loud !== "off"
            ? ""
            : isMarketClosed(c.key.replace(/_/g, "-"))
              ? " (market closed)"
              : " (silent by decision)";
        const last = c.hrs == null ? "never" : `${c.hrs}h ago`;
        const breach = st !== "ok" ? ` >${c.ceil}h!` : "";
        return `${flag}${c.display} ${c.s24}/24h (last ${last}${breach})${closed}`;
      });
      // ⚠ ZERO COLLECTIONS INSPECTED IS A FAILURE OF THIS ARM, NOT A PASS.
      // `worst` starts at "ok" and only ever moves when a collection breaches, so
      // an EMPTY byColl fell straight through to status "ok" with an empty detail
      // string — a green check that examined nothing. An emptied or mis-filtered
      // sentinel_ingest_watch, or an RPC that returned zero rows, would read as
      // "sales ingest is healthy" forever, and the arm cannot page for a
      // collection it never looked at.
      //
      // This is the same shape as a filtering monitor that exits 0 having matched
      // nothing: "0 breaches in 12 collections" and "0 breaches in 0 collections"
      // are opposite results that rendered identically here. `value` already
      // carried the cardinality, but STATUS is what a reader and the alerting key
      // on, so the count has to move the status.
      if (byColl.size === 0) {
        checks.push({
          name: "Sales Ingest by Collection",
          status: "warn",
          detail:
            "inspected 0 collections — sentinel_sales_ingest_health returned no rows, so this arm evaluated nothing (check sentinel_ingest_watch)",
          value: 0,
        });
      } else {
        checks.push({
          name: "Sales Ingest by Collection",
          status: worst,
          detail: `${segs.join(" · ")} · [${byColl.size} collections inspected]`,
          value: byColl.size,
        });
      }
    }
  } catch (e: any) {
    checks.push({
      name: "Sales Ingest by Collection",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // Sales Ingest by Source — warn-only lane view. A lane dying while its
  // collection still flows (source 24h == 0 but collection active) is the exact
  // failure the rollup can't see. The full per-lane mix is always shown so the
  // digest carries per-marketplace/source metrics for every collection.
  try {
    if (ingestErr) {
      const sat = isSaturationError(ingestErr);
      checks.push({
        name: "Sales Ingest by Source",
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}RPC error: ${ingestErr}`,
      });
    } else {
      const collTotal = new Map<string, number>();
      for (const r of ingestRows || [])
        collTotal.set(
          String(r.collection),
          (collTotal.get(String(r.collection)) || 0) + Number(r.sales_24h || 0),
        );
      const dead: string[] = [];
      const mix: string[] = [];
      for (const r of ingestRows || []) {
        if (String(r.source) === "(none)") continue; // zero-sales collection handled by the rollup check
        const s24 = Number(r.sales_24h || 0);
        mix.push(`${r.display_name}/${r.source}: ${s24}`);
        if (
          String(r.loudness) !== "off" &&
          s24 === 0 &&
          (collTotal.get(String(r.collection)) || 0) > 0
        ) {
          dead.push(`${r.display_name}/${r.source}`);
        }
      }
      checks.push({
        name: "Sales Ingest by Source",
        status: dead.length > 0 ? "warn" : "ok",
        detail:
          dead.length > 0
            ? `LANE SILENT (collection still active): ${dead.join(", ")} | mix(24h): ${mix.join(", ")}`
            : `mix(24h): ${mix.join(", ")}`,
        value: dead.length,
      });
    }
  } catch (e: any) {
    checks.push({
      name: "Sales Ingest by Source",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  try {
    const { data, error } = await supabase
      .from("fmv_snapshots")
      .select("computed_at")
      .order("computed_at", { ascending: false })
      .limit(1);
    if (error) {
      const sat = isSaturationError(error.message);
      checks.push({
        name: "FMV Freshness",
        status: sat ? "warn" : "critical",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(error.message)}`,
      });
    } else if (!Array.isArray(data)) {
      // 2026-12-23: THREE states, not two. No error and no array is a read that
      // did not answer, which is not the same claim as "the table is empty" —
      // this branch used to say "No FMV snapshots found at all" for both.
      checks.push({
        name: "FMV Freshness",
        status: "critical",
        detail: `Read returned no rows payload (${data === null ? "null" : typeof data}) — snapshot age not evaluated`,
      });
    } else if (data.length === 0) {
      checks.push({
        name: "FMV Freshness",
        status: "critical",
        detail: "No FMV snapshots found at all",
      });
    } else if (
      typeof data[0]?.computed_at !== "string" ||
      !Number.isFinite(new Date(data[0].computed_at).getTime())
    ) {
      // An unreadable timestamp is NaN, and NaN is under no threshold, so this
      // already landed on critical — but as "Latest FMV snapshot: NaNh ago" with
      // a value of "NaNh", an age nobody measured. A NULL is worse: new Date(null)
      // is the epoch, a real number, so it read "494875.5h ago". Say what was
      // read instead.
      checks.push({
        name: "FMV Freshness",
        status: "critical",
        detail: `Latest FMV snapshot has an unreadable computed_at (${errorText(String(data[0]?.computed_at))}) — snapshot age not evaluated`,
      });
    } else {
      const latestFmv = new Date(data[0].computed_at);
      const ageHours = (now.getTime() - latestFmv.getTime()) / (1000 * 60 * 60);
      const fmvWarn = thr("FMV Freshness", "warn_at", 2);
      const fmvCrit = thr("FMV Freshness", "crit_at", 6);
      checks.push({
        name: "FMV Freshness",
        status:
          ageHours < fmvWarn ? "ok" : ageHours < fmvCrit ? "warn" : "critical",
        detail: `Latest FMV snapshot: ${ageHours.toFixed(1)}h ago`,
        value: `${ageHours.toFixed(1)}h`,
      });
    }
  } catch (e: any) {
    const sat = isSaturationError(e?.message);
    checks.push({
      name: "FMV Freshness",
      status: sat ? "warn" : "critical",
      detail: exceptionDetail(e),
    });
  }

  // Panini Ingest (2026-09-24) — the ONLY Panini arm. The residential runner (Task Scheduler
  // on Trevor's laptop, 4-hourly) had one alarm, the desktop `panini-freshness-check`, and it
  // never wrote a single pipeline_runs row — i.e. nothing server-side was watching. This reads
  // OUTCOMES via sentinel_panini_health() (one jsonb; ~40k buffers, 12-06 — it measured 7.4 s mean / 30 s max at
  // the 20k serial sample, see 20261207044347), worst-of five legs:
  //   walk age       newest panini_editions.last_seen_at — thr("Panini Ingest") 14 h / 26 h.
  //                  Overnight sleep routinely skips the 10 PM/2 AM/6 AM ticks (a 14.4 h gap on
  //                  09-23), so 14 h is "a full night plus a tick"; 26 h is a lost day.
  //   rotation tail  edition_age_max_h vs this check's own reading a day ago (12-26); without one,
  //                  vs the measured rotation (editions ÷ edition_refreshed_24h)
  //                  — the stalest-first order (R112) stopped reaching the tail even though walks
  //                  fire. Absolute 168/336 h only when no 24 h count exists (see the leg below).
  //   serial paging  max serials captured for one edition in 26 h <= 30 while walks ran = the
  //                  runner is back to reading one 30-row page (warn only).
  //   sale feed      newest recorded sale >= 72 h warn / 168 h crit — nftSalesData stopped landing.
  //   sale keys      any sale record in 24 h whose key matches no ingest shape (dropped) — warn.
  // Panini is an inactive collection, so nothing here is user-facing at critical; the walk leg
  // still pages critical because a dead runner is invisible everywhere else.
  try {
    const { data, error } = await supabase.rpc("sentinel_panini_health");
    if (error) {
      const sat = isSaturationError(error.message);
      checks.push({
        name: "Panini Ingest",
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(error.message)}`,
      });
    } else if (!data || !data.newest_walk_at) {
      checks.push({
        name: "Panini Ingest",
        status: "critical",
        detail: "sentinel_panini_health returned no walk timestamp — panini_editions is empty or unreadable",
      });
    } else {
      const hAgo = (iso: string | null) =>
        iso ? (now.getTime() - new Date(iso).getTime()) / 3_600_000 : null;
      const walkH = hAgo(data.newest_walk_at) as number;
      const saleH = hAgo(data.newest_sale_at);
      const tailH = Number(data.edition_age_max_h);
      // 2026-11-08: the leg now counts the NEWEST 20,000 captures (within 26 h) under a new key.
      // The full-26 h count had grown to ~470k rows, nearly all heap fetches (fresh pages are never
      // all-visible), and timed the whole arm out as INCONCLUSIVE. A working pager writes an
      // edition's serials together, so the newest captures still show > 30 for some edition.
      // Falls back to the old key while an older function body is live.
      const recentSerials = data.max_serials_per_edition_newest_captures;
      const maxSerials = Number(recentSerials ?? data.max_serials_per_edition_26h);
      // 2026-12-06: the sample is 5,000 captures (20261207044347); the function returns its own size so the
      // label cannot outlive a body change. Absent (the pre-12-06 body) = the 20k body that shipped without it.
      const sampleN = Number(data.newest_captures_sample)
      const sampleLabel = Number.isFinite(sampleN) && sampleN > 0 ? `${sampleN >= 1000 && sampleN % 1000 === 0 ? `${sampleN / 1000}k` : sampleN}` : "20k"
      const serialScope = recentSerials != null ? `the newest ${sampleLabel} captures` : "26h";
      const walkWarn = thr("Panini Ingest", "warn_at", 14);
      const walkCrit = thr("Panini Ingest", "crit_at", 26);
      const legs: Array<{ s: "ok" | "warn" | "critical"; why: string }> = [];
      legs.push({ s: walkH >= walkCrit ? "critical" : walkH >= walkWarn ? "warn" : "ok", why: `last walk ${walkH.toFixed(1)}h ago` });
      // ⚠ ROTATION TAIL, RE-BASED 2026-10-31. A fixed 168 h bar stopped meaning "the tail is
      // not being reached" once the 10-18 priced-first weighting slowed the unpriced catalogue
      // BY DESIGN: 4,078 of 40,153 editions walked in 24 h is a ~236 h rotation, and the stalest
      // edition sat at 225 h — on schedule — while this leg warned on every run from ~10-27.
      // So the tail is now judged against the MEASURED rotation (editions ÷ walked-in-24h):
      //   stall     tail > 1.5× rotation warn · > 2× rotation AND ≥ 336 h critical — the order
      //             stopped reaching the tail, which is what this leg was written to catch.
      //   capacity  rotation ≥ 336 h warn — the walk can no longer cover the catalogue in two
      //             weeks; a slow-but-advancing rotation still says so, it just doesn't hide in
      //             a permanent amber.
      // No refreshed count (old function, or nothing walked in 24 h — the walk leg is already
      // red then) ⇒ the original absolute 168/336 h bars. Never a fabricated divisor.
      const editions = Number(data.editions);
      const refreshed = Number(data.edition_refreshed_24h);
      const rotationH = refreshed > 0 && editions > 0 ? (editions / refreshed) * 24 : null;
      // ⚠ RE-BASED AGAIN 2026-12-26 (Trevor). The count above includes the cards the "recently sold"
      // walker walks AGAIN every day or two (~6,000 of ~14,000), so "rotation" read 132 h for a pass that
      // takes ~210 h, and this leg was amber on every sweep from 12-22 while the tail moved on schedule.
      // The direct test of "not being reached" is whether the stalest edition got OLDER: a rotation holds
      // the tail level, a stopped one adds 24 h a day. So compare with this check's own reading from about
      // a day ago (extra.panini_tail_h, read back by sentinel_panini_health). An age bar stays underneath, because a tail that creeps up slowly
      // never trips the growth test. No reading from a day ago ⇒ the old rotation bars, unchanged.
      if (Number.isFinite(tailH)) paniniTailH = tailH;
      const priorTailH = data.prior_tail_h, priorAgoH = data.prior_tail_hours_ago;
      const prior = typeof priorTailH === "number" && typeof priorAgoH === "number" && priorAgoH >= 20 && priorAgoH <= 28
        ? { tailH: priorTailH, hoursAgo: priorAgoH }
        : null;
      if (prior) {
        const grewH = tailH - prior.tailH;
        const stalled = grewH > prior.hoursAgo / 2;
        legs.push({
          s: stalled && tailH >= 336 ? "critical" : stalled || tailH >= 336 ? "warn" : "ok",
          why: `stalest edition ${tailH.toFixed(0)}h, ${prior.tailH.toFixed(0)}h when read ${prior.hoursAgo.toFixed(0)}h ago${stalled ? " — tail not being reached" : tailH >= 336 ? " — a full pass takes over 14d" : ""}`,
        });
        if (rotationH !== null && rotationH >= 336) legs.push({ s: "warn", why: `rotation ${(rotationH / 24).toFixed(1)}d ≥ 14d — walk capacity below catalogue size` });
      } else if (rotationH === null) {
        legs.push({ s: tailH >= 336 ? "critical" : tailH >= 168 ? "warn" : "ok", why: `stalest edition ${tailH.toFixed(0)}h (no 24h walk count — absolute bars)` });
      } else {
        const stall = tailH > 2 * rotationH && tailH >= 336 ? "critical" : tailH > 1.5 * rotationH ? "warn" : "ok";
        legs.push({ s: stall, why: `stalest edition ${tailH.toFixed(0)}h vs rotation ${rotationH.toFixed(0)}h (${refreshed}/24h of ${editions})${stall === "ok" ? "" : " — tail not being reached"}` });
        if (rotationH >= 336) legs.push({ s: "warn", why: `rotation ${(rotationH / 24).toFixed(1)}d ≥ 14d — walk capacity below catalogue size` });
      }
      if (walkH < 26) legs.push({ s: maxSerials <= 30 ? "warn" : "ok", why: `max serials/edition in ${serialScope} ${maxSerials}${maxSerials <= 30 ? " (serial paging regressed to one 30-row page)" : ""}` });
      legs.push(saleH === null
        ? { s: "warn", why: "no recorded sale at all" }
        : { s: saleH >= 168 ? "critical" : saleH >= 72 ? "warn" : "ok", why: `newest recorded sale ${saleH.toFixed(0)}h ago` });
      // 2026-11-22 sale-key shapes: the sales ingest silently DROPS a record whose key matches no
      // known shape (Moonbirds `packcard-…` went unrecorded for weeks). The route counts those per run
      // (extra.sales_history_unrecognised_keys); any in 24 h = a new key shape → warn. NULL/absent =
      // no run reports the field yet (an older route or function) — no leg, never a fabricated 0.
      const unrec = data.unrecognised_sale_keys_24h;
      if (unrec != null && Number.isFinite(Number(unrec))) {
        const n = Number(unrec);
        const sample = Array.isArray(data.unrecognised_sale_keys_sample) ? data.unrecognised_sale_keys_sample.slice(0, 3).join(", ") : "";
        legs.push(n > 0
          ? { s: "warn", why: `${n} sale record(s) in 24h with an unrecognised key shape — dropped by panini_sales_ingest${sample ? ` (e.g. ${sample})` : ""}` }
          : { s: "ok", why: "0 unrecognised sale keys/24h" });
      }
      const rank = { ok: 0, warn: 1, critical: 2 } as const;
      const worst = legs.reduce((a, l) => (rank[l.s] > rank[a] ? l.s : a), "ok" as "ok" | "warn" | "critical");
      checks.push({
        name: "Panini Ingest",
        status: worst,
        detail: legs.map((l) => (l.s === "ok" ? l.why : `${l.s.toUpperCase()}: ${l.why}`)).join(" · "),
        value: `${walkH.toFixed(1)}h`,
      });
    }
  } catch (e) {
    checks.push({
      name: "Panini Ingest",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // Ownership Index Freshness — an OUTCOME check on topshot_ownership (consumer:
  // lib/set-completers-board.ts, the rookie / set-completers surfaces).
  //
  // ⚠ WHY THIS IS NOT A pipeline_cadence_watchlist ROW. On 2026-08-15 and 08-16
  // `ownership-onchain-walk` failed both daily ticks on a pool-acquire timeout,
  // wrote 0 rows, and froze the index at an 08-14 observed_at — while every
  // cadence-shaped instrument read HEALTHY, because the cron fired exactly on
  // time and a FAILING run still writes a pipeline_runs row. `detect_stalled_
  // pipelines()` keys on recency, so it is structurally blind to this. The only
  // question that catches it is "did the data actually get fresher", which is
  // what this asks. Do not "simplify" it into a cadence check.
  //
  // ⚠ TWO WRITERS, and the arm must span both: `ownership-onchain-walk` (daily
  // FCL confirmation walk) and `ownership-sync-dune` (WEEKLY Dune event replay).
  // Reading only the walk would page during a legitimately quiet week that Dune
  // had just refreshed. Note the Dune pipeline LOGS as `ownership-sync-dune`
  // while its route is app/api/cron/sync-topshot-ownership-dune — the log name is
  // the one that matters here, and guessing it from the route yields zero rows
  // (which this arm would then have to treat as an outage).
  //
  // Cost: reads pipeline_runs (~9.5k rows), NOT the 267k-row table. `max(observed_at)`
  // would be the more direct metric but there is no index on that column, so it is a
  // 4,230-buffer seq scan — and adding one is the wrong trade, since the walk upserts
  // observed_at on every row. Verified 2026-08-16 the proxy is exact: the last
  // productive run's timestamp equals max(observed_at) to the millisecond.
  try {
    const OWNERSHIP_WRITERS = ["ownership-onchain-walk", "ownership-sync-dune"];
    const ownWarn = thr("Ownership Index Freshness", "warn_at", 30); // one missed daily tick
    const ownCrit = thr("Ownership Index Freshness", "crit_at", 72); // ~two missed ticks
    const { data: ownRows, error: ownErr } = await supabase
      .from("pipeline_runs")
      .select("pipeline, started_at")
      .in("pipeline", OWNERSHIP_WRITERS)
      .gt("rows_written", 0)
      .order("started_at", { ascending: false })
      .limit(1);
    if (ownErr) {
      const sat = isSaturationError(ownErr.message);
      checks.push({
        name: "Ownership Index Freshness",
        status: sat ? "warn" : "critical",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(ownErr.message)}`,
      });
    } else if (!ownRows || ownRows.length === 0) {
      // ⚠ NOT healthy, and NOT a number we can state. pipeline_runs prunes at ~73h
      // (prune_pipeline_runs(3)), so an empty result means the last productive write
      // is OLDER than the retention window — i.e. strictly worse than the crit
      // threshold, arriving exactly when the outage has gone on long enough to
      // matter. Treating "no rows" as ok would silence the arm precisely then.
      // pipeline_runs_daily is the indefinite record, so use it to say HOW stale
      // rather than publishing a bound we cannot substantiate.
      let ageDetail = "no productive run within pipeline_runs retention (~73h)";
      try {
        const { data: rollup } = await supabase
          .from("pipeline_runs_daily")
          .select("day")
          .in("pipeline", OWNERSHIP_WRITERS)
          .gt("rows_written", 0)
          .order("day", { ascending: false })
          .limit(1);
        if (rollup && rollup.length > 0) {
          const days = Math.floor(
            (now.getTime() - new Date(`${rollup[0].day}T00:00:00Z`).getTime()) /
              86_400_000,
          );
          ageDetail = `last write ${rollup[0].day} (~${days}d ago)`;
        }
      } catch {
        /* rollup unreadable -> keep the honest retention-bound wording above */
      }
      checks.push({
        name: "Ownership Index Freshness",
        status: "critical",
        detail: `topshot_ownership has no fresh write: ${ageDetail}`,
      });
    } else {
      const ageHours =
        (now.getTime() - new Date(ownRows[0].started_at).getTime()) / 3_600_000;
      checks.push({
        name: "Ownership Index Freshness",
        status:
          ageHours < ownWarn ? "ok" : ageHours < ownCrit ? "warn" : "critical",
        detail: `Last ownership write: ${ageHours.toFixed(1)}h ago (${ownRows[0].pipeline})`,
        value: `${ageHours.toFixed(1)}h`,
      });
    }
  } catch (e: any) {
    const sat = isSaturationError(e?.message);
    checks.push({
      name: "Ownership Index Freshness",
      status: sat ? "warn" : "critical",
      detail: exceptionDetail(e),
    });
  }

  // Pack Sales Ingest — an OUTCOME check on the two pack-sales history tables,
  // and the arm that exists because a SIX-DAY outage ran with every instrument
  // on this box reading green.
  //
  // ⚠ WHY NO ARM ABOVE COULD SEE IT, and it is not a curation gap. The writers
  // `backfill-topshot-pack-sales` / `backfill-allday-pack-sales` are edge
  // functions that write NO pipeline_runs row under any name (verified
  // 2026-09-19 against all 196 pipelines seen in 72h). Every pipeline arm here —
  // Silence, Success, Success Coverage — is scoped to
  // `pipeline_cadence_watchlist` over `pipeline_runs`, so a lane that writes no
  // row is out of scope BY CONSTRUCTION. Measured the same day: 5 of the 12
  // active edge-function cron jobs are blind this way.
  //
  // What happened: `*_pack_sales_cursor.done` is a TERMINAL LATCH. Once true the
  // edge function returns `{"done":true}` and no-ops, and nothing clears it. Top
  // Shot sat latched from 2026-09-14, All Day from 2026-09-12, while pg_cron
  // recorded ~955 `succeeded` dispatches/day across the two — because a
  // `net.http_post` succeeds when the POST is ENQUEUED, never when work happens.
  // ⛔ So do NOT "simplify" this into a cadence or a pipeline_runs-success check;
  // both of those were already true and green throughout the outage.
  //
  // SOURCE is the `pack-sales-cursor-unlatch` row written by
  // `public.unlatch_pack_sales_cursors()` (migration 20260919164919) — the ONLY
  // pipeline_runs writer these two lanes have. It reports `block_time`, not
  // `ingested_at`, because the latter has no index; see that migration for the
  // ~45 GB/day that choice avoids.
  //
  // ⚠ THE READING'S OWN AGE IS CHECKED BEFORE ITS CONTENTS, and that is
  // load-bearing. If the unlatch job dies, its last row keeps a `sale_age_hours`
  // frozen at whatever it was — a stale number that reads exactly like a current
  // healthy one. That is a failed read rendering as an answer, so an old row is
  // reported as "cannot conclude", never as its contents. (The job's own silence
  // is separately watchlisted at 40 min, so this arm and that one corroborate.)
  //
  // ⚠ THRESHOLDS ARE PER-LANE AND MEASURED, NOT SHARED. Over 2026-08-01..09-13
  // Top Shot pack sales landed EVERY day (105–804/day, no empty day), so 12h is
  // already abnormal there. All Day is thin and gappy — 1–25/day, 7 empty days
  // in that window, worst normal gap near 3 days — so the same number would page
  // constantly. A single shared threshold would have to be the All Day one,
  // which is ~14x too loose for Top Shot and would have let its outage run a
  // full week. ⚠ Both are DATED SAMPLES: re-derive from the daily counts before
  // quoting or tightening either.
  try {
    const PS_PIPELINE = "pack-sales-cursor-unlatch";
    // jobid 526 ticks every 10 min; 40 allows three shed ticks before the
    // reading stops being usable. This is the guard's CADENCE, not a health
    // threshold, which is why it is not a `thr()` knob.
    const PS_ROW_MAX_AGE_MIN = 40;
    const PS_LANES: Array<{
      key: "topshot" | "allday";
      name: string;
      warn: number;
      crit: number;
    }> = [
      {
        key: "topshot",
        name: "Pack Sales Ingest (Top Shot)",
        warn: thr("Pack Sales Ingest (Top Shot)", "warn_at", 12),
        crit: thr("Pack Sales Ingest (Top Shot)", "crit_at", 24),
      },
      {
        key: "allday",
        name: "Pack Sales Ingest (All Day)",
        warn: thr("Pack Sales Ingest (All Day)", "warn_at", 96),
        crit: thr("Pack Sales Ingest (All Day)", "crit_at", 168),
      },
    ];

    const { data: psRows, error: psErr } = await supabase
      .from("pipeline_runs")
      .select("started_at, extra")
      .eq("pipeline", PS_PIPELINE)
      .order("started_at", { ascending: false })
      .limit(1);

    const pushAll = (status: "ok" | "warn" | "critical", detail: string) => {
      for (const lane of PS_LANES) checks.push({ name: lane.name, status, detail });
    };

    // ⚠ UPSTREAM FREEZE ≠ OUR OUTAGE (2026-10-31, #218). The table above mirrors Dapper
    // Studio's pack-sales index; on 10-29 that index stopped returning anything new while our
    // walkers kept running clean (ok, partial=false, head_new=0 — caught up with a frozen
    // source) and the CHAIN feed the product actually reads (`pack_purchases` secondary_sale:
    // pack_market_sales_stats uses the mirror only before April) stayed current. The arm read
    // WARN/CRITICAL for days on a condition nothing here can act on.
    // So: mirror fresh → unchanged. Mirror stale AND our walker NOT clean → OUR failure, the
    // original verdict (that is the 09-13 latch class this arm exists for). Mirror stale AND
    // the walker clean → upstream behind: severity from the CHAIN feed, mirror age in the detail.
    // A failed or absent feeds read falls back to the original (stricter) verdict, never to ok.
    const { data: feeds, error: feedsErr } = await supabase.rpc("sentinel_pack_sales_feeds");
    // ⚠ 2026-11-17: a walker that fails because DAPPER's server is down (Studio answered HTTP 530 to every
    // request from ~4:23 PM PT) is not OUR failure either. Only gateway/origin classes count (502-504, 520-530):
    // a 500 or a 4xx can be our own malformed request, so it keeps the stricter verdict.
    const UPSTREAM_DOWN_RE = /HTTP (50[234]|52\d|530)\b/;
    const feedFor = (key: string): { chainH: number; walkerClean: boolean; walkerUpstreamDown: boolean; walkerError: string | null; walkerAgeMin: number } | null => {
      if (feedsErr || !feeds || typeof feeds !== "object") return null;
      const f: any = (feeds as any)[key];
      const chainMs = f?.chain_newest_sale_at ? Date.parse(f.chain_newest_sale_at) : NaN;
      const w = f?.walker;
      const wMs = w?.started_at ? Date.parse(w.started_at) : NaN;
      if (!Number.isFinite(chainMs) || !Number.isFinite(wMs)) return null;
      const walkerAgeMin = (now.getTime() - wMs) / 60_000;
      return {
        chainH: (now.getTime() - chainMs) / 3_600_000,
        // Clean = its latest run completed against the source's head inside the last hour.
        walkerClean: w.ok === true && w.partial === false && walkerAgeMin <= 60,
        // Ran inside the last hour and failed on an upstream gateway/origin error.
        walkerUpstreamDown: w.ok === false && walkerAgeMin <= 60 && typeof w.error === "string" && UPSTREAM_DOWN_RE.test(w.error),
        walkerError: typeof w.error === "string" ? w.error : null,
        walkerAgeMin,
      };
    };

    if (psErr) {
      const sat = isSaturationError(psErr.message);
      pushAll(
        sat ? "warn" : "critical",
        `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(psErr.message)}`,
      );
    } else if (!psRows || psRows.length === 0) {
      // ⚠ NOT healthy. No row means `unlatch_pack_sales_cursors` has not run
      // inside pipeline_runs retention (~73h), i.e. the lanes' only guard AND
      // their only coverage are both gone — which is strictly worse than any
      // staleness number this arm could report.
      pushAll(
        "critical",
        `no ${PS_PIPELINE} run within pipeline_runs retention (~73h) — the pack-sales lanes have no guard and no coverage (pg_cron jobid 526)`,
      );
    } else {
      const rowAgeMin =
        (now.getTime() - new Date(psRows[0].started_at).getTime()) / 60_000;
      const extra: any = psRows[0].extra ?? {};
      if (rowAgeMin > PS_ROW_MAX_AGE_MIN) {
        pushAll(
          "critical",
          `${INCONCLUSIVE}last ${PS_PIPELINE} reading is ${rowAgeMin.toFixed(0)}min old (cadence 10min) — its sale ages are frozen, not current`,
        );
      } else {
        for (const lane of PS_LANES) {
          const age = extra?.[lane.key]?.sale_age_hours;
          const latched = extra?.[lane.key]?.was_latched === true;
          if (typeof age !== "number") {
            // The reading exists but does not carry the field — say so rather
            // than defaulting to a number, which would fabricate health.
            checks.push({
              name: lane.name,
              status: "critical",
              detail: `${INCONCLUSIVE}${PS_PIPELINE}.extra.${lane.key}.sale_age_hours absent or non-numeric`,
            });
            continue;
          }
          const status =
            age < lane.warn ? "ok" : age < lane.crit ? "warn" : "critical";
          const feed = status === "ok" || latched ? null : feedFor(lane.key);
          if (feed && feed.walkerClean) {
            // Upstream behind, our lane healthy: judge the feed the product reads.
            const chainStatus =
              feed.chainH < lane.warn ? "ok" : feed.chainH < lane.crit ? "warn" : "critical";
            checks.push({
              name: lane.name,
              status: chainStatus,
              detail:
                `Chain ${lane.key} pack sales (what the product reads): newest ${feed.chainH.toFixed(1)}h ago ` +
                `(warn ${lane.warn}h / crit ${lane.crit}h) · Dapper's pack-sales index is BEHIND — its newest ` +
                `${age.toFixed(1)}h ago, and our walker is caught up with it (last run ${feed.walkerAgeMin.toFixed(0)}min ago, clean) — ` +
                `upstream, #218`,
              value: `${feed.chainH.toFixed(1)}h`,
            });
            continue;
          }
          if (feed && feed.walkerUpstreamDown) {
            // Dapper's server is down, our lane is retrying: judge the chain feed the product reads, but never
            // below WARN — a long outage must stay visible rather than read green.
            const chainStatus =
              feed.chainH < lane.warn ? "ok" : feed.chainH < lane.crit ? "warn" : "critical";
            checks.push({
              name: lane.name,
              status: chainStatus === "critical" ? "critical" : "warn",
              detail:
                `Chain ${lane.key} pack sales (what the product reads): newest ${feed.chainH.toFixed(1)}h ago ` +
                `(warn ${lane.warn}h / crit ${lane.crit}h) · Dapper's Studio API is DOWN for our walker ` +
                `("${(feed.walkerError ?? "").slice(0, 80)}", last run ${feed.walkerAgeMin.toFixed(0)}min ago); its pack-sales ` +
                `index was already ${age.toFixed(1)}h behind — upstream, #218`,
              value: `${feed.chainH.toFixed(1)}h`,
            });
            continue;
          }
          checks.push({
            name: lane.name,
            status,
            detail:
              `Newest ${lane.key} pack sale: ${age.toFixed(1)}h ago ` +
              `(warn ${lane.warn}h / crit ${lane.crit}h)` +
              (latched ? " — cursor was LATCHED and has just been reset" : "") +
              (status !== "ok" && feed && !feed.walkerClean
                ? ` — our walker is NOT clean (last run ${feed.walkerAgeMin.toFixed(0)}min ago)`
                : ""),
            value: `${age.toFixed(1)}h`,
          });
        }
      }
    }
  } catch (e: any) {
    const sat = isSaturationError(e?.message);
    for (const name of [
      "Pack Sales Ingest (Top Shot)",
      "Pack Sales Ingest (All Day)",
    ]) {
      checks.push({
        name,
        status: sat ? "warn" : "critical",
        detail: exceptionDetail(e),
      });
    }
  }

  // Edge Lane Observability — R110's exit condition, and the arm that closes the
  // hole the 2026-09-19 pack-sales outage went through.
  //
  // 🚨 THE HOLE: five of the twelve active cron jobs that POST to
  // `/functions/v1/` write NO `pipeline_runs` row. Every pipeline arm above is
  // scoped to `pipeline_cadence_watchlist` over `pipeline_runs`, so those lanes
  // are out of scope BY CONSTRUCTION — the key never appears, and no amount of
  // watchlist editing reaches them. Two were dead for 6 and 7 days while pg_cron
  // recorded 955 `succeeded` dispatches a day, because a `net.http_post`
  // succeeds when the POST is ENQUEUED, not when the function did work.
  //
  // ⭐ THE SHAPE IS A BAN AT ZERO, NOT AN ALLOWLIST OF PROBLEMS.
  // `check_edge_lane_observability()` reads `cron.job` directly and reports any
  // ACTIVE edge-function job absent from `edge_lane_watch`. A new edge lane is
  // therefore UNOBSERVED-BY-DEFAULT and says so. That is the property whose
  // absence let the outage run six days: nothing anywhere knew the lane existed.
  //
  // The registry records HOW each lane is observed, so "covered elsewhere" is a
  // reviewable claim rather than an omission:
  //   * `outcome_freshness` — a table/column/age bound, checked here.
  //   * `pipeline_runs`     — covered by the arms above under a NAMED pipeline,
  //                           and this arm VERIFIES that pipeline has written a
  //                           row inside retention. ⚠ An exclusion justified by
  //                           another instrument is a claim ABOUT that
  //                           instrument, so it is checked, not trusted.
  //   * `none`              — nothing watches it; reported as `unchecked` with
  //                           its reason, never counted clean.
  //
  // ⚠ `unchecked` IS NOT `ok` AND IS NOT `stale`. A lane nobody has wired a
  // check for is a known gap, and the whole point of this arm is that a gap
  // reads as a gap. Two exist today by design: `rpc-allday-dist-opened-backfill`
  // (info — a completed backfill whose head a live forward lane carries) and
  // `rpc-allday-resolve-rip-dist-api` (warn — its outcome table is not yet
  // identified, which is the open work on R110).
  //
  // ⚠ ZERO INSPECTED IS UNMEASURED, NOT CLEAN. If the function reports
  // `inspected: 0` — a rebuilt database with no pg_cron estate, or a renamed job
  // set — a verdict from zero lanes is not a verdict, and this arm says so
  // rather than reporting an all-clear it did not earn.
  try {
    const ELO = "Edge Lane Observability";
    const eloWarn = thr(ELO, "warn_at", 1);
    const eloCrit = thr(ELO, "crit_at", 3);
    const { data: eloData, error: eloErr } = await supabase.rpc(
      "check_edge_lane_observability",
    );
    if (eloErr) {
      const sat = isSaturationError(eloErr.message);
      checks.push({
        name: ELO,
        status: sat ? "warn" : "critical",
        detail: `${sat ? INCONCLUSIVE : ""}RPC error: ${errorText(eloErr.message)}`,
      });
    } else {
      const p: any = eloData ?? {};
      const inspected = typeof p.inspected === "number" ? p.inspected : null;
      if (inspected === null) {
        checks.push({
          name: ELO,
          status: "critical",
          detail: `${INCONCLUSIVE}check_edge_lane_observability returned no readable payload`,
        });
      } else if (inspected === 0) {
        checks.push({
          name: ELO,
          status: "warn",
          detail: `${INCONCLUSIVE}inspected 0 edge-function cron jobs — a verdict from zero lanes is not a verdict (has the job set been renamed?)`,
        });
      } else {
        const unreg: any[] = Array.isArray(p.unregistered) ? p.unregistered : [];
        const stale: any[] = Array.isArray(p.stale) ? p.stale : [];
        const unchecked: any[] = Array.isArray(p.unchecked) ? p.unchecked : [];
        // Only the two ACTIONABLE classes drive severity. `unchecked` is stated
        // in the detail but never escalates on its own — it is a standing, known
        // gap, and letting it page would make the arm permanently amber, which
        // is the failure mode this whole estate keeps hitting.
        const actionable = unreg.length + stale.length;
        const parts: string[] = [];
        if (unreg.length > 0) {
          parts.push(
            `${unreg.length} UNREGISTERED edge lane(s) — nothing observes them: ${unreg.map((u) => u?.jobname ?? "?").join(", ")}`,
          );
        }
        if (stale.length > 0) {
          parts.push(
            `${stale.length} stale: ${stale.map((s) => `${s?.jobname ?? "?"} (${s?.outcome ?? "?"} ${s?.age_hours ?? "?"}h > ${s?.max_age_hours ?? "?"}h)`).join(", ")}`,
          );
        }
        if (parts.length === 0) {
          parts.push(`${p.fresh_count ?? "?"} of ${inspected} edge lanes observed and fresh`);
        }
        if (unchecked.length > 0) {
          parts.push(
            `${unchecked.length} unchecked by design: ${unchecked.map((u) => u?.jobname ?? "?").join(", ")}`,
          );
        }
        checks.push({
          name: ELO,
          status:
            actionable >= eloCrit ? "critical" : actionable >= eloWarn ? "warn" : "ok",
          detail: parts.join(" · "),
          value: `${actionable}`,
        });
      }
    }
  } catch (e: any) {
    const sat = isSaturationError(e?.message);
    checks.push({
      name: "Edge Lane Observability",
      status: sat ? "warn" : "critical",
      detail: exceptionDetail(e),
    });
  }

  // Portfolio Cache Drain — an OUTCOME check on `saved_wallets.cached_*`, the
  // columns the signed-in dashboard now reads for every portfolio number
  // (app/api/profile/collection-stats/route.ts went cache-first on 2026-09-12,
  // because the live aggregate cannot complete on a large wallet).
  //
  // ⚠ WHY NOTHING ELSE CAN SEE THIS, and it is not the Ownership gap again — it
  // is its MIRROR. That arm catches a pipeline that fails and writes nothing.
  // This one catches a pipeline that SUCCEEDS, WRITES ROWS, AND STILL LOSES:
  // `reconcile-saved-wallet-stats` sweeps a bounded batch under a soft deadline
  // and COMMITS the partial result, so it is working-as-designed on every run
  // while the backlog behind it grows without limit. Measured 2026-09-12, the
  // three instruments that exist all read healthy through a 16-hour drain:
  //   * Pipeline Silence — the cron fired every hour, exactly on time.
  //   * detect_stalled_pipelines() — keys on recency; the runs are recent.
  //   * the success-coverage arm below — its predicate is zero-successes AND
  //     zero-rows-written, and this pipeline is the NAMED reason that `AND`
  //     exists (see its comment: a partial sweep reports ok=false with its work
  //     committed, and was 2 of the 4 false positives that guard removed).
  // So the one arm that could have fired is deliberately, correctly blind here.
  // ⛔ Do NOT "fix" that by loosening the rows_written guard — it would restore
  // 4 known false positives to catch this one thing, and this arm is the cheaper
  // trade: it asks the outcome question instead ("is the data actually fresh"),
  // which is the same move Ownership Index Freshness makes one pipeline wide.
  //
  // ⭐ THE METRIC IS THE PIPELINE'S OWN, and that is the point: every run writes
  // `extra.oldest_cache_h` — the age of the oldest cached row it can see. That
  // is not a proxy for the user-visible quantity, it IS the user-visible
  // quantity: the dashboard stamps "as of Nh ago" off the very same columns, so
  // this arm reads the caption the product is printing.
  //
  // THRESHOLDS ARE CONTRACT-DERIVED, THEN CHECKED AGAINST HISTORY — not fitted
  // to it. The cron fires hourly and only considers rows older than
  // `min_age_minutes` (360), so the design guarantee is ~6h plus one sweep; the
  // post-drain p50 is 0.9h. 12h therefore means a full cycle was missed.
  // Replayed over all 79 runs in retention (2026-09-09 → 09-12): the 74 runs
  // DURING the known 16h drain hit p50 7.0h / max 17.0h and would have warned
  // 14 times; the 5 runs after it hit p50 0.9h / max 6.2h and would have warned
  // ZERO times. ⚠ The quiet side is only 5 runs — thin, and stated as thin.
  // ⚠ 24h (crit) has NEVER fired, including through that drain, and is NOT
  // calibrated: it is deliberately above the worst thing ever observed, so it
  // means "the drain is losing to the inflow", not "the drain is deep".
  //
  // ⚠ THE READING AGES TOO. `oldest_cache_h` was true when its run took it and
  // can only have gotten WORSE since, so the arm reports
  // `oldest_cache_h + (now - started_at)` — a LOWER BOUND, labelled as one. This
  // is also what keeps the arm honest if the cron stops: a 14h-old reading of 5h
  // is a 19h-old cache, not a 5h one. Pipeline Silence still owns the cadence
  // question; this never becomes a second cadence check.
  try {
    const drainWarn = thr("Portfolio Cache Drain", "warn_at", 12);
    const drainCrit = thr("Portfolio Cache Drain", "crit_at", 24);
    const { data: drainRows, error: drainErr } = await supabase
      .from("pipeline_runs")
      .select("started_at, extra")
      .eq("pipeline", "reconcile-saved-wallet-stats")
      .order("started_at", { ascending: false })
      .limit(1);

    if (drainErr) {
      const sat = isSaturationError(drainErr.message);
      checks.push({
        name: "Portfolio Cache Drain",
        status: sat ? "warn" : "critical",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(drainErr.message)}`,
      });
    } else if (!drainRows || drainRows.length === 0) {
      // Same reasoning as Ownership above: pipeline_runs prunes at ~73h, so an
      // empty result means the reconciler has not run inside the retention
      // window — strictly worse than the crit threshold, not an absence of news.
      checks.push({
        name: "Portfolio Cache Drain",
        status: "critical",
        detail:
          "reconcile-saved-wallet-stats has no run within pipeline_runs retention (~73h) — " +
          "every portfolio number on the dashboard is at least that stale.",
      });
    } else {
      const raw = (drainRows[0] as { extra?: Record<string, unknown> | null }).extra
        ?.oldest_cache_h;
      const reported = raw === null || raw === undefined ? null : Number(raw);
      const readingAgeH =
        (now.getTime() - new Date(drainRows[0].started_at as string).getTime()) /
        3_600_000;

      if (reported === null || !Number.isFinite(reported)) {
        // ⚠ UNREADABLE, NOT ZERO. The key is written by
        // reconcile_all_saved_wallet_stats(); a version that stops emitting it
        // would otherwise silently park this arm at "ok" forever, which is the
        // exact shape — a failed read rendering as an answer — the rest of this
        // route exists to refuse. `value` is omitted rather than zeroed.
        checks.push({
          name: "Portfolio Cache Drain",
          status: "warn",
          detail:
            "Last reconcile run published no `extra.oldest_cache_h` — the cache depth is " +
            `UNREADABLE, not zero (run ${readingAgeH.toFixed(1)}h ago).`,
        });
      } else {
        const effective = reported + readingAgeH;
        checks.push({
          name: "Portfolio Cache Drain",
          status:
            effective < drainWarn
              ? "ok"
              : effective < drainCrit
                ? "warn"
                : "critical",
          detail:
            `Oldest portfolio cache >= ${effective.toFixed(1)}h ` +
            `(${reported.toFixed(1)}h when measured, reading ${readingAgeH.toFixed(1)}h old). ` +
            "Lower bound: the cache can only have aged since. " +
            `Dashboard captions read from these same columns. warn>=${drainWarn}h crit>=${drainCrit}h`,
          value: `>=${effective.toFixed(1)}h`,
        });
      }
    }
  } catch (e: any) {
    const sat = isSaturationError(e?.message);
    checks.push({
      name: "Portfolio Cache Drain",
      status: sat ? "warn" : "critical",
      detail: exceptionDetail(e),
    });
  }

  try {
    // Scope to CANONICAL Top Shot (integer-pair external_id), latest-per-edition,
    // split by printing class. sentinel_fmv_confidence_rows(collection) can only
    // filter by collection_id, so a TS-scoped call still folds in ~6.4k inert UUID
    // dupes (all NO_DATA). The canonical helper excludes the dupes via the
    // external_id pattern; the _split variant further separates BASE (setID:playID)
    // from PARALLEL (::subID) printings. Threshold is on BASE HIGH+MED only:
    // parallels are ~28% of the canonical set, sit at ~10% HIGH+MED because they
    // are rare printings that trade seldom, and are still growing as Stage-B
    // cataloguing proceeds — so a combined ratio FALLS as cataloguing SUCCEEDS and
    // can't be thresholded. Base baseline is ~25% HIGH+MED; a warn there means
    // base-edition FMV quality slipped, which is a real signal.
    const { data, error } = await supabase.rpc(
      "sentinel_fmv_confidence_canonical_ts_split",
    );
    if (error) {
      // ⚠ Was `RPC error (${message})` with no marker (fixed 2026-09-13, one of
      // the two instances blind-checks.ts names in its header). The Blackout arm
      // still caught it by condition, but the line a HUMAN reads said nothing
      // about being inconclusive while every sibling arm did.
      const sat = isSaturationError(error.message);
      checks.push({
        name: "FMV Confidence (canonical TS)",
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}RPC error (${error.message})`,
      });
    } else if (data) {
      const rows: any[] = data;
      const tally = (printing: string, confidences?: string[]) =>
        rows
          .filter(
            (r) =>
              r.printing === printing &&
              (!confidences || confidences.includes(r.confidence)),
          )
          .reduce((s: number, r: any) => s + Number(r.count || 0), 0);

      const baseTotal = tally("base");
      const parTotal = tally("parallel");
      const total = baseTotal + parTotal;
      const baseHighMed = tally("base", ["HIGH", "MEDIUM"]);
      const parHighMed = tally("parallel", ["HIGH", "MEDIUM"]);
      const pct = (n: number, d: number) =>
        d > 0 ? ((n / d) * 100).toFixed(1) : "0";

      // A population of ZERO is not a share of zero. If the tally came back with
      // no canonical base editions, `pct` would render "0" and the arm would
      // publish "BASE HIGH+MED: 0%" — a measured collapse in accuracy — when the
      // truth is that there was nothing to measure. Those are different claims and
      // only one of them is actionable. Withhold the number.
      if (baseTotal === 0) {
        checks.push({
          name: "FMV Confidence (canonical TS)",
          status: "warn",
          detail:
            `Tally returned no canonical base editions (parallel rows: ${parTotal}). ` +
            `The HIGH+MED share is unmeasurable, not zero.`,
        });
      } else {
        const basePct = Number(pct(baseHighMed, baseTotal));
        checks.push({
          name: "FMV Confidence (canonical TS)",
          status:
            basePct >= thr("FMV Confidence (canonical TS)", "warn_at", 25)
              ? "ok"
              : "warn",
          detail:
            `BASE HIGH+MED: ${pct(baseHighMed, baseTotal)}% (HIGH ${tally("base", ["HIGH"])} of ${baseTotal}) | ` +
            `PARALLEL HIGH+MED: ${pct(parHighMed, parTotal)}% (${parTotal} editions, ~${pct(parTotal, total)}% of canonical) | ` +
            `combined ${pct(baseHighMed + parHighMed, total)}% across ${total}` +
            ` (as of the hourly edition_fmv_current refresh)`,
          value: `${basePct}% base high+med`,
        });
      }
    } else {
      // THREE states, not two. `error` null with `data` null is a read that
      // returned no payload — it is NOT an error and it is NOT a zero tally.
      // Without this branch the arm pushed nothing and DISAPPEARED from the
      // sentinel, which is the unfalsifiable-alert class: the headline accuracy
      // metric would read as "not among today's problems" precisely when it
      // could not be read at all. Never substitute a number here.
      checks.push({
        name: "FMV Confidence (canonical TS)",
        status: "warn",
        detail:
          "RPC returned no payload (no error, no rows) — confidence split is unreadable, not zero.",
      });
    }
  } catch (e: any) {
    checks.push({
      name: "FMV Confidence (canonical TS)",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  try {
    // DISTINCT live editions that have a snapshot — NOT total fmv_snapshots rows,
    // and NOT count(*) FROM editions (which folds in ~6.5k inert UUID-keyed TS
    // rows the dupe trigger neuters — 24% of the raw denominator that can never
    // legitimately carry an FMV, so it drifts every time the GQL writer leaks one).
    // sentinel_edition_coverage() scopes the denominator to live editions and
    // reports the inert bucket separately.
    //
    // ⚠ SINCE 2026-09-13 THE NUMERATOR IS A LOWER BOUND, and the detail says so.
    // The RPC used to LEFT JOIN every edition to the `fmv_current` VIEW — a
    // DISTINCT ON over ~1.2M fmv_snapshots rows with heap fetches, measured at
    // ~71,800 buffers and 6.5 s MEAN per sweep (320 calls, max 29.8 s) — to
    // learn nothing but existence, and it timed out precisely when the DB was
    // saturated: the probe was the load. It now reads `edition_fmv_current`
    // (one row per edition that has ever had a snapshot, refreshed hourly by
    // series-detail-rollup), so an edition whose FIRST snapshot postdates the
    // last refresh counts as uncovered until the next one. Staleness can only
    // UNDER-report coverage, so it cannot satisfy the 90% threshold falsely.
    const { data: covRows, error: covErr } = await supabase.rpc(
      "sentinel_edition_coverage",
    );
    const rows: any[] = covRows || [];
    const live = rows.find((r) => r.scope === "live");
    const inert = rows.find((r) => r.scope === "inert_ts_uuid");
    // 2026-11-09: legacy Candy collections catalogued by the census (11-08) are their own scope
    // (migration audit_20261109_sentinel_coverage_scopes_candy_legacy_catalog). The FMV writer
    // prices a Candy edition only once it sells, so ~21.7k never-sold catalogue rows held this arm
    // at 74 % WARN and it could no longer report a real writer gap. Printed beside the headline,
    // never dropped; absent on an older RPC, in which case nothing is said about it.
    const candyLegacy = rows.find((r) => r.scope === "candy_legacy_catalog");
    const liveEditions = Number(live?.editions || 0);
    const liveWithFmv = Number(live?.with_fmv || 0);
    // Same rule as the confidence arm: a zero DENOMINATOR is not 0% coverage.
    // `liveEditions` is 0 when the RPC came back without a "live" scope row, which
    // is a read that did not deliver — publishing "0%" turns that into a reportable
    // collapse. Emit no percentage at all in that case.
    if (!covErr && liveEditions === 0) {
      checks.push({
        name: "Edition Coverage",
        status: "warn",
        detail:
          "Coverage RPC returned no live-scope row, so the denominator is unknown. " +
          "Coverage is unmeasurable, not zero.",
      });
    } else {
      const coverage =
        liveEditions > 0
          ? ((liveWithFmv / liveEditions) * 100).toFixed(1)
          : "0";
      checks.push({
        name: "Edition Coverage",
        status: covErr
          ? "warn"
          : Number(coverage) >= thr("Edition Coverage", "warn_at", 90)
            ? "ok"
            : "warn",
        detail: covErr
          ? `${isSaturationError(covErr.message) ? INCONCLUSIVE : ""}Coverage RPC error: ${covErr.message}`
          : `${liveWithFmv} of ${liveEditions} live editions have an FMV snapshot (${coverage}%)` +
            ` — excludes ${Number(inert?.editions || 0)} inert UUID-keyed TS rows` +
            (candyLegacy
              ? ` · Candy legacy catalogue counted separately: ${Number(candyLegacy.with_fmv || 0)} of ${Number(candyLegacy.editions || 0)} priced (a Candy edition is priced once it has a sale)`
              : "") +
            ` (lower bound: read from edition_fmv_current, refreshed hourly — a first snapshot younger than the last refresh counts as uncovered)`,
        value: `${coverage}%`,
      });
    }
  } catch (e: any) {
    checks.push({
      name: "Edition Coverage",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // ── Chain Arrival Nodes (2026-10-10, known-issues #181) ─────────────────────
  // run_chain_arrival_lane reads Flow's historical spork nodes. Since
  // 20261010104104 a call that never connects is a FREE retry (like a 503), so
  // a node that stays dark no longer kills probes -- it parks them, the lane
  // keeps logging ok:true, and nothing else alarms. On 10-09/10 the mainnet24,
  // 25 and 26 nodes all stopped completing a TCP handshake. This check is the
  // alarm that free retry removed: probes still waiting on a transport failure
  // after 6 h mean a node is down, not blipping.
  try {
    const sixHoursAgo = new Date(now.getTime() - 6 * 3_600_000).toISOString();
    const { count: parked, error: parkedErr } = await supabase
      .from("chain_arrival_probes")
      .select("nft_id", { count: "exact", head: true })
      .in("status", ["floor", "bisect", "window", "walk"])
      .like("last_error", "Timeout of % ms reached.%HTTP Request/Response time: 0.0%")
      .lt("created_at", sixHoursAgo);
    if (parkedErr) {
      checks.push({
        name: "Chain Arrival Nodes",
        status: "warn",
        detail: `${isSaturationError(parkedErr.message) ? INCONCLUSIVE : ""}probe read failed: ${parkedErr.message}`,
      });
    } else if (parked == null) {
      checks.push({
        name: "Chain Arrival Nodes",
        status: "warn",
        detail: "probe count came back without a count -- unmeasured, not zero",
      });
    } else {
      checks.push({
        name: "Chain Arrival Nodes",
        status: parked > 0 ? "warn" : "ok",
        detail: parked > 0
          ? `${parked} chain-arrival probe(s) older than 6 h are parked on a connect that never completes -- a historical spork node is down (known-issues #181)`
          : "no probe parked on a dead spork node",
        value: parked,
      });
    }
  } catch (e: any) {
    checks.push({
      name: "Chain Arrival Nodes",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // TS edition-writer leak tripwire — inert UUID-keyed Top Shot edition rows
  // created in the last 48h. Canonical TS external_id is the integer pair
  // "set:play" (never contains '-'); UUID-keyed rows always do, so '%-%' is an
  // exact proxy for external_id !~ '^[0-9]+:[0-9]+$'. Those rows are made inert
  // by editions_block_topshot_uuid_dupe_trg, so a high count means the GQL
  // ingest writer is hitting the UUID fallback (set.flowId/play.flowID arriving
  // null from searchMarketplaceTransactions). See handoff 2026-05-29 #2/#4.
  try {
    const since48h = new Date(
      now.getTime() - 48 * 60 * 60 * 1000,
    ).toISOString();
    // ⚠ THIS TRIPWIRE USED TO REPORT "ok" FROM A FAILED READ, and the `catch`
    // below looks like it covers that and does not.
    //
    // The count was destructured WITHOUT `error`, then `inertUuid || 0` made a
    // failed read `n = 0`, which is `< warn_at` — so the arm published **ok**.
    // supabase-js RESOLVES on a query error rather than throwing, so the
    // surrounding `try/catch` never sees it: the exception branch only fires for
    // a genuine throw. That is the shape CLAUDE.md names — "a guard (`?? 0` on a
    // count makes a check fail OPEN)" — sitting on the sentinel itself, which is
    // the report Trevor actually reads.
    //
    // ⚠ Swept the whole file before changing this one: 13 reads DO destructure
    // `error` (the control), and the other three unchecked ones are safe by
    // design — the threshold-config read falls back to hardcoded defaults *"so a
    // config gap can never silently disable a check"*, the ownership-rollup read
    // only enriches a detail STRING whose default is already the conservative
    // sentence, and a failed suppressions read yields an EMPTY suppression set,
    // which makes MORE arms fire, not fewer. This was the only one that failed
    // open.
    const { count: inertUuid, error: inertErr } = await supabase
      .from("editions")
      .select("id", { count: "exact", head: true })
      .eq("collection_id", "95f28a17-224a-4025-96ad-adf8a4c63bfd")
      .like("external_id", "%-%")
      .gte("created_at", since48h);
    if (inertErr || typeof inertUuid !== "number") {
      // Matches the "Pipeline Success Coverage" convention already in this file:
      // an arm that could not be EVALUATED says so, and is never reported as a
      // measured pass. `value` is omitted rather than zeroed — a fabricated 0
      // here is exactly what made the failure invisible.
      checks.push({
        name: "TS Edition Writer Leak (48h)",
        status: "warn",
        detail: `INCONCLUSIVE — the inert-UUID edition count could not be read (${inertErr?.message ?? "count was not a number"}), so the tripwire was not evaluated.`,
      });
    } else {
      const n = inertUuid;
      const leakWarn = thr("TS Edition Writer Leak (48h)", "warn_at", 250);
      const leakCrit = thr("TS Edition Writer Leak (48h)", "crit_at", 2000);
      checks.push({
        name: "TS Edition Writer Leak (48h)",
        status: n < leakWarn ? "ok" : n < leakCrit ? "warn" : "critical",
        detail: `${n} inert UUID-keyed TS edition rows created in last 48h (integer-pair "set:play" is canonical; these get nulled by the dupe trigger). High count = ingest GQL writer hitting the UUID fallback.`,
        value: n,
      });
    }
  } catch (e: any) {
    checks.push({
      name: "TS Edition Writer Leak (48h)",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // Pipeline SILENCE tripwire — absence-of-runs, not failures. The daytime
  // monitor only scans pipeline_runs for ok=false, so a pipeline whose external
  // (cron-job.org) trigger stops firing goes undetected (e.g. topshot-sales-
  // indexer silent 01:32-08:02 UTC on 2026-05-31). detect_stalled_pipelines()
  // returns active pipeline_cadence_watchlist entries past their
  // max_silent_minutes as JSON rows {pipeline, severity, silent_minutes,
  // max_silent_minutes, last_run}. High-severity stalls page (critical).
  try {
    const { data, error } = await supabase.rpc("detect_stalled_pipelines");
    // ⚠ FAIL CLOSED ON SHAPE. detect_stalled_pipelines returns scalar `jsonb`
    // (pg_proc 2026-08-25), so a non-array payload used to coerce to [] and this
    // tripwire then reported status "ok" with "All watchlisted pipelines running
    // within their max-silent window" — a fabricated healthy claim built out of a
    // payload it could not read. Structurally an array today (its body ends
    // `coalesce(jsonb_agg(...), '[]'::jsonb)`), so this is prospective hardening.
    // Folded into the error branch because a payload this arm cannot parse and an
    // error mean the same thing here: the tripwire did not evaluate.
    if (error || !Array.isArray(data)) {
      const shape = data === null ? "null" : typeof data;
      // ⚠ Marked INCONCLUSIVE on a saturation error (2026-12-23), as Pipeline Success
      // below has been since 09-13. Without the marker the Measurement Blackout arm,
      // which counts warns carrying it, saw one blind tripwire fewer than there were:
      // the same Supabase 522 counted 5 blind arms through Success and 4 through here.
      const sat = error ? isSaturationError(error.message) : false;
      checks.push({
        name: "Pipeline Silence",
        status: "warn",
        detail: error
          ? `${sat ? INCONCLUSIVE : ""}RPC error: ${error.message}`
          : `RPC returned an unexpected payload shape (${shape}, expected array) — the tripwire did not evaluate`,
      });
    } else {
      const stalled: any[] = data;
      const high = stalled.filter((s) => s.severity === "high");
      const status =
        high.length > 0 ? "critical" : stalled.length > 0 ? "warn" : "ok";
      const detail =
        stalled.length === 0
          ? "All watchlisted pipelines running within their max-silent window"
          : stalled
              .map((s) => {
                // ⚠ `silent_minutes` is NULL when detect_stalled_pipelines() found NO
                // run at all in `pipeline_runs`, which retains only ~73h. That is the
                // MOST SEVERE silence this arm can report, and it rendered as the
                // literal string "silent nullm" — which reads as a cosmetic template
                // bug and gets skimmed past, so the worst case was the least legible.
                // Measured 2026-08-22: `candy-editions-ingest` last ran 08-19 08:40Z
                // (three consecutive missed daily ticks, on a collection public since
                // 2026-07-31) and the alert said `silent nullm`.
                //
                // ⚠ DO NOT substitute a number here. The RPC cannot distinguish
                // "stalled past the retention window" from "never ran once", so any
                // figure would be invented — the fabricated-number shape this repo
                // tracks. Name both possibilities instead, and name neither as fact.
                const silence =
                  s.silent_minutes == null
                    ? "silent beyond the pipeline_runs retention window (never ran, or stalled past it)"
                    : `silent ${s.silent_minutes}m`;
                return `${s.pipeline} ${silence} (>${s.max_silent_minutes}m, ${s.severity})`;
              })
              .join("; ");
      checks.push({
        name: "Pipeline Silence",
        status,
        detail,
        value: stalled.length,
      });
    }
  } catch (e: any) {
    checks.push({
      name: "Pipeline Silence",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // Pipeline Success (long horizon) — the OPT-IN second arm the 2026-08-29T0130Z
  // filing asked for. Pipeline Silence reads max(started_at) with no `ok` filter,
  // so a pipeline that RUNS and FAILS keeps its silence clock green: it reported
  // ALL CLEAR through a 7-hour total outage and hid topshot-fmv-populate at 1,065
  // minutes without a success. Flipping Silence to last-success was measured and
  // REFUTED (21 of 83 arms would have breached in 48 h, because max_silent_minutes
  // was tuned against last-run), so this is a separate per-pipeline threshold,
  // `pipeline_cadence_watchlist.max_minutes_without_success`, NULL = not armed,
  // seeded from each pipeline's own measured ok-gap (migration 20260904012510).
  // Coverage (below) is the 90-minute "zero ok AND zero rows" window; this is the
  // hours-to-days horizon that only asks "when did this last succeed".
  //
  // ⚠ Same fail-closed shape as Silence: an RPC error or a non-array payload is
  // a tripwire that did not evaluate, never an "all succeeding" claim.
  try {
    const { data, error } = await supabase.rpc("detect_pipelines_without_success");
    if (error || !Array.isArray(data)) {
      const shape = data === null ? "null" : typeof data;
      // ⚠ Marked INCONCLUSIVE on a saturation error (2026-09-13): this branch
      // used to say "RPC error: canceling statement due to statement timeout"
      // with no marker, so the Measurement Blackout arm — which counts warns
      // carrying the marker — could not see this tripwire go blind. On the
      // 09:51 PT sweep four arms were blind and only three were counted.
      const sat = error ? isSaturationError(error.message) : false;
      checks.push({
        name: "Pipeline Success",
        status: "warn",
        detail: error
          ? `${sat ? INCONCLUSIVE : ""}RPC error: ${error.message}`
          : `RPC returned an unexpected payload shape (${shape}, expected array) — the tripwire did not evaluate`,
      });
    } else {
      const failing: any[] = data;
      const high = failing.filter((s) => s.severity === "high");
      const status = high.length > 0 ? "critical" : failing.length > 0 ? "warn" : "ok";
      const detail =
        failing.length === 0
          ? "Every armed pipeline has succeeded inside its own no-success window"
          : failing
              .map((s) => {
                // ⚠ NULL `minutes_without_success` means NO ok run inside the ~73 h
                // pipeline_runs retention — the most severe reading, and not a
                // number to invent (the "silent nullm" lesson on the arm above).
                const age =
                  s.minutes_without_success == null
                    ? "no successful run inside the pipeline_runs retention window"
                    : `${s.minutes_without_success}m since the last success`;
                return `${s.pipeline} ${age} (>${s.max_minutes_without_success}m, ${s.severity})`;
              })
              .join("; ");
      checks.push({ name: "Pipeline Success", status, detail, value: failing.length });
    }
  } catch (e: any) {
    checks.push({
      name: "Pipeline Success",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // Pipeline Success Coverage — the COMPLEMENT of Pipeline Silence above, and the
  // reason it exists is that the two questions are not the same one.
  //
  // ⚠ A cadence arm watches SILENCE, and a FAILING run still writes a
  // pipeline_runs row. So a watchlisted pipeline can fail 100% of its runs for
  // days with every cadence instrument green — the cron fired exactly on time, it
  // just produced nothing once it got there. Measured 2026-08-17: `apply-fmv-
  // haircut` and `match-topshot-players` were BOTH on the active watchlist and
  // BOTH failed every run for 3+ days with nothing firing. `Ownership Index
  // Freshness` above is this same gap solved one pipeline wide; this is that
  // generalized to every watchlisted pipeline.
  //
  // ⚠ THE PREDICATE IS "ZERO SUCCESSES **AND** ZERO ROWS WRITTEN", NOT
  // "fail_count > 0", AND NOT ZERO-SUCCESSES ALONE. Both weaker forms were
  // measured against 20 days of history before this shipped:
  //   - `fail_count > 0` fires constantly on pipelines that are WORKING
  //     (`refresh_wmc_fmv_changed` runs at a 32.6% failure rate and writes
  //     409,110 rows). Useless.
  //   - zero-successes alone produced 4 false positives in 20 days, every one a
  //     pipeline degrading gracefully BY DESIGN: `reconcile-saved-wallet-stats`
  //     reports ok=false on a soft-deadline partial sweep whose work is committed
  //     (wrote 7 and 19 rows on the two days it fired), and `candy-offers-indexer`
  //     likewise (12 and 14 rows).
  // Adding the rows_written guard removed 4 of 4 of those and kept 5 of 5 genuine
  // outages (`match-topshot-players`, `apply-fmv-haircut`, `compute-pinnacle-pack-ev`
  // — all zero-row). That is the same `rows_written > 0` discriminator the
  // Ownership arm turns on, and it is what makes this arm quiet enough to read.
  //
  // ⚠ rows_written is a null instrument ON ITS OWN (dispatchers, heartbeats and MV
  // refreshers legitimately write 0), which is why it is an AND with zero-successes
  // and never a standalone test. A heartbeat that writes nothing but SUCCEEDS
  // cannot fire this arm.
  //
  // Scope is `pipeline_cadence_watchlist WHERE is_active` deliberately — it
  // inherits the operator's existing curation, so the arm cannot fire on something
  // nobody chose to monitor. A pipeline that did not run AT ALL is out of scope by
  // construction (runs = 0): that is Pipeline Silence's job, above.
  //
  // SUPPRESSION is `pipeline_alert_suppression` — the existing, expiring, curated
  // mechanism, reused rather than reinvented, so a known-broken-but-blocked
  // pipeline can be acknowledged for a bounded window:
  //   insert into pipeline_alert_suppression (pipeline, reason, expires_at)
  //   values ('<name>', '<why>', now() + interval '90 days');
  // ⚠ Check what SURVIVES a suppression before writing one: suppressing here does
  // NOT silence Pipeline Silence for that pipeline, so cadence coverage remains.
  //
  // ⚠ SOURCE IS THE ROLLUP, AND IT LAGS. pipeline_runs holds ~3k rows over 24h,
  // which is OVER PostgREST's 1000-row cap — aggregating it directly would
  // silently truncate and make the arm UNDER-report. pipeline_runs_daily is the
  // indefinite rollup, but it refreshes only every 6h (`11 */6 * * *`), so per the
  // standing rule its `refreshed_at` age is stated in the detail on every reading.
  // Consequence: a pipeline that recovered within the last ~6h can still read
  // broken here. Do NOT use this arm to confirm a recovery — read pipeline_runs
  // directly for that.
  //
  // The window is `day >= yesterday`, i.e. 24-48h of wall clock depending on the
  // hour. Wider is the SAFE direction: more elapsed time means more chances for a
  // healthy pipeline to have succeeded once, so the arm gets quieter, never noisier.
  //
  // ⚠ THE WINDOW MUST STAY WIDER THAN THE SLOWEST WATCHLISTED CADENCE, and today it
  // is — measured 2026-08-17, the longest `max_silent_minutes` on the ACTIVE
  // watchlist is 1800 (1.3 days), so every current entry fits inside 24-48h with
  // margin. A pipeline slower than the window FLAPS: it has `runs > 0` only on the
  // day it runs and drops out as `runs = 0` (out of scope, correctly, since that is
  // Pipeline Silence's question) for the rest of its period — so the arm reports it
  // one day in seven and says nothing on the other six.
  // ⚠ That is an ERGONOMIC weakness, NOT a dishonest one, and the distinction is
  // load-bearing because the fix differs. The healthy detail below is scoped to
  // "pipelines THAT RAN since <day>", so on the silent days the arm makes no claim
  // about the absent pipeline — it is not vouching for it. The cost is that you
  // hear about a weekly failure once a week with a six-day gap, which is weaker
  // than continuous coverage but strictly better than no coverage.
  // If a weekly/monthly pipeline is ever watchlisted, take the window from
  // `max_silent_minutes` (e.g. max(48h, 2x cadence)) rather than widening this
  // constant for everyone; the rollup is indefinite so a longer window costs only
  // rows, and the 1000-row cap guard below already covers that.
  // ⚠ There is NO live case today. `topshot-wmc-fossil-drain` was the one candidate
  // (weekly, 3 consecutive zero-output failures) and it was UNSCHEDULED on
  // 2026-08-17 once its fossil population was measured at exactly zero, so it can
  // no longer produce runs at all. The rule above is retained as guidance for the
  // next long-cadence pipeline, NOT as a description of anything currently watched —
  // every active watchlist entry sits inside the window (longest max_silent_minutes
  // measured 2026-08-17: 1800, i.e. 1.3 days).
  // docs/overnight/inbox/2026-08-17T1656Z-the-fossil-drain-times-out-proving-emptiness-and-nothing-watches-it.md
  try {
    const scWarn = thr("Pipeline Success Coverage", "warn_at", 1);
    // 3 = one above the worst 48h window observed in the 20 days to 2026-08-17
    // (max 2, and 0 on 11 of those days) — i.e. "worse than anything yet seen".
    // ⚠ critical FAILS the GHA job, and this repo has already learned what a
    // permanently-red scheduled workflow costs (edge-fn-drift went unread for a
    // week while correctly reporting a real defect). Keep this above the observed
    // ceiling; a single blocked pipeline must never escalate to a red build.
    const scCrit = thr("Pipeline Success Coverage", "crit_at", 3);

    const { data: wlRows, error: wlErr } = await supabase
      .from("pipeline_cadence_watchlist")
      .select("pipeline")
      .eq("is_active", true);
    if (wlErr) throw new Error(`watchlist read: ${wlErr.message}`);
    const watched: string[] = (wlRows ?? [])
      .map((r: any) => r.pipeline)
      .filter(Boolean);

    if (watched.length === 0) {
      // An empty watchlist is not "everything is fine" — it is "we measured
      // nothing". Saying ok here would be the failed-read-renders-as-an-answer
      // class on a monitoring arm.
      checks.push({
        name: "Pipeline Success Coverage",
        status: "warn",
        detail:
          "INCONCLUSIVE — pipeline_cadence_watchlist returned no active rows, so success coverage was not evaluated",
      });
    } else {
      const { data: supRows } = await supabase
        .from("pipeline_alert_suppression")
        .select("pipeline, expires_at");
      // expires_at NULL = permanent suppression; a past expiry is spent.
      const suppressed = new Set<string>(
        (supRows ?? [])
          .filter(
            (r: any) =>
              !r.expires_at || new Date(r.expires_at).getTime() > now.getTime(),
          )
          .map((r: any) => r.pipeline),
      );

      const fromDay = new Date(now.getTime() - 86_400_000)
        .toISOString()
        .slice(0, 10);
      const { data: rollRows, error: rollErr } = await supabase
        .from("pipeline_runs_daily")
        .select(
          "pipeline, runs, ok_count, rows_written, last_error, refreshed_at",
        )
        .gte("day", fromDay)
        .in("pipeline", watched);
      if (rollErr) throw new Error(`rollup read: ${rollErr.message}`);

      const rows: any[] = rollRows ?? [];
      if (rows.length >= 1000) {
        // The documented PostgREST cap. At 2 days x ~83 watched pipelines the real
        // ceiling is ~166, so hitting 1000 means the shape changed underneath this
        // arm and the aggregate below would be computed from a truncated read.
        // Report that rather than publish a count derived from partial data.
        checks.push({
          name: "Pipeline Success Coverage",
          status: "warn",
          detail: `INCONCLUSIVE — pipeline_runs_daily read hit the 1000-row cap (${rows.length}); aggregate would be truncated`,
        });
      } else if (rows.length === 0) {
        checks.push({
          name: "Pipeline Success Coverage",
          status: "warn",
          detail: `INCONCLUSIVE — no pipeline_runs_daily rows since ${fromDay} for ${watched.length} watchlisted pipelines`,
        });
      } else {
        const agg = new Map<
          string,
          { runs: number; oks: number; rw: number; err: string | null }
        >();
        let refreshedAt = 0;
        for (const r of rows) {
          const cur = agg.get(r.pipeline) ?? {
            runs: 0,
            oks: 0,
            rw: 0,
            err: null,
          };
          cur.runs += Number(r.runs ?? 0);
          cur.oks += Number(r.ok_count ?? 0);
          cur.rw += Number(r.rows_written ?? 0);
          cur.err = r.last_error ?? cur.err;
          agg.set(r.pipeline, cur);
          const t = r.refreshed_at ? new Date(r.refreshed_at).getTime() : 0;
          if (t > refreshedAt) refreshedAt = t;
        }

        // ⚠ The watchedSet re-check is deliberate belt-and-braces, not redundancy.
        // Scope is applied server-side by the .in() above, so today this filters
        // nothing — but that makes the arm's ENTIRE scope rest on one clause, and
        // widening or dropping it (or a truncated .in() list) would silently start
        // firing on pipelines nobody chose to monitor. Enforcing membership here
        // too makes the scope a property of the arm rather than of the transport.
        const watchedSet = new Set(watched);
        const dead = [...agg.entries()]
          .filter(
            ([p, a]) =>
              watchedSet.has(p) &&
              a.runs > 0 &&
              a.oks === 0 &&
              a.rw === 0 &&
              !suppressed.has(p),
          )
          .sort((a, b) => b[1].runs - a[1].runs);

        // ⚠ UPSTREAM-530 ATTRIBUTION (2026-11-18, #218). Dapper's Studio GraphQL
        // answered HTTP 530 (Cloudflare "error code: 1033", origin tunnel down)
        // from 11-17 4:23 PM PT for 30+ h. Every Studio-only lane (Golazos/Pinnacle
        // pack EV, Pinnacle catalog floor/backfill) went 0-ok/0-rows, three of
        // them crossed crit_at, and this arm turned the Sentinel job RED and paged
        // telegram+email on EVERY sweep for an outage nobody here can fix — the
        // exact "a blocked pipeline must never escalate to a red build" case the
        // crit comment above forbids. Such a pipeline is STILL counted (`value`)
        // and STILL named, tagged "upstream 530", and the arm never reads below
        // WARN while one exists — the same floor the pack-sales arms keep for the
        // same outage. It only stops counting toward CRITICAL.
        // ⚠ 530 ONLY, matched as a status code. NOT 522/502/503/504 and not a
        // timeout: a Supabase `<!DOCTYPE html>` 522 is Cloudflare reporting OUR
        // database unreachable (CLAUDE.md), and those must stay critical-eligible.
        const isUpstream530 = (err: string | null) =>
          !!err && /(?:HTTP|GQL|status)\s*:?\s*530\b|error code:\s*1033\b/i.test(err);
        const deadOurs = dead.filter(([, a]) => !isUpstream530(a.err));
        const deadUpstream = dead.length - deadOurs.length;

        // Stated on every reading, healthy or not — the rollup's recency is part
        // of the answer, not a footnote (a 6h-stale "all clear" is a weaker claim
        // than a fresh one, and the reader cannot tell without this).
        const ageMin = refreshedAt
          ? Math.round((now.getTime() - refreshedAt) / 60_000)
          : null;
        const ageNote =
          ageMin === null ? "rollup age unknown" : `rollup ${ageMin}m old`;
        const suppNote =
          suppressed.size > 0 ? `, ${suppressed.size} suppressed` : "";

        checks.push({
          name: "Pipeline Success Coverage",
          status:
            deadOurs.length >= scCrit
              ? "critical"
              : dead.length >= scWarn || deadUpstream > 0
                ? "warn"
                : "ok",
          detail:
            dead.length === 0
              ? `All ${agg.size} watchlisted pipelines that ran since ${fromDay} produced at least one success or wrote rows (${ageNote}${suppNote})`
              : `${dead
                  .map(
                    ([p, a]) =>
                      `${p} 0/${a.runs} ok, 0 rows${isUpstream530(a.err) ? " (upstream 530, not counted toward critical)" : ""}${a.err ? ` — ${String(a.err).slice(0, 60)}` : ""}`,
                  )
                  .join("; ")} (since ${fromDay}, ${ageNote}${suppNote})`,
          value: dead.length,
          // ⭐ THIS BRANCH IS WHY `didEvaluate` EXISTS. The detail quotes each
          // dead pipeline's own `last_error`, which is very often a statement
          // timeout — so the Blackout arm's signature matched and scored this
          // arm BLIND on the 09-13 02:46 and 03:31 PT sweeps while it was
          // working perfectly and reporting a REAL dead pipeline. The read
          // succeeded; the thing it read ABOUT had failed.
          didEvaluate: true,
        });
      }
    }
  } catch (e: any) {
    const sat = isSaturationError(e?.message);
    checks.push({
      name: "Pipeline Success Coverage",
      status: sat ? "warn" : "critical",
      detail: exceptionDetail(e),
    });
  }

  // Dune spend (2026-08-22). ⚠ THIS IS THE ONLY PLACE THE DUNE METERS ARE
  // VISIBLE. The credits gauge on dune.com is not the meter that stops us — it
  // read ~900 of 2,500 on 2026-07-19 while the API was already answering
  // `HTTP 402 … configured datapoint limit`. The plan is 1,000,000 datapoints +
  // 2,500 credits per cycle, and ONE ownership walk is 684,498 datapoints
  // (68.4%), so the difference between "on pace" and "the month is gone" is a
  // single run. Warn, never page: exhausting a monthly budget is an operator
  // decision to make, not a 3am wake-up.
  try {
    const { data: dune, error: duneErr } = await supabase.rpc("dune_spend_report");
    if (duneErr) {
      const sat = isSaturationError(duneErr.message);
      checks.push({
        name: "Dune Spend (cycle)",
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(duneErr.message)}`,
      });
    } else if (!dune || typeof dune !== "object") {
      // ⚠ An unreadable meter is reported as unreadable. Rendering it as 0%
      // would be the "failed read published as a fact" class, on the one
      // instrument that says whether the month's budget still exists.
      checks.push({
        name: "Dune Spend (cycle)",
        status: "warn",
        detail: "spend report unreadable (no payload)",
      });
    } else {
      const d = dune as Record<string, any>;
      const dpPct = Number(d.cycle_datapoints_pct);
      const elapsedPct = Number(d.cycle_elapsed_pct);
      const creditsLeft = d.credits_est_left == null ? null : Number(d.credits_est_left);
      const creditCap = d.cycle_credit_cap == null ? null : Number(d.cycle_credit_cap);
      const creditPct =
        creditsLeft != null && creditCap ? Math.round(100 * (1 - creditsLeft / creditCap)) : null;
      // Two independent ways to be in trouble, and a lane can be in the second
      // without ever touching the first: spend past the cap, or spend at a rate
      // that reaches it before the cycle ends.
      const overspent = Number.isFinite(dpPct) && dpPct >= 95;
      const offPace = d.on_pace === false && Number.isFinite(dpPct) && dpPct > elapsedPct + 20;
      const creditsGone = creditPct != null && creditPct >= 90;
      const lanes: any[] = Array.isArray(d.by_pipeline) ? d.by_pipeline : [];
      const spent = lanes
        .filter((l) => Number(l.datapoints_cycle) > 0)
        .map((l) => `${l.pipeline}=${Number(l.datapoints_cycle).toLocaleString("en-US")}dp`)
        .join(", ");
      // 2026-11-19: EXHAUSTED + PAUSED is the configured stop TAKING EFFECT -- every Dune lane paces at 0
      // until the reset, and nothing is left to act on. Reading WARN for the rest of the cycle (25 days on
      // 11-19) kept the whole sweep WARN on every run: the chronic-warn shape this file's header names as
      // the reason a real incident's Telegram looked like routine noise. It reads ok with the detail
      // unchanged; spend past the cap WITHOUT the pause in effect still warns (the stop has not engaged).
      const stopInEffect = d.paused === true && Number.isFinite(dpPct) && dpPct >= 100;
      checks.push({
        name: "Dune Spend (cycle)",
        status: stopInEffect ? "ok" : overspent || creditsGone || offPace ? "warn" : "ok",
        detail:
          `${Number.isFinite(dpPct) ? dpPct : "?"}% of datapoints at ` +
          `${Number.isFinite(elapsedPct) ? elapsedPct : "?"}% of the cycle` +
          // ⚠ 2026-11-18: credits_est_* is credits_per_execution × LANE executions.
          // It cannot see queries run by hand (the Dune connector), so on 11-18 it
          // read "~0% of credits" while Dune's own meter read 4,000 / 4,000 used.
          // Say what it counts rather than publish it as the account's spend.
          (creditPct != null ? `; ~${creditPct}% of credits by lane executions (est; hand-run queries not counted)` : "") +
          `; ${d.days_left_in_cycle ?? "?"}d left` +
          (spent
            ? `; ${spent}`
            : Number.isFinite(dpPct) && dpPct > 0
              ? "; no budgeted lane has spent — this cycle's datapoints were spent outside the lane budget (hand-run queries or unbudgeted loaders)"
              : "; no lane has spent yet") +
          (d.paused === true ? " · Dune reads PAUSED (dune_budget_state.paused)" : "") +
          // ⚠ Past 100% there is nothing left to project. The 2026-09-13 sweep read
          // "103.5% … PROJECTED TO EXHAUST BEFORE THE CYCLE ENDS" — a forecast of a
          // state already reached, on a lane whose every tick logs
          // `budget_stopped: true`. That is the configured stop the header comment
          // names, and the copy must say so rather than predict it.
          (Number.isFinite(dpPct) && dpPct >= 100
            ? " — EXHAUSTED: the cycle cap is spent and every Dune lane paces at 0 until the reset (a configured stop, not a failure)"
            : offPace
              ? " — PROJECTED TO EXHAUST BEFORE THE CYCLE ENDS"
              : ""),
        value: `${Number.isFinite(dpPct) ? dpPct : "?"}%`,
      });
    }
  } catch (e: any) {
    checks.push({
      name: "Dune Spend (cycle)",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // ── pg_cron failure RATE (2026-09-09) ─────────────────────────────────────
  // ⭐ THIS SURFACE WAS COMPLETELY UNWATCHED. Every other arm in this file reads
  // `pipeline_runs`, and a pg_cron job that fails to START never writes one —
  // `log_pipeline_run` is inside the body, which never runs. So on 2026-09-09 the
  // instance logged **399 cron failures** (262 cancelled at a statement budget,
  // 135 `job startup timeout` against `max_worker_processes = 6`) against a 7-day
  // fleet baseline of **0-3 per DAY**, and five sentinel sweeps could not see any
  // of them. The only existing instrument, `check_pgcron_recent_failures()`, had
  // NO CALLER anywhere in the repo.
  //
  // ⚠ This arm is deliberately FLEET-LEVEL and RATE-shaped: it answers "is the
  // INSTANCE unwell", which is the question that cost a two-hour manual
  // investigation. `Pipeline Silence` already answers "is this lane sick" and did
  // so correctly that day — this is not a replacement for it.
  //
  // ⭐ The startup-vs-statement split in the detail is the load-bearing part, and
  // it is the discriminator that took longest to find: `startup timeout` means
  // pg_cron could not get a WORKER SLOT (contention, 6 of them), while
  // `statement timeout` means the job ran and was CANCELLED AT ITS BUDGET (a
  // clipped tail — see inbox 2026-08-31T1425Z). Same failure count, opposite
  // causes and opposite fixes.
  //
  // ⛔ Never `critical`. A failure burst under saturation is real but it is not
  // data loss, and this file's header records two false CRITICAL pages from
  // exactly that conflation. Threshold is anchored on a MEASURED baseline
  // (0-3/day fleet-wide, 2026-09-02..08 — so ~0-1 per 6h); 10 is ~10x that and
  // every 6h window of the 09-09 spell read 60+.
  try {
    const { data: cronRow, error: cronErr } = await supabase.rpc("check_pgcron_failure_rate", {
      p_window: "6 hours",
    });
    if (cronErr) {
      const sat = isSaturationError(cronErr.message);
      // ⭐ A saturation failure here is itself a signal, and marking it
      // INCONCLUSIVE is what lets the Measurement Blackout arm count it.
      checks.push({
        name: "pg_cron Failures (6h)",
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}RPC error: ${cronErr.message}`,
      });
    } else {
      // ⚠⚠ THE TWO CASES BELOW ARE NOT THE SAME AND I CONFLATED THEM FIRST TIME.
      // `Number(r.runs ?? 0) || 0` turns "the RPC returned no payload" into
      // "the RPC answered zero runs" — a failed read rendered as a measurement,
      // inside an arm whose whole subject is measurement honesty. Seven existing
      // sentinel tests caught it. Keep them separate: an unreadable payload is
      // INCONCLUSIVE, an explicit zero is a scheduler-down signal.
      const r: any = cronRow;
      const runsRaw = r && typeof r === "object" ? Number((r as any).runs) : NaN;
      const runs = Number.isFinite(runsRaw) ? runsRaw : -1;
      const CRON_FAIL_WARN = 10;
      // ⚠ `runs === 0` is not health, it is a missing measurement: pg_cron
      // writing no run rows at all in 6h means the scheduler is down or the read
      // returned nothing, and reporting that as "0 failures" would be the
      // failed-read-as-fact shape this repo keeps paying for.
      if (runs < 0) {
        checks.push({
          name: "pg_cron Failures (6h)",
          status: "warn",
          detail:
            `${INCONCLUSIVE}the RPC returned no readable payload (no numeric \`runs\`), ` +
            "so the failure rate was not evaluated. This is an UNREADABLE result, not zero runs.",
        });
      } else if (runs === 0) {
        checks.push({
          name: "pg_cron Failures (6h)",
          status: "warn",
          detail:
            "INCONCLUSIVE — pg_cron ANSWERED and reported ZERO runs in 6h, so the failure rate " +
            "was not evaluated. Every job on the instance is scheduled at least 6-hourly, so zero " +
            "runs is a scheduler-down signal, not a clean bill of health.",
          value: 0,
        });
      } else {
        // ⚠ Read the payload's fields ONLY here, past both guards. The first cut
        // read them before, so a null payload threw a raw TypeError into the
        // catch and the report said "Exception: Cannot read properties of null"
        // instead of "no readable payload" — a driver message leaked into a
        // health report, and the honest branch never reached. Caught by test.
        const fails = Number(r.fails ?? 0) || 0;
        const startup = Number(r.startup_timeouts ?? 0) || 0;
        const stmt = Number(r.statement_timeouts ?? 0) || 0;
        const other = Number(r.other_fails ?? 0) || 0;
        const jobs = Number(r.jobs_failing ?? 0) || 0;
        const top = Array.isArray(r.top) ? r.top : [];
        // ⚠ THE COUNTS ABOVE ARE ONLY A MEASUREMENT WHEN `complete` IS TRUE.
        // check_pgcron_failure_rate fences its scan on the runid PK for cost
        // (cron.job_run_details has no start_time index and postgres cannot add
        // one — known-issues #60), and reports `complete: false` when that fence
        // cut the window short. A bound fence UNDER-counts, so "below threshold"
        // stops being a supportable conclusion: a lower bound under a bar proves
        // nothing about the real value. Above the bar it still proves the bar was
        // crossed, so a firing finding survives — it just becomes "at least N".
        // Three states, not two: true, false, and no such key at all (an older
        // function deployed), which is stated rather than read as true.
        const completeRaw = (r as any).complete;
        const bound = completeRaw === false;
        const completeUnknown = typeof completeRaw !== "boolean";
        const atLeast = bound ? "at least " : "";
        checks.push({
          name: "pg_cron Failures (6h)",
          status: fails >= CRON_FAIL_WARN || bound ? "warn" : "ok",
          detail:
            `${atLeast}${fails} of ${runs} cron runs failed in 6h across ${jobs} job(s) ` +
            `(threshold ${CRON_FAIL_WARN}) — ${startup} worker-slot 'startup timeout', ` +
            `${stmt} cancelled at a statement budget, ${other} other.` +
            (top.length
              ? ` Top: ${top.map((t: any) => `${t.jobname}=${t.fails}`).join(", ")}.`
              : "") +
            (fails >= CRON_FAIL_WARN
              ? " A startup-timeout share points at worker-slot contention (max_worker_processes = 6); a statement-timeout share points at clipped tails, not contention."
              : bound
                ? ""
                : " Below threshold, reported for the record rather than as a finding. \u26a0 The fleet " +
                "baseline is NOT a constant and a low count here is a comparison against the CURRENT regime, " +
                "not a clean bill of health: re-measured 30d on 2026-09-09, 08-11..08-30 ran at 50-496 " +
                "failures/DAY, 08-31..09-08 at 0-3/day, 09-09 at 399.") +
            (bound
              ? " \u26a0 INCOMPLETE: the runid fence bound the window, so every count here is a LOWER " +
                "BOUND and not a measurement — \"below threshold\" is NOT concluded from it."
              : "") +
            (completeUnknown
              ? " \u26a0 The RPC returned no `complete` flag (older function deployed), so whether the " +
                "scan covered the whole window is UNKNOWN, not confirmed."
              : ""),
          value: fails,
          // Same reason as Pipeline Success Coverage: this branch ANSWERED, and
          // its detail quotes timeout taxonomy ("startup timeout", "cancelled at
          // a statement budget") that sits one wording change away from the
          // Blackout signature.
          didEvaluate: true,
        });
      }
    }
  } catch (e: any) {
    checks.push({
      name: "pg_cron Failures (6h)",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // ── MAINTENANCE LOAD (2026-09-13) ─────────────────────────────────────────
  // Placed right after the pg_cron failure count on purpose: when that number
  // is bad, THIS line is the one that says why. Today's spell was the
  // first-ever autovacuum of net._http_response's 12.4 GB TOAST (register #75)
  // — hours in IO/DataFileRead — and the digest named every symptom (268 cron
  // failures, three INCONCLUSIVE arms, a lane failing 24 of 27 ticks) and never
  // the cause, which sat in pg_stat_progress_vacuum unread. Catalog views only,
  // no relation touched, so it is free to read while saturated — and it runs
  // EARLY so the wall budget cannot refuse it. Argument: lib/sentinel/maintenance-load.ts.
  try {
    const { data: mlData, error: mlErr } = await supabase.rpc("check_maintenance_load");
    if (mlErr) {
      const sat = isSaturationError(mlErr.message);
      checks.push({
        name: MAINTENANCE_CHECK_NAME,
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(mlErr.message)}`,
      });
    } else {
      // warn_at is MINUTES a single operation may have run (config row; default 30).
      const verdict = summariseMaintenanceLoad(mlData as any, thr(MAINTENANCE_CHECK_NAME, "warn_at", 30));
      checks.push({ name: MAINTENANCE_CHECK_NAME, status: verdict.status, detail: verdict.detail, value: verdict.value });
    }
  } catch (e: any) {
    checks.push({
      name: MAINTENANCE_CHECK_NAME,
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // ── pg_cron JOB FAILING EVERY RUN (2026-11-22) ───────────────────────────
  // The fleet arm above fires on a RATE (>= 10 failures / 6h across the
  // instance); one job that never succeeds adds 1 per window and is invisible
  // to it. `rpc-portfolio-snapshot-packs` failed every run for two nights that
  // way (a `SET ...;` prefix broke its COMMIT) while check_pgcron_recent_failures()
  // named it and had no caller that alerts. 48 h window so a daily job that fails
  // twice is caught. ~40k cached buffers, ~0.5 s. Argument: lib/sentinel/cron-job-failing.ts.
  // 2026-12-24: the same read also names a SLOW job (4 runs or fewer in 48 h) whose
  // LATEST run failed: a missed slot nothing retries (a daily All Day job on 12-23).
  try {
    const { data: cjData, error: cjErr } = await supabase.rpc("check_pgcron_recent_failures", {
      p_window: "48 hours",
    });
    if (cjErr) {
      const sat = isSaturationError(cjErr.message);
      checks.push({
        name: CRON_JOB_FAILING_CHECK_NAME,
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(cjErr.message)}`,
      });
    } else {
      const verdict = summariseCronJobsFailing(cjData, "48h");
      checks.push({ name: CRON_JOB_FAILING_CHECK_NAME, status: verdict.status, detail: verdict.detail, value: verdict.value });
    }
  } catch (e: any) {
    checks.push({
      name: CRON_JOB_FAILING_CHECK_NAME,
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // ── pg_cron MISSED SLOT (2026-12-24) ─────────────────────────────────────
  // The arm above reads run rows whose latest status is `failed`. A slot pg_cron
  // never dispatched writes NO row, so it has nothing to read, and the job's own
  // pipeline_runs row is not written either. check_pgcron_missed_slots() works out
  // each once-or-twice-a-day job's latest due slot and names the job when its
  // newest run row is older than that. It keeps a cursor into the run log and
  // reads only the rows added since the last sweep (the log has one index, on
  // runid; a week of it by time is 36k buffers). ⚠ It WRITES its own two state
  // tables, so it is a POST like every rpc here, and calling it twice is harmless.
  // Argument: lib/sentinel/cron-missed-slot.ts.
  try {
    const { data: msData, error: msErr } = await supabase.rpc("check_pgcron_missed_slots");
    if (msErr) {
      const sat = isSaturationError(msErr.message);
      checks.push({
        name: CRON_MISSED_SLOT_CHECK_NAME,
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(msErr.message)}`,
      });
    } else {
      const verdict = summariseCronMissedSlots(msData);
      checks.push({ name: CRON_MISSED_SLOT_CHECK_NAME, status: verdict.status, detail: verdict.detail, value: verdict.value });
    }
  } catch (e: any) {
    checks.push({
      name: CRON_MISSED_SLOT_CHECK_NAME,
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // ── TOP SHOT SALES AGAINST ASK_ONLY (2026-11-22) ─────────────────────────
  // On the 11-11 Series 9 launch 37.6 % of Top Shot sales cleared against an
  // ASK_ONLY price at a median 2.16x the sale; the weekly accuracy job saw it
  // 12 days later. ~2k buffers, ~0.2 s. Argument: lib/sentinel/topshot-ask-only-at-sale.ts.
  try {
    const { data: aoData, error: aoErr } = await supabase.rpc("check_topshot_ask_only_at_sale", { p_hours: 6 });
    if (aoErr) {
      const sat = isSaturationError(aoErr.message);
      checks.push({
        name: TOPSHOT_ASK_ONLY_AT_SALE_CHECK_NAME,
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(aoErr.message)}`,
      });
    } else {
      const verdict = summariseTopShotAskOnlyAtSale(aoData);
      checks.push({ name: TOPSHOT_ASK_ONLY_AT_SALE_CHECK_NAME, status: verdict.status, detail: verdict.detail, value: verdict.value });
    }
  } catch (e: any) {
    checks.push({
      name: TOPSHOT_ASK_ONLY_AT_SALE_CHECK_NAME,
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // Trust health (2026-07-16): surface v_rpc_trust_health (23 metrics as of
  // 2026-07-27, when the three Candy arms landed) in the
  // sentinel digest — per-collection FMV staleness, impossible-parallel serials,
  // UUID-dupe drift, offer sanity etc. Warn (not page) on breaches: several
  // classes are documented self-healing; the nightly pass owns escalation.
  try {
    const { data: trustRows, error: trustErr } = await supabase
      .from("v_rpc_trust_health")
      .select("metric, value, breach_at, status");
    if (trustErr) {
      const sat = isSaturationError(trustErr.message);
      checks.push({
        name: "Trust Health",
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(trustErr.message)}`,
      });
    } else {
      const rows: any[] = trustRows ?? [];
      const breaches = rows.filter((r) => r.status !== "ok");
      if (rows.length === 0) {
        // Zero metrics is "we measured nothing", not "everything is fine" — the
        // same rule as the watchlist check above (2026-09-26: this read "0/0
        // trust metrics ok" with status ok).
        checks.push({
          name: "Trust Health",
          status: "warn",
          detail: "v_rpc_trust_health returned no metrics — nothing was measured",
          value: "0/0",
        });
      } else checks.push({
        name: "Trust Health",
        status: breaches.length === 0 ? "ok" : "warn",
        detail:
          breaches.length === 0
            ? `${rows.length}/${rows.length} trust metrics ok`
            : breaches
                // UNKNOWN (2026-11-19): the view now labels a NULL value
                // UNKNOWN instead of "ok" — an arm that measured nothing. Say
                // so, rather than printing "=null" as if it were a reading.
                .map((b) =>
                  b.status === "UNKNOWN" || b.value == null
                    ? `${b.metric} UNMEASURED (value NULL; breach at ${b.breach_at})`
                    : `${b.metric}=${b.value} (breach at ${b.breach_at})`,
                )
                .join("; "),
        value: `${rows.length - breaches.length}/${rows.length}`,
      });
    }
  } catch (e: any) {
    checks.push({
      name: "Trust Health",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  try {
    // Planner-statistics estimate (sentinel_total_sales_estimate): the exact
    // count(*) walked 4.1M+ rows every 30-min tick and read "0 total sales"
    // whenever the count query itself degraded under saturation. An estimate
    // is instant and honest for a monotonic sanity gauge.
    const { data: est, error: estErr } = await supabase.rpc(
      "sentinel_total_sales_estimate",
    );
    const n = Number(est ?? 0);
    checks.push({
      name: "Total Sales",
      status: estErr || !n ? "warn" : "ok",
      detail: estErr
        ? `estimate error: ${estErr.message}`
        : `~${n.toLocaleString("en-US")} total sales in database (planner estimate)`,
      value: n,
    });
  } catch (e: any) {
    checks.push({
      name: "Total Sales",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  try {
    const sniperUrl = `${process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"}/api/sniper-feed`;
    const controller = new AbortController();
    // 8 s → 20 s (2026-09-13). A COLD build of /api/sniper-feed takes longer than
    // 8 s (its own maxDuration is 45 s; the 12:21 and 12:56 PT sweeps both
    // aborted at 8 s while the route answered 200 with 56 deals a minute later),
    // so at 8 s this arm read INCONCLUSIVE on a healthy feed. The sentinel's
    // wall budget accounts for the time this fetch spends, so 20 s here cannot
    // push the sweep to its wall; it only lets a real answer arrive.
    const timeout = setTimeout(() => controller.abort(), SNIPER_FEED_FETCH_MS);
    // /api/sniper-feed is NOT in proxy.ts's public list, so an unauthenticated
    // self-fetch 307s to /login and returns the login HTML as 200 — res.json()
    // then throws "Unexpected token '<'" and the catch marked this CRITICAL on
    // EVERY run (masking the real tripwire). proxy.ts honors Bearer first, same
    // as every cron self-call. deals=0 honestly degrades to warn, not critical.
    const res = await fetch(sniperUrl, {
      signal: controller.signal,
      headers: { Authorization: `Bearer ${process.env.INGEST_SECRET_TOKEN}` },
    });
    clearTimeout(timeout);
    if (res.ok) {
      const data = await res.json();
      const deals: any[] = data.deals || [];
      const dealCount = deals.length;
      // SniperDeal.source is "topshot" | "allday" | "golazos" | "pinnacle"
      // (app/api/sniper-feed/route.ts:169). The previous line counted
      // d.source === "flowty" — a value the union cannot produce — so it
      // reported a hardcoded 0 forever. Derive the mix instead, so this stays
      // correct when a collection is added or retired.
      const bySource = deals.reduce(
        (acc: Record<string, number>, d: any) => {
          const s = String(d?.source ?? "unknown");
          acc[s] = (acc[s] ?? 0) + 1;
          return acc;
        },
        {} as Record<string, number>,
      );
      const mix = Object.entries(bySource)
        .sort((a, b) => b[1] - a[1])
        .map(([s, n]) => `${s}: ${n}`)
        .join(", ");
      checks.push({
        name: "Sniper Feed",
        status: dealCount > thr("Sniper Feed", "warn_at", 0) ? "ok" : "warn",
        detail:
          dealCount > 0
            ? `${dealCount} deals (${mix})`
            : "0 deals returned by /api/sniper-feed",
        value: dealCount,
      });
    } else {
      checks.push({
        name: "Sniper Feed",
        status: "critical",
        detail: `HTTP ${res.status}`,
      });
    }
  } catch (e: any) {
    // An 8s AbortError here under DB saturation (the sniper-feed route itself
    // running slow) is inconclusive, not a confirmed outage — don't page.
    const sat = isSaturationError(e?.message) || e?.name === "AbortError";
    checks.push({
      name: "Sniper Feed",
      status: sat ? "warn" : "critical",
      detail: `${sat ? INCONCLUSIVE : ""}Timeout or error: ${e.message}`,
    });
  }

  // ── Detector health: is anyone READING the daily credentialed instruments? ──
  //
  // WHY THIS ARM EXISTS (known-issues #25). Three detectors run daily and are the only
  // things in the estate that can see their rot classes: edge-fn-drift (06:40Z),
  // db-pin-staleness (07:20Z), migration-parity (07:40Z). On 2026-08-22 two of them had
  // been RED for a fortnight while being completely CORRECT — 25 edge functions not
  // running `main`, and 6 of 187 DB pins no longer matching live — and nothing surfaced
  // it. CLAUDE.md already recorded that happening to edge-fn-drift once before.
  //
  // ⚠ A WATCHDOG WORKFLOW WOULD BE THE SAME BUG ONE LEVEL UP — something else nobody
  // reads. It belongs HERE, in the thing that actually pages.
  //
  // ⚠ IT KEYS ON A STREAK, NOT A SINGLE RED. A detector going red for one run is it
  // doing its job; the defect is a red that PERSISTS unread. Consecutive failures are
  // counted from the newest completed run backwards.
  try {
    // ⚠ A DEDICATED VARIABLE ONLY — deliberately NOT falling back to GITHUB_TOKEN.
    // That name is set by GitHub Actions itself and exists in many environments for
    // unrelated reasons (it is set in this repo's own sandbox), so a fallback would
    // make this arm fire live GitHub calls wherever it happened to be defined, with
    // whatever scopes that token carries. Opting in explicitly is the whole point.
    const ghToken = process.env.GITHUB_ACTIONS_READ_TOKEN;
    const WATCHED = ["edge-fn-drift.yml", "db-pin-staleness.yml", "migration-parity.yml"];
    // Conclusions that say nothing about the detector's verdict (see the streak loop).
    const NO_VERDICT = new Set(["cancelled", "skipped", "neutral", "stale"]);

    if (!ghToken) {
      // ⚠ NOT a silent skip. An unconfigured arm that says nothing is indistinguishable
      // from a healthy one — which is the exact defect this arm was built to catch, so
      // it must never commit it itself.
      //
      // ⚠ BUT IT IS `ok`, NOT `warn`, AND THAT IS DELIBERATE. A permanently-warn arm
      // drags the whole sentinel to WARN every hour until a token is added, and
      // CLAUDE.md records that a permanently-red instrument is indistinguishable from a
      // broken one at a glance — it would desensitise every OTHER arm in this report.
      // This mirrors the convention already used below for a config-disabled check:
      // forced to ok so it never pages, but VISIBLE and annotated rather than vanishing.
      checks.push({
        name: "Detector Health (GitHub Actions)",
        status: "ok",
        detail:
          "[NOT CONFIGURED] set GITHUB_ACTIONS_READ_TOKEN (a token with actions:read) in Vercel env. " +
          "Until then the three daily detectors (edge-fn-drift, db-pin-staleness, migration-parity) " +
          "are unwatched: a correct one can stay red indefinitely with nobody reading it.",
      });
    } else {
      const streaks: string[] = [];
      const unreadable: string[] = [];
      let worst = 0;
      // 2026-11-14: the token minted 2026-08-30 started answering 401 on every read and
      // the arm went BLIND ("Could not read ANY watched workflow") — an expired PAT took
      // the watcher of the watchers with it. The repo is PUBLIC, so the runs API answers
      // without credentials (60 req/h per IP; this arm makes 3). A REJECTED token now
      // falls back to an anonymous read of the same URL, and the rejection is named in
      // the detail so the token still gets rotated. Only a 401 falls back: a 403 is a
      // rate limit or a policy answer, and retrying anonymously would not change it.
      let tokenRejected = false;

      for (const wf of WATCHED) {
        try {
          const url = `https://api.github.com/repos/jamesdillonbond/rip-packs-city/actions/workflows/${wf}/runs?branch=main&per_page=12`;
          let r = await fetch(url, {
            headers: { Authorization: `Bearer ${ghToken}`, Accept: "application/vnd.github+json" },
            signal: AbortSignal.timeout(6000),
          });
          if (r.status === 401) {
            tokenRejected = true;
            r = await fetch(url, {
              headers: { Accept: "application/vnd.github+json" },
              signal: AbortSignal.timeout(6000),
            });
          }
          if (!r.ok) {
            unreadable.push(`${wf} (HTTP ${r.status})`);
            continue;
          }
          const body: any = await r.json();
          const runs: any[] = Array.isArray(body?.workflow_runs) ? body.workflow_runs : [];
          const completed = runs.filter((x) => x?.status === "completed");
          if (completed.length === 0) {
            // No completed run is NOT a clean bill of health — it is no evidence.
            unreadable.push(`${wf} (no completed runs)`);
            continue;
          }
          // ⚠ 2026-12-23: ONLY `failure` USED TO COUNT, and every other conclusion ended
          // the streak as if it were a pass. Twelve `timed_out` or `startup_failure` runs
          // in a row therefore read "All 3 watched detectors green" — a detector that
          // never reached a verdict, reported as one that reached a good one. Three
          // classes now: a run that ended with NO verdict or a bad one is red; a run that
          // was called off (a newer push cancels it, a path filter skips it) is evidence
          // of nothing and is stepped over; only `success` ends a streak.
          const conclusive = completed.filter((x) => !NO_VERDICT.has(String(x?.conclusion)));
          if (conclusive.length === 0) {
            unreadable.push(`${wf} (no conclusive runs: ${completed.length} cancelled or skipped)`);
            continue;
          }
          let streak = 0;
          for (const run of conclusive) {
            if (run?.conclusion !== "success") streak++;
            else break;
          }
          if (streak > 0) streaks.push(`${wf.replace(".yml", "")} ${streak}x`);
          if (streak > worst) worst = streak;
        } catch (e: any) {
          unreadable.push(`${wf} (${e?.name === "TimeoutError" ? "timeout" : e?.message})`);
        }
      }

      const warnAt = thr("Detector Health (GitHub Actions)", "warn_at", 3);
      const critAt = thr("Detector Health (GitHub Actions)", "crit_at", 7);

      // ⚠ A workflow we could not READ is reported, never folded into "healthy". The
      // whole point of this arm is that silence about an instrument is not good news.
      const unreadNote =
        (unreadable.length ? ` | UNREAD: ${unreadable.join(", ")}` : "") +
        (tokenRejected
          ? " | GITHUB_ACTIONS_READ_TOKEN rejected (HTTP 401) — read anonymously (public repo); rotate the token in Vercel env"
          : "");

      if (unreadable.length === WATCHED.length) {
        checks.push({
          name: "Detector Health (GitHub Actions)",
          status: "warn",
          detail: `Could not read ANY watched workflow — this arm saw nothing, which is not the same as nothing being wrong.${unreadNote}`,
        });
      } else {
        checks.push({
          name: "Detector Health (GitHub Actions)",
          status: worst >= critAt ? "critical" : worst >= warnAt ? "warn" : unreadable.length ? "warn" : "ok",
          detail: streaks.length
            ? `Consecutive-failure streaks: ${streaks.join(", ")} (warn at ${warnAt}, crit at ${critAt}). ` +
              `A detector red for many days running is usually CORRECT and unread — read the LOG, not the badge.${unreadNote}`
            : `All ${WATCHED.length - unreadable.length} watched detectors green on their latest completed run.${unreadNote}`,
          value: worst,
        });
      }
    }
  } catch (e: any) {
    checks.push({
      name: "Detector Health (GitHub Actions)",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // ── THE STARVED TAIL, ROTATED (2026-09-19) ────────────────────────────────
  // These five arms are collected as thunks and run in a ROTATING order, then
  // recorded in their canonical declaration order below. Execution order moves;
  // the report does not.
  //
  // Arm order used to be fixed, and the wall budget therefore refused the same
  // arms every time: measured over the 83 sweeps in retention, `pg_net Dispatch`
  // was refused on 30.1% of sweeps and every arm above this block on 0%. The
  // full measurement and the reason `Ops Probe Cost` is NOT in this rotation
  // (its contract pins it last) are in lib/sentinel/tail-rotation.ts.
  //
  // ⚠ Rotation does not buy budget — the same NUMBER of arms are refused. It
  // buys that no single arm is the one always blinded.
  const tailArms: Array<{ name: string; run: () => Promise<void> }> = [];
  const tailChecks: HealthCheck[] = [];

  // ── DID ANYONE HEAR THE LAST ALARM? (2026-09-11) ──────────────────────────
  // This route has recorded per-channel delivery in `extra.notifications` since
  // 2026-08-29 — and NOTHING HAS EVER READ IT. Measured today, across all 18 runs
  // in the durable record: `email-FAILED:not_configured` on 18 of 18, so the
  // estate has run on a SINGLE out-of-band channel for this alarm's whole
  // recorded history; and then on the 00:01:09Z CRITICAL sweep that one channel
  // returned `telegram-FAILED:http_400 … "message is too long"`. The alarm
  // reached nobody on the one run that mattered, and every fact needed to say so
  // was already in the table.
  //
  // ⚠ The failure condition is ZERO channels, not ALL channels, and that is what
  // stops this arm being useless: email is unconfigured today, so an
  // "every channel delivered" arm would be red from its first run until an env
  // var changes — and a permanently-red instrument is indistinguishable from a
  // broken one. The unconfigured channel is reported in the DETAIL instead.
  //
  // ⚠ It reads the PREVIOUS runs, never the current one. A check cannot observe
  // its own delivery, because the message it would be judging has not been sent
  // when the check runs. Full argument: lib/sentinel/alert-delivery.ts.
  tailArms.push({
    name: "Alert Delivery",
    run: async () => {
  try {
    const { data: delRows, error: delErr } = await supabase
      .from("pipeline_runs")
      .select("started_at, extra")
      .eq("pipeline", "sentinel")
      .order("started_at", { ascending: false })
      .limit(12);
    if (delErr) {
      const sat = isSaturationError(delErr.message);
      tailChecks.push({
        name: "Alert Delivery",
        status: sat ? "warn" : "critical",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(delErr.message)}`,
      });
    } else {
      // ⚠ A failed read must not render as an answer, and `[]` from a successful
      // read is a different state from a read that failed — the branch above owns
      // the second one, so this branch only ever sees rows it really got.
      const verdict = summariseAlertDelivery(
        (delRows ?? []).map((r: any) => ({
          started_at: r.started_at,
          notifications: r?.extra?.notifications,
        })),
      );
      tailChecks.push({
        name: "Alert Delivery",
        status: verdict.status,
        detail: verdict.detail,
      });
    }
  } catch (e: any) {
    tailChecks.push({
      name: "Alert Delivery",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }
    },
  });

  // ── LANES THAT RAN, SUCCEEDED, AND FOUND NOTHING (2026-09-10, #79) ────────
  // The fourth lane state. `Pipeline Silence` sees a lane ticking; `Pipeline
  // Success` sees it green; neither can see that it has written nothing for ten
  // days. That is how laliga_golazos listings went 7+ days stale behind ~670
  // clean runs (#78) with every instrument OK.
  //
  // ⚠ The rule keys on a FALL, not a level — the lane's own history is its
  // declaration — because a finished backfill's zero is CORRECT. Calibrated
  // before it shipped: 5 lanes of 243. Full argument: lib/sentinel/zero-yield.ts
  // and the SQL in check_zero_yield_lanes().
  tailArms.push({
    name: "Zero-Yield Lanes",
    run: async () => {
  try {
    const { data: zyData, error: zyErr } = await supabase.rpc("check_zero_yield_lanes");
    if (zyErr) {
      const sat = isSaturationError(zyErr.message);
      tailChecks.push({
        name: "Zero-Yield Lanes",
        status: sat ? "warn" : "critical",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(zyErr.message)}`,
      });
    } else {
      const verdict = summariseZeroYield(zyData as any);
      tailChecks.push({ name: "Zero-Yield Lanes", status: verdict.status, detail: verdict.detail });
    }
  } catch (e: any) {
    tailChecks.push({
      name: "Zero-Yield Lanes",
      status: "warn",
      detail: exceptionDetail(e),
    });
  }
    },
  });

  // ── LANES STILL RUNNING, STILL GREEN, AT A FRACTION OF THEIR CADENCE ──────
  // The state #76 lived in for two days with every instrument reading fine.
  // `check_pipeline_cadence_collapse()` shipped 2026-09-12 05:47Z DELIBERATELY
  // UNWIRED, with its exit condition written into its own migration header:
  // *"It would fire today for the nine lanes whose cron-job.org entries are
  // disabled (#76) … Wire it after those entries are back, when a red means
  // something new."* ✅ Those nine entries were re-enabled 2026-09-12 ~21:55 PT
  // and their first post-re-enable runs logged `ok = true`, so the precondition
  // is MET and this is that wiring — not a second arm layered on the first.
  //
  // ⚠ The 12 h observed window still contains the outage on the night it was
  // wired, so the arm is expected to read CRITICAL until roughly 2026-09-13
  // 10:00 PT. That is handled where it belongs — a dated, reasoned, EXPIRING ack
  // row seeded by the same migration — and not by softening the threshold, which
  // would be permanent damage to fix a transient reading.
  tailArms.push({
    name: CADENCE_CHECK_NAME,
    run: async () => {
  try {
    const { data: ccData, error: ccErr } = await supabase.rpc("check_pipeline_cadence_collapse");
    if (ccErr) {
      const sat = isSaturationError(ccErr.message);
      tailChecks.push({
        name: CADENCE_CHECK_NAME,
        status: sat ? "warn" : "critical",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(ccErr.message)}`,
      });
    } else {
      const verdict = summariseCadenceCollapse(
        ccData as any,
        thr(CADENCE_CHECK_NAME, "warn_at", 1),
        thr(CADENCE_CHECK_NAME, "crit_at", 5),
      );
      tailChecks.push({
        name: CADENCE_CHECK_NAME,
        status: verdict.status,
        detail: verdict.detail,
        value: verdict.value,
      });
    }
  } catch (e: any) {
    tailChecks.push({
      name: CADENCE_CHECK_NAME,
      status: "warn",
      detail: exceptionDetail(e),
    });
  }
    },
  });

  // ── WALL KILLS (2026-09-13) ──────────────────────────────────────────────
  // A `maxDuration` kill writes NO terminal pipeline_runs row, so it is
  // invisible to every arm above: Pipeline Silence sees the marker and stays
  // quiet, the failure-rate view sees no ok=false row, Zero-Yield sees no row,
  // and pipeline_runs_daily reads the missing tick as 100% ok. The heartbeat
  // correlation in lib/pipeline/kill-rate.ts is the ONLY instrument, and it
  // ran only when an operator typed `npm run pipelines:kills`. On 2026-09-12
  // apply-fmv-haircut was killed at 300 s and the first thing to notice was
  // the 30 h silence arm a day later; the same 24 h held 31 kills on
  // fmv-recalc that nothing reported. Argument + rules: lib/sentinel/wall-kills.ts.
  tailArms.push({
    name: WALL_KILLS_CHECK_NAME,
    run: async () => {
  try {
    const { data: wkData, error: wkErr } = await supabase.rpc("check_wall_kills");
    if (wkErr) {
      const sat = isSaturationError(wkErr.message);
      tailChecks.push({
        name: WALL_KILLS_CHECK_NAME,
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(wkErr.message)}`,
      });
    } else {
      const verdict = summariseWallKills(wkData as any, thr(WALL_KILLS_CHECK_NAME, "warn_at", 3));
      tailChecks.push({ name: WALL_KILLS_CHECK_NAME, status: verdict.status, detail: verdict.detail, value: verdict.value });
    }
  } catch (e: any) {
    tailChecks.push({
      name: WALL_KILLS_CHECK_NAME,
      status: "warn",
      detail: exceptionDetail(e),
    });
  }
    },
  });

  // ── pg_net DISPATCH + RESPONSE STORE (2026-09-13) ─────────────────────────
  // Every edge-function lane, Atlas walk and DB-dispatched probe goes out
  // through pg_net, and nothing watched it: a stalled worker reads as "the lanes
  // went silent" from every other arm, and the response store — the largest
  // relation on the instance at 13 GB for ~5,400 rows, its TOAST never
  // autovacuumed (register #75) — had no instrument reporting its size.
  // Argument + thresholds: lib/sentinel/pg-net.ts. ~30 buffers per sweep.
  tailArms.push({
    name: PG_NET_CHECK_NAME,
    run: async () => {
  try {
    const { data: pnData, error: pnErr } = await supabase.rpc("check_pg_net_dispatch");
    if (pnErr) {
      const sat = isSaturationError(pnErr.message);
      tailChecks.push({
        name: PG_NET_CHECK_NAME,
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(pnErr.message)}`,
      });
    } else {
      // warn_at is the STORE SIZE in bytes (the slow-moving fact an operator tunes);
      // the queue-depth line stays at one pg_net batch (200) in the summariser.
      const verdict = summarisePgNet(pnData as any, thr(PG_NET_CHECK_NAME, "warn_at", 8 * 1024 ** 3));
      tailChecks.push({ name: PG_NET_CHECK_NAME, status: verdict.status, detail: verdict.detail, value: verdict.value });
    }
  } catch (e: any) {
    tailChecks.push({
      name: PG_NET_CHECK_NAME,
      status: "warn",
      detail: exceptionDetail(e),
    });
  }
    },
  });

  // ── CORRELATED TICK LOSS (R77, 2026-10-03) ───────────────────────────────
  // A dip small per lane and large across the fleet — 28 pipelines each
  // missing one tick on 09-01 — is invisible to every per-pipeline arm above.
  // Argument + calibration: lib/sentinel/correlated-tick-loss.ts and migration
  // 20261003191353. ~7,500 buffers per sweep.
  tailArms.push({
    name: CORRELATED_TICK_LOSS_CHECK_NAME,
    run: async () => {
  try {
    const { data: ctData, error: ctErr } = await supabase.rpc("check_correlated_tick_loss");
    if (ctErr) {
      const sat = isSaturationError(ctErr.message);
      tailChecks.push({
        name: CORRELATED_TICK_LOSS_CHECK_NAME,
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(ctErr.message)}`,
      });
    } else {
      const verdict = summariseCorrelatedTickLoss(
        ctData as any,
        thr(CORRELATED_TICK_LOSS_CHECK_NAME, "warn_at", CORRELATED_TICK_LOSS_DEFAULT_WARN_AT),
        formatPT,
      );
      tailChecks.push({ name: CORRELATED_TICK_LOSS_CHECK_NAME, status: verdict.status, detail: verdict.detail, value: verdict.value });
    }
  } catch (e: any) {
    tailChecks.push({
      name: CORRELATED_TICK_LOSS_CHECK_NAME,
      status: "warn",
      detail: exceptionDetail(e),
    });
  }
    },
  });

  for (const arm of rotateStarvedTail(tailArms, now.getTime())) {
    await arm.run();
  }
  // ⚠ Appended in CANONICAL order, not execution order. The rotation is a
  // budget-fairness device; letting it reorder the report too would make every
  // sweep's findings list shuffle for no reader's benefit, and `buildSentinelFindings`
  // truncates at SENTINEL_MAX_FINDINGS — so execution order would silently decide
  // which findings survive into the durable row.
  for (const arm of tailArms) {
    for (const c of tailChecks) if (c.name === arm.name) checks.push(c);
  }

  // ── OPS PROBE COST (2026-09-13) ──────────────────────────────────────────
  // The sentinel reads its own weight. Two of its arms had been reporting
  // "INCONCLUSIVE (db saturated)" while costing ~72k and ~467k buffers per
  // sweep on the instance's hottest table — the probe WAS the load, and no
  // instrument could have said so. This one reads pg_stat_statements for every
  // ops RPC and warns when one exceeds a buffers-per-call line that sits above
  // everything known and sized and below the class that was found. It is
  // deliberately the LAST arm that issues a query, so the row it reads for the
  // arms above is as fresh as this sweep. Argument: lib/sentinel/probe-cost.ts.
  try {
    const { data: pcData, error: pcErr } = await supabase.rpc("sentinel_probe_cost");
    if (pcErr) {
      const sat = isSaturationError(pcErr.message);
      checks.push({
        name: PROBE_COST_CHECK_NAME,
        status: "warn",
        detail: `${sat ? INCONCLUSIVE : ""}Query error: ${errorText(pcErr.message)}`,
      });
    } else {
      const verdict = summariseProbeCost(pcData as any, thr(PROBE_COST_CHECK_NAME, "warn_at", 50_000));
      checks.push({ name: PROBE_COST_CHECK_NAME, status: verdict.status, detail: verdict.detail, value: verdict.value });
    }
  } catch (e: any) {
    checks.push({
      name: PROBE_COST_CHECK_NAME,
      status: "warn",
      detail: exceptionDetail(e),
    });
  }

  // Every query-issuing arm has run (or been refused). From here the
  // previous-sweep read, delivery and the terminal write get whatever wall
  // remains and are never refused: a sweep that spent its budget must still be
  // able to say so. ⚠ Placed BEFORE the ack pass (moved 2026-10-03, R77) so
  // `Alarm Continuity`, which reuses the previous-sweep read, is ackable and
  // disable-able like every other arm; the ack, disable and blackout passes
  // below issue no query, so the delivery guarantee is unchanged.
  clock.phase = "terminal";

  // The previous sweep's non-ok arm names, for the header delta. Read BEFORE
  // this run is logged and strictly `.lt(now)`, so it can never read itself.
  //
  // ⚠ Every failure arm returns `ok: false` with a reason rather than an empty
  // list. An empty list means "the last sweep was clean", which is a strong
  // claim about the fleet — and in 21 runs of retention it has never once been
  // true. Manufacturing it out of a failed read would put this repo's worst
  // defect class inside the alarm itself.
  //
  // ⛔ BOUNDED TO PREVIOUS_SWEEP_READ_MS, NOT TO "WHATEVER THE WALL HAS LEFT"
  // (R77, 2026-10-03). This read sits BETWEEN the checks and DELIVERY, and the
  // terminal phase hands every request the whole remaining wall — so when the
  // database HANGS rather than fails fast, this one header-garnish read can eat
  // the interval Telegram and email were reserved, and the kill lands before
  // either send. On 2026-09-18 (#122) GitHub fired this route at 16:38Z and got
  // `504 FUNCTION_INVOCATION_TIMEOUT` three times running while Supabase
  // answered Cloudflare `522`: the alarm RAN during the outage and died at its
  // wall. ⚠ Which await ate that wall is NOT established (Vercel's logs for the
  // day are gone) — this removes the one path that provably could, it does not
  // claim to be the one that did. The delta line is worth a few seconds; it is
  // not worth the page.
  const previous = await readPreviousSweep(supabase, now.toISOString());

  // The sentinel's own blind window (R77) — the one outage no other arm can
  // report. Issues no query: it reuses the read above. See lib/sentinel/continuity.ts.
  {
    const v = summariseContinuity(previous, now.toISOString(), formatPT);
    checks.push({ name: CONTINUITY_CHECK_NAME, status: v.status, detail: v.detail, value: v.value });
  }

  // A critical check with an UNEXPIRED ack is downgraded to warn — visible, reasoned,
  // dated, and back to critical the moment the ack lapses. Never to ok: the ack says
  // "known and owned", not "fine". An expired ack is rendered too, so a reader can
  // tell "it came back" from "nobody ever looked".
  //
  // ⚠ THIS PASS USED TO SIT IN THE MIDDLE OF THE ARMS, which quietly meant an ack
  // could only ever reach a check DECLARED ABOVE LINE ~1849 — `Alert Delivery`,
  // `Zero-Yield Lanes` and everything added after it were unackable, and nothing
  // said so. Moved here 2026-09-12 so the population is "every check", the same
  // way the disable pass below already works. ⛔ It must stay AHEAD of the
  // Measurement Blackout arm: that arm counts warns, and an acked critical is a
  // warn, so running it after would change what blackout measures.
  for (const c of checks) {
    const ack = cfgMap[c.name]?.ack;
    if (!ack || c.status !== "critical") continue;
    const until = ack.expiresAt.toISOString().slice(0, 10);
    if (ack.expiresAt.getTime() > now.getTime()) {
      c.status = "warn";
      c.detail = `[ACKNOWLEDGED until ${until} — ${ack.reason}] ${c.detail}`;
    } else {
      c.detail = `[ACK EXPIRED ${until} — ${ack.reason}] ${c.detail}`;
    }
  }

  // A check explicitly disabled via config (enabled=false) is forced to ok so it
  // never pages, but stays in the report (visible, annotated) rather than vanishing.
  const disabledByConfig = new Set<string>();
  for (const c of checks) {
    if (cfgMap[c.name]?.enabled === false) disabledByConfig.add(c.name);
    if (cfgMap[c.name]?.enabled === false && c.status !== "ok") {
      c.status = "ok";
      c.detail = `[check disabled via config] ${c.detail}`;
    }
  }

  // ── HOW MANY CHECKS COULD NOT BE EVALUATED AT ALL ─────────────────────────
  // Every check above degrades a statement timeout to `warn` rather than paging,
  // which is correct per-check and earned (two false CRITICAL pages are recorded
  // in this file's header). But the aggregation below is `some()`, so ONE warn
  // and THIRTEEN warns are the same `WARN` — a total measurement blackout scored
  // as a routine niggle. This arm is the only thing that can state the
  // population, and it issues NO query, so it is the one check that gets more
  // informative as the database gets worse. Full argument + the two threshold
  // anchors: lib/sentinel/blind-checks.ts.
  const blackout = summariseBlindChecks(checks, disabledByConfig);
  checks.push({
    name: BLIND_CHECK_NAME,
    status: blackout.status,
    detail: blackout.detail,
    value: blackout.blind,
  });


  const hasCritical = checks.some((c) => c.status === "critical");
  const hasWarn = checks.some((c) => c.status === "warn");
  const overallStatus = sentinelOverallStatus(checks);

  const report = {
    timestamp: now.toISOString(),
    status: overallStatus,
    checks,
    notifications: [] as string[],
  };

  const hour = now.getUTCHours();
  const isScheduledReport = hour % 6 === 0;
  // 2026-12-03: a WARN whose set is unchanged since the last sweep no longer
  // re-sends every hour (see sentinelShouldNotify). The run row still records
  // every check, and `notifications` names why nothing was sent.
  const notifyDecision = sentinelShouldNotify({ checks, previous, isScheduledReport });
  const shouldNotify = notifyDecision.notify;
  if (!shouldNotify && (hasCritical || hasWarn)) {
    report.notifications.push(`suppressed:${notifyDecision.reason}`);
  }

  if (shouldNotify) {
    const emoji = (s: string) =>
      s === "ok" ? "\u2705" : s === "warn" ? "\u26A0\uFE0F" : "\uD83D\uDEA8";
    const statusEmoji = hasCritical
      ? "\uD83D\uDEA8"
      : hasWarn
        ? "\u26A0\uFE0F"
        : "\u2705";

    // ⭐ THE TWO LINES THAT MAKE ONE SWEEP DISTINGUISHABLE FROM THE NEXT.
    // `overallStatus` alone has been WARN or CRITICAL on 21 of 21 runs in
    // retention, so it is effectively a constant; the counts and the changed
    // SET are what carry information. Both go in the HEADER because
    // `fitTelegramMessage` drops per-check lines first and never the header —
    // so on the largest incident, when the body is being truncated, this is the
    // part that survives.
    const warnCount = checks.filter((c) => c.status === "warn").length;
    const critCount = checks.filter((c) => c.status === "critical").length;
    const countLine = `${critCount} critical, ${warnCount} warn of ${checks.length} checks`;
    const changeLine = summarizeSentinelChange(checks, previous);

    {
      // ⚠ ONE LINE PER CHECK MEANS THE MESSAGE GROWS WITH THE INCIDENT —
      // `Pipeline Silence` names every silent lane, so a fleet-wide outage
      // writes the longest message this route can produce, and Telegram rejects
      // it at 4096 characters. The builder drops the least severe lines first
      // and declares what it dropped, so a large incident degrades the DETAIL
      // rather than the DELIVERY.
      // \u26A0 Every VALUE on these lines is escaped for Telegram's HTML parser \u2014
      // `changeLine` carries check names and a failure reason, and the details
      // carry ack reasons and upstream error strings. A raw `<` in any of them
      // is a rejected send (observed 2026-09-19; see renderSentinelTelegramLine).
      const tgLines = checks.map((c) => ({
        status: c.status,
        name: c.name,
        text: renderSentinelTelegramLine(c, emoji),
      }));
      const tgMsg = fitTelegramMessage(
        `${statusEmoji} <b>RPC Sentinel - ${overallStatus}</b> \u00B7 ${countLine}\n` +
          `${formatPT(now.toISOString())}\n${escapeTelegramHtml(changeLine)}`,
        tgLines,
      );
      const tg = await sendTelegram(tgMsg);
      // ⚠ The reason is appended to the SAME `telegram-FAILED` prefix any
      // existing reader matches on, so nothing that greps for it breaks.
      report.notifications.push(tg.ok ? "telegram" : `telegram-FAILED:${tg.reason}`);
    }

    // Email has its own, stricter rule (status change or newly-critical) —
    // see sentinelShouldEmail. Telegram above is unchanged.
    const emailDecision = sentinelShouldEmail({ checks, previous });
    if (!emailDecision.email) {
      report.notifications.push(`email-suppressed:${emailDecision.reason}`);
    } else {
      const emailSubject = `${statusEmoji} RPC Sentinel: ${overallStatus} - ${countLine}`;
      const rows = checks
        .map(
          (c) =>
            `<tr><td style="padding:6px 12px;border-bottom:1px solid #eee">${emoji(c.status)}</td><td style="padding:6px 12px;border-bottom:1px solid #eee"><strong>${c.name}</strong></td><td style="padding:6px 12px;border-bottom:1px solid #eee">${c.detail}</td></tr>`,
        )
        .join("");
      const emailHtml = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">${emailBrandHeader({ subtitle: "Pipeline Sentinel", light: true })}<h2 style="color:${hasCritical ? "#E03A2F" : hasWarn ? "#F59E0B" : "#22C55E"}">${statusEmoji} Pipeline Sentinel - ${overallStatus}</h2><p style="color:#64748B">${formatPT(now.toISOString())}</p><p style="color:#64748B;font-size:13px">${countLine} · ${changeLine}</p><table style="width:100%;border-collapse:collapse;margin-top:16px"><thead><tr style="background:#1E293B;color:white"><th style="padding:8px 12px;text-align:left"></th><th style="padding:8px 12px;text-align:left">Check</th><th style="padding:8px 12px;text-align:left">Detail</th></tr></thead><tbody>${rows}</tbody></table><p style="color:#94A3B8;font-size:12px;margin-top:24px">Rip Packs City - Pipeline Sentinel - Automated Report</p></div>`;
      const em = await sendEmail(emailSubject, emailHtml);
      report.notifications.push(em.ok ? "email" : `email-FAILED:${em.reason}`);
    }

    report.notifications.push("github-actions-native");
  }

  // ── Durable run record (2026-08-29) ───────────────────────────────────────
  // Until today this route wrote NOTHING to pipeline_runs. Its status, its
  // per-check results, and — the part that matters most — whether the Telegram
  // and email alerts actually DELIVERED (`telegram-FAILED` / `email-FAILED`
  // above) existed only in this response body and a console.log. So "did the
  // fleet alarm run, and did anyone hear it?" was unanswerable from any durable
  // store. That is this repo's worst alert sub-class applied to the DELIVERY
  // rather than the condition: the output is silence, so the failure is
  // unfalsifiable.
  //
  // The precedent is its own sibling, not an invention. `stale-fmv-monitor`
  // carried the identical gap until deep-audit D7, and that fix states the rule
  // in its own comment: "A monitor whose own run history is invisible cannot be
  // checked for having run, which is the one thing you need from a monitor."
  // This route is the more important of the two and was missed.
  //
  // ⚠ `ok` means THE SENTINEL RAN, not that the fleet is healthy — the same
  // convention the sibling documents. Read `extra.status` for the verdict. A
  // reader keying on `ok` here learns only that the check completed, which is
  // why the breaching check NAMES are carried out rather than a count (a count
  // reads "no change" across a fix landing and a new arm firing on the same day
  // — diff the SET, not the number).
  //
  // ⛔ Deliberately NOT paired with a `pipeline_cadence_watchlist` row. This
  // route is the thing that READS that table, so an entry for itself is a guard
  // that cannot fire exactly when it is needed: the tick that would notice the
  // silence is the tick that did not happen. The row's value is that any OTHER
  // observer — the daytime monitor, the nightly pass, a human with one query —
  // can now see this route's true invocation cadence, which GitHub's scheduler
  // has been shedding (measured 2026-08-29: 3 firings on a day that asks for 24).
  //
  // rows_* are 0 rather than NULL on purpose: this route genuinely moves no
  // rows, which is a MEASURED zero, not an unmeasured one. `log_pipeline_run`
  // now preserves an explicit NULL, so the distinction is live and the choice
  // has to be deliberate. Matches the sibling exactly.
  try {
    await supabase.rpc("log_pipeline_run", {
      p_pipeline: "sentinel",
      p_started_at: now.toISOString(),
      p_rows_found: 0,
      p_rows_written: 0,
      p_rows_skipped: 0,
      p_ok: true,
      p_error: null,
      p_collection_slug: null,
      p_cursor_before: null,
      p_cursor_after: null,
      p_extra: {
        status: overallStatus,
        checks_run: checks.length,
        critical: checks.filter((c) => c.status === "critical").map((c) => c.name),
        warn: checks.filter((c) => c.status === "warn").map((c) => c.name),
        // 🚨 THE DETAIL, NOT JUST THE NAME — ADDED 2026-09-13 BECAUSE THIS ROW
        // COULD NOT ANSWER "DID AN ARM EVER NAME PIPELINE X?" AND I BELIEVED IT
        // COULD. `critical`/`warn` above are `c.name` only, so every per-pipeline
        // fact an arm produces — which pipeline, how many minutes, against which
        // threshold — existed ONLY in the Telegram/email body. Asking the database
        // "has the no-success arm ever fired for `reconcile-saved-wallet-stats`?"
        // returned a confident zero from 21 runs, and that zero was MEANINGLESS:
        // no key in this object has ever held a pipeline name, so the query could
        // not have matched for ANY pipeline. I nearly published it as a refutation.
        // ⭐ That is the estate's own rule — *a zero needs a positive control in
        // the same instrument* — failing on the instrument that exists to make
        // other instruments checkable.
        //
        // Only non-ok checks are kept: an all-clear run has nothing to explain,
        // and this row is read far more often than it is written. Each detail is
        // capped and the list is capped, so a pathological arm cannot bloat every
        // sentinel row (`pipeline_runs` is read by the alert views on every tick).
        // ⚠ REDACTED, and that is load-bearing rather than tidy: a check's detail
        // can quote an upstream URL, and this estate has a Telegram bot token IN A
        // URL PATH. `extra` is far more widely readable than a log line, so a raw
        // detail here would be a credential in a table the alert views join.
        findings: buildSentinelFindings(checks),
        // The Panini tail, kept on every run (findings holds only non-ok checks), so tomorrow's sweep can
        // tell a level tail from a growing one. NULL when this sweep did not read it — never a 0.
        panini_tail_h: paniniTailH,
        notifications: report.notifications,
        duration_ms: Date.now() - now.getTime(),
      },
    });
  } catch (e) {
    // Never let telemetry break the check it is measuring.
    console.error("[sentinel] log_pipeline_run failed:", e);
  }

  console.log(`SENTINEL ${overallStatus}`, JSON.stringify(report));
  return report;
}
