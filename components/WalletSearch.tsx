"use client"

// components/WalletSearch.tsx
//
// THE canonical wallet-search entry point — the product's top-of-funnel wedge
// ("paste a wallet, see what you own"). Factored out of HomePageMarketing's
// private WalletSearch on 2026-07-25 so the SAME input, with the SAME funnel
// instrumentation, can live on the surfaces that actually receive traffic.
//
// Why this exists (measured 2026-07-25, funnel_events, trailing 7d):
//   collection_view 131 · insights_view 40 · home_view 20
// i.e. ~90% of tracked views never touch the marketing home — the one surface
// that had an INSTRUMENTED wallet box. Meanwhile /insights and
// /<collection>/overview each carried their own FORKED, UNINSTRUMENTED copy of
// this input, so every paste on them was invisible (wallet_paste: 24 lifetime,
// 2 in 7d, last 2026-07-20). This component collapses those forks into one.
//
// Routing rule (do not regress): an ANON visitor must land on a PUBLIC result.
//   destination="share"     -> /share/<wallet>            (Total FMV card)
//   destination="tc-report" -> /insights/tc-report?wallet= (deep public report)
// Never push an anon paste at an auth-gated route (/dashboard, /<c>/collection)
// — bouncing the #1 CTA to /login is what killed this funnel before.
//
// `variant` reproduces the two looks that already shipped, verbatim, so this is
// a PLACEMENT + INSTRUMENTATION change and not a restyle:
//   "hero"   — the marketing-home hero box (56px, r10, centered, max 640)
//   "inline" — the /insights hub box (52px, r8, left, max 560)

import { useCallback, useState, type CSSProperties, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { useNarrowViewport } from "@/lib/hooks/use-narrow-viewport"
import { trackFunnelEvent } from "@/lib/track-funnel"
import { isSupportedAddress } from "@/lib/address"

const FLOW_ADDRESS = /^0x[0-9a-fA-F]{16}$/

// ⛔ 2026-09-19 — THIS BOX WAS RPC'S FRONT DOOR AND IT REFUSED HALF THE PRODUCT.
// The submit path gated on FLOW_ADDRESS alone, so a Candy MLB collector pasting
// their Solana wallet fell through to the USERNAME resolver, missed, and was
// told "Couldn't find that username. Try a Flow wallet address (0x…)."
//
// ⭐ The destination already worked. Measured live the same day, before any
// change here: /share/12J1uhKQcBYauomKvXDP2MA6msT3k8wx8oHHhV8gENAK returns 200
// and renders $13.00 across 5 moments with real Arweave art and per-collection
// rollup ("Candy MLB", 5 moments, $13). RPC holds 25,458 Candy wmc rows over 421
// wallets at 100% FMV coverage. NOTHING was missing except this regex's
// willingness to navigate there.
//
// `isSupportedAddress` (lib/address.ts) recognises Cadence, EVM and base58, so
// this box now opens for every chain RPC indexes rather than the one it started
// on. FLOW_ADDRESS stays — see the ordering note in `submit`.
// deep-audit R28. The default placeholder and aria-label BOTH promise "moment
// ID", and HOME_STEPS repeats it, but the submit path had no branch for one: a
// numeric id fell through to the username resolver, missed, and rendered
// "Couldn't find that username." — while the hint directly under the input said
// "Try a wallet address or username." The page contradicted itself in adjacent
// elements and blamed the reader for typing what it asked for.
//
// Bounded deliberately: 1-18 digits, no leading zero (Top Shot moment ids are
// positive integers well inside that). A looser \d+ would swallow pasted serial
// numbers and jersey numbers and send them to a guaranteed 404.
const MOMENT_ID = /^[1-9][0-9]{0,17}$/

export type WalletSearchVariant = "hero" | "inline"
export type WalletSearchDestination = "share" | "tc-report"

type VariantSpec = {
  height: number
  radius: number
  fontSize: number
  inputLetterSpacing: string
  background: string
  maxWidth: number
  marginInline: string | undefined
  buttonLetterSpacing: string
  errorFontSize: number
  textAlign: "center" | "left"
}

// Both specs are lifted 1:1 from the two implementations that were live before
// this component existed. Changing them is a visual change — do it deliberately.
const VARIANTS: Record<WalletSearchVariant, VariantSpec> = {
  hero: {
    height: 56,
    radius: 10,
    fontSize: 15,
    inputLetterSpacing: "0.02em",
    background: "var(--rpc-surface-raised)",
    maxWidth: 640,
    marginInline: "auto",
    buttonLetterSpacing: "0.14em",
    errorFontSize: 11,
    textAlign: "center",
  },
  inline: {
    height: 52,
    radius: 8,
    fontSize: 14,
    inputLetterSpacing: "normal",
    background: "var(--rpc-surface)",
    maxWidth: 560,
    marginInline: undefined,
    buttonLetterSpacing: "0.12em",
    errorFontSize: 12,
    textAlign: "left",
  },
}

const SCOPED_CSS = `
.rpc-wallet-search input::placeholder{color:var(--rpc-text-muted);}
.rpc-wallet-search-go{transition:background 120ms ease;}
.rpc-wallet-search-go:hover:not(:disabled){background:var(--rpc-red-fill-hover);}
@media (max-width:360px){.rpc-wallet-search .rpc-wallet-search-go{padding-left:12px !important;padding-right:12px !important;}}
`

// The box's own words when a caller supplies none. COMPACT is what a phone gets:
// measured 2026-12-06 at 390 px the long one rendered as "Top Shot username, 0x w"
// — cut mid-word on the first field a new visitor is asked to use. It names no
// chain on purpose: the box takes a Dapper username, a Flow address and a Solana
// one, and the line above it on every placement already says which.
export const DEFAULT_WALLET_PLACEHOLDER = "Top Shot username, 0x wallet, or moment ID"
// ⓘ 320 px (2026-12-06): on the home hero the compact placeholder needed 156 px
// against 144. The ≤360px rule above trims the ANALYZE button's padding 22 → 12
// px a side, which hands the input those 20 px without a third placeholder.
export const COMPACT_WALLET_PLACEHOLDER = "Username or wallet"

export default function WalletSearch({
  surface,
  variant = "hero",
  destination = "share",
  placeholder,
  compactPlaceholder,
  ariaLabel = "Search Top Shot username, Flow wallet, or moment ID",
  submitLabel = "ANALYZE →",
  pendingLabel = "ANALYZING…",
  hint = null,
  style,
  className,
  onSubmitValue,
}: {
  /**
   * funnel_events.surface for the wallet_paste this box emits. Use a DISTINCT
   * value per placement ("home", "insights_hub", "collection_overview", …) so
   * lift is attributable per surface. Never rename event_type — surface is the
   * axis that can grow without breaking historical comparisons.
   */
  surface: string
  variant?: WalletSearchVariant
  destination?: WalletSearchDestination
  placeholder?: string
  /**
   * Shown instead of `placeholder` at phone width (lib/hooks/use-narrow-viewport),
   * where the long one is cut off mid-word. Omit it and a caller that also omits
   * `placeholder` gets the default pair; a caller with its OWN placeholder keeps
   * it at every width unless it passes this too — never swap a caller's words
   * for a generic line it did not ask for. The accessible name is `ariaLabel`
   * and does not change with width.
   */
  compactPlaceholder?: string
  ariaLabel?: string
  submitLabel?: string
  pendingLabel?: string
  hint?: ReactNode
  /** Wrapper overrides (spacing only — the box itself is variant-owned). */
  style?: CSSProperties
  /**
   * Class on the WRAPPER div. Exists so a caller whose sizing must change at a
   * breakpoint can express it in CSS instead of inline style: an inline `flex`
   * cannot be overridden by a media query, which is how the collection/insights
   * band shipped a 300px flex-BASIS that became a 300px HEIGHT the moment its
   * container flipped to `flex-direction: column` on mobile. Sizing that is
   * constant at every width still belongs in `style`.
   */
  className?: string
  /**
   * Side effect fired with the raw input just before navigation (e.g. the
   * collection overview stashes rpc_last_wallet so the in-app tabs hydrate).
   * Must not throw — it is called inside the submit path.
   */
  onSubmitValue?: (raw: string) => void
}) {
  const router = useRouter()
  const narrow = useNarrowViewport()
  const fullPlaceholder = placeholder ?? DEFAULT_WALLET_PLACEHOLDER
  const shortPlaceholder = compactPlaceholder ?? (placeholder == null ? COMPACT_WALLET_PLACEHOLDER : null)
  const shownPlaceholder = narrow && shortPlaceholder ? shortPlaceholder : fullPlaceholder
  const [value, setValue] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const v = VARIANTS[variant]

  const go = useCallback(
    (addr: string) => {
      const enc = encodeURIComponent(addr)
      router.push(
        destination === "tc-report" ? `/insights/tc-report?wallet=${enc}` : `/share/${enc}`
      )
    },
    [router, destination]
  )

  const submit = useCallback(async () => {
    const raw = value.trim()
    if (!raw || pending) return

    // Funnel: a visitor used the wallet box. Fire-and-forget; the raw input
    // doubles as wallet_address (clamped server-side) so pastes reconcile
    // against the resulting share_view / tc-report downstream.
    trackFunnelEvent({ eventType: "wallet_paste", walletAddress: raw, surface })

    try {
      onSubmitValue?.(raw)
    } catch {
      // A caller's localStorage write must never block the navigation.
    }

    setError(null)
    // Flow first, then any other supported chain. The order is not cosmetic:
    // FLOW_ADDRESS is the narrowest and most common shape, and keeping it as its
    // own branch means this change cannot alter what a Flow paste does.
    if (FLOW_ADDRESS.test(raw) || isSupportedAddress(raw)) {
      // ⛔ Pass `raw`, NOT a lowercased copy. base58 is case-sensitive and the
      // share route keys on the address verbatim.
      go(raw)
      return
    }
    // R28: deliver on the "moment ID" promise instead of routing a valid moment
    // id into the username resolver. Placed BEFORE the network call so it costs
    // nothing and cannot be affected by an upstream outage.
    if (MOMENT_ID.test(raw)) {
      router.push(`/moment/${encodeURIComponent(raw)}`)
      return
    }
    setPending(true)
    try {
      const res = await fetch("/api/wallet-search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: raw, limit: 1 }),
      })
      // ⚠ No status check previously. On a non-2xx the envelope still parses,
      // `walletAddress` is absent, and control fell through to the not-found
      // copy below — which tells the reader their wallet does not exist AND
      // advises them to change what they typed, out of an outage. That is the
      // "diagnoses a cause it cannot know" shape.
      if (!res.ok) {
        // A 404 username_not_found IS an answer about what was typed (the
        // route says so only when Top Shot confirmed the handle does not exist);
        // every other non-2xx is us failing to look.
        let code: unknown = null
        try { code = (await res.json())?.code } catch { /* no body: stays a failure */ }
        setError(
          res.status === 404 && code === "username_not_found"
            ? "Couldn't find that Top Shot username. Check the spelling, or enter the wallet address."
            : "Couldn't search just now — this says nothing about that wallet. Try again shortly.",
        )
        return
      }
      const data = await res.json().catch(() => null)
      // A 200 whose body did not parse says nothing about the username (2026-11-02).
      if (data == null) {
        setError("Couldn't search just now — this says nothing about that wallet. Try again shortly.")
        return
      }
      const addr: string | undefined = data?.walletAddress
      if (addr && (FLOW_ADDRESS.test(addr) || isSupportedAddress(addr))) {
        go(addr)
        return
      }
      setError(
        // The old copy named ONE chain ("Try a Flow wallet address (0x…)"),
        // which was advice to a Candy holder to type something they do not have.
        data?.error || "Couldn't find that username. Try a wallet address instead."
      )
    } catch {
      setError("Something went wrong resolving that. Try again in a moment.")
    } finally {
      setPending(false)
    }
  }, [value, pending, surface, onSubmitValue, go, router])

  return (
    <div
      className={className}
      style={{ width: "100%", maxWidth: v.maxWidth, marginInline: v.marginInline, ...style }}
    >
      <style>{SCOPED_CSS}</style>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className="rpc-wallet-search"
        style={{
          display: "flex",
          alignItems: "stretch",
          background: v.background,
          border: "1px solid var(--rpc-border)",
          borderRadius: v.radius,
          overflow: "hidden",
          height: v.height,
        }}
      >
        <input
          aria-label={ariaLabel}
          // Case-sensitive Candy (base58) addresses and Panini usernames: no
          // auto-capitalise / autocorrect (2026-11-07; mirrors the dashboard).
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          enterKeyHint="search"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={shownPlaceholder}
          style={{
            flex: 1,
            minWidth: 0,
            // 12px at phone width buys the compact placeholder the 8px it needs
            // to fit the narrowest placement at 390 (account-value: 152px of room).
            padding: narrow ? "0 12px" : "0 16px",
            background: "transparent",
            border: "none",
            outline: "none",
            color: "var(--rpc-text-primary)",
            fontFamily: "var(--font-mono)",
            fontSize: v.fontSize,
            // The hero tracks its text out 0.02em; at 360px that is the 5px the
            // compact placeholder is short by.
            letterSpacing: narrow ? "normal" : v.inputLetterSpacing,
          }}
        />
        <button
          type="submit"
          disabled={pending}
          className="rpc-wallet-search-go"
          style={{
            background: "var(--rpc-red-fill)",
            border: "none",
            // brand-exception: white label on the red CTA — theme-independent
            color: "#fff",
            padding: "0 22px",
            fontFamily: "var(--font-mono)",
            fontWeight: 700,
            fontSize: 12,
            letterSpacing: v.buttonLetterSpacing,
            textTransform: "uppercase",
            cursor: pending ? "wait" : "pointer",
            opacity: pending ? 0.7 : 1,
            whiteSpace: "nowrap",
          }}
        >
          {pending ? pendingLabel : submitLabel}
        </button>
      </form>
      {error ? (
        <div
          role="alert"
          style={{
            marginTop: 10,
            fontFamily: "var(--font-mono)",
            fontSize: v.errorFontSize,
            color: "var(--rpc-red-text)",
            letterSpacing: "0.04em",
            textAlign: v.textAlign,
          }}
        >
          {error}
        </div>
      ) : hint ? (
        <div
          style={{
            marginTop: 10,
            fontFamily: "var(--font-mono)",
            fontSize: 11,
            color: "var(--rpc-text-muted)",
            letterSpacing: "0.04em",
            textAlign: v.textAlign,
          }}
        >
          {hint}
        </div>
      ) : null}
    </div>
  )
}
