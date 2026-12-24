// The physical-cards preview gate for API routes (2026-12-24): one copy of "off → 404, signed out → 401, not on the
// preview list → the same 404 as off". Used by /api/physical/{claims,search,import,sets}.

import { NextResponse } from "next/server"
import { requireUser } from "@/lib/auth/supabase-server"
import { physicalScanAllowed, physicalScanEnabled } from "@/lib/physical/flags"

export const NO_STORE = { "Cache-Control": "no-store" }
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const physicalOff = () => NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE })
export const physicalBad = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: NO_STORE })

/** The signed-in account, or the Response to return. */
export async function physicalGate(): Promise<{ id: string } | Response> {
  if (!physicalScanEnabled()) return physicalOff()
  let u: { id: string }
  try {
    u = await requireUser()
  } catch (res) {
    return res as Response
  }
  return physicalScanAllowed(u.id) ? u : physicalOff()
}
