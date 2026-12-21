"use client"

// app/admin/tcg-sets — Pokémon singles value per set (internal; 2026-12-20, Trevor: "Yes do it all").
// Reads /api/admin/tcg-sets (get_tcg_set_overview / get_tcg_set_rarity_values), token-gated like every
// /admin tool. Pack EV shows only for a set whose pull rates are entered (tcg_set_pull_rates, with a
// source and sample size — Trevor's call which source); otherwise "needs pull rates", never a guess.
// A failed read shows the error; an unknown price renders "—".

import { useState } from "react"
import Link from "next/link"
import { useAdminResource } from "@/lib/admin/use-admin-resource"

interface SetRow {
  group_id: number
  group_name: string
  released: string | null
  cards: number
  priced: number
  top_single: string | null
  top_single_usd: number | string | null
  pack_market_usd: number | string | null
  pack_name: string | null
  rates_rarities: number
  pack_ev_usd: number | string | null
  ev_to_price: number | string | null
  rates_sources: string | null
}
interface RarityRow { rarity: string; cards: number; priced: number; avg_usd: number | string | null; median_usd: number | string | null; top_usd: number | string | null; top_name: string | null }
interface Payload { generated_at: string; sets: SetRow[]; rarities: RarityRow[] | null }

function n(v: number | string | null | undefined): number | null {
  if (v == null || v === "") return null
  const x = Number(v)
  return Number.isFinite(x) ? x : null
}
export function tcgUsd(v: number | string | null | undefined): string {
  const x = n(v)
  return x == null ? "—" : `$${x.toFixed(2)}`
}

export default function TcgSetsClient() {
  const [group, setGroup] = useState<number | null>(null)
  const url = `/api/admin/tcg-sets?game=pokemon${group != null ? `&group=${group}` : ""}`
  const { token, tokenInput, setTokenInput, submitToken, data, loading, error } = useAdminResource<Payload>(url)

  if (!token) {
    return (
      <main style={wrap}>
        <h1 className="rpc-heading" style={{ fontSize: 24, marginBottom: 18 }}>Pokémon sets — singles value</h1>
        <form onSubmit={(e) => { e.preventDefault(); submitToken() }} style={{ display: "flex", gap: 8 }}>
          <input type="password" placeholder="RPC_ADMIN_TOKEN" value={tokenInput} onChange={(e) => setTokenInput(e.target.value)} style={input} />
          <button type="submit" style={btn}>Authenticate</button>
        </form>
        {error && <p style={errStyle}>{error}</p>}
      </main>
    )
  }

  const sets = data?.sets ?? []
  const selected = sets.find((s) => s.group_id === group) ?? null
  return (
    <main style={wrap}>
      <h1 className="rpc-heading" style={{ fontSize: 24, margin: "0 0 6px" }}>Pokémon sets — singles value</h1>
      <p style={note}>
        TCGplayer market prices via TCGCSV (nightly), sets released in the last two years. A card&apos;s value is its main printing
        (Holofoil, else Normal); reverse holos are left out. Hit EV = for each rarity with entered pull rates, its rate per pack × the
        average value of its cards. Rates come only from official odds or a company&apos;s own study of 1,000+ packs. Published studies
        cover the hit rarities (Double Rare and up), so Commons, Uncommons, Rares and reverse holos are not in the number, and it is
        compared with the set&apos;s Booster Pack price. Sets without rates read &quot;needs pull rates&quot;. Internal only. <Link href="/admin/sealed" style={{ color: "var(--rpc-red-text)" }}>Sealed board →</Link>
      </p>
      {loading && <p style={note}>Loading…</p>}
      {error && <p style={errStyle}>{error}</p>}
      {data && sets.length === 0 && !error ? (
        <p data-testid="tcg-sets-empty" style={note}>No singles stored yet. They arrive with the next nightly TCGCSV run (1–6 PM PT).</p>
      ) : null}
      {sets.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table data-testid="tcg-sets" style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, fontFamily: "var(--font-mono)" }}>
            <thead>
              <tr>{["Set", "Released", "Cards priced", "Top single", "Booster pack", "Hit EV"].map((h) => <th key={h} scope="col" style={th}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {sets.map((s) => (
                <tr key={s.group_id} style={{ borderTop: "1px solid var(--rpc-border-subtle)", background: s.group_id === group ? "var(--rpc-surface)" : undefined }}>
                  <td style={td}><button onClick={() => setGroup(s.group_id)} style={linkBtn}>{s.group_name}</button></td>
                  <td style={td}>{s.released ?? "—"}</td>
                  <td style={td}>{s.priced} / {s.cards}</td>
                  <td style={td}>{s.top_single ? `${s.top_single} · ${tcgUsd(s.top_single_usd)}` : "—"}</td>
                  <td style={td}>{tcgUsd(s.pack_market_usd)}</td>
                  <td style={td} title={s.rates_sources ?? undefined}>{n(s.pack_ev_usd) != null ? `${tcgUsd(s.pack_ev_usd)}${n(s.ev_to_price) != null ? ` (${n(s.ev_to_price)}× pack)` : ""} · ${s.rates_rarities} rarities` : s.rates_rarities > 0 ? "a rated rarity has no prices" : "needs pull rates"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {selected && data?.rarities && (
        <section data-testid="tcg-set-rarities" style={{ marginTop: 18 }}>
          <h2 className="rpc-heading" style={{ fontSize: 18 }}>{selected.group_name} — by rarity</h2>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, fontFamily: "var(--font-mono)" }}>
            <thead><tr>{["Rarity", "Cards", "Average", "Median", "Top card"].map((h) => <th key={h} scope="col" style={th}>{h}</th>)}</tr></thead>
            <tbody>
              {data.rarities.map((r) => (
                <tr key={r.rarity} style={{ borderTop: "1px solid var(--rpc-border-subtle)" }}>
                  <td style={td}>{r.rarity}</td>
                  <td style={td}>{r.priced} / {r.cards}</td>
                  <td style={td}>{tcgUsd(r.avg_usd)}</td>
                  <td style={td}>{tcgUsd(r.median_usd)}</td>
                  <td style={td}>{r.top_name ? `${r.top_name} · ${tcgUsd(r.top_usd)}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </main>
  )
}

const wrap: React.CSSProperties = { minHeight: "100vh", background: "var(--rpc-black)", color: "var(--rpc-text-primary)", padding: "24px 24px 60px" }
const note: React.CSSProperties = { color: "var(--rpc-text-muted)", fontSize: 12, margin: "0 0 14px", maxWidth: 860 }
const errStyle: React.CSSProperties = { color: "var(--rpc-red-text)", fontFamily: "var(--font-mono)", fontSize: 12 }
const th: React.CSSProperties = { textAlign: "left", padding: "6px 8px", color: "var(--rpc-text-muted)", fontWeight: 600 }
const td: React.CSSProperties = { padding: "6px 8px", color: "var(--rpc-text-secondary)" }
const input: React.CSSProperties = { flex: 1, maxWidth: 360, padding: "8px 10px", background: "var(--rpc-surface-raised)", border: "1px solid var(--rpc-border)", borderRadius: 4, color: "var(--rpc-text-primary)", fontFamily: "var(--font-mono)", fontSize: 12 }
const btn: React.CSSProperties = { padding: "8px 14px", background: "var(--rpc-red-fill)", border: "none", borderRadius: 4, color: "var(--rpc-text-on-red, #fff)", cursor: "pointer" }
const linkBtn: React.CSSProperties = { background: "none", border: "none", padding: 0, color: "var(--rpc-text-primary)", cursor: "pointer", textAlign: "left", fontFamily: "inherit", fontSize: "inherit", textDecoration: "underline" }
