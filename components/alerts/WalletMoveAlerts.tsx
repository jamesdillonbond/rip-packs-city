'use client'

// components/alerts/WalletMoveAlerts.tsx
//
// "Wallet alerts" on /alerts (2026-12-20, Trevor: "Alerts on a whole wallet"): one
// alert per saved wallet — "tell me when anything in it moves N% or more". Backed by
// /api/alerts/wallet; fired by the wallet leg of the alerts-dispatch cron, at most
// once a day per wallet. Three states (CLAUDE.md "Honesty"): a failed read never
// reads as "no wallets" or "no alerts".

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { relTimeShort } from '@/lib/pack-dist-format'
import { WALLET_MOVE_STEPS } from '@/lib/alerts/wallet-alerts'

interface SavedWallet { wallet_addr: string; label: string | null; moments: number | null }
interface WalletAlert {
  id: string
  wallet_addr: string
  label: string | null
  move_pct: number
  active: boolean
  baseline_at: string | null
  last_fired_at: string | null
  last_fired_count: number | null
}

type State =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ok'; wallets: SavedWallet[]; alerts: WalletAlert[] }

function shortAddr(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a
}

/** What the row says about where this alert stands. Exported for tests. */
export function walletAlertStatus(a: Pick<WalletAlert, 'active' | 'baseline_at' | 'last_fired_at' | 'last_fired_count'>): string {
  if (!a.active) return 'Paused'
  if (!a.baseline_at) return 'On · first check within the hour, then daily'
  if (a.last_fired_at) {
    const n = a.last_fired_count ?? 0
    return `On · last alert ${relTimeShort(a.last_fired_at)}${n ? ` (${n} Moment${n === 1 ? '' : 's'})` : ''}`
  }
  return 'On · checked daily, nothing has moved that much yet'
}

export default function WalletMoveAlerts() {
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/alerts/wallet')
      .then(async (res) => {
        if (!res.ok || res.redirected) throw new Error(String(res.status))
        const j = (await res.json()) as { wallets?: unknown; alerts?: unknown }
        if (!Array.isArray(j.wallets) || !Array.isArray(j.alerts)) throw new Error('shape')
        if (!cancelled) setState({ kind: 'ok', wallets: j.wallets as SavedWallet[], alerts: j.alerts as WalletAlert[] })
      })
      .catch(() => { if (!cancelled) setState({ kind: 'failed' }) })
    return () => { cancelled = true }
  }, [reload])

  async function send(key: string, init: RequestInit & { url: string }, failMsg: string) {
    setBusy(key)
    setActionErr(null)
    try {
      const { url, ...rest } = init
      const res = await fetch(url, { ...rest, headers: { 'content-type': 'application/json' } })
      if (!res.ok) {
        // The refusal's own reason when the body carries one; otherwise the
        // generic message below. Either way the action reads as FAILED.
        let reason = ''
        try {
          const j = (await res.json()) as { error?: unknown }
          if (typeof j?.error === 'string') reason = j.error
        } catch {
          /* unreadable body: fall through to the generic failure */
        }
        throw new Error(reason || String(res.status))
      }
      setReload((k) => k + 1)
    } catch (e) {
      const msg = e instanceof Error && e.message && !/^\d+$/.test(e.message) ? e.message : failMsg
      setActionErr(msg)
    } finally {
      setBusy(null)
    }
  }

  const turnOn = (wallet: string, pct: number) =>
    send(wallet, { url: '/api/alerts/wallet', method: 'POST', body: JSON.stringify({ wallet_addr: wallet, move_pct: pct }) }, "Couldn't save that wallet alert. Try again.")
  const setActive = (a: WalletAlert, active: boolean) =>
    send(a.wallet_addr, { url: '/api/alerts/wallet', method: 'PATCH', body: JSON.stringify({ id: a.id, active }) }, "Couldn't change that wallet alert. Try again.")
  const remove = (a: WalletAlert) =>
    send(a.wallet_addr, { url: `/api/alerts/wallet?id=${encodeURIComponent(a.id)}`, method: 'DELETE' }, "Couldn't remove that wallet alert. Try again.")

  return (
    <section style={{ marginTop: 24 }}>
      <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 18, letterSpacing: '0.06em', textTransform: 'uppercase', margin: '0 0 14px 0' }}>
        Wallet alerts
      </h2>
      <p style={{ color: 'var(--rpc-text-secondary)', fontSize: 13, marginTop: -6, marginBottom: 12, lineHeight: 1.5 }}>
        One alert for a whole wallet: hear when any Moment in it moves up or down by the amount you pick, compared with the
        last time we told you about it. Checked once a day, sent to the channels linked above. Moves under $2 a Moment are
        left out, and prices are Rip Packs City FMV, not sales.
      </p>
      {actionErr && <p role="alert" style={{ color: 'var(--rpc-danger-text)', fontSize: 13 }}>{actionErr}</p>}
      {state.kind === 'loading' ? (
        <p style={{ color: 'var(--rpc-text-muted)' }}>Loading…</p>
      ) : state.kind === 'failed' ? (
        <p role="alert" style={{ color: 'var(--rpc-warning-text)' }}>
          Couldn&apos;t load your wallets just now — this says nothing about which alerts are on.{' '}
          <button type="button" onClick={() => { setState({ kind: 'loading' }); setReload((k) => k + 1) }} style={{ textDecoration: 'underline', background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }}>
            Try again
          </button>
        </p>
      ) : state.wallets.length === 0 && state.alerts.length === 0 ? (
        <p style={{ color: 'var(--rpc-text-muted)' }}>
          No saved wallets yet. Look one up from the <Link href="/nba-top-shot/collection" style={{ textDecoration: 'underline' }}>Binder</Link> and save it, then turn its alert on here.
        </p>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {mergeRows(state.wallets, state.alerts).map(({ wallet, label, moments, alert }) => (
            <div key={wallet} style={{ padding: 14, background: 'var(--rpc-surface)', border: '1px solid var(--rpc-border)', borderRadius: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 15 }}>{label ?? shortAddr(wallet)}</div>
                  <div style={{ fontSize: 12, color: 'var(--rpc-text-secondary)', fontFamily: 'var(--font-mono)', marginTop: 2 }}>
                    {moments !== null ? `${moments.toLocaleString('en-US')} Moments · ` : ''}
                    {alert ? walletAlertStatus(alert) : 'Off'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <label style={{ fontSize: 12, color: 'var(--rpc-text-secondary)' }}>
                    Moves of{' '}
                    <select
                      aria-label={`Move size for ${label ?? shortAddr(wallet)}`}
                      value={alert ? String(alert.move_pct) : '20'}
                      disabled={busy === wallet}
                      onChange={(e) => turnOn(wallet, Number(e.target.value))}
                      style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                    >
                      {WALLET_MOVE_STEPS.map((p) => <option key={p} value={p}>{p}%+</option>)}
                    </select>
                  </label>
                  {!alert ? (
                    <button type="button" disabled={busy === wallet} onClick={() => turnOn(wallet, 20)} style={{ fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                      Turn on
                    </button>
                  ) : (
                    <>
                      <button type="button" disabled={busy === wallet} onClick={() => setActive(alert, !alert.active)} style={{ fontSize: 12, cursor: 'pointer' }}>
                        {alert.active ? 'Pause' : 'Resume'}
                      </button>
                      <button type="button" disabled={busy === wallet} onClick={() => remove(alert)} style={{ fontSize: 12, color: 'var(--rpc-red-text)', background: 'none', border: 'none', cursor: 'pointer' }}>
                        Delete
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

/** One row per wallet: every saved wallet, plus any alert whose wallet was since unsaved. Exported for tests. */
export function mergeRows(wallets: SavedWallet[], alerts: WalletAlert[]) {
  const byAddr = new Map(alerts.map((a) => [a.wallet_addr, a]))
  const rows = wallets.map((w) => ({ wallet: w.wallet_addr, label: w.label, moments: w.moments, alert: byAddr.get(w.wallet_addr) ?? null }))
  const seen = new Set(wallets.map((w) => w.wallet_addr))
  for (const a of alerts) if (!seen.has(a.wallet_addr)) rows.push({ wallet: a.wallet_addr, label: a.label, moments: null, alert: a })
  return rows
}
