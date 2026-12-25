"use client"

// Log packs you opened (2026-12-24): how many, which cards you pulled, and what those sell for against the packs. The
// save carries an id made once per opening, so trying again after a lost connection never records it twice. Only tapped
// cards count, and the page says so.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import OpenedSealed from "@/components/physical/OpenedSealed"
import { TCGPLAYER_CREDIT } from "@/lib/physical/price-credit"
import type { ChecklistCard } from "@/lib/physical/set-progress"
import { textIncludes } from "@/lib/filter-match"
import { asOpening, MAX_PACKS, money, resultText, type Opening } from "@/lib/physical/openings"

type Row = { key: string; card: ChecklistCard; printing: string | null; price: number | null }
type SetState = { state: "loading" } | { state: "missing" } | { state: "error"; message: string } | { state: "ok"; name: string; rows: Row[] }
type Pack = { state: "loading" } | { state: "error" } | { state: "ok"; pack: { name: string; market_usd: number } | null }
type Save = { state: "idle" } | { state: "busy" } | { state: "error"; message: string } | { state: "done"; opening: Opening }

const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.5 }
const btn = (primary = false): React.CSSProperties => ({
  ...mono, fontSize: 13, minHeight: 44, minWidth: 44, padding: "0 16px", borderRadius: 999, cursor: "pointer", flexShrink: 0,
  border: `1px solid ${primary ? "var(--rpc-red)" : "var(--rpc-border)"}`,
  background: primary ? "var(--rpc-red-fill)" : "transparent",
  // brand-exception: white label on the red fill — theme-independent
  color: primary ? "#fff" : "var(--rpc-text-secondary)",
})
const h2: React.CSSProperties = { ...mono, fontSize: 13, margin: "0 0 8px", color: "var(--rpc-text-primary)", textTransform: "uppercase", letterSpacing: "0.08em" }
const PAGE = 20

async function copyOf(res: Response, fallback: string): Promise<string> {
  try {
    const b = (await res.json()) as { error?: unknown }
    return typeof b?.error === "string" ? b.error : fallback
  } catch {
    return fallback
  }
}

/** One row per printing, dearest first: the cards worth logging are the ones at the top. */
export function pullRows(cards: ChecklistCard[]): Row[] {
  return cards
    .flatMap((c): Row[] => (c.printings.length === 0 ? [{ key: c.single_id, card: c, printing: null, price: null }] : c.printings.map((p) => ({ key: `${c.single_id}|${p.printing}`, card: c, printing: p.printing, price: typeof p.market_usd === "number" && p.market_usd > 0 ? p.market_usd : null }))))
    .sort((a, b) => (b.price ?? -1) - (a.price ?? -1) || a.key.localeCompare(b.key))
}

export default function LogOpening({ groupId }: { groupId: string }) {
  const [set, setSet] = useState<SetState>({ state: "loading" })
  const [pack, setPack] = useState<Pack>({ state: "loading" })
  const [id, setId] = useState(() => crypto.randomUUID())
  const [packs, setPacks] = useState(1)
  const [got, setGot] = useState<Record<string, number>>({})
  const [q, setQ] = useState("")
  const [limit, setLimit] = useState(PAGE)
  const [add, setAdd] = useState(true)
  const [save, setSave] = useState<Save>({ state: "idle" })

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const res = await fetch(`/api/physical/sets/${encodeURIComponent(groupId)}`, { cache: "no-store" })
        if (!live) return
        if (res.status === 404) return setSet({ state: "missing" })
        if (!res.ok) return setSet({ state: "error", message: await copyOf(res, "Couldn't load that set. Try again.") })
        const b = (await res.json()) as { set?: { set_name?: unknown; cards?: unknown } }
        if (typeof b?.set?.set_name !== "string" || !Array.isArray(b.set.cards)) throw new Error("unexpected set body")
        if (live) setSet({ state: "ok", name: b.set.set_name, rows: pullRows(b.set.cards as ChecklistCard[]) })
      } catch {
        if (live) setSet({ state: "error", message: "Couldn't load that set — check your connection and try again." })
      }
    })()
    void (async () => {
      try {
        const res = await fetch(`/api/physical/openings?groupId=${encodeURIComponent(groupId)}`, { cache: "no-store" })
        const b = res.ok ? ((await res.json()) as { pack?: { name: string; market_usd: number } | null }) : null
        if (!b || b.pack === undefined) throw new Error("pack price read failed")
        if (live) setPack({ state: "ok", pack: b.pack })
      } catch {
        if (live) setPack({ state: "error" })
      }
    })()
    return () => { live = false }
  }, [groupId])

  const rows = set.state === "ok" ? set.rows : null
  const pulled = useMemo(() => (rows ?? []).filter((r) => got[r.key] > 0), [rows, got])
  const shown = useMemo(() => {
    const words = q.split(/\s+/).filter(Boolean)
    return (rows ?? []).filter((r) => words.every((w) => textIncludes(`${r.card.name} ${r.card.card_number ?? ""} ${r.printing ?? ""} ${r.card.rarity ?? ""}`, w)))
  }, [rows, q])
  const bump = useCallback((key: string, by: number) => setGot((g) => ({ ...g, [key]: Math.min(999, Math.max(0, (g[key] ?? 0) + by)) })), [])

  const submit = useCallback(async () => {
    setSave({ state: "busy" })
    try {
      const res = await fetch("/api/physical/openings", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, groupId: Number(groupId), packs, pulls: pulled.map((r) => ({ single_id: r.card.single_id, printing: r.printing, quantity: got[r.key] })), addToCollection: add }),
      })
      if (!res.ok) return setSave({ state: "error", message: await copyOf(res, "Couldn't confirm that save. Try again; it won't be counted twice.") })
      const o = asOpening(((await res.json()) as { opening?: unknown })?.opening)
      if (!o) throw new Error("unexpected opening body")
      setSave({ state: "done", opening: o })
    } catch {
      setSave({ state: "error", message: "The connection dropped, so we can't tell if that saved. Try again; it won't be counted twice." })
    }
  }, [id, groupId, packs, pulled, got, add])

  if (set.state === "loading") return <p data-testid="opening-loading" style={muted}>Loading the set…</p>
  if (set.state === "missing") return <p data-testid="opening-missing" style={muted}>We don&apos;t have a set with that number.</p>
  if (set.state === "error") return <p data-testid="opening-error" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>{set.message}</p>

  if (save.state === "done") {
    const o = save.opening
    return (
      <div data-testid="opening-done" role="status">
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(24px, 5.5vw, 38px)", textTransform: "uppercase", margin: "4px 0 6px", lineHeight: 1.04 }}>Saved</h1>
        <p style={{ ...mono, fontSize: 14, color: "var(--rpc-text-primary)", lineHeight: 1.5 }}>{o.packs} {o.packs === 1 ? "pack" : "packs"} of {o.set_name}. {resultText(o)}.</p>
        {o.added_to_collection && o.pulls_count > 0 ? <p style={muted}>{o.pulls_count} {o.pulls_count === 1 ? "card" : "cards"} added to your collection.</p> : null}
        <OpenedSealed key={o.id} groupId={Number(groupId)} />
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
          <button type="button" onClick={() => { setId(crypto.randomUUID()); setGot({}); setPacks(1); setQ(""); setSave({ state: "idle" }) }} style={btn(true)}>Log more packs</button>
          <Link href="/cards" style={{ ...btn(), display: "inline-flex", alignItems: "center", textDecoration: "none" }}>My physical cards</Link>
        </div>
      </div>
    )
  }

  const value = pulled.reduce((n, r) => n + (r.price ?? 0) * got[r.key], 0)
  const unpriced = pulled.filter((r) => r.price == null).reduce((n, r) => n + got[r.key], 0)
  const count = pulled.reduce((n, r) => n + got[r.key], 0)
  const busy = save.state === "busy"
  return (
    <div>
      <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>LOG PACKS YOU OPENED</div>
      <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(24px, 5.5vw, 38px)", textTransform: "uppercase", margin: "4px 0 14px", lineHeight: 1.04, overflowWrap: "anywhere" }}>{set.name}</h1>

      <section style={{ border: "1px solid var(--rpc-border-subtle)", borderRadius: 12, padding: 14, background: "var(--rpc-surface)", marginBottom: 18 }}>
        <h2 style={h2}>Packs opened</h2>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" aria-label="One fewer pack" disabled={packs <= 1 || busy} onClick={() => setPacks((n) => Math.max(1, n - 1))} style={{ ...btn(), padding: 0, fontSize: 18, opacity: packs <= 1 ? 0.4 : 1 }}>−</button>
          <input aria-label="Packs opened" inputMode="numeric" value={packs} disabled={busy} onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, "")); setPacks(Math.min(MAX_PACKS, Math.max(1, n || 1))) }} style={{ ...mono, width: 72, minHeight: 44, fontSize: 18, textAlign: "center", borderRadius: 8, border: "1px solid var(--rpc-border)", background: "transparent", color: "var(--rpc-text-primary)" }} />
          <button type="button" aria-label="One more pack" disabled={packs >= MAX_PACKS || busy} onClick={() => setPacks((n) => Math.min(MAX_PACKS, n + 1))} style={{ ...btn(), padding: 0, fontSize: 18 }}>+</button>
          <span data-testid="opening-pack-price" style={muted}>
            {pack.state === "loading" ? "Loading the pack price…" : pack.state === "error" ? "Couldn't load the pack price. You can still save." : pack.pack ? `${money(pack.pack.market_usd * packs)} at TCGplayer market` : "No recent price for this pack."}
          </span>
        </div>

        <h2 style={{ ...h2, marginTop: 18 }}>Pulls · {count}</h2>
        {pulled.length === 0 ? <p style={{ ...muted, margin: 0 }}>Tap the cards you pulled below. You can skip the ones you don&apos;t care about; only what you tap is counted.</p> : (
          <ul data-testid="opening-pulls" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {pulled.map((r) => (
              <li key={r.key} style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", borderTop: "1px solid var(--rpc-border-subtle)", padding: "4px 0" }}>
                <span style={{ minWidth: 0, fontSize: 13, color: "var(--rpc-text-primary)", overflowWrap: "anywhere" }}>{got[r.key] > 1 ? `${got[r.key]} × ` : ""}{r.card.name}{r.printing && r.printing !== "Normal" ? <span style={muted}> {r.printing}</span> : null}</span>
                <span style={{ display: "flex", gap: 10, alignItems: "center", flexShrink: 0 }}>
                  <span style={{ ...mono, fontSize: 13, color: "var(--rpc-text-primary)" }}>{r.price != null ? money(r.price * got[r.key]) : "No price"}</span>
                  <button type="button" aria-label={`Remove one ${r.card.name}${r.printing ? `, ${r.printing}` : ""}`} disabled={busy} onClick={() => bump(r.key, -1)} style={{ ...btn(), padding: 0, fontSize: 18 }}>−</button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {count > 0 ? <p data-testid="opening-total" style={{ ...mono, fontSize: 14, color: "var(--rpc-text-primary)", margin: "10px 0 0" }}>{money(value)} at TCGplayer market{unpriced > 0 ? `, not counting ${unpriced} with no price` : ""}</p> : null}
        <label style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44, marginTop: 10, fontSize: 13, color: "var(--rpc-text-primary)" }}>
          <input type="checkbox" checked={add} disabled={busy} onChange={(e) => setAdd(e.target.checked)} style={{ width: 20, height: 20, accentColor: "var(--rpc-red)" }} />
          Also add these cards to my collection
        </label>
        <button type="button" data-testid="opening-save" disabled={busy} onClick={() => void submit()} style={{ ...btn(true), marginTop: 8, opacity: busy ? 0.5 : 1 }}>{busy ? "Saving…" : `Save ${packs} ${packs === 1 ? "pack" : "packs"}`}</button>
        {save.state === "error" ? <p role="alert" data-testid="opening-save-error" style={{ ...muted, color: "var(--rpc-text-secondary)", margin: "8px 0 0" }}>{save.message}</p> : null}
      </section>

      <label htmlFor="opening-find" style={{ ...h2, display: "block" }}>What did you pull?</label>
      <input id="opening-find" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE) }} placeholder="Card name or number" autoComplete="off" autoCapitalize="off" style={{ ...mono, width: "100%", boxSizing: "border-box", fontSize: 16, minHeight: 44, padding: "0 12px", borderRadius: 8, border: "1px solid var(--rpc-border)", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)", marginBottom: 8 }} />
      {shown.length === 0 ? <p data-testid="opening-none" style={muted}>No card in this set matches that.</p> : null}
      <ul data-testid="opening-cards" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {shown.slice(0, limit).map((r) => (
          <li key={r.key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderTop: "1px solid var(--rpc-border-subtle)" }}>
            <span style={{ width: 40, height: 56, flexShrink: 0, borderRadius: 4, overflow: "hidden", background: "var(--rpc-black)" }}>
              {r.card.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={r.card.image_url} alt="" width={40} height={56} loading="lazy" style={{ width: 40, height: 56, objectFit: "contain" }} />
              ) : null}
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: "block", color: "var(--rpc-text-primary)", fontSize: 13, lineHeight: 1.3, overflowWrap: "anywhere" }}>{r.card.name}</span>
              <span style={{ ...muted, fontSize: 11 }}>{[r.card.card_number, r.printing].filter(Boolean).join(" · ")}</span>
              <span style={{ ...mono, fontSize: 12, display: "block", color: "var(--rpc-text-secondary)" }}>{r.price != null ? money(r.price) : "No market price"}</span>
            </span>
            <button type="button" disabled={busy} aria-label={`I pulled ${r.card.name}${r.printing ? `, ${r.printing}` : ""}`} onClick={() => bump(r.key, 1)} style={btn((got[r.key] ?? 0) > 0)}>{(got[r.key] ?? 0) > 0 ? `Pulled ${got[r.key]}` : "Add"}</button>
          </li>
        ))}
      </ul>
      {shown.length > limit ? <button type="button" onClick={() => setLimit((n) => n + 60)} style={{ ...btn(), marginTop: 10 }}>Show more</button> : null}
      <p style={{ ...muted, fontSize: 11, marginTop: 18 }}>Your own record, not verified, and never used for pull rates. Prices are TCGplayer&apos;s market price for the card in general, saved as they are today, before fees and shipping. {TCGPLAYER_CREDIT}</p>
    </div>
  )
}
