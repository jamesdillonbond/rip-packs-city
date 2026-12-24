import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { physicalScanAllowed, physicalScanEnabled } from "@/lib/physical/flags"
import { getCurrentUser } from "@/lib/auth/supabase-server"
import CollectionImport from "@/components/physical/CollectionImport"

// /cards/import (2026-12-24): bring a card collection in from another app's CSV. Same switch as /cards. The file is read
// on the device; card names, numbers and counts are what is sent.

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Import physical cards",
  robots: { index: false, follow: false },
}

const p: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", margin: "0 0 14px", lineHeight: 1.5 }
const strong: React.CSSProperties = { color: "var(--rpc-text-primary)" }

export default async function CardImportRoute() {
  if (!physicalScanEnabled()) notFound()
  const user = await getCurrentUser()
  if (!physicalScanAllowed(user?.id)) notFound()
  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "28px 16px 80px" }}>
      <Link href="/cards" style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)", textDecoration: "none", display: "inline-flex", alignItems: "center", minHeight: 44 }}>← My physical cards</Link>
      <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(26px, 6vw, 40px)", textTransform: "uppercase", margin: "4px 0 8px", lineHeight: 1.02 }}>
        Import your cards
      </h1>
      <p style={p}>Already track your cards somewhere else? Bring the list over. We cover English Pokémon, One Piece, Lorcana and Riftbound.</p>
      <ul style={{ ...p, paddingLeft: 18 }}>
        <li><span style={strong}>TCGplayer app:</span> set Email Export to CSV and turn on the Product ID, Quantity and Printing columns, then export your list. These match exactly.</li>
        <li><span style={strong}>Collectr:</span> Portfolio, the three dots, Export. Collectr only offers this to paying members.</li>
        <li><span style={strong}>A spreadsheet:</span> columns named Name, Set, Number and Quantity.</li>
      </ul>
      <CollectionImport />
    </main>
  )
}
