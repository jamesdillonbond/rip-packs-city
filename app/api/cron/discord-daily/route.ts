// app/api/cron/discord-daily/route.ts
//
// One Discord post a day: today's NBA games and Top Shot's biggest sales of the last 24 hours
// (2026-12-27, Trevor: "Do it all"). Content and what it leaves out: lib/social/discord-daily.ts.
//
// OFF BY DEFAULT. It posts nothing until DISCORD_DAILY_WEBHOOK_URL holds a Discord channel webhook
// (Server settings → Integrations → Webhooks), added in Vercel by Trevor. That URL is a secret:
// anyone holding it can post to the channel, so it is never logged or returned.
//
//   ?dry=1  returns the exact message and posts nothing, with or without the webhook.
//
// Once per Pacific day: a run that posted records extra.posted = true in pipeline_runs, and a day
// that has one is skipped. If that check cannot be read, it does not post (a missed day beats two).
//
// Auth: Bearer INGEST_SECRET_TOKEN or CRON_SECRET (the Vercel cron sends CRON_SECRET).

import { NextRequest, NextResponse } from "next/server"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { boundedRead } from "@/lib/api/bounded-read"
import { fetchSlate } from "@/lib/fast-break/page-data"
import { slateDateET } from "@/lib/fan-teams/tonight-games"
import { fetchTopSales } from "@/lib/insights/top-sales"
import { logTerminalRun } from "@/lib/pipeline/terminal-run"
import { buildDiscordDaily, isDiscordWebhook } from "@/lib/social/discord-daily"
import { supabaseAdmin } from "@/lib/supabase"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const PIPELINE = "discord-daily"
const POST_TIMEOUT_MS = 10_000

const ptDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(d)

/** true = already posted today, false = not yet, null = could not tell. */
async function postedToday(now: Date): Promise<boolean | null> {
  const { data, error } = await boundedRead(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabaseAdmin as any)
      .from("pipeline_runs").select("started_at").eq("pipeline", PIPELINE).eq("extra->>posted", "true")
      .gte("started_at", new Date(now.getTime() - 86_400_000).toISOString()).limit(10),
    `${PIPELINE}/posted-today`,
  )
  if (error || !Array.isArray(data)) return null
  return data.some((r: { started_at: string }) => ptDay(new Date(r.started_at)) === ptDay(now))
}

export async function GET(req: NextRequest) {
  if (!bearerMatches(req.headers.get("authorization"), "INGEST_SECRET_TOKEN", "CRON_SECRET")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const now = new Date()
  const dry = req.nextUrl.searchParams.get("dry") === "1"
  const webhook = process.env.DISCORD_DAILY_WEBHOOK_URL?.trim()

  const finish = async (ok: boolean, extra: Record<string, unknown>, error: string | null = null) => {
    await logTerminalRun({ pipeline: PIPELINE, startedAt: now, ok, error, extra })
    return NextResponse.json({ ok, pipeline: PIPELINE, ...extra, ...(error ? { error } : {}) }, { status: ok ? 200 : 502 })
  }

  if (!dry && !webhook) return finish(true, { posted: false, skipped: "disabled" })
  if (!dry && !isDiscordWebhook(webhook)) return finish(false, { posted: false }, "DISCORD_DAILY_WEBHOOK_URL is not a Discord webhook address")
  if (!dry) {
    const done = await postedToday(now)
    if (done === null) return finish(false, { posted: false }, "could not check whether today's post already went out")
    if (done) return finish(true, { posted: false, skipped: "already_posted_today" })
  }

  const problems: string[] = []
  const [slate, sales] = await Promise.all([
    fetchSlate(slateDateET(now)),
    fetchTopSales({ collection: "nba_top_shot", window: "7d", sort: "recent", limit: 200 }).then((r) => r.rows, (e: unknown) => {
      problems.push(`sales: ${e instanceof Error ? e.message : String(e)}`)
      return null
    }),
  ])
  if (!slate.ok) problems.push("games: unread")

  const payload = buildDiscordDaily({ games: slate.ok ? slate.games : null, sales, nowMs: now.getTime() })
  if (dry) return NextResponse.json({ ok: problems.length === 0, dry: true, enabled: isDiscordWebhook(webhook), problems, payload })
  const problemText = problems.length ? problems.join("; ") : null
  if (!payload) return finish(problems.length === 0, { posted: false, skipped: "nothing_to_say" }, problemText)

  let status: number
  try {
    const res = await fetch(webhook as string, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(POST_TIMEOUT_MS),
    })
    status = res.status
  } catch (e) {
    // The error's name only: a fetch error message can carry the address, which is the secret.
    return finish(false, { posted: false }, `discord did not answer (${e instanceof Error ? e.name : "error"})`)
  }
  if (status < 200 || status > 299) return finish(false, { posted: false }, `discord answered ${status}`)
  return finish(problems.length === 0, { posted: true }, problemText)
}
