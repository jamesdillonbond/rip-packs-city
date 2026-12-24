import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { physicalScanAllowed, physicalScanEnabled } from "@/lib/physical/flags"
import { getCurrentUser } from "@/lib/auth/supabase-server"
import LogOpening from "@/components/physical/LogOpening"

// /cards/open/<TCGCSV group id> (2026-12-24): log packs you opened from one set. Same switch as /cards.

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Log packs you opened",
  robots: { index: false, follow: false },
}

export default async function LogOpeningRoute(props: { params: Promise<{ groupId: string }> }) {
  if (!physicalScanEnabled()) notFound()
  const user = await getCurrentUser()
  if (!physicalScanAllowed(user?.id)) notFound()
  const { groupId } = await props.params
  if (!/^[1-9][0-9]{0,8}$/.test(groupId)) notFound()
  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "28px 16px 80px" }}>
      <Link href={`/cards/set/${groupId}`} style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)", textDecoration: "none", display: "inline-flex", alignItems: "center", minHeight: 44 }}>← Set checklist</Link>
      <LogOpening groupId={groupId} />
    </main>
  )
}
