// app/(collections)/[collection]/fast-break/layout.tsx
//
// Metadata only. Until 2026-12-23 this folder had no layout, so the public
// /nba-top-shot/fast-break page was served under the collection root's title
// ("NBA Top Shot Analytics") with a canonical naming /nba-top-shot — a URL that
// redirects. See `fastBreakTabMetadata` in lib/seo.ts.

import type { Metadata } from "next"
import type { ReactNode } from "react"
import { fastBreakTabMetadata } from "@/lib/seo"

export async function generateMetadata(
  props: { params: Promise<{ collection: string }> }
): Promise<Metadata> {
  const { collection } = await props.params
  return fastBreakTabMetadata(collection)
}

export default function FastBreakTabLayout({ children }: { children: ReactNode }) {
  return <>{children}</>
}
