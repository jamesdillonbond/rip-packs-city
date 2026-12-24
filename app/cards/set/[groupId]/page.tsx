import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { physicalScanAllowed, physicalScanEnabled } from "@/lib/physical/flags"
import { getCurrentUser } from "@/lib/auth/supabase-server"
import PhysicalSetChecklist from "@/components/physical/PhysicalSetChecklist"

// /cards/set/<TCGCSV group id> (2026-12-24): the signed-in collector's checklist for one set. Same switch as /cards.

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Set checklist",
  robots: { index: false, follow: false },
}

export default async function CardSetRoute(props: { params: Promise<{ groupId: string }> }) {
  if (!physicalScanEnabled()) notFound()
  const user = await getCurrentUser()
  if (!physicalScanAllowed(user?.id)) notFound()
  const { groupId } = await props.params
  if (!/^[0-9]{1,9}$/.test(groupId)) notFound()
  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "28px 16px 80px" }}>
      <Link href="/cards" style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)", textDecoration: "none", display: "inline-flex", alignItems: "center", minHeight: 44 }}>← My physical cards</Link>
      <PhysicalSetChecklist groupId={groupId} />
    </main>
  )
}
