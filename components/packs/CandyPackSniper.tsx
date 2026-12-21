// components/packs/CandyPackSniper.tsx
//
// Pack Sniper for Candy MLB (2026-12-21, Trevor: "Keep going and do it across all
// collections"). Candy sells one modeled sealed pack, and its Packs tab is that
// pack's page, so the Sniper here is one line: the lowest CONFIRMED ask against the
// pack's modeled EV, how many confirmed asks sit below that EV, and the typical pull
// beside it (the mean includes a /15 Rainbow most packs never hold).
//
// PRESENTATION ONLY, over the /api/candy-pack-market payload the tab already reads.
// Unconfirmed asks never count (the route's own rule: they may already be gone), and
// a failed asks or EV read concludes nothing.

export type CandySniperInput = {
  confirmedFloorUsd: number | null
  confirmedWithinHours: number
  asks: { priceUsd: number | null; confirmed: boolean }[] | null
  asksError: boolean
  ev: { actualEvUsd: number | null; typicalPullUsd: number | null } | null
  evError: boolean
}

export type CandySniperVerdict =
  | { kind: "ev_failed" }
  | { kind: "no_ev" }
  | { kind: "asks_failed" }
  | { kind: "no_confirmed_ask"; hours: number }
  | {
      kind: "ok"
      floorUsd: number
      evUsd: number
      typicalUsd: number | null
      ratio: number
      belowEv: number
      confirmed: number
    }

/** Pure: the Sniper's verdict for Candy's pack, three states and their reasons. */
export function candySniperVerdict(i: CandySniperInput): CandySniperVerdict {
  if (i.evError) return { kind: "ev_failed" }
  const ev = i.ev?.actualEvUsd
  if (ev == null || !Number.isFinite(ev) || ev <= 0) return { kind: "no_ev" }
  if (i.asksError || i.asks === null) return { kind: "asks_failed" }
  const confirmed = i.asks.filter((a) => a.confirmed && a.priceUsd != null && a.priceUsd > 0)
  const floor = i.confirmedFloorUsd
  if (floor == null || !(floor > 0) || confirmed.length === 0) return { kind: "no_confirmed_ask", hours: i.confirmedWithinHours }
  return {
    kind: "ok",
    floorUsd: floor,
    evUsd: ev,
    typicalUsd: i.ev?.typicalPullUsd ?? null,
    ratio: ev / floor,
    belowEv: confirmed.filter((a) => (a.priceUsd as number) < ev).length,
    confirmed: confirmed.length,
  }
}

function usd(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return "—"
  return "$" + n.toFixed(2)
}

const mono = "var(--font-mono)"

export default function CandyPackSniper(props: CandySniperInput) {
  const v = candySniperVerdict(props)
  const text = (() => {
    switch (v.kind) {
      case "ev_failed":
        return "The pull-value model couldn't load, so there's no ask-vs-EV check right now."
      case "no_ev":
        return "No pull-value model is available, so there's no ask-vs-EV check."
      case "asks_failed":
        return "The asks couldn't load, so there's no ask-vs-EV check right now."
      case "no_confirmed_ask":
        return `No ask has been confirmed in the last ${v.hours}h, so there's nothing live to compare against the EV.`
      case "ok":
        return null
    }
  })()
  return (
    <section
      data-testid="candy-pack-sniper"
      style={{
        padding: "12px 16px",
        background: "var(--rpc-surface)",
        border: "1px solid var(--rpc-border-subtle)",
        borderRadius: 8,
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <span style={{ fontFamily: mono, fontSize: 10, letterSpacing: "0.18em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>
        Pack Sniper
      </span>
      {v.kind === "ok" ? (
        <>
          <span style={{ fontFamily: mono, fontSize: 12, color: "var(--rpc-text-secondary)" }}>
            Lowest confirmed ask <b style={{ color: "var(--rpc-text-primary)" }}>{usd(v.floorUsd)}</b> · EV {usd(v.evUsd)} · EV/ask{" "}
            <b style={{ color: "var(--rpc-text-primary)" }}>{v.ratio.toFixed(1)}×</b> · typical pull {usd(v.typicalUsd)}
          </span>
          <span style={{ fontFamily: mono, fontSize: 12, color: "var(--rpc-text-secondary)" }}>
            {v.belowEv === 0
              ? "No confirmed ask is below the pack's EV."
              : `${v.belowEv} of ${v.confirmed} confirmed ask${v.confirmed === 1 ? " is" : "s are"} below the pack's EV.`}
            {v.typicalUsd != null && v.typicalUsd < v.floorUsd ? " Most packs pull less than the lowest ask; the EV leans on the Rainbow chase." : ""}
          </span>
        </>
      ) : (
        <span role="status" style={{ fontFamily: mono, fontSize: 12, color: "var(--rpc-text-secondary)" }}>
          {text}
        </span>
      )}
    </section>
  )
}
