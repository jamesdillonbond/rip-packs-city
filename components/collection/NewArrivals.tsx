// NewArrivals — "New in this binder" (2026-12-28, Trevor: rip a pack, open RPC a minute later, see what it is worth).
//
// On open, every minute while it is on screen, and on coming back to the page, it asks /api/wallet/arrivals, which reads
// the chain. Only the first check says it is checking: the later ones change nothing on screen unless something moved.
// What arrived in the last 24 hours is listed best first, with its total. The binder table sorts by value, so without this
// three $1 pulls land deep in the list with nothing saying they came.
//
// HONESTY: a check that failed says so and is never "nothing new"; an unpriced item is counted as unpriced, never $0; a
// list still being read says it is. Long lists collapse (Trevor 11-28). Signed out it draws nothing (the route is gated).
"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { signedInOnce } from "@/lib/auth/signed-in-client"
import { getEntityLabels } from "@/lib/entity-labels"
import { momentRowHref } from "@/components/collection/CollectionMomentTable"
import { getThumbnailUrl } from "@/lib/collection/helpers"

/** Three on a phone leave the collection value on the first screen or two. */
const SHOWN = 3
/** while the page is on screen: ask again this often */
export const POLL_MS = 60_000
/** back on the page after this long: ask at once */
export const RECHECK_AFTER_MS = 20_000
/** still being read: ask again this soon, this many times */
export const RETRY_MS = 6_000
export const MAX_RETRIES = 8

export const ARRIVALS_SLUGS = new Set(["nba-top-shot", "nfl-all-day", "laliga-golazos", "disney-pinnacle"])

type Item = {
  moment_id: string; edition_key: string | null; render_id: string | null; serial_number: number | null
  name: string | null; set_name: string | null; image_url: string | null
  fmv_usd: number | null; paid_usd: number | null; method: string | null
}
type Answer = {
  checked: "no_change" | "updated" | "pending" | "failed" | "skipped"
  new_count: number | null; count: number; total_fmv_usd: number | null; unpriced: number; settling: number; items: Item[]
}

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" })

export default function NewArrivals({ wallet, collectionSlug, onUpdated }: { wallet: string | null; collectionSlug: string; onUpdated: () => void }) {
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [state, setState] = useState<"off" | "checking" | "done" | "error">("off")
  const [all, setAll] = useState(false)
  const lastCheck = useRef(0)
  const busy = useRef(false)
  const updated = useRef(onUpdated)
  useEffect(function() { updated.current = onUpdated }, [onUpdated])
  const on = !!wallet && /^0x[0-9a-f]{16}$/i.test(wallet) && ARRIVALS_SLUGS.has(collectionSlug)

  const run = useCallback(async function(isLive: () => boolean, quiet = false) {
    if (!on || busy.current) return
    busy.current = true
    lastCheck.current = Date.now()
    try {
      if ((await signedInOnce()) === false || !isLive()) return
      if (!quiet) setState("checking")
      let told = false
      for (let attempt = 0; ; attempt++) {
        const res = await fetch("/api/wallet/arrivals?wallet=" + encodeURIComponent(wallet!) + "&collection=" + encodeURIComponent(collectionSlug), { cache: "no-store" })
        if (!isLive()) return
        if (res.status === 401) { setState("off"); return }
        const a = res.ok ? ((await res.json()) as Answer) : null
        if (!isLive()) return
        // A quiet check that could not be made leaves the last good answer up; the next one is a minute away.
        if (quiet && attempt === 0 && (!a || !Array.isArray(a.items) || a.checked === "failed" || a.checked === "skipped")) return
        if (!a || !Array.isArray(a.items)) { setState("error"); return }
        setAnswer(a)
        // A re-ask inside the server's 20 s spacing is "skipped": the first answer's walk is still the open question.
        const reading = a.checked === "pending" || a.settling > 0 || (attempt > 0 && a.checked === "skipped")
        // The table and the totals follow once per check, when the binder itself has changed.
        if (!told && (a.checked === "updated" || (attempt > 0 && !reading))) { told = true; updated.current() }
        if (reading) setState("checking")
        if (!reading || attempt >= MAX_RETRIES) { setState(a.checked === "failed" ? "error" : "done"); return }
        await new Promise(function(r) { setTimeout(r, RETRY_MS) })
        if (!isLive()) return
      }
    } catch {
      if (isLive() && !quiet) setState("error")
    } finally {
      busy.current = false
      lastCheck.current = Date.now()
    }
  }, [on, wallet, collectionSlug])

  useEffect(function() {
    let live = true
    busy.current = false
    setAnswer(null); setAll(false); setState("off")
    const isLive = function() { return live }
    void run(isLive)
    const onReturn = function() {
      if (document.visibilityState === "visible" && Date.now() - lastCheck.current > RECHECK_AFTER_MS) void run(isLive, true)
    }
    const id = setInterval(function() { if (document.visibilityState === "visible") void run(isLive, true) }, POLL_MS)
    document.addEventListener("visibilitychange", onReturn)
    // Two windows side by side: the pack is opened in the other one, and this one was never hidden.
    window.addEventListener("focus", onReturn)
    return function() {
      live = false
      clearInterval(id)
      document.removeEventListener("visibilitychange", onReturn)
      window.removeEventListener("focus", onReturn)
    }
  }, [run])

  if (!on || state === "off") return null
  const { unit, units } = getEntityLabels(collectionSlug)
  const noun = function(n: number) { return (n === 1 ? unit : units) }
  const reading = !!answer && (answer.checked === "pending" || answer.settling > 0)
  const still = Math.max(answer?.settling ?? 0, answer?.checked === "pending" ? answer?.new_count ?? 0 : 0)
  const line =
    state === "checking" ? (reading && still > 0 ? `Found ${still.toLocaleString("en-US")} new ${noun(still)}. Reading ${still === 1 ? "it" : "them"} now…` : `Checking for new ${units}…`)
    : state === "error" ? `Couldn't check for new ${units} just now.`
    : reading ? `Some new ${units} are still being read. Check back in a minute.`
    : answer && answer.count === 0 && answer.checked !== "skipped" ? "Up to date with the blockchain" : null
  const muted: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.5 }
  const status = line ? (
    <div role="status" style={{ ...muted, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      <span>{line}</span>
      {state === "error" && (
        <button type="button" onClick={function() { void run(function() { return true }) }} style={{ ...muted, color: "var(--rpc-text-primary)", background: "transparent", border: "1px solid var(--rpc-border)", borderRadius: "var(--radius-md)", padding: "4px 10px", cursor: "pointer" }}>
          Try again
        </button>
      )}
    </div>
  ) : null

  if (!answer || answer.count === 0) return <div data-testid="new-arrivals" className="mb-4">{status}</div>

  const rows = all ? answer.items : answer.items.slice(0, SHOWN)
  const priced = answer.count - answer.unpriced
  return (
    <section data-testid="new-arrivals" aria-label={`New ${units}`} className="mb-5" style={{ border: "1px solid var(--rpc-border)", borderRadius: "var(--radius-md)", background: "var(--rpc-surface)", padding: "14px 16px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 14px", alignItems: "baseline" }}>
        <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 20, textTransform: "uppercase", letterSpacing: "0.03em", color: "var(--rpc-text-primary)" }}>
          {answer.count.toLocaleString("en-US")} new {noun(answer.count)}
        </h2>
        {priced > 0 && answer.total_fmv_usd != null && (
          <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 18, color: "var(--rpc-text-primary)" }}>{usd(Number(answer.total_fmv_usd))}</span>
        )}
        <span style={muted}>added to this binder in the last 24 hours{answer.unpriced > 0 ? ` · ${answer.unpriced.toLocaleString("en-US")} not priced yet` : ""}</span>
      </div>
      <ul style={{ margin: "10px 0 0", padding: 0, listStyle: "none", display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 260px), 1fr))" }}>
        {rows.map(function(i) {
          const how = i.method === "pack_pull" ? "From a pack" : i.paid_usd != null && Number(i.paid_usd) > 0 ? `Paid ${usd(Number(i.paid_usd))}` : null
          const thumb = getThumbnailUrl({ momentId: i.moment_id, thumbnailUrl: i.image_url } as Parameters<typeof getThumbnailUrl>[0], collectionSlug)
          return (
            <li key={i.moment_id} style={{ minWidth: 0 }}>
              <Link prefetch={false} href={momentRowHref(collectionSlug, { momentId: i.moment_id, renderId: i.render_id ?? undefined, editionKey: i.edition_key ?? undefined })}
                style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44, padding: "6px 8px", border: "1px solid var(--rpc-border)", borderRadius: "var(--radius-md)", textDecoration: "none", color: "var(--rpc-text-primary)" }}>
                {/* The box keeps its size with no art, so rows line up. The name beside it says what it is: alt is empty. */}
                <span aria-hidden="true" style={{ flex: "0 0 auto", width: 40, height: 50, borderRadius: 4, overflow: "hidden", background: "var(--rpc-surface-raised)" }}>
                  {thumb && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={thumb} alt="" width={40} height={50} loading="lazy" style={{ width: 40, height: 50, objectFit: "contain" }}
                      onError={function(e) { e.currentTarget.style.display = "none" }} />
                  )}
                </span>
                <span style={{ flex: "1 1 auto", minWidth: 0 }}>
                  <span style={{ display: "block", fontWeight: 600, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{i.name ?? unit}</span>
                  <span style={{ ...muted, display: "block", fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {[i.set_name, i.serial_number != null ? `#${i.serial_number}` : null, how].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span style={{ flex: "0 0 auto", fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 14 }}>
                  {i.fmv_usd != null ? usd(Number(i.fmv_usd)) : <span style={muted}>No price yet</span>}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
      {answer.items.length > SHOWN && (
        <button type="button" aria-expanded={all} onClick={function() { setAll(!all) }} style={{ ...muted, marginTop: 10, color: "var(--rpc-text-primary)", background: "transparent", border: "1px solid var(--rpc-border)", borderRadius: "var(--radius-md)", padding: "8px 12px", cursor: "pointer" }}>
          {all ? "Show fewer" : `Show all ${answer.items.length.toLocaleString("en-US")}`}
        </button>
      )}
      {status && <div style={{ marginTop: 10 }}>{status}</div>}
    </section>
  )
}
