/**
 * A sealed product's nightly market price, drawn as plain SVG on the server (no client JS). The x axis is TIME,
 * not read count: our history has gaps (an archive backfill, then nightly reads), and spacing reads evenly would
 * make a 3-month gap look like a day. The launch price is a dashed line when a verified one is on file.
 */
import type { SealedPoint } from "@/lib/sealed/product-history"

const W = 640
const H = 220
const PAD = { l: 56, r: 12, t: 12, b: 28 }

const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000

function usdShort(v: number): string {
  if (v >= 10_000) return `$${Math.round(v / 1000)}k`
  if (v >= 1000) return `$${(v / 1000).toFixed(1)}k`
  return `$${Math.round(v)}`
}

/** Chart geometry. PURE (exported for tests). */
export function sealedChartGeometry(points: readonly SealedPoint[], msrp: number | null) {
  if (points.length === 0) return null
  const xs = points.map((p) => day(p.d))
  const x0 = xs[0]
  const x1 = Math.max(xs[xs.length - 1], x0 + 1)
  const vals = points.map((p) => p.market)
  let y0 = Math.min(...vals, msrp ?? Infinity)
  let y1 = Math.max(...vals, msrp ?? -Infinity)
  if (y1 - y0 < 1) { y0 -= 1; y1 += 1 }
  const padY = (y1 - y0) * 0.08
  y0 = Math.max(0, y0 - padY)
  y1 = y1 + padY
  const sx = (x: number) => PAD.l + ((x - x0) / (x1 - x0)) * (W - PAD.l - PAD.r)
  const sy = (y: number) => PAD.t + (1 - (y - y0) / (y1 - y0)) * (H - PAD.t - PAD.b)
  const line = points.map((p, i) => `${sx(xs[i]).toFixed(1)},${sy(p.market).toFixed(1)}`).join(" ")
  return { line, sx, sy, xs, y0, y1, msrpY: msrp != null ? sy(msrp) : null }
}

export default function SealedPriceChart({ points, msrp, label }: { points: readonly SealedPoint[]; msrp: number | null; label: string }) {
  const g = sealedChartGeometry(points, msrp)
  if (!g) return null
  const last = points[points.length - 1]
  const ticks = [g.y0, (g.y0 + g.y1) / 2, g.y1]
  return (
    <svg data-testid="sealed-price-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} style={{ width: "100%", height: "auto", display: "block" }}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={PAD.l} x2={W - PAD.r} y1={g.sy(t)} y2={g.sy(t)} stroke="var(--rpc-border-subtle)" strokeWidth={1} />
          <text x={PAD.l - 6} y={g.sy(t) + 4} textAnchor="end" fontSize={11} fill="var(--rpc-text-muted)" fontFamily="var(--font-mono)">{usdShort(t)}</text>
        </g>
      ))}
      {g.msrpY != null ? (
        <g>
          <line x1={PAD.l} x2={W - PAD.r} y1={g.msrpY} y2={g.msrpY} stroke="var(--rpc-text-secondary)" strokeWidth={1} strokeDasharray="4 4" />
          <text x={W - PAD.r} y={g.msrpY - 4} textAnchor="end" fontSize={11} fill="var(--rpc-text-secondary)" fontFamily="var(--font-mono)">MSRP</text>
        </g>
      ) : null}
      <polyline points={g.line} fill="none" stroke="var(--rpc-red)" strokeWidth={2} strokeLinejoin="round" />
      {points.length <= 60 ? points.map((p, i) => <circle key={p.d} cx={g.sx(g.xs[i])} cy={g.sy(p.market)} r={2} fill="var(--rpc-red)" />) : null}
      <text x={PAD.l} y={H - 8} fontSize={11} fill="var(--rpc-text-muted)" fontFamily="var(--font-mono)">{points[0].d}</text>
      <text x={W - PAD.r} y={H - 8} textAnchor="end" fontSize={11} fill="var(--rpc-text-muted)" fontFamily="var(--font-mono)">{last.d}</text>
    </svg>
  )
}
