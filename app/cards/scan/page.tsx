import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { physicalScanAllowed, physicalScanEnabled } from "@/lib/physical/flags"
import { getCurrentUser } from "@/lib/auth/supabase-server"
import Link from "next/link"
import CardScanner from "@/components/physical/CardScanner"

// /cards/scan (2026-12-22, Trevor: "I really like the 'scan your cards to claim them into your profile' type of
// approach"). Off (404) unless PHYSICAL_SCAN=1; signed-in only (not a public path in proxy.ts). The page alone gets
// the camera, WebAssembly and a worker (proxy.ts cardScanPage). The photo never leaves the phone: on-device OCR reads
// the identity line and only that text goes to /api/physical/scan-match.

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Scan a card",
  robots: { index: false, follow: false },
}

export default async function CardScanRoute() {
  if (!physicalScanEnabled()) notFound()
  // In "users" mode only the listed accounts see it; everyone else gets the same 404 as "off".
  const user = await getCurrentUser()
  if (!physicalScanAllowed(user?.id)) notFound()
  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "28px 16px 80px" }}>
      <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>PHYSICAL CARDS · PREVIEW</div>
      <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(26px, 6vw, 40px)", textTransform: "uppercase", margin: "4px 0 8px", lineHeight: 1.02 }}>
        Scan a card
      </h1>
      <p style={{ fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", margin: "0 0 18px", lineHeight: 1.5 }}>
        Point your camera at the small line at the bottom of a Pokémon, One Piece, Lorcana or Riftbound card — the set
        code and number, like <span style={{ color: "var(--rpc-text-primary)" }}>SSP EN 122/191</span> or{" "}
        <span style={{ color: "var(--rpc-text-primary)" }}>OP01-002</span>. Your phone reads it; the photo never leaves your device. Got a pile? Use Stack.
      </p>
      <p style={{ fontFamily: "var(--font-mono)", fontSize: 12, margin: "0 0 16px" }}>
        <Link href="/cards" style={{ color: "var(--rpc-red-text)" }}>My physical cards</Link>
      </p>
      <CardScanner />
    </main>
  )
}
