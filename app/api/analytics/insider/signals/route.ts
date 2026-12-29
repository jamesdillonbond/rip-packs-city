// GET /api/analytics/insider/signals
//
// Composes three Supabase tables into one dashboard payload:
//   topshot_insider_alerts       — heuristic alert feed (unexpired)
//   topshot_insider_buybacks     — confirmed Top-Shot-team buyback sales
//   external_announcements       — Dapper / Twitter / news posts
//
// has_data = (alerts + buybacks + announcements > 0). Frontend uses that as
// the visibility gate — InsiderSignals renders nothing when empty.

import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { oneRowPerSweep, type SweepLike } from "@/lib/insider/one-row-per-sweep"
import type {
  InsiderAlertRow,
  InsiderBuybackRow,
  ExternalAnnouncementRow,
  InsiderSignalsResponse,
} from "@/lib/analytics-types"

// force-dynamic so `revalidate` alone can't make Next prerender this DB-hitting
// handler at BUILD time and bake a transient 500 in as the first cached snapshot
// — same fix as app/api/analytics/health.
export const dynamic = "force-dynamic"
export const revalidate = 60

export async function GET() {
  const t0 = Date.now()
  try {
    const nowIso = new Date().toISOString()

    const [alertsRes, buybacksRes, announcementsRes] = await Promise.all([
      (supabaseAdmin as any)
        .from("topshot_insider_alerts")
        .select("id, alert_type, title, summary, severity, generated_at, expires_at, evidence_jsonb")
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
        .order("generated_at", { ascending: false })
        // More than the 5 shown: repeats of one sweep are dropped after the read.
        .limit(30),
      (supabaseAdmin as any)
        .from("topshot_insider_buybacks")
        .select(
          "id, acquisition_method, buyer_address, seller_address, moment_id, serial_number, price_usd, sold_at, editions:edition_id(player_name, set_name)"
        )
        // MARKETPLACE ONLY. The direct_transfer arm is produced by diffing daily
        // wallet-holdings snapshots, and that walk is unstable: the wallet's own
        // existing stock drops out of one snapshot and reappears in the next,
        // which the diff records as an arrival. Measured 2026-08-16, 41,301 of
        // 41,307 distinct moments it reported as "acquired" were ALREADY HELD on
        // the first snapshot, and 0 of 200 sampled appear in `sales` at any time
        // (positive control: 208/208 marketplace rows DO resolve on the same
        // key). Because those rows dominate by ~375:1 and carry today's date,
        // they occupied every slot in this panel — so this feed was reporting
        // fabricated events to users as "insider buyback detected".
        // Marketplace rows are trustworthy: each carries a sale_id written by
        // the sales_2026 trigger from a real priced sale.
        .eq("acquisition_method", "marketplace")
        .order("sold_at", { ascending: false })
        // Pull extra so we can resolve names via the moment fallback and still
        // land 5 named rows after dropping the genuinely-unresolvable ones.
        .limit(25),
      (supabaseAdmin as any)
        .from("external_announcements")
        .select("id, source, source_channel, source_url, title, posted_at")
        .order("posted_at", { ascending: false })
        .limit(5),
    ])

    if (alertsRes.error) console.log("[analytics/insider] alerts_error", alertsRes.error.message)
    if (buybacksRes.error) console.log("[analytics/insider] buybacks_error", buybacksRes.error.message)
    if (announcementsRes.error) console.log("[analytics/insider] announcements_error", announcementsRes.error.message)

    const alerts: InsiderAlertRow[] = oneRowPerSweep((alertsRes.data ?? []) as Array<InsiderAlertRow & SweepLike>)
      .slice(0, 5)
      .map(({ evidence_jsonb: _evidence, ...a }) => a)
    let buybacks: InsiderBuybackRow[] = ((buybacksRes.data ?? []) as any[]).map((r) => {
      const edition = Array.isArray(r.editions) ? r.editions[0] : r.editions
      return {
        id: r.id,
        acquisition_method: r.acquisition_method ?? null,
        buyer_address: r.buyer_address ?? null,
        seller_address: r.seller_address ?? null,
        moment_id: r.moment_id ?? null,
        serial_number: r.serial_number ?? null,
        price_usd: r.price_usd != null ? Number(r.price_usd) : null,
        sold_at: r.sold_at,
        player_name: edition?.player_name ?? null,
        set_name: edition?.set_name ?? null,
      }
    })

    // Name fallback: many buyback rows have no edition_id but a moment_id that
    // resolves to an edition via moments. Fill those in so they show a real
    // player/set instead of "Unknown moment".
    const unnamedMomentIds = Array.from(
      new Set(
        buybacks
          .filter((b) => (!b.player_name || String(b.player_name).trim() === "") && b.moment_id != null)
          .map((b) => String(b.moment_id))
      )
    )
    if (unnamedMomentIds.length > 0) {
      try {
        const { data: momentRows } = await (supabaseAdmin as any)
          .from("moments")
          .select("nft_id, edition_id")
          .in("nft_id", unnamedMomentIds)
        const editionByMoment = new Map<string, string>()
        for (const m of (momentRows ?? []) as Array<{ nft_id: string | number; edition_id: string | null }>) {
          if (m.edition_id) editionByMoment.set(String(m.nft_id), m.edition_id)
        }
        const editionIds = Array.from(new Set([...editionByMoment.values()]))
        if (editionIds.length > 0) {
          const { data: edRows } = await (supabaseAdmin as any)
            .from("editions")
            .select("id, player_name, set_name")
            .in("id", editionIds)
          const edById = new Map<string, { player_name: string | null; set_name: string | null }>()
          for (const e of (edRows ?? []) as Array<{ id: string; player_name: string | null; set_name: string | null }>) {
            edById.set(e.id, { player_name: e.player_name, set_name: e.set_name })
          }
          for (const b of buybacks) {
            if (b.player_name && String(b.player_name).trim() !== "") continue
            if (b.moment_id == null) continue
            const ed = editionByMoment.get(String(b.moment_id))
            const meta = ed ? edById.get(ed) : undefined
            if (meta?.player_name) {
              b.player_name = meta.player_name
              b.set_name = b.set_name ?? meta.set_name ?? null
            }
          }
        }
      } catch (e: any) {
        console.log("[analytics/insider] buyback name fallback failed", e?.message || e)
      }
    }

    // Only surface buybacks that resolved to a real moment name — an
    // "Insider buyback detected · Unknown moment" row carries no signal. Cap at 5.
    buybacks = buybacks
      .filter((b) => b.player_name != null && String(b.player_name).trim() !== "")
      .slice(0, 5)
    const announcements: ExternalAnnouncementRow[] = (announcementsRes.data ?? []) as ExternalAnnouncementRow[]

    // 2026-11-02: a failed leg used to reach the panel as an empty list and render "No active alerts." —
    // a claim about the market made from a failed read. Name the failed legs; the panel says so per column.
    const failed: NonNullable<InsiderSignalsResponse["failed"]> = []
    if (alertsRes.error) failed.push("alerts")
    if (buybacksRes.error) failed.push("buybacks")
    if (announcementsRes.error) failed.push("announcements")

    const payload: InsiderSignalsResponse = {
      // Every leg failed → hide the panel (it claims nothing). A PARTIAL failure shows the panel so the failed
      // column can say so instead of reading as "none" beside the columns that did load.
      has_data: alerts.length + buybacks.length + announcements.length > 0 || (failed.length > 0 && failed.length < 3),
      failed,
      alerts,
      buybacks,
      announcements,
      generated_at: nowIso,
    }

    console.log(
      `[analytics/insider] ok elapsed=${Date.now() - t0}ms alerts=${alerts.length} buybacks=${buybacks.length} announcements=${announcements.length}`
    )

    return NextResponse.json(payload, {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=60, stale-while-revalidate=120",
      },
    })
  } catch (e: any) {
    console.error("[analytics/insider] error", e?.message || e, `elapsed=${Date.now() - t0}ms`)
    return NextResponse.json({ error: "insider_signals_failed" }, { status: 500 })
  }
}
