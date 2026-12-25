import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { physicalScanAllowed, physicalScanEnabled } from "@/lib/physical/flags"
import { getCurrentUser } from "@/lib/auth/supabase-server"
import MyPhysicalCards from "@/components/physical/MyPhysicalCards"
import PhysicalOpenings from "@/components/physical/PhysicalOpenings"
import PhysicalProfileChoice from "@/components/physical/PhysicalProfileChoice"
import PhysicalSealed from "@/components/physical/PhysicalSealed"
import PhysicalSets from "@/components/physical/PhysicalSets"

// /cards — the signed-in user's physical cards (2026-12-22). Same switch as /cards/scan: 404 unless the account is
// allowed (PHYSICAL_SCAN). Signed-in only (not a public path in proxy.ts). Raw cards are the user's own record; a PSA
// slab shows "PSA-verified card and grade" — never "owned".

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "My physical cards",
  robots: { index: false, follow: false },
}

export default async function MyCardsRoute() {
  if (!physicalScanEnabled()) notFound()
  const user = await getCurrentUser()
  if (!physicalScanAllowed(user?.id)) notFound()
  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "28px 16px 80px" }}>
      <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>PHYSICAL CARDS · PREVIEW</div>
      <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(26px, 6vw, 40px)", textTransform: "uppercase", margin: "4px 0 8px", lineHeight: 1.02 }}>
        My physical cards
      </h1>
      <p style={{ fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", margin: "0 0 18px", lineHeight: 1.5 }}>
        Cards you scanned, typed or imported are listed as <span style={{ color: "var(--rpc-text-primary)" }}>In my collection</span> — your own record.
        A PSA slab you add by cert number is checked with PSA: that confirms the card and grade, not who holds the slab.
      </p>
      <PhysicalSets />
      <MyPhysicalCards />
      <PhysicalSealed />
      <PhysicalOpenings />
      <PhysicalProfileChoice />
    </main>
  )
}
