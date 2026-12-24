// app/(collections)/[collection]/packs/simulator/[distId]/layout.tsx
//
// Metadata only. Until 2026-12-23 this folder had no layout, so every simulator
// page inherited the Packs tab's title, description and canonical and was
// served `index, follow` — one indexable near-duplicate per pack page that
// links it. See `packSimulatorMetadata` in ./simulator-metadata.ts.

import type { Metadata } from "next"
import type { ReactNode } from "react"
import { packSimulatorMetadata } from "./simulator-metadata"

export async function generateMetadata(
  props: { params: Promise<{ collection: string; distId: string }> }
): Promise<Metadata> {
  const { collection, distId } = await props.params
  return packSimulatorMetadata(collection, distId)
}

export default function PackSimulatorLayout({ children }: { children: ReactNode }) {
  return <>{children}</>
}
