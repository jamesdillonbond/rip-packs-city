// components/insights/AllDaySupplyPanel.tsx
//
// "Supply today" for NFL All Day, per tier, on /insights/allday-scarcity. Async SERVER component:
// the page renders it and hands it to the client board as `supplySlot`, so the numbers are in
// the server HTML. Reads lib/insights/allday-supply.ts (the daily ledger, 2026-12-11).
//
// Three states, never two:
//   · read failed        → says the supply figures could not be loaded (no numbers);
//   · no ledger day yet  → says so;
//   · rows               → the table, plus "since <day>" deltas ONLY when an earlier ledger day
//                          exists — before that the line says the daily record starts on <day>.
//
// Uses the board's own CSS classes (rpc-ads-*), which its client <style> defines.

import { loadAllDaySupply, pctOf, tierLabel, type AllDaySupply } from "@/lib/insights/allday-supply"
import { ALLDAY_ISSUANCE_ENDED_LABEL } from "@/lib/allday-final-supply"

const fmt = (n: number) => n.toLocaleString("en-US")

function ptDate(isoDay: string): string {
  // isoDay is a PT calendar day (YYYY-MM-DD); render it without shifting zones.
  const [y, m, d] = isoDay.split("-").map(Number)
  return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
}
function ptTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }) + " PT"
}

export function AllDaySupplyPanelBody({ supply }: { supply: AllDaySupply | null | "failed" }) {
  if (supply === "failed") {
    return (
      <section className="rpc-ads-callout" aria-label="Supply today">
        <div className="rpc-ads-callout-line" role="status">
          <strong>Supply today:</strong> couldn&apos;t load the supply figures right now. The scarcity board below is unaffected.
        </div>
      </section>
    )
  }
  if (supply === null) {
    return (
      <section className="rpc-ads-callout" aria-label="Supply today">
        <div className="rpc-ads-callout-line">
          <strong>Supply today:</strong> the daily supply record has no day yet.
        </div>
      </section>
    )
  }
  const t = supply.total
  const burnedSince = supply.hasHistory && t.base_burned != null ? t.burned - t.base_burned : null
  const openedSince = supply.hasHistory && t.base_in_packs != null ? t.base_in_packs - t.in_packs : null
  return (
    <section className="rpc-ads-callout" aria-label="Supply today">
      <div className="rpc-ads-callout-line">
        <strong>Supply today:</strong> no NFL All Day Moments have been minted since Dapper ended issuance on {ALLDAY_ISSUANCE_ENDED_LABEL}, so
        these totals are final except for burns, and the {fmt(t.in_packs)} Moments still sealed in packs reach collectors as packs are opened.{" "}
        {supply.hasHistory && t.base_day && burnedSince != null && openedSince != null
          ? <>Since {ptDate(t.base_day)}: {fmt(burnedSince)} burned, {fmt(Math.max(openedSince, 0))} unsealed from packs.</>
          : <>RPC&apos;s daily supply record starts {ptDate(t.day)}; changes since then appear here from the next day&apos;s read.</>}
        {t.read_at && <> Read {ptTime(t.read_at)}.</>}
      </div>
      <div className="rpc-ads-table-wrap" style={{ marginTop: 10 }}>
        <table className="rpc-ads-table">
          <caption style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>NFL All Day supply by tier</caption>
          <thead>
            <tr>
              <th scope="col">Tier</th>
              <th scope="col" className="rpc-ads-th-num">Editions</th>
              <th scope="col" className="rpc-ads-th-num">Minted</th>
              <th scope="col" className="rpc-ads-th-num">Burned</th>
              <th scope="col" className="rpc-ads-th-num">Sealed in packs</th>
              <th scope="col" className="rpc-ads-th-num">Collector-held</th>
              <th scope="col" className="rpc-ads-th-num">of which locked</th>
            </tr>
          </thead>
          <tbody>
            {supply.rows.map((r) => (
              <tr key={r.tier}>
                <th scope="row" style={{ textAlign: "left", fontWeight: r.tier === "ALL" ? 700 : 500 }}>{tierLabel(r.tier)}</th>
                <td className="rpc-ads-td-num">{fmt(r.editions)}</td>
                <td className="rpc-ads-td-num">{fmt(r.minted)}</td>
                <td className="rpc-ads-td-num">{fmt(r.burned)} <span style={{ color: "var(--rpc-text-muted)" }}>({pctOf(r.burned, r.minted)})</span></td>
                <td className="rpc-ads-td-num">{fmt(r.in_packs)} <span style={{ color: "var(--rpc-text-muted)" }}>({pctOf(r.in_packs, r.minted)})</span></td>
                <td className="rpc-ads-td-num">{fmt(r.collector_held)}</td>
                <td className="rpc-ads-td-num">{fmt(r.locked)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export default async function AllDaySupplyPanel() {
  let supply: AllDaySupply | null | "failed"
  try {
    supply = await loadAllDaySupply()
  } catch (e) {
    console.error("[insights/allday-scarcity] supply panel", e instanceof Error ? e.message : e)
    supply = "failed"
  }
  return <AllDaySupplyPanelBody supply={supply} />
}
