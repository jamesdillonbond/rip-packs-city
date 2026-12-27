"use client"

// app/giveaways/[slug]/GiveawayClient.tsx
//
// The public giveaway page. Four states, never collapsed: loading · not found ·
// could not load · the drop. A claim failure shows the route's own copy.

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import type { PublicDropView } from "@/lib/giveaways/store"
import { accountKind, deliveryLabel, errorText, ptTime, statusLabel, usd, verifyCommand } from "@/lib/giveaways/view-format"
import PackRevealClient from "./PackRevealClient"
import PackWall from "./PackWall"
import MomentBadges from "./MomentBadges"
import type { SpecialCat } from "@/lib/badges/glyphs"
import { valueBands } from "@/lib/giveaways/seal"
import { momentSubjectName } from "@/lib/entity-href"

type View = PublicDropView & {
  signed_in: boolean
  /** The Top Shot wallet already on the signed-in account: the one-click claim (2026-11-10). */
  account_wallet?: { address: string; username: string | null } | null
  account_wallet_error?: boolean
  /** A reward drop for one trophy challenge: whose packs these are, and whether THIS viewer can claim. */
  eligibility?: { challenge: { slug: string; title: string }; viewer: "eligible" | "not_eligible" | "internal" | "unknown" } | null
}
type ClaimAccount = { address: string; role: "flow_wallet" | "linked"; name?: string | null; dapper?: boolean; can_receive: boolean }
type ClaimNonce = { nonce: string; issuedAt: string }
/** The wallet's FCL account proof plus the issue time of its nonce (the server re-derives the nonce from it). */
type ClaimProof = { address: string; nonce: string; signatures: unknown[]; issuedAt: string }

/** Route codes that mean the wallet must be connected again (the proof is stale or not this user's). */
const RECONNECT_CODES = new Set(["proof_missing", "proof_expired", "proof_mismatch", "proof_invalid"])

async function fetchClaimNonce(slug: string): Promise<ClaimNonce> {
  const res = await fetch(`/api/giveaways/${encodeURIComponent(slug)}?claim_nonce=1`, { cache: "no-store" })
  let parsed: unknown = null
  try {
    parsed = await res.json()
  } catch {
    parsed = null
  }
  const body = parsed as { nonce?: unknown; issuedAt?: unknown; error?: unknown } | null
  if (!res.ok || typeof body?.nonce !== "string" || typeof body?.issuedAt !== "string") {
    throw new Error(typeof body?.error === "string" ? body.error : "We couldn't start the Flow Wallet sign-in. Try again in a moment.")
  }
  return { nonce: body.nonce, issuedAt: body.issuedAt }
}

// The claim page's ONLY wallet code, loaded on demand (it pulls in FCL). Loading it
// when the claim form mounts — not at click time — lets FCL register WalletConnect
// before the picker opens, so Flow Wallet's mobile app is listed.
const loadClaimWallet = () => import("@/lib/giveaways/claim-wallet")

/** The default destination: the Flow Wallet itself when it can receive, else the first linked account that can. */
export function defaultDestination(accounts: ClaimAccount[]): string | null {
  const own = accounts.find((a) => a.role === "flow_wallet" && a.can_receive)
  return own?.address ?? accounts.find((a) => a.can_receive)?.address ?? null
}
type Load = { kind: "loading" } | { kind: "not_found" } | { kind: "error" } | { kind: "ok"; view: View }

const DISPLAY = "var(--font-display)"
const MONO = "var(--font-mono)"

const card: React.CSSProperties = {
  background: "var(--rpc-surface)",
  border: "1px solid var(--rpc-border)",
  borderRadius: 10,
  padding: 16,
}
const h2: React.CSSProperties = { fontFamily: DISPLAY, fontSize: 20, letterSpacing: 0.5, margin: "0 0 10px", textTransform: "uppercase" }
const muted: React.CSSProperties = { color: "var(--rpc-text-muted)", fontSize: 13 }

async function fetchView(slug: string): Promise<Load> {
  try {
    const res = await fetch(`/api/giveaways/${encodeURIComponent(slug)}`, { cache: "no-store" })
    if (res.status === 404) return { kind: "not_found" }
    if (!res.ok) return { kind: "error" }
    return { kind: "ok", view: (await res.json()) as View }
  } catch {
    return { kind: "error" }
  }
}

export default function GiveawayClient({ slug }: { slug: string }) {
  const [load, setLoad] = useState<Load>({ kind: "loading" })
  const [username, setUsername] = useState("")
  const [agree, setAgree] = useState(false)
  const [claiming, setClaiming] = useState(false)
  const [claimError, setClaimError] = useState<string | null>(null)
  // the pack number the database just drew for this claimer; the wall shuffles to it, then the page reloads
  const [drawn, setDrawn] = useState<number | null>(null)
  // claim with Flow Wallet (Trevor, 2026-10-03): the connected wallet + where the pack goes
  const [flowWallet, setFlowWallet] = useState<string | null>(null)
  const [accounts, setAccounts] = useState<ClaimAccount[] | null>(null)
  const [destination, setDestination] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [proof, setProof] = useState<ClaimProof | null>(null)
  // prefetched so the click opens the wallet picker with no network wait in between
  const nonceRef = useRef<ClaimNonce | null>(null)

  const refresh = useCallback(() => {
    void fetchView(slug).then(setLoad)
  }, [slug])

  useEffect(() => {
    let live = true
    void fetchView(slug).then((l) => {
      if (live) setLoad(l)
    })
    return () => {
      live = false
    }
  }, [slug])

  // Instant delivery (2026-11-08): while a funded pack's Moments are on their way, re-read every
  // 6 s for up to 2 minutes so "Delivered" appears without a reload. Each read also re-triggers the
  // vault send server-side (its lock makes a repeat a no-op), so a dropped send heals itself.
  const awaitingVault =
    load.kind === "ok" && load.view.drop.instant_delivery && load.view.me != null && load.view.me.moments.some((m) => !m.delivered)
  const pollsRef = useRef(0)
  useEffect(() => {
    if (!awaitingVault || pollsRef.current >= 20) return
    const id = setTimeout(() => {
      pollsRef.current += 1
      refresh()
    }, 6000)
    return () => clearTimeout(id)
  }, [awaitingVault, load, refresh])

  const claimFormShown = load.kind === "ok" && load.view.signed_in && !load.view.me && load.view.drop.status === "open"
  useEffect(() => {
    if (!claimFormShown) return
    void loadClaimWallet().catch(() => undefined)
    void fetchClaimNonce(slug)
      .then((n) => {
        nonceRef.current = n
      })
      .catch(() => undefined)
  }, [claimFormShown, slug])

  const forgetWallet = useCallback(() => {
    setFlowWallet(null)
    setAccounts(null)
    setDestination(null)
    setProof(null)
  }, [])

  const connectWallet = useCallback(async () => {
    setConnecting(true)
    setClaimError(null)
    try {
      // the prefetched nonce, used once; one that aged past ten minutes is refused
      // as "sign-in expired" and the page returns to Connect, which fetches anew
      const issued = nonceRef.current ?? (await fetchClaimNonce(slug))
      nonceRef.current = null
      const { connectClaimWallet } = await loadClaimWallet()
      const connected = await connectClaimWallet(issued.nonce)
      if (!connected.proof) {
        setClaimError("Your wallet didn't send the sign-in that proves it's yours. Update Flow Wallet and try again, or use your Top Shot username.")
        return
      }
      const signed: ClaimProof = { ...connected.proof, issuedAt: issued.issuedAt }
      const res = await fetch(`/api/giveaways/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intent: "accounts", proof: signed }),
      })
      let parsed: unknown = null
      try {
        parsed = await res.json()
      } catch {
        parsed = null
      }
      const body = parsed as { wallet?: unknown; accounts?: unknown; error?: unknown } | null
      if (!res.ok || !Array.isArray(body?.accounts)) {
        setClaimError(typeof body?.error === "string" ? body.error : "We couldn't check your Flow Wallet. Try again in a moment.")
        return
      }
      const list = body.accounts as ClaimAccount[]
      setFlowWallet(typeof body.wallet === "string" ? body.wallet : connected.address)
      setProof(signed)
      setAccounts(list)
      setDestination(defaultDestination(list))
    } catch (e) {
      setClaimError(`Flow Wallet: ${errorText(e)}`)
    } finally {
      setConnecting(false)
    }
  }, [slug])

  const useUsernameInstead = useCallback(() => {
    forgetWallet()
    setClaimError(null)
    void loadClaimWallet()
      .then((m) => m.disconnectClaimWallet())
      .catch(() => undefined)
  }, [forgetWallet])

  const accountWallet = load.kind === "ok" ? (load.view.account_wallet ?? null) : null
  // ⛔ No "send it somewhere else" (Trevor, 2026-11-10): an account with a Top
  // Shot wallet claims to THAT wallet only; the route refuses any other path.
  const useAccountWallet = accountWallet != null

  const claim = useCallback(async () => {
    setClaiming(true)
    setClaimError(null)
    try {
      const res = await fetch(`/api/giveaways/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          useAccountWallet ? { account: true, agree } : flowWallet ? { proof, destination, agree } : { username, agree },
        ),
      })
      if (res.ok) {
        let packNo: number | null = null
        try {
          const body = (await res.json()) as { outcome?: unknown; pack_no?: unknown }
          if (body?.outcome === "claimed" && typeof body.pack_no === "number") packNo = body.pack_no
        } catch {
          // an unreadable success body: skip the shuffle and just reload the page
        }
        if (packNo != null) setDrawn(packNo)
        else refresh()
      } else {
        let message = "We couldn't record your claim. Try again in a moment."
        try {
          const body = (await res.json()) as { error?: unknown; code?: unknown }
          if (typeof body?.error === "string") message = body.error
          // a stale or foreign sign-in: back to the Connect button
          if (typeof body?.code === "string" && RECONNECT_CODES.has(body.code)) forgetWallet()
        } catch {
          // not our JSON (a proxy or platform error page): keep the generic copy
        }
        setClaimError(message)
      }
    } catch {
      setClaimError("We couldn't reach Rip Packs City. Check your connection and try again.")
    } finally {
      setClaiming(false)
    }
  }, [slug, username, agree, refresh, flowWallet, destination, proof, forgetWallet, useAccountWallet])

  if (load.kind === "loading") return <p style={muted}>Loading the giveaway…</p>
  if (load.kind === "not_found") {
    return (
      <div style={card}>
        <h1 style={{ ...h2, fontSize: 26 }}>Giveaway not found</h1>
        <p style={muted}>This link doesn&apos;t match a live giveaway. Check it with whoever shared it.</p>
      </div>
    )
  }
  if (load.kind === "error") {
    return (
      <div style={card}>
        <h1 style={{ ...h2, fontSize: 26 }}>Couldn&apos;t load this giveaway</h1>
        <p style={muted}>Something went wrong on our side. Nothing about the giveaway has changed.</p>
        <button type="button" onClick={refresh} style={buttonStyle(false)}>
          Try again
        </button>
      </div>
    )
  }

  const { drop, pool, values, verification, me, signed_in } = load.view
  const left = drop.pack_count - drop.claimed_count

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header>
        <div style={{ ...muted, fontFamily: MONO, textTransform: "uppercase" }}>Free pack giveaway · sponsored by {drop.sponsor_name}</div>
        <h1 style={{ fontFamily: DISPLAY, fontSize: 36, margin: "6px 0", textTransform: "uppercase" }}>{drop.title}</h1>
        {drop.description ? <p style={{ margin: "0 0 8px", color: "var(--rpc-text-secondary)" }}>{drop.description}</p> : null}
        <div style={{ fontFamily: MONO, fontSize: 13, color: "var(--rpc-text-secondary)" }}>
          {statusLabel(drop.status, drop.claimed_count, drop.pack_count)} · {drop.pack_count} packs of {drop.moments_per_pack} Top Shot
          {drop.moments_per_pack === 1 ? " Moment" : " Moments"}
        </div>
      </header>

      {me ? (
        <section style={{ ...card, borderColor: "var(--rpc-red-border)" }}>
          <h2 style={h2}>Your pack</h2>
          <p style={muted}>
            Claimed {ptTime(me.claimed_at)} for{" "}
            {/^0x[0-9a-f]{16}$/.test(me.topshot_username) ? (
              <>
                wallet <strong>{me.topshot_username}</strong>
              </>
            ) : (
              <>
                Top Shot user <strong>@{me.topshot_username}</strong>
              </>
            )}
            .{" "}
            {drop.instant_delivery
              ? "This giveaway's Moments are held in Rip Packs City's giveaway vault and sent to that account seconds after you claim; this page marks each one delivered once it shows up there on chain."
              : "The sponsor sends each Moment to that account; this page marks it delivered once it shows up there on chain."}
          </p>
          <PackRevealClient slug={slug} packNo={me.pack_no} moments={me.moments} title={drop.title} theme={drop.pack_theme} sound={drop.opening_sound}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 10 }}>
              {me.moments.map((m) => (
                <div key={m.moment_id} style={{ ...card, background: "var(--rpc-surface-raised)" }}>
                  <MomentLine m={m} />
                  <div style={{ ...muted, marginTop: 6, color: m.delivered ? "var(--rpc-success-text)" : "var(--rpc-text-muted)" }}>
                    {deliveryLabel(m.delivered, m.last_checked_at, drop.instant_delivery)}
                  </div>
                </div>
              ))}
            </div>
          </PackRevealClient>
        </section>
      ) : drop.status === "open" && left > 0 ? (
        <section style={card}>
          <h2 style={h2}>Claim a pack</h2>
          {load.view.eligibility ? (
            <p style={{ ...muted, margin: "0 0 12px" }} data-testid="claim-eligibility">
              These packs are for collectors who completed the{" "}
              <a href={`/trophy-challenges/${load.view.eligibility.challenge.slug}`} style={{ color: "var(--rpc-red-text)" }}>
                {load.view.eligibility.challenge.title}
              </a>{" "}
              challenge, one pack each.
              {load.view.eligibility.viewer === "eligible" ? " You completed it, so one of these is yours." : ""}
            </p>
          ) : null}
          <div style={{ marginBottom: 12 }}>
            <PackWall total={drop.pack_count} claimed={drop.claimed_count} drawn={drawn} onLanded={() => setTimeout(refresh, 900)} theme={drop.pack_theme} />
          </div>
          {signed_in && load.view.eligibility?.viewer === "internal" ? (
            <p style={{ margin: 0 }} data-testid="claim-internal">
              This is a staff account. These packs are held for the members who finished the challenge, so it can&apos;t claim one.
            </p>
          ) : signed_in && load.view.eligibility?.viewer === "not_eligible" ? (
            <p style={{ margin: 0 }} data-testid="claim-not-eligible">
              This account has no completed {load.view.eligibility.challenge.title} entry, so there is no pack for it to claim here. If you finished the challenge
              on a different account, sign in with that one.
            </p>
          ) : signed_in ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 440 }}>
              {useAccountWallet && accountWallet ? (
                <div style={{ border: "1px solid var(--rpc-border)", borderRadius: 6, padding: "10px 12px" }} data-testid="account-wallet-claim">
                  <div style={muted}>Your pack goes to your Top Shot account</div>
                  <div style={{ fontSize: 16, fontWeight: 700, margin: "2px 0" }}>
                    {accountWallet.username ? `@${accountWallet.username}` : "Your saved wallet"}
                  </div>
                  <div style={{ ...muted, fontFamily: MONO, wordBreak: "break-all" }}>{accountWallet.address}</div>
                </div>
              ) : flowWallet && accounts ? (
                <fieldset style={{ border: "1px solid var(--rpc-border)", borderRadius: 6, padding: "8px 10px", margin: 0 }}>
                  <legend style={muted}>Where should your pack go?</legend>
                  <p style={{ ...muted, margin: "0 0 8px" }}>
                    Signed in with Flow Wallet <span style={{ fontFamily: MONO, wordBreak: "break-all" }}>{flowWallet}</span>
                  </p>
                  {accounts.map((a) => (
                    <label
                      key={a.address}
                      style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "6px 0", fontSize: 14, opacity: a.can_receive ? 1 : 0.6 }}
                    >
                      <input
                        type="radio"
                        name="destination"
                        value={a.address}
                        checked={destination === a.address}
                        disabled={!a.can_receive}
                        onChange={() => setDestination(a.address)}
                      />
                      <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                        <strong style={{ color: "var(--rpc-text-primary)" }}>{a.dapper || a.role === "flow_wallet" ? `My ${accountKind(a)}` : accountKind(a)}</strong>
                        <span style={{ ...muted, fontFamily: MONO, wordBreak: "break-all" }}>{a.address}</span>
                        {a.can_receive ? null : <span style={muted}>Can&apos;t receive Top Shot moments yet</span>}
                      </span>
                    </label>
                  ))}
                  <button type="button" onClick={useUsernameInstead} style={{ ...linkButton, marginTop: 4 }}>
                    Use a Top Shot username instead
                  </button>
                </fieldset>
              ) : (
                <>
                  <button type="button" disabled={connecting} onClick={connectWallet} style={buttonStyle(connecting)}>
                    {connecting ? "Opening Flow Wallet…" : "Claim with Flow Wallet"}
                  </button>
                  <span style={muted}>or enter your Top Shot username:</span>
                </>
              )}
              {flowWallet || useAccountWallet ? null : (
              <label style={muted}>
                Your Top Shot username (the account the sponsor gifts to)
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="username"
                  autoComplete="off"
                  style={{
                    display: "block",
                    width: "100%",
                    marginTop: 4,
                    padding: "8px 10px",
                    borderRadius: 6,
                    border: "1px solid var(--rpc-border)",
                    background: "var(--rpc-bg)",
                    color: "var(--rpc-text-primary)",
                    fontFamily: MONO,
                  }}
                />
              </label>
              )}
              <label style={{ ...muted, display: "flex", gap: 8, alignItems: "flex-start" }}>
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span>I am 18 or older and I agree to the official rules below.</span>
              </label>
              {(() => {
                const ready = useAccountWallet ? true : flowWallet ? destination != null : username.trim().length >= 2
                const off = claiming || drawn != null || !agree || !ready
                return (
                  <button type="button" disabled={off} onClick={claim} style={buttonStyle(off)}>
                    {claiming ? "Claiming…" : "Claim my pack"}
                  </button>
                )
              })()}
              {claimError ? <p style={{ color: "var(--rpc-danger-text)", margin: 0 }}>{claimError}</p> : null}
              <p style={muted}>
                Your pack is drawn at random from the packs still unclaimed. One pack per person and per Top Shot account.
                {drop.instant_delivery ? " Instant delivery: your Moments are sent to your account seconds after you claim." : ""}
              </p>
            </div>
          ) : (
            <p style={{ margin: 0 }}>
              <Link prefetch={false} href={`/login?next=${encodeURIComponent(`/giveaways/${drop.slug}`)}`} style={{ color: "var(--rpc-red-text)" }}>
                Sign in to claim a pack
              </Link>
              <span style={muted}> · free, no purchase necessary.</span>
            </p>
          )}
        </section>
      ) : null}

      <section style={card}>
        <h2 style={h2}>What&apos;s in the packs</h2>
        <div style={{ display: "flex", gap: 24, flexWrap: "wrap", fontFamily: MONO, fontSize: 14, marginBottom: 12 }}>
          <Stat label="Total FMV" value={usd(values.pool_fmv_usd)} />
          <Stat label="Average pack" value={usd(values.mean_pack_usd)} />
          <Stat label="Typical pack" value={usd(values.median_pack_usd)} />
          <Stat label="Best pack" value={usd(values.best_pack_usd)} />
        </div>
        <p style={muted}>
          Every Moment in the giveaway is listed below, in order of value, not by pack. The typical pack is the median: half the packs are worth more, half less.
          FMV is Rip Packs City&apos;s fair-market estimate when the giveaway was sealed.
        </p>
        {(() => {
          const bands = drop.deal_mode === "balanced" ? valueBands(pool, drop.pack_count, drop.moments_per_pack) : null
          if (!bands) {
            return (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 10 }}>
                {pool.map((m) => (
                  <div key={m.moment_id} style={{ ...card, padding: 12 }}>
                    <MomentLine m={m} />
                  </div>
                ))}
              </div>
            )
          }
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="value-bands">
              <p style={{ ...muted, margin: 0 }}>
                Balanced packs: every pack holds exactly <strong>one</strong> Moment from each band below.
              </p>
              {bands.map((band, i) => (
                <div key={i}>
                  <div style={{ fontFamily: MONO, fontSize: 12, textTransform: "uppercase", color: "var(--rpc-text-secondary)", marginBottom: 6 }}>
                    Band {i + 1} of {bands.length}
                    {i === 0 ? " · the top Moments" : ""} · one per pack
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 10 }}>
                    {band.map((m) => (
                      <div key={m.moment_id} style={{ ...card, padding: 12 }}>
                        <MomentLine m={m} />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )
        })()}
      </section>

      <section style={card}>
        <h2 style={h2}>Provably fair</h2>
        <p style={muted}>
          {drop.deal_mode === "balanced" ? (
            <>
              <strong>Balanced packs.</strong> The Moments were ranked by value and split into {drop.moments_per_pack} value{" "}
              {drop.moments_per_pack === 1 ? "band" : "bands"} of {drop.pack_count}. Every pack got exactly one Moment from each band, picked at random
              within the band, so no pack can hold two of the top {drop.pack_count}. The database refused the seal unless this was true.{" "}
            </>
          ) : (
            <>The Moments were shuffled at random into packs. </>
          )}
          Before claims opened, this fingerprint of the pack assignment was published. It can&apos;t be changed afterwards without the fingerprint changing.
        </p>
        <code style={{ display: "block", fontFamily: MONO, fontSize: 12, wordBreak: "break-all", padding: 8, background: "var(--rpc-bg)", borderRadius: 6 }}>
          sha256 {drop.seal_hash}
        </code>
        <p style={muted}>Sealed {ptTime(drop.sealed_at)}.</p>
        {verification ? (
          <>
            <p style={muted}>The giveaway has closed, so the secret and the full pack list are public. Run this and compare it to the fingerprint above:</p>
            <code style={{ display: "block", fontFamily: MONO, fontSize: 12, wordBreak: "break-all", padding: 8, background: "var(--rpc-bg)", borderRadius: 6 }}>
              {verifyCommand(verification.salt, verification.manifest)}
            </code>
            <p style={muted}>The pack list reads pack:moment,moment,…; with packs separated by semicolons.</p>
          </>
        ) : (
          <p style={muted}>When the giveaway closes, the secret and the full pack list are published here so anyone can check the fingerprint.</p>
        )}
      </section>

      <section style={card}>
        <h2 style={h2}>Official rules</h2>
        <ol style={{ ...muted, paddingLeft: 18, lineHeight: 1.55, margin: 0 }}>
          <li>
            <strong>No purchase necessary.</strong> A purchase of any kind does not improve your chances. Entry is free.
          </li>
          <li>
            <strong>Sponsor:</strong> {drop.sponsor_name}. Rip Packs City provides the giveaway tool and is not the sponsor. Not affiliated with or endorsed by
            the NBA, NBA Top Shot, Dapper Labs or any team.
          </li>
          <li>
            <strong>Eligibility:</strong> 18 or older, with a Rip Packs City account and an NBA Top Shot account. Void where prohibited, and not open to
            residents of any place where the sponsor would have to register or bond this giveaway unless the sponsor has done so. The sponsor may not
            claim.
          </li>
          <li>
            <strong>Dates:</strong> entry opens when the packs are sealed{drop.sealed_at ? ` (${new Date(drop.sealed_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "short" })} PT)` : ""} and
            closes when every pack has been claimed or the sponsor ends it; the status line at the top of this page is the live state.
          </li>
          <li>
            <strong>How to enter:</strong> sign in, enter your Top Shot username and claim while the giveaway is open. One pack per person, per Rip Packs City
            account and per Top Shot account.
          </li>
          <li>
            <strong>Prizes and odds:</strong> {drop.pack_count} packs of {drop.moments_per_pack}, total approximate value {usd(values.pool_fmv_usd)} (Rip Packs
            City FMV at sealing). Each claim receives one pack drawn uniformly at random from the packs still unclaimed. Pack contents were fixed before claims
            opened{drop.deal_mode === "balanced" ? ", with one Moment from each value band in every pack" : ""} (see Provably fair).
          </li>
          <li>
            <strong>Delivery:</strong> the sponsor sends each Moment to the account you chose when claiming: the Top Shot account for the username you entered, or your Flow Wallet or an account linked to it. Prizes can&apos;t be exchanged
            for cash. Recipients are responsible for any taxes.
          </li>
          <li>
            <strong>Your data:</strong> your Top Shot username (or the wallet address you chose) and your pack are shared with the sponsor so they can deliver it.
          </li>
          <li>The sponsor may end the giveaway early; packs already claimed are still delivered.</li>
        </ol>
      </section>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div style={{ fontSize: 11, color: "var(--rpc-text-muted)", textTransform: "uppercase" }}>{label}</div>
      <div style={{ fontSize: 18, color: "var(--rpc-text-primary)" }}>{value}</div>
    </div>
  )
}

function MomentLine({
  m,
}: {
  m: {
    player_name: string | null
    set_name: string | null
    set_label?: string | null
    tier: string | null
    serial_number: number | null
    fmv_usd: number | null
    badges?: string[] | null
    special_serial?: SpecialCat[] | null
  }
}) {
  return (
    <>
      <div style={{ fontFamily: DISPLAY, fontSize: 16, textTransform: "uppercase" }}>{momentSubjectName(m.player_name, null, m.set_name)}</div>
      <div style={{ fontSize: 12, color: "var(--rpc-text-secondary)" }}>{m.set_label ?? m.set_name ?? "—"}</div>
      <div style={{ fontFamily: MONO, fontSize: 12, marginTop: 4, color: "var(--rpc-text-secondary)" }}>
        {(m.tier ?? "").toUpperCase()}
        {m.serial_number != null ? ` · #${m.serial_number}` : ""} · {usd(m.fmv_usd)}
      </div>
      <MomentBadges badges={m.badges} special={m.special_serial} compact />
    </>
  )
}

const linkButton: React.CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  color: "var(--rpc-red-text)",
  cursor: "pointer",
  fontSize: 13,
  textAlign: "left",
}

function buttonStyle(disabled: boolean): React.CSSProperties {
  return {
    padding: "10px 14px",
    borderRadius: 6,
    border: "none",
    background: disabled ? "var(--rpc-surface-hover)" : "var(--rpc-red)",
    color: disabled ? "var(--rpc-text-muted)" : "var(--rpc-text-primary)",
    fontFamily: DISPLAY,
    fontSize: 16,
    letterSpacing: 0.5,
    textTransform: "uppercase",
    cursor: disabled ? "default" : "pointer",
    alignSelf: "flex-start",
  }
}
