"use client"

// components/challenges/ChallengesBoard.tsx
//
// The live Top Shot challenges as cards (2026-12-24). Before this the page was a table that said "Search a wallet on
// any challenge" with nothing to search, and the list of Moments a challenge needs existed only as an API.
//
//  · one wallet box for every challenge: a Top Shot username or a 0x address → what that wallet still needs, and its cost.
//    A signed-in reader's own wallet is checked on arrival; the box still takes any other.
//  · each card opens into the Moments it asks for, cheapest eligible one first, each linked to its edition page
//
// The server renders the cards (names, rewards, costs are in the HTML); the wallet arm and the lists load on demand.
// A failed read says it failed and claims nothing about the wallet or the challenge.

import WalletReadNote from "@/components/wallet/WalletReadNote"
import { askWalletRead } from "@/lib/wallet-search/ask-wallet-read"
import Link from "next/link"
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react"
import HideAfter from "@/components/ui/HideAfter"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { useOwnFlowWallet } from "@/lib/hooks/useOwnFlowWallet"
import { track } from "@/lib/telemetry/track"
import {
  PLAN_SLOTS_SHOWN,
  fmtEndsPt,
  ladderLines,
  needsText,
  normalizePlan,
  rewardNow,
  withKnownCostOnly,
  type ChallengePlan,
  type ChallengeRow,
  type PlanSlot,
} from "@/lib/challenges/board"

const TYPE_LABEL: Record<string, string> = { set_locking: "Lock challenge", crafting: "Crafting", collecting: "Collecting" }

function usd(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return "—"
  const v = Number(n)
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return v < 0 ? `-$${s}` : `$${s}`
}

const mono: CSSProperties = { fontFamily: "var(--font-mono)" }
const small: CSSProperties = { ...mono, fontSize: 12, lineHeight: 1.6, color: "var(--rpc-text-secondary)", margin: 0 }
const button: CSSProperties = {
  ...mono, minHeight: 40, padding: "8px 14px", borderRadius: 8, border: "1px solid var(--rpc-border)", cursor: "pointer",
  background: "var(--rpc-surface-raised)", color: "var(--rpc-text-primary)", fontSize: 13, fontWeight: 700,
}

type WalletState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "problem"; text: string }
  | { kind: "ok"; asked: string; own: boolean; readWallet: string | null; indexed: boolean | null; rows: Map<string, ChallengeRow> }

type PlanState = { kind: "loading" } | { kind: "failed" } | { kind: "ok"; plan: ChallengePlan }

function Fact({ label, value, note }: { label: string; value: string; note?: string | null }) {
  return (
    <div style={{ minWidth: 0 }}>
      <dt style={{ ...mono, fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>{label}</dt>
      <dd style={{ ...mono, margin: "2px 0 0", fontSize: 14, fontWeight: 700, color: "var(--rpc-text-primary)", overflowWrap: "anywhere" }}>{value}</dd>
      {note ? <dd style={{ ...small, margin: "2px 0 0", fontSize: 11, color: "var(--rpc-text-muted)" }}>{note}</dd> : null}
    </div>
  )
}

function SlotRow({ slot, walletShown }: { slot: PlanSlot; walletShown: boolean }) {
  const need = Math.max(slot.target - slot.have, 0)
  const status = slot.filled
    ? slot.locked != null && slot.locked < slot.target
      ? "Held, not all locked"
      : slot.locked != null
        ? "Held and locked"
        : "Held"
    : walletShown && slot.have > 0
      ? `${slot.have} of ${slot.target} held`
      : null
  return (
    <li style={{ padding: "10px 0", borderTop: "1px solid var(--rpc-border)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "baseline" }}>
        <span style={{ ...mono, fontSize: 13, fontWeight: 700, color: "var(--rpc-text-primary)", overflowWrap: "anywhere", minWidth: 0 }}>
          {slot.label}
          {slot.target > 1 ? <span style={{ fontWeight: 400, color: "var(--rpc-text-muted)" }}> · lock {slot.target}</span> : null}
        </span>
        <span style={{ ...mono, fontSize: 13, whiteSpace: "nowrap", color: slot.filled ? "var(--rpc-success-text)" : "var(--rpc-text-primary)" }}>
          {slot.filled ? status : slot.eligibleCount === 0 ? "Not set yet" : usd(slot.cost)}
        </span>
      </div>
      {!slot.filled && status ? <p style={{ ...small, fontSize: 11 }}>{status}</p> : null}
      {!slot.filled && slot.picks.length > 0 ? (
        <p style={{ ...small, marginTop: 2 }}>
          {slot.picks.map((p, i) => (
            <span key={p.externalId}>
              {i > 0 ? "; " : ""}
              <Link href={`/nba-top-shot/edition/${encodeURIComponent(p.externalId)}`} prefetch={false} style={{ color: "var(--rpc-text-primary)" }}>
                {[slot.target > 1 ? p.playerName : null, p.setName, p.printing].filter(Boolean).join(" · ") || p.playerName || "Edition"}
              </Link>
              {slot.picks.length > 1 || p.lowAsk == null ? ` ${p.lowAsk != null ? usd(p.lowAsk) : p.fmvUsd != null ? `${usd(p.fmvUsd)} est., none listed` : "none listed"}` : ""}
            </span>
          ))}
          {need > slot.picks.length && slot.target > 1 ? `; and ${need - slot.picks.length} more` : ""}
        </p>
      ) : null}
    </li>
  )
}

function PlanBody({ state, walletShown, onRetry }: { state: PlanState; walletShown: boolean; onRetry: () => void }) {
  const [all, setAll] = useState(false)
  if (state.kind === "loading") return <p role="status" style={{ ...small, marginTop: 12 }}>Reading the list…</p>
  if (state.kind === "failed")
    return (
      <p style={{ ...small, marginTop: 12 }}>
        Couldn&apos;t load this challenge&apos;s list just now.{" "}
        <button type="button" onClick={onRetry} style={{ ...button, minHeight: 32, padding: "4px 10px", fontSize: 12 }}>Try again</button>
      </p>
    )
  const { plan } = state
  const shown = all ? plan.slots : plan.slots.slice(0, PLAN_SLOTS_SHOWN)
  const hidden = plan.slots.length - shown.length
  return (
    <div style={{ marginTop: 12 }}>
      {plan.description ? <p style={small}>{plan.description}</p> : null}
      <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0 }}>
        {shown.map((s) => <SlotRow key={s.slotOrder} slot={s} walletShown={walletShown} />)}
      </ul>
      {hidden > 0 ? (
        <button type="button" onClick={() => setAll(true)} style={{ ...button, marginTop: 8 }}>Show all {plan.slots.length}</button>
      ) : null}
      <p style={{ ...small, fontSize: 11, color: "var(--rpc-text-muted)", marginTop: 10 }}>
        Prices are the lowest ask RPC has for the cheapest eligible edition. Top Shot decides which Moments count, and a
        Moment has to be locked to count: check the challenge in the Top Shot app before you buy or lock.
      </p>
    </div>
  )
}

function ChallengeCard({ base, wallet }: { base: ChallengeRow; wallet: Extract<WalletState, { kind: "ok" }> | null }) {
  const [open, setOpen] = useState(false)
  const [plan, setPlan] = useState<PlanState | null>(null)
  // The board remounts a card when the wallet changes (see its key), so one card only ever reads for one wallet.
  const mine = wallet && wallet.indexed !== false ? wallet.rows.get(base.challengeId) ?? null : null
  const asked = mine ? wallet!.asked : ""

  const load = () => {
    setPlan({ kind: "loading" })
    fetchJson<unknown>(
      `/api/topshot/challenge-plan?challengeId=${encodeURIComponent(base.challengeId)}${asked ? `&wallet=${encodeURIComponent(asked)}` : ""}`,
    ).then((res) => {
      // an answer that is not a list of steps is a failed read too, never "nothing needed"
      const p = res.ok ? normalizePlan(res.json) : null
      setPlan(p ? { kind: "ok", plan: p } : { kind: "failed" })
    })
  }

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (!next) return
    track("challenge-plan-open", { challenge: base.slug, wallet: asked ? "yes" : "no" })
    if (!plan || plan.kind === "failed") load()
  }

  const c = mine ?? base
  const reward = rewardNow(base)
  const ladder = ladderLines(base.rewardTiers)
  const ends = fmtEndsPt(base.endsAt)
  const unresolved = base.unresolvedSlots ?? 0
  const done = mine != null && mine.missingCount === 0
  const costNote =
    c.costToComplete == null
      ? unresolved > 0 ? `${unresolved} ${unresolved === 1 ? "step has" : "steps have"} no eligible Moment yet` : "Open the list for what RPC can price"
      : "at today's lowest asks"
  const panelId = `challenge-${base.challengeId}`

  return (
    <HideAfter until={base.endsAt}>
      <article data-rpc-challenge className="rpc-card" style={{ padding: "16px 16px 14px", minWidth: 0 }}>
        <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 20, letterSpacing: "0.03em", textTransform: "uppercase", margin: 0, color: "var(--rpc-text-primary)", lineHeight: 1.15 }}>
          {base.name}
        </h2>
        <p style={{ ...small, marginTop: 4 }}>
          {TYPE_LABEL[base.challengeType] ?? base.challengeType}
          {ends ? ` · ends ${ends}` : ""}
          {base.completedCount != null && base.completedCount > 0 ? ` · ${base.completedCount.toLocaleString("en-US")} finished` : ""}
        </p>
        <dl style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: "12px 16px", margin: "12px 0 0" }}>
          <Fact label="Asks for" value={needsText(base)} />
          <Fact
            label={mine ? "Left for this wallet" : "Cost to finish"}
            value={done ? "Nothing to buy" : usd(c.costToComplete)}
            note={done ? "Lock what it holds, then claim on Top Shot" : costNote}
          />
          {reward ? (
            <Fact label={reward.heading} value={reward.label} note={ladder.length === 0 ? "May be limited to the first finishers: check Top Shot" : null} />
          ) : null}
          {mine ? (
            <Fact
              label="This wallet holds"
              value={mine.momentsRequired != null && mine.momentsHeld != null ? `${mine.momentsHeld} of ${mine.momentsRequired}` : `${mine.ownedCount ?? 0} of ${mine.totalRequired}`}
            />
          ) : null}
          {base.netEv != null ? <Fact label="Reward value less cost" value={usd(c.netEv)} note={`reward estimated at ${usd(base.rewardValue)}`} /> : null}
        </dl>
        {ladder.length > 1 ? (
          <ul aria-label="Rewards in finishing order" style={{ ...small, listStyle: "none", padding: 0, margin: "10px 0 0" }}>
            {ladder.map((l) => (
              <li key={l.text} style={{ color: l.gone ? "var(--rpc-text-muted)" : "var(--rpc-text-secondary)" }}>{l.text}</li>
            ))}
          </ul>
        ) : null}
        <button type="button" onClick={toggle} aria-expanded={open} aria-controls={panelId} style={{ ...button, marginTop: 12 }}>
          {open ? "Hide the Moments" : mine ? "See what's missing" : "See the Moments"}
        </button>
        <div id={panelId}>{open && plan ? <PlanBody state={plan} walletShown={asked !== ""} onRetry={load} /> : null}</div>
      </article>
    </HideAfter>
  )
}

export default function ChallengesBoard({ challenges }: { challenges: ChallengeRow[] }) {
  const [input, setInput] = useState("")
  const [wallet, setWallet] = useState<WalletState>({ kind: "idle" })
  const seq = useRef(0)

  /** `quiet`: more of the wallet landed. Keep what is shown until the new answer is in, or if it fails. */
  const check = (asked: string, own: boolean, quiet = false) => {
    const mine = ++seq.current
    if (!asked) {
      setWallet({ kind: "idle" })
      return
    }
    if (!quiet) setWallet({ kind: "loading" })
    if (!quiet) askWalletRead(asked)
    if (!quiet) track("challenge-wallet-check", { by: own ? "signed-in" : /^0x/i.test(asked) ? "address" : "username" })
    const failed: WalletState = { kind: "problem", text: `Couldn't check ${own ? "your" : "that"} wallet just now. This says nothing about what it holds.` }
    fetch(`/api/topshot/challenges?wallet=${encodeURIComponent(asked)}`)
      .then(async (r): Promise<WalletState> => {
        if (r.status === 400) return { kind: "problem", text: "That isn't a Top Shot username or a 0x wallet address." }
        // the route's only 404 is a username RPC has never seen; its failed lookup is a 503
        if (r.status === 404) return { kind: "problem", text: "RPC doesn't know that username yet. Try the wallet's 0x address." }
        if (!r.ok) return failed
        // a 200 that is not JSON throws into the catch below: a failed check, never an empty wallet
        const body = (await r.json()) as { challenges?: unknown; walletIndexed?: unknown; readWallet?: unknown } | null
        if (!Array.isArray(body?.challenges)) return failed
        return {
          kind: "ok",
          asked,
          own,
          readWallet: typeof body!.readWallet === "string" ? body!.readWallet : null,
          indexed: typeof body!.walletIndexed === "boolean" ? body!.walletIndexed : null,
          rows: new Map((body!.challenges as ChallengeRow[]).map((c) => [c.challengeId, withKnownCostOnly(c)])),
        }
      })
      .catch(() => failed)
      .then((s) => {
        if (seq.current === mine && (!quiet || s.kind === "ok")) setWallet(s)
      })
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    check(input.trim(), false)
  }

  // Once, and only while the reader has not asked about a wallet themselves.
  const { wallet: ownWallet } = useOwnFlowWallet()
  useEffect(() => {
    if (!ownWallet) return
    const t = setTimeout(() => {
      if (seq.current === 0) check(ownWallet, true)
    }, 0)
    return () => clearTimeout(t)
  }, [ownWallet])

  const ok = wallet.kind === "ok" ? wallet : null
  const holdsNothing = ok != null && ok.indexed === null && [...ok.rows.values()].every((c) => (c.ownedCount ?? 0) === 0)
  return (
    <div>
      <form onSubmit={submit} style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "0 0 8px" }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          aria-label="Top Shot username or wallet address"
          placeholder="Top Shot username or 0x wallet"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          style={{ ...mono, flex: "1 1 220px", minWidth: 0, minHeight: 40, padding: "8px 12px", fontSize: 16, borderRadius: 8, border: "1px solid var(--rpc-border)", background: "var(--rpc-surface-raised)", color: "var(--rpc-text-primary)" }}
        />
        <button type="submit" disabled={wallet.kind === "loading"} style={button}>{wallet.kind === "loading" ? "Checking…" : "Check my progress"}</button>
      </form>
      {ok ? <WalletReadNote wallet={ok.readWallet} collections={["nba_top_shot"]} onChange={() => check(ok.asked, ok.own, true)} style={{ margin: "0 0 10px" }} /> : null}
      <div aria-live="polite">
        {wallet.kind === "problem" ? <p style={{ ...small, marginBottom: 10 }}>{wallet.text}</p> : null}
        {ok?.indexed === false || holdsNothing ? (
          <p style={{ ...small, marginBottom: 10 }}>
            RPC has no Top Shot Moments on file that count here for {ok!.own ? "your wallet" : ok!.asked}. If that wallet has never been read, open it on
            the <Link href="/nba-top-shot/collection" style={{ color: "var(--rpc-text-primary)" }}>Collection tab</Link> first,
            then check again.
          </p>
        ) : ok ? (
          <p style={{ ...small, marginBottom: 10 }}>Showing what {ok.own ? "your wallet" : ok.asked} still needs, from the Moments RPC has on file for it.</p>
        ) : null}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 340px), 1fr))", gap: 14, alignItems: "start" }}>
        {challenges.map((c) => <ChallengeCard key={`${c.challengeId}:${ok?.asked ?? ""}`} base={c} wallet={ok} />)}
      </div>
    </div>
  )
}
