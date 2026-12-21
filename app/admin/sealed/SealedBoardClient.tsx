"use client"

// app/admin/sealed — the sealed-product spread board (Trevor-only; internal).
//
// 2026-12-13 (Trevor: "Keep going and do it all"): phase 1 of the "Physical sealed product on
// RPC — scoping" doc. Reads /api/admin/sealed-board (get_sealed_spread_board + the ingest state
// per game), token-gated by RPC_ADMIN_TOKEN like every /admin tool (lib/admin/use-admin-resource).
//
// Three states, never two: a failed read shows the error (and marks any last-good table stale);
// a game the ingest has not finished says so instead of "no products"; only a game that is done
// for today and still has no rows reads as genuinely empty. An unknown MSRP / net renders "—",
// never $0. Prices are TCGplayer market via TCGCSV (docs/physical/README.md).

import { useMemo, useState } from "react"
import Link from "next/link"
import { useAdminResource } from "@/lib/admin/use-admin-resource"
import { accentText } from "@/lib/accent-text"
import { SEALED_GAMES, SEALED_GAME_LABEL, type SealedGame } from "@/lib/sealed/release-alert"
import SealedPublicBoard from "@/components/sealed/SealedPublicBoard"
import { PUBLIC_PRODUCT_TYPES, SEALED_LAUNCH_MSRP_SHARE, shapeSealedRow, type SealedLaunchCoverage, type SealedPublicRow } from "@/lib/sealed/public-board-shape"

interface BoardRow {
  product_id: string
  game: string
  group_name: string
  name: string
  product_type: string
  is_store_exclusive: boolean
  tcgplayer_url: string | null
  msrp_usd: number | string | null
  market_usd: number | string | null
  priced_on: string | null
  spread_pct: number | string | null
  net_per_unit_usd: number | string | null
  change_7d_pct: number | string | null
  change_30d_pct: number | string | null
}

interface GameState {
  game: string
  category_name: string
  resolved: boolean
  enabled: boolean
  snapshot_date: string | null
  status: string | null
  group_cursor: number | null
  groups_total: number | null
  last_error: string | null
  updated_at: string | null
}

interface Payload {
  generated_at: string
  game: string | null
  rows: BoardRow[]
  games: GameState[]
  launch?: { byGame: Partial<Record<string, SealedLaunchCoverage>>; launched: string[] }
}

function num(v: number | string | null | undefined): number | null {
  if (v == null || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function usd(v: number | string | null | undefined): string {
  const n = num(v)
  if (n == null) return "—"
  return `${n < 0 ? "−" : ""}$${Math.abs(n).toFixed(2)}`
}

function pct(v: number | string | null | undefined): string {
  const n = num(v)
  if (n == null) return "—"
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(1)}%`
}

function signColor(v: number | string | null | undefined): string | undefined {
  const n = num(v)
  if (n == null || n === 0) return undefined
  return n > 0 ? accentText("#22c55e") : accentText("#ef4444")
}

/** What the page may say about a game with no rows — "empty" only once its pass is DONE. */
export function gameEmptyCopy(s: GameState | undefined): string {
  if (!s) return "No ingest state for this game yet."
  if (!s.resolved) return `Category "${s.category_name}" has not matched a TCGCSV category yet — see pipeline_runs.`
  if (s.status === "error") return `The last ingest pass errored: ${s.last_error ?? "unknown error"}`
  if (s.status !== "done") {
    const prog = s.group_cursor != null && s.groups_total ? ` (${s.group_cursor}/${s.groups_total} groups)` : ""
    return `Ingest not finished for ${s.snapshot_date ?? "today"}${prog} — prices are still arriving.`
  }
  return "No priced sealed products in the last 14 days."
}

export default function SealedBoardClient() {
  const [game, setGame] = useState<SealedGame | "all">("pokemon")
  const [msrpOnly, setMsrpOnly] = useState(false)
  // 2026-12-20: preview of the PUBLIC board (/sealed, off until SEALED_BOARD_PUBLIC=1) from the same rows —
  // the public filters ($5+, the public product types), no net, no art (this route returns none).
  const [preview, setPreview] = useState(false)
  const url = `/api/admin/sealed-board?limit=500${game === "all" ? "" : `&game=${game}`}`
  const { token, tokenInput, setTokenInput, submitToken, data, loading, error, stale, refresh } =
    useAdminResource<Payload>(url)

  const rows = useMemo(() => {
    const all = data?.rows ?? []
    return msrpOnly ? all.filter((r) => num(r.msrp_usd) != null) : all
  }, [data, msrpOnly])

  const stateByGame = useMemo(() => new Map((data?.games ?? []).map((g) => [g.game, g])), [data])

  if (!token) {
    return (
      <main style={{ minHeight: "100vh", background: "var(--rpc-black)", color: "var(--rpc-text-primary)", padding: 40 }}>
        <h1 className="rpc-heading" style={{ fontSize: 24, marginBottom: 18 }}>Sealed spread board — admin</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submitToken()
          }}
          style={{ display: "flex", gap: 8, alignItems: "center" }}
        >
          <input
            type="password"
            placeholder="RPC_ADMIN_TOKEN"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            style={{
              flex: 1, maxWidth: 360, padding: "8px 10px", background: "var(--rpc-surface-raised)",
              border: "1px solid var(--rpc-border)", borderRadius: 4, color: "var(--rpc-text-primary)",
              fontFamily: "var(--font-mono)", fontSize: 12,
            }}
          />
          <button type="submit" style={btn(true)}>Authenticate</button>
        </form>
        {error && <div style={{ marginTop: 16, color: accentText("#ef4444"), fontFamily: "var(--font-mono)", fontSize: 12 }}>{error}</div>}
      </main>
    )
  }

  const currentState = game === "all" ? undefined : stateByGame.get(game)
  const previewGame: SealedGame = game === "all" ? "pokemon" : game
  const previewRows: SealedPublicRow[] = (data?.rows ?? [])
    .filter((r) => (PUBLIC_PRODUCT_TYPES as readonly string[]).includes(r.product_type) && (num(r.market_usd) ?? 0) >= 5)
    .map((r) => shapeSealedRow(r as unknown as Record<string, unknown>, new Map([[r.product_id, { image_url: null, msrp_verified: (r as { msrp_verified?: boolean }).msrp_verified === true }]])))
    .filter((r): r is SealedPublicRow => r !== null)

  return (
    <main style={{ minHeight: "100vh", background: "var(--rpc-black)", color: "var(--rpc-text-primary)", padding: "24px 24px 60px" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 6 }}>
        <h1 className="rpc-heading" style={{ fontSize: 24, margin: 0 }}>Sealed spread board</h1>
        <div style={{ display: "flex", gap: 6 }}>
          <button onClick={() => setPreview((v) => !v)} style={btn(preview)} data-testid="sealed-public-preview-toggle">
            {preview ? "Back to admin board" : "Public view (preview)"}
          </button>
          <Link href="/admin/tcg-sets" style={{ ...btn(false), textDecoration: "none" }}>Pokémon sets →</Link>
          <button onClick={refresh} style={btn(false)}>Refresh</button>
        </div>
      </div>
      <p style={{ color: "var(--rpc-text-muted)", fontSize: 12, margin: "0 0 16px", maxWidth: 820 }}>
        TCGplayer market price (via TCGCSV, daily after ~1 PM PT) against MSRP. Net per unit = market × 0.8675 (eBay
        fee) − $0.40 − shipping ($10 box or case, else $5) − MSRP. Spread and net need an MSRP; MSRPs marked
        &quot;verify&quot; are not yet checked against the retailer listing. Internal only.
      </p>

      {preview ? (
        <div data-testid="sealed-public-preview" style={{ maxWidth: 960 }}>
          <p style={{ color: "var(--rpc-text-muted)", fontSize: 12, margin: "0 0 12px" }}>
            What /sealed will show once SEALED_BOARD_PUBLIC=1. Product art is left out of this preview. Only MSRPs whose source
            is marked &quot;verified&quot; are shown.
          </p>
          {data ? (() => {
            const c: SealedLaunchCoverage | undefined = data.launch?.byGame?.[previewGame]
            if (!c) return <p data-testid="sealed-launch-bar" style={{ color: "var(--rpc-text-secondary)", fontSize: 12, margin: "0 0 12px" }}>Launch bar: coverage not returned.</p>
            return (
              <p data-testid="sealed-launch-bar" style={{ color: c.meetsBar ? "var(--rpc-green, var(--rpc-text-secondary))" : "var(--rpc-text-secondary)", fontSize: 12, margin: "0 0 12px", fontFamily: "var(--font-mono)" }}>
                Launch bar: verified MSRP on {c.verified} of {c.core} boxes, ETBs and bundles from the last 24 months
                {c.share != null ? ` (${Math.round(c.share * 100)}%)` : ""} — needs {Math.round(SEALED_LAUNCH_MSRP_SHARE * 100)}%. {c.meetsBar ? "Met: this game shows on /sealed once it is switched on." : "Not met: this game stays off /sealed."}
              </p>
            )
          })() : null}
          {error && !data ? (
            <SealedPublicBoard board={{ ok: false, game: previewGame }} onGame={(g) => setGame(g)} />
          ) : (
            <SealedPublicBoard board={{ ok: true, game: previewGame, rows: previewRows, pricedOn: null }} onGame={(g) => setGame(g)} />
          )}
        </div>
      ) : null}

      <div style={{ display: preview ? "none" : "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        {(["all", ...SEALED_GAMES] as const).map((g) => (
          <button key={g} onClick={() => setGame(g)} style={btn(game === g)}>
            {g === "all" ? "All" : SEALED_GAME_LABEL[g]}
          </button>
        ))}
        <label style={{ marginLeft: 12, fontSize: 12, color: "var(--rpc-text-secondary)", display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={msrpOnly} onChange={(e) => setMsrpOnly(e.target.checked)} />
          MSRP-seeded only
        </label>
      </div>

      {!preview && (<>
      {data && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14, fontFamily: "var(--font-mono)", fontSize: 11 }}>
          {data.games.map((s) => (
            <span
              key={s.game}
              title={s.last_error ?? undefined}
              style={{ padding: "3px 8px", border: "1px solid var(--rpc-border)", borderRadius: 4, color: "var(--rpc-text-secondary)" }}
            >
              {SEALED_GAME_LABEL[s.game as SealedGame] ?? s.game}: {!s.resolved ? "unmatched" : (s.status ?? "not run")}
              {s.snapshot_date ? ` · ${s.snapshot_date}` : ""}
              {s.status === "running" && s.groups_total ? ` · ${s.group_cursor}/${s.groups_total}` : ""}
            </span>
          ))}
        </div>
      )}

      {loading && <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-muted)" }}>Loading…</div>}
      {error && (
        <div style={{ color: accentText("#ef4444"), fontFamily: "var(--font-mono)", fontSize: 12, marginBottom: 10 }}>
          {error}
          {stale && data && (
            <span style={{ display: "block", marginTop: 4, opacity: 0.85 }}>
              Showing the last successful read — the figures below are not current.
            </span>
          )}
        </div>
      )}

      {data && (
        <div style={{ overflowX: "auto", border: "1px solid var(--rpc-border)", borderRadius: 6 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
            <thead>
              <tr style={{ background: "var(--rpc-surface-raised)", textAlign: "left" }}>
                <Th>Product</Th>
                <Th>Set</Th>
                <Th>Type</Th>
                <Th right>MSRP</Th>
                <Th right>Market</Th>
                <Th right>Spread</Th>
                <Th right>Net / unit</Th>
                <Th right>7d</Th>
                <Th right>30d</Th>
                <Th>Priced</Th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={10} style={{ padding: 16, color: "var(--rpc-text-muted)" }}>
                    {msrpOnly && (data.rows.length > 0)
                      ? "No product in this view has an MSRP yet — run docs/physical/sealed-msrp-seed.sql."
                      : game === "all"
                        ? "No priced sealed products yet."
                        : gameEmptyCopy(currentState)}
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.product_id} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                    <Td>
                      {r.tcgplayer_url ? (
                        <a href={r.tcgplayer_url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--rpc-text-primary)" }}>
                          {r.name}
                        </a>
                      ) : (
                        r.name
                      )}
                      {r.is_store_exclusive && <span style={{ marginLeft: 6, fontSize: 10, color: "var(--rpc-text-muted)" }}>PC excl.</span>}
                    </Td>
                    <Td muted>{r.group_name}</Td>
                    <Td muted>{r.product_type.replace(/_/g, " ")}</Td>
                    <Td right mono>{usd(r.msrp_usd)}</Td>
                    <Td right mono>{usd(r.market_usd)}</Td>
                    <Td right mono color={signColor(r.spread_pct)}>{pct(r.spread_pct)}</Td>
                    <Td right mono color={signColor(r.net_per_unit_usd)}>{usd(r.net_per_unit_usd)}</Td>
                    <Td right mono color={signColor(r.change_7d_pct)}>{pct(r.change_7d_pct)}</Td>
                    <Td right mono color={signColor(r.change_30d_pct)}>{pct(r.change_30d_pct)}</Td>
                    <Td muted mono>{r.priced_on ?? "—"}</Td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
      {data && (
        <div style={{ marginTop: 8, fontSize: 11, color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)" }}>
          {rows.length} row{rows.length === 1 ? "" : "s"} · read {new Date(data.generated_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles" })} PT
        </div>
      )}
      </>)}
    </main>
  )
}

function btn(active: boolean): React.CSSProperties {
  return {
    padding: "5px 12px",
    background: active ? "var(--rpc-red-fill)" : "transparent",
    color: active ? "#fff" : "var(--rpc-text-secondary)",
    border: "1px solid var(--rpc-border)",
    borderRadius: 4,
    fontFamily: "var(--font-display)",
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    cursor: "pointer",
  }
}

function Th({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return (
    <th scope="col" style={{ padding: "8px 10px", fontFamily: "var(--font-display)", fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--rpc-text-muted)", textAlign: right ? "right" : "left", whiteSpace: "nowrap" }}>
      {children}
    </th>
  )
}

function Td({ children, right, mono, muted, color }: { children: React.ReactNode; right?: boolean; mono?: boolean; muted?: boolean; color?: string }) {
  return (
    <td
      style={{
        padding: "7px 10px",
        textAlign: right ? "right" : "left",
        fontFamily: mono ? "var(--font-mono)" : undefined,
        color: color ?? (muted ? "var(--rpc-text-secondary)" : undefined),
        whiteSpace: right || mono ? "nowrap" : undefined,
      }}
    >
      {children}
    </td>
  )
}
