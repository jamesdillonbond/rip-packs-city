"use client"

// components/WalletSearchBand.tsx
//
// The compact, layout-level placement of the wallet-lookup wedge.
//
// WHY THE LAYOUT AND NOT A PAGE (2026-07-25, measured from funnel_events):
// The wedge input historically lived only on the marketing home — the LEAST
// visited surface (home_view 20/7d vs collection_view 131/7d, insights_view
// 40/7d). The obvious fix ("put it on the collection landing page") is a trap:
// broken down by tab, /overview is only 8.8% of collection_view. The real
// distribution over 30d is
//     /<c>/edition/*  51.4%   /<c>/pack/*  15.5%
//     /<c>/collection 14.2%   /<c>/overview 8.8%   rest 10%
// and on /insights the hub itself is only ~18% of insights_view (first-mint,
// squeeze, pack-sniper and the other boards are the rest). A page-level block
// on either landing page would therefore reach <10% of the traffic it is meant
// to catch. Rendering ONE instance from each of the two layouts reaches 100%
// of both subtrees for one mount.
//
// WHY THIS IS NOT A SECOND HEADER (RPC_DESIGN_SYSTEM §3):
// §3 reserves header / nav / ticker for the (collections) layout, and forbids a
// second one anywhere in that subtree. This band carries no logo, no nav links,
// no breadcrumb, no collection switcher, no tab bar and no ticker — it is a
// single-row content card that renders INSIDE the existing <main>, above
// {children}, sharing that <main>'s max-width and padding. It is the first
// content block, not chrome: nothing here duplicates a chrome affordance.
//
// SCALE (§9 mobile): one line of copy + the 52px input row. At 390px the copy
// and the input stack, giving ~100px total — one band, not a hero. The 32px
// decorative glyph and 32px padding of the old /overview hero are deliberately
// NOT reproduced. Touch targets are the 52px input and 52px button (>=44px).
//
// ⚠ That paragraph described the INTENT and not the render for four weeks.
// MEASURED 2026-08-22 in Chromium at 390x844: the band was **350px** tall — a
// 3.5x overshoot, above the fold on every collection and insights page, for the
// anonymous mobile visitor the band exists for. Cause: the input wrapper was
// given `flex: "1 1 300px"` as an INLINE style. `flex-basis` sizes the MAIN
// axis, and the media query below flips the main axis from width to HEIGHT, so
// on mobile the 300px width-basis became a 300px HEIGHT — and an inline style
// is exactly the one thing a media query cannot override. The shorthand now
// lives in `.rpc-wsb-input` where the query can reach it. Remeasured after:
// **100px**. The lesson generalises: a size that changes meaning at a
// breakpoint must not be an inline style.
//
// It renders on the server pass (so the entry point is in the delivered HTML
// and is crawlable/verifiable) and removes itself client-side once a wallet is
// already known, so a returning collector is never nagged.
//
// WHO IT IS FOR (2026-08-22): ANONYMOUS visitors only. A SIGNED-IN collector
// already has a wallet on their account — the collection tab auto-loads it on
// mount (rpc_last_wallet / rpc_owner_key, else the account's saved wallet via
// AutoSearchReader — so this holds on a device that never searched too),
// WalletHydrator keeps the session
// warm and WalletPreloader pre-fetches the owned set — so asking them to paste
// an address is pure noise at the top of every tab. The auth check is
// affirmative-only: we hide on a KNOWN session, never on a failed/unknown auth
// read, so a Supabase hiccup leaves the anon entry point exactly where it is.

import { useEffect, useState, type ReactNode } from "react"
import { usePathname, useRouter } from "next/navigation"
import WalletSearch from "@/components/WalletSearch"
import { getSupabaseBrowser } from "@/lib/auth/supabase-client"
import { getCollection } from "@/lib/collections"
import { trackFunnelEvent } from "@/lib/track-funnel"
import InsightsEmailCapture, { DIGEST_BAND_PATHS } from "@/components/insights/InsightsEmailCapture"
import { anonValueCtaCopy } from "@/lib/auth/anon-value-cta-copy"

// WHERE IT SITS (2026-12-25, phone design pass). An ENTITY page (an edition, a player, a set, a
// pack: three or more path segments) is where search lands, and the visitor came for that page's
// subject. Read at 390 px that day, this band and the header above it filled the first screen of
// /nba-top-shot/edition/<key> and the Moment's name and price began on the second. Over the 30
// days to 12-25 the band took 15 look-ups (funnel_events wallet_paste, surface collection_layout)
// against 51 from the home page, while edition pages were 138 of the landings and 119 of those
// visitors left after one page. So the collection layout now mounts the band twice and each mount
// answers for its own place: "top" renders on the tab pages only, "bottom" on entity pages only,
// after the page's content. An edition page whose collection has its own look-up prompt
// (AnonCollectionValueCta) gets no band at all: that prompt is the same question, already asked
// beside the Moment.
export function isEntityPath(pathname: string | null | undefined): boolean {
  return !!pathname && /^\/[^/]+\/[^/]+\/[^/]/.test(pathname)
}

// Kill switch. Absent/anything-but-"off" = on, so no env var is required to
// ship; setting NEXT_PUBLIC_WALLET_BAND=off in Vercel disables both placements
// at the next build without a code change.
const DISABLED = process.env.NEXT_PUBLIC_WALLET_BAND === "off"

// Routes that ARE the wallet tool, or that already carry their own dedicated
// wallet hero. A second box on these would be redundant, not reachable.
const SUPPRESSED = new Set([
  "/insights", // hub — has the InsightsWalletSearch hero in its own <section>
  "/insights/account-value", // AccountValueSearch is the page's whole point
  "/insights/tc-report", // the report itself, driven by ?wallet=
  "/insights/squeeze-check", // wallet-scoped tool with its own input
  "/nba-top-shot/challenges", // has its own box, answered on the page; this one navigated away from it (2026-12-24)
])

// `compact` is the phone-width placeholder (2026-12-06). Measured at 390 px the
// band's field has ~190 px of text room at 16px mono (8.6 px a character), so a
// compact line stays at 18 characters or fewer.
const COPY: Record<string, { title: string; placeholder: string; compact?: string; hint: ReactNode }> = {
  "nba-top-shot": {
    title: "What's your collection worth?",
    placeholder: "Top Shot username or 0x wallet…",
    compact: "Username or wallet",
    hint: "Free, no signup. Total FMV + your top moments.",
  },
  // Candy MLB is on Solana, so the __default copy ("Flow wallet address (0x…)")
  // was instructing a Candy collector to paste something that does not exist for
  // their chain — on the tab for their own collection. 2026-09-19.
  "candy-mlb": {
    title: "What's your collection worth?",
    placeholder: "Solana wallet address…",
    compact: "Solana wallet",
    hint: "Free, no signup. Total FMV + your top moments.",
  },
  // Disney Pinnacle collects PINS; the default "top moments" was the only
  // sports word left on every Pinnacle tab (2026-09-27).
  "disney-pinnacle": {
    title: "What's your collection worth?",
    placeholder: "Flow wallet address (0x…)",
    compact: "Flow wallet (0x…)",
    hint: "Free, no signup. Total FMV + your top pins.",
  },
  __default: {
    title: "What's your collection worth?",
    placeholder: "Flow wallet address (0x…)",
    compact: "Flow wallet (0x…)",
    hint: "Free, no signup. Total FMV + your top moments.",
  },
  __insights: {
    title: "Check your own wallet",
    placeholder: "Top Shot username or 0x wallet…",
    compact: "Username or wallet",
    hint: "Free, no signup. Runs the full Top Collector Report.",
  },
}

const CSS = `
.rpc-wsb{display:flex;align-items:center;justify-content:space-between;gap:var(--space-lg);
  flex-wrap:wrap;padding:14px 18px;margin-bottom:20px;
  padding-left:max(18px,env(safe-area-inset-left));
  padding-right:max(18px,env(safe-area-inset-right));}
.rpc-wsb-copy{display:flex;flex-direction:column;gap:3px;min-width:0;}
.rpc-wsb-title{font-family:var(--font-display);font-weight:800;font-size:var(--text-lg);
  letter-spacing:0.04em;text-transform:uppercase;color:var(--rpc-text-primary);line-height:1.1;}
.rpc-wsb-hint{font-family:var(--font-mono);font-size:var(--text-sm);
  letter-spacing:0.04em;color:var(--rpc-text-muted);}
/* ⚠ The flex shorthand for the input MUST live here, not in an inline style.
   flex-basis sizes the MAIN axis, and the main axis flips from width to HEIGHT
   in the column layout below — as an inline style it is unoverridable by the
   media query, and the band rendered 350px tall on a 390px viewport (measured
   2026-08-22) instead of the ~100px it is specified as. NOTE: no backticks in
   this comment — it lives inside a template literal. */
.rpc-wsb-input{flex:1 1 300px;}
.rpc-wsb[data-placement="bottom"]{margin-top:28px;margin-bottom:0;}
@media (max-width:640px){
  .rpc-wsb{flex-direction:column;align-items:stretch;gap:10px;padding:12px 14px;margin-bottom:16px;}
  .rpc-wsb-title{font-size:var(--text-base);}
  .rpc-wsb-hint{display:none;}
  /* Column layout: basis would be height. Let the 52px box size itself. */
  .rpc-wsb-input{flex:0 0 auto;}
}
`

export default function WalletSearchBand({
  scope,
  collectionId,
  placement = "top",
}: {
  /**
   * Which layout mounted this. Drives copy, destination and — via `surface` —
   * the attribution axis in funnel_events, so the next measurement can say
   * WHICH placement produced the pastes rather than just "more pastes".
   */
  scope: "collection" | "insights"
  collectionId?: string
  /** Which of the collection layout's two mounts this is. See WHERE IT SITS above. */
  placement?: "top" | "bottom"
}) {
  const pathname = usePathname()
  const [hasWallet, setHasWallet] = useState(false)
  const [signedIn, setSignedIn] = useState(false)

  // Signed-in visitors never see the band. Same contract the collection
  // banner's anon Sign-in pill carried until it was retired 2026-11-06 (the
  // header's SIGN IN now carries the ?next= return path), so the affordances
  // agree on what "signed in" means. Only a resolved session flips this — a rejected
  // getUser(), a missing browser client, or a still-pending check all leave
  // `signedIn` false and the band rendered, which is the anon default.
  useEffect(() => {
    let active = true
    let unsubscribe: (() => void) | undefined
    try {
      const supabase = getSupabaseBrowser()
      supabase.auth
        .getUser()
        .then(({ data }: { data: { user: unknown } | null }) => {
          if (active) setSignedIn(!!data?.user)
        })
        .catch(() => {
          /* auth read failed — stay anon, keep the band up */
        })
      const { data: sub } = supabase.auth.onAuthStateChange(
        (_e: string, session: { user?: unknown } | null) => {
          if (active) setSignedIn(!!session?.user)
        },
      )
      unsubscribe = () => sub?.subscription?.unsubscribe()
    } catch {
      /* no browser client (missing env) — stay anon */
    }
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [])

  useEffect(() => {
    // Deferred one tick on purpose. The band MUST be in the server-rendered
    // HTML (that is what makes the entry point crawlable and verifiable), so
    // the "already know this visitor's wallet" check can only run after
    // hydration — and it is scheduled rather than called synchronously in the
    // effect body so it does not cascade a render (react-hooks/set-state-in-
    // effect). The visible cost is one frame of a band a returning collector
    // does not need; the alternative is a hydration mismatch.
    let cancelled = false
    const id = setTimeout(() => {
      if (cancelled) return
      try {
        const known =
          localStorage.getItem("rpc_last_wallet") ||
          localStorage.getItem("rpc_collection_last_wallet")
        if (known) setHasWallet(true)
      } catch {
        /* private mode — just leave the band up */
      }
    }, 0)
    return () => {
      cancelled = true
      clearTimeout(id)
    }
  }, [])

  if (DISABLED || hasWallet || signedIn) return null
  if (pathname && SUPPRESSED.has(pathname)) return null
  // 2026-11-06 (390 px QA): /<collection>/collection — the Binder tab — IS the
  // wallet tool: its page renders its own "Enter <collection> username or wallet"
  // input, so the anonymous visitor saw two lookup boxes on one screen. Same
  // rule as SUPPRESSED above, keyed on the tab rather than one collection's path.
  if (pathname && /^\/[^/]+\/collection$/.test(pathname)) return null
  if (scope === "collection") {
    const entity = isEntityPath(pathname)
    if (placement === "top" ? entity : !entity) return null
    if (entity && pathname?.split("/")[2] === "edition" && collectionId && anonValueCtaCopy(collectionId)) return null
  }
  // 2026-09-06: the band submits to /share/<addr>, a FLOW wallet card. On a
  // non-Flow collection (Candy MLB, Solana, published thin) it would invite a
  // base58 address into a Cadence lookup and answer with an empty card — a
  // "0 moments" claim we manufactured. No band until that chain has a wallet tool.
  // ⛔ 2026-09-25: `chain && chain !== "flow"` let a NULL dbChain through —
  // Panini (published that day; owners are usernames, no wallets at all) would
  // have rendered a Flow wallet box. A known collection shows the band ONLY
  // when it is on Flow.
  if (scope === "collection" && collectionId) {
    const c = getCollection(collectionId)
    // 2026-10-14 — Panini gets its OWN band: a username lookup routed to the
    // public Panini collection tab (?username=, components/collection/
    // PaniniCollection.tsx), never the Flow wallet box. Measured 10-08..10-14:
    // Panini edition pages were about half of all Google landings (12 of 26
    // visits), 19 of 26 Google visits saw one page, and these pages carried NO
    // next step because this guard returned null for them.
    if (c && c.chain === "panini") {
      if (pathname === `/${collectionId}/collection`) return null // the tool itself
      // 2026-12-24: Challenges asks for the same username in its own box; two on one screen read as two tools.
      if (pathname === `/${collectionId}/challenges`) return null
      return <PaniniUsernameBand collectionId={collectionId} placement={placement} />
    }
    if (c && c.dbChain !== "flow") return null
    // 2026-11-28: MFL / BALLERZ (item grain) — /share is the edition-collection Total-FMV card
    // and has no MFL or BALLERZ rows, so the band would answer a holder with an empty card.
    // Their Binder tab carries its own wallet box (components/item-collection/ItemBinder).
    if (c && c.grain === "item") return null
  }

  // 2026-10-20 live sweep: /insights/panini-premiums and /insights/panini-squeeze
  // offered "Top Shot username or 0x wallet…" (the Flow Top Collector Report) on a
  // Panini (Ethereum, username-owned) board. A Panini board gets the Panini band;
  // the Candy MLB (Solana) board gets none — the report reads Flow wallets only.
  // 2026-12-06 (Trevor's choice): the rookie board's top slot is the weekly digest, not a
  // wallet box most of its Google visitors cannot use. Holders still have the board's own
  // "Hold any of these?" link to the binder.
  if (scope === "insights" && pathname && DIGEST_BAND_PATHS.has(pathname)) {
    return <InsightsEmailCapture variant="band" surface="rookie_board" />
  }

  if (scope === "insights" && pathname) {
    if (pathname.startsWith("/insights/panini-")) return <PaniniUsernameBand collectionId="panini-blockchain" />
    if (pathname.startsWith("/insights/candy-mlb")) return null
  }

  const copy =
    scope === "insights" ? COPY.__insights : COPY[collectionId ?? ""] ?? COPY.__default

  return (
    <section
      className="rpc-card rpc-wsb"
      aria-label="Look up a wallet"
      data-rpc-wallet-band={scope}
      data-placement={placement}
    >
      <style>{CSS}</style>
      <div className="rpc-wsb-copy">
        <span className="rpc-wsb-title">{copy.title}</span>
        <span className="rpc-wsb-hint">{copy.hint}</span>
      </div>
      <WalletSearch
        // Distinct per placement — see the surface convention note in
        // WalletSearch: explicit strings for interaction events, pathname for
        // the perPath view events.
        surface={scope === "insights" ? "insights_layout" : "collection_layout"}
        variant="inline"
        // Anon-safe destinations only. /share is the public Total-FMV card;
        // tc-report is the public deep report. Never /dashboard (auth-gated).
        destination={scope === "insights" ? "tc-report" : "share"}
        placeholder={copy.placeholder}
        compactPlaceholder={copy.compact}
        ariaLabel="Look up a Top Shot username or Flow wallet address"
        submitLabel="Go →"
        pendingLabel="…"
        className="rpc-wsb-input"
        // maxWidth is constant at every breakpoint, so it stays inline; the
        // flex shorthand is NOT — see .rpc-wsb-input in CSS above.
        style={{ maxWidth: 420 }}
        onSubmitValue={(raw) => {
          // Keep the in-app tabs' existing hydration contract: they read the
          // active wallet from localStorage (WalletHydrator).
          try {
            localStorage.setItem("rpc_last_wallet", raw)
            localStorage.setItem("rpc_collection_last_wallet", raw)
          } catch {
            /* ignore */
          }
        }}
      />
    </section>
  )
}

// Panini owners are USERNAMES, not addresses (lib/address.ts isPaniniUsername),
// so the lookup is a plain text field that hands off to the Panini collection
// tab, which reads ?username= on mount. The copy states what that tab shows —
// cards RPC has seen under the username, mostly its listings — so the band
// promises nothing the tab cannot deliver.
function PaniniUsernameBand({ collectionId, placement = "top" }: { collectionId: string; placement?: "top" | "bottom" }) {
  const router = useRouter()
  const [value, setValue] = useState("")
  return (
    <section className="rpc-card rpc-wsb" aria-label="Look up a Panini username" data-rpc-panini-band data-placement={placement}>
      <style>{CSS}</style>
      <div className="rpc-wsb-copy">
        <span className="rpc-wsb-title">Collect Panini cards?</span>
        <span className="rpc-wsb-hint">Free, no signup. See the cards RPC has seen under any Panini username.</span>
      </div>
      <form
        className="rpc-wsb-input"
        style={{ display: "flex", gap: 8, maxWidth: 420 }}
        onSubmit={(e) => {
          e.preventDefault()
          const username = value.trim()
          if (!username) return
          trackFunnelEvent({ eventType: "wallet_paste", walletAddress: username, surface: "panini_band" })
          router.push(`/${collectionId}/collection?username=${encodeURIComponent(username)}`)
        }}
      >
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Panini username"
          aria-label="Panini username"
          autoComplete="off"
          spellCheck={false}
          style={{ flex: 1, minWidth: 0, height: 52, padding: "0 14px", background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderRadius: 8, color: "var(--rpc-text-primary)", fontFamily: "var(--font-mono)", fontSize: 14 }}
        />
        <button
          type="submit"
          // brand-exception: white label on the red CTA button — theme-independent
          style={{ height: 52, padding: "0 18px", background: "var(--rpc-red-fill)", border: "none", borderRadius: 8, color: "#fff", fontFamily: "var(--font-display)", fontWeight: 800, letterSpacing: "0.06em", cursor: "pointer" }}
        >
          Go →
        </button>
      </form>
    </section>
  )
}
