"use client"
// components/onboarding/FirstRunTour.tsx
//
// First-run product tour. Activates only on the first authenticated
// session — driven by profile_bio.first_run_completed_at being NULL.
// Five steps: welcome (centered modal), then four anchored coach-marks
// pointing at: collection switcher chip, saved-wallets card, chatbot
// launcher, sniper nav link. Final step dismisses and POSTs the
// completion stamp.
//
// Dismissal (each one POSTs first_run_completed_at, and each is named in the
// `first-run-tour-ended` event's `via`):
//   - "Skip" button on the welcome step            → via "skip"
//   - the last step's button                       → via "finish"
//   - Esc key on any step                          → via "escape"
//   - a click outside the popover on an ANCHORED   → via "backdrop"
//     step (those steps have no other way out)
//   ⚠ A click outside the WELCOME step does nothing (2026-12-23). It is a
//     centred modal with its own Skip button, and one stray click on the dimmed
//     page used to end the tour for good — in the 30 days to 12-23, 8 of 14
//     tours ended on step 1 and the event could not say how.
//
// Anchor lookup uses data-tour-anchor selectors so consumer pages don't
// need to import this component to participate. If an anchor isn't
// present on the current page (e.g. saved-wallets card not yet rendered),
// the step falls back to a centered modal with the same body copy.
//
// Brand system: rpc-tokens.css var(--rpc-red), Barlow Condensed display,
// Share Tech Mono body. Backdrop is the same heavy 85%-opacity +
// backdrop-blur-md pattern used by PaywallModal so the layered modal
// state reads consistently across surfaces.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import type { CSSProperties } from "react"
import { useModalA11y } from "@/lib/hooks/useModalA11y"
import { publishedCollections } from "@/lib/collections"
import { RPC_TOUR_STEP_EVENT } from "@/lib/dashboard-tabs"
import { track } from "@/lib/telemetry/track"

interface TourStep {
  id: string
  title: string
  body: string
  anchor?: string // data-tour-anchor selector value; undefined = centered
  cta: string
  /** Optional link under the body (2026-11-27: the welcome step's beginner's guide). */
  link?: { href: string; label: string }
}

/** "A, B, and C" — the published collections' names, in registry order. */
function listNames(labels: string[]): string {
  if (labels.length <= 1) return labels[0] ?? ""
  return `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`
}

const STEPS: TourStep[] = [
  {
    id: "welcome",
    title: "Welcome to Rip Packs City",
    // 2026-11-27: was "…for Flow blockchain collectibles" — RPC also covers Solana (Candy),
    // Aptos (UFC Strike) and Panini's own chain. The link is for a visitor new to all of it.
    body: "Market values, deals, pack EV and your whole collection for every digital collectible we cover, in one place. Quick tour, then you're in.",
    link: { href: "/help/new-to-collecting", label: "New to digital collectibles? Read the beginner's guide" },
    cta: "Show me around",
  },
  {
    id: "collection-switcher",
    title: "One wallet, every collection",
    // Derived from the registry (2026-11-06): this line named five collections
    // by hand while seven were published (Candy MLB and Panini were missing).
    body: `We cover ${listNames(publishedCollections().map((c) => c.label))}. Add your wallets once and everything you hold — Moments, Pins and Cards — rolls up here: one portfolio, one count.`,
    // ⚠ Anchored to the portfolio stat tiles (Total Assets · Portfolio FMV ·
    // Collections), not "collection-switcher": that element lives on
    // collection pages, and the tour runs on the dashboard, where the step was
    // centred over nothing (2026-09-02 QA). It was then re-anchored to the
    // wallets card — the SAME box the next step spotlights, so the tour sat on
    // one box for two steps (re-QA 2026-09-03). The stat tiles are the thing
    // this step is about, and they are distinct from step 3's card.
    anchor: "portfolio-stats",
    cta: "Got it",
  },
  {
    id: "saved-wallets",
    // ⚠ No number here. The cap comes from checkFeatureQuota at request time;
    // a hard-coded "3" drifted from it once already (2026-09-02 QA #9).
    title: "Save your wallets",
    // 2026-11-27: named only the Flow identifier; other chains take their own (no collection named
    // here — first-run-tour-anchors-exist-and-do-not-repeat.test.ts pins that).
    body: "Add your Dapper or Top Shot username (or a Flow address), plus the username or address you use on any other collection we cover — no password, no wallet connection. We'll pre-warm the data so it loads instantly.",
    anchor: "saved-wallets-card",
    cta: "Got it",
  },
  {
    id: "trophy-case",
    title: "Build your trophy case",
    // ⚠ No URL template here. This copy used to end "at
    // rippackscity.com/profile/<you>/trophy-case", and a new collector typed it
    // in literally on 2026-09-29 and landed on /profile/%3Cyou%3E/trophy-case.
    body: "Pin your 6 best Moments or Cards, add a caption, and share the case on X — it gets its own page and social card, linked from your profile.",
    anchor: "trophy-case",
    cta: "Got it",
  },
  {
    id: "chatbot",
    title: "Ask anything",
    body: "The concierge knows your collection, current FMV, and live deals. Try \"show me the best LeBron deals under $50\".",
    anchor: "chatbot-launcher",
    cta: "Got it",
  },
  {
    id: "sniper",
    title: "Real-time deal flow",
    body: "Sniper surfaces listings priced below FMV across the collections we cover. Perfect during pack drops.",
    anchor: "sniper-nav-link",
    cta: "Got it, let me explore",
  },
]

const BACKDROP: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 90,
  background: "rgba(0,0,0,0.85)",
  backdropFilter: "blur(12px)",
  WebkitBackdropFilter: "blur(12px)",
}

// Anchored steps: a transparent click-catcher plus a SPOTLIGHT box over the
// anchor whose giant box-shadow dims everything else. Until 2026-09-02 every
// step blurred the whole page, so "Switch collections any time" pointed at
// nothing the collector could see (onboarding QA walkthrough, step 4).
const BACKDROP_CLEAR: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 90,
  background: "transparent",
}

const SPOTLIGHT: CSSProperties = {
  position: "fixed",
  zIndex: 90,
  borderRadius: 12,
  border: "2px solid var(--rpc-red, #E03A2F)",
  boxShadow: "0 0 0 9999px rgba(0,0,0,0.78), 0 0 24px rgba(224,58,47,0.45)",
  pointerEvents: "none",
  transition: "top 160ms ease, left 160ms ease, width 160ms ease, height 160ms ease",
}

interface SpotRect {
  top: number
  left: number
  width: number
  height: number
}

const POPOVER: CSSProperties = {
  position: "fixed",
  zIndex: 91,
  maxWidth: 380,
  background: "var(--rpc-surface)",
  border: "1px solid var(--rpc-red-border, rgba(224,58,47,0.4))",
  borderRadius: "var(--radius-lg, 12px)",
  padding: 22,
  boxShadow: "0 20px 60px rgba(0,0,0,0.5)",
  fontFamily: "var(--font-mono)",
  color: "var(--rpc-text-secondary)",
  display: "flex",
  flexDirection: "column",
  gap: 12,
}

const TITLE: CSSProperties = {
  fontFamily: "var(--font-display)",
  fontWeight: 900,
  fontSize: 20,
  letterSpacing: "0.04em",
  textTransform: "uppercase",
  color: "var(--rpc-text-primary)",
  margin: 0,
}

const BODY: CSSProperties = {
  fontSize: 13,
  lineHeight: 1.7,
  margin: 0,
}

const STEP_BAR: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  fontSize: 10,
  letterSpacing: "0.12em",
  textTransform: "uppercase",
  color: "var(--rpc-text-muted)",
}

const FOOTER: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  marginTop: 4,
}

const PRIMARY_BTN: CSSProperties = {
  background: "var(--rpc-red-fill)",
  color: "#fff",
  border: "none",
  padding: "10px 18px",
  borderRadius: "var(--radius-sm, 6px)",
  fontFamily: "var(--font-display)",
  fontWeight: 800,
  fontSize: 12,
  letterSpacing: "0.14em",
  textTransform: "uppercase",
  cursor: "pointer",
}

const SECONDARY_BTN: CSSProperties = {
  background: "transparent",
  color: "var(--rpc-text-muted)",
  border: "none",
  padding: "10px 14px",
  fontFamily: "var(--font-mono)",
  fontSize: 11,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  cursor: "pointer",
}

// Distance between anchor and popover in px; matters when the anchor is
// near the viewport edge.
const ANCHOR_GAP = 12

interface PopoverPosition {
  top: number
  left: number
  centered: boolean
}

function computePosition(anchorEl: HTMLElement | null, popoverWidth: number, popoverHeight: number): PopoverPosition {
  if (!anchorEl) {
    return { top: 0, left: 0, centered: true }
  }
  const rect = anchorEl.getBoundingClientRect()
  const viewportW = window.innerWidth
  const viewportH = window.innerHeight

  // Prefer below; fall back above; fall back centered if neither fits.
  const fitsBelow = rect.bottom + ANCHOR_GAP + popoverHeight <= viewportH
  const fitsAbove = rect.top - ANCHOR_GAP - popoverHeight >= 0
  let top: number
  if (fitsBelow) {
    top = rect.bottom + ANCHOR_GAP
  } else if (fitsAbove) {
    top = rect.top - popoverHeight - ANCHOR_GAP
  } else {
    // The anchor is taller than the room left for the popover (a whole
    // dashboard section). Pin the popover to the bottom edge of the viewport
    // rather than centring it ON TOP of the thing it is pointing at.
    top = Math.max(16, viewportH - popoverHeight - 16)
  }
  // Horizontally center on the anchor, then clamp to viewport.
  const idealLeft = rect.left + rect.width / 2 - popoverWidth / 2
  const left = Math.max(16, Math.min(viewportW - popoverWidth - 16, idealLeft))
  return { top, left, centered: false }
}

/** How a tour ended — carried on `first-run-tour-ended` so a stray click is told from a choice. */
export type TourEndVia = "skip" | "finish" | "escape" | "backdrop"

interface FirstRunTourProps {
  enabled: boolean
  onDismiss: () => void
  /** True when the member asked for the tour again (/dashboard?tour=1), so the
   *  events can be kept out of the first-run funnel. */
  replay?: boolean
}

export default function FirstRunTour({ enabled, onDismiss, replay = false }: FirstRunTourProps) {
  const [stepIndex, setStepIndex] = useState(0)
  const [pos, setPos] = useState<PopoverPosition>({ top: 0, left: 0, centered: true })
  const [spot, setSpot] = useState<SpotRect | null>(null)

  const step = STEPS[stepIndex]
  const isLast = stepIndex === STEPS.length - 1
  const isFirst = stepIndex === 0

  // 2026-12-06: the tour had no events at all. Every member's profile carries
  // first_run_completed_at, which is stamped by ANY dismissal, so "completed"
  // could not tell a member who read six steps from one who pressed Skip on the
  // first. `shown` once per mount; `ended` says which step it closed on.
  const stepRef = useRef(0)
  useEffect(() => {
    stepRef.current = stepIndex
  }, [stepIndex])
  useEffect(() => {
    if (enabled) track("first-run-tour-shown", { steps: STEPS.length, replay })
  }, [enabled, replay])

  const dismiss = useCallback(async (via: TourEndVia) => {
    const at = stepRef.current
    track("first-run-tour-ended", { at: at + 1, of: STEPS.length, finished: at === STEPS.length - 1, via, replay })
    onDismiss()
    try {
      await fetch("/api/profile/first-run-tour", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completed: true }),
      })
    } catch { /* fall back to localStorage cache below */ }
    try {
      localStorage.setItem("rpc:first-run-completed", "1")
    } catch { /* private mode */ }
  }, [onDismiss, replay])
  const dismissByEscape = useCallback(() => { void dismiss("escape") }, [dismiss])

  // Modal a11y: focus into the dialog on open, trap Tab, Escape to dismiss, and
  // restore focus on close. The returned ref doubles as the popover measurement
  // ref used by the positioning effect below.
  const popoverRef = useModalA11y<HTMLDivElement>(enabled, dismissByEscape)

  // 2026-11-06 (dashboard tabs): an anchored step's element may sit on a tab
  // that is not showing. Announce the step BEFORE measuring; the dashboard
  // listens and opens the tab that holds the anchor (DASH_TAB_FOR_ANCHOR), so
  // the layout effect below finds it on the next paint instead of centring the
  // popover over nothing. A page with no listener is unaffected.
  const [nudge, setNudge] = useState(0)
  useEffect(() => {
    if (!enabled || !step.anchor) return
    try {
      window.dispatchEvent(new CustomEvent(RPC_TOUR_STEP_EVENT, { detail: { anchor: step.anchor } }))
    } catch { /* older engines */ }
    // The listener's tab switch renders on the next frame; re-measure after it.
    const id = typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => setNudge((n) => n + 1)) : null
    return () => { if (id != null) cancelAnimationFrame(id) }
  }, [stepIndex, step.anchor, enabled])

  // Position the popover after layout — re-runs on step change + resize.
  useLayoutEffect(() => {
    if (!enabled) return
    function reposition() {
      const anchorEl = step.anchor
        ? document.querySelector<HTMLElement>(`[data-tour-anchor="${step.anchor}"]`)
        : null
      const node = popoverRef.current
      const w = node?.offsetWidth ?? 380
      const h = node?.offsetHeight ?? 200
      setPos(computePosition(anchorEl, w, h))
      if (anchorEl) {
        const r = anchorEl.getBoundingClientRect()
        const pad = 6
        setSpot({
          top: r.top - pad,
          left: r.left - pad,
          width: r.width + pad * 2,
          height: r.height + pad * 2,
        })
      } else {
        setSpot(null)
      }
    }
    // Bring the anchor on screen before measuring — a section further down
    // the dashboard (saved wallets, trophy case) was otherwise "anchored" to a
    // rect off the bottom of the viewport and the popover fell back to centred.
    const anchorEl = step.anchor
      ? document.querySelector<HTMLElement>(`[data-tour-anchor="${step.anchor}"]`)
      : null
    if (anchorEl && typeof anchorEl.scrollIntoView === "function") {
      const r = anchorEl.getBoundingClientRect()
      const offscreen = r.top < 0 || r.bottom > window.innerHeight
      if (offscreen) {
        try {
          anchorEl.scrollIntoView({ block: r.height > window.innerHeight * 0.6 ? "start" : "center" })
        } catch { /* older engines */ }
      }
    }
    reposition()
    window.addEventListener("resize", reposition)
    window.addEventListener("scroll", reposition, true)
    return () => {
      window.removeEventListener("resize", reposition)
      window.removeEventListener("scroll", reposition, true)
    }
  }, [stepIndex, step.anchor, enabled, nudge])

  if (!enabled) return null

  const popoverStyle: CSSProperties = pos.centered
    ? { ...POPOVER, top: "50%", left: "50%", transform: "translate(-50%, -50%)" }
    : { ...POPOVER, top: pos.top, left: pos.left }

  return (
    <>
      {/* A click outside ends an ANCHORED step (its only other exits are Back and
          the next button) but never the welcome step — see the header note. */}
      <div
        style={spot ? BACKDROP_CLEAR : BACKDROP}
        aria-hidden
        data-tour-backdrop
        onClick={isFirst ? undefined : () => { void dismiss("backdrop") }}
      />
      {spot && <div style={{ ...SPOTLIGHT, ...spot }} aria-hidden data-tour-spotlight />}
      <div
        ref={popoverRef}
        style={popoverStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby="first-run-title"
      >
        <div style={STEP_BAR}>
          Step {stepIndex + 1} of {STEPS.length}
          <span aria-hidden style={{ flex: 1, height: 1, background: "var(--rpc-border)" }} />
        </div>
        <h2 id="first-run-title" style={TITLE}>{step.title}</h2>
        <p style={BODY}>{step.body}</p>
        {step.link && (
          <p style={{ ...BODY, marginTop: 8 }}>
            <a href={step.link.href} style={{ color: "var(--rpc-red-text)", textDecoration: "underline", textUnderlineOffset: 3 }}>
              {step.link.label} →
            </a>
          </p>
        )}
        <div style={FOOTER}>
          {isFirst ? (
            <button onClick={() => { void dismiss("skip") }} style={SECONDARY_BTN}>Skip</button>
          ) : (
            <button onClick={() => setStepIndex(i => Math.max(0, i - 1))} style={SECONDARY_BTN}>
              ← Back
            </button>
          )}
          <button
            onClick={() => {
              if (isLast) void dismiss("finish")
              else setStepIndex(i => Math.min(STEPS.length - 1, i + 1))
            }}
            style={PRIMARY_BTN}
          >
            {step.cta}
          </button>
        </div>
      </div>
    </>
  )
}
